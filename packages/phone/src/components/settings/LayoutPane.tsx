import React, { useState } from 'react';
import { cn } from '../../lib/utils';
import { useRoomsLayout } from '../../lib/layout-switch';
import type { SettingsState } from './use-settings-state';

export function LayoutPane({ s }: { s: SettingsState }) {
  const { colors } = s;
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const go = async () => {
    setBusy(true);
    setFailed(false);
    const ok = await useRoomsLayout();
    if (!ok) { setBusy(false); setFailed(true); }
  };
  return (
    <section className={cn('space-y-4 p-4 rounded-2xl border', colors.panelBg, colors.panelBorder)}>
      <h3 className={cn('micro-label', colors.accentText)}>Layout</h3>
      <p className={cn('text-xs', colors.textMuted)}>
        You are using the Custom layout. The rooms layout is Sanctum's painted rooms. Your messages and settings are the same in both.
      </p>
      <button
        type="button"
        onClick={go}
        disabled={busy}
        className={cn('w-full rounded-[var(--shape-control)] border px-4 py-3 text-sm font-semibold transition-opacity', colors.panelBorder, colors.textMain, busy && 'opacity-60')}
      >
        {busy ? 'Switching…' : 'Use the rooms layout'}
      </button>
      {failed && <p className={cn('text-xs', colors.textMuted)}>Could not save the choice. Try again.</p>}
    </section>
  );
}
