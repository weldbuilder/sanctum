import { create } from 'zustand';
import type { UiLayout } from '@sanctum/shared';
import { BASE } from '../lib/base';
import { layoutFromPreferences, layoutOfferedFromPreferences } from '../lib/layout';

/** The layout the server says the person chose (`ui.layout` in GET /api/preferences). The server is the only source: nothing is kept in this browser,
 *  so a stale hint can never send anyone away from the rooms. */
interface LayoutState {
  layout: UiLayout;
  /** The server has answered. Never goes back to false. */
  confirmed: boolean;
  /** The server offers the choice (a tenant host does not). False until it has answered. */
  offered: boolean;
  refresh: () => Promise<void>;
  set: (layout: UiLayout) => void;
}

export const useLayout = create<LayoutState>((set) => ({
  layout: 'rooms',
  confirmed: false,
  offered: false,
  async refresh() {
    try {
      const res = await fetch(`${BASE}/api/preferences`, { credentials: 'include' });
      if (res.ok) { const body = await res.json(); set({ layout: layoutFromPreferences(body), offered: layoutOfferedFromPreferences(body), confirmed: true }); }
    } catch { /* keep what is known: unconfirmed redirects nobody */ }
  },
  set: (layout) => set({ layout, confirmed: true }),
}));
