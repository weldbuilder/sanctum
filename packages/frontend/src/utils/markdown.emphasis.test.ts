import { describe, expect, it, vi } from 'vitest';
import { marked } from 'marked';
import { MARKDOWN_CASES } from './markdownCases';
import { guardMarkdownDepth } from './markdownGuard';
import { MAX_EMPHASIS_RUNS_PER_PARAGRAPH, MAX_EMPHASIS_RUN_LENGTH } from './markdownEmphasis';

// No jsdom here, so DOMPurify is an identity function (see markdown.golden.test.ts). What these tests cover is marked's
// own output, which is where the time goes.
vi.mock('dompurify', () => ({ default: { sanitize: (html: string) => html } }));
import { renderMarkdown } from './markdown';

// The guard turns a delimiter it must neutralise into a character reference; the reader sees the same character.
const decode = (html: string) => html.replace(/&#(42|95|126);/g, (_, n) => String.fromCharCode(Number(n)));
const mainRender = (text: string) => marked.parse(text) as string; // what the app drew before the guard existed
const escapeFallback = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/\r\n|\r|\n/g, '<br>');
const timed = (fn: () => unknown): number => {
  const t = performance.now();
  fn();
  return performance.now() - t;
};

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('paragraphs full of delimiters that have no partner', () => {
  // Without the emphasis limit each of these takes 4 to 9 s in marked on this machine (the 240 KB one 8 s, against 1.5 s) (the verifier measured 1.9 to 2.7 s
  // for the 14 to 80 KB versions); with it, well under the bound.
  const shapes: Record<string, string> = {
    '"**a " x6000': '**a '.repeat(6000),
    '"***a " x4500': '***a '.repeat(4500),
    '"_a" x50000': '_a'.repeat(50000),
    '"*a" x120000 (240 KB)': '*a'.repeat(120_000),
    '"a " + "_" x50000 + " b"': 'a ' + '_'.repeat(50_000) + ' b',
    '"**a _b " x6000': '**a _b '.repeat(6000),
    '"~a " x50000': '~a '.repeat(50_000),
    // Runs of underscores between spaces, of length 3, 6, 9 ...: marked itself takes milliseconds, but a guard that left the
    // first three characters of each long run in place next to its character references turned them into openers, and
    // marked then took 22 s (the first version of this limit did).
    'spaces and "___" at random (95 KB)': (() => {
      const rnd = mulberry32(3);
      let s = '';
      while (s.length < 95_000) s += rnd() < 0.5 ? ' ' : '___';
      return s;
    })(),
    '"_a " + "a_a_a_" x40000': '_a ' + 'a_a_a_'.repeat(40_000),
    '"*a " x4000 + "x*" x4000 (nested, all paired)': '*a '.repeat(4000) + 'x*'.repeat(4000),
    '1,000 openers + 15,000 paired pairs': '**a '.repeat(1000) + '*b* '.repeat(15_000),
  };
  for (const [name, text] of Object.entries(shapes)) {
    it(`${name} renders in under a second`, () => {
      let html = '';
      const ms = timed(() => (html = renderMarkdown(text)));
      // Bounds sit at a fifth of the time marked alone takes on each shape (4 to 13 s here), with room for a loaded machine.
      expect(ms).toBeLessThan(name.includes('240 KB') ? 2500 : name.includes('15,000') ? 1700 : 1000);
      expect(html).not.toBe(escapeFallback(text)); // drawn as markdown, not given up on
    });
  }
  it('a run of delimiters 6,000 long around a letter renders instead of overflowing the stack', () => {
    for (const mark of ['*', '_']) {
      const text = mark.repeat(6000) + 'x' + mark.repeat(6000);
      expect(() => marked.parse(text)).toThrow(RangeError);
      const html = renderMarkdown(text);
      expect(html).toContain('x');
      expect(html).not.toBe(escapeFallback(text));
    }
  });
  it('shows the delimiters it neutralises as the same characters', () => {
    const text = 'start **kept ' + '*b '.repeat(2000) + 'end';
    const guarded = guardMarkdownDepth(text);
    expect(guarded).not.toBe(text);
    expect(guarded).toContain('&#42;');
    expect(decode(renderMarkdown(text))).toBe(mainRender(text));
  });
});

