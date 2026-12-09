// `res shelf ...` reaches the companion's door: the method, the path under /api/internal/shelf, the token, and the JSON file as the body.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer, type Server } from 'node:http';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';

const RES = fileURLToPath(new URL('../../../tools/res.mjs', import.meta.url));
let server: Server;
let port = 0;
let dir = '';
let seen: Array<{ method?: string; url?: string; token?: string | string[]; body: unknown }> = [];

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'res-shelf-'));
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => { seen.push({ method: req.method, url: req.url, token: req.headers['x-internal-token'], body: raw ? JSON.parse(raw) : null }); res.setHeader('content-type', 'application/json'); res.end('{}'); });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  port = (server.address() as AddressInfo).port;
});
afterAll(async () => { await new Promise((r) => server.close(r)); rmSync(dir, { recursive: true, force: true }); });

const res = (...args: string[]) => new Promise<{ code: number; err: string }>((done) => {
  seen = [];
  execFile(process.execPath, [RES, ...args], { env: { ...process.env, SANCTUM_HOST: '127.0.0.1', SANCTUM_PORT: String(port), INTERNAL_TOKEN: 't' } }, (e: any, _out, err) => done({ code: e?.code ?? 0, err: String(err).trim() }));
});

describe('res shelf', () => {
  it('each verb reaches its internal route, with the JSON file as the body', async () => {
    const book = join(dir, 'book.json');
    const scene = join(dir, 'scene.json');
    writeFileSync(book, JSON.stringify({ title: 'The Night Market', genre: 'cozy gothic', bible: 'It\'s a market that moves.' }));
    writeFileSync(scene, JSON.stringify({ text: 'The gate is open.', choices: ['Go in'] }));
    const cases: Array<[string[], string, string, unknown]> = [
      [['shelf'], 'GET', '/api/internal/shelf', null],
      [['shelf', 'read', 'B1'], 'GET', '/api/internal/shelf/books/B1', null],
      [['shelf', 'add', book], 'POST', '/api/internal/shelf/books', { title: 'The Night Market', genre: 'cozy gothic', bible: 'It\'s a market that moves.' }],
      [['shelf', 'scene', 'B1', scene], 'POST', '/api/internal/shelf/books/B1/scene', { text: 'The gate is open.', choices: ['Go in'] }],
      [['shelf', 'finish', 'B1'], 'POST', '/api/internal/shelf/books/B1/finish', {}],
    ];
    for (const [args, method, url, body] of cases) {
      expect((await res(...args)).code, args.join(' ')).toBe(0);
      expect(seen).toEqual([{ method, url, token: 't', body }]);
    }
  });

  it('a missing file or a missing id is refused without calling the server', async () => {
    expect((await res('shelf', 'scene', 'B1', join(dir, 'none.json'))).err).toMatch(/Could not read JSON/);
    expect((await res('shelf', 'scene', 'B1')).err).toMatch(/^Usage: res shelf/);
    for (const content of ['null', '0', 'false', '[]']) { // valid JSON that is not an object
      const file = join(dir, 'odd.json');
      writeFileSync(file, content);
      const refused = await res('shelf', 'add', file);
      expect(refused.code, content).not.toBe(0);
      expect(refused.err, content).toMatch(/must hold a JSON object/);
    }
    expect(seen).toEqual([]);
  });
});
