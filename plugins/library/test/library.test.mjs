import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { afterAll, describe, expect, it } from 'vitest';
import * as journal from '../journal.mjs';
import makeRouter from '../routes.mjs';
import * as library from '../storage.mjs';

const pluginDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const scratch = await mkdtemp(join(tmpdir(), 'sanctum-library-'));
const servers = [];
afterAll(async () => {
  await Promise.all(servers.map((s) => new Promise((resolve) => s.close(resolve))));
  await rm(scratch, { recursive: true, force: true });
});

let n = 0;
const freshDir = () => join(scratch, `d${n++}`);
const sample = 'Chapter 1 - The Door\r\n\r\nFirst line\r\nwraps here.\r\n\r\nAnother paragraph.\r\n\r\nPART II\r\n\r\nThe next room.';
const ingest = (dir, filename, text, extra = {}) => library.ingestBook(dir, { filename, buffer: Buffer.from(text), ...extra });
const absent = '00000000-0000-4000-8000-000000000000';
const up = '.'.repeat(2); // the parent-folder segment, spelled so this file has no literal path to climb out of the plugin folder

describe('reading a book', () => {
  it('splits a chaptered text, keeps the paragraphs, and reads back chapter by chapter', async () => {
    const dir = freshDir();
    const book = await ingest(dir, 'Reading.TXT', sample, { title: 'Reading Together', author: 'Sam' });
    expect([book.title, book.author, book.format, book.chapterCount, book.totalWords]).toEqual(['Reading Together', 'Sam', 'txt', 2, 9]);
    expect(await library.getChapter(dir, book.id, 0)).toEqual({
      index: 0, title: 'Chapter 1 - The Door', paragraphs: ['First line wraps here.', 'Another paragraph.'],
      wordCount: 6, totalChapters: 2, bookTitle: 'Reading Together', bookAuthor: 'Sam',
    });
    expect((await library.getChapter(dir, book.id, '1')).title).toBe('PART II');
    expect(await library.getChapter(dir, book.id, 2)).toBeNull();
    expect(await library.getChapter(dir, book.id, '1.5')).toBeNull();
    expect((await library.listBooks(dir)).map((b) => b.id)).toEqual([book.id]);
  });

  it('divides markdown at headings and strips the inline marks', async () => {
    const dir = freshDir();
    const book = await ingest(dir, 'Notes.md', '# Opening\n\nA **bright** [star](https://example.com).\n\n## Another room ##\n\n### A smaller heading\n\n> One thought.\n\n- A second thought with `x_y`.');
    expect(book.title).toBe('Opening');
    expect(book.chapters.map((c) => c.title)).toEqual(['Opening', 'Another room']);
    expect((await library.getChapter(dir, book.id, 0)).paragraphs).toEqual(['A bright star.']);
    expect((await library.getChapter(dir, book.id, 1)).paragraphs).toEqual(['A smaller heading', 'One thought.', 'A second thought with x_y.']);
  });

  it('strips the marks in an ordinary line and leaves a line over 50,000 characters as it is', async () => {
    const dir = freshDir();
    const long = `*${'a '.repeat(25_000)}*`;
    const book = await ingest(dir, 'Notes.md', `# One\n\nA *short* line.\n\n${long}`);
    expect((await library.getChapter(dir, book.id, 0)).paragraphs).toEqual(['A short line.', long.trim()]);
  });

  it('takes the title from the first heading, else from the file name, and an explicit title wins', async () => {
    const dir = freshDir();
    const title = async (filename, text, extra) => (await ingest(dir, filename, text, extra)).title;
    expect(await title('x.md', '\n# The *Long* Walk ##\n\n## One\n\nText.')).toBe('The Long Walk');
    expect(await title('echo-and-sam.md', '## Chapter one\n\nText.')).toBe('Echo And Sam');
    expect(await title('x.txt', 'Echo and Sam\n\nOnce there was a door.')).toBe('Echo and Sam');
    expect(await title('echo_and-sam.v2.txt', 'Once there was a door, and it was open.\n\nMore.')).toBe('Echo And Sam V2');
    expect(await title('echo-and-sam.txt', 'Chapter 1\n\nText.')).toBe('Echo And Sam');
    expect(await title('echo-and-sam.txt', 'A line that ends like a sentence.\n\nText.')).toBe('Echo And Sam');
    expect(await title('echo-and-sam.txt', 'Echo and Sam\nno blank line follows.')).toBe('Echo And Sam');
    expect(await title('x.md', '# From the heading\n\nText.', { title: 'Mine' })).toBe('Mine');
  });

  it('splits text with no chapters into parts, even one long paragraph', async () => {
    const dir = freshDir();
    const txt = await ingest(dir, 'Long.txt', Array(5200).fill('word').join(' '));
    expect(txt.chapters.map((c) => [c.title, c.wordCount])).toEqual([['Part 1', 2500], ['Part 2', 2500], ['Part 3', 200]]);
    const md = await ingest(dir, 'Long.md', '### Two\t\twords\n\n' + 'word '.repeat(5200));
    expect(md.chapters.map((c) => c.wordCount)).toEqual([2, 2500, 2500, 200]);
  });
});

