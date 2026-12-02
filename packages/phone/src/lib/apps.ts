// Copyright 2026 Aerie Systems. Licensed under the Apache License 2.0. Porting code from here? Keep this line, and credit Aerie in your NOTICE file for this and anything ported before.
// Modified for Sanctum, 2026: smaller app registry.
// App registry — the single source of truth for the phone's launchable apps.
// Consumed by the home-screen dock and the app drawer.

import { useCallback } from 'react';
import type { LucideIcon } from 'lucide-react';
import { MessageSquare, Gamepad2, Settings } from 'lucide-react';
import type { OsScreen } from '../App';

export interface AppDef {
  id: string;
  name: string;
  icon: LucideIcon;
  category: 'Companion' | 'Tools' | 'Fun' | 'System';
  // 'screen' apps swap the OS into a full-screen view; 'modal' apps open an overlay.
  kind: 'screen' | 'modal';
  screen?: OsScreen;
  // Shown on the home-screen dock (the curated quick-access row).
  dock?: boolean;
}

export const APPS: AppDef[] = [
  { id: 'messages', name: 'Messages', icon: MessageSquare, category: 'Companion', kind: 'screen', screen: 'messages', dock: true },
  { id: 'settings', name: 'Settings', icon: Settings, category: 'System', kind: 'modal', dock: true },
  { id: 'games', name: 'Games', icon: Gamepad2, category: 'Fun', kind: 'screen', screen: 'games', dock: true },
];

/** The name an app shows under its icon. A house can rename an app it owns;
 *  the kit ships every app under its own name, so this is the name as written
 *  (the house's copy reads its renames here). */
export function useAppName(): (app: AppDef) => string {
  return useCallback((app: AppDef) => app.name, []);
}

export const DOCK_APPS = APPS.filter((a) => a.dock);

export const CATEGORY_ORDER: AppDef['category'][] = ['Companion', 'Tools', 'Fun', 'System'];

export function appsByCategory(): Array<{ category: AppDef['category']; apps: AppDef[] }> {
  return CATEGORY_ORDER.map((category) => ({
    category,
    apps: APPS.filter((a) => a.category === category),
  })).filter((g) => g.apps.length > 0);
}

// --- Custom drawer layout, persisted in localStorage. ----------------------
//
// The drawer is a sparse grid: each slot holds either an app id or null
// (an empty cell). Storage matches that shape — a positional array
// where indexes are grid slots and nulls are gaps. Lets the user place
// apps wherever they want (e.g. centering an odd row) instead of being
// forced into a left-to-right fill.

const LAYOUT_STORAGE_KEY = 'aerie_app_layout_v1';
const LEGACY_ORDER_STORAGE_KEY = 'aerie_app_order_v1';

export type AppSlot = string | null;

/** How many apps sit in a row of the drawer. Unset is four, the drawer as it
 *  always was. */
export type DrawerColumns = 4 | 5;
export function drawerColumnsOf(value: unknown): DrawerColumns {
  return value === 5 ? 5 : 4;
}

/** Each row size keeps its own arrangement, so moving apps about at five never
 *  scrambles the layout at four. Four keeps the key it always had. */
function layoutKey(columns: DrawerColumns): string {
  return columns === 4 ? LAYOUT_STORAGE_KEY : `${LAYOUT_STORAGE_KEY}_c${columns}`;
}

/** A row size opened for the first time starts from the other one's order with
 *  its gaps taken out: a gap placed to centre a row of four means nothing in a
 *  row of five. */
export function seedLayoutFrom(slots: AppSlot[]): AppSlot[] {
  return slots.filter((slot): slot is string => Boolean(slot));
}

const APP_ID_ALIASES: Record<string, string> = {};

export function migrateAppIds(ids: string[]): string[] {
  const canonicalPresent = new Set(ids.filter((id) => !APP_ID_ALIASES[id]));
  const seen = new Set<string>();
  const migrated: string[] = [];
  for (const id of ids) {
    const target = APP_ID_ALIASES[id] ?? id;
    if (APP_ID_ALIASES[id] && canonicalPresent.has(target)) continue;
    if (seen.has(target)) continue;
    seen.add(target);
    migrated.push(target);
  }
  return migrated;
}

