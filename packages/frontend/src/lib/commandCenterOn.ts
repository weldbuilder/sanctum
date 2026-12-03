/** Whether the Command room has anything to ask the server. With `command_center.enabled` off (the default) its routes are not mounted, so each read would be a 404 in the
 *  console for nothing: the room asks the preferences once and, when it is off, shows what it always showed for a failed read without making the requests. Anything it
 *  cannot tell (the preferences did not answer, a body of another shape) counts as on, so a read is tried as before. */
export function commandCenterOnIn(body: unknown): boolean {
  const enabled = (body as { command_center?: { enabled?: unknown } } | null)?.command_center?.enabled;
  return enabled !== false;
}

let cached: { at: number; on: Promise<boolean> } | null = null;
const FRESH_MS = 30_000;

/** The answer, kept for half a minute so the room's six first reads ask once, and so the room opened after the app has opened does not wait for it at all (the app asks when it starts, and forgets it when preferences are saved). */
export function commandCenterOn(base: string, fetcher: typeof fetch = fetch, now: () => number = Date.now): Promise<boolean> {
  if (cached && now() - cached.at < FRESH_MS) return cached.on;
  const on = (async () => {
    try {
      const res = await fetcher(`${base}/api/preferences`);
      const answer = res.ok ? commandCenterOnIn(await res.json()) : true;
      if (res.ok) rememberCommandCenter(base, answer);
      return answer;
    } catch { return true; }
  })();
  cached = { at: now(), on };
  return on;
}

/** For tests. */
export function forgetCommandCenterAnswer(): void { cached = null; }

type Store = Pick<Storage, 'getItem' | 'setItem'>;
const memoryKey = (base: string) => `sanctum.commandCenterOn.${base || 'house'}`;
const browserStore = (): Store | null => { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } };

/** The last answer this browser got to "is the Command Center on", or null. Only a hint for the first paint of a direct load, before the real answer is in. */
export function rememberedCommandCenter(base: string, store: Store | null = browserStore()): boolean | null {
  try { const v = store?.getItem(memoryKey(base)); return v === '1' ? true : v === '0' ? false : null; } catch { return null; }
}
export function rememberCommandCenter(base: string, on: boolean, store: Store | null = browserStore()): void {
  try { store?.setItem(memoryKey(base), on ? '1' : '0'); } catch { /* a hint only */ }
}

/** Whether the Command room's header shows its fallback line (what is next, or "Nothing pressing"). With the Command Center ON it waits for the reads (before them it would say nothing is
 *  pending while a routine is); OFF, or not yet known, it is there from the first paint (there is nothing to wait for); and a line that is showing never goes away. */
export function showFallbackLine(input: { loaded: boolean; ccOn: boolean | null; alreadyShown: boolean }): boolean {
  return input.loaded || input.ccOn !== true || input.alreadyShown;
}
