import { describe, expect, it, vi } from 'vitest';
import { marked } from 'marked';

// No jsdom here: DOMPurify is an identity function (see markdown.golden.test.ts), so what is compared is marked's output.
vi.mock('dompurify', () => ({ default: { sanitize: (html: string) => html } }));
import { renderMarkdown } from './markdown';

// The guard puts a backslash (or a plain character) where a message stacks too many markers. Whatever marked decides is
// code must still be shown exactly as written. These tests compare every <code> body (fenced, indented and inline code) with what
// marked alone makes of the same message, and fail on any difference.
const bodies = (html: string) => [...html.matchAll(/<code(?:\s[^>]*)?>([\s\S]*?)<\/code>/g)].map((m) => m[1]);
const mainRender = (text: string) => marked.parse(text) as string;
const Q30 = '> '.repeat(30) + 'x';
const S30 = '* '.repeat(30) + 'x';

function expectCodeUntouched(text: string) {
  const html = renderMarkdown(text);
  expect(bodies(html), JSON.stringify(text.slice(0, 120))).toEqual(bodies(mainRender(text)));
  expect(html).not.toMatch(/&#82\d\d/); // no stand-in is left over, with or without its semicolon
}

describe('a marker over the nesting limit never shows up in code', () => {
  const repros: Record<string, string> = {
    'indented code': '    ' + S30,
    'fence in a list item': '- step\n    ```\n    ' + Q30 + '\n    ```',
    'a backtick in an info string': '```a`\n' + Q30 + '\n```',
    'html block': '<div>\n' + Q30 + '\n</div>',
    'inline code on a deep line': '`' + '> '.repeat(30) + '` x',
  };
  for (const [name, text] of Object.entries(repros)) {
    it(name, () => expectCodeUntouched(text));
  }
  it('raw HTML is shown exactly as marked alone shows it', () => {
    for (const text of ['<div>\n' + Q30 + '\n</div>', '<!--\n' + Q30 + '\n-->', '<pre>\n\n' + Q30 + '\n</pre>', '<span>\n' + Q30 + '\n</span>', '<my-element>\n' + Q30 + '\n</my-element>']) {
      expect(renderMarkdown(text)).toBe(mainRender(text));
    }
  });
  it('a line over the limit outside code is still neutralised', () => {
    const html = renderMarkdown('text\n\n' + Q30);
    expect(html).toContain('<blockquote>');
    expect(html.match(/<blockquote>/g)?.length).toBe(24);
    expect(html).toContain('&gt; x'); // the 25th marker is drawn as a character
  });
});

describe('a generated corpus', () => {
  it('shows no neutralised marker inside code in 4,000 messages that mix fences, indented code, HTML, lists and quotes', () => {
    let seed = 7;
    const rnd = () => {
      seed |= 0;
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
    const deep = (m: string) => m.repeat(25 + Math.floor(rnd() * 8)) + 'x';
    const indents = ['', '', ' ', '  ', '   ', '    ', '      ', '\t'];
    const prefixes = ['', '', '', '> ', '>', '- ', '* ', '1. ', '- > ', '> - ', '>     ', '-     '];
    const lines = [
      () => '```', () => '```js', () => '```a`', () => '~~~', () => '~~~~', () => '    ```', () => '> ```', () => '- ```',
      () => '<div>', () => '</div>', () => '<pre>', () => '</pre>', () => '</style>', () => '<span>', () => '<!--', () => '-->', () => '<?x', () => '<![CDATA[', () => '<!DOCTYPE html>',
      () => '', () => '', () => 'text', () => 'code', () => 'see http://x.y/z_', () => 'www.a.com/b*', () => 'a_b@c.org*', () => '`inline`', () => '    indented', () => '# head', () => '---',
      () => deep('> '), () => deep('* '), () => deep('- '), () => deep('1. '), () => deep('>'), () => deep('1) '), () => deep('+ '),
    ];
    for (let n = 0; n < 4000; n++) {
      const count = 3 + Math.floor(rnd() * 10);
      const doc = Array.from({ length: count }, () => pick(indents) + pick(prefixes) + pick(lines)()).join(pick(['\n', '\n', '\r\n', '\r']));
      let main = '';
      try {
        main = mainRender(doc);
      } catch {
        continue; // marked alone could not draw it
      }
      const html = renderMarkdown(doc);
      expect(bodies(html), JSON.stringify(doc)).toEqual(bodies(main));
    }
  });
});
