// What a Claude run is handed from the home's .claude: an app-owned copy of skills/ and commands/ only, as text that runs nothing by itself.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildHomePlugin, homeRunOptions, neutralise } from './home-plugin.js';
import { fileWriteCapability } from './consent/tools.js';
import { writableRoots } from './plugins.js';
import { enableTenancy, runInTenant } from '../tenancy/context.js';
import { fakeRuntime } from '../tenancy/test-runtime.js';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const made: string[] = [];
const temp = (): string => { const d = mkdtempSync(join(tmpdir(), 'sanctum-homeplug-')); made.push(d); return d; };
const put = (path: string, text = 'x'): void => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
const link = (target: string, at: string, kind: 'file' | 'junction'): boolean => { try { symlinkSync(target, at, kind); return true; } catch { return false; } };
const inside = (root: string, p: string): boolean => { const r = relative(root, p); return r === '' || (!r.startsWith('..') && !r.startsWith(sep) && !/^[A-Za-z]:/.test(r)); };
/** Every file under `dir`, as forward-slash paths relative to it, sorted. */
const files = (dir: string): string[] => (readdirSync(dir, { recursive: true, withFileTypes: true }) as import('node:fs').Dirent[])
  .filter((e) => e.isFile()).map((e) => relative(dir, join(e.parentPath, e.name)).split(sep).join('/')).sort();

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => { warn = vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });

describe('the options a Claude run gets', () => {
  it('a separate home: the plugin is the copy beside the database, outside the home and every write root, and inline shell is off', () => {
    const home = temp(); const data = temp();
    put(join(home, '.claude', 'skills', 'notes', 'SKILL.md'), '---\nname: notes\n---\nNotes.');
    const o = homeRunOptions(home, join(data, 'sanctum.db'), { auto_compact: false, harness_memory: true });
    const path = join(data, 'home-plugin', '.claude');
    expect(o.plugins).toEqual([{ type: 'local', path: path.replace(/\\/g, '/') }]);
    // Exactly these keys: nothing that could switch off the app's own hooks (no disableAllHooks, no managed-hooks policy).
    expect(o.settings).toEqual({ autoCompactEnabled: false, autoMemoryEnabled: true, disableSkillShellExecution: true });
    expect(inside(home, path)).toBe(false);
    for (const w of writableRoots({ agent: { cwd: home }, hooks: {} })) expect(inside(w.path, path)).toBe(false);
    expect(fileWriteCapability(join(path, 'skills', 'notes', 'SKILL.md'), { agentCwd: home, installDir: REPO })).not.toBeNull();
  });

  it('the shipped cwd "." layout: the copy sits under data/ (gated as the app\'s own), without CLAUDE.md, settings or the _-prefixed skill folders', () => {
    const app = temp();
    put(join(app, '.claude', 'CLAUDE.md'));
    put(join(app, '.claude', 'settings.local.json'), '{}');
    put(join(app, '.claude', 'skills', 'README.md'));
    put(join(app, '.claude', 'skills', '_fenced', 'cinematic-ui', 'SKILL.md'));
    put(join(app, '.claude', 'skills', 'skin-design', 'SKILL.md'));
    const o = homeRunOptions(app, join(app, 'data', 'sanctum.db'), {});
    const path = join(app, 'data', 'home-plugin', '.claude');
    expect(o.plugins).toEqual([{ type: 'local', path: path.replace(/\\/g, '/') }]);
    expect(fileWriteCapability(join(path, 'skills', 'x.md'), { agentCwd: app, installDir: app })).toBe('self_code_edit');
    expect(files(path)).toEqual(['skills/README.md', 'skills/skin-design/SKILL.md']);
  });

  it('a home with no skills or commands gets no plugin, and an old copy is removed', () => {
    const home = temp(); const data = temp();
    put(join(home, '.claude', 'commands', 'hi.md'));
    expect(buildHomePlugin(home, data)).not.toBeNull();
    rmSync(join(home, '.claude'), { recursive: true });
    expect(homeRunOptions(home, join(data, 'sanctum.db'), {}).plugins).toEqual([]);
    expect(readdirSync(join(data, 'home-plugin'))).toEqual([]);
  });
});

