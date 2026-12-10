import test from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';

test('prints compact help and status locally', async () => {
  const outputs = [];
  const orig = process.stdout.write;
  process.stdout.write = (s) => { outputs.push(String(s)); return true; };
  try {
    await main(['help'], { client: { } });
    await main(['status-local'], { client: { } });
  } finally {
    process.stdout.write = orig;
  }
  const text = outputs.join('');
  assert.match(text, /commands/);
  assert.match(text, /localOnly/);
});
