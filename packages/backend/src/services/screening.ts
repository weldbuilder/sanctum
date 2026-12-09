// Copyright 2026 Aerie Systems. Licensed under the Apache License 2.0. Porting code from here? Keep this line, and credit Aerie in your NOTICE file for this and anything ported before.
// Modified for Sanctum, 2026: one screening, no fetch, resync or video.
// The Screening Room: the clock, and the window the companion is allowed to look through.
//
// THE SPOILER GUARD IS IN THIS FILE RATHER THAN IN A PROMPT, ON PURPOSE. The companion reads what has already happened and
// never what is coming; a rule written into instructions is one a tired window can reason past. So the read functions clamp
// to the clock and there is no argument that lifts it: nothing ahead of the person's picture can be returned by this module.

import { randomUUID } from 'node:crypto';
import { getDb } from './db.js';
import { parseSubtitles, subtitleDurationMs, type Cue } from './subtitles.js';

export type ScreeningStatus = 'paused' | 'playing';

interface ScreeningRow {
  id: string;
  title: string;
  cues_json: string;
  status: ScreeningStatus;
  position_ms: number;
  started_at_ms: number | null;
  last_look_ms: number | null;
}

export interface Screening {
  title: string;
  status: ScreeningStatus;
  /** Where the clock is right now, in subtitle-timeline ms. */
  positionMs: number;
  /** Where the last cue ends. For the person's progress bar only: the companion's routes leave it out. */
  durationMs: number;
}

export interface Scene {
  title: string;
  status: ScreeningStatus;
  positionMs: number;
  lookbackMs: number;
  cues: Cue[];
}

/** Longest lookback a caller may ask for. Bounds the window; not a preference. */
const MAX_LOOKBACK_MS = 300_000;
export const DEFAULT_LOOKBACK_MS = 90_000;
/** An episode's subtitles are a few hundred KB at most; anything bigger is not one. */
export const SUBTITLES_MAX_BYTES = 1_000_000;

export class ScreeningError extends Error {
  constructor(public readonly code: 'too_large' | 'no_cues' | 'none', message: string) { super(message); this.name = 'ScreeningError'; }
}

function cuesOf(row: ScreeningRow): Cue[] {
  try {
    const parsed = JSON.parse(row.cues_json);
    return Array.isArray(parsed) ? parsed as Cue[] : [];
  } catch {
    return [];
  }
}

/** The clock as arithmetic, not stored state: while paused the position is what was written down; while playing, that plus the time since. */
function positionOf(row: ScreeningRow, now: number): number {
  if (row.status !== 'playing' || row.started_at_ms == null) return row.position_ms;
  return row.position_ms + Math.max(0, now - row.started_at_ms);
}

function present(row: ScreeningRow, now: number): Screening {
  const cues = cuesOf(row);
  return { title: row.title, status: row.status, positionMs: positionOf(row, now), durationMs: subtitleDurationMs(cues) };
}

function currentRow(): ScreeningRow | null {
  return (getDb().prepare('SELECT * FROM screenings LIMIT 1').get() as ScreeningRow | undefined) ?? null;
}

function need(): ScreeningRow {
  const row = currentRow();
  if (!row) throw new ScreeningError('none', 'Nothing is loaded. The person loads subtitles first.');
  return row;
}

export function currentScreening(now = Date.now()): Screening | null {
  const row = currentRow();
  return row ? present(row, now) : null;
}

/** Load subtitles as the screening, paused at the start. Replaces whatever was loaded. */
export function loadScreening(title: string, subtitles: string, now = Date.now()): Screening {
  if (Buffer.byteLength(subtitles) > SUBTITLES_MAX_BYTES) {
    throw new ScreeningError('too_large', `That subtitle file is over ${SUBTITLES_MAX_BYTES / 1_000_000} MB, far more than a film needs. Check it is an .srt or .vtt file.`);
  }
  const cues = parseSubtitles(subtitles);
  if (!cues.length) throw new ScreeningError('no_cues', 'No timed subtitles found in that. Paste the contents of an .srt or .vtt file.');
  const id = randomUUID();
  const db = getDb();
  db.transaction(() => {
    db.prepare('DELETE FROM screenings').run();
    db.prepare("INSERT INTO screenings (id, title, cues_json, status, position_ms) VALUES (?, ?, ?, 'paused', 0)").run(id, title, JSON.stringify(cues));
  })();
  return present(need(), now);
}

export function endScreening(): void {
  getDb().prepare('DELETE FROM screenings').run();
}

function setClock(row: ScreeningRow, status: ScreeningStatus, positionMs: number, now: number): Screening {
  const position = Math.max(0, Math.round(positionMs));
  const startedAt = status === 'playing' ? now : null;
  getDb().prepare('UPDATE screenings SET status = ?, position_ms = ?, started_at_ms = ? WHERE id = ?').run(status, position, startedAt, row.id);
  return present({ ...row, status, position_ms: position, started_at_ms: startedAt }, now);
}

export function startClock(now = Date.now()): Screening {
  const row = need();
  return row.status === 'playing' ? present(row, now) : setClock(row, 'playing', row.position_ms, now);
}

export function pauseClock(now = Date.now()): Screening {
  const row = need();
  return setClock(row, 'paused', positionOf(row, now), now);
}

/** Jump to a position. Keeps playing if it was playing. */
export function seekClock(positionMs: number, now = Date.now()): Screening {
  const row = need();
  return setClock(row, row.status, positionMs, now);
}

/** The cues that started at or before the clock and are still on screen at or after `floor`. THE GUARD: `startMs <= at`. */
function sceneFrom(row: ScreeningRow, floor: number, now: number): Scene {
  const cues = cuesOf(row);
  const at = positionOf(row, now);
  return {
    title: row.title,
    status: row.status,
    positionMs: at,
    lookbackMs: Math.max(0, at - floor),
    // A cue still on screen ends after the clock; say it ends now, so no time after the clock leaves this module.
    cues: cues.filter((cue) => cue.startMs <= at && cue.endMs >= floor).map((cue) => ({ ...cue, endMs: Math.min(cue.endMs, at) })),
  };
}

/** What has just been said, and nothing else. */
export function sceneAt(lookbackMs = DEFAULT_LOOKBACK_MS, now = Date.now()): Scene {
  const row = need();
  const window = Math.min(Math.max(1_000, Math.round(lookbackMs)), MAX_LOOKBACK_MS);
  return sceneFrom(row, Math.max(0, positionOf(row, now) - window), now);
}

/**
 * Everything since the companion last looked: between two messages the film keeps running and nobody reads it, so each turn
 * would otherwise miss the middle. Only the FLOOR moves, and only backwards into what the person has already watched; the
 * ceiling is still the clock. The mark advances only after a successful read, and never past the clock.
 */
export function sceneSince(now = Date.now()): Scene & { sinceMs: number } {
  const row = need();
  const at = positionOf(row, now);
  // No mark yet: the first look takes the ordinary window, not everything the person has ever watched.
  const since = Math.min(row.last_look_ms ?? Math.max(0, at - DEFAULT_LOOKBACK_MS), at);
  const scene = sceneFrom(row, since, now);
  getDb().prepare('UPDATE screenings SET last_look_ms = ? WHERE id = ?').run(at, row.id);
  return { ...scene, sinceMs: since };
}
