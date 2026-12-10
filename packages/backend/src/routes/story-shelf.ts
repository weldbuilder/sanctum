// Copyright 2026 Aerie Systems. Licensed under the Apache License 2.0. Porting code from here? Keep this line, and credit Aerie in your NOTICE file for this and anything ported before.
// Modified for Sanctum, 2026: both doors in one file.
// The Story Shelf's two doors (mounted in api.ts).
//
// The person's door, /api/story-shelf (a session): read the shelf, open a book, Begin, make a move. The person
// never writes a scene. Begin and a move each hand the companion a page turn, which answers on its own time:
// these doors answer as soon as the move is in, and the phone re-reads on `story_update`.
//
// The companion's door, /api/internal/shelf (the internal token; writes behind the app-write gate), reached
// through `res shelf ...`: read the shelf or a book, shelve a book, write a scene, finish a book.

import { Router, type Request, type Response } from 'express';
import { appWriteEnabled, appWriteGate } from '../middleware/app-write.js';
import { peek } from '../services/consent/gate.js';
import { StoryShelfError, createStoryBook, finishStoryBook } from '../services/story-shelf-db.js';
import { beginStoryBook, makeStoryMove, notifyStory, storyBookView, storyShelfView, summaryOf, writeStoryScene, type StoryLane } from '../services/story-shelf.js';

function answer(res: Response, work: () => unknown, status = 200): void {
  try {
    res.status(status).json(work());
  } catch (error) {
    if (error instanceof StoryShelfError) { res.status(error.status).json({ error: error.message }); return; }
    console.error('[story-shelf] request failed:', error);
    res.status(500).json({ error: 'The shelf could not do that just now; the server log has the details.' });
  }
}

/** The companion, or a plain refusal when the server is running without one or may not write a scene. */
function laneFor(req: Request): StoryLane {
  if (!appWriteEnabled() || !peek('app_write').allow) {
    throw new StoryShelfError(409, "The companion's write permission is off, so it cannot write a page (Settings → Permissions). Turn it on, then try again.");
  }
  const lane = req.app.locals.agentService as StoryLane | undefined;
  if (!lane) throw new StoryShelfError(503, 'The companion is not available, so no page can be asked for just now.');
  return lane;
}

export const storyShelfRouter = Router();
storyShelfRouter.get('/', (_req, res) => answer(res, storyShelfView));
storyShelfRouter.get('/books/:id', (req, res) => answer(res, () => storyBookView(String(req.params.id))));
storyShelfRouter.post('/books/:id/begin', (req, res) => answer(res, () => beginStoryBook(laneFor(req), String(req.params.id)), 202));
/** { choiceId } for a choice the newest scene offers, or { text } in the person's own words. */
storyShelfRouter.post('/books/:id/move', (req, res) => answer(res, () => makeStoryMove(laneFor(req), String(req.params.id), req.body ?? {}), 202));

export const storyShelfInternalRouter = Router();
storyShelfInternalRouter.get('/', (_req, res) => answer(res, storyShelfView));
storyShelfInternalRouter.get('/books/:id', (req, res) => answer(res, () => storyBookView(String(req.params.id))));
/** { title, genre, bible, blurb? } */
storyShelfInternalRouter.post('/books', appWriteGate, (req, res) => answer(res, () => {
  const book = createStoryBook(req.body ?? {});
  notifyStory(book.id);
  return { book: summaryOf(book) };
}, 201));
/** { text, choices? }: choices is a list of labels. */
storyShelfInternalRouter.post('/books/:id/scene', appWriteGate, (req, res) => answer(res, () => {
  const { book, page } = writeStoryScene(String(req.params.id), req.body ?? {});
  return { page, book: summaryOf(book) };
}, 201));
storyShelfInternalRouter.post('/books/:id/finish', appWriteGate, (req, res) => answer(res, () => {
  const book = finishStoryBook(String(req.params.id));
  notifyStory(book.id);
  return { book: summaryOf(book) };
}));
