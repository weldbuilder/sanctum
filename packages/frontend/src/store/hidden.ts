import { create } from 'zustand';
import { storageKey } from '../lib/base';
import { readPreferences } from '../lib/readPreferences';

/** What the person has hidden (`ui.hidden` in GET /api/preferences), kept for the whole app: the menu, the routes, the Files chips and the markers all read it.
 *  The server is the source of truth. The last list it gave is kept in this browser as a first-paint hint only, so a hidden room does not flash before the answer. */
interface HiddenState {
  /** Hidden ids: the last known list, else empty (nothing hides on its own). */
  ids: string[];
  /** The server has answered with the list (a saved hint is not enough to send anyone away from a room). Never goes back to false. */
  confirmed: boolean;
  fetchedAt: number;
  refresh: (force?: boolean) => Promise<void>;
  /** Replace the list at once (the Look tab does this when a switch is thrown). */
  set: (ids: string[]) => void;
}

/** Two reads closer together than this are one (a window coming back to the front, a tab switch). */
export const HIDDEN_STALE_MS = 30_000;
const HINT_KEY = (): string => storageKey('hidden');

export function readHint(): string[] {
  try {
    const raw = localStorage.getItem(HINT_KEY());
    const v = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch { return []; }
}
function writeHint(ids: string[]): void { try { localStorage.setItem(HINT_KEY(), JSON.stringify(ids)); } catch { /* blocked: the hint is only a convenience */ } }

export const useHidden = create<HiddenState>((set, get) => ({
  ids: readHint(),
  confirmed: false,
  fetchedAt: 0,
  async refresh(force = false) {
    if (!force && Date.now() - get().fetchedAt < HIDDEN_STALE_MS) return;
    set({ fetchedAt: Date.now() });
    const body = (await readPreferences(force)) as { ui?: { hidden?: unknown } } | null;
    if (body === null) return; // keep what is known
    const ids = Array.isArray(body.ui?.hidden) ? (body.ui!.hidden as unknown[]).filter((v): v is string => typeof v === 'string') : [];
    writeHint(ids);
    set({ ids, confirmed: true });
  },
  set: (ids) => { writeHint(ids); set({ ids, confirmed: true, fetchedAt: Date.now() }); },
}));
