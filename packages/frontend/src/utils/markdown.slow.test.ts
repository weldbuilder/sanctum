import { describe, expect, it, vi } from 'vitest';
import { marked } from 'marked';
import { genEmph } from './markdownCorpus';
import { MARKDOWN_CASES } from './markdownCases';
import { MAX_EMPHASIS_BETWEEN, MAX_EMPHASIS_LOAD, MAX_EMPHASIS_RUN_LENGTH, MAX_STRIKE_LOAD, emphasisWouldBeSlow } from './markdownSlow';

// No jsdom here: DOMPurify is an identity function (see markdown.golden.test.ts), so what is compared is marked's output.
vi.mock('dompurify', () => ({ default: { sanitize: (html: string) => html } }));
import { escapeToHtml, renderMarkdown } from './markdown';

const mainRender = (text: string) => marked.parse(text) as string; // what the app drew before any of this existed
const timed = (fn: () => unknown): number => {
  const t = performance.now();
  fn();
  return performance.now() - t;
};
const lines = (n: number, f: (i: number) => string) => Array.from({ length: n }, (_, i) => f(i)).join('\n');
const W = 'garden tea rain note list step run code fix light stone river window letter morning quiet'.split(' ');
const w = (i: number) => W[i % W.length];

// Content a person sends. The detector must say no to every one, and the output must then be marked's own, byte for byte.
const ORDINARY: Record<string, () => string> = {
  'glossary of 1,500 terms': () => lines(1500, (i) => `**Term ${i}**: the *first* and *second* sense`),
  'glossary of 4,500 terms': () => lines(4500, (i) => `**Term ${i}**: the *first* and *second* sense`),
  'bullet list of 3,000 with bold, italic and strike': () => lines(3000, (i) => `- **Item ${i}** with *${w(i)}* and ~~old~~`),
  'bold list of 5,000': () => lines(5000, (i) => `- **Item ${i}** done`),
  'ordered list of 4,500 steps': () => lines(4500, (i) => `${i + 1}. **${w(i)}** then *${w(i + 1)}*`),
  'table of 3,000 rows with bold cells': () => '| a | b |\n|---|---|\n' + lines(3000, (i) => `| **k${i}** | *v${i}* |`),
  '443 KB changelog, no blank lines': () => lines(6000, (i) => `- **fix(core)**: ${w(i)} ${w(i + 3)} the ${w(i + 5)} handler no longer drops _${w(i)}_ (#${i})`),
  'member list of 1,200 with first_last@example.com': () => lines(1200, (i) => `- Member ${i}: first_last${i}@example.com`),
  'member list of 3,000 with first_last@example.com, no bullets': () => lines(3000, (i) => `Member ${i}: first_last${i}@example.com`),
  'snake_case technical paragraph': () => lines(2000, (i) => `call load_user_profile_${i} then save_user_profile_${i} and reset_cache_${i}`),
  'URL list with underscores and asterisks': () =>
    lines(1500, (i) => ['http', 'https', 'ftp'][i % 3] + `://files.example.com/pub/data_${i}_x/a*b*c_${i}?q=*`),
  '2*3*4 repeated 1,500 times': () => '2*3*4 '.repeat(1500),
  'chat log with *action* on 1,500 lines': () => lines(1500, (i) => `${i % 2 ? 'Sam' : 'Echo'}: *${w(i)} softly* and then ${w(i + 1)}`),
  'strikethrough-heavy text': () => lines(600, (i) => `~~${w(i)}~~ and ~${i} items near ~/path_${i} and ~~${w(i + 2)}~~`),
  'rule-of-3 emphasis repeated 1,000 times': () => lines(1000, () => '*foo**bar**baz* and **foo*bar**baz*'),
  'quoted glossary of 1,500 lines': () => lines(1500, (i) => `> **Term ${i}**: meaning ${w(i)}`),
  'bold, italic and strike words in one 6,000 word paragraph': () => Array.from({ length: 6000 }, (_, i) => (i % 5 === 0 ? `**${w(i)}**` : i % 7 === 0 ? `~~${w(i)}~~` : i % 3 === 0 ? `_${w(i)}_` : w(i))).join(' '),
  'a bulleted list of footnote stars, one unclosed per item': () => lines(3000, (i) => `- *Note ${i}: ${w(i)}`),
  'stars as bullets and dividers in one paragraph': () => lines(1500, (i) => `item ${i} * note ${'*'.repeat(30)} end`),
  'a C listing in a fence': () => '```c\n' + lines(3000, (i) => `int *p${i} = &x${i}; **argv ${i}`) + '\n```',
  'a C listing indented four spaces': () => 'Code:\n\n' + lines(3000, (i) => `    int *p${i} = &x${i}; **argv ${i}`),
  'inline code full of delimiters': () => lines(2000, (i) => `use \`*a _b **c ~d ${i}\` here and \`**\` there`),
};

