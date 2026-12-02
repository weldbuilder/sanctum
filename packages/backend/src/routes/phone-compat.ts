// The routes the phone layout (packages/phone, served at /p/) calls that the rooms app never needed. Single mode only (server.ts does not mount this in tenant mode).
//
// Each answer has the exact shape the phone's client reads (packages/phone/src). All of them need a session. Nothing here changes what the rooms app sees.
//   GET  /api/companions               the one companion, from the identity, with the owner
//   GET  /api/threads/:id/companions   the same list
//   GET  /api/threads/:id/is-treehouse { isTreehouse: false }
//   GET/PUT /api/app-settings          the phone's theme and settings blob (JSON in the config KV, capped, secrets and inline pictures left out)
//   GET/PUT /api/statuses              nothing yet
//   GET  /api/emojis, /api/emojis/packs, /api/stickers/packs-with-stickers   empty lists
import { Router, type Request, type Response } from 'express';
import { authMiddleware } from '../middleware/auth.js';
import { getConfig, setConfig } from '../services/db.js';
import { identityPayload } from './api.js';

/** The most the stored settings blob may be (after secrets are stripped). */
export const APP_SETTINGS_MAX_BYTES = 256 * 1024;
const APP_SETTINGS_KEY = 'phone.app_settings';

/** What makes a settings key's NAME a secret. Case, `_`, `-` and camelCase boundaries do not matter (`openaiKey`, `elevenlabs_key` and `x-api-key` are the same shape).
 *   - a word that is one wherever it stands in the name: password, passwd, pwd, passphrase, credential(s), bearer, authorization, secret(s), jwt, otp (`passwordHint`);
 *   - a name that starts with `token` (`tokenX`) or `webhook` (`webhookUrl`: the address is the secret), or that is a header about auth (`authHeader`);
 *   - a name whose LAST word is key, keys, token(s), pem, cookie(s) or auth: every vendor key (`groqKey`, `licenseKey`) goes, unless the name is on KEEP_NAMES.
 *  `tokensShown` and `keyboardHeight` are not secrets; the word has to be the name's first or last. Stricter than scripts/setup-inherit.mjs (`isSecretKeyName`), which it follows. */
const SECRET_ANYWHERE = new Set(['password', 'passwords', 'passwd', 'pwd', 'passphrase', 'credential', 'credentials', 'bearer', 'authorization', 'secret', 'secrets', 'jwt', 'otp']);
const SECRET_LAST = new Set(['token', 'tokens', 'pem', 'cookie', 'cookies', 'auth', 'key', 'keys']);
const SECRET_FIRST = new Set(['token', 'webhook']);
/** Names the phone's own settings may use although their last word is `key`. No setting uses one today; a name is added here only when a setting does. Exactly these names. */
export const KEEP_NAMES: ReadonlySet<string> = new Set(['fontKey']);

/** True when a settings key's NAME looks like a secret. */
export function isSecretName(name: string): boolean {
  const raw = String(name);
  if (KEEP_NAMES.has(raw)) return false;
  const snake = raw.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/-/g, '_').toLowerCase();
  const words = snake.split(/[_\s]+/).filter(Boolean);
  if (words.length === 0) return false;
  if (words.some((w) => SECRET_ANYWHERE.has(w))) return true;
  if (SECRET_FIRST.has(words[0])) return true;
  if (words.includes('header') && words.some((w) => w === 'auth' || w === 'token' || w === 'key')) return true;
  return SECRET_LAST.has(words[words.length - 1]);
}

/** Inline pictures (data:image URLs) are not stored: the house keeps one small blob per install, and a wallpaper alone can be over its cap. The phone keeps them on
 *  the device that chose them. A list holding one is left out whole, and an object emptied by this goes too. */
