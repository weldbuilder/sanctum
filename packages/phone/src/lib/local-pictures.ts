// Pictures a person picks here (wallpapers, avatars) are written into the settings as text (data: URLs). They can be hundreds of kilobytes, and the house
// keeps one small settings blob per install (capped), so one wallpaper used to stop every later change from reaching it. These two helpers keep the pictures
// on the device that chose them: they are left out of what is sent, and put back when the house's copy is read, so this phone still shows them.

const PICTURE_FIELDS = ['wallpaper', 'lockScreenWallpaper', 'wallpapers'];

/** Where in the settings blob (`{ theme, contacts, appSettings, extras }`) things stay on the device that chose them, in both directions, whatever is in them (a picture or a link to
 *  one): theme.{wallpaper, lockScreenWallpaper, wallpapers}, the same three inside theme.modeWallpapers.<mode> (its slideshowEnabled switch is not a picture and syncs), and
 *  appSettings.{userAvatar, customEmojis}. Never sent to the house, and a house copy that lacks them, or carries an empty list for them, never replaces the device's own. A second
 *  device that cleared its slideshow cannot clear this one's. For now they do not follow the person. Only at these places: the same name anywhere else is an ordinary setting.
 *  (The server drops the same places: packages/backend/src/routes/phone-compat.ts.) */
export function isDeviceLocalPath(path: string[]): boolean {
  const [a, b, , d] = path;
  if (a === 'theme' && path.length === 2) return PICTURE_FIELDS.includes(b);
  if (a === 'theme' && b === 'modeWallpapers' && path.length === 4) return PICTURE_FIELDS.includes(d);
  if (a === 'appSettings' && path.length === 2) return b === 'userAvatar' || b === 'customEmojis';
  return false;
}

const INLINE_PICTURE = /^data:image\//i;

const isPlain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isInlinePicture = (v: unknown): boolean => typeof v === 'string' && INLINE_PICTURE.test(v);

/** Whether a value is a picture, or a list or object with one anywhere inside. */
function holdsPicture(v: unknown): boolean {
  if (isInlinePicture(v)) return true;
  if (Array.isArray(v)) return v.some(holdsPicture);
  if (isPlain(v)) return Object.values(v).some(holdsPicture);
  return false;
}

/** Whether a value, sitting at `path`, has a device-local place inside it. */
function holdsDeviceLocal(v: unknown, path: string[]): boolean {
  if (!isPlain(v)) return false;
  return Object.entries(v).some(([k, x]) => isDeviceLocalPath([...path, k]) || holdsDeviceLocal(x, [...path, k]));
}

/** `value` without its inline pictures, to send to the house. A list that holds a picture is left out whole (half a list would read as the whole list), and an object that
 *  only had pictures in it goes too. Links to stored files are not pictures here and go as they are. Not mutated. */
export function leaveOutInlinePictures<T>(value: T, path: string[] = []): T {
  if (Array.isArray(value)) return value.map((x) => leaveOutInlinePictures(x, path)) as unknown as T;
  if (!isPlain(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    const here = [...path, k];
    if (isDeviceLocalPath(here)) continue;
    if (isInlinePicture(v)) continue;
    if (Array.isArray(v) && v.some(holdsPicture)) continue;
    if (isPlain(v)) {
      const kept = leaveOutInlinePictures(v, here);
      if (Object.keys(kept).length === 0 && Object.keys(v).length > 0) continue;
      out[k] = kept;
      continue;
    }
    out[k] = Array.isArray(v) ? leaveOutInlinePictures(v, here) : v;
  }
  return out as T;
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
