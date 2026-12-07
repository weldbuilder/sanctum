// The mic as it runs: the real DictationMic, its hooks and effects really executing (test-helpers/hookRuntime.ts), over the real store and the real
// recorder, with a fake microphone, a fake MediaRecorder, a fake socket, and fake document and window event hooks. Each test builds its own
// everything. This is where "the mic lets go" is pinned: every trigger has a test that goes red when it is removed.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { mount, findAll, click, hooks, type Mounted } from '../../../frontend/src/test-helpers/hookRuntime';

const sent: Array<Record<string, unknown>> = [];
let DictationMic: (props: any) => any;
let store: typeof import('../aerie/store');
let recorder: typeof import('../aerie/voice-recorder');
const watches: Array<{ onDead: () => void; hints: number; stopped: boolean }> = [];
let availability: { kind: string } = { kind: 'ready' };
let nextAvailability: { kind: string } | null = null;
let refreshed = 0;
let refreshMode: 'instant' | 'late' | 'never' = 'instant';
const answers: Array<(kind: string) => void> = [];
let gumCalls = 0;
let gumLate = false;
let releaseGum: (() => void) | null = null;

beforeAll(async () => {
  vi.resetModules();
  vi.doMock('react', async () => { const actual = await vi.importActual<typeof import('react')>('react'); return { ...actual, ...hooks, default: { ...actual, ...hooks } }; });
  vi.doMock('../aerie/socket', () => ({ send: (m: Record<string, unknown>) => { sent.push(m); } }));
  store = await import('../aerie/store');
  recorder = await import('../aerie/voice-recorder');
  vi.doMock('../aerie', () => ({ useAerie: store.useAerie, getState: store.getState, startVoiceRecording: recorder.startVoiceRecording, stopVoiceRecording: recorder.stopVoiceRecording, cancelVoiceRecording: recorder.cancelVoiceRecording, clearTranscription: recorder.clearTranscription, connectionLostWhileRecording: recorder.connectionLostWhileRecording, processingLost: recorder.processingLost, watchLiveness: (onDead: () => void) => { const w = { onDead, hints: 0, stopped: false }; watches.push(w); return { stop: () => { w.stopped = true; }, hint: () => { w.hints++; } }; }, isRecordingSupported: recorder.isRecordingSupported }));
  vi.doMock('../lib/voice-status', async () => ({ ...(await vi.importActual<object>('../lib/voice-status')), useVoiceAvailability: () => availability, refreshVoiceAvailability: () => { refreshed++; if (refreshMode === 'never') return new Promise(() => {}); if (refreshMode === 'late') return new Promise((res) => { answers.push((kind) => { availability = { kind }; res(availability); }); }); availability = nextAvailability ?? availability; return Promise.resolve(availability); } }));
  ({ DictationMic } = await import('./DictationMic'));
});
afterAll(() => { vi.doUnmock('react'); vi.doUnmock('../aerie/socket'); vi.doUnmock('../aerie'); vi.doUnmock('../lib/voice-status'); vi.resetModules(); });

class Track { readyState: 'live' | 'ended' = 'live'; stop() { this.readyState = 'ended'; } }
class Stream { tracks = [new Track()]; getAudioTracks() { return this.tracks; } getTracks() { return this.tracks; } get live() { return this.tracks.every((t) => t.readyState === 'live'); } }
class FakeRecorder {
  state: 'inactive' | 'recording' = 'inactive'; mimeType = 'audio/webm'; private on: Record<string, Array<(e?: unknown) => void>> = {};
  constructor(public stream: Stream) {}
  static isTypeSupported() { return true; }
  addEventListener(n: string, f: (e?: unknown) => void) { (this.on[n] ??= []).push(f); }
  start() { this.state = 'recording'; }
  stop() { if (this.state === 'inactive') return; this.state = 'inactive'; queueMicrotask(() => this.on.stop?.forEach((f) => f())); }
}
let streams: Stream[];
let docListeners: Record<string, Array<() => void>>;
let winListeners: Record<string, Array<() => void>>;
let doc: { visibilityState: string; addEventListener: (n: string, f: () => void) => void; removeEventListener: (n: string, f: () => void) => void };
let view: Mounted | null;
let words: string[];
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); };
const props = (over: object = {}) => ({ active: true, disabled: false, generating: false, colors: { textMuted: 'm', textMain: 't', accent: 'a', panelBg: 'b', panelBorder: 'c' }, onWords: (w: string) => words.push(w), ...over });
const mic = () => findAll(view!.tree(), (e) => typeof e.props['aria-label'] === 'string' && /^(Voice typing|Stop recording|Turning)/.test(e.props['aria-label']))[0];
const fire = (map: Record<string, Array<() => void>>, name: string) => { for (const f of [...(map[name] ?? [])]) f(); };
const framesOf = (type: string) => sent.filter((m) => m.type === type);
const startRecording = async () => { click(mic()); await flush(); expect(store.getState().transcription.status).toBe('recording'); };

