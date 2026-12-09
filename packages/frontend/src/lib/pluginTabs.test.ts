import { describe, it, expect } from 'vitest';
import { pluginRoute, pluginTabs, withPluginTabs } from './pluginTabs';

const entry = (id: string, over: Record<string, unknown> = {}) => ({ id, enabled: true, tab: { label: 'Pad', icon: 'globe', url: `/plugins/${id}/ui/` }, ...over });

describe('pluginTabs', () => {
  it('reads the tab of each enabled plugin that has one', () => {
    expect(pluginTabs({ plugins: [entry('pad')] })).toEqual([{ id: 'pad', label: 'Pad', icon: 'globe', url: '/plugins/pad/ui/' }]);
  });
  it('drops a plugin that is off, has no tab, or whose tab points anywhere but its own page', () => {
    const list = [entry('off', { enabled: false }), entry('none', { tab: undefined }), entry('away', { tab: { label: 'X', url: 'https://example.net/' } }),
      entry('other', { tab: { label: 'X', url: '/plugins/pad/ui/' } }), entry('Bad Id'), entry('empty', { tab: { label: '', url: '/plugins/empty/ui/' } })];
    expect(pluginTabs({ plugins: list })).toEqual([]);
  });
  it('answers nothing for a list that is not one', () => {
    for (const bad of [null, {}, { plugins: 'x' }, { disabled: 'full_access', plugins: [] }]) expect(pluginTabs(bad)).toEqual([]);
  });
});

describe('withPluginTabs', () => {
  const items = [{ to: '/home' }, { to: '/browser' }, { to: '/settings' }];
  it('with no tabs the menu is exactly what it was', () => {
    expect(withPluginTabs(items, [], () => ({ to: 'x' }))).toEqual(items);
  });
  it('puts each tab after the built-in rooms and ahead of Settings', () => {
    const tabs = pluginTabs({ plugins: [entry('pad'), entry('log')] });
    expect(withPluginTabs(items, tabs, (t) => ({ to: pluginRoute(t.id) })).map((i) => i.to)).toEqual(['/home', '/browser', '/plugin/pad', '/plugin/log', '/settings']);
  });
});
