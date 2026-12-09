import { describe, it, expect, beforeEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initDb, getDb } from './db.js';
import {
  ScreeningError, SUBTITLES_MAX_BYTES, currentScreening, endScreening, loadScreening, pauseClock, sceneAt, sceneSince, seekClock, startClock,
} from './screening.js';

// Cues at 1s, 5s and 9s, each two seconds long.
const SRT = `1
00:00:01,000 --> 00:00:03,000
First line.

2
00:00:05,000 --> 00:00:07,000
Second line.

3
00:00:09,000 --> 00:00:11,000
Third line, a spoiler.
`;
const texts = (s: { cues: { text: string }[] }) => s.cues.map((c) => c.text);
const FIRST_TWO = ['First line.', 'Second line.'];

beforeEach(() => { initDb(':memory:'); });

describe('the spoiler guard', () => {
  it('never returns a cue that starts after the clock, from the scene read or the since read', () => {
    loadScreening('Echo and Sam', SRT);
    seekClock(5_000);
    expect(texts(sceneAt(300_000))).toEqual(FIRST_TWO);
    expect(texts(sceneSince())).toEqual(FIRST_TWO);
  });

  it('holds while the clock runs, and a seek back takes cues away again', () => {
    loadScreening('Echo and Sam', SRT);
    startClock(1_000_000);
    expect(texts(sceneAt(300_000, 1_000_000 + 4_999))).toEqual(['First line.']);
    expect(texts(sceneAt(300_000, 1_000_000 + 5_000))).toEqual(FIRST_TWO);
    seekClock(2_000, 1_000_000);
    expect(texts(sceneAt(300_000, 1_000_000))).toEqual(['First line.']);
  });
});

describe('the clock', () => {
  it('is arithmetic and survives a restart', () => {
    const dir = mkdtempSync(join(tmpdir(), 'screening-'));
    const file = join(dir, 'sanctum.db');
    try {
      initDb(file);
      loadScreening('Echo and Sam', SRT);
      seekClock(2_000, 50_000);
      startClock(100_000);
      getDb().close();
      initDb(file);
      expect(currentScreening(100_000 + 3_000)?.positionMs).toBe(5_000);
      expect(currentScreening(100_000 + 7_000)?.positionMs).toBe(9_000);
    } finally {
      getDb().close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('stops while paused, jumps on a seek, and resumes from there', () => {
    loadScreening('Echo and Sam', SRT);
    startClock(0);
    expect(pauseClock(4_000).positionMs).toBe(4_000);
    expect(currentScreening(60_000)?.positionMs).toBe(4_000);
    expect(seekClock(8_000, 60_000).positionMs).toBe(8_000);
    expect(startClock(70_000).positionMs).toBe(8_000);
    expect(currentScreening(72_000)?.positionMs).toBe(10_000);
    expect(seekClock(-5_000).positionMs).toBe(0);
  });
});

describe('the since read', () => {
  it('reads from where the last read stopped', () => {
    loadScreening('Echo and Sam', SRT);
    seekClock(2_000);
    expect(texts(sceneSince())).toEqual(['First line.']);
    expect(texts(sceneSince())).toEqual(['First line.']); // a cue still on screen at the mark is still handed over
    seekClock(6_000);
    expect(texts(sceneSince())).toEqual(['First line.', 'Second line.']);
    seekClock(10_000);
    const s = sceneSince();
    expect(texts(s)).toEqual(['Second line.', 'Third line, a spoiler.']);
    expect(s.sinceMs).toBe(6_000);
  });

  it('never moves the mark past the clock: after a seek back it reads from the clock', () => {
    loadScreening('Echo and Sam', SRT);
    seekClock(10_000);
    sceneSince();
    seekClock(2_000);
    const s = sceneSince();
    expect(s.sinceMs).toBe(2_000);
    expect(texts(s)).toEqual(['First line.']);
  });

  it('a read with nothing loaded fails and leaves no mark behind for the next screening', () => {
    expect(() => sceneSince()).toThrow(ScreeningError);
    loadScreening('Echo and Sam', SRT);
    seekClock(6_000);
    expect(sceneSince().sinceMs).toBe(0);
  });
});

describe('loading and ending', () => {
  it('refuses an oversize file with a sentence, and nothing is loaded', () => {
    const big = 'x'.repeat(SUBTITLES_MAX_BYTES + 1);
    expect(() => loadScreening('Too big', big)).toThrow(/over 1 MB/);
    expect(currentScreening()).toBeNull();
  });

  it('refuses text with no timed cues', () => {
    expect(() => loadScreening('Nothing', 'just some words')).toThrow(/No timed subtitles/);
  });

  it('a new load replaces the old one, and ending clears it', () => {
    loadScreening('One', SRT);
    loadScreening('Two', SRT);
    expect(currentScreening()?.title).toBe('Two');
    endScreening();
    expect(currentScreening()).toBeNull();
  });
});
