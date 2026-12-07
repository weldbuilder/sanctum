// The real socket module with a fake WebSocket: what it does to a recording when the server ends it, and when the connection dies without saying so
// (a heartbeat that gets no answer leaves the socket closing, and the state must not keep saying "connected" while a microphone is live).
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';

const sent: Array<Record<string, unknown>> = [];
class FakeSocket {
  static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
  static last: FakeSocket;
  readyState = 0; closeCalls = 0;
  onopen: (() => void) | null = null; onclose: (() => void) | null = null; onmessage: ((e: { data: string }) => void) | null = null; onerror: ((e: unknown) => void) | null = null;
  constructor(public url: string) { FakeSocket.last = this; }
  send(d: string) { sent.push(JSON.parse(d)); }
  close() { this.closeCalls++; this.readyState = 2; } // closing, and it stays closing: a dead connection never answers
  open() { this.readyState = 1; this.onopen?.(); }
  say(o: object) { this.onmessage?.({ data: JSON.stringify(o) }); }
}
class Track { readyState: 'live' | 'ended' = 'live'; stop() { this.readyState = 'ended'; } }
class Stream { tracks = [new Track()]; getAudioTracks() { return this.tracks; } getTracks() { return this.tracks; } get live() { return this.tracks.every((t) => t.readyState === 'live'); } }
class FakeRecorder {
  state: 'inactive' | 'recording' = 'inactive'; mimeType = 'audio/webm'; private on: Record<string, Array<() => void>> = {};
  static isTypeSupported() { return true; }
  constructor(public stream: Stream) {}
  addEventListener(n: string, f: () => void) { (this.on[n] ??= []).push(f); }
  start() { this.state = 'recording'; }
  stop() { if (this.state === 'inactive') return; this.state = 'inactive'; queueMicrotask(() => this.on.stop?.forEach((f) => f())); }
}
let socket: typeof import('./socket');
let recorder: typeof import('./voice-recorder');
let store: typeof import('./store');
let streams: Stream[];
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

