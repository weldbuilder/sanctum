// npm run move-home (scripts/move-home.mjs) on a fake app checkout. Demo names are Echo and Sam.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MoveError, applyMove, planMove, undoMove, withAgentCwd } from './move-home.mjs';
import { ROOT_HOME_PATHS } from './home-placement.mjs';
import { runUpdate } from './updater-core.mjs';
import { HOME_PATHS } from '../packages/backend/src/services/consent/tools.ts';
import { fakeFetch, fakeRepo, git, read, settings, write } from './__fixtures__/fake-release.mjs';

const YAML = '# Echo\'s install\nidentity:\n  companion_name: Echo\nagent:\n  # where the companion lives\n  cwd: ./companion-home   # the starter, for now\n  provider: claude\n  codex:\n    cwd: keep-me\n';
let tmp, app, release, dest;
const quiet = () => {};
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'move-home-'));
  ({ app, release } = fakeRepo(tmp));
  dest = join(tmp, 'Echo home');
  write(app, 'sanctum.yaml', YAML);
  write(app, 'companion-home/identity/companion.md', 'Echo, as Sam knows them.\n'); // a shipped file, changed
  write(app, 'companion-home/journal/day-1.md', 'the first day\n'); // the companion's own
  write(app, 'companion-home/.claude/skills/garden-log/SKILL.md', 'Log the garden.\n');
});
afterEach(() => { rmSync(tmp, { recursive: true, force: true }); });

describe('move-home', () => {
  it('a dry run lists the move and changes nothing', () => {
    const status = git(app, 'status', '--porcelain');
    const plan = planMove(app, dest, {});
    expect(plan.home).toBe(join(app, 'companion-home'));
    expect(plan.files.find((f) => f.path === 'identity/companion.md')).toMatchObject({ tracked: true, changed: true });
    expect(plan.files.find((f) => f.path === 'journal/day-1.md')).toMatchObject({ tracked: false });
    expect(plan.files.find((f) => f.path === 'config/companion-claude.md')).toMatchObject({ tracked: true, changed: false });
    expect(existsSync(dest)).toBe(false);
    expect(read(app, 'sanctum.yaml')).toBe(YAML);
    expect(git(app, 'status', '--porcelain')).toBe(status);
  });

  it('--apply copies and checks every file, repoints agent.cwd keeping the comments, leaves a clean checkout that updates, and --undo puts it back', async () => {
    const { backup } = applyMove(planMove(app, dest, {}), quiet);
    expect(read(dest, 'identity/companion.md')).toBe('Echo, as Sam knows them.\n');
    expect(read(dest, 'journal/day-1.md')).toBe('the first day\n');
    expect(read(dest, '.claude/skills/garden-log/SKILL.md')).toBe('Log the garden.\n');
    expect(read(dest, 'config/companion-claude.md')).toBe('starter frame\n');
    expect(read(app, 'sanctum.yaml')).toBe(YAML.replace('cwd: ./companion-home   #', `cwd: ${JSON.stringify(dest)}   #`));
    expect(git(app, 'status', '--porcelain')).toBe('');
    expect(read(backup, 'files/journal/day-1.md')).toBe('the first day\n');
    expect(read(backup, 'files/identity/companion.md')).toBe('Echo, as Sam knows them.\n');

    release('1.1.0', { 'companion-home/identity/companion.md': 'a new starter\n' });
    await runUpdate({ root: app, settings: { ...settings, cwd: dest }, fetchFn: fakeFetch('1.1.0') });
    expect(read(app, 'companion-home/identity/companion.md')).toBe('a new starter\n');
    expect(read(dest, 'identity/companion.md')).toBe('Echo, as Sam knows them.\n');

    git(app, 'reset', '-q', '--hard', 'HEAD~1'); // (back to the release the move was made on, so the undo is compared like for like)
    undoMove(app, quiet);
    expect(read(app, 'sanctum.yaml')).toBe(YAML);
    expect(read(app, 'companion-home/identity/companion.md')).toBe('Echo, as Sam knows them.\n');
    expect(read(app, 'companion-home/journal/day-1.md')).toBe('the first day\n');
    expect(read(dest, 'journal/day-1.md')).toBe('the first day\n'); // the copy stays
    expect(() => undoMove(app, quiet)).toThrow(MoveError);
  });

  it('moves a home at the app root (agent.cwd ".") without touching the app', () => {
    write(app, 'sanctum.yaml', 'agent:\n  cwd: "."\n');
    write(app, 'identity/companion.md', 'Echo\n');
    write(app, 'notes/plans.md', 'the greenhouse\n');
    rmSync(join(app, 'companion-home/journal/day-1.md'));
    applyMove(planMove(app, dest, {}), quiet);
    expect(readdirSync(dest).sort()).toEqual(['.claude', 'identity', 'notes']);
    expect(existsSync(join(app, 'identity'))).toBe(false);
    expect(read(app, 'README.md')).toBe('v1\n');
    expect(read(app, '.claude/skills/README.md')).toBe('shipped skills\n');
  });

  it('refuses a destination inside the app, a home already outside, a non-empty destination, and an AGENT_CWD from the environment', () => {
    expect(() => planMove(app, join(app, 'elsewhere'), {})).toThrow(/inside the app folder/);
    write(dest, 'x.md', 'x');
    expect(() => planMove(app, dest, {})).toThrow(/already has files/);
    expect(() => planMove(app, join(tmp, 'new'), { AGENT_CWD: '/somewhere' })).toThrow(/environment/);
    write(app, 'sanctum.yaml', `agent:\n  cwd: ${JSON.stringify(join(tmp, 'outside'))}\n`);
    expect(() => planMove(app, join(tmp, 'new'), {})).toThrow(/already outside/);
  });

  it('edits AGENT_CWD in .env when that is where it is set', () => {
    write(app, '.env', 'TZ=UTC\nAGENT_CWD=./companion-home\n');
    applyMove(planMove(app, dest, {}), quiet);
    expect(read(app, '.env')).toBe(`TZ=UTC\nAGENT_CWD=${JSON.stringify(dest)}\n`);
    expect(read(app, 'sanctum.yaml')).toBe(YAML);
  });

  it('the CLI is a dry run unless --apply', () => {
    const out = execFileSync('node', [fileURLToPath(new URL('./move-home.mjs', import.meta.url)), dest, '--root', app], { encoding: 'utf-8', env: { ...process.env, AGENT_CWD: '' } });
    expect(out).toMatch(/dry run/);
    expect(existsSync(dest)).toBe(false);
  });
});

describe('withAgentCwd', () => {
  it('sets only agent.cwd: in place, added to an agent block without one, or a new block; nested cwd keys untouched', () => {
    expect(withAgentCwd(YAML, '/h')).toContain('  cwd: "/h"   # the starter, for now\n');
    expect(withAgentCwd(YAML, '/h')).toContain('    cwd: keep-me');
    expect(withAgentCwd('agent:\n  provider: dsh\n', '/h')).toBe('agent:\n  cwd: "/h"\n  provider: dsh\n');
    expect(withAgentCwd('identity:\n  user_name: Sam\n', '/h')).toBe('identity:\n  user_name: Sam\nagent:\n  cwd: "/h"\n');
  });

  it('the companion paths at the app root match the backend list', () => {
    expect([...ROOT_HOME_PATHS].sort()).toEqual(HOME_PATHS.filter((p) => p !== 'companion-home').sort());
  });
});