describe('ordinary content is never flagged and is drawn exactly as marked alone draws it', () => {
  for (const [name, make] of Object.entries(ORDINARY)) {
    it(name, () => {
      const text = make();
      expect(emphasisWouldBeSlow(text)).toBe(false);
      expect(renderMarkdown(text)).toBe(mainRender(text));
    });
  }
  it('the 71 golden messages', () => {
    for (const [name, text] of Object.entries(MARKDOWN_CASES)) expect(emphasisWouldBeSlow(text), name).toBe(false);
  });
  it('300 messages from the emphasis-weighted generator (20 kinds, half of them large)', () => {
    let flagged = 0;
    for (let i = 0; i < 300; i++) if (emphasisWouldBeSlow(genEmph(i, i % 2 === 1))) flagged++;
    expect(flagged).toBe(0);
    // And 150 of the small ones come out exactly as marked draws them.
    for (let i = 0; i < 300; i += 2) {
      const text = genEmph(i, false);
      expect(renderMarkdown(text), `message ${i}`).toBe(mainRender(text));
    }
  });
});

describe('messages marked would spend seconds on are shown whole as plain text, in a fraction of a second', () => {
  // The marked-alone time on this machine is the second figure; every size is where it passes 1.5 s.
  const slow: Record<string, string> = {
    '"**a " x3500 (14 KB; 2.1 s)': '**a '.repeat(3500),
    '"***a " x3000 (15 KB; 2.9 s)': '***a '.repeat(3000),
    '"_a" x40000 (80 KB; 4.0 s)': '_a'.repeat(40_000),
    '"*a" x60000 (120 KB; 2.5 s)': '*a'.repeat(60_000),
    '"~a " x25000 (75 KB; 2.8 s)': '~a '.repeat(25_000),
    '"a " + "_" x25000 + " b" (25 KB; 2.0 s)': 'a ' + '_'.repeat(25_000) + ' b',
    '"**a _b " x3000 (21 KB; 2.3 s)': '**a _b '.repeat(3000),
    'nested "*a " x3500 + "x*" x3500 (17 KB)': '*a '.repeat(3500) + 'x*'.repeat(3500),
    '1,000 openers then 15,000 pairs (4.8 s)': '**a '.repeat(1000) + '*b* '.repeat(15_000),
    '"_a " + "a_a_a_" x8000 (48 KB; 1.2 s)': '_a ' + 'a_a_a_'.repeat(8000),
    '"*" x12000 + x + "*" x12000 (24 KB; throws)': '*'.repeat(12_000) + 'x' + '*'.repeat(12_000),
    'a paragraph inside a long, otherwise ordinary message': lines(500, (i) => `- **Item ${i}** done`) + '\n\n' + '**a '.repeat(3500),
  };
  for (const [name, text] of Object.entries(slow)) {
    it(name, () => {
      expect(emphasisWouldBeSlow(text)).toBe(true);
      let html = '';
      const ms = timed(() => (html = renderMarkdown(text)));
      expect(ms).toBeLessThan(300);
      expect(html).toBe(escapeToHtml(text));
    });
  }
});

