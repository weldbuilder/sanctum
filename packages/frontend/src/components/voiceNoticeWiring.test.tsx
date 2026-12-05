// The two joins the notice depends on, each against the real thing: the store turning a server message into its state, and the composer
// drawing the notice from that state.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
// Everything this file needs is loaded fresh, after its own stand-in for zustand is installed, and the stand-in and the module cache are cleared
// again when the file is done, so nothing here depends on, or leaks into, another file when tests run without isolation.
let useChatStore: typeof import('../store/chat').useChatStore;
let Composer: typeof import('./Composer').Composer;
let VoiceSession: typeof import('./voiceSession').VoiceSession;
beforeAll(async () => {
  vi.resetModules();
  // Server rendering reads a store's INITIAL state, never what was set since. This test wants the current state, so the stores read it directly.
  vi.doMock('zustand', async () => {
    const actual = await vi.importActual<typeof import('zustand')>('zustand');
    const create: any = (init?: any) => {
      if (!init) return (init2: any) => create(init2);
      const api = actual.createStore(init);
      return Object.assign((sel: (s: any) => any = (x) => x) => sel(api.getState()), api);
    };
    return { ...actual, create };
  });
  ({ useChatStore } = await import('../store/chat'));
  ({ Composer } = await import('./Composer'));
  ({ VoiceSession } = await import('./voiceSession'));
});
afterAll(() => { vi.doUnmock('zustand'); vi.resetModules(); });

class FakeSocket {
  static OPEN = 1; static CONNECTING = 0; static CLOSED = 3;
  readyState = 0;
  onopen: (() => void) | null = null; onmessage: ((e: { data: string }) => void) | null = null; onclose: (() => void) | null = null; onerror: (() => void) | null = null;
  sent: string[] = [];
  static last: FakeSocket;
  constructor() { FakeSocket.last = this; }
  send(d: string) { this.sent.push(d); }
  close() { this.readyState = 3; }
}

const idle = { status: 'idle' as const, text: null, error: null, reason: null };
const deliver = (m: unknown) => FakeSocket.last.onmessage?.({ data: JSON.stringify(m) });

beforeEach(() => {
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal('window', { location: { pathname: '/', host: 'x' }, __sanctumWsListeners: [] });
  vi.stubGlobal('document', { hidden: false });
  useChatStore.setState({ transcription: { ...idle } });
  useChatStore.getState().connect();
  FakeSocket.last.readyState = 1;
  FakeSocket.last.onopen?.();
});
afterEach(() => { useChatStore.getState().disconnect(); vi.unstubAllGlobals(); });

describe('the store keeps what the server said about a recording', () => {
  it('keeps the reason of a recording the server ended (R4)', () => {
    const s = new VoiceSession({ send: () => {}, readChunk: async () => null, stopRecorder: () => {}, releaseMic: () => {} }, 'mine');
    for (const reason of ['idle', 'too_long', 'busy', 'server_busy', 'lost', 'too_fast', 'failed'] as const) {
      deliver({ type: 'transcription_status', status: 'error', error: 'Recording ended', reason, recordingId: 'mine' });
      expect(useChatStore.getState().transcription.reason).toBe(reason);
      useChatStore.getState().clearTranscription();
    }
    expect(s.id).toBe('mine');
  });
  it('ignores a message about a recording the person has since left behind', () => {
    new VoiceSession({ send: () => {}, readChunk: async () => null, stopRecorder: () => {}, releaseMic: () => {} }, 'newer');
    deliver({ type: 'transcription_status', status: 'error', error: 'Recording ended', reason: 'lost', recordingId: 'older' });
    expect(useChatStore.getState().transcription.reason).toBeNull();
    expect(useChatStore.getState().transcription.status).toBe('idle');
  });
  it('a message with no id (an older server) is still taken', () => {
    deliver({ type: 'transcription_status', status: 'error', error: 'x', reason: 'idle' });
    expect(useChatStore.getState().transcription.reason).toBe('idle');
  });
  it('an ordinary failure carries no reason', () => {
    deliver({ type: 'transcription_status', status: 'error', error: 'No speech detected' });
    expect(useChatStore.getState().transcription.reason).toBeNull();
  });
});

describe('the composer draws the notice for the reason in the store (R3)', () => {
  const render = () => renderToStaticMarkup(<Composer onSend={() => {}} onStop={() => {}} isStreaming={false} disabled={false} />);
  it('shows the sentence, in the composer notice element, for each reason', () => {
    const want: Record<string, string> = {
      idle: 'The recording stopped because no sound was arriving. Tap the mic to try again.',
      too_long: 'That recording reached the length limit, so it was stopped.',
      busy: 'Your earlier recordings are still being turned into text. Tap the mic to try again in a moment.',
      server_busy: 'Sanctum is busy turning other recordings into text. Tap the mic to try again in a moment.',
      lost: 'The connection dropped during that recording, so it was lost. Tap the mic to try again.',
      too_fast: 'That recording was arriving faster than it could be taken in, so it was stopped. Tap the mic to try again.',
      failed: 'That recording could not be turned into text. Tap the mic to try again.',
    };
    for (const [reason, text] of Object.entries(want)) {
      useChatStore.setState({ transcription: { status: 'error', text: null, error: 'Recording ended', reason: reason as never } });
      const html = render();
      expect(html, reason).toContain(`<div class="upload-error" role="status" data-testid="voice-ended-notice">${text}</div>`);
    }
  });
  it('shows nothing when no recording was ended', () => {
    expect(render()).not.toContain('voice-ended-notice');
  });
});
