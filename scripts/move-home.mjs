// move-home.mjs: move the companion's home out of the app folder, so an update never has to step around it (docs/UPGRADING.md).
//
//   npm run move-home -- <folder outside the app>            a dry run: what would move, and where
//   npm run move-home -- <folder outside the app> --apply    copy, check every byte, point agent.cwd at the new folder, clear the old place
//   npm run move-home -- --undo                              put the last move back
//
// Stop the app first. Nothing is deleted: the old files go to <app>/data/home-moves/<time>/ (and a shipped starter file the companion
// changed is put back to its shipped text after its own copy is kept there), so --undo can restore them. The new folder is a copy and stays.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, rmdirSync, statSync, symlinkSync, utimesSync, writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT_HOME_PATHS, insideApp } from './home-placement.mjs';

const require = createRequire(import.meta.url);
export class MoveError extends Error {}

const expandHome = (p) => (p === '~' ? homedir() : p.startsWith('~/') ? join(homedir(), p.slice(2)) : p);
const posix = (p) => p.split(sep).join('/');
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
const movesDir = (root) => join(root, 'data', 'home-moves');
const CONFIG_NAMES = ['sanctum.yaml', 'sanctum.yml'];

/** Every file and link under `dir` (folders are walked, not listed), as paths relative to `base`. */
function walk(dir, base) {
  const st = lstatSync(dir);
  if (!st.isDirectory()) return [posix(relative(base, dir))];
  return readdirSync(dir).flatMap((n) => walk(join(dir, n), base));
}

