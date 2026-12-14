import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// A stored message can change after it is shown (a steer goes from queued to delivered). The server sends
// message_updated; the store replaces the one it shows instead of adding a second copy.

class FakeSocket {
  static OPEN = 1;
  static last: FakeSocket;
  readyState = FakeSocket.OPEN;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) { FakeSocket.last = this; }
  send() {}
  close() {}
}

const msg = (over: object) => ({ id: 'u1', thread_id: 't1', role: 'user', content: 'and the other one', content_type: 'text', platform: 'web', metadata: {}, sequence: 1, created_at: '2026-01-01T00:00:00Z', ...over });

async function open() {
  vi.resetModules();
  const { useChatStore } = await import('./chat');
  useChatStore.setState({ activeThreadId: 't1', messages: [] });
  useChatStore.getState().connect();
  const send = (m: object) => FakeSocket.last.onmessage!({ data: JSON.stringify(m) });
  return { useChatStore, send };
}

beforeEach(() => {
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal('window', { location: { protocol: 'http:', host: 'localhost' } });
  vi.stubGlobal('document', { hidden: false });
  vi.stubGlobal('requestAnimationFrame', () => 0);
  vi.stubGlobal('cancelAnimationFrame', () => {});
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('message_updated', () => {
  it('replaces the shown message in place', async () => {
    const { useChatStore, send } = await open();
    send({ type: 'message', message: msg({ metadata: { external: { steer: 'queued' } } }) });
    send({ type: 'message_updated', message: msg({ metadata: { external: { steer: 'delivered' } } }) });
    const shown = useChatStore.getState().messages;
    expect(shown).toHaveLength(1);
    expect(shown[0].metadata).toEqual({ external: { steer: 'delivered' } });
  });

  it('adds a message this client had not seen, and ignores other threads', async () => {
    const { useChatStore, send } = await open();
    send({ type: 'message_updated', message: msg({ id: 'u2' }) });
    send({ type: 'message_updated', message: msg({ id: 'u3', thread_id: 't2' }) });
    expect(useChatStore.getState().messages.map(m => m.id)).toEqual(['u2']);
  });
});
