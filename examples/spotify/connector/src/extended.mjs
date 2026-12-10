import { createHash } from 'node:crypto';
import { basename } from 'node:path';
import { readFile } from 'node:fs/promises';

function envelope({ ok = true, command, mutates, dryRun, consequence, result }) {
  const value = { ok, command, mutates };
  if (dryRun !== undefined) value.dryRun = dryRun;
  if (consequence !== undefined) value.consequence = consequence;
  if (result !== undefined) value.result = result;
  return value;
}

function requireArg(command, condition, message) {
  if (!condition) throw new Error(`${command}: ${message}`);
}

function parseId(value, type, command) {
  const raw = String(value ?? '').trim();
  const match = new RegExp(`^(?:spotify:${type}:)?([A-Za-z0-9]+)$`).exec(raw);
  requireArg(command, Boolean(match), `expected a Spotify ${type} ID or URI`);
  return match[1];
}

function parseUris(value, { command, allowedTypes, max }) {
  const values = Array.isArray(value) ? value : String(value ?? '').split(',');
  const uris = values.map((uri) => String(uri).trim()).filter(Boolean);
  requireArg(command, uris.length >= 1 && uris.length <= max, `expected 1-${max} Spotify URIs`);
  const pattern = new RegExp(`^spotify:(${allowedTypes.join('|')}):[A-Za-z0-9]+$`);
  for (const uri of uris) requireArg(command, pattern.test(uri), `unsupported or invalid URI: ${uri}`);
  return uris;
}

function summarizeArtist(artist) {
  return {
    name: artist?.name ?? null,
    uri: artist?.uri ?? null,
    genres: Array.isArray(artist?.genres) ? artist.genres : [],
    followers: artist?.followers?.total ?? null,
  };
}

function summarizeTrack(track) {
  return {
    type: 'track',
    name: track?.name ?? null,
    artists: track?.artists?.map((artist) => artist.name) ?? [],
    album: track?.album?.name ?? null,
    uri: track?.uri ?? null,
    durationMs: track?.duration_ms ?? null,
    explicit: track?.explicit ?? null,
  };
}

function summarizeAlbum(album, { includeTracks = false } = {}) {
  const summary = {
    type: 'album',
    name: album?.name ?? null,
    artists: album?.artists?.map((artist) => artist.name) ?? [],
    uri: album?.uri ?? null,
    releaseDate: album?.release_date ?? null,
    totalTracks: album?.total_tracks ?? null,
    albumType: album?.album_type ?? null,
  };
  if (includeTracks) summary.tracks = album?.tracks?.items?.map(summarizeTrack) ?? [];
  return summary;
}

function summarizeEpisode(episode) {
  return {
    type: 'episode',
    name: episode?.name ?? null,
    show: episode?.show?.name ?? null,
    publisher: episode?.show?.publisher ?? null,
    uri: episode?.uri ?? null,
    releaseDate: episode?.release_date ?? null,
    durationMs: episode?.duration_ms ?? null,
    explicit: episode?.explicit ?? null,
  };
}

function summarizeShow(show) {
  return {
    type: 'show',
    name: show?.name ?? null,
    publisher: show?.publisher ?? null,
    uri: show?.uri ?? null,
    totalEpisodes: show?.total_episodes ?? null,
    explicit: show?.explicit ?? null,
  };
}

function summarizeMedia(item) {
  if (!item) return null;
  if (item.type === 'episode') return summarizeEpisode(item);
  if (item.type === 'show') return summarizeShow(item);
  if (item.type === 'album') return summarizeAlbum(item);
  if (item.type === 'artist') return summarizeArtist(item);
  if (item.type === 'playlist') return { type: 'playlist', name: item.name ?? null, uri: item.uri ?? null, owner: item.owner?.display_name ?? null, totalItems: item.items?.total ?? item.tracks?.total ?? null };
  return summarizeTrack(item);
}

function summarizePage(data, mapper) {
  return {
    items: Array.isArray(data?.items) ? data.items.map(mapper) : [],
    total: data?.total ?? 0,
    limit: data?.limit ?? null,
    offset: data?.offset ?? 0,
    hasMore: Boolean(data?.next),
  };
}