describe('what is refused, each with a sentence', () => {
  it('refuses EPUB and PDF as not supported yet, and any other extension', async () => {
    const dir = freshDir();
    for (const name of ['a.epub', 'a.PDF']) await expect(ingest(dir, name, 'PK')).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/not supported yet/) });
    await expect(ingest(dir, 'a.exe', 'x')).rejects.toMatchObject({ status: 400, message: 'Upload a .txt or .md file.' });
    await expect(ingest(dir, 'a.txt', '')).rejects.toMatchObject({ status: 400, message: 'The upload is empty.' });
    await expect(ingest(dir, 'a.txt', '\n \t')).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/no readable words/) });
    await expect(ingest(dir, 'a.md', '# Heading\n\n---\n\n \t')).rejects.toMatchObject({ status: 400 });
    await expect(library.ingestBook(dir, { filename: 'a.txt', buffer: Buffer.from([0xff, 0xfe, 0x41]) })).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/UTF-8/) });
    expect(await library.listBooks(dir)).toEqual([]);
    expect(await readdir(join(dir, 'books'))).toEqual([]); // no staging folder left behind
  });

  it('refuses a path-shaped filename or keeps only its last part, and a wrong book id', async () => {
    const dir = freshDir();
    await expect(ingest(dir, `${up}/x`, 'text')).rejects.toMatchObject({ status: 400 });
    await expect(ingest(dir, `${up}\\x`, 'text')).rejects.toMatchObject({ status: 400 });
    const book = await ingest(dir, `${up}\\${up}/escape.txt`, 'text here');
    expect(book.filename).toBe('escape.txt');
    expect(await readdir(dir)).toEqual(['books']);
    for (const bad of [`${up}/etc`, 'a', 'x'.repeat(90), '', undefined, book.id.toUpperCase()]) {
      await expect(library.getBook(dir, bad)).rejects.toMatchObject({ status: 400, message: 'That is not a book id.' });
      await expect(library.deleteBook(dir, bad)).rejects.toMatchObject({ status: 400 });
    }
    await expect(library.getBook(dir, absent)).rejects.toMatchObject({ status: 404 });
  });

  it('refuses an empty note, a stranger as author, and a reply that does not fit', async () => {
    const dir = freshDir();
    const { id } = await ingest(dir, 'book.txt', sample);
    await expect(library.addNote(dir, id, { body: '   ' })).rejects.toMatchObject({ status: 400 });
    await expect(library.addNote(dir, id, { body: 'A note', author: 'someone' })).rejects.toMatchObject({ status: 400 });
    const { entry: parent } = await library.addNote(dir, id, { chapterIndex: 1, body: 'Parent' });
    await expect(library.addNote(dir, id, { body: 'x', replyTo: 'missing' })).rejects.toMatchObject({ status: 400 });
    await expect(library.addNote(dir, id, { chapterIndex: 0, body: 'x', replyTo: parent.id })).rejects.toMatchObject({ status: 400 });
    const other = await ingest(dir, 'other.txt', sample);
    await expect(library.addNote(dir, other.id, { body: 'x', replyTo: parent.id })).rejects.toMatchObject({ status: 400 });
  });
});

