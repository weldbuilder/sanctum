// Written for Sanctum, 2026: a tool value that looks like a flag stays a value and never switches execution on.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCliArgs } from '../mcp/server.mjs';
import { main } from '../src/cli.mjs';

const VALUES = ['--execute', '--execute=true', '-x', '--', '-ish', 'a=b=c'];

// Runs a tool call through the real argument builder and the real command parser, with a stub in place of Spotify.
async function reach(tool, input, stubs) {
  const seen = [];
  const record = (name) => async (options) => { seen.push({ name, options }); return {}; };
  const deps = { client: {}, extended: {} };
  for (const [group, name] of stubs) deps[group][name] = record(name);
  const write = process.stdout.write; process.stdout.write = () => true;
  try { await main(buildCliArgs(tool, input), deps); } finally { process.stdout.write = write; }
  return seen;
}

for (const value of VALUES) {
  test(`the value ${JSON.stringify(value)} arrives intact and execute stays false on all three writing tools`, async () => {
    const [play] = await reach('spotify_playback', { operation: 'play', query: value }, [['client', 'play']]);
    assert.equal(play.options.query, value); assert.equal(play.options.execute, false);
    const [remove] = await reach('spotify_library', { operation: 'remove', uris: value }, [['extended', 'libraryRemove']]);
    assert.equal(remove.options.uris, value); assert.equal(remove.options.execute, false);
    const [update] = await reach('spotify_playlist', { operation: 'update', playlist: 'p1', name: value, description: value }, [['client', 'playlistUpdate']]);
    assert.equal(update.options.name, value); assert.equal(update.options.description, value); assert.equal(update.options.execute, false);
  });
}

test('execute: true still executes, beside a value that starts with a dash', async () => {
  const [pause] = await reach('spotify_playback', { operation: 'play', query: '-ish', execute: true }, [['client', 'play']]);
  assert.deepEqual([pause.options.query, pause.options.execute], ['-ish', true]);
});