function migrateLayoutSlots(slots: AppSlot[]): AppSlot[] {
  const canonicalPresent = new Set(slots.filter((id): id is string => Boolean(id) && !APP_ID_ALIASES[id as string]));
  const seen = new Set<string>();
  return slots.map((slot) => {
    if (!slot) return null;
    const target = APP_ID_ALIASES[slot] ?? slot;
    if (APP_ID_ALIASES[slot] && canonicalPresent.has(target)) return null;
    if (seen.has(target)) return null;
    seen.add(target);
    return target;
  });
}

/**
 * Drop the empty slots after the last app. Edit mode pads two whole empty rows
 * onto the end for room to shuffle, and every drop saved them, so each
 * rearrange left two more invisible rows under the apps and the drawer scrolled
 * into nothing. Gaps BETWEEN apps were placed on purpose and stay.
 */
export function trimTrailingEmpty<T>(slots: Array<T | null>): Array<T | null> {
  let end = slots.length;
  while (end > 0 && !slots[end - 1]) end--;
  return slots.slice(0, end);
}

export function loadAppLayout(columns: DrawerColumns = 4): AppSlot[] | null {
  try {
    const raw = localStorage.getItem(layoutKey(columns));
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.every((v) => v === null || typeof v === 'string')) {
        const migrated = trimTrailingEmpty(migrateLayoutSlots(parsed as AppSlot[]));
        if (JSON.stringify(migrated) !== JSON.stringify(parsed)) saveAppLayout(migrated, columns);
        return migrated;
      }
    }
    if (columns !== 4) {
      const four = loadAppLayout(4);
      return four ? seedLayoutFrom(four) : null;
    }
    // One-time migration from the older v1 ordered-list format. Empty
    // layout (no gaps), apps in saved order.
    const legacy = localStorage.getItem(LEGACY_ORDER_STORAGE_KEY);
    if (legacy) {
      const parsed = JSON.parse(legacy);
      if (Array.isArray(parsed) && parsed.every((v) => typeof v === 'string')) {
        return migrateLayoutSlots(parsed as AppSlot[]);
      }
    }
    return null;
  } catch {
    return null;
  }
}

export function saveAppLayout(slots: AppSlot[], columns: DrawerColumns = 4): void {
  try {
    localStorage.setItem(layoutKey(columns), JSON.stringify(slots));
  } catch {
    /* localStorage unavailable — ignore */
  }
}

// Resolve a sparse layout against the canonical APPS list. Slots that
// reference unknown ids become empty; apps not yet placed (e.g. newly
// added in a later build) are appended at the end so the user doesn't
// silently lose access. Returns an array of (AppDef | null) the drawer
// can render directly.
export function applyAppLayout(
  apps: AppDef[],
  layout: AppSlot[] | null,
): Array<AppDef | null> {
  if (!layout) return [...apps].sort((a, b) => a.name.localeCompare(b.name));
  const byId = new Map(apps.map((a) => [a.id, a]));
  const placed = new Set<string>();
  const resolved: Array<AppDef | null> = [];
  for (const slot of layout) {
    if (slot && byId.has(slot) && !placed.has(slot)) {
      resolved.push(byId.get(slot) || null);
      placed.add(slot);
    } else {
      resolved.push(null);
    }
  }
  // Insert unplaced apps alphabetically rather than appending at the end,
  // so new apps land where the user would expect them.
  const unplaced = apps.filter((a) => !placed.has(a.id)).sort((a, b) => a.name.localeCompare(b.name));
  for (const app of unplaced) {
    // Find the right alphabetical position among already-placed apps
    let insertIdx = resolved.length;
    for (let i = 0; i < resolved.length; i++) {
      const slot = resolved[i];
      if (slot && app.name.localeCompare(slot.name) < 0) {
        insertIdx = i;
        break;
      }
    }
    resolved.splice(insertIdx, 0, app);
  }
  return resolved;
}
