import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { afterAll, describe, expect, it, vi } from 'vitest';
import makeRouter from '../routes.mjs';
import * as library from '../storage.mjs';
import { candidates, findPython } from '../epub.mjs';
import { epub, epubFiles, zip } from './epub-fixture.mjs';

const pluginDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const scratch = await mkdtemp(join(tmpdir(), 'sanctum-library-epub-'));
const servers = [];
afterAll(async () => {
  await Promise.all(servers.map((s) => new Promise((resolve) => s.close(resolve))));
  await rm(scratch, { recursive: true, force: true });
});

// Python 3 is found once, the way the plugin finds it. Where there is none, the tests that run the parser skip with this reason.
const python = await findPython(candidates);
const needsPython = it.skipIf(!python);
if (!python) console.warn('library EPUB tests: no Python 3 on this machine (tried python3, python, py -3), so the tests that run the parser are skipped');

let n = 0;
const freshDir = () => join(scratch, `d${n++}`);
const up = '.'.repeat(2); // the parent-folder segment, spelled so this file has no literal path to climb out of the plugin folder
const ingest = (dir, buffer, extra = {}) => library.ingestBook(dir, { filename: 'book.epub', buffer, ...extra });
const leftovers = async (dir) => (await readdir(join(dir, 'books'))).filter((name) => name.startsWith('.upload-'));
const refused = (reason) => ({ status: 400, message: expect.stringMatching(reason) });

let stubs = 0;
/** A stand-in parser: the Python source `body`, run by the plugin exactly as it runs the real script. */
async function stub(body) {
  const path = join(scratch, `stub${stubs++}.py`);
  await writeFile(path, `import json, os, sys, time\n${body}\n`);
  return { script: path };
}
const book = (chapters) => `print(json.dumps({"title": "Stub", "author": None, "chapters": ${chapters}}))`;

describe('an EPUB on the shelf', () => {
  needsPython('is read with its metadata and its table of contents, and reads back chapter by chapter', async () => {
    const dir = freshDir();
    const stored = await ingest(dir, epub());
    expect([stored.title, stored.author, stored.format, stored.chapterCount]).toEqual(['The Lamp Room', 'Echo', 'epub', 3]);
    expect(stored.chapters.map((c) => c.title)).toEqual(['The Door', 'The Stair', 'The Lamp Room']);
    const chapter = await library.getChapter(dir, stored.id, 0);
    expect(chapter.paragraphs).toContain('Echo found a door at the end of the hall.');
    expect(chapter.paragraphs).toContain('Sam held the lamp.');
    expect((await library.listBooks(dir)).map((b) => [b.id, b.title, b.author])).toEqual([[stored.id, 'The Lamp Room', 'Echo']]);
    expect(await leftovers(dir)).toEqual([]);
  });

  needsPython('takes the title and author the person typed over the book\'s own', async () => {
    const stored = await ingest(freshDir(), epub(), { title: 'Mine', author: 'Sam' });
    expect([stored.title, stored.author]).toEqual(['Mine', 'Sam']);
  });

  needsPython('runs the script without the Unix-only modules a Windows machine lacks', () => {
    const blocked = 'import sys, runpy; sys.modules.update(resource=None, fcntl=None, pwd=None); runpy.run_path(sys.argv[1], run_name="library_check")';
    const result = spawnSync(python, ['-I', '-c', blocked, join(pluginDir, 'parse-ebook.py')], { encoding: 'utf8' });
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });
});

describe('where Python is missing', () => {
  it('refuses an EPUB with one sentence that says Python 3 is needed, and still takes a text book', async () => {
    const dir = freshDir();
    const sentence = 'EPUB books need Python 3 on this machine. Text and Markdown books work without it.';
    await expect(ingest(dir, epub(), { epub: { commands: [['no-such-python-here'], ['no-such-python-either', '-3']] } })).rejects.toMatchObject({ status: 400, message: sentence });
    expect(await leftovers(dir)).toEqual([]);
    expect((await library.ingestBook(dir, { filename: 'a.txt', buffer: Buffer.from('Echo and Sam, one line.') })).chapterCount).toBe(1);
  });
});

