// The shipped Library plugin through the real loader and mount: loading, the session check, and person-trust ratification.
// The plugin's own behaviour is tested in plugins/library/test.
import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';
import { appendFileSync, cpSync, mkdtempSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';

const h = vi.hoisted(() => ({ shipped: '', cwd: '', ledgerDir: '', trust: 'companion', enabled: [] as string[] }));
vi.mock('../config.js', () => ({
  get PROJECT_ROOT() { return dirname(h.shipped); },
  getSanctumConfig: () => ({
    plugins: { trust: h.trust, dir: '', enabled: h.enabled, ledger_dir: h.ledgerDir },
    agent: { provider: 'claude', cwd: h.cwd, codex: { additional_directories: [], sandbox_mode: 'workspace-write' }, dsh: { home: '', sandbox_mode: 'workspace-write' } },
    hooks: { extra_write_paths: [] },
    server: { host: '127.0.0.1', port: 3099 },
  }),
  internalBaseUrl: (s: { host: string; port: number }) => `http://${s.host}:${s.port}`,
}));
vi.mock('../middleware/internal-token.js', () => ({ getInternalToken: () => 'secret-token-xyz' }));
import { createPluginMount, loadPlugins, pluginList, resetPlugins, currentLedgerFile } from './plugins.js';
import { ratifyDirectory } from './plugin-ratify.js';

const libraryDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'plugins', 'library');
const tmp = mkdtempSync(join(tmpdir(), 'sanctum-library-plugin-'));
let server: Server | undefined;
afterAll(() => { server?.close(); rmSync(tmp, { recursive: true, force: true }); });

let n = 0;
let dataDir = '';
beforeEach(() => {
  const base = join(tmp, `t${n++}`);
  h.shipped = join(base, 'repo', 'plugins');
  h.cwd = join(base, 'companion-home');
  h.ledgerDir = join(base, 'ledger');
  h.trust = 'companion';
  h.enabled = ['library'];
  dataDir = join(base, 'data');
  for (const d of [h.shipped, h.cwd, dataDir]) mkdirSync(d, { recursive: true });
  cpSync(libraryDir, join(h.shipped, 'library'), { recursive: true });
  resetPlugins();
});

async function start() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api/plugins', createPluginMount({
    auth: (req, res, next) => (req.headers['x-session'] === 'yes' ? next() : res.status(401).json({ error: 'auth' })),
    internalOnly: (_req, res) => res.status(404).end(),
    writeGate: (_req, _res, next) => next(),
    api: { config: { server: { db_path: join(dataDir, 'sanctum.db') } } as any, log: () => {} },
  }));
  await new Promise<void>((r) => { server = app.listen(0, '127.0.0.1', () => r()); });
  const base = `http://127.0.0.1:${(server!.address() as AddressInfo).port}/api/plugins`;
  const stop = () => new Promise<void>((r) => server!.close(() => r()));
  const call = (method: string, path: string, headers: Record<string, string> = {}, body?: string) =>
    fetch(base + path, { method, headers: { 'content-type': 'application/json', ...headers }, body }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
  return { call, stop };
}
const session = { 'x-session': 'yes' };

describe('the Library plugin, enabled', () => {
  it('loads with no error and its routes mounted, and keeps its books beside the database', async () => {
    const info = pluginList().find((p) => p.id === 'library')!;
    expect(info).toMatchObject({ enabled: true, error: null, routes: true, help: true, tenant_aware: true });
    expect(loadPlugins({ roots: [h.shipped] }).find((p) => p.id === 'library')?.warnings ?? []).toEqual([]);
    const { call, stop } = await start();
    const book = (await call('POST', '/library/upload', { ...session, 'content-type': 'application/octet-stream', 'x-filename': 'a.txt' }, 'Some words to read.')).body;
    expect(book.book.title).toBe('A');
    expect((await call('GET', '/library/books', session)).body.books).toHaveLength(1);
    expect(readdirSync(join(dataDir, 'library', 'books'))).toEqual([book.book.id]);
    await stop();
  });

  it('answers 401 signed out on every route, and refuses a cross-site write with a session', async () => {
    const { call, stop } = await start();
    const routes: Array<[string, string]> = [
      ['POST', '/upload'], ['GET', '/books'], ['GET', '/books/abcd'],
      ['GET', '/books/abcd/chapters/0'], ['PUT', '/books/abcd/progress'], ['PATCH', '/books/abcd/meta'], ['POST', '/books/abcd/bookmarks'],
      ['DELETE', '/books/abcd/bookmarks/x'], ['POST', '/books/abcd/notes'], ['DELETE', '/books/abcd/notes/x'], ['DELETE', '/books/abcd'],
    ];
    for (const [method, path] of routes) expect((await call(method, `/library${path}`)).status, `${method} ${path}`).toBe(401);
    expect((await call('DELETE', '/library/books/abcd', { ...session, 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    await stop();
  });
});

describe('the Library plugin under person trust', () => {
  it('answers 503 until ratified, then ratifies clean and answers', async () => {
    h.trust = 'person';
    const { call, stop } = await start();
    expect((await call('GET', '/library/books', session)).status).toBe(503);
    const found = loadPlugins({ roots: [h.shipped] }).find((p) => p.id === 'library')!;
    expect(found.error).toBeNull();
    ratifyDirectory(currentLedgerFile(), 'library', found.dir);
    expect(pluginList().find((p) => p.id === 'library')).toMatchObject({ error: null, ratification: { state: 'ok' } });
    expect(await call('GET', '/library/books', session)).toEqual({ status: 200, body: { books: [] } });
    await stop();
  });

  it('stops answering when the parser script is changed, until it is ratified again', async () => {
    h.trust = 'person';
    const { call, stop } = await start();
    const found = loadPlugins({ roots: [h.shipped] }).find((p) => p.id === 'library')!;
    ratifyDirectory(currentLedgerFile(), 'library', found.dir);
    expect((await call('GET', '/library/books', session)).status).toBe(200);
    appendFileSync(join(found.dir, 'parse-ebook.py'), '# changed\n');
    expect((await call('GET', '/library/books', session)).body).toMatchObject({ error: 'plugin_not_ratified', state: 'changed', changes: [{ path: 'parse-ebook.py', kind: 'modified' }] });
    ratifyDirectory(currentLedgerFile(), 'library', found.dir);
    expect((await call('GET', '/library/books', session)).status).toBe(200);
    await stop();
  });
});
