// The dictation recorder, driven with a fake microphone, a fake MediaRecorder and a fake socket: what it sends, when the microphone goes back,
// and what it says (by reason) when something goes wrong. No browser, no network, no speech call.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const sent: Array<Record<string, unknown>> = [];
vi.mock('./socket', () => ({ send: (m: Record<string, unknown>) => { sent.push(m); } }));

import { PROCESSING_TIMEOUT_MS, processingLost, cancelVoiceRecording, clearTranscription, connectionLostWhileRecording, ownsRecording, serverEndedRecording, startVoiceRecording, stopVoiceRecording } from './voice-recorder';
import { getState, setState } from './store';

class Track { readyState: 'live' | 'ended' = 'live'; stop() { this.readyState = 'ended'; } }
class Stream { tracks = [new Track()]; getAudioTracks() { return this.tracks; } getTracks() { return this.tracks; } get live() { return this.tracks.every((t) => t.readyState === 'live'); } }
const recorders: FakeRecorder[] = [];
class FakeRecorder {
  state: 'inactive' | 'recording' = 'inactive';
  mimeType = 'audio/webm';
  private on: Record<string, Array<(e?: unknown) => void>> = {};
  constructor(public stream: Stream) { recorders.push(this); }
  static isTypeSupported() { return true; }
  addEventListener(name: string, fn: (e?: unknown) => void) { (this.on[name] ??= []).push(fn); }
  start() { this.state = 'recording'; }
  stop() { if (this.state === 'inactive') return; this.state = 'inactive'; queueMicrotask(() => this.fire('stop')); }
  fire(name: string, e?: unknown) { for (const f of this.on[name] ?? []) f(e); }
  chunk(bytes = 4) { this.fire('dataavailable', { data: { size: bytes, arrayBuffer: async () => new ArrayBuffer(bytes) } }); }
}
let streams: Stream[] = [];
let askMic: () => Promise<Stream>;
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); };
const framesOf = (type: string) => sent.filter((m) => m.type === type);

beforeEach(() => {
  sent.length = 0; recorders.length = 0; streams = [];
  askMic = async () => { const s = new Stream(); streams.push(s); return s; };
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: () => askMic() } });
  vi.stubGlobal('MediaRecorder', class extends FakeRecorder {});
  vi.stubGlobal('window', { setTimeout, clearTimeout });
  setState({ connectionState: 'connected', transcription: { status: 'idle' } });
});
afterEach(() => { cancelVoiceRecording(); vi.unstubAllGlobals(); });

describe('recording', () => {
  it('opens a dictation recording with an id, sends its audio under that id, and ends with voice_stop', async () => {
    const id = await startVoiceRecording();
    expect(id).not.toBe('');
    expect(sent[0]).toMatchObject({ type: 'voice_start', mode: 'dictation', recordingId: id });
    recorders[0].chunk();
    await flush();
    stopVoiceRecording();
    await flush();
    expect(framesOf('voice_audio').map((m) => m.recordingId)).toEqual([id]);
    expect(framesOf('voice_stop')).toEqual([{ type: 'voice_stop', recordingId: id }]);
    expect(framesOf('voice_cancel')).toEqual([]);
    expect(getState().transcription.status).toBe('processing');
    expect(streams[0].live).toBe(false); // the microphone is handed back after the stop
  });
});

describe('the mic lets go: cancel', () => {
  it('ends the tracks at once, tells the server to discard, sends no stop and no more audio, and leaves the box empty', async () => {
    const id = await startVoiceRecording();
    recorders[0].chunk();
    cancelVoiceRecording();
    expect(streams[0].live).toBe(false); // synchronously: not when the last chunk has been read
    expect(framesOf('voice_cancel')).toEqual([{ type: 'voice_cancel', recordingId: id }]);
    recorders[0].chunk(); // a chunk that was already on its way
    await flush();
    expect(framesOf('voice_stop')).toEqual([]);
    expect(framesOf('voice_audio').length).toBeLessThanOrEqual(1);
    expect(framesOf('voice_cancel').length).toBe(1);
    expect(getState().transcription).toEqual({ status: 'idle' });
    expect(ownsRecording(id)).toBe(false); // a late notice for it is not shown
  });

  it('leaving while the permission prompt is up: the microphone that arrives afterwards is handed straight back and nothing starts', async () => {
    let allow!: (s: Stream) => void;
    askMic = () => new Promise<Stream>((r) => { allow = r; });
    const starting = startVoiceRecording();
    await flush();
    cancelVoiceRecording();
    const late = new Stream(); streams.push(late);
    allow(late);
    expect(await starting).toBe('');
    expect(late.live).toBe(false);
    expect(framesOf('voice_start')).toEqual([]);
    expect(recorders.length).toBe(0);
  });

  it('a late event of a cancelled recording cannot act for the next one', async () => {
    const first = await startVoiceRecording();
    cancelVoiceRecording();
    const second = await startVoiceRecording();
    expect(second).not.toBe(first);
    await flush(); // the first recorder's stop event arrives now
    expect(framesOf('voice_stop')).toEqual([]);
    expect(framesOf('voice_cancel').filter((m) => m.recordingId === second)).toEqual([]);
    expect(streams[1].live).toBe(true);
  });
});

