// What the transcribe call hands to the provider: one copy of the audio, sent as a stream with its length stated, and cancellable.
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { loadConfig } from '../config.js';
import './ws.js'; // loaded first: voice.ts is part of an import cycle that only resolves in the app's own order
import { VoiceService } from './voice.js';

beforeAll(() => { loadConfig('/nonexistent/sanctum.yaml'); process.env.GROQ_API_KEY = 'test-key-not-real'; });
afterEach(() => { vi.unstubAllGlobals(); });

async function drain(body: ReadableStream<Uint8Array>, raw: Uint8Array[] = []): Promise<Buffer> {
  const parts: Buffer[] = [];
  const reader = body.getReader();
  for (;;) { const { done, value } = await reader.read(); if (done) break; raw.push(value); parts.push(Buffer.from(value)); }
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
  it('holds ONE copy of the audio: the stream yields three parts, and the middle one is the caller\'s own memory, not a copy or a joined buffer', async () => {
    const raw: Uint8Array[] = [];
    vi.stubGlobal('fetch', async (_u: string, init: any) => { const rd = init.body.getReader(); for (;;) { const { done, value } = await rd.read(); if (done) break; raw.push(value); } return { ok: true, json: async () => ({ text: 'x' }) }; });
    const audio = Buffer.alloc(5000, 3);
    const concat = vi.spyOn(Buffer, 'concat');
    await new VoiceService().transcribe(audio, 'audio/webm');
    expect(raw).toHaveLength(3);
    expect(raw[1].buffer).toBe(audio.buffer); // the very memory handed in
    expect(raw[1].byteOffset).toBe(audio.byteOffset);
    expect(raw[1].length).toBe(audio.length);
    expect(concat.mock.calls.filter((c) => (c[0] as Buffer[]).some((b) => b.length >= audio.length))).toEqual([]); // and never joined with the rest
    concat.mockRestore();
  });
  it('passes the abort signal to the request', async () => {
    let signal: AbortSignal | undefined;
    vi.stubGlobal('fetch', async (_u: string, init: any) => { signal = init.signal; return { ok: true, json: async () => ({ text: 'x' }) }; });
    const ac = new AbortController();
    await new VoiceService().transcribe(Buffer.alloc(10), 'audio/webm', ac.signal);
    expect(signal).toBe(ac.signal);
  });
});
