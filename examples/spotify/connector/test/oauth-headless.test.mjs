// Written for Sanctum, 2026: the sign-in prints its address and keeps listening when no browser opens.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createOAuthFlow } from '../src/oauth.mjs';

test('with no browser it prints the address and still completes when the callback arrives', async () => {
  const printed = [];
  const write = process.stderr.write;
  process.stderr.write = (text) => { printed.push(String(text)); return true; };
  const port = 43000 + (process.pid % 1000);
  const seen = [];
  const fetch = async (url, options) => { seen.push(String(url)); return { ok: true, status: 200, text: async () => JSON.stringify({ refresh_token: 'r', access_token: 'a', expires_in: 3600 }) }; };
  const oauth = createOAuthFlow({ fetch, randomState: () => 'state-1', openUrl: async () => { throw new Error('spawn xdg-open ENOENT'); } });
  try {
    const flow = oauth.start({ clientId: 'cid', clientSecret: 'csecret', redirectUri: `http://127.0.0.1:${port}/callback`, scope: 'user-read-private' });
    await new Promise((resolve) => setTimeout(resolve, 100));
    const page = await globalThis.fetch(`http://127.0.0.1:${port}/callback?state=state-1&code=abc`);
    assert.equal(page.status, 200);
    assert.equal((await flow).refreshToken, 'r');
  } finally { process.stderr.write = write; }
  const text = printed.join('');
  assert.match(text, /https:\/\/accounts\.spotify\.com\/authorize\?.*state=state-1/);
  assert.match(text, /No browser could be opened here .*ENOENT.*still listening/);
  assert.equal(text.includes('csecret'), false);
  assert.deepEqual(seen, ['https://accounts.spotify.com/api/token']); // the stubbed token exchange; nothing went out
});