describe('what is left alone', () => {
  it('a 600 term glossary keeps every bold (1,200 delimiter runs, all paired)', () => {
    const text = Array.from({ length: 600 }, (_, i) => `**Term ${i}**: meaning ${i}`).join('\n');
    expect(guardMarkdownDepth(text)).toBe(text);
    expect(renderMarkdown(text)).toBe(mainRender(text));
    expect(renderMarkdown(text).match(/<strong>/g)?.length).toBe(600);
  });
  it('a 2,000 item bullet list with bold in each item is identical to main', () => {
    const text = Array.from({ length: 2000 }, (_, i) => `- **Term ${i}**: about item ${i}`).join('\n');
    expect(guardMarkdownDepth(text)).toBe(text);
    expect(renderMarkdown(text)).toBe(mainRender(text));
    expect(renderMarkdown(text).match(/<strong>/g)?.length).toBe(2000);
  });
  it('a 1,500 line quoted glossary and a table of bold cells are identical to main', () => {
    const quote = Array.from({ length: 1500 }, (_, i) => `> **Term ${i}**: meaning`).join('\n');
    expect(renderMarkdown(quote)).toBe(mainRender(quote));
    const table = '| a | b |\n|---|---|\n' + Array.from({ length: 800 }, (_, i) => `| **x${i}** | __y${i}__ |`).join('\n');
    expect(renderMarkdown(table)).toBe(mainRender(table));
  });
  it('math such as 2*3*4 repeated 1,500 times pairs up and is unchanged', () => {
    const text = '2*3*4 '.repeat(1500);
    expect(guardMarkdownDepth(text)).toBe(text);
    expect(renderMarkdown(text)).toBe(mainRender(text));
  });
  it('1,500 stray asterisks used as bullets in one paragraph, and a divider, are unchanged', () => {
    const text = Array.from({ length: 1500 }, (_, i) => `item ${i} * note`).join('\n') + '\n* * * * * * * * *\n' + 'a ' + '*'.repeat(30) + ' b';
    expect(guardMarkdownDepth(text)).toBe(text);
    expect(renderMarkdown(text)).toBe(mainRender(text));
  });
  it('in a paragraph that is heavy anyway, a long divider between spaces becomes plain characters and reads the same', () => {
    const text = '**a '.repeat(1200) + '\na ' + '*'.repeat(30) + ' b';
    const g = guardMarkdownDepth(text);
    expect(g).toContain('a ' + '&#42;'.repeat(30) + ' b');
    expect(decode(renderMarkdown(text))).toBe(mainRender(text));
  });
  it('code is never touched: fences, indented code and inline code full of * and _', () => {
    const heavy = '**a '.repeat(2000);
    const fence = '```\n' + '*a _b '.repeat(3000) + '\n```';
    const indented = '    ' + '*a _b '.repeat(3000);
    const inline = '`' + '*a _b '.repeat(3000) + '`';
    const text = [heavy, fence, indented, inline, heavy].join('\n\n');
    const guarded = guardMarkdownDepth(text);
    expect(guarded).not.toBe(text);
    expect(guarded).toContain(fence);
    expect(guarded).toContain(indented);
    expect(guarded).toContain(inline);
    // Code inside a list item and a quote, and an inline span that crosses lines in a heavy paragraph.
    const spanning = heavy + ' `start\n' + '*a _b '.repeat(3000) + '\nend` ' + heavy;
    const g2 = guardMarkdownDepth(spanning);
    expect(g2).toContain('`start\n' + '*a _b '.repeat(3000) + '\nend`');
  });
  it('web addresses and autolinks are never touched, and snake_case paragraphs read the same', () => {
    const urls = Array.from({ length: 1500 }, (_, i) => `https://example.com/a_b_c_${i}/d_e_f`).join(' ');
    const guarded = guardMarkdownDepth('**a ' + urls + ' **a '.repeat(1500));
    for (const i of [0, 700, 1499]) expect(guarded).toContain(`https://example.com/a_b_c_${i}/d_e_f`);
    const auto = '<https://example.com/x_y_z> ' + '**a '.repeat(1500);
    expect(guardMarkdownDepth(auto)).toContain('<https://example.com/x_y_z>');
    const snake = Array.from({ length: 1500 }, (_, i) => `snake_case_name_${i}`).join(' ');
    expect(decode(renderMarkdown(snake))).toBe(mainRender(snake));
    const long = 'The function load_user_profile_from_cache_and_db_v2 calls ' + snake;
    expect(decode(renderMarkdown(long))).toBe(mainRender(long));
  });
  it('a backslash-escaped delimiter is not counted', () => {
    const text = '\\*a '.repeat(3000);
    expect(guardMarkdownDepth(text)).toBe(text);
  });
});

