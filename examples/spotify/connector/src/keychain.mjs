import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const DEFAULT_SERVICE = 'spotify-local-first-connector';
const ACCOUNTS = {
  clientId: 'client-id',
  clientSecret: 'client-secret',
  refreshToken: 'refresh-token',
  redirectUri: 'redirect-uri',
};

function ensureString(value, label) {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`${label} is not configured`);
  }
  return value;
}

async function security(args, { input } = {}) {
  const options = { maxBuffer: 1024 * 1024 };
  if (input !== undefined) options.input = input;
  return execFileAsync('/usr/bin/security', args, options);
}

function parseKeychainValue(stdout) {
  return String(stdout ?? '').trim();
}

export function createKeychainAdapter({ run = security, service = process.env.SPOTIFY_KEYCHAIN_SERVICE || DEFAULT_SERVICE } = {}) {
  return {
    service,
    accounts: ACCOUNTS,
    async get(account) {
      try {
        const { stdout } = await run(['find-generic-password', '-s', service, '-a', account, '-w']);
        const value = parseKeychainValue(stdout).trim();
        return value.length ? value : null;
      } catch (error) {
        const code = Number(error?.code ?? error?.status);
        const stderr = String(error?.stderr ?? '');
        if (code === 44 || /could not be found/i.test(stderr)) return null;
        throw error;
      }
    },
    async set(account, value) {
      ensureString(value, account);
      await run(['add-generic-password', '-U', '-s', service, '-a', account, '-w', value]);
    },
    async delete(account) {
      try {
        await run(['delete-generic-password', '-s', service, '-a', account]);
      } catch {
        return;
      }
    },
    async readConfig() {
      const [clientId, clientSecret, refreshToken, redirectUri] = await Promise.all([
        this.get(ACCOUNTS.clientId),
        this.get(ACCOUNTS.clientSecret),
        this.get(ACCOUNTS.refreshToken),
        this.get(ACCOUNTS.redirectUri),
      ]);
      return { clientId, clientSecret, refreshToken, redirectUri };
    },
    async writeRefreshToken(token) {
      await this.set(ACCOUNTS.refreshToken, token);
    },
  };
}
