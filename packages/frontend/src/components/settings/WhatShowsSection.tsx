/**
 * Settings, Look, "What shows": every room and Files feature the person may hide, one switch each, all on by default. Hiding is the person's
 * choice and reversible: it is stored with the other preferences (`ui.hidden`, per companion), so it follows them across devices.
 * Home and Settings are not here: they always show.
 */
import React, { useState } from 'react';
import { HIDEABLE_ITEMS } from '@sanctum/shared';
import { Eyebrow, Group, ToggleRow } from './primitives';
import { useHidden } from '../../store/hidden';
import { withShown } from '../../lib/hidden';
import { BASE } from '../../lib/base';
import { announcePrefsSaved } from '../../lib/prefsEvents';

export function WhatShowsSection() {
  const hidden = useHidden(s => s.ids);
  const [error, setError] = useState<string | null>(null);

  const choose = async (id: string, shown: boolean) => {
    const before = useHidden.getState().ids;
    const next = withShown(before, id, shown);
    useHidden.getState().set(next);
    setError(null);
    try {
      const res = await fetch(`${BASE}/api/preferences`, { method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ui: { hidden: next } }) });
      if (!res.ok) throw new Error(String(res.status));
      announcePrefsSaved();
    } catch {
      useHidden.getState().set(before);
      setError('That did not save. Nothing changed.');
    }
  };

  const rooms = HIDEABLE_ITEMS.filter(i => i.kind === 'room');
  const inFiles = HIDEABLE_ITEMS.filter(i => i.kind === 'feature');
  const row = (i: (typeof HIDEABLE_ITEMS)[number]) => (
    <ToggleRow key={i.id} label={i.label} hint={i.hint} checked={!hidden.includes(i.id)} onChange={v => void choose(i.id, v)} />
  );

  return (
    <div className="what-shows" data-testid="what-shows">
      <Eyebrow label="what shows" sub="switch off what you do not use" />
      <Group>
        <p className="appearance-lead">Everything shows until you switch it off. Home and Settings always show. Switch a room back on here whenever you like.</p>
      </Group>
      <Group>{rooms.map(row)}</Group>
      <Eyebrow label="inside files" />
      <Group>{inFiles.map(row)}</Group>
      {error && <p className="appearance-lead" role="alert">{error}</p>}
    </div>
  );
}
