/**
 * Settings, Look, "Layout": the way into Sanctum, rooms or phone. Kept as `ui.layout` in the preferences, so it follows the person across devices.
 * Choosing Phone saves and opens the phone layout at /p/. Not offered under a household prefix or on a tenant host (the server says so): the phone layout is for one companion.
 */
import React, { useState } from 'react';
import type { UiLayout } from '@sanctum/shared';
import { Eyebrow } from './primitives';
import { PREFS_CSS } from './prefsShared';
import { useLayout } from '../../store/layout';
import { BASE, COMPANION_PREFIX } from '../../lib/base';
import { layoutChoiceOffered, PHONE_PATH } from '../../lib/layout';
import { announcePrefsSaved } from '../../lib/prefsEvents';

export function LayoutSection() {
  const layout = useLayout(s => s.layout);
  const offered = useLayout(s => s.offered);
  const [error, setError] = useState<string | null>(null);
  if (!layoutChoiceOffered(COMPANION_PREFIX, offered)) return null;

  const choose = async (next: UiLayout) => {
    if (next === layout) return;
    const before = layout;
    useLayout.getState().set(next);
    setError(null);
    try {
      const res = await fetch(`${BASE}/api/preferences`, { method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ui: { layout: next } }) });
      if (!res.ok) throw new Error(String(res.status));
      announcePrefsSaved();
      if (next === 'phone') window.location.assign(PHONE_PATH);
    } catch {
      useLayout.getState().set(before);
      setError('That did not save. Nothing changed.');
    }
  };

  return <LayoutChoice layout={layout} error={error} onChoose={(next) => void choose(next)} />;
}

const OPTIONS: Array<{ value: UiLayout; label: string }> = [
  { value: 'rooms', label: 'Rooms: the painted rooms' },
  { value: 'phone', label: 'Phone: a lock screen, a home screen and apps' },
];

/** The two ways in, as a pick-one (radios, not two switches: pressing the one that is on would do nothing). The look is the shared preferences radio, which
 *  reads only the skin's own tokens, so it follows every room (Hedgewitch has no --skin-trim and the radio never asks for one). */
export function LayoutChoice({ layout, error, onChoose }: { layout: UiLayout; error: string | null; onChoose: (next: UiLayout) => void }) {
  return (
    <div className="layout-choice" data-testid="layout-choice">
      <style>{PREFS_CSS}</style>
      <Eyebrow label="layout" sub="how Sanctum opens" />
      <div className="prefs-radio" role="radiogroup" aria-label="Layout">
        {OPTIONS.map((o) => (
          <label key={o.value} className={`prefs-radio-opt${layout === o.value ? ' sel' : ''}`}>
            <input type="radio" name="layout-choice" value={o.value} checked={layout === o.value} onChange={() => onChoose(o.value)} />
            <span className="prefs-radio-text"><span className="prefs-radio-label">{o.label}</span></span>
          </label>
        ))}
      </div>
      {error && <p className="appearance-lead" role="alert">{error}</p>}
    </div>
  );
}
