// A dictation is posted once. Through the REAL websocket handler (createWebSocketServer, real database, a fake voice service and a fake agent: no key,
// no model, no speech call): the server stores and sends the words itself, and the rooms composer must not send them a second time (it used to,
// and the second copy sent stop_generation first, cancelling the first reply).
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
import { readFileSync } from 'node:fs';
import type { VoiceService } from './voice.js';
import { boxAfterDictation, landTranscript } from '@sanctum/shared';

const prosodyCalls: number[] = [];
const agentCalls: string[] = [];
let transcriptOf: () => string | Promise<string> = () => 'hello from Echo';
const fakeVoice = {
  canTranscribe: true, canTTS: false, canAnalyzeProsody: true,
  transcribe: async () => transcriptOf(),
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
beforeEach(() => { prosodyCalls.length = 0; agentCalls.length = 0; transcriptOf = () => 'hello from Echo'; });

describe('the server posts a dictation once', () => {
  it('posts the words to the companion once, stored and broadcast, with prosody', async () => {
    const mic = await open();
    const before = storedUserMessages().length;
    mic.send({ type: 'voice_start', recordingId: 'old-1' });
    mic.send({ type: 'voice_audio', recordingId: 'old-1', data: b64(500) });
    mic.send({ type: 'voice_stop', recordingId: 'old-1' });
    const done = await mic.waitFor((m) => m.type === 'transcription_status' && m.status === 'complete');
    expect(done.text).toBe('hello from Echo');
    await mic.waitFor((m) => m.type === 'message');
    await mic.quiet(100);
    const rows = storedUserMessages();
    expect(rows.length).toBe(before + 1);
    expect(rows.at(-1)!.content).toBe('hello from Echo');
    expect(agentCalls.length).toBe(1);
    expect(prosodyCalls.length).toBe(1);
    mic.ws.close();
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
    return mic.waitFor((m) => m.type === 'transcription_status' && m.status === 'complete');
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

describe('what the rooms composer does with a dictation', () => {
  const composerSource = readFileSync(join(__dirname, '../../../frontend/src/components/Composer.tsx'), 'utf8');
  const body = composerSource.slice(composerSource.indexOf('const handleTranscript'), composerSource.indexOf('// ─── Upload logic'));
  it('hands the words to the box helper and does not submit, stop a reply or touch the attachments', () => {
    expect(body).toContain('landTranscript(');
    expect(body).not.toMatch(/submit\(|stop_generation|onStop|onSend|setAttachments|send\(/);
  });
  it('a waiting attachment stays where it was, and the box helper asks for no send at all', () => {
    let box = 'hello';
    const attachments = ['photo-of-Sam.png'];
    const timers: (() => void)[] = [];
    landTranscript({ getValue: () => box, setValue: (v) => { box = v; }, after: (fn) => { timers.push(fn); } }, 'words from Echo');
    expect(box).toBe('words from Echo');
    timers.forEach((t) => t());
    expect(box).toBe('hello');
    expect(attachments).toEqual(['photo-of-Sam.png']);
  });
});

describe('a person who stops and then loses the connection for a moment', () => {
  it('still gets their message posted, exactly once, when the connection closes while it is being transcribed', async () => {
    transcriptOf = async () => { await new Promise((r) => setTimeout(r, 600)); return 'hello from Echo'; };
    const mic = await open();
    const before = storedUserMessages().length;
    mic.send({ type: 'voice_start', recordingId: 'drop-1' });
    mic.send({ type: 'voice_audio', recordingId: 'drop-1', data: b64(300) });
    mic.send({ type: 'voice_stop', recordingId: 'drop-1' });
    await mic.waitFor((m) => m.type === 'transcription_status' && m.status === 'processing');
    await mic.quiet(100);
    mic.ws.terminate(); // the connection is gone while the provider is still working
    await new Promise((r) => setTimeout(r, 1300));
    const rows = storedUserMessages();
    expect(rows.length - before).toBe(1);
    expect(rows.at(-1)!.content).toBe('hello from Echo');
    expect(agentCalls.length).toBe(1);
  });
});
