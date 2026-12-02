/** Which way into Sanctum the person chose: the painted rooms, or the phone layout at /p/ (`ui.layout` in the preferences). Pure helpers; the store and the Look control use them. */
import { cleanLayout, type UiLayout } from '@sanctum/shared';

export const PHONE_PATH = '/p/';
export const ROOMS_PATH = '/';

/** The layout a preferences answer names; anything else is the rooms. */
export function layoutFromPreferences(body: unknown): UiLayout {
  const raw = (body as { ui?: { layout?: unknown } } | null)?.ui?.layout;
  return cleanLayout(raw) ?? 'rooms';
}

/** Whether the rooms app should send this load to the phone layout. Only when the SERVER has confirmed the choice is phone (never a browser hint),
 *  only on a load that began at `/` (a deep link such as /files is the person asking for that room), and never under a household prefix (the phone layout is single mode).
 *  The phone layout never redirects anywhere, so rooms to phone to rooms cannot loop. */
export function shouldGoToPhone(input: { layout: UiLayout; confirmed: boolean; enteredAtRoot: boolean; householdPrefix: string }): boolean {
  return input.confirmed && input.layout === 'phone' && input.enteredAtRoot && input.householdPrefix === '';
}

/** The choice is offered only in single mode: under a household prefix there is no phone layout. */
export const layoutChoiceOffered = (householdPrefix: string): boolean => householdPrefix === '';

/** Where this page was entered. Read once when the page loads, so moving between rooms never counts as "a load at /". */
export const ENTERED_AT_ROOT = typeof location === 'undefined' ? false : location.pathname === '/';