beforeEach(() => {
  sent.length = 0; streams = []; words = []; view = null; availability = { kind: 'ready' }; watches.length = 0; nextAvailability = null; refreshed = 0; refreshMode = 'instant'; answers.length = 0; gumCalls = 0; gumLate = false; releaseGum = null;
  docListeners = {}; winListeners = {};
  doc = { visibilityState: 'visible', addEventListener: (n, f) => { (docListeners[n] ??= []).push(f); }, removeEventListener: (n, f) => { docListeners[n] = (docListeners[n] ?? []).filter((x) => x !== f); } };
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', { setTimeout, clearTimeout, addEventListener: (n: string, f: () => void) => { (winListeners[n] ??= []).push(f); }, removeEventListener: (n: string, f: () => void) => { winListeners[n] = (winListeners[n] ?? []).filter((x) => x !== f); } });
  vi.stubGlobal('navigator', { onLine: true, mediaDevices: { getUserMedia: () => { gumCalls++; const make = () => { const s = new Stream(); streams.push(s); return s; }; if (gumLate) return new Promise<Stream>((res) => { releaseGum = () => res(make()); }); return Promise.resolve(make()); } } });
  vi.stubGlobal('MediaRecorder', class extends FakeRecorder {});
  store.setState({ connectionState: 'connected', transcription: { status: 'idle' } });
});
afterEach(() => { view?.unmount(); recorder.cancelVoiceRecording(); vi.unstubAllGlobals(); });

describe('the mic lets go', () => {
  it('leaving Messages (active turns false: Back, Home, the Lock control, another app) cancels the recording and ends the tracks', async () => {
    view = mount(DictationMic, props());
    await startRecording();
    const id = store.getState().transcription.recordingId;
    view.rerender(props({ active: false }));
    expect(streams[0].live).toBe(false);
    expect(framesOf('voice_cancel')).toEqual([{ type: 'voice_cancel', recordingId: id }]);
    expect(framesOf('voice_stop')).toEqual([]);
    expect(store.getState().transcription).toEqual({ status: 'idle' });
    expect(words).toEqual([]);
  });
  it('and while Messages stays in front the mic is not touched', async () => {
    view = mount(DictationMic, props());
    await startRecording();
    view.rerender(props({ generating: true }));
    expect(streams[0].live).toBe(true);
    expect(framesOf('voice_cancel')).toEqual([]);
  });
  it('hiding the page cancels it; showing it again does not', async () => {
    view = mount(DictationMic, props());
    await startRecording();
    doc.visibilityState = 'visible'; fire(docListeners, 'visibilitychange');
    expect(streams[0].live).toBe(true);
    doc.visibilityState = 'hidden'; fire(docListeners, 'visibilitychange');
    expect(streams[0].live).toBe(false);
    expect(framesOf('voice_cancel').length).toBe(1);
  });
  it('pagehide (closing, or a browser that skips visibilitychange) cancels it', async () => {
    view = mount(DictationMic, props());
    await startRecording();
    fire(winListeners, 'pagehide');
    expect(streams[0].live).toBe(false);
    expect(framesOf('voice_cancel').length).toBe(1);
  });
  it('unmounting the mic cancels it', async () => {
    view = mount(DictationMic, props());
    await startRecording();
    view.unmount();
    expect(streams[0].live).toBe(false);
    expect(framesOf('voice_cancel').length).toBe(1);
    view = null;
  });
  it('leaving while the permission prompt is up hands the microphone back the moment it arrives', async () => {
    let allow!: (s: Stream) => void;
    (navigator.mediaDevices as unknown as { getUserMedia: () => Promise<Stream> }).getUserMedia = () => new Promise<Stream>((r) => { allow = r; });
    view = mount(DictationMic, props());
    click(mic());
    await flush();
    view.rerender(props({ active: false }));
    const late = new Stream(); streams.push(late);
    allow(late);
    await flush();
    expect(late.live).toBe(false);
    expect(framesOf('voice_start')).toEqual([]);
  });
});

