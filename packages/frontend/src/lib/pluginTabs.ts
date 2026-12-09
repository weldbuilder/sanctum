/** Plugin tabs in the rooms menu (docs/PLUGINS.md, "ui/"). Pure, so the menu and the list reading are testable. */

import { PLUGIN_ID_RE } from '@sanctum/shared';

export interface PluginTab { id: string; label: string; icon?: string }

/** The tabs in a GET /api/plugins answer: enabled plugins whose entry carries a tab. Anything else is dropped. */
export function pluginTabs(data: unknown): PluginTab[] {
  const list = (data as { plugins?: unknown } | null)?.plugins;
  if (!Array.isArray(list)) return [];
  const out: PluginTab[] = [];
  for (const p of list as Array<{ id?: unknown; enabled?: unknown; tab?: { label?: unknown; icon?: unknown } }>) {
    const { id, tab } = p ?? {};
    if (p?.enabled !== true || typeof id !== 'string' || !PLUGIN_ID_RE.test(id) || !tab) continue;
    if (typeof tab.label !== 'string' || !tab.label) continue;
    out.push({ id, label: tab.label, ...(typeof tab.icon === 'string' && { icon: tab.icon }) });
  }
  return out;
}

/** The route a plugin's tab lives at, and the address of the page it shows. */
export const pluginRoute = (id: string): string => `/plugin/${id}`;
export const pluginPage = (id: string): string => `/plugins/${id}/ui/`;

/** The menu: the built-in items, then the plugins' tabs, ahead of Settings (which the rail sets apart at the foot). With no tabs, the same list. */
export function withPluginTabs<T extends { to: string }>(items: readonly T[], tabs: readonly PluginTab[], toItem: (tab: PluginTab) => T): T[] {
  if (tabs.length === 0) return [...items];
  const at = items.findIndex((i) => i.to === '/settings');
  const extra = tabs.map(toItem);
  return at < 0 ? [...items, ...extra] : [...items.slice(0, at), ...extra, ...items.slice(at)];
}
