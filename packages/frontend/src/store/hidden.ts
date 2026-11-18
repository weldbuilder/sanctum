import { create } from 'zustand';
import { BASE } from '../lib/base';

/** What the person has hidden (`ui.hidden` in GET /api/preferences), kept for the whole app: the menu, the routes, the Files chips and the markers all read it. */
interface HiddenState {
  /** Hidden ids; empty until known (nothing hides on its own). */
  ids: string[];
  loaded: boolean;
  refresh: () => Promise<void>;
  /** Replace the list at once (the Look tab does this after it saves). */
  set: (ids: string[]) => void;
}

export const useHidden = create<HiddenState>((set) => ({
  ids: [],
  loaded: false,
  async refresh() {
    try {
      const res = await fetch(`${BASE}/api/preferences`, { credentials: 'include' });
      if (res.ok) {
        const body = (await res.json()) as { ui?: { hidden?: unknown } };
        const ids = Array.isArray(body.ui?.hidden) ? (body.ui!.hidden as unknown[]).filter((v): v is string => typeof v === 'string') : [];
        set({ ids, loaded: true });
        return;
      }
    } catch { /* keep what is known */ }
    set({ loaded: true });
  },
  set: (ids) => set({ ids, loaded: true }),
}));
