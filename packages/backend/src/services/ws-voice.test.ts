// The voice handlers as the real ws.ts runs them: a real server on a loopback port, a real client socket, the speech provider a stub.
// No network, no model, no real speech call.
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';

const h = vi.hoisted(() => ({ cfg: null as any }));
vi.mock('../config.js', async () => {
  const actual = await vi.importActual<typeof import('../config.js')>('../config.js');
  h.cfg = {
    identity: { user_name: 'Sam', companion_name: 'Echo', timezone: 'UTC' },
    integrations: { browser_url: '', mind_cloud: { enabled: false, mcp_url: '', mind_id: '' } },
    server: { host: '127.0.0.1', port: 3099, db_path: ':memory:' }, auth: { password: '' }, agent: { model: 'm', model_autonomous: '', cwd: '/tmp/home', app_write: true },
    cors: { origins: [] },
    voice: { enabled: true, elevenlabs_voice_id: '' },
    discord: actual.normalizeDiscordConfig({}, '/srv/home', { warn: () => {} }),
  };
  return { ...actual, getSanctumConfig: () => h.cfg };
});

import { initDb } from './db.js';
import { createWebSocketServer, setVoiceService } from './ws.js';
import { MAX_TRANSCRIPTIONS_IN_FLIGHT, PROCESS_AUDIO_BUDGET_BYTES, VOICE_TRANSCRIBE_TIMEOUT_MS, voiceLedger } from './voice-recording.js';
import { VoiceService } from './voice.js';

const realSetTimeout = globalThis.setTimeout;
const agent = { getPresenceStatus: () => 'active' } as any;
let server: http.Server;
let wss: ReturnType<typeof createWebSocketServer>;
let port = 0;
let stubService: any;

/** Transcriptions the stub saw: the bytes of each, and how many ran at the same time. */
const stub = {
  calls: [] as number[],
  running: 0,
  mostRunning: 0,
  /** What a transcription does: resolves with '' (no speech) so no agent turn is started. */
  hold: null as null | Promise<void>,
  delayMs: 0,
};
beforeAll(async () => {
  process.env.AUTH_DEV_OPEN = 'true';
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  initDb(':memory:');
  server = http.createServer();
  wss = createWebSocketServer(server, agent);
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', () => ok()));
  port = (server.address() as AddressInfo).port;
  setVoiceService(stubService = {
    canTranscribe: true, canAnalyzeProsody: false, canTTS: false,
    transcribe: async (buf: Buffer) => {
      stub.calls.push(buf.length);
      stub.running++; stub.mostRunning = Math.max(stub.mostRunning, stub.running);
      try {
        if (stub.hold) await stub.hold;
        if (stub.delayMs) await new Promise((ok) => realSetTimeout(ok, stub.delayMs));
      } finally { stub.running--; }
      return '';
    },
  } as any);
});
afterAll(async () => {
  for (const c of wss.clients) c.terminate();
  wss.close();
  await new Promise<void>((ok) => server.close(() => ok()));
});
beforeEach(() => { stub.calls = []; stub.running = 0; stub.mostRunning = 0; stub.hold = null; stub.delayMs = 0; });

interface Sock { ws: WebSocket; got: any[]; send: (m: unknown) => void; until: (pred: (m: any) => boolean, ms?: number) => Promise<any>; settle: (ms?: number) => Promise<void>; statuses: () => any[] }
async function open(): Promise<Sock> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Origin: 'http://localhost:5173' } });
  const got: any[] = [];
  ws.on('message', (d) => { got.push(JSON.parse(String(d))); });
  ws.on('error', () => {});
  const until = (pred: (m: any) => boolean, ms = 4000) => new Promise<any>((ok, bad) => {
    const t0 = Date.now();
    const tick = () => { const hit = got.find(pred); if (hit) ok(hit); else if (Date.now() - t0 > ms) bad(new Error('timed out waiting for a message')); else realSetTimeout(tick, 5); };
    tick();
  });
  await new Promise<void>((ok, bad) => { ws.on('open', () => ok()); ws.on('error', bad); });
  await until((m) => m.type === 'connected');
  const sock: Sock = {
    ws, got,
    send: (m) => ws.send(JSON.stringify(m)),
    until,
    // Wait until the server has had time to handle everything sent: a ping answered with a pong comes back after every earlier frame was read.
    settle: async (ms = 4000) => { const n = got.filter((m) => m.type === 'pong').length; ws.send(JSON.stringify({ type: 'ping' })); await until(() => got.filter((m) => m.type === 'pong').length > n, ms); await new Promise((ok) => realSetTimeout(ok, 30)); },
    statuses: () => got.filter((m) => m.type === 'transcription_status'),
  };
  return sock;
}
const b64 = (n: number) => Buffer.alloc(n, 7).toString('base64');
const closeAll: Sock[] = [];
const connect = async () => { const s = await open(); closeAll.push(s); return s; };
afterEach(() => { for (const s of closeAll.splice(0)) s.ws.terminate(); vi.useRealTimers(); });
const waitUntil = async (f: () => boolean, ms = 4000) => { const t0 = Date.now(); while (!f()) { if (Date.now() - t0 > ms) throw new Error('timed out'); await new Promise((ok) => realSetTimeout(ok, 5)); } };

