// Screening Room routes: the real api router, the real service, an in-memory database.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import express from 'express';
import { rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

const h = vi.hoisted(() => ({ top: '', appWrite: true, authed: true }));

vi.mock('../config.js', async () => {
  const actual = await vi.importActual<typeof import('../config.js')>('../config.js');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  h.top = fs.mkdtempSync(path.join(os.tmpdir(), 'screening-routes-'));
  const cfg = {
    identity: { companion_name: 'Echo', user_name: 'Sam', timezone: 'UTC' },
    agent: { get app_write() { return h.appWrite; }, cwd: h.top },
    hooks: { safe_write_prefixes: [], workspace_root: '', vault_path: '', extra_write_paths: [] },
    integrations: {}, server: {},
  };
  return { ...actual, PROJECT_ROOT: h.top, getSanctumConfig: () => cfg };
});
vi.mock('../middleware/auth.js', async () => {
  const actual = await vi.importActual<typeof import('../middleware/auth.js')>('../middleware/auth.js');
  return { ...actual, authMiddleware: (_req: unknown, res: any, next: () => void) => (h.authed ? next() : res.status(401).json({ error: 'unauthorized' })) };
});

import router from './api.js';
import { initDb } from '../services/db.js';

const TOKEN = 'test-internal-token-0123456789abcdef';
const SRT = '1\n00:00:01,000 --> 00:00:03,000\nFirst line.\n\n2\n00:00:09,000 --> 00:00:11,000\nA spoiler.\n';
let server: Server;
let base = '';
const app = express();
app.use(express.json({ limit: '10mb' }));
app.use('/api', router);

beforeAll(async () => {
  process.env.INTERNAL_TOKEN = TOKEN;
  await new Promise<void>((r) => { server = app.listen(0, '127.0.0.1', () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});
afterAll(async () => { delete process.env.INTERNAL_TOKEN; await new Promise((r) => server.close(r)); rmSync(h.top, { recursive: true, force: true }); });
beforeEach(() => { initDb(':memory:'); h.appWrite = true; h.authed = true; });

const person = (path: string, method = 'GET', body?: unknown) =>
  fetch(`${base}/screening${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
const companion = (path: string, method = 'GET', body?: unknown, token: string | null = TOKEN) =>
  fetch(`${base}/internal/screening${path}`, { method, headers: { 'content-type': 'application/json', ...(token ? { 'x-internal-token': token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });

describe('the person\'s routes', () => {
  it('need a signed-in session', async () => {
    h.authed = false;
    for (const [path, method] of [['', 'GET'], ['/load', 'POST'], ['/clock', 'POST'], ['', 'DELETE']] as const) {
      expect((await person(path, method)).status, `${method} ${path}`).toBe(401);
    }
  });

  it('load, start, pause, set position, read and end', async () => {
    expect(await (await person('')).json()).toEqual({ screening: null });
    const loaded = await (await person('/load', 'POST', { title: 'Echo and Sam', subtitles: SRT })).json() as any;
    expect(loaded.screening).toMatchObject({ title: 'Echo and Sam', status: 'paused', positionMs: 0, durationMs: 11_000 });
    expect(((await (await person('/clock', 'POST', { action: 'seek', positionMs: 4000 })).json()) as any).screening.positionMs).toBe(4000);
    expect(((await (await person('/clock', 'POST', { action: 'start' })).json()) as any).screening.status).toBe('playing');
    expect(((await (await person('/clock', 'POST', { action: 'pause' })).json()) as any).screening.status).toBe('paused');
    expect((await person('/clock', 'POST', { action: 'seek' })).status).toBe(400);
    expect(await (await person('', 'DELETE')).json()).toEqual({ screening: null });
    expect((await person('/clock', 'POST', { action: 'start' })).status).toBe(404);
  });

  it('refuses a subtitle file over the cap with a sentence', async () => {
    const r = await person('/load', 'POST', { title: 'Big', subtitles: 'x'.repeat(1_000_001) });
    expect(r.status).toBe(413);
    expect(((await r.json()) as any).message).toMatch(/over 1 MB/);
    expect(await (await person('')).json()).toEqual({ screening: null });
  });
});

describe('the companion\'s routes', () => {
  it('are internal-only: no token, or a wrong one, is a 404', async () => {
    expect((await companion('', 'GET', undefined, null)).status).toBe(404);
    expect((await companion('/scene', 'GET', undefined, 'wrong')).status).toBe(404);
    expect((await companion('/clock', 'POST', { action: 'start' }, null)).status).toBe(404);
  });

  it('read state, the scene and since, and never past the clock', async () => {
    await person('/load', 'POST', { title: 'Echo and Sam', subtitles: SRT });
    await companion('/clock', 'POST', { action: 'seek', positionMs: 5000 });
    expect(((await (await companion('')).json()) as any).screening.positionMs).toBe(5000);
    const scene = await (await companion('/scene?lookbackMs=300000')).json() as any;
    expect(scene.cues.map((c: any) => c.text)).toEqual(['First line.']);
    const since = await (await companion('/since')).json() as any;
    expect(since.cues.map((c: any) => c.text)).toEqual(['First line.']);
  });

  it('never hand the companion a number past the clock: no runtime, no count, no end of a cue still on screen', async () => {
    const film = '1\n00:00:01,000 --> 00:00:08,000\nOpening.\n\n2\n02:10:00,000 --> 02:10:02,000\nThe ending.\n';
    await person('/load', 'POST', { title: 'Echo and Sam', subtitles: film });
    const seen = [await (await companion('/clock', 'POST', { action: 'seek', positionMs: 6000 })).json()];
    for (const path of ['', '/scene?lookbackMs=300000', '/since']) seen.push(await (await companion(path)).json());
    const numbers: number[] = [];
    const walk = (v: unknown): void => { if (typeof v === 'number') numbers.push(v); else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
    walk(seen);
    expect(numbers.length).toBeGreaterThan(4);
    expect(Math.max(...numbers)).toBeLessThanOrEqual(6000);
  });

  it('write the clock only while the app-write switch is on; reads stay open', async () => {
    await person('/load', 'POST', { title: 'Echo and Sam', subtitles: SRT });
    h.appWrite = false;
    const denied = await companion('/clock', 'POST', { action: 'start' });
    expect(denied.status).toBe(403);
    expect(((await denied.json()) as any).error).toBe('app_write_off');
    expect(((await (await companion('')).json()) as any).screening.status).toBe('paused');
    expect((await companion('/scene')).status).toBe(200);
  });

  it('answer 404 with a sentence when nothing is loaded', async () => {
    const r = await companion('/scene');
    expect(r.status).toBe(404);
    expect(((await r.json()) as any).message).toMatch(/Nothing is loaded/);
  });
});
