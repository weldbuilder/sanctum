// Modified for Sanctum, 2026: other platforms get a credential file store (file-store.mjs) instead of an error.
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { createKeychainAdapter } from './keychain.mjs';
import { createFileCredentialAdapter } from './file-store.mjs';

const ACCOUNTS = {
  clientId: 'client-id',
  clientSecret: 'client-secret',
  refreshToken: 'refresh-token',
  redirectUri: 'redirect-uri',
};

const DPAPI_IMPORT = `Add-Type -AssemblyName System.Security;`;
const PROTECT_SCRIPT = `${DPAPI_IMPORT}$value=[Console]::In.ReadToEnd();$bytes=[Text.Encoding]::UTF8.GetBytes($value);$protected=[Security.Cryptography.ProtectedData]::Protect($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser);[Console]::Out.Write([Convert]::ToBase64String($protected))`;
const UNPROTECT_SCRIPT = `${DPAPI_IMPORT}$value=[Console]::In.ReadToEnd();$protected=[Convert]::FromBase64String($value);$bytes=[Security.Cryptography.ProtectedData]::Unprotect($protected,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser);[Console]::Out.Write([Text.Encoding]::UTF8.GetString($bytes))`;

function ensureValue(value, label) {
  if (typeof value !== 'string' || value.length === 0) throw new Error(`${label} is not configured`);
}

function safeService(service) {
  return String(service).replace(/[^A-Za-z0-9._-]/g, '_');
}

export function createPowerShellRunner({ spawnProcess = spawn, timeoutMs = 30_000 } = {}) {
  return (script, input) => new Promise((resolve, reject) => {
    let child;
    try {
      child = spawnProcess('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (error) {
      reject(error);
      return;
    }

    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error); else resolve(value);
    };
    const timer = setTimeout(() => {
      child.kill?.();
      finish(new Error('Windows DPAPI PowerShell process timed out'));
    }, timeoutMs);

    child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('error', (error) => finish(error));
    child.on('close', (code) => {
      if (code === 0) finish(null, stdout);
      else finish(new Error(`Windows DPAPI PowerShell process failed with exit code ${code}: ${stderr.trim() || 'no error text'}`));
    });
    child.stdin.on('error', (error) => finish(error));

    // child_process.execFile ignores an `input` option in asynchronous mode.
    // Write the credential only to stdin and close it so ReadToEnd() completes.
    child.stdin.end(String(input), 'utf8');
  });
}

const defaultPowerShell = createPowerShellRunner();

export function createWindowsCredentialAdapter({
  service = process.env.SPOTIFY_KEYCHAIN_SERVICE || 'spotify-local-first-connector',
  storagePath = join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), safeService(service), 'credentials.json'),
  runPowerShell = defaultPowerShell,
} = {}) {
  async function readStore() {
    try { return JSON.parse(await readFile(storagePath, 'utf8')); }
    catch (error) { if (error?.code === 'ENOENT') return {}; throw error; }
  }
  async function writeStore(store) {
    await mkdir(dirname(storagePath), { recursive: true });
    const temporary = `${storagePath}.${process.pid}.tmp`;
    await writeFile(temporary, `${JSON.stringify(store, null, 2)}\n`, { mode: 0o600 });
    await rename(temporary, storagePath);
  }
  return {
    service,
    accounts: ACCOUNTS,
    storage: 'windows-dpapi-current-user',
    storagePath,
    async get(account) {
      const encrypted = (await readStore())[account];
      if (!encrypted) return null;
      return runPowerShell(UNPROTECT_SCRIPT, encrypted);
    },
    async set(account, value) {
      ensureValue(value, account);
      const encrypted = String(await runPowerShell(PROTECT_SCRIPT, value)).trim();
      ensureValue(encrypted, `${account} encrypted value`);
      const store = await readStore(); store[account] = encrypted; await writeStore(store);
    },
    async delete(account) {
      const store = await readStore();
      if (!(account in store)) return;
      delete store[account];
      if (Object.keys(store).length === 0) { await unlink(storagePath).catch(() => {}); return; }
      await writeStore(store);
    },
    async readConfig() {
      const [clientId, clientSecret, refreshToken, redirectUri] = await Promise.all([
        this.get(ACCOUNTS.clientId), this.get(ACCOUNTS.clientSecret), this.get(ACCOUNTS.refreshToken), this.get(ACCOUNTS.redirectUri),
      ]);
      return { clientId, clientSecret, refreshToken, redirectUri };
    },
    async writeRefreshToken(token) { await this.set(ACCOUNTS.refreshToken, token); },
  };
}

export function createCredentialAdapter(options = {}) {
  if (process.env.SPOTIFY_ACCESS_TOKEN) {
    return {
      service: 'oauth-bearer-from-mcp-client', accounts: ACCOUNTS, storage: 'none',
      async get() { return null; },
      async set() { throw new Error('Bearer-token mode does not store credentials'); },
      async delete() {},
      async readConfig() { return { clientId: null, clientSecret: null, refreshToken: null, redirectUri: null }; },
      async writeRefreshToken() { throw new Error('Bearer-token mode does not store refresh tokens'); },
    };
  }
  const platform = options.platform || process.platform;
  if (platform === 'darwin') return createKeychainAdapter(options);
  if (platform === 'win32') return createWindowsCredentialAdapter(options);
  return createFileCredentialAdapter(options);
}
