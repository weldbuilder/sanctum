// The Library's books: one folder per book under <dir>/books, written through one in-process queue per path.
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import { parseEpub } from './epub.mjs';

export const ROLES = ['person', 'companion'];
// Ids are the UUIDs the server makes, in the one lowercase spelling it makes them in, so one book has one path and one lock.
const bookIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const textHeading = /^(?:chapter|part)\s+(?:\d+\w*|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten)\b.*/i;
const queues = new Map();
export const MAX_CHAPTERS = 3000;
export const MAX_TEXT_BYTES = 5 * 1024 * 1024; // a text book's file, an EPUB's text
export const MAX_EPUB_BYTES = 30 * 1024 * 1024; // pictures make an EPUB file large though its text is small
const controlChars = /[\x00-\x08\x0B\x0E-\x1F\x7F-\x9F]/g;
export const LIMITS = { note: 4000, quote: 1000, label: 200, title: 200, filename: 255 };

export function libraryError(status, message) {
  return Object.assign(new Error(message), { status });
}

/** Runs `operation` after every earlier operation on the same path has finished. */
function locked(path, operation) {
  const pending = (queues.get(path) ?? Promise.resolve()).then(operation);
  const tail = pending.catch(() => {});
  queues.set(path, tail);
  return pending.finally(() => {
    if (queues.get(path) === tail) queues.delete(path);
  });
}

async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

/** Temp file, then rename, so a reader never sees half a file. */
async function writeJson(path, value) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(value), { flag: 'wx', mode: 0o600 });
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

function bookPath(dir, id) {
  if (typeof id !== 'string' || !bookIdPattern.test(id)) throw libraryError(400, 'That is not a book id.');
  return resolve(dir, 'books', id);
}

async function readBook(path) {
  const book = await readJson(join(path, 'meta.json'));
  if (!book) throw libraryError(404, 'There is no such book.');
  return book;
}

async function editBook(dir, id, edit) {
  const path = bookPath(dir, id);
  return locked(path, async () => {
    const book = await readBook(path);
    const result = edit(book);
    await writeJson(join(path, 'meta.json'), book);
    return result;
  });
}

const cleanString = (value) => (typeof value === 'string' ? value.trim() : '');
/** Names and titles are shown as one line: no control, bidi or zero-width characters. */
const cleanLine = (value) => cleanString(value).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '').trim();

/** The cleaned text, or a refusal that names the limit. */
function limited(value, max, what, clean = cleanString) {
  const text = clean(value);
  if (text.length > max) throw libraryError(400, `The ${what} is longer than ${max} characters.`);
  return text;
}

function role(value) {
  if (value === undefined) return 'person';
  if (!ROLES.includes(value)) throw libraryError(400, 'The author must be person or companion.');
  return value;
}

