import { describe, it, expect, vi, afterEach } from 'vitest';
import { EventEmitter } from 'node:events';
import { voiceModeOf, VOICE_REFUSED_FRAMES_TOLERATED, MAX_TRANSCRIPTIONS_IN_FLIGHT, PROCESS_AUDIO_BUDGET_BYTES, VoiceLedger, bindVoiceRecording, SOCKET_AUDIO_BUDGET_BYTES, MAX_RECORDING_BYTES, MAX_RECORDING_CHUNKS, VOICE_FRAMES_PER_MIN, VOICE_IDLE_MS, VOICE_MAX_MS, VoiceRecording, namesOpenRecording, validRecordingId } from './voice-recording.js';

const chunk = (n: number) => Buffer.alloc(n, 1);
// Each recording gets its own process ledger, so a job a test leaves running does not count against the next test.
const newRec = (cb?: ConstructorParameters<typeof VoiceRecording>[0], ledger = new VoiceLedger()) => new VoiceRecording(cb, ledger);

describe('recording ids', () => {
  it('accepts short plain ids and refuses everything else', () => {
    for (const ok of ['a', 'rec-1', 'A_b-9', 'x'.repeat(64)]) expect(validRecordingId(ok), ok).toBe(true);
    for (const bad of ['', ' ', 'a b', 'x'.repeat(65), 'a/b', '<b>', 'é', 7, null, {}, ['a']]) expect(validRecordingId(bad), String(bad)).toBe(false);
  });
  it('a frame without an id names the open recording; one with an id must match and be well formed', () => {
    expect(namesOpenRecording('r1', undefined)).toBe(true);
    expect(namesOpenRecording(undefined, undefined)).toBe(true);
    expect(namesOpenRecording('r1', 'r1')).toBe(true);
    expect(namesOpenRecording('r1', 'r2')).toBe(false);
    expect(namesOpenRecording(undefined, 'r1')).toBe(false);
    expect(namesOpenRecording('r1', 'bad id')).toBe(false);
    expect(namesOpenRecording('r1', null)).toBe(false);
  });
});

describe('VoiceRecording ids', () => {
  it('refuses to start on a malformed id and leaves nothing open', () => {
    const r = newRec();
    expect(r.start('has space')).toBe(false);
    expect(r.open).toBe(false);
    r.audio(undefined, chunk(10));
    expect(r.chunks).toHaveLength(0);
  });
  it('a late chunk or stop from an abandoned recording cannot land in the next one', () => {
    const r = newRec();
    r.start('first');
    r.audio('first', chunk(10));
    r.start('second');
    r.audio('first', chunk(99)); // late chunk of the abandoned recording
    expect(r.chunks).toHaveLength(0);
    expect(r.stop('first')).toBeNull(); // late stop of the abandoned recording
    expect(r.open).toBe(true);
    r.audio('second', chunk(5));
    const got = r.stop('second');
    expect(got?.map((b) => b.length)).toEqual([5]);
    expect(r.open).toBe(false);
  });
  it('a chunk or stop with a malformed id is ignored', () => {
    const r = newRec();
    r.start('ok');
    r.audio('no good', chunk(10));
    expect(r.stop('no good')).toBeNull();
    expect(r.chunks).toHaveLength(0);
    expect(r.open).toBe(true);
  });
  it('frames without ids still work, and frames when nothing is open are ignored', () => {
    const r = newRec();
    r.audio(undefined, chunk(3));
    expect(r.chunks).toHaveLength(0);
    r.start(undefined);
    r.audio(undefined, chunk(3));
    expect(r.stop(undefined)?.length).toBe(1);
    expect(r.stop(undefined)).toBeNull();
  });
});