describe('a connection that goes while recording', () => {
  it('the connection state leaving connected lets the mic go and says the connection dropped', async () => {
    view = mount(DictationMic, props());
    await startRecording();
    store.setState({ connectionState: 'reconnecting' });
    await flush();
    expect(streams[0].live).toBe(false);
    expect(store.getState().transcription).toMatchObject({ status: 'error', reason: 'connection' });
  });
  it('the browser saying offline is only a hint to probe: the recording goes on, and the watch is told', async () => {
    view = mount(DictationMic, props());
    await startRecording();
    fire(winListeners, 'offline');
    expect(watches[0].hints).toBe(1);
    expect(streams[0].live).toBe(true);
    expect(store.getState().transcription.status).toBe('recording');
  });
  it('navigator.onLine false on a healthy line, at the start of a recording, is also only a hint', async () => {
    (navigator as unknown as { onLine: boolean }).onLine = false;
    view = mount(DictationMic, props());
    await startRecording();
    expect(watches[0].hints).toBe(1);
    expect(streams[0].live).toBe(true);
  });
});

describe('the words that cannot come back', () => {
  const toProcessing = async () => { view = mount(DictationMic, props()); await startRecording(); click(mic()); await flush(); expect(store.getState().transcription.status).toBe('processing'); };
  it('a connection that drops while the words are being turned into text ends the wait with the words-lost sentence, and the next tap records', async () => {
    await toProcessing();
    store.setState({ connectionState: 'reconnecting' });
    await flush();
    expect(store.getState().transcription).toMatchObject({ status: 'error', reason: 'words_lost' });
    expect(streams[0].live).toBe(false);
    store.setState({ connectionState: 'connected' });
    view.rerender(props());
    click(mic()); await flush();
    expect(store.getState().transcription.status).toBe('recording');
  });
  it('the liveness watch giving the line up during the wait does the same', async () => {
    await toProcessing();
    const live = watches.filter((w) => !w.stopped);
    expect(live.length).toBe(1);
    live[0].onDead();
    expect(store.getState().transcription).toMatchObject({ status: 'error', reason: 'words_lost' });
  });
  it('and the watch is stopped when the words arrive', async () => {
    await toProcessing();
    const id = store.getState().transcription.recordingId;
    store.setState({ transcription: { status: 'complete', text: 'hello', recordingId: id } });
    await flush();
    expect(watches.every((w) => w.stopped)).toBe(true);
    expect(words).toEqual(['hello']);
  });
});

describe('a line that dies without saying so', () => {
  it('is watched while recording, and when the watch gives the line up the mic is let go with the connection sentence', async () => {
    view = mount(DictationMic, props());
    await startRecording();
    expect(watches.length).toBe(1);
    expect(streams[0].live).toBe(true);
    watches[0].onDead();
    expect(streams[0].live).toBe(false);
    expect(store.getState().transcription).toMatchObject({ status: 'error', reason: 'connection' });
  });
  it('and the watch is stopped when the recording ends', async () => {
    view = mount(DictationMic, props());
    await startRecording();
    view.rerender(props({ active: false }));
    expect(watches[0].stopped).toBe(true);
  });
});

describe('the words', () => {
  it('land in the box, once, while Messages is in front, and nothing is sent', async () => {
    view = mount(DictationMic, props());
    await startRecording();
    click(mic()); await flush();
    const id = store.getState().transcription.recordingId;
    store.setState({ transcription: { status: 'complete', text: ' hello Echo ', recordingId: id } });
    await flush();
    expect(words).toEqual(['hello Echo']);
    expect(store.getState().transcription).toEqual({ status: 'idle' });
    expect(framesOf('message')).toEqual([]);
  });
  it('are dropped when Messages is no longer in front', async () => {
    view = mount(DictationMic, props({ active: false }));
    store.setState({ transcription: { status: 'complete', text: 'late words', recordingId: 'x' } });
    await flush();
    expect(words).toEqual([]);
  });
});

