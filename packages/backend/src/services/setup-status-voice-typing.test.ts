// What the phone reads to decide about voice typing: whether voice.enabled was ever set (only an explicit false is "off"), and whether the
// speech-to-text key is there. The `voice` item that rooms read keeps its old meaning.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const src = { pushConfigured: () => false, channel: () => ({ service: false, connected: false }), revienUp: async () => false, identityBlanks: () => null };
const dirs: string[] = [];
afterEach(() => { vi.unstubAllEnvs(); for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

async function status(opts: { yamlVoice?: string; groq?: boolean }) {
  vi.resetModules();
  vi.stubEnv('GROQ_API_KEY', opts.groq ? 'stub-key' : '');
  vi.stubEnv('ELEVENLABS_API_KEY', '');
  vi.stubEnv('VOICE_ENABLED', '');
  const dir = mkdtempSync(join(tmpdir(), 'vt-'));
  dirs.push(dir);
  const file = join(dir, 'sanctum.yaml');
  writeFileSync(file, `identity: { companion_name: Echo, user_name: Sam }\n${opts.yamlVoice ?? ''}\n`);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  const config = await import('../config.js');
  config.loadConfig(file);
  const mod = await import('./setup-status.js');
  return mod.currentSetupStatus(src);
}

describe('voice_typing', () => {
  it('switch set to false: off, whatever the keys', async () => {
    expect((await status({ yamlVoice: 'voice: { enabled: false }', groq: true })).voice_typing).toEqual({ switch: 'off', speechKey: true });
    expect((await status({ yamlVoice: 'voice: { enabled: false }', groq: false })).voice_typing).toEqual({ switch: 'off', speechKey: false });
  });
  it('switch never set: unset (not off), with the speech key as it is', async () => {
    expect((await status({ groq: true })).voice_typing).toEqual({ switch: 'unset', speechKey: true });
    expect((await status({ groq: false })).voice_typing).toEqual({ switch: 'unset', speechKey: false });
  });
  it('switch set to true: on', async () => {
    expect((await status({ yamlVoice: 'voice: { enabled: true }', groq: true })).voice_typing).toEqual({ switch: 'on', speechKey: true });
  });
  it('the voice item keeps its meaning for the rooms: off unless switched on, and the ElevenLabs key decides needs_setup', async () => {
    const unset = await status({ groq: true });
    expect(unset.items.find((i) => i.id === 'voice')?.state).toBe('off');
    const on = await status({ yamlVoice: 'voice: { enabled: true }', groq: true });
    expect(on.items.find((i) => i.id === 'voice')?.state).toBe('needs_setup');
  });
});
