// /p/: the phone build served static, the app for any other path, one line without a build. Tenant mode: each companion's page and manifest are its own.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { phoneMount, PHONE_NOT_BUILT_LINE, type PhoneIdentity } from './phone-mount.js';

const root = mkdtempSync(join(tmpdir(), 'phone-mount-'));
const build = join(root, 'build');
const servers: Server[] = [];
const listen = (app: express.Express): Promise<string> => new Promise((ok) => {
  const s = app.listen(0, '127.0.0.1', () => { servers.push(s); ok(`http://127.0.0.1:${(s.address() as AddressInfo).port}`); });
});

let base = '';
let tenantBase = '';
let unbuiltBase = '';
beforeAll(async () => {
  mkdirSync(join(build, 'assets'), { recursive: true });
  mkdirSync(join(build, 'fonts'), { recursive: true });
  writeFileSync(join(build, 'index.html'), '<!doctype html><meta name="apple-mobile-web-app-title" content="Sanctum" /><link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" /><link rel="manifest" href="/p/manifest.webmanifest" /><title>phone app</title>');
  writeFileSync(join(build, 'assets', 'app.js'), 'console.log(1)');
  writeFileSync(join(build, 'fonts', 'a.woff2'), 'font');
  const rooms = (mount: express.Router) => { const app = express(); app.use('/p', mount); app.get('*', (_q, r) => r.send('ROOMS')); return app; };
  base = await listen(rooms(phoneMount({ buildPaths: [join(root, 'nope'), build], identity: undefined })));
  // The server's identity callback reads req.tenant; here a header stands in for the companion the request named.
  const who: Record<string, PhoneIdentity> = { echo: { prefix: '/c/echo', name: 'Echo', icon: '/c/echo/api/identity/avatar' }, sam: { prefix: '/c/sam', name: 'Sam <3', icon: null } };
  tenantBase = await listen(rooms(phoneMount({ buildPaths: [build], identity: (req) => who[String(req.headers['x-companion'])] ?? null })));
  unbuiltBase = await listen(rooms(phoneMount({ buildPaths: [join(root, 'nope')], identity: undefined })));
});
afterAll(async () => { await Promise.all(servers.map((s) => new Promise((r) => s.close(r)))); rmSync(root, { recursive: true, force: true }); });

describe('/p/ in single mode', () => {
  it('serves the build files as they are', async () => {
    const js = await fetch(`${base}/p/assets/app.js`);
    expect(js.status).toBe(200);
    expect(await js.text()).toBe('console.log(1)');
    expect((await fetch(`${base}/p/fonts/a.woff2`)).status).toBe(200);
  });
  it('answers its index.html at /p/, at /p and for any path that is a route of the app, not the rooms app', async () => {
    for (const p of ['/p/', '/p', '/p/messages', '/p/deep/link']) {
      const r = await fetch(`${base}${p}`);
      expect(r.status, p).toBe(200);
      expect(await r.text(), p).toContain('phone app');
    }
  });
  it('a missing file is a 404, never the app or the rooms page', async () => {
    const r = await fetch(`${base}/p/assets/missing.js`);
    expect(r.status).toBe(404);
    expect(await r.text()).not.toContain('phone app');
  });
  it('only reads: a POST under /p/ is a 404', async () => {
    expect((await fetch(`${base}/p/anything`, { method: 'POST' })).status).toBe(404);
  });
  it('leaves the rooms app alone: anything outside /p/ still reaches it', async () => {
    expect(await (await fetch(`${base}/chat`)).text()).toBe('ROOMS');
    expect(await (await fetch(`${base}/pets`)).text()).toBe('ROOMS');
  });
});

describe('/p/ for each companion (tenant mode)', () => {
  const as = (c: string) => ({ headers: { 'x-companion': c } });
  it("each companion's page carries its own name, icon and manifest", async () => {
    const echo = await (await fetch(`${tenantBase}/p/chat`, as('echo'))).text();
    expect(echo).toContain('<title>Echo</title>');
    expect(echo).toContain('content="Echo"');
    expect(echo).toContain('href="/c/echo/p/manifest.webmanifest"');
    expect(echo).toContain('href="/c/echo/api/identity/avatar"');
    const sam = await (await fetch(`${tenantBase}/p/`, as('sam'))).text();
    expect(sam).toContain('<title>Sam &#60;3</title>'); // a name is text, never markup
    expect(sam).toContain('href="/c/sam/p/manifest.webmanifest"');
    expect(sam).toContain('href="/apple-touch-icon.png"');
  });
  it('each manifest is its own installable app: id, start URL and scope under the companion', async () => {
    const m = await (await fetch(`${tenantBase}/p/manifest.webmanifest`, as('echo'))).json();
    expect(m).toMatchObject({ name: 'Echo', short_name: 'Echo', id: '/c/echo/p/', start_url: '/c/echo/p/', scope: '/c/echo/p/' });
    expect(m.icons[0].src).toBe('/c/echo/api/identity/avatar');
    const s = await (await fetch(`${tenantBase}/p/manifest.webmanifest`, as('sam'))).json();
    expect([s.id, s.scope]).toEqual(['/c/sam/p/', '/c/sam/p/']);
  });
  it('the build files are shared; with no companion named the page goes to the house', async () => {
    expect(await (await fetch(`${tenantBase}/p/assets/app.js`)).text()).toBe('console.log(1)');
    const r = await fetch(`${tenantBase}/p/`, { redirect: 'manual' });
    expect([r.status, r.headers.get('location')]).toEqual([302, '/']);
  });
});

describe('/p/ without a build', () => {
  it('no build answers one line and a 404', async () => {
    const r = await fetch(`${unbuiltBase}/p/`);
    expect(r.status).toBe(404);
    expect(await r.text()).toBe(PHONE_NOT_BUILT_LINE);
  });
});