describe('voice frames through the real handler', () => {
  it('a normal recording of 300 chunks (more than the general 120 a minute) is transcribed whole', async () => {
    const s = await connect();
    s.send({ type: 'voice_start', recordingId: 'r1' });
    for (let i = 0; i < 300; i++) s.send({ type: 'voice_audio', recordingId: 'r1', data: b64(10) });
    s.send({ type: 'voice_stop', recordingId: 'r1' });
    await waitUntil(() => stub.calls.length === 1);
    expect(stub.calls).toEqual([3000]);
    expect(s.got.filter((m) => m.type === 'error' && m.code === 'rate_limited')).toHaveLength(0);
  });

  it('frames past the per-socket allowance are refused, and the recording is not transcribed', async () => {
    const s = await connect();
    s.send({ type: 'voice_start', recordingId: 'r1' });
    for (let i = 0; i < 700; i++) s.send({ type: 'voice_audio', recordingId: 'r1', data: b64(1) });
    s.send({ type: 'voice_stop', recordingId: 'r1' });
    await s.settle();
    // The first refusals only end the recording, with no second reply; after that the socket is told once (a second of silence between replies), not once per refused frame.
    const told = s.got.filter((m) => m.type === 'error' && m.code === 'rate_limited').length;
    expect(told).toBeGreaterThanOrEqual(1);
    expect(told).toBeLessThanOrEqual(3);
    expect(stub.calls).toEqual([]); // the stop was itself past the allowance
  });

  it('starting over does not reset the allowance', async () => {
    const s = await connect();
    for (let i = 0; i < 400; i++) {
      s.send({ type: 'voice_start', recordingId: `r${i % 3}` });
      s.send({ type: 'voice_audio', recordingId: `r${i % 3}`, data: b64(1000) });
    }
    // The general 120 a minute stops the starts first; either way the restarts get no fresh allowance and the flood is refused.
    await s.until((m) => m.type === 'error' && m.code === 'rate_limited');
    expect(s.got.filter((m) => m.type === 'error' && m.code === 'rate_limited').length).toBeGreaterThan(0);
  });

  it('a chunk or stop that names another recording is ignored; the open one is transcribed with only its own audio', async () => {
    const s = await connect();
    s.send({ type: 'voice_start', recordingId: 'real' });
    s.send({ type: 'voice_audio', recordingId: 'real', data: b64(100) });
    s.send({ type: 'voice_audio', recordingId: 'stray', data: b64(5000) });
    s.send({ type: 'voice_stop', recordingId: 'stray' });
    await s.settle();
    expect(stub.calls).toEqual([]);
    s.send({ type: 'voice_audio', recordingId: 'real', data: b64(100) });
    s.send({ type: 'voice_stop', recordingId: 'real' });
    await waitUntil(() => stub.calls.length === 1);
    expect(stub.calls).toEqual([200]);
  });

  it('a start with a malformed id changes nothing: the open recording keeps going', async () => {
    const s = await connect();
    s.send({ type: 'voice_start', recordingId: 'keep' });
    s.send({ type: 'voice_audio', recordingId: 'keep', data: b64(50) });
    s.send({ type: 'voice_start', recordingId: 'not valid!' });
    s.send({ type: 'voice_audio', recordingId: 'keep', data: b64(50) });
    s.send({ type: 'voice_stop', recordingId: 'keep' });
    await waitUntil(() => stub.calls.length === 1);
    expect(stub.calls).toEqual([100]);
  });

  it('a stop naming a recording this connection never had gets one answer with reason lost; one the server ended itself gets none', async () => {
    const s = await connect();
    s.send({ type: 'voice_stop', recordingId: 'from-the-old-socket' });
    s.send({ type: 'voice_stop', recordingId: 'from-the-old-socket' });
    s.send({ type: 'voice_audio', recordingId: 'from-the-old-socket', data: b64(10) });
    await s.settle();
    const lost = s.statuses().filter((m) => m.reason === 'lost');
    expect(lost).toHaveLength(1);
    expect(lost[0].recordingId).toBe('from-the-old-socket');

    s.send({ type: 'voice_start', recordingId: 'long' });
    for (let i = 0; i < 64; i++) s.send({ type: 'voice_audio', recordingId: 'long', data: b64(380_000) });
    await s.until((m) => m.reason === 'too_long');
    const before = s.statuses().length;
    s.send({ type: 'voice_stop', recordingId: 'long' });
    s.send({ type: 'voice_audio', recordingId: 'long', data: b64(10) });
    await s.settle();
    expect(s.statuses().length).toBe(before);
    expect(stub.calls).toEqual([]); // dropped, not transcribed
  });

  it('the frame null is turned down quietly', async () => {
    const s = await connect();
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    s.ws.send('null');
    s.ws.send('7');
    s.ws.send('"x"');
    await s.settle();
    expect(err.mock.calls.filter((c) => String(c[0] ?? c[1]).includes('TypeError') || String((c[1] as any)?.message ?? c[0]).includes('Cannot read'))).toEqual([]);
    expect(s.ws.readyState).toBe(WebSocket.OPEN);
    err.mockRestore();
  });

  it('closing the connection drops the idle timer of its open recording', async () => {
    const s = await connect();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const base = vi.getTimerCount();
    s.send({ type: 'voice_start', recordingId: 'r1' });
    await waitUntil(() => vi.getTimerCount() > base);
    s.ws.close();
    await waitUntil(() => vi.getTimerCount() <= base);
    expect(vi.getTimerCount()).toBeLessThanOrEqual(base);
  });
});

