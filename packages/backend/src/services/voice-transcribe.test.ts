// What the transcribe call hands to the provider: one copy of the audio, sent as a stream with its length stated, and cancellable.
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { loadConfig } from '../config.js';
import './ws.js'; // loaded first: voice.ts is part of an import cycle that only resolves in the app's own order
import { VoiceService } from './voice.js';

beforeAll(() => { loadConfig('/nonexistent/sanctum.yaml'); process.env.GROQ_API_KEY = 'test-key-not-real'; });
afterEach(() => { vi.unstubAllGlobals(); });

async function drain(body: ReadableStream<Uint8Array>): Promise<Buffer> {
  const parts: Buffer[] = [];
  const reader = body.getReader();
  for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(Buffer.from(value)); }
  return Buffer.concat(parts);
}

describe('VoiceService.transcribe', () => {
  it('sends the audio inside a multipart stream whose stated length is exact, without joining it into a second buffer', async () => {
    let seen: any;
    vi.stubGlobal('fetch', async (_url: string, init: any) => { seen = init; seen.sent = await drain(init.body); return { ok: true, json: async () => ({ text: 'hi Sam' }) }; });
    const audio = Buffer.alloc(1000, 9);
    const text = await new VoiceService().transcribe(audio, 'audio/webm;codecs=opus');
    expect(text).toBe('hi Sam');
    expect(seen.body).toBeInstanceOf(ReadableStream);
    expect(seen.duplex).toBe('half');
    expect(Number(seen.headers['Content-Length'])).toBe(seen.sent.length);
    expect(seen.sent.includes(audio)).toBe(true);
    expect(seen.sent.toString('latin1')).toContain('name="model"');
  });
  it('passes the abort signal to the request', async () => {
    let signal: AbortSignal | undefined;
    vi.stubGlobal('fetch', async (_u: string, init: any) => { signal = init.signal; return { ok: true, json: async () => ({ text: 'x' }) }; });
    const ac = new AbortController();
    await new VoiceService().transcribe(Buffer.alloc(10), 'audio/webm', ac.signal);
    expect(signal).toBe(ac.signal);
  });
});
