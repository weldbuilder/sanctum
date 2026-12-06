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

/** The one sentence for "picture making is not set up": the status endpoint's hint and the Generate button say it alike. */
export const PICTURES_NEEDS_SETUP = 'Picture making needs a provider and its key.';

export const HIDEABLE_IDS: readonly string[] = HIDEABLE_ITEMS.map((i) => i.id);

/** `value` as a clean hidden list: known ids only, each once, in the list's own order. Not a list of text, or a list with an unknown id: not ok, and `bad` is "a list" or the first unknown id. */
export function cleanHidden(value: unknown): { ok: true; ids: string[] } | { ok: false; bad: string } {
  if (!Array.isArray(value) || value.some((v) => typeof v !== 'string')) return { ok: false, bad: 'a list' };
  const k = knownHidden(value);
  return k.dropped.length ? { ok: false, bad: k.dropped[0] } : { ok: true, ids: k.ids };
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

// ── outside sites the page may talk to: security.connect_allow ──────────────
/** The most origins the list may hold. */
export const CONNECT_ALLOW_MAX = 20;

/** One entry of security.connect_allow: `https://host` and nothing else. Lowercased. No wildcard, no path, query, fragment, port or credentials, no IP address, no `localhost`.
 *  null when it is not exactly that. */
export function cleanConnectOrigin(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  if (!/^https:\/\/[A-Za-z0-9.-]+$/.test(v)) return null;
  const host = v.slice('https://'.length).toLowerCase();
  const labels = host.split('.');
  if (labels.length < 2 || host.length > 253) return null;
  for (const l of labels) if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(l)) return null;
  if (/^[0-9.]+$/.test(host)) return null; // an IPv4 address
  // Anything the URL standard reads as an IPv4 address: its last label is only digits, or 0x and hex digits (0x7f.0.0.1, 127.1, 2130706433, example.123).
  const last = labels[labels.length - 1];
  if (/^[0-9]+$/.test(last) || /^0x[0-9a-f]*$/.test(last)) return null;
  if (host === 'localhost' || host.endsWith('.localhost')) return null;
  return `https://${host}`;
}

/** `value` as a clean allow list: at most CONNECT_ALLOW_MAX origins that each pass cleanConnectOrigin, each once, in the order given. `bad` names the first thing wrong. */
export function cleanConnectAllow(value: unknown): { ok: true; origins: string[] } | { ok: false; bad: string } {
  if (!Array.isArray(value)) return { ok: false, bad: 'a list' };
  const out: string[] = [];
  for (const v of value) {
    const o = cleanConnectOrigin(v);
    if (o === null) return { ok: false, bad: typeof v === 'string' ? v : typeof v };
    if (!out.includes(o)) out.push(o);
  }
  if (out.length > CONNECT_ALLOW_MAX) return { ok: false, bad: `more than ${CONNECT_ALLOW_MAX}` };
  return { ok: true, origins: out };
}

/** `value` read from a hand-edited file: the valid origins in it (an invalid one is dropped and named in `dropped`, the rest kept, up to the maximum). */
export function knownConnectAllow(value: unknown): { origins: string[]; dropped: string[] } {
  const list = Array.isArray(value) ? value : [];
  const origins: string[] = [];
  const dropped: string[] = [];
  for (const v of list) {
    const o = cleanConnectOrigin(v);
    if (o === null || (!origins.includes(o) && origins.length >= CONNECT_ALLOW_MAX)) dropped.push(String(v));
    else if (!origins.includes(o)) origins.push(o);
  }
  return { origins, dropped };
}

// The shape of GET /api/setup-status: what is set up, what is not, what is not working right now (the server writes it, the app's markers and notices read it).
export type SetupState = 'ready' | 'needs_setup' | 'degraded' | 'off';
export type SettingsTabId = 'you' | 'mind' | 'rhythm' | 'channels' | 'permissions' | 'look' | 'status';

export interface SetupItem {
  id: string;
  label: string;
  state: SetupState;
  /** One plain sentence: what is needed, or what is wrong. */
  hint: string;
  /** The Settings tab that fixes it; null where the fix is not in Settings (the sticker and reference libraries live in Files; push and the fallback brain are set in .env and sanctum.yaml). */
  settings_tab: SettingsTabId | null;
  /** identity only, while blanks remain: the first three, as written in the file. */
  blanks?: string[];
}
