// Modified for Sanctum, 2026: the not-configured messages name the credential store in use, not always Keychain.
import { createOAuthFlow } from './oauth.mjs';
const SCOPE = [
  'user-read-playback-state',
  'user-modify-playback-state',
  'user-read-currently-playing',
  'user-read-recently-played',
  'user-top-read',
  'playlist-read-private',
  'playlist-read-collaborative',
  'playlist-modify-private',
  'playlist-modify-public',
  'user-library-read',
  'user-library-modify',
].join(' ');

function safeError(err) {
  return String(err?.message ?? err ?? 'Spotify request failed')
    .replace(/Bearer\s+[A-Za-z0-9._~-]+/g, 'Bearer [redacted]')
    .replace(/([?&](?:code|token|refresh_token|access_token|client_secret|client_id)=)[^&\s]+/gi, '$1[redacted]')
    .replace(/(Authorization:|authorization:)[^\n]+/g, '$1 [redacted]')
    .replace(/(client_id|client_secret|refresh_token|access_token)=([^\s]+)/gi, '$1=[redacted]');
}

export { SCOPE };

async function parseJsonResponse(res) {
  if (res.status === 204) return null;
  const text = await res.text();
  if (!text) return null;
  return JSON.parse(text);
}

function envelope({ ok, command, mutates, dryRun, consequence, result, error }) {
  const value = { ok, command, mutates };
  if (dryRun !== undefined) value.dryRun = dryRun;
  if (consequence !== undefined) value.consequence = consequence;
  if (result !== undefined) value.result = result;
  if (error !== undefined) value.error = error;
  return value;
}

function summarizeDevice(device) {
  if (!device) return null;
  return { id: device.id ?? null, name: device.name ?? null, type: device.type ?? null, isActive: Boolean(device.is_active), isRestricted: Boolean(device.is_restricted), supportsVolume: device.supports_volume !== false, volumePercent: device.volume_percent ?? null };
}

function summarizePlayback(data) {
  if (!data) return { isPlaying: false, item: null, kind: 'unknown' };
  const item = data.item ?? null;
  if (data.currently_playing_type === 'ad') return { isPlaying: Boolean(data.is_playing), item: null, kind: 'ad' };
  if (data.currently_playing_type === 'episode') return { isPlaying: Boolean(data.is_playing), item: { type: 'episode', name: item?.name ?? null }, kind: 'episode' };
  if (item) return { isPlaying: Boolean(data.is_playing), item: { type: 'track', name: item.name ?? null, artists: Array.isArray(item.artists) ? item.artists.map((a) => a.name) : [] }, kind: 'track' };
  return { isPlaying: Boolean(data.is_playing), item: null, kind: 'unknown' };
}

function validateCommandArgs(name, condition, message) {
  if (!condition) throw new Error(`${name}: ${message}`);
}

function asBool(v) { return v === true || v === 'true'; }
function deviceSummary(device) { return summarizeDevice(device); }
function activeTargetSummary(active, target) { return { active: deviceSummary(active), target: deviceSummary(target) }; }

