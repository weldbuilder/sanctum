// The routes the phone layout (packages/phone, served at /p/) calls that the rooms app never needed. Single mode only (server.ts does not mount this in tenant mode).
//
// Each answer has the exact shape the phone's client reads (packages/phone/src). All of them need a session. Nothing here changes what the rooms app sees.
//   GET  /api/companions               the one companion, from the identity, with the owner
//   GET  /api/threads/:id/companions   the same list
//   GET  /api/threads/:id/is-treehouse { isTreehouse: false }
//   GET/PUT /api/app-settings          the phone's theme and settings blob (JSON in the config KV, capped, secrets stripped)
//   GET/PUT /api/statuses              nothing yet
//   GET  /api/emojis, /api/emojis/packs, /api/stickers/packs-with-stickers   empty lists
import { Router, type Request, type Response } from 'express';
import { authMiddleware } from '../middleware/auth.js';
import { getConfig, setConfig } from '../services/db.js';
import { identityPayload } from './api.js';

/** The most the stored settings blob may be (after secrets are stripped). */
export const APP_SETTINGS_MAX_BYTES = 256 * 1024;
const APP_SETTINGS_KEY = 'phone.app_settings';
/** A key whose name looks like a secret is never stored: giphyApiKey, elevenLabsApiKey, a token, a password, and so on, at any depth. */
export const SECRET_LIKE = /key|token|secret|password/i;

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
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) if (!SECRET_LIKE.test(k)) out[k] = stripSecrets(v);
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
  // Wallpapers stay inline in the blob: the house does not promise to keep files a setting links to.
  res.json({ settings, keepsLinkedFiles: false });
});

phoneCompatRouter.put('/app-settings', authMiddleware, (req: Request, res: Response) => {
  const settings = (req.body as { settings?: unknown } | undefined)?.settings;
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    res.status(400).json({ error: 'settings must be an object' });
    return;
  }
  const clean = JSON.stringify(stripSecrets(settings));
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
