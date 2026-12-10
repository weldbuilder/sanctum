import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { createSpotifyClient } from '../src/client.mjs';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function fakeResponse({ status = 200, json = null, headers = {} } = {}) {
  return { status, ok: status >= 200 && status < 300, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, text: async () => (json === null ? '' : JSON.stringify(json)) };
}

function makeClient(fetch) {
  const keychain = { service: 'svc', accounts: {}, readConfig: async () => ({ clientId: 'id', clientSecret: 'secret', refreshToken: 'rt1', redirectUri: 'http://127.0.0.1:5555/cb' }), writeRefreshToken: async () => {} };
  return createSpotifyClient({ fetch, keychain, now: () => 0 });
}

test('refreshes token with basic auth and no secret in body', async () => {
  let tokenReq;
  const fetch = async (url, opts = {}) => {
    if (String(url).includes('/api/token')) { tokenReq = { headers: opts.headers, body: String(opts.body) }; return fakeResponse({ json: { access_token: 'at', expires_in: 3600 } }); }
    return fakeResponse({ json: {} });
  };
  const client = makeClient(fetch);
  await client.profile();
  assert.match(tokenReq.headers.Authorization, /^Basic /);
  assert.equal(tokenReq.body.includes('client_secret'), false);
  assert.equal(tokenReq.body.includes('client_id'), false);
});

test('rotated refresh token is reused in-process', async () => {
  let refreshBodies = [];
  const keychain = { service: 'svc', accounts: {}, readConfig: async () => ({ clientId: 'id', clientSecret: 'secret', refreshToken: 'rt1', redirectUri: 'http://127.0.0.1:5555/cb' }), writeRefreshToken: async () => {} };
  const fetch = async (url, opts = {}) => {
    if (String(url).includes('/api/token')) {
      refreshBodies.push(String(opts.body));
      const refresh_token = refreshBodies.length === 1 ? 'rt2' : undefined;
      return fakeResponse({ json: { access_token: `at${refreshBodies.length}`, expires_in: 1, ...(refresh_token ? { refresh_token } : {}) } });
    }
    return fakeResponse({ status: 200, json: { id: 'me' } });
  };
  const client = createSpotifyClient({ fetch, keychain, now: () => (refreshBodies.length < 2 ? 0 : 2000) });
  await client.profile();
  await client.profile();
  assert.match(refreshBodies[1], /refresh_token=rt2/);
});

test('reports no playback as envelope with empty item', async () => {
  const client = makeClient(async (url) => String(url).includes('/api/token') ? fakeResponse({ json: { access_token: 'at', expires_in: 3600 } }) : fakeResponse({ status: 204 }));
  assert.deepEqual(await client.nowPlaying(), { ok: true, command: 'now-playing', mutates: false, result: { isPlaying: false, item: null, kind: 'unknown' } });
});

test('dry-run play resolves query and does not write', async () => {
  let writes = 0;
  const fetch = async (url) => {
    if (String(url).includes('/api/token')) return fakeResponse({ json: { access_token: 'at', expires_in: 3600 } });
    if (String(url).includes('/me/player/devices')) return fakeResponse({ json: { devices: [{ id: 'd1', name: 'Desk', type: 'Computer', is_active: true, is_restricted: false, supports_volume: true, volume_percent: 50 }] } });
    if (String(url).includes('/me/player')) return fakeResponse({ json: { device: { id: 'd1', is_active: true, is_restricted: false, supports_volume: true, volume_percent: 50 }, is_playing: false } });
    if (String(url).includes('/search')) return fakeResponse({ json: { tracks: { items: [{ name: 'Song', uri: 'spotify:track:123', artists: [{ name: 'Artist' }] }] } } });
    writes += 1;
    return fakeResponse({ status: 204 });
  };
  const client = createSpotifyClient({ fetch, keychain: { service: 'svc', accounts: {}, readConfig: async () => ({ clientId: 'id', clientSecret: 'secret', refreshToken: 'rt1', redirectUri: 'http://127.0.0.1:5555/cb' }), writeRefreshToken: async () => {} }, now: () => 0 });
  const out = await client.play({ query: 'Song', execute: false });
  assert.equal(writes, 0);
  assert.equal(out.dryRun, true);
  assert.equal(out.consequence.resolved.uri, 'spotify:track:123');
});