const INLINE_PICTURE = /^data:image\//i;
/** The same keys the phone keeps on the device that chose them (packages/phone/src/lib/local-pictures.ts DEVICE_LOCAL_KEYS): never stored here, so a second device cannot clear them. */
const DEVICE_LOCAL = new Set(['wallpaper', 'lockScreenWallpaper', 'wallpapers', 'modeWallpapers', 'userAvatar', 'customEmojis']);
function holdsPicture(v: unknown): boolean {
  if (typeof v === 'string') return INLINE_PICTURE.test(v);
  if (Array.isArray(v)) return v.some(holdsPicture);
  if (v && typeof v === 'object') return Object.values(v as Record<string, unknown>).some(holdsPicture);
  return false;
}
export function leaveOutPictures(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(leaveOutPictures);
  if (!value || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (DEVICE_LOCAL.has(k)) continue;
    if (typeof v === 'string' && INLINE_PICTURE.test(v)) continue;
    if (Array.isArray(v) && v.some(holdsPicture)) continue;
    const kept = leaveOutPictures(v);
    if (kept && typeof kept === 'object' && !Array.isArray(kept) && Object.keys(kept).length === 0 && holdsPicture(v)) continue;
    out[k] = kept;
  }
  return out;
}

/** A stable slug for a companion from its name: lowercase letters and digits joined by one dash. A name with none is `companion`. */
export function companionSlug(name: string): string {
  const slug = String(name ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return slug || 'companion';
}

/** The owner as the phone reads it: { slug, name }. */
export function ownerOf(userName: string): { slug: string; name: string } {
  const name = String(userName ?? '').trim() || 'You';
  return { slug: companionSlug(name), name };
}

/** `value` with every key that looks like a secret removed, at every depth (arrays too). Not mutated. */
export function stripSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripSecrets);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) if (!isSecretName(k)) out[k] = stripSecrets(v);
    return out;
  }
  return value;
}

function companionList() {
  const id = identityPayload();
  const name = id.companion_name || 'Companion';
  return {
    companions: [{
      id: companionSlug(name),
      slug: companionSlug(name),
      display_name: name,
      avatar_url: id.avatar_url ?? null,
      color: null,
      emoji: null,
    }],
    owner: ownerOf(id.user_name),
    castLabels: {},
  };
}

export const phoneCompatRouter = Router();

phoneCompatRouter.get('/companions', authMiddleware, (_req: Request, res: Response) => {
  res.json(companionList());
});

phoneCompatRouter.get('/threads/:id/companions', authMiddleware, (_req: Request, res: Response) => {
  res.json({ companions: companionList().companions });
});

phoneCompatRouter.get('/threads/:id/is-treehouse', authMiddleware, (_req: Request, res: Response) => {
  res.json({ isTreehouse: false });
});

phoneCompatRouter.get('/app-settings', authMiddleware, (_req: Request, res: Response) => {
  let settings: unknown = null;
  try {
    const raw = getConfig(APP_SETTINGS_KEY);
    if (raw) settings = JSON.parse(raw);
  } catch { settings = null; }
  // Pictures stay on the device that chose them (they are left out of the blob), and the house does not promise to keep files a setting links to.
  res.json({ settings, keepsLinkedFiles: false });
});

phoneCompatRouter.put('/app-settings', authMiddleware, (req: Request, res: Response) => {
  const settings = (req.body as { settings?: unknown } | undefined)?.settings;
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    res.status(400).json({ error: 'settings must be an object' });
    return;
  }
  const clean = JSON.stringify(leaveOutPictures(stripSecrets(settings)));
  if (Buffer.byteLength(clean, 'utf8') > APP_SETTINGS_MAX_BYTES) {
    res.status(413).json({ error: 'settings too large' });
    return;
  }
  setConfig(APP_SETTINGS_KEY, clean);
  res.json({ ok: true });
});

phoneCompatRouter.get('/statuses', authMiddleware, (_req: Request, res: Response) => {
  res.json({ shared: null, companions: {}, owner: null });
});

phoneCompatRouter.put('/statuses/:who', authMiddleware, (_req: Request, res: Response) => {
  res.status(404).json({ error: 'not_found' });
});

// The phone's pickers read these; there is nothing to list yet, and an empty list hides the `:` and `::` palettes.
phoneCompatRouter.get('/emojis', authMiddleware, (_req: Request, res: Response) => { res.json([]); });
phoneCompatRouter.get('/emojis/packs', authMiddleware, (_req: Request, res: Response) => { res.json([]); });
phoneCompatRouter.get('/stickers/packs-with-stickers', authMiddleware, (_req: Request, res: Response) => { res.json([]); });
