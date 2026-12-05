/**
 * The top of a Settings tab explains its dot: one line for each item the tab fixes that needs setup (ring) or is not working right now (filled
 * dot), with the item's own sentence. Nothing renders when the tab has nothing to say. The identity item has its own line on You & them.
 */
import React from 'react';
import { SetupDot } from '../SetupDot';
import type { SettingsTabId, SetupItem } from '@sanctum/shared';
import { tabItems } from '../../lib/setupStatus';
import { useSetupStatus } from '../../store/setupStatus';
import { useHidden } from '../../store/hidden';

export function TabSetupNotesView({ items }: { items: SetupItem[] }) {
  if (items.length === 0) return null;
  return (
    <ul className="tab-setup-notes" aria-label="What needs attention on this tab">
      {items.map((i) => (
        <li key={i.id} className="tab-setup-note" data-item={i.id}>
          <SetupDot state={i.state as 'needs_setup' | 'degraded'} />
          <span>{i.hint}</span>
        </li>
      ))}
      <style>{`
        .tab-setup-notes { list-style: none; margin: 0 0 1rem; padding: 0; display: flex; flex-direction: column; gap: 0.4rem; }
        .tab-setup-note { display: flex; align-items: baseline; gap: 0.55rem; font-size: 0.8125rem; line-height: 1.4; color: var(--status-warning-text); }
        .tab-setup-note .setup-dot { position: relative; top: 0.05rem; }
      `}</style>
    </ul>
  );
}

export function TabSetupNotes({ tab }: { tab: SettingsTabId }) {
  const status = useSetupStatus(s => s.items);
  const hidden = useHidden(s => s.ids);
  return <TabSetupNotesView items={tabItems(status, tab, hidden).filter((i) => i.id !== 'identity')} />;
}
