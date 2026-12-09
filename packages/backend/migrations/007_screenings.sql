-- Copyright 2026 Aerie Systems. Licensed under the Apache License 2.0. Porting code from here? Keep this line, and credit Aerie in your NOTICE file for this and anything ported before.
-- Modified for Sanctum, 2026: cut down to one screening, no fetch, resync or video.
-- The Screening Room: one film or episode the person is watching on their own service; Sanctum holds its subtitle cues and a clock.
-- Runs every boot like 001-006, so every statement is IF NOT EXISTS. Only one screening exists at a time (loading another replaces it).
-- The clock is not a ticking number: it is the position at the last touch plus the wall-clock instant of that touch, so the
-- current position is arithmetic and survives a restart mid-film. started_at_ms is only meaningful while status = 'playing'.
-- last_look_ms is where the companion last read "since", so the next read starts there (NULL until the first one).
CREATE TABLE IF NOT EXISTS screenings (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  cues_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'paused' CHECK(status IN ('paused', 'playing')),
  position_ms INTEGER NOT NULL DEFAULT 0,
  started_at_ms INTEGER,
  last_look_ms INTEGER
);
