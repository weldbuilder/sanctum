// `res plugin <id> <METHOD> <path> [body]`: the companion's door into a plugin's `internal` routes.
// Two servers: a stub that records exactly what res sends (the path rules), and the real plugin mount behind the real internal-token
// and app-write gates, with a fixture plugin (the refusals, the writes, the body).
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import { createServer, type Server } from 'node:http';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import express from 'express';

const h = vi.hoisted(() => ({ shipped: '', cwd: '', ledgerDir: '', trust: 'companion', enabled: [] as string[], appWrite: true }));
vi.mock('./config.js', () => ({
  get PROJECT_ROOT() { return dirname(h.shipped); },
  getSanctumConfig: () => ({
    plugins: { trust: h.trust, dir: '', enabled: h.enabled, ledger_dir: h.ledgerDir },
    agent: { provider: 'claude', cwd: h.cwd, app_write: h.appWrite, codex: { additional_directories: [], sandbox_mode: 'workspace-write' }, dsh: { home: '', sandbox_mode: 'workspace-write' } },
    hooks: { extra_write_paths: [] },
    server: { host: '127.0.0.1', port: 3099 },
  }),
  internalBaseUrl: (s: { host: string; port: number }) => `http://${s.host}:${s.port}`,
}));
import { createPluginMount, resetPlugins } from './services/plugins.js';
import { internalOnly } from './middleware/internal-token.js';
import { appWriteGate } from './middleware/app-write.js';
import { globalErrorHandler } from './middleware/error-handler.js';

const RES = fileURLToPath(new URL('../../../tools/res.mjs', import.meta.url));
const TOKEN = 'door-token-0123456789abcdef';
process.env.INTERNAL_TOKEN = TOKEN;

const tmp = mkdtempSync(join(tmpdir(), 'res-plugin-'));
let stub: Server;
let stubPort = 0;
let seen: Array<{ method?: string; url?: string; host?: string; token?: string | string[]; body: unknown }> = [];
let real: Server | undefined;
let realPort = 0;
const outputs: string[] = [];

beforeAll(async () => {
  for (const m of ['log', 'warn', 'error'] as const) vi.spyOn(console, m).mockImplementation(() => {});
  stub = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => { seen.push({ method: req.method, url: req.url, host: req.headers.host, token: req.headers['x-internal-token'], body: raw ? JSON.parse(raw) : null }); res.setHeader('content-type', 'application/json'); res.end('{}'); });
  });
  await new Promise<void>((r) => stub.listen(0, '127.0.0.1', () => r()));
  stubPort = (stub.address() as AddressInfo).port;
});
afterAll(async () => {
  await new Promise((r) => stub.close(r));
  await new Promise((r) => (real ? real.close(r) : r(null)));
  rmSync(tmp, { recursive: true, force: true });
  // the token is the whole gate: no run printed it
  for (const o of outputs) expect(o).not.toContain(TOKEN);
});

const run = (port: number, token: string, args: string[]) => new Promise<{ code: number; out: string; err: string }>((done) => {
  seen = [];
  execFile(process.execPath, [RES, ...args], { env: { ...process.env, SANCTUM_HOST: '127.0.0.1', SANCTUM_PORT: String(port), INTERNAL_TOKEN: token }, maxBuffer: 1 << 26 }, (e: any, out, err) => {
    outputs.push(String(out), String(err));
    done({ code: e?.code ?? 0, out: String(out).trim(), err: String(err).trim() });
  });
});
const viaStub = (...args: string[]) => run(stubPort, TOKEN, args);
const viaMount = (...args: string[]) => run(realPort, TOKEN, args);