describe('the rule, one piece at a time', () => {
  it('counts openers waiting at once times the runs, per delimiter: just under and just over the limit', () => {
    expect(MAX_EMPHASIS_LOAD).toBe(1_500_000);
    // Openers are counted in characters: 866 x `**` is 1,732 waiting x 866 runs = 1,499,912.
    expect(emphasisWouldBeSlow('**a '.repeat(866))).toBe(false);
    expect(emphasisWouldBeSlow('**a '.repeat(867))).toBe(true);
    expect(emphasisWouldBeSlow('_a '.repeat(1224))).toBe(false);
    expect(emphasisWouldBeSlow('_a '.repeat(1225))).toBe(true);
  });
  it('is far more tolerant of ~ (marked scans it cheaply)', () => {
    expect(MAX_STRIKE_LOAD).toBe(80_000_000);
    expect(emphasisWouldBeSlow('~a '.repeat(8000))).toBe(false);
    expect(emphasisWouldBeSlow('~a '.repeat(9000))).toBe(true);
  });
  it('paired runs cost nothing however many: peak stays at one', () => {
    expect(emphasisWouldBeSlow('**a** '.repeat(14_000))).toBe(false);
    expect(emphasisWouldBeSlow('*a* '.repeat(30_000))).toBe(false);
  });
  it('shallow nesting is free however many runs: 3 deep, a million times', () => {
    const text = '**a *b *c x* x* x** '.repeat(300_000);
    expect(emphasisWouldBeSlow(text)).toBe(false);
    expect(emphasisWouldBeSlow('**a *b *c *d '.repeat(100_000))).toBe(true); // openers that never close are another matter
  });
  it('emphasis nested deeper than the limit is flagged even though every run pairs', () => {
    expect(emphasisWouldBeSlow('*a '.repeat(900) + 'x' + ' b*'.repeat(900))).toBe(true);
    expect(emphasisWouldBeSlow('*a '.repeat(100) + 'x' + ' b*'.repeat(100))).toBe(false);
  });
  it('flags runs with text on both sides past MAX_EMPHASIS_BETWEEN, such as *a*a*a', () => {
    expect(MAX_EMPHASIS_BETWEEN).toBe(15_000);
    expect(emphasisWouldBeSlow('*a'.repeat(15_001))).toBe(false);
    expect(emphasisWouldBeSlow('*a'.repeat(15_002))).toBe(true);
  });
  it('flags a run longer than MAX_EMPHASIS_RUN_LENGTH, even between spaces', () => {
    expect(MAX_EMPHASIS_RUN_LENGTH).toBe(8000);
    expect(emphasisWouldBeSlow('a ' + '_'.repeat(8000) + ' b')).toBe(false);
    expect(emphasisWouldBeSlow('a ' + '_'.repeat(8001) + ' b')).toBe(true);
    expect(emphasisWouldBeSlow('a ' + '*'.repeat(8001) + ' b')).toBe(true);
  });
  it('counts a letter-to-letter underscore as 100 runs once an opener is waiting, and as nothing before one', () => {
    const snake = ' a_b_c'.repeat(8000);
    expect(emphasisWouldBeSlow(snake)).toBe(false);
    expect(emphasisWouldBeSlow('_a ' + snake)).toBe(true);
    expect(emphasisWouldBeSlow('*a ' + snake)).toBe(false); // an unrelated delimiter does not rescan underscores
  });
  it('a blank line starts a new unit; so do a list item and a heading', () => {
    const heavy = '**a '.repeat(600);
    expect(emphasisWouldBeSlow(heavy + '\n' + heavy)).toBe(true);
    expect(emphasisWouldBeSlow(heavy + '\n\n' + heavy)).toBe(false);
    expect(emphasisWouldBeSlow(heavy + '\n- ' + heavy)).toBe(false);
    expect(emphasisWouldBeSlow(heavy + '\n3. ' + heavy)).toBe(false);
    expect(emphasisWouldBeSlow(heavy + '\n## ' + heavy)).toBe(false);
    expect(emphasisWouldBeSlow(heavy + '\n    - ' + heavy)).toBe(true); // four spaces: still the same paragraph
  });
  it('lines that only look like a list item do not split a unit', () => {
    expect(emphasisWouldBeSlow('**a '.repeat(500) + '\n-x ' + '**a '.repeat(500))).toBe(true);
    expect(emphasisWouldBeSlow('**a '.repeat(500) + '\n1.x ' + '**a '.repeat(500))).toBe(true);
  });
  it('fenced code, indented code and inline code are not counted', () => {
    const heavy = '**a '.repeat(3500);
    expect(emphasisWouldBeSlow('```\n' + heavy + '\n```')).toBe(false);
    expect(emphasisWouldBeSlow('~~~\n' + heavy + '\n~~~')).toBe(false);
    expect(emphasisWouldBeSlow('```js\n' + heavy + '\n```\n' + heavy)).toBe(true); // counted again after the fence
    expect(emphasisWouldBeSlow('```a`\n' + heavy)).toBe(true); // a backtick in the info string: not a fence
    expect(emphasisWouldBeSlow('text\n\n    ' + heavy)).toBe(false);
    expect(emphasisWouldBeSlow('text\n    ' + heavy)).toBe(true); // a continuation line, not code
    expect(emphasisWouldBeSlow('- item\n\n    ' + heavy)).toBe(true); // the item's own paragraph
    expect(emphasisWouldBeSlow('`' + heavy.replace(/\*\*a /g, '**a ') + '`')).toBe(false);
    expect(emphasisWouldBeSlow('`unclosed ' + heavy)).toBe(true);
  });
  it('handles lone CR and CRLF line breaks like LF', () => {
    const heavy = '**a '.repeat(600);
    expect(emphasisWouldBeSlow(heavy + '\r' + heavy)).toBe(true);
    expect(emphasisWouldBeSlow(heavy + '\r\n' + heavy)).toBe(true);
    expect(emphasisWouldBeSlow(heavy + '\r\n\r\n' + heavy)).toBe(false);
  });
  it('an empty or tiny message is fine', () => {
    for (const t of ['', ' ', '*', '**', '_', '\n\n', '```', '#', '- ']) expect(emphasisWouldBeSlow(t), JSON.stringify(t)).toBe(false);
  });
});

describe('the detector is one cheap linear pass', () => {
  it('takes well under the bound on 4 MB of ordinary text and of the shapes that fill its counters', () => {
    const base = Object.values(MARKDOWN_CASES).join('\n\n');
    const shapes: Record<string, string> = {
      'ordinary': base.repeat(Math.ceil(4_000_000 / base.length)),
      'paired bold': '**a** '.repeat(700_000),
      'one line of stars': '*'.repeat(4_000_000),
      'backtick spans': '`a` '.repeat(1_000_000),
      'many short lines': 'a\n'.repeat(2_000_000),
      'list items': '- *a\n'.repeat(800_000),
      'snake_case': 'a_b_c '.repeat(700_000),
    };
    for (const [name, text] of Object.entries(shapes)) expect(timed(() => emphasisWouldBeSlow(text)), name).toBeLessThan(1500);
  });
  it('a unit that grows without end (no blank line) is still one pass', () => {
    // Quadratic in the number of lines it has seen would take about 40 s here.
    const text = lines(300_000, (i) => `line ${i} with **bold** and *it* and snake_case_${i}`);
    expect(timed(() => emphasisWouldBeSlow(text))).toBeLessThan(1500);
  });
});
