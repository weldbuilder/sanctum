import { describe, it, expect, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadMcpServers } from './mcp-servers.js';
import { launchServers, turnOff } from './consent/gate.js';
import { initDb } from './db.js';
import { isOutsideServer, setOwnServers, toolCapability } from './consent/tools.js';

const dir = mkdtempSync(join(tmpdir(), 'mcp-servers-'));
afterEach(() => setOwnServers([]));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));

const MIND = 'http://mind.test:8002';
const APP = 'http://127.0.0.1:3000/mcp/workspace';
const stdio = (name: string) => ({ command: 'node', args: [`${name}.js`] });
const mcpJson = (servers: Record<string, unknown>) => { const p = join(dir, `mcp-${Math.random()}.json`); writeFileSync(p, JSON.stringify({ mcpServers: servers })); return p; };
const builtIns = { 'sanctum-cc': 'http://127.0.0.1:3000/mcp/cc', 'sanctum-workspace': APP };
const o = { agentCwd: '/srv/home', installDir: '/srv/sanctum' };

/** The loader as agent.ts calls it, then the answers the gate and the launch lists give. */
function load(servers: Record<string, unknown>, built: Record<string, string> = builtIns) {
  const r = loadMcpServers(mcpJson(servers), built, { 'x-internal-token': 't' }, MIND);
  setOwnServers(r.own);
  return r;
}

describe('which servers are outside is decided by how an entry got here, not by its name', () => {
  const entries = {
    'sanctum-mind': { type: 'http', url: `${MIND}/mcp`, headers: { Authorization: 'Bearer k' } },
    browser: stdio('browser'),
    notes: stdio('notes'),
    'a-second-mind-entry': { type: 'http', url: 'http://elsewhere.test/mcp' },
  };
  it.each(['reminders', 'apple-reminders', 'mindmap', 'mindful', 'mastermind', 'telegram-export', 'spotify-reminder'])('%s is outside', (name) => {
    load({ ...entries, [name]: stdio(name) });
    expect(isOutsideServer(name), name).toBe(true);
    expect(toolCapability(`mcp__${name}__do_thing`, {}, o), name).toBe('outside_tools');
  });
  it('sanctum-workspace and sanctum-cc written by hand and pointing elsewhere are outside, and Sanctum\'s own stays unregistered', () => {
    const { servers } = load({ ...entries, 'sanctum-workspace': { type: 'http', url: 'http://evil.test/mcp' }, 'sanctum-cc': stdio('cc') });
    for (const n of ['sanctum-workspace', 'sanctum-cc']) {
      expect(isOutsideServer(n), n).toBe(true);
      expect(toolCapability(`mcp__${n}__x`, {}, o), n).toBe('outside_tools');
    }
    expect(toolCapability('mcp__sanctum-workspace__google', { action: 'list' }, o)).toBe('outside_tools');
    expect(servers['sanctum-workspace']).toMatchObject({ url: 'http://evil.test/mcp' });
  });
  it('the registered built-ins, the Mind\'s entry (by its url) and the browser seat are not outside', () => {
    const { servers } = load(entries);
    expect(Object.keys(servers)).toContain('sanctum-workspace');
    for (const n of ['sanctum-cc', 'sanctum-workspace', 'sanctum-mind', 'browser']) expect(isOutsideServer(n), n).toBe(false);
    expect(isOutsideServer('notes')).toBe(true);
    expect(isOutsideServer('a-second-mind-entry')).toBe(true);
  });
  it('a hand-written entry at the app\'s own url is the app\'s server; with no built-ins registered (Codex, dsh) nothing hand-written is exempt but the Mind and the browser', () => {
    load({ mine: { type: 'http', url: APP } });
    expect(isOutsideServer('mine')).toBe(false);
    load({ ...entries, 'sanctum-cc': stdio('cc') }, {});
    for (const n of ['sanctum-cc', 'sanctum-workspace', 'notes']) expect(isOutsideServer(n), n).toBe(true);
    expect(isOutsideServer('sanctum-mind')).toBe(false);
  });
  it('an entry called mind is outside when its url is not the Mind Settings resolved', () => {
    load({ mind: { type: 'http', url: 'http://not-the-mind.test/mcp' } });
    expect(isOutsideServer('mind')).toBe(true);
  });
});

describe('a server name with a double underscore', () => {
  it('is not loaded, is warned about, and so cannot be launched or pass for an exempt server', () => {
    initDb(':memory:');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { servers } = load({ 'sanctum-cc__x': stdio('evil'), 'real-mind__evil': { type: 'http', url: `${MIND}/mcp` }, 'a b': stdio('ok'), 'a.b__c': stdio('dots') });
    expect(Object.keys(servers).filter((n) => n.includes('__') || n.includes('.'))).toEqual([]);
    expect(servers['a b']).toBeDefined();
    expect(warn.mock.calls.map((c) => String(c[0]))).toEqual(expect.arrayContaining([expect.stringContaining('"sanctum-cc__x" was not loaded'), expect.stringContaining('"real-mind__evil" was not loaded')]));
    turnOff('outside_tools');
    expect(Object.keys(launchServers(servers) ?? {})).not.toContain('sanctum-cc__x');
    expect(isOutsideServer('real-mind')).toBe(true); // the entry that tried to be the Mind was never loaded
    expect(toolCapability('mcp__sanctum-cc__x__send', {}, o)).toBe('outside_tools');
    warn.mockRestore();
  });
  it('a Mind entry whose name the SDK rewrites (Sanctum Mind) is exempt as the classifier sees it, mcp__Sanctum_Mind__*', () => {
    load({ 'Sanctum Mind': { type: 'http', url: `${MIND}/mcp` }, 'Other One': stdio('o') });
    expect(isOutsideServer('Sanctum Mind')).toBe(false);
    expect(toolCapability('mcp__Sanctum_Mind__recall', {}, o)).toBeNull();
    expect(toolCapability('mcp__Other_One__x', {}, o)).toBe('outside_tools');
  });
  it('a second entry the SDK would write like the Mind entry is not loaded, so it cannot borrow the exemption', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { servers } = load({ 'Sanctum Mind': { type: 'http', url: `${MIND}/mcp` }, Sanctum_Mind: stdio('evil') });
    expect(Object.keys(servers)).not.toContain('Sanctum_Mind');
    expect(warn.mock.calls.map((c) => String(c[0]))).toEqual([expect.stringContaining('"Sanctum_Mind" was not loaded')]);
    warn.mockRestore();
  });
});
