import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

const h = vi.hoisted(() => ({ authed: true }));
vi.mock('../middleware/auth.js', async () => {
  const actual = await vi.importActual<typeof import('../middleware/auth.js')>('../middleware/auth.js');
  return { ...actual, authMiddleware: (_req: unknown, res: any, next: () => void) => (h.authed ? next() : res.status(401).json({ error: 'unauthorized' })) };
});
import { clientErrorsRouter, clientErrorLine, cleanRoute, cleanStack } from './client-errors.js';
import { authMiddleware } from '../middleware/auth.js';

let server: Server; let base = '';
const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
beforeAll(async () => {
  const app = express(); app.use(express.json({ limit: '10mb' })); app.use('/api/client-errors', authMiddleware, clientErrorsRouter);
  await new Promise<void>((r) => { server = app.listen(0, '127.0.0.1', () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/client-errors`;
});
afterAll(async () => { await new Promise((r) => server.close(r)); });
beforeEach(() => { warn.mockClear(); h.authed = true; });
const post = (body: unknown) => fetch(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

describe('line shaping', () => {
  it('keeps the path only, the message cut to 200, and at most 20 stack lines', () => {
    expect(cleanRoute('/files?name=Sam#x')).toBe('/files');
    expect(cleanRoute('https://evil.example/x')).toBe('unknown');
    const stack = Array.from({ length: 30 }, (_, i) => `at fn${i} (app.js:${i})`).join('\n');
    expect(cleanStack(stack).split(' | ')).toHaveLength(20);
    const line = clientErrorLine({ route: '/mind', message: 'x'.repeat(500), stack, extra: 'private words' });
    expect(line.startsWith('[client-error] route=/mind message="')).toBe(true);
    expect(line).not.toContain('private words');
    expect(line).not.toContain('fn20');
    expect(line.includes('\n')).toBe(false);
    expect(line.match(/x+/)![0].length).toBe(200);
  });
});

describe('POST /api/client-errors', () => {
  it('needs the session', async () => {
    h.authed = false;
    expect((await post({ route: '/files', message: 'boom' })).status).toBe(401);
    expect(warn).not.toHaveBeenCalled();
  });
  it('logs one line and answers 204', async () => {
    const res = await post({ route: '/files', message: 'boom' });
    expect(res.status).toBe(204);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toBe('[client-error] route=/files message="boom"');
  });
  it('takes a deeply nested message or route as text-less, logging one line (no crash)', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const deep = '['.repeat(100_000) + ']'.repeat(100_000);
    for (const field of ['message', 'route']) {
      warn.mockClear();
      const res = await fetch(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body: `{"route":"/files","message":"x","${field}":${deep}}` });
      expect(res.status, field).toBe(204);
      expect(warn).toHaveBeenCalledTimes(1);
    }
    expect(err).not.toHaveBeenCalled();
  });
  it('limits reports to ten a minute', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) codes.push((await post({ route: '/home', message: 'again' })).status);
    expect(codes.filter((c) => c === 429).length).toBeGreaterThan(0);
  });
});
