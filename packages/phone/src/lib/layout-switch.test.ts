// "Use the rooms layout": saves ui.layout = rooms, and only then leaves for /. A failed save stays where it is.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useRoomsLayout } from './layout-switch';

const calls: Array<{ url: string; init: RequestInit }> = [];
let assigned: string[] = [];

beforeEach(() => {
  calls.length = 0;
  assigned = [];
  vi.stubGlobal('window', { location: { assign: (u: string) => assigned.push(u) } });
  vi.stubGlobal('document', { cookie: '' });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('useRoomsLayout', () => {
  it('PUTs ui.layout rooms to the preferences, then goes to /', async () => {
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => { calls.push({ url, init }); return { ok: true } as Response; });
    expect(await useRoomsLayout()).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('/api/preferences');
    expect(calls[0].init.method).toBe('PUT');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ ui: { layout: 'rooms' } });
    expect(assigned).toEqual(['/']);
  });
  it('stays put when the save is refused or the network fails', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: false, status: 500 }) as Response);
    expect(await useRoomsLayout()).toBe(false);
    vi.stubGlobal('fetch', async () => { throw new Error('offline'); });
    expect(await useRoomsLayout()).toBe(false);
    expect(assigned).toEqual([]);
  });
});
