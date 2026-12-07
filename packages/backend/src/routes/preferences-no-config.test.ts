// GET /api/preferences with no sanctum.yaml answers 404 { error: 'no_config', message: 'Run setup first' }, not a 200 that looks like data.
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

vi.mock('../config.js', async () => {
  const actual = await vi.importActual<typeof import('../config.js')>('../config.js');
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const root = mkdtempSync(join(tmpdir(), 'noconfig-')); // no sanctum.yaml in it
  return { ...actual, PROJECT_ROOT: root, getSanctumConfig: () => ({ identity: {}, integrations: {}, server: {}, auth: {}, agent: {} }) };
});
vi.mock('../middleware/auth.js', async () => {
  const actual = await vi.importActual<typeof import('../middleware/auth.js')>('../middleware/auth.js');
  return { ...actual, authMiddleware: (_req: any, _res: any, next: () => void) => next() };
});
import router from './api.js';

let server: Server; let base = '';
beforeAll(async () => {
  const app = express(); app.use(express.json()); app.use('/api', router);
  await new Promise<void>((r) => { server = app.listen(0, '127.0.0.1', () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});
afterAll(async () => { await new Promise((r) => server.close(r)); });

describe('no config file', () => {
  it('GET /preferences is a 404 no_config', async () => {
    const res = await fetch(`${base}/preferences`);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'no_config', message: 'Run setup first' });
  });
});
