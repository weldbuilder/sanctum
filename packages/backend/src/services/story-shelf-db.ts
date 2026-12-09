// Copyright 2026 Aerie Systems. Licensed under the Apache License 2.0. Porting code from here? Keep this line, and credit Aerie in your NOTICE file for this and anything ported before.
// Modified for Sanctum, 2026: one companion, books, scenes and moves only.
/**
 * The Story Shelf's books and pages (migrations/007_story_shelf.sql).
 *
 * A book goes on the shelf with its bible, the base story the companion wrote for it. Its pages go in order:
 * a scene is the companion's, a move is the person's, and each scene answers the move before it. The
 * companion writes through the internal routes; the person moves from the phone, which never writes a scene.
 *
 * ONE MOVE, THEN A SCENE. A move is only taken while the newest page is a scene, which is also what stops a
 * double tap from going in twice: the second tap finds the first move on top and is refused. Only the
 * newest scene's choices are on offer. A finished book takes no more pages or moves.
 *
 * Whether a page turn is on its way is the turn's own business (services/story-shelf.ts), not this table's.
 * This module is the only writer to the two tables and checks every status and kind itself.
 */

import crypto from 'crypto';
import {
  STORY_LIMITS,
  type StoryAwaiting,
  type StoryBook,
  type StoryBookStatus,
  type StoryChoice,
  type StoryPage,
  type StoryPageKind,
} from '@sanctum/shared';
import { getDb } from './db.js';

export class StoryShelfError extends Error {
  constructor(public status: 400 | 404 | 409 | 503, message: string) {
    super(message);
    this.name = 'StoryShelfError';
  }
}

const FINISHED = 'That book is finished. A new story is a new book.';
const NO_BOOK = 'There is no book with that id on the shelf.';

interface BookRow {
  id: string;
  title: string;
  genre: string;
  blurb: string | null;
  bible: string;
  status: StoryBookStatus;
  created_at: string;
  updated_at: string;
  finished_at: string | null;
}

interface PageRow {
  id: string;
  book_id: string;
  at: string;
  kind: StoryPageKind;
  text: string;
  choices_json: string | null;
  choice_id: string | null;
}

/** A book as this module knows it: everything but whether a page turn is on its way. */
export type StoredBook = Omit<StoryBook, 'pending' | 'turnError'>;

const now = () => new Date().toISOString();

// ─── Checking what is written ────────────────────────────────────────

function textOrNull(raw: unknown, field: string, max: number, singleLine: boolean): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string') throw new StoryShelfError(400, `${field} must be text.`);
  const value = singleLine ? raw.replace(/\s+/g, ' ').trim() : raw.trim();
  if (!value) return null;
  if (value.length > max) throw new StoryShelfError(400, `${field} must be ${max} characters or fewer (it was ${value.length}).`);
  return value;
}

function requiredText(raw: unknown, field: string, max: number, singleLine = false): string {
  const value = textOrNull(raw, field, max, singleLine);
  if (!value) throw new StoryShelfError(400, `${field} is required.`);
  return value;
}

/** A scene's choices: a list of labels, numbered by their place: c1, c2… */
function storyChoices(raw: unknown): StoryChoice[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new StoryShelfError(400, 'choices must be a list of labels.');
  if (raw.length > STORY_LIMITS.choices) {
    throw new StoryShelfError(400, `A scene offers at most ${STORY_LIMITS.choices} choices (it had ${raw.length}).`);
  }
  return raw.map((entry, index) => {
    const label = textOrNull(entry, `choice ${index + 1}`, STORY_LIMITS.choiceLabel, true);
    if (!label) throw new StoryShelfError(400, `choice ${index + 1} needs a label: the words the person taps.`);
    return { id: `c${index + 1}`, label };
  });
}

// ─── Reading ─────────────────────────────────────────────────────────

function bookRow(id: unknown): BookRow {
  const row = getDb().prepare('SELECT * FROM story_books WHERE id = ?').get(typeof id === 'string' ? id.trim() : '') as BookRow | undefined;
  if (!row) throw new StoryShelfError(404, NO_BOOK);
  return row;
}

function pagesOf(bookId: string): StoryPage[] {
  const rows = getDb().prepare('SELECT * FROM story_pages WHERE book_id = ? ORDER BY at, rowid').all(bookId) as PageRow[];
  return rows.map((row) => ({
    id: row.id,
    at: row.at,
    kind: row.kind,
    text: row.text,
    choices: row.choices_json ? (JSON.parse(row.choices_json) as StoryChoice[]) : [],
    choiceId: row.choice_id,
  }));
}

function awaitingOf(status: StoryBookStatus, pages: StoryPage[]): StoryAwaiting {
  if (status === 'finished') return 'nothing';
  if (!pages.some((page) => page.kind === 'scene')) return 'opening';
  return pages[pages.length - 1].kind === 'move' ? 'scene' : 'move';
}

function bookOf(row: BookRow): StoredBook {
  const pages = pagesOf(row.id);
  return {
    id: row.id,
    title: row.title,
    genre: row.genre,
    blurb: row.blurb,
    status: row.status,
    updatedAt: row.updated_at,
    finishedAt: row.finished_at,
    sceneCount: pages.filter((page) => page.kind === 'scene').length,
    awaiting: awaitingOf(row.status, pages),
    bible: row.bible,
    pages,
  };
}

