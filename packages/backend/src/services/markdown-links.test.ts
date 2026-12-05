import { describe, expect, it } from 'vitest';
import { replaceMarkdownLinks } from './markdown-links.js';

// The regex the scan replaces stays here as the reference.
const regex = /\[([^\]]+)\]\([^)]+\)/g;

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SMALL = ['[', ']', '(', ')', '!', 'a'];
const RANDOM_ALPHABET = ['[', ']', '(', ')', '!', 'a', 'b', ' ', '\n', '*', '`', '[', ']', '(', ')', '!['];

describe('replaceMarkdownLinks matches the regex', () => {
  it('matches the regex on every string of up to 8 characters over [ ] ( ) ! a', () => {
    let checked = 0;
    for (let len = 0; len <= 8; len++) {
      const idx = new Array<number>(len).fill(0);
      for (;;) {
        let s = '';
        for (let k = 0; k < len; k++) s += SMALL[idx[k]];
        const want = s.replace(regex, '$1');
        const got = replaceMarkdownLinks(s);
        if (got !== want) expect(got, JSON.stringify(s)).toBe(want);
        checked++;
        let p = len - 1;
        while (p >= 0 && ++idx[p] === SMALL.length) idx[p--] = 0;
        if (p < 0) break;
      }
    }
    expect(checked).toBe(Array.from({ length: 9 }, (_, l) => 6 ** l).reduce((a, b) => a + b, 0));
  });

  it('matches the regex on 60,000 fixed-seed random lines', () => {
    const rnd = mulberry32(20260101);
    for (let n = 0; n < 60_000; n++) {
      const len = Math.floor(rnd() * 48);
      let s = '';
      for (let k = 0; k < len; k++) s += RANDOM_ALPHABET[Math.floor(rnd() * RANDOM_ALPHABET.length)];
      const want = s.replace(regex, '$1');
      const got = replaceMarkdownLinks(s);
      if (got !== want) expect(got, JSON.stringify(s)).toBe(want);
    }
  });
});

describe('replaceMarkdownLinks on hostile input', () => {
  it('100,000 "[" finishes well inside 1.5 s (the regex took about 9.7 s)', () => {
    const text = '['.repeat(100_000);
    const t = performance.now();
    const out = replaceMarkdownLinks(text);
    const ms = performance.now() - t;
    expect(out).toBe(text);
    expect(ms).toBeLessThan(1500);
  });
  it('other long shapes stay linear', () => {
    const shapes = [
      '[a]'.repeat(100_000),
      '[a](' .repeat(100_000),
      '[a]()'.repeat(100_000),
      '[]()'.repeat(100_000),
      '['.repeat(100_000) + ']' + '['.repeat(100_000),
      '[x](y)'.repeat(100_000),
      '!['.repeat(100_000) + ']('.repeat(100_000),
    ];
    for (const text of shapes) {
      const t = performance.now();
      replaceMarkdownLinks(text);
      expect(performance.now() - t).toBeLessThan(1500);
    }
  });
});

describe('replaceMarkdownLinks is linear on the shapes that make a naive scan quadratic', () => {
  // A scan that, after a failed attempt, restarts at the next opener (instead of jumping past the shared "]") rereads
  // the same stretch once per opener: about 3 s at 800,000 characters and 20 s at 2,000,000. Linear takes tens of ms.
  it('2,000,000 openers sharing one "]" that has no "(" or an empty address after it', () => {
    const opener = '[';
    const shapes = [
      // No "]" anywhere after: a scan that retries from the next opener rereads to the end each time (about 25 s at
      // 2,000,000 characters); the real one stops at once. The shape with no ")" after "](" is the last one.
      opener.repeat(2_000_000),
      opener.repeat(2_000_000) + ']a',
      opener.repeat(2_000_000) + ']()',
      opener.repeat(2_000_000) + '](x',
      opener.repeat(1_000_000) + ']' + opener.repeat(1_000_000) + ']',
    ];
    for (const text of shapes) {
      const t = performance.now();
      replaceMarkdownLinks(text);
      const ms = performance.now() - t;
      expect(ms, `${text.length} chars`).toBeLessThan(1500);
    }
  });
});
