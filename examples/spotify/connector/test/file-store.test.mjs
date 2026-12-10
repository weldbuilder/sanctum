// Written for Sanctum, 2026: tests for the credential file store and for the platform switch.
import test from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtemp, mkdir, readdir, readFile, rm, stat, writeFile, chmod } from 'node:fs/promises';
import { createCredentialAdapter } from '../src/credential-store.mjs';
import { createFileCredentialAdapter } from '../src/file-store.mjs';

const posix = process.platform === 'win32' ? { skip: 'file modes are a POSIX matter' } : {};

async function withFolder(run) {
  const root = await mkdtemp(join(tmpdir(), 'spotify-file-store-'));
  try { await run(join(root, 'creds'), root); } finally { await rm(root, { recursive: true, force: true }); }
}

test('values round-trip through one file and readConfig returns all four', posix, () => withFolder(async (directory) => {
  const store = createFileCredentialAdapter({ directory });
  await store.set('client-id', 'id-1'); await store.set('client-secret', 'secret-1');
  await store.set('redirect-uri', 'http://127.0.0.1:43821/callback'); await store.set('refresh-token', 'refresh-1');
  assert.equal(await store.get('client-id'), 'id-1');
  assert.deepEqual(await store.readConfig(), { clientId: 'id-1', clientSecret: 'secret-1', refreshToken: 'refresh-1', redirectUri: 'http://127.0.0.1:43821/callback' });
  await store.delete('client-secret');
  assert.equal(await store.get('client-secret'), null);
  assert.deepEqual(await readdir(directory), ['credentials.json']);
}));

test('a missing file reads as not configured', posix, () => withFolder(async (directory) => {
  assert.deepEqual(await createFileCredentialAdapter({ directory }).readConfig(), { clientId: null, clientSecret: null, refreshToken: null, redirectUri: null });
}));

test('the file is created 0600 in a 0700 folder', posix, () => withFolder(async (directory) => {
  const store = createFileCredentialAdapter({ directory });
  await store.set('client-id', 'id-1');
  assert.equal((await stat(directory)).mode & 0o777, 0o700);
  assert.equal((await stat(store.storagePath)).mode & 0o777, 0o600);
}));

test('a group- or world-readable file is refused with the fix, and its value is not in the error', posix, () => withFolder(async (directory) => {
  const store = createFileCredentialAdapter({ directory });
  await store.set('refresh-token', 'LEAKY-TOKEN-VALUE');
  await chmod(store.storagePath, 0o644);
  for (const read of [() => store.readConfig(), () => store.get('refresh-token'), () => store.set('client-id', 'x')]) {
    await assert.rejects(read, (error) => /chmod 600/.test(error.message) && !error.message.includes('LEAKY-TOKEN-VALUE'));
  }
  await chmod(store.storagePath, 0o640);
  await assert.rejects(() => store.readConfig(), /chmod 600/);
}));

test('a damaged file and a file in a missing place say nothing of the values', posix, () => withFolder(async (directory) => {
  const store = createFileCredentialAdapter({ directory });
  await mkdir(directory, { mode: 0o700 });
  await writeFile(store.storagePath, '{"refresh-token": "LEAKY-TOKEN-VALUE" oops', { mode: 0o600 });
  await assert.rejects(() => store.readConfig(), (error) => /not a valid credential file/.test(error.message) && !error.message.includes('LEAKY-TOKEN-VALUE'));
  const blocked = createFileCredentialAdapter({ directory: join(store.storagePath, 'inside') }); // its parent is a file
  await assert.rejects(() => blocked.set('refresh-token', 'LEAKY-TOKEN-VALUE'), (error) => /Cannot read/.test(error.message) && !error.message.includes('LEAKY-TOKEN-VALUE'));
}));

test('a failed write says nothing of the value and leaves no temporary file', { skip: process.platform === 'win32' || process.getuid?.() === 0 ? 'needs a user the folder mode can stop (not root)' : false }, () => withFolder(async (directory) => {
  const store = createFileCredentialAdapter({ directory });
  await store.set('client-id', 'id-1');
  await chmod(directory, 0o500);
  try {
    await assert.rejects(() => store.set('refresh-token', 'LEAKY-TOKEN-VALUE'), (error) => /Cannot write/.test(error.message) && !error.message.includes('LEAKY-TOKEN-VALUE'));
  } finally { await chmod(directory, 0o700); }
  assert.deepEqual(await readdir(directory), ['credentials.json']);
}));

test('a rotated refresh token is written back and the other values stay', posix, () => withFolder(async (directory) => {
  const store = createFileCredentialAdapter({ directory });
  await store.set('client-id', 'id-1'); await store.set('refresh-token', 'old');
  await store.writeRefreshToken('rotated');
  assert.deepEqual(await createFileCredentialAdapter({ directory }).readConfig(), { clientId: 'id-1', clientSecret: null, refreshToken: 'rotated', redirectUri: null });
}));

test('concurrent writers leave one complete, private file and no temporary files', posix, () => withFolder(async (directory) => {
  const writers = [createFileCredentialAdapter({ directory }), createFileCredentialAdapter({ directory })];
  await writers[0].set('client-id', 'id-1');
  await Promise.all(Array.from({ length: 40 }, (_, i) => writers[i % 2].writeRefreshToken(`token-${i}`)));
  const parsed = JSON.parse(await readFile(writers[0].storagePath, 'utf8'));
  assert.match(parsed['refresh-token'], /^token-\d+$/);
  assert.equal(parsed['client-id'], 'id-1');
  assert.equal((await stat(writers[0].storagePath)).mode & 0o777, 0o600);
  assert.deepEqual(await readdir(directory), ['credentials.json']);
}));

test('the folder comes from SPOTIFY_CREDENTIAL_DIR, else the config folder under the service name', () => {
  const saved = { dir: process.env.SPOTIFY_CREDENTIAL_DIR, xdg: process.env.XDG_CONFIG_HOME };
  try {
    process.env.SPOTIFY_CREDENTIAL_DIR = join(tmpdir(), 'named-folder');
    assert.equal(createFileCredentialAdapter().storagePath, join(tmpdir(), 'named-folder', 'credentials.json'));
    delete process.env.SPOTIFY_CREDENTIAL_DIR; process.env.XDG_CONFIG_HOME = join(tmpdir(), 'xdg');
    assert.equal(createFileCredentialAdapter({ service: 'a b' }).storagePath, join(tmpdir(), 'xdg', 'a_b', 'credentials.json'));
  } finally {
    for (const [key, value] of [['SPOTIFY_CREDENTIAL_DIR', saved.dir], ['XDG_CONFIG_HOME', saved.xdg]]) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  }
});

test('the platform switch keeps Keychain on macOS and DPAPI on Windows, and uses the file store elsewhere', () => {
  const saved = process.env.SPOTIFY_ACCESS_TOKEN; delete process.env.SPOTIFY_ACCESS_TOKEN;
  try {
    assert.equal(createCredentialAdapter({ platform: 'darwin' }).storage, undefined);
    assert.equal(createCredentialAdapter({ platform: 'darwin' }).service, 'spotify-local-first-connector');
    assert.equal(createCredentialAdapter({ platform: 'win32' }).storage, 'windows-dpapi-current-user');
    for (const platform of ['linux', 'freebsd']) assert.equal(createCredentialAdapter({ platform }).storage, 'file-0600');
  } finally { if (saved !== undefined) process.env.SPOTIFY_ACCESS_TOKEN = saved; }
});
