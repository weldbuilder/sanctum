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

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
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
    await put('/app-settings', { settings: { theme: { id: 'nord', wallpapers: [], modeWallpapers: { dark: { wallpapers: ['/api/files/b'], slideshowEnabled: true } }, wallpaper: '/api/files/a' }, appSettings: { customEmojis: [], userAvatar: '/api/files/me', osName: 'Mine' } } });
    const stored = ((await (await fetch(`${base}/app-settings`)).json()) as any).settings;
    expect(stored).toEqual({ theme: { id: 'nord', modeWallpapers: { dark: { slideshowEnabled: true } } }, appSettings: { osName: 'Mine' } }); // the per-mode slideshow switch is not a picture and syncs
  });
  it('the device-local names are only dropped where the settings keep them: the same name elsewhere is an ordinary setting', async () => {
    await put('/app-settings', { settings: { theme: { id: 'nord' }, appSettings: { nested: { wallpaper: 'preset-1', userAvatar: 'x' }, wallpapers: ['keep'] }, contacts: { echo: { name: 'Echo', userAvatar: 'kept' } } } });
    const stored = ((await (await fetch(`${base}/app-settings`)).json()) as any).settings;
    expect(stored.appSettings).toEqual({ nested: { wallpaper: 'preset-1', userAvatar: 'x' }, wallpapers: ['keep'] });
    expect(stored.contacts.echo.userAvatar).toBe('kept');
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
  it('strips names that are secrets, in any spelling (camelCase, snake, dashed, one word, capitals)', () => {
    for (const n of ['giphyApiKey', 'elevenLabsApiKey', 'api_key', 'apikey', 'APIKEY', 'ApiKey', 'privateKey', 'privatekey', 'PRIVATEKEY', 'secretkey', 'secretKey', 'accesskey', 'accessKey', 'accesstoken', 'accessToken', 'ACCESSTOKEN',
      'OPENAIKEY', 'openAIKey', 'OpenAIKey', 'openaiKey', 'anthropicKey', 'groqKey', 'elevenlabs_key', 'licenseKey', 'x-api-key', 'ssh_keys', 'key', 'Key',
      'Authorization', 'authorization', 'AUTHORIZATION', 'Passwd', 'passwd', 'password', 'passwordHint', 'credential', 'credentials', 'bearer', 'Bearer',
      'sessionCookie', 'SESSIONCOOKIE', 'session_cookie', 'authToken', 'token', 'tokenX', 'token_x', 'TOKENX', 'clientSecret', 'CLIENTSECRET', 'auth', 'pwd', 'passphrase', 'otp', 'jwt', 'JWT',
      'authHeader', 'auth_header', 'AUTHHEADER', 'webhook', 'webhookUrl', 'WEBHOOKURL', 'webhook_secret', 'discordWebhook', 'slackWebhookUrl']) {
      expect(isSecretName(n), n).toBe(true);
    }
  });
  it('keeps the names the phone really stores, and names that only share a few letters', () => {
    for (const n of ['wallpaper', 'osName', 'fontTitle', 'fontBody', 'userAvatar', 'userAvatarColor', 'quickReactions', 'slideshowEnabled', 'headerHeight', 'headers', 'hooks', 'author', 'oauthless', 'cookieBanner', 'authored', 'passage']) {
      expect(isSecretName(n), n).toBe(false);
    }
  });
});

describe('what the rule is applied to', () => {
  it('only setting names: the keys of contacts are people, and none of them is judged by its name', () => {
    const contacts = Object.fromEntries(['echo', 'jordan-key', 'master-key', 'cookie', 'otp', 'token', 'key', 'secret', 'jwt', 'bearer', 'auth', 'pem'].map((slug) => [slug, { name: `Contact ${slug}`, bio: 'kept' }]));
    const out = stripSecrets({ theme: { id: 'nord' }, contacts, appSettings: { osName: 'Mine' } }) as any;
    expect(Object.keys(out.contacts).sort()).toEqual(Object.keys(contacts).sort());
    for (const c of Object.values(out.contacts) as any[]) expect(c.bio).toBe('kept');
  });
  it('a secret FIELD inside a contact is still stripped, and the contact stays', () => {
    const out = stripSecrets({ contacts: { 'jordan-key': { name: 'Jordan', apiKey: 'leak', nested: { sessionCookie: 'leak2', ok: 1 } } } }) as any;
    expect(out).toEqual({ contacts: { 'jordan-key': { name: 'Jordan', nested: { ok: 1 } } } });
  });
  it('through the real PUT and GET, two contacts with names that look like secrets come back whole', async () => {
    const settings = { theme: { id: 'nord' }, contacts: { 'jordan-key': { name: 'Jordan Key', bio: 'owner', apiKey: 'leak' }, cookie: { name: 'Cookie', voiceId: 'v1' }, echo: { name: 'Echo' } } };
    expect((await put('/app-settings', { settings })).status).toBe(200);
    const back = ((await (await fetch(`${base}/app-settings`)).json()) as any).settings;
    expect(back.contacts).toEqual({ 'jordan-key': { name: 'Jordan Key', bio: 'owner' }, cookie: { name: 'Cookie', voiceId: 'v1' }, echo: { name: 'Echo' } });
    expect(JSON.stringify(back)).not.toContain('leak');
  });
});

describe('the names the phone really stores', () => {
  // The names come from the phone's own types: AppTheme, AppSettings and ContactProfile in types.ts, the theme colour tokens, and the localStorage keys it syncs.
  // The rule is strict, so this fails when a NEW setting is given a name that looks like a secret: rename it, or put it on KEEP_NAMES with a reason.
  const phoneSrc = fileURLToPath(new URL('../../../phone/src/', import.meta.url));
  const members = (file: string, ifaces: string[]): string[] => {
    const text = readFileSync(join(phoneSrc, file), 'utf8');
    const out: string[] = [];
    for (const name of ifaces) {
      const m = new RegExp(`export interface ${name}\\b[^{]*\\{`).exec(text);
      if (!m) throw new Error(`no interface ${name} in ${file}`);
      let depth = 1, i = m.index + m[0].length, start = i;
      for (; i < text.length && depth > 0; i++) { if (text[i] === '{') depth++; else if (text[i] === '}') depth--; }
      for (const line of text.slice(start, i).split('\n')) { const mm = /^ {2}([A-Za-z_][A-Za-z0-9_]*)\??:/.exec(line); if (mm) out.push(mm[1]); }
    }
    return out;
  };
  it('are found, and none is stripped but the two secret fields that are only types', () => {
    const names = [...members('types.ts', ['AppTheme', 'AppSettings', 'ContactProfile'])];
    const extras = /EXTRA_KEYS = \[([^\]]*)\]/.exec(readFileSync(join(phoneSrc, 'components/SetupSync.tsx'), 'utf8'))?.[1].match(/'([^']+)'/g)?.map((s) => s.slice(1, -1)) ?? [];
    names.push(...extras);
    expect(names.length).toBeGreaterThan(100);
    expect(names).toContain('wallpaper');
    expect(names.filter((n) => isSecretName(n) && !KEEP_NAMES.has(n)).sort()).toEqual(['elevenLabsApiKey', 'giphyApiKey']);
  });
  it('the keep-list holds only names that are real settings', () => {
    const names = new Set(members('types.ts', ['AppTheme', 'AppSettings', 'ContactProfile']));
    for (const k of KEEP_NAMES) expect(names.has(k), k).toBe(true);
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
