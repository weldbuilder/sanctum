import { describe, expect, it, vi, afterEach } from 'vitest';
import { marked } from 'marked';
import { MARKDOWN_CASES } from './markdownCases';
import { guardForRender, planGuard, MAX_CONTAINER_DEPTH } from './markdownGuard';

// No jsdom in this repo and DOMPurify has no sanitize() without a DOM: it is replaced by identity here, so these tests
// cover marked, the guard and the fallback's own escaping, not DOMPurify's filtering.
vi.mock('dompurify', () => ({ default: { sanitize: (html: string) => html } }));

import DOMPurify from 'dompurify';
import { renderMarkdown, escapeToHtml } from './markdown';

// The text with the backslash each over-limit marker needs (guardForRender writes it as a reference).
const guarded = (t: string) => guardForRender(t)?.text.replaceAll('&#8260;', '\\') ?? t;

const timed = <T,>(fn: () => T): [T, number] => {
  const t = performance.now();
  const r = fn();
  return [r, performance.now() - t];
};

describe('the three small messages that used to take the thread down', () => {
  const inputs: Record<string, string> = {
    'bullets x2000': '* '.repeat(2000) + 'x',
    'quotes x4000': '> '.repeat(4000) + 'x',
    'ordered x2000': '1. '.repeat(2000) + 'x',
  };
  for (const [name, text] of Object.entries(inputs)) {
    it(`${name} renders without throwing, quickly`, () => {
      const [html, ms] = timed(() => renderMarkdown(text));
      expect(html.length).toBeGreaterThan(0);
      expect(html).toContain('x');
      expect(ms).toBeLessThan(2000);
    });
  }
  it('the same inputs really do overflow marked without the guard', () => {
    expect(() => marked.parse('* '.repeat(2000) + 'x')).toThrow(RangeError);
  });
});

describe('the guard', () => {
  it('returns the very same string for every ordinary message', () => {
    for (const [name, text] of Object.entries(MARKDOWN_CASES)) {
      expect(guarded(text), name).toBe(text);
    }
  });
  it('leaves a stack of exactly the limit alone and escapes the next marker', () => {
    const ok = '> '.repeat(MAX_CONTAINER_DEPTH) + 'x';
    expect(guarded(ok)).toBe(ok);
    const over = '> '.repeat(MAX_CONTAINER_DEPTH + 1) + 'x';
    expect(guarded(over)).toBe('> '.repeat(MAX_CONTAINER_DEPTH) + '\\> x');
  });
  it('handles each marker kind and mixed stacks', () => {
    for (const m of ['*', '-', '+']) {
      expect(guarded(`${m} `.repeat(30) + 'x')).toBe(`${m} `.repeat(24) + `\\${m} ` + `${m} `.repeat(5) + 'x');
    }
    expect(guarded('1. '.repeat(26) + 'x')).toBe('1. '.repeat(24) + '1\\. 1. x');
    expect(guarded('1) '.repeat(26) + 'x')).toBe('1) '.repeat(24) + '1\\) 1) x');
    expect(guarded('>'.repeat(30))).toBe('>'.repeat(24) + '\\' + '>'.repeat(6));
    expect(guarded('>\t-\t1. '.repeat(10) + 'x')).toContain('\\');
  });
  it('neutralises a deep line in a fence too, and renderMarkdown puts the code back exactly as written', () => {
    const deep = '> '.repeat(40) + 'x';
    const fenced = '```\n' + deep + '\n```';
    expect(guarded(fenced)).toContain('\\>');
    expect(renderMarkdown(fenced)).toBe(marked.parse(fenced));
    expect(guarded('```\n```\n' + deep)).toContain('\\>');
  });
  it('leaves horizontal rules of any length alone', () => {
    for (const r of ['* * *', '- - -', '_ _ _', '* '.repeat(5000), '- '.repeat(5000).trimEnd(), '_ '.repeat(5000)]) {
      expect(guarded(r)).toBe(r);
    }
  });
  it('does not touch a marker that has no space after it', () => {
    const t = '*bold* ' + '-x '.repeat(40);
    expect(guarded(t)).toBe(t);
  });
  it('is linear: 1,000,000 markers and other long lines finish far under the bound', () => {
    const shapes: Record<string, string> = {
      'one line of 1,000,000 quote markers': '> '.repeat(1_000_000),
      'one line of 1,000,000 packed quote markers': '>'.repeat(1_000_000),
      'one rule line of 1,000,000 stars': '* '.repeat(1_000_000),
      // A guard that does work proportional to the lines (or text) seen so far on every line is quadratic on these:
      // tens of seconds at these sizes, against milliseconds for a single pass.
      '100,000 short lines': '> x\n'.repeat(100_000),
      '20,000 lines that each need a backslash': ('> '.repeat(25) + 'x\n').repeat(20_000),
      '20,000 CR-separated lines that each need a backslash': ('- '.repeat(25) + 'x\r').repeat(20_000),
      'a million spaces then a list marker': ' '.repeat(1_000_000) + '- x',
      'a million digits': '1'.repeat(1_000_000) + '. x',
    };
    for (const [name, text] of Object.entries(shapes)) {
      const [, ms] = timed(() => planGuard(text));
      expect(ms, name).toBeLessThan(1500);
    }
  });
});

