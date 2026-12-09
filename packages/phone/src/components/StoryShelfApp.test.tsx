// The Shelf as the person sees it: the shelf lists books, an open book shows its pages, the newest scene's choices and a box for
// their own words, and the foot says Begin, "being written", why a page did not come (with Ask again), or "The end."
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { StoryBook } from '@sanctum/shared';
import { BookPages, ShelfList } from './StoryShelfApp';
import { THEMES } from '../lib/theme';

const colors = (Object.values(THEMES)[0] as never as { dark: never }).dark;
const base: StoryBook = {
  id: 'b1', title: 'The Night Market', genre: 'cozy gothic', blurb: 'Stalls trade places.', status: 'reading', updatedAt: '2026-01-01T00:00:00Z',
  finishedAt: null, sceneCount: 0, awaiting: 'opening', pending: false, turnError: null, bible: 'The stalls move at night.', pages: [],
};
const read = (book: StoryBook) => renderToStaticMarkup(<BookPages book={book} colors={colors} sending={false} said={null} onSend={async () => true} />);
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]);

describe('the Shelf', () => {
  it('lists the books on the shelf', () => {
    const html = renderToStaticMarkup(<ShelfList books={[base, { ...base, id: 'b2', title: 'Echo and the Lighthouse', status: 'finished', awaiting: 'nothing' }]} colors={colors} onOpen={() => {}} />);
    expect(html).toContain('The Night Market');
    expect(html).toContain('not begun');
    expect(html).toContain('Echo and the Lighthouse');
    expect(html).toContain('finished');
  });

  it('an open book shows its pages, only the newest scene\'s choices, and a box for the person\'s own words', () => {
    const html = read({
      ...base, sceneCount: 2, awaiting: 'move', pages: [
        { id: 'p1', at: '1', kind: 'scene', text: 'Two doors.', choices: [{ id: 'c1', label: 'Left door' }, { id: 'c2', label: 'Right door' }], choiceId: null },
        { id: 'p2', at: '2', kind: 'move', text: 'Left door', choiceId: 'c1', choices: [] },
        { id: 'p3', at: '3', kind: 'scene', text: 'One stair.', choices: [{ id: 'c1', label: 'Climb' }], choiceId: null },
      ],
    });
    expect(html).toContain('Two doors.');
    expect(html).toContain('You chose');
    expect(html).toContain('One stair.');
    expect(html).toContain('The stalls move at night.'); // the bible, folded under the title
    expect(buttons(html)).toEqual(['Climb', 'Send']);
    expect(html).toContain('aria-label="Your own move"');
  });

  it('a scene written while its turn still runs shows its choices; a link with no usable address is not a link', () => {
    vi.stubGlobal('window', { location: { href: 'https://house.test/' } });
    const html = read({
      ...base, sceneCount: 1, awaiting: 'move', pending: true,
      pages: [{ id: 'p1', at: '1', kind: 'scene', text: 'A [lost link](javascript:alert(1)) and [a good one](https://example.com/x).', choices: [{ id: 'c1', label: 'Go on' }], choiceId: null }],
    });
    expect(buttons(html)).toEqual(['Go on', 'Send']);
    expect(html).not.toContain('being written');
    expect(html).not.toContain('href=""');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('href="https://example.com/x"');
    vi.unstubAllGlobals();
  });

  it('the foot: Begin, being written, why no page came (Ask again), and the end', () => {
    expect(buttons(read(base))).toEqual(['Begin']);
    expect(read({ ...base, pending: true })).toContain('The first page is being written');
    const stalled = read({ ...base, turnError: 'The page turn ended without a new page.' });
    expect(stalled).toContain('The page turn ended without a new page.');
    expect(buttons(stalled)).toEqual(['Ask again']);
    const finished = read({ ...base, status: 'finished', awaiting: 'nothing', sceneCount: 1, pages: [{ id: 'p1', at: '1', kind: 'scene', text: 'The end comes early.', choices: [{ id: 'c1', label: 'Stay' }], choiceId: null }] });
    expect(finished).toContain('The end.');
    expect(buttons(finished)).toEqual([]);
  });
});
