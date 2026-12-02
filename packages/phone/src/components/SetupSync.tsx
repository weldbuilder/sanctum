// Copyright 2026 Aerie Systems. Licensed under the Apache License 2.0. Porting code from here? Keep this line, and credit Aerie in your NOTICE file for this and anything ported before.
// Modified for Sanctum, 2026: the helpers only.
// Everything worth carrying that lives outside the theme/contacts/appSettings
// trio: reactions + bookmarks and the arcade's bests. All small JSON/scalar strings — safe to ride along in the
// server blob next to the wallpapers.
export const EXTRA_KEYS = [
  'aerie_metadata',
  'core_defense_best',
  'firewall_breach_best',
  'radar_ping_best',
  'radar_reaction_best',
  'signal_glide_high_score',
  'signal_landing_best',
];

export function collectLocalExtras(): Record<string, string> {
  const extras: Record<string, string> = {};
  for (const key of EXTRA_KEYS) {
    const value = localStorage.getItem(key);
    if (value !== null) extras[key] = value;
  }
  return extras;
}

export function applyLocalExtras(extras: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(extras)) {
    if (!EXTRA_KEYS.includes(key) || typeof value !== 'string') continue;
    try {
      localStorage.setItem(key, value);
    } catch {
      // quota — skip this key, the big data lives in localforage anyway
    }
  }
}
