// A personalised install through real updates (scripts/updater-core.mjs) and roll backs: every file that is the person's or the companion's
// must come out byte for byte, wherever the docs allow it to live. Demo names are Echo and Sam.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { runRollback, runUpdate, selfUpdateSupport } from './updater-core.mjs';
import { appFiles, fakeFetch, fakeRepo, git, read, settings, write } from './__fixtures__/fake-release.mjs';

let tmp;
beforeEach(() => { tmp = mkdtempSync(join(tmpdir(), 'upgrade-personal-')); });
afterEach(() => { rmSync(tmp, { recursive: true, force: true }); });

/** path → sha256 of every file under `dirs` (each a folder or a file). */
function snapshot(base, dirs) {
  const out = {};
  const walk = (p) => {
    if (!existsSync(p)) return;
    if (lstatSync(p).isDirectory()) { for (const n of readdirSync(p)) walk(join(p, n)); return; }
    out[relative(base, p)] = createHash('sha256').update(readFileSync(p)).digest('hex');
  };
  for (const d of dirs) walk(join(base, d));
  return out;
}

/** A companion home with identity, journal, notes, a frame, a skill of its own (both trees) and a workshop file. */
function personalHome(dir) {
  write(dir, 'identity/companion.md', 'Echo, as Sam knows them.\n');
  write(dir, 'identity/profile.md', 'Sam: tea, not coffee.\n');
  write(dir, 'journal/2026-12-14.md', 'A long day of building.\n');
  write(dir, 'notes/plans.md', 'the greenhouse\n');
  write(dir, 'config/companion-claude.md', 'my own frame\n');
  write(dir, 'HANDOFF.md', 'where we left off\n');
  write(dir, '.claude/skills/garden-log/SKILL.md', '---\nname: garden-log\n---\nLog the garden.\n');
  write(dir, '.agents/skills/garden-log/SKILL.md', '---\nname: garden-log\n---\nLog the garden.\n');
}

