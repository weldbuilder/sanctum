#!/usr/bin/env node
// Modified for Sanctum, 2026: a value that starts with a dash is passed as --name=value, so the command line cannot read it as a flag.
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const CLI = process.env.SPOTIFY_CLI_PATH || resolve(here, '../bin/spotify.mjs');
const KEYCHAIN_SERVICE = process.env.SPOTIFY_KEYCHAIN_SERVICE || 'spotify-local-first-connector';
const SERVER = { name: 'spotify-local-first', version: '1.1.3' };

const READ_OPERATIONS = [
  'status-local', 'status', 'profile', 'now-playing', 'recent', 'top',
  'saved-tracks', 'saved-albums', 'library-check', 'devices', 'queue',
  'search', 'album', 'artist', 'artist-albums', 'playlists', 'playlist-items',
];
const PLAYBACK_OPERATIONS = ['play', 'pause', 'resume', 'next', 'previous', 'seek', 'volume', 'shuffle', 'repeat', 'transfer', 'queue-add'];
const LIBRARY_OPERATIONS = ['check', 'save', 'remove'];
const PLAYLIST_OPERATIONS = ['items', 'create', 'update', 'add', 'remove', 'reorder', 'replace', 'dedupe', 'merge'];

export const tools = [
  {
    name: 'spotify_read',
    description: 'Read Spotify profile, playback, history, library, catalogue, devices, queue, and owned playlist data. This tool never changes Spotify.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['operation'],
      properties: {
        operation: { type: 'string', enum: READ_OPERATIONS },
        limit: { type: 'integer', minimum: 1 }, offset: { type: 'integer', minimum: 0 },
        type: { type: 'string' }, range: { type: 'string' }, query: { type: 'string' }, uris: { type: 'string' },
        album: { type: 'string' }, artist: { type: 'string' }, includeGroups: { type: 'string' }, playlist: { type: 'string' },
      },
    },
  },
  {
    name: 'spotify_playback',
    description: 'Preview or execute a Spotify playback/queue/device change. ALWAYS call with execute=false first, show the consequence to the user, and use execute=true only after explicit approval.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['operation'],
      properties: {
        operation: { type: 'string', enum: PLAYBACK_OPERATIONS }, execute: { type: 'boolean', default: false },
        uri: { type: 'string' }, query: { type: 'string' }, device: { type: 'string' }, positionMs: { type: 'integer', minimum: 0 },
        percent: { type: 'integer', minimum: 0, maximum: 100 }, state: { type: ['string', 'boolean'] }, play: { type: 'boolean' },
      },
    },
  },
  {
    name: 'spotify_library',
    description: 'Check, preview, save, or remove track/album/episode/show URIs in the user library. Save/remove are dry-run unless execute=true and verify receiver state after execution.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['operation', 'uris'],
      properties: { operation: { type: 'string', enum: LIBRARY_OPERATIONS }, uris: { type: 'string', description: 'Comma-separated Spotify URIs (maximum 40).' }, execute: { type: 'boolean', default: false } },
    },
  },
  {
    name: 'spotify_playlist',
    description: 'Read, preview, or execute guarded writes on owned/collaborative playlists. Mutations are dry-run unless execute=true and verify final receiver-side order. Replace/dedupe/merge refuse unsafe non-atomic results over 100 items.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['operation'],
      properties: {
        operation: { type: 'string', enum: PLAYLIST_OPERATIONS }, execute: { type: 'boolean', default: false },
        playlist: { type: 'string' }, source: { type: 'string' }, destination: { type: 'string' },
        name: { type: 'string' }, description: { type: 'string' }, public: { type: 'boolean' }, uris: { type: 'string' },
        position: { type: 'integer', minimum: 0 }, rangeStart: { type: 'integer', minimum: 0 }, insertBefore: { type: 'integer', minimum: 0 },
        rangeLength: { type: 'integer', minimum: 1 }, dedupe: { type: 'boolean', default: false }, limit: { type: 'integer', minimum: 1, maximum: 50 },
      },
    },
  },
];

function flag(args, name, value) {
  if (value === undefined || value === null || value === '') return;
  const text = String(value);
  if (text.startsWith('-')) args.push(`--${name}=${text}`); // the command line would read a bare value that starts with a dash as a flag
  else args.push(`--${name}`, text);
}