function arraysEqual(a, b) {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function expectedReorder(uris, rangeStart, insertBefore, rangeLength) {
  const moved = uris.slice(rangeStart, rangeStart + rangeLength);
  const rest = [...uris.slice(0, rangeStart), ...uris.slice(rangeStart + rangeLength)];
  const adjusted = insertBefore > rangeStart ? insertBefore - rangeLength : insertBefore;
  rest.splice(adjusted, 0, ...moved);
  return rest;
}

export function createSpotifyExtensions(client) {
  const request = client?._internal?.request;
  const preflight = client?._internal?.preflight;
  if (typeof request !== 'function' || typeof preflight !== 'function') throw new Error('Spotify client internals are unavailable');

  async function libraryStatuses(uris) {
    const data = await request('/me/library/contains', { query: { uris: uris.join(',') } });
    requireArg('library-check', Array.isArray(data) && data.length === uris.length, 'Spotify returned an invalid saved-state response');
    return uris.map((uri, index) => ({ uri, saved: Boolean(data[index]) }));
  }

  async function readAllPlaylistItems(playlistId) {
    const items = [];
    let offset = 0;
    for (let page = 0; page < 20; page += 1) {
      const data = await request(`/playlists/${playlistId}/items`, { query: { limit: 50, offset, additional_types: 'track,episode' } });
      const batch = Array.isArray(data?.items) ? data.items : [];
      for (const entry of batch) {
        const item = entry?.item ?? entry?.track ?? null;
        requireArg('playlist-read', Boolean(item?.uri), 'playlist contains an unavailable item without a URI');
        items.push(summarizeMedia(item));
      }
      if (!data?.next || batch.length === 0) return { items, total: data?.total ?? items.length };
      offset += batch.length;
    }
    throw new Error('playlist-read: playlist exceeds the guarded 1000-item inspection limit');
  }

  async function playlistState(playlistId) {
    const id = parseId(playlistId, 'playlist', 'playlist-read');
    const [metadata, page] = await Promise.all([request(`/playlists/${id}`), readAllPlaylistItems(id)]);
    return {
      id,
      name: metadata?.name ?? null,
      uri: metadata?.uri ?? `spotify:playlist:${id}`,
      public: metadata?.public ?? null,
      ownerId: metadata?.owner?.id ?? null,
      snapshotId: metadata?.snapshot_id ?? null,
      items: page.items,
      total: page.items.length,
    };
  }

  async function verifyPlaylist(playlistId, expectedUris, command) {
    const after = await playlistState(playlistId);
    const actualUris = after.items.map((item) => item.uri);
    requireArg(command, arraysEqual(actualUris, expectedUris), 'receiver-side playlist order did not match the requested result');
    return { playlist: { id: after.id, name: after.name, public: after.public }, totalItems: actualUris.length, items: after.items };
  }

  return {
    async nowPlaying() {
      const data = await request('/me/player/currently-playing', { expected: [200, 204] });
      if (!data) return envelope({ command: 'now-playing', mutates: false, result: { isPlaying: false, kind: 'unknown', item: null } });
      const kind = data.currently_playing_type ?? data.item?.type ?? 'unknown';
      return envelope({ command: 'now-playing', mutates: false, result: { isPlaying: Boolean(data.is_playing), kind, progressMs: data.progress_ms ?? null, item: kind === 'ad' ? null : summarizeMedia(data.item) } });
    },

    async queue() {
      const data = await request('/me/player/queue');
      return envelope({ command: 'queue', mutates: false, result: { currentlyPlaying: summarizeMedia(data?.currently_playing), queue: Array.isArray(data?.queue) ? data.queue.map(summarizeMedia) : [] } });
    },

    async search({ query, type, limit = 10 }) {
      requireArg('search', typeof query === 'string' && query.length > 0, '--query is required');
      requireArg('search', ['track', 'album', 'artist', 'playlist', 'show', 'episode'].includes(type), 'type must be track, album, artist, playlist, show, or episode');
      requireArg('search', Number.isInteger(limit) && limit >= 1 && limit <= 10, 'limit must be 1-10 under current Development Mode policy');
      const data = await request('/search', { query: { q: query, type, limit } });
      const page = data?.[`${type}s`] ?? null;
      return envelope({ command: 'search', mutates: false, result: { type, ...summarizePage(page, summarizeMedia) } });
    },

    async savedTracks({ limit = 20, offset = 0 } = {}) {
      requireArg('saved-tracks', Number.isInteger(limit) && limit >= 1 && limit <= 50, 'limit must be 1-50');
      requireArg('saved-tracks', Number.isInteger(offset) && offset >= 0, 'offset must be an integer >= 0');
      const data = await request('/me/tracks', { query: { limit, offset } });
      return envelope({ command: 'saved-tracks', mutates: false, result: summarizePage(data, (entry) => ({ addedAt: entry?.added_at ?? null, ...summarizeTrack(entry?.track) })) });
    },

    async savedAlbums({ limit = 20, offset = 0 } = {}) {
      requireArg('saved-albums', Number.isInteger(limit) && limit >= 1 && limit <= 50, 'limit must be 1-50');
      requireArg('saved-albums', Number.isInteger(offset) && offset >= 0, 'offset must be an integer >= 0');
      const data = await request('/me/albums', { query: { limit, offset } });
      return envelope({ command: 'saved-albums', mutates: false, result: summarizePage(data, (entry) => ({ addedAt: entry?.added_at ?? null, ...summarizeAlbum(entry?.album) })) });
    },

    async libraryCheck({ uris }) {
      const cleaned = parseUris(uris, { command: 'library-check', allowedTypes: ['track', 'album', 'episode', 'show'], max: 40 });
      return envelope({ command: 'library-check', mutates: false, result: { items: await libraryStatuses(cleaned) } });
    },

    async librarySave({ uris, execute = false }) {
      const cleaned = parseUris(uris, { command: 'library-save', allowedTypes: ['track', 'album', 'episode', 'show'], max: 40 });
      const before = await libraryStatuses(cleaned);
      const consequence = { items: before, willSave: before.filter((item) => !item.saved).map((item) => item.uri), idempotent: true };
      if (!execute) return envelope({ command: 'library-save', mutates: true, dryRun: true, consequence });
      await request('/me/library', { method: 'PUT', query: { uris: cleaned.join(',') }, expected: [200] });
      const after = await libraryStatuses(cleaned);
      requireArg('library-save', after.every((item) => item.saved), 'receiver-side saved state did not confirm every item');
      return envelope({ command: 'library-save', mutates: true, consequence, result: { items: after } });
    },

    async libraryRemove({ uris, execute = false }) {
      const cleaned = parseUris(uris, { command: 'library-remove', allowedTypes: ['track', 'album', 'episode', 'show'], max: 40 });
      const before = await libraryStatuses(cleaned);
      const consequence = { items: before, willRemove: before.filter((item) => item.saved).map((item) => item.uri), idempotent: true };
      if (!execute) return envelope({ command: 'library-remove', mutates: true, dryRun: true, consequence });
      await request('/me/library', { method: 'DELETE', query: { uris: cleaned.join(',') }, expected: [200] });
      const after = await libraryStatuses(cleaned);
      requireArg('library-remove', after.every((item) => !item.saved), 'receiver-side saved state still reports one or more items');
      return envelope({ command: 'library-remove', mutates: true, consequence, result: { items: after } });
    },

    async followCheck({ uris }) {
      const cleaned = parseUris(uris, { command: 'follow-check', allowedTypes: ['artist', 'user', 'playlist'], max: 40 });
      return envelope({ command: 'follow-check', mutates: false, result: { items: await libraryStatuses(cleaned) } });
    },

    async followSave({ uris, execute = false }) {
      const cleaned = parseUris(uris, { command: 'follow-save', allowedTypes: ['artist', 'user', 'playlist'], max: 40 });
      const before = await libraryStatuses(cleaned);
      const consequence = { items: before, willFollow: before.filter((item) => !item.saved).map((item) => item.uri), idempotent: true, requiresScopes: ['user-follow-modify', 'playlist-modify-public'] };
      if (!execute) return envelope({ command: 'follow-save', mutates: true, dryRun: true, consequence });
      await request('/me/library', { method: 'PUT', query: { uris: cleaned.join(',') }, expected: [200] });
      const after = await libraryStatuses(cleaned);
      requireArg('follow-save', after.every((item) => item.saved), 'receiver-side followed state did not confirm every item');
      return envelope({ command: 'follow-save', mutates: true, consequence, result: { items: after } });
    },

    async followRemove({ uris, execute = false }) {
      const cleaned = parseUris(uris, { command: 'follow-remove', allowedTypes: ['artist', 'user', 'playlist'], max: 40 });
      const before = await libraryStatuses(cleaned);
      const consequence = { items: before, willUnfollow: before.filter((item) => item.saved).map((item) => item.uri), idempotent: true, requiresScopes: ['user-follow-modify', 'playlist-modify-public'] };
      if (!execute) return envelope({ command: 'follow-remove', mutates: true, dryRun: true, consequence });
      await request('/me/library', { method: 'DELETE', query: { uris: cleaned.join(',') }, expected: [200] });
      const after = await libraryStatuses(cleaned);
      requireArg('follow-remove', after.every((item) => !item.saved), 'receiver-side followed state still reports one or more items');
      return envelope({ command: 'follow-remove', mutates: true, consequence, result: { items: after } });
    },

    async album({ album }) {
      const id = parseId(album, 'album', 'album');
      return envelope({ command: 'album', mutates: false, result: summarizeAlbum(await request(`/albums/${id}`), { includeTracks: true }) });
    },

    async artist({ artist }) {
      const id = parseId(artist, 'artist', 'artist');
      return envelope({ command: 'artist', mutates: false, result: summarizeArtist(await request(`/artists/${id}`)) });
    },

    async artistAlbums({ artist, limit = 20, offset = 0, groups }) {
      const id = parseId(artist, 'artist', 'artist-albums');
      requireArg('artist-albums', Number.isInteger(limit) && limit >= 1 && limit <= 50, 'limit must be 1-50');
      requireArg('artist-albums', Number.isInteger(offset) && offset >= 0, 'offset must be an integer >= 0');
      if (groups !== undefined) requireArg('artist-albums', /^(album|single|appears_on|compilation)(,(album|single|appears_on|compilation))*$/.test(groups), 'invalid include-groups value');
      const data = await request(`/artists/${id}/albums`, { query: { limit, offset, include_groups: groups } });
      return envelope({ command: 'artist-albums', mutates: false, result: summarizePage(data, summarizeAlbum) });
    },

    async playItem({ uri, deviceId, execute = false }) {
      const [cleaned] = parseUris([uri], { command: 'play', allowedTypes: ['track', 'episode'], max: 1 });
      const consequence = await preflight({ deviceId, requireTarget: Boolean(deviceId), command: 'play' });
      consequence.resolved = { uri: cleaned, type: cleaned.split(':')[1] };
      if (!execute) return envelope({ command: 'play', mutates: true, dryRun: true, consequence });
      await request('/me/player/play', { method: 'PUT', query: deviceId ? { device_id: deviceId } : undefined, body: { uris: [cleaned] }, expected: [200, 204] });
      return envelope({ command: 'play', mutates: true, consequence, result: null });
    },

    async queueAddItem({ uri, deviceId, execute = false }) {
      const [cleaned] = parseUris([uri], { command: 'queue-add', allowedTypes: ['track', 'episode'], max: 1 });
      const consequence = await preflight({ deviceId, requireTarget: true, command: 'queue-add' });
      consequence.resolved = { uri: cleaned, type: cleaned.split(':')[1] };
      if (!execute) return envelope({ command: 'queue-add', mutates: true, dryRun: true, consequence });
      await request('/me/player/queue', { method: 'POST', query: { uri: cleaned, ...(deviceId ? { device_id: deviceId } : {}) }, expected: [200, 204] });
      return envelope({ command: 'queue-add', mutates: true, consequence, result: null });
    },

    async playlistRemove({ playlistId, uris, execute = false }) {
      const id = parseId(playlistId, 'playlist', 'playlist-remove');
      const cleaned = [...new Set(parseUris(uris, { command: 'playlist-remove', allowedTypes: ['track', 'episode'], max: 100 }))];
      const before = await playlistState(id);
      const removeSet = new Set(cleaned);
      const removed = before.items.filter((item) => removeSet.has(item.uri));
      const expected = before.items.filter((item) => !removeSet.has(item.uri)).map((item) => item.uri);
      const consequence = { playlist: { id, name: before.name, public: before.public }, removesAllOccurrences: true, requestedUris: cleaned, matchingOccurrences: removed.length, beforeCount: before.total, afterCount: expected.length };
      if (!execute) return envelope({ command: 'playlist-remove', mutates: true, dryRun: true, consequence });
      if (removed.length > 0) await request(`/playlists/${id}/items`, { method: 'DELETE', body: { items: cleaned.map((uri) => ({ uri })), snapshot_id: before.snapshotId }, expected: [200] });
      return envelope({ command: 'playlist-remove', mutates: true, consequence, result: await verifyPlaylist(id, expected, 'playlist-remove') });
    },

    async playlistReorder({ playlistId, rangeStart, insertBefore, rangeLength = 1, execute = false }) {
      const id = parseId(playlistId, 'playlist', 'playlist-reorder');
      const before = await playlistState(id);
      requireArg('playlist-reorder', Number.isInteger(rangeStart) && rangeStart >= 0 && rangeStart < before.total, 'range-start is out of bounds');
      requireArg('playlist-reorder', Number.isInteger(rangeLength) && rangeLength >= 1 && rangeStart + rangeLength <= before.total, 'range-length is out of bounds');
      requireArg('playlist-reorder', Number.isInteger(insertBefore) && insertBefore >= 0 && insertBefore <= before.total, 'insert-before is out of bounds');
      requireArg('playlist-reorder', insertBefore < rangeStart || insertBefore > rangeStart + rangeLength, 'insert-before cannot point inside the moved range');
      const beforeUris = before.items.map((item) => item.uri);
      const expected = expectedReorder(beforeUris, rangeStart, insertBefore, rangeLength);
      const consequence = { playlist: { id, name: before.name, public: before.public }, rangeStart, rangeLength, insertBefore, movedItems: before.items.slice(rangeStart, rangeStart + rangeLength), beforeCount: before.total, afterCount: before.total };
      if (!execute) return envelope({ command: 'playlist-reorder', mutates: true, dryRun: true, consequence });
      await request(`/playlists/${id}/items`, { method: 'PUT', body: { range_start: rangeStart, insert_before: insertBefore, range_length: rangeLength, snapshot_id: before.snapshotId }, expected: [200] });
      return envelope({ command: 'playlist-reorder', mutates: true, consequence, result: await verifyPlaylist(id, expected, 'playlist-reorder') });
    },

    async playlistReplace({ playlistId, uris, execute = false }) {
      const id = parseId(playlistId, 'playlist', 'playlist-replace');
      const cleaned = parseUris(uris, { command: 'playlist-replace', allowedTypes: ['track', 'episode'], max: 100 });
      const before = await playlistState(id);
      const consequence = { playlist: { id, name: before.name, public: before.public }, destructiveOverwrite: true, beforeCount: before.total, afterCount: cleaned.length, orderedUris: cleaned };
      if (!execute) return envelope({ command: 'playlist-replace', mutates: true, dryRun: true, consequence });
      await request(`/playlists/${id}/items`, { method: 'PUT', body: { uris: cleaned }, expected: [200] });
      return envelope({ command: 'playlist-replace', mutates: true, consequence, result: await verifyPlaylist(id, cleaned, 'playlist-replace') });
    },

    async playlistDedupe({ playlistId, execute = false }) {
      const id = parseId(playlistId, 'playlist', 'playlist-dedupe');
      const before = await playlistState(id);
      const seen = new Set();
      const expected = before.items.map((item) => item.uri).filter((uri) => { if (seen.has(uri)) return false; seen.add(uri); return true; });
      requireArg('playlist-dedupe', expected.length <= 100, 'deduplicated playlist would exceed Spotify\'s 100-item atomic replace limit');
      const consequence = { playlist: { id, name: before.name, public: before.public }, preservesFirstOccurrence: true, beforeCount: before.total, afterCount: expected.length, duplicatesRemoved: before.total - expected.length };
      if (!execute) return envelope({ command: 'playlist-dedupe', mutates: true, dryRun: true, consequence });
      if (expected.length !== before.total) await request(`/playlists/${id}/items`, { method: 'PUT', body: { uris: expected }, expected: [200] });
      return envelope({ command: 'playlist-dedupe', mutates: true, consequence, result: await verifyPlaylist(id, expected, 'playlist-dedupe') });
    },

    async playlistMerge({ sourceId, destinationId, dedupe = false, execute = false }) {
      const source = await playlistState(parseId(sourceId, 'playlist', 'playlist-merge'));
      const destination = await playlistState(parseId(destinationId, 'playlist', 'playlist-merge'));
      requireArg('playlist-merge', source.id !== destination.id, 'source and destination must be different playlists');
      let expected = [...destination.items.map((item) => item.uri), ...source.items.map((item) => item.uri)];
      if (dedupe) { const seen = new Set(); expected = expected.filter((uri) => { if (seen.has(uri)) return false; seen.add(uri); return true; }); }
      requireArg('playlist-merge', expected.length <= 100, 'merged playlist would exceed Spotify\'s 100-item atomic replace limit');
      const consequence = { source: { id: source.id, name: source.name, count: source.total }, destination: { id: destination.id, name: destination.name, count: destination.total, public: destination.public }, destructiveDestinationOverwrite: true, dedupe: Boolean(dedupe), finalCount: expected.length };
      if (!execute) return envelope({ command: 'playlist-merge', mutates: true, dryRun: true, consequence });
      await request(`/playlists/${destination.id}/items`, { method: 'PUT', body: { uris: expected }, expected: [200] });
      return envelope({ command: 'playlist-merge', mutates: true, consequence, result: await verifyPlaylist(destination.id, expected, 'playlist-merge') });
    },

    async playlistCover({ playlistId, file, execute = false }) {
      const id = parseId(playlistId, 'playlist', 'playlist-cover');
      requireArg('playlist-cover', typeof file === 'string' && file.length > 0, '--file is required');
      const [playlist, bytes] = await Promise.all([request(`/playlists/${id}`), readFile(file)]);
      requireArg('playlist-cover', bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes.at(-2) === 0xff && bytes.at(-1) === 0xd9, 'file must be a complete JPEG image');
      const encoded = bytes.toString('base64');
      requireArg('playlist-cover', Buffer.byteLength(encoded, 'ascii') <= 256 * 1024, 'base64 JPEG payload exceeds Spotify\'s 256 KB limit');
      const consequence = { playlist: { id, name: playlist?.name ?? null, public: playlist?.public ?? null, ownerId: playlist?.owner?.id ?? null }, file: basename(file), sourceBytes: bytes.length, encodedBytes: Buffer.byteLength(encoded, 'ascii'), sha256: createHash('sha256').update(bytes).digest('hex'), replacesCurrentCover: true, requiresScopes: ['ugc-image-upload', playlist?.public ? 'playlist-modify-public' : 'playlist-modify-private'] };
      if (!execute) return envelope({ command: 'playlist-cover', mutates: true, dryRun: true, consequence });
      await request(`/playlists/${id}/images`, { method: 'PUT', rawBody: encoded, contentType: 'image/jpeg', expected: [202] });
      const images = await request(`/playlists/${id}/images`);
      requireArg('playlist-cover', Array.isArray(images) && images.length > 0, 'Spotify accepted the upload but no receiver-side playlist image is visible');
      return envelope({ command: 'playlist-cover', mutates: true, consequence, result: { accepted: true, receiverImageCount: images.length, images: images.map((image) => ({ width: image.width ?? null, height: image.height ?? null, url: image.url ?? null })) } });
    },
  };
}
