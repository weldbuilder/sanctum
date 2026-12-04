import { describe, it, expect } from 'vitest';
import { createVoiceStatus, voiceAvailabilityFrom } from './voice-status';

const signedOut = { checking: false, authenticated: false, required: true };
const signedIn = { checking: false, authenticated: true, required: true };
const checking = { checking: true, authenticated: false, required: true };

function rig(answer: () => Promise<unknown> = async () => ({ items: [{ id: 'voice', state: 'off' }] })) {
  let auth = checking;
  let watcher = () => {};
  let asked = 0;
  const status = createVoiceStatus({ getAuth: () => auth, watchAuth: (fn) => { watcher = fn; return () => { watcher = () => {}; }; }, fetchAnswer: () => { asked++; return answer(); } });
  const stop = status.start();
  return { status, stop, asked: () => asked, set: (a: typeof auth) => { auth = a; watcher(); } };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

describe('reading the voice item', () => {
  it('takes ready, needs_setup and off, and everything else as unknown', () => {
    const of = (state: unknown) => voiceAvailabilityFrom({ items: [{ id: 'mind', state: 'off' }, { id: 'voice', state }] }).kind;
    expect([of('ready'), of('needs_setup'), of('off'), of('degraded'), of(undefined), of(5)]).toEqual(['ready', 'needs_setup', 'off', 'unknown', 'unknown', 'unknown']);
    for (const bad of [null, undefined, 'x', {}, { items: 'no' }, { items: [] }, { items: [null] }]) expect(voiceAvailabilityFrom(bad).kind, JSON.stringify(bad)).toBe('unknown');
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
    release({ items: [{ id: 'voice', state: 'off' }] });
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
