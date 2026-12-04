// POST /api/tts strips markdown before speaking. The speech provider is a stub: no network, no real voice call.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

vi.mock('../middleware/auth.js', async () => {
  const actual = await vi.importActual<typeof import('../middleware/auth.js')>('../middleware/auth.js');
  return { ...actual, authMiddleware: (_req: any, _res: any, next: () => void) => next() };
});

import router from './api.js';

const spoken: string[] = [];
const voiceService = {
  canTTS: true,
  generateTTS: vi.fn(async (text: string) => {
    spoken.push(text);
    return Buffer.from('audio');
  }),
};

let server: Server;
let base = '';
const app = express();
app.use(express.json({ limit: '10mb' }));
app.locals.voiceService = voiceService;
app.use('/api', router);
beforeAll(async () => {
  await new Promise<void>((r) => {
    server = app.listen(0, '127.0.0.1', () => r());
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});
afterAll(async () => {
  await new Promise((r) => server.close(r));
});
beforeEach(() => {
  spoken.length = 0;
  voiceService.generateTTS.mockClear();
});
const tts = (text: string) =>
  fetch(`${base}/tts`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) });

describe('POST /api/tts markdown stripping', () => {
  it('speaks a link as its words, and drops emphasis marks, inline code and headings', async () => {
    const res = await tts('# Hello\nEcho says **hi** to [Sam](https://example.com/a) and `code`.');
    expect(res.status).toBe(200);
    expect(spoken).toEqual(['Hello\nEcho says hi to Sam and .']);
  });
  it('leaves a bracket with no address as it was', async () => {
    await tts('see [Sam] and [Echo]() there');
    expect(spoken).toEqual(['see [Sam] and [Echo]() there']);
  });
  it('a message of 200,000 "[" is answered at once (the old link rule took about 15 s)', async () => {
    const t = performance.now();
    const res = await tts('['.repeat(200_000));
    const ms = performance.now() - t;
    expect(res.status).toBe(200);
    expect(spoken[0]).toBe('['.repeat(5000));
    expect(ms).toBeLessThan(1500);
  });
});
