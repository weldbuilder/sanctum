import { describe, expect, it } from 'vitest';
import { htmlToPlainText } from './htmlStrip';

// The two regex passes as they were in CanvasList.noteExcerpt: the reference.
const oldStrip = (raw: string) => raw.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ');

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('htmlToPlainText', () => {
  it('matches the regexes on every string of up to 10 characters over < > a and a space', () => {
    const A = ['<', '>', 'a', ' '];
    let n = 0;
    for (let len = 0; len <= 10; len++) {
      const idx = new Array<number>(len).fill(0);
      for (;;) {
        let s = '';
        for (let k = 0; k < len; k++) s += A[idx[k]];
        const got = htmlToPlainText(s);
        if (got !== oldStrip(s)) expect(got, JSON.stringify(s)).toBe(oldStrip(s));
        n++;
        let p = len - 1;
        while (p >= 0 && ++idx[p] === 4) idx[p--] = 0;
        if (p < 0) break;
      }
    }
    expect(n).toBe(1_398_101);
  });

  it('matches the regexes on 20,000 fixed-seed random HTML-ish strings, style and script blocks included', () => {
    const pieces = ['<', '>', '<>', '</', '<style', '</style>', '<STYLE>', '</Style>', '<script', '</script>', '<Script src=x>', '</SCRIPT>', '<p>', '</p>', 'a', ' ', '\n', 'Echo', '<b ', 'x="a>b"', '&nbsp;', '<styles', '<scrip'];
    const rnd = mulberry32(5);
    for (let n = 0; n < 20_000; n++) {
      let s = '';
      for (let k = Math.floor(rnd() * 16); k > 0; k--) s += pieces[Math.floor(rnd() * pieces.length)];
      const got = htmlToPlainText(s);
      if (got !== oldStrip(s)) expect(got, JSON.stringify(s)).toBe(oldStrip(s));
    }
  });

  it('keeps ordinary pages the same', () => {
    const page = '<html><head><style>p { color: red }</style></head><body><h1>Echo</h1><script>alert(1)</script><p>Hi <b>Sam</b></p></body></html>';
    expect(htmlToPlainText(page)).toBe(oldStrip(page));
    expect(htmlToPlainText(page).replace(/\s+/g, ' ').trim()).toBe('Echo Hi Sam');
  });

  it('stays linear on long runs that never close (the regexes took 4 to 14 s at 100,000)', () => {
    // A scan without its "nothing closes after this" stop rereads to the end from every opener: about 20 s for a million
    // "<" and about 18 s for 700,000 characters of "<style". The sizes below keep that mutant to tens of seconds.
    const shapes: [string, number][] = [['<', 2_000_000], ['<style', 700_000], ['<script', 700_000], ['<>', 2_000_000], ['<style>', 700_000], ['<a ', 2_000_000], ['<style</style', 700_000], ['>', 2_000_000], ['<STYLE<SCRIPT', 700_000]];
    for (const [piece, size] of shapes) {
      const text = piece.repeat(Math.ceil(size / piece.length));
      const t = performance.now();
      htmlToPlainText(text);
      expect(performance.now() - t, JSON.stringify(piece)).toBeLessThan(1500);
    }
  });
});
