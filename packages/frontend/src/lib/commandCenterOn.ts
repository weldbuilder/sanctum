/** Whether the Command room has anything to ask the server. With `command_center.enabled` off (the default) its routes are not mounted, so each read would be a 404 in the
 *  console for nothing: the room asks the preferences once and, when it is off, shows what it always showed for a failed read without making the requests. Anything it
 *  cannot tell (the preferences did not answer, a body of another shape) counts as on, so a read is tried as before. */
export function commandCenterOnIn(body: unknown): boolean {
  const enabled = (body as { command_center?: { enabled?: unknown } } | null)?.command_center?.enabled;
  return enabled !== false;
}

let cached: { at: number; on: Promise<boolean> } | null = null;
const FRESH_MS = 5000;

/** The answer, kept for a few seconds so the room's six first reads ask once. */
export function commandCenterOn(base: string, fetcher: typeof fetch = fetch, now: () => number = Date.now): Promise<boolean> {
  if (cached && now() - cached.at < FRESH_MS) return cached.on;
  const on = (async () => {
    try {
      const res = await fetcher(`${base}/api/preferences`);
      return res.ok ? commandCenterOnIn(await res.json()) : true;
    } catch { return true; }
  })();
  cached = { at: now(), on };
  return on;
}

/** For tests. */
export function forgetCommandCenterAnswer(): void { cached = null; }
