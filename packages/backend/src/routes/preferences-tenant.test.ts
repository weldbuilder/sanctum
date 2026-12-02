// Tenant mode: the layout choice and the connect list are the operator's. A tenant cannot save either, and always reads the rooms.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import express from 'express';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

const h = vi.hoisted(() => ({ root: '', cfg: null as any, tenant: false }));
vi.mock('../config.js', async () => {
  const actual = await vi.importActual<typeof import('../config.js')>('../config.js');
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  h.root = mkdtempSync(join(tmpdir(), 'prefsave-'));
  const cfg = {
    identity: { user_name: 'Pat' },
    integrations: { browser_url: '', mind_cloud: { enabled: false, mcp_url: '', mind_id: '' } },
    server: { host: '127.0.0.1', port: 3099, db_path: ':memory:' }, auth: { password: '' }, agent: { model: 'file-model', model_autonomous: '' },
    discord: actual.normalizeDiscordConfig({}, '/srv/home', { warn: () => {} }),
  };
  h.cfg = cfg;
  return { ...actual, PROJECT_ROOT: h.root, getSanctumConfig: () => cfg };
});
vi.mock('../middleware/auth.js', async () => {
  const actual = await vi.importActual<typeof import('../middleware/auth.js')>('../middleware/auth.js');
  return { ...actual, authMiddleware: (_req: any, _res: any, next: () => void) => next() };
});

vi.mock('../tenancy/context.js', async () => {
  const actual = await vi.importActual<typeof import('../tenancy/context.js')>('../tenancy/context.js');
  return { ...actual, tenancyEnabled: () => h.tenant, tenantOrNull: () => null };
});

import router from './api.js';
import { initDb } from '../services/db.js';
import { updateAuthPreferences } from '../services/auth-preferences.js';
import { registerProcessFile } from '../tenancy/context.js';
import yaml from 'js-yaml';

const YAML = 'identity:\n  companion_name: FromFile\nagent:\n  model: file-model\n  model_autonomous: ""\ndiscord:\n  enabled: false\n';
let server: Server;
let base = '';
const app = express();
app.use(express.json());
app.use('/api', router);
const file = () => join(h.root, 'sanctum.yaml');
const put = (body: unknown) => fetch(`${base}/preferences`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const get = async (): Promise<any> => (await fetch(`${base}/preferences`)).json();

beforeAll(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await new Promise<void>((r) => { server = app.listen(0, '127.0.0.1', () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});
afterAll(async () => { await new Promise((r) => server.close(r)); });
beforeEach(() => {
  h.tenant = true;
  initDb(':memory:');
  updateAuthPreferences({ auth_mode: 'subscription', api_key: null, preferred_model: null, preferred_model_autonomous: null });
  writeFileSync(file(), YAML);
  registerProcessFile(() => ({ identity: { companion_name: 'FromFile' }, agent: { model: 'file-model', model_autonomous: '' }, discord: { enabled: false } }));
});
afterEach(() => { h.tenant = false; });

describe('preferences in tenant mode', () => {
  it('reports the rooms and an empty connect list, and says the layout choice is not offered', async () => {
    const draft = await get();
    expect(draft.ui.layout).toBe('rooms');
    expect(draft.ui.layout_choice).toBe(false);
    expect(draft.security).toEqual({ connect_allow: [] });
  });

  it('reports the rooms even when the tenant file already says phone, and a connect list the operator never set', async () => {
    writeFileSync(file(), YAML + 'ui:\n  layout: phone\nsecurity:\n  connect_allow:\n    - https://a.example.com\n');
    const draft = await get();
    expect(draft.ui.layout).toBe('rooms');
    expect(draft.ui.layout_choice).toBe(false);
    expect(draft.security.connect_allow).toEqual([]);
  });

  it('refuses to save the phone layout, and writes nothing', async () => {
    const r = await put({ ui: { layout: 'phone' } });
    expect(r.status).toBe(400);
    expect(((await r.json()) as any).error).toMatch(/ui\.layout/);
    expect(readFileSync(file(), 'utf8')).toBe(YAML);
  });

  it('refuses to save a connect list, and writes nothing; an empty list is an echo and changes nothing', async () => {
    const r = await put({ security: { connect_allow: ['https://a.example.com'] } });
    expect(r.status).toBe(400);
    expect(((await r.json()) as any).error).toMatch(/security\.connect_allow/);
    expect(readFileSync(file(), 'utf8')).toBe(YAML);
    const echo = await put({ security: { connect_allow: [] }, ui: { layout: 'rooms' } });
    expect(echo.status).toBe(200);
    expect(readFileSync(file(), 'utf8')).toBe(YAML);
  });

  it('still saves what a tenant may save beside them (the hidden list)', async () => {
    const r = await put({ ui: { hidden: ['mind'], layout: 'rooms' } });
    expect(r.status).toBe(200);
    expect((yaml.load(readFileSync(file(), 'utf8')) as any).ui).toEqual({ hidden: ['mind'] });
  });

  it('in single mode nothing changes: the choice is offered and a save goes through', async () => {
    h.tenant = false;
    const draft = await get();
    expect(draft.ui).toEqual({ hidden: [], layout: 'rooms' });
    expect((await put({ ui: { layout: 'phone' } })).status).toBe(200);
  });
});
