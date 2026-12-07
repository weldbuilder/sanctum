import { describe, it, expect } from 'vitest';
import { cleanForSpeech, limitForSpeech, MAX_READ_ALOUD_INPUT } from './speech-text.js';

const say = cleanForSpeech;

describe('what read aloud says', () => {
  it('keeps emphasised words: "That is *not* what I meant" is spoken in full', () => {
    expect(say('That is *not* what I meant')).toBe('That is not what I meant');
    expect(say('That is **really** not _it_ at all')).toBe('That is really not it at all');
    expect(say('***all of it***')).toBe('all of it');
  });
  it('speaks stage directions, with a pause after one that opens the line', () => {
    expect(say('*smiles* Good morning')).toBe('smiles, Good morning');
    expect(say('*smiles.* Good morning')).toBe('smiles. Good morning');
    expect(say('Good morning *smiles*')).toBe('Good morning smiles');
    expect(say('**Note** keep it')).toBe('Note keep it'); // bold is not a stage direction
  });
  it('leaves maths alone: 2*3*4 and 5 * 3 = 15 reach the speech service intact', () => {
    expect(say('2*3*4')).toBe('2*3*4');
    expect(say('5 * 3 = 15')).toBe('5 * 3 = 15');
    expect(say('What is 6 *\t7?')).toBe('What is 6 * 7?');
    expect(say('x * y = z')).toBe('x * y = z');
  });
  it('keeps labels: "Price: $5" and "Note: bring a coat" are spoken in full', () => {
    expect(say('Price: $5')).toBe('Price: $5');
    expect(say('Note: bring a coat')).toBe('Note: bring a coat');
    expect(say('Echo: hello\nSam: hi')).toBe('Echo: hello\nSam: hi');
  });
  it('drops bullet markers and dividers, and keeps real symbols', () => {
    expect(say('- apples\n* pears\n+ plums\n• figs')).toBe('apples\npears\nplums\nfigs');
    expect(say('above\n---\nbelow')).toBe('above\n\nbelow'.replace('\n\n', '\n'));
    expect(say('a\n***\nb\n* * *\nc\n___\nd')).toBe('a\nb\nc\nd');
    expect(say('- 5 degrees')).toBe('- 5 degrees');
    expect(say('+1 for that')).toBe('+1 for that');
    expect(say('# Heading\n> quoted')).toBe('Heading\nquoted');
  });
  it('reads link text and not the address, including link text across two lines', () => {
    expect(say('See [the docs](https://example.com/a?b=1) now')).toBe('See the docs now');
    expect(say('See [the\ndocs](https://example.com) now')).toBe('See the\ndocs now');
    expect(say('![a picture](https://example.com/p.png) after')).toBe('after');
    expect(say('Go to https://example.com/x today')).toBe('Go to today');
  });
  it('does not read code blocks, and reads inline code as it is', () => {
    expect(say('before\n```js\nconst a = 2*3;\n```\nafter')).toBe('before\nafter');
    expect(say('run `npm test` now and `a*b`')).toBe('run npm test now and a*b');
    expect(say('```\nnever closed\nstill words')).toBe('never closed\nstill words');
  });
  it('is empty for nothing, and tolerates a private-use character in the text', () => {
    expect(say('')).toBe('');
    expect(say(undefined as unknown as string)).toBe('');
    expect(say('a\uE000 `b` \uE001c\uE002 *d*')).toBe('a b c d');
    expect(say('x \uE0000\uE001 `secret`')).toBe('x 0 secret'); // a message cannot forge the placeholder that holds code
  });
  it('keeps snake_case and a lone tilde, drops strike-through marks', () => {
    expect(say('use snake_case_name here')).toBe('use snake_case_name here');
    expect(say('about ~5 minutes, ~~not~~ 6')).toBe('about ~5 minutes, not 6');
  });
});

