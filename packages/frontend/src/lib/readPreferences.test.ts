import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readPreferences } from './readPreferences';
import { useHidden } from '../store/hidden';
import { useLayout } from '../store/layout';
import { commandCenterOn, forgetCommandCenterAnswer } from './commandCenterOn';

const body = { ui: { hidden: ['files'], layout: 'phone' }, command_center: { enabled: false } };
const counted = () => vi.fn().mockResolvedValue({ ok: true, json: async () => body });

beforeEach(() => {
  useHidden.setState({ ids: [], confirmed: false, fetchedAt: 0 });
  useLayout.setState({ layout: 'rooms', atLoad: null, offered: false, firstRead: false });
  forgetCommandCenterAnswer();
});
afterEach(() => vi.unstubAllGlobals());

describe('the preferences read', () => {
  it('opening the app is one request, and what is hidden, the layout and the Command Center each get their value from it', async () => {
    const fetcher = counted();
    vi.stubGlobal('fetch', fetcher);
    const ccOn = await Promise.all([useHidden.getState().refresh(true), useLayout.getState().refresh(), commandCenterOn('')]).then((r) => r[2]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(useHidden.getState().ids).toEqual(['files']);
    expect(useLayout.getState().atLoad).toBe('phone');
    expect(ccOn).toBe(false);
  });

  it('a read asked for fresh (after a save) is a new request, and one that finishes does not hold the next', async () => {
    const fetcher = counted();
    vi.stubGlobal('fetch', fetcher);
    await Promise.all([readPreferences(), readPreferences(true)]);
    expect(fetcher).toHaveBeenCalledTimes(2);
    await readPreferences();
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it('no answer is null for everyone', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')));
    expect(await readPreferences()).toBeNull();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, json: async () => ({}) }));
    expect(await readPreferences()).toBeNull();
  });
});
