// Voice dictation through the REAL websocket handler (createWebSocketServer, real database, a fake voice service and a fake agent: no key, no
// model, no speech call). `mode: 'dictation'` returns the words to the recording socket and does nothing else; without the mode the words are
// posted to the companion as before; `voice_cancel` throws the open recording away.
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
import { VOICE_IDLE_MS } from './voice-recording.js';
import type { VoiceService } from './voice.js';
import { boxAfterDictation, landTranscript } from '@sanctum/shared';

const heard: { bytes: number }[] = [];
const mimes: string[] = [];
const prosodyCalls: number[] = [];
const agentCalls: string[] = [];
let transcriptOf: () => string | Promise<string> = () => 'hello from Echo';
const fakeVoice = {
  canTranscribe: true, canTTS: false, canAnalyzeProsody: true,
  transcribe: async (b: Buffer, mime: string) => { heard.push({ bytes: b.length }); mimes.push(mime); return transcriptOf(); },
  analyzeProsody: async () => { prosodyCalls.push(1); return { calm: 0.5 }; },
} as unknown as VoiceService;
const fakeAgent = { getPresenceStatus: () => 'online', processMessage: async (_t: string, prompt: string) => { agentCalls.push(prompt); return ''; } };

let dir = '';
let server: http.Server;
let port = 0;
const prevDev = process.env.AUTH_DEV_OPEN;

interface Sock { ws: WebSocket; got: any[]; send: (m: object) => void; waitFor: (pred: (m: any) => boolean, ms?: number) => Promise<any>; quiet: (ms: number) => Promise<void> }
function open(): Promise<Sock> {
  return new Promise((ok, fail) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Origin: 'http://localhost:5173' } });
    const got: any[] = [];
    const waiters: { pred: (m: any) => boolean; done: (m: any) => void }[] = [];
    ws.on('message', (d) => {
      const m = JSON.parse(String(d));
      got.push(m);
      for (const w of [...waiters]) if (w.pred(m)) { waiters.splice(waiters.indexOf(w), 1); w.done(m); }
    });
    const waitFor = (pred: (m: any) => boolean, ms = 3000) => new Promise<any>((done, bad) => {
      const hit = got.find(pred);
      if (hit) { done(hit); return; }
      const t = setTimeout(() => bad(new Error('timed out waiting; got ' + got.map((g) => g.type + ':' + (g.status ?? '')).join(','))), ms);
      waiters.push({ pred, done: (m) => { clearTimeout(t); done(m); } });
    });
    const send = (m: object) => ws.send(JSON.stringify(m));
    const quiet = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
    ws.on('open', () => { void waitFor((m) => m.type === 'connected').then(() => ok({ ws, got, send, waitFor, quiet }), fail); });
    ws.on('error', fail);
  });
}
const b64 = (n: number) => Buffer.alloc(n, 7).toString('base64');
const statuses = (s: Sock) => s.got.filter((m) => m.type === 'transcription_status');
const storedUserMessages = () => (getDb().prepare("SELECT content, metadata FROM messages WHERE role = 'user'").all() as { content: string; metadata: string | null }[]);

