import test from 'node:test';
import assert from 'node:assert/strict';
import { createOAuthFlow } from '../src/oauth.mjs';

test('parses exact localhost redirect URI requirements', () => {
  const oauth = createOAuthFlow({ fetch: async () => { throw new Error('unused'); } });
  assert.equal(oauth.parseRedirectUri('http://127.0.0.1:7777/callback').hostname, '127.0.0.1');
  assert.throws(() => oauth.parseRedirectUri('https://127.0.0.1:7777/callback'), /must use http/);
  assert.throws(() => oauth.parseRedirectUri('http://example.com:7777/callback'), /localhost or 127.0.0.1/);
  assert.throws(() => oauth.parseRedirectUri('http://127.0.0.1/callback'), /explicit numeric port/);
  assert.throws(() => oauth.parseRedirectUri('http://127.0.0.1:7777/'), /callback pathname/);
});
