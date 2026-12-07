// POST /api/tts through the real router: what reaches the speech service is the cleaned text, and a huge or odd message cannot stall the route.
// A fake voice service stands in for the speech provider: no key, no network.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import express from 'express';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { loadConfig } from '../config.js';
import { initDb } from '../services/db.js';
import apiRoutes from './api.js';

const spoken: string[] = [];
const fakeVoice = { canTTS: true, generateTTS: async (t: string) => { spoken.push(t); return Buffer.from('mp3'); } };
let dir = '';
let server: http.Server;
let port = 0;
const prevDev = process.env.AUTH_DEV_OPEN;

function post(text: unknown): Promise<{ status: number; body: string }> {
  return new Promise((ok, fail) => {
    const payload = Buffer.from(JSON.stringify({ text }));
    const req = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/api/tts', headers: { 'content-type': 'application/json', 'content-length': payload.length } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => ok({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', fail); req.end(payload);
  });
}

beforeAll(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  process.env.AUTH_DEV_OPEN = 'true'; // the local-dev switch: this test is about the text, not the login
  dir = mkdtempSync(join(tmpdir(), 'tts-text-'));
  loadConfig(join(dir, 'no-such.yaml'));
  initDb(':memory:'); // a file here stays open, and Windows cannot remove the folder under it
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.locals.voiceService = fakeVoice;
  app.use('/api', apiRoutes);
  server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as AddressInfo).port;
});
afterAll(async () => {
  server.closeAllConnections?.();
  await new Promise<void>((r) => server.close(() => r()));
  if (prevDev === undefined) delete process.env.AUTH_DEV_OPEN; else process.env.AUTH_DEV_OPEN = prevDev;
  rmSync(dir, { recursive: true, force: true });
});

describe('POST /api/tts', () => {
  it('sends the speech service the cleaned words: emphasis kept, maths and labels intact, links without addresses, no code', async () => {
    spoken.length = 0;
    const r = await post('*smiles* That is *not* what I meant. Price: $5, 2*3*4 and 5 * 3 = 15.\n- see [the docs](https://example.com/x)\n```js\nsecret()\n```');
    expect(r.body).toBe('mp3');
    expect(r.status).toBe(200);
    expect(spoken).toEqual(['smiles, That is not what I meant. Price: $5, 2*3*4 and 5 * 3 = 15.\nsee the docs']);
  });
  it('still refuses what is nothing but markup, and still bounds what it speaks to 5000 characters', async () => {
    spoken.length = 0;
    expect((await post('---\n```\ncode only\n```')).status).toBe(400);
    expect((await post('word '.repeat(5000))).status).toBe(200);
    expect(spoken[0].length).toBeLessThanOrEqual(5000);
  });
  it('looks at the first 100,000 characters only: words after that are never sent for speaking', async () => {
    spoken.length = 0;
    const r = await post('hello\n```\n' + 'code line\n'.repeat(11_000) + '```\nTAIL words after the limit');
    expect(r.status).toBe(200);
    expect(spoken).toEqual(['hello']); // the block open at the cut is dropped, and what came after the cut never reaches the speech service
  });
  it('a message of a million marks is answered at once', async () => {
    for (const marks of ['*'.repeat(1_000_000), '['.repeat(200_000)]) { // the second froze the old link regex for 18 s
      spoken.length = 0;
      const t = performance.now();
      const r = await post('hello ' + marks + ' hello');
      expect(performance.now() - t).toBeLessThan(5000);
      expect(r.status).toBe(200);
    }
  });
});