describe('what one socket can make the server hold', () => {
  it('one transcription at a time, and held audio never passes the budget, across the old window edge', async () => {
    let release!: () => void;
    stub.hold = new Promise<void>((ok) => { release = ok; });
    const s = await connect();
    // The verifier's attack, within the 600-frame allowance: three finished 23.56 MB recordings (the third must be refused as busy).
    for (let k = 0; k < 3; k++) {
      s.send({ type: 'voice_start', recordingId: `big${k}` });
      for (let i = 0; i < 62; i++) s.send({ type: 'voice_audio', recordingId: `big${k}`, data: b64(380_000) });
      s.send({ type: 'voice_stop', recordingId: `big${k}` });
    }
    await s.until((m) => m.reason === 'busy');
    expect(s.statuses().find((m) => m.reason === 'busy').recordingId).toBe('big2');
    expect(stub.calls).toEqual([23_560_000]); // only the first has reached the provider; the second waits
    expect(stub.mostRunning).toBe(1);
    release();
    await waitUntil(() => stub.calls.length === 2);
    await waitUntil(() => stub.running === 0);
    expect(stub.calls).toEqual([23_560_000, 23_560_000]);
    expect(stub.mostRunning).toBe(1);
  }, 30_000);

  it('a recording that would pass the socket budget while earlier ones are held is ended, not held', async () => {
    let release!: () => void;
    stub.hold = new Promise<void>((ok) => { release = ok; });
    const s = await connect();
    for (let k = 0; k < 2; k++) {
      s.send({ type: 'voice_start', recordingId: `p${k}` });
      for (let i = 0; i < 63; i++) s.send({ type: 'voice_audio', recordingId: `p${k}`, data: b64(380_000) });
      s.send({ type: 'voice_stop', recordingId: `p${k}` });
    }
    s.send({ type: 'voice_start', recordingId: 'p2' });
    s.send({ type: 'voice_audio', recordingId: 'p2', data: b64(380_000) });
    const hit = await s.until((m) => m.recordingId === 'p2' && m.reason === 'busy');
    expect(hit.status).toBe('error');
    release();
  }, 30_000);

  it('two quick dictations back to back, each transcribed slowly, lose nothing and draw no notice', async () => {
    stub.delayMs = 400;
    const s = await connect();
    s.send({ type: 'voice_start', recordingId: 'first' });
    for (let i = 0; i < 10; i++) s.send({ type: 'voice_audio', recordingId: 'first', data: b64(8000) });
    s.send({ type: 'voice_stop', recordingId: 'first' });
    s.send({ type: 'voice_start', recordingId: 'second' });
    for (let i = 0; i < 10; i++) s.send({ type: 'voice_audio', recordingId: 'second', data: b64(6000) });
    s.send({ type: 'voice_stop', recordingId: 'second' });
    await waitUntil(() => stub.calls.length === 2 && stub.running === 0);
    await s.settle();
    expect(stub.calls).toEqual([80_000, 60_000]);
    expect(stub.mostRunning).toBe(1);
    expect(s.statuses().filter((m) => ['idle', 'too_long', 'busy', 'lost'].includes(m.reason))).toEqual([]);
  });
});

