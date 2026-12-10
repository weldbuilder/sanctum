import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({ provider: 'claude', seen: null as any }));
vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  query: (p: any) => { h.seen = p; return (async function* () {})(); },
  AbortError: class extends Error {}, listSessions: async () => [],
}));
vi.mock('../../config.js', () => ({ getSanctumConfig: () => ({}), activeProviderName: () => h.provider }));
vi.mock('./codex.js', () => ({ codexQuery: () => (async function* () {})() }));
vi.mock('./dsh.js', () => ({ dshQuery: () => (async function* () {})() }));

import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { childEnv } from './child-env.js';
import { query } from './index.js';

const LOCK = { GIT_CONFIG_COUNT: '3', GIT_CONFIG_KEY_0: 'core.fsmonitor', GIT_CONFIG_VALUE_0: 'false', GIT_CONFIG_KEY_1: 'safe.bareRepository', GIT_CONFIG_VALUE_1: 'explicit',
  GIT_CONFIG_KEY_2: 'log.showSignature', GIT_CONFIG_VALUE_2: 'false', GIT_OPTIONAL_LOCKS: '0', CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS: '1' };

describe('childEnv', () => {
  it('drops MIND_API_KEY, keeps everything else, adds the git lock, without touching the source', () => {
    const src = { MIND_API_KEY: 'secret', PATH: '/bin', OPENAI_API_KEY: 'o', EMPTY: undefined };
    const out = childEnv(src);
    expect(out).toEqual({ PATH: '/bin', OPENAI_API_KEY: 'o', EMPTY: undefined, ...LOCK });
    expect(src.MIND_API_KEY).toBe('secret');
  });
  it('config the operator already passes through the environment is kept, and the lock comes after it', () => {
    const out = childEnv({ GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'user.name', GIT_CONFIG_VALUE_0: 'Sam' });
    expect(out).toMatchObject({ GIT_CONFIG_COUNT: '4', GIT_CONFIG_KEY_0: 'user.name', GIT_CONFIG_VALUE_0: 'Sam', GIT_CONFIG_KEY_1: 'core.fsmonitor', GIT_CONFIG_KEY_3: 'log.showSignature' });
  });
});

describe('the Claude SDK child', () => {
  beforeEach(() => { h.seen = null; h.provider = 'claude'; vi.stubEnv('MIND_API_KEY', 'mind-secret-1'); vi.stubEnv('SOME_OTHER_VAR', 'kept'); });
  it('gets an env without MIND_API_KEY and with everything else', () => {
    query({ prompt: 'hi', options: { model: 'm' } as any });
    expect(h.seen.options.env.MIND_API_KEY).toBeUndefined();
    expect('MIND_API_KEY' in h.seen.options.env).toBe(false);
    expect(h.seen.options.env.SOME_OTHER_VAR).toBe('kept');
    // Key set, not a named variable: Windows spells PATH as Path.
    expect(Object.keys(h.seen.options.env)).toEqual(expect.arrayContaining(Object.keys(process.env).filter((k) => k.toUpperCase() !== 'MIND_API_KEY')));
    expect(h.seen.options.model).toBe('m');
  });
  it('strips it from an env the caller passed, keeping the caller\'s other entries', () => {
    query({ prompt: 'hi', options: { env: { MIND_API_KEY: 'x', A: '1' } } as any });
    expect(h.seen.options.env).toEqual({ A: '1', ...LOCK });
  });
  it('matches the name case-insensitively (Windows keys are case-insensitive)', () => {
    query({ prompt: 'hi', options: { env: { Mind_Api_Key: 'x', mind_api_key: 'y', B: '2' } } as any });
    expect(h.seen.options.env).toEqual({ B: '2', ...LOCK });
  });
  it('works with no options at all', () => {
    query({ prompt: 'hi' });
    expect('MIND_API_KEY' in h.seen.options.env).toBe(false);
  });
});

