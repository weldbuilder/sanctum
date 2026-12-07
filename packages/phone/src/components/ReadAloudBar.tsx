// The line above the message box while a message is read aloud: it says so, and has the stop. A failure is told here in one plain sentence.
// Written for Sanctum.
import React, { useSyncExternalStore } from 'react';
import { Square, X, Loader2, Volume2 } from 'lucide-react';
import { cn } from '../lib/utils';
import { readAloud } from '../lib/read-aloud-player';

export function ReadAloudBar({ colors }: { colors: { textMuted: string; textMain: string; panelBg: string; panelBorder: string } }) {
  const state = useSyncExternalStore(readAloud.subscribe, readAloud.get, readAloud.get);
  if (state.phase === 'idle') return null;
  const failed = state.phase === 'error';
  return (
    <div
      data-read-aloud=""
      role={failed ? 'alert' : 'status'}
      className={cn('mb-1 flex items-center gap-2 rounded-[var(--shape-control)] border px-3 py-1.5 text-xs', colors.panelBg, colors.panelBorder, colors.textMain)}
    >
      {state.phase === 'loading' ? <Loader2 size={14} className="shrink-0 animate-spin" aria-hidden="true" />
        : failed ? null
        : <Volume2 size={14} className="shrink-0" aria-hidden="true" />}
      <span className="min-w-0 flex-1">{failed ? state.error : state.phase === 'loading' ? 'Getting the voice ready' : 'Reading aloud'}</span>
      <button
        type="button"
        onClick={() => (failed ? readAloud.dismiss() : readAloud.stop())}
        className={cn('flex shrink-0 items-center gap-1 rounded-full p-1', colors.textMuted)}
        aria-label={failed ? 'Dismiss' : 'Stop reading aloud'}
      >
        {failed ? <X size={14} /> : <><Square size={11} fill="currentColor" /><span className="text-[11px] font-semibold">Stop</span></>}
      </button>
    </div>
  );
}
