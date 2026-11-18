/** The shape of GET /api/setup-status and the small pure reads the app makes of it (markers, notices, the identity line). */
export type SetupState = 'ready' | 'needs_setup' | 'degraded' | 'off';
export type SettingsTabId = 'you' | 'mind' | 'rhythm' | 'channels' | 'permissions' | 'look' | 'status';

export interface SetupItem {
  id: string;
  label: string;
  state: SetupState;
  hint: string;
  settings_tab: SettingsTabId | null;
  /** identity only: the first blanks still in the files. */
  blanks?: string[];
}

/** The identity line for Settings, You & them: the hint, and the first three blanks quoted. null when nothing is left to fill in. */
export function identityLine(items: SetupItem[] | null): { hint: string; quoted: string[] } | null {
  const it = items?.find((i) => i.id === 'identity');
  if (!it || it.state !== 'needs_setup') return null;
  return { hint: it.hint, quoted: (it.blanks ?? []).slice(0, 3).map((b) => `“${b}”`) };
}

// ── markers ─────────────────────────────────────────────────────────────────

export type MarkerState = 'needs_setup' | 'degraded';

/** Which status items a room shows a marker for, and the hide id that removes the room (a hidden room shows no marker). */
export const ROOM_MARKERS: Record<string, { hide: string[]; items: string[] }> = {
  '/files': { hide: ['files'], items: ['pictures'] },
  // The room is about the Mind only; memory marks Settings, Mind and nothing in the menu.
  '/mind': { hide: ['mind'], items: ['mind'] },
  '/browser': { hide: ['browser'], items: ['browser'] },
};

/** The hide ids that take an item's marker away: the room it belongs to (or the Generate button, for pictures). */
const ITEM_HIDDEN_BY: Record<string, string[]> = {
  pictures: ['files', 'files.generate'],
  mind: ['mind'],
  browser: ['browser'],
};

export const MARKER_WORDS: Record<MarkerState, string> = { needs_setup: 'needs setup', degraded: 'not working right now' };

const isMarker = (s: SetupState): s is MarkerState => s === 'needs_setup' || s === 'degraded';
const itemHidden = (id: string, hidden: readonly string[]): boolean => (ITEM_HIDDEN_BY[id] ?? []).some((h) => hidden.includes(h));

/** The most urgent of `candidates`: not working right now beats needs setup; ties go to the first. Ready and off items never mark. */
function worst(candidates: SetupItem[]): { state: MarkerState; item: SetupItem } | null {
  const marked = candidates.filter((i) => isMarker(i.state));
  const pick = marked.find((i) => i.state === 'degraded') ?? marked[0];
  return pick ? { state: pick.state as MarkerState, item: pick } : null;
}

/** The marker for a room's route, or null: nothing to show, or the person hid it. */
export function roomMarker(items: SetupItem[] | null, route: string, hidden: readonly string[] = []): { state: MarkerState; item: SetupItem } | null {
  const room = ROOM_MARKERS[route];
  if (!items || !room || room.hide.some((h) => hidden.includes(h))) return null;
  return worst(items.filter((i) => room.items.includes(i.id) && !itemHidden(i.id, hidden)));
}

/** The marker for the Generate button area: the pictures item, unless the button (or Files) is hidden. */
export function picturesMarker(items: SetupItem[] | null, hidden: readonly string[] = []): { state: MarkerState; item: SetupItem } | null {
  if (!items || itemHidden('pictures', hidden)) return null;
  return worst(items.filter((i) => i.id === 'pictures'));
}

/** The items a Settings tab explains: every one that fixes something on it and is not ready or off, leaving out any whose room the person hid. Not working right now first. */
export function tabItems(items: SetupItem[] | null, tab: SettingsTabId, hidden: readonly string[] = []): SetupItem[] {
  const marked = (items ?? []).filter((i) => i.settings_tab === tab && isMarker(i.state) && !itemHidden(i.id, hidden));
  return [...marked.filter((i) => i.state === 'degraded'), ...marked.filter((i) => i.state === 'needs_setup')];
}

/** The marker on each Settings tab: the worst of the items that tab fixes. An item with no tab marks none. */
export function tabMarkers(items: SetupItem[] | null, hidden: readonly string[] = []): Partial<Record<SettingsTabId, { state: MarkerState; item: SetupItem }>> {
  const out: Partial<Record<SettingsTabId, { state: MarkerState; item: SetupItem }>> = {};
  const tabs = new Set((items ?? []).map((i) => i.settings_tab).filter((t): t is SettingsTabId => !!t));
  for (const tab of tabs) {
    const first = tabItems(items, tab, hidden)[0];
    if (first) out[tab] = { state: first.state as MarkerState, item: first };
  }
  return out;
}

/** The words for a marker, for a screen reader and a tooltip: "Files, needs setup". */
export const markerLabel = (name: string, state: MarkerState): string => `${name}, ${MARKER_WORDS[state]}`;

/** The marker whose notice a room shows now: none when there is nothing to say, the person closed it this session, or they hid the room. */
export function noticeFor(items: SetupItem[] | null, route: string, dismissed: readonly string[], hidden: readonly string[] = []): { state: MarkerState; item: SetupItem } | null {
  return dismissed.includes(route) ? null : roomMarker(items, route, hidden);
}
