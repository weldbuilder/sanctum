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
  refresh: () => Promise<void>;
}

export const useSetupStatus = create<SetupStatusState>((set, get) => ({
  items: null,
  loading: false,
  dismissed: [],
  dismiss(room) { set((s) => (s.dismissed.includes(room) ? s : { dismissed: [...s.dismissed, room] })); },
  async refresh() {
    if (get().loading) return;
    set({ loading: true });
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
