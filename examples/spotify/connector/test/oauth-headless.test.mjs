// Written for Sanctum, 2026: the sign-in prints its address and keeps listening when no browser opens or the browser blocks, and says so when the port is busy.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { createOAuthFlow } from '../src/oauth.mjs';

// Asks the operating system for a free port: bind to 0, read the number, let go.
async function freePort() {
  const probe = createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

async function signIn(openUrl) {
  const printed = [];
  const write = process.stderr.write;
  process.stderr.write = (text) => { printed.push(String(text)); return true; };
  const port = await freePort();
  const seen = [];
  const fetch = async (url) => { seen.push(String(url)); return { ok: true, status: 200, text: async () => JSON.stringify({ refresh_token: 'r', access_token: 'a', expires_in: 3600 }) }; };
  const oauth = createOAuthFlow({ fetch, randomState: () => 'state-1', openUrl });
  try {
    const flow = oauth.start({ clientId: 'cid', clientSecret: 'csecret', redirectUri: `http://127.0.0.1:${port}/callback`, scope: 'user-read-private' });
    await new Promise((resolve) => setTimeout(resolve, 100));
    const page = await globalThis.fetch(`http://127.0.0.1:${port}/callback?state=state-1&code=abc`);
    assert.equal(page.status, 200);
    assert.equal((await flow).refreshToken, 'r');
  } finally { process.stderr.write = write; }
  assert.deepEqual(seen, ['https://accounts.spotify.com/api/token']); // the stubbed token exchange; nothing went out
  return printed.join('');
}

test('with no browser it prints the address and still completes when the callback arrives', async () => {
  const text = await signIn(async () => { throw new Error('spawn xdg-open ENOENT'); });
  assert.match(text, /https:\/\/accounts\.spotify\.com\/authorize\?.*state=state-1/);
  assert.match(text, /No browser could be opened here .*ENOENT.*still listening/);
  assert.equal(text.includes('csecret'), false);
});

test('a browser that never returns does not hold up the sign-in', async () => {
  await signIn(() => new Promise(() => {}));
});

test('a busy callback port gives one clear sentence instead of an uncaught error', async () => {
  const busy = createServer();
  await new Promise((resolve) => busy.listen(0, '127.0.0.1', resolve));
  const { port } = busy.address();
  try {
    const oauth = createOAuthFlow({ fetch: async () => { throw new Error('no network in tests'); }, openUrl: async () => {} });
    await assert.rejects(() => oauth.start({ clientId: 'cid', clientSecret: 'csecret', redirectUri: `http://127.0.0.1:${port}/callback`, scope: 's' }), (error) => new RegExp(`^Port ${port} is already in use\\.`).test(error.message) && !error.message.includes('\n'));
  } finally { await new Promise((resolve) => busy.close(resolve)); }
});
