// Written for Sanctum, 2026: tests for the credential file store and for the platform switch.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdtemp, mkdir, readdir, readFile, rm, stat, writeFile, chmod, chown, symlink, utimes } from 'node:fs/promises';
import { createCredentialAdapter } from '../src/credential-store.mjs';
import { createFileCredentialAdapter } from '../src/file-store.mjs';
import { createSpotifyClient } from '../src/client.mjs';

const posix = process.platform === 'win32' ? { skip: 'file modes are a POSIX matter' } : {};

async function withFolder(run) {
  const root = await mkdtemp(join(tmpdir(), 'spotify-file-store-'));
  try { return await run(join(root, 'creds'), root); } finally { await rm(root, { recursive: true, force: true }); }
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
  await assert.rejects(() => blocked.readConfig(), (error) => /Cannot read/.test(error.message));
  await assert.rejects(() => blocked.set('refresh-token', 'LEAKY-TOKEN-VALUE'), (error) => /Cannot write/.test(error.message) && !error.message.includes('LEAKY-TOKEN-VALUE'));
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

// Each child rewrites its own field N times with an increasing value; whichever read-modify-write loses a race would leave an older value behind.
const WRITER = `const [url, directory, field, rounds] = process.argv.slice(1);
const { createFileCredentialAdapter } = await import(url);
const store = createFileCredentialAdapter({ directory });
for (let i = 0; i < Number(rounds); i++) await store.set(field, 'value-' + i);`;
const exited = (child) => new Promise((resolve) => child.on('close', resolve));

test('two processes writing different fields both keep their last value, every time', posix, async () => {
  for (let trial = 0; trial < 5; trial++) await withFolder(async (directory) => {
    const url = pathToFileURL(fileURLToPath(new URL('../src/file-store.mjs', import.meta.url))).href;
    const run = (field) => spawn(process.execPath, ['--input-type=module', '-e', WRITER, url, directory, field, '25'], { stdio: 'inherit' });
    const codes = await Promise.all([exited(run('refresh-token')), exited(run('client-id'))]);
    assert.deepEqual(codes, [0, 0]);
    const store = createFileCredentialAdapter({ directory });
    assert.deepEqual(await store.readConfig(), { clientId: 'value-24', clientSecret: null, refreshToken: 'value-24', redirectUri: null });
    assert.equal((await stat(store.storagePath)).mode & 0o777, 0o600);
    assert.deepEqual(await readdir(directory), ['credentials.json']); // no temporary file, no lock file left
  });
});

test('a lock left by a crashed process is taken over', posix, () => withFolder(async (directory) => {
  const store = createFileCredentialAdapter({ directory });
  await mkdir(directory, { mode: 0o700 });
  const lock = `${store.storagePath}.lock`;
  await writeFile(lock, '');
  const old = new Date(Date.now() - 60_000);
  await utimes(lock, old, old);
  await store.set('client-id', 'id-1'); // the stale lock does not lock the person out
  assert.equal(await store.get('client-id'), 'id-1');
  assert.deepEqual(await readdir(directory), ['credentials.json']);
}));

test('a symbolic link at the path is refused, not followed', posix, () => withFolder(async (directory, root) => {
  const store = createFileCredentialAdapter({ directory });
  await mkdir(directory, { mode: 0o700 });
  await writeFile(join(root, 'elsewhere.json'), '{"refresh-token":"LEAKY-TOKEN-VALUE"}', { mode: 0o600 });
  await symlink(join(root, 'elsewhere.json'), store.storagePath);
  await assert.rejects(() => store.readConfig(), (error) => /symbolic link/.test(error.message) && !error.message.includes('LEAKY-TOKEN-VALUE'));
}));

test('a named pipe at the path is refused at once instead of hanging the read', posix, () => withFolder(async (directory) => {
  const store = createFileCredentialAdapter({ directory });
  await mkdir(directory, { mode: 0o700 });
  assert.equal(spawnSync('mkfifo', [store.storagePath]).status, 0);
  const slow = setTimeout(() => assert.fail('the read waited on the pipe'), 3000);
  try { await assert.rejects(() => store.readConfig(), /not a regular file/); } finally { clearTimeout(slow); }
}));

// Handing a file to another user needs real root: a user namespace (some CI sandboxes) has no other user to hand it to.
const canHandOver = process.getuid?.() === 0 && await withFolder(async (_, root) => chown(root, 65534, 65534).then(() => true, () => false));

test('a file owned by another user is refused', { skip: canHandOver ? false : 'needs root able to hand a file to another user' }, () => withFolder(async (directory) => {
  const store = createFileCredentialAdapter({ directory });
  await store.set('client-id', 'id-1');
  await chown(store.storagePath, 65534, 65534);
  await assert.rejects(() => store.readConfig(), /belongs to another user/);
}));

test('a folder other users can write to is refused with the fix', posix, () => withFolder(async (directory) => {
  const store = createFileCredentialAdapter({ directory });
  await store.set('client-id', 'id-1');
  for (const mode of [0o777, 0o770, 0o707]) {
    await chmod(directory, mode);
    await assert.rejects(() => store.readConfig(), /chmod 700/);
    await assert.rejects(() => store.set('client-id', 'id-2'), /chmod 700/);
  }
}));

test('an unreadable file says it cannot be read and how to fix the mode, and does not say to delete it', { skip: process.platform === 'win32' || process.getuid?.() === 0 ? 'needs a user the file mode can stop (not root)' : false }, () => withFolder(async (directory) => {
  const store = createFileCredentialAdapter({ directory });
  await store.set('client-id', 'id-1');
  await chmod(store.storagePath, 0o000);
  try { await assert.rejects(() => store.readConfig(), (error) => /Cannot read .*chmod 600/.test(error.message) && !/delete/i.test(error.message)); } finally { await chmod(store.storagePath, 0o600); }
}));

test('a stored value that is not a string reads as missing', posix, () => withFolder(async (directory) => {
  const store = createFileCredentialAdapter({ directory });
  await mkdir(directory, { mode: 0o700 });
  await writeFile(store.storagePath, JSON.stringify({ 'client-id': 7, 'client-secret': { a: 1 }, 'refresh-token': ['x'], 'redirect-uri': 'http://127.0.0.1:1/cb' }), { mode: 0o600 });
  assert.deepEqual(await store.readConfig(), { clientId: null, clientSecret: null, refreshToken: null, redirectUri: 'http://127.0.0.1:1/cb' });
  assert.equal(await store.get('client-id'), null);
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

test('the not-configured message names the store in use: the credential file here, Keychain for the Keychain adapter', posix, () => withFolder(async (directory) => {
  const file = createFileCredentialAdapter({ directory });
  await assert.rejects(() => createSpotifyClient({ fetch: async () => {}, keychain: file }).reauth(), (error) => error.message.includes(file.storagePath) && !/Keychain/.test(error.message));
  const empty = { readConfig: async () => ({}) }; // the Keychain adapter has no storage field
  await assert.rejects(() => createSpotifyClient({ fetch: async () => {}, keychain: empty }).reauth(), /configured in Keychain/);
}));