describe('what the parser may cost', () => {
  needsPython('is stopped at the wall-clock limit, with a sentence, and leaves nothing behind', async () => {
    const dir = freshDir();
    const started = performance.now();
    await expect(ingest(dir, epub(), { epub: { ...await stub('time.sleep(60)'), timeout: 500 } })).rejects.toMatchObject(refused(/took longer than 0\.5 seconds/));
    expect(performance.now() - started).toBeLessThan(10_000);
    expect(await leftovers(dir)).toEqual([]);
  });

  needsPython('is stopped when it prints more than its cap', async () => {
    const dir = freshDir();
    await expect(ingest(dir, epub(), { epub: { ...await stub('print("x" * 100_000)'), maxOutput: 1000 } })).rejects.toMatchObject(refused(/^That book is too large for the Library to read\.$/));
    expect(await leftovers(dir)).toEqual([]);
  });

  needsPython('leaves nothing behind when the parser crashes or is killed', async () => {
    const dir = freshDir();
    for (const body of ['raise RuntimeError("boom")', 'sys.exit(3)', 'os.kill(os.getpid(), 9)', 'print("not json")']) {
      await expect(ingest(dir, epub(), { epub: await stub(body) })).rejects.toMatchObject(refused(/Could not read that EPUB/));
    }
    expect(await leftovers(dir)).toEqual([]);
  });

  needsPython('does not block the event loop while it runs', async () => {
    const probe = createServer((_req, res) => res.end('ok'));
    servers.push(probe);
    probe.listen(0, '127.0.0.1');
    await once(probe, 'listening');
    const url = `http://127.0.0.1:${probe.address().port}/`;
    await fetch(url);
    const parsing = ingest(freshDir(), epub(), { epub: await stub(`time.sleep(1.5)\n${book('[{"title": "A", "paragraphs": ["word"]}]')}`) });
    await new Promise((resolve) => setTimeout(resolve, 200));
    const started = performance.now();
    await fetch(url);
    expect(performance.now() - started).toBeLessThan(100);
    expect((await parsing).chapterCount).toBe(1);
  });

  needsPython('refuses a file over the archive\'s own caps: expanded size, compressed size, and entries', async () => {
    const dir = freshDir();
    const bomb = zip([...epubFiles(), ['OEBPS/huge.xhtml', Buffer.alloc(70 * 1024 * 1024)]]);
    expect(bomb.length).toBeLessThan(1024 * 1024);
    await expect(ingest(dir, bomb)).rejects.toMatchObject(refused(/expanded data exceeds 60 MB/));
    await expect(ingest(dir, zip([...epubFiles(), ['OEBPS/big.bin', randomBytes(31 * 1024 * 1024)]], { stored: true }))).rejects.toMatchObject(refused(/compressed data exceeds 30 MB/));
    const many = Array.from({ length: 1001 }, (_, i) => [`OEBPS/f${i}.txt`, 'x']);
    await expect(ingest(dir, zip([...epubFiles(), ...many]))).rejects.toMatchObject(refused(/more than 1,000 entries/));
    expect(await leftovers(dir)).toEqual([]);
  });
});