beforeAll(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  process.env.AUTH_DEV_OPEN = 'true';
  dir = mkdtempSync(join(tmpdir(), 'ws-voice-'));
  loadConfig(join(dir, 'no-such-sanctum.yaml')); // the defaults
  initDb(join(dir, 'sanctum.db'));
  setVoiceService(fakeVoice);
  server = http.createServer();
  createWebSocketServer(server, fakeAgent as never);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as AddressInfo).port;
});
afterAll(async () => {
  server.closeAllConnections?.();
  await new Promise<void>((r) => server.close(() => r()));
  if (prevDev === undefined) delete process.env.AUTH_DEV_OPEN; else process.env.AUTH_DEV_OPEN = prevDev;
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => { heard.length = 0; mimes.length = 0; prosodyCalls.length = 0; agentCalls.length = 0; transcriptOf = () => 'hello from Echo'; });

describe('mode: dictation', () => {
  it('returns the words to the recording socket only: nothing stored, nothing sent to the companion, nothing broadcast', async () => {
    const mic = await open();
    const other = await open();
    const before = storedUserMessages().length;
    mic.send({ type: 'voice_start', recordingId: 'rec-1', mode: 'dictation' });
    mic.send({ type: 'voice_audio', recordingId: 'rec-1', data: b64(500) });
    mic.send({ type: 'voice_stop', recordingId: 'rec-1' });
    const done = await mic.waitFor((m) => m.type === 'transcription_status' && m.status === 'complete');
    expect(done).toMatchObject({ text: 'hello from Echo', recordingId: 'rec-1', mode: 'dictation' });
    await mic.quiet(150);
    expect(storedUserMessages().length).toBe(before);
    expect(agentCalls).toEqual([]);
    expect(prosodyCalls).toEqual([]);
    expect(mic.got.filter((m) => m.type === 'message')).toEqual([]);
    expect(other.got.filter((m) => m.type === 'message' || m.type === 'transcription_status')).toEqual([]);
    mic.ws.close(); other.ws.close();
  });

  it('answers a recording with no speech, or a provider failure, with a reason and never the provider\'s words', async () => {
    const mic = await open();
    transcriptOf = () => '   ';
    mic.send({ type: 'voice_start', recordingId: 'quiet', mode: 'dictation' });
    mic.send({ type: 'voice_audio', recordingId: 'quiet', data: b64(10) });
    mic.send({ type: 'voice_stop', recordingId: 'quiet' });
    await mic.waitFor((m) => m.status === 'error' && m.recordingId === 'quiet');
    transcriptOf = () => { throw new Error('groq said: key sk-secret-123 is wrong'); };
    mic.send({ type: 'voice_start', recordingId: 'broken', mode: 'dictation' });
    mic.send({ type: 'voice_audio', recordingId: 'broken', data: b64(10) });
    mic.send({ type: 'voice_stop', recordingId: 'broken' });
    await mic.waitFor((m) => m.status === 'error' && m.recordingId === 'broken');
    const errs = statuses(mic).filter((m) => m.status === 'error');
    expect(errs.map((e) => e.reason)).toEqual(['no_speech', 'failed']);
    expect(JSON.stringify(errs)).not.toContain('sk-secret');
    mic.ws.close();
  });

  it('a stop with no audio says no_audio, and a service with no key says not_configured', async () => {
    const mic = await open();
    mic.send({ type: 'voice_start', recordingId: 'empty', mode: 'dictation' });
    mic.send({ type: 'voice_stop', recordingId: 'empty' });
    expect((await mic.waitFor((m) => m.status === 'error')).reason).toBe('no_audio');
    (fakeVoice as { canTranscribe: boolean }).canTranscribe = false;
    try {
      mic.send({ type: 'voice_start', recordingId: 'nokey', mode: 'dictation' });
      mic.send({ type: 'voice_audio', recordingId: 'nokey', data: b64(10) });
      mic.send({ type: 'voice_stop', recordingId: 'nokey' });
      expect((await mic.waitFor((m) => m.status === 'error' && m.recordingId === 'nokey')).reason).toBe('not_configured');
    } finally { (fakeVoice as { canTranscribe: boolean }).canTranscribe = true; }
    mic.ws.close();
  });
});

describe('the audio type the recorder names', () => {
  it('is passed to the transcriber when it is a plain audio type (a phone records mp4), and webm otherwise', async () => {
    const mic = await open();
    for (const [id, mimeType] of [['m1', 'audio/mp4'], ['m2', 'audio/webm;codecs=opus'], ['m3', 'text/html'], ['m4', undefined], ['m5', 'audio/mp4;' + 'x'.repeat(80)]] as const) {
      mic.send({ type: 'voice_start', recordingId: id, mode: 'dictation', ...(mimeType && { mimeType }) });
      mic.send({ type: 'voice_audio', recordingId: id, data: b64(20) });
      mic.send({ type: 'voice_stop', recordingId: id });
      await mic.waitFor((m) => m.status === 'complete' && m.recordingId === id);
    }
    expect(mimes).toEqual(['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/webm', 'audio/webm']);
    mic.ws.close();
  });
});

describe('the audio type belongs to its own recording', () => {
  it('a recording that waits its turn is sent as the type it was recorded in, even after another type started', async () => {
    let first = true;
    transcriptOf = async () => { if (first) { first = false; await new Promise((r) => setTimeout(r, 250)); } return 'words'; };
    const mic = await open();
    const rec = (id: string, mimeType: string) => { mic.send({ type: 'voice_start', recordingId: id, mode: 'dictation', mimeType }); mic.send({ type: 'voice_audio', recordingId: id, data: b64(30) }); };
    rec('t1', 'audio/webm'); mic.send({ type: 'voice_stop', recordingId: 't1' });
    rec('t2', 'audio/mp4'); mic.send({ type: 'voice_stop', recordingId: 't2' });
    mic.send({ type: 'voice_start', recordingId: 't3', mode: 'dictation', mimeType: 'audio/ogg' }); // started while t2 waits
    await mic.waitFor((m) => m.status === 'complete' && m.recordingId === 't2', 5000);
    expect(mimes).toEqual(['audio/webm', 'audio/mp4']);
    mic.ws.close();
  });
});

describe('the audio type of a recording posted to the companion (no mode) is its own too', () => {
  it('a rooms recording that waits its turn is sent as the type it was recorded in, even after another type started', async () => {
    let first = true;
    transcriptOf = async () => { if (first) { first = false; await new Promise((r) => setTimeout(r, 250)); } return 'words'; };
    const mic = await open();
    const rec = (id: string, mimeType: string) => { mic.send({ type: 'voice_start', recordingId: id, mimeType }); mic.send({ type: 'voice_audio', recordingId: id, data: b64(30) }); };
    rec('r1', 'audio/webm'); mic.send({ type: 'voice_stop', recordingId: 'r1' });
    rec('r2', 'audio/mp4'); mic.send({ type: 'voice_stop', recordingId: 'r2' });
    mic.send({ type: 'voice_start', recordingId: 'r3', mimeType: 'audio/ogg' }); // started while r2 waits
    await mic.waitFor((m) => m.status === 'complete' && m.recordingId === 'r2', 5000);
    expect(mimes).toEqual(['audio/webm', 'audio/mp4']);
    mic.ws.close();
  });
});

describe('without the mode (the old behaviour, unchanged)', () => {
  it('posts the words to the companion once, stored and broadcast, with prosody', async () => {
    const mic = await open();
    const before = storedUserMessages().length;
    mic.send({ type: 'voice_start', recordingId: 'old-1' });
    mic.send({ type: 'voice_audio', recordingId: 'old-1', data: b64(500) });
    mic.send({ type: 'voice_stop', recordingId: 'old-1' });
    const done = await mic.waitFor((m) => m.type === 'transcription_status' && m.status === 'complete');
    expect(done.text).toBe('hello from Echo');
    expect(done.mode).toBeUndefined();
    await mic.waitFor((m) => m.type === 'message');
    await mic.quiet(100);
    const rows = storedUserMessages();
    expect(rows.length).toBe(before + 1);
    expect(rows.at(-1)!.content).toBe('hello from Echo');
    expect(agentCalls.length).toBe(1);
    expect(prosodyCalls.length).toBe(1);
    mic.ws.close();
  });
  it('an unknown mode is the old behaviour, not a silent drop of the words', async () => {
    const mic = await open();
    const before = storedUserMessages().length;
    mic.send({ type: 'voice_start', recordingId: 'odd', mode: 'surprise' });
    mic.send({ type: 'voice_audio', recordingId: 'odd', data: b64(50) });
    mic.send({ type: 'voice_stop', recordingId: 'odd' });
    await mic.waitFor((m) => m.type === 'message');
    expect(storedUserMessages().length).toBe(before + 1);
    mic.ws.close();
  });
});

describe('dictation goes through the same slot as every recording', () => {
  it('one transcription at a time per socket: a second dictation waits for the first, and nothing is lost', async () => {
    let running = 0; let most = 0;
    transcriptOf = async () => { running++; most = Math.max(most, running); await new Promise((r) => setTimeout(r, 150)); running--; return 'words'; };
    const mic = await open();
    for (const id of ['q1', 'q2']) {
      mic.send({ type: 'voice_start', recordingId: id, mode: 'dictation' });
      mic.send({ type: 'voice_audio', recordingId: id, data: b64(100) });
      mic.send({ type: 'voice_stop', recordingId: id });
    }
    await mic.waitFor((m) => m.status === 'complete' && m.recordingId === 'q2', 5000);
    expect(most).toBe(1);
    expect(statuses(mic).filter((m) => m.status === 'complete').map((m) => m.recordingId)).toEqual(['q1', 'q2']);
    mic.ws.close();
  });
});

describe('a cancel is never dropped by a limiter, and a flood of cancels draws no replies', () => {
  it('twenty thousand cancels that name nothing open are ignored in silence, and the socket still works', async () => {
    const mic = await open();
    for (let i = 0; i < 20_000; i++) mic.send({ type: 'voice_cancel', recordingId: 'nothing' + (i % 7) });
    await mic.quiet(600);
    expect(mic.got.filter((m) => m.type === 'error')).toEqual([]);
    mic.send({ type: 'voice_start', recordingId: 'after', mode: 'dictation' });
    mic.send({ type: 'voice_audio', recordingId: 'after', data: b64(40) });
    mic.send({ type: 'voice_stop', recordingId: 'after' });
    expect((await mic.waitFor((m) => m.status === 'complete' && m.recordingId === 'after', 5000)).text).toBe('hello from Echo');
    mic.ws.close();
  }, 30_000);
  it('a cancel for the open recording is honoured after the general message limit is spent (proved by no idle notice a minute later)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    try {
      const mic = await open();
      mic.send({ type: 'voice_start', recordingId: 'late', mode: 'dictation' });
      mic.send({ type: 'voice_audio', recordingId: 'late', data: b64(40) });
      for (let i = 0; i < 140; i++) mic.send({ type: 'ping' }); // past 120 messages a minute
      await mic.waitFor((m) => m.type === 'error' && m.code === 'rate_limited', 5000);
      mic.send({ type: 'voice_cancel', recordingId: 'late' });
      await vi.advanceTimersByTimeAsync(300);
      await vi.advanceTimersByTimeAsync(VOICE_IDLE_MS + 1000);
      expect(statuses(mic)).toEqual([]); // a cancel that was dropped would leave the recording to be ended as idle
      mic.ws.close();
    } finally { vi.useRealTimers(); }
  });
});

