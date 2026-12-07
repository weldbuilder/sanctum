import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { CHUNK_READ_MS, STOP_WAIT_MS, TapGuard, VoiceSession, withMic, type VoiceSessionDeps } from './voiceSession';

// Every test builds its own session and its own list of sent messages: nothing is shared between tests, so a late stop from one test cannot land in another's list.
function make(readChunk?: VoiceSessionDeps['readChunk']) {
  const sent: any[] = [];
  const log = { stopRecorder: 0, releaseMic: 0 };
  const deps: VoiceSessionDeps = {
    send: (m) => { sent.push(m); },
    readChunk: readChunk ?? (async () => 'QUJD'),
    stopRecorder: () => { log.stopRecorder++; },
    releaseMic: () => { log.releaseMic++; },
  };
  const session = new VoiceSession(deps, 'rec-1');
  return { session, sent, log };
}
const blob = {} as Blob;
const types = (sent: any[]) => sent.map((m) => m.type);
const never = () => new Promise<string | null>(() => {});

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('VoiceSession', () => {
  it('sends start, chunks and one stop, every frame carrying the recording id', async () => {
    const { session, sent } = make();
    session.begin();
    session.chunk(blob);
    await vi.advanceTimersByTimeAsync(0);
    session.requestStop();
    session.recorderStopped();
    expect(types(sent)).toEqual(['voice_start', 'voice_audio', 'voice_stop']);
    expect(sent.every((m) => m.recordingId === 'rec-1')).toBe(true);
  });

  it('gives up on a chunk read that hangs after CHUNK_READ_MS, and never sends it, even if it finishes later', async () => {
    let late!: (b64: string) => void;
    const { session, sent } = make(() => new Promise<string | null>((ok) => { late = ok; }));
    session.begin();
    session.chunk(blob);
    await vi.advanceTimersByTimeAsync(CHUNK_READ_MS);
    late('QUJD');
    await vi.advanceTimersByTimeAsync(0);
    expect(types(sent)).toEqual(['voice_start']);
  });

  it('a chunk read that fails is given up on at once, so the stop is not held back', async () => {
    const { session, sent } = make(() => Promise.reject(new Error('reader failed')));
    session.begin();
    session.chunk(blob);
    session.requestStop();
    session.recorderStopped();
    await vi.advanceTimersByTimeAsync(0);
    expect(types(sent)).toEqual(['voice_start', 'voice_stop']);
  });

  it('a hung read never blocks the stop: stop goes out within STOP_WAIT_MS in total', async () => {
    const { session, sent } = make(never);
    session.begin();
    session.chunk(blob);
    session.requestStop();
    session.recorderStopped();
    await vi.advanceTimersByTimeAsync(STOP_WAIT_MS - 1);
    expect(types(sent)).not.toContain('voice_stop');
    await vi.advanceTimersByTimeAsync(1);
    expect(types(sent).filter((t) => t === 'voice_stop')).toHaveLength(1);
  });

  it('waits at most STOP_WAIT_MS in total however many reads are pending', async () => {
    const { session, sent } = make(never);
    session.begin();
    for (let i = 0; i < 10; i++) { session.chunk(blob); await vi.advanceTimersByTimeAsync(100); }
    session.requestStop();
    session.recorderStopped();
    await vi.advanceTimersByTimeAsync(STOP_WAIT_MS);
    expect(types(sent).filter((t) => t === 'voice_stop')).toHaveLength(1);
  });

  it('a stop goes out as soon as the pending reads are done, without waiting out the deadline', async () => {
    let release!: (v: string) => void;
    const { session, sent } = make(() => new Promise((r) => { release = r; }));
    session.begin();
    session.chunk(blob);
    session.requestStop();
    session.recorderStopped();
    expect(types(sent)).toEqual(['voice_start']);
    release('QUJD');
    await vi.advanceTimersByTimeAsync(0);
    expect(types(sent)).toEqual(['voice_start', 'voice_audio', 'voice_stop']);
  });

  it('a late read that finishes after the stop is not sent', async () => {
    let release!: (v: string) => void;
    const { session, sent } = make(() => new Promise((r) => { release = r; }));
    session.begin();
    session.chunk(blob);
    session.requestStop();
    session.recorderStopped();
    await vi.advanceTimersByTimeAsync(STOP_WAIT_MS);
    release('QUJD');
    await vi.advanceTimersByTimeAsync(0);
    expect(types(sent)).toEqual(['voice_start', 'voice_stop']);
  });

  it('sends voice_stop once whatever mix of tap, unmount, error and timeout happens', async () => {
    const { session, sent, log } = make(never);
    session.begin();
    session.chunk(blob);
    session.requestStop(); // tap
    session.requestStop(); // unmount
    session.requestStop(); // recorder error
    session.recorderStopped();
    session.recorderStopped();
    await vi.advanceTimersByTimeAsync(STOP_WAIT_MS * 3);
    session.requestStop();
    expect(types(sent).filter((t) => t === 'voice_stop')).toHaveLength(1);
    expect(log.stopRecorder).toBe(1);
  });

  it('stops even if the recorder never fires its stop event', async () => {
    const { session, sent, log } = make();
    session.begin();
    session.requestStop();
    expect(types(sent)).toEqual(['voice_start']);
    await vi.advanceTimersByTimeAsync(STOP_WAIT_MS);
    expect(types(sent)).toEqual(['voice_start', 'voice_stop']);
    expect(log.releaseMic).toBe(1);
  });

  it('releases the microphone when the recording ends, and sends nothing after a server end', async () => {
    const { session, sent, log } = make();
    session.begin();
    session.serverEndedRecording();
    session.requestStop();
    session.recorderStopped();
    session.chunk(blob);
    await vi.advanceTimersByTimeAsync(STOP_WAIT_MS * 2);
    expect(types(sent)).toEqual(['voice_start']);
    expect(log.releaseMic).toBe(1);
  });

  it('a recorder that throws on stop still ends the recording', async () => {
    const sent: any[] = [];
    let released = 0;
    const session = new VoiceSession({ send: (m) => sent.push(m), readChunk: async () => 'x', stopRecorder: () => { throw new Error('InvalidState'); }, releaseMic: () => { released++; } }, 'r');
    session.begin();
    session.requestStop();
    session.recorderStopped();
    expect(types(sent)).toEqual(['voice_start', 'voice_stop']);
    expect(released).toBe(1);
  });
});

