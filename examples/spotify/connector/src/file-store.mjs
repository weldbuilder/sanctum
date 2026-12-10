// Written for Sanctum, 2026: the credential store for platforms with no Keychain or DPAPI (Linux). MIT, like the rest of this folder.
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { mkdir, open, rename, stat, unlink, writeFile } from 'node:fs/promises';

const ACCOUNTS = {
  clientId: 'client-id',
  clientSecret: 'client-secret',
  refreshToken: 'refresh-token',
  redirectUri: 'redirect-uri',
};

const LOCK_STALE_MS = 5000;
const LOCK_WAIT_MS = 8000;

function safeService(service) {
  return String(service).replace(/[^A-Za-z0-9._-]/g, '_');
}

// One JSON file holding the four values as plain text, mode 0600 in a 0700 folder. Nothing is encrypted:
// a key kept beside the file would protect nothing, so the file is as sensitive as a password.
// Errors name the file, never a value (a JSON parse error would quote the text).
export function createFileCredentialAdapter({
  service = process.env.SPOTIFY_KEYCHAIN_SERVICE || 'spotify-local-first-connector',
  directory = process.env.SPOTIFY_CREDENTIAL_DIR || join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), safeService(service)),
} = {}) {
  const storagePath = join(directory, 'credentials.json');
  const lockPath = `${storagePath}.lock`;
  const text = (value) => (typeof value === 'string' && value ? value : null);
  // Opens the file without following a symlink or waiting on a pipe, then checks the OPEN handle (not the path, which could change between a check and the read).
  async function readStore() {
    const folder = await stat(dirname(storagePath)).catch(() => null);
    if (folder && folder.mode & 0o022) throw new Error(`${dirname(storagePath)} can be written by other users. Fix it with: chmod 700 "${dirname(storagePath)}"`);
    let handle;
    try { handle = await open(storagePath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); }
    catch (error) {
      if (error?.code === 'ENOENT') return {};
      if (error?.code === 'EACCES') throw new Error(`Cannot read ${storagePath}: this user may not read it. Fix it with: chmod 600 "${storagePath}" (as the file's owner)`);
      throw new Error(`Cannot read ${storagePath}: ${error?.code === 'ELOOP' ? 'it is a symbolic link' : error?.code ?? 'unknown error'}`);
    }
    try {
      const info = await handle.stat();
      if (!info.isFile()) throw new Error(`${storagePath} is not a regular file`);
      if (process.getuid && info.uid !== process.getuid()) throw new Error(`${storagePath} belongs to another user`);
      if (info.mode & 0o077) throw new Error(`${storagePath} can be read by other users. Fix it with: chmod 600 "${storagePath}"`);
      try {
        const store = JSON.parse(await handle.readFile('utf8'));
        if (store && typeof store === 'object' && !Array.isArray(store)) return store;
      } catch {}
      throw new Error(`${storagePath} is not a valid credential file. Check it, or move it aside and store the credentials again.`);
    } finally { await handle.close(); }
  }
  async function writeStore(store) {
    const temporary = `${storagePath}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, `${JSON.stringify(store, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
      await rename(temporary, storagePath);
    } catch (error) {
      await unlink(temporary).catch(() => {});
      throw new Error(`Cannot write ${storagePath}: ${error?.code ?? 'unknown error'}`);
    }
  }
  // Two processes (the server and a sign-in) must not each read, change and write: the later write would drop the earlier one's field.
  // A lock file made with `wx` serialises them; one older than a few seconds belongs to a crashed holder and is taken over.
  async function locked(work) {
    await mkdir(dirname(storagePath), { recursive: true, mode: 0o700 }).catch((error) => { throw new Error(`Cannot write ${dirname(storagePath)}: ${error?.code ?? 'unknown error'}`); });
    for (const start = Date.now(); ; await sleep(15)) {
      try { await writeFile(lockPath, '', { flag: 'wx', mode: 0o600 }); break; } catch (error) {
        if (error?.code !== 'EEXIST') throw new Error(`Cannot write ${lockPath}: ${error?.code ?? 'unknown error'}`);
        const held = await stat(lockPath).catch(() => null);
        if (held && Date.now() - held.mtimeMs > LOCK_STALE_MS) await unlink(lockPath).catch(() => {});
        else if (Date.now() - start > LOCK_WAIT_MS) throw new Error(`Timed out waiting for ${lockPath}. If no other Spotify command is running, delete that file.`);
      }
    }
    try { return await work(); } finally { await unlink(lockPath).catch(() => {}); }
  }
  return {
    service,
    accounts: ACCOUNTS,
    storage: 'file-0600',
    storagePath,
    async get(account) { return text((await readStore())[account]); },
    async set(account, value) {
      if (typeof value !== 'string' || value.length === 0) throw new Error(`${account} is not configured`);
      await locked(async () => { const store = await readStore(); store[account] = value; await writeStore(store); });
    },
    async delete(account) {
      await locked(async () => {
        const store = await readStore();
        if (!(account in store)) return;
        delete store[account];
        if (Object.keys(store).length === 0) await unlink(storagePath).catch(() => {}); else await writeStore(store);
      });
    },
    async readConfig() {
      const store = await readStore();
      return { clientId: text(store[ACCOUNTS.clientId]), clientSecret: text(store[ACCOUNTS.clientSecret]), refreshToken: text(store[ACCOUNTS.refreshToken]), redirectUri: text(store[ACCOUNTS.redirectUri]) };
    },
    async writeRefreshToken(token) { await this.set(ACCOUNTS.refreshToken, token); },
  };
}