beforeAll(async () => { vi.resetModules(); socket = await import('./socket'); recorder = await import('./voice-recorder'); store = await import('./store'); });
afterAll(() => { vi.resetModules(); });
beforeEach(() => {
  sent.length = 0; streams = [];
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal('window', { location: { protocol: 'http:', host: 'x.test' }, addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout });
  vi.stubGlobal('document', { hidden: false, visibilityState: 'visible', addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal('navigator', { onLine: true, mediaDevices: { getUserMedia: async () => { const s = new Stream(); streams.push(s); return s; } } });
  vi.stubGlobal('MediaRecorder', FakeRecorder);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { socket.disconnect(); recorder.cancelVoiceRecording(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function recordingOnALiveSocket() {
  socket.connect();
  FakeSocket.last.open();
  const id = await recorder.startVoiceRecording();
  expect(id).not.toBe('');
  return id;
}

describe('the server ends a recording', () => {
  it.each(['idle', 'too_long', 'busy', 'lost', 'too_fast', 'server_busy'] as const)('%s: the recorder stops, the microphone is released, nothing more is sent, and the reason is kept', async (reason) => {
    const id = await recordingOnALiveSocket();
    FakeSocket.last.say({ type: 'transcription_status', status: 'error', reason, recordingId: id, error: 'Recording ended' });
    await flush();
    expect(streams[0].live).toBe(false);
    expect(sent.filter((m) => m.type === 'voice_stop' || m.type === 'voice_cancel')).toEqual([]);
    expect(store.getState().transcription).toMatchObject({ status: 'error', reason });
  });
  it.each(['failed', 'no_speech', 'not_configured', 'no_audio'] as const)('an error frame (%s) that names the recording being made ends it too: the microphone is released, nothing more is sent', async (reason) => {
    const id = await recordingOnALiveSocket();
    FakeSocket.last.say({ type: 'transcription_status', status: 'error', reason, recordingId: id, error: 'x' });
    await flush();
    expect(streams[0].live).toBe(false);
    expect(sent.filter((m) => m.type === 'voice_stop' || m.type === 'voice_cancel')).toEqual([]);
    expect(store.getState().transcription).toMatchObject({ status: 'error', reason });
  });
  it('an error frame that names no recording, while one is being made, is about that one: the microphone is released', async () => {
    await recordingOnALiveSocket();
    FakeSocket.last.say({ type: 'transcription_status', status: 'error', reason: 'failed', error: 'x' }); // an older server names no recording
    await flush();
    expect(streams[0].live).toBe(false);
    expect(store.getState().transcription).toMatchObject({ status: 'error', reason: 'failed' });
  });
  it.each(['processing', 'complete'] as const)('a %s frame while a recording is being made cannot take its place: the control stays over the live microphone', async (status) => {
    const id = await recordingOnALiveSocket();
    FakeSocket.last.say({ type: 'transcription_status', status, text: status === 'complete' ? 'words' : undefined });
    FakeSocket.last.say({ type: 'transcription_status', status, recordingId: id, text: status === 'complete' ? 'words' : undefined });
    await flush();
    expect(store.getState().transcription.status).toBe('recording');
    expect(streams[0].live).toBe(true);
  });
  it('but the same frame for a recording already stopped (the normal answer) is taken as ever', async () => {
    const id = await recordingOnALiveSocket();
    recorder.stopVoiceRecording();
    await flush();
    FakeSocket.last.say({ type: 'transcription_status', status: 'complete', text: 'words', recordingId: id });
    expect(store.getState().transcription).toMatchObject({ status: 'complete', text: 'words' });
  });
  it('but the same error for a recording already stopped (the normal answer to a stop) is shown as ever, with nothing else disturbed', async () => {
    const id = await recordingOnALiveSocket();
    recorder.stopVoiceRecording();
    await flush();
    FakeSocket.last.say({ type: 'transcription_status', status: 'error', reason: 'no_speech', recordingId: id, error: 'x' });
    expect(store.getState().transcription).toMatchObject({ status: 'error', reason: 'no_speech' });
  });
  it('a recording already stopped: a server end reason is taken as the recorder ending it, and `failed` is shown as the answer to the stop', async () => {
    const id = await recordingOnALiveSocket();
    recorder.stopVoiceRecording();
    await flush();
    FakeSocket.last.say({ type: 'transcription_status', status: 'error', reason: 'failed', recordingId: id, error: 'Transcription failed' });
    expect(store.getState().transcription).toMatchObject({ status: 'error', reason: 'failed', error: 'Transcription failed', recordingId: id });
    const second = await recorder.startVoiceRecording();
    recorder.stopVoiceRecording();
    await flush();
    FakeSocket.last.say({ type: 'transcription_status', status: 'error', reason: 'server_busy', recordingId: second, error: 'x' });
    expect(store.getState().transcription).toEqual({ status: 'error', error: 'The recording ended.', reason: 'server_busy' });
  });
  it('a notice for some other recording leaves this one running', async () => {
    await recordingOnALiveSocket();
    FakeSocket.last.say({ type: 'transcription_status', status: 'error', reason: 'idle', recordingId: 'an-older-one' });
    await flush();
    expect(streams[0].live).toBe(true);
    expect(store.getState().transcription.status).toBe('recording');
  });
  it('words for a recording that was cancelled are not shown', async () => {
    const id = await recordingOnALiveSocket();
    recorder.cancelVoiceRecording();
    FakeSocket.last.say({ type: 'transcription_status', status: 'complete', text: 'too late', recordingId: id });
    expect(store.getState().transcription).toEqual({ status: 'idle' });
  });
});

describe('a dead connection', () => {
  it('a heartbeat with no answer stops saying "connected" at once, though the socket sits closing', async () => {
    await recordingOnALiveSocket();
    expect(store.getState().connectionState).toBe('connected');
    await vi.advanceTimersByTimeAsync(29_000);
    expect(sent.some((m) => m.type === 'ping')).toBe(false); // the beat is every 30 s
    await vi.advanceTimersByTimeAsync(1_000); // the ping goes out
    expect(sent.some((m) => m.type === 'ping')).toBe(true);
    await vi.advanceTimersByTimeAsync(7_000);
    expect(FakeSocket.last.closeCalls).toBe(0); // given 8 s to answer
    await vi.advanceTimersByTimeAsync(1_000); // no pong
    expect(FakeSocket.last.closeCalls).toBe(1);
    expect(FakeSocket.last.readyState).toBe(2); // still closing: onclose has not run
    expect(store.getState().connectionState).not.toBe('connected');
  });
});

describe('a line that carries the server\'s frames but loses the phone\'s', () => {
  it('the heartbeat counts only a pong: with other frames every 3 s and no pong, the socket is replaced at 38 s, not never', async () => {
    socket.connect(); FakeSocket.last.open();
    const first = FakeSocket.last;
    for (let t = 0; t < 36; t += 3) { await vi.advanceTimersByTimeAsync(3_000); first.say({ type: 'system_status', status: {} }); }
    expect(first.closeCalls).toBe(0);
    await vi.advanceTimersByTimeAsync(3_000); // 39 s: the ping of 30 s has had its 8
    first.say({ type: 'system_status', status: {} });
    expect(first.closeCalls).toBe(1);
    expect(store.getState().connectionState).not.toBe('connected');
  });
  it('a recording\'s watch still counts any frame: the same line is not given up on while it is recording', async () => {
    socket.connect(); FakeSocket.last.open();
    const w = socket.watchLiveness(() => { throw new Error('given up on'); });
    for (let t = 0; t < 24; t += 3) { await vi.advanceTimersByTimeAsync(3_000); FakeSocket.last.say({ type: 'system_status', status: {} }); }
    expect(FakeSocket.last.closeCalls).toBe(0);
    w.stop();
  });
});

describe('a replaced socket that finally closes', () => {
  it('leaves the new socket alone: its heartbeat keeps running and the state stays connected', async () => {
    socket.connect(); FakeSocket.last.open();
    const old = FakeSocket.last;
    old.readyState = 2; // the dead line the app gave up on, still closing
    socket.connect(); FakeSocket.last.open();
    expect(FakeSocket.last).not.toBe(old);
    sent.length = 0;
    old.onclose?.(); // a minute later, the browser finishes closing it
    expect(store.getState().connectionState).toBe('connected');
    await vi.advanceTimersByTimeAsync(31_000);
    expect(sent.filter((m) => m.type === 'ping').length).toBe(1);
  });
});

describe('the heartbeat of a socket that was let go', () => {
  it('does not go on beating beside the next socket: one ping per beat, not one per socket ever opened', async () => {
    socket.connect(); FakeSocket.last.open();
    socket.disconnect();
    socket.connect(); FakeSocket.last.open();
    sent.length = 0;
    await vi.advanceTimersByTimeAsync(31_000);
    expect(sent.filter((m) => m.type === 'ping').length).toBe(1);
  });
});

// ── the liveness watch: a slow line is not a dead one ──
describe('watching the line while recording', () => {
  /** A socket that answers every ping `rtt` ms later (or never, when rtt is null). Returns how many pings it saw. */
  function answerPings(rtt: number | null) {
    const seen = { pings: 0 };
    const real = FakeSocket.prototype.send;
    FakeSocket.prototype.send = function (d: string) { real.call(this, d); if (JSON.parse(d).type === 'ping') { seen.pings++; if (rtt !== null) setTimeout(() => FakeSocket.last.say({ type: 'pong' }), rtt); } };
    return { seen, restore: () => { FakeSocket.prototype.send = real; } };
  }
  const watch = () => { const died: number[] = []; const w = socket.watchLiveness(() => died.push(Date.now())); return { w, died }; };
  const open = () => { socket.connect(); FakeSocket.last.open(); };

  it('chosen numbers: a probe is given 8 s, two in a row end it, the first starts within 5 s: a silent death is noticed within 21 s', () => {
    expect(socket.LIVENESS_PROBE).toEqual({ everyMs: 5000, waitMs: 8000, failsToDie: 2 });
  });
  it.each([[3_000], [6_000], [7_500]])('a line with a %i ms round trip survives three minutes, and nothing is ended or closed', async (rtt) => {
    const { restore } = answerPings(rtt);
    try {
      open(); const { w, died } = watch();
      await vi.advanceTimersByTimeAsync(180_000);
      expect(died).toEqual([]);
      expect(FakeSocket.last.closeCalls).toBe(0);
      expect(store.getState().connectionState).toBe('connected');
      w.stop();
    } finally { restore(); }
  });
  it('a line at 2.4 s with a 1 s spike one time in twenty survives three minutes', async () => {
    let n = 0;
    const real = FakeSocket.prototype.send;
    FakeSocket.prototype.send = function (d: string) { real.call(this, d); if (JSON.parse(d).type === 'ping') setTimeout(() => FakeSocket.last.say({ type: 'pong' }), 2_400 + (++n % 20 === 0 ? 1_000 : 0)); };
    try {
      open(); const { w, died } = watch();
      await vi.advanceTimersByTimeAsync(180_000);
      expect(died).toEqual([]);
      w.stop();
    } finally { FakeSocket.prototype.send = real; }
  });
  it('a line that stops answering (no FIN, swallowed pongs, a frozen server, a black hole) is given up within 21 s: state out of connected, socket closed, onDead once', async () => {
    const { seen, restore } = answerPings(null);
    try {
      open(); const t0 = Date.now(); const { died } = watch();
      await vi.advanceTimersByTimeAsync(20_000);
      expect(died).toEqual([]); // still in doubt: nothing is said yet
      await vi.advanceTimersByTimeAsync(1_500);
      expect(died.length).toBe(1);
      expect(died[0] - t0).toBeLessThanOrEqual(21_000);
      expect(seen.pings).toBe(2);
      expect(FakeSocket.last.closeCalls).toBe(1);
      expect(store.getState().connectionState).toBe('reconnecting');
    } finally { restore(); }
  });
  it('one unanswered probe is not enough when nothing else suggests the line is gone', async () => {
    let answerNext = false; const real = FakeSocket.prototype.send; let pings = 0;
    FakeSocket.prototype.send = function (d: string) { real.call(this, d); if (JSON.parse(d).type === 'ping') { pings++; if (answerNext || pings > 1) setTimeout(() => FakeSocket.last.say({ type: 'pong' }), 100); } };
    try {
      open(); const { w, died } = watch();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(died).toEqual([]);
      w.stop();
    } finally { FakeSocket.prototype.send = real; }
  });
  it('the browser saying offline: probe now, and an unanswered probe is enough; an answered one clears the doubt', async () => {
    const { restore } = answerPings(null);
    try {
      open(); const t0 = Date.now(); const { w, died } = watch();
      await vi.advanceTimersByTimeAsync(1_000);
      w.hint();
      await vi.advanceTimersByTimeAsync(7_900);
      expect(died).toEqual([]);
      await vi.advanceTimersByTimeAsync(200);
      expect(died.length).toBe(1);
      expect(died[0] - t0).toBeLessThanOrEqual(10_000);
    } finally { restore(); }
    const again = answerPings(500);
    try {
      FakeSocket.last.readyState = 1; socket.disconnect(); open(); const { w, died } = watch();
      w.hint();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(died).toEqual([]);
      w.stop();
    } finally { again.restore(); }
  });
  it('any frame from the house counts as proof of life, not only a pong', async () => {
    const real = FakeSocket.prototype.send;
    FakeSocket.prototype.send = function (d: string) { real.call(this, d); if (JSON.parse(d).type === 'ping') setTimeout(() => FakeSocket.last.say({ type: 'presence', presence: 'online' }), 3_000); };
    try {
      open(); const { w, died } = watch();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(died).toEqual([]);
      w.stop();
    } finally { FakeSocket.prototype.send = real; }
  });
  it('stop ends the watch: no more probes', async () => {
    const { seen, restore } = answerPings(null);
    try { open(); const { w, died } = watch(); w.stop(); await vi.advanceTimersByTimeAsync(25_000); expect(seen.pings).toBe(0); expect(died).toEqual([]); } finally { restore(); } // (the app's own 30 s heartbeat is another thing)
  });
  it('a real close of the socket needs no probe: the state leaves connected at once', async () => {
    open();
    FakeSocket.last.onclose?.();
    expect(store.getState().connectionState).not.toBe('connected');
  });
});

describe('the probes follow one another quickly and forgive a missed one', () => {
  it('an answered probe ends its wait at once: the next one goes out about 5 s after the answer, not after the whole 8 s', async () => {
    const real = FakeSocket.prototype.send; let pings = 0;
    FakeSocket.prototype.send = function (d: string) { real.call(this, d); if (JSON.parse(d).type === 'ping') { pings++; setTimeout(() => FakeSocket.last.say({ type: 'pong' }), 100); } };
    try {
      socket.connect(); FakeSocket.last.open();
      const w = socket.watchLiveness(() => {});
      await vi.advanceTimersByTimeAsync(11_000);
      expect(pings).toBe(2); // at 5 s and about 10.1 s (if each wait lasted the full 8 s the second would not come before 18 s)
      w.stop();
    } finally { FakeSocket.prototype.send = real; }
  });
  it('a miss followed by an answer is forgiven: misses separated by answers never add up to a dead line', async () => {
    const real = FakeSocket.prototype.send; let pings = 0;
    FakeSocket.prototype.send = function (d: string) { real.call(this, d); if (JSON.parse(d).type === 'ping') { pings++; if (pings % 2 === 0) setTimeout(() => FakeSocket.last.say({ type: 'pong' }), 100); } }; // every other probe is lost
    try {
      socket.connect(); FakeSocket.last.open();
      const died: number[] = []; const w = socket.watchLiveness(() => died.push(1));
      await vi.advanceTimersByTimeAsync(150_000);
      expect(died).toEqual([]);
      expect(pings).toBeGreaterThan(10);
      w.stop();
    } finally { FakeSocket.prototype.send = real; }
  });
});

describe('proving the line is alive when the person comes back (a short deadline, on purpose)', () => {
  it('a socket that says open but does not answer within 3 s is dropped, and the state says so', async () => {
    socket.connect(); FakeSocket.last.open();
    expect(store.getState().connectionState).toBe('connected');
    await vi.advanceTimersByTimeAsync(10); // the socket opened a moment ago
    socket.proveAliveOrReconnect();
    await vi.advanceTimersByTimeAsync(2_900);
    expect(store.getState().connectionState).toBe('connected');
    await vi.advanceTimersByTimeAsync(200);
    expect(FakeSocket.last.closeCalls).toBe(1);
    expect(store.getState().connectionState).toBe('reconnecting');
  });
});
