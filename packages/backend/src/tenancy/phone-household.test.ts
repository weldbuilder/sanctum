// The phone in household mode: each companion has its own phone at /c/<id>/p/, its own installable identity, its own routes and data.
// Two companions hold a thread with the same id; neither phone can read the other's messages, settings or list. Real auth, db and routes.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import express from 'express';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { bootTenants } from './boot.js';
import { enableTenancy, registerProcessConfig, runInTenant, type TenantRuntime } from './context.js';
import { tenantResolve, tenantEnter, setTenantRegistry } from './resolve.js';
import { closeHouse, householdMode } from './house.js';
import { companionsRouter } from './companions.js';
import { makeTenantsDir, processConfigFor, safeTenancyProcess, stopBootedTenants } from './test-runtime.js';
import { loginHandler, logoutHandler } from '../middleware/auth.js';
import { createThread, createMessage } from '../services/db.js';
import apiRoutes, { identityPayload } from '../routes/api.js';
import { phoneCompatRouter } from '../routes/phone-compat.js';
import { phoneMount } from '../services/phone-mount.js';

const PW = 'house-password-1';
let server: http.Server;
let base = '';
let runtimes: Map<string, TenantRuntime>;
let cookie = '';

const call = async (method: string, path: string, json?: unknown, withCookie = cookie) => {
  const r = await fetch(`${base}${path}`, { method, redirect: 'manual', headers: { ...(withCookie ? { cookie: withCookie } : {}), ...(json ? { 'content-type': 'application/json' } : {}) }, body: json ? JSON.stringify(json) : undefined });
  const text = await r.text();
  let body: any = text;
  try { body = JSON.parse(text); } catch { /* a page */ }
  return { status: r.status, body, location: r.headers.get('location') };
};
const login = async () => {
  const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: PW }) });
  return (r.headers.get('set-cookie') ?? '').split(';')[0];
};

beforeAll(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const root = makeTenantsDir({ echo: { yaml: 'identity:\n  companion_name: Echo\n' }, sam: { yaml: 'identity:\n  companion_name: Sam\n' } });
  const tmp = mkdtempSync(join(tmpdir(), 'sanctum-phone-house-'));
  const build = join(tmp, 'build');
  mkdirSync(join(build, 'assets'), { recursive: true });
  writeFileSync(join(build, 'index.html'), '<!doctype html><meta name="apple-mobile-web-app-title" content="Sanctum" /><link rel="manifest" href="/p/manifest.webmanifest" /><title>Sanctum</title>');
  writeFileSync(join(build, 'assets', 'app.js'), 'app');
  const proc = processConfigFor(resolve(tmp, 'process'), { server: { db_path: join(tmp, 'process', 'data', 'sanctum.db') } });
  proc.auth.password = PW;
  (proc as unknown as { tenants: unknown }).tenants = { dir: root, auth: 'household' };
  registerProcessConfig(() => proc);

  const app = express();
  runtimes = bootTenants(app, safeTenancyProcess(proc));
  app.use(tenantResolve);
  app.use(express.json());
  app.use(tenantEnter);
  app.post('/api/auth/login', loginHandler);
  app.post('/api/auth/logout', logoutHandler);
  // As server.ts mounts them.
  app.use('/api', (req, res, next) => (req.tenant ? phoneCompatRouter(req, res, next) : next()));
  app.use('/api/companions', companionsRouter);
  app.use('/api', apiRoutes);
  app.use('/p', phoneMount({ buildPaths: [build], identity: (req) => {
    if (!req.tenant) return null;
    const who = identityPayload();
    return { prefix: householdMode() ? `/c/${req.tenant.id}` : '', name: who.companion_name || req.tenant.id, icon: who.avatar_url ?? null };
  } }));
  server = http.createServer(app);
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', () => ok()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  // The same thread id in both companions, with different words in it.
  for (const [id, words] of [['echo', 'echo only'], ['sam', 'sam only']] as const) {
    runInTenant(runtimes.get(id)!, () => {
      createThread({ id: 'same', name: 'Same', type: 'named', createdAt: '2026-01-01T00:00:00.000Z' });
      createMessage({ id: `${id}-m1`, threadId: 'same', role: 'user', content: words, createdAt: '2026-01-01T00:00:01.000Z' });
    });
  }
  cookie = await login();
});

afterAll(async () => {
  await stopBootedTenants();
  await new Promise<void>((ok) => server.close(() => ok()));
  for (const rt of runtimes.values()) rt.db.close();
  closeHouse();
  enableTenancy(false);
  setTenantRegistry(new Map());
  registerProcessConfig(() => null);
  vi.restoreAllMocks();
});

describe('a phone per companion', () => {
  it('each phone address is its own installable app', async () => {
    const echo = await call('GET', '/c/echo/p/');
    expect(echo.body).toContain('<title>Echo</title>');
    expect(echo.body).toContain('href="/c/echo/p/manifest.webmanifest"');
    const [me, ms] = [(await call('GET', '/c/echo/p/manifest.webmanifest')).body, (await call('GET', '/c/sam/p/manifest.webmanifest')).body];
    expect([me.name, me.id, me.scope, me.start_url]).toEqual(['Echo', '/c/echo/p/', '/c/echo/p/', '/c/echo/p/']);
    expect([ms.name, ms.id, ms.scope]).toEqual(['Sam', '/c/sam/p/', '/c/sam/p/']);
    expect((await call('GET', '/p/assets/app.js')).body).toBe('app'); // the build is shared
    expect(await call('GET', '/p/', undefined, '')).toMatchObject({ status: 302, location: '/' }); // no companion: the house chooses
  });

  it('the same thread id reads each companion\'s own messages', async () => {
    const texts = async (c: string) => ((await call('GET', `/c/${c}/api/threads/same/messages`)).body.messages as { content: string }[]).map((m) => m.content);
    expect(await texts('echo')).toEqual(['echo only']);
    expect(await texts('sam')).toEqual(['sam only']);
  });

  it('the phone list under a prefix is that companion; unprefixed it is still the house\'s hallway list', async () => {
    expect((await call('GET', '/c/echo/api/companions')).body.companions.map((c: { display_name: string }) => c.display_name)).toEqual(['Echo']);
    expect((await call('GET', '/c/sam/api/companions')).body.companions.map((c: { display_name: string }) => c.display_name)).toEqual(['Sam']);
    expect((await call('GET', '/api/companions')).body.map((c: { id: string }) => c.id)).toEqual(['echo', 'sam']);
  });

  it('phone settings saved for one companion are not the other\'s', async () => {
    expect((await call('PUT', '/c/echo/api/app-settings', { settings: { theme: { accent: 'echo-blue' } } })).status).toBe(200);
    expect(JSON.stringify((await call('GET', '/c/echo/api/app-settings')).body)).toContain('echo-blue');
    expect(JSON.stringify((await call('GET', '/c/sam/api/app-settings')).body)).not.toContain('echo-blue');
  });

  it('the session is the house\'s: signing out from one phone signs every phone on the device out', async () => {
    const own = await login();
    expect((await call('GET', '/c/sam/api/threads/same/messages', undefined, own)).status).toBe(200);
    await call('POST', '/c/echo/api/auth/logout', undefined, own);
    expect((await call('GET', '/c/sam/api/threads/same/messages', undefined, own)).status).toBe(401);
    expect((await call('GET', '/c/echo/api/threads/same/messages', undefined, own)).status).toBe(401);
  });
});
