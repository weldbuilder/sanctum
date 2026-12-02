// The phone layout's compatibility routes: real router, real in-memory database, the session check stubbed.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

const h = vi.hoisted(() => ({ authed: true, name: 'Echo', user: 'Sam' }));
vi.mock('../config.js', async () => {
  const actual = await vi.importActual<typeof import('../config.js')>('../config.js');
  const cfg = { get identity() { return { companion_name: h.name, user_name: h.user, timezone: 'UTC' }; }, agent: { cwd: '/tmp/phone-compat-none' }, integrations: {}, server: {} };
  return { ...actual, getSanctumConfig: () => cfg };
});
vi.mock('../middleware/auth.js', async () => {
  const actual = await vi.importActual<typeof import('../middleware/auth.js')>('../middleware/auth.js');
  return { ...actual, authMiddleware: (_req: unknown, res: any, next: () => void) => (h.authed ? next() : res.status(401).json({ error: 'unauthorized' })) };
});

import { phoneCompatRouter, companionSlug, ownerOf, stripSecrets, isSecretName, KEEP_NAMES, APP_SETTINGS_MAX_BYTES } from './phone-compat.js';
import { initDb } from '../services/db.js';

let server: Server;
let base = '';
const app = express();
app.use(express.json({ limit: '2mb' }));
app.use('/api', phoneCompatRouter);