describe('a git checkout', () => {
  let app, release;
  beforeEach(() => { ({ app, release } = fakeRepo(tmp)); });

  it('root home: companion files at the app root (agent.cwd ".") and a tenants/ folder inside it do not stop an update', async () => {
    personalHome(app);
    write(app, 'tenants/sam/tenant.yaml', 'hosts: []\n');
    write(app, 'tenants/sam/home/identity/companion.md', 'a second companion\n');
    write(app, 'tenants/sam/data/sanctum.db', 'tenant db');
    write(app, 'tenants/sam/.env', 'ANTHROPIC_API_KEY=sk-demo\n');
    const mine = ['identity', 'journal', 'notes', 'config', 'HANDOFF.md', '.claude/skills/garden-log', '.agents', 'tenants'];
    const before = snapshot(app, mine);
    expect(git(app, 'status', '--porcelain')).toBe('');
    release('1.1.0', { 'README.md': 'v1.1\n' });
    const r = await runUpdate({ root: app, settings, fetchFn: fakeFetch('1.1.0') });
    expect(r).toMatchObject({ from: '1.0.0', to: '1.1.0', mode: 'git' });
    expect(read(app, 'README.md')).toBe('v1.1\n');
    expect(snapshot(app, mine)).toEqual(before);
  });

  it('personalised: home, data, secrets, a commented sanctum.yaml, plugins and tenants outside the app survive an update and a rollback byte for byte', async () => {
    const home = join(tmp, 'companion-home'), plugins = join(tmp, 'my-plugins'), tenants = join(tmp, 'tenants');
    personalHome(home);
    write(home, 'workshop/projects.json', '{"projects":[{"id":"p1","title":"greenhouse sensors"}]}');
    write(plugins, 'garden/plugin.json', '{"name":"garden"}');
    write(tenants, 'sam/tenant.yaml', 'hosts: []\n');
    write(tenants, 'sam/home/identity/companion.md', 'a second companion\n');
    write(app, 'sanctum.yaml', `# Echo's install\nidentity:\n  companion_name: Echo   # the name\n  user_name: Sam\nagent:\n  cwd: "${home}"\n  provider: dsh\nplugins:\n  dir: "${plugins}"\ntenants:\n  dir: "${tenants}"\n  auth: household\n`);
    write(app, '.env', 'ANTHROPIC_API_KEY=sk-demo\nREVIEN_URL=http://127.0.0.1:7700\n');
    write(app, '.mcp.json', '{"mcpServers":{"garden":{"command":"garden-mcp"}}}');
    write(app, 'data/sanctum.db', 'the database: threads, schedules, consent, the skill ledger');
    write(app, 'data/identity/ledger.json', '{"ratified":"abc"}');
    write(app, 'data/skill-library/ledger.jsonl', '{"event":"publish","tier":"core","name":"garden-log","version":1}\n');
    write(app, 'data/skill-library/core/garden-log/v1/SKILL.md', '---\nname: garden-log\n---\nLog the garden.\n');
    write(app, 'data/skill-library/proposals/p1/SKILL.md', '---\nname: sky-notes\n---\nA proposal.\n');
    write(app, 'data/files/upload-1.png', 'png bytes');
    write(app, 'prompts/wakes/morning.md', 'my own wake prompt\n');
    const inApp = ['sanctum.yaml', '.env', '.mcp.json', 'data', 'prompts/wakes'];
    const beforeApp = snapshot(app, inApp), beforeOut = snapshot(tmp, ['companion-home', 'my-plugins', 'tenants']);
    expect(git(app, 'status', '--porcelain')).toBe('');

    release('1.1.0', { 'README.md': 'v1.1\n', 'companion-home/identity/companion.md': 'a new starter\n' });
    await runUpdate({ root: app, settings: { ...settings, cwd: home }, fetchFn: fakeFetch('1.1.0') });
    expect(read(app, 'README.md')).toBe('v1.1\n');
    expect(snapshot(app, inApp)).toEqual(beforeApp);
    expect(snapshot(tmp, ['companion-home', 'my-plugins', 'tenants'])).toEqual(beforeOut);

    await runRollback({ root: app });
    expect(read(app, 'README.md')).toBe('v1\n');
    expect(read(app, 'node_modules/built.txt')).toBe('1.0.0');
    expect(snapshot(app, inApp)).toEqual(beforeApp);
    expect(snapshot(tmp, ['companion-home', 'my-plugins', 'tenants'])).toEqual(beforeOut);
  });
});

describe('a downloaded folder', () => {
  it.skipIf(!selfUpdateSupport(tmpdir()).ok)('tarball: a home inside the app, data, secrets and tenants inside it keep every file through an update', async () => {
    const app = join(tmp, 'app');
    appFiles(app, '1.0.0', { 'README.md': 'v1\n', 'companion-home/identity/companion.md': 'starter\n' });
    execFileSync('node', ['build.js'], { cwd: app });
    personalHome(join(app, 'home'));
    write(app, 'sanctum.yaml', '# mine\nagent:\n  cwd: ./home\n');
    write(app, '.env', 'ANTHROPIC_API_KEY=sk-demo\n');
    write(app, 'data/sanctum.db', 'db');
    write(app, 'tenants/sam/home/identity/companion.md', 'a second companion\n');
    const mine = ['home', 'sanctum.yaml', '.env', 'data', 'tenants'];
    const before = snapshot(app, mine);
    // The release as GitHub would send it: one top folder, tracked files only, some of them under names the person also uses.
    const src = join(tmp, 'src', 'sanctum-main');
    appFiles(src, '1.1.0', { 'README.md': 'v1.1\n', 'companion-home/identity/companion.md': 'new starter\n', 'home/identity/companion.md': 'NOT YOURS', 'sanctum.yaml': 'OVERWRITE' });
    const archive = join(tmp, 'release.tar.gz');
    execFileSync('tar', ['-czf', archive, '-C', join(tmp, 'src'), 'sanctum-main']);
    await runUpdate({ root: app, settings: { ...settings, cwd: './home' }, fetchFn: fakeFetch('1.1.0', archive) });
    expect(read(app, 'README.md')).toBe('v1.1\n');
    expect(snapshot(app, mine)).toEqual(before);
  });
});