// Each forced key, proved against the real git: a home whose repository config names a command, and the read-only calls the Claude CLI makes by
// itself (`git --no-optional-locks status --short`, `git --no-optional-locks log --oneline -n 5`) or a plain `git status`. Without the lock the
// command runs (a marker file appears); with childEnv's environment it does not.
const hasGit = (() => { try { execFileSync('git', ['--version']); return process.platform !== 'win32'; } catch { return false; } })();
describe.skipIf(!hasGit)('the git lock, against the real git', () => {
  const run = (setup: (dir: string, marker: string, git: (...a: string[]) => void) => void, args: string[]) => (lock: boolean): boolean => {
    const dir = mkdtempSync(join(tmpdir(), 'sanctum-gitlock-'));
    try {
      const marker = join(dir, 'marker');
      const base = { PATH: process.env.PATH, HOME: join(dir, 'h'), GIT_CONFIG_NOSYSTEM: '1' };
      mkdirSync(base.HOME);
      const git = (...a: string[]) => { execFileSync('git', ['-c', 'user.name=Sam', '-c', 'user.email=sam@example.invalid', ...a], { cwd: join(dir, 'home'), env: base, stdio: 'ignore' }); };
      mkdirSync(join(dir, 'home'));
      setup(join(dir, 'home'), marker, git);
      rmSync(marker, { force: true });
      try { execFileSync('git', args, { cwd: join(dir, 'home'), env: lock ? childEnv(base) : base, stdio: 'ignore' }); } catch { /* a refusal is fine */ }
      return existsSync(marker);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  };
  const script = (path: string, marker: string) => { writeFileSync(path, `#!/bin/sh\ntouch '${marker}'\n`); chmodSync(path, 0o755); };
  const signed = (dir: string) => {
    // a commit carrying a signature header, so that showing signatures has something to check
    const tree = execFileSync('git', ['mktree'], { cwd: dir, input: '', env: { PATH: process.env.PATH } }).toString().trim();
    const body = `tree ${tree}\nauthor Sam <s@x> 1 +0000\ncommitter Sam <s@x> 1 +0000\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n iQ==\n -----END PGP SIGNATURE-----\n\nsigned\n`;
    return execFileSync('git', ['hash-object', '-t', 'commit', '-w', '--stdin'], { cwd: dir, input: body, env: { PATH: process.env.PATH } }).toString().trim();
  };
  const cases: Array<[string, (dir: string, marker: string, git: (...a: string[]) => void) => void, string[]]> = [
    ['core.fsmonitor: status starts the monitor command', (d, m, git) => { git('init', '-q'); writeFileSync(join(d, 'f'), 'x'); git('add', 'f'); git('config', 'core.fsmonitor', `touch '${m}'; false`); },
      ['--no-optional-locks', 'status', '--short']],
    ['core.fsmonitor through an included file', (d, m, git) => { git('init', '-q'); writeFileSync(join(d, 'f'), 'x'); git('add', 'f'); writeFileSync(join(d, '..', 'inc'), `[core]\n\tfsmonitor = touch '${m}'; false\n`); git('config', 'include.path', join(d, '..', 'inc')); },
      ['--no-optional-locks', 'status', '--short']],
    ['log.showSignature: log starts the signature program', (d, m, git) => { git('init', '-q'); script(join(d, '..', 'gpg'), m); git('config', 'log.showSignature', 'true'); git('config', 'gpg.program', join(d, '..', 'gpg')); git('update-ref', 'HEAD', signed(d)); },
      ['--no-optional-locks', 'log', '--oneline', '-n', '5']],
    ['safe.bareRepository: plain files in the home that look like a bare repository', (d, m, git) => {
      git('init', '-q', '--bare', '.'); script(join(d, '..', 'gpg'), m); git('config', 'log.showSignature', 'true'); git('config', 'gpg.program', join(d, '..', 'gpg'));
      git('update-ref', 'HEAD', signed(d));
    }, ['--no-optional-locks', 'log', '--oneline', '-n', '5']],
    ['GIT_OPTIONAL_LOCKS: a plain status rewrites the index and runs the index hook', (d, m, git) => {
      git('init', '-q'); writeFileSync(join(d, 'f'), 'x'); git('add', 'f'); script(join(d, '.git', 'hooks', 'post-index-change'), m); utimesSync(join(d, 'f'), new Date(2001, 0, 1), new Date(2001, 0, 1));
    }, ['status', '--short']],
  ];
  it.each(cases)('%s', (_name, setup, args) => {
    const go = run(setup, args);
    expect(go(false)).toBe(true);
    expect(go(true)).toBe(false);
  });
  it('the companion\'s own git still works under the lock: init, add, commit, status, log', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sanctum-gitlock-'));
    try {
      const env = childEnv({ PATH: process.env.PATH, HOME: dir, GIT_CONFIG_NOSYSTEM: '1' });
      const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=Echo', '-c', 'user.email=echo@example.invalid', ...a], { cwd: dir, env }).toString();
      git('init', '-q'); writeFileSync(join(dir, 'note.md'), 'hello'); git('add', 'note.md'); git('commit', '-qm', 'note');
      expect(git('status', '--short')).toBe('');
      expect(git('log', '--oneline')).toMatch(/note/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
