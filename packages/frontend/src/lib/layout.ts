/** Which way into Sanctum the person chose: the painted rooms, or the phone layout at /p/ (`ui.layout` in the preferences). Pure helpers; the store and the Look control use them. */
import { cleanLayout, type UiLayout } from '@sanctum/shared';

export const PHONE_PATH = '/p/';
export const ROOMS_PATH = '/';

/** The layout a preferences answer names; anything else is the rooms. */
export function layoutFromPreferences(body: unknown): UiLayout {
  const ui = (body as { ui?: { layout?: unknown; layout_choice?: unknown } } | null)?.ui;
  if (ui?.layout_choice === false) return 'rooms'; // a tenant host has no phone layout, whatever its file says
  return cleanLayout(ui?.layout) ?? 'rooms';
}

/** Whether the server offers the choice at all: a tenant host says `layout_choice: false`. Nothing answered, nothing offered. */
export function layoutOfferedFromPreferences(body: unknown): boolean {
  const ui = (body as { ui?: { layout_choice?: unknown } } | null)?.ui;
  return body !== null && typeof body === 'object' && ui?.layout_choice !== false;
}

/** Whether the rooms app should send this load to the phone layout. Only when the SERVER has confirmed the choice is phone (never a browser hint),
 *  only on a load that began at `/` (a deep link such as /files is the person asking for that room), and never under a household prefix (the phone layout is single mode).
 *  The phone layout never redirects anywhere, so rooms to phone to rooms cannot loop. */
export function shouldGoToPhone(input: { layout: UiLayout; confirmed: boolean; enteredAtRoot: boolean; householdPrefix: string }): boolean {
  return input.confirmed && input.layout === 'phone' && input.enteredAtRoot && input.householdPrefix === '';
}

/** The choice is offered only in single mode: under a household prefix, or on a tenant host (the server says so), there is no phone layout. */
export const layoutChoiceOffered = (householdPrefix: string, serverOffers = true): boolean => householdPrefix === '' && serverOffers;

/** Where this page was entered. Read once when the page loads, so moving between rooms never counts as "a load at /". */
export const ENTERED_AT_ROOT = typeof location === 'undefined' ? false : location.pathname === '/';

/** The layout that counts for "where to go when this page loads": the first answer the server gave, and never a later one (a pick in Settings is not a load). */
export function decideAtLoad(first: UiLayout | null, answer: UiLayout): UiLayout {
  return first ?? answer;
}
