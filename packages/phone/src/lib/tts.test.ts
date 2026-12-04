import { describe, it, expect } from 'vitest';
import { cleanForTTS } from './tts';
import { cleanForSpeech } from '../../../backend/src/services/speech-text';
import { speakableText, speakableTextOrEmpty, stripFileBlocks, stripMarkdownImages } from './read-aloud';

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

describe('the phone cleaner says what the server cleaner says', () => {
  it('on the sentences the owner named', () => {
    for (const [said, heard] of [
      ['That is *not* what I meant', 'That is not what I meant'],
      ['*smiles* Good morning', 'smiles, Good morning'],
      ['2*3*4 and 5 * 3 = 15', '2*3*4 and 5 * 3 = 15'],
      ['Price: $5\nNote: bring a coat', 'Price: $5\nNote: bring a coat'],
      ['- apples\n---\n- 5 degrees\n+1 for that', 'apples\n- 5 degrees\n+1 for that'],
      ['See [the\ndocs](https://example.com) now', 'See the\ndocs now'],
      ['a\n```\nsecret\n```\nb', 'a\nb'],
    ]) expect(cleanForTTS(said), said).toBe(heard);
  });
  it('on 20,000 random strings of marks, words and brackets (fixed seed)', () => {
    const r = rng(7);
    const parts = ['*', '**', '_', '`', '```', '[', ']', '(', ')', '!', ' ', '\t', '\n', '-', '+', '#', '>', '1', '2', 'a', 'word', 'https://x.io/a', ':', '~', '•'];
    for (let i = 0; i < 20_000; i++) {
      let s = '';
      const n = Math.floor(r() * 18);
      for (let k = 0; k < n; k++) s += parts[Math.floor(r() * parts.length)];
      expect(cleanForTTS(s), JSON.stringify(s)).toBe(cleanForSpeech(s));
    }
  });
});

describe('what is speakable', () => {
  it('drops pictures and attachments, keeps the words', () => {
    expect(speakableText('Look ![a cat](https://x.io/c.png) at this')).toBe('Look at this');
    expect(speakableText('Here [IMG]:/api/files/abc.png')).toBe('Here');
    expect(speakableText('[FILE:notes.txt]: some long text\nmore')).toBe('');
    expect(speakableText('words [VOICE]:/api/files/n.mp3 end')).toBe('words');
    expect(speakableText('words [IMG]:/a.png and then [FILE:b.txt]: x')).toBe('words');
  });
  it('a message of only pictures, code or dividers has nothing to read', () => {
    for (const none of ['', '   ', '![x](y)', '```\ncode\n```', '---', '[IMG]:/a.png']) expect(speakableText(none), none).toBe('');
  });
  it('a throw means no read aloud for that message, never a broken thread', () => {
    expect(speakableTextOrEmpty(undefined as unknown as string)).toBe('');
    expect(speakableTextOrEmpty({ toString() { throw new Error('boom'); } } as unknown as string)).toBe('');
    expect(speakableTextOrEmpty('hello *there*')).toBe('hello there');
  });
});

describe('every rule is linear (these run on every bubble that draws)', () => {
  const bound = 3000;
  const time = (fn: () => unknown) => { const t = performance.now(); fn(); return performance.now() - t; };
  it('pictures and file markers on heaps of brackets', () => {
    const quad = 150_000;
    for (const text of ['['.repeat(quad), '!['.repeat(quad), '![a]('.repeat(quad / 2), '['.repeat(quad) + '](', '[IMG]:'.repeat(quad / 3), '[FILE:'.repeat(quad / 3), '[a]'.repeat(quad), '[FILE:x]: '.repeat(quad / 5) + '[', 'a'.repeat(quad) + '[IMG]:' + '['.repeat(quad)]) {
      expect(time(() => stripMarkdownImages(text))).toBeLessThan(bound);
      expect(time(() => stripFileBlocks(text))).toBeLessThan(bound);
      expect(time(() => speakableText(text))).toBeLessThan(bound);
    }
  });
  it('the cleaner on a million marks', () => {
    for (const text of ['*'.repeat(1_000_000), '* '.repeat(500_000), '`'.repeat(1_000_000), '_'.repeat(1_000_000)]) expect(time(() => cleanForTTS(text))).toBeLessThan(bound);
  });
});
