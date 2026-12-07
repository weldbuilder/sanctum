import { BASE } from './base';

let inflight: Promise<unknown> | null = null;

/** GET /api/preferences, for the three things the app takes from it (what is hidden, the layout, the Command Center). Whoever asks while a read is under way gets that
 *  read's answer, so the app opening or coming back to the front is one request. `fresh` starts a new read even then (after a save, an answer begun before it is stale).
 *  The body, or null when the server did not answer. */
export function readPreferences(fresh = false, base: string = BASE, fetcher: typeof fetch = fetch): Promise<unknown> {
  if (inflight && !fresh) return inflight;
  const read = (async () => {
    try {
      const res = await fetcher(`${base}/api/preferences`, { credentials: 'include' });
      return res.ok ? await res.json() : null;
    } catch { return null; }
  })().finally(() => { if (inflight === read) inflight = null; });
  inflight = read;
  return read;
}
