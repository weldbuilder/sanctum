import { describe, it, expect } from 'vitest';
import { VoiceRecording, namesOpenRecording, validRecordingId } from './voice-recording.js';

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
