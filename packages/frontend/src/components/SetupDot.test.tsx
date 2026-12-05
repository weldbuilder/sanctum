import { describe, expect, it, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { SETUP_CSS, SetupDot, SetupNoticeView } from './SetupDot';
import { useSetupStatus } from '../store/setupStatus';
import { useHidden } from '../store/hidden';
import type { SetupItem } from '@sanctum/shared';
import { noticeFor } from '../lib/setupStatus';

const it_ = (id: string, state: SetupItem['state'], tab: SetupItem['settings_tab'] = 'mind', hint = `${id} hint.`): SetupItem => ({ id, label: id, state, hint, settings_tab: tab });

beforeEach(() => { useSetupStatus.setState({ items: null, dismissed: [] }); useHidden.setState({ ids: [] }); });

describe('SetupDot', () => {
  it('has two variants, each with an accessible label', () => {
    const ring = renderToStaticMarkup(<SetupDot state="needs_setup" />);
    const dot = renderToStaticMarkup(<SetupDot state="degraded" />);
    expect(ring).toContain('setup-dot--needs_setup');
    expect(ring).toContain('aria-label="needs setup"');
    expect(dot).toContain('setup-dot--degraded');
    expect(dot).toContain('aria-label="not working right now"');
    expect(ring).not.toBe(dot);
  });
  it('can be decorative when the control around it says the words', () => {
    expect(renderToStaticMarkup(<SetupDot state="degraded" decorative />)).toContain('aria-hidden="true"');
  });
  it('looks different: a hollow ring (transparent) versus a fill in the warning token; tokens only, no hex', () => {
    expect(SETUP_CSS).toMatch(/\.setup-dot--needs_setup \{[^}]*background: transparent/);
    expect(SETUP_CSS).toMatch(/\.setup-dot--degraded \{[^}]*--status-warning-text/);
    expect(SETUP_CSS).toContain('var(--skin-trim, var(--text-secondary))');
    expect(SETUP_CSS).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
});

describe('the room notice', () => {
  const view = (marker: ReturnType<typeof noticeFor>) => renderToStaticMarkup(<MemoryRouter>{marker ? <SetupNoticeView route="/files" marker={marker} onDismiss={() => {}} /> : null}</MemoryRouter>);
  it('shows the hint and an Open settings link to the tab that fixes it, in a room that has a marker', () => {
    const out = view(noticeFor([it_('pictures', 'needs_setup', 'mind', 'Picture making needs a provider and its key.')], '/files', []));
    expect(out).toContain('Picture making needs a provider and its key.');
    expect(out).toMatch(/<a class="setup-notice-link" href="\/settings\?tab=mind"[^>]*>Open settings<\/a>/);
    expect(out).toContain('aria-label="Dismiss"');
    expect(out).toContain('setup-dot--needs_setup');
  });
  it('says nothing for ready or off, for a room with no marker, once dismissed, or when the person hid the room', () => {
    expect(noticeFor([it_('pictures', 'ready'), it_('browser', 'off')], '/files', [])).toBeNull();
    expect(noticeFor([it_('pictures', 'ready'), it_('browser', 'off')], '/browser', [])).toBeNull();
    expect(noticeFor([it_('pictures', 'needs_setup')], '/home', [])).toBeNull();
    expect(noticeFor([it_('pictures', 'needs_setup')], '/files', ['/files'])).toBeNull();
    expect(noticeFor([it_('pictures', 'needs_setup')], '/files', [])).not.toBeNull();
    expect(noticeFor([it_('pictures', 'needs_setup')], '/files', [], ['files'])).toBeNull();
  });
  it('a degraded item shows the filled variant', () => {
    expect(view(noticeFor([it_('mind', 'degraded', 'mind', 'The Mind is not answering right now.')], '/mind', []))).toContain('setup-dot--degraded');
  });
  it('dismissing is per session and per room (the store remembers the route)', () => {
    useSetupStatus.getState().dismiss('/files');
    useSetupStatus.getState().dismiss('/files');
    expect(useSetupStatus.getState().dismissed).toEqual(['/files']);
  });
});