describe('voice_cancel', () => {
  it('discards the open recording: a stop after it transcribes nothing, and nothing is said back', async () => {
    const mic = await open();
    mic.send({ type: 'voice_start', recordingId: 'c1', mode: 'dictation' });
    mic.send({ type: 'voice_audio', recordingId: 'c1', data: b64(500) });
    mic.send({ type: 'voice_cancel', recordingId: 'c1' });
    mic.send({ type: 'voice_stop', recordingId: 'c1' });
    await mic.quiet(200);
    expect(heard).toEqual([]);
    expect(statuses(mic)).toEqual([]);
    mic.ws.close();
  });
  it('respects recording ids: a late cancel of an old recording leaves the new one alone', async () => {
    const mic = await open();
    mic.send({ type: 'voice_start', recordingId: 'old', mode: 'dictation' });
    mic.send({ type: 'voice_start', recordingId: 'new', mode: 'dictation' });
    mic.send({ type: 'voice_audio', recordingId: 'new', data: b64(100) });
    mic.send({ type: 'voice_cancel', recordingId: 'old' });
    mic.send({ type: 'voice_stop', recordingId: 'new' });
    const done = await mic.waitFor((m) => m.status === 'complete');
    expect(done.recordingId).toBe('new');
    expect(heard).toEqual([{ bytes: 100 }]);
    mic.ws.close();
  });
  it('a cancel with a malformed id changes nothing; one with no id (an older client) cancels', async () => {
    const mic = await open();
    mic.send({ type: 'voice_start', recordingId: 'k', mode: 'dictation' });
    mic.send({ type: 'voice_audio', recordingId: 'k', data: b64(100) });
    mic.send({ type: 'voice_cancel', recordingId: 'bad id!' });
    mic.send({ type: 'voice_stop', recordingId: 'k' });
    await mic.waitFor((m) => m.status === 'complete');
    mic.send({ type: 'voice_start', mode: 'dictation' });
    mic.send({ type: 'voice_audio', data: b64(100) });
    mic.send({ type: 'voice_cancel' });
    mic.send({ type: 'voice_stop' });
    await mic.quiet(150);
    expect(heard.length).toBe(1);
    mic.ws.close();
  });
  it('a cancelled recording never produces a late "no sound arrived" notice, even when the idle time passes', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    try {
      const mic = await open();
      mic.send({ type: 'voice_start', recordingId: 'idle-1', mode: 'dictation' });
      mic.send({ type: 'voice_audio', recordingId: 'idle-1', data: b64(100) });
      mic.send({ type: 'voice_cancel', recordingId: 'idle-1' });
      await vi.advanceTimersByTimeAsync(300);
      await vi.advanceTimersByTimeAsync(VOICE_IDLE_MS + 1000);
      expect(statuses(mic)).toEqual([]);
      // and an UNcancelled one still gets its notice, carrying the reason and the recording's id
      mic.send({ type: 'voice_start', recordingId: 'idle-2', mode: 'dictation' });
      await vi.advanceTimersByTimeAsync(300);
      await vi.advanceTimersByTimeAsync(VOICE_IDLE_MS + 1000);
      const note = statuses(mic)[0];
      expect(note).toMatchObject({ status: 'error', reason: 'idle', recordingId: 'idle-2' });
      mic.ws.close();
    } finally { vi.useRealTimers(); }
  });
});