describe('a hostile archive', () => {
  const files = epubFiles();
  const withOpf = (change) => files.map(([name, content]) => [name, name.endsWith('.opf') ? change(content) : content]);
  const hostile = {
    'a path that climbs out': [zip([...files, [`${up}/x`, 'y']]), /unsafe archive path/],
    'an absolute path': [zip([...files, ['/x', 'y']]), /unsafe archive path/],
    'a backslash path': [zip([...files, ['OEBPS\\c1.xhtml', 'y']]), /unsafe archive path/],
    'duplicate entry names': [zip([...files, ['OEBPS/c1.xhtml', 'y']]), /duplicate archive paths/],
    'an XML file that defines entities': [zip(files.map(([name, content]) => [name, name === 'OEBPS/toc.ncx' ? `<!DOCTYPE x [<!ENTITY a "b">]>${content}` : content])), /must not define entities/],
    'an OPF that points outside the archive': [zip(files.map(([name, content]) => [name, name.endsWith('container.xml') ? content.replace('OEBPS/content.opf', `${up}/evil.opf`) : content])), /unsafe archive path/],
    'a manifest item that points outside the archive': [zip(withOpf((opf) => opf.replace('c1.xhtml', `${up}/${up}/c1.xhtml`))), /unsafe archive path/],
    'a file that is not a zip': [Buffer.from('Echo and Sam are not a zip file.'), /Could not read that EPUB/],
    'a zip that is not an EPUB': [zip([['notes.txt', 'Echo and Sam.']]), /no readable words/],
  };
  needsPython.each(Object.entries(hostile))('refuses %s', async (_, [buffer, reason]) => {
    const dir = freshDir();
    await expect(ingest(dir, buffer)).rejects.toMatchObject(refused(reason));
    expect(await leftovers(dir)).toEqual([]);
  });

  // A DOCTYPE whose internal subset gives every <x/> a 1 MB default for an attribute: two million of them were a gigabyte a second.
  const subset = `<!DOCTYPE x [<!ATTLIST x a CDATA "${'d'.repeat(1024 * 1024)}">]>`;
  const withSubset = (target, extra = '', declaration = subset) => zip(files.map(([name, content]) => [name, name === target ? content.replace('?>\n', `?>\n${declaration}\n`).replace(/(<\/\w+>)$/, `${extra}$1`) : content]));
  needsPython.each([
    ['the package file', 'OEBPS/content.opf', '<x/>'.repeat(2_000_000)],
    ['container.xml', 'META-INF/container.xml', ''],
    ['the nav page', 'OEBPS/nav.xhtml', ''],
    ['the NCX', 'OEBPS/toc.ncx', ''],
  ])('refuses an ATTLIST declared in %s at once', async (_, target, extra) => {
    const started = performance.now();
    await expect(ingest(freshDir(), withSubset(target, extra))).rejects.toMatchObject(refused(/must not define entities or attributes/));
    expect(performance.now() - started).toBeLessThan(1000);
  });

  needsPython('refuses any declaration inside the DOCTYPE, in UTF-16 too, and still loads a plain NCX DOCTYPE', async () => {
    for (const declaration of ['<!DOCTYPE x [<!ELEMENT x ANY>]>', '<!DOCTYPE x [<!NOTATION n SYSTEM "n">]>', '<!DOCTYPE x [ ]>']) {
      await expect(ingest(freshDir(), withSubset('OEBPS/toc.ncx', '', declaration))).rejects.toMatchObject(refused(/must not define entities or attributes/));
    }
    const utf16 = zip(files.map(([name, content]) => [name, name === 'OEBPS/toc.ncx' ? Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(content.replace(/^<\?xml[^>]*\?>\n/, `${subset}\n`), 'utf16le')]) : content]));
    await expect(ingest(freshDir(), utf16)).rejects.toMatchObject(refused(/must not define entities or attributes/));
    const plain = '<!DOCTYPE ncx PUBLIC "-//NISO//DTD ncx 2005-1//EN" "http://www.daisy.org/z3986/2005/ncx-2005-1.dtd">';
    expect((await ingest(freshDir(), withSubset('OEBPS/toc.ncx', '', plain))).chapterCount).toBe(3);
  });

  // Each shape cost gigabytes before the limits; now each is refused, quickly, by the element and depth caps or by the memory limit.
  const flooded = (target, pieces) => zip(files.map(([name, content]) => [name, name === target ? content.replace(/<\/(\w+)>$/, `${pieces}</$1>`) : content]));
  needsPython.each([
    ['millions of empty elements in the package file', flooded('OEBPS/content.opf', '<x/>'.repeat(2_000_000)), /too many elements/],
    ['a quarter of a million navPoints that are never closed', flooded('OEBPS/toc.ncx', '<navPoint>'.repeat(250_000)), /too many elements or is nested too deeply/],
    ['an XHTML page of nested SVG', zip(files.map(([name, content]) => [name, name === 'OEBPS/c1.xhtml' ? `<html><body><p>x</p>${'<svg>'.repeat(1_000_000)}` : content])), /nested too deeply/],
  ])('refuses %s', async (_, buffer, reason) => {
    const started = performance.now();
    await expect(ingest(freshDir(), buffer)).rejects.toMatchObject(refused(reason));
    expect(performance.now() - started).toBeLessThan(5000);
  });

  // 512 MB of address space is the child's ceiling on Linux and macOS; Windows has no such limit, only the 30 seconds.
  it.skipIf(!python || process.platform === 'win32')('stops a 59 MB paragraph of wide characters with a sentence about memory', async () => {
    const paragraph = '\u4f60\u597d\u{1F600} text '.repeat(Math.ceil(59 * 1024 * 1024 / 22));
    await expect(ingest(freshDir(), zip(files.map(([name, content]) => [name, name === 'OEBPS/c1.xhtml' ? `<html><body><p>${paragraph}</p></body></html>` : content])))).rejects.toMatchObject(refused(/needs more memory than the Library allows/));
  });

  needsPython('reads a spine of 10,000 items in the time a normal book takes, and keeps each page once', async () => {
    const spine = Array.from({ length: 10_000 }, (_, i) => `<itemref idref="c${(i % 3) + 1}"/>`).join('');
    const started = performance.now();
    const stored = await ingest(freshDir(), zip(withOpf((opf) => opf.replace(/<spine toc="ncx">.*<\/spine>/, `<spine toc="ncx">${spine}</spine>`))));
    expect(stored.chapterCount).toBe(3);
    expect(performance.now() - started).toBeLessThan(5000);
  });

  needsPython('reads a 5 MB XHTML chapter with no tag closed as one chapter of short paragraphs, in the time a normal book takes', async () => {
    const unclosed = '<div><b><i><p>word '.repeat(Math.ceil(5 * 1024 * 1024 / 20));
    const started = performance.now();
    const archive = zip(epubFiles({ chapters: [{ title: 'Open', paragraphs: [] }] }).map(([name, content]) => [name, name.endsWith('c1.xhtml') ? `<html><body>${unclosed}` : content]));
    const stored = await ingest(freshDir(), archive);
    expect([stored.chapterCount, stored.chapters[0].title]).toEqual([1, 'Open']);
    expect(performance.now() - started).toBeLessThan(10_000);
  });
});

