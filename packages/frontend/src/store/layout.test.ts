// The store decides where a page load goes from the load's own first read of the preferences. Slow, failed and recovered reads must never move anyone later.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useLayout } from './layout';
import { useHidden } from './hidden';

const reply = (layout: string) => ({ ok: true, json: async () => ({ ui: { layout } }) }) as unknown as Response;
const fresh = () => useLayout.setState({ layout: 'rooms', atLoad: null, offered: false, firstRead: false });

describe('the layout store', () => {
  beforeEach(fresh);
  afterEach(() => vi.unstubAllGlobals());

  it('the first read decides what this load goes by', async () => {
    vi.stubGlobal('fetch', async () => reply('phone'));
    await useLayout.getState().refresh();
    expect(useLayout.getState().atLoad).toBe('phone');
  });

  it('fail then recover: the first read failed, so a later read that succeeds with Phone never sends this load anywhere', async () => {
    let n = 0;
    vi.stubGlobal('fetch', async () => { n++; if (n === 1) throw new Error('down'); return reply('phone'); });
    await useLayout.getState().refresh();
    expect(useLayout.getState().atLoad).toBe('rooms');
    await useLayout.getState().refresh();
    expect(useLayout.getState().layout).toBe('phone');    // what the server says now, for the Settings control
    expect(useLayout.getState().atLoad).toBe('rooms');    // but the load was decided
  });

  it('a read that answers with an error counts as the first read too', async () => {
    let n = 0;
    vi.stubGlobal('fetch', async () => { n++; return n === 1 ? ({ ok: false, json: async () => ({}) } as unknown as Response) : reply('phone'); });
    await useLayout.getState().refresh();
    await useLayout.getState().refresh();
    expect(useLayout.getState().atLoad).toBe('rooms');
  });

  it('slow: a later read that shares the first one does not decide; the load\'s own read does', async () => {
    let release: (r: Response) => void = () => {};
    vi.stubGlobal('fetch', () => new Promise<Response>((r) => { release = r; }));
    const slow = useLayout.getState().refresh();
    const later = useLayout.getState().refresh();         // a focus refresh while the first is still out: the same request
    expect(useLayout.getState().atLoad).toBeNull();
    release(reply('phone'));
    await Promise.all([later, slow]);
    expect(useLayout.getState().atLoad).toBe('phone');    // the load's own read decides (the path check then keeps it from moving anyone who left)
  });

  it('slow first read, then a save starts a fresh one that answers first: that later read does not decide, the load\'s own does', async () => {
    let release: (r: Response) => void = () => {};
    let n = 0;
    vi.stubGlobal('fetch', () => { n++; return n === 1 ? new Promise<Response>((r) => { release = r; }) : Promise.resolve(reply('rooms')); });
    const slow = useLayout.getState().refresh();
    const fresh = useHidden.getState().refresh(true);     // a save: a fresh read, not the slow one
    await useLayout.getState().refresh();                 // shares the fresh read, and finishes first
    await fresh;
    expect(n).toBe(2);
    expect(useLayout.getState().atLoad).toBeNull();
    release(reply('phone'));
    await slow;
    expect(useLayout.getState().atLoad).toBe('phone');
  });
});
