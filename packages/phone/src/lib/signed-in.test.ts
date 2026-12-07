import { describe, it, expect, vi, beforeEach } from 'vitest';
import { signedInFrom } from './signed-in';

describe('signedInFrom', () => {
  it('is false while the check runs, and before the password is given', () => {
    expect(signedInFrom({ checking: true, authenticated: false, required: true })).toBe(false);
    expect(signedInFrom({ checking: true, authenticated: true, required: true })).toBe(false);
    expect(signedInFrom({ checking: false, authenticated: false, required: true })).toBe(false);
  });
  it('is true once signed in, or when no password is needed', () => {
    expect(signedInFrom({ checking: false, authenticated: true, required: true })).toBe(true);
    expect(signedInFrom({ checking: false, authenticated: false, required: false })).toBe(true);
  });
});

describe('what asks the house before sign-in', () => {
  beforeEach(() => { vi.resetModules(); });
  it('the statuses and the sticker list make no request while signed out', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (u: string) => { calls.push(String(u)); return new Response('{}', { status: 401 }); });
    vi.stubGlobal('document', { cookie: '' });
    const store = await import('../aerie/store');
    store.setState({ auth: { checking: false, authenticated: false, required: true } });
    const { refreshStatuses } = await import('./statuses');
    const { loadStickers } = await import('../aerie/stickers');
    await refreshStatuses();
    await loadStickers();
    expect(calls).toEqual([]);
    store.setState({ auth: { checking: false, authenticated: true, required: true } });
    await refreshStatuses();
    await loadStickers();
    expect(calls.some((c) => c.includes('/api/statuses'))).toBe(true);
    expect(calls.some((c) => c.includes('/api/stickers/packs-with-stickers'))).toBe(true);
    vi.unstubAllGlobals();
  });
});