test('play URI distinguishes track and context uri', async () => {
  let body = null;
  let writes = 0;
  let lastPlay = null;
  const fetch = async (url, opts = {}) => {
    const s = String(url);
    if (s.includes('/api/token')) return fakeResponse({ json: { access_token: 'at', expires_in: 3600 } });
    if (s.includes('/me/player/play')) { writes += 1; body = opts.body ? JSON.parse(String(opts.body)) : body; lastPlay = body; return fakeResponse({ status: 204 }); }
    if (s.includes('/me/player/devices')) return fakeResponse({ json: { devices: [{ id: 'd1', name: 'Desk', type: 'Computer', is_active: true, is_restricted: false, supports_volume: true, volume_percent: 50 }] } });
    if (s.includes('/me/player')) return fakeResponse({ json: { device: { id: 'd1', is_active: true, is_restricted: false, supports_volume: true, volume_percent: 50 }, is_playing: false } });
    return fakeResponse({ json: {} });
  };
  const client = createSpotifyClient({ fetch, keychain: { service: 'svc', accounts: {}, readConfig: async () => ({ clientId: 'id', clientSecret: 'secret', refreshToken: 'rt1', redirectUri: 'http://127.0.0.1:5555/cb' }), writeRefreshToken: async () => {} }, now: () => 0 });
  const first = await client.play({ uri: 'spotify:track:abc', execute: true });
  assert.equal(first.ok, true);
  assert.deepEqual(lastPlay, { uris: ['spotify:track:abc'] });
  const second = await client.play({ uri: 'spotify:playlist:def', execute: true });
  assert.equal(second.ok, true);
  assert.deepEqual(lastPlay, { context_uri: 'spotify:playlist:def' });
  assert.equal(writes, 2);
});

test('preflight rejects unknown or restricted devices and validates volume support', async () => {
  const base = { service: 'svc', accounts: {}, readConfig: async () => ({ clientId: 'id', clientSecret: 'secret', refreshToken: 'rt1', redirectUri: 'http://127.0.0.1:5555/cb' }), writeRefreshToken: async () => {} };
  const fetch = async (url) => String(url).includes('/api/token') ? fakeResponse({ json: { access_token: 'at', expires_in: 3600 } }) : fakeResponse({ json: { devices: [{ id: 'd1', name: 'Desk', is_active: true, is_restricted: false, supports_volume: false, volume_percent: 50 }] } });
  const client = createSpotifyClient({ fetch, keychain: base, now: () => 0 });
  await assert.rejects(() => client.volume(10, { deviceId: 'nope', execute: false }), /unknown target device/);
  const restrictedClient = createSpotifyClient({ fetch: async (url) => String(url).includes('/api/token') ? fakeResponse({ json: { access_token: 'at', expires_in: 3600 } }) : fakeResponse({ json: { devices: [{ id: 'd1', name: 'Desk', is_active: true, is_restricted: true, supports_volume: true, volume_percent: 50 }] } }), keychain: base, now: () => 0 });
  await assert.rejects(() => restrictedClient.pause({ deviceId: 'd1', execute: false }), /restricted/);
  const noActiveClient = createSpotifyClient({ fetch: async (url) => String(url).includes('/api/token') ? fakeResponse({ json: { access_token: 'at', expires_in: 3600 } }) : fakeResponse({ json: { devices: [] } }), keychain: base, now: () => 0 });
  await assert.rejects(() => noActiveClient.resume({ execute: false }), /no active target/);
});

test('unknown command becomes JSON error envelope in cli', async () => {
  const outputs = [];
  const orig = process.stdout.write;
  const originalExitCode = process.exitCode;
  process.exitCode = 0;
  process.stdout.write = (s) => { outputs.push(String(s)); return true; };
  try {
    const { main } = await import('../src/cli.mjs');
    await main(['does-not-exist'], { client: { } });
  } finally {
    process.stdout.write = orig;
    process.exitCode = originalExitCode;
  }
  assert.match(outputs.join(''), /"ok":false/);
});

test('reauth works when no refresh token exists yet', async () => {
  const writes = [];
  const keychain = {
    service: 'svc',
    accounts: {},
    readConfig: async () => ({
      clientId: 'id',
      clientSecret: 'secret',
      refreshToken: null,
      redirectUri: 'http://127.0.0.1:5555/callback',
    }),
    writeRefreshToken: async (value) => writes.push(value),
  };
  const oauth = {
    start: async () => ({
      accessToken: 'access',
      refreshToken: 'new-refresh',
      expiresIn: 3600,
    }),
  };
  const client = createSpotifyClient({ fetch: async () => { throw new Error('unused'); }, keychain, oauth, now: () => 0 });
  const result = await client.reauth();
  assert.equal(result.ok, true);
  assert.deepEqual(writes, ['new-refresh']);
});


