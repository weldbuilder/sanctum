// Copyright 2026 Aerie Systems. Licensed under the Apache License 2.0. Porting code from here? Keep this line, and credit Aerie in your NOTICE file for this and anything ported before.
// Modified for Sanctum, 2026: one companion, no pictures, widgets, state cards or keepsakes.
// The Story Shelf: the shapes its routes answer with.
//
// A shelf of choose-your-own-path books the companion writes and runs. The companion writes through
// `res shelf ...` (the internal routes, /api/internal/shelf/...); the phone reads the shelf, opens a book
// and makes a move through /api/story-shelf. The limits live here once, so the phone never offers what
// the backend will refuse.

/** A book is being read until the companion finishes it. */
export type StoryBookStatus = 'reading' | 'finished';

/** A scene is the companion's page. A move is the person's: a choice taken, or their own words. */
export type StoryPageKind = 'scene' | 'move';

/** What a book is waiting on, decided from its pages. */
export type StoryAwaiting =
  /** No scene yet: the opening is written when the person taps Begin. */
  | 'opening'
  /** The newest page is the person's move: the next scene answers it. */
  | 'scene'
  /** The newest page is a scene: the next move is the person's. */
  | 'move'
  /** The book is finished. */
  | 'nothing';

/** Length caps in characters, after trimming. The skill file quotes these. */
export const STORY_LIMITS = {
  title: 120,
  genre: 40,
  blurb: 600,
  bible: 20000,
  sceneText: 12000,
  moveText: 1000,
  choices: 6,
  choiceLabel: 120,
} as const;

export interface StoryChoice {
  /** c1, c2… by its place in the scene. */
  id: string;
  label: string;
}

export interface StoryPage {
  id: string;
  /** ISO timestamp. Pages arrive oldest first. */
  at: string;
  kind: StoryPageKind;
  /** The scene, or the move as the person made it (a choice's label, or their own words). */
  text: string;
  /** The choices a scene offers. Empty on a move, and on a scene that offers none. */
  choices: StoryChoice[];
  /** On a move: the id of the choice taken, or null for the person's own words. */
  choiceId: string | null;
}

/** A book as the shelf lists it: everything but the bible and the pages. */
export interface StoryBookSummary {
  id: string;
  title: string;
  genre: string;
  blurb: string | null;
  status: StoryBookStatus;
  updatedAt: string;
  finishedAt: string | null;
  sceneCount: number;
  awaiting: StoryAwaiting;
  /** A page turn is on its way for this book right now. */
  pending: boolean;
  /** Why the last page turn came back without a page, when it did. */
  turnError: string | null;
}

export interface StoryBook extends StoryBookSummary {
  /** The base story the companion wrote for it. */
  bible: string;
  pages: StoryPage[];
}
