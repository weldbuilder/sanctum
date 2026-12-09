import { describe, it, expect, vi } from 'vitest';
import { usePluginTabs } from './pluginTabs';

describe('the plugin tabs store', () => {
  it('is loaded, with no tabs, once the list could not be fetched (a plugin room then goes Home instead of waiting)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    await usePluginTabs.getState().refresh();
    expect(usePluginTabs.getState()).toMatchObject({ loaded: true, tabs: [] });
    vi.unstubAllGlobals();
  });
});