describe('what the server still enforces on an EPUB', () => {
  needsPython('stops at 3,000 chapters, cleans and cuts titles to 200 characters, and drops control characters', async () => {
    const dir = freshDir();
    const chapters = (count) => book(`[{"title": "x" * 500 + "\\u202e", "paragraphs": ["word\\u0007s", " "]} for _ in range(${count})]`);
    const stored = await ingest(dir, epub(), { epub: await stub(chapters(library.MAX_CHAPTERS)) });
    expect(stored.chapterCount).toBe(library.MAX_CHAPTERS);
    expect(stored.chapters[0].title).toBe('x'.repeat(200));
    expect((await library.getChapter(dir, stored.id, 0)).paragraphs).toEqual(['words']);
    await expect(ingest(dir, epub(), { epub: await stub(chapters(library.MAX_CHAPTERS + 1)) })).rejects.toMatchObject(refused(/more than 3000 chapters/));
    expect(await leftovers(dir)).toEqual([]);
  });

  needsPython('refuses a book whose text is over the 5 MB text limit, and takes one just under it', async () => {
    const paragraph = 'a'.repeat(1024 * 1024);
    const withText = (count) => epub({ chapters: Array.from({ length: count }, (_, i) => ({ title: `C${i}`, paragraphs: [paragraph] })) });
    const dir = freshDir();
    expect((await ingest(dir, withText(4))).chapterCount).toBe(4);
    await expect(ingest(dir, withText(6))).rejects.toMatchObject(refused(/text of that EPUB is over the 5 MB limit/));
    expect(await leftovers(dir)).toEqual([]);
  });

  needsPython('names Chapter N for a chapter with no usable title, and uses the EPUB\'s own title and author when none is typed', async () => {
    const stored = await ingest(freshDir(), epub(), { epub: await stub(book('[{"title": "\\u202e", "paragraphs": ["Sam"]}, {"title": None, "paragraphs": ["Echo"]}, {"title": "Empty", "paragraphs": []}]')) });
    expect(stored.chapters.map((c) => c.title)).toEqual(['Chapter 1', 'Chapter 2']);
    expect([stored.title, stored.author]).toEqual(['Stub', null]);
  });
});

