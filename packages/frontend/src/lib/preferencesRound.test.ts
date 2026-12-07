import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onPreferencesSaved, refreshFromServer } from './preferencesRound';
import { commandCenterOn, forgetCommandCenterAnswer } from './commandCenterOn';
import { useHidden } from '../store/hidden';
import { useLayout } from '../store/layout';
import { useSetupStatus } from '../store/setupStatus';

let prefsReads: number;
let prefsBody: unknown;
let hold: Promise<void> | null;
const body = (hidden: string[], cc: boolean) => ({ ui: { hidden, layout: 'rooms' }, command_center: { enabled: cc } });

beforeEach(() => {
  prefsReads = 0; prefsBody = body([], false); hold = null;
  useHidden.setState({ ids: [], confirmed: false, fetchedAt: 0 });
  useLayout.setState({ layout: 'rooms', atLoad: null, offered: false, firstRead: false });
  useSetupStatus.setState({ items: null, fetchedAt: 0, loading: false });
  forgetCommandCenterAnswer();
  vi.stubGlobal('fetch', async (url: string) => {
    if (!url.endsWith('/api/preferences')) return { ok: true, json: async () => ({ items: [] }) };
    prefsReads++;
    const answer = prefsBody;
    if (hold) await hold;
    return { ok: true, json: async () => answer };
  });
});
afterEach(() => vi.unstubAllGlobals());
const settle = () => new Promise((r) => setTimeout(r, 0));

describe('what the app reads from the preferences', () => {
  it('opening is one request, whichever store asks first', async () => {
    refreshFromServer(true);
    await settle();
    expect(prefsReads).toBe(1);
  });

  it('a save reads again even while an older read is still out, and that read is fresh', async () => {
    let release = () => {};
    hold = new Promise<void>((r) => { release = r; });
    refreshFromServer(true);                              // the open: slow, answers with the old list
    prefsBody = body(['files'], false);
    hold = null;
    onPreferencesSaved();                                 // the save: must not share the old read
    await settle();
    expect(prefsReads).toBe(2);
    expect(useHidden.getState().ids).toEqual(['files']);
    release();
  });

  it('a save forgets the Command Center answer', async () => {
    refreshFromServer(true);
    await settle();
    expect(await commandCenterOn('')).toBe(false);
    prefsBody = body([], true);
    onPreferencesSaved();
    await settle();
    expect(await commandCenterOn('')).toBe(true);
  });
});
