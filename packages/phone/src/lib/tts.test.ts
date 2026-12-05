import { describe, it, expect } from 'vitest';
import { cleanForTTS } from './tts';
import { cleanForSpeech, limitForSpeech } from '../../../backend/src/services/speech-text';
import { speakableText, speakableTextOrEmpty, stripFileBlocks, stripMarkdownImages, textToSend } from './read-aloud';
import { toPhoneMessage } from '../aerie/adapter';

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

describe('private-use characters in a message', () => {
  it('are taken out first, so a message cannot forge the placeholders the cleaner holds code in', () => {
    expect(cleanForTTS('a\uE000 `b` \uE001c\uE002 *d*')).toBe('a b c d');
    expect(cleanForTTS('x \uE0000\uE001 `secret`')).toBe('x 0 secret');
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

describe('what the phone posts is what the rooms post, so the server speaks the same words', () => {
  const row = (content: string) => ({ id: 'm', thread_id: 't', role: 'companion', content, content_type: 'text', metadata: null, created_at: '2026-01-01T00:00:00Z', platform: 'web' }) as never;
  it('the examples that were read differently: __init__, *args, ls *.txt', () => {
    for (const text of ['__init__', 'pass *args and **kwargs', 'run ls *.txt now', 'snake_case_name']) {
      const posted = textToSend(toPhoneMessage(row(text)).content, toPhoneMessage(row(text)).attachmentTail);
      expect(cleanForSpeech(posted), text).toBe(cleanForSpeech(text));
    }
  });
  it('on 20,000 random messages (fixed seed), with and without an attachment, once cleaned by the server', () => {
    const r = rng(31);
    const parts = ['*', '**', '_', '__', '`', '```', '[', ']', '(', ')', '!', ' ', '\n', '-', '+', '#', '>', '1', 'a', 'init', '.txt', 'args', 'https://x.io/a'];
    for (let i = 0; i < 20_000; i++) {
      let s = '';
      const n = Math.floor(r() * 14);
      for (let k = 0; k < n; k++) s += parts[Math.floor(r() * parts.length)];
      const withFile = i % 3 === 0;
      const metadata = withFile ? { attachments: [{ contentType: 'image', url: '/api/files/p.png' }] } : null;
      const m = toPhoneMessage({ ...(row(s) as object), metadata } as never);
      expect(cleanForSpeech(textToSend(m.content, m.attachmentTail)), JSON.stringify(s)).toBe(cleanForSpeech(withFile ? s : s.trim())); // the adapter trims the edges of a message with no attachment before the bubble sees it: the only difference
    }
  });
});

describe('a code block that crosses a cut point is never read, whatever the cut', () => {
  it('what the phone posts, cleaned the way the server cleans a post (its 100,000-character look, then the cleaner), is what the full message gives', async () => {
    const { createReader } = await import('./read-aloud-player');
    const posted: string[] = [];
    const reader = createReader({ fetchSpeech: async (t) => { posted.push(t); return { ok: false, status: 503, blob: async () => new Blob() }; }, makeAudio: () => { throw new Error('unused'); } });
    const lead = 'Here is the file:\n';
    // the block crosses 20,000 (where the phone used to cut), 100,000 (where the server cuts), and ends well after both
    for (const codeLines of [1_000, 2_500, 5_800, 9_000, 12_000]) {
      const message = lead + '```js\n' + 'const secretValue = computeSomething(0);\n'.repeat(codeLines) + '```\nAnd that is the summary.';
      posted.length = 0;
      await reader.start('m' + codeLines, textToSend(message));
      reader.dismiss();
      const heard = cleanForSpeech(limitForSpeech(posted[0]));
      expect(heard, String(codeLines)).not.toContain('secretValue');
      expect(heard, String(codeLines)).toBe(cleanForSpeech(limitForSpeech(message)));
    }
  });
});