describe('the line hints that keep code out of the emphasis count', () => {
  // These only decide what counts towards the limit; renderMarkdown puts back anything in code (markdown.code.test.ts).
  const heavy = (indent = '') => ('**a '.repeat(2000) + '\n').split('\n').map((l) => (l ? indent + l : l)).join('\n');
  it('a paragraph indented three columns is text and is counted; indented four columns after a blank line it is code and is not', () => {
    expect(guardMarkdownDepth(heavy('   '))).not.toBe(heavy('   '));
    expect(guardMarkdownDepth('text\n\n' + heavy('    '))).toBe('text\n\n' + heavy('    '));
    expect(guardMarkdownDepth('text\n' + heavy('    ')).includes('&#42;')).toBe(true); // a continuation line, not code
  });
  it('inside a list, text indented four columns after a blank line is the item\'s own paragraph and is counted', () => {
    const text = '- item\n\n' + heavy('    ');
    expect(guardMarkdownDepth(text)).not.toBe(text);
    expect(guardMarkdownDepth('para\n\n' + heavy('    '))).toBe('para\n\n' + heavy('    ')); // no list: code
  });
  it('a fence opened at any indentation, after a list or quote marker, keeps its content out of the count', () => {
    for (const open of ['```', '  ```', '    ```', '> ```', '- ```', '~~~~']) {
      const text = `${open}\n${heavy()}${open.replace(/^[-> ]+/, '')}\n`;
      expect(guardMarkdownDepth(text), JSON.stringify(open)).toBe(text);
    }
  });
  it('a fence is closed by the same character only, after spaces or quote marks, and the text after it is counted again', () => {
    const closers = ['```', '> ```', '   ```  ', '````'];
    for (const closer of closers) {
      const text = '```\nplain\n' + closer + '\n' + heavy();
      expect(guardMarkdownDepth(text).includes('&#42;'), JSON.stringify(closer)).toBe(true);
    }
    const stillOpen = '```\nplain\n~~~\n``\n' + heavy();
    expect(guardMarkdownDepth(stillOpen)).toBe(stillOpen);
  });
  it('a line over the nesting limit is not a fence opener, so what follows it is counted', () => {
    const text = '> '.repeat(30) + '```\n' + heavy();
    expect(guardMarkdownDepth(text).includes('&#42;')).toBe(true);
  });
  it('a horizontal rule ends the paragraph and is not counted', () => {
    const text = '**a '.repeat(600) + '\n***\n' + '**a '.repeat(600);
    expect(guardMarkdownDepth(text)).toBe(text); // two paragraphs of 600 runs, each under the cap
  });
});

