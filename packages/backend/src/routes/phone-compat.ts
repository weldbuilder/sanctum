// The routes the phone layout (packages/phone, served at /p/) calls that the rooms app never needed. Single mode only (server.ts does not mount this in tenant mode).
//
// Each answer has the exact shape the phone's client reads (packages/phone/src). All of them need a session. Nothing here changes what the rooms app sees.
//   GET  /api/companions               the one companion, from the identity, with the owner
//   GET  /api/threads/:id/companions   the same list
//   GET  /api/threads/:id/is-treehouse { isTreehouse: false }
//   GET/PUT /api/app-settings          the phone's theme and settings blob (JSON in the config KV, capped, secrets and inline pictures left out)
//   GET  /api/statuses                 nothing yet
//   GET  /api/emojis, /api/emojis/packs, /api/stickers/packs-with-stickers   empty lists
import { Router, type Request, type Response } from 'express';
import { authMiddleware } from '../middleware/auth.js';
import { getConfig, setConfig } from '../services/db.js';
import { identityPayload } from './api.js';
import { leaveOutInlinePictures } from '@sanctum/shared';

/** The most the stored settings blob may be (after secrets are stripped). */
export const APP_SETTINGS_MAX_BYTES = 256 * 1024;
const APP_SETTINGS_KEY = 'phone.app_settings';

/** What makes a SETTING NAME a secret. The name is read in any spelling: it is also written flat (lowercase, no `_`, `-` or spaces) so `apikey`, `OPENAIKEY` and `openAIKey` are one shape.
 *   - ends in key, keys, token(s), secret(s), password(s), passwd, cookie(s), pem or auth (`groqKey`, `licenseKey`, `accesstoken`, `sessionCookie`);
 *   - starts with `token` (`tokenX`), or is `otp`;
 *   - contains secret, password, credential, bearer, authorization, passphrase, webhook (the address is the secret: `discordWebhook`), jwt, apikey or privatekey;
 *   - is a header about auth (`authHeader`);
 *   - has pwd, passwd or otp as one of its words.
 *  Strict on purpose: it is applied to setting names only (see stripSecrets), and the phone's real names are listed in the test that fails if a new setting is caught by mistake.
 *  Not scripts/setup-inherit.mjs `isSecretKeyName` (that one is last-word only); this is wider. */
const SECRET_WORDS = new Set(['pwd', 'passwd', 'otp']);
const SECRET_ENDS = ['key', 'keys', 'token', 'tokens', 'secret', 'secrets', 'password', 'passwords', 'passwd', 'cookie', 'cookies', 'pem', 'auth'];
const SECRET_INSIDE = ['secret', 'password', 'credential', 'bearer', 'authorization', 'passphrase', 'webhook', 'jwt', 'apikey', 'privatekey'];

/** True when a settings key's NAME looks like a secret. */
export function isSecretName(name: string): boolean {
  const raw = String(name);
  const flat = raw.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!flat) return false;
  const words = raw.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (words.some((w) => SECRET_WORDS.has(w))) return true;
  if (SECRET_ENDS.some((s) => flat.endsWith(s))) return true;
  if (flat.startsWith('token')) return true;
  if (SECRET_INSIDE.some((s) => flat.includes(s))) return true;
  return flat.includes('header') && (flat.includes('auth') || flat.includes('token') || flat.includes('key'));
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

/** Maps whose keys are what a person typed, not a setting name: `contacts` is keyed by a contact's slug (a companion's name, or the owner's), and so is the stale copy the app settings
 *  carry (`appSettings.contacts`, types.ts AppSettings). Their keys are never judged by isSecretName (a contact called "Sam Key" or "Cookie" must reach the house); their VALUES are walked
 *  as usual, so a secret field inside a contact is still removed. In the settings types these are the only maps keyed by user text: the others are keyed by a fixed list (a theme mode,
 *  a lock piece, a widget), or are theme colour tokens. */
const USER_KEYED = new Set(['contacts', 'appSettings.contacts']);

/** `value` with every setting whose NAME looks like a secret removed, at every depth (arrays too), except that the keys of a user-keyed map are people, not names. Not mutated. */
export function stripSecrets(value: unknown, path: string[] = []): unknown {
  if (Array.isArray(value)) return value.map((x) => stripSecrets(x, path));
  if (value && typeof value === 'object') {
    const peopleKeys = USER_KEYED.has(path.join('.'));
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) if (peopleKeys || !isSecretName(k)) out[k] = stripSecrets(v, [...path, k]);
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
  // Pictures stay on the device that chose them: the blob is capped, and one wallpaper alone can be over it.
  const clean = JSON.stringify(leaveOutInlinePictures(stripSecrets(settings)));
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

// The phone's pickers read these; there is nothing to list yet, and an empty list hides the `:` and `::` palettes.
phoneCompatRouter.get('/emojis', authMiddleware, (_req: Request, res: Response) => { res.json([]); });
phoneCompatRouter.get('/emojis/packs', authMiddleware, (_req: Request, res: Response) => { res.json([]); });
phoneCompatRouter.get('/stickers/packs-with-stickers', authMiddleware, (_req: Request, res: Response) => { res.json([]); });
