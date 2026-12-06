import { describe, it, expect } from 'vitest';
import { setupItems, revienReachable, _resetRevienCache, type SetupFacts } from './setup-status.js';

const READY: SetupFacts = {
  pictures: 'offered', voice: { enabled: true, keys: true, typing: { switch: 'unset', speechKey: true } }, stickers: 2, references: 1,
  memory: { choice: 'sanctum', revienUp: null }, mind: 'ok', browser: true,
  discord: { enabled: true, token: true, service: true, connected: true },
  telegram: { enabled: true, token: true, service: true, connected: true },
  google: { configured: true, accounts: 1, broken: false }, push: true, summarizerProblems: 0,
  fallback: { chosen: true, ready: true }, identityBlanks: [], password: true,
};
const by = (f: Partial<SetupFacts>, id: string) => setupItems({ ...READY, ...f }).find((i) => i.id === id)!;
const state = (f: Partial<SetupFacts>, id: string) => by(f, id).state;

describe('setupItems', () => {
  it('lists every item once, each with a one-sentence hint', () => {
    const items = setupItems(READY);
    expect(items.map((i) => i.id)).toEqual(['pictures', 'voice', 'stickers', 'references', 'memory', 'mind', 'browser', 'discord', 'telegram', 'google', 'push', 'summarizer', 'fallback_brain', 'identity', 'password']);
    for (const i of items) { expect(i.hint.length).toBeGreaterThan(5); expect(i.hint.split(/[.!?]\s/).length).toBe(1); }
    expect(items.every((i) => i.state === 'ready')).toBe(true);
  });

  it('pictures: ready, needs setup, or off when app writes are off', () => {
    expect(state({}, 'pictures')).toBe('ready');
    expect(state({ pictures: 'not_configured' }, 'pictures')).toBe('needs_setup');
    expect(state({ pictures: 'app_write_off' }, 'pictures')).toBe('off');
  });

  it('voice: the state and the sentence for each of the four combinations of the switch and the ElevenLabs keys (what the rooms read)', () => {
    const item = (enabled: boolean, keys: boolean) => by({ voice: { enabled, keys, typing: { switch: 'unset', speechKey: true } } }, 'voice');
    expect([item(true, true).state, item(true, true).hint]).toEqual(['ready', 'Voice is on.']);
    expect([item(true, false).state, item(true, false).hint]).toEqual(['needs_setup', 'Voice is switched on but is missing its ElevenLabs key or voice id.']);
    expect([item(false, true).state, item(false, true).hint]).toEqual(['off', 'Voice has its keys but is switched off.']);
    expect([item(false, false).state, item(false, false).hint]).toEqual(['off', 'Voice is not set up.']);
    expect(item(true, true).settings_tab).toBe('channels');
  });
  it('voice: needs setup only once it is switched on without its keys', () => {
    expect(state({ voice: { enabled: true, keys: false, typing: { switch: 'unset', speechKey: true } } }, 'voice')).toBe('needs_setup');
    expect(state({ voice: { enabled: false, keys: false, typing: { switch: 'unset', speechKey: true } } }, 'voice')).toBe('off');
    expect(state({ voice: { enabled: false, keys: true, typing: { switch: 'unset', speechKey: true } } }, 'voice')).toBe('off');
  });

  it('stickers and references: counts; references wait for pictures', () => {
    expect(state({ stickers: 0 }, 'stickers')).toBe('off');
    expect(by({ stickers: 0 }, 'stickers').settings_tab).toBeNull();
    expect(state({ references: 0 }, 'references')).toBe('needs_setup');
    expect(state({ references: 0, pictures: 'not_configured' }, 'references')).toBe('off');
    expect(state({ references: 0, pictures: 'app_write_off' }, 'references')).toBe('off');
  });

  it('memory: none is off; Revien down is degraded, up is ready; the other choices are ready', () => {
    expect(state({ memory: { choice: 'none', revienUp: null } }, 'memory')).toBe('off');
    expect(state({ memory: { choice: 'revien', revienUp: false } }, 'memory')).toBe('degraded');
    expect(state({ memory: { choice: 'revien', revienUp: true } }, 'memory')).toBe('ready');
    expect(state({ memory: { choice: 'harness', revienUp: null } }, 'memory')).toBe('ready');
  });

  it('mind: not set up is needs_setup, a failing one is degraded, a slow one is degraded', () => {
    expect(state({ mind: 'off' }, 'mind')).toBe('needs_setup');
    expect(state({ mind: 'incomplete' }, 'mind')).toBe('needs_setup');
    for (const m of ['offline', 'unauthorized', 'forbidden', 'slow'] as const) expect(state({ mind: m }, 'mind')).toBe('degraded');
  });

  it('browser, summarizer, fallback brain and password', () => {
    expect(state({ browser: false }, 'browser')).toBe('needs_setup');
    expect(state({ summarizerProblems: 1 }, 'summarizer')).toBe('needs_setup');
    expect(state({ fallback: { chosen: false, ready: false } }, 'fallback_brain')).toBe('off');
    expect(state({ fallback: { chosen: true, ready: false } }, 'fallback_brain')).toBe('needs_setup');
    for (const fb of [{ chosen: false, ready: false }, { chosen: true, ready: false }, { chosen: true, ready: true }]) expect(by({ fallback: fb }, 'fallback_brain').settings_tab).toBeNull();
    expect(by({ fallback: { chosen: true, ready: false } }, 'fallback_brain').hint).toContain('agent.fallback in sanctum.yaml');
    expect(state({ password: false }, 'password')).toBe('needs_setup');
  });

  it('discord and telegram: off, needs setup, degraded, ready', () => {
    for (const id of ['discord', 'telegram'] as const) {
      expect(state({ [id]: { enabled: false, token: false, service: false, connected: false } }, id)).toBe('off');
      expect(state({ [id]: { enabled: false, token: true, service: false, connected: false } }, id)).toBe('off');
      expect(state({ [id]: { enabled: true, token: false, service: false, connected: false } }, id)).toBe('needs_setup');
      expect(state({ [id]: { enabled: true, token: true, service: true, connected: false } }, id)).toBe('degraded');
      expect(state({ [id]: { enabled: true, token: true, service: false, connected: false } }, id)).toBe('degraded');
    }
  });

  it('identity: blanks need setup (first three quoted), none or no folder is ready', () => {
    const i = by({ identityBlanks: ['a', 'b', 'c', 'd'] }, 'identity');
    expect(i.state).toBe('needs_setup');
    expect(i.hint).toBe("Your companion's identity file still has blanks to fill in.");
    expect(i.settings_tab).toBe('you');
    expect(i.blanks).toEqual(['a', 'b', 'c']);
    expect(state({ identityBlanks: [] }, 'identity')).toBe('ready');
    expect(state({ identityBlanks: null }, 'identity')).toBe('ready');
  });

  it('google and push', () => {
    expect(state({ google: { configured: false, accounts: 0, broken: false } }, 'google')).toBe('off');
    expect(state({ google: { configured: true, accounts: 0, broken: false } }, 'google')).toBe('needs_setup');
    expect(state({ google: { configured: true, accounts: 1, broken: true } }, 'google')).toBe('degraded');
    expect(state({ push: false }, 'push')).toBe('off');
    expect(by({}, 'google').settings_tab).toBe('status'); // the Google card lives on the Status tab
    expect(by({ push: false }, 'push').settings_tab).toBeNull();
    expect(by({ push: false }, 'push').hint).toContain('.env');
  });
});

describe('revienReachable', () => {
  it('asks once per 30 seconds and remembers the answer', async () => {
    _resetRevienCache();
    let t = 1000; let calls = 0;
    const probe = async () => { calls++; return calls === 1; };
    expect(await revienReachable('http://r', () => t, probe)).toBe(true);
    t += 29_000;
    expect(await revienReachable('http://r', () => t, probe)).toBe(true);
    expect(calls).toBe(1);
    t += 2000;
    expect(await revienReachable('http://r', () => t, probe)).toBe(false);
    expect(calls).toBe(2);
  });
});
