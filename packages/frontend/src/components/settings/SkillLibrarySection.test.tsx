import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { SkillLibraryView, type LibraryState } from './SkillLibrarySection';

const state: LibraryState = {
  companion: 'echo',
  proposals: [{ id: 'p1', name: 'walk', companion: 'sam', at: '2026-12-14T10:00:00Z', note: 'for evening walks' }],
  library: [
    { tier: 'core', name: 'tidy', version: 2, author: 'person', versions: [{ version: 1, author: 'person' }, { version: 2, author: 'person' }], adoptedBy: [] },
    { tier: 'shared', name: 'notes', version: 1, author: 'sam', versions: [{ version: 1, author: 'sam' }], adoptedBy: ['echo'] },
  ],
};
const html = (s = state, error: string | null = null) => renderToStaticMarkup(<SkillLibraryView state={s} busy={false} error={error} onAction={vi.fn()} />);

describe('the skill library in Settings', () => {
  it('shows what waits, with who offered it and why, and the two answers', () => {
    const h = html();
    expect(h).toContain('offered by sam: for evening walks');
    expect(h).toMatch(/>Share<\/button>/);
    expect(h).toMatch(/>Decline<\/button>/);
  });

  it('names each version\'s author, offers earlier versions to go back to, and promotion only for shared skills', () => {
    const h = html();
    expect(h).toContain('version 2 by you');
    expect(h).toMatch(/>Back to 1<\/button>/);
    expect(h).toContain('version 1 by sam · used by echo');
    expect((h.match(/>Make core<\/button>/g) ?? []).length).toBe(1);
    expect(h).toMatch(/>Stop using<\/button>/); // echo already uses notes
  });

  it('says plainly that a skill grants nothing, and shows a refusal as an alert', () => {
    expect(html()).toContain('grants no permission, credential or memory access');
    expect(html(state, 'no shared skill nothing')).toContain('role="alert"');
  });

  it('empty library: no proposals and no skills, each said in words', () => {
    const h = html({ companion: 'echo', proposals: [], library: [] });
    expect(h).toContain('No skill is waiting to be shared.');
    expect(h).toContain('No core skills yet.');
  });

  it('uses the skin tokens only: no colour of its own', () => {
    const own = html().slice(html().indexOf('<style>'));
    expect(own).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });
});