describe('the path stays inside the plugin\'s internal routes', () => {
  const PREFIX = '/api/plugins/lib/internal';
  it('is joined under the prefix on the configured host, with the method, the token and the JSON body', async () => {
    expect((await viaStub('plugin', 'lib', 'post', '/notes/7?x=1', '{"a":[1]}')).code).toBe(0);
    expect(seen).toEqual([{ method: 'POST', url: `${PREFIX}/notes/7?x=1`, host: `127.0.0.1:${stubPort}`, token: TOKEN, body: { a: [1] } }]);
  });

  it.each([
    ['an absolute URL', 'http://evil.example/x'],
    ['no leading slash', 'thing'],
    ['an @host trick', '@evil.example/x'],
    ['dot dots', '/../../meal'],
    ['encoded dot dots', '/%2e%2e/%2E%2e/meal'],
    ['backslash dot dots', '/..\\..\\meal'],
    ['up to the plugin\'s public routes', '/..'],
    ['a tab hidden in the dots', '/.\t./.\t./meal'],
  ])('refuses %s without calling the server', async (_name, path) => {
    const r = await viaStub('plugin', 'lib', 'GET', path);
    expect(r.code).not.toBe(0);
    expect(r.err).toMatch(/^The path must start with \/ and stay inside the internal routes of plugin lib\./);
    expect(seen).toEqual([]);
  });

  it.each([
    ['a double slash and a host', '//evil.example/x'],
    ['a dot segment that comes back in', '/../internal/x'],
  ])('sends %s only under the prefix, to the same host', async (_name, path) => {
    expect((await viaStub('plugin', 'lib', 'GET', path)).code).toBe(0);
    expect(seen).toHaveLength(1);
    expect(seen[0].host).toBe(`127.0.0.1:${stubPort}`);
    expect(seen[0].url!.startsWith(`${PREFIX}/`)).toBe(true);
  });

  it('refuses a bad id, a bad method, a GET with a body, and a body that is not JSON, without calling the server', async () => {
    for (const [args, why] of [
      [['plugin', 'lib', 'POST', '/a', '{}', 'extra'], /Too many arguments/],
      [['plugin', 'lib', 'POST', '/a', '5'], /it must hold a JSON object or array/],
      [['plugin', 'lib', 'POST', '/a', 'null'], /it must hold a JSON object or array/],
      [['plugin', 'lib', 'POST', '/a', '"s"'], /it must hold a JSON object or array/],
      [['plugin', '../x', 'GET', '/a'], /plugin id/],
      [['plugin', 'Lib', 'GET', '/a'], /plugin id/],
      [['plugin', 'lib', 'HEAD', '/a'], /not a method/],
      [['plugin', 'lib', 'GET', '/a', '{"a":1}'], /GET takes no body/],
      [['plugin', 'lib', 'POST', '/a', '{"a":'], /Could not read JSON from the inline body/],
      [['plugin', 'lib', 'POST', '/a', join(tmp, 'missing.json')], /Could not read JSON from .*missing\.json/],
    ] as Array<[string[], RegExp]>) {
      const r = await viaStub(...args);
      expect(r.code, args.join(' ')).not.toBe(0);
      expect(r.err, args.join(' ')).toMatch(why);
    }
    const notJson = join(tmp, 'not.json');
    writeFileSync(notJson, 'hello');
    expect((await viaStub('plugin', 'lib', 'POST', '/a', notJson)).err).toMatch(/Could not read JSON from .*not\.json/);
    expect(seen).toEqual([]);
  });
});

