// The plugin folder a Claude run is handed: an app-owned copy of the home's skills and commands, rebuilt before every run.
//
// The Claude CLI runs some of what a plugin folder holds by itself, outside the app's consent hook: hooks/hooks.json, a skill's frontmatter `hooks`, and inline
// shell in a skill or command. The companion writes its own .claude without a gate, so the CLI is never handed that folder. It gets <data>/home-plugin/.claude
// instead (beside the database, per tenant), holding only regular files from the home's .claude/skills and .claude/commands: no link followed, top-level skill
// folders starting with `_` left out, capped, every Markdown file neutralised (below). Built whole in a temp folder and renamed into place, so a run never sees
// half a folder and a skill deleted from the home is gone on the next run. The folder keeps the name `.claude`: the CLI names a plugin after its folder, so
// skill and command names stay as they were.
import { closeSync, lstatSync, readSync, type Dirent, type Stats } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import yaml from 'js-yaml';
import type { Options } from './providers/index.js';
import { ownMkdir, ownOpenRead, ownReadDir, ownRename, ownRm, ownWriteFile } from '../tenancy/own-files.js';
import { ignoredInHomeClaude } from '../../../../scripts/setup-lib.mjs';
import { fileWriteCapability } from './consent/tools.js';
import { PROJECT_ROOT } from '../config.js';

const MAX_ENTRIES = 1000; // files and folders looked at, per home
const MAX_FILE_BYTES = 1 << 20;
const MAX_TOTAL_BYTES = 16 << 20;
const DIR_MODE = process.platform === 'win32' ? {} : { mode: 0o700 };
const FILE_MODE = process.platform === 'win32' ? {} : { mode: 0o600 };

/** The CLI's own frontmatter pattern (its skill and command loader), widened to also take a BOM or blank lines before the first `---`. */
const FRONTMATTER = /^\s*---\s*\n([\s\S]*?)---\s*\n?/;

/** The frontmatter keys a copied file keeps: what the CLI reads that is plain data about the skill. Left out: `hooks` (registers commands),
 *  `shell` (picks the shell for inline shell, which is off), `allowed-tools` (permission rules: the app's consent hook decides), `model` and
 *  `effort` (the person picks those in Settings; a file the companion writes does not change what a turn costs). */
const FM_KEYS = ['name', 'description', 'when_to_use', 'argument-hint', 'arguments', 'user-invocable', 'disable-model-invocation', 'version', 'paths', 'context', 'agent'];

/** A value as one printable line: control and format characters become spaces (so no escape but \" and \\ is ever written), and a run of
 *  three hyphens is shortened, since the CLI ends frontmatter at the first `---` anywhere. */
const plain = (v: unknown): string | null => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'
  ? String(v).replace(/[\p{C}\u2028\u2029]/gu, ' ').replace(/-{3,}/g, '--') : null;

