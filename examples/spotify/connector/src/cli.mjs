// Modified for Sanctum, 2026: --name=value splits at the first equals sign only, so the value keeps any later one.
import { createSpotifyClient } from './client.mjs';
import { createCredentialAdapter } from './credential-store.mjs';
import { createSpotifyExtensions } from './extended.mjs';

function json(value) { process.stdout.write(`${JSON.stringify(value)}\n`); }

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (!a.startsWith('--')) { args._.push(a); continue; }
    const eq = a.indexOf('=');
    if (eq > 0) { args[a.slice(2, eq)] = a.slice(eq + 1); continue; }
    const k = a.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) { args[k] = next; i += 1; } else { args[k] = true; }
  }
  return args;
}

function execFlag(v) { return v === true || v === 'true'; }
const MUTATION_COMMANDS = new Set(['auth', 'library-save', 'library-remove', 'playlist-create', 'playlist-update', 'playlist-add', 'playlist-remove', 'playlist-reorder', 'playlist-replace', 'playlist-dedupe', 'playlist-merge', 'play', 'pause', 'resume', 'next', 'previous', 'seek', 'volume', 'shuffle', 'repeat', 'transfer', 'queue-add']);

export async function main(argv = process.argv.slice(2), deps = {}) {
  const args = parseArgs(argv);
  const command = args._[0] || 'help';
  const client = deps.client ?? createSpotifyClient({ fetch: deps.fetch ?? globalThis.fetch, ...deps, keychain: deps.keychain ?? createCredentialAdapter() });
  const extended = deps.extended ?? (client?._internal ? createSpotifyExtensions(client) : null);
  try {
    if (command === 'help') return json({ ok: true, command: 'help', mutates: false, result: { commands: ['status','status-local','auth','profile','now-playing','recent','top','saved-tracks','saved-albums','library-check','library-save','library-remove','devices','queue','search','album','artist','artist-albums','playlists','playlist-items','playlist-create','playlist-update','playlist-add','playlist-remove','playlist-reorder','playlist-replace','playlist-dedupe','playlist-merge','play','pause','resume','next','previous','seek','volume','shuffle','repeat','transfer','queue-add'] } });
    if (command === 'status-local') return json({ ok: true, command: 'status-local', mutates: false, result: { localOnly: true } });
    if (command === 'status') return json(await client.status({ localOnly: execFlag(args['local-only']) }));
    if (command === 'auth') return json(await client.reauth());
    if (command === 'profile') return json(await client.profile());
    if (command === 'now-playing') return json(await extended.nowPlaying());
    if (command === 'recent') return json(await client.recent(Number(args.limit ?? 20)));
    if (command === 'top') return json(await client.top(args.type, args.range, Number(args.limit ?? 20)));
    if (command === 'saved-tracks') return json(await extended.savedTracks({ limit: Number(args.limit ?? 20), offset: Number(args.offset ?? 0) }));
    if (command === 'saved-albums') return json(await extended.savedAlbums({ limit: Number(args.limit ?? 20), offset: Number(args.offset ?? 0) }));
    if (command === 'library-check') return json(await extended.libraryCheck({ uris: args.uris }));
    if (command === 'library-save') return json(await extended.librarySave({ uris: args.uris, execute: execFlag(args.execute) }));
    if (command === 'library-remove') return json(await extended.libraryRemove({ uris: args.uris, execute: execFlag(args.execute) }));
    if (command === 'devices') return json(await client.devices());
    if (command === 'queue') return json(await extended.queue());
    if (command === 'search') return json(await extended.search({ query: args.query, type: args.type, limit: Number(args.limit ?? 10) }));
    if (command === 'album') return json(await extended.album({ album: args.album ?? args.uri ?? args.id }));
    if (command === 'artist') return json(await extended.artist({ artist: args.artist ?? args.uri ?? args.id }));
    if (command === 'artist-albums') return json(await extended.artistAlbums({ artist: args.artist ?? args.uri ?? args.id, limit: Number(args.limit ?? 20), offset: Number(args.offset ?? 0), groups: args['include-groups'] }));
    if (command === 'playlists') return json(await client.playlists(Number(args.limit ?? 20)));
    if (command === 'playlist-items') return json(await client.playlistItems(args.playlist, Number(args.limit ?? 50)));
    if (command === 'playlist-create') return json(await client.playlistCreate({ name: args.name, description: args.description ?? '', isPublic: execFlag(args.public), execute: execFlag(args.execute) }));
    if (command === 'playlist-update') return json(await client.playlistUpdate({ playlistId: args.playlist, name: args.name, description: args.description, isPublic: args.public === undefined ? undefined : execFlag(args.public), execute: execFlag(args.execute) }));
    if (command === 'playlist-add') return json(await client.playlistAdd({ playlistId: args.playlist, uris: args.uris, position: args.position === undefined ? undefined : Number(args.position), execute: execFlag(args.execute) }));
    if (command === 'playlist-remove') return json(await extended.playlistRemove({ playlistId: args.playlist, uris: args.uris, execute: execFlag(args.execute) }));
    if (command === 'playlist-reorder') return json(await extended.playlistReorder({ playlistId: args.playlist, rangeStart: Number(args['range-start']), insertBefore: Number(args['insert-before']), rangeLength: Number(args['range-length'] ?? 1), execute: execFlag(args.execute) }));
    if (command === 'playlist-replace') return json(await extended.playlistReplace({ playlistId: args.playlist, uris: args.uris, execute: execFlag(args.execute) }));
    if (command === 'playlist-dedupe') return json(await extended.playlistDedupe({ playlistId: args.playlist, execute: execFlag(args.execute) }));
    if (command === 'playlist-merge') return json(await extended.playlistMerge({ sourceId: args.source, destinationId: args.destination, dedupe: execFlag(args.dedupe), execute: execFlag(args.execute) }));
    if (command === 'play') return json(args.uri && /^spotify:episode:/.test(args.uri) ? await extended.playItem({ uri: args.uri, deviceId: args.device, execute: execFlag(args.execute) }) : await client.play({ uri: args.uri, query: args.query, deviceId: args.device, execute: execFlag(args.execute) }));
    if (command === 'pause') return json(await client.pause({ deviceId: args.device, execute: execFlag(args.execute) }));
    if (command === 'resume') return json(await client.resume({ deviceId: args.device, execute: execFlag(args.execute) }));
    if (command === 'next') return json(await client.next({ deviceId: args.device, execute: execFlag(args.execute) }));
    if (command === 'previous') return json(await client.previous({ deviceId: args.device, execute: execFlag(args.execute) }));
    if (command === 'seek') return json(await client.seek(Number(args['position-ms']), { deviceId: args.device, execute: execFlag(args.execute) }));
    if (command === 'volume') return json(await client.volume(Number(args.percent), { deviceId: args.device, execute: execFlag(args.execute) }));
    if (command === 'shuffle') return json(await client.shuffle(args.state === 'true' || args.state === true, { deviceId: args.device, execute: execFlag(args.execute) }));
    if (command === 'repeat') return json(await client.repeat(args.state, { deviceId: args.device, execute: execFlag(args.execute) }));
    if (command === 'transfer') return json(await client.transfer(args.device, { play: args.play === 'true', execute: execFlag(args.execute) }));
    if (command === 'queue-add') return json(args.uri && /^spotify:episode:/.test(args.uri) ? await extended.queueAddItem({ uri: args.uri, deviceId: args.device, execute: execFlag(args.execute) }) : await client.queueAdd({ uri: args.uri, query: args.query, deviceId: args.device, execute: execFlag(args.execute) }));
    throw new Error(`Unknown command: ${command}`);
  } catch (err) {
    json({ ok: false, command, mutates: MUTATION_COMMANDS.has(command), error: String(err?.message ?? err) });
    process.exitCode = 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    process.stderr.write(`${String(err.message || err)}\n`);
    process.exitCode = 1;
  });
}