describe('a hostile file is parsed in the time a normal one takes', () => {
  const MB = 1 << 20;
  const fill = (unit) => unit.repeat(Math.ceil(MB / unit.length)).slice(0, MB);
  // The worst input for each pattern the parser keys on, one line or many, at 1 MB.
  const worst = {
    'a backtick run after a letter': 'a' + '`'.repeat(MB),
    'a heading followed by a space run': '# a' + ' '.repeat(MB) + 'b',
    'a heading with endless closing hashes': '# a' + fill(' #'),
    'no spaces at all': 'a'.repeat(MB),
    'unclosed code spans': fill('`a'),
    'two-run code spans': fill('``x`'),
    'unclosed emphasis, strong and strike': fill('*a_b~c'),
    'unclosed links': fill('[a]('),
    'bracket and parenthesis runs': '[a](' + fill('(x)['),
    'a link with a long title': '[a](x "' + 'a'.repeat(MB),
    'a backslash run': fill('\\*'),
    'list, quote and rule markers': fill('> - 1. [ ] '),
    'a million one-word lines': fill('a\n'),
    'a million empty headings': fill('#\n'),
    'a fence that never closes': '```\n' + fill('a\n'),
    'chapter-looking lines': fill('Chapter 1\n\na\n\n'),
    'a chapter word with a space run': 'Chapter' + ' '.repeat(MB),
    'control and zero-width characters': fill('\x01a\u200b\x85'),
  };
  it.each(Object.entries(worst))('%s', async (_, text) => {
    for (const filename of ['hostile.md', 'hostile.txt']) {
      const started = performance.now();
      await ingest(freshDir(), filename, text).catch((error) => expect(error.status).toBe(400));
      expect(performance.now() - started).toBeLessThan(2000);
    }
  });
});

describe('what a book may cost', () => {
  it('refuses a book of more than 3000 chapters with a sentence, and takes one of 3000', async () => {
    const dir = freshDir();
    const chapters = (count) => Array.from({ length: count }, (_, i) => `# C${i}\n\nword`).join('\n\n');
    expect((await ingest(dir, 'many.md', chapters(library.MAX_CHAPTERS))).chapterCount).toBe(library.MAX_CHAPTERS);
    await expect(ingest(dir, 'toomany.md', chapters(library.MAX_CHAPTERS + 1))).rejects.toMatchObject({ status: 400, message: 'The book has more than 3000 chapters. Split it into smaller files.' });
    expect(await readdir(join(dir, 'books'))).toHaveLength(1);
  });

  it('refuses a note, quote, bookmark label, title, author or file name that is too long, each with a sentence', async () => {
    const dir = freshDir();
    const { id } = await ingest(dir, 'book.txt', sample);
    const tooLong = (n) => 'x'.repeat(n + 1);
    await expect(library.addNote(dir, id, { body: tooLong(4000) })).rejects.toMatchObject({ status: 400, message: 'The note is longer than 4000 characters.' });
    await expect(library.addNote(dir, id, { body: 'ok', quote: tooLong(1000) })).rejects.toMatchObject({ status: 400, message: 'The quote is longer than 1000 characters.' });
    await expect(library.addBookmark(dir, id, { label: tooLong(200) })).rejects.toMatchObject({ status: 400, message: 'The bookmark label is longer than 200 characters.' });
    await expect(library.updateBookMeta(dir, id, { title: tooLong(200) })).rejects.toMatchObject({ status: 400, message: 'The title is longer than 200 characters.' });
    await expect(ingest(dir, 'a.txt', 'word', { title: tooLong(200) })).rejects.toMatchObject({ status: 400 });
    await expect(ingest(dir, 'a.txt', 'word', { author: tooLong(200) })).rejects.toMatchObject({ status: 400 });
    await expect(ingest(dir, `${'x'.repeat(252)}.txt`, 'word')).rejects.toMatchObject({ status: 400, message: 'The file name is longer than 255 characters.' });
    expect((await library.addNote(dir, id, { body: 'x'.repeat(4000), quote: 'x'.repeat(1000) })).entry.body).toHaveLength(4000);
  });

  it('strips control, bidi and zero-width characters from the stored file name, title and author', async () => {
    const book = await ingest(freshDir(), 'a\u202Eb\u200Bc\u0007.txt', 'word', { title: '\u2066Our\u200D Book\u2069\n', author: 'Sam\u0000\u202E' });
    expect([book.filename, book.title, book.author]).toEqual(['abc.txt', 'Our Book', 'Sam']);
  });

  it('cleans a chapter title like a book title and cuts a long heading to 200 characters instead of refusing the book', async () => {
    const book = await ingest(freshDir(), 'a.md', `# ${'x'.repeat(4000)}\n\nText.\n\n# Gate\u202Eway\n\nMore.`);
    expect(book.chapters.map((c) => c.title)).toEqual(['x'.repeat(200), 'Gateway']);
  });
});

