// Copyright 2026 Aerie Systems. Licensed under the Apache License 2.0. Porting code from here? Keep this line, and credit Aerie in your NOTICE file for this and anything ported before.
// Modified for Sanctum, 2026: one companion, its own queue, res verbs.
/**
 * The Story Shelf: page turns, the shelf's own thread, and the live update to the phone.
 *
 * The tables and the rules live in story-shelf-db.ts. This module adds what needs the rest of the house.
 *
 * A PAGE TURN IS A COMPANION TURN in the shelf's own thread ("The Story Shelf", archived so it stays out of
 * the chat lists). When the person taps Begin on a new book, or makes a move, the companion is handed one turn
 * through AgentService.processMessage, which queues it behind whatever the companion is doing. The turn says
 * which book, what the page answers and how to write it (`res shelf scene`); the chat reply stays in that thread.
 *
 * A TURN THAT COMES BACK WITHOUT A PAGE SAYS SO. The queue can give up (full, or a long wait), the turn can fail,
 * or the companion can simply write no page. Whatever happened, the book says why and the person can ask again
 * (the same Begin door). Whether a turn is on its way is kept in memory: a restart forgets it, and the book then
 * offers "Ask again" with the plain sentence.
 */

import crypto from 'crypto';
import { join } from 'path';
import { STORY_LIMITS, type StoryBook, type StoryBookSummary } from '@sanctum/shared';
import { PROJECT_ROOT, getSanctumConfig } from '../config.js';
import { archiveThread, createMessage, createThread, getConfig, getThread, setConfig } from './db.js';
import { registry } from './ws.js';
import { StoryShelfError, addStoryScene, getStoryBook, listStoryBooks, recordStoryMove, type StoredBook } from './story-shelf-db.js';

/** The part of the companion a page turn uses. AgentService is one. */
export interface StoryLane {
  processMessage(threadId: string, content: string, threadMeta?: { name: string; type: 'daily' | 'named' }, opts?: { platform?: 'api'; memory?: 'none' }): Promise<string>;
}

export const SHELF_THREAD_NAME = 'The Story Shelf';
const THREAD_KEY = 'story_shelf.thread_id';
export const TURN_ENDED_EMPTY = 'The page turn ended without a new page. Ask again when you are ready.';

/** A turn that has not settled after this long is treated as ended without a page. */
const TURN_TIMEOUT_MS = 30 * 60 * 1000;

/** How many page turns each book has on their way (a move can follow a scene written while its turn still runs), and why the last turn of a book came back without a page. */
const pending = new Map<string, number>();
const turnErrors = new Map<string, string>();

/** Tell the phone the shelf changed. It re-reads the shelf, and the open book when it is the one named. */
export function notifyStory(bookId: string | null): void {
  try {
    registry.broadcast({ type: 'story_update', bookId });
  } catch (error) {
    console.warn('[story-shelf] live update failed:', error);
  }
}

function withTurn(book: StoredBook): StoryBook {
  return { ...book, pending: pending.has(book.id), turnError: turnErrors.get(book.id) ?? null };
}

/** A book as the shelf lists it. */
export function summaryOf(book: StoredBook): StoryBookSummary {
  const { bible: _bible, pages: _pages, ...summary } = withTurn(book);
  return summary;
}

export function storyShelfView(): { books: StoryBookSummary[] } {
  return { books: listStoryBooks().map(summaryOf) };
}

export function storyBookView(bookId: string): { book: StoryBook } {
  const book = getStoryBook(bookId);
  if (!book) throw new StoryShelfError(404, 'There is no book with that id on the shelf.');
  return { book: withTurn(book) };
}

/** The companion writes a scene: any earlier turn error for the book is stale now, and the phone is told. */
export function writeStoryScene(bookId: string, input: { text?: unknown; choices?: unknown }): ReturnType<typeof addStoryScene> {
  const written = addStoryScene(bookId, input);
  turnErrors.delete(written.book.id);
  notifyStory(written.book.id);
  return written;
}

/** The shelf's own thread, made (and archived) the first time a page turn needs it. */
function ensureShelfThread(): string {
  const existing = getConfig(THREAD_KEY);
  if (existing && getThread(existing)) return existing;
  const at = new Date().toISOString();
  const thread = createThread({ name: SHELF_THREAD_NAME, type: 'named', createdAt: at });
  archiveThread(thread.id, at);
  setConfig(THREAD_KEY, thread.id);
  return thread.id;
}

/** A scene longer than this is cut on its way into a turn; the whole book is one `res shelf read` away. */
const SCENE_IN_TURN_MAX = 6000;
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);

/**
 * The turn handed to the companion. An opening carries the bible; a move carries the scene it answers and the
 * move, and leaves the bible behind, because it can run long and the whole book is one read away.
 */
