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
    'tab indented code': '\t' + Q30,
    'indented code after a paragraph and blank line': 'text\n\n    ' + Q30,
    'fence in a list item': '- step\n    ```\n    ' + Q30 + '\n    ```',
    'fence in a list item, at two columns': '- step\n  ```\n  ' + Q30 + '\n  ```',
    'tilde fence in an ordered item': '1. step\n\n   ~~~\n   ' + Q30 + '\n   ~~~',
    'fence in a quote': '> ```\n> ' + Q30 + '\n> ```',
    'fence in a list item opened as a marker line': '- ```\n  ' + Q30 + '\n  ```',
    'a closer that is not one (inside a fence, after a quote marker)': '```\n> ```\n' + Q30 + '\n```',
    'a closer that is not one (indented four columns)': '```\n    ```\n' + Q30 + '\n```',
    'a quote fence that the quote ends': '> ```\n> code\n```\n' + Q30 + '\n```',
    'an indented fence line that is only text': '    ```\n\n```\n' + Q30 + '\n```',
    'a list fence closed at column 0': '- a\n  ```\n  code\n```\n' + Q30 + '\n```',
    'fence in a list that follows a paragraph': '> item\n    ```\ntext\n```\n' + Q30,
    'a marker line indented four columns after a list marker': '-     ' + Q30,
    'the same after a quote marker': '>     ' + Q30,
    'a stray closing tag': '<pre>\n</style>\n' + Q30,
    'html block': '<div>\n' + Q30 + '\n</div>',
    'html comment': '<!--\n' + Q30 + '\n-->',
    'pre block with a blank line': '<pre>\n\n' + Q30 + '\n</pre>',
    'a span (type 7) html block': '<span>\n' + Q30 + '\n</span>',
    'a custom element': '<my-element>\n' + Q30 + '\n</my-element>',
    'inline code on a deep line': '`' + '> '.repeat(30) + '` x',
    'a backtick in an info string': '```a`\n' + Q30 + '\n```',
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