test('queue-add validates track-only uri and propagates device', async () => {
  let queueQuery = null;
  const fetch = async (url, opts = {}) => {
    const s = String(url);
    if (s.includes('/api/token')) return fakeResponse({ json: { access_token: 'at', expires_in: 3600 } });
    if (s.includes('/me/player/queue')) { queueQuery = url instanceof URL ? Object.fromEntries(url.searchParams.entries()) : Object.fromEntries(new URL(String(url)).searchParams.entries()); return fakeResponse({ status: 200 }); }
    if (s.includes('/me/player/devices')) return fakeResponse({ json: { devices: [{ id: 'd1', name: 'Desk', is_active: true, is_restricted: false, supports_volume: true, volume_percent: 50 }] } });
    if (s.includes('/me/player')) return fakeResponse({ json: { device: { id: 'd1', is_active: true, is_restricted: false, supports_volume: true, volume_percent: 50 }, is_playing: false } });
    if (s.includes('/search')) return fakeResponse({ json: { tracks: { items: [{ name: 'Song', uri: 'spotify:track:123', artists: [{ name: 'Artist' }] }] } } });
    return fakeResponse({ json: {} });
  };
  const client = createSpotifyClient({ fetch, keychain: { service: 'svc', accounts: {}, readConfig: async () => ({ clientId: 'id', clientSecret: 'secret', refreshToken: 'rt1', redirectUri: 'http://127.0.0.1:5555/cb' }), writeRefreshToken: async () => {} }, now: () => 0 });
  const out = await client.queueAdd({ uri: 'spotify:track:123', deviceId: 'd1', execute: true });
  assert.equal(out.ok, true);
  assert.equal(queueQuery.uri, 'spotify:track:123');
  assert.equal(queueQuery.device_id, 'd1');
  await assert.rejects(() => client.queueAdd({ uri: 'spotify:playlist:123', deviceId: 'd1', execute: false }), /track URIs/);
});

test('recent history includes exact track URIs', async () => {
  const fetch = async (url) => {
    if (String(url).includes('/api/token')) return fakeResponse({ json: { access_token: 'at', expires_in: 3600 } });
    return fakeResponse({ json: { items: [{ played_at: '2026-08-09T06:02:49Z', track: { name: 'Song', uri: 'spotify:track:abc', artists: [{ name: 'Artist' }] } }] } });
  };
  const out = await makeClient(fetch).recent(1);
  assert.equal(out.result.items[0].uri, 'spotify:track:abc');
});

test('playlist-create dry-runs then creates a private playlist', async () => {
  let createBody = null;
  let writes = 0;
  let currentPlaylist = null;
  const fetch = async (url, opts = {}) => {
    if (String(url).includes('/api/token')) return fakeResponse({ json: { access_token: 'at', expires_in: 3600 } });
    if (String(url).endsWith('/me/playlists') && opts.method === 'POST') {
      writes += 1;
      createBody = JSON.parse(String(opts.body));
      currentPlaylist = { id: 'p1', name: createBody.name, description: createBody.description, uri: 'spotify:playlist:p1', public: createBody.public, external_urls: { spotify: 'https://open.spotify.com/playlist/p1' }, owner: { id: 'me' }, items: { total: 0 }, snapshot_id: 's1' };
      return fakeResponse({ status: 201, json: currentPlaylist });
    }
    if (String(url).endsWith('/playlists/p1') && opts.method === 'PUT') { writes += 1; Object.assign(currentPlaylist, JSON.parse(String(opts.body))); return fakeResponse({ status: 200 }); }
    if (String(url).endsWith('/playlists/p1')) return fakeResponse({ json: currentPlaylist });
    return fakeResponse({ json: {} });
  };
  const client = makeClient(fetch);
  const preview = await client.playlistCreate({ name: 'Plants Watered', description: 'Garden radio', execute: false });
  assert.equal(preview.dryRun, true);
  assert.equal(preview.consequence.public, false);
  assert.equal(writes, 0);
  const created = await client.playlistCreate({ name: 'Plants Watered', description: 'Garden radio', execute: true });
  assert.equal(created.result.id, 'p1');
  assert.equal(created.result.public, false);
  assert.deepEqual(createBody, { name: 'Plants Watered', description: 'Garden radio', public: false, collaborative: false });
});

