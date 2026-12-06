import { create } from 'zustand';
import type { UiLayout } from '@sanctum/shared';
import { readPreferences } from '../lib/readPreferences';
import { atLoadAfter, layoutFromPreferences, layoutOfferedFromPreferences } from '../lib/layout';

/** The layout the server says the person chose (`ui.layout` in GET /api/preferences). The server is the only source: nothing is kept in this browser,
 *  so a stale hint can never send anyone away from the rooms. */
interface LayoutState {
  layout: UiLayout;
  /** The server has answered. Never goes back to false. */
  confirmed: boolean;
  /** The layout the server named the first time it answered: what this page load goes by. Choosing in Settings later changes `layout`, never this. */
  atLoad: UiLayout | null;
  /** The load's own first read has been started: only that one decides `atLoad`. */
  firstRead: boolean;
  /** The server offers the choice (a tenant host does not). False until it has answered. */
  offered: boolean;
  refresh: () => Promise<void>;
  set: (layout: UiLayout) => void;
}

export const useLayout = create<LayoutState>((set, get) => ({
  layout: 'rooms',
  confirmed: false,
  atLoad: null,
  firstRead: false,
  offered: false,
  async refresh() {
    const isFirst = !get().firstRead;
    if (isFirst) set({ firstRead: true });
    const body = await readPreferences();
    if (body === null) { set((s) => ({ atLoad: atLoadAfter(s.atLoad, isFirst, null) })); return; } // unconfirmed redirects nobody; a first read that failed leaves this load in the rooms
    const layout = layoutFromPreferences(body);
    set((s) => ({ layout, atLoad: atLoadAfter(s.atLoad, isFirst, layout), offered: layoutOfferedFromPreferences(body), confirmed: true }));
  },
  set: (layout) => set({ layout, confirmed: true }),
}));