describe('idle recordings', () => {
  const setup = () => {
    vi.useFakeTimers();
    const ended: string[] = [];
    const r = newRec((why) => ended.push(why));
    return { r, ended };
  };
  afterEach(() => { vi.useRealTimers(); });

  it('drops a recording that gets no chunk for 60 s, frees its audio and says why', () => {
    const { r, ended } = setup();
    r.start('a');
    r.audio('a', chunk(1000));
    vi.advanceTimersByTime(VOICE_IDLE_MS - 1);
    expect(ended).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(ended).toEqual(['idle']);
    expect(r.open).toBe(false);
    expect(r.chunks).toHaveLength(0);
    expect(r.stop('a')).toBeNull();
  });
  it('a chunk restarts the clock', () => {
    const { r, ended } = setup();
    r.start('a');
    for (let i = 0; i < 5; i++) { vi.advanceTimersByTime(VOICE_IDLE_MS - 1000); r.audio('a', chunk(10)); }
    expect(ended).toEqual([]);
    expect(r.open).toBe(true);
  });
  it('a recording that never gets a first chunk is dropped too', () => {
    const { r, ended } = setup();
    r.start('a');
    vi.advanceTimersByTime(VOICE_IDLE_MS);
    expect(ended).toEqual(['idle']);
  });
  it('a stop cancels the clock, so nothing is announced afterwards', () => {
    const { r, ended } = setup();
    r.start('a');
    r.audio('a', chunk(10));
    r.stop('a');
    vi.advanceTimersByTime(VOICE_IDLE_MS * 2);
    expect(ended).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('a restart replaces the old clock rather than adding one', () => {
    const { r } = setup();
    r.start('a');
    r.start('b');
    expect(vi.getTimerCount()).toBe(1);
  });
});

describe('recording size limits', () => {
  it('ends a recording that would pass MAX_RECORDING_BYTES, drops its audio and says too_long', () => {
    const ended: string[] = [];
    const r = newRec((why) => ended.push(why));
    r.start('a');
    const big = chunk(400_000);
    let held = 0;
    for (let i = 0; i < 1000 && r.open; i++) { r.audio('a', big); held = Math.max(held, r.bytes); }
    expect(ended).toEqual(['too_long']);
    expect(held).toBeLessThanOrEqual(MAX_RECORDING_BYTES);
    expect(r.open).toBe(false);
    expect(r.bytes).toBe(0);
    expect(r.chunks).toHaveLength(0);
    expect(r.stop('a')).toBeNull(); // nothing is transcribed or posted
    r.audio('a', big); // late chunks after the end hold nothing
    expect(r.bytes).toBe(0);
  });
  it('takes exactly MAX_RECORDING_BYTES, and refuses one byte more', () => {
    const ended: string[] = [];
    const r = newRec((why) => ended.push(why));
    r.start('a');
    r.audio('a', chunk(MAX_RECORDING_BYTES));
    expect(ended).toEqual([]);
    expect(r.bytes).toBe(MAX_RECORDING_BYTES);
    r.audio('a', chunk(1));
    expect(ended).toEqual(['too_long']);
  });
  it('ends a recording at MAX_RECORDING_CHUNKS however small the chunks are', () => {
    const ended: string[] = [];
    const r = newRec((why) => ended.push(why));
    r.start('a');
    let most = 0;
    for (let i = 0; i < 100_000 && r.open; i++) { r.audio('a', chunk(1)); most = Math.max(most, r.chunks.length); }
    expect(most).toBe(MAX_RECORDING_CHUNKS);
    expect(ended).toEqual(['too_long']);
    expect(r.chunks).toHaveLength(0);
  });
  it('a restart resets the count of bytes', () => {
    const r = newRec();
    r.start('a');
    r.audio('a', chunk(MAX_RECORDING_BYTES - 5));
    r.start('b');
    expect(r.bytes).toBe(0);
    r.audio('b', chunk(MAX_RECORDING_BYTES - 5));
    expect(r.open).toBe(true);
  });
});

describe('recording length', () => {
  afterEach(() => { vi.useRealTimers(); });
  it('ends a recording that is still sending after VOICE_MAX_MS, checked when the chunk arrives', () => {
    vi.useFakeTimers();
    const ended: string[] = [];
    const r = newRec((why) => ended.push(why));
    r.start('a');
    // A steady 250 ms chunk stream keeps the idle clock happy; only the length limit can end this.
    for (let t = 0; t < VOICE_MAX_MS; t += 250) { vi.advanceTimersByTime(250); r.audio('a', chunk(100)); }
    expect(ended).toEqual([]);
    vi.advanceTimersByTime(1000);
    r.audio('a', chunk(100));
    expect(ended).toEqual(['too_long']);
    expect(r.open).toBe(false);
    expect(r.chunks).toHaveLength(0);
    expect(r.bytes).toBe(0);
  });
  it('a recording of 45 s at realistic chunk sizes passes untouched', () => {
    vi.useFakeTimers();
    const ended: string[] = [];
    const r = newRec((why) => ended.push(why));
    r.start('a');
    let sent = 0;
    for (let t = 0; t < 45_000; t += 250) { vi.advanceTimersByTime(250); const n = 4_000 + (t % 9) * 4_000; r.audio('a', chunk(n)); sent += n; }
    expect(ended).toEqual([]);
    const got = r.stop('a')!;
    expect(got.reduce((a, b) => a + b.length, 0)).toBe(sent);
    expect(got).toHaveLength(180);
  });
});

describe('the per-socket voice frame allowance', () => {
  afterEach(() => { vi.useRealTimers(); });
  // What ws.ts does for every voice frame: count it against the allowance first, then hand it to the recording.
  const feed = (r: VoiceRecording, frame: () => void) => { if (r.allowFrame()) frame(); };

  it('a flood of 100,000 audio frames never holds more than the allowance, whatever the frame size', () => {
    const r = newRec();
    r.start('a');
    let most = 0;
    for (let i = 0; i < 100_000; i++) { feed(r, () => r.audio('a', chunk(20_000))); most = Math.max(most, r.bytes); }
    expect(most).toBeLessThanOrEqual(VOICE_FRAMES_PER_MIN * 20_000);
    expect(r.chunks.length).toBeLessThanOrEqual(VOICE_FRAMES_PER_MIN);
  });
  it('a flood of 100,000 empty frames stores nothing and is still counted', () => {
    const r = newRec();
    r.start('a');
    let passed = 0;
    for (let i = 0; i < 100_000; i++) { if (r.allowFrame()) { passed++; r.audio('a', Buffer.alloc(0)); } }
    expect(r.chunks).toHaveLength(0);
    expect(r.bytes).toBe(0);
    expect(passed).toBe(VOICE_FRAMES_PER_MIN);
  });
  it('empty frames do not keep an idle recording alive', () => {
    vi.useFakeTimers();
    const ended: string[] = [];
    const r = newRec((why) => ended.push(why));
    r.start('a');
    for (let t = 0; t < VOICE_IDLE_MS; t += 1000) { vi.advanceTimersByTime(1000); r.audio('a', Buffer.alloc(0)); }
    expect(ended).toEqual(['idle']);
  });
  it('starting over does not give the allowance back', () => {
    const r = newRec();
    let held = 0;
    let passed = 0;
    for (let i = 0; i < 100_000; i++) {
      if (r.allowFrame()) { passed++; r.start(`r${i % 5}`); }
      if (r.allowFrame()) { passed++; r.audio(`r${i % 5}`, chunk(1000)); }
      held = Math.max(held, r.bytes);
    }
    expect(passed).toBe(VOICE_FRAMES_PER_MIN);
    expect(held).toBeLessThanOrEqual(VOICE_FRAMES_PER_MIN * 1000);
  });
  it('the allowance comes back with the next minute', () => {
    vi.useFakeTimers();
    const r = newRec();
    for (let i = 0; i < VOICE_FRAMES_PER_MIN; i++) expect(r.allowFrame()).toBe(true);
    expect(r.allowFrame()).toBe(false);
    vi.advanceTimersByTime(60_000);
    expect(r.allowFrame()).toBe(true);
  });
  it('a normal 45 s recording (4 chunks a second) uses well under the allowance', () => {
    vi.useFakeTimers();
    const r = newRec();
    r.allowFrame(); r.start('a');
    for (let t = 0; t < 45_000; t += 250) { vi.advanceTimersByTime(250); expect(r.allowFrame()).toBe(true); r.audio('a', chunk(8000)); }
    expect(r.allowFrame()).toBe(true); // the stop
    expect(r.stop('a')).toHaveLength(180);
  });
});

describe('a socket and its recording', () => {
  afterEach(() => { vi.useRealTimers(); });
  const socket = () => {
    const ee = new EventEmitter();
    const sent: any[] = [];
    const ws = Object.assign(ee, { OPEN: 1, readyState: 1, send: (d: string) => { sent.push(JSON.parse(d)); } });
    return { ws, sent };
  };

  it('tells the client by machine-readable reason when the server ends the recording', () => {
    vi.useFakeTimers();
    const { ws, sent } = socket();
    const r = bindVoiceRecording(ws as any);
    r.start('a');
    vi.advanceTimersByTime(VOICE_IDLE_MS);
    expect(sent).toEqual([{ type: 'transcription_status', status: 'error', error: 'Recording ended', reason: 'idle', recordingId: 'a' }]);
  });
  it('frees the audio and the timer when the socket closes, and says nothing to a closed socket', () => {
    vi.useFakeTimers();
    const { ws, sent } = socket();
    const r = bindVoiceRecording(ws as any);
    r.start('a');
    r.audio('a', chunk(5000));
    ws.readyState = 3;
    ws.emit('close');
    expect(r.chunks).toHaveLength(0);
    expect(r.bytes).toBe(0);
    expect(r.open).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(VOICE_IDLE_MS * 2);
    expect(sent).toEqual([]);
  });
  it('frees the same on a socket error', () => {
    vi.useFakeTimers();
    const { ws } = socket();
    const r = bindVoiceRecording(ws as any);
    r.start('a');
    r.audio('a', chunk(5000));
    ws.emit('error');
    expect(r.chunks).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('a socket that closes while a recording is idle-pending leaves no timer behind', () => {
    vi.useFakeTimers();
    const { ws } = socket();
    bindVoiceRecording(ws as any).start('a');
    expect(vi.getTimerCount()).toBe(1);
    ws.emit('close');
    expect(vi.getTimerCount()).toBe(0);
  });
});


describe('a socket holds a bounded amount of audio, whatever the recordings do', () => {
  afterEach(() => { vi.useRealTimers(); });
  const make = () => {
    const ended: [string, string | undefined][] = [];
    const r = newRec((why, id) => ended.push([why, id]));
    return { r, ended };
  };
  /** A finished recording of `bytes`, handed to the transcription queue; resolves its job when `done()` is called. */
  const finish = (r: VoiceRecording, id: string, bytes: number) => {
    r.start(id);
    r.audio(id, chunk(bytes));
    const chunks = r.stop(id);
    if (!chunks) return null;
    let done!: () => void;
    let started = false;
    r.inTurn(bytes, () => new Promise<void>((ok) => { started = true; done = ok; }));
    return { done: () => done(), started: () => started };
  };

  it('runs one transcription at a time, a second finished recording waits its turn and loses nothing', async () => {
    const { r, ended } = make();
    const one = finish(r, 'one', 1000)!;
    const two = finish(r, 'two', 2000)!;
    expect(one.started()).toBe(true);
    expect(two.started()).toBe(false);
    expect(r.pendingBytes).toBe(3000);
    one.done();
    await Promise.resolve(); await Promise.resolve();
    expect(two.started()).toBe(true);
    expect(r.pendingBytes).toBe(2000);
    two.done();
    await Promise.resolve(); await Promise.resolve();
    expect(r.pendingBytes).toBe(0);
    expect(ended).toEqual([]);
  });
  it('a third finished recording is refused with busy while one runs and one waits, and its audio is dropped', () => {
    const { r, ended } = make();
    finish(r, 'one', 1000);
    finish(r, 'two', 1000);
    r.start('three');
    r.audio('three', chunk(500));
    expect(r.stop('three')).toBeNull();
    expect(ended).toEqual([['busy', 'three']]);
    expect(r.open).toBe(false);
    expect(r.bytes).toBe(0);
    expect(r.pendingBytes).toBe(2000);
  });
  it('an empty stop is not refused when the queue is full (it holds no audio)', () => {
    const { r, ended } = make();
    finish(r, 'one', 1000);
    finish(r, 'two', 1000);
    r.start('three');
    expect(r.stop('three')).toEqual([]);
    expect(ended).toEqual([]);
  });
  it('held bytes (open plus waiting plus in transcription) never pass SOCKET_AUDIO_BUDGET_BYTES, the verifier attack', () => {
    const { r, ended } = make();
    let most = 0;
    const note = () => { most = Math.max(most, r.bytes + r.pendingBytes); };
    for (let k = 0; k < 100; k++) {
      const id = `r${k}`;
      r.start(id); note();
      for (let i = 0; i < 62 && r.open; i++) { r.audio(id, chunk(380_000)); note(); }
      const chunks = r.stop(id);
      if (chunks) { r.inTurn(chunks.reduce((n, c) => n + c.length, 0), () => new Promise<void>(() => {})); note(); }
    }
    expect(most).toBeLessThanOrEqual(SOCKET_AUDIO_BUDGET_BYTES);
    expect(ended.length).toBeGreaterThan(0);
  });
  it('a recording started while another is being transcribed is ended busy when earlier audio leaves no room, too_long when it is too big alone', () => {
    const a = make();
    for (const id of ['x1', 'x2']) { a.r.start(id); a.r.audio(id, chunk(MAX_RECORDING_BYTES)); a.r.stop(id); a.r.inTurn(MAX_RECORDING_BYTES, () => new Promise<void>(() => {})); }
    a.r.start('y');
    a.r.audio('y', chunk(1));
    expect(a.ended).toEqual([['busy', 'y']]);
    const b = make();
    b.r.start('z'); b.r.audio('z', chunk(MAX_RECORDING_BYTES)); b.r.audio('z', chunk(1));
    expect(b.ended).toEqual([['too_long', 'z']]);
  });
  it('two quick dictations back to back with a 5 s transcription lose nothing and are told nothing', async () => {
    vi.useFakeTimers();
    const { r, ended } = make();
    const texts: number[] = [];
    const dictate = (id: string, n: number) => {
      r.start(id);
      for (let i = 0; i < 20; i++) r.audio(id, chunk(n));
      const chunks = r.stop(id)!;
      const total = chunks.reduce((a, c) => a + c.length, 0);
      r.inTurn(total, async () => { await new Promise((ok) => setTimeout(ok, 5000)); texts.push(total); });
    };
    dictate('first', 8000);
    await vi.advanceTimersByTimeAsync(1000);
    dictate('second', 6000);
    await vi.advanceTimersByTimeAsync(11_000);
    expect(texts).toEqual([160_000, 120_000]);
    expect(ended).toEqual([]);
    expect(r.pendingBytes).toBe(0);
  });
  it('a continuation runs after the slot is free, so a long agent turn does not hold the next transcription', async () => {
    const { r } = make();
    let release!: () => void;
    const log: string[] = [];
    r.start('a'); r.audio('a', chunk(10)); r.inTurn(r.stop('a')!.length && 10, async () => { log.push('a-job'); return () => new Promise<void>((ok) => { log.push('a-after'); release = ok; }); });
    r.start('b'); r.audio('b', chunk(10)); r.inTurn(10, async () => { log.push('b-job'); });
    await new Promise((ok) => setTimeout(ok, 0));
    expect(log).toEqual(['a-job', 'b-job', 'a-after']);
    release();
  });
  it('closing the socket drops a recording that is waiting for its turn and frees its bytes', async () => {
    const { r } = make();
    finish(r, 'one', 1000);
    const two = finish(r, 'two', 1000)!;
    r.dispose();
    expect(r.pendingBytes).toBe(1000); // the one already running cannot be taken back
    expect(two.started()).toBe(false);
  });
});

describe('the frame allowance is a sliding window', () => {
  afterEach(() => { vi.useRealTimers(); });
  it('no 60 s span ever passes more than VOICE_FRAMES_PER_MIN frames, even across the old window edge', () => {
    vi.useFakeTimers();
    const r = newRec();
    const passed: number[] = [];
    // A burst just before the old fixed window would have rolled over, then another just after.
    vi.setSystemTime(0);
    for (let t = 0; t < 120_000; t += 20) {
      vi.setSystemTime(t);
      for (let k = 0; k < 20; k++) if (r.allowFrame()) passed.push(t);
    }
    expect(passed.length).toBeGreaterThan(VOICE_FRAMES_PER_MIN);
    for (let i = 0; i + VOICE_FRAMES_PER_MIN < passed.length; i++) {
      expect(passed[i + VOICE_FRAMES_PER_MIN] - passed[i]).toBeGreaterThanOrEqual(60_000);
    }
  });
  it('a burst of 600 at the end of one minute and 600 at the start of the next is refused the second half', () => {
    vi.useFakeTimers();
    const r = newRec();
    vi.setSystemTime(58_000);
    for (let i = 0; i < 600; i++) expect(r.allowFrame()).toBe(true);
    vi.setSystemTime(61_000);
    expect(r.allowFrame()).toBe(false);
    vi.setSystemTime(118_001);
    expect(r.allowFrame()).toBe(true);
  });
});

describe('frames for a recording this socket never had', () => {
  const make = () => {
    const ended: [string, string | undefined][] = [];
    const r = newRec((why, id) => ended.push([why, id]));
    return { r, ended };
  };
  it('a stop for an unknown id is answered once, with reason lost and that id', () => {
    const { r, ended } = make();
    expect(r.stop('gone')).toBeNull();
    expect(r.stop('gone')).toBeNull();
    r.audio('gone', chunk(5));
    expect(ended).toEqual([['lost', 'gone']]);
    r.stop('other');
    expect(ended).toHaveLength(2);
  });
  it('is silent for a recording the server itself ended, replaced or finished', () => {
    const { r, ended } = make();
    r.start('big'); r.audio('big', chunk(MAX_RECORDING_BYTES)); r.audio('big', chunk(1));
    expect(ended).toEqual([['too_long', 'big']]);
    expect(r.stop('big')).toBeNull(); // the client's own stop after the server ended it
    r.audio('big', chunk(1));
    r.start('a'); r.start('b');
    r.stop('a'); r.audio('a', chunk(1)); // late frames of a replaced recording
    r.audio('b', chunk(1));
    r.stop('b');
    r.stop('b'); // a repeat
    expect(ended).toEqual([['too_long', 'big']]);
  });
  it('is silent for a malformed id or none', () => {
    const { r, ended } = make();
    r.stop('bad id'); r.stop(undefined); r.audio(7, chunk(1)); r.stop(null);
    expect(ended).toEqual([]);
  });
  it('remembers only the most recent ids it answered, so the list stays small', () => {
    const { r, ended } = make();
    for (let i = 0; i < 1000; i++) r.stop(`u${i}`);
    expect(ended).toHaveLength(1000);
    expect((r as any).lostSent.length).toBeLessThanOrEqual(32);
    expect((r as any).known.length).toBeLessThanOrEqual(32);
  });
});

describe('a start with a malformed id', () => {
  it('leaves the recording that is open exactly as it was (decided: nothing changes, nothing is ended)', () => {
    const r = newRec();
    r.start('keep');
    r.audio('keep', chunk(10));
    expect(r.start('bad id')).toBe(false);
    expect(r.open).toBe(true);
    expect(r.id).toBe('keep');
    expect(r.bytes).toBe(10);
  });
});

describe('a socket that is no longer open', () => {
  afterEach(() => { vi.useRealTimers(); });
  it('hears nothing when the idle timer fires after the connection stopped being open', () => {
    vi.useFakeTimers();
    const ee = new EventEmitter();
    const sent: string[] = [];
    const ws = Object.assign(ee, { OPEN: 1, readyState: 1, send: (d: string) => { sent.push(d); } });
    const r = bindVoiceRecording(ws as any);
    r.start('a');
    ws.readyState = 2; // closing: the close event has not come yet
    vi.advanceTimersByTime(VOICE_IDLE_MS);
    expect(sent).toEqual([]);
    expect(r.open).toBe(false);
  });
});

describe('the whole process holds a bounded amount for transcription, closed sockets included', () => {
  const sock = (ledger: VoiceLedger) => {
    const ended: [string, string | undefined][] = [];
    const r = newRec((why, id) => ended.push([why, id]), ledger);
    return { r, ended };
  };
  const finishOn = (r: VoiceRecording, id: string, bytes: number) => {
    r.start(id);
    r.audio(id, chunk(bytes));
    const got = r.stop(id);
    if (!got) return false;
    r.inTurn(bytes, () => new Promise<void>(() => {}));
    return true;
  };

  it('at most MAX_TRANSCRIPTIONS_IN_FLIGHT run at once across sockets, the next is refused busy and its audio dropped', () => {
    const ledger = new VoiceLedger();
    const socks = Array.from({ length: 6 }, () => sock(ledger));
    const ok = socks.map((s, i) => finishOn(s.r, `r${i}`, 1000));
    expect(ok.filter(Boolean)).toHaveLength(MAX_TRANSCRIPTIONS_IN_FLIGHT);
    expect(ledger.running).toBe(MAX_TRANSCRIPTIONS_IN_FLIGHT);
    expect(socks[3].ended).toEqual([['server_busy', 'r3']]);
    expect(socks[3].r.bytes).toBe(0);
  });
  it('held audio never passes PROCESS_AUDIO_BUDGET_BYTES, however many sockets reconnect and record', () => {
    const ledger = new VoiceLedger();
    let most = 0;
    for (let k = 0; k < 40; k++) {
      const { r } = sock(ledger); // a fresh connection each time, as a reconnect loop makes
      finishOn(r, `c${k}`, 23_500_000);
      r.dispose(); // the socket closes with its transcription still running
      most = Math.max(most, ledger.held);
    }
    expect(most).toBeLessThanOrEqual(PROCESS_AUDIO_BUDGET_BYTES);
    expect(ledger.running).toBe(MAX_TRANSCRIPTIONS_IN_FLIGHT); // the orphans are still counted
  });
  it('a closed socket\'s transcription stays counted until it ends, then its audio is released', async () => {
    const ledger = new VoiceLedger();
    const { r } = sock(ledger);
    r.start('a'); r.audio('a', chunk(5000));
    r.stop('a');
    let finish!: () => void;
    r.inTurn(5000, () => new Promise<void>((ok) => { finish = ok; }));
    r.dispose();
    expect(ledger.held).toBe(5000);
    expect(ledger.running).toBe(1);
    finish();
    await Promise.resolve(); await Promise.resolve();
    expect(ledger.held).toBe(0);
    expect(ledger.running).toBe(0);
  });
  it('the waiting recording of a closed socket is dropped and released', () => {
    const ledger = new VoiceLedger();
    const { r } = sock(ledger);
    finishOn(r, 'one', 1000);
    finishOn(r, 'two', 2000);
    expect(ledger.held).toBe(3000);
    r.dispose();
    expect(ledger.held).toBe(1000); // only the one already running, which cannot be taken back
  });
  it('a recording that fits is admitted again once earlier ones are done', async () => {
    const ledger = new VoiceLedger();
    const a = sock(ledger).r;
    let finish!: () => void;
    a.start('a'); a.audio('a', chunk(PROCESS_AUDIO_BUDGET_BYTES / 3));
    a.stop('a'); a.inTurn(PROCESS_AUDIO_BUDGET_BYTES / 3, () => new Promise<void>((ok) => { finish = ok; }));
    finish();
    await Promise.resolve(); await Promise.resolve();
    const b = sock(ledger);
    expect(finishOn(b.r, 'b', PROCESS_AUDIO_BUDGET_BYTES / 3)).toBe(true);
    expect(b.ended).toEqual([]);
  });
});

describe('frames refused for rate', () => {
  it('a few are dropped and the recording goes on; past VOICE_REFUSED_FRAMES_TOLERATED in 60 s it ends with too_fast, once, and a later stop is silent', () => {
    const ended: [string, string | undefined][] = [];
    const r = newRec((why, id) => ended.push([why, id]));
    r.start('fast');
    r.audio('fast', chunk(10));
    for (let i = 0; i < VOICE_REFUSED_FRAMES_TOLERATED; i++) expect(r.refusedForRate(1000 + i)).toBe('dropped');
    expect(ended).toEqual([]);
    expect(r.open).toBe(true);
    expect(r.bytes).toBe(10); // nothing from a refused frame is held
    expect(r.refusedForRate(2000)).toBe('ended');
    expect(ended).toEqual([['too_fast', 'fast']]);
    expect(r.bytes).toBe(0);
    expect(r.refusedForRate(2001)).toBe('none');
    expect(r.stop('fast')).toBeNull();
    expect(ended).toHaveLength(1);
  });
  it('refusals older than 60 s are forgotten, so an occasional refusal never ends a long recording', () => {
    const ended: string[] = [];
    const r = newRec((why) => ended.push(why));
    r.start('long');
    for (let k = 0; k < 40; k++) expect(r.refusedForRate(k * 61_000)).toBe('dropped');
    expect(ended).toEqual([]);
  });
  it('a new recording starts with a clean count', () => {
    const r = newRec();
    r.start('a');
    for (let i = 0; i < VOICE_REFUSED_FRAMES_TOLERATED; i++) r.refusedForRate(1000);
    r.start('b');
    for (let i = 0; i < VOICE_REFUSED_FRAMES_TOLERATED; i++) expect(r.refusedForRate(1000)).toBe('dropped');
  });
  it('with nothing open there is nothing to end', () => {
    const ended: string[] = [];
    expect(newRec((why) => ended.push(why)).refusedForRate()).toBe('none');
    expect(ended).toEqual([]);
  });
});

const finishOnPlain = (r: VoiceRecording, id: string, bytes: number) => { r.start(id); r.audio(id, chunk(bytes)); r.stop(id); r.inTurn(bytes, () => new Promise<void>(() => {})); };

describe('the process limits, exactly', () => {
  it('admits exactly PROCESS_AUDIO_BUDGET_BYTES and refuses one byte more (LG8)', () => {
    const ledger = new VoiceLedger();
    expect(ledger.admit(PROCESS_AUDIO_BUDGET_BYTES - 1, true)).toBe(true);
    expect(ledger.admit(1, false)).toBe(true); // exactly the budget
    expect(ledger.held).toBe(PROCESS_AUDIO_BUDGET_BYTES);
    expect(ledger.admit(1, false)).toBe(false);
  });
  it('admits MAX_TRANSCRIPTIONS_IN_FLIGHT running and refuses the next that would start at once', () => {
    const ledger = new VoiceLedger();
    ledger.running = MAX_TRANSCRIPTIONS_IN_FLIGHT - 1;
    expect(ledger.admit(10, true)).toBe(true);
    ledger.running = MAX_TRANSCRIPTIONS_IN_FLIGHT;
    expect(ledger.admit(10, true)).toBe(false);
  });
  it('a recording that waits behind its own socket\'s running one is not refused for the running count, only for bytes (LG9)', () => {
    const ledger = new VoiceLedger();
    const ended: string[] = [];
    const r = newRec((why) => ended.push(why), ledger);
    finishOnPlain(r, 'one', 1000); // this socket's one running
    ledger.running = MAX_TRANSCRIPTIONS_IN_FLIGHT; // and two others elsewhere: all three slots are in use
    r.start('two'); r.audio('two', chunk(1000));
    expect(r.stop('two')).not.toBeNull(); // it waits for its own socket's turn; it does not need a slot yet
    expect(ended).toEqual([]);
  });
});

describe('the frame allowance is sliding, not a fixed window from the first frame', () => {
  afterEach(() => { vi.useRealTimers(); });
  it('one frame at 0 then a full burst at 59.9 s leaves room for only one more at 60.1 s', () => {
    vi.useFakeTimers();
    const r = newRec();
    vi.setSystemTime(0);
    expect(r.allowFrame()).toBe(true);
    vi.setSystemTime(59_900);
    for (let i = 0; i < VOICE_FRAMES_PER_MIN - 1; i++) expect(r.allowFrame()).toBe(true);
    vi.setSystemTime(60_100);
    let passed = 0;
    for (let i = 0; i < 100; i++) if (r.allowFrame()) passed++;
    expect(passed).toBe(1); // a fixed window anchored at the first frame would have let all 100 through
  });
});

describe('dictation mode and cancel', () => {
  it('remembers the mode of the open recording and forgets it when the recording ends', () => {
    const r = new VoiceRecording();
    r.start('a', 'dictation');
    expect(r.mode).toBe('dictation');
    r.stop('a');
    expect(r.mode).toBeUndefined();
    r.start('b');
    expect(r.mode).toBeUndefined();
  });
  it('only dictation is a known mode', () => {
    expect(voiceModeOf('dictation')).toBe('dictation');
    for (const other of ['conversation', 'DICTATION', '', 7, null, undefined, {}]) expect(voiceModeOf(other), String(other)).toBeUndefined();
  });
  it('cancel frees what was held and says nothing; one for another recording, or with nothing open, changes nothing', () => {
    const ended: string[] = [];
    const r = new VoiceRecording((why) => ended.push(why));
    expect(r.cancel('x')).toBe(false);
    r.start('x', 'dictation');
    r.audio('x', chunk(40));
    expect(r.cancel('other')).toBe(false);
    expect(r.cancel('bad id')).toBe(false);
    expect(r.open).toBe(true);
    expect(r.cancel('x')).toBe(true);
    expect(r.open).toBe(false);
    expect(r.chunks).toHaveLength(0);
    expect(r.stop('x')).toBeNull();
    expect(ended).toEqual([]);
  });
  it('a cancelled recording is never reported idle later', () => {
    vi.useFakeTimers();
    try {
      const ended: string[] = [];
      const r = new VoiceRecording((why) => ended.push(why));
      r.start('x');
      r.cancel('x');
      vi.advanceTimersByTime(VOICE_IDLE_MS * 2);
      expect(ended).toEqual([]);
    } finally { vi.useRealTimers(); }
  });
});


describe('a dictation called off while it waits its turn', () => {
  const rec = () => { const ledger = new VoiceLedger(); const r = new VoiceRecording(undefined, ledger); return { r, ledger }; };
  const finished = (r: VoiceRecording, id: string, bytes: number) => { r.start(id, 'dictation'); r.audio(id, chunk(bytes)); r.stop(id); };

  it('leaves the queue at once with its audio: the socket and process counts are given back, and the slot is free', () => {
    const { r, ledger } = rec();
    let release!: () => void; let ranSecond = false;
    r.start('a', 'dictation'); r.audio('a', chunk(100)); r.stop('a');
    r.inTurn(100, () => new Promise<void>((ok) => { release = ok; }), 'a');
    r.start('b', 'dictation'); r.audio('b', chunk(300)); r.stop('b');
    r.inTurn(300, async () => { ranSecond = true; }, 'b');
    const pending = r.pendingBytes; const held = ledger.held;
    r.trackTranscription('b', () => {});
    expect(r.abortTranscription('b')).toBe(true);
    expect(r.pendingBytes).toBe(pending - 300); // the waiting one's audio is no longer held, by this socket
    expect(ledger.held).toBe(held - 300); // nor by the process
    release();
    return Promise.resolve().then(() => Promise.resolve()).then(() => { expect(ranSecond).toBe(false); });
  });
  it('only the waiting recording with THAT id is taken out: another id, or the one in flight, leaves the queue as it was', () => {
    const { r, ledger } = rec();
    r.inTurn(100, () => new Promise<void>(() => {}), 'a'); // in flight
    r.inTurn(300, async () => {}, 'b'); // waiting
    const pending = r.pendingBytes; const held = ledger.held;
    r.trackTranscription('a', () => {}); r.trackTranscription('c', () => {});
    expect(r.abortTranscription('c')).toBe(true); // tracked, but not the waiting one
    expect(r.pendingBytes).toBe(pending);
    expect(ledger.held).toBe(held);
    expect(r.abortTranscription('a')).toBe(true); // in flight: aborted, the queue untouched
    expect(r.pendingBytes).toBe(pending);
    expect(r.abortTranscription('nothing')).toBe(false);
    expect(r.abortTranscription(7)).toBe(false);
  });
  it('a recording queued without an id (an older client) is never removed by an id', () => {
    const { r } = rec();
    r.inTurn(100, () => new Promise<void>(() => {}));
    r.inTurn(300, async () => {});
    const pending = r.pendingBytes;
    r.trackTranscription('x', () => {});
    r.abortTranscription('x');
    expect(r.pendingBytes).toBe(pending);
  });
});
