import test from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeFile, unlink } from 'node:fs/promises';
import { createSpotifyClient } from '../src/client.mjs';
import { createSpotifyExtensions } from '../src/extended.mjs';

function fakeResponse({ status = 200, json = null } = {}) {
  return { status, ok: status >= 200 && status < 300, text: async () => (json === null ? '' : JSON.stringify(json)) };
}

function makeExtended(fetch) {
  const keychain = { service: 'svc', accounts: {}, readConfig: async () => ({ clientId: 'id', clientSecret: 'secret', refreshToken: 'rt1', redirectUri: 'http://127.0.0.1:5555/cb' }), writeRefreshToken: async () => {} };
  return createSpotifyExtensions(createSpotifyClient({ fetch, keychain, now: () => 0 }));
}

function tokenResponse(url) {
  return String(url).includes('/api/token') ? fakeResponse({ json: { access_token: 'at', expires_in: 3600 } }) : null;
}

function track(uri, name = uri.split(':').at(-1)) {
  return { type: 'track', name, uri, artists: [{ name: 'Artist' }], album: { name: 'Album' }, duration_ms: 1000, explicit: false };
}

function episode(uri, name = uri.split(':').at(-1)) {
  return { type: 'episode', name, uri, show: { name: 'Show', publisher: 'Publisher' }, duration_ms: 2000, explicit: false };
}

test('saved library reads summarize tracks and albums', async () => {
  const fetch = async (url) => {
    const token = tokenResponse(url); if (token) return token;
    const path = new URL(String(url)).pathname;
    if (path.endsWith('/me/tracks')) return fakeResponse({ json: { total: 1, limit: 20, offset: 0, next: null, items: [{ added_at: 'now', track: track('spotify:track:t1', 'Track One') }] } });
    if (path.endsWith('/me/albums')) return fakeResponse({ json: { total: 1, limit: 20, offset: 0, next: null, items: [{ added_at: 'now', album: { type: 'album', name: 'Album One', uri: 'spotify:album:a1', artists: [{ name: 'Artist' }], total_tracks: 10 } }] } });
    return fakeResponse({ json: {} });
  };
  const ext = makeExtended(fetch);
  assert.equal((await ext.savedTracks()).result.items[0].name, 'Track One');
  assert.equal((await ext.savedAlbums()).result.items[0].name, 'Album One');
});

test('library save and remove dry-run first and verify receiver state', async () => {
  const saved = new Set(); let writes = 0;
  const fetch = async (url, opts = {}) => {
    const token = tokenResponse(url); if (token) return token;
    const parsed = new URL(String(url)); const uris = (parsed.searchParams.get('uris') ?? '').split(',').filter(Boolean);
    if (parsed.pathname.endsWith('/me/library/contains')) return fakeResponse({ json: uris.map((uri) => saved.has(uri)) });
    if (parsed.pathname.endsWith('/me/library') && opts.method === 'PUT') { writes += 1; uris.forEach((uri) => saved.add(uri)); return fakeResponse({ status: 200 }); }
    if (parsed.pathname.endsWith('/me/library') && opts.method === 'DELETE') { writes += 1; uris.forEach((uri) => saved.delete(uri)); return fakeResponse({ status: 200 }); }
    return fakeResponse({ json: {} });
  };
  const ext = makeExtended(fetch); const uri = 'spotify:track:t1';
  const preview = await ext.librarySave({ uris: [uri], execute: false });
  assert.equal(preview.dryRun, true); assert.equal(writes, 0);
  assert.equal((await ext.librarySave({ uris: [uri], execute: true })).result.items[0].saved, true);
  assert.equal((await ext.libraryRemove({ uris: [uri], execute: true })).result.items[0].saved, false);
  assert.equal(writes, 2);
});

test('follow save and remove use unified library endpoints with explicit scope consequences', async () => {
  const saved = new Set(); let writes = 0;
  const fetch = async (url, opts = {}) => {
    const token = tokenResponse(url); if (token) return token;
    const parsed = new URL(String(url)); const uris = (parsed.searchParams.get('uris') ?? '').split(',').filter(Boolean);
    if (parsed.pathname.endsWith('/me/library/contains')) return fakeResponse({ json: uris.map((uri) => saved.has(uri)) });
    if (parsed.pathname.endsWith('/me/library') && opts.method === 'PUT') { writes += 1; uris.forEach((uri) => saved.add(uri)); return fakeResponse({ status: 200 }); }
    if (parsed.pathname.endsWith('/me/library') && opts.method === 'DELETE') { writes += 1; uris.forEach((uri) => saved.delete(uri)); return fakeResponse({ status: 200 }); }
    return fakeResponse({ json: {} });
  };
  const ext = makeExtended(fetch); const uri = 'spotify:artist:r1';
  const preview = await ext.followSave({ uris: [uri], execute: false });
  assert.equal(preview.dryRun, true); assert.match(preview.consequence.requiresScopes.join(','), /user-follow-modify/); assert.equal(writes, 0);
  assert.equal((await ext.followSave({ uris: [uri], execute: true })).result.items[0].saved, true);
  assert.equal((await ext.followRemove({ uris: [uri], execute: true })).result.items[0].saved, false);
});

