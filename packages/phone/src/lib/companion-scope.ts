// One phone per companion: in a household the page is /c/<id>/p/, and everything it keeps or asks for is that companion's.
// Installed before anything else runs (lib/companion-scope-install.ts, the first import of main.tsx), so no module reads a store or
// opens a request before the scope is in place:
//   - every same-origin /api and /ws address gets the /c/<id> prefix (fetch, WebSocket);
//   - localStorage and sessionStorage are views onto `c:<id>:` keys, so drafts, caches and read marks of one companion are not another's
//     even with the same thread ids;
//   - localforage (IndexedDB) opens a database of the companion's own;
//   - a notification's tag names the companion, so one companion's alert never replaces another's.
// On its own host (single mode, or a per-tenant host) the page is /p/ and nothing changes: the origin already keeps companions apart.
import localforage from 'localforage';
import { BRAND } from './brand';

const PAGE = /^\/c\/([a-z0-9][a-z0-9-]{0,31})\/p(?:\/|$)/;
let current: string | null = null;
let named = ''; // the companion's name, as the server wrote it into the page's title

/** The companion a phone page address belongs to, or null for a page on its own host. */
export function companionOf(pathname: string): string | null {
  return PAGE.exec(pathname)?.[1] ?? null;
}

/** The companion this page was installed for (null on its own host). */
export const companionId = (): string | null => current;
/** A path of this companion's: `/chat` is `/c/<id>/chat` in a household. */
export const companionHref = (path: string): string => (current ? `/c/${current}${path}` : path);
/** What the page calls itself: the companion's name on a household phone, else the brand. */
export const pageName = (): string => (current && named) || BRAND;
/** A notification tag of this companion's own. */
export const companionTag = (tag: string): string => (current ? `${tag}:${current}` : tag);
/** The IndexedDB name localforage uses for a companion (its default name on a page of its own host). */
export const storeName = (id: string | null): string => (id ? `sanctum-phone-${id}` : 'localforage');

const scoped = (path: string) => path === '/ws' || path === '/api' || path.startsWith('/api/');

/** `url` as this companion asks for it: a same-origin /api or /ws address gets the prefix; anything else is left as it is. */
export function scopeUrl(url: string, id: string | null, at: { origin: string; host: string }): string {
  if (!id) return url;
  if (url.startsWith('/')) return scoped(url.split(/[?#]/)[0]) ? `/c/${id}${url}` : url;
  let u: URL;
  try { u = new URL(url); } catch { return url; }
  if (u.host !== at.host || !scoped(u.pathname)) return url;
  u.pathname = `/c/${id}${u.pathname}`;
  return u.toString();
}

/** A Storage that reads and writes only `c:<id>:` keys of `raw`: its length, key(), and clear() see this companion's keys alone. */
export function scopedStorage(raw: Storage, id: string): Storage {
  const p = `c:${id}:`;
  const own = (): string[] => {
    const keys: string[] = [];
    for (let i = 0; i < raw.length; i++) { const k = raw.key(i); if (k?.startsWith(p)) keys.push(k.slice(p.length)); }
    return keys;
  };
  return {
    get length() { return own().length; },
    key: (i: number) => own()[i] ?? null,
    getItem: (k: string) => raw.getItem(p + k),
    setItem: (k: string, v: string) => raw.setItem(p + k, String(v)),
    removeItem: (k: string) => raw.removeItem(p + k),
    clear: () => { for (const k of own()) raw.removeItem(p + k); },
  };
}

export interface ScopeWindow {
  location: { pathname: string; origin: string; host: string };
  fetch: typeof fetch; WebSocket: typeof WebSocket; localStorage: Storage; sessionStorage: Storage;
}

/** Put the page's companion scope in place. Returns the companion, or null on a page of its own host (nothing is changed then). */
export function installCompanionScope(win: ScopeWindow, store: Pick<LocalForage, 'config'> = localforage): string | null {
  const id = companionOf(win.location.pathname);
  current = id;
  if (!id) return null;
  named = typeof document === 'undefined' ? '' : document.title;
  for (const name of ['localStorage', 'sessionStorage'] as const) {
    let raw: Storage;
    try { raw = win[name]; } catch { continue; } // (storage blocked: nothing to scope)
    Object.defineProperty(win, name, { value: scopedStorage(raw, id), configurable: true });
  }
  const at = win.location;
  const fetchRaw = win.fetch.bind(win);
  win.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
    fetchRaw(typeof input === 'string' || input instanceof URL ? scopeUrl(String(input), id, at) : new Request(scopeUrl(input.url, id, at), input), init)) as typeof fetch;
  const SocketRaw = win.WebSocket;
  win.WebSocket = class extends SocketRaw {
    constructor(url: string | URL, protocols?: string | string[]) { super(scopeUrl(String(url), id, at), protocols); }
  } as typeof WebSocket;
  store.config({ name: storeName(id) });
  return id;
}

/** Sign-out on a shared device: this companion's stores on the device are emptied. Other companions' are not touched. */
export async function forgetThisCompanion(win: Pick<ScopeWindow, 'localStorage' | 'sessionStorage'> = window, store: Pick<LocalForage, 'dropInstance'> = localforage): Promise<void> {
  if (!current) return;
  for (const name of ['localStorage', 'sessionStorage'] as const) { try { win[name].clear(); } catch { /* storage blocked */ } }
  try { await store.dropInstance({ name: storeName(current) }); } catch { /* no database yet */ }
}
