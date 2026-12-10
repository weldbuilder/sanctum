// The Story Shelf's books and pages on a real database file: a book keeps its place across a reopen, one move per scene,
// only the newest scene's choices, and a finished book takes nothing more.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initDb, getDb } from './db.js';
import { addStoryScene, createStoryBook, finishStoryBook, getStoryBook, listStoryBooks, recordStoryMove, StoryShelfError } from './story-shelf-db.js';

let dir = '';
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'story-shelf-')); initDb(join(dir, 'shelf.db')); });
afterEach(() => { getDb().close(); rmSync(dir, { recursive: true, force: true }); });

const shelve = () => createStoryBook({ title: 'The Night Market', genre: 'cozy gothic', blurb: 'Stalls trade places.', bible: 'THE SHAPE OF IT\nEcho runs a market that moves.' });
const refusal = (work: () => unknown) => {
  try { work(); } catch (error) { if (error instanceof StoryShelfError) return { status: error.status, message: error.message }; throw error; }
  throw new Error('not refused');
};

describe('the Story Shelf database', () => {
  it('a book keeps its place: a reopened database returns the same pages in order and the newest choices', () => {
    const book = shelve();
    expect(book.awaiting).toBe('opening');
    addStoryScene(book.id, { text: 'The gate is open.', choices: ['Go in', 'Wait'] });
    recordStoryMove(book.id, { choiceId: 'c2' });
    addStoryScene(book.id, { text: 'Sam waits; the lanterns move.', choices: ['Follow the lanterns'] });

    getDb().close();
    initDb(join(dir, 'shelf.db'));

    const again = getStoryBook(book.id)!;
    expect(again.pages.map((p) => [p.kind, p.text, p.choiceId])).toEqual([
      ['scene', 'The gate is open.', null],
      ['move', 'Wait', 'c2'],
      ['scene', 'Sam waits; the lanterns move.', null],
    ]);
    expect(again.pages[2].choices).toEqual([{ id: 'c1', label: 'Follow the lanterns' }]);
    expect(again).toMatchObject({ awaiting: 'move', sceneCount: 2, bible: 'THE SHAPE OF IT\nEcho runs a market that moves.', status: 'reading' });
    expect(listStoryBooks().map((b) => b.id)).toEqual([book.id]);
  });

  it('one move per scene: a second move while the newest page is a move is refused, and nothing goes in twice', () => {
    const book = shelve();
    expect(refusal(() => recordStoryMove(book.id, { text: 'I look around.' })).status).toBe(409); // no scene yet
    addStoryScene(book.id, { text: 'The gate is open.', choices: ['Go in'] });
    recordStoryMove(book.id, { choiceId: 'c1' });
    const second = refusal(() => recordStoryMove(book.id, { choiceId: 'c1' }));
    expect(second).toEqual({ status: 409, message: 'Your move is already in; the next page answers it.' });
    expect(refusal(() => recordStoryMove(book.id, { text: 'And again.' })).status).toBe(409);
    expect(getStoryBook(book.id)!.pages.map((p) => p.kind)).toEqual(['scene', 'move']);
    expect(getStoryBook(book.id)!.awaiting).toBe('scene');
  });

  it('a scene is taken only when the book is waiting for one: a second scene in a row is refused and the choices on offer stay', () => {
    const book = shelve();
    addStoryScene(book.id, { text: 'The gate is open.', choices: ['Go in'] });
    expect(refusal(() => addStoryScene(book.id, { text: 'A retry.', choices: ['Other'] })).status).toBe(409);
    expect(getStoryBook(book.id)!.pages).toHaveLength(1);
    expect(getStoryBook(book.id)!.pages[0].choices).toEqual([{ id: 'c1', label: 'Go in' }]);
    recordStoryMove(book.id, { choiceId: 'c1' });
    expect(addStoryScene(book.id, { text: 'Inside.' }).book.awaiting).toBe('move');
  });

  it('only the newest scene\'s choices are on offer; the person\'s own words always are', () => {
    const book = shelve();
    addStoryScene(book.id, { text: 'Two doors.', choices: ['Left door', 'Right door'] });
    recordStoryMove(book.id, { choiceId: 'c1' });
    addStoryScene(book.id, { text: 'One stair.', choices: ['Climb'] });
    expect(refusal(() => recordStoryMove(book.id, { choiceId: 'c2' })).status).toBe(400); // the older scene's choice
    expect(refusal(() => recordStoryMove(book.id, { choiceId: 'c1', text: 'both' })).status).toBe(400);
    expect(recordStoryMove(book.id, { text: '  I sit on the stair.  ' }).pages.at(-1)).toMatchObject({ kind: 'move', text: 'I sit on the stair.', choiceId: null });
  });

  it('a finished book takes no more pages or moves', () => {
    const book = shelve();
    addStoryScene(book.id, { text: 'The end comes early.', choices: ['Stay'] });
    expect(finishStoryBook(book.id)).toMatchObject({ status: 'finished', awaiting: 'nothing' });
    expect(refusal(() => addStoryScene(book.id, { text: 'One more.' })).status).toBe(409);
    expect(refusal(() => recordStoryMove(book.id, { choiceId: 'c1' })).status).toBe(409);
    expect(refusal(() => finishStoryBook(book.id)).status).toBe(409);
    expect(getStoryBook(book.id)!.pages).toHaveLength(1);
  });
});
