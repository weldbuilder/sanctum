import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { buildCliArgs } from '../mcp/server.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const serverPath = resolve(here, '../mcp/server.mjs');

test('MCP argument builder keeps mutations dry-run unless execute is explicit', () => {
  assert.deepEqual(buildCliArgs('spotify_playback', { operation: 'next' }), ['next']);
  assert.deepEqual(buildCliArgs('spotify_playback', { operation: 'next', execute: true }), ['next', '--execute']);
  assert.deepEqual(buildCliArgs('spotify_library', { operation: 'check', uris: 'spotify:track:t1', execute: true }), ['library-check', '--uris', 'spotify:track:t1']);
  assert.deepEqual(buildCliArgs('spotify_playlist', { operation: 'remove', playlist: 'p1', uris: 'spotify:track:t1' }), ['playlist-remove', '--playlist', 'p1', '--uris', 'spotify:track:t1']);
});

test('stdio MCP server initializes, lists tools, and calls a read-only local status', async () => {
  const child = spawn(process.execPath, [serverPath], { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, SPOTIFY_KEYCHAIN_SERVICE: `spotify-mcp-test-${process.pid}` } });
  const rl = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const pending = new Map();
  rl.on('line', (line) => { const message = JSON.parse(line); pending.get(message.id)?.(message); pending.delete(message.id); });
  let id = 0;
  const request = (method, params = {}) => new Promise((resolvePromise, reject) => {
    const requestId = ++id; pending.set(requestId, resolvePromise); child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: requestId, method, params })}\n`);
    setTimeout(() => { if (pending.delete(requestId)) reject(new Error(`timeout waiting for ${method}`)); }, 5000);
  });
  try {
    const initialized = await request('initialize', { protocolVersion: '2025-03-26' });
    assert.equal(initialized.result.serverInfo.name, 'spotify-local-first');
    const listed = await request('tools/list');
    assert.deepEqual(listed.result.tools.map((tool) => tool.name), ['spotify_read', 'spotify_playback', 'spotify_library', 'spotify_playlist']);
    const called = await request('tools/call', { name: 'spotify_read', arguments: { operation: 'status-local' } });
    const payload = JSON.parse(called.result.content[0].text);
    assert.equal(payload.ok, true); assert.equal(payload.command, 'status-local'); assert.equal(payload.result.localOnly, true);
  } finally {
    child.kill();
  }
});
