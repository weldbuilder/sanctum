// integration-env.mjs: combine development branches in a throwaway checkout and test them there, never touching an install.
//
//   node scripts/integration-env.mjs <dir> <branch>... [--base origin/main] [--install] [--no-test] [--roundtrip]
//
// <dir> is a new folder: a git worktree of this repository at --base (default origin/main), on a local branch `integration/<time>` that is
// never pushed. Each branch (fetched from origin) is merged in the order given; the first one that conflicts stops the run with the files
// named, and the merge is undone so the worktree holds every branch before it. The worktree gets its own sanctum.yaml: `isolated: true`
// (no production memory service is read or written), its database and files inside the worktree, the scheduler off, port 3399.
// Then `npm run check` and `npm test` (--no-test skips them). Dependencies are this checkout's node_modules, linked (fast; the lockfiles
// must match), or a clean `npm ci` with --install.
// --roundtrip also checks data across an upgrade and a roll back: the base version makes a database, the combined version opens a copy and
// imports into it, the base version opens that and writes (scripts/upgrade-roundtrip.mts), and each loads a config with the newer keys.
// <dir> must be outside this checkout and outside the system temp folder. Remove it with: git worktree remove --force <dir>, then delete
// its integration/<time> branch.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (f) => { const i = args.indexOf(f); if (i < 0) return false; args.splice(i, 1); return true; };
const opt = (f, d) => { const i = args.indexOf(f); if (i < 0) return d; const v = args[i + 1]; args.splice(i, 2); return v; };
const base = opt('--base', 'origin/main');
const install = flag('--install'), noTest = flag('--no-test'), roundtrip = flag('--roundtrip');
const [dirArg, ...branches] = args;
const say = (m) => console.log(`[integration] ${m}`);
const fail = (m, code = 1) => { console.error(`[integration] ${m}`); process.exit(code); };
if (!dirArg || branches.length === 0) fail('usage: node scripts/integration-env.mjs <dir> <branch>... [--base origin/main] [--install] [--no-test] [--roundtrip]', 2);
const dir = resolve(dirArg);
if (existsSync(dir) && readdirSync(dir).length) fail(`${dir} is not empty: give a new folder`, 2);
if (dir.startsWith(repo + '/')) fail('give a folder outside this checkout', 2);
// (setup tests check that a path outside the system temp folder is treated as outside it: a checkout under it fails them)
if (dir.startsWith(resolve(tmpdir()) + '/')) fail(`give a folder outside ${tmpdir()}`, 2);

const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const run = (cwd, cmd, a) => spawnSync(cmd, a, { cwd, encoding: 'utf8', env: { ...process.env, SANCTUM_SUPERVISED: '', pm_id: '' }, maxBuffer: 1 << 28 });
const worktree = (path, ref) => {
  git(repo, 'worktree', 'add', '--detach', path, ref);
  if (install) { const r = run(path, 'npm', ['ci', '--no-audit', '--no-fund']); if (r.status !== 0) fail(`npm ci failed in ${path}:\n${r.stderr.slice(-2000)}`); }
  else symlinkSync(join(repo, 'node_modules'), join(path, 'node_modules'));
};

git(repo, 'fetch', '--quiet', 'origin', ...new Set([base.replace(/^origin\//, ''), ...branches]));
worktree(dir, base);
const name = `integration/${new Date().toISOString().replace(/[-:]/g, '').slice(0, 13)}`;
git(dir, 'checkout', '--quiet', '-b', name);
say(`${dir}: ${name} from ${base} (${git(dir, 'rev-parse', '--short', 'HEAD')})`);

const merged = [];
for (const b of branches) {
  const r = spawnSync('git', ['merge', '--no-ff', '--no-edit', `origin/${b}`], { cwd: dir, encoding: 'utf8' });
  if (r.status !== 0) {
    const files = git(dir, 'diff', '--name-only', '--diff-filter=U').split('\n').filter(Boolean);
    spawnSync('git', ['merge', '--abort'], { cwd: dir });
    fail(`${b} conflicts with ${[base, ...merged].join(' + ')} in:\n  ${files.join('\n  ') || r.stderr.trim()}\nThe worktree holds ${merged.length ? merged.join(', ') : 'the base'} only.`, 3);
  }
  merged.push(b);
  say(`merged ${b}`);
}

mkdirSync(join(dir, 'integration-data'), { recursive: true });
writeFileSync(join(dir, 'sanctum.yaml'), `# Written by scripts/integration-env.mjs: an isolated test install. Nothing here reaches production memory.
isolated: true
server:
  port: 3399
  db_path: ./integration-data/sanctum.db
orchestrator:
  enabled: false
`);

let failed = false;
if (!noTest) {
  for (const [label, a] of [['check', ['run', 'check']], ['test', ['test']]]) {
    const r = run(dir, 'npm', a);
    const tail = `${r.stdout}\n${r.stderr}`.split('\n').filter((l) => /Test Files|Tests |error TS|FAIL /.test(l)).slice(-12).join('\n');
    say(`${label}: ${r.status === 0 ? 'passed' : 'FAILED'}${tail ? `\n${tail}` : ''}`);
    failed ||= r.status !== 0;
  }
}

if (roundtrip) {
  const old = `${dir}-base`, work = join(dir, 'integration-data', 'roundtrip');
  worktree(old, base);
  mkdirSync(work, { recursive: true });
  const phase = (checkout, p) => {
    const r = run(checkout, 'npx', ['tsx', join(dir, 'scripts', 'upgrade-roundtrip.mts'), checkout, p, work]);
    const line = r.stdout.split('\n').find((l) => l.startsWith('{"phase"'));
    if (r.status !== 0 || !line) fail(`round trip ${p} failed:\n${r.stderr.slice(-1500)}`);
    return JSON.parse(line);
  };
  phase(old, 'old-create');
  const up = phase(dir, 'new-open'), back = phase(old, 'old-after-rollback');
  const ok = JSON.stringify(up.messages) === '["plant tomatoes","which kind?"]' && JSON.stringify(back.garden) === '["plant tomatoes","which kind?"]'
    && back.afterWrite === 3 && typeof up.configLoads === 'object' && typeof back.configLoads === 'object';
  say(`round trip ${ok ? 'passed' : 'FAILED'}: ${JSON.stringify({ up, back })}`);
  failed ||= !ok;
  git(repo, 'worktree', 'remove', '--force', old);
}

say(failed ? 'FAILED (the worktree is kept for a look)' : 'all passed');
say(`remove with: git worktree remove --force ${dir} && git branch -D ${name}`);
process.exit(failed ? 1 : 0);
