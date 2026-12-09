// The shared journal: pages the companion published, and the replies both people leave on them.
// Only reading and replying live here; the page that writes pages comes with the page slice.
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { LIMITS, ROLES, libraryError, locked, readJson, writeJson } from './storage.mjs';

const file = (dir) => join(dir, 'journal-shared.json');

async function readJournal(dir) {
  const data = await readJson(file(dir));
  if (!data) return { pages: [], unpublished: [] };
  if (!Array.isArray(data.pages) || !Array.isArray(data.unpublished)) throw new Error('The shared journal file is not valid.');
  const removed = new Set(data.unpublished);
  return { pages: data.pages.filter((page) => !removed.has(page.id)), unpublished: data.unpublished };
}

export async function list(dir) {
  const { pages } = await readJournal(dir);
  return pages.filter((page) => page.publishedAt).sort((a, b) =>
    b.date.localeCompare(a.date) || b.publishedAt.localeCompare(a.publishedAt));
}

export async function addReply(dir, id, input) {
  const { author, text } = input ?? {};
  if (!ROLES.includes(author)) throw libraryError(400, 'The author must be person or companion.');
  if (typeof text !== 'string' || !text.trim()) throw libraryError(400, 'The reply needs some text.');
  if (text.length > LIMITS.note) throw libraryError(400, `The reply is longer than ${LIMITS.note} characters.`);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  return locked(file(dir), async () => {
    const journal = await readJournal(dir);
    const page = journal.pages.find((p) => p.id === id && p.publishedAt);
    if (!page) throw libraryError(404, 'There is no such journal page.');
    if (!Array.isArray(page.replies)) page.replies = [];
    page.replies.push({ id: randomUUID(), author, text: text.trim(), at: new Date().toISOString() });
    await writeJson(file(dir), journal);
    return page;
  });
}
