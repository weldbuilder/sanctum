// Skill library routes: the person's behind the session, the companion's behind the internal token; off means 404.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

const h = vi.hoisted(() => ({ root: '', on: true, appWrite: true }));
vi.mock('../config.js', () => ({
  PROJECT_ROOT: '/nonexistent-install',
  getSanctumConfig: () => ({
    auth: { password: 'pw' },
    agent: { cwd: join(h.root, 'home'), app_write: h.appWrite },
    hooks: { extra_write_paths: [] },
    skills: { library: h.on },
    server: { db_path: join(h.root, 'data', 'sanctum.db') },
  }),
}));
vi.mock('../services/db.js', () => ({
  getWebSession: (t: string) => (t === 'good' ? { expires_at: new Date(Date.now() + 3600_000).toISOString() } : null),
  createWebSession: () => {}, deleteExpiredSessions: () => {}, getConfig: () => null,
}));

import { skillLibraryInternalRouter, skillLibraryRouter } from './skills.js';

const TOKEN = 'test-internal-token-0123456789abcdef';
let server: Server;
let base = '';
beforeAll(async () => {
  process.env.INTERNAL_TOKEN = TOKEN;
  const app = express();
  app.use(express.json());
  app.use('/api/skill-library', skillLibraryRouter);
  app.use('/api/internal/skill-library', skillLibraryInternalRouter);
  await new Promise<void>((r) => { server = app.listen(0, '127.0.0.1', () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { delete process.env.INTERNAL_TOKEN; await new Promise((r) => server.close(r)); });
beforeEach(() => {
  h.root = mkdtempSync(join(tmpdir(), 'sanctum-skillroutes-'));
  h.on = true; h.appWrite = true;
  const dir = join(h.root, 'home', '.claude', 'skills', 'notes');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), '---\nname: notes\ndescription: keeps notes\n---\nbody');
});
afterEach(() => rmSync(h.root, { recursive: true, force: true }));

const call = (who: 'person' | 'companion' | 'nobody', method: string, path: string, body?: unknown) => {
  const prefix = who === 'companion' ? '/api/internal/skill-library' : '/api/skill-library';
  const auth: Record<string, string> = who === 'person' ? { cookie: 'sanctum_session=good' } : who === 'companion' ? { 'x-internal-token': TOKEN } : {};
  return fetch(`${base}${prefix}${path}`, { method, headers: { 'content-type': 'application/json', ...auth }, body: body === undefined ? undefined : JSON.stringify(body) });
};

describe('skill library routes', () => {
  it('a companion proposes, the person approves, the companion adopts and sees it with its tier, version and author', async () => {
    const p = await (await call('companion', 'POST', '/propose', { name: 'notes', note: 'useful' })).json();
    expect(p.result.proposal).toMatch(/^[0-9a-f-]{36}$/);
    const listed = await (await call('person', 'GET', '/')).json();
    expect(listed.result.proposals).toMatchObject([{ id: p.result.proposal, name: 'notes', companion: 'companion' }]);
    expect(listed.result.companion).toBe('companion'); // who this page adopts for
    expect((await call('person', 'POST', `/proposals/${p.result.proposal}/approve`)).status).toBe(200);
    expect((await call('companion', 'POST', '/adopt', { name: 'notes' })).status).toBe(200);
    const seen = await (await call('companion', 'GET', '/')).json();
    expect(seen.result.map((s: any) => [s.tier, s.name, s.version ?? null, s.shadowedBy ?? null])).toEqual([['shared', 'notes', 1, null], ['personal', 'notes', null, 'shared']]);
  });

  it('the internal token cannot approve, publish, roll back or retire: those routes need the person\'s session', async () => {
    const id = (await (await call('companion', 'POST', '/propose', { name: 'notes' })).json()).result.proposal;
    for (const path of [`/proposals/${id}/approve`, '/core', '/promote', '/rollback', '/retire']) {
      expect((await call('companion', 'POST', path, { from: 'notes', tier: 'shared', name: 'notes', version: 1 })).status).toBe(404); // no such internal route
      expect((await fetch(`${base}/api/skill-library${path}`, { method: 'POST', headers: { 'x-internal-token': TOKEN } })).status).toBe(401);
    }
    expect((await call('nobody', 'GET', '/')).status).toBe(401);
  });

  it('the companion\'s writes stop when app-write is off; every route is 404 while the flag is off', async () => {
    h.appWrite = false;
    expect((await call('companion', 'POST', '/propose', { name: 'notes' })).status).toBe(403);
    h.appWrite = true; h.on = false;
    expect((await call('person', 'GET', '/')).status).toBe(404);
    expect((await call('companion', 'GET', '/')).status).toBe(404);
  });

  it('refusals answer with their sentence', async () => {
    const r = await call('person', 'POST', '/rollback', { tier: 'core', name: 'notes', version: 3 });
    expect(r.status).toBe(404);
    expect((await r.json()).error).toBe('unknown');
    expect((await call('person', 'POST', '/core', { from: 'notes', name: 'Bad Name' })).status).toBe(400);
  });
});
