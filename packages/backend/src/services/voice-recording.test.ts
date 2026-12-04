import { describe, it, expect, vi, afterEach } from 'vitest';
import { EventEmitter } from 'node:events';
import { voiceModeOf, bindVoiceRecording, MAX_RECORDING_BYTES, MAX_RECORDING_CHUNKS, VOICE_FRAMES_PER_MIN, VOICE_IDLE_MS, VOICE_MAX_MS, VoiceRecording, namesOpenRecording, validRecordingId } from './voice-recording.js';

const chunk = (n: number) => Buffer.alloc(n, 1);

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
    const r = new VoiceRecording();
    expect(r.start('has space')).toBe(false);
    expect(r.open).toBe(false);
    r.audio(undefined, chunk(10));
    expect(r.chunks).toHaveLength(0);
  });
  it('a late chunk or stop from an abandoned recording cannot land in the next one', () => {
    const r = new VoiceRecording();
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
    const r = new VoiceRecording();
    r.start('ok');
    r.audio('no good', chunk(10));
    expect(r.stop('no good')).toBeNull();
    expect(r.chunks).toHaveLength(0);
    expect(r.open).toBe(true);
  });
  it('frames without ids still work, and frames when nothing is open are ignored', () => {
    const r = new VoiceRecording();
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
    const r = new VoiceRecording((why) => ended.push(why));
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
    const r = new VoiceRecording((why) => ended.push(why));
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
    const r = new VoiceRecording((why) => ended.push(why));
    r.start('a');
    r.audio('a', chunk(MAX_RECORDING_BYTES));
    expect(ended).toEqual([]);
    expect(r.bytes).toBe(MAX_RECORDING_BYTES);
    r.audio('a', chunk(1));
    expect(ended).toEqual(['too_long']);
  });
  it('ends a recording at MAX_RECORDING_CHUNKS however small the chunks are', () => {
    const ended: string[] = [];
    const r = new VoiceRecording((why) => ended.push(why));
    r.start('a');
    let most = 0;
    for (let i = 0; i < 100_000 && r.open; i++) { r.audio('a', chunk(1)); most = Math.max(most, r.chunks.length); }
    expect(most).toBe(MAX_RECORDING_CHUNKS);
    expect(ended).toEqual(['too_long']);
    expect(r.chunks).toHaveLength(0);
  });
  it('a restart resets the count of bytes', () => {
    const r = new VoiceRecording();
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
    const r = new VoiceRecording((why) => ended.push(why));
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
    const r = new VoiceRecording((why) => ended.push(why));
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
    const r = new VoiceRecording();
    r.start('a');
    let most = 0;
    for (let i = 0; i < 100_000; i++) { feed(r, () => r.audio('a', chunk(20_000))); most = Math.max(most, r.bytes); }
    expect(most).toBeLessThanOrEqual(VOICE_FRAMES_PER_MIN * 20_000);
    expect(r.chunks.length).toBeLessThanOrEqual(VOICE_FRAMES_PER_MIN);
  });
  it('a flood of 100,000 empty frames stores nothing and is still counted', () => {
    const r = new VoiceRecording();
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
    const r = new VoiceRecording((why) => ended.push(why));
    r.start('a');
    for (let t = 0; t < VOICE_IDLE_MS; t += 1000) { vi.advanceTimersByTime(1000); r.audio('a', Buffer.alloc(0)); }
    expect(ended).toEqual(['idle']);
  });
  it('starting over does not give the allowance back', () => {
    const r = new VoiceRecording();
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
    const r = new VoiceRecording();
    for (let i = 0; i < VOICE_FRAMES_PER_MIN; i++) expect(r.allowFrame()).toBe(true);
    expect(r.allowFrame()).toBe(false);
    vi.advanceTimersByTime(60_000);
    expect(r.allowFrame()).toBe(true);
  });
  it('a normal 45 s recording (4 chunks a second) uses well under the allowance', () => {
    vi.useFakeTimers();
    const r = new VoiceRecording();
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
