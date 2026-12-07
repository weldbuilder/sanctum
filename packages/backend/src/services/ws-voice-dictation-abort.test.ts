// A dictation nobody will read is not sent to a third party, and is not paid for: when the person cancels or leaves while their words are being turned
// into text, the transcription is stopped. Through the REAL websocket handler and the REAL VoiceService, with a real local HTTP server standing in for the
// speech provider that can see its request connection close.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { WebSocket } from 'ws';
import { initDb, getDb } from './db.js';
import { loadConfig } from '../config.js';
import { createWebSocketServer, setVoiceService } from './ws.js';
import { VoiceService } from './voice.js';
import { VOICE_TRANSCRIBE_TIMEOUT_MS } from './voice-recording.js';

const realSetTimeout = setTimeout; // the timeout test below fakes setTimeout; the polling here must keep running

interface Held { res: http.ServerResponse; closed: boolean; at: number }
const requests: Held[] = [];
let answerAt: 'hold' | 'now' = 'hold';
let provider: http.Server;
let app: http.Server;
let dir = '';
let port = 0;
const agentCalls: string[] = [];
const prevDev = process.env.AUTH_DEV_OPEN;
const prevKey = process.env.GROQ_API_KEY;

function openSocket(): Promise<{ ws: WebSocket; got: any[]; send: (m: object) => void; waitFor: (pred: (m: any) => boolean, ms?: number) => Promise<any>; quiet: (ms: number) => Promise<void> }> {
  return new Promise((ok, fail) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Origin: 'http://localhost:5173' } });
    const got: any[] = []; const waiters: { pred: (m: any) => boolean; done: (m: any) => void }[] = [];
    ws.on('message', (d) => { const m = JSON.parse(String(d)); got.push(m); for (const w of [...waiters]) if (w.pred(m)) { waiters.splice(waiters.indexOf(w), 1); w.done(m); } });
    const waitFor = (pred: (m: any) => boolean, ms = 4000) => new Promise<any>((done, bad) => { const hit = got.find(pred); if (hit) { done(hit); return; } const t = setTimeout(() => bad(new Error('timed out; got ' + got.map((g) => g.type + ':' + (g.status ?? '')).join(','))), ms); waiters.push({ pred, done: (m) => { clearTimeout(t); done(m); } }); });
    ws.on('open', () => { void waitFor((m) => m.type === 'connected').then(() => ok({ ws, got, send: (m) => ws.send(JSON.stringify(m)), waitFor, quiet: (ms) => new Promise((r) => realSetTimeout(r, ms)) }), fail); });
    ws.on('error', fail);
  });
}
const b64 = (n: number) => Buffer.alloc(n, 7).toString('base64');
const until = async (cond: () => boolean, ms = 4000) => { const t = Date.now(); while (!cond()) { if (Date.now() - t > ms) throw new Error('condition not met in time'); await new Promise((r) => realSetTimeout(r, 15)); } };
const answer = (h: Held) => { h.res.writeHead(200, { 'content-type': 'application/json' }); h.res.end(JSON.stringify({ text: 'hello from the provider' })); };

