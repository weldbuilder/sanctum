// Whether voice is switched on, as the house says: read once after sign-in from GET /api/setup-status (its `voice` item), never before it, and never
// while signed out. Only an explicit "off" means off; an answer that cannot be read means "unknown", and the mic then simply tries.
import { useEffect, useSyncExternalStore } from 'react';
import { apiFetch } from '../aerie/api';
import { getState, subscribeStore } from '../aerie/store';
import { signedInFrom } from './signed-in';

export type VoiceAvailability =
  | { kind: 'unknown' }
  | { kind: 'ready' }
  | { kind: 'needs_setup' }
  | { kind: 'off' };

const UNKNOWN: VoiceAvailability = { kind: 'unknown' };

/** The `voice` item of a setup-status answer, read defensively: anything unexpected is unknown. */
export function voiceAvailabilityFrom(answer: unknown): VoiceAvailability {
  const items = (answer as { items?: unknown } | null)?.items;
  if (!Array.isArray(items)) return UNKNOWN;
  const voice = items.find((i) => (i as { id?: unknown } | null)?.id === 'voice') as { state?: unknown } | undefined;
  if (voice?.state === 'ready') return { kind: 'ready' };
  if (voice?.state === 'needs_setup') return { kind: 'needs_setup' };
  if (voice?.state === 'off') return { kind: 'off' };
  return UNKNOWN;
}

/** The one line that says where to switch voice on. */
export const VOICE_OFF_LINE = 'Voice is switched off. Switch it on in Sanctum\'s Settings, on the Channels tab.';
export interface VoiceStatusDeps {
  getAuth(): { checking: boolean; authenticated: boolean; required: boolean };
  watchAuth(fn: () => void): () => void;
  fetchAnswer(): Promise<unknown>;
}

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
  return {
    get: () => state,
    subscribe: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    /** Start watching sign-in. Returns the stop function. */
    start(): () => void { look(); return deps.watchAuth(look); },
  };
}

const live = createVoiceStatus({
  getAuth: () => getState().auth,
  watchAuth: (fn) => subscribeStore(fn),
  fetchAnswer: async () => { const r = await apiFetch('/api/setup-status'); if (!r.ok) throw new Error(String(r.status)); return r.json(); },
});

/** In a component: the voice availability, and the watch on sign-in for as long as the component is mounted. */
export function useVoiceAvailability(): VoiceAvailability {
  useEffect(() => live.start(), []);
  return useSyncExternalStore(live.subscribe, live.get, live.get);
}
