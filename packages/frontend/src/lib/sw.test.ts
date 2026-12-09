// The rooms service worker (public/sw.js) must leave the phone layout at /p/ alone: it has no worker of its own, and the rooms shell must never answer its pages.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const source = readFileSync(fileURLToPath(new URL('../../public/sw.js', import.meta.url)), 'utf8');

/** Run sw.js against a fake worker scope and return what it decided for one request: 'ignored' (no respondWith) or 'answered'. */
function decide(url: string, mode = 'navigate'): 'ignored' | 'answered' {
  const handlers: Record<string, (e: any) => void> = {};
  const scope: any = {
    location: { origin: 'https://sanctum.test' },
    addEventListener: (type: string, fn: (e: any) => void) => { handlers[type] = fn; },
    skipWaiting: () => {}, clients: { claim: () => {} },
    caches: { open: async () => ({ addAll: async () => {}, match: async () => undefined, put: async () => {}, keys: async () => [] }), match: async () => undefined, keys: async () => [], delete: async () => true },
    fetch: async () => ({ ok: true, status: 200, headers: { get: () => 'text/html' }, clone() { return this; } }),
    URL, Promise,
  };
  scope.self = scope;
  vm.runInNewContext(source, scope);
  let answered = false;
  handlers.fetch({ request: { url, mode, method: 'GET' }, respondWith: () => { answered = true; } });
  return answered ? 'answered' : 'ignored';
}

describe('the rooms service worker', () => {
  it('ignores the phone layout: its page, its assets and its routes', () => {
    for (const p of ['/p/', '/p', '/p/messages', '/p/assets/index-abc.js', '/p/manifest.webmanifest']) {
      expect(decide(`https://sanctum.test${p}`, 'navigate'), p).toBe('ignored');
      expect(decide(`https://sanctum.test${p}`, 'no-cors'), p).toBe('ignored');
    }
  });
  it('ignores a plugin\'s page, which it must not answer with the rooms shell when the network fails', () => {
    for (const p of ['/plugins/pad/ui/', '/plugins/pad/ui/app.js']) {
      expect(decide(`https://sanctum.test${p}`, 'navigate'), p).toBe('ignored');
      expect(decide(`https://sanctum.test${p}`, 'no-cors'), p).toBe('ignored');
    }
  });
  it('still answers a rooms navigation, and leaves the API alone', () => {
    expect(decide('https://sanctum.test/chat', 'navigate')).toBe('answered');
    expect(decide('https://sanctum.test/', 'navigate')).toBe('answered');
    expect(decide('https://sanctum.test/api/threads', 'navigate')).toBe('ignored');
  });
  it('a path that merely starts with p is still the rooms', () => {
    expect(decide('https://sanctum.test/pets', 'navigate')).toBe('answered');
  });
  it('its cache name moved on, so the old worker is replaced, and it is not the skins cache (whose eviction would drop the shell)', () => {
    expect(source).toMatch(/CACHE_NAME = 'sanctum-shell-v33'/);
    const skins = /SKINS_CACHE = '([^']+)'/.exec(source)?.[1];
    expect(skins).toBeTruthy();
    expect(skins).not.toBe('sanctum-shell-v33');
  });
});
