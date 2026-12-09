// Copyright 2026 Aerie Systems. Licensed under the Apache License 2.0. Porting code from here? Keep this line, and credit Aerie in your NOTICE file for this and anything ported before.
// One way for a room to keep checking the house. A plain setInterval keeps asking every few seconds even with the
// phone face down in a pocket; this one rests while the page is hidden and asks once the moment it is shown again,
// then carries on. Rooms that poll (Notes, Status, MCP, Bingo, the Screening Room, the lock screen's notes and the
// Claude Code update card) all use it, so there is one place to change how the house polls.

/** Run `fn` every `ms` while the page is shown. Returns the stop, for an effect's cleanup. */
export function everyWhileShown(fn: () => void, ms: number): () => void {
  let timer: ReturnType<typeof setInterval> | null = null;
  const start = () => { if (timer === null) timer = setInterval(fn, ms); };
  const rest = () => { if (timer !== null) { clearInterval(timer); timer = null; } };
  const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';
  const onChange = () => { if (hidden()) rest(); else { fn(); start(); } };
  if (!hidden()) start();
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onChange);
  return () => {
    rest();
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onChange);
  };
}