export function buildCliArgs(toolName, input = {}) {
  const args = [];
  if (toolName === 'spotify_read') {
    if (!READ_OPERATIONS.includes(input.operation)) throw new Error('unsupported read operation');
    args.push(input.operation);
    flag(args, 'limit', input.limit); flag(args, 'offset', input.offset); flag(args, 'type', input.type); flag(args, 'range', input.range);
    flag(args, 'query', input.query); flag(args, 'uris', input.uris); flag(args, 'album', input.album); flag(args, 'artist', input.artist);
    flag(args, 'include-groups', input.includeGroups); flag(args, 'playlist', input.playlist);
    return args;
  }
  if (toolName === 'spotify_playback') {
    if (!PLAYBACK_OPERATIONS.includes(input.operation)) throw new Error('unsupported playback operation');
    args.push(input.operation);
    flag(args, 'uri', input.uri); flag(args, 'query', input.query); flag(args, 'device', input.device); flag(args, 'position-ms', input.positionMs);
    flag(args, 'percent', input.percent); flag(args, 'state', input.state); flag(args, 'play', input.play);
    if (input.execute === true) args.push('--execute');
    return args;
  }
  if (toolName === 'spotify_library') {
    if (!LIBRARY_OPERATIONS.includes(input.operation)) throw new Error('unsupported library operation');
    args.push(`library-${input.operation}`); flag(args, 'uris', input.uris);
    if (input.execute === true && input.operation !== 'check') args.push('--execute');
    return args;
  }
  if (toolName === 'spotify_playlist') {
    if (!PLAYLIST_OPERATIONS.includes(input.operation)) throw new Error('unsupported playlist operation');
    args.push(`playlist-${input.operation}`);
    flag(args, 'playlist', input.playlist); flag(args, 'source', input.source); flag(args, 'destination', input.destination);
    flag(args, 'name', input.name); flag(args, 'description', input.description); flag(args, 'public', input.public); flag(args, 'uris', input.uris);
    flag(args, 'position', input.position); flag(args, 'range-start', input.rangeStart); flag(args, 'insert-before', input.insertBefore);
    flag(args, 'range-length', input.rangeLength); flag(args, 'dedupe', input.dedupe); flag(args, 'limit', input.limit);
    if (input.execute === true && input.operation !== 'items') args.push('--execute');
    return args;
  }
  throw new Error(`unknown tool: ${toolName}`);
}

async function callTool(name, input) {
  const args = buildCliArgs(name, input);
  try {
    const { stdout } = await execFileAsync(process.execPath, [CLI, ...args], {
      env: { ...process.env, SPOTIFY_KEYCHAIN_SERVICE: KEYCHAIN_SERVICE },
      maxBuffer: 4 * 1024 * 1024,
      timeout: 45_000,
    });
    const text = String(stdout).trim();
    let structuredContent;
    try { structuredContent = JSON.parse(text); } catch {}
    return { content: [{ type: 'text', text }], ...(structuredContent ? { structuredContent } : {}) };
  } catch (error) {
    const text = String(error?.stdout || error?.stderr || error?.message || error).trim();
    return { isError: true, content: [{ type: 'text', text: text || 'Spotify tool failed' }] };
  }
}

function response(id, result) { return { jsonrpc: '2.0', id, result }; }
function errorResponse(id, code, message) { return { jsonrpc: '2.0', id, error: { code, message } }; }
function send(payload) { process.stdout.write(`${JSON.stringify(payload)}\n`); }

async function handle(message) {
  if (!message || message.jsonrpc !== '2.0') return;
  if (message.id === undefined) return;
  try {
    if (message.method === 'initialize') return send(response(message.id, { protocolVersion: message.params?.protocolVersion || '2025-03-26', capabilities: { tools: {} }, serverInfo: SERVER }));
    if (message.method === 'ping') return send(response(message.id, {}));
    if (message.method === 'tools/list') return send(response(message.id, { tools }));
    if (message.method === 'tools/call') {
      const name = message.params?.name;
      const tool = tools.find((candidate) => candidate.name === name);
      if (!tool) return send(errorResponse(message.id, -32602, `Unknown tool: ${name}`));
      return send(response(message.id, await callTool(name, message.params?.arguments || {})));
    }
    return send(errorResponse(message.id, -32601, `Method not found: ${message.method}`));
  } catch (error) {
    return send(errorResponse(message.id, -32603, String(error?.message || error)));
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', (line) => {
    if (!line.trim()) return;
    try { void handle(JSON.parse(line)); }
    catch { send(errorResponse(null, -32700, 'Parse error')); }
  });
}
