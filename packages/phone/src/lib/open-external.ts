// Copyright 2026 Aerie Systems. Licensed under the Apache License 2.0. Porting code from here? Keep this line, and credit Aerie in your NOTICE file for this and anything ported before.
// Modified for Sanctum, 2026: no native browser sheet.
// Opening a link that is not ours, in a new tab.
/** Only ever hand a real web address to a browser. */
export function isOpenableExternalUrl(url: string | null | undefined): boolean {
  if (typeof url !== 'string') return false;
  try {
    const parsed = new URL(url, typeof window === 'undefined' ? undefined : window.location.href);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export async function openExternal(url: string): Promise<void> {
  if (!isOpenableExternalUrl(url)) return;
  window.open(url, '_blank', 'noopener,noreferrer');
}
