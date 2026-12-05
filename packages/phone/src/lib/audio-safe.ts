// Written for Sanctum. Which audio addresses the phone will play, and the small sums of a player.

/**
 * An address the phone will play: exactly the shape the house gives a stored file, and nothing else. The server makes it as
 * `companionPath('/api/files/' + crypto.randomUUID())` (services/files.ts), so it is `/api/files/<lowercase uuid>`, and in household mode behind
 * `/c/<companion id>` where a companion id is `[a-z0-9][a-z0-9-]{0,31}` (tenancy/config.ts TENANT_ID_RE). The sibling routes under /api/files
 * (recent, browse, places, raw, read) are not ids and are refused with everything else: another path, another host, a percent sign (nothing is
 * decoded, so an encoded dot or slash is no way past), a dot-only or trailing-dot segment, a backslash, a query, a fragment, a blank, a control character.
 * An address on another host is refused too: drawing a message must never make the phone contact a third party.
 */
export function safeAudioUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const url = raw.trim();
  if (url === '' || url.length > 120) return null;
  return /^(?:\/c\/[a-z0-9][a-z0-9-]{0,31})?\/api\/files\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(url) ? url : null;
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
