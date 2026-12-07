// Whether voice typing can be used, as the house says: read after sign-in from GET /api/setup-status (its `voice_typing` field: whether voice.enabled was explicitly
// set to false, and whether the speech key is there), never before sign-in and never while signed out, and again when a marked mic is tapped. Only an explicit "off"
// means off; an answer that cannot be read means "unknown", and the mic then simply tries.
import { useEffect, useSyncExternalStore } from 'react';
import { apiFetch } from '../aerie/api';
import { getState, subscribeStore } from '../aerie/store';
import { signedInFrom } from './signed-in';

export type VoiceAvailability =
  | { kind: 'unknown' }
  | { kind: 'ready' }
  | { kind: 'no_key' }
  | { kind: 'off' };

const UNKNOWN: VoiceAvailability = { kind: 'unknown' };

/**
 * `voice_typing` of a setup-status answer, read defensively (anything unexpected, or an older house that does not send it, is unknown and the mic
 * simply tries):
 *  - the switch explicitly off: off;
 *  - otherwise (set on, or never set) without the speech-to-text key: no_key;
 *  - otherwise: ready.
 * Never set follows the keys: only an explicit off means off.
 */
export function voiceAvailabilityFrom(answer: unknown): VoiceAvailability {
  const typing = (answer as { voice_typing?: unknown } | null)?.voice_typing as { switch?: unknown; speechKey?: unknown } | null | undefined;
  if (!typing || typeof typing !== 'object') return UNKNOWN;
  if (typing.switch === 'off') return { kind: 'off' };
  if (typing.switch !== 'on' && typing.switch !== 'unset') return UNKNOWN;
  if (typeof typing.speechKey !== 'boolean') return UNKNOWN;
  return typing.speechKey ? { kind: 'ready' } : { kind: 'no_key' };
}

/** The one line that says where to switch voice on. */
export const VOICE_OFF_LINE = 'Voice is switched off. Switch it on in Sanctum\'s Settings, on the Channels tab, then tap the mic again.';
/** Voice typing needs the speech key; where to add it. */
export const VOICE_NO_KEY_LINE = 'Voice typing needs a speech key. Add GROQ_API_KEY to Sanctum\'s .env file and restart it, then tap the mic again.';

export interface VoiceStatusDeps {
  getAuth(): { checking: boolean; authenticated: boolean; required: boolean };
  watchAuth(fn: () => void): () => void;
  fetchAnswer(signal?: AbortSignal): Promise<unknown>;
}

/** The longest a background refresh is waited for: a question that is not answered by then is dropped, and what was known stands. */
export const REFRESH_TIMEOUT_MS = 5000;

export function createVoiceStatus(deps: VoiceStatusDeps) {
  let state: VoiceAvailability = UNKNOWN;
  let signedIn = false;
  let generation = 0;
  const listeners = new Set<() => void>();
  const set = (next: VoiceAvailability) => { if (next.kind !== state.kind) { state = next; for (const l of listeners) l(); } };

  function look(): void {
    const now = signedInFrom(deps.getAuth());
    if (now && !signedIn) {
      // Just signed in: ask once, now, with no reload.
      signedIn = true;
      const mine = ++generation;
      deps.fetchAnswer().then((a) => { if (mine === generation) set(voiceAvailabilityFrom(a)); }, () => { if (mine === generation) set(UNKNOWN); });
    } else if (!now && signedIn) {
      // Signed out: nothing is asked, and what was known is forgotten.
      signedIn = false;
      generation++;
      set(UNKNOWN);
    }
  }
  /**
   * Ask again, in the background (a recording never waits for this). It has a time limit; a failure or a timeout changes nothing (what was known
   * stands) and is not reported. Resolves to what is known afterwards. Signed out, nothing is asked.
   */
  async function refresh(timeoutMs: number = REFRESH_TIMEOUT_MS): Promise<VoiceAvailability> {
    if (!signedInFrom(deps.getAuth())) return state;
    const mine = ++generation;
    const ctl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<never>((_, bad) => { timer = setTimeout(() => { ctl.abort(); bad(new Error('timed out')); }, timeoutMs); });
    timedOut.catch(() => {});
    try {
      const a = await Promise.race([deps.fetchAnswer(ctl.signal), timedOut]);
      if (mine === generation) set(voiceAvailabilityFrom(a));
    } catch { /* ignored: what was known stands */ } finally { clearTimeout(timer); }
    return state;
  }
  return {
    refresh,
    get: () => state,
    subscribe: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    /** Start watching sign-in. Returns the stop function. */
    start(): () => void { look(); return deps.watchAuth(look); },
  };
}

const live = createVoiceStatus({
  getAuth: () => getState().auth,
  watchAuth: (fn) => subscribeStore(fn),
  fetchAnswer: async (signal) => { const r = await apiFetch('/api/setup-status', { signal }); if (!r.ok) throw new Error(String(r.status)); return r.json(); },
});

/** Read the status again (a tap on a marked mic: the person may just have switched voice on in Settings). */
export function refreshVoiceAvailability(): Promise<VoiceAvailability> { return live.refresh(); }

/** In a component: the voice availability, and the watch on sign-in for as long as the component is mounted. */
export function useVoiceAvailability(): VoiceAvailability {
  useEffect(() => live.start(), []);
  return useSyncExternalStore(live.subscribe, live.get, live.get);
}
