// The VoiceRecorder component as it runs: its hooks and effects really execute (test-helpers/hookRuntime.ts), the store, the microphone and the
// MediaRecorder are fakes, and every test builds its own list of sent messages and its own tracks, so nothing is shared between tests.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const shared = vi.hoisted(() => ({ state: {} as any, listeners: new Set<() => void>() }));
vi.mock('react', async (orig) => {
  const actual = await orig<typeof import('react')>();
  const { hooks } = await import('../test-helpers/hookRuntime');
  return { ...actual, ...hooks, default: { ...actual, ...hooks } };
});
vi.mock('../store/chat', () => {
  const useChatStore: any = (sel: (s: any) => any) => sel(shared.state);
  useChatStore.setState = (p: any) => { Object.assign(shared.state, typeof p === 'function' ? p(shared.state) : p); for (const f of [...shared.listeners]) f(); };
  useChatStore.getState = () => shared.state;
  return { useChatStore };
});

import { mount, findAll, type Mounted } from '../test-helpers/hookRuntime';
import { VoiceRecorder } from './VoiceRecorder';

const idle = { status: 'idle', text: null, error: null, reason: null };
let sent: any[];
let tracks: { stopped: number }[];
let recorders: FakeRecorder[];
let getUserMedia: () => Promise<any>;
let view: Mounted | null;

class FakeRecorder {
  static isTypeSupported() { return true; }
  state = 'inactive';
  ondataavailable: ((e: any) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public stream: any) { recorders.push(this); }
  start() { this.state = 'recording'; }
  stop() { this.state = 'inactive'; this.onstop?.(); }
}

const settle = () => new Promise((ok) => setTimeout(ok, 0));
const button = () => findAll(view!.tree(), (e) => String(e.props.className ?? '').startsWith('vr-btn'))[0];
const tap = async () => { button().props.onClick(); await settle(); };
const types = () => sent.map((m) => m.type);
const live = () => tracks.filter((t) => t.stopped === 0).length;

beforeEach(() => {
  sent = []; tracks = []; recorders = []; view = null;
  shared.listeners.clear();
  shared.state = {
    send: (m: any) => { sent.push(m); },
    transcription: { ...idle },
    clearTranscription: () => { (shared.state as any).transcription = { ...idle }; },
    connectionState: 'connected',
  };
  getUserMedia = async () => { const t = { stopped: 0, stop() { t.stopped++; } }; tracks.push(t); return { getTracks: () => [t] }; };
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: () => getUserMedia() } });
  vi.stubGlobal('MediaRecorder', class extends FakeRecorder {});
  view = mount(VoiceRecorder, { onTranscript: () => {} });
  shared.listeners.add(() => view?.rerender());
});
afterEach(() => { view?.unmount(); vi.unstubAllGlobals(); });

const setStore = (p: any) => { Object.assign(shared.state, p); view!.rerender(); };

describe('VoiceRecorder', () => {
  it('a tap starts a recording with an id, and a second tap stops it: one voice_stop, the mic released', async () => {
    await tap();
    expect(types()).toEqual(['voice_start']);
    expect(typeof sent[0].recordingId).toBe('string');
    expect(live()).toBe(1);
    await tap();
    expect(types()).toEqual(['voice_start', 'voice_stop']);
    expect(sent[1].recordingId).toBe(sent[0].recordingId);
    expect(live()).toBe(0); // R5: the tracks are stopped
  });

  it('a second tap while the mic is still being asked for does not start a second recording', async () => {
    let grant!: () => void;
    getUserMedia = () => new Promise((ok) => { grant = () => { const t = { stopped: 0, stop() { t.stopped++; } }; tracks.push(t); ok({ getTracks: () => [t] }); }; });
    button().props.onClick();
    button().props.onClick();
    grant();
    await settle();
    expect(types()).toEqual(['voice_start']);
  });

  it('a refused microphone leaves the button usable for the next tap', async () => {
    getUserMedia = async () => { throw new DOMException('no', 'NotAllowedError'); };
    await tap();
    expect(types()).toEqual([]);
    getUserMedia = async () => { const t = { stopped: 0, stop() { t.stopped++; } }; tracks.push(t); return { getTracks: () => [t] }; };
    await tap();
    expect(types()).toEqual(['voice_start']);
  });

  it('leaving the screen mid-recording stops it once and releases the mic', async () => {
    await tap();
    view!.unmount();
    expect(types()).toEqual(['voice_start', 'voice_stop']); // R2
    expect(live()).toBe(0);
  });

  it('leaving the screen while the browser is still asking for the mic releases it when it arrives', async () => {
    let grant!: () => void;
    getUserMedia = () => new Promise((ok) => { grant = () => { const t = { stopped: 0, stop() { t.stopped++; } }; tracks.push(t); ok({ getTracks: () => [t] }); }; });
    button().props.onClick();
    view!.unmount();
    grant();
    await settle();
    expect(types()).toEqual([]);
    expect(live()).toBe(0);
  });

  it('when the server ends the recording the recorder stops, the mic is released and no stop is sent', async () => {
    await tap();
    setStore({ transcription: { status: 'error', text: null, error: 'Recording ended', reason: 'idle' } }); // R1
    expect(live()).toBe(0);
    expect(recorders[0].state).toBe('inactive');
    expect(types()).toEqual(['voice_start']);
    expect(button().props['aria-label']).toBe('Voice input');
  });

  it('when the connection drops mid-recording the recording ends at once with the lost notice, and sends nothing', async () => {
    await tap();
    setStore({ connectionState: 'reconnecting' });
    expect(shared.state.transcription.reason).toBe('lost');
    expect(live()).toBe(0);
    expect(types()).toEqual(['voice_start']);
    expect(button().props['aria-label']).toBe('Voice input');
  });

  it('a dropped connection with no recording going changes nothing', async () => {
    setStore({ connectionState: 'reconnecting' });
    expect(shared.state.transcription.reason).toBeNull();
  });

  it('does not show the raw server text as a badge for an error it has no sentence for', async () => {
    setStore({ transcription: { status: 'error', text: null, error: 'Groq 429 rate limit sk-secret', reason: null } });
    const badge = findAll(view!.tree(), (e) => e.props.className === 'vr-error')[0];
    expect(JSON.stringify(badge.props)).not.toContain('Groq');
    expect(JSON.stringify(badge.props)).not.toContain('sk-secret');
  });
});
