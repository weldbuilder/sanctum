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

  it('survives 100,000 "[" in well under 1.5 s (the old rule took about 9.7 s)', () => {
    const text = '['.repeat(100_000);
    const t = performance.now();
    const title = deriveCanvasTitle(text);
    expect(performance.now() - t).toBeLessThan(1500);
    expect(title).toBe('['.repeat(60) + '…');
    const t2 = performance.now();
    replaceMarkdownLinks(text);
    expect(performance.now() - t2).toBeLessThan(1500);
  });

  it('reads at most CANVAS_TITLE_SOURCE_CHARS of a long first line, and gives the same title for plain text', () => {
    expect(CANVAS_TITLE_SOURCE_CHARS).toBe(4096);
    const line = '## ' + 'word '.repeat(5000);
    expect(deriveCanvasTitle(line + '\nnext')).toBe(oldDeriveCanvasTitle(line + '\nnext'));
    const huge = 'Echo ' + 'x'.repeat(10_000_000);
    const t = performance.now();
    expect(deriveCanvasTitle(huge)).toBe(oldDeriveCanvasTitle(huge));
    expect(performance.now() - t).toBeLessThan(500);
  });

  it('skips more than 4096 characters of leading blank lines and still finds the title', () => {
    const text = '\n'.repeat(3000) + '  \r\n'.repeat(1500) + '# Hello Sam\nrest';
    expect(text.length).toBeGreaterThan(CANVAS_TITLE_SOURCE_CHARS * 2);
    expect(deriveCanvasTitle(text)).toBe('Hello Sam');
    expect(deriveCanvasTitle(text)).toBe(oldDeriveCanvasTitle(text));
  });

  it('handles CRLF line endings', () => {
    for (const text of ['# Title\r\nbody\r\n', '\r\n\r\n- item one\r\n- item two', 'Echo\r\n', 'a [b](c)\r\nd']) {
      expect(deriveCanvasTitle(text)).toBe(oldDeriveCanvasTitle(text));
    }
    expect(deriveCanvasTitle('# Title\r\nbody')).toBe('Title');
  });

  it('a link that ends well inside the 4096 characters is turned into its words, like before', () => {
    const text = '[Echo](' + 'x'.repeat(3000) + ') tail';
    expect(deriveCanvasTitle(text)).toBe(oldDeriveCanvasTitle(text));
    expect(deriveCanvasTitle(text)).toBe('Echo tail');
  });

  it('text after a link that ends right at the 4096 mark is not read (the words before it still are)', () => {
    const text = '[Echo](' + 'x'.repeat(CANVAS_TITLE_SOURCE_CHARS - 'Echo]()'.length - 2) + ') tail';
    expect(text.indexOf(')')).toBeLessThan(CANVAS_TITLE_SOURCE_CHARS);
    expect(oldDeriveCanvasTitle(text)).toBe('Echo tail');
    expect(deriveCanvasTitle(text)).toBe('Echo');
  });

  it('a link whose address straddles the 4096 mark is left as written (the one place the title can differ)', () => {
    const text = '[Echo](' + 'x'.repeat(CANVAS_TITLE_SOURCE_CHARS + 50) + ') tail';
    expect(oldDeriveCanvasTitle(text)).toBe('Echo tail');
    expect(deriveCanvasTitle(text)).toBe('[Echo](' + 'x'.repeat(53 - 0) + '…');
    // A link far past the mark does not matter: the title is the first 60 characters either way.
    const far = 'a'.repeat(4090) + '[Sam](https://example.com/very/long/address)';
    expect(deriveCanvasTitle(far)).toBe(oldDeriveCanvasTitle(far));
  });
});