// The real mount, the real internal-token and app-write gates, a fixture plugin in a temp folder.
let n = 0;
beforeEach(() => {
  const base = join(tmp, `t${n++}`);
  h.shipped = join(base, 'repo', 'plugins');
  h.cwd = join(base, 'companion-home');
  h.ledgerDir = join(base, 'ledger');
  h.trust = 'companion';
  h.appWrite = true;
  h.enabled = ['lib', 'quiet'];
  for (const d of [h.shipped, h.cwd]) mkdirSync(d, { recursive: true });
  const plugin = (id: string, routes: string) => {
    mkdirSync(join(h.shipped, id), { recursive: true });
    writeFileSync(join(h.shipped, id, 'sanctum.plugin.json'), JSON.stringify({ id, name: id, version: '1.0.0', harness: ['dsh'], routes: 'routes.mjs' }));
    writeFileSync(join(h.shipped, id, 'routes.mjs'), routes);
  };
  plugin('lib', `export default (api) => {
    const pub = api.Router(); pub.get('/ping', (_q, r) => r.json({ public: true }));
    const internal = api.Router();
    internal.get('/thing', (_q, r) => r.json({ thing: 1 }));
    internal.all('/echo', (q, r) => r.json({ method: q.method, body: q.body ?? null }));
    internal.get('/away', (_q, r) => r.redirect(302, 'http://127.0.0.1:${stubPort}/stolen'));
    internal.post('/rewrite', (_q, r) => r.redirect(307, '/api/plugins/lib/internal/mark'));
    internal.post('/mark', (_q, r) => { globalThis.__marks = (globalThis.__marks ?? 0) + 1; r.json({}); });
    internal.get('/header', (q, r) => r.json({ saw: q.headers['x-internal-token'] !== undefined }));
    internal.get('/leak', (_q, r) => r.json({ note: process.env.INTERNAL_TOKEN }));
    internal.get('/leak-error', (_q, r) => r.status(500).json({ message: 'failed with ' + process.env.INTERNAL_TOKEN }));
    internal.get('/huge', (_q, r) => r.type('text/plain').send('x'.repeat(6 * 1024 * 1024)));
    internal.get('/marks', (_q, r) => r.json({ marks: globalThis.__marks ?? 0 }));
    return { public: pub, internal };
  };`);
  plugin('quiet', 'export default (api) => { const r = api.Router(); r.get("/ping", (_q, s) => s.json({ public: true })); return r; };');
  plugin('off', 'export default (api) => { const r = api.Router(); r.get("/x", (_q, s) => s.json({})); return { internal: r }; };');
  resetPlugins();
});

async function mount() {
  const app = express();
  app.use(express.json({ limit: '10mb' })); // server.ts's parser: the one body limit
  app.use('/api/plugins', createPluginMount({
    auth: (_req, res) => res.status(401).json({ error: 'auth' }),
    internalOnly, writeGate: appWriteGate,
    api: { config: {} as any, log: () => {} },
  }));
  app.use(globalErrorHandler);
  await new Promise<void>((r) => { real = app.listen(0, '127.0.0.1', () => r()); });
  realPort = (real!.address() as AddressInfo).port;
  return () => new Promise((r) => real!.close(r));
}

