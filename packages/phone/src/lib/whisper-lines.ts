// Copyright 2026 Aerie Systems. Licensed under the Apache License 2.0. Porting code from here? Keep this line, and credit Aerie in your NOTICE file for this and anything ported before.
// Modified for Sanctum, 2026: unused code removed.
/** A "-# whisper" line (chat shows it as small muted text) becomes an h6; a marker just inside an opening * or _ keeps its italics. One marker is consumed, so "-# -# x" keeps one. */
export function whispersToHeadings(text: string): string {
  return (text ?? '').replace(/(^|\n)([*_]{1,3})?-# +(.*)/g, (_m, brk: string, em: string | undefined, t: string) => `${brk}###### ${em ?? ''}${t}`);
}
