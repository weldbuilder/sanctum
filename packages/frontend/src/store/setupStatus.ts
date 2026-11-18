import { create } from 'zustand';
import { BASE } from '../lib/base';
import type { SetupItem } from '../lib/setupStatus';

/** GET /api/setup-status, read once when the app opens and again when a Settings save may have changed it. A failed read keeps what was known. */
interface SetupStatusState {
  /** null until the first answer. */
  items: SetupItem[] | null;
  loading: boolean;
  /** Rooms whose notice the person closed this session (kept in memory: a reload brings the notice back). */
  dismissed: string[];
  dismiss: (room: string) => void;
  fetchedAt: number;
  /** `force` ignores the stale time (a save, leaving Settings, the first read). */
  refresh: (force?: boolean) => Promise<void>;
}

/** Two reads closer together than this are one. */
export const SETUP_STALE_MS = 30_000;

export const useSetupStatus = create<SetupStatusState>((set, get) => ({
  items: null,
  loading: false,
  dismissed: [],
  fetchedAt: 0,
  dismiss(room) { set((s) => (s.dismissed.includes(room) ? s : { dismissed: [...s.dismissed, room] })); },
  async refresh(force = false) {
    if (get().loading) return;
    if (!force && Date.now() - get().fetchedAt < SETUP_STALE_MS) return;
    set({ loading: true, fetchedAt: Date.now() });
    try {
      const res = await fetch(`${BASE}/api/setup-status`, { credentials: 'include' });
      if (res.ok) {
        const body = (await res.json()) as { items?: SetupItem[] };
        if (Array.isArray(body.items)) { set({ items: body.items, loading: false }); return; }
      }
    } catch { /* offline: keep what is known */ }
    set({ loading: false });
  },
}));
