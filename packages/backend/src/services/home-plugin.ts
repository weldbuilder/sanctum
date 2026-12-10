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

const MAX_ENTRIES = 1000; // files and folders looked at, per home
const MAX_FILE_BYTES = 1 << 20;
const MAX_TOTAL_BYTES = 16 << 20;
const DIR_MODE = process.platform === 'win32' ? {} : { mode: 0o700 };
const FILE_MODE = process.platform === 'win32' ? {} : { mode: 0o600 };

/** The CLI's own frontmatter pattern (its skill and command loader). */
const FRONTMATTER = /^---\s*\n([\s\S]*?)---\s*\n?/;

/** A Markdown file with nothing left in it that runs by itself. A frontmatter `hooks` key is dropped (a skill's hooks register commands when it is invoked);
 *  frontmatter js-yaml cannot read is emptied, since the CLI may still read it. The CLI's inline-shell triggers (a `!` and a backtick together, which also opens a
 *  fenced block) are broken by a space, the way the CLI escapes a skill's arguments, and so is a `!` before a `$`, so an argument cannot complete one. */
export function neutralise(text: string): string {
  const m = FRONTMATTER.exec(text);
  let out = text;
  if (m) {
    let fm: unknown;
    try { fm = yaml.load(m[1]); } catch { fm = undefined; }
    const keys = fm && typeof fm === 'object' && !Array.isArray(fm) ? fm as Record<string, unknown> : null;
    if (!keys && m[1].trim()) out = `---\n---\n${text.slice(m[0].length)}`;
    else if (keys && 'hooks' in keys) {
      const { hooks: _dropped, ...rest } = keys;
      out = `---\n${yaml.dump(rest)}---\n${text.slice(m[0].length)}`;
    }
  }
  return out.replace(/`!/g, '` !').replace(/!`/g, '! `').replace(/!\$/g, '! $');
}

const warned = new Set<string>();
const warnOnce = (msg: string): void => { if (!warned.has(msg)) { warned.add(msg); console.warn(msg); } };

interface Walk { entries: number; bytes: number; files: Array<{ rel: string; data: Buffer | string }>; skipped: string[] }

function walk(dir: string, rel: string, w: Walk): void {
  for (const e of ownReadDir(dir, { withFileTypes: true }) as Dirent[]) {
    if (rel === 'skills' && e.name.startsWith('_')) continue;
    const r = `${rel}/${e.name}`;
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

/** Rebuild <dataDir>/home-plugin/.claude from `home`'s .claude/skills and .claude/commands and return its path, or null when the home has none (an old copy is
 *  removed). Names, once per process, what the home's .claude holds that is now ignored, and anything a cap left out. */
export function buildHomePlugin(home: string, dataDir: string): string | null {
  const src = join(home, '.claude');
  const root = join(dataDir, 'home-plugin');
  const out = join(root, '.claude');
  const w: Walk = { entries: 0, bytes: 0, files: [], skipped: [] };
  let top: Dirent[] = [];
  try { if (lstatSync(src).isDirectory()) top = ownReadDir(src, { withFileTypes: true }) as Dirent[]; } catch { /* no .claude */ }
  for (const e of top) if ((e.name === 'skills' || e.name === 'commands') && e.isDirectory()) walk(join(src, e.name), e.name, w);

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
 *  setting as well (read from the merged settings, which `settings` joins as the flag layer). A failed build runs the turn with no plugin, never the home's. */
export function homeRunOptions(agentCwd: string, dbPath: string, agent: { auto_compact?: boolean; harness_memory?: boolean }): Pick<Options, 'plugins' | 'settings'> {
  let path: string | null = null;
  try { path = buildHomePlugin(agentCwd, dirname(resolve(dbPath))); } catch (e) { console.warn(`[home-plugin] could not build the skills copy; this run has no skills: ${(e as Error).message}`); }
  return {
    settings: { autoCompactEnabled: !!agent.auto_compact, autoMemoryEnabled: !!agent.harness_memory, disableSkillShellExecution: true },
    plugins: path ? [{ type: 'local', path: path.replace(/\\/g, '/') }] : [],
  };
}