describe('limitForSpeech', () => {
  it('leaves text within the limit alone', () => {
    expect(limitForSpeech('short')).toBe('short');
    expect(MAX_READ_ALOUD_INPUT).toBe(100_000);
  });
  it('cuts to the limit', () => {
    expect(limitForSpeech('a'.repeat(50), 20)).toBe('a'.repeat(20));
    expect(limitForSpeech('😀'.repeat(20), 5)).toBe('😀'.repeat(2)); // not between the halves of a pair
  });
  it('closes a block open at the cut only when the whole text closes it, so the cleaner drops it', () => {
    const text = 'intro\n```\n' + 'code line\n'.repeat(10) + '```\nafter';
    const limited = limitForSpeech(text, 30);
    expect(limited.endsWith('\n```')).toBe(true);
    expect(say(limited)).toBe('intro');
    // The whole text never closes it: not a block, so the words before the cut are kept, and nothing is added.
    const unclosed = 'intro\n```\n' + 'words in the open\n'.repeat(10);
    const kept = limitForSpeech(unclosed, 30);
    expect(kept).toBe(unclosed.slice(0, 30));
    expect(say(kept)).toContain('words in the');
  });
  it('cuts a closing mark that straddles the cut back to its start', () => {
    const text = 'a\n```\nx\n```\nafter more text';
    const at = text.lastIndexOf('```');
    for (const cut of [at + 1, at + 2]) {
      const limited = limitForSpeech(text, cut);
      expect(limited).toBe(text.slice(0, at) + '\n```'); // cut back to the start of the mark, then closed
      expect(say(limited)).toBe('a');
    }
  });
  it('on an even count, a mark starting in the last two characters is cut off', () => {
    const text = 'hello world ```js\ncode\n```\nrest';
    const at = text.indexOf('```');
    for (const cut of [at + 1, at + 2]) expect(limitForSpeech(text, cut)).toBe('hello world ');
    expect(limitForSpeech(text, at)).toBe('hello world ');
  });
  it('takes trailing backticks off before the added closing mark', () => {
    const text = '```\ncode ``\n```\nafter';
    const limited = limitForSpeech(text, 11);
    expect(limited).toBe('```\ncode \n```');
  });
});

// ── Speed: absolute bounds, sized so a quadratic rule fails by more than five times and stalls for tens of seconds, not minutes. ──
const BOUND_MS = 3000;
function timed(input: string): number {
  const t = performance.now();
  cleanForSpeech(input);
  return performance.now() - t;
}
describe('every rule is linear (no stall, no stack overflow)', () => {
  const big = 1_000_000; // marks on one line: deep enough to overflow a stack if a rule recurses or repeats a group
  const quad = 150_000; // runs a quadratic rule would take tens of seconds on
  const shapes: Record<string, string> = {
    'a line of a million stars': '*'.repeat(big),
    'a line of a million underscores': '_'.repeat(big),
    'a line of a million tildes': '~'.repeat(big),
    'a million dashes (a divider)': '-'.repeat(big),
    'stars with a blank between each': '* '.repeat(big / 2),
    'a list marker repeated': '* '.repeat(big / 2) + 'x',
    'dash list markers': '- '.repeat(big / 2) + 'x',
    'a long run of opening brackets': '['.repeat(quad),
    'brackets that close and open again': '[a]'.repeat(big / 3),
    'brackets with an address that never ends': '[a](' + '[b](c'.repeat(big / 6),
    'a run of [ then ]( and no )': '['.repeat(quad) + '](',
    'a run of [ then a ] that no ( follows': '['.repeat(big) + ']x](', // a start that cannot make a link must not be rescanned from the next [
    'links that all close': '[a](b)'.repeat(big / 6),
    'pictures': '![a](b)'.repeat(big / 7),
    'blanks before and after one star': '1' + ' '.repeat(quad) + '*' + ' '.repeat(quad) + '2',
    'tabs between digits and stars': '1\t*\t'.repeat(big / 4),
    'a digit, a star, and a long run of blanks, again and again': ('1' + ' '.repeat(500) + '*' + ' '.repeat(500)).repeat(big / 1001),
    'a million backticks': '`'.repeat(big),
    'fence marks': '```'.repeat(big / 3),
    'inline code pairs with no line break': '`a`b'.repeat(big / 4),
    'backtick then text with no end': '`' + 'a'.repeat(big),
    'a million blanks': ' '.repeat(big),
    'a million line breaks': '\n'.repeat(big),
    'a million hash marks': '#'.repeat(big),
    'a million quote marks': '>'.repeat(big),
    'a million addresses': 'http://'.repeat(big / 7),
    'private-use characters': '\uE000\uE001'.repeat(big / 2),
  };
  for (const [name, text] of Object.entries(shapes)) {
    it(`${name}`, () => {
      expect(timed(text)).toBeLessThan(BOUND_MS);
    });
  }
  it('limitForSpeech on the same shapes', () => {
    for (const text of ['`'.repeat(big), '```'.repeat(big / 3), 'a\n```\n'.repeat(big / 6)]) {
      const t = performance.now();
      limitForSpeech(text);
      expect(performance.now() - t).toBeLessThan(BOUND_MS);
    }
  });
});