describe('leaving while the words are being turned into text', () => {
  it('sends the cancel for that recording (so the server stops the transcription), drops the late words, and goes idle', async () => {
    const id = await startVoiceRecording();
    stopVoiceRecording();
    await flush();
    expect(getState().transcription.status).toBe('processing');
    expect(framesOf('voice_stop')).toEqual([{ type: 'voice_stop', recordingId: id }]);
    cancelVoiceRecording();
    expect(framesOf('voice_cancel')).toEqual([{ type: 'voice_cancel', recordingId: id }]);
    expect(getState().transcription).toEqual({ status: 'idle' });
    expect(ownsRecording(id)).toBe(false); // the words that arrive later are not shown
  });
});

describe('a tap while the microphone is still being asked for', () => {
  it('cancels the start: the mic that arrives is handed back, nothing is sent, and the state is idle', async () => {
    let allow!: (s: Stream) => void;
    askMic = () => new Promise<Stream>((r) => { allow = r; });
    const starting = startVoiceRecording();
    await flush();
    expect(getState().transcription.status).toBe('recording');
    stopVoiceRecording();
    expect(getState().transcription).toEqual({ status: 'idle' });
    const late = new Stream(); streams.push(late);
    allow(late);
    expect(await starting).toBe('');
    expect(late.live).toBe(false);
    expect(framesOf('voice_start')).toEqual([]);
  });
});

describe('the words that never come back', () => {
  const stopped = async (fake = false) => { const id = await startVoiceRecording(); stopVoiceRecording(); if (fake) await vi.advanceTimersByTimeAsync(10); else await flush(); expect(getState().transcription.status).toBe('processing'); return id; };
  it('processingLost lets go of everything, says the words were lost, drops a late answer, and the next tap records', async () => {
    const id = await stopped();
    processingLost();
    expect(streams[0].live).toBe(false);
    expect(getState().transcription).toMatchObject({ status: 'error', reason: 'words_lost' });
    expect(ownsRecording(id)).toBe(false);
    const next = await startVoiceRecording();
    expect(next).not.toBe('');
    expect(streams[1].live).toBe(true);
  });
  it('lets the microphone go at once even when the recorder has not finished stopping (the last chunks still being sent)', async () => {
    await startVoiceRecording();
    stopVoiceRecording(); // the stop event has not fired yet: the tracks are still live
    expect(streams[0].live).toBe(true);
    processingLost();
    expect(streams[0].live).toBe(false);
    await flush();
    expect(framesOf('voice_stop')).toEqual([]); // and no stop goes out for it afterwards
  });
  it('is nothing when nothing is being turned into text', async () => {
    await startVoiceRecording();
    processingLost();
    expect(getState().transcription.status).toBe('recording');
    expect(streams[0].live).toBe(true);
  });
  it('a wait with no end is given one: after a little longer than the server\'s own limit the words are given up on', async () => {
    vi.useFakeTimers();
    try {
      await stopped(true);
      await vi.advanceTimersByTimeAsync(PROCESSING_TIMEOUT_MS - 1_000);
      expect(getState().transcription.status).toBe('processing');
      await vi.advanceTimersByTimeAsync(2_000);
      expect(getState().transcription).toMatchObject({ status: 'error', reason: 'words_lost' });
      expect(PROCESSING_TIMEOUT_MS).toBeGreaterThan(300_000);
    } finally { vi.useRealTimers(); }
  });
  it('the timer of a recording that got its answer does not touch the next one', async () => {
    vi.useFakeTimers();
    try {
      await stopped(true);
      clearTranscription(); // the words came (or the person left)
      await startVoiceRecording();
      await vi.advanceTimersByTimeAsync(PROCESSING_TIMEOUT_MS + 5_000);
      expect(getState().transcription.status).toBe('recording');
    } finally { vi.useRealTimers(); }
  });
});

