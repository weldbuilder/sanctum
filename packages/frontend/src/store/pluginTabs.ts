import { create } from 'zustand';
import { BASE } from '../lib/base';
import { pluginTabs, type PluginTab } from '../lib/pluginTabs';

/** The enabled plugins' tabs (GET /api/plugins), for the menu and the plugin room. `loaded` is false until the first request has ended, whatever it ended with. */
interface PluginTabsState {
  tabs: PluginTab[];
  loaded: boolean;
  refresh: () => Promise<void>;
}

export const usePluginTabs = create<PluginTabsState>((set) => ({
  tabs: [],
  loaded: false,
  async refresh() {
    try {
      const res = await fetch(`${BASE}/api/plugins`, { credentials: 'include' });
      if (res.ok) set({ tabs: pluginTabs(await res.json()) });
    } catch { /* offline: keep what is known */ }
    set({ loaded: true }); // answered or not: a plugin room waits for this, then shows its frame or goes Home
  },
}));