// ── Equivalence with plain references kept here, on fixed seeds. ──
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const pick = <T,>(r: () => number, items: readonly T[]): T => items[Math.floor(r() * items.length)];
function randomString(r: () => number, alphabet: readonly string[], maxLen: number): string {
  const n = Math.floor(r() * (maxLen + 1));
  let s = '';
  for (let i = 0; i < n; i++) s += pick(r, alphabet);
  return s;
}
const N = 20_000;

describe('equivalence with plain references (fixed seed, 20,000 strings each)', () => {
  it('links and pictures: the same as the one-line regular expression, on small inputs where it is cheap', () => {
    const r = rng(1234);
    const alphabet = ['[', ']', '(', ')', '!', 'a', 'b', ' ', '\n', '[', ']'];
    for (let i = 0; i < N; i++) {
      // a first letter that no other rule reads, and nothing the later rules would touch, so only the link rule shows
      const body = 'x' + randomString(r, alphabet, 16);
      const reference = body.replace(/(!?)\[([^\]]*)\]\(([^)]*)\)/g, (_m, bang: string, label: string) => (bang ? '' : label));
      const expected = reference.replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{2,}/g, '\n').trim();
      expect(cleanForSpeech(body), JSON.stringify(body)).toBe(expected);
    }
  });

  it('a star between numbers stays and the others go: the same as the unbounded look-behind, on small inputs', () => {
    const r = rng(99);
    const alphabet = ['1', '7', '*', '*', ' ', '\t', 'a'];
    for (let i = 0; i < N; i++) {
      const body = 'a' + randomString(r, alphabet, 14);
      // Reference: a star is arithmetic when a digit then only blanks come before it and only blanks then a digit come after it.
      let expected = '';
      for (let k = 0; k < body.length; k++) {
        if (body[k] !== '*') { expected += body[k]; continue; }
        const arithmetic = /\d[ \t]*$/.test(body.slice(0, k)) && /^[ \t]*\d/.test(body.slice(k + 1));
        if (arithmetic) { expected += '*'; continue; }
        // not arithmetic: a run of stars is kept only when it stands alone between blanks
        let a = k; while (a > 0 && body[a - 1] === '*') a--;
        let b = k; while (b + 1 < body.length && body[b + 1] === '*') b++;
        const blankBefore = a === 0 || body[a - 1] === ' ' || body[a - 1] === '\t';
        const blankAfter = b === body.length - 1 || body[b + 1] === ' ' || body[b + 1] === '\t';
        if (blankBefore && blankAfter) expected += '*';
      }
      expected = expected.replace(/[ \t]+/g, ' ').trim();
      expect(cleanForSpeech(body), JSON.stringify(body)).toBe(expected);
    }
  });

  // Words that are code or not, by an independent walk over the whole text, so the cut can be judged.
  it('limitForSpeech: no word of a closed block is ever read, and no word outside one is lost before the cut', () => {
    const r = rng(2026);
    const tokens = ['```', '```', '`', '\n', ' '];
    for (let i = 0; i < N; i++) {
      let text = '';
      const words: { id: string; start: number; end: number }[] = [];
      const n = 3 + Math.floor(r() * 22);
      for (let k = 0; k < n; k++) {
        if (r() < 0.45) { const id = `w${k}x`; words.push({ id, start: text.length, end: text.length + id.length }); text += id; }
        else text += pick(r, tokens);
      }
      // the marks, paired left to right as the cleaner pairs them
      const pairs: [number, number][] = [];
      let unclosedFrom = -1;
      for (let at = text.indexOf('```'); at !== -1;) {
        const close = text.indexOf('```', at + 3);
        if (close === -1) { unclosedFrom = at; break; }
        pairs.push([at, close + 3]);
        at = text.indexOf('```', close + 3);
      }
      const inBlock = (w: { start: number }) => pairs.some(([a, b]) => w.start >= a && w.start < b);
      const max = 1 + Math.floor(r() * (text.length + 2));
      const limited = limitForSpeech(text, max);
      const said = cleanForSpeech(limited);
      for (const w of words) {
        const inside = inBlock(w);
        const has = said.includes(w.id);
        if (inside) expect(has, `block word ${w.id} read; text=${JSON.stringify(text)} max=${max} limited=${JSON.stringify(limited)}`).toBe(false);
        // A word that ends at least 3 characters before the cut is outside any mark the cut could move, so it must be read.
        else if (w.end <= max - 3) expect(has, `word ${w.id} lost; text=${JSON.stringify(text)} max=${max} limited=${JSON.stringify(limited)}`).toBe(true);
      }
      expect(limited.length).toBeLessThanOrEqual(max + 4);
      void unclosedFrom;
    }
  });
});