describe('the text of a chapter', () => {
  const page = (body, head = '') => `<html xmlns="http://www.w3.org/1999/xhtml"><head>${head}</head><body>${body}</body></html>`;
  const chapterPages = (pages) => zip(epubFiles().map(([name, content]) => [name, pages[name.slice(6, 8)] === undefined || !name.endsWith('.xhtml') ? content : pages[name.slice(6, 8)]]));
  const paragraphsOf = async (dir, stored, index) => (await library.getChapter(dir, stored.id, index)).paragraphs;

  needsPython('is read with the encodings a book may name, and never runs a slow or odd codec named by the page', async () => {
    const text = 'Echo and Sam. ';
    const started = performance.now();
    const dir = freshDir();
    const stored = await ingest(dir, chapterPages({
      c1: Buffer.concat([Buffer.from('<html><head><meta charset="ISO_8859-1"/></head><body><p>Caf'), Buffer.from([0xe9]), Buffer.from('</p></body></html>')]),
      c2: page(`<p>${text.repeat(Math.ceil(3 * 1024 * 1024 / text.length))}</p>`, '<meta charset="punycode"/>'),
      c3: page(`<p>${text}</p>`, '<meta charset="hex"/>'),
    }));
    expect(await paragraphsOf(dir, stored, 0)).toContain('Café');
    expect((await paragraphsOf(dir, stored, 1))[0].startsWith(text.trim())).toBe(true);
    expect(await paragraphsOf(dir, stored, 2)).toEqual([text.trim()]);
    expect(performance.now() - started).toBeLessThan(5000);
  });

  needsPython('leaves out a first heading that repeats the chapter title, and keeps every other heading', async () => {
    const dir = freshDir();
    const stored = await ingest(dir, chapterPages({
      c1: page('<h1>The Door</h1><p>Echo knocked.</p><h2>The Door</h2><p>Sam answered.</p>'),
      c2: page('<h2>Chapter 2 The Stair</h2><p>Down.</p>'),
      c3: page('<p>Before the title.</p><h1>The Lamp Room</h1><p>Lit.</p>'),
    }));
    expect(await paragraphsOf(dir, stored, 0)).toEqual(['Echo knocked.', 'The Door', 'Sam answered.']);
    // A heading longer than the title stays: leaving it out would lose words ("In The End" under "The End") that are shown nowhere else.
    expect(await paragraphsOf(dir, stored, 1)).toEqual(['Chapter 2 The Stair', 'Down.']);
    expect(await paragraphsOf(dir, stored, 2)).toEqual(['Before the title.', 'The Lamp Room', 'Lit.']);
  });

  needsPython('keeps the only heading of a chapter that has nothing else, and a heading that is not the title', async () => {
    const dir = freshDir();
    const stored = await ingest(dir, chapterPages({ c1: page('<h1>The Door</h1>'), c2: page('<h1>Another name</h1><p>Down.</p>'), c3: page('<h1>Lamp Room</h1><p>Lit.</p>') }));
    expect(stored.chapterCount).toBe(3);
    expect(await paragraphsOf(dir, stored, 0)).toEqual(['The Door']);
    expect(await paragraphsOf(dir, stored, 1)).toEqual(['Another name', 'Down.']);
    expect(await paragraphsOf(dir, stored, 2)).toEqual(['Lit.']); // the title "The Lamp Room" already holds this heading in full
  });
});

describe('finding Python again', () => {
  // A fresh copy of epub.mjs for each test, so none inherits the interpreter another found. The folder-of-symlinks stands in for PATH.
  const posix = it.skipIf(!python || process.platform === 'win32');
  const withPath = async (path, work) => {
    const saved = process.env.PATH;
    process.env.PATH = path;
    vi.resetModules();
    try {
      return await work(await import('../epub.mjs'));
    } finally {
      process.env.PATH = saved;
    }
  };
  const folderWithPython = async () => {
    const dir = join(scratch, `bin${n++}`);
    await mkdir(dir);
    await symlink(python, join(dir, 'python3'));
    return dir;
  };
  const file = async () => { const path = join(scratch, `f${n++}.epub`); await writeFile(path, epub()); return path; };

  posix('looks again when the remembered interpreter has gone, and uses the next one on PATH', async () => {
    const [first, second] = [await folderWithPython(), await folderWithPython()];
    await withPath(`${first}:${second}`, async ({ parseEpub }) => {
      expect((await parseEpub(await file())).chapters).toHaveLength(3);
      await rm(join(first, 'python3'));
      expect((await parseEpub(await file())).chapters).toHaveLength(3);
    });
  });

  posix('does not search again for a few minutes after finding no Python', async () => {
    const empty = join(scratch, `bin${n++}`);
    await mkdir(empty);
    await withPath(empty, async ({ parseEpub }) => {
      await expect(parseEpub(await file())).rejects.toMatchObject({ message: /need Python 3/ });
      process.env.PATH = await folderWithPython();
      await expect(parseEpub(await file())).rejects.toMatchObject({ message: /need Python 3/ });
    });
  });
});

