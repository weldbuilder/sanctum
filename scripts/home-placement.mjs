// Where the companion's own files are, against the app folder that an update replaces (docs/UPGRADING.md, "Where your files live").
// A git update refuses a checkout with local changes, so companion files that git would list stop every update; a downloaded
// (tarball) install only writes tracked files and skips the home, so it is never blocked. Shared by the doctor, the updater and move-home.
import { spawnSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

/** The shipped starter home: a template that setup copies out, never a live home (an update rewrites it). */
export const TEMPLATE_HOME = 'companion-home';
/** The companion's own files under agent.cwd "." (packages/backend/src/services/consent/tools.ts HOME_PATHS, the template aside; a test keeps them equal). */
export const ROOT_HOME_PATHS = Object.freeze(['identity', 'journal', 'archive', 'notes', 'config', 'HANDOFF.md', 'AGENTS.md', '.claude/skills', '.agents/skills']);
export const MOVE_HINT = 'Move the companion\'s home out of the app folder with: npm run move-home -- <folder outside the app> (a dry run; add --apply to move). See docs/UPGRADING.md.';

const real = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };

/** `dir` relative to the app folder (posix separators; '' for the app folder itself), or null when it is outside. */
export function insideApp(root, dir) {
  const rel = relative(real(root), real(dir));
  if (rel.startsWith('..') || isAbsolute(rel)) return null;
  return rel.split(sep).join('/');
}

/** The files in `dir` that would stop a git update: what `git status` lists there (untracked included). [] when `dir` is outside the app or
 *  the app is not a git checkout. The app folder itself as `dir` means the companion's own paths in it, not the app's code. */
export function blockingFiles(root, dir) {
  const rel = insideApp(root, dir);
  if (rel === null || !existsSync(join(root, '.git'))) return [];
  const specs = rel === '' ? ROOT_HOME_PATHS : [rel];
  const r = spawnSync('git', ['status', '--porcelain', '--untracked-files=all', '--', ...specs], { cwd: root, encoding: 'utf-8' });
  return r.status === 0 ? r.stdout.split(/\r?\n/).filter(Boolean).map((l) => l.slice(3)) : [];
}