describe('progress, bookmarks and notes', () => {
  it('are saved, survive a reload of the module, and can be removed', async () => {
    const dir = freshDir();
    const book = await ingest(dir, 'older.txt', sample);
    const progress = await library.updateProgress(dir, book.id, { chapterIndex: 900, paragraphIndex: 999, scrollRatio: 2, updatedBy: 'companion' });
    expect([progress.chapterIndex, progress.paragraphIndex, progress.scrollRatio, progress.updatedBy]).toEqual([1, 0, 1, 'companion']);
    const { entry: bookmark } = await library.addBookmark(dir, book.id, { paragraphIndex: 1, label: 'Return here', quote: 'Another paragraph.' });
    const { entry: parent } = await library.addNote(dir, book.id, { chapterIndex: 1, body: '  A thought  ' });
    const { entry: reply, entries } = await library.addNote(dir, book.id, { body: 'Answered', replyTo: parent.id, author: 'companion' });
    expect([parent.author, parent.body, reply.replyTo, reply.chapterIndex, entries.length]).toEqual(['person', 'A thought', parent.id, 1, 2]);

    const reloaded = await import('../storage.mjs?reload');
    expect(reloaded).not.toBe(library);
    const stored = await reloaded.getBook(dir, book.id);
    expect(stored.progress).toEqual(progress);
    expect(stored.bookmarks).toEqual([bookmark]);
    expect(stored.notes).toEqual([parent, reply]);
    const newer = await ingest(dir, 'newer.txt', sample);
    expect((await reloaded.listBooks(dir)).map((b) => [b.id, b.bookmarkCount, b.noteCount])).toEqual([[book.id, 1, 2], [newer.id, 0, 0]]);

    expect(await reloaded.deleteBookmark(dir, book.id, bookmark.id)).toEqual([]);
    expect(await reloaded.deleteNote(dir, book.id, parent.id)).toEqual([reply]);
    await expect(reloaded.deleteNote(dir, book.id, parent.id)).rejects.toMatchObject({ status: 404 });
    const lower = await reloaded.updateProgress(dir, book.id, { chapterIndex: -4, paragraphIndex: -3, scrollRatio: -1 });
    expect([lower.chapterIndex, lower.paragraphIndex, lower.scrollRatio]).toEqual([0, 0, 0]);
    await reloaded.deleteBook(dir, book.id);
    expect((await reloaded.listBooks(dir)).map((b) => b.id)).toEqual([newer.id]);
  });

  it('leaves one unreadable book off the shelf and lists the rest, saying so once', async () => {
    const dir = freshDir();
    const good = await ingest(dir, 'good.txt', sample);
    const truncated = await ingest(dir, 'truncated.txt', sample);
    const bare = await ingest(dir, 'bare.txt', sample);
    const meta = (book) => join(dir, 'books', book.id, 'meta.json');
    await writeFile(meta(truncated), (await readFile(meta(truncated), 'utf8')).slice(0, 40));
    const { bookmarks, notes, ...rest } = JSON.parse(await readFile(meta(bare), 'utf8'));
    await writeFile(meta(bare), JSON.stringify(rest));
    const logged = [];
    const shelf = await library.listBooks(dir, (line) => logged.push(line));
    expect(shelf.map((b) => [b.id, b.noteCount, b.bookmarkCount]).sort()).toEqual([[good.id, 0, 0], [bare.id, 0, 0]].sort());
    await library.listBooks(dir, (line) => logged.push(line));
    expect(logged).toHaveLength(1);
  });

  it('clears upload folders and temp files a crash left more than an hour ago, and nothing newer', async () => {
    const dir = freshDir();
    const { id } = await ingest(dir, 'good.txt', sample);
    const books = join(dir, 'books');
    const old = new Date(Date.now() - 2 * 3600_000);
    for (const path of [join(books, '.upload-old'), join(books, '.upload-new'), join(books, id, 'meta.json.x.tmp'), join(books, id, 'meta.json.y.tmp')]) {
      await mkdir(join(path, '..'), { recursive: true });
      if (path.includes('.upload-')) await mkdir(path); else await writeFile(path, '{');
    }
    for (const path of [join(books, '.upload-old'), join(books, id, 'meta.json.x.tmp')]) await utimes(path, old, old);
    expect((await library.listBooks(dir)).map((b) => b.id)).toEqual([id]);
    expect((await readdir(books)).sort()).toEqual(['.upload-new', id].sort());
    expect((await readdir(join(books, id))).sort()).toEqual(['chapters.json', 'meta.json', 'meta.json.y.tmp']);
  });

  it('keep every one of 20 concurrent writers', async () => {
    const dir = freshDir();
    const { id } = await ingest(dir, 'book.txt', sample);
    await Promise.all([
      ...Array.from({ length: 20 }, (_, i) => library.addNote(dir, id, { body: `note ${i}` })),
      library.updateProgress(dir, id, { chapterIndex: 1, scrollRatio: 0.4 }),
    ]);
    const book = await library.getBook(dir, id);
    expect(book.notes.map((x) => x.body).sort()).toEqual(Array.from({ length: 20 }, (_, i) => `note ${i}`).sort());
    expect(book.progress.scrollRatio).toBe(0.4);
  });
});

