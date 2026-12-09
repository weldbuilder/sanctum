import { describe, expect, it } from 'vitest';
import { shelfSection, threadNotes } from './shelf.js';

const note = (id, extra = {}) => ({ id, body: id, createdAt: '2026-12-03T10:00:00Z', ...extra });

describe('threadNotes', () => {
  it('nests replies under the top-level note, oldest first, and a reply to a reply joins the same thread', () => {
    const threads = threadNotes([
      note('a'),
      note('r2', { replyTo: 'r1', createdAt: '2026-12-03T12:00:00Z' }),
      note('r1', { replyTo: 'a', createdAt: '2026-12-03T11:00:00Z' }),
    ]);
    expect(threads.map((t) => t.id)).toEqual(['a']);
    expect(threads[0].replies.map((r) => r.id)).toEqual(['r1', 'r2']);
  });

  it('shows a reply whose parent is gone, and notes that reply to each other, as ordinary notes', () => {
    expect(threadNotes([note('lost', { replyTo: 'gone' })]).map((t) => t.id)).toEqual(['lost']);
    expect(threadNotes([note('x', { replyTo: 'y' }), note('y', { replyTo: 'x' })]).map((t) => t.id)).toEqual(['x', 'y']);
  });
});

describe('shelfSection', () => {
  it('moves a book to Finished at 99 percent', () => {
    const book = (chapterIndex, scrollRatio) => ({ chapterCount: 10, progress: { chapterIndex, scrollRatio } });
    expect(shelfSection(book(9, 0.9))).toBe('finished');
    expect(shelfSection(book(4, 0.5))).toBe('reading');
    expect(shelfSection({ chapterCount: 10 })).toBe('reading');
  });
});
