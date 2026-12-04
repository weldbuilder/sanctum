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
      'one million short lines': '> x\n'.repeat(1_000_000),
      'a million spaces then a list marker': ' '.repeat(1_000_000) + '- x',
      'a million digits': '1'.repeat(1_000_000) + '. x',
    };
    for (const [name, text] of Object.entries(shapes)) {
      const [, ms] = timed(() => guardMarkdownDepth(text));
      expect(ms, name).toBeLessThan(1500);
    }
  });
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
