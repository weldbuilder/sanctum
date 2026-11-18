import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HIDDEN_STALE_MS, readHint, useHidden } from './hidden';
import { useSetupStatus } from './setupStatus';

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, m }; };
const answer = (hidden: string[]) => vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ui: { hidden }, items: [] }) });

beforeEach(() => { useHidden.setState({ ids: [], loaded: false, confirmed: false, fetchedAt: 0 }); useSetupStatus.setState({ items: null, fetchedAt: 0, loading: false }); });
afterEach(() => vi.unstubAllGlobals());

describe('the hidden list: the server is the truth, this browser keeps a first-paint hint', () => {
  it('reads the hint when storage works, and nothing when it throws or holds rubbish', () => {
    const ls = mem(); vi.stubGlobal('localStorage', ls);
    expect(readHint()).toEqual([]);
    ls.m.set([...ls.m.keys()][0] ?? 'sanctum.hidden', JSON.stringify(['mind']));
    ls.setItem('sanctum.hidden', JSON.stringify(['mind', 3]));
    expect(readHint()).toEqual(['mind']);
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } });
    expect(readHint()).toEqual([]);
  });
  it('keeps what the server says, writes it as the hint, and survives blocked storage', async () => {
    const ls = mem(); vi.stubGlobal('localStorage', ls); vi.stubGlobal('fetch', answer(['files']));
    await useHidden.getState().refresh(true);
    expect(useHidden.getState().ids).toEqual(['files']);
    expect(ls.m.get('sanctum.hidden')).toBe(JSON.stringify(['files']));
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('x'); }, setItem: () => { throw new Error('x'); } });
    await useHidden.getState().refresh(true);
    expect(useHidden.getState().loaded).toBe(true);
  });
  it('does not ask again inside the stale time unless forced; both lists follow the same rule', async () => {
    vi.stubGlobal('localStorage', mem());
    const f = answer([]); vi.stubGlobal('fetch', f);
    await useHidden.getState().refresh(true);
    await useHidden.getState().refresh();
    await useSetupStatus.getState().refresh(true);
    await useSetupStatus.getState().refresh();
    expect(f).toHaveBeenCalledTimes(2); // one preferences read, one status read
    await useHidden.getState().refresh(true);
    expect(f).toHaveBeenCalledTimes(3);
    useHidden.setState({ fetchedAt: Date.now() - HIDDEN_STALE_MS - 1 });
    await useHidden.getState().refresh();
    expect(f).toHaveBeenCalledTimes(4);
  });

  it('confirmed: false while only the hint is known, true once the server answers, and a failed load never confirms', async () => {
    const ls = mem(); ls.setItem('sanctum.hidden', JSON.stringify(['files'])); vi.stubGlobal('localStorage', ls);
    useHidden.setState({ ids: readHint(), confirmed: false });
    expect(useHidden.getState().ids).toEqual(['files']); // the hint shapes the menu
    expect(useHidden.getState().confirmed).toBe(false);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    await useHidden.getState().refresh(true);
    expect(useHidden.getState()).toMatchObject({ loaded: true, confirmed: false, ids: ['files'] });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, json: async () => ({}) }));
    await useHidden.getState().refresh(true);
    expect(useHidden.getState().confirmed).toBe(false);
    vi.stubGlobal('fetch', answer([]));
    await useHidden.getState().refresh(true);
    expect(useHidden.getState()).toMatchObject({ confirmed: true, ids: [] });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    await useHidden.getState().refresh(true);
    expect(useHidden.getState().confirmed).toBe(true);
  });
  it('a save in What shows is the new truth at once', () => {
    vi.stubGlobal('localStorage', mem());
    useHidden.getState().set(['observatory']);
    expect(useHidden.getState()).toMatchObject({ confirmed: true, ids: ['observatory'] });
  });
});
