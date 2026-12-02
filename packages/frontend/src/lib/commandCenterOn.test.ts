import { describe, it, expect, beforeEach } from 'vitest';
import { commandCenterOn, commandCenterOnIn, forgetCommandCenterAnswer } from './commandCenterOn';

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