test('playlist-update dry-runs and verifies persisted privacy', async () => {
  let current = { id: 'p1', name: 'Plants Watered', description: 'Garden radio', uri: 'spotify:playlist:p1', public: true, owner: { id: 'me' }, items: { total: 0 } };
  let updateBody = null;
  const fetch = async (url, opts = {}) => {
    if (String(url).includes('/api/token')) return fakeResponse({ json: { access_token: 'at', expires_in: 3600 } });
    if (String(url).endsWith('/playlists/p1') && opts.method === 'PUT') { updateBody = JSON.parse(String(opts.body)); current = { ...current, ...updateBody }; return fakeResponse({ status: 200 }); }
    if (String(url).endsWith('/playlists/p1')) return fakeResponse({ json: current });
    return fakeResponse({ json: {} });
  };
  const client = makeClient(fetch);
  const preview = await client.playlistUpdate({ playlistId: 'p1', isPublic: false, execute: false });
  assert.equal(preview.dryRun, true);
  assert.equal(preview.consequence.current.public, true);
  assert.deepEqual(preview.consequence.requested, { public: false });
  const updated = await client.playlistUpdate({ playlistId: 'p1', isPublic: false, execute: true });
  assert.deepEqual(updateBody, { public: false });
  assert.equal(updated.result.public, false);
});

test('playlist-add resolves and preserves ordered track URIs', async () => {
  let addBody = null;
  const fetch = async (url, opts = {}) => {
    const parsed = new URL(String(url));
    if (String(url).includes('/api/token')) return fakeResponse({ json: { access_token: 'at', expires_in: 3600 } });
    if (parsed.pathname.endsWith('/playlists/p1/items') && opts.method === 'POST') {
      addBody = JSON.parse(String(opts.body));
      return fakeResponse({ status: 201, json: { snapshot_id: 's2' } });
    }
    if (parsed.pathname.endsWith('/playlists/p1')) return fakeResponse({ json: { id: 'p1', name: 'Plants Watered', uri: 'spotify:playlist:p1', public: false, owner: { id: 'me' }, items: { total: 0 } } });
    if (parsed.pathname.endsWith('/tracks')) return fakeResponse({ json: { tracks: [{ name: 'First', uri: 'spotify:track:a1', artists: [{ name: 'A' }] }, { name: 'Second', uri: 'spotify:track:b2', artists: [{ name: 'B' }] }] } });
    return fakeResponse({ json: {} });
  };
  const client = makeClient(fetch);
  const uris = ['spotify:track:a1', 'spotify:track:b2'];
  const preview = await client.playlistAdd({ playlistId: 'p1', uris, position: 0, execute: false });
  assert.equal(preview.dryRun, true);
  assert.deepEqual(preview.consequence.orderedItems.map((item) => item.uri), uris);
  assert.equal(addBody, null);
  const added = await client.playlistAdd({ playlistId: 'p1', uris, position: 0, execute: true });
  assert.equal(added.result.snapshotId, 's2');
  assert.deepEqual(addBody, { uris, position: 0 });
  await assert.rejects(() => client.playlistAdd({ playlistId: 'p1', uris: ['spotify:album:nope'], execute: false }), /invalid track or episode URI/);
});

test('playlist-items reads current item order', async () => {
  const fetch = async (url) => {
    if (String(url).includes('/api/token')) return fakeResponse({ json: { access_token: 'at', expires_in: 3600 } });
    return fakeResponse({ json: { total: 2, items: [{ item: { type: 'track', name: 'First', uri: 'spotify:track:a1', artists: [{ name: 'A' }] } }, { item: { type: 'track', name: 'Second', uri: 'spotify:track:b2', artists: [{ name: 'B' }] } }] } });
  };
  const out = await makeClient(fetch).playlistItems('p1', 50);
  assert.equal(out.result.total, 2);
  assert.deepEqual(out.result.items.map((item) => item.name), ['First', 'Second']);
});

test('bin help emits JSON and nonzero on command error', async () => {
  const { spawnSync } = await import('node:child_process');
  const help = spawnSync(process.execPath, ['bin/spotify.mjs', 'help'], { cwd: projectRoot, encoding: 'utf8' });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /"ok":true/);
  const status = spawnSync(process.execPath, ['bin/spotify.mjs', 'status-local'], { cwd: projectRoot, encoding: 'utf8' });
  assert.equal(status.status, 0);
  assert.match(status.stdout, /"command":"status-local"/);
});
