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
    await vi.advanceTimersByTimeAsync(30_000); // the ping goes out
    expect(sent.some((m) => m.type === 'ping')).toBe(true);
    await vi.advanceTimersByTimeAsync(5_000); // no pong
    expect(FakeSocket.last.closeCalls).toBe(1);
    expect(FakeSocket.last.readyState).toBe(2); // still closing: onclose has not run
    expect(store.getState().connectionState).not.toBe('connected');
  });
});
