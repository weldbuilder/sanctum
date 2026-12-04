// Written for Sanctum. Which audio addresses the phone will play, and the small sums of a player.

/**
 * An address that is safe to hand to an audio element: one of this house's own paths (`/api/files/...`) or an https address. Anything else
 * (a script address, a data address, plain http from elsewhere, a protocol-relative `//host`, a path with a backslash, blanks or control
 * characters in it) is refused, and the bubble says so instead of playing it.
 */
export function safeAudioUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const url = raw.trim();
  if (url === '' || url.length > 2048) return null;
  if (/[\u0000- \u007f\\]/.test(url)) return null;
  if (url.startsWith('/')) return url.startsWith('//') || url.includes('/../') || url.endsWith('/..') ? null : url;
  if (/^https:\/\/[^/]/i.test(url)) return url;
  return null;
}

/** 83.4 -> "1:23". Anything that is not a time reads as 0:00. */
export function formatClock(seconds: number): string {
  const s = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Where a scrubber at `value` (0..max) lands, clamped to the clip. */
export function seekTarget(value: number, duration: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(duration) || duration <= 0) return 0;
  return Math.min(duration, Math.max(0, value));
}

/**
 * One thing speaks at a time: whatever starts claims the speaker and stops whatever held it. `claim` returns the release, which only
 * counts while the claim is still the current one.
 */
let holder: { stop: () => void } | null = null;
export function claimSpeaker(stop: () => void): () => void {
  const previous = holder;
  const mine = { stop };
  holder = mine;
  if (previous && previous !== mine) { try { previous.stop(); } catch { /* it was already gone */ } }
  return () => { if (holder === mine) holder = null; };
}
