import { HIDEABLE_ITEMS, HIDEABLE_IDS, type HideableItem } from '@sanctum/shared';

/** The hidden list after the person turns `id` on (shown) or off (hidden): known ids only, each once, in the list's own order (what the server keeps). */
export function withShown(hidden: readonly string[], id: string, shown: boolean): string[] {
  const set = new Set(hidden.filter((h) => HIDEABLE_IDS.includes(h)));
  if (shown) set.delete(id); else if (HIDEABLE_IDS.includes(id)) set.add(id);
  return HIDEABLE_IDS.filter((h) => set.has(h));
}

/** The hideable room a route is, or null (Home, Settings and every other route cannot be hidden). */
export function hideableForPath(pathname: string): HideableItem | null {
  return HIDEABLE_ITEMS.find((i) => i.kind === 'room' && i.route === pathname) ?? null;
}

/** The one line Home shows after a hidden room's route sent the person there. */
export const hiddenNote = (label: string): string => `${label} is hidden. Show it again in Settings, Look.`;

/** What a routed screen does: `wait` (a hideable room before the list is known), `redirect` (the person hid it: Home with this note), or `show`. */
export type RouteGate = { kind: 'show' } | { kind: 'redirect'; note: string };
/** A room shows at once; it is sent Home only when the list (the last one known, then the server's) says it is hidden. The Observatory goes with the Mind. */
export function routeGate(pathname: string, hidden: readonly string[]): RouteGate {
  const room = hideableForPath(pathname);
  if (!room) return { kind: 'show' };
  if (hidden.includes(room.id)) return { kind: 'redirect', note: hiddenNote(room.label) };
  if (room.id === 'observatory' && hidden.includes('mind')) return { kind: 'redirect', note: hiddenNote('Mind') };
  return { kind: 'show' };
}

/** Whether a menu entry for `route` is shown: every room shows unless the person hid it. */
export const navShown = (route: string, hidden: readonly string[]): boolean => !hidden.includes(hideableForPath(route)?.id ?? '');
