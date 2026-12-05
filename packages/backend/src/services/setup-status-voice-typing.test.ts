// What the phone reads to decide about voice typing: whether voice.enabled was ever set (only an explicit false is "off"), and whether the
// speech-to-text key is there. The `voice` item that rooms read keeps its old meaning.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const src = { pushConfigured: () => false, channel: () => ({ service: false, connected: false }), revienUp: async () => false, identityBlanks: () => null };
const dirs: string[] = [];
afterEach(() => { vi.doUnmock('../config.js'); vi.unstubAllEnvs(); for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

async function status(opts: { yamlVoice?: string; groq?: boolean; eleven?: boolean; elevenNoVoiceId?: boolean }) {
  vi.resetModules();
  vi.stubEnv('GROQ_API_KEY', opts.groq ? 'stub-key' : '');
  vi.stubEnv('ELEVENLABS_API_KEY', opts.eleven || opts.elevenNoVoiceId ? 'stub-eleven' : '');
  vi.stubEnv('ELEVENLABS_VOICE_ID', opts.eleven ? 'stub-voice' : '');
  vi.stubEnv('VOICE_ENABLED', '');
  const dir = mkdtempSync(join(tmpdir(), 'vt-'));
  dirs.push(dir);
  const file = join(dir, 'sanctum.yaml');
  writeFileSync(file, `identity: { companion_name: Echo, user_name: Sam }\n${opts.yamlVoice ?? ''}\n`);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  // The file the Settings page writes is the one under PROJECT_ROOT: point that at this test's own folder.
  vi.doMock('../config.js', async (orig) => ({ ...(await orig<object>()), PROJECT_ROOT: dir }));
  const config = await import('../config.js');
  config.loadConfig(file);
  const mod = await import('./setup-status.js');
  return { answer: await mod.currentSetupStatus(src), file, again: () => mod.currentSetupStatus(src) };
}

describe('a save in Settings shows at once, with no restart', () => {
  it('toggling voice.enabled in the file changes voice_typing.switch on the next answer: off, on, and unset again', async () => {
    const first = await status({ groq: true });
    expect(first.answer.voice_typing.switch).toBe('unset');
    expect(existsSync(first.file)).toBe(true);
    const base = 'identity: { companion_name: Echo, user_name: Sam }\n';
    writeFileSync(first.file, base + 'voice: { enabled: false }\n');
    expect((await first.again()).voice_typing).toEqual({ switch: 'off', speechKey: true });
    writeFileSync(first.file, base + 'voice: { enabled: true }\n');
    expect((await first.again()).voice_typing.switch).toBe('on');
    writeFileSync(first.file, base);
    expect((await first.again()).voice_typing.switch).toBe('unset');
  });
});

describe('the voice item the rooms read, from the real facts (the switch and the ElevenLabs key and voice id)', () => {
  const voice = async (o: Parameters<typeof status>[0]) => (await status(o)).answer.items.find((i) => i.id === 'voice')!;
  it('on with its keys is ready; on without them needs setup; off with keys is off and says the keys are there; nothing set at all is off and not set up', async () => {
    expect((await voice({ yamlVoice: 'voice: { enabled: true }', eleven: true }))).toMatchObject({ state: 'ready', hint: 'Voice is on.' });
    expect((await voice({ yamlVoice: 'voice: { enabled: true }', eleven: false }))).toMatchObject({ state: 'needs_setup' });
    expect((await voice({ yamlVoice: 'voice: { enabled: false }', eleven: true }))).toMatchObject({ state: 'off', hint: 'Voice has its keys but is switched off.' });
    expect((await voice({ eleven: true }))).toMatchObject({ state: 'off', hint: 'Voice has its keys but is switched off.' });
    expect((await voice({}))).toMatchObject({ state: 'off', hint: 'Voice is not set up.' });
  });
  it('an ElevenLabs key without a voice id is not keys: on with it still needs setup', async () => {
    expect((await voice({ yamlVoice: 'voice: { enabled: true }', elevenNoVoiceId: true }))).toMatchObject({ state: 'needs_setup' });
    expect((await voice({ elevenNoVoiceId: true }))).toMatchObject({ state: 'off', hint: 'Voice is not set up.' });
  });
  it('the Groq key does not make the voice item ready or begun: dictation is not the companion\'s voice', async () => {
    expect((await voice({ groq: true }))).toMatchObject({ state: 'off', hint: 'Voice is not set up.' });
  });
});

describe('voice_typing', () => {
  it('switch set to false: off, whatever the keys', async () => {
    expect((await status({ yamlVoice: 'voice: { enabled: false }', groq: true })).answer.voice_typing).toEqual({ switch: 'off', speechKey: true });
    expect((await status({ yamlVoice: 'voice: { enabled: false }', groq: false })).answer.voice_typing).toEqual({ switch: 'off', speechKey: false });
  });
  it('switch never set: unset (not off), with the speech key as it is', async () => {
    expect((await status({ groq: true })).answer.voice_typing).toEqual({ switch: 'unset', speechKey: true });
    expect((await status({ groq: false })).answer.voice_typing).toEqual({ switch: 'unset', speechKey: false });
  });
  it('switch set to true: on', async () => {
    expect((await status({ yamlVoice: 'voice: { enabled: true }', groq: true })).answer.voice_typing).toEqual({ switch: 'on', speechKey: true });
  });
  it('the voice item keeps its meaning for the rooms: off unless switched on, and the ElevenLabs key decides needs_setup', async () => {
    const unset = (await status({ groq: true })).answer;
    expect(unset.items.find((i) => i.id === 'voice')?.state).toBe('off');
    const on = (await status({ yamlVoice: 'voice: { enabled: true }', groq: true })).answer;
    expect(on.items.find((i) => i.id === 'voice')?.state).toBe('needs_setup');
  });
});
