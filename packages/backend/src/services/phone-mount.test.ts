// /p/: the phone build served static, the app for any other path, one line in household mode, one line without a build.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { phoneMount, PHONE_TENANT_LINE, PHONE_NOT_BUILT_LINE } from './phone-mount.js';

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
  writeFileSync(join(build, 'index.html'), '<!doctype html><title>phone app</title>');
  writeFileSync(join(build, 'assets', 'app.js'), 'console.log(1)');
  writeFileSync(join(build, 'fonts', 'a.woff2'), 'font');
  const rooms = (mount: express.Router) => { const app = express(); app.use('/p', mount); app.get('*', (_q, r) => r.send('ROOMS')); return app; };
  base = await listen(rooms(phoneMount({ buildPaths: [join(root, 'nope'), build], tenantMode: false })));
  tenantBase = await listen(rooms(phoneMount({ buildPaths: [build], tenantMode: true })));
  unbuiltBase = await listen(rooms(phoneMount({ buildPaths: [join(root, 'nope')], tenantMode: false })));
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

describe('/p/ in household mode and without a build', () => {
  it('household mode answers one line, for every path', async () => {
    for (const p of ['/p/', '/p/messages', '/p/assets/app.js']) {
      const r = await fetch(`${tenantBase}${p}`);
      expect(r.status).toBe(200);
      expect(await r.text()).toBe(PHONE_TENANT_LINE);
    }
  });
  it('no build answers one line and a 404', async () => {
    const r = await fetch(`${unbuiltBase}/p/`);
    expect(r.status).toBe(404);
    expect(await r.text()).toBe(PHONE_NOT_BUILT_LINE);
  });
});
