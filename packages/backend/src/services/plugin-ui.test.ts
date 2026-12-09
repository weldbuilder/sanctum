// A plugin's ui/ page (docs/PLUGINS.md, "ui/"): served at /plugins/<id>/ui/ to a signed-in person, only for a plugin in state ok,
// from the ratified copy in person trust, and never from outside ui/. Real express, real files; the mount is the one server.ts uses.
import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';

const h = vi.hoisted(() => ({ trust: 'companion', shipped: '', enabled: [] as string[], cwd: '' }));
vi.mock('../config.js', () => ({
  get PROJECT_ROOT() { return dirname(h.shipped); },
  getSanctumConfig: () => ({
    plugins: { trust: h.trust, dir: '', enabled: h.enabled },
    agent: { provider: 'claude', cwd: h.cwd, codex: { additional_directories: [], sandbox_mode: 'workspace-write' }, dsh: { home: '', sandbox_mode: 'workspace-write' } },
    hooks: { extra_write_paths: [] },
    server: { host: '127.0.0.1', port: 3099 },
  }),
  internalBaseUrl: (s: { host: string; port: number }) => `http://${s.host}:${s.port}`,
}));
vi.mock('../middleware/internal-token.js', () => ({ getInternalToken: () => 'secret-token-xyz' }));
import { loadPlugins, resetPlugins, createPluginMount } from './plugins.js';

const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), 'sanctum-plugin-ui-')));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const SECRET = 'outside-ui-secret';
let n = 0;
function fresh() {
  const base = join(tmp, `t${n++}`);
  h.shipped = join(base, 'repo', 'plugins');
  h.cwd = join(base, 'companion-home');
  h.enabled = [];
  mkdirSync(h.shipped, { recursive: true });
  mkdirSync(h.cwd, { recursive: true });
  resetPlugins();
}
/** A plugin with a page: ui/index.html, ui/app.js, a dot file, a link out of ui/, and a file beside ui/ that must stay unreachable. */
function page(id: string, manifest: Record<string, unknown> = { ui: { tab: 'Pad', icon: 'globe' } }, root = h.shipped) {
  const dir = join(root, id);
  mkdirSync(join(dir, 'ui'), { recursive: true });
  writeFileSync(join(dir, 'sanctum.plugin.json'), JSON.stringify({ id, name: id.toUpperCase(), version: '1.0.0', harness: ['dsh'], ...manifest }));
  writeFileSync(join(dir, 'ui', 'index.html'), '<!doctype html><script src="app.js"></script>v1');
  writeFileSync(join(dir, 'ui', 'app.js'), 'window.v = 1;');
  writeFileSync(join(dir, 'ui', '.hidden'), SECRET);
  writeFileSync(join(dir, 'private.txt'), SECRET);
  try { symlinkSync(join(dir, 'private.txt'), join(dir, 'ui', 'link.txt')); } catch { /* no symlinks here: that case is skipped below */ }
  h.enabled = [...h.enabled, id];
  return dir;
}