beforeAll(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {}); vi.spyOn(console, 'warn').mockImplementation(() => {}); vi.spyOn(console, 'error').mockImplementation(() => {});
  process.env.AUTH_DEV_OPEN = 'true'; process.env.GROQ_API_KEY = 'stub-key-not-real';
  dir = mkdtempSync(join(tmpdir(), 'ws-abort-'));
  loadConfig(join(dir, 'no-such-sanctum.yaml')); initDb(':memory:'); // a file here stays open, and Windows cannot remove the folder under it
  provider = http.createServer((req, res) => {
    const held: Held = { res, closed: false, at: Date.now() };
    res.on('close', () => { if (!res.writableEnded) held.closed = true; }); // the request connection went away before an answer
    req.resume();
    requests.push(held);
    if (answerAt === 'now') req.on('end', () => answer(held));
  });
  await new Promise<void>((r) => provider.listen(0, '127.0.0.1', r));
  const voice = new VoiceService();
  voice.whisperUrl = `http://127.0.0.1:${(provider.address() as AddressInfo).port}/`;
  setVoiceService(voice);
  app = http.createServer();
  createWebSocketServer(app, { getPresenceStatus: () => 'online', processMessage: async (_t: string, prompt: string) => { agentCalls.push(prompt); return ''; } } as never);
  await new Promise<void>((r) => app.listen(0, '127.0.0.1', r)); port = (app.address() as AddressInfo).port;
});
afterAll(async () => {
  for (const h of requests) { try { h.res.destroy(); } catch { /* gone */ } }
  provider.closeAllConnections?.(); app.closeAllConnections?.();
  await new Promise<void>((r) => provider.close(() => r())); await new Promise<void>((r) => app.close(() => r()));
  if (prevDev === undefined) delete process.env.AUTH_DEV_OPEN; else process.env.AUTH_DEV_OPEN = prevDev;
  if (prevKey === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = prevKey;
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => { for (const h of requests) { try { h.res.destroy(); } catch { /* gone */ } } requests.length = 0; agentCalls.length = 0; answerAt = 'hold'; });

const record = (s: Awaited<ReturnType<typeof openSocket>>, id: string, mode?: 'dictation') => { s.send({ type: 'voice_start', recordingId: id, ...(mode && { mode }) }); s.send({ type: 'voice_audio', recordingId: id, data: b64(200) }); s.send({ type: 'voice_stop', recordingId: id }); };
const stored = () => (getDb().prepare("SELECT count(*) n FROM messages WHERE role = 'user'").get() as { n: number }).n;

describe('a dictation called off while it is being turned into text', () => {
  it('the request to the speech provider is closed, nothing is said back, and the slot is free for the next dictation', async () => {
    const s = await openSocket();
    record(s, 'gone-1', 'dictation');
    await until(() => requests.length === 1);
    expect(requests[0].closed).toBe(false);
    s.send({ type: 'voice_cancel', recordingId: 'gone-1' });
    await until(() => requests[0].closed);
    await s.quiet(200);
    expect(s.got.filter((m) => m.type === 'transcription_status' && (m.status === 'complete' || m.status === 'error'))).toEqual([]);
    answerAt = 'now';
    record(s, 'next-1', 'dictation');
    expect((await s.waitFor((m) => m.status === 'complete' && m.recordingId === 'next-1')).text).toBe('hello from the provider');
    expect(requests.length).toBe(2);
    s.ws.close();
  });
  it('one still waiting its turn behind another is dropped before it is ever sent', async () => {
    const s = await openSocket();
    record(s, 'first', 'dictation');
    await until(() => requests.length === 1);
    record(s, 'second', 'dictation'); // waits behind the first
    await s.quiet(150);
    s.send({ type: 'voice_cancel', recordingId: 'second' });
    await s.quiet(150);
    answerAt = 'now'; answer(requests[0]);
    await s.waitFor((m) => m.status === 'complete' && m.recordingId === 'first');
    await s.quiet(400);
    expect(requests.length).toBe(1); // the second never reached the provider
    expect(s.got.some((m) => m.recordingId === 'second' && (m.status === 'complete' || m.status === 'error'))).toBe(false);
    s.ws.close();
  });
  it('a called-off one that was still waiting gives its place in the queue up at once: the next recording is not turned away as busy', async () => {
    const s = await openSocket();
    record(s, 'inflight', 'dictation');
    await until(() => requests.length === 1);
    record(s, 'waiting', 'dictation'); // queued behind the first
    await s.quiet(150);
    s.send({ type: 'voice_cancel', recordingId: 'waiting' });
    await s.quiet(150);
    record(s, 'third', 'dictation'); // would be ended 'busy' while the called-off one still held the place
    await s.quiet(300);
    expect(s.got.filter((m) => m.status === 'error' && m.reason === 'busy')).toEqual([]);
    answerAt = 'now'; answer(requests[0]);
    await s.waitFor((m) => m.status === 'complete' && m.recordingId === 'inflight');
    await s.waitFor((m) => m.status === 'complete' && m.recordingId === 'third');
    expect(requests.length).toBe(2); // 'waiting' never reached the provider
    s.ws.close();
  });
  it('the provider is given VOICE_TRANSCRIBE_TIMEOUT_MS, then the request is closed and the person is told it failed, and the slot is free', async () => {
    const s = await openSocket();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); // before the job starts, so its timeout is the fake one
    try {
      record(s, 'slow', 'dictation');
      await until(() => requests.length === 1);
      vi.advanceTimersByTime(VOICE_TRANSCRIBE_TIMEOUT_MS - 1);
      await new Promise((ok) => realSetTimeout(ok, 30));
      expect(s.got.filter((m) => m.status === 'error' && m.recordingId === 'slow')).toEqual([]); // not before the limit
      vi.advanceTimersByTime(2);
      const err = await s.waitFor((m) => m.status === 'error' && m.recordingId === 'slow', 3000);
      expect(err.reason).toBe('failed');
      await until(() => requests[0].closed, 2000);
    } finally { vi.useRealTimers(); }
    answerAt = 'now';
    record(s, 'after-timeout', 'dictation');
    expect((await s.waitFor((m) => m.status === 'complete' && m.recordingId === 'after-timeout')).text).toBe('hello from the provider');
    s.ws.close();
  });
  it('closing the socket stops the transcription too', async () => {
    const s = await openSocket();
    record(s, 'drop', 'dictation');
    await until(() => requests.length === 1);
    s.ws.close();
    await until(() => requests[0].closed);
  });
  it('control: left alone, the same dictation completes', async () => {
    answerAt = 'now';
    const s = await openSocket();
    record(s, 'stay', 'dictation');
    expect((await s.waitFor((m) => m.status === 'complete' && m.recordingId === 'stay')).text).toBe('hello from the provider');
    s.ws.close();
  });
});

describe('a rooms recording (no mode) is different: the message is the point', () => {
  it('a cancel for one that is still queued does not drop it: it is transcribed and posted when its turn comes', async () => {
    const s = await openSocket();
    const before = stored();
    record(s, 'rooms-first', 'dictation');
    await until(() => requests.length === 1);
    record(s, 'rooms-queued'); // no mode, waits behind the first
    await s.quiet(150);
    s.send({ type: 'voice_cancel', recordingId: 'rooms-queued' });
    await s.quiet(150);
    answerAt = 'now'; answer(requests[0]);
    await until(() => requests.length === 2);
    await s.waitFor((m) => m.status === 'complete' && m.recordingId === 'rooms-queued');
    await until(() => stored() === before + 1);
    s.ws.close();
  });
  it('a cancel after its stop does not stop it: it is transcribed and posted', async () => {
    const s = await openSocket();
    const before = stored();
    record(s, 'rooms-1');
    await until(() => requests.length === 1);
    s.send({ type: 'voice_cancel', recordingId: 'rooms-1' });
    await s.quiet(200);
    expect(requests[0].closed).toBe(false);
    answerAt = 'now'; answer(requests[0]);
    await s.waitFor((m) => m.status === 'complete' && m.recordingId === 'rooms-1');
    await until(() => stored() === before + 1);
    s.ws.close();
  });
});
