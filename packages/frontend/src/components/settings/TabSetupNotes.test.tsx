import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { TabSetupNotesView } from './TabSetupNotes';
import type { SetupItem } from '@sanctum/shared';
import { tabItems } from '../../lib/setupStatus';

const mk = (id: string, state: SetupItem['state'], tab: SetupItem['settings_tab'], hint: string): SetupItem => ({ id, label: id, state, hint, settings_tab: tab });
const items = [mk('memory', 'degraded', 'mind', 'Memory is set to Revien, but Revien is not answering right now.'), mk('pictures', 'needs_setup', 'mind', 'Picture making needs a provider and its key.'), mk('discord', 'off', 'channels', 'Discord is not connected.')];

describe('a Settings tab explains its dot', () => {
  it('shows one line per marked item, each with its ring or dot, the hint beside it', () => {
    const out = renderToStaticMarkup(<TabSetupNotesView items={tabItems(items, 'mind')} />);
    expect(out).toContain('Memory is set to Revien, but Revien is not answering right now.');
    expect(out).toContain('Picture making needs a provider and its key.');
    expect(out).toContain('setup-dot--degraded');
    expect(out).toContain('setup-dot--needs_setup');
    expect((out.match(/<li /g) ?? []).length).toBe(2);
  });
  it('shows nothing on a tab with nothing marked, and nothing for an off item', () => {
    expect(renderToStaticMarkup(<TabSetupNotesView items={tabItems(items, 'channels')} />)).toBe('');
    expect(renderToStaticMarkup(<TabSetupNotesView items={tabItems(items, 'look')} />)).toBe('');
  });
  it('tokens only: no hex', () => {
    expect(renderToStaticMarkup(<TabSetupNotesView items={tabItems(items, 'mind')} />)).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
});