describe('coming back to Messages asks the house again', () => {
  it('each time Messages comes in front, the voice status is read again (a Settings change shows without a reload)', async () => {
    view = mount(DictationMic, props({ active: false }));
    const before = refreshed;
    view.rerender(props({ active: true }));
    expect(refreshed).toBe(before + 1);
    view.rerender(props({ active: false }));
    view.rerender(props({ active: true }));
    expect(refreshed).toBe(before + 2);
  });
});

describe('the switch is asked about in the background, and a tap never waits for it', () => {
  it('an unmarked mic starts the microphone inside the tap itself, whatever the question is doing (never answered here)', () => {
    refreshMode = 'never';
    view = mount(DictationMic, props());
    click(mic()); // no await: getUserMedia must already have been called
    expect(gumCalls).toBe(1);
    expect(refreshed).toBeGreaterThan(0); // and the question was asked, in parallel
  });
  it('a recording started that way goes on while the question is still unanswered', async () => {
    refreshMode = 'never';
    view = mount(DictationMic, props());
    click(mic()); await flush();
    expect(store.getState().transcription.status).toBe('recording');
    expect(streams[0].live).toBe(true);
  });
  it.each(['off', 'no_key'])('a mic already marked %s says why on the tap and records nothing; when the background answer says ready the line goes, and the next tap records', async (kind) => {
    availability = { kind }; refreshMode = 'late';
    view = mount(DictationMic, props());
    click(mic()); await flush();
    expect(gumCalls).toBe(0);
    expect(findAll(view.tree(), (e) => 'data-voice-line' in e.props).length).toBe(1);
    answers.at(-1)!('ready'); await flush();
    view.rerender(props());
    expect(findAll(view.tree(), (e) => 'data-voice-line' in e.props)).toEqual([]);
    refreshMode = 'instant';
    click(mic()); await flush();
    expect(store.getState().transcription.status).toBe('recording');
  });
  it('coming back to Messages, and the page becoming visible again, each ask in the background', async () => {
    view = mount(DictationMic, props());
    const before = refreshed;
    doc.visibilityState = 'visible'; fire(docListeners, 'visibilitychange');
    expect(refreshed).toBe(before + 1);
    doc.visibilityState = 'hidden'; fire(docListeners, 'visibilitychange');
    expect(refreshed).toBe(before + 1); // hiding asks nothing
  });
});

describe('leaving during the wait: nothing is left live, nothing is sent', () => {
  type Trigger = [string, () => void];
  const triggers = (): Trigger[] => [
    ['Back or Lock (Messages not in front)', () => view!.rerender(props({ active: false }))],
    ['the page hidden', () => { doc.visibilityState = 'hidden'; fire(docListeners, 'visibilitychange'); }],
    ['pagehide', () => fire(winListeners, 'pagehide')],
    ['the mic unmounted', () => { view!.unmount(); view = null; }],
  ];
  const audioFrames = () => framesOf('voice_audio').length;

  it.each([0, 1, 2, 3])('while the QUESTION is unanswered (%i): the microphone is already being cancelled, and the late answer starts nothing', async (i) => {
    refreshMode = 'late';
    view = mount(DictationMic, props());
    click(mic()); await flush();
    const [, trigger] = triggers()[i];
    trigger(); await flush();
    for (const answer of answers) answer('off'); // the answers arrive afterwards
    await flush();
    expect(streams.every((x) => !x.live)).toBe(true);
    expect(audioFrames()).toBe(0);
    expect(store.getState().transcription.status === 'recording').toBe(false);
  });
  it.each([0, 1, 2, 3])('while the MICROPHONE is still being asked for (%i): when it arrives its tracks end at once, and no recording or audio goes out', async (i) => {
    gumLate = true;
    view = mount(DictationMic, props());
    click(mic()); await flush();
    expect(gumCalls).toBe(1);
    const [, trigger] = triggers()[i];
    trigger(); await flush();
    releaseGum!(); await flush(); // the permission prompt is answered after the person has gone
    expect(streams.length).toBe(1);
    expect(streams.every((x) => !x.live)).toBe(true);
    expect(audioFrames()).toBe(0);
    expect(framesOf('voice_start')).toEqual([]);
    expect(store.getState().transcription.status === 'recording').toBe(false);
  });
  it('both waits at once (the question and the microphone both late): still nothing live and nothing sent', async () => {
    gumLate = true; refreshMode = 'late';
    view = mount(DictationMic, props());
    click(mic()); await flush();
    view.rerender(props({ active: false })); await flush();
    releaseGum!(); answers.forEach((a) => a('ready')); await flush();
    expect(streams.every((x) => !x.live)).toBe(true);
    expect(audioFrames()).toBe(0);
  });
});