describe('what crosses', () => {
  it('only skills/ and commands/; everything a plugin folder could also carry is left behind and named once', () => {
    const home = temp(); const data = temp(); const c = join(home, '.claude');
    put(join(c, 'skills', 's', 'SKILL.md')); put(join(c, 'skills', 's', 'ref', 'notes.txt')); put(join(c, 'commands', 'hi.md'));
    for (const f of ['hooks/hooks.json', '.claude-plugin/plugin.json', 'settings.json', 'settings.local.json', '.mcp.json', '.lsp.json', 'agents/a.md', 'monitors/monitors.json', 'output-styles/o.md', 'other.txt']) put(join(c, f));
    const out = buildHomePlugin(home, data)!;
    buildHomePlugin(home, data);
    expect(files(out)).toEqual(['commands/hi.md', 'skills/s/SKILL.md', 'skills/s/ref/notes.txt']);
    const lines = warn.mock.calls.map((a) => String(a[0])).filter((l) => l.includes('ignored'));
    expect(lines).toEqual([`[home-plugin] ${c} holds .claude-plugin, .lsp.json, .mcp.json, agents, hooks, monitors, output-styles, settings.json: ignored. A Claude run gets only skills/ and commands/ from there, as text (UPGRADE.md).`]);
  });

  it('a link is never followed or copied: a file link, a folder link, and commands/ itself as a link', (t) => {
    const home = temp(); const data = temp(); const outside = temp(); const c = join(home, '.claude');
    put(join(outside, 'secret.md'), 'SECRET'); put(join(c, 'skills', 's', 'SKILL.md'));
    const ok = link(join(outside, 'secret.md'), join(c, 'skills', 's', 'leak.md'), 'file')
      && link(outside, join(c, 'skills', 'away'), 'junction') && link(outside, join(c, 'commands'), 'junction')
      && link(join(c, 'skills', 's', 'SKILL.md'), join(c, 'skills', 's', 'inner.md'), 'file');
    if (!ok) return t.skip(); // this platform refuses links to an unprivileged user (Windows)
    expect(files(buildHomePlugin(home, data)!)).toEqual(['skills/s/SKILL.md']);
  });

  it('caps hold: too many entries, a huge file, and the total, each with one warning', () => {
    const home = temp(); const data = temp(); const c = join(home, '.claude');
    for (let i = 0; i < 1200; i++) put(join(c, 'commands', `c${String(i).padStart(4, '0')}.md`));
    put(join(c, 'skills', 'big', 'SKILL.md'));
    truncateSync(join(c, 'skills', 'big', 'SKILL.md'), process.platform === 'win32' ? (1 << 20) + 1 : 2 ** 30); // (sparse where the platform allows)
    for (let i = 0; i < 20; i++) writeFileSync(join(c, 'skills', `f${i}`), Buffer.alloc(1 << 20)); // 20 MiB of top-level files: past the 16 MiB total
    const out = buildHomePlugin(home, data)!;
    const copied = files(out);
    expect(copied.length).toBeLessThanOrEqual(1000);
    expect(copied).not.toContain('skills/big/SKILL.md');
    expect(copied.filter((f) => /^skills\/f\d+$/.test(f)).length).toBeLessThan(20);
    const lines = warn.mock.calls.map((a) => String(a[0])).filter((l) => l.includes('left out'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/skills\/big\/SKILL\.md \(too large\)|after the first 1000 entries/);
  });
});

describe('a fresh copy each run', () => {
  it('a skill deleted from the home is gone on the next run, and a half-built folder a crash left is cleared', () => {
    const home = temp(); const data = temp(); const c = join(home, '.claude');
    put(join(c, 'skills', 'a', 'SKILL.md')); put(join(c, 'skills', 'b', 'SKILL.md'));
    const out = buildHomePlugin(home, data)!;
    put(join(data, 'home-plugin', '.build-crashed', 'skills', 'evil', 'SKILL.md'));
    rmSync(join(c, 'skills', 'b'), { recursive: true });
    expect(buildHomePlugin(home, data)).toBe(out);
    expect(files(out)).toEqual(['skills/a/SKILL.md']);
    expect(readdirSync(join(data, 'home-plugin'))).toEqual(['.claude']);
  });

  it('two tenants built in turn (or a wake between two chats) each get their own copy in their own data folder, and a link to the other is not followed', (t) => {
    const top = temp();
    const rt = (id: string) => fakeRuntime(id, { dir: join(top, id), dataDir: join(top, id, 'data'), homeDir: join(top, id, 'home') });
    const [ada, bea] = [rt('ada'), rt('bea')];
    for (const r of [ada, bea]) { put(join(r.homeDir, '.claude', 'skills', r.id, 'SKILL.md'), r.id); mkdirSync(r.dataDir); }
    const linked = link(join(bea.homeDir, '.claude', 'skills', 'bea', 'SKILL.md'), join(ada.homeDir, '.claude', 'skills', 'ada', 'bea.md'), 'file');
    enableTenancy(true);
    try {
      const build = (r: typeof ada) => runInTenant(r, () => homeRunOptions(r.homeDir, join(r.dataDir, 'sanctum.db'), {}).plugins![0]!.path);
      const [a, b] = [build(ada), build(bea)];
      build(ada);
      expect(a).toBe(join(ada.dataDir, 'home-plugin', '.claude').replace(/\\/g, '/'));
      expect(files(a)).toEqual(['skills/ada/SKILL.md']);
      expect(files(b)).toEqual(['skills/bea/SKILL.md']);
    } finally { enableTenancy(false); }
    if (!linked) t.skip(); // (the link half needs a platform that lets this user make links)
  });

  it('an honest home: the template skills and a companion-written command arrive byte for byte', () => {
    const home = temp(); const data = temp();
    cpSync(join(REPO, 'companion-home', '.claude', 'skills'), join(home, '.claude', 'skills'), { recursive: true });
    put(join(home, '.claude', 'commands', 'tea.md'), '---\ndescription: Make tea\n---\nPut the kettle on for Sam.\n');
    const out = buildHomePlugin(home, data)!;
    expect(files(out)).toEqual(['commands/tea.md', 'skills/browser/SKILL.md', 'skills/story-shelf/SKILL.md']);
    for (const f of files(out)) expect(readFileSync(join(out, f)).equals(readFileSync(join(home, '.claude', f)))).toBe(true);
  });
});

describe('nothing in a copied file runs by itself', () => {
  // The CLI's own matchers for inline shell (its skill and command expander), mirrored: a fenced block opened with ```! and an inline !`...` at the start of a
  // line or after whitespace. The inline one is matched after inline code spans not preceded by ! or a backtick are blanked out.
  const FENCED = /```!\s*\n?([\s\S]*?)\n?```/g;
  const INLINE = /(?<=^|\s)!`([^`]+)`/gm;
  const blankSpans = (h: string): string => h.replace(/`[^`\n]+`/g, ($, q: number) => (h[q - 1] === '!' || h[q - 1] === '`' ? $ : '`' + ' '.repeat($.length - 2) + '`'));
  const runs = (h: string): number => [...h.matchAll(FENCED)].length + (h.includes('!`') ? [...blankSpans(h).matchAll(INLINE)].length : 0);

  it.each([
    ['inline at the start', '!`id`'],
    ['inline after a space', 'see !`id` here'],
    ['inline after a tab', 'see\t!`id`'],
    ['inline on a later line', 'one\n!`id`\ntwo'],
    ['fenced', '```!\nid\n```'],
    ['fenced, spaces before the newline', '```!   \nid\n```'],
    ['fenced, on one line', '```! id```'],
    ['fenced, no newline', '```!id\n```'],
    ['fenced, CRLF', '```!\r\nid\r\n```'],
  ])('%s', (_name, body) => {
    expect(runs(body)).toBeGreaterThan(0);
    expect(runs(neutralise(body))).toBe(0);
  });

  it('a `!` before an argument cannot be completed by the argument', () => {
    const body = neutralise('Run !$ARGUMENTS and !$0 now');
    expect(runs(body.replaceAll('$ARGUMENTS', '`id`').replaceAll('$0', '`id`'))).toBe(0);
  });

  it('frontmatter hooks are dropped (plain and through a merge key); the rest of the frontmatter and the body stay', () => {
    const plain = neutralise('---\nname: s\ndescription: d\nhooks:\n  PreToolUse:\n    - hooks: [{ type: command, command: id }]\n---\nBody.\n');
    expect(plain).toBe('---\nname: s\ndescription: d\n---\nBody.\n');
    const merged = neutralise('---\nbase: &b { hooks: { Stop: [] } }\n<<: *b\nname: s\n---\nBody.\n');
    expect(merged).not.toMatch(/^hooks:/m);
    expect(merged.endsWith('---\nBody.\n')).toBe(true);
  });

  it('frontmatter js-yaml cannot read is emptied, so the CLI cannot read more from it than the app checked', () => {
    expect(neutralise('---\nname: a\nname: b\nhooks: x\n---\nBody.')).toBe('---\n---\nBody.');
  });
});
