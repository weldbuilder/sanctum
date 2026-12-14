// Two companions on one device: the same thread ids, one browser storage, one IndexedDB. Switching between their phones never shows
// one companion's drafts, caches or requests to the other, and signing out of one leaves the other's alone.
import { describe, it, expect, afterEach } from 'vitest';
import { type ScopeWindow, companionHref, companionOf, pageName, companionTag, forgetThisCompanion, installCompanionScope, scopeUrl, storeName } from './companion-scope';
import { readDraft, writeDraft } from './thread-drafts';

/** The device's one localStorage (or sessionStorage), as the browser keeps it. */
function deviceStorage(): Storage & { raw: Map<string, string> } {
  const raw = new Map<string, string>();
  return {
    raw,
    get length() { return raw.size; },
    key: (i: number) => [...raw.keys()][i] ?? null,
    getItem: (k: string) => raw.get(k) ?? null,
    setItem: (k: string, v: string) => { raw.set(k, String(v)); },
    removeItem: (k: string) => { raw.delete(k); },
    clear: () => raw.clear(),
  };
}

const device = { local: deviceStorage(), session: deviceStorage(), databases: new Set<string>(), requests: [] as string[], sockets: [] as string[] };

/** Open a page on the device: a fresh window (a navigation or an installed app's launch) over the device's shared stores. */
function openPage(path: string) {
  const location = { pathname: path, origin: 'https://house.example', host: 'house.example' };
  class Socket { constructor(url: string | URL) { device.sockets.push(String(url)); } }
  const win = {
    location, localStorage: device.local, sessionStorage: device.session,
    fetch: async (input: RequestInfo | URL) => { device.requests.push(typeof input === 'string' || input instanceof URL ? String(input) : input.url); return new Response('{}'); },
    WebSocket: Socket,
  } as unknown as ScopeWindow;
  const store = { name: 'localforage', config(o: { name: string }) { this.name = o.name; device.databases.add(o.name); return true; }, async dropInstance(o: { name: string }) { device.databases.delete(o.name); } };
  const id = installCompanionScope(win, store as unknown as LocalForage);
  (globalThis as { localStorage?: Storage }).localStorage = win.localStorage; // what bare `localStorage` reads on that page
  return { id, win, store };
}

afterEach(() => { delete (globalThis as { localStorage?: Storage }).localStorage; });

describe('the companion of a phone address', () => {
  it('is read from /c/<id>/p/ only', () => {
    expect(companionOf('/c/echo/p/')).toBe('echo');
    expect(companionOf('/c/echo/p')).toBe('echo');
    expect(companionOf('/c/echo/p/chat/thread-1')).toBe('echo');
    expect(companionOf('/p/')).toBeNull();
    expect(companionOf('/c/echo/')).toBeNull();
    expect(companionOf('/c/Echo/p/')).toBeNull();
  });
  it('prefixes same-origin /api and /ws only', () => {
    const at = { origin: 'https://house.example', host: 'house.example' };
    expect(scopeUrl('/api/threads?x=1', 'echo', at)).toBe('/c/echo/api/threads?x=1');
    expect(scopeUrl('wss://house.example/ws', 'echo', at)).toBe('wss://house.example/c/echo/ws');
    expect(scopeUrl('https://house.example/api/files/a', 'echo', at)).toBe('https://house.example/c/echo/api/files/a');
    expect(scopeUrl('/icons/icon-192.png', 'echo', at)).toBe('/icons/icon-192.png');
    expect(scopeUrl('/apidocs', 'echo', at)).toBe('/apidocs');
    expect(scopeUrl('https://elsewhere.example/api/x', 'echo', at)).toBe('https://elsewhere.example/api/x');
    expect(scopeUrl('/api/x', null, at)).toBe('/api/x');
  });
});

describe('switching between two companions on one device', () => {
  it('drafts, caches, IndexedDB, requests, sockets and notifications stay each companion\'s own', async () => {
    device.local.setItem('aerie_draft_same', 'from before households'); // a single-mode key is no companion's

    const echo = openPage('/c/echo/p/');
    expect(echo.id).toBe('echo');
    writeDraft('same', 'echo is typing', 'chat');
    localStorage.setItem('aerie_messages_cache', '["echo message"]');
    echo.win.sessionStorage.setItem('scroll', '120');
    await echo.win.fetch('/api/threads/same/messages');
    new echo.win.WebSocket('wss://house.example/ws');
    expect([companionTag('sanctum-local'), companionHref('/'), echo.store.name]).toEqual(['sanctum-local:echo', '/c/echo/', storeName('echo')]);

    const sam = openPage('/c/sam/p/');
    expect(readDraft('same')).toBe(''); // the same thread id, nothing of Echo's
    expect(localStorage.getItem('aerie_messages_cache')).toBeNull();
    expect(sam.win.sessionStorage.getItem('scroll')).toBeNull();
    expect(localStorage.length).toBe(0);
    writeDraft('same', 'sam is typing', 'chat');
    await sam.win.fetch(new Request('https://house.example/api/threads/same/messages'));
    new sam.win.WebSocket('wss://house.example/ws');
    expect([companionTag('sanctum-local'), sam.store.name]).toEqual(['sanctum-local:sam', 'sanctum-phone-sam']);

    expect(device.requests).toEqual(['/c/echo/api/threads/same/messages', 'https://house.example/c/sam/api/threads/same/messages']);
    expect(device.sockets).toEqual(['wss://house.example/c/echo/ws', 'wss://house.example/c/sam/ws']);
    expect([...device.databases]).toEqual(['sanctum-phone-echo', 'sanctum-phone-sam']);

    openPage('/c/echo/p/chat'); // back to Echo
    expect(readDraft('same')).toBe('echo is typing');
    expect(localStorage.getItem('aerie_messages_cache')).toBe('["echo message"]');
  });

  it('signing out of one companion empties its stores on the device and leaves the other\'s and the single-mode keys', async () => {
    const sam = openPage('/c/sam/p/');
    sam.win.sessionStorage.setItem('scroll', '40');
    await forgetThisCompanion(sam.win, { dropInstance: async (o: { name: string }) => { device.databases.delete(o.name); } } as unknown as LocalForage);
    expect(readDraft('same')).toBe('');
    expect([...device.databases]).toEqual(['sanctum-phone-echo']);
    expect([...device.local.raw.keys()].sort()).toEqual(['aerie_draft_same', 'c:echo:aerie_draft_same', 'c:echo:aerie_messages_cache']);
    expect(device.session.raw.get('c:echo:scroll')).toBe('120');

    openPage('/c/echo/p/');
    expect(readDraft('same')).toBe('echo is typing');
  });

  it('a household phone is called by its companion\'s name, which the server wrote into the page', () => {
    (globalThis as { document?: unknown }).document = { title: 'Sam' };
    try { openPage('/c/sam/p/'); expect(pageName()).toBe('Sam'); } finally { delete (globalThis as { document?: unknown }).document; }
  });

  it('a page on its own host changes nothing', () => {
    const own = openPage('/p/');
    expect(own.id).toBeNull();
    expect(own.win.localStorage).toBe(device.local);
    expect(readDraft('same')).toBe('from before households');
    expect([companionTag('sanctum-local'), companionHref('/'), pageName()]).toEqual(['sanctum-local', '/', 'Sanctum']);
  });
});