describe('the cap', () => {
  const opener = (n: number) => '**a '.repeat(n);
  it('exactly MAX_EMPHASIS_RUNS_PER_PARAGRAPH runs are left alone; one more neutralises the surplus', () => {
    expect(MAX_EMPHASIS_RUNS_PER_PARAGRAPH).toBe(1000);
    expect(guardMarkdownDepth(opener(1000))).toBe(opener(1000));
    const over = guardMarkdownDepth(opener(1001));
    expect(over).not.toBe(opener(1001));
    // The first 999 runs are untouched; only the last two are neutralised.
    expect(over.startsWith(opener(999))).toBe(true);
    expect(over.slice(opener(999).length)).toBe('&#42;&#42;a &#42;&#42;a ');
  });
  it('a long run keeps MAX_EMPHASIS_RUN_LENGTH characters in a heavy paragraph and is untouched in an ordinary one', () => {
    expect(MAX_EMPHASIS_RUN_LENGTH).toBe(3);
    const ordinary = '******a****** and *****b*****';
    expect(guardMarkdownDepth(ordinary)).toBe(ordinary);
    const heavy = '*'.repeat(5000) + 'x' + '*'.repeat(5000);
    const g = guardMarkdownDepth(heavy);
    expect(g.startsWith('***&#42;')).toBe(true);
    expect(g).toMatch(/\*\*\*(&#42;)+$/);
  });
  it('emphasis nested thousands deep stops nesting at the cap instead of overflowing the stack', () => {
    const text = '*a '.repeat(5000) + 'x' + ' b*'.repeat(5000);
    expect(() => marked.parse(text)).toThrow(RangeError);
    let html = '';
    expect(timed(() => (html = renderMarkdown(text)))).toBeLessThan(1000);
    expect(html).not.toBe(escapeFallback(text));
    expect(html.match(/<em>/g)?.length).toBeLessThanOrEqual(MAX_EMPHASIS_RUNS_PER_PARAGRAPH);
  });
  it('a message cannot spend the budget again paragraph by paragraph: 60 paragraphs at the cap (240 KB) stay fast', () => {
    // Each paragraph alone is allowed 1,000 runs and takes about 0.2 s in marked; 60 of them took about 10 s.
    const text = Array.from({ length: 60 }, () => opener(1000)).join('\n\n');
    const ms = timed(() => renderMarkdown(text));
    expect(ms).toBeLessThan(2000);
  });
});

describe('the delimiter pass is linear', () => {
  // The pass maps every neutralised delimiter back to its line. One that looks the line up from the top each time costs
  // lines x delimiters: about 10 s for the first shape; the real pass takes milliseconds.
  it('100,000 lines of one paragraph, and other long shapes, stay under 1.5 s', () => {
    const lines = Array.from({ length: 100_000 }, () => '**a b').join('\n');
    expect(timed(() => guardMarkdownDepth(lines))).toBeLessThan(1500);
    const spans = ('`x` **a `' + 'y'.repeat(3) + '` ').repeat(60_000);
    expect(timed(() => guardMarkdownDepth(spans))).toBeLessThan(1500);
    const manyTicks = ('`'.repeat(1) + 'a ' + '``' + 'b ' + '```' + 'c ').repeat(20_000) + '**a '.repeat(3000);
    expect(timed(() => guardMarkdownDepth(manyTicks))).toBeLessThan(1500);
    const manyAngles = '<a '.repeat(100_000) + '**a '.repeat(3000);
    expect(timed(() => guardMarkdownDepth(manyAngles))).toBeLessThan(1500);
    const manyLinks = '](x '.repeat(100_000) + '**a '.repeat(3000);
    expect(timed(() => guardMarkdownDepth(manyLinks))).toBeLessThan(1500);
    const manyUrls = 'http://x_ '.repeat(100_000) + '**a '.repeat(3000);
    expect(timed(() => guardMarkdownDepth(manyUrls))).toBeLessThan(1500);
  });
});

describe('ordinary messages are returned as the very same string', () => {
  it('all the golden messages', () => {
    for (const [name, text] of Object.entries(MARKDOWN_CASES)) expect(guardMarkdownDepth(text), name).toBe(text);
  });
  it('20,000 generated ordinary messages (fixed seed)', () => {
    const rnd = mulberry32(2026);
    const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
    const words = ['hello', 'Echo', 'Sam', 'snake_case_name', 'a*b*c', '2*3', 'x_y', 'https://example.com/a_b', 'file_name.txt', 'the', 'quick', '**bold**', '*it*', '_em_', '__strong__', '~~gone~~', '`code *x*`', '[link](https://e.com/a_b)', '![i](u.png)', '<b>x</b>', '\\*lit\\*', '*', '**', '_', '~', '* * *', '1.', '>', '-'];
    const starts = ['', '', '', '# ', '## ', '- ', '* ', '1. ', '2. ', '> ', '>> ', '   ', '    ', '- [ ] ', '| '];
    const seps = [' ', ' ', ' ', '\n', '\n\n'];
    for (let n = 0; n < 20_000; n++) {
      let s = '';
      const lines = 1 + Math.floor(rnd() * 12);
      for (let l = 0; l < lines; l++) {
        s += pick(starts);
        const wc = 1 + Math.floor(rnd() * 14);
        for (let w = 0; w < wc; w++) s += pick(words) + pick(seps);
        s += rnd() < 0.1 ? '\n```\n*a _b\n```\n' : '\n';
      }
      expect(guardMarkdownDepth(s), JSON.stringify(s)).toBe(s);
    }
  });
  it('heavy paragraphs built from paired emphasis and snake_case words read the same as before (20 samples)', () => {
    const rnd = mulberry32(99);
    const pieces = ['**term**', '*it*', '_em_', '__st__', '~~del~~', '***both***', 'snake_case_x', 'a*b*c', 'word', 'x_y_z', '2*3*4', '**a *b* c**'];
    for (let n = 0; n < 20; n++) {
      let s = '';
      const count = 1100 + Math.floor(rnd() * 900);
      for (let k = 0; k < count; k++) s += pieces[Math.floor(rnd() * pieces.length)] + (rnd() < 0.15 ? '\n' : ' ');
      expect(decode(renderMarkdown(s)), `sample ${n}`).toBe(mainRender(s));
    }
  });
});
