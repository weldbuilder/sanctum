import { describe, expect, it, vi, afterEach } from 'vitest';
import { marked } from 'marked';
import { MARKDOWN_CASES } from './markdownCases';
import { guardMarkdownDepth, MAX_CONTAINER_DEPTH } from './markdownGuard';

// No jsdom in this repo and DOMPurify has no sanitize() without a DOM: it is replaced by identity here, so these tests
// cover marked, the guard and the fallback's own escaping, not DOMPurify's filtering.
vi.mock('dompurify', () => ({ default: { sanitize: (html: string) => html } }));

import DOMPurify from 'dompurify';
import { renderMarkdown, escapeToHtml } from './markdown';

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

describe('guardMarkdownDepth', () => {
  it('returns the very same string for every ordinary message', () => {
    for (const [name, text] of Object.entries(MARKDOWN_CASES)) {
      expect(guardMarkdownDepth(text), name).toBe(text);
    }
  });
  it('leaves a stack of exactly the limit alone and escapes the next marker', () => {
    const ok = '> '.repeat(MAX_CONTAINER_DEPTH) + 'x';
    expect(guardMarkdownDepth(ok)).toBe(ok);
    const over = '> '.repeat(MAX_CONTAINER_DEPTH + 1) + 'x';
    expect(guardMarkdownDepth(over)).toBe('> '.repeat(MAX_CONTAINER_DEPTH) + '\\> x');
  });
  it('handles each marker kind and mixed stacks', () => {
    for (const m of ['*', '-', '+']) {
      expect(guardMarkdownDepth(`${m} `.repeat(30) + 'x')).toBe(`${m} `.repeat(24) + `\\${m} ` + `${m} `.repeat(5) + 'x');
    }
    expect(guardMarkdownDepth('1. '.repeat(26) + 'x')).toBe('1. '.repeat(24) + '1\\. 1. x');
    expect(guardMarkdownDepth('1) '.repeat(26) + 'x')).toBe('1) '.repeat(24) + '1\\) 1) x');
    expect(guardMarkdownDepth('>'.repeat(30))).toBe('>'.repeat(24) + '\\' + '>'.repeat(6));
    expect(guardMarkdownDepth('>\t-\t1. '.repeat(10) + 'x')).toContain('\\');
  });
  it('skips lines inside code fences, and resumes after them', () => {
    const deep = '> '.repeat(40) + 'x';
    const fenced = '```\n' + deep + '\n```';
    expect(guardMarkdownDepth(fenced)).toBe(fenced);
    const tilde = '~~~~\n' + deep + '\n~~~~';
    expect(guardMarkdownDepth(tilde)).toBe(tilde);
    expect(guardMarkdownDepth('```\n```\n' + deep)).toContain('\\>');
  });
  it('leaves horizontal rules of any length alone', () => {
    for (const r of ['* * *', '- - -', '_ _ _', '* '.repeat(5000), '- '.repeat(5000).trimEnd(), '_ '.repeat(5000)]) {
      expect(guardMarkdownDepth(r)).toBe(r);
    }
  });
  it('does not touch a marker that has no space after it', () => {
    const t = '*bold* ' + '-x '.repeat(40);
    expect(guardMarkdownDepth(t)).toBe(t);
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
      const [, ms] = timed(() => guardMarkdownDepth(text));
      expect(ms, name).toBeLessThan(1500);
    }
  });
});

