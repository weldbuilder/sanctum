// `res screening` verbs reach the internal routes: reads as GETs, the clock as a POST with the position in milliseconds.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer, type Server } from 'node:http';
import { execFile } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';

const RES = fileURLToPath(new URL('../../../tools/res.mjs', import.meta.url));
let server: Server;
let port = 0;
let seen: { method?: string; url?: string; body: any }[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => { seen.push({ method: req.method, url: req.url, body: JSON.parse(raw || '{}') }); res.setHeader('content-type', 'application/json'); res.end('{}'); });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  port = (server.address() as AddressInfo).port;
});
afterAll(async () => { await new Promise((r) => server.close(r)); });

const res = (...args: string[]) => new Promise<{ code: number; err: string }>((done) => {
  seen = [];
  execFile(process.execPath, [RES, ...args], { env: { ...process.env, SANCTUM_HOST: '127.0.0.1', SANCTUM_PORT: String(port), INTERNAL_TOKEN: 't' } }, (e: any, _out, err) => done({ code: e?.code ?? 0, err: String(err).trim() }));
});

describe('res screening', () => {
  it('reads state, the scene (seconds become milliseconds) and since', async () => {
    await res('screening');
    expect(seen[0]).toMatchObject({ method: 'GET', url: '/api/internal/screening' });
    await res('screening', 'scene', '30');
    expect(seen[0]).toMatchObject({ method: 'GET', url: '/api/internal/screening/scene?lookbackMs=30000' });
    await res('screening', 'since');
    expect(seen[0]).toMatchObject({ method: 'GET', url: '/api/internal/screening/since' });
  });

  it('starts, pauses and seeks (m:ss, h:mm:ss or seconds)', async () => {
    await res('screening', 'start');
    expect(seen[0]).toMatchObject({ method: 'POST', url: '/api/internal/screening/clock', body: { action: 'start' } });
    await res('screening', 'pause');
    expect(seen[0].body).toEqual({ action: 'pause' });
    await res('screening', 'seek', '42:10');
    expect(seen[0].body).toEqual({ action: 'seek', positionMs: 2_530_000 });
    await res('screening', 'seek', '1:02:30');
    expect(seen[0].body.positionMs).toBe(3_750_000);
    await res('screening', 'seek', '90');
    expect(seen[0].body.positionMs).toBe(90_000);
  });

  it('says the usage and sends nothing for anything that is not S, M:SS or H:MM:SS', async () => {
    for (const bad of ['soon', ' ', ':', '0x10', '1e3', '42:99', '1.5:30', '1:', '1:2:3', '1:60:00', '-5']) {
      const r = await res('screening', 'seek', bad);
      expect(r.code, bad).toBe(2);
      expect(r.err, bad).toContain('Usage: res screening seek 42:10');
    }
    expect((await res('screening', 'seek')).code).toBe(2);
    expect(seen).toEqual([]);
  });
});
