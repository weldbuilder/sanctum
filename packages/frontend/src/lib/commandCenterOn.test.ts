import { describe, it, expect, beforeEach } from 'vitest';
import { commandCenterOn, commandCenterOnIn, forgetCommandCenterAnswer, showFallbackLine, rememberedCommandCenter, rememberCommandCenter } from './commandCenterOn';

const answer = (body: unknown, ok = true) => (async () => ({ ok, json: async () => body })) as unknown as typeof fetch;

describe('commandCenterOnIn', () => {
  it('is off only when the preferences say so', () => {
    expect(commandCenterOnIn({ command_center: { enabled: false } })).toBe(false);
    expect(commandCenterOnIn({ command_center: { enabled: true } })).toBe(true);
    for (const unknown of [null, {}, { command_center: {} }, 'x', 3]) expect(commandCenterOnIn(unknown)).toBe(true);
  });
});

describe('commandCenterOn', () => {
  beforeEach(() => forgetCommandCenterAnswer());
  it('says off when the feature is off, so the room makes no request that would 404', async () => {
    expect(await commandCenterOn('', answer({ command_center: { enabled: false } }))).toBe(false);
  });
  it('says on when it is on, and when it cannot tell (a failed or odd answer, or no answer)', async () => {
    expect(await commandCenterOn('', answer({ command_center: { enabled: true } }))).toBe(true);
    forgetCommandCenterAnswer();
    expect(await commandCenterOn('', answer({}, false))).toBe(true);
    forgetCommandCenterAnswer();
    expect(await commandCenterOn('', (async () => { throw new Error('down'); }) as unknown as typeof fetch)).toBe(true);
  });
  it('asks once for a burst of reads, keeps the answer for half a minute, and asks again after a save', async () => {
    let asked = 0; let t = 1000;
    const fetcher = (async () => { asked++; return { ok: true, json: async () => ({ command_center: { enabled: false } }) }; }) as unknown as typeof fetch;
    await Promise.all([1, 2, 3, 4, 5, 6].map(() => commandCenterOn('', fetcher, () => t)));
    expect(asked).toBe(1);
    t += 6000;
    await commandCenterOn('', fetcher, () => t);
    expect(asked).toBe(1);   // still fresh: the app asked when it opened, and the room opened later does not wait again
    t += 40_000;
    await commandCenterOn('', fetcher, () => t);
    expect(asked).toBe(2);
    forgetCommandCenterAnswer();   // a save in Settings forgets it
    await commandCenterOn('', fetcher, () => t);
    expect(asked).toBe(3);
  });
});

describe('showFallbackLine', () => {
  it('off or not known: the line is there from the first paint', () => {
    expect(showFallbackLine({ loaded: false, ccOn: false, alreadyShown: false })).toBe(true);
    expect(showFallbackLine({ loaded: false, ccOn: null, alreadyShown: false })).toBe(true);
  });
  it('on: nothing until the reads land (what the build before Command Center reads showed), then the real line', () => {
    expect(showFallbackLine({ loaded: false, ccOn: true, alreadyShown: false })).toBe(false);
    expect(showFallbackLine({ loaded: true, ccOn: true, alreadyShown: false })).toBe(true);
  });
  it('a line that is already showing never goes away', () => {
    expect(showFallbackLine({ loaded: false, ccOn: true, alreadyShown: true })).toBe(true);
  });
});

describe('what the room remembers of the last answer', () => {
  const store = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };
  it('nothing remembered is unknown; an answer is remembered per address and read back', () => {
    const s = store();
    expect(rememberedCommandCenter('', s)).toBeNull();
    rememberCommandCenter('', true, s);
    expect(rememberedCommandCenter('', s)).toBe(true);
    expect(rememberedCommandCenter('/c/ada', s)).toBeNull();
    rememberCommandCenter('', false, s);
    expect(rememberedCommandCenter('', s)).toBe(false);
  });
  it('a storage that throws is unknown, never an error', () => {
    const bad = { getItem: () => { throw new Error('no'); }, setItem: () => { throw new Error('no'); } };
    expect(rememberedCommandCenter('', bad)).toBeNull();
    expect(() => rememberCommandCenter('', true, bad)).not.toThrow();
  });
});