describe('the guard never writes a backslash into code or raw HTML', () => {
  const D = '> '.repeat(30) + 'x';
  it('leaves 4-space and tab indented code alone', () => {
    for (const code of ['    ' + '* '.repeat(30) + 'x', '\t' + D, 'text\n\n    ' + D, '- item\n\n      ' + '- '.repeat(30) + 'x']) {
      expect(guardMarkdownDepth(code)).toBe(code);
    }
    const html = renderMarkdown('    ' + '* '.repeat(30) + 'x');
    expect(html).toContain('<pre><code>');
    expect(html).not.toContain('\\');
  });
  it('leaves a fence nested in a list item or a quote alone, at any indentation', () => {
    const cases = [
      '- step\n    ```\n    ' + D + '\n    ```',
      '- step\n  ```\n  ' + D + '\n  ```',
      '1. step\n\n   ~~~\n   ' + D + '\n   ~~~',
      '> ```\n> ' + D + '\n> ```',
      '- ```\n  ' + D + '\n  ```',
    ];
    for (const c of cases) expect(guardMarkdownDepth(c), c).toBe(c);
    expect(renderMarkdown(cases[0])).not.toContain('\\>');
  });
  it('still guards the line after such a fence has closed', () => {
    const t = '- step\n    ```\n    code\n    ```\n' + D;
    expect(guardMarkdownDepth(t)).toContain('\\>');
  });
  it('leaves HTML blocks alone and does not let a ``` inside one swallow the rest', () => {
    const block = '<div>\n' + D + '\n</div>';
    expect(guardMarkdownDepth(block)).toBe(block);
    const t = '<div>\n```\n</div>\n\n' + '* '.repeat(3000) + 'x';
    expect(guardMarkdownDepth(t)).toContain('\\*');
    expect(renderMarkdown(t)).toContain('<ul>');
    const comment = '<!--\n```\n-->\n' + D;
    expect(guardMarkdownDepth(comment)).toContain('\\>');
    const pre = '<pre>\n```\n\n' + D + '\n</pre>\n' + D;
    expect(guardMarkdownDepth(pre)).toContain('</pre>\n' + '> '.repeat(24) + '\\> ');
    expect(guardMarkdownDepth(pre).split('\\').length).toBe(2);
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
    expect(guardMarkdownDepth('a\r' + '> '.repeat(30) + 'x')).toBe('a\r' + '> '.repeat(24) + '\\> '.repeat(1) + '> '.repeat(5) + 'x');
    expect(guardMarkdownDepth('a\r\n' + '> '.repeat(30) + 'x')).toBe('a\r\n' + '> '.repeat(24) + '\\> '.repeat(1) + '> '.repeat(5) + 'x');
  });
  it('a backtick in a fence info string is not a fence', () => {
    rendersAsMarkdown('```a`\n' + '* '.repeat(3000) + 'x');
    expect(guardMarkdownDepth('```a`\n' + D2())).toContain('\\');
    expect(guardMarkdownDepth('~~~a`\n' + D2())).toBe('~~~a`\n' + D2());
  });
  it('a run of delimiters around a letter no longer overflows marked', () => {
    for (const text of ['*'.repeat(6000) + 'x' + '*'.repeat(6000), '_'.repeat(10000) + 'x' + '_'.repeat(10000)]) {
      expect(() => marked.parse(text)).toThrow(RangeError);
      const html = renderMarkdown(text);
      expect(html).not.toBe(escapeToHtml(text));
      expect(html).toContain('x');
    }
  });
  it('a ``` inside an HTML block is not a fence', () => {
    rendersAsMarkdown('<div>\n```\n</div>\n\n' + '* '.repeat(3000) + 'x');
  });
  function D2() {
    return '> '.repeat(30) + 'x';
  }
});

describe('inputs the guard still cannot save: renderMarkdown shows them as escaped text instead of throwing', () => {
  const cases: Record<string, string> = {
    'nesting by indentation (3,000 markers indented four spaces under a list item)': '- a\n    ' + '- '.repeat(3000) + 'x',
    'the same under a tab': '- a\n\t' + '- '.repeat(3000) + 'x',
  };
  for (const [name, text] of Object.entries(cases)) {
    it(name, () => {
      expect(() => marked.parse(guardMarkdownDepth(text))).toThrow(RangeError);
      let html = '';
      expect(() => (html = renderMarkdown(text))).not.toThrow();
      expect(html).toBe(escapeToHtml(text));
      expect(html.replace(/<br>/g, '')).not.toMatch(/[<>"']/);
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