/** Where agent.cwd is set, and to what: the environment wins over .env, which wins over sanctum.yaml (the backend's order). */
function cwdSource(root, env) {
  if (env.AGENT_CWD) return { kind: 'process', value: env.AGENT_CWD };
  const envFile = join(root, '.env');
  if (existsSync(envFile)) {
    const m = /^AGENT_CWD=(.*)$/m.exec(readFileSync(envFile, 'utf-8'));
    if (m) return { kind: 'env', file: envFile, value: m[1].trim().replace(/^(["'])(.*)\1$/, '$2') };
  }
  const name = CONFIG_NAMES.find((n) => existsSync(join(root, n)));
  const file = join(root, name ?? CONFIG_NAMES[0]);
  const cfg = name ? require('js-yaml').load(readFileSync(file, 'utf-8')) : null;
  const v = cfg?.agent?.cwd;
  return { kind: 'yaml', file, value: typeof v === 'string' && v.trim() ? v.trim() : '.' };
}

/** `text` (a sanctum.yaml) with agent.cwd set to `value`, every other line and comment as it was. */
export function withAgentCwd(text, value) {
  const q = JSON.stringify(value);
  const lines = text.split('\n');
  const at = lines.findIndex((l) => /^agent:\s*(#.*)?$/.test(l));
  if (at < 0) return `${text.replace(/\n*$/, text ? '\n' : '')}agent:\n  cwd: ${q}\n`;
  let indent = null;
  for (let i = at + 1; i < lines.length; i++) {
    const l = lines[i];
    if (/^\S/.test(l)) break; // the next top-level key
    if (!l.trim() || l.trim().startsWith('#')) continue;
    const own = /^(\s+)/.exec(l)[1];
    indent ??= own;
    const m = own === indent && /^(\s+cwd:\s*)("[^"]*"|'[^']*'|[^\s#]*)(.*)$/.exec(l);
    if (m) { lines[i] = `${m[1]}${q}${m[3]}`; return lines.join('\n'); }
  }
  lines.splice(at + 1, 0, `${indent ?? '  '}cwd: ${q}`);
  return lines.join('\n');
}

/** What a move would do. Throws MoveError when it should not happen. */
export function planMove(root, dest, env = process.env) {
  root = resolve(root);
  const src = cwdSource(root, env);
  if (src.kind === 'process') throw new MoveError(`AGENT_CWD is set in the environment the app starts with (${src.value}). Change it there; this command edits only .env and sanctum.yaml.`);
  const home = resolve(root, expandHome(src.value));
  const rel = insideApp(root, home);
  if (rel === null) throw new MoveError(`the companion's home ${home} is already outside the app folder: nothing to move.`);
  if (!dest) throw new MoveError('say where to: npm run move-home -- <folder outside the app>');
  const to = resolve(expandHome(dest));
  if (insideApp(root, to) !== null) throw new MoveError(`${to} is inside the app folder; choose a folder outside it, for example ~/companion-home.`);
  if (existsSync(to) && readdirSync(to).length) throw new MoveError(`${to} already has files in it; choose a new or empty folder.`);
  // The home's files, relative to the home. At the app root only the companion's own paths are its home; the rest is the app.
  const roots = rel === '' ? ROOT_HOME_PATHS.map((p) => join(home, p)).filter((p) => existsSync(p)) : [home];
  const files = roots.flatMap((p) => walk(p, home));
  if (!files.length) throw new MoveError(`the companion's home ${home} has no files to move.`);
  const git = existsSync(join(root, '.git'));
  const out = (args) => spawnSync('git', args, { cwd: root, encoding: 'utf-8' }).stdout ?? '';
  const appRel = (f) => posix(relative(root, join(home, f)));
  const tracked = new Set(git ? out(['ls-files', '--', ...roots.map((p) => relative(root, p) || '.')]).split('\n').filter(Boolean) : []);
  const changed = new Set(git ? out(['diff', '--name-only', 'HEAD', '--', ...roots.map((p) => relative(root, p) || '.')]).split('\n').filter(Boolean) : []);
  return {
    root, home, to, config: src,
    files: files.map((f) => ({ path: f, tracked: tracked.has(appRel(f)), changed: changed.has(appRel(f)) })),
  };
}

/** The move itself: copy and verify, repoint, then clear the old place into the backup. */
export function applyMove(plan, log = console.log) {
  const { root, home, to, files, config } = plan;
  // 1. Copy, keeping modes and times; check every file's bytes (and every link's target) before anything else changes.
  for (const f of files) {
    const from = join(home, f.path), dest = join(to, f.path);
    mkdirSync(dirname(dest), { recursive: true });
    const st = lstatSync(from);
    if (st.isSymbolicLink()) { symlinkSync(readlinkSync(from), dest); continue; }
    copyFileSync(from, dest);
    chmodSync(dest, st.mode & 0o7777);
    utimesSync(dest, st.atime, st.mtime);
  }
  for (const f of files) {
    const a = join(home, f.path), b = join(to, f.path);
    const same = lstatSync(a).isSymbolicLink() ? readlinkSync(a) === readlinkSync(b) : sha(a) === sha(b);
    if (!same) throw new MoveError(`${f.path} did not copy exactly; nothing in the old home was changed. The partial copy is in ${to}.`);
  }
  log(`copied and checked ${files.length} files into ${to}`);

  // 2. The record --undo reads, then the new agent.cwd.
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backup = join(movesDir(root), stamp);
  mkdirSync(join(backup, 'files'), { recursive: true });
  const configBefore = existsSync(config.file) ? readFileSync(config.file, 'utf-8') : null;
  writeFileSync(join(backup, 'manifest.json'), JSON.stringify({ from: home, to, config: { kind: config.kind, file: config.file, before: configBefore }, files }, null, 2));
  if (config.kind === 'env') {
    writeFileSync(config.file, configBefore.replace(/^AGENT_CWD=.*$/m, `AGENT_CWD=${JSON.stringify(to)}`));
  } else {
    const next = withAgentCwd(configBefore ?? '', to);
    if (require('js-yaml').load(next)?.agent?.cwd !== to) throw new MoveError(`${config.file} could not be updated safely; it was not changed. Set agent.cwd: "${to}" by hand.`);
    writeFileSync(config.file, next);
  }
  log(`agent.cwd is now ${to} (${relative(root, config.file)}; the old text is kept in ${relative(root, backup)})`);

  // 3. Clear the old place. A shipped file the companion never changed stays; its own files move into the backup; a shipped file it changed is
  //    kept in the backup and put back to the shipped text, so the checkout is clean again.
  for (const f of files) {
    if (f.tracked && !f.changed) continue;
    const from = join(home, f.path), keep = join(backup, 'files', f.path);
    mkdirSync(dirname(keep), { recursive: true });
    if (f.tracked) { copyFileSync(from, keep); spawnSync('git', ['checkout', 'HEAD', '--', relative(root, from)], { cwd: root }); }
    else renameSync(from, keep);
  }
  pruneEmpty(home, files);
  log(`the old files are kept in ${relative(root, backup)}. Start the app again; undo with: npm run move-home -- --undo`);
  return { backup };
}

/** Folders the move emptied, deepest first (never the home itself when it is the app folder). */
function pruneEmpty(home, files) {
  const dirs = [...new Set(files.flatMap((f) => { const out = []; let d = dirname(f.path); while (d !== '.') { out.push(d); d = dirname(d); } return out; }))];
  for (const d of dirs.sort((a, b) => b.length - a.length)) { try { rmdirSync(join(home, d)); } catch { /* not empty, or gone */ } }
  try { if (statSync(home).isDirectory()) rmdirSync(home); } catch { /* not empty: the app folder, or a home with shipped files */ }
}

/** Put the last move back: the old files, and the setting as it was. The new folder is left as it is. */
export function undoMove(root, log = console.log) {
  root = resolve(root);
  const done = existsSync(movesDir(root)) ? readdirSync(movesDir(root)).filter((n) => !n.endsWith('.undone')).sort() : [];
  if (!done.length) throw new MoveError('there is no move to undo.');
  const backup = join(movesDir(root), done.at(-1));
  const m = JSON.parse(readFileSync(join(backup, 'manifest.json'), 'utf-8'));
  for (const f of m.files) {
    if (f.tracked && !f.changed) continue;
    const keep = join(backup, 'files', f.path), back = join(m.from, f.path);
    mkdirSync(dirname(back), { recursive: true });
    if (f.tracked) copyFileSync(keep, back); else renameSync(keep, back);
  }
  if (m.config.before === null) writeFileSync(m.config.file, withAgentCwd('', m.from)); else writeFileSync(m.config.file, m.config.before);
  renameSync(backup, `${backup}.undone`);
  log(`the home is ${m.from} again. The copy in ${m.to} was left as it is; delete it when you no longer need it.`);
}

function main(argv) {
  const args = argv.filter((a) => !a.startsWith('--'));
  const flag = (f) => argv.includes(f);
  const rootAt = argv.indexOf('--root');
  const rootArg = rootAt >= 0 ? argv[rootAt + 1] : undefined;
  const root = rootArg ?? join(dirname(fileURLToPath(import.meta.url)), '..');
  const dest = args.find((a) => a !== rootArg);
  try {
    if (flag('--undo')) return undoMove(root);
    const plan = planMove(root, dest);
    const mine = plan.files.filter((f) => !f.tracked || f.changed).length;
    console.log(`The companion's home ${plan.home} goes to ${plan.to}: ${plan.files.length} files (${mine} of them the companion's own or changed; the rest are shipped starter files, copied and left in place).`);
    console.log(`agent.cwd changes in ${plan.config.file}.`);
    if (!flag('--apply')) { console.log('This was a dry run. Stop the app, then run the same command with --apply.'); return; }
    applyMove(plan);
  } catch (e) {
    if (!(e instanceof MoveError)) throw e;
    console.error(`move-home: ${e.message}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