let server: http.Server | undefined;
afterEach(() => { vi.restoreAllMocks(); return new Promise<void>((r) => (server ? server.close(() => r()) : r())); });
/** Starts the app and returns `get(rawPath, session)`: raw, so `..` and `%2e%2e` reach the server as written. */
async function start(extra: Partial<Parameters<typeof createPluginMount>[0]> = {}) {
  const app = express();
  app.use((_q, res, next) => { res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'"); next(); }); // what helmet sets in server.ts
  const mount = createPluginMount({
    auth: (req, res, next) => (req.headers['x-session'] === 'yes' ? next() : res.status(401).json({ error: 'auth' })),
    internalOnly: (_q, _s, next) => next(), writeGate: (_q, _s, next) => next(),
    api: { config: {} as any, log: () => {} }, ...extra,
  });
  app.use('/api/plugins', mount);
  app.use('/plugins/:id/ui', mount.ui);
  app.get('*', (_q, res) => { res.send('ROOMS SHELL'); }); // the catch-all behind it
  await new Promise<void>((r) => { server = app.listen(0, '127.0.0.1', () => r()); });
  const port = (server!.address() as AddressInfo).port;
  const get = (path: string, session = true, extra: http.OutgoingHttpHeaders = {}) => new Promise<{ status: number; type: string; headers: http.IncomingHttpHeaders; text: string }>((ok, fail) => {
    http.get({ host: '127.0.0.1', port, path, headers: session ? { 'x-session': 'yes', ...extra } : {} }, (res) => {
      let text = ''; res.setEncoding('utf8'); res.on('data', (c) => { text += c; });
      res.on('end', () => ok({ status: res.statusCode ?? 0, type: String(res.headers['content-type']), headers: res.headers, text }));
    }).on('error', fail);
  });
  const post = (path: string, body: unknown) => fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', headers: { 'x-session': 'yes', 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { get, post };
}

describe('the page', () => {
  beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}); vi.spyOn(console, 'log').mockImplementation(() => {}); fresh(); });

  it('a signed-in person gets index.html and app.js, with the app\'s policy opened to framing by the app itself', async () => {
    page('pad');
    const { get } = await start();
    const index = await get('/plugins/pad/ui/');
    expect(index).toMatchObject({ status: 200, text: expect.stringContaining('v1') });
    expect(index.type).toMatch(/text\/html/);
    expect(index.headers['cache-control']).toBe('private, no-cache');
    expect(index.headers['content-security-policy']).toBe("default-src 'self'; frame-ancestors 'self'");
    const js = await get('/plugins/pad/ui/app.js');
    expect(js.status).toBe(200);
    expect(js.type).toMatch(/javascript/);
    const bare = await get('/plugins/pad/ui?x=1');
    expect(bare.status).toBe(302);
    expect(bare.headers.location).toBe('/plugins/pad/ui/?x=1');
  });

  it('never answers a service worker script request, so a plugin page cannot register one that outlives the plugin', async () => {
    page('pad');
    const { get } = await start();
    expect((await get('/plugins/pad/ui/app.js', true, { 'service-worker': 'script' })).status).toBe(404);
    expect((await get('/plugins/pad/ui/app.js')).status).toBe(200);
  });

  it('signed out is refused, and the file is not in the answer', async () => {
    page('pad');
    const { get } = await start();
    for (const path of ['/plugins/pad/ui/', '/plugins/pad/ui/app.js']) {
      const r = await get(path, false);
      expect(r.status).toBe(401);
      expect(r.text).not.toContain('v1');
    }
  });

  it('only a plugin in state ok: unknown, disabled, no ui block and a broken manifest answer without the file', async () => {
    page('off'); h.enabled = [];
    page('plain', {});
    const bad = page('bad');
    const { get } = await start();
    expect((await get('/plugins/nope/ui/')).status).toBe(404);
    expect((await get('/plugins/off/ui/')).status).toBe(404);
    expect((await get('/plugins/plain/ui/')).status).toBe(404);
    expect((await get('/plugins/bad/ui/')).status).toBe(200);
    writeFileSync(join(bad, 'sanctum.plugin.json'), '{ not json');
    const broken = await get('/plugins/bad/ui/');
    expect(broken.status).toBe(503);
    expect(broken.text).not.toContain('v1');
  });

  it('nothing outside ui/ is reachable: climbs, encoded climbs, absolute paths, a link out, dot files', async (t) => {
    page('pad');
    const { get } = await start();
    const attempts = ['/plugins/pad/ui/../private.txt', '/plugins/pad/ui/%2e%2e/private.txt', '/plugins/pad/ui/%2e%2e%2fprivate.txt', '/plugins/pad/ui/..%5cprivate.txt',
      `/plugins/pad/ui/%2F${encodeURIComponent(join(h.shipped, 'pad', 'private.txt'))}`, '/plugins/pad/ui/.hidden'];
    for (const path of attempts) {
      const r = await get(path);
      expect([path, r.status, r.text.includes(SECRET)]).toEqual([path, 404, false]);
    }
    const link = await get('/plugins/pad/ui/link.txt');
    if (link.status === 200 && link.text === '') t.skip('no symlinks here');
    expect([link.status, link.text.includes(SECRET)]).toEqual([404, false]);
  });

  it('/plugins/<unknown>/ui/ is a 404, not the rooms shell', async () => {
    const { get } = await start();
    const r = await get('/plugins/nope/ui/index.html');
    expect(r.status).toBe(404);
    expect(r.text).not.toContain('ROOMS SHELL');
  });

  it('a plugin the multi-tenant loader skips for routes is skipped for its page', async () => {
    page('aware', { ui: { tab: 'A' }, tenant_aware: true });
    page('plain', { ui: { tab: 'P' } });
    const { get } = await start({ plugins: loadPlugins({ multiTenant: true }), enabled: new Set(['aware', 'plain']) });
    expect((await get('/plugins/aware/ui/')).status).toBe(200);
    expect((await get('/plugins/plain/ui/')).status).toBe(404);
  });
});

describe('person trust', () => {
  beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}); vi.spyOn(console, 'log').mockImplementation(() => {}); fresh(); h.trust = 'person'; });
  afterEach(() => { h.trust = 'companion'; });

  it('unratified answers 503 without the file; ratified serves the ratified bytes; a change afterwards is never served', async () => {
    const dir = page('pad');
    rmSync(join(dir, 'ui', 'link.txt'), { force: true }); // a plugin folder with a link cannot be ratified at all
    const { get, post } = await start();
    const before = await get('/plugins/pad/ui/app.js');
    expect(before.status).toBe(503);
    expect(before.text).toContain('plugin_not_ratified');
    expect(before.text).not.toContain('window.v');
    const list = await (await fetch(`http://127.0.0.1:${(server!.address() as AddressInfo).port}/api/plugins`, { headers: { 'x-session': 'yes' } })).json() as any;
    expect((await post('/api/plugins/pad/ratify', { digest: list.plugins[0].ratification.digest })).status).toBe(200);
    expect((await get('/plugins/pad/ui/app.js')).text).toBe('window.v = 1;');
    writeFileSync(join(dir, 'ui', 'app.js'), 'window.v = 2; /* changed after ratification */');
    const after = await get('/plugins/pad/ui/app.js');
    expect(after.text).not.toContain('window.v = 2');
    expect(after.status === 503 || after.text === 'window.v = 1;').toBe(true);
  });

  it('serves the ratified copy, not the live folder: a file changed in the copy is what comes out', async () => {
    const dir = page('pad');
    rmSync(join(dir, 'ui', 'link.txt'), { force: true });
    const { get, post } = await start();
    const plugins = async () => (await (await fetch(`http://127.0.0.1:${(server!.address() as AddressInfo).port}/api/plugins`, { headers: { 'x-session': 'yes' } })).json() as any).plugins;
    expect((await post('/api/plugins/pad/ratify', { digest: (await plugins())[0].ratification.digest })).status).toBe(200);
    writeFileSync(join((await plugins())[0].ratification.snapshot, 'ui', 'app.js'), 'window.v = "from the copy";');
    expect((await get('/plugins/pad/ui/app.js')).text).toBe('window.v = "from the copy";');
  });
});
