-- Adapted from Aerie's 014_story_shelf.sql (Apache-2.0); modified for Sanctum, 2026: one companion, no covers, pictures or keepsakes, books and pages only.
-- The Story Shelf: choose-your-own-path books the companion writes and the person reads on the phone.
-- Runs every boot like 001-006, so every statement is IF NOT EXISTS. A book holds its bible and its pages in order:
-- a scene is the companion's, a move is the person's, and each scene answers the move before it.
-- No CHECK lists on status or kind (SQLite cannot change one in place); services/story-shelf-db.ts is the only writer and checks both.
CREATE TABLE IF NOT EXISTS story_books (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  genre TEXT NOT NULL,
  blurb TEXT,
  bible TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'reading', -- 'reading' | 'finished'
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS story_pages (
  id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL REFERENCES story_books(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  kind TEXT NOT NULL, -- 'scene' | 'move'
  text TEXT NOT NULL,
  choices_json TEXT, -- a scene's choices, [{ id, label }]
  choice_id TEXT -- on a move: the choice taken; NULL for the person's own words
);

CREATE INDEX IF NOT EXISTS idx_story_pages_book ON story_pages(book_id, at);