beforeAll(async () => {
  await new Promise<void>((r) => { server = app.listen(0, '127.0.0.1', () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});
afterAll(async () => { await new Promise((r) => server.close(r)); });
beforeEach(() => { initDb(':memory:'); h.authed = true; h.name = 'Echo'; h.user = 'Sam'; });

const put = (path: string, body: unknown) => fetch(`${base}${path}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

describe('companionSlug and ownerOf', () => {
  it('make a stable lowercase slug, and never an empty one', () => {
    expect(companionSlug('Echo')).toBe('echo');
    expect(companionSlug('  Moon  Fox! ')).toBe('moon-fox');
    expect(companionSlug('Écho')).toBe('cho');
    expect(companionSlug('***')).toBe('companion');
    expect(companionSlug('')).toBe('companion');
    expect(companionSlug('Echo')).toBe(companionSlug('Echo'));
  });
  it('the owner is the user name, or You', () => {
    expect(ownerOf('Sam')).toEqual({ slug: 'sam', name: 'Sam' });
    expect(ownerOf('  ')).toEqual({ slug: 'you', name: 'You' });
  });
});

describe('GET /api/companions and the thread lists', () => {
  it('answers one companion built from the identity, the owner, and empty cast labels', async () => {
    const body = await (await fetch(`${base}/companions`)).json() as any;
    expect(body.companions).toHaveLength(1);
    expect(body.companions[0]).toMatchObject({ id: 'echo', slug: 'echo', display_name: 'Echo', color: null, emoji: null });
    expect('avatar_url' in body.companions[0]).toBe(true);
    expect(body.owner).toEqual({ slug: 'sam', name: 'Sam' });
    expect(body.castLabels).toEqual({});
  });
  it('the slug follows the name', async () => {
    h.name = 'Moon Fox';
    expect(((await (await fetch(`${base}/companions`)).json()) as any).companions[0].slug).toBe('moon-fox');
  });
  it('the thread routes give the same one-item list, and a thread is never the treehouse', async () => {
    const list = await (await fetch(`${base}/threads/any/companions`)).json() as any;
    expect(list.companions).toHaveLength(1);
    expect(list.companions[0].slug).toBe('echo');
    expect(await (await fetch(`${base}/threads/any/is-treehouse`)).json()).toEqual({ isTreehouse: false });
  });
  it('every route needs a session', async () => {
    h.authed = false;
    for (const p of ['/companions', '/threads/x/companions', '/threads/x/is-treehouse', '/app-settings', '/statuses', '/emojis', '/emojis/packs', '/stickers/packs-with-stickers']) {
      expect((await fetch(`${base}${p}`)).status, p).toBe(401);
    }
    expect((await put('/app-settings', { settings: {} })).status).toBe(401);
  });
});

describe('/api/app-settings', () => {
  it('is empty at first, in the shape the client reads', async () => {
    expect(await (await fetch(`${base}/app-settings`)).json()).toEqual({ settings: null, keepsLinkedFiles: false });
  });
  it('stores the blob and gives it back', async () => {
    const settings = { theme: { id: 'night', mode: 'dark' }, appSettings: { osName: 'Mine' } };
    expect((await put('/app-settings', { settings })).status).toBe(200);
    expect(((await (await fetch(`${base}/app-settings`)).json()) as any).settings).toEqual(settings);
  });
  it('strips anything that looks like a secret, at any depth, and never stores it', async () => {
    const settings = { appSettings: { giphyApiKey: 'g-123', elevenLabsApiKey: 'e-456', osName: 'Keep', deep: [{ authToken: 't', ok: 1 }] }, clientSecret: 's', passwordHint: 'p', theme: { id: 'x' } };
    await put('/app-settings', { settings });
    const raw = JSON.stringify(((await (await fetch(`${base}/app-settings`)).json()) as any).settings);
    for (const leak of ['g-123', 'e-456', 'giphyApiKey', 'elevenLabsApiKey', 'authToken', 'clientSecret', 'passwordHint']) expect(raw).not.toContain(leak);
    expect(JSON.parse(raw)).toEqual({ appSettings: { osName: 'Keep', deep: [{ ok: 1 }] }, theme: { id: 'x' } });
  });
  it('is capped: a blob over 256 KB is refused and the stored one stays', async () => {
    await put('/app-settings', { settings: { keep: 'me' } });
    const big = { wall: 'x'.repeat(APP_SETTINGS_MAX_BYTES + 10) };
    const r = await put('/app-settings', { settings: big });
    expect(r.status).toBe(413);
    expect(((await (await fetch(`${base}/app-settings`)).json()) as any).settings).toEqual({ keep: 'me' });
  });
  it('leaves inline pictures out of the stored copy, so a big wallpaper does not stop later changes reaching it', async () => {
    const wallpaper = `data:image/jpeg;base64,${'A'.repeat(444 * 1024)}`;
    // A client that still sends the picture is not refused: the picture stays on the device, the rest is stored.
    const first = await put('/app-settings', { settings: { theme: { id: 'tokyo-night', wallpaper, wallpapers: [wallpaper], modeWallpapers: { dark: { wallpaper } } }, contacts: { echo: { name: 'Echo', avatar: wallpaper } } } });
    expect(first.status).toBe(200);
    // Then a palette change reaches the house.
    expect((await put('/app-settings', { settings: { theme: { id: 'nord' } } })).status).toBe(200);
    const stored = ((await (await fetch(`${base}/app-settings`)).json()) as any).settings;
    expect(stored.theme.id).toBe('nord');
    const again = await put('/app-settings', { settings: { theme: { id: 'tokyo-night', wallpaper, lockScreenWallpaper: '/api/files/abc', wallpapers: [] }, contacts: { echo: { name: 'Echo', avatar: wallpaper } } } });
    expect(again.status).toBe(200);
    const kept = ((await (await fetch(`${base}/app-settings`)).json()) as any).settings;
    expect(JSON.stringify(kept)).not.toContain('data:image');
    expect(kept).toEqual({ theme: { id: 'tokyo-night' }, contacts: { echo: { name: 'Echo' } } });
  });
  it('keeps the wallpapers, custom emoji and own picture on the device: they are never stored, links and empty lists included', async () => {
    await put('/app-settings', { settings: { theme: { id: 'nord', wallpapers: [], modeWallpapers: { dark: {} }, wallpaper: '/api/files/a' }, appSettings: { customEmojis: [], userAvatar: '/api/files/me', osName: 'Mine' } } });
    const stored = ((await (await fetch(`${base}/app-settings`)).json()) as any).settings;
    expect(stored).toEqual({ theme: { id: 'nord' }, appSettings: { osName: 'Mine' } });
  });
  it('still refuses a blob that is over the cap without a picture in it', async () => {
    const r = await put('/app-settings', { settings: { notes: 'x'.repeat(APP_SETTINGS_MAX_BYTES) } });
    expect(r.status).toBe(413);
  });
  it('wants an object', async () => {
    for (const bad of [null, [], 'x', 3, undefined]) expect((await put('/app-settings', { settings: bad })).status).toBe(400);
    expect((await put('/app-settings', {})).status).toBe(400);
  });
});

describe('statuses and the empty lists', () => {
  it('statuses are empty, and setting one is a JSON 404', async () => {
    expect(await (await fetch(`${base}/statuses`)).json()).toEqual({ shared: null, companions: {}, owner: null });
    const r = await put('/statuses/echo', { text: 'hi', icon: null });
    expect(r.status).toBe(404);
    expect(await r.json()).toEqual({ error: 'not_found' });
  });
  it('the emoji and sticker lists are empty arrays', async () => {
    for (const p of ['/emojis', '/emojis/packs', '/stickers/packs-with-stickers']) expect(await (await fetch(`${base}${p}`)).json()).toEqual([]);
  });
});

describe('isSecretName: what is never stored', () => {
  it('strips names that are secrets', () => {
    for (const n of ['giphyApiKey', 'elevenLabsApiKey', 'api_key', 'privateKey', 'key', 'Authorization', 'authorization', 'Passwd', 'passwd', 'password', 'passwordHint', 'credential', 'credentials', 'bearer', 'Bearer', 'sessionCookie', 'session_cookie', 'authToken', 'token', 'clientSecret', 'auth', 'pwd', 'passphrase', 'secretKey', 'accessKey', 'openaiKey', 'anthropicKey', 'groqKey', 'elevenlabs_key', 'licenseKey', 'x-api-key', 'ssh_keys', 'authHeader', 'auth_header', 'jwt', 'JWT', 'webhookUrl', 'webhook_secret', 'webhook', 'tokenX', 'token_x', 'otp']) {
      expect(isSecretName(n), n).toBe(true);
    }
  });
  it('keeps names that only look like one', () => {
    for (const n of ['keyboardHeight', 'hotkeys', 'monkey', 'mikey', 'tokensShown', 'keys-shown', 'headerHeight', 'headers', 'hooks', 'webhooked', 'author', 'oauthless', 'cookieBanner', 'authored', 'wallpaper', 'osName']) {
      expect(isSecretName(n), n).toBe(false);
    }
  });
  it('a name on the keep-list is kept even though its last word is key', () => {
    expect(KEEP_NAMES.has('fontKey')).toBe(true);
    expect(isSecretName('fontKey')).toBe(false);
    expect(isSecretName('titleFontKey')).toBe(true); // only the listed names, exactly
  });
  it('keeps settings that carry such names, at any depth, and strips the real ones', () => {
    const settings = { appSettings: { keyboardHeight: 300, fontKey: 'lora', hotkeys: { send: 'Enter' } }, contacts: { mikey: { name: 'Mikey' }, 'key-master': { name: 'K' }, 'master-key': { name: 'M' } }, headers: { Authorization: 'x', bearer: 'y' }, sessionCookie: 'z', credential: 'c', Passwd: 'p' };
    expect(stripSecrets(settings)).toEqual({ appSettings: { keyboardHeight: 300, fontKey: 'lora', hotkeys: { send: 'Enter' } }, contacts: { mikey: { name: 'Mikey' }, 'key-master': { name: 'K' } }, headers: {} });
  });
});

describe('stripSecrets', () => {
  it('does not change its input, and keeps arrays and scalars', () => {
    const input = { a: [1, { tokenX: 2, b: 3 }], key: 1, n: null };
    const out = stripSecrets(input);
    expect(out).toEqual({ a: [1, { b: 3 }], n: null });
    expect(input.key).toBe(1);
  });
});
