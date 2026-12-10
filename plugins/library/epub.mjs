// The one place the Library starts another program: parse-ebook.py, run by Python 3 on one EPUB file.
// No shell, a fixed argument list, Python's isolated mode (-I), an absolute script path inside this folder,
// an environment built by hand, a wall-clock limit and a cap on what it may print.
import { execFile } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const script = join(dirname(fileURLToPath(import.meta.url)), 'parse-ebook.py');
// Tried in this order; `py -3` is the Windows launcher.
export const candidates = [['python3'], ['python'], ...(process.platform === 'win32' ? [['py', '-3']] : [])];
export const TIMEOUT_MS = 30_000;
export const MAX_OUTPUT = 16 * 1024 * 1024; // three times the 5 MB of text a book may hold, for the JSON around it
const MISSING_MS = 5 * 60_000; // how long "no Python here" is believed before looking again

const refuse = (message) => Object.assign(new Error(message), { status: 400 });

/** Only what Python needs to start: the app's own environment (keys, tokens) never reaches the child. */
const childEnv = () => ({ PATH: process.env.PATH ?? '', ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}) });

/** The first candidate that is Python 3, as the path of the interpreter itself (not a launcher), or null. */
export async function findPython(commands) {
  for (const [command, ...args] of commands) {
    try {
      const { stdout } = await run(command, [...args, '-I', '-c', 'import sys; print(sys.version_info[0], sys.executable)'], { env: childEnv(), timeout: 3_000, windowsHide: true });
      const [major, ...executable] = stdout.trim().split(' ');
      if (major === '3' && executable.length) return executable.join(' ');
    } catch {
      // not installed, or not runnable: try the next one
    }
  }
  return null;
}

let found; // the interpreter's path, kept for the life of the process
let missingUntil = 0; // after a search that found none: no search again before this time (probing a stub can pop an install dialog on a Mac)

async function interpreter(forget) {
  if (forget) found = undefined;
  if (!found && Date.now() >= missingUntil) {
    found = await findPython(candidates);
    if (!found) missingUntil = Date.now() + MISSING_MS;
  }
  return found;
}

const noPython = () => refuse('EPUB books need Python 3 on this machine. Text and Markdown books work without it.');

/** `start(python)` with the interpreter; if the remembered file is gone or will not run, Python is looked for once more. */
async function withPython(start, commands) {
  const python = commands ? await findPython(commands) : await interpreter();
  if (!python) throw noPython();
  try {
    return await start(python);
  } catch (error) {
    if (commands || (error.code !== 'ENOENT' && error.code !== 'EACCES')) throw error;
    const again = await interpreter(true);
    if (!again) throw noPython();
    return start(again);
  }
}

/** The book in `file` as { title, author, chapters: [{ title, paragraphs }] }, or a refusal with a sentence. `options` is for tests. */
export async function parseEpub(file, { commands, script: path = script, timeout = TIMEOUT_MS, maxOutput = MAX_OUTPUT } = {}) {
  let stdout;
  try {
    ({ stdout } = await withPython((python) => run(python, ['-I', path, 'epub', file], { env: childEnv(), timeout, maxBuffer: maxOutput, killSignal: 'SIGKILL', windowsHide: true }), commands));
  } catch (error) {
    if (error.status) throw error;
    if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw refuse('That book is too large for the Library to read.');
    if (error.killed) throw refuse(`That EPUB took longer than ${timeout / 1000} seconds to read, so it was stopped.`);
    const reason = /^EPUB (.*)/m.exec(error.stderr ?? '')?.[1];
    throw refuse(reason ? `Could not read that EPUB: ${reason}.` : 'Could not read that EPUB. It may be damaged, or not an EPUB file.');
  }
  try {
    return JSON.parse(stdout);
  } catch {
    throw refuse('Could not read that EPUB. It may be damaged, or not an EPUB file.');
  }
}
