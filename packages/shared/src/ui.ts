// What the person may hide from the app (Settings, Look, "What shows"). One list for the server (which validates `ui.hidden` against it)
// and the app (which draws the switches and hides the item). Home and Settings are never on it: they cannot be hidden.

export interface HideableItem { id: string; label: string; kind: 'room' | 'feature'; /** The route a room lives at (a hidden room's route goes to Home). */ route?: string; hint: string }

export const HIDEABLE_ITEMS: readonly HideableItem[] = [
  { id: 'chat', label: 'Chat', kind: 'room', route: '/chat', hint: 'The conversation with your companion.' },
  { id: 'notes', label: 'Notes', kind: 'room', route: '/canvas', hint: 'Shared notes and canvases.' },
  { id: 'files', label: 'Files', kind: 'room', route: '/files', hint: 'Your files, pictures, stickers and references.' },
  { id: 'browser', label: 'Browser', kind: 'room', route: '/browser', hint: "The companion's browser seat." },
  { id: 'command', label: 'Command', kind: 'room', route: '/command', hint: 'The command center.' },
  { id: 'mind', label: 'Mind', kind: 'room', route: '/mind', hint: "The companion's Mind." },
  { id: 'observatory', label: 'Observatory', kind: 'room', route: '/mind/observatory', hint: 'The Mind observatory.' },
  { id: 'files.generated', label: 'Generated pictures', kind: 'feature', hint: 'The Generated chip in Files.' },
  { id: 'files.stickers', label: 'Stickers', kind: 'feature', hint: 'The Stickers chip in Files.' },
  { id: 'files.references', label: 'References', kind: 'feature', hint: 'The References chip in Files.' },
  { id: 'files.generate', label: 'Generate button', kind: 'feature', hint: 'The Generate button in Files.' },
];

export const HIDEABLE_IDS: readonly string[] = HIDEABLE_ITEMS.map((i) => i.id);

/** `value` as a clean hidden list: known ids only, each once, in the list's own order. null when it is not a list of known ids (the first unknown one is in `bad`). */
export function cleanHidden(value: unknown): { ok: true; ids: string[] } | { ok: false; bad: string } {
  if (!Array.isArray(value)) return { ok: false, bad: 'a list' };
  for (const v of value) if (typeof v !== 'string' || !HIDEABLE_IDS.includes(v)) return { ok: false, bad: typeof v === 'string' ? v : typeof v };
  const set = new Set(value as string[]);
  return { ok: true, ids: HIDEABLE_IDS.filter((id) => set.has(id)) };
}

/** `value` read from a hand-edited file: the known ids in it, in the list's own order. An unknown id is dropped (and named in `dropped`), the rest are kept. */
export function knownHidden(value: unknown): { ids: string[]; dropped: string[] } {
  const list = Array.isArray(value) ? value : [];
  const dropped = list.filter((v) => typeof v !== 'string' || !HIDEABLE_IDS.includes(v)).map(String);
  const set = new Set(list.filter((v): v is string => typeof v === 'string'));
  return { ids: HIDEABLE_IDS.filter((id) => set.has(id)), dropped };
}

// ── which layout the app opens in: ui.layout ────────────────────────────────
/** The two ways into the app: Sanctum's painted rooms, or the phone layout (a lock screen, a home screen and apps, served at /p/). */
export const UI_LAYOUTS = ['rooms', 'phone'] as const;
export type UiLayout = (typeof UI_LAYOUTS)[number];

/** `value` as a layout, or null when it is not one of the two. */
export function cleanLayout(value: unknown): UiLayout | null {
  return typeof value === 'string' && (UI_LAYOUTS as readonly string[]).includes(value) ? (value as UiLayout) : null;
}