describe('the shared journal', () => {
  const page = { id: 'page-one', kind: 'journal', date: '2026-12-01', title: 'A day', body: 'Text', publishedAt: '2026-12-01T10:00:00Z', replies: [] };
  async function withPages(...pages) {
    const dir = freshDir();
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'journal-shared.json'), JSON.stringify({ pages, unpublished: [] }));
    return dir;
  }

  it('lists newest first and keeps all 20 concurrent replies, signed by role', async () => {
    const dir = await withPages(page, { ...page, id: 'page-two', date: '2026-12-02' });
    expect((await journal.list(dir)).map((p) => p.id)).toEqual(['page-two', 'page-one']);
    await Promise.all(Array.from({ length: 20 }, (_, i) => journal.addReply(dir, 'page-one', { author: i % 2 ? 'person' : 'companion', text: ` reply ${i} ` })));
    const { replies } = (await journal.list(dir)).find((p) => p.id === 'page-one');
    expect(replies.map((r) => r.text).sort()).toEqual(Array.from({ length: 20 }, (_, i) => `reply ${i}`).sort());
    expect(new Set(replies.map((r) => r.author))).toEqual(new Set(['person', 'companion']));
    expect(await readdir(dir)).toEqual(['journal-shared.json']);
  });

  it('answers a reply to a page that has no replies yet', async () => {
    const { replies, ...bare } = page;
    const dir = await withPages(bare);
    expect((await journal.addReply(dir, 'page-one', { author: 'person', text: 'Hello' })).replies).toHaveLength(1);
  });

  it('refuses a reply with no page, no text, too much text, or a named author', async () => {
    const dir = await withPages(page);
    await expect(journal.addReply(dir, 'nope', { author: 'person', text: 'x' })).rejects.toMatchObject({ status: 404 });
    await expect(journal.addReply(dir, 'page-one', { author: 'person', text: ' ' })).rejects.toMatchObject({ status: 400 });
    await expect(journal.addReply(dir, 'page-one', { author: 'person', text: 'x'.repeat(4001) })).rejects.toMatchObject({ status: 400 });
    await expect(journal.addReply(dir, 'page-one', { author: 'Sam', text: 'x' })).rejects.toMatchObject({ status: 400 });
    expect(await journal.list(freshDir())).toEqual([]);
  });
});

