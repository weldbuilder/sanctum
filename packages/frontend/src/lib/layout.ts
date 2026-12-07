/** Which way into Sanctum the person chose: the painted rooms, or the phone layout at /p/ (`ui.layout` in the preferences). Pure helpers; the store and the Look control use them. */
import { cleanLayout, type UiLayout } from '@sanctum/shared';

export const PHONE_PATH = '/p/';

/** The layout a preferences answer names; anything else is the rooms. */
export function layoutFromPreferences(body: unknown): UiLayout {
  return cleanLayout((body as { ui?: { layout?: unknown } } | null)?.ui?.layout) ?? 'rooms';
}

/** Whether the server offers the choice at all: a tenant host says `layout_choice: false`. Nothing answered, nothing offered. */
export function layoutOfferedFromPreferences(body: unknown): boolean {
  const ui = (body as { ui?: { layout_choice?: unknown } } | null)?.ui;
  return body !== null && typeof body === 'object' && ui?.layout_choice !== false;
}

/** Whether this load goes to the phone layout: only on the server's word (never a browser hint), only on a load that began at `/` (a deep link is asking for that room),
 *  and never under a household prefix. The phone layout never redirects, so there is no loop. */
export function shouldGoToPhone(input: { layout: UiLayout; confirmed: boolean; enteredAtRoot: boolean; householdPrefix: string; currentPath: string }): boolean {
  return input.confirmed && input.layout === 'phone' && input.enteredAtRoot && input.householdPrefix === '' && LANDING_PATHS.includes(input.currentPath);
}

/** Where a load that began at `/` stands before the person has gone anywhere: `/` itself, and `/home` that it opens on. Once they click into another room a slow answer moves nobody. */
export const LANDING_PATHS: readonly string[] = ['/', '/home'];

/** The choice is offered only in single mode: under a household prefix, or on a tenant host (the server says so), there is no phone layout. */
export const layoutChoiceOffered = (householdPrefix: string, serverOffers = true): boolean => householdPrefix === '' && serverOffers;

/** Where this page was entered. Read once when the page loads, so moving between rooms never counts as "a load at /". */
export const ENTERED_AT_ROOT = typeof location === 'undefined' ? false : location.pathname === '/';

/** What this page load goes by: only the load's own first read decides (an answer, or a failure, which leaves the rooms), so a later read never moves anyone from a room they are using. */
export function atLoadAfter(previous: UiLayout | null, isFirstRead: boolean, answer: UiLayout | null): UiLayout | null {
  if (previous !== null) return previous;
  return isFirstRead ? (answer ?? 'rooms') : null;
}
