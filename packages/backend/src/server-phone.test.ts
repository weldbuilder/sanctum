// The real server, started the way `npm start` starts it (single mode, a scratch folder, no provider key, the orchestrator off), for what the phone layout changed
// at the edges: an unknown /api path answers JSON 404, /p/ is served ahead of the rooms catch-all, and the page's connect-src carries security.connect_allow and nothing else.
import { describe, it, expect } from 'vitest';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const backendDir = resolve(here, '..');
const projectRoot = resolve(here, '..', '..', '..');
const PROVIDER_KEYS = ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'DEEPSEEK_API_KEY', 'MIND_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'CODEX_API_KEY', 'GROQ_API_KEY', 'ELEVENLABS_API_KEY', 'ELEVENLABS_VOICE_ID', 'HUME_API_KEY', 'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'APP_PASSWORD', 'INTERNAL_TOKEN'];

function freePort(): Promise<number> {
  return new Promise((ok, fail) => {
    const s = createServer();
    s.once('error', fail);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address() as { port: number }; s.close(() => ok(port)); });
  });
}

async function withServer<T>(extraYaml: string[], run: (base: string, stdout: () => string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), 'sanctum-phone-'));
  const port = await freePort();
  const yamlText = ['orchestrator:', '  enabled: false', `  wake_prompts_dir: ${JSON.stringify(join(dir, 'wakes'))}`, `  wake_prompts_path: ${JSON.stringify(join(dir, 'wake.md'))}`,
    'identity:', `  ledger_dir: ${JSON.stringify(join(dir, 'identity'))}`, 'plugins:', `  ledger_dir: ${JSON.stringify(join(dir, 'plugins'))}`, ...extraYaml, ''].join('\n');
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !PROVIDER_KEYS.includes(k)) env[k] = v;
  for (const k of Object.keys(env)) if (/^(AGENT_|DSH_|PORT$|HOST$|TZ$|DB_PATH$|DISCORD_|TELEGRAM_|GOOGLE_)/i.test(k)) delete env[k];
  Object.assign(env, { DB_PATH: join(dir, 'data', 'sanctum.db'), AGENT_CWD: join(dir, 'home'), PORT: String(port), HOST: '127.0.0.1', NODE_ENV: 'development', APP_PASSWORD: 'phone-test-password', SANCTUM_BOOT_ROOT: projectRoot, SANCTUM_BOOT_YAML: yamlText });
  const child = spawn(process.execPath, ['--import', 'tsx', '--import', pathToFileURL(join(here, 'test-helpers', 'boot-config-preload.mjs')).href, 'src/server.ts'], { cwd: backendDir, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  const exited = new Promise<void>((done) => child.once('exit', () => done()));
  try {
    await new Promise<void>((ok, fail) => {
      const timer = setTimeout(() => fail(new Error(`no listen line within 60s\n${out}`)), 60_000);
      child.stdout!.on('data', (d) => { out += String(d); if (out.includes('Companion: ')) { clearTimeout(timer); ok(); } });
      child.stderr!.on('data', (d) => { out += String(d); });
      child.once('exit', (code) => { clearTimeout(timer); fail(new Error(`server exited (${code}) before listening\n${out}`)); });
    });
    return await run(`http://127.0.0.1:${port}`, () => out);
  } finally {
    child.kill();
    await exited;
    rmSync(dir, { recursive: true, force: true });
  }
}

const csp = (r: Response) => r.headers.get('content-security-policy') ?? '';
const directive = (policy: string, name: string) => (policy.split(';').map((s) => s.trim()).find((s) => s.startsWith(`${name} `)) ?? '').split(/\s+/).slice(1);

describe('the real server and the phone layout', () => {
  it('answers an unknown /api path with JSON 404 (any method, with a session; without one the gate still says 401), leaves real routes alone, and serves /p/ ahead of the rooms catch-all', async () => {
    await withServer([], async (base) => {
      // Signed out, the main router's own gate answers first, as it always did.
      expect((await fetch(`${base}/api/no-such-route`)).status).toBe(401);
      const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'phone-test-password' }) });
      expect(login.status).toBe(200);
      const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0];
      expect(cookie).toContain('sanctum_session=');
      for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) {
        const r = await fetch(`${base}/api/no-such-route`, { method, headers: { 'content-type': 'application/json', cookie }, body: method === 'GET' ? undefined : '{}' });
        expect(r.status, method).toBe(404);
        expect(r.headers.get('content-type') ?? '').toContain('application/json');
        expect(await r.json()).toEqual({ error: 'not_found' });
      }
      // With a session the compat routes answer.
      const companions = await (await fetch(`${base}/api/companions`, { headers: { cookie } })).json() as any;
      expect(companions.companions).toHaveLength(1);
      expect(((await (await fetch(`${base}/api/app-settings`, { headers: { cookie } })).json()) as any).keepsLinkedFiles).toBe(false);
      expect((await fetch(`${base}/api/health`)).status).toBe(200);
      expect(((await (await fetch(`${base}/api/auth/check`)).json()) as any).authenticated).toBe(false);
      expect((await fetch(`${base}/api/companions`)).status).toBe(401); // a compat route is behind the session
      expect((await fetch(`${base}/api/app-settings`)).status).toBe(401);

      const phone = await fetch(`${base}/p/`);
      const built = existsSync(join(projectRoot, 'packages', 'phone', 'build', 'index.html'));
      if (built) {
        expect(phone.status).toBe(200);
        expect(await phone.text()).toContain('<title>Sanctum</title>');
        expect((await fetch(`${base}/p/some/route`)).status).toBe(200);
        expect(await (await fetch(`${base}/p/assets/nope.js`)).text()).not.toContain('<title>');
      } else {
        expect(phone.status).toBe(404);
        expect(await phone.text()).toContain('has not been built');
      }
      expect(csp(phone)).toContain("default-src 'self'");
    });
  }, 90_000);

  it('adds security.connect_allow to connect-src and to nothing else; a bad entry is dropped alone with one line in the log', async () => {
    await withServer(['security:', '  connect_allow:', '    - https://api.example.com', '    - http://insecure.example.com', '    - "https://*.wild.example.com"', '    - https://cdn.example.org'], async (base, stdout) => {
      const policy = csp(await fetch(`${base}/api/health`));
      const connect = directive(policy, 'connect-src');
      expect(connect).toContain("'self'");
      expect(connect).toContain('https://api.example.com');
      expect(connect).toContain('https://cdn.example.org');
      expect(connect.join(' ')).not.toMatch(/insecure|wild/);
      for (const other of ['default-src', 'script-src', 'style-src', 'img-src', 'font-src', 'media-src', 'frame-src', 'worker-src']) {
        expect(directive(policy, other).join(' '), other).not.toContain('example');
      }
      expect(stdout()).toContain('security.connect_allow: ignoring "http://insecure.example.com", "https://*.wild.example.com"');
    });
  }, 90_000);

  it('ships with the list empty: the policy is what it always was', async () => {
    await withServer([], async (base) => {
      const connect = directive(csp(await fetch(`${base}/api/health`)), 'connect-src');
      expect(connect.filter((s) => s.startsWith('https:'))).toEqual([]);
      expect(connect).toContain("'self'");
    });
  }, 90_000);
});
