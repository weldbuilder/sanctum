// The VoiceRecorder component as it runs: its hooks and effects really execute (test-helpers/hookRuntime.ts), the store, the microphone and the
// MediaRecorder are fakes, and every test builds its own list of sent messages and its own tracks, so nothing is shared between tests.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';

import { mount, findAll, click, hooks, type Mounted } from '../test-helpers/hookRuntime';

// The react and store stand-ins are set up for THIS file only: they are installed before the component is loaded and removed (with the module
// cache cleared) when the file is done, so they cannot leak into another file when tests run without isolation.
const shared = { state: {} as any, listeners: new Set<() => void>() };
let VoiceRecorder: (props: any) => any;
beforeAll(async () => {
  vi.resetModules();
  vi.doMock('react', async () => {
    const actual = await vi.importActual<typeof import('react')>('react');
    return { ...actual, ...hooks, default: { ...actual, ...hooks } };
  });
  vi.doMock('../store/chat', () => {
    const useChatStore: any = (sel: (s: any) => any) => sel(shared.state);
    useChatStore.setState = (p: any) => { Object.assign(shared.state, typeof p === 'function' ? p(shared.state) : p); for (const f of [...shared.listeners]) f(); };
    useChatStore.getState = () => shared.state;
    return { useChatStore };
  });
  ({ VoiceRecorder } = await import('./VoiceRecorder'));
});
afterAll(() => {
  vi.doUnmock('react');
  vi.doUnmock('../store/chat');
  vi.resetModules();
});

const idle = { status: 'idle', text: null, error: null, reason: null };
let sent: any[];
let tracks: { stopped: number }[];
let recorders: FakeRecorder[];
let getUserMedia: () => Promise<any>;
let view: Mounted | null;
let intervals: Map<number, () => void>;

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
const tap = async () => { click(button()); await settle(); };
const types = () => sent.map((m) => m.type);
const live = () => tracks.filter((t) => t.stopped === 0).length;

beforeEach(() => {
  sent = []; tracks = []; recorders = []; view = null; intervals = new Map();
  let nextInterval = 0;
  vi.stubGlobal('setInterval', (fn: () => void) => { intervals.set(++nextInterval, fn); return nextInterval; });
  vi.stubGlobal('clearInterval', (id: number) => { intervals.delete(id); });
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
    click(button());
    click(button());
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
    click(button());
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

  it('a failed transcription of the last recording does not end the next recording that is already open', async () => {
    vi.stubGlobal('FileReader', class { readAsDataURL() { /* never finishes: the first stop is still waiting for this chunk */ } });
    await tap();
    recorders[0].ondataavailable!({ data: { size: 1 } });
    await tap(); // stop A: its voice_stop waits for the chunk
    await tap(); // start B
    expect(types()).toEqual(['voice_start', 'voice_start']);
    setStore({ transcription: { status: 'error', text: null, error: 'Transcription failed', reason: 'failed' } }); // A failed; the message names no recording
    expect(recorders[1].state).toBe('recording');
    await tap(); // stop B
    expect(types()).toEqual(['voice_start', 'voice_start', 'voice_stop']);
    expect(sent[2].recordingId).toBe(sent[1].recordingId);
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

  it('counts the seconds while recording, and shows them', async () => {
    await tap();
    expect(intervals.size).toBe(1);
    for (let i = 0; i < 3; i++) [...intervals.values()][0]();
    const shown = findAll(view!.tree(), (e) => e.props.className === 'vr-duration')[0];
    expect(shown.props.children).toBe('0:03');
  });

  it('stops the clock when the recording stops, when the server ends it, and when the screen goes away', async () => {
    await tap(); await tap();
    expect(intervals.size).toBe(0);
    await tap();
    setStore({ transcription: { status: 'error', text: null, error: 'x', reason: 'idle' } });
    expect(intervals.size).toBe(0);
    setStore({ transcription: { ...idle } });
    await tap();
    expect(intervals.size).toBe(1);
    view!.unmount();
    expect(intervals.size).toBe(0);
  });

  it('the button cannot be pressed while the words are being worked out, or when the composer says so', async () => {
    setStore({ transcription: { status: 'processing', text: null, error: null, reason: null } });
    expect(button().props.disabled).toBe(true);
    expect(() => click(button())).toThrow('disabled');
    setStore({ transcription: { ...idle } });
    expect(button().props.disabled).toBe(false);
    view!.rerender({ onTranscript: () => {}, disabled: true });
    expect(button().props.disabled).toBe(true);
    expect(sent).toEqual([]);
  });
});

describe('VoiceRecorder hidden (a reply is streaming into an empty box)', () => {
  const draws = () => findAll(view!.tree(), (e) => String(e.props.className ?? '').startsWith('vr-btn')).length;
  const rehide = (hidden: boolean) => view!.rerender({ onTranscript: () => {}, hidden });

  it('idle: draws nothing', () => {
    rehide(true);
    expect(draws()).toBe(0);
    rehide(false);
    expect(draws()).toBe(1);
  });

  it('recording when a reply starts: still drawn (stop square and timer), the recording is untouched, and the person can stop it', async () => {
    await tap();
    rehide(true);
    expect(draws()).toBe(1);
    expect(button().props['aria-label']).toBe('Stop recording');
    expect(findAll(view!.tree(), (e) => e.props.className === 'vr-duration')).toHaveLength(1);
    expect(types()).toEqual(['voice_start']); // nothing stopped it
    expect(live()).toBe(1);
    await tap();
    expect(types()).toEqual(['voice_start', 'voice_stop']);
    expect(live()).toBe(0);
    expect(draws()).toBe(0); // and once it is idle again it goes quiet
  });

  it('waiting for the words when a reply starts: the spinner is still drawn', async () => {
    await tap();
    await tap();
    setStore({ transcription: { status: 'processing', text: null, error: null, reason: null } });
    rehide(true);
    expect(draws()).toBe(1);
    expect(button().props['aria-label']).toBe('Processing…');
  });

  it('the words that arrive while it is hidden still reach the composer', async () => {
    const got: string[] = [];
    view!.rerender({ onTranscript: (t: string) => got.push(t), hidden: true });
    setStore({ transcription: { status: 'complete', text: 'hello from Echo', error: null, reason: null } });
    expect(got).toEqual(['hello from Echo']);
  });
});
