// The store decides where a page load goes from the load's own first read of the preferences. Slow, failed and recovered reads must never move anyone later.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useLayout } from './layout';

const reply = (layout: string) => ({ ok: true, json: async () => ({ ui: { layout } }) }) as unknown as Response;
const fresh = () => useLayout.setState({ layout: 'rooms', confirmed: false, atLoad: null, offered: false, firstRead: false });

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

  it('slow: two reads in flight, the first slow; the second that returns first does not decide', async () => {
    let release: (r: Response) => void = () => {};
    let n = 0;
    vi.stubGlobal('fetch', () => { n++; return n === 1 ? new Promise<Response>((r) => { release = r; }) : Promise.resolve(reply('rooms')); });
    const slow = useLayout.getState().refresh();
    await useLayout.getState().refresh();                 // a focus refresh that finishes first
    expect(useLayout.getState().atLoad).toBeNull();       // not decided by the later read
    release(reply('phone'));
    await slow;
    expect(useLayout.getState().atLoad).toBe('phone');    // the load's own read decides, whenever it lands (the path check then keeps it from moving anyone who left)
  });
});
