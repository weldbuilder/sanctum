import { describe, expect, it } from 'vitest';
import { CANVAS_TITLE_SOURCE_CHARS, deriveCanvasTitle } from './canvas-title.js';
import { replaceMarkdownLinks } from './markdown-links.js';

// The function as it was in routes/api.ts before the change: the reference for "titles for ordinary messages are identical".
function oldDeriveCanvasTitle(content: string): string {
  const firstLine = content
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.length > 0) || '';
  const cleaned = firstLine
    .replace(/^#{1,6}\s*/, '')
    .replace(/^>\s*/, '')
    .replace(/^[-*+]\s+/, '')
    .replace(/^\d+\.\s+/, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .trim();
  if (!cleaned) return 'Saved note';
  return cleaned.length > 60 ? cleaned.slice(0, 60).trimEnd() + '…' : cleaned;
}

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PIECES = [
  '\n', '\n', '\r\n', '\r', ' ', '  ', '\t', ' ', ' ', '# ', '### ', '> ', '- ', '* ', '+ ', '1. ', '12. ', '**', '*', '`',
  '[', ']', '(', ')', '](', '!', 'Echo', 'Sam', 'hello', 'the quick brown fox jumps over the lazy dog and keeps going', '_', 'x',
  'https://example.com/a', '[Sam](https://example.com)', '**bold**', '`code`',
];

describe('deriveCanvasTitle', () => {
  it('gives the documented titles', () => {
    expect(deriveCanvasTitle('')).toBe('Saved note');
    expect(deriveCanvasTitle('   \n \r\n\t')).toBe('Saved note');
    expect(deriveCanvasTitle('# Plans for Sam\n\nbody')).toBe('Plans for Sam');
    expect(deriveCanvasTitle('> **Echo** says [hi](https://example.com)')).toBe('Echo says hi');
    expect(deriveCanvasTitle('1. `npm test` first')).toBe('npm test first');
    expect(deriveCanvasTitle('x'.repeat(100))).toBe('x'.repeat(60) + '…');
  });

  it('matches the old function on 60,000 fixed-seed random messages', () => {
    const rnd = mulberry32(7);
    for (let n = 0; n < 60_000; n++) {
      const count = Math.floor(rnd() * 14);
      let s = '';
      for (let k = 0; k < count; k++) s += PIECES[Math.floor(rnd() * PIECES.length)];
      const want = oldDeriveCanvasTitle(s);
      const got = deriveCanvasTitle(s);
      if (got !== want) expect(got, JSON.stringify(s)).toBe(want);
    }
  });

  it('survives 100,000 "[" in well under 1.5 s (the old rule took 3.7 s here, 9.7 s on a slower machine)', () => {
    const text = '['.repeat(100_000);
    const t = performance.now();
    const title = deriveCanvasTitle(text);
    expect(performance.now() - t).toBeLessThan(1500);
    expect(title).toBe('['.repeat(60) + '…');
    const t2 = performance.now();
    replaceMarkdownLinks(text);
    expect(performance.now() - t2).toBeLessThan(1500);
  });

  it('gives the same title for a very long plain first line, and reads at most CANVAS_TITLE_SOURCE_CHARS of it', () => {
    expect(CANVAS_TITLE_SOURCE_CHARS).toBe(1_000_000);
    const line = '## ' + 'word '.repeat(5000);
    expect(deriveCanvasTitle(line + '\nnext')).toBe(oldDeriveCanvasTitle(line + '\nnext'));
    const huge = 'Echo ' + 'x'.repeat(10_000_000);
    const t = performance.now();
    expect(deriveCanvasTitle(huge)).toBe(oldDeriveCanvasTitle(huge));
    expect(performance.now() - t).toBeLessThan(1500);
  });

  it('skips more than 4096 characters of leading blank lines and still finds the title', () => {
    const text = '\n'.repeat(3000) + '  \r\n'.repeat(1500) + '# Hello Sam\nrest';
    expect(text.length).toBeGreaterThan(8000);
    expect(deriveCanvasTitle(text)).toBe('Hello Sam');
    expect(deriveCanvasTitle(text)).toBe(oldDeriveCanvasTitle(text));
  });

  it('handles CRLF line endings', () => {
    for (const text of ['# Title\r\nbody\r\n', '\r\n\r\n- item one\r\n- item two', 'Echo\r\n', 'a [b](c)\r\nd']) {
      expect(deriveCanvasTitle(text)).toBe(oldDeriveCanvasTitle(text));
    }
    expect(deriveCanvasTitle('# Title\r\nbody')).toBe('Title');
  });

  it('a link or picture with a very long address gives the old title', () => {
    const cases: Record<string, string> = {
      'inline base64 picture of 50 KB, then words': '![screenshot](data:image/png;base64,' + 'iVBORw0KGgo+/'.repeat(4000) + ') Look at this bug\nnext line',
      'link with a 6 KB address, then words': '[Echo](https://example.com/' + 'a'.repeat(6000) + ') says hi',
      'link ending right at 4096': '[Echo](' + 'x'.repeat(4096 - 'Echo]()'.length - 2) + ') tail',
      'link whose address crosses 4096': '[Echo](' + 'x'.repeat(4096 + 50) + ') tail',
      'heading, then a long link': '## [Sam](' + 'y'.repeat(9000) + ') and Echo',
      'several long links': '[a](' + 'x'.repeat(3000) + ') [b](' + 'y'.repeat(3000) + ') [c](' + 'z'.repeat(3000) + ') end',
      'link that opens past 4096': 'a'.repeat(4090) + '[Sam](https://example.com/very/long/address)',
    };
    for (const [name, text] of Object.entries(cases)) expect(deriveCanvasTitle(text), name).toBe(oldDeriveCanvasTitle(text));
    expect(deriveCanvasTitle(cases['inline base64 picture of 50 KB, then words'])).toBe('!screenshot Look at this bug');
  });

  it('keeps the old rule order on a long first line: a link whose words start like a heading, list, quote or code', () => {
    // These differed from the old function while links were replaced before the other rules on a long line.
    const filler = 'z'.repeat(4100);
    for (const head of ['[#123](https://github.com/o/r/issues/123) fixes the thing ', '[- note](u) rest ', '[> said](u) rest ', '[1. first](u) rest ', '[`](u) ', '[**a**](u) ']) {
      expect(deriveCanvasTitle(head + filler), head).toBe(oldDeriveCanvasTitle(head + filler));
    }
    expect(deriveCanvasTitle('[#123](https://github.com/o/r/issues/123) fixes the thing ' + filler).startsWith('#123 fixes the thing')).toBe(true);
  });

  it('matches the old function on 60,000 random first lines of 4,100 to 4,300 characters', () => {
    const pieces = ['[', ']', '(', ')', '](', '![', '[a](b)', '[#1](u)', '[- x](u)', '[> q](u)', '[1. a](u)', '[`](u)', '**', '*', '`', '# ', '> ', '- ', '1. ', ' ', 'Echo', 'Sam', 'x'.repeat(40), 'word '.repeat(6), 'word '.repeat(6), 'Echo said ', '_', '~'];
    const rnd = mulberry32(31);
    for (let n = 0; n < 60_000; n++) {
      let s = '';
      while (s.length < 4100 + Math.floor(rnd() * 200)) s += pieces[Math.floor(rnd() * pieces.length)];
      const want = oldDeriveCanvasTitle(s);
      const got = deriveCanvasTitle(s);
      if (got !== want) expect(got, JSON.stringify(s.slice(0, 200))).toBe(want);
    }
  }, 60_000);

  it('only a span that opens before CANVAS_TITLE_SOURCE_CHARS and closes after it can change a title', () => {
    for (const mark of ['**', '*', '`']) {
      const text = mark + 'x'.repeat(CANVAS_TITLE_SOURCE_CHARS + 50) + mark;
      expect(oldDeriveCanvasTitle(text)).toBe('x'.repeat(60) + '…');
      expect(deriveCanvasTitle(text)).toBe(mark + 'x'.repeat(60 - mark.length) + '…');
    }
  });

  it('stays linear on 250,000 characters with no link closer (the old regex took about 25 s on "[" alone)', () => {
    // The shapes run in this order and the first to miss the bound fails the test, so a quadratic rule is caught after
    // one shape: about 25 s for the first.
    for (const piece of ['[', '![a](', '[a](', '![']) {
      const text = piece.repeat(Math.ceil(250_000 / piece.length));
      const t = performance.now();
      deriveCanvasTitle(text);
      expect(performance.now() - t, JSON.stringify(piece)).toBeLessThan(1500);
    }
  });

  it('a 1 MB first line of [a] takes a fraction of the bound', () => {
    const t = performance.now();
    deriveCanvasTitle('[a]'.repeat(333_334));
    expect(performance.now() - t).toBeLessThan(1500);
  });
});