test('search and catalog reads support shows, episodes, albums, and artists', async () => {
  const fetch = async (url) => {
    const token = tokenResponse(url); if (token) return token;
    const parsed = new URL(String(url));
    if (parsed.pathname.endsWith('/search')) return fakeResponse({ json: { shows: { total: 1, items: [{ type: 'show', name: 'The Show', uri: 'spotify:show:s1', publisher: 'Pub' }] } } });
    if (parsed.pathname.endsWith('/albums/a1')) return fakeResponse({ json: { type: 'album', name: 'Album', uri: 'spotify:album:a1', artists: [{ name: 'Artist' }], total_tracks: 1, tracks: { items: [track('spotify:track:t1')] } } });
    if (parsed.pathname.endsWith('/artists/r1/albums')) return fakeResponse({ json: { total: 1, items: [{ type: 'album', name: 'Album', uri: 'spotify:album:a1', artists: [{ name: 'Artist' }] }] } });
    if (parsed.pathname.endsWith('/artists/r1')) return fakeResponse({ json: { type: 'artist', name: 'Artist', uri: 'spotify:artist:r1', genres: ['pop'] } });
    return fakeResponse({ json: {} });
  };
  const ext = makeExtended(fetch);
  assert.equal((await ext.search({ query: 'show', type: 'show' })).result.items[0].name, 'The Show');
  assert.equal((await ext.album({ album: 'spotify:album:a1' })).result.tracks.length, 1);
  assert.equal((await ext.artist({ artist: 'r1' })).result.name, 'Artist');
  assert.equal((await ext.artistAlbums({ artist: 'r1' })).result.items[0].name, 'Album');
});

test('episode playback and queue additions are guarded and preserve exact URI', async () => {
  const writes = [];
  const fetch = async (url, opts = {}) => {
    const token = tokenResponse(url); if (token) return token;
    const parsed = new URL(String(url));
    if (parsed.pathname.endsWith('/me/player/devices')) return fakeResponse({ json: { devices: [{ id: 'd1', name: 'Phone', is_active: true, is_restricted: false, supports_volume: false }] } });
    if (parsed.pathname.endsWith('/me/player') && (opts.method ?? 'GET') === 'GET') return fakeResponse({ json: { device: { id: 'd1', name: 'Phone', is_active: true, is_restricted: false, supports_volume: false } } });
    if ((opts.method ?? 'GET') !== 'GET') { writes.push({ path: parsed.pathname, query: Object.fromEntries(parsed.searchParams), body: opts.body ? JSON.parse(opts.body) : null }); return fakeResponse({ status: 204 }); }
    return fakeResponse({ json: {} });
  };
  const ext = makeExtended(fetch); const uri = 'spotify:episode:e1';
  assert.equal((await ext.playItem({ uri, execute: false })).dryRun, true); assert.equal(writes.length, 0);
  await ext.playItem({ uri, execute: true });
  await ext.queueAddItem({ uri, deviceId: 'd1', execute: true });
  assert.deepEqual(writes[0].body, { uris: [uri] });
  assert.equal(writes[1].query.uri, uri);
});

function playlistHarness(initialById) {
  const state = Object.fromEntries(Object.entries(initialById).map(([id, uris]) => [id, [...uris]]));
  const writes = [];
  const fetch = async (url, opts = {}) => {
    const token = tokenResponse(url); if (token) return token;
    const parsed = new URL(String(url)); const match = /\/playlists\/([^/]+)(?:\/items)?$/.exec(parsed.pathname);
    if (!match) return fakeResponse({ json: {} });
    const id = match[1]; const isItems = parsed.pathname.endsWith('/items');
    if (!isItems) return fakeResponse({ json: { id, name: `Playlist ${id}`, uri: `spotify:playlist:${id}`, public: false, owner: { id: 'me' }, snapshot_id: `s-${writes.length}` } });
    if ((opts.method ?? 'GET') === 'GET') {
      const offset = Number(parsed.searchParams.get('offset') ?? 0); const page = state[id].slice(offset, offset + 50);
      return fakeResponse({ json: { total: state[id].length, next: offset + page.length < state[id].length ? 'next' : null, items: page.map((uri) => ({ item: uri.includes(':episode:') ? episode(uri) : track(uri) })) } });
    }
    const body = opts.body ? JSON.parse(opts.body) : {};
    writes.push({ id, method: opts.method, body });
    if (opts.method === 'DELETE') { const remove = new Set(body.items.map((item) => item.uri)); state[id] = state[id].filter((uri) => !remove.has(uri)); }
    if (opts.method === 'PUT' && Array.isArray(body.uris)) state[id] = [...body.uris];
    if (opts.method === 'PUT' && Number.isInteger(body.range_start)) {
      const moved = state[id].splice(body.range_start, body.range_length ?? 1);
      const adjusted = body.insert_before > body.range_start ? body.insert_before - moved.length : body.insert_before;
      state[id].splice(adjusted, 0, ...moved);
    }
    return fakeResponse({ status: 200, json: { snapshot_id: `s-${writes.length}` } });
  };
  return { ext: makeExtended(fetch), state, writes };
}