describe('the server ends a recording', () => {
  it.each(['idle', 'too_long', 'busy', 'lost', 'too_fast', 'server_busy'] as const)('%s: the recorder stops, the mic is released, nothing more is sent, and the reason is kept for the sentence', async (reason) => {
    const id = await startVoiceRecording();
    serverEndedRecording(id, reason);
    await flush();
    expect(streams[0].live).toBe(false);
    expect(framesOf('voice_stop')).toEqual([]);
    expect(framesOf('voice_cancel')).toEqual([]);
    expect(getState().transcription).toMatchObject({ status: 'error', reason });
  });
  it('a notice for some other recording changes nothing', async () => {
    await startVoiceRecording();
    serverEndedRecording('someone-else', 'idle');
    expect(getState().transcription.status).toBe('recording');
    expect(streams[0].live).toBe(true);
  });
});

describe('when it cannot start', () => {
  it('offline: the mic does not open, the reason is offline, and a tap once the line is back records', async () => {
    setState({ connectionState: 'reconnecting' });
    expect(await startVoiceRecording()).toBe('');
    expect(streams.length).toBe(0);
    expect(getState().transcription).toMatchObject({ status: 'error', reason: 'offline' });
    setState({ connectionState: 'connected' });
    expect(await startVoiceRecording()).not.toBe('');
    expect(streams.length).toBe(1);
  });
  it('a blocked mic and a missing mic are told apart by reason', async () => {
    askMic = async () => { throw Object.assign(new Error('x'), { name: 'NotAllowedError' }); };
    await expect(startVoiceRecording()).rejects.toBeTruthy();
    expect(getState().transcription.reason).toBe('mic_blocked');
    askMic = async () => { throw Object.assign(new Error('x'), { name: 'NotFoundError' }); };
    await expect(startVoiceRecording()).rejects.toBeTruthy();
    expect(getState().transcription.reason).toBe('no_mic');
  });
  it('a connection that drops mid-recording lets the mic go and says the connection dropped, not that nothing was recorded', async () => {
    await startVoiceRecording();
    connectionLostWhileRecording();
    await flush();
    expect(streams[0].live).toBe(false);
    expect(getState().transcription).toMatchObject({ status: 'error', reason: 'connection' });
    expect(framesOf('voice_stop')).toEqual([]);
  });
  it('a recorder that will not be built, or will not start, hands the microphone straight back and says so', async () => {
    vi.stubGlobal('MediaRecorder', Object.assign(class { constructor() { throw new Error('no recorder'); } }, { isTypeSupported: () => true }));
    await expect(startVoiceRecording()).rejects.toBeTruthy();
    expect(streams[0].live).toBe(false);
    expect(getState().transcription).toMatchObject({ status: 'error', reason: 'start_failed' });
    vi.stubGlobal('MediaRecorder', class extends FakeRecorder { start() { throw new Error('cannot start'); } });
    await expect(startVoiceRecording()).rejects.toBeTruthy();
    expect(streams[1].live).toBe(false);
    expect(getState().transcription).toMatchObject({ status: 'error', reason: 'start_failed' });
    expect(framesOf('voice_start')).toEqual([]);
    setState({ transcription: { status: 'idle' } });
    vi.stubGlobal('MediaRecorder', class extends FakeRecorder {});
    expect(await startVoiceRecording()).not.toBe(''); // and the next tap records
  });
  it('a recorder error throws the recording away, sends no stop, and the microphone goes back when the recorder has stopped', async () => {
    const id = await startVoiceRecording();
    recorders[0].fire('error');
    expect(getState().transcription).toMatchObject({ status: 'error', reason: 'start_failed' });
    expect(framesOf('voice_cancel')).toEqual([{ type: 'voice_cancel', recordingId: id }]);
    recorders[0].stop(); // a browser follows an error with a stop
    await flush();
    expect(streams[0].live).toBe(false);
    expect(framesOf('voice_stop')).toEqual([]);
    expect(framesOf('voice_cancel').length).toBe(1);
  });
  it('clearing the notice returns to idle', async () => {
    setState({ connectionState: 'disconnected' });
    await startVoiceRecording();
    clearTranscription();
    expect(getState().transcription).toEqual({ status: 'idle' });
  });
});