describe('inputs that used to slip past the guard', () => {
  const rendersAsMarkdown = (t: string) => {
    const html = renderMarkdown(t);
    expect(html).not.toBe(escapeToHtml(t));
    expect(html).toMatch(/<(ul|ol|blockquote|p)>/);
  };
  it('lone carriage returns end a line, as they do for marked', () => {
    rendersAsMarkdown('hello\r' + '* '.repeat(3000) + 'x');
    expect(guarded('a\r' + '> '.repeat(30) + 'x')).toBe('a\r' + '> '.repeat(24) + '\\> '.repeat(1) + '> '.repeat(5) + 'x');
    expect(guarded('a\r\n' + '> '.repeat(30) + 'x')).toBe('a\r\n' + '> '.repeat(24) + '\\> '.repeat(1) + '> '.repeat(5) + 'x');
  });
  it('a backtick in a fence info string is not a fence', () => {
    rendersAsMarkdown('```a`\n' + '* '.repeat(3000) + 'x');
    expect(guarded('```a`\n' + D2())).toContain('\\');
  });
  it('a ``` inside an HTML block is not a fence', () => {
    rendersAsMarkdown('<div>\n```\n</div>\n\n' + '* '.repeat(3000) + 'x');
  });
  function D2() {
    return '> '.repeat(30) + 'x';
  }
});

describe('nesting under a list item', () => {
  // These lines are indented, so they used to be left for the plain-text fallback, which took 3 s to give up.
  const cases: Record<string, string> = {
    '3,000 markers indented four spaces under a list item': '- a\n    ' + '- '.repeat(3000) + 'x',
    'the same under a tab': '- a\n\t' + '- '.repeat(3000) + 'x',
    'a fence-looking line then 45,000 markers': '    ```\n' + '* '.repeat(45_000) + 'x',
  };
  for (const [name, text] of Object.entries(cases)) {
    it(`${name} is neutralised like any other`, () => {
      if (text.length < 20_000) expect(() => marked.parse(text)).toThrow(RangeError); // (marked alone needs 4 s for the big one)
      let html = '';
      const t = performance.now();
      expect(() => (html = renderMarkdown(text))).not.toThrow();
      expect(performance.now() - t).toBeLessThan(2000);
      expect(html).not.toBe(escapeToHtml(text));
    });
  }
});

