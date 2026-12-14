// A fake app repository for the update tests: a git origin with releases, a clone of it, GitHub stubbed. No network, no real app.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const GIT_ENV = { ...process.env, GIT_AUTHOR_NAME: 'Sam', GIT_AUTHOR_EMAIL: 'sam@example.test', GIT_COMMITTER_NAME: 'Sam', GIT_COMMITTER_EMAIL: 'sam@example.test', GIT_CONFIG_GLOBAL: '/dev/null' };
export const git = (cwd, ...args) => execFileSync('git', args, { cwd, env: GIT_ENV, encoding: 'utf-8' }).trim();
export function write(root, rel, body) { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), body); }
export const read = (root, rel) => readFileSync(join(root, rel), 'utf-8');

const BUILD_JS = `
const fs = require('fs'), path = require('path');
const v = JSON.parse(fs.readFileSync('package.json', 'utf-8')).version;
for (const [f, body] of [['node_modules/built.txt', v], ['packages/backend/dist/server.js', '// backend ' + v]]) {
  fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body);
}`;
const lock = (v) => JSON.stringify({ name: 'fake', version: v, lockfileVersion: 3, requires: true, packages: { '': { name: 'fake', version: v } } }, null, 2);
const pkg = (v) => JSON.stringify({ name: 'fake', version: v, scripts: { build: 'node build.js' } }, null, 2);
export const settings = { repo: 'echo/sanctum', branch: 'main', cwd: '.', dbPath: './data/sanctum.db' };

/** The app's own files at version `v` (plus `extra`), written into `dir`. */
export function appFiles(dir, v, extra = {}) {
  write(dir, 'package.json', pkg(v)); write(dir, 'package-lock.json', lock(v)); write(dir, 'build.js', BUILD_JS);
  for (const [k, body] of Object.entries(extra)) write(dir, k, body);
}

/** An origin with release 1.0.0 (the real .gitignore and a starter home), and a built clone of it. `release(v, extra)` commits another. */
export function fakeRepo(tmp) {
  const origin = join(tmp, 'origin'), app = join(tmp, 'app');
  mkdirSync(origin);
  git(origin, 'init', '-q', '-b', 'main');
  copyFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', '.gitignore'), join(origin, '.gitignore'));
  const release = (v, extra = {}) => { appFiles(origin, v, extra); git(origin, 'add', '-A'); git(origin, '-c', 'commit.gpgsign=false', 'commit', '-qm', `release ${v}`); };
  release('1.0.0', {
    'companion-home/identity/companion.md': 'starter companion\n', 'companion-home/config/companion-claude.md': 'starter frame\n',
    'companion-home/journal/.keep': '', '.claude/skills/README.md': 'shipped skills\n', 'README.md': 'v1\n',
  });
  git(tmp, 'clone', '-q', origin, app);
  execFileSync('node', ['build.js'], { cwd: app });
  return { origin, app, release };
}

/** GitHub stand-in: the raw package.json says `version`; the download (if any) is `tarball`. */
export const fakeFetch = (version, tarball) => async (url) => {
  if (String(url).includes('raw.githubusercontent')) return { ok: true, status: 200, text: async () => JSON.stringify({ version }) };
  if (tarball && String(url).includes('codeload')) return { ok: true, status: 200, arrayBuffer: async () => readFileSync(tarball) };
  return { ok: false, status: 404 };
};
