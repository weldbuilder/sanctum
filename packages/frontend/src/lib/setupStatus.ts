/** The shape of GET /api/setup-status and the small pure reads the app makes of it (markers, notices, the identity line). */
export type SetupState = 'ready' | 'needs_setup' | 'degraded' | 'off';
export type SettingsTabId = 'you' | 'mind' | 'rhythm' | 'channels' | 'permissions' | 'look' | 'status';

export interface SetupItem {
  id: string;
  label: string;
  state: SetupState;
  hint: string;
  settings_tab: SettingsTabId | null;
  /** identity only: the first blanks still in the files. */
  blanks?: string[];
}

/** The identity line for Settings, You & them: the hint, and the first three blanks quoted. null when nothing is left to fill in. */
export function identityLine(items: SetupItem[] | null): { hint: string; quoted: string[] } | null {
  const it = items?.find((i) => i.id === 'identity');
  if (!it || it.state !== 'needs_setup') return null;
  return { hint: it.hint, quoted: (it.blanks ?? []).slice(0, 3).map((b) => `“${b}”`) };
}
