import { describe, expect, it } from 'vitest';
import { noteExcerpt, type CanvasMeta } from './CanvasList';

// noteExcerpt as it was before links and pictures were stripped by a scan: the reference.
function oldExcerpt(note: CanvasMeta, max = 220): string {
  const raw = note.content ?? '';
  let text = raw;
  text = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .split('\n')
    .map(l => l.replace(/^\s{0,3}(#{1,6}\s+|>\s?|[-*+]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+)/, ''))
    .filter((l, i) => !(i === 0 && l.trim().toLowerCase() === note.title.trim().toLowerCase()))
    .join('\n')
    .replace(/[*_`~]+/g, '');
  text = text.replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max).replace(/\s+\S*$/, '')}…` : text;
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

const note = (content: string, title = 'Title'): CanvasMeta => ({ title, content, content_type: 'markdown' }) as CanvasMeta;
const PIECES = ['\n', '\n\n', ' ', '# ', '> ', '- ', '1. ', '![', '[', ']', '(', ')', '](', '```', '*', '_', 'Echo', 'Sam', 'hello world ', 'Title', '![alt](pic.png)', '[Sam](https://example.com)', '[]()', '![]()'];

describe('noteExcerpt', () => {
  it('is unchanged for 30,000 fixed-seed random notes', () => {
    const rnd = mulberry32(11);
    for (let n = 0; n < 30_000; n++) {
      let s = '';
      for (let k = Math.floor(rnd() * 14); k > 0; k--) s += PIECES[Math.floor(rnd() * PIECES.length)];
      const want = oldExcerpt(note(s));
      const got = noteExcerpt(note(s));
      if (got !== want) expect(got, JSON.stringify(s)).toBe(want);
    }
  });
  it('a note that is 100,000 "[" or "![" is excerpted at once (the regexes took seconds)', () => {
    for (const piece of ['[', '![']) {
      const t = performance.now();
      noteExcerpt(note(piece.repeat(100_000)));
      expect(performance.now() - t).toBeLessThan(1500);
    }
  });
  it('an html note of 200,000 "<" or "<style" is excerpted at once (the regexes took 4 to 14 s at 100,000)', () => {
    for (const piece of ['<', '<style', '<script']) {
      const t = performance.now();
      noteExcerpt({ ...note(piece.repeat(200_000)), content_type: 'html' } as CanvasMeta);
      expect(performance.now() - t).toBeLessThan(1500);
    }
  });
  it('an html note reads as its words', () => {
    const html = '<style>p{}</style><h1>Echo</h1><script>x()</script><p>Hello <b>Sam</b></p>';
    expect(noteExcerpt({ ...note(html, 'Other'), content_type: 'html' } as CanvasMeta)).toBe('Echo Hello Sam');
  });
});