/** The allowlisted keys of a frontmatter block, read by js-yaml, or, when js-yaml refuses it, line by line as `key: rest of the line`. */
function fmValues(block: string): Record<string, string | string[]> {
  let src: Record<string, unknown> = {};
  try {
    const v = yaml.load(block, { schema: yaml.CORE_SCHEMA });
    if (v && typeof v === 'object' && !Array.isArray(v)) src = v as Record<string, unknown>;
  } catch {
    for (const m of block.matchAll(/^([A-Za-z_-]+):[ \t]+(.*?)\s*$/gm)) if (FM_KEYS.includes(m[1])) src[m[1]] = m[2].replace(/^(["'])(.*)\1$/, '$2');
  }
  const out: Record<string, string | string[]> = {};
  for (const k of FM_KEYS) {
    const v = src[k];
    const list = Array.isArray(v) ? v.map(plain).filter((x): x is string => x !== null) : null;
    const one = list ? null : plain(v);
    if (list?.length) out[k] = list;
    else if (one !== null) out[k] = one;
  }
  return out;
}

/** A Markdown file with nothing left in it that runs by itself. Its frontmatter is replaced by one the app writes: only FM_KEYS, every value a
 *  double-quoted string or a list of them, so the CLI's YAML reader and its fallback cannot read anything else out of it. The CLI's inline-shell
 *  triggers (a `!` and a backtick together, which also opens a fenced block) are broken by a space, the way the CLI escapes a skill's arguments,
 *  and so is a `!` before a `$`, so an argument cannot complete one. */
export function neutralise(text: string): string {
  const m = FRONTMATTER.exec(text);
  let out = text;
  if (m) {
    const fm = fmValues(m[1]);
    const block = Object.keys(fm).length ? yaml.dump(fm, { forceQuotes: true, quotingType: '"', lineWidth: -1, noRefs: true }) : '';
    out = `---\n${block}---\n${text.slice(m[0].length)}`;
  }
  return out.replace(/`!/g, '` !').replace(/!`/g, '! `').replace(/!\$/g, '! $');
}

const warned = new Set<string>();
const warnOnce = (msg: string): void => { if (!warned.has(msg)) { warned.add(msg); console.warn(msg); } };

interface Walk { entries: number; bytes: number; files: Array<{ rel: string; data: Buffer | string }>; skipped: string[] }

/** A name the copy keeps: letters, marks, digits, space, `.`, `_` and `-`. The CLI puts a skill's folder path into its text before it looks for
 *  inline shell, so a name with a backtick, `!`, `$`, a quote, a backslash or a control character is left out. */
const PLAIN_NAME = /^[\p{L}\p{M}\p{N} ._-]+$/u;

function walk(dir: string, rel: string, w: Walk): void {
  for (const e of ownReadDir(dir, { withFileTypes: true }) as Dirent[]) {
    if (rel === 'skills' && e.name.startsWith('_')) continue;
    const r = `${rel}/${e.name}`;
    if (!PLAIN_NAME.test(e.name)) { w.skipped.push(`${JSON.stringify(r)} (name not plain)`); continue; }
    if (++w.entries > MAX_ENTRIES) { if (w.entries === MAX_ENTRIES + 1) w.skipped.push(`everything after the first ${MAX_ENTRIES} entries`); return; }
    if (e.isDirectory()) walk(join(dir, e.name), r, w);
    else if (e.isFile()) readOne(join(dir, e.name), r, w); // a link, pipe or socket is never copied
  }
}

function readOne(path: string, rel: string, w: Walk): void {
  let opened: { fd: number; stat: Stats };
  try { opened = ownOpenRead(path); } catch { w.skipped.push(`${rel} (unreadable)`); return; }
  const { fd, stat: { size } } = opened;
  try {
    if (size > MAX_FILE_BYTES || size > MAX_TOTAL_BYTES - w.bytes) { w.skipped.push(`${rel} (too large)`); return; }
    const buf = Buffer.alloc(size);
    const got = readSync(fd, buf, 0, size, 0);
    w.bytes += got;
    const raw = buf.subarray(0, got);
    if (!/\.md$/i.test(rel)) { w.files.push({ rel, data: raw }); return; }
    const text = raw.toString('utf8');
    const safe = neutralise(text);
    w.files.push({ rel, data: safe === text ? raw : safe });
  } finally { closeSync(fd); }
}

/** One skill folder as the copy holds it: regular files only, Markdown neutralised, under `<name>/`. The skill library reads through this too. */
export function readSkillFolder(dir: string, name: string): { files: Walk['files']; skipped: string[] } {
  const w: Walk = { entries: 0, bytes: 0, files: [], skipped: [] };
  walk(dir, name, w);
  return { files: w.files, skipped: w.skipped };
}

/** Rebuild <dataDir>/home-plugin/.claude from `home`'s .claude/skills and .claude/commands and return its path, or null when the home has none (an old copy is
 *  removed). Names, once per process, what the home's .claude holds that is now ignored, and anything a cap left out. */
export function buildHomePlugin(home: string, dataDir: string, library: Array<{ name: string; dir: string }> = []): string | null {
  const src = join(home, '.claude');
  const root = join(dataDir, 'home-plugin');
  const out = join(root, '.claude');
  const w: Walk = { entries: 0, bytes: 0, files: [], skipped: [] };
  let top: Dirent[] = [];
  try { if (lstatSync(src).isDirectory()) top = ownReadDir(src, { withFileTypes: true }) as Dirent[]; } catch { /* no .claude */ }
  for (const e of top) if ((e.name === 'skills' || e.name === 'commands') && e.isDirectory()) walk(join(src, e.name), e.name, w);
  // Library skills (skill-library.ts) the companion sees, already in tier order; a home skill of the same name gives way to them.
  if (library.length) {
    const taken = new Set(library.map((s) => `skills/${s.name}/`));
    w.files = w.files.filter((f) => ![...taken].some((t) => f.rel.startsWith(t)));
    for (const s of library) walk(s.dir, `skills/${s.name}`, w);
  }

  const ignored = ignoredInHomeClaude(top.map((e) => e.name));
  if (ignored.length) warnOnce(`[home-plugin] ${src} holds ${ignored.join(', ')}: ignored. A Claude run gets only skills/ and commands/ from there, as text (UPGRADE.md).`);
  if (w.skipped.length) warnOnce(`[home-plugin] ${src}: left out of the Claude run's copy: ${w.skipped.slice(0, 5).join(', ')}${w.skipped.length > 5 ? ', ...' : ''}.`);

  let names: string[] = [];
  try { names = ownReadDir(root); } catch { /* not built yet */ }
  for (const n of names) if (n !== '.claude') ownRm(join(root, n), { recursive: true, force: true }); // what a crash left behind
  if (!w.files.length) { ownRm(out, { recursive: true, force: true }); return null; }

  ownMkdir(root, { recursive: true, ...DIR_MODE });
  const tmp = join(root, `.build-${randomUUID()}`);
  for (const f of w.files) {
    ownMkdir(dirname(join(tmp, f.rel)), { recursive: true, ...DIR_MODE });
    ownWriteFile(join(tmp, f.rel), f.data, FILE_MODE);
  }
  const old = join(root, `.old-${randomUUID()}`);
  try { ownRename(out, old); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  ownRename(tmp, out);
  ownRm(old, { recursive: true, force: true });
  return out;
}

/** The part of a Claude run's options that decides what the CLI takes from the home. Inline shell in skills and commands is switched off by the CLI's own
 *  setting as well, and so are its git instructions and the git status it gathers at session start (read from the merged settings, which `settings`
 *  joins as the flag layer; child-env.ts sets the matching variable). A failed build runs the turn with no plugin, never the home's. */
export function homeRunOptions(agentCwd: string, dbPath: string, agent: { auto_compact?: boolean; harness_memory?: boolean }, library: Array<{ name: string; dir: string }> = []): Pick<Options, 'plugins' | 'settings'> {
  let path: string | null = null;
  try {
    const dataDir = dirname(resolve(dbPath));
    // An in-memory database (tests) has no data folder; a data folder the companion can write without a gate would make the copy its own again.
    if (dbPath === ':memory:') { /* no plugin */ }
    else if (fileWriteCapability(join(dataDir, 'home-plugin'), { agentCwd, installDir: PROJECT_ROOT }) === null) warnOnce(`[home-plugin] ${dataDir} is inside the companion's home, where it writes without a gate; Claude runs get no skills or commands until the data folder is moved out (docs/CONFIGURATION.md).`);
    else path = buildHomePlugin(agentCwd, dataDir, library);
  } catch (e) { console.warn(`[home-plugin] could not build the skills copy; this run has no skills: ${(e as Error).message}`); }
  return {
    settings: { autoCompactEnabled: !!agent.auto_compact, autoMemoryEnabled: !!agent.harness_memory, disableSkillShellExecution: true, includeGitInstructions: false },
    plugins: path ? [{ type: 'local', path: path.replace(/\\/g, '/') }] : [],
  };
}
