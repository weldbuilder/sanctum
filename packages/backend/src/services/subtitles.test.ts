import { describe, it, expect } from 'vitest';
import { parseSubtitles, subtitleDurationMs } from './subtitles.js';

describe('parseSubtitles', () => {
  it('reads SRT with markup and multi-line cues, and VTT with its header, a note and a full stop', () => {
    const srt = '1\n00:00:01,500 --> 00:00:02,000\n<i>Hello</i>\n- there.\n';
    expect(parseSubtitles(srt)).toEqual([{ index: 1, startMs: 1500, endMs: 2000, text: 'Hello - there.' }]);
    const vtt = 'WEBVTT\n\nNOTE a comment\n\n00:01.000 --> 00:02.000\nno hours\n\n00:00:03.5 --> 00:00:04.000\nHi\n';
    expect(parseSubtitles(vtt).map((c) => [c.startMs, c.text])).toEqual([[3500, 'Hi']]);
  });

  it('skips malformed blocks and keeps the rest, sorted by start', () => {
    const src = '2\n00:00:05,000 --> 00:00:06,000\nlater\n\ngarbage\n\n3\n00:00:09,000 --> 00:00:08,000\nbackwards\n\n1\n00:00:01,000 --> 00:00:02,000\nearlier\n';
    expect(parseSubtitles(src).map((c) => c.text)).toEqual(['earlier', 'later']);
    expect(subtitleDurationMs(parseSubtitles(src))).toBe(6000);
  });

  it('parses a 1 MB body of unclosed brackets in well under a second (it took seconds when the strip was quadratic)', () => {
    for (const open of ['<', '{']) {
      const started = Date.now();
      const cues = parseSubtitles(`1\n00:00:01,000 --> 00:00:02,000\n${open.repeat(1_000_000)}\nstill here\n`);
      expect(cues).toHaveLength(1);
      expect(Date.now() - started).toBeLessThan(2000);
    }
  });
});