function summarizeRead(name, data) {
  if (name === 'profile') return { id: data?.id ?? null, display_name: data?.display_name ?? null, product: data?.product ?? null };
  if (name === 'recent') return { items: Array.isArray(data?.items) ? data.items.map((item) => ({ played_at: item.played_at ?? null, track: item.track?.name ?? null, artists: item.track?.artists?.map((a) => a.name) ?? [], uri: item.track?.uri ?? null })) : [] };
  if (name === 'top') return { items: Array.isArray(data?.items) ? data.items.map((item) => ({ name: item.name ?? null, type: item.type ?? null, artists: item.artists?.map((a) => a.name) ?? [] })) : [] };
  if (name === 'devices') return { devices: Array.isArray(data?.devices) ? data.devices.map(summarizeDevice) : [] };
  if (name === 'queue') return { currentlyPlaying: summarizePlayback(data?.currently_playing), queue: Array.isArray(data?.queue) ? data.queue.map((item) => item?.name ?? null) : [] };
  if (name === 'search') return {
    tracks: data?.tracks ? { items: data.tracks.items?.map((item) => ({ name: item.name ?? null, uri: item.uri ?? null, artists: item.artists?.map((a) => a.name) ?? [] })) || [] } : null,
    albums: data?.albums ? { items: data.albums.items?.map((item) => ({ name: item.name ?? null, uri: item.uri ?? null })) || [] } : null,
    artists: data?.artists ? { items: data.artists.items?.map((item) => ({ name: item.name ?? null, uri: item.uri ?? null })) || [] } : null,
    playlists: data?.playlists ? { items: data.playlists.items?.map((item) => ({ name: item.name ?? null, uri: item.uri ?? null })) || [] } : null,
  };
  if (name === 'playlists') return { items: Array.isArray(data?.items) ? data.items.map((item) => ({ id: item.id ?? null, name: item.name ?? null, uri: item.uri ?? null, items: item.items?.total ?? item.tracks?.total ?? null, public: item.public ?? null })) : [] };
  if (name === 'playlist-items') return { items: Array.isArray(data?.items) ? data.items.map((entry, position) => { const item = entry?.item ?? entry?.track ?? null; return { position, name: item?.name ?? null, artists: item?.artists?.map((a) => a.name) ?? [], uri: item?.uri ?? null, type: item?.type ?? null }; }) : [], total: data?.total ?? 0 };
  return data;
}

function parseSpotifyUri(uri) {
  const match = /^spotify:(track|album|artist|playlist):([A-Za-z0-9]+)$/.exec(uri ?? '');
  if (!match) throw new Error('invalid Spotify URI');
  return { type: match[1], uri };
}

function parseTrackUris(value) {
  const uris = Array.isArray(value) ? value : String(value ?? '').split(',');
  const cleaned = uris.map((uri) => String(uri).trim()).filter(Boolean);
  validateCommandArgs('playlist-add', cleaned.length >= 1 && cleaned.length <= 100, 'uris must contain 1-100 track URIs');
  for (const uri of cleaned) validateCommandArgs('playlist-add', /^spotify:(track|episode):[A-Za-z0-9]+$/.test(uri), `invalid track or episode URI: ${uri}`);
  return cleaned;
}

function summarizePlaylist(playlist) {
  return {
    id: playlist?.id ?? null,
    name: playlist?.name ?? null,
    uri: playlist?.uri ?? null,
    url: playlist?.external_urls?.spotify ?? null,
    public: playlist?.public ?? null,
    ownerId: playlist?.owner?.id ?? null,
    totalItems: playlist?.items?.total ?? playlist?.tracks?.total ?? null,
    snapshotId: playlist?.snapshot_id ?? null,
  };
}