describe('a second tap while the microphone is being asked for', () => {
  it('cancels that start: never a second start; the mic that arrives is handed back, and nothing is sent', async () => {
    gumLate = true;
    view = mount(DictationMic, props());
    click(mic()); await flush();
    expect(store.getState().transcription.status).toBe('recording'); // the control shows the start
    click(mic()); await flush(); // meant as stop
    releaseGum!(); await flush();
    expect(gumCalls).toBe(1);
    expect(streams.every((x) => !x.live)).toBe(true);
    expect(framesOf('voice_start')).toEqual([]);
    expect(store.getState().transcription.status === 'recording').toBe(false);
  });
});

describe('a background answer that says voice is off', () => {
  const realNow = Date.now;
  afterEach(() => { Date.now = realNow; });
  const startAt = async (t: number) => { Date.now = () => t; view = mount(DictationMic, props()); refreshMode = 'late'; click(mic()); await flush(); expect(store.getState().transcription.status).toBe('recording'); };

  it('arriving within the first couple of seconds ends the recording its own tap started, cleanly, with the voice-is-off sentence', async () => {
    await startAt(1_000_000);
    Date.now = () => 1_000_500; // 0.5 s into the recording
    answers.at(-1)!('off'); await flush();
    expect(streams[0].live).toBe(false);
    expect(framesOf('voice_cancel').length).toBe(1);
    expect(JSON.stringify(findAll(view!.tree(), (e) => 'data-voice-line' in e.props)[0])).toMatch(/switched off/);
    expect(store.getState().transcription.status).toBe('idle');
  });
  it('arriving 10 seconds in never ends it: the person is speaking, and the recording goes on', async () => {
    await startAt(2_000_000);
    Date.now = () => 2_010_000;
    answers.at(-1)!('off'); await flush();
    expect(streams[0].live).toBe(true);
    expect(framesOf('voice_cancel')).toEqual([]);
    expect(store.getState().transcription.status).toBe('recording');
  });
  it('an answer to an older tap does nothing: the token was spent by leaving and coming back', async () => {
    await startAt(3_000_000);
    view!.rerender(props({ active: false })); await flush(); // cancels, spends the token
    view!.rerender(props({ active: true })); await flush();
    refreshMode = 'instant'; click(mic()); await flush(); // a new tap, a new recording
    expect(store.getState().transcription.status).toBe('recording');
    Date.now = () => 3_000_400;
    answers[0]('off'); await flush(); // the first tap's answer, late
    expect(streams.at(-1)!.live).toBe(true);
    expect(store.getState().transcription.status).toBe('recording');
  });
  it('an answer that arrives while the page is hidden, or after the mic is gone, does nothing', async () => {
    await startAt(4_000_000);
    const live = streams[0];
    Date.now = () => 4_000_300;
    doc.visibilityState = 'hidden';
    answers.at(-1)!('off'); await flush();
    expect(live.live).toBe(true); // (the let-go for hiding is a separate trigger, not fired here)
    expect(findAll(view!.tree(), (e) => 'data-voice-line' in e.props)).toEqual([]);
  });
});