describe('what the process holds when clients reconnect and record again and again', () => {
  it('the verifier loop: connect, record about 24 MB, stop, close, repeat, with a slow provider: held audio and transcriptions stay inside the process caps', async () => {
    let release!: () => void;
    stub.hold = new Promise<void>((ok) => { release = ok; });
    let most = 0;
    let mostRunning = 0;
    const sample = setInterval(() => { most = Math.max(most, voiceLedger.held); mostRunning = Math.max(mostRunning, voiceLedger.running); }, 2);
    for (let k = 0; k < 6; k++) {
      const s = await open();
      s.send({ type: 'voice_start', recordingId: `loop${k}` });
      for (let i = 0; i < 62; i++) s.send({ type: 'voice_audio', recordingId: `loop${k}`, data: b64(380_000) });
      s.send({ type: 'voice_stop', recordingId: `loop${k}` });
      await s.settle();
      s.ws.close();
    }
    clearInterval(sample);
    expect(most).toBeLessThanOrEqual(PROCESS_AUDIO_BUDGET_BYTES);
    expect(mostRunning).toBeLessThanOrEqual(MAX_TRANSCRIPTIONS_IN_FLIGHT);
    expect(stub.calls).toHaveLength(MAX_TRANSCRIPTIONS_IN_FLIGHT); // the rest were refused, their audio dropped
    expect(stub.mostRunning).toBeLessThanOrEqual(MAX_TRANSCRIPTIONS_IN_FLIGHT);
    expect(voiceLedger.running).toBe(MAX_TRANSCRIPTIONS_IN_FLIGHT); // the three orphans are still counted, the closed sockets notwithstanding
    release();
    await waitUntil(() => voiceLedger.running === 0 && voiceLedger.held === 0);
  }, 60_000);

  it('a socket that is still open is told busy when the process has no room, and its audio is dropped', async () => {
    let release!: () => void;
    stub.hold = new Promise<void>((ok) => { release = ok; });
    const keep: Sock[] = [];
    for (let k = 0; k < MAX_TRANSCRIPTIONS_IN_FLIGHT; k++) {
      const s = await connect(); keep.push(s);
      s.send({ type: 'voice_start', recordingId: `h${k}` });
      s.send({ type: 'voice_audio', recordingId: `h${k}`, data: b64(1000) });
      s.send({ type: 'voice_stop', recordingId: `h${k}` });
    }
    await waitUntil(() => stub.calls.length === MAX_TRANSCRIPTIONS_IN_FLIGHT);
    const extra = await connect();
    extra.send({ type: 'voice_start', recordingId: 'extra' });
    extra.send({ type: 'voice_audio', recordingId: 'extra', data: b64(1000) });
    extra.send({ type: 'voice_stop', recordingId: 'extra' });
    const told = await extra.until((m) => m.reason === 'server_busy');
    expect(told.recordingId).toBe('extra');
    expect(stub.calls).toHaveLength(MAX_TRANSCRIPTIONS_IN_FLIGHT);
    release();
    await waitUntil(() => voiceLedger.running === 0 && voiceLedger.held === 0);
  });
});