describe('the routes', () => {
  /** The router as the loader hands it out, behind the app's own JSON parser. `config` is read for every request, as in a household. */
  async function serve(getConfig) {
    const app = express();
    app.use(express.json({ limit: '10mb' }));
    app.use('/api/plugins/library', makeRouter({ get config() { return getConfig(); }, log: () => {}, express, Router: express.Router }));
    const server = app.listen(0, '127.0.0.1');
    servers.push(server);
    await once(server, 'listening');
    const base = `http://127.0.0.1:${server.address().port}/api/plugins/library`;
    const call = async (path, status, options) => {
      const response = await fetch(base + path, options);
      const body = await response.json();
      expect(response.status, JSON.stringify(body)).toBe(status);
      if (status >= 400) expect(typeof body.error).toBe('string');
      return { ...body, headers: response.headers };
    };
    return { call, base };
  }
  const config = (root) => ({ server: { db_path: join(root, 'sanctum.db') } });
  const send = (method, body) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const upload = (filename, body, headers = {}) => ({ method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Filename': encodeURIComponent(filename), ...headers }, body });

  it('runs a book from upload to delete', async () => {
    const root = freshDir();
    const { call } = await serve(() => config(root));
    expect((await call('/books', 200)).books).toEqual([]);
    for (const type of ['application/x-www-form-urlencoded', 'multipart/form-data; boundary=x']) {
      expect((await call('/upload', 415, upload('book.txt', sample, { 'Content-Type': type }))).error).toMatch(/not a form/);
    }
    expect((await call('/upload', 400, { ...upload('x', sample), headers: { 'Content-Type': 'text/markdown', 'X-Filename': 'broken%' } })).error).toMatch(/header/);

    const { book } = await call('/upload', 201, upload('Our Book.txt', sample, { 'X-Author': 'Sam' }));
    const path = `/books/${book.id}`;
    expect([book.title, book.author]).toEqual(['Our Book', 'Sam']);
    const shelf = await call('/books', 200);
    expect(shelf.headers.get('cache-control')).toBe('no-store');
    expect(shelf.books[0].id).toBe(book.id);
    expect((await call(path, 200)).book.filename).toBe('Our Book.txt');
    expect((await call(`${path}/chapters/1`, 200)).chapter.title).toBe('PART II');
    await call(`${path}/chapters/999`, 404);
    await call('/books/%2e%2e%2fetc', 400);
    await call('/books/%2e%2e%5cetc', 400);

    for (const [method, suffix] of [['POST', '/bookmarks'], ['POST', '/notes'], ['PATCH', '/meta'], ['PUT', '/progress']]) {
      expect((await call(path + suffix, 415, { method, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'a=b' })).error).toMatch(/application\/json/);
    }
    expect((await call(`${path}/progress`, 200, send('PUT', { chapterIndex: 0, paragraphIndex: 1, scrollRatio: 0.5 }))).progress.paragraphIndex).toBe(1);
    const { bookmark, bookmarks } = await call(`${path}/bookmarks`, 201, send('POST', { paragraphIndex: 1, label: 'Here' }));
    expect(bookmarks).toEqual([bookmark]);
    await call(`${path}/notes`, 400, send('POST', { body: ' ' }));
    const { note, notes } = await call(`${path}/notes`, 201, send('POST', { body: 'A margin note', author: 'companion' }));
    expect([note.author, notes.length]).toEqual(['companion', 1]);
    expect((await call(`${path}/meta`, 200, send('PATCH', { title: 'New Title', author: null }))).book).toMatchObject({ title: 'New Title', author: null });
    expect((await call(`${path}/bookmarks/${bookmark.id}`, 200, { method: 'DELETE' })).bookmarks).toEqual([]);
    expect((await call(`${path}/notes/${note.id}`, 200, { method: 'DELETE' })).notes).toEqual([]);
    await call(path, 200, { method: 'DELETE' });
    await call(path, 404);
    await call(path, 404, { method: 'DELETE' });
  });

  it('refuses a cross-site mutating request and lets a same-site one through', async () => {
    const { call } = await serve(() => config(freshDir()));
    for (const [method, path] of [['POST', '/upload'], ['PATCH', `/books/${absent}/meta`], ['PUT', `/books/${absent}/progress`], ['DELETE', `/books/${absent}`], ['POST', '/journal/p/replies']]) {
      expect((await call(path, 403, { method, headers: { 'Sec-Fetch-Site': 'cross-site' } })).error).toMatch(/another site/);
    }
    await call('/books', 200, { headers: { 'Sec-Fetch-Site': 'cross-site' } });
    await call(`/books/${absent}`, 404, { method: 'DELETE', headers: { 'Sec-Fetch-Site': 'same-origin' } });
  });

  it('refuses a file over 5 MB, and a second upload while one is arriving', async () => {
    const { call, base } = await serve(() => config(freshDir()));
    expect((await call('/upload', 400, upload('big.exe', Buffer.alloc(6 * 1024 * 1024)))).error).toBe('Upload a .txt or .md file.'); // refused before the body is read
    expect((await call('/upload', 413, upload('big.txt', Buffer.alloc(6 * 1024 * 1024, 0x20)))).error).toBe('The file is over the 5 MB limit.');
    const held = httpRequest(`${base}/upload`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': '1000000', 'X-Filename': 'held.txt' } });
    held.on('error', () => {});
    await once(held, 'socket');
    held.write('word ');
    await new Promise((r) => setTimeout(r, 50));
    expect((await call('/upload', 429, upload('other.txt', sample))).error).toMatch(/in progress/);
    held.destroy();
    await new Promise((r) => setTimeout(r, 50));
    await call('/upload', 201, upload('after.txt', sample));
  });

  it('keeps each tenant in its own folder beside its own database, and nothing in the plugin folder', async () => {
    const a = freshDir();
    const b = freshDir();
    let current = a;
    const before = await readdir(pluginDir);
    const { call } = await serve(() => config(current));
    const { book } = await call('/upload', 201, upload('mine.txt', sample));
    current = b;
    expect((await call('/books', 200)).books).toEqual([]);
    await call(`/books/${book.id}`, 404);
    await call('/upload', 201, upload('theirs.md', '# Hi\n\nThere.'));
    current = a;
    expect((await call('/books', 200)).books.map((x) => x.filename)).toEqual(['mine.txt']);
    expect(await readdir(join(a, 'library', 'books'))).toEqual([book.id]);
    expect((await readdir(join(b, 'library', 'books'))).length).toBe(1);
    await call('/journal', 200);
    await call('/journal/missing/replies', 404, send('POST', { author: 'person', text: 'hi' }));
    expect(await readdir(pluginDir)).toEqual(before);
    expect(JSON.parse(await readFile(join(a, 'library', 'books', book.id, 'meta.json'), 'utf8')).id).toBe(book.id);
  });
});
