import { describe, it, expect, vi, afterEach } from 'vitest';
import { VOICE_IDLE_MS, VoiceRecording, namesOpenRecording, validRecordingId } from './voice-recording.js';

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