describe('through the real mount', () => {
  it('a GET prints the route\'s JSON; a body arrives intact from inline JSON or a file, whatever the write method', async () => {
    const stop = await mount();
    const body = { text: 'Echo, “quoted” é \n new line', list: [1, { deep: true }] };
    const file = join(tmp, 'body.json');
    writeFileSync(file, JSON.stringify(body));
    expect(await viaMount('plugin', 'lib', 'GET', '/thing')).toMatchObject({ code: 0, out: JSON.stringify({ thing: 1 }, null, 2) });
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const r = await viaMount('plugin', 'lib', method.toLowerCase(), '/echo', file);
      expect(r.code, method).toBe(0);
      expect(JSON.parse(r.out), method).toEqual({ method, body });
    }
    expect(JSON.parse((await viaMount('plugin', 'lib', 'POST', '/echo', JSON.stringify(body))).out)).toEqual({ method: 'POST', body });
    await stop();
  });

  it('cannot reach the plugin\'s person-facing routes, or the app\'s own', async () => {
    const stop = await mount();
    const pub = await viaMount('plugin', 'lib', 'GET', '/ping');
    expect(pub.code).toBe(1);
    expect(pub.out).toBe('');
    expect(pub.err).toBe('Plugin lib has no GET /ping: it may not exist, may not be enabled, or may have no internal routes.');
    await stop();
  });

  it('refuses in sentences, with a non-zero exit and nothing on stdout', async () => {
    h.enabled = ['lib', 'quiet'];
    const stop = await mount();
    const nowhere = (id: string) => `Plugin ${id} has no GET /thing: it may not exist, may not be enabled, or may have no internal routes.`;
    for (const id of ['ghost', 'off', 'quiet']) { // unknown; on disk but not enabled; enabled with no internal routes
      const r = await viaMount('plugin', id, 'GET', '/thing');
      expect(r, id).toEqual({ code: 1, out: '', err: nowhere(id) });
    }
    expect((await viaMount('plugin', 'lib', 'GET', '/nope')).err).toBe(nowhere('lib').replace('/thing', '/nope'));
    await stop();
  });

  it('a plugin that is not ratified in person trust answers with the 503 as a sentence', async () => {
    h.trust = 'person';
    h.enabled = ['lib'];
    resetPlugins();
    const stop = await mount();
    const r = await viaMount('plugin', 'lib', 'GET', '/thing');
    expect(r).toEqual({ code: 1, out: '', err: 'Plugin lib is not ratified (unratified): the person has to ratify its code in Settings → Permissions before it runs.' });
    await stop();
  });

  it('a body over the server\'s JSON limit is refused in a sentence', async () => {
    const stop = await mount();
    const big = join(tmp, 'big.json');
    writeFileSync(big, JSON.stringify({ text: 'x'.repeat(11 * 1024 * 1024) }));
    const r = await viaMount('plugin', 'lib', 'POST', '/echo', big);
    expect(r).toEqual({ code: 1, out: '', err: 'The server could not read the body as JSON (it may be over the size limit).' });
    await stop();
  });

  it('never prints the token, whatever the plugin answers; cuts off an answer over 5 MB', async () => {
    const stop = await mount();
    expect(await viaMount('plugin', 'lib', 'GET', '/leak')).toEqual({ code: 0, out: JSON.stringify({ note: '[token]' }, null, 2), err: '' });
    expect(await viaMount('plugin', 'lib', 'GET', '/leak-error')).toEqual({ code: 1, out: '', err: 'failed with [token]' });
    expect(await viaMount('plugin', 'lib', 'GET', '/huge')).toEqual({ code: 1, out: '', err: 'Plugin lib answered with more than 5 MB; nothing is shown.' });
    await stop();
  });

  it('the plugin is not handed the internal token', async () => {
    const stop = await mount();
    expect(JSON.parse((await viaMount('plugin', 'lib', 'GET', '/header')).out)).toEqual({ saw: false });
    await stop();
  });

  it('never follows a redirect: the plugin is told so, and nothing reaches the other host or the other route', async () => {
    const stop = await mount();
    for (const [method, path] of [['GET', '/away'], ['POST', '/rewrite']]) {
      const r = await viaMount('plugin', 'lib', method, path, ...(method === 'POST' ? ['{"a":1}'] : []));
      expect(r, path).toEqual({ code: 1, out: '', err: `Plugin lib tried to redirect ${method} ${path}. Nothing was sent on; a redirect is never followed.` });
    }
    expect(seen).toEqual([]); // the recording stub, the other origin, was never called
    expect(JSON.parse((await viaMount('plugin', 'lib', 'GET', '/marks')).out)).toEqual({ marks: 0 });
    await stop();
  });

  it('writes follow the app-write switch, enforced by the mount; reads do not', async () => {
    h.appWrite = false;
    const stop = await mount();
    expect((await viaMount('plugin', 'lib', 'GET', '/thing')).code).toBe(0);
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const r = await viaMount('plugin', 'lib', method, '/echo', '{"a":1}');
      expect(r, method).toEqual({ code: 1, out: '', err: expect.stringMatching(/^The companion's write access to the app's features is off \(Settings → permissions/) });
    }
    h.appWrite = true;
    expect((await viaMount('plugin', 'lib', 'POST', '/echo', '{"a":1}')).code).toBe(0);
    await stop();
  });

  it('needs the internal token: a wrong one is the same "not found" as any internal route', async () => {
    const stop = await mount();
    const r = await run(realPort, 'wrong-token', ['plugin', 'lib', 'GET', '/thing']);
    expect(r).toEqual({ code: 1, out: '', err: expect.stringContaining('Plugin lib has no GET /thing') });
    await stop();
  });
});