test('playlist remove clearly removes all duplicate occurrences and verifies', async () => {
  const { ext, state, writes } = playlistHarness({ p1: ['spotify:track:a', 'spotify:track:b', 'spotify:track:a'] });
  const preview = await ext.playlistRemove({ playlistId: 'p1', uris: ['spotify:track:a'], execute: false });
  assert.equal(preview.consequence.removesAllOccurrences, true); assert.equal(preview.consequence.matchingOccurrences, 2); assert.equal(writes.length, 0);
  await ext.playlistRemove({ playlistId: 'p1', uris: ['spotify:track:a'], execute: true });
  assert.deepEqual(state.p1, ['spotify:track:b']);
});

test('playlist reorder computes Spotify forward insertion semantics and verifies', async () => {
  const { ext, state, writes } = playlistHarness({ p1: ['spotify:track:a', 'spotify:track:b', 'spotify:track:c', 'spotify:track:d'] });
  await ext.playlistReorder({ playlistId: 'p1', rangeStart: 0, insertBefore: 4, rangeLength: 1, execute: true });
  assert.deepEqual(state.p1, ['spotify:track:b', 'spotify:track:c', 'spotify:track:d', 'spotify:track:a']);
  assert.deepEqual(writes[0].body, { range_start: 0, insert_before: 4, range_length: 1, snapshot_id: 's-0' });
});

test('playlist replace, dedupe, and bounded merge verify final exact order', async () => {
  const { ext, state } = playlistHarness({ p1: ['spotify:track:a', 'spotify:track:a', 'spotify:track:b'], p2: ['spotify:track:c'] });
  await ext.playlistDedupe({ playlistId: 'p1', execute: true });
  assert.deepEqual(state.p1, ['spotify:track:a', 'spotify:track:b']);
  await ext.playlistMerge({ sourceId: 'p2', destinationId: 'p1', dedupe: true, execute: true });
  assert.deepEqual(state.p1, ['spotify:track:a', 'spotify:track:b', 'spotify:track:c']);
  await ext.playlistReplace({ playlistId: 'p1', uris: ['spotify:episode:e1', 'spotify:track:d'], execute: true });
  assert.deepEqual(state.p1, ['spotify:episode:e1', 'spotify:track:d']);
});

test('playlist merge rejects an unsafe non-atomic result over 100 items', async () => {
  const many = Array.from({ length: 100 }, (_, index) => `spotify:track:t${index}`);
  const { ext } = playlistHarness({ p1: many, p2: ['spotify:track:extra'] });
  await assert.rejects(() => ext.playlistMerge({ sourceId: 'p2', destinationId: 'p1', execute: false }), /100-item atomic replace limit/);
});

test('playlist cover validates JPEG, dry-runs, uploads raw base64, and verifies images', async () => {
  const file = join(tmpdir(), `spotify-cover-${process.pid}.jpg`);
  await writeFile(file, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  let upload = null;
  const fetch = async (url, opts = {}) => {
    const token = tokenResponse(url); if (token) return token;
    const parsed = new URL(String(url));
    if (parsed.pathname.endsWith('/playlists/p1/images') && opts.method === 'PUT') { upload = { body: opts.body, contentType: opts.headers['content-type'] }; return fakeResponse({ status: 202 }); }
    if (parsed.pathname.endsWith('/playlists/p1/images')) return fakeResponse({ json: [{ width: 640, height: 640, url: 'https://image.example/cover' }] });
    if (parsed.pathname.endsWith('/playlists/p1')) return fakeResponse({ json: { id: 'p1', name: 'Playlist', public: false, owner: { id: 'me' } } });
    return fakeResponse({ json: {} });
  };
  try {
    const ext = makeExtended(fetch);
    const preview = await ext.playlistCover({ playlistId: 'p1', file, execute: false });
    assert.equal(preview.dryRun, true); assert.equal(upload, null); assert.equal(preview.consequence.encodedBytes, 8);
    const out = await ext.playlistCover({ playlistId: 'p1', file, execute: true });
    assert.equal(upload.contentType, 'image/jpeg'); assert.equal(upload.body, '/9j/2Q=='); assert.equal(out.result.receiverImageCount, 1);
  } finally {
    await unlink(file).catch(() => {});
  }
});