/** A line with none of the characters the passes act on, or one so long that the code spans alone would cost memory, is left as it is. */
function stripInlineMarkdown(text) {
  if (text.length > 50_000 || !/[`*_~\[\\]/.test(text)) return text;
  const code = [];
  return text
    .replace(/(?<!`)(`+)([^`]+)\1(?!`)/g, (_, ticks, value) => `\0${code.push(value.trim()) - 1}\0`)
    .replace(/!?\[([^\[\]]*)\]\((?:[^()\s]|\([^()]*\))*(?:\s+"[^"]*")?\)/g, '$1')
    .replace(/(\*\*\*|\*\*|\*|~~)(?=\S)([^*~\n]*?\S)\1/g, '$2')
    .replace(/(?<![\p{L}\p{N}_])(___|__|_)(?=\S)([^_\n]*?\S)\1(?![\p{L}\p{N}_])/gu, '$2')
    .replace(/\0(\d+)\0/g, (_, index) => code[index])
    .replace(/\\([\\`*{}_\[\]()#+.!>~-])/g, '$1');
}

function countWords(text) {
  return text.match(/\S+/g)?.length ?? 0;
}

/** Text with no chapter headings: parts of about 2500 words, a long paragraph split where it must be. */
function chunkParagraphs(paragraphs) {
  const target = 2500;
  const chunk = new RegExp(String.raw`\S+(?:\s+\S+){0,${target - 1}}`, 'g');
  const chapters = [];
  let section = [];
  let count = 0;
  function flush() {
    if (!section.length) return;
    chapters.push({ title: `Part ${chapters.length + 1}`, paragraphs: section });
    section = [];
    count = 0;
  }
  for (const paragraph of paragraphs) {
    const words = countWords(paragraph);
    if (!words) continue;
    if (count + words > target) flush();
    if (words > target) {
      let remaining = words;
      for (const [piece] of paragraph.matchAll(chunk)) {
        section.push(piece);
        count = Math.min(remaining, target);
        remaining -= count;
        if (count === target) flush();
      }
    } else {
      section.push(paragraph);
      count += words;
      if (count === target) flush();
    }
  }
  flush();
  return chapters;
}

function decodeText(buffer) {
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    throw libraryError(400, 'The file must be readable UTF-8 text.');
  }
  if (text.includes('\0')) throw libraryError(400, 'The file must be readable text.');
  return text.replace(controlChars, '');
}

