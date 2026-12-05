import { describe, expect, it } from 'vitest';
import { CANVAS_TITLE_SOURCE_CHARS, deriveCanvasTitle } from './canvas-title.js';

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

  it('gives 60 characters and an ellipsis for 100,000 "["', () => {
    expect(deriveCanvasTitle('['.repeat(100_000))).toBe('['.repeat(60) + '…');
  });

  it('gives the same title for a very long plain first line, and reads at most CANVAS_TITLE_SOURCE_CHARS of it', () => {
    const line = '## ' + 'word '.repeat(5000);
    expect(deriveCanvasTitle(line + '\nnext')).toBe(oldDeriveCanvasTitle(line + '\nnext'));
    const huge = 'Echo ' + 'x'.repeat(10_000_000);
    expect(deriveCanvasTitle(huge)).toBe(oldDeriveCanvasTitle(huge));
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
      'heading, then a long link': '## [Sam](' + 'y'.repeat(9000) + ') and Echo',
      'several long links': '[a](' + 'x'.repeat(3000) + ') [b](' + 'y'.repeat(3000) + ') [c](' + 'z'.repeat(3000) + ') end',
    };
    for (const [name, text] of Object.entries(cases)) expect(deriveCanvasTitle(text), name).toBe(oldDeriveCanvasTitle(text));
    expect(deriveCanvasTitle(cases['inline base64 picture of 50 KB, then words'])).toBe('!screenshot Look at this bug');
  });

  it('keeps the old rule order: a link whose words start like a heading, list, quote or code', () => {
    for (const head of ['[#123](https://github.com/o/r/issues/123) fixes the thing', '[- note](u) rest', '[> said](u) rest', '[1. first](u) rest', '[`](u) ', '[**a**](u) ']) {
      expect(deriveCanvasTitle(head), head).toBe(oldDeriveCanvasTitle(head));
    }
    expect(deriveCanvasTitle('[#123](https://github.com/o/r/issues/123) fixes the thing')).toBe('#123 fixes the thing');
  });

  it('only a span that opens before CANVAS_TITLE_SOURCE_CHARS and closes after it can change a title', () => {
    for (const mark of ['**', '*', '`']) {
      const text = mark + 'x'.repeat(CANVAS_TITLE_SOURCE_CHARS + 50) + mark;
      expect(oldDeriveCanvasTitle(text)).toBe('x'.repeat(60) + '…');
      expect(deriveCanvasTitle(text)).toBe(mark + 'x'.repeat(60 - mark.length) + '…');
    }
  });
});
