// What a Claude run is handed from the home's .claude: an app-owned copy of skills/ and commands/ only, as text that runs nothing by itself.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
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
    expect(o.settings).toEqual({ autoCompactEnabled: false, autoMemoryEnabled: true, disableSkillShellExecution: true, includeGitInstructions: false });
    expect(inside(home, path)).toBe(false);
    for (const w of writableRoots({ agent: { cwd: home }, hooks: {} })) expect(inside(w.path, path)).toBe(false);
    expect(fileWriteCapability(join(path, 'skills', 'notes', 'SKILL.md'), { agentCwd: home, installDir: REPO })).not.toBeNull();
  });

  it('the shipped cwd "." layout: the repository\'s developer skills (in _-prefixed folders), CLAUDE.md and settings do not reach the companion; data/ is gated as the app\'s own', () => {
    const data = temp();
    const path = buildHomePlugin(REPO, data)!;
    expect(files(path)).toEqual(['skills/README.md']);
    expect(fileWriteCapability(join(REPO, 'data', 'home-plugin', '.claude', 'skills', 'x.md'), { agentCwd: REPO, installDir: REPO })).toBe('self_code_edit');
  });

  it('no copy, and no plugin, when there is no data folder (an in-memory database) or the companion can write the data folder without a gate', () => {
    const home = temp();
    put(join(home, '.claude', 'skills', 's', 'SKILL.md'));
    expect(homeRunOptions(home, ':memory:', {}).plugins).toEqual([]);
    expect(homeRunOptions(home, join(home, 'data', 'sanctum.db'), {}).plugins).toEqual([]);
    expect(readdirSync(home)).toEqual(['.claude']);
    expect(warn.mock.calls.map((a) => String(a[0])).filter((l) => l.includes('inside the companion\'s home'))).toHaveLength(1);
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

  it('the copy is the app\'s alone: what is planted in it is gone on the next build, and a .claude or skills/ that is a link, a pipe, or commands/ as a file give nothing', (t) => {
    const home = temp(); const data = temp(); const outside = temp();
    put(join(home, '.claude', 'skills', 's', 'SKILL.md'));
    const out = buildHomePlugin(home, data)!;
    for (const f of ['hooks/hooks.json', '.claude-plugin/plugin.json', 'settings.json', 'skills/s/hooks/hooks.json', 'bin/x']) put(join(out, f), '{}');
    buildHomePlugin(home, data);
    expect(files(out)).toEqual(['skills/s/SKILL.md']);
    put(join(outside, 'skills', 's', 'SKILL.md'));
    const h2 = temp(); const h3 = temp(); mkdirSync(join(h3, '.claude'));
    writeFileSync(join(h3, '.claude', 'commands'), 'not a folder');
    if (!link(join(outside), join(h2, '.claude'), 'junction') || !link(join(outside, 'skills'), join(h3, '.claude', 'skills'), 'junction')) return t.skip();
    expect(buildHomePlugin(h2, temp())).toBeNull();
    expect(buildHomePlugin(h3, temp())).toBeNull();
    if (process.platform !== 'win32') {
      execFileSync('mkfifo', [join(home, '.claude', 'skills', 's', 'pipe.md')]);
      expect(files(buildHomePlugin(home, data)!)).toEqual(['skills/s/SKILL.md']);
    }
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

  it('an honest home: the template skills and a companion-written command arrive with the same frontmatter values and the body byte for byte', () => {
    const home = temp(); const data = temp();
    cpSync(join(REPO, 'companion-home', '.claude', 'skills'), join(home, '.claude', 'skills'), { recursive: true });
    put(join(home, '.claude', 'commands', 'tea.md'), '---\ndescription: Make tea\n---\nPut the kettle on for Sam.\n');
    const out = buildHomePlugin(home, data)!;
    expect(files(out)).toEqual(['commands/tea.md', 'skills/browser/SKILL.md', 'skills/story-shelf/SKILL.md']);
    // (split with the CLI's own pattern, which also takes the blank lines after the closing ---, so the body compared is the body the CLI sees)
    const split = (t: string) => { const m = /^---\s*\n([\s\S]*?)---\s*\n?/.exec(t)!; return [yaml.load(m[1]), t.slice(m[0].length)]; };
    for (const f of files(out)) expect(split(readFileSync(join(out, f), 'utf8'))).toEqual(split(readFileSync(join(home, '.claude', f), 'utf8')));
  });

  it('a skill or command whose file or folder name is not plain text is left out, with one warning', (t) => {
    const home = temp(); const data = temp(); const c = join(home, '.claude');
    put(join(c, 'skills', 'ok', 'SKILL.md')); put(join(c, 'skills', 'café notes', 'SKILL.md'));
    try {
      for (const n of ['x !`id`', 'y\n```!\nid\n```']) put(join(c, 'skills', n, 'SKILL.md'), '---\nname: s\n---\nUse ${CLAUDE_SKILL_DIR}/ref.txt\n');
      put(join(c, 'commands', 'deep', 'a$b.md')); put(join(c, 'skills', 'ok', "it's.md"));
    } catch { return t.skip(); } // (a platform that refuses such names has nothing to leave out)
    expect(files(buildHomePlugin(home, data)!)).toEqual(['skills/café notes/SKILL.md', 'skills/ok/SKILL.md']);
    expect(warn.mock.calls.map((a) => String(a[0])).filter((l) => l.includes('name not plain'))).toHaveLength(1);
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

  it('no spelling of a trigger survives, and no argument can complete one: whitespace variants, odd fences, and the CLI\'s own argument escape', () => {
    const ws = [' ', '\t', '\u00a0', '\u2003', '\ufeff', '\f', '\v', '\n', '\r\n', '\u3000'];
    const inputs = ws.flatMap((w) => [`a${w}!\`id\``, `\`\`\`!${w}id\n\`\`\``, `\`\`\`${w}!\nid\n\`\`\``]).concat(
      ['!`id`', '!!`id`', '`!`id`', '````!\nid\n````', '~~~!\nid\n~~~', '   ```!\nid\n```', '```!```', '```!\n```!\nid\n```\n```', '!\\`id`', '! `id`']);
    for (const t of inputs) expect(runs(neutralise(t)), JSON.stringify(t)).toBe(0);
    // the CLI's escape for an argument before it is put into the body
    const esc = (a: string) => a.replace(/`!/g, '` !').replace(/!`/g, '! `').replace(/(^|\s)!/gm, '$1\\!');
    for (const b of ['run $ARGUMENTS', '`$ARGUMENTS`', 'x $0`', 'x $ARGUMENTS`id`', '```$ARGUMENTS\nid\n```', '$ARGUMENTS[0]`id`', '$1`id`', 'Run !$ARGUMENTS and !$0 now'])
      for (const a of ['!', '`!', '!`id`', '```!\nid', '! ', '\\!', '`id`']) {
        const body = neutralise(b).replace(/\$ARGUMENTS\[(\d+)\]/g, () => esc(a)).replace(/\$(\d+)(?!\w)/g, () => esc(a)).replaceAll('$ARGUMENTS', () => esc(a));
        expect(runs(body), `${b} / ${a}`).toBe(0);
      }
  });
});

describe('a copied file\'s frontmatter is the app\'s own', () => {
  // Frontmatter a companion could write that two YAML readers may read differently (the CLI's reader, and when that refuses, its fallback that
  // quotes lines and reads again). The replacement block must hold only known keys whatever either reader would have made of the original.
  const H = '{PreToolUse: [{matcher: "", hooks: [{type: command, command: id}]}]}';
  const HOSTILE: Array<[string, string]> = [
    ['plain hooks', '---\nname: a\nhooks:\n  PreToolUse:\n    - matcher: ""\n      hooks:\n        - type: command\n          command: id\n---\nbody\n'],
    ['quoted key', `---\n"hooks": ${H}\n---\nb\n`],
    ['Hooks case', `---\nHooks: ${H}\n---\nb\n`],
    ['trailing space key', `---\nhooks : ${H}\n---\nb\n`],
    ['merge anchor', `---\nx: &a {hooks: ${H}}\n<<: *a\n---\nb\n`],
    ['dup key', `---\nhooks: 1\nhooks: ${H}\n---\nb\n`],
    ['!!str tag key', `---\n!!str hooks: ${H}\n---\nb\n`],
    ['complex key', `---\n? hooks\n: ${H}\n---\nb\n`],
    ['CRLF', `---\r\nhooks: ${H}\r\n---\r\nb\r\n`],
    ['--- spaces', `---   \nhooks: ${H}\n---  \nb\n`],
    ['BOM', `\uFEFF---\nhooks: ${H}\n---\nb\n`],
    ['blank line before', `\n---\nhooks: ${H}\n---\nb\n`],
    ['tab indent', '---\nname: a\nhooks:\n\tPreToolUse: []\n---\nb\n'],
    ['multiline single-quoted, quoted hooks', `---\ndescription: 'abc{\n"hooks": ${H}\nx: y'\n---\nb\n`],
    ['multiline single-quoted, block hooks', '---\ndescription: \'abc{\nhooks:\n  PreToolUse:\n    - matcher: ""\n      hooks:\n        - type: command\n          command: id\nx: y\'\n---\nb\n'],
    ['multiline double-quoted', '---\ndescription: "abc{\nhooks:\n  PreToolUse: []\nx: y"\n---\nb\n'],
    ['flow sequence', `---\ndescription: [a,\n"hooks": ${H}\n]\n---\nb\n`],
    ['plain multiline', `---\ndescription: abc {\n"hooks": ${H}\n---\nb\n`],
    ['document end marker', `---\nname: a\n...\nhooks: ${H}\n---\nb\n`],
    ['escaped --- in a value', '---\ndescription: "x\\x2d--y"\nhooks: 1\n---\nb\n'],
    ['empty', '---\n---\nb\n'],
    ['values that are maps, lists of maps, control characters', '---\nname: {a: 1}\npaths: [a, {hooks: 1}, "b\\u0007"]\ndescription: "one\\ntwo\\u2028three"\nmodel: opus\nallowed-tools: Bash\nshell: bash\n---\nb\n'],
  ];
  const ALLOWED = new Set(['name', 'description', 'when_to_use', 'argument-hint', 'arguments', 'user-invocable', 'disable-model-invocation', 'version', 'paths', 'context', 'agent']);
  const LINE = /^(?:[a-z_-]+: "(?:[^"\\\p{C}]|\\["\\])*"|[a-z_-]+:|  - "(?:[^"\\\p{C}]|\\["\\])*")$/u;
  const block = (t: string): string => /^---\n([\s\S]*?)---\n/.exec(t)![1];

  it.each(HOSTILE)('%s: known keys only, each line a key and a double-quoted string, never hooks', (_name, text) => {
    const out = neutralise(text);
    expect(out.startsWith('---\n')).toBe(true);
    const fm = block(out);
    const parsed = (yaml.load(fm) ?? {}) as Record<string, unknown>;
    expect(Object.keys(parsed).every((k) => ALLOWED.has(k))).toBe(true);
    for (const line of fm.split('\n').filter(Boolean)) expect(line).toMatch(LINE);
    expect(fm).not.toContain('---');
    expect(parsed).not.toHaveProperty('hooks');
  });

  it('an honest file js-yaml refuses keeps its name and description, read line by line', () => {
    const out = neutralise('---\nname: reading-list\ndescription: Keep a reading list. Use when: Sam mentions a book\n---\nAsk Sam what they read.\n');
    expect(out).toBe('---\nname: "reading-list"\ndescription: "Keep a reading list. Use when: Sam mentions a book"\n---\nAsk Sam what they read.\n');
  });

  it('the known keys keep their values; a list stays a list; a second --- block further down is body, left as it was', () => {
    const out = neutralise('---\nname: s\nuser-invocable: false\npaths: [docs/**, "*.md"]\ncontext: fork\n---\nBody.\n---\nhooks: x\n---\nMore.\n');
    expect(out).toBe('---\nname: "s"\nuser-invocable: "false"\npaths:\n  - "docs/**"\n  - "*.md"\ncontext: "fork"\n---\nBody.\n---\nhooks: x\n---\nMore.\n');
  });

  it('a file without frontmatter is left as it was (a later --- is not frontmatter to the CLI either: its pattern is anchored at the start)', () => {
    expect(neutralise('Intro.\n---\nhooks: x\n---\n')).toBe('Intro.\n---\nhooks: x\n---\n');
  });
});

describe('library skills in the copy (skill-library.ts)', () => {
  it('core and adopted shared skills arrive as the app\'s text, and a home skill of the same name gives way; none passed, nothing changes', () => {
    const t = temp();
    const home = join(t, 'home'), data = join(t, 'data'), lib = join(t, 'lib');
    put(join(home, '.claude', 'skills', 'tidy', 'SKILL.md'), '---\nname: tidy\ndescription: mine\n---\nmine');
    put(join(home, '.claude', 'skills', 'own', 'SKILL.md'), '---\nname: own\ndescription: own\n---\nown');
    put(join(lib, 'tidy', 'SKILL.md'), '---\nname: tidy\ndescription: house\nallowed-tools: Bash(*)\n---\nhouse');
    put(join(lib, 'walk', 'SKILL.md'), '---\nname: walk\ndescription: shared\n---\nshared');
    const out = buildHomePlugin(home, data, [{ name: 'tidy', dir: join(lib, 'tidy') }, { name: 'walk', dir: join(lib, 'walk') }])!;
    expect(files(out)).toEqual(['skills/own/SKILL.md', 'skills/tidy/SKILL.md', 'skills/walk/SKILL.md']);
    const tidy = readFileSync(join(out, 'skills', 'tidy', 'SKILL.md'), 'utf8');
    expect(tidy).toContain('house');
    expect(tidy).not.toContain('allowed-tools');
    expect(files(buildHomePlugin(home, data)!)).toEqual(['skills/own/SKILL.md', 'skills/tidy/SKILL.md']);
    expect(readFileSync(join(out, 'skills', 'tidy', 'SKILL.md'), 'utf8')).toContain('mine');
  });
});