const headingText = (raw) => stripInlineMarkdown(raw.replace(/(?:^|\s)#+$/, '')).trim();

/**
 * The book's own title, or '' when it has none. Markdown: the first non-empty line is a `# Title` heading.
 * Text: the first non-empty line is at most 80 characters, is not a Chapter or Part heading, does not end like
 * a sentence (. , ; :), and is followed by a blank line. The line stays in the text.
 */
function headingTitle(text, markdown) {
  const [first, second] = text.trimStart().slice(0, 2000).split(/\r\n?|\n/, 2);
  const line = first.trim();
  if (markdown) return /^#(?:\s+|$)/.test(line) ? headingText(line.slice(1)) : '';
  const short = line.length <= 80 && !textHeading.test(line) && !/[.,;:]$/.test(line);
  return short && second !== undefined && !second.trim() ? line : '';
}

function addChapter(chapters, title, paragraphs, fallback) {
  if (chapters.length >= MAX_CHAPTERS) throw libraryError(400, `The book has more than ${MAX_CHAPTERS} chapters. Split it into smaller files.`);
  chapters.push({ title: cleanLine(title).slice(0, LIMITS.title) || fallback, paragraphs });
}

function parseText(text, markdown) {
  const chapters = [];
  let title;
  let paragraphs = [];
  let lines = [];
  let fence;
  function flushParagraph() {
    const value = lines.join(' ').replace(/\s+/g, ' ').trim();
    if (value) paragraphs.push(value);
    lines = [];
  }
  function flushChapter() {
    flushParagraph();
    if (!paragraphs.length) return;
    addChapter(chapters, title, paragraphs, 'Introduction');
    paragraphs = [];
  }

  for (const rawLine of text.split(/\r\n?|\n/)) {
    let line = rawLine.trim();
    if (markdown) {
      const marker = line.match(/^(`{3,}|~{3,})(.*)$/);
      if (fence) {
        if (marker && marker[1].startsWith(fence) && !marker[2].trim()) {
          flushParagraph();
          fence = undefined;
        } else {
          lines.push(line);
        }
        continue;
      }
      if (marker) {
        flushParagraph();
        fence = marker[1];
        continue;
      }
      const heading = line.match(/^(#{1,6})(?:\s+|$)(.*)$/);
      if (heading) {
        line = headingText(heading[2]);
        if (heading[1].length <= 2) {
          flushChapter();
          title = line;
        } else {
          flushParagraph();
          if (line) paragraphs.push(line);
        }
        continue;
      }
      line = line.replace(/^(?:>\s*)+/, '');
      if (/^(?:[-*_]\s*){3,}$/.test(line)) line = '';
      if (/^(?:[-+*]|\d+[.)])\s+/.test(line)) {
        flushParagraph();
        line = line.replace(/^(?:[-+*]|\d+[.)])\s+/, '').replace(/^\[[ xX]\]\s+/, '');
      }
      line = stripInlineMarkdown(line);
    } else if (line.length <= 140 && textHeading.test(line)) {
      flushChapter();
      title = line;
      continue;
    }
    if (line.trim()) lines.push(line);
    else flushParagraph();
  }
  if (title !== undefined || chapters.length) {
    flushChapter();
    return chapters;
  }
  flushParagraph();
  return chunkParagraphs(paragraphs);
}

/** "echo-and-sam_part.1.txt" becomes "Echo And Sam Part 1". */
function titleFromName(name) {
  const words = basename(name, extname(name)).replace(/[\s_.-]+/g, ' ').trim();
  return words.replace(/(^| )(\p{L})/gu, (_, space, letter) => space + letter.toUpperCase()) || 'Untitled';
}

/** The cleaned file name and book format ("txt", "md" or "epub") of an upload, or a refusal that says what is accepted. */
export function bookFile(filename) {
  const name = limited(basename(cleanString(filename).replaceAll('\\', '/')), LIMITS.filename, 'file name', cleanLine);
  const format = extname(name).slice(1).toLowerCase();
  if (format === 'txt' || format === 'md' || format === 'epub') return { name, format };
  if (format === 'pdf') throw libraryError(400, 'PDF books are not supported. Upload a .txt, .md or .epub file.');
  throw libraryError(400, 'Upload a .txt, .md or .epub file.');
}

function readText(text, markdown) {
  return { title: headingTitle(text, markdown), author: null, chapters: parseText(text, markdown) };
}

/** The EPUB in `buffer` as { title, author, chapters }: written to a file in `staging` for the parser, and removed again. */
async function readEpub(buffer, staging, options) {
  const file = join(staging, 'source.epub');
  let book;
  try {
    await writeFile(file, buffer, { flag: 'wx', mode: 0o600 });
    book = await parseEpub(file, options);
  } finally {
    await rm(file, { force: true });
  }
  if (!Array.isArray(book?.chapters)) throw libraryError(400, 'Could not read that EPUB. It may be damaged, or not an EPUB file.');
  const chapters = [];
  let bytes = 0;
  for (const { title, paragraphs } of book.chapters) {
    const kept = (Array.isArray(paragraphs) ? paragraphs : []).filter((p) => typeof p === 'string').map((p) => p.replace(controlChars, '')).filter((p) => p.trim());
    bytes += kept.reduce((sum, p) => sum + Buffer.byteLength(p), 0);
    if (bytes > MAX_TEXT_BYTES) throw libraryError(400, 'The text of that EPUB is over the 5 MB limit.');
    if (kept.length) addChapter(chapters, title, kept, `Chapter ${chapters.length + 1}`);
  }
  return { title: book.title, author: book.author, chapters };
}

export async function ingestBook(dir, { filename, buffer, title, author, epub }) {
  const { name, format } = bookFile(filename);
  const bookTitle = limited(title, LIMITS.title, 'title', cleanLine);
  const bookAuthor = limited(author, LIMITS.title, 'author', cleanLine);
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw libraryError(400, 'The upload is empty.');

  const booksDir = resolve(dir, 'books');
  await mkdir(booksDir, { recursive: true, mode: 0o700 });
  const staging = await mkdtemp(join(booksDir, '.upload-'));
  const id = randomUUID();
  try {
    const parsed = format === 'epub' ? await readEpub(buffer, staging, epub) : readText(decodeText(buffer), format === 'md');
    const chapters = parsed.chapters.map(({ title, paragraphs }, index) => ({
      index,
      title,
      paragraphs,
      wordCount: paragraphs.reduce((sum, paragraph) => sum + countWords(paragraph), 0),
    }));
    const totalWords = chapters.reduce((sum, chapter) => sum + chapter.wordCount, 0);
    if (totalWords === 0) throw libraryError(400, 'The file has no readable words in it.');
    const book = {
      id,
      filename: name,
      title: bookTitle || cleanLine(parsed.title).slice(0, LIMITS.title) || titleFromName(name),
      author: bookAuthor || cleanLine(parsed.author).slice(0, LIMITS.title) || null,
      format,
      uploadedAt: new Date().toISOString(),
      chapterCount: chapters.length,
      totalWords,
      chapters: chapters.map(({ paragraphs, ...chapter }) => ({ ...chapter, paragraphCount: paragraphs.length })),
      progress: null,
      bookmarks: [],
      notes: [],
    };
    await writeJson(join(staging, 'chapters.json'), chapters);
    await writeJson(join(staging, 'meta.json'), book);
    await rename(staging, bookPath(dir, id));
    return book;
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    throw error;
  }
}

/** Removes what a crashed write left behind: an `.upload-*` folder or a `*.tmp` file nobody has touched for an hour. */
async function sweepLeftovers(booksDir) {
  for (const name of await readdir(booksDir, { recursive: true })) {
    if (!/(?:^|[\\/])\.upload-[^\\/]+$|\.tmp$/.test(name)) continue;
    const path = join(booksDir, name);
    const old = await stat(path).then((info) => Date.now() - info.mtimeMs > 3600_000, () => false);
    if (old) await rm(path, { recursive: true, force: true });
  }
}

const reported = new Set();

/** A book's meta.json for the shelf, or null (and one line in the log, once) when it cannot be read. */
async function shelfEntry(path, log) {
  try {
    const book = await readJson(join(path, 'meta.json'));
    if (book && typeof book.uploadedAt !== 'string') throw new Error('meta.json is not a book');
    return book;
  } catch (error) {
    if (!reported.has(path)) {
      reported.add(path);
      log(`library: skipping the unreadable book in ${path}`, error);
    }
    return null;
  }
}

export async function listBooks(dir, log = () => {}) {
  const booksDir = resolve(dir, 'books');
  let entries;
  try {
    entries = await readdir(booksDir, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  await sweepLeftovers(booksDir).catch((error) => log('library: could not clear old leftovers', error));
  const books = await Promise.all(entries
    .filter((entry) => entry.isDirectory() && bookIdPattern.test(entry.name))
    .map((entry) => shelfEntry(join(booksDir, entry.name), log)));
  return books.filter(Boolean)
    .sort((a, b) => Number(Boolean(b.progress?.updatedAt)) - Number(Boolean(a.progress?.updatedAt))
      || (b.progress?.updatedAt || b.uploadedAt).localeCompare(a.progress?.updatedAt || a.uploadedAt))
    .map(({ chapters, bookmarks, notes, ...book }) => ({
      ...book,
      bookmarkCount: Array.isArray(bookmarks) ? bookmarks.length : 0,
      noteCount: Array.isArray(notes) ? notes.length : 0,
    }));
}

export async function getBook(dir, id) {
  return readBook(bookPath(dir, id));
}

/** One chapter, or null when the index is not a chapter of this book. */
export async function getChapter(dir, id, index) {
  const path = bookPath(dir, id);
  if (typeof index === 'string' && /^\d+$/.test(index)) index = Number(index);
  if (!Number.isInteger(index) || index < 0) return null;
  const book = await readBook(path);
  if (index >= book.chapterCount) return null;
  const chapters = await readJson(join(path, 'chapters.json'));
  if (!chapters) throw libraryError(404, 'The book has no chapters on disk.');
  return { ...chapters[index], totalChapters: chapters.length, bookTitle: book.title, bookAuthor: book.author };
}

function clamp(value, max) {
  if (typeof value === 'string' && value.trim()) value = Number(value);
  return typeof value === 'number' && !Number.isNaN(value) ? Math.max(0, Math.min(value, max)) : 0;
}

function position(book, input) {
  const chapterIndex = Math.trunc(clamp(input.chapterIndex, book.chapterCount - 1));
  const paragraphIndex = Math.trunc(clamp(input.paragraphIndex, book.chapters[chapterIndex].paragraphCount - 1));
  return { chapterIndex, paragraphIndex };
}

export function updateProgress(dir, id, input) {
  input ??= {};
  return editBook(dir, id, (book) => {
    book.progress = {
      ...position(book, input),
      scrollRatio: clamp(input.scrollRatio, 1),
      updatedAt: new Date().toISOString(),
      updatedBy: role(input.updatedBy),
    };
    return book.progress;
  });
}

export function updateBookMeta(dir, id, input) {
  return editBook(dir, id, (book) => {
    if (input?.title !== undefined) {
      const title = limited(input.title, LIMITS.title, 'title', cleanLine);
      if (!title) throw libraryError(400, 'The book needs a title.');
      book.title = title;
    }
    if (input?.author !== undefined) {
      if (input.author !== null && typeof input.author !== 'string') throw libraryError(400, 'The author must be text.');
      book.author = limited(input.author, LIMITS.title, 'author', cleanLine) || null;
    }
    return book;
  });
}

/** Adds a bookmark or a note; answers { entry, entries } (the entry and the whole list). */
function addMarginEntry(dir, id, input, collection, fields) {
  return editBook(dir, id, (book) => {
    const author = role(input.author);
    let marginInput = input;
    let replyTo;
    if (collection === 'notes' && input.replyTo !== undefined) {
      const parent = book.notes.find((note) => note.id === input.replyTo);
      if (!parent) throw libraryError(400, 'The note you reply to is not in this book.');
      if (input.chapterIndex !== undefined && position(book, input).chapterIndex !== parent.chapterIndex) {
        throw libraryError(400, 'A reply must be in the same chapter as the note it answers.');
      }
      marginInput = {
        ...input,
        chapterIndex: input.chapterIndex === undefined ? parent.chapterIndex : input.chapterIndex,
        paragraphIndex: input.paragraphIndex === undefined ? parent.paragraphIndex : input.paragraphIndex,
        quote: input.quote === undefined ? parent.quote : input.quote,
      };
      replyTo = parent.id;
    }
    const entry = {
      id: randomUUID(),
      ...position(book, marginInput),
      quote: limited(marginInput.quote, LIMITS.quote, 'quote'),
      ...fields(input),
      ...(replyTo ? { replyTo } : {}),
      author,
      createdAt: new Date().toISOString(),
    };
    book[collection].push(entry);
    return { entry, entries: book[collection] };
  });
}

export const addBookmark = (dir, id, input) =>
  addMarginEntry(dir, id, input ?? {}, 'bookmarks', ({ label }) => ({ label: limited(label, LIMITS.label, 'bookmark label') }));

export const addNote = (dir, id, input) =>
  addMarginEntry(dir, id, input ?? {}, 'notes', ({ body }) => {
    const text = limited(body, LIMITS.note, 'note');
    if (!text) throw libraryError(400, 'The note needs some text.');
    return { body: text };
  });

function deleteMarginEntry(dir, id, entryId, collection) {
  return editBook(dir, id, (book) => {
    const index = book[collection].findIndex((entry) => entry.id === entryId);
    if (index === -1) throw libraryError(404, collection === 'notes' ? 'There is no such note.' : 'There is no such bookmark.');
    book[collection].splice(index, 1);
    return book[collection];
  });
}

export const deleteBookmark = (dir, id, bookmarkId) => deleteMarginEntry(dir, id, bookmarkId, 'bookmarks');
export const deleteNote = (dir, id, noteId) => deleteMarginEntry(dir, id, noteId, 'notes');

export async function deleteBook(dir, id) {
  const path = bookPath(dir, id);
  await locked(path, async () => {
    await readBook(path);
    await rm(path, { recursive: true, force: true });
  });
}
