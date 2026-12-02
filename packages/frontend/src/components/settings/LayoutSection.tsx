/**
 * Settings, Look, "Layout": the way into Sanctum, rooms or phone. Kept as `ui.layout` in the preferences, so it follows the person across devices.
 * Choosing Phone saves and opens the phone layout at /p/. Not offered under a household prefix or on a tenant host (the server says so): the phone layout is for one companion.
 */
import React, { useState } from 'react';
import type { UiLayout } from '@sanctum/shared';
import { Eyebrow, Group, ToggleRow } from './primitives';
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

  return (
    <div className="layout-choice" data-testid="layout-choice">
      <Eyebrow label="layout" sub="how Sanctum opens" />
      <Group>
        <ToggleRow label="Rooms: the painted rooms" checked={layout === 'rooms'} onChange={() => void choose('rooms')} />
        <ToggleRow label="Phone: a lock screen, a home screen and apps" checked={layout === 'phone'} onChange={() => void choose('phone')} />
      </Group>
      {error && <p className="appearance-lead" role="alert">{error}</p>}
    </div>
  );
}
