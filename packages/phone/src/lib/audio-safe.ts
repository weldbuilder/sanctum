// Written for Sanctum. Which audio addresses the phone will play, and the small sums of a player.

/**
 * An address the phone will play: one of this house's own stored files and nothing else, `/api/files/<id>` (in household mode behind its
 * `/c/<companion>` prefix). The id is plain letters, digits, dots, dashes and underscores. Nothing is decoded: a percent sign anywhere refuses the
 * address (an encoded dot or slash is the way past a plain check, and a file id has no use for one), and so does a dot-only segment, a backslash,
 * a query, a fragment, a blank or a control character. An address on another host is refused too: drawing a message must never make the phone
 * contact a third party (it would show the reader's address to a stranger just by being on screen), and a voice note is always a stored file.
 */
export function safeAudioUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const url = raw.trim();
  if (url === '' || url.length > 300) return null;
  return /^(?:\/c\/[A-Za-z0-9_-]{1,64})?\/api\/files\/(?!\.+$)[A-Za-z0-9][A-Za-z0-9._-]{0,200}$/.test(url) ? url : null;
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
