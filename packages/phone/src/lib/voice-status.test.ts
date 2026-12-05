import { describe, it, expect } from 'vitest';
import { createVoiceStatus, voiceAvailabilityFrom, REFRESH_TIMEOUT_MS } from './voice-status';

const signedOut = { checking: false, authenticated: false, required: true };
const signedIn = { checking: false, authenticated: true, required: true };
const checking = { checking: true, authenticated: false, required: true };

function rig(answer: () => Promise<unknown> = async () => (typingAnswer({ switch: 'off', speechKey: true }))) {
  let auth = checking;
  let watcher = () => {};
  let asked = 0;
  const status = createVoiceStatus({ getAuth: () => auth, watchAuth: (fn) => { watcher = fn; return () => { watcher = () => {}; }; }, fetchAnswer: () => { asked++; return answer(); } });
  const stop = status.start();
  return { status, stop, asked: () => asked, set: (a: typeof auth) => { auth = a; watcher(); } };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

const typingAnswer = (typing: unknown) => ({ items: [], voice_typing: typing });
describe('reading voice_typing: the four states', () => {
  it('explicitly off: off, whatever the key', () => {
    expect(voiceAvailabilityFrom(typingAnswer({ switch: 'off', speechKey: true })).kind).toBe('off');
    expect(voiceAvailabilityFrom(typingAnswer({ switch: 'off', speechKey: false })).kind).toBe('off');
  });
  it('never set or on, with the speech key: ready (the mic records)', () => {
    expect(voiceAvailabilityFrom(typingAnswer({ switch: 'unset', speechKey: true })).kind).toBe('ready');
    expect(voiceAvailabilityFrom(typingAnswer({ switch: 'on', speechKey: true })).kind).toBe('ready');
  });
  it('never set or on, without the speech key: no_key, not off', () => {
    expect(voiceAvailabilityFrom(typingAnswer({ switch: 'unset', speechKey: false })).kind).toBe('no_key');
    expect(voiceAvailabilityFrom(typingAnswer({ switch: 'on', speechKey: false })).kind).toBe('no_key');
  });
  it('anything unreadable, and an older house that sends no voice_typing: unknown (the mic tries)', () => {
    for (const bad of [null, undefined, 'x', {}, { items: [] }, typingAnswer(null), typingAnswer('on'), typingAnswer({}), typingAnswer({ switch: 'maybe', speechKey: true }), typingAnswer({ switch: 'on', speechKey: 'yes' }), { items: [{ id: 'voice', state: 'off' }] }]) expect(voiceAvailabilityFrom(bad).kind, JSON.stringify(bad)).toBe('unknown');
  });
});

describe('when it asks', () => {
  it('never while signed out or while the sign-in check is still running', async () => {
    const r = rig();
    r.set(signedOut);
    r.set(checking);
    await settle();
    expect(r.asked()).toBe(0);
    expect(r.status.get().kind).toBe('unknown');
  });
  it('once, straight after sign-in, and honours "off" with no reload', async () => {
    const r = rig();
    r.set(signedIn);
    await settle();
    expect(r.asked()).toBe(1);
    expect(r.status.get().kind).toBe('off');
    r.set({ ...signedIn }); // another change of the same session
    await settle();
    expect(r.asked()).toBe(1);
  });
  it('a house with no password (nothing required) counts as signed in', async () => {
    const r = rig();
    r.set({ checking: false, authenticated: false, required: false });
    await settle();
    expect(r.asked()).toBe(1);
  });
  it('signing out forgets the answer and asks nothing; signing in again asks again', async () => {
    const r = rig();
    r.set(signedIn); await settle();
    r.set(signedOut); await settle();
    expect(r.status.get().kind).toBe('unknown');
    expect(r.asked()).toBe(1);
    r.set(signedIn); await settle();
    expect(r.asked()).toBe(2);
  });
  it('an answer that arrives after sign-out is not kept', async () => {
    let release!: (v: unknown) => void;
    const r = rig(() => new Promise((res) => { release = res; }));
    r.set(signedIn);
    r.set(signedOut);
    release(typingAnswer({ switch: 'off', speechKey: true }));
    await settle();
    expect(r.status.get().kind).toBe('unknown');
  });
  it('a failed request is unknown, so the mic simply tries', async () => {
    const r = rig(async () => { throw new Error('offline'); });
    r.set(signedIn);
    await settle();
    expect(r.status.get().kind).toBe('unknown');
  });
});

describe('a background refresh has a limit and forgives failure', () => {
  const setup = (fetchAnswer: () => Promise<unknown>) => { const status = createVoiceStatus({ getAuth: () => signedIn, watchAuth: () => () => {}, fetchAnswer }); return status; };
  it('a question that is never answered is dropped at the limit, and what was known stands', async () => {
    let n = 0;
    const status = setup(() => (++n === 1 ? Promise.resolve(typingAnswer({ switch: 'off', speechKey: true })) : new Promise(() => {})));
    status.start(); await settle();
    expect(status.get().kind).toBe('off');
    const t = Date.now();
    expect((await status.refresh(60)).kind).toBe('off');
    expect(Date.now() - t).toBeLessThan(1000);
  });
  it('a failed question changes nothing either (it does not turn what was known back into unknown)', async () => {
    let n = 0;
    const status = setup(() => (++n === 1 ? Promise.resolve(typingAnswer({ switch: 'on', speechKey: true })) : Promise.reject(new Error('offline'))));
    status.start(); await settle();
    expect((await status.refresh()).kind).toBe('ready');
  });
  it('the real limit is a few seconds', () => { expect(REFRESH_TIMEOUT_MS).toBe(5000); });
});

describe('asking again', () => {
  it('re-reads on demand and keeps the new answer; signed out it asks nothing', async () => {
    let answerNow: unknown = typingAnswer({ switch: 'off', speechKey: true });
    let asked = 0; let auth = signedIn; const watchers: Array<() => void> = [];
    const status = createVoiceStatus({ getAuth: () => auth, watchAuth: (fn) => { watchers.push(fn); return () => {}; }, fetchAnswer: async () => { asked++; return answerNow; } });
    status.start(); await settle();
    expect(status.get().kind).toBe('off');
    answerNow = typingAnswer({ switch: 'on', speechKey: true });
    expect((await status.refresh()).kind).toBe('ready');
    expect(asked).toBe(2);
    auth = signedOut;
    expect((await status.refresh()).kind).toBe('ready'); // unchanged, and nothing asked
    expect(asked).toBe(2);
  });
});

describe('a sign-out that races a refresh', () => {
  it('an answer that arrives after sign-out is not kept, and what was known is forgotten', async () => {
    let release!: (v: unknown) => void; let auth = signedIn; let watcher = () => {};
    let first = true;
    const status = createVoiceStatus({ getAuth: () => auth, watchAuth: (fn) => { watcher = fn; return () => {}; }, fetchAnswer: () => (first ? ((first = false), Promise.resolve(typingAnswer({ switch: 'on', speechKey: true }))) : new Promise((res) => { release = res; })) });
    status.start(); await settle();
    expect(status.get().kind).toBe('ready');
    const pending = status.refresh(); // in flight
    auth = signedOut; watcher(); // the person signs out
    expect(status.get().kind).toBe('unknown');
    release(typingAnswer({ switch: 'off', speechKey: true }));
    await pending; await settle();
    expect(status.get().kind).toBe('unknown'); // the late answer is not kept
  });
});