describe('the child process', () => {
  needsPython('gets a fixed argument list, Python\'s isolated mode, and none of the app\'s secrets', async () => {
    const secrets = { LIBRARY_TEST_API_KEY: 'a', LIBRARY_TEST_TOKEN: 'b', LIBRARY_TEST_SECRET: 'c', ANTHROPIC_API_KEY: 'd', ANTHROPIC_BASE_URL: 'e' };
    const saved = Object.fromEntries(Object.keys(secrets).map((name) => [name, process.env[name]]));
    Object.assign(process.env, secrets);
    const dir = freshDir();
    try {
      const probe = 'info = {"isolated": sys.flags.isolated, "argv": sys.argv, "env": sorted(os.environ), "inStaging": os.path.exists(sys.argv[2])}';
      const stored = await ingest(dir, epub(), { epub: await stub(`${probe}\n${book('[{"title": "Info", "paragraphs": [json.dumps(info)]}]')}`) });
      const info = JSON.parse((await library.getChapter(dir, stored.id, 0)).paragraphs[0]);
      expect(info.isolated).toBe(1);
      expect(info.argv).toHaveLength(3);
      expect(isAbsolute(info.argv[0])).toBe(true);
      expect(info.argv[1]).toBe('epub');
      expect(basename(dirname(info.argv[2])).startsWith('.upload-')).toBe(true);
      expect(info.inStaging).toBe(true);
      // Windows gives every process its user's profile names (USERPROFILE, HOMEPATH...) whatever environment it is handed.
      const kept = process.platform === 'win32' ? /KEY|TOKEN|SECRET|ANTHROPIC/i : /KEY|TOKEN|SECRET|ANTHROPIC|HOME|USER/i;
      expect(info.env.filter((name) => kept.test(name))).toEqual([]);
      expect(info.env.map((name) => name.toUpperCase())).toContain('PATH');
    } finally {
      for (const [name, value] of Object.entries(saved)) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    }
  });
});

describe('the upload route', () => {
  async function serve() {
    const app = express();
    app.use('/api/plugins/library', makeRouter({ config: { server: { db_path: join(freshDir(), 'sanctum.db') } }, log: () => {}, express, Router: express.Router }));
    const server = app.listen(0, '127.0.0.1');
    servers.push(server);
    await once(server, 'listening');
    return `http://127.0.0.1:${server.address().port}/api/plugins/library`;
  }
  const upload = (filename, body) => ({ method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Filename': encodeURIComponent(filename) }, body });

  needsPython('takes an EPUB and reads it back', async () => {
    const base = await serve();
    const created = await fetch(`${base}/upload`, upload('lamp.epub', epub()));
    expect(created.status).toBe(201);
    const { book: stored } = await created.json();
    expect([stored.title, stored.author, stored.format]).toEqual(['The Lamp Room', 'Echo', 'epub']);
    const chapter = await (await fetch(`${base}/books/${stored.id}/chapters/2`)).json();
    expect(chapter.chapter.title).toBe('The Lamp Room');
  });

  it('allows an EPUB up to 30 MB and a text book up to 5 MB, and says PDF is not supported', async () => {
    const base = await serve();
    const refuse = async (filename, size) => {
      const response = await fetch(`${base}/upload`, upload(filename, Buffer.alloc(size, 0x20)));
      return [response.status, (await response.json()).error];
    };
    expect(await refuse('big.epub', 31 * 1024 * 1024)).toEqual([413, 'The file is over the 30 MB limit.']);
    expect(await refuse('big.txt', 6 * 1024 * 1024)).toEqual([413, 'The file is over the 5 MB limit.']);
    expect(await refuse('a.pdf', 10)).toEqual([400, 'PDF books are not supported. Upload a .txt, .md or .epub file.']);
  });
});