function buildStoryTurnPrompt(book: StoredBook, owner: string, sc: string, again: boolean): string {
  const opening = book.awaiting === 'opening';
  const lines = [
    opening ? `[THE STORY SHELF — ${owner} opened “${book.title}”]` : `[THE STORY SHELF — ${owner} turned a page in “${book.title}”]`,
    `A page turn on the Story Shelf, where you write choose-your-own-path books and run them for ${owner}. `
      + 'This is a story turn, not a software task: do not inspect or edit code.',
    `Book: “${book.title}” · ${book.genre} · id ${book.id}`,
  ];
  if (opening) {
    lines.push('It has no pages yet. Write its opening scene.', 'The bible you wrote for it:', '<<<', book.bible, '>>>');
  } else {
    const move = book.pages[book.pages.length - 1];
    const scene = [...book.pages].reverse().find((page) => page.kind === 'scene');
    if (scene) {
      lines.push(`The scene ${owner} was answering:`, '<<<', clip(scene.text, SCENE_IN_TURN_MAX), '>>>');
      lines.push(`Its choices: ${scene.choices.length > 0 ? scene.choices.map((c) => `${c.id} “${c.label}”`).join(' · ') : 'none'}`);
    }
    lines.push(move.choiceId ? `${owner}'s move: chose ${move.choiceId}, “${move.text}”.` : `${owner}'s move, in their own words: “${move.text}”`);
    if (again) lines.push(`${owner} is asking again for the page that did not arrive.`);
    lines.push(`The bible is not repeated on every page: \`${sc} shelf read ${book.id}\` prints the whole book.`);
  }
  lines.push(
    'How to answer:',
    `- Write the scene first: put {"text": "<the scene>", "choices": ["<a choice>", "<another>"]} in a JSON file, then run \`${sc} shelf scene ${book.id} <that file>\`. `
      + `The scene is the answer; \`${sc} help shelf\` and the story-shelf skill have the rest.`,
    `- Offer at most ${STORY_LIMITS.choices} choices. ${owner} can also answer in their own words.`,
    `- When the story has ended, write the last scene and then \`${sc} shelf finish ${book.id}\`.`,
    '- Your chat reply stays in the shelf\'s own thread: a line or two at most, never a retelling of the scene.',
  );
  return lines.join('\n');
}

/** `again`: the person is asking for a page that did not arrive, so their move is already in the thread. */
function startTurn(lane: StoryLane, book: StoredBook, again: boolean): void {
  const owner = getSanctumConfig().identity.user_name?.trim() || 'Your person';
  const sc = `node ${join(PROJECT_ROOT, 'tools', 'res.mjs').replace(/\\/g, '/')}`;
  const newest = book.pages[book.pages.length - 1];
  const threadId = ensureShelfThread();
  // The turn opens the thread with the person's move in their own words, or a line from the house for an opening.
  if (!again) {
    createMessage({
      id: crypto.randomUUID(),
      threadId,
      role: newest?.kind === 'move' ? 'user' : 'system',
      content: newest?.kind === 'move' ? newest.text : `Opened “${book.title}”.`,
      platform: 'api',
      createdAt: new Date().toISOString(),
    });
  }
  pending.set(book.id, (pending.get(book.id) ?? 0) + 1);
  turnErrors.delete(book.id);
  notifyStory(book.id);
  let settled = false;
  const settle = () => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    const left = (pending.get(book.id) ?? 1) - 1;
    if (left > 0) pending.set(book.id, left);
    else pending.delete(book.id);
    const after = getStoryBook(book.id);
    // Still waiting on the same page: the turn wrote none, whatever the reason.
    if (after && after.status === 'reading' && after.pages[after.pages.length - 1]?.id === newest?.id) turnErrors.set(book.id, TURN_ENDED_EMPTY);
    notifyStory(book.id);
  };
  const timer = setTimeout(settle, TURN_TIMEOUT_MS);
  timer.unref();
  lane.processMessage(threadId, buildStoryTurnPrompt(book, owner, sc, again), { name: SHELF_THREAD_NAME, type: 'named' }, { platform: 'api', memory: 'none' })
    .catch((error) => console.error('[story-shelf] a page turn failed:', error))
    .then(settle);
}

/**
 * Begin: ask for the page the book is waiting on. On a new book that is its opening; on a book whose last
 * page turn came back without a page, it asks again. Refused while a turn is on its way or the move is the person's.
 */
export function beginStoryBook(lane: StoryLane, bookId: string): { book: StoryBook } {
  const book = getStoryBook(bookId);
  if (!book) throw new StoryShelfError(404, 'There is no book with that id on the shelf.');
  if (book.status === 'finished') throw new StoryShelfError(409, 'That book is finished. A new story is a new book.');
  if (pending.has(book.id)) throw new StoryShelfError(409, 'A page is already on its way for this book.');
  if (book.awaiting === 'move') throw new StoryShelfError(409, 'The newest page is a scene, so the next move is yours.');
  startTurn(lane, book, book.awaiting === 'scene');
  return storyBookView(book.id);
}

/** The person's move goes in, and the companion is handed the page turn that answers it. */
export function makeStoryMove(lane: StoryLane, bookId: string, input: { choiceId?: unknown; text?: unknown }): { book: StoryBook } {
  startTurn(lane, recordStoryMove(bookId, input), false);
  return storyBookView(bookId);
}
