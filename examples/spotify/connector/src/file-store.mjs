// Written for Sanctum, 2026: the credential store for platforms with no Keychain or DPAPI (Linux). MIT, like the rest of this folder.
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';

const ACCOUNTS = {
  clientId: 'client-id',
  clientSecret: 'client-secret',
  refreshToken: 'refresh-token',
  redirectUri: 'redirect-uri',
};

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
  async function readStore() {
    let info;
    try { info = await stat(storagePath); }
    catch (error) { if (error?.code === 'ENOENT') return {}; throw new Error(`Cannot read ${storagePath}: ${error?.code ?? 'unknown error'}`); }
    if (info.mode & 0o077) throw new Error(`${storagePath} can be read by other users. Fix it with: chmod 600 "${storagePath}"`);
    try {
      const store = JSON.parse(await readFile(storagePath, 'utf8'));
      if (store && typeof store === 'object' && !Array.isArray(store)) return store;
    } catch {}
    throw new Error(`${storagePath} is not a valid credential file. Delete it and store the credentials again.`);
  }
  async function writeStore(store) {
    await mkdir(dirname(storagePath), { recursive: true, mode: 0o700 });
    const temporary = `${storagePath}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, `${JSON.stringify(store, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
      await rename(temporary, storagePath);
    } catch (error) {
      await unlink(temporary).catch(() => {});
      throw new Error(`Cannot write ${storagePath}: ${error?.code ?? 'unknown error'}`);
    }
  }
  return {
    service,
    accounts: ACCOUNTS,
    storage: 'file-0600',
    storagePath,
    async get(account) { return (await readStore())[account] || null; },
    async set(account, value) {
      if (typeof value !== 'string' || value.length === 0) throw new Error(`${account} is not configured`);
      const store = await readStore(); store[account] = value; await writeStore(store);
    },
    async delete(account) {
      const store = await readStore();
      if (!(account in store)) return;
      delete store[account];
      if (Object.keys(store).length === 0) { await unlink(storagePath).catch(() => {}); return; }
      await writeStore(store);
    },
    async readConfig() {
      const store = await readStore();
      return { clientId: store[ACCOUNTS.clientId] || null, clientSecret: store[ACCOUNTS.clientSecret] || null, refreshToken: store[ACCOUNTS.refreshToken] || null, redirectUri: store[ACCOUNTS.redirectUri] || null };
    },
    async writeRefreshToken(token) { await this.set(ACCOUNTS.refreshToken, token); },
  };
}
