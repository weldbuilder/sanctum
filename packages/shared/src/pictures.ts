// The "pictures stay on the device" rules for the phone layout's settings blob. The phone leaves these out of what it sends and the server (the trust boundary) leaves them out of
// what it stores, so both read this one copy.

const INLINE_PICTURE = /^data:image\//i;
const PICTURE_FIELDS = ['wallpaper', 'lockScreenWallpaper', 'wallpapers'];

/** Where in the settings blob (`{ theme, contacts, appSettings, extras }`) things stay on the device that chose them, in both directions, whatever is in them (a picture or a link to
 *  one): theme.{wallpaper, lockScreenWallpaper, wallpapers}, the same three inside theme.modeWallpapers.<mode> (its slideshowEnabled switch is not a picture and syncs), and
 *  appSettings.{userAvatar, customEmojis}. Never sent to the house, and a house copy that lacks them, or carries an empty list for them, never replaces the device's own. A second
 *  device that cleared its slideshow cannot clear this one's. For now they do not follow the person. Only at these places: the same name anywhere else is an ordinary setting. */
export function isDeviceLocalPath(path: string[]): boolean {
  const [a, b, , d] = path;
  if (a === 'theme' && path.length === 2) return PICTURE_FIELDS.includes(b);
  if (a === 'theme' && b === 'modeWallpapers' && path.length === 4) return PICTURE_FIELDS.includes(d);
  if (a === 'appSettings' && path.length === 2) return b === 'userAvatar' || b === 'customEmojis';
  return false;
}

const isPlain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isInlinePicture = (v: unknown): boolean => typeof v === 'string' && INLINE_PICTURE.test(v);

/** Whether a value is a picture, or a list or object with one anywhere inside. */
export function holdsPicture(v: unknown): boolean {
  if (isInlinePicture(v)) return true;
  if (Array.isArray(v)) return v.some(holdsPicture);
  if (isPlain(v)) return Object.values(v).some(holdsPicture);
  return false;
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
