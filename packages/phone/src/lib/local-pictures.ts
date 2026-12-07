// Pictures a person picks here (wallpapers, avatars) are written into the settings as text (data: URLs). They can be hundreds of kilobytes, and the house
// keeps one small settings blob per install (capped), so one wallpaper used to stop every later change from reaching it. The pictures stay on the device that chose them:
// they are left out of what is sent (leaveOutInlinePictures in @sanctum/shared, which the server runs too), and this puts them back when the house's copy is read.

import { holdsPicture, isDeviceLocalPath } from '@sanctum/shared';

const isPlain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Whether a value, sitting at `path`, has a device-local place inside it. */
function holdsDeviceLocal(v: unknown, path: string[]): boolean {
  if (!isPlain(v)) return false;
  return Object.entries(v).some(([k, x]) => isDeviceLocalPath([...path, k]) || holdsDeviceLocal(x, [...path, k]));
}

/** The house's copy with this device's own pictures put back where the house has none. The house wins for everything else, and a picture it does hold is kept. The device-local places always keep the device's own value.
 *  `path` is where `fromHouse` sits in the blob (`['theme']`, `['appSettings']`, `['contacts']`). */
export function keepLocalPictures<T>(fromHouse: T, local: unknown, path: string[] = []): T {
  if (!isPlain(fromHouse) || !isPlain(local)) return fromHouse;
  const out: Record<string, unknown> = { ...fromHouse };
  for (const [k, lv] of Object.entries(local)) {
    const here = [...path, k];
    if (isDeviceLocalPath(here)) { out[k] = lv; continue; } // the device's own wins, even over an empty list
    const hv = out[k];
    if (isPlain(hv) && isPlain(lv)) out[k] = keepLocalPictures(hv, lv, here);
    else if (hv === undefined && (holdsPicture(lv) || holdsDeviceLocal(lv, here))) out[k] = lv;
  }
  return out as T;
}