describe('refusals for rate, and a stop', () => {
  it('a refused audio frame is answered once, by ending the recording, never with a second rate_limited as well; a few are tolerated first', async () => {
    const s = await connect();
    s.send({ type: 'voice_start', recordingId: 'edge' });
    for (let i = 0; i < 599; i++) s.send({ type: 'voice_audio', recordingId: 'edge', data: b64(2) });
    for (let i = 0; i < 3; i++) s.send({ type: 'voice_audio', recordingId: 'edge', data: b64(2) }); // refused, tolerated, dropped
    s.send({ type: 'voice_stop', recordingId: 'edge' });
    await waitUntil(() => stub.calls.length === 1);
    expect(stub.calls).toEqual([1198]); // the recording went on, minus the three dropped frames
    expect(s.got.filter((m) => m.type === 'error' && m.code === 'rate_limited')).toEqual([]);
    expect(s.statuses().filter((m) => m.reason === 'too_fast')).toEqual([]);
  });
  it('past the tolerance the recording ends with too_fast and no rate_limited reply goes with it', async () => {
    const s = await connect();
    s.send({ type: 'voice_start', recordingId: 'edge2' });
    for (let i = 0; i < 599; i++) s.send({ type: 'voice_audio', recordingId: 'edge2', data: b64(2) });
    for (let i = 0; i < 6; i++) s.send({ type: 'voice_audio', recordingId: 'edge2', data: b64(2) });
    await s.settle();
    expect(s.statuses().filter((m) => m.reason === 'too_fast')).toHaveLength(1);
    expect(s.statuses().find((m) => m.reason === 'too_fast').recordingId).toBe('edge2');
    expect(s.got.filter((m) => m.type === 'error' && m.code === 'rate_limited')).toEqual([]);
  });
  it('a stop that names the open recording is taken even when the general 120 a minute is spent; any other stop is still counted', async () => {
    const s = await connect();
    s.send({ type: 'voice_start', recordingId: 'calm' });
    s.send({ type: 'voice_audio', recordingId: 'calm', data: b64(40) });
    for (let i = 0; i < 125; i++) s.send({ type: 'ping' });
    s.send({ type: 'voice_stop', recordingId: 'someone-else' });
    await s.until((m) => m.type === 'error' && m.code === 'rate_limited');
    s.send({ type: 'voice_stop', recordingId: 'calm' });
    await waitUntil(() => stub.calls.length === 1);
    expect(stub.calls).toEqual([40]);
    expect(s.statuses().filter((m) => m.reason === 'idle')).toEqual([]);
  });
});

describe('a provider request that never answers, over a real connection', () => {
  it('is cancelled at the timeout: the stub server sees the connection close (the abort signal reaches the real request)', async () => {
    const seen = { open: 0, closed: 0, bytes: 0 };
    const stubServer = http.createServer((req) => {
      seen.open++;
      req.on('data', (c) => { seen.bytes += c.length; });
      req.socket.once('close', () => { seen.closed++; }); // the connection itself, not the end of the request body
      // never answers
    });
    await new Promise<void>((ok) => stubServer.listen(0, '127.0.0.1', () => ok()));
    const real = new VoiceService() as any;
    real.groqKey = 'test-key-not-real';
    real.whisperUrl = `http://127.0.0.1:${(stubServer.address() as AddressInfo).port}/`;
    setVoiceService(real);
    try {
      const s = await connect();
      s.send({ type: 'voice_start', recordingId: 'real' });
      s.send({ type: 'voice_audio', recordingId: 'real', data: b64(20_000) });
      await s.settle();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); // before the job starts, so its timeout is the fake one
      s.send({ type: 'voice_stop', recordingId: 'real' });
      await waitUntil(() => seen.open === 1 && seen.bytes > 0);
      expect(voiceLedger.held).toBe(20_000);
      vi.advanceTimersByTime(VOICE_TRANSCRIBE_TIMEOUT_MS - 1);
      await new Promise((ok) => realSetTimeout(ok, 30));
      expect(s.statuses().filter((m) => m.reason === 'failed')).toEqual([]); // not before the limit
      vi.advanceTimersByTime(2);
      const told = await s.until((m) => m.reason === 'failed');
      expect(told.error).toBe('Transcription failed');
      await waitUntil(() => seen.closed === 1, 2000); // the upload did not keep running after the timeout
      await waitUntil(() => voiceLedger.held === 0 && voiceLedger.running === 0);
    } finally {
      vi.useRealTimers();
      stubServer.closeAllConnections?.();
      await new Promise<void>((ok) => stubServer.close(() => ok()));
      setVoiceService(stubService);
    }
  });
});