describe('when voice is off or has no key', () => {
  it.each(['off', 'no_key'])('%s: the mic stays, marked, a tap says why and starts nothing', async (kind) => {
    availability = { kind };
    view = mount(DictationMic, props());
    expect(JSON.stringify(view.tree())).toContain('data-voice-marker');
    click(mic()); await flush();
    const line = findAll(view.tree(), (e) => 'data-voice-line' in e.props)[0];
    expect(JSON.stringify(line)).toMatch(kind === 'off' ? /switched off/ : /speech key/);
    expect(streams.length).toBe(0);
    expect(framesOf('voice_start')).toEqual([]);
  });
});

describe('the voice line on screen', () => {
  it('stays under the header (a window that scrolls when the screen is short) and keeps the messages clear of the band it covers', async () => {
    const vars: Record<string, string> = {};
    const rect = (top: number, bottom: number) => ({ getBoundingClientRect: () => ({ top, bottom, height: bottom - top }) });
    Object.assign(doc, {
      documentElement: { style: { setProperty: (n: string, v: string) => { vars[n] = v; }, removeProperty: (n: string) => { delete vars[n]; } } },
      querySelector: (sel: string) => (sel === '.aerie-composer-wrap' ? rect(314, 430) : sel === '[data-messages-header]' ? rect(0, 101) : sel === '[data-voice-line]' ? rect(269, 307) : null),
    });
    availability = { kind: 'off' };
    view = mount(DictationMic, props());
    click(mic()); await flush();
    const line = findAll(view.tree(), (e) => 'data-voice-line' in e.props)[0];
    expect(line).toBeTruthy();
    // room between the header and the box, less the gap each side: 314 - 101 - 8 - 8 = 197
    expect(line.props.style.maxHeight).toBe(197);
    expect(line.props.style.overflowY).toBe('auto');
    expect(vars['--float-reserve']).toBe(`${314 - 269}px`);
    view.rerender(props({ generating: true }));
    expect(findAll(view.tree(), (e) => 'data-voice-line' in e.props)[0].props.style.maxHeight).toBe(197 - 48); // Stop generating is under it
    // dismissed: the room is given back
    const dismiss = findAll(view.tree(), (e) => e.props['aria-label'] === 'Dismiss')[0];
    click(dismiss); await flush();
    expect(vars['--float-reserve']).toBeUndefined();
  });
  it('closing the screen with the line up gives the room back too', async () => {
    const vars: Record<string, string> = {};
    const rect = (top: number, bottom: number) => ({ getBoundingClientRect: () => ({ top, bottom, height: bottom - top }) });
    Object.assign(doc, {
      documentElement: { style: { setProperty: (n: string, v: string) => { vars[n] = v; }, removeProperty: (n: string) => { delete vars[n]; } } },
      querySelector: (sel: string) => (sel === '.aerie-composer-wrap' ? rect(314, 430) : sel === '[data-messages-header]' ? rect(0, 101) : sel === '[data-voice-line]' ? rect(269, 307) : null),
    });
    availability = { kind: 'off' };
    view = mount(DictationMic, props());
    click(mic()); await flush();
    expect(vars['--float-reserve']).toBeDefined();
    view.unmount(); view = null;
    expect(vars['--float-reserve']).toBeUndefined();
  });
});

describe('a double mount (React StrictMode in a development build mounts, lets go and mounts again)', () => {
  it('leaves exactly one let-go set of listeners, one liveness watch for a recording, and everything released at the end', async () => {
    const first = mount(DictationMic, props());
    first.unmount(); // StrictMode's simulated unmount
    expect([...(docListeners.visibilitychange ?? [])].length).toBe(0);
    expect([...(winListeners.pagehide ?? [])].length).toBe(0);
    view = mount(DictationMic, props()); // and the real mount
    expect(docListeners.visibilitychange.length).toBe(1);
    expect(winListeners.pagehide.length).toBe(1);
    expect(winListeners.offline.length).toBe(1);
    await startRecording();
    expect(watches.filter((w) => !w.stopped).length).toBe(1);
    doc.visibilityState = 'hidden'; fire(docListeners, 'visibilitychange');
    expect(streams[0].live).toBe(false);
    expect(watches.every((w) => w.stopped)).toBe(true);
    expect(framesOf('voice_cancel').length).toBe(1);
  });
});