describe('failure net', () => {
  afterEach(() => vi.restoreAllMocks());
  const hostile = '<img src=x onerror=alert(1)>\n<script>alert("x")</script> & \'quoted\' "double" </p>';

  it('escapes every HTML-significant character and turns newlines into <br>', () => {
    expect(escapeToHtml(`a&b<c>"d"'e'\nf\r\ng`)).toBe('a&amp;b&lt;c&gt;&quot;d&quot;&#39;e&#39;<br>f<br>g');
  });
  it('returns the message text, escaped, when parsing throws', () => {
    vi.spyOn(marked, 'parse').mockImplementation(() => {
      throw new RangeError('Maximum call stack size exceeded');
    });
    const html = renderMarkdown(hostile);
    expect(html).toBe(
      '&lt;img src=x onerror=alert(1)&gt;<br>&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;quoted&#39; &quot;double&quot; &lt;/p&gt;',
    );
    // Nothing but <br> is live markup.
    expect(html.replace(/<br>/g, '')).not.toMatch(/[<>"']/);
    expect(html).not.toMatch(/<img|<script/i);
  });
  it('is escaped before the sanitiser sees it, and survives a sanitiser that throws', () => {
    vi.spyOn(marked, 'parse').mockImplementation(() => {
      throw new Error('boom');
    });
    const seen: string[] = [];
    vi.spyOn(DOMPurify, 'sanitize').mockImplementation(((s: string) => {
      seen.push(s);
      throw new Error('sanitiser down');
    }) as never);
    const html = renderMarkdown(hostile);
    expect(seen.length).toBeGreaterThan(0);
    for (const s of seen) expect(s.replace(/<br>/g, '')).not.toMatch(/[<>]/);
    expect(html.replace(/<br>/g, '')).not.toMatch(/[<>]/);
  });
  it('an empty message is still an empty string', () => {
    expect(renderMarkdown('')).toBe('');
  });
});

describe('the stand-in for a neutralised marker', () => {
  const Q30 = '> '.repeat(30) + 'x';
  const N30 = '2) '.repeat(30) + 'x'; // an ordered marker other than 1 cannot interrupt a paragraph, so it can sit inside inline text
  const quotes = (html: string) => (html.match(/<blockquote>/g) || []).length;

  it('is chosen from numbers the message does not use, so it can never run out', () => {
    const base = Q30 + '\n';
    expect(guardForRender(base)?.text).toContain('&#8260;');
    // A message that already uses 8260 and 8261: the next free number is taken.
    const used = '&#8260; &#8261;\n' + base;
    const g = guardForRender(used)!;
    expect(g.text).toContain('&#8262;');
    expect(renderMarkdown(used)).toContain('&#8260; &#8261;'); // the message's own references are left as marked leaves them
    // The old guard switched itself off with 50 bytes (all ten 3-digit prefixes) or 3,000 references in a row.
    const prefixes = Array.from({ length: 10 }, (_, i) => `&#82${60 + i * 10}`).join(' ');
    expect(guardForRender(prefixes + '\n' + base)).not.toBeNull();
    const many = Array.from({ length: 3000 }, (_, i) => `&#${8000 + i};`).join('');
    const g2 = guardForRender(many + '\n\n' + base)!;
    expect(g2).not.toBeNull();
    expect(g2.text).toContain('&#11000;');
    const html = renderMarkdown(many + '\n\n' + base);
    expect(quotes(html)).toBe(24);
    expect(html).not.toMatch(/&#11000/);
  });
  it('cannot end up at the end of an address: it only ever follows the markers at the start of a line', () => {
    const text = 'see http://a.b/c_ and ftp://x.y/z*\n' + '2) '.repeat(30) + 'http://a.b/c_d_ www.example.com/x_';
    const html = renderMarkdown(text);
    expect(html).not.toMatch(/&#82\d\d/);
    const hrefs = (h: string) => [...h.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
    expect(hrefs(html)).toEqual(hrefs(marked.parse(text) as string)); // the same addresses main makes
  });
  it('is not needed when nothing is neutralised', () => {
    expect(guardForRender('plain text, **bold**, > quote and - list')).toBeNull();
  });
  it('removes only the exact reference it inserted, and never a person\'s own text', () => {
    const g = guardForRender(Q30)!;
    expect(g.restore('a&#8260;b')).toBe('ab');
    expect(g.restore('a&#8260b')).toBe('a&#8260b'); // no semicolon: not ours
    expect(g.restore('a&#8260')).toBe('a&#8260');
    expect(g.restore('a&#82601;b &#8261; &#826;')).toBe('a&#82601;b &#8261; &#826;');
    expect(g.restore('')).toBe('');
    // A reference typed without its semicolon, in raw HTML and in text, next to a 30-deep line, reads as main reads it.
    const typed = '<div>\n&#8260 x\n</div>\n\npara &#8260 and &#8260\n\n' + Q30;
    const html = renderMarkdown(typed);
    expect(html).toContain('<div>\n&#8260 x\n</div>');
    expect(html).toContain((marked.parse('para &#8260 and &#8260') as string).trim().replace(/^<p>|<\/p>$/g, ''));
  });
  it('is put back where marked shows the text as written: inline code, a link title, a link text and an HTML tag that cross lines', () => {
    const cases: Record<string, string> = {
      'inline code across lines': 'see `code\n' + N30 + '` here',
      'a link title across lines': '[a](http://example.com "title\n' + N30 + '") here',
      'an html tag across lines': 'a <span title="x\n' + N30 + '">b</span> c',
      'a fenced block': '```\n' + Q30 + '\n```',
      'an html block': '<div>\n' + Q30 + '\n</div>',
    };
    for (const [name, text] of Object.entries(cases)) {
      const html = renderMarkdown(text);
      expect(html, name).not.toMatch(/&#82\d\d/);
      if (name !== 'a link title across lines') expect(html, name).toBe(marked.parse(text));
    }
    // The title is restored too: the attribute carries the original text.
    const title = renderMarkdown(cases['a link title across lines']);
    expect(title).toContain('title="title\n' + N30.replace(/>/g, '&gt;'));
  });
  it('is a single pass: 25,000 neutralised lines in one code block take a fraction of the bound', () => {
    // A restore that finds one stand-in at a time and rebuilds the string takes about 25 s on this.
    const text = '```\n' + (Q30 + '\n').repeat(25_000) + '```';
    let html = '';
    expect(timed(() => (html = renderMarkdown(text)))[1]).toBeLessThan(4000); // about 0.3 s alone; the quadratic restore takes 24 s
    expect(html).toBe(marked.parse(text));
  });
});
