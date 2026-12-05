/**
 * The two setup markers and the room notice.
 *
 *   needs setup:            a hollow ring in the skin's trim (the person has not finished this yet)
 *   not working right now:  a filled dot in the warning colour (it was set up, and is failing)
 *
 * Both are tokens only: the ring takes `--skin-trim` (Hedgewitch has none, so it falls to its secondary ink; on the menu and the settings
 * list, which are chrome, to the chrome's own trim or ink), the dot `--status-warning-text`. Nothing is drawn for ready or off.
 */
import React from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import type { SetupItem } from '@sanctum/shared';
import { MARKER_WORDS, noticeFor, type MarkerState } from '../lib/setupStatus';
import { useSetupStatus } from '../store/setupStatus';
import { useHidden } from '../store/hidden';

/** `aria-hidden` when the control around it already says the words (the menu link's name, the Settings tab's label). */
export function SetupDot({ state, label, decorative = false }: { state: MarkerState; label?: string; decorative?: boolean }) {
  const words = label ?? MARKER_WORDS[state];
  return (
    <span
      className={`setup-dot setup-dot--${state}`}
      {...(decorative ? { 'aria-hidden': true } : { role: 'img', 'aria-label': words, title: words })}
    />
  );
}

/** The notice itself: what the room needs, and a way to the Settings tab that fixes it. */
export function SetupNoticeView({ route, marker, onDismiss }: { route: string; marker: { state: MarkerState; item: SetupItem }; onDismiss: () => void }) {
  const { item, state } = marker;
  return (
    <div className={`setup-notice setup-notice--${state}`} role="status" data-room={route}>
      <SetupDot state={state} decorative />
      <span className="setup-notice-text">{item.hint}</span>
      {item.settings_tab && <Link className="setup-notice-link" to={`/settings?tab=${item.settings_tab}`}>Open settings</Link>}
      <button type="button" className="setup-notice-x" aria-label="Dismiss" onClick={onDismiss}>×</button>
    </div>
  );
}

/** The room's one-line notice, closed for the rest of this session once dismissed. Nothing renders when there is nothing to say. */
export function SetupNotice({ route }: { route: string }) {
  const items = useSetupStatus(s => s.items);
  const dismissed = useSetupStatus(s => s.dismissed);
  const hidden = useHidden(s => s.ids);
  const marker = noticeFor(items, route, dismissed, hidden);
  if (!marker) return null;
  return <SetupNoticeView route={route} marker={marker} onDismiss={() => useSetupStatus.getState().dismiss(route)} />;
}

/** After a hidden room's route sent the person to Home: one line, with a way to Settings, Look, and a close. */
export function HiddenNote() {
  const { pathname, state } = useLocation();
  const navigate = useNavigate();
  // A note kept in the browser's history from an earlier visit says nothing once the person has switched everything back on.
  // …and nothing about a room that is showing again: the note stands only while the room it names is still hidden.
  const st = state as { hiddenNote?: unknown; hiddenId?: unknown } | null;
  const stillHidden = useHidden(s => (typeof st?.hiddenId === 'string' ? s.ids.includes(st.hiddenId) : s.ids.length > 0));
  const text = stillHidden && pathname === '/home' && st && typeof st.hiddenNote === 'string' ? st.hiddenNote : null;
  if (!text) return null;
  return (
    <div className="setup-notice setup-notice--plain" role="status" data-room="hidden">
      <span className="setup-notice-text">{text}</span>
      <Link className="setup-notice-link" to="/settings?tab=look">Open settings</Link>
      <button type="button" className="setup-notice-x" aria-label="Dismiss" onClick={() => navigate('/home', { replace: true, state: null })}>×</button>
    </div>
  );
}

export const SETUP_CSS = `
  .setup-dot {
    --setup-dot-ring: var(--skin-trim, var(--text-secondary));
    display: inline-block; width: 8px; height: 8px; box-sizing: border-box; flex: none;
    border-radius: 50%; vertical-align: middle; pointer-events: none;
  }
  .setup-dot--needs_setup { border: 1.5px solid var(--setup-dot-ring); background: transparent; }
  .setup-dot--degraded { background: var(--setup-dot-warn, var(--status-warning-text)); border: 1.5px solid var(--setup-dot-warn, var(--status-warning-text)); }
  /* On chrome (the menu, the settings list, the Files chips) both marks are read against a dark ground in every skin, the paper skins' wood included:
     the ring is the chrome's own trim lifted toward its ink, the dot the warning colour lifted toward the same ink (a paper skin's warning is the dark
     ink made for its parchment, which would vanish on its wood). */
  .navlink .setup-dot, .settings-subnav .setup-dot, .drawer-nav .setup-dot, .fl-upload .setup-dot {
    --setup-dot-ring: color-mix(in oklab, var(--skin-chrome-trim, var(--skin-trim, var(--surface-chrome-text, var(--text-secondary)))) 35%, var(--surface-chrome-text, var(--text-secondary)));
    --setup-dot-warn: color-mix(in oklab, var(--status-warning-text) 55%, var(--surface-chrome-text, var(--status-warning-text)));
  }
  .navlink-icon > .setup-dot { position: absolute; top: -3px; right: -5px; }
  .settings-subnav-btn .setup-dot { margin-left: auto; }
  .fl-upload .setup-dot { margin-left: 0.2rem; }
  .setup-notice {
    position: fixed; z-index: 5; left: 50%; bottom: calc(1rem + env(safe-area-inset-bottom, 0px)); transform: translateX(-50%);
    display: grid; grid-template-columns: auto minmax(0, 1fr) auto auto; align-items: center; column-gap: 0.6rem; box-sizing: border-box;
    width: max-content; max-width: min(34rem, calc(100vw - 2rem)); padding: 0.4rem 0.4rem 0.4rem 0.8rem;
    background: var(--surface-popover); color: var(--surface-popover-text);
    border: 1px solid var(--skin-trim, var(--text-secondary)); border-radius: 4px; font-size: 0.8125rem; line-height: 1.35;
  }
  .setup-notice--plain { grid-template-columns: minmax(0, 1fr) auto auto; }
  .setup-notice-text { min-width: 0; }
  .setup-notice-link { color: inherit; text-decoration: underline; text-underline-offset: 2px; white-space: nowrap; }
  .setup-notice-link:focus-visible, .setup-notice-x:focus-visible { outline: 2px solid var(--skin-trim, var(--text-secondary)); outline-offset: 2px; }
  .setup-notice-x { width: 32px; height: 32px; padding: 0; font: inherit; font-size: 1.1rem; line-height: 1; color: inherit; background: transparent; border: 0; cursor: pointer; }
  /* On a phone the dot sits beside the text (never alone on a row), the text takes the width and may run to two lines, and the link sits under it: two rows at most. */
  @media (max-width: 640px) {
    .setup-notice { width: calc(100vw - 2rem); max-width: none; grid-template-columns: auto minmax(0, 1fr) auto; row-gap: 0; }
    .setup-notice .setup-notice-text { grid-column: 2; grid-row: 1; }
    .setup-notice .setup-notice-x { grid-column: 3; grid-row: 1; }
    .setup-notice .setup-notice-link { grid-column: 2; grid-row: 2; justify-self: start; padding: 0.3rem 0 0.35rem; }
    .setup-notice .setup-dot { grid-column: 1; grid-row: 1; align-self: start; margin-top: 0.3rem; }
    .setup-notice--plain { grid-template-columns: minmax(0, 1fr) auto; }
    .setup-notice--plain .setup-notice-text { grid-column: 1; }
    .setup-notice--plain .setup-notice-link { grid-column: 1; }
  }
`;