// The rooms composer, wired the way Composer.tsx wires it, against the real server: it records without a mode, so the server posts the words
// itself, and the composer must not post them a second time.
describe('the rooms composer and a dictation (the words are sent once)', () => {
  function composer(mic: Sock, typedBefore = '') {
    let box = typedBefore;
    const timers: (() => void)[] = [];
    const sentByBox: string[] = [];
    const deps = {
      getValue: () => box,
      setValue: (v: string) => { box = v; },
      after: (fn: () => void) => { timers.push(fn); },
    };
    // What Composer.submit would send if anything asked it to; the helper is not given it, so any send would have to come from the helper itself.
    return { deps, box: () => box, type: (v: string) => { box = v; }, sentByBox, settle: () => { while (timers.length) timers.shift()!(); } };
  }
  async function dictate(mic: Sock, id: string) {
    mic.send({ type: 'voice_start', recordingId: id });
    mic.send({ type: 'voice_audio', recordingId: id, data: b64(300) });
    mic.send({ type: 'voice_stop', recordingId: id });
    return mic.waitFor((m) => m.type === 'transcription_status' && m.status === 'complete' && m.recordingId === id);
  }

  it('one stored message and one reply, and the box is empty afterwards', async () => {
    const mic = await open();
    const before = storedUserMessages().length;
    const c = composer(mic);
    const done = await dictate(mic, 'dbl-1');
    landTranscript(c.deps, done.text);
    expect(c.box()).toBe('hello from Echo'); // the words show, as they always did
    c.settle();
    await mic.quiet(300);
    expect(storedUserMessages().length - before).toBe(1);
    expect(agentCalls.length).toBe(1);
    expect(c.box()).toBe('');
    mic.ws.close();
  });

  it('text typed before dictating comes back afterwards, and what was typed during the pause stays', async () => {
    const mic = await open();
    const c = composer(mic, 'Sam, about tomorrow:');
    const done = await dictate(mic, 'dbl-2');
    landTranscript(c.deps, done.text);
    expect(c.box()).toBe('hello from Echo');
    c.settle();
    expect(c.box()).toBe('Sam, about tomorrow:');
    const d = composer(mic, 'start ');
    landTranscript(d.deps, 'hello from Echo');
    d.type('hello from Echo and more');
    d.settle();
    expect(d.box()).toBe('start  and more');
    const e = composer(mic, 'old');
    landTranscript(e.deps, 'hello from Echo');
    e.type('something else entirely');
    e.settle();
    expect(e.box()).toBe('something else entirely');
    mic.ws.close();
  });
});

describe('boxAfterDictation', () => {
  it('never loses typed text, and gives back an untouched box', () => {
    expect(boxAfterDictation('', 'words', 'words')).toBe('');
    expect(boxAfterDictation('abc', 'words', 'words')).toBe('abc');
    expect(boxAfterDictation('abc', 'words', 'words!')).toBe('abc!');
    expect(boxAfterDictation('abc', 'words', 'edited')).toBe('edited');
    expect(boxAfterDictation('abc', 'words', '')).toBe('');
  });
});
