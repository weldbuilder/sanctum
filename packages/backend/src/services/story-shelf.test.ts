// Page turns with the companion stubbed: Begin and a move each start exactly one turn in the shelf's own thread, the prompt carries
// the bible (Begin) or the scene and the move, the phone is told, and a turn that comes back without a page says so and can be asked again.
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../config.js', async () => {
  const actual = await vi.importActual<typeof import('../config.js')>('../config.js');
  const cfg = { identity: { companion_name: 'Echo', user_name: 'Sam', timezone: 'UTC' }, server: {}, hooks: { safe_write_prefixes: [] } };
  return { ...actual, PROJECT_ROOT: '/sanctum', getSanctumConfig: () => cfg };
});

import { initDb, getThread, getMessages } from './db.js';
import { registry } from './ws.js';
import { createStoryBook } from './story-shelf-db.js';
import { beginStoryBook, makeStoryMove, storyBookView, writeStoryScene, TURN_ENDED_EMPTY, SHELF_THREAD_NAME, type StoryLane } from './story-shelf.js';

type Call = { threadId: string; prompt: string; opts?: { platform?: string; memory?: string }; done: (answer?: string) => void; fail: (e: Error) => void };
let calls: Call[];
const lane: StoryLane = {
  processMessage: (threadId, prompt, _meta, opts) => new Promise<string>((resolve, reject) => { calls.push({ threadId, prompt, opts, done: (a = 'ok') => resolve(a), fail: reject }); }),
};
const broadcast = vi.spyOn(registry, 'broadcast');
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => { initDb(':memory:'); calls = []; broadcast.mockClear(); });

const shelve = () => createStoryBook({ title: 'The Night Market', genre: 'cozy gothic', bible: 'THE SHAPE OF IT\nThe stalls move at night.' });

describe('page turns', () => {
  it('Begin starts exactly one turn in the shelf\'s own thread, carrying the bible; the scene it writes settles it', async () => {
    const book = shelve();
    expect(beginStoryBook(lane, book.id).book.pending).toBe(true);
    expect(calls).toHaveLength(1);
    expect(() => beginStoryBook(lane, book.id)).toThrow('A page is already on its way for this book.');
    expect(calls).toHaveLength(1);

    const [turn] = calls;
    expect(turn.prompt.startsWith('[THE STORY SHELF — Sam opened “The Night Market”]')).toBe(true);
    expect(turn.prompt).toContain('The stalls move at night.');
    expect(turn.prompt).toContain(`node /sanctum/tools/res.mjs shelf scene ${book.id}`);
    expect(turn.opts).toEqual({ platform: 'api', memory: 'none' }); // a story's turns stay out of the owner's memory
    const thread = getThread(turn.threadId)!;
    expect(thread).toMatchObject({ name: SHELF_THREAD_NAME, type: 'named' });
    expect(thread.archived_at).not.toBeNull();
    expect(broadcast).toHaveBeenCalledWith({ type: 'story_update', bookId: book.id });

    writeStoryScene(book.id, { text: 'The gate is open.', choices: ['Go in'] });
    turn.done();
    await settle();
    expect(storyBookView(book.id).book).toMatchObject({ pending: false, turnError: null, awaiting: 'move' });
  });

  it('a move starts exactly one turn in the same thread, carrying the scene it answers and the move', async () => {
    const book = shelve();
    beginStoryBook(lane, book.id);
    writeStoryScene(book.id, { text: 'The gate is open.', choices: ['Go in', 'Wait'] });
    calls[0].done();
    await settle();

    makeStoryMove(lane, book.id, { choiceId: 'c2' });
    expect(calls).toHaveLength(2);
    const turn = calls[1];
    expect(turn.threadId).toBe(calls[0].threadId);
    expect(turn.prompt.startsWith('[THE STORY SHELF — Sam turned a page in “The Night Market”]')).toBe(true);
    expect(turn.prompt).toContain('The gate is open.');
    expect(turn.prompt).toContain('Sam\'s move: chose c2, “Wait”.');
    expect(turn.prompt).not.toContain('The stalls move at night.');
    // The move goes into the thread in the person's own words.
    expect(getMessages({ threadId: turn.threadId, limit: 10 }).map((m) => [m.role, m.content])).toContainEqual(['user', 'Wait']);
  });

  it('a turn that cannot run (the companion busy, or the turn failing) is never lost silently: the book says why and can be asked again', async () => {
    const book = shelve();
    beginStoryBook(lane, book.id);
    writeStoryScene(book.id, { text: 'The gate is open.', choices: ['Go in'] });
    calls[0].done();
    await settle();

    makeStoryMove(lane, book.id, { choiceId: 'c1' });
    calls[1].done('[Echo is busy — please try again in a moment]'); // the queue gave up without running the turn
    await settle();
    expect(storyBookView(book.id).book).toMatchObject({ pending: false, turnError: TURN_ENDED_EMPTY, awaiting: 'scene' });
    expect(() => makeStoryMove(lane, book.id, { choiceId: 'c1' })).toThrow('Your move is already in');

    beginStoryBook(lane, book.id); // "Ask again"
    expect(calls).toHaveLength(3);
    expect(calls[2].prompt).toContain('Sam\'s move: chose c1, “Go in”.');
    expect(storyBookView(book.id).book).toMatchObject({ pending: true, turnError: null });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    calls[2].fail(new Error('update running'));
    await settle();
    expect(storyBookView(book.id).book).toMatchObject({ pending: false, turnError: TURN_ENDED_EMPTY });

    writeStoryScene(book.id, { text: 'Inside, the stalls stir.', choices: ['Look around'] }); // a late scene clears the stale error
    expect(storyBookView(book.id).book).toMatchObject({ turnError: null, awaiting: 'move' });
  });

  it('asking again does not put the person\'s move into the thread again, and says it is a re-ask', async () => {
    const book = shelve();
    beginStoryBook(lane, book.id);
    writeStoryScene(book.id, { text: 'The gate is open.', choices: ['Go in'] });
    calls[0].done();
    await settle();
    makeStoryMove(lane, book.id, { choiceId: 'c1' });
    for (let i = 1; i <= 3; i++) {
      calls[i].done(); // the turn ends without a page
      await settle();
      beginStoryBook(lane, book.id);
    }
    expect(calls).toHaveLength(5);
    expect(calls[1].prompt).not.toContain('asking again');
    expect(calls[4].prompt).toContain('Sam is asking again for the page that did not arrive.');
    expect(getMessages({ threadId: calls[0].threadId, limit: 20 }).filter((m) => m.role === 'user').map((m) => m.content)).toEqual(['Go in']);
  });

  it('a turn that never settles is treated as ended without a page after 30 minutes', async () => {
    vi.useFakeTimers();
    try {
      const book = shelve();
      beginStoryBook(lane, book.id);
      await vi.advanceTimersByTimeAsync(30 * 60 * 1000 - 1);
      expect(storyBookView(book.id).book.pending).toBe(true);
      await vi.advanceTimersByTimeAsync(1);
      expect(storyBookView(book.id).book).toMatchObject({ pending: false, turnError: TURN_ENDED_EMPTY });
      calls[0].done(); // settling late changes nothing
      await vi.advanceTimersByTimeAsync(0);
      expect(storyBookView(book.id).book.pending).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