export function getStoryBook(id: string): StoredBook | null {
  try {
    return bookOf(bookRow(id));
  } catch (error) {
    if (error instanceof StoryShelfError) return null;
    throw error;
  }
}

/** Every book: the ones being read first, most recently changed leading; then the finished ones. */
export function listStoryBooks(): StoredBook[] {
  const rows = getDb().prepare(`
    SELECT * FROM story_books
    ORDER BY CASE status WHEN 'finished' THEN 1 ELSE 0 END, updated_at DESC, rowid DESC
  `).all() as BookRow[];
  return rows.map(bookOf);
}

// ─── The companion's writes ──────────────────────────────────────────

/** Put a new book on the shelf. Its opening is written when the person taps Begin. */
export function createStoryBook(input: { title?: unknown; genre?: unknown; blurb?: unknown; bible?: unknown }): StoredBook {
  const title = requiredText(input.title, 'title', STORY_LIMITS.title, true);
  const genre = requiredText(input.genre, 'genre', STORY_LIMITS.genre, true);
  const blurb = textOrNull(input.blurb, 'blurb', STORY_LIMITS.blurb, false);
  const bible = requiredText(input.bible, 'bible', STORY_LIMITS.bible);
  const id = crypto.randomUUID();
  const at = now();
  getDb().prepare(`
    INSERT INTO story_books (id, title, genre, blurb, bible, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'reading', ?, ?)
  `).run(id, title, genre, blurb, bible, at, at);
  return getStoryBook(id)!;
}

/** Write a scene. */
export function addStoryScene(bookId: string, input: { text?: unknown; choices?: unknown }): { book: StoredBook; page: StoryPage } {
  const book = bookRow(bookId);
  if (book.status === 'finished') throw new StoryShelfError(409, FINISHED);
  const text = requiredText(input.text, 'text', STORY_LIMITS.sceneText);
  const choices = storyChoices(input.choices);
  const id = crypto.randomUUID();
  const at = now();
  const db = getDb();
  db.transaction(() => {
    db.prepare(`INSERT INTO story_pages (id, book_id, at, kind, text, choices_json, choice_id) VALUES (?, ?, ?, 'scene', ?, ?, NULL)`)
      .run(id, book.id, at, text, choices.length > 0 ? JSON.stringify(choices) : null);
    db.prepare('UPDATE story_books SET updated_at = ? WHERE id = ?').run(at, book.id);
  })();
  const stored = bookOf(bookRow(book.id));
  return { book: stored, page: stored.pages[stored.pages.length - 1] };
}

/** Close a book. It stays on the shelf, finished, and takes no more pages. */
export function finishStoryBook(bookId: string): StoredBook {
  const book = bookRow(bookId);
  if (book.status === 'finished') throw new StoryShelfError(409, 'That book is already finished.');
  const at = now();
  getDb().prepare("UPDATE story_books SET status = 'finished', finished_at = ?, updated_at = ? WHERE id = ?").run(at, at, book.id);
  return bookOf(bookRow(book.id));
}

// ─── The person's moves ──────────────────────────────────────────────

/**
 * The person's move, checked against the newest scene: { choiceId } for one of its choices, or { text } in their
 * own words. It is only taken while that scene is on top, so a second tap is refused rather than going in twice.
 */
export function recordStoryMove(bookId: string, input: { choiceId?: unknown; text?: unknown }): StoredBook {
  const db = getDb();
  return db.transaction(() => {
    const book = bookRow(bookId);
    if (book.status === 'finished') throw new StoryShelfError(409, FINISHED);
    const pages = pagesOf(book.id);
    const newest = pages[pages.length - 1];
    if (!newest) throw new StoryShelfError(409, 'That book has no scene to answer yet: its opening has not been written.');
    if (newest.kind === 'move') throw new StoryShelfError(409, 'Your move is already in; the next page answers it.');

    const choiceId = typeof input.choiceId === 'string' ? input.choiceId.trim() : '';
    const hasText = typeof input.text === 'string' && input.text.trim() !== '';
    if (choiceId && hasText) throw new StoryShelfError(400, 'A move is a choice or your own words, not both.');
    if (!choiceId && !hasText) throw new StoryShelfError(400, 'A move needs a choice or your own words.');
    let text: string;
    if (choiceId) {
      const choice = newest.choices.find((candidate) => candidate.id === choiceId);
      if (!choice) throw new StoryShelfError(400, 'That choice is not on offer: only the newest scene\'s choices are.');
      text = choice.label;
    } else {
      text = requiredText(input.text, 'Your move', STORY_LIMITS.moveText);
    }

    const at = now();
    db.prepare(`INSERT INTO story_pages (id, book_id, at, kind, text, choices_json, choice_id) VALUES (?, ?, ?, 'move', ?, NULL, ?)`)
      .run(crypto.randomUUID(), book.id, at, text, choiceId || null);
    db.prepare('UPDATE story_books SET updated_at = ? WHERE id = ?').run(at, book.id);
    return bookOf(bookRow(book.id));
  })();
}