describe('a chunk that arrives after the recording has finished', () => {
  it('is never read or sent: the recorder usually delivers its last chunk after the stop was requested, and it can come after the deadline', async () => {
    const reads: number[] = [];
    const { session, sent } = make(async () => { reads.push(1); return 'QUJD'; });
    session.begin();
    session.requestStop();
    await vi.advanceTimersByTimeAsync(STOP_WAIT_MS); // the deadline passed, voice_stop went out
    expect(types(sent)).toEqual(['voice_start', 'voice_stop']);
    session.chunk(blob); // the recorder's last chunk, late
    await vi.advanceTimersByTimeAsync(0);
    expect(types(sent)).toEqual(['voice_start', 'voice_stop']);
    expect(reads).toEqual([]);
  });
});

describe('a read that finishes after the stop was sent but before it would give up', () => {
  it('is not sent after voice_stop (the last chunk can be read late: it started 1.5 s after the stop was asked for)', async () => {
    let release!: (v: string) => void;
    const { session, sent } = make(() => new Promise((r) => { release = r; }));
    session.begin();
    session.requestStop();
    await vi.advanceTimersByTimeAsync(1500);
    session.chunk(blob); // the recorder's last chunk, after the stop was asked for
    await vi.advanceTimersByTimeAsync(1500); // the 3 s deadline passes: voice_stop goes out
    expect(types(sent)).toEqual(['voice_start', 'voice_stop']);
    release('QUJD'); // its read ends at 3.5 s, before its own 3 s limit (4.5 s)
    await vi.advanceTimersByTimeAsync(0);
    expect(types(sent)).toEqual(['voice_start', 'voice_stop']);
  });
});

describe('TapGuard', () => {
  it('ignores a second tap while the first is under way, and lets the next one in afterwards', async () => {
    const guard = new TapGuard();
    let finish!: () => void;
    let runs = 0;
    const first = guard.run(() => new Promise<void>((r) => { runs++; finish = r; }));
    expect(await guard.run(async () => { runs++; })).toBe(false);
    finish();
    expect(await first).toBe(true);
    expect(runs).toBe(1);
    expect(await guard.run(async () => { runs++; })).toBe(true);
    expect(runs).toBe(2);
  });
  it('is released when the work throws', async () => {
    const guard = new TapGuard();
    await expect(guard.run(async () => { throw new Error('mic refused'); })).rejects.toThrow('mic refused');
    expect(guard.busy).toBe(false);
    expect(await guard.run(() => {})).toBe(true);
  });
  it('is released when the work throws before its first await', async () => {
    const guard = new TapGuard();
    await expect(guard.run(() => { throw new Error('sync'); })).rejects.toThrow('sync');
    expect(guard.busy).toBe(false);
  });
});

describe('withMic', () => {
  const stream = () => { const stops = { n: 0 }; return { stops, s: { getTracks: () => [{ stop: () => { stops.n++; } }, { stop: () => { stops.n++; } }] } }; };
  it('stops every track when the recorder cannot be set up', async () => {
    const { s, stops } = stream();
    await expect(withMic(async () => s, () => { throw new Error('no MediaRecorder'); })).rejects.toThrow();
    expect(stops.n).toBe(2);
  });
  it('stops every track when the screen is gone before the mic opened', async () => {
    const { s, stops } = stream();
    expect(await withMic(async () => s, () => false)).toBe(false);
    expect(stops.n).toBe(2);
  });
  it('leaves the tracks running when setup succeeds', async () => {
    const { s, stops } = stream();
    expect(await withMic(async () => s, () => {})).toBe(true);
    expect(stops.n).toBe(0);
  });
  it('a refused mic leaves nothing to stop and passes the refusal on', async () => {
    await expect(withMic(async () => { throw new DOMException('no', 'NotAllowedError'); }, () => {})).rejects.toThrow();
  });
});
