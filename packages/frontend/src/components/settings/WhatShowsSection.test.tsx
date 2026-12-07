import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { WhatShowsSection } from './WhatShowsSection';

describe('What shows', () => {
  const out = renderToStaticMarkup(<WhatShowsSection />);
  it('has one switch per hideable item, every one on (nothing is hidden by default)', () => {
    const labels = ['Chat', 'Notes', 'Files', 'Browser', 'Command', 'Mind', 'Observatory', 'Generated pictures', 'Stickers', 'References', 'Generate button'];
    for (const l of labels) expect(out).toMatch(new RegExp(`aria-checked="true"[^>]*aria-label="${l}"|aria-label="${l}"[^>]*aria-checked="true"`));
    expect((out.match(/role="switch"/g) ?? []).length).toBe(labels.length);
  });
  it('says Home and Settings always show and offers no switch for them', () => {
    expect(out).toContain('Home and Settings always show.');
    expect(out).not.toMatch(/aria-label="(Home|Settings)"/);
  });
});
