// Pictures a person picks here (wallpapers, avatars) are written into the settings as text (data: URLs). They can be hundreds of kilobytes, and the house
// keeps one small settings blob per install (capped), so one wallpaper used to stop every later change from reaching it. These two helpers keep the pictures
// on the device that chose them: they are left out of what is sent, and put back when the house's copy is read, so this phone still shows them.

/** Kept on the device that chose them, in both directions, whatever is in them (a picture or a link to one): never sent to the house, and a house copy that lacks them, or
 *  carries an empty list for them, never replaces the device's own. A second device that cleared its slideshow cannot clear this one's. For now they do not follow the person. */
export const DEVICE_LOCAL_KEYS: ReadonlySet<string> = new Set(['wallpaper', 'lockScreenWallpaper', 'wallpapers', 'modeWallpapers', 'userAvatar', 'customEmojis']);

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

/** `value` without its inline pictures, to send to the house. A list that holds a picture is left out whole (half a list would read as the whole list), and an object that
 *  only had pictures in it goes too. Links to stored files are not pictures here and go as they are. Not mutated. */
export function leaveOutInlinePictures<T>(value: T): T {
  if (Array.isArray(value)) return value.map(leaveOutInlinePictures) as unknown as T;
  if (!isPlain(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (DEVICE_LOCAL_KEYS.has(k)) continue;
    if (isInlinePicture(v)) continue;
    if (Array.isArray(v) && v.some(holdsPicture)) continue;
    if (isPlain(v)) {
      const kept = leaveOutInlinePictures(v);
      if (Object.keys(kept).length === 0 && Object.keys(v).length > 0) continue;
      out[k] = kept;
      continue;
    }
    out[k] = Array.isArray(v) ? leaveOutInlinePictures(v) : v;
  }
  return out as T;
}

/** The house's copy with this device's own pictures put back where the house has none. The house wins for everything else, and a picture it does hold is kept. The device-local keys always keep the device's own value. */
export function keepLocalPictures<T>(fromHouse: T, local: unknown): T {
  if (!isPlain(fromHouse) || !isPlain(local)) return fromHouse;
  const out: Record<string, unknown> = { ...fromHouse };
  for (const [k, lv] of Object.entries(local)) {
    if (DEVICE_LOCAL_KEYS.has(k)) { out[k] = lv; continue; } // the device's own wins, even over an empty list
    if (!holdsPicture(lv)) continue;
    const hv = out[k];
    if (hv === undefined) out[k] = lv;
    else if (isPlain(hv) && isPlain(lv)) out[k] = keepLocalPictures(hv, lv);
  }
  return out as T;
}
