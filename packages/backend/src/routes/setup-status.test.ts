// GET /api/setup-status: session auth, and the list comes from the sources (swapped here for fixed facts).
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

const h = vi.hoisted(() => ({ authed: true }));
vi.mock('../config.js', async () => {
  const actual = await vi.importActual<typeof import('../config.js')>('../config.js');
  const cfg = { agent: { provider: 'claude' }, revien: { enabled: false, url: 'http://127.0.0.1:1' }, auth: { password: 'x' }, voice: {}, integrations: {}, identity: {} };
  return { ...actual, getSanctumConfig: () => cfg };
});
vi.mock('../middleware/auth.js', async () => {
  const actual = await vi.importActual<typeof import('../middleware/auth.js')>('../middleware/auth.js');
  return { ...actual, authMiddleware: (_req: unknown, res: any, next: () => void) => (h.authed ? next() : res.status(401).json({ error: 'unauthorized' })) };
});
vi.mock('../services/setup-status.js', async () => ({
  ...(await vi.importActual<typeof import('../services/setup-status.js')>('../services/setup-status.js')),
  liveSources: () => ({ pushConfigured: () => false, channel: () => ({ service: false, connected: false }), revienUp: async () => false, identityBlanks: () => null }),
}));
vi.mock('../services/mind-watchdog.js', () => ({ getMindWatchdog: () => ({ current: async () => ({ state: 'off' }) }) }));

import { setupStatusRouter } from './setup-status.js';
import { authMiddleware } from '../middleware/auth.js';

let server: Server; let base = '';
beforeAll(async () => {
  const app = express(); app.use('/api/setup-status', authMiddleware, setupStatusRouter);
  await new Promise<void>((r) => { server = app.listen(0, '127.0.0.1', () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/setup-status`;
});
afterAll(async () => { await new Promise((r) => server.close(r)); });

describe('GET /api/setup-status', () => {
  it('needs the session', async () => {
    h.authed = false;
    expect((await fetch(base)).status).toBe(401);
    h.authed = true;
  });
  it('answers { items } with the five fields on each, and a fresh install shows its needs, not its extras', async () => {
    const body = await (await fetch(base)).json() as { items: Array<Record<string, unknown>> };
    expect(Object.keys(body)).toEqual(['items', 'voice_typing']); // voice_typing is additional: what dictation needs
    for (const i of body.items) expect(Object.keys(i).sort()).toEqual(['hint', 'id', 'label', 'settings_tab', 'state']);
    const st = Object.fromEntries(body.items.map((i) => [i.id, i.state]));
    expect(st).toMatchObject({ pictures: 'needs_setup', mind: 'needs_setup', browser: 'needs_setup', voice: 'off', discord: 'off', telegram: 'off', google: 'off', push: 'off', password: 'ready' });
  });
});