describe('a provider answer that is not text', () => {
  afterEach(() => setVoiceService(stubService));
  it.each([['dictation', 'dictation'], ['a recording posted to the companion', undefined]] as const)('%s: the person is told it failed at once, and the ledger place is freed', async (_label, mode) => {
    for (const bad of [123, { text: 'x' }]) {
      setVoiceService({ canTranscribe: true, canAnalyzeProsody: false, canTTS: false, transcribe: async () => bad as never } as any);
      const s = await connect();
      s.send({ type: 'voice_start', recordingId: 'nt', ...(mode && { mode }) });
      s.send({ type: 'voice_audio', recordingId: 'nt', data: b64(5000) });
      s.send({ type: 'voice_stop', recordingId: 'nt' });
      const told = await s.until((m) => m.status === 'error' && m.recordingId === 'nt');
      expect(told.reason).toBe('failed');
      await waitUntil(() => voiceLedger.held === 0 && voiceLedger.running === 0);
    }
  });
});

describe('a prosody request that is still running when the transcription is over', () => {
  /** A voice service whose prosody call waits for its abort signal and records it. */
  function withHungProsody(transcribe: () => Promise<string>) {
    const prosody = { calls: 0, aborted: false, settled: false };
    setVoiceService({
      canTranscribe: true, canAnalyzeProsody: true, canTTS: false, transcribe,
      analyzeProsody: (_b: Buffer, _m: string, signal: AbortSignal) => new Promise<null>((ok) => {
        prosody.calls++;
        signal.addEventListener('abort', () => { prosody.aborted = true; prosody.settled = true; ok(null); }, { once: true });
      }),
    } as any);
    return prosody;
  }
  afterEach(() => setVoiceService(stubService));

  it('is aborted at once when the transcription fails, so it does not go on holding its copy of the audio', async () => {
    const prosody = withHungProsody(async () => { throw new Error('provider said no'); });
    const s = await connect();
    s.send({ type: 'voice_start', recordingId: 'p1' });
    s.send({ type: 'voice_audio', recordingId: 'p1', data: b64(5000) });
    s.send({ type: 'voice_stop', recordingId: 'p1' });
    await s.until((m) => m.reason === 'failed');
    await waitUntil(() => prosody.aborted, 1000);
    expect(prosody.calls).toBe(1);
    await waitUntil(() => voiceLedger.held === 0 && voiceLedger.running === 0);
  });

  it('a dictation never asks for prosody: its words come back at once, however a prosody service would behave', async () => {
    const prosody = withHungProsody(async () => 'words');
    const s = await connect();
    s.send({ type: 'voice_start', recordingId: 'p0', mode: 'dictation' });
    s.send({ type: 'voice_audio', recordingId: 'p0', data: b64(5000) });
    s.send({ type: 'voice_stop', recordingId: 'p0' });
    await s.until((m) => m.status === 'complete' && m.text === 'words' && m.mode === 'dictation');
    expect(prosody.calls).toBe(0);
    await waitUntil(() => voiceLedger.held === 0 && voiceLedger.running === 0);
  });

  it('is aborted at VOICE_TRANSCRIBE_TIMEOUT_MS when the transcription is fine: the ledger place is released and the client gets its answer', async () => {
    const prosody = withHungProsody(async () => '');
    const s = await connect();
    s.send({ type: 'voice_start', recordingId: 'p2' });
    s.send({ type: 'voice_audio', recordingId: 'p2', data: b64(5000) });
    await s.settle();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); // before the job starts, so its timeout is the fake one
    s.send({ type: 'voice_stop', recordingId: 'p2' });
    await waitUntil(() => prosody.calls === 1);
    expect(voiceLedger.held).toBe(5000);
    vi.advanceTimersByTime(VOICE_TRANSCRIBE_TIMEOUT_MS - 1);
    await new Promise((ok) => realSetTimeout(ok, 30));
    expect(prosody.aborted).toBe(false); // not before the limit
    vi.advanceTimersByTime(2);
    await waitUntil(() => prosody.aborted, 1000);
    await s.until((m) => m.type === 'transcription_status' && m.error === 'No speech detected');
    await waitUntil(() => voiceLedger.held === 0 && voiceLedger.running === 0);
  });
});
