import { describe, it, expect } from 'vitest';
import { pluginRoute, pluginTabs, withPluginTabs } from './pluginTabs';

const entry = (id: string, over: Record<string, unknown> = {}) => ({ id, enabled: true, tab: { label: 'Pad', icon: 'globe' }, ...over });

describe('pluginTabs', () => {
  it('reads the tab of each enabled plugin that has one', () => {
    expect(pluginTabs({ plugins: [entry('pad')] })).toEqual([{ id: 'pad', label: 'Pad', icon: 'globe' }]);
  });
  it('drops a plugin that is off, has no tab, has no label or has an id the server would not accept', () => {
    const list = [entry('off', { enabled: false }), entry('none', { tab: undefined }), entry('Bad Id'), entry('-lead'), entry('empty', { tab: { label: '' } })];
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