export function createSpotifyClient({ fetch, keychain, now = () => Date.now(), openUrl = null, listenOAuth = null, randomUUID = () => globalThis.crypto.randomUUID(), oauth } = {}) {
  if (typeof fetch !== 'function') throw new Error('fetch is required');
  const state = { accessToken: null, refreshToken: null, tokenExpiresAt: 0 };
  const oauthFlow = oauth ?? createOAuthFlow({ fetch, now, openUrl, randomState: randomUUID });
  const store = () => ({ 'file-0600': `the credential file ${keychain.storagePath}`, 'windows-dpapi-current-user': `the Windows credential file ${keychain.storagePath}` })[keychain.storage] ?? 'Keychain';
  async function getConfig() { const cfg = await keychain.readConfig(); if (!cfg.clientId || !cfg.clientSecret || !cfg.refreshToken || !cfg.redirectUri) throw new Error(`Spotify is not configured in ${store()}`); return cfg; }
  async function getOAuthConfig() { const cfg = await keychain.readConfig(); if (!cfg.clientId || !cfg.clientSecret || !cfg.redirectUri) throw new Error(`Spotify OAuth app credentials are not configured in ${store()}`); return cfg; }
  async function refreshAccessToken() {
    const cfg = await getConfig();
    const auth = Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`).toString('base64');
    const body = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: state.refreshToken ?? cfg.refreshToken });
    const res = await fetch('https://accounts.spotify.com/api/token', { method: 'POST', headers: { Authorization: `Basic ${auth}`, 'content-type': 'application/x-www-form-urlencoded' }, body });
    const data = await parseJsonResponse(res).catch(() => null);
    if (!res.ok) throw new Error(safeError(data?.error_description || data?.error || `Token refresh failed (${res.status})`));
    state.accessToken = data.access_token;
    state.tokenExpiresAt = now() + (Number(data.expires_in ?? 3600) * 1000) - 30_000;
    if (data.refresh_token && data.refresh_token !== (state.refreshToken ?? cfg.refreshToken)) { state.refreshToken = data.refresh_token; await keychain.writeRefreshToken(data.refresh_token); }
    else { state.refreshToken = state.refreshToken ?? cfg.refreshToken; }
  }
  async function ensureToken() {
    if (process.env.SPOTIFY_ACCESS_TOKEN) return process.env.SPOTIFY_ACCESS_TOKEN;
    if (!state.accessToken || now() >= state.tokenExpiresAt) await refreshAccessToken();
    return state.accessToken;
  }
  async function request(path, { method = 'GET', query, body, rawBody, contentType, expected = [200] } = {}) {
    const token = await ensureToken();
    const url = new URL(`https://api.spotify.com/v1${path}`);
    if (query) for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    const hasRawBody = rawBody !== undefined;
    const hasJsonBody = body !== undefined;
    const res = await fetch(url, { method, headers: { Authorization: `Bearer ${token}`, ...((hasRawBody || hasJsonBody) ? { 'content-type': contentType ?? (hasRawBody ? 'application/octet-stream' : 'application/json') } : {}) }, body: hasRawBody ? rawBody : (hasJsonBody ? JSON.stringify(body) : undefined) });
    if (expected.includes(res.status)) { if (res.status === 204) return null; return parseJsonResponse(res); }
    if (res.status === 204) return null;
    if (path === '/me/player/currently-playing' && res.status === 200) return parseJsonResponse(res);
    const data = await parseJsonResponse(res).catch(() => null);
    throw new Error(safeError(data?.error?.message || data?.error_description || `Spotify error (${res.status})`));
  }
  async function preflight({ deviceId, requireTarget = false, volumePercent, command = 'mutate', querySource = null } = {}) {
    const [player, devicesRes] = await Promise.all([request('/me/player'), request('/me/player/devices')]);
    const devices = Array.isArray(devicesRes?.devices) ? devicesRes.devices : [];
    const active = summarizeDevice(devices.find((d) => d.is_active) ?? player?.device ?? null);
    const target = deviceId ? summarizeDevice(devices.find((d) => d.id === deviceId) ?? null) : active;
    if (!active && !target) throw new Error('no active target');
    if (deviceId && !target) throw new Error('unknown target device');
    if (!target && requireTarget) throw new Error('no active target');
    if (target?.isRestricted) throw new Error('target device is restricted');
    if (volumePercent !== undefined && target && target.supportsVolume === false) throw new Error('target device does not support volume control');
    const consequence = { active, target, currentVolume: active?.volumePercent ?? null, targetVolume: target?.volumePercent ?? null };
    if (command === 'pause') consequence.mayInterruptPlayback = true;
    if (command === 'resume' || command === 'play') consequence.mayStartPlayback = true;
    if (['next', 'previous', 'seek'].includes(command)) consequence.mayInterruptPlayback = true;
    if (command === 'volume') { consequence.mayInterruptPlayback = true; consequence.requestedVolume = volumePercent; }
    if (command === 'transfer') { consequence.mayTransferPlayback = true; if (querySource?.play) consequence.mayStartPlayback = true; }
    if (command === 'queue-add') { consequence.mayInterruptPlayback = false; }
    if (command === 'play') consequence.mayStartPlayback = true;
    return consequence;
  }
  return { scope: SCOPE, async status({ localOnly = false } = {}) { const cfg = await keychain.readConfig(); const configured = Boolean(cfg.clientId && cfg.clientSecret && cfg.refreshToken && cfg.redirectUri); const result = { configured, keychain: { service: keychain.service ?? null, accounts: keychain.accounts ?? null } }; if (!localOnly && configured) { try { result.profile = summarizeRead('profile', await request('/me')); } catch (err) { result.profileError = safeError(err); } } return envelope({ ok: true, command: 'status', mutates: false, result }); }, async profile() { return envelope({ ok: true, command: 'profile', mutates: false, result: summarizeRead('profile', await request('/me')) }); }, async nowPlaying() { const data = await request('/me/player/currently-playing', { expected: [200, 204] }); return envelope({ ok: true, command: 'now-playing', mutates: false, result: data ? summarizePlayback(data) : { isPlaying: false, item: null, kind: 'unknown' } }); }, async recent(limit = 20) { validateCommandArgs('recent', Number.isInteger(limit) && limit >= 1 && limit <= 50, 'limit must be 1-50'); return envelope({ ok: true, command: 'recent', mutates: false, result: summarizeRead('recent', await request('/me/player/recently-played', { query: { limit } })) }); }, async top(type, range, limit = 20) { validateCommandArgs('top', ['tracks', 'artists'].includes(type), 'type must be tracks or artists'); validateCommandArgs('top', ['short_term', 'medium_term', 'long_term'].includes(range), 'range must be short_term, medium_term, or long_term'); validateCommandArgs('top', Number.isInteger(limit) && limit >= 1 && limit <= 50, 'limit must be 1-50'); return envelope({ ok: true, command: 'top', mutates: false, result: summarizeRead('top', await request(`/me/top/${type}`, { query: { time_range: range, limit } })) }); }, async devices() { return envelope({ ok: true, command: 'devices', mutates: false, result: summarizeRead('devices', await request('/me/player/devices')) }); }, async queue() { return envelope({ ok: true, command: 'queue', mutates: false, result: summarizeRead('queue', await request('/me/player/queue')) }); }, async search({ query, type, limit = 10 }) { validateCommandArgs('search', typeof query === 'string' && query.length > 0, '--query is required'); validateCommandArgs('search', ['track', 'album', 'artist', 'playlist'].includes(type), 'type must be track, album, artist, or playlist'); validateCommandArgs('search', Number.isInteger(limit) && limit >= 1 && limit <= 50, 'limit must be 1-50'); return envelope({ ok: true, command: 'search', mutates: false, result: summarizeRead('search', await request('/search', { query: { q: query, type, limit } })) }); }, async playlists(limit = 20) { validateCommandArgs('playlists', Number.isInteger(limit) && limit >= 1 && limit <= 50, 'limit must be 1-50'); return envelope({ ok: true, command: 'playlists', mutates: false, result: summarizeRead('playlists', await request('/me/playlists', { query: { limit } })) }); }, async playlistItems(playlistId, limit = 50) { validateCommandArgs('playlist-items', /^[A-Za-z0-9]+$/.test(playlistId ?? ''), '--playlist must be a Spotify playlist ID'); validateCommandArgs('playlist-items', Number.isInteger(limit) && limit >= 1 && limit <= 50, 'limit must be 1-50'); return envelope({ ok: true, command: 'playlist-items', mutates: false, result: summarizeRead('playlist-items', await request(`/playlists/${playlistId}/items`, { query: { limit } })) }); }, async playlistCreate({ name, description = '', isPublic = false, execute = false }) { validateCommandArgs('playlist-create', typeof name === 'string' && name.trim().length >= 1 && name.trim().length <= 100, '--name must be 1-100 characters'); validateCommandArgs('playlist-create', typeof description === 'string' && description.length <= 300, '--description must be at most 300 characters'); const consequence = { name: name.trim(), description, public: Boolean(isPublic), collaborative: false, willCreateEmptyPlaylist: true, willVerifyPersistedDetails: true }; if (!execute) return envelope({ ok: true, command: 'playlist-create', mutates: true, dryRun: true, consequence }); const requested = { name: name.trim(), description, public: Boolean(isPublic) }; const created = await request('/me/playlists', { method: 'POST', body: { ...requested, collaborative: false }, expected: [201] }); await request(`/playlists/${created.id}`, { method: 'PUT', body: requested, expected: [200, 204] }); const verified = await request(`/playlists/${created.id}`); for (const [key, value] of Object.entries(requested)) validateCommandArgs('playlist-create', verified?.[key] === value, `Spotify did not persist requested ${key}`); return envelope({ ok: true, command: 'playlist-create', mutates: true, consequence, result: summarizePlaylist(verified) }); }, async playlistUpdate({ playlistId, name, description, isPublic, execute = false }) { validateCommandArgs('playlist-update', /^[A-Za-z0-9]+$/.test(playlistId ?? ''), '--playlist must be a Spotify playlist ID'); validateCommandArgs('playlist-update', name === undefined || (typeof name === 'string' && name.trim().length >= 1 && name.trim().length <= 100), '--name must be 1-100 characters'); validateCommandArgs('playlist-update', description === undefined || (typeof description === 'string' && description.length <= 300), '--description must be at most 300 characters'); validateCommandArgs('playlist-update', isPublic === undefined || typeof isPublic === 'boolean', '--public must be true or false'); validateCommandArgs('playlist-update', name !== undefined || description !== undefined || isPublic !== undefined, 'at least one change is required'); const current = await request(`/playlists/${playlistId}`); const requested = { ...(name === undefined ? {} : { name: name.trim() }), ...(description === undefined ? {} : { description }), ...(isPublic === undefined ? {} : { public: isPublic }) }; const consequence = { current: summarizePlaylist(current), requested }; if (!execute) return envelope({ ok: true, command: 'playlist-update', mutates: true, dryRun: true, consequence }); await request(`/playlists/${playlistId}`, { method: 'PUT', body: requested, expected: [200, 204] }); const verified = await request(`/playlists/${playlistId}`); for (const [key, value] of Object.entries(requested)) validateCommandArgs('playlist-update', verified?.[key] === value, `Spotify did not persist requested ${key}`); return envelope({ ok: true, command: 'playlist-update', mutates: true, consequence, result: summarizePlaylist(verified) }); }, async playlistAdd({ playlistId, uris, position, execute = false }) { validateCommandArgs('playlist-add', /^[A-Za-z0-9]+$/.test(playlistId ?? ''), '--playlist must be a Spotify playlist ID'); const cleaned = parseTrackUris(uris); validateCommandArgs('playlist-add', position === undefined || (Number.isInteger(position) && position >= 0), '--position must be an integer >= 0'); const playlist = await request(`/playlists/${playlistId}`); const consequence = { playlist: summarizePlaylist(playlist), itemCount: cleaned.length, position: position ?? 'append', orderedItems: cleaned.map((uri, index) => ({ position: position === undefined ? null : position + index, uri })) }; if (!execute) return envelope({ ok: true, command: 'playlist-add', mutates: true, dryRun: true, consequence }); const body = { uris: cleaned, ...(position === undefined ? {} : { position }) }; const added = await request(`/playlists/${playlistId}/items`, { method: 'POST', body, expected: [201] }); return envelope({ ok: true, command: 'playlist-add', mutates: true, consequence, result: { snapshotId: added?.snapshot_id ?? null } }); }, async play({ uri, query, deviceId, execute = false }) { const consequence = await preflight({ deviceId, requireTarget: Boolean(deviceId), command: 'play' }); let body = null; if (uri) { const parsed = parseSpotifyUri(uri); body = parsed.type === 'track' ? { uris: [uri] } : { context_uri: uri }; } else { validateCommandArgs('play', typeof query === 'string' && query.length > 0, '--query is required'); const resolved = await request('/search', { query: { q: query, type: 'track', limit: 1 } }); const item = resolved?.tracks?.items?.[0]; if (!item) throw new Error('no track results'); body = { uris: [item.uri] }; consequence.resolved = { track: item.name ?? null, artist: item.artists?.[0]?.name ?? null, uri: item.uri ?? null }; }
    if (!execute) return envelope({ ok: true, command: 'play', mutates: true, dryRun: true, consequence });
    return envelope({ ok: true, command: 'play', mutates: true, consequence, result: await request('/me/player/play', { method: 'PUT', query: deviceId ? { device_id: deviceId } : undefined, body, expected: [204, 200] }) }); }, async pause({ deviceId, execute = false } = {}) { const consequence = await preflight({ deviceId, requireTarget: true, command: 'pause' }); if (!execute) return envelope({ ok: true, command: 'pause', mutates: true, dryRun: true, consequence }); return envelope({ ok: true, command: 'pause', mutates: true, consequence, result: await request('/me/player/pause', { method: 'PUT', query: deviceId ? { device_id: deviceId } : undefined, expected: [204] }) }); }, async resume({ deviceId, execute = false } = {}) { const consequence = await preflight({ deviceId, requireTarget: true, command: 'resume' }); if (!execute) return envelope({ ok: true, command: 'resume', mutates: true, dryRun: true, consequence }); return envelope({ ok: true, command: 'resume', mutates: true, consequence, result: await request('/me/player/play', { method: 'PUT', query: deviceId ? { device_id: deviceId } : undefined, expected: [204] }) }); }, async next({ deviceId, execute = false } = {}) { const consequence = await preflight({ deviceId, requireTarget: true, command: 'next' }); if (!execute) return envelope({ ok: true, command: 'next', mutates: true, dryRun: true, consequence }); return envelope({ ok: true, command: 'next', mutates: true, consequence, result: await request('/me/player/next', { method: 'POST', query: deviceId ? { device_id: deviceId } : undefined, expected: [204] }) }); }, async previous({ deviceId, execute = false } = {}) { const consequence = await preflight({ deviceId, requireTarget: true, command: 'previous' }); if (!execute) return envelope({ ok: true, command: 'previous', mutates: true, dryRun: true, consequence }); return envelope({ ok: true, command: 'previous', mutates: true, consequence, result: await request('/me/player/previous', { method: 'POST', query: deviceId ? { device_id: deviceId } : undefined, expected: [204] }) }); }, async seek(positionMs, { deviceId, execute = false } = {}) { validateCommandArgs('seek', Number.isInteger(positionMs) && positionMs >= 0, 'position-ms must be an integer >= 0'); const consequence = await preflight({ deviceId, requireTarget: true, command: 'seek' }); if (!execute) return envelope({ ok: true, command: 'seek', mutates: true, dryRun: true, consequence: { ...consequence, positionMs } }); return envelope({ ok: true, command: 'seek', mutates: true, consequence: { ...consequence, positionMs }, result: await request('/me/player/seek', { method: 'PUT', query: { position_ms: positionMs, ...(deviceId ? { device_id: deviceId } : {}) }, expected: [204] }) }); }, async volume(percent, { deviceId, execute = false } = {}) { validateCommandArgs('volume', Number.isInteger(percent) && percent >= 0 && percent <= 100, 'percent must be 0-100 integer'); const consequence = await preflight({ deviceId, requireTarget: true, volumePercent: percent, command: 'volume' }); if (!execute) return envelope({ ok: true, command: 'volume', mutates: true, dryRun: true, consequence: { ...consequence, targetVolume: percent } }); return envelope({ ok: true, command: 'volume', mutates: true, consequence: { ...consequence, targetVolume: percent }, result: await request('/me/player/volume', { method: 'PUT', query: { volume_percent: percent, ...(deviceId ? { device_id: deviceId } : {}) }, expected: [204] }) }); }, async shuffle(state, { deviceId, execute = false } = {}) { validateCommandArgs('shuffle', typeof state === 'boolean', 'state must be true or false'); const consequence = await preflight({ deviceId, requireTarget: true, command: 'shuffle' }); if (!execute) return envelope({ ok: true, command: 'shuffle', mutates: true, dryRun: true, consequence: { ...consequence, targetState: state } }); return envelope({ ok: true, command: 'shuffle', mutates: true, consequence: { ...consequence, targetState: state }, result: await request('/me/player/shuffle', { method: 'PUT', query: { state, ...(deviceId ? { device_id: deviceId } : {}) }, expected: [204] }) }); }, async repeat(state, { deviceId, execute = false } = {}) { validateCommandArgs('repeat', ['track', 'context', 'off'].includes(state), 'state must be track, context, or off'); const consequence = await preflight({ deviceId, requireTarget: true, command: 'repeat' }); if (!execute) return envelope({ ok: true, command: 'repeat', mutates: true, dryRun: true, consequence: { ...consequence, targetState: state } }); return envelope({ ok: true, command: 'repeat', mutates: true, consequence: { ...consequence, targetState: state }, result: await request('/me/player/repeat', { method: 'PUT', query: { state, ...(deviceId ? { device_id: deviceId } : {}) }, expected: [204] }) }); }, async transfer(deviceId, { play = false, execute = false } = {}) { validateCommandArgs('transfer', typeof deviceId === 'string' && deviceId.length > 0, '--device is required'); const consequence = await preflight({ deviceId, requireTarget: true, command: 'transfer', querySource: { play } }); const body = { device_ids: [deviceId], play: Boolean(play) }; if (!execute) return envelope({ ok: true, command: 'transfer', mutates: true, dryRun: true, consequence: { ...consequence, play: Boolean(play) } }); return envelope({ ok: true, command: 'transfer', mutates: true, consequence: { ...consequence, play: Boolean(play) }, result: await request('/me/player', { method: 'PUT', body, expected: [204] }) }); }, async queueAdd({ uri, query, deviceId, execute = false }) { const consequence = await preflight({ deviceId, requireTarget: true, command: 'queue-add' }); let resolved = uri; if (!resolved) { validateCommandArgs('queue-add', typeof query === 'string' && query.length > 0, '--query is required'); const search = await request('/search', { query: { q: query, type: 'track', limit: 1 } }); const item = search?.tracks?.items?.[0]; if (!item) throw new Error('no track results'); resolved = item.uri; consequence.resolved = { track: item.name ?? null, artist: item.artists?.[0]?.name ?? null, uri: item.uri ?? null }; } else { validateCommandArgs('queue-add', /^spotify:track:[A-Za-z0-9]+$/.test(resolved), 'queue-add only accepts spotify:track URIs'); } if (!execute) return envelope({ ok: true, command: 'queue-add', mutates: true, dryRun: true, consequence: { ...consequence, uri: resolved } }); return envelope({ ok: true, command: 'queue-add', mutates: true, consequence: { ...consequence, uri: resolved }, result: await request('/me/player/queue', { method: 'POST', query: { uri: resolved, ...(deviceId ? { device_id: deviceId } : {}) }, expected: [200, 204] }) }); }, async reauth({ openBrowser = openUrl, listen = listenOAuth } = {}) { const cfg = await getOAuthConfig(); const token = await oauthFlow.start({ clientId: cfg.clientId, clientSecret: cfg.clientSecret, redirectUri: cfg.redirectUri, scope: SCOPE, openBrowser, listen }); if (token.refreshToken) await keychain.writeRefreshToken(token.refreshToken); state.accessToken = token.accessToken; state.refreshToken = token.refreshToken ?? cfg.refreshToken ?? null; state.tokenExpiresAt = now() + (Number(token.expiresIn ?? 3600) * 1000) - 30_000; return envelope({ ok: true, command: 'auth', mutates: true, result: { authorized: true } }); }, _internal: { state, safeError, request, refreshAccessToken, preflight, summarizeDevice, summarizePlayback } };
}
