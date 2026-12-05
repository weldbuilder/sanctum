import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

// The server refuses a person's 13th open window with close code 1013. The app must not retry in a tight loop against that, and must say why.

class FakeSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static all: FakeSocket[] = [];
  readyState = FakeSocket.OPEN;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e?: { code?: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) { FakeSocket.all.push(this); }
  sent: string[] = [];
  send(d: string) { this.sent.push(d); }
  close() {}
}

beforeEach(() => {
  FakeSocket.all = [];
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal('window', { location: { protocol: 'http:', host: 'localhost' } });
  vi.stubGlobal('document', { hidden: false });
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.stubGlobal('fetch', () => Promise.resolve({ ok: false, json: async () => null }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

async function fresh() {
  vi.resetModules();
  const mod = await import('./chat');
  mod.useChatStore.getState().connect();
  return mod;
}
const last = () => FakeSocket.all[FakeSocket.all.length - 1];
/** The socket opens (the server accepted the upgrade) and is then closed with this code. */
function openThenClose(code: number) { last().onopen?.(); last().onclose?.({ code }); }

describe('a refused connection (close code 1013)', () => {
  it('shows the one plain sentence, even though the socket opened first', async () => {
    const { useChatStore, TOO_MANY_WINDOWS_NOTICE } = await fresh();
    openThenClose(1013);
    expect(TOO_MANY_WINDOWS_NOTICE).toBe('Too many Sanctum windows are open. Close one and this one will reconnect.');
    expect(useChatStore.getState().lastError).toEqual({ code: 'too_many_windows', message: TOO_MANY_WINDOWS_NOTICE });
  });

  it('is retried only after 10 s, then 20 s, then 30 s, then every minute, never sooner', async () => {
    await fresh();
    const waits = [10000, 20000, 30000, 60000, 60000];
    for (const wait of waits) {
      const before = FakeSocket.all.length;
      openThenClose(1013);
      vi.advanceTimersByTime(wait - 1);
      expect(FakeSocket.all.length).toBe(before);
      vi.advanceTimersByTime(1);
      expect(FakeSocket.all.length).toBe(before + 1);
    }
  });

  it('the usual drops still retry at the usual pace (an abnormal close is retried within a second or two)', async () => {
    await fresh();
    const before = FakeSocket.all.length;
    openThenClose(1006);
    vi.advanceTimersByTime(1000);
    expect(FakeSocket.all.length).toBe(before + 1);
  });

  it('a connection that is accepted clears the notice and starts the delays again', async () => {
    const { useChatStore } = await fresh();
    openThenClose(1013);
    vi.advanceTimersByTime(10000);
    openThenClose(1013);
    vi.advanceTimersByTime(20000);
    last().onopen?.();
    expect(useChatStore.getState().lastError?.code).toBe('too_many_windows'); // opening alone is not being accepted
    last().onmessage?.({ data: JSON.stringify({ type: 'connected', threads: [], activeThreadId: null, commands: [] }) });
    expect(useChatStore.getState().lastError).toBeNull();
    const before = FakeSocket.all.length;
    openThenClose(1013);
    vi.advanceTimersByTime(10000);
    expect(FakeSocket.all.length).toBe(before + 1); // back to 10 s, not 30
  });

  it('the existing connection banner shows the sentence', async () => {
    const { TOO_MANY_WINDOWS_NOTICE } = await fresh();
    const { ConnectionStatus } = await import('../components/ConnectionStatus');
    const html = renderToStaticMarkup(React.createElement(ConnectionStatus, { state: 'disconnected', error: { code: 'too_many_windows', message: TOO_MANY_WINDOWS_NOTICE }, pendingCount: 0 }));
    expect(html).toContain(TOO_MANY_WINDOWS_NOTICE);
  });
});

describe('a message typed while the connection is down is not lost to a refused socket', () => {
  const msg = { type: 'message', threadId: 't1', content: 'Sam to Echo: are you there?', contentType: 'text' } as never;
  const sentMessages = (sock: FakeSocket) => sock.sent.map((x) => JSON.parse(x)).filter((m) => m.type === 'message');

  it('queued while connecting, then the socket opens and is refused (1013): nothing was sent and the message is still queued and counted', async () => {
    const { useChatStore } = await fresh();
    const first = last();
    first.readyState = 0;
    useChatStore.getState().send(msg);
    expect(useChatStore.getState().pendingMessages).toHaveLength(1);
    first.readyState = 1;
    first.onopen?.();
    expect(sentMessages(first)).toEqual([]); // opening is not being accepted
    first.onclose?.({ code: 1013 });
    expect(sentMessages(first)).toEqual([]);
    expect(useChatStore.getState().pendingMessages).toHaveLength(1);
    expect(useChatStore.getState().lastError?.code).toBe('too_many_windows');
  });

  it('a message sent on a socket that is open but not yet accepted is queued, not sent', async () => {
    const { useChatStore } = await fresh();
    last().onopen?.();
    useChatStore.getState().send(msg);
    expect(sentMessages(last())).toEqual([]);
    expect(useChatStore.getState().pendingMessages).toHaveLength(1);
  });

  it('the queue is sent when the server says connected, once, with everything it carried', async () => {
    const { useChatStore } = await fresh();
    useChatStore.getState().send({ ...(msg as object), metadata: { attachments: [{ fileId: 'f1' }] } } as never);
    last().onopen?.();
    last().onmessage?.({ data: JSON.stringify({ type: 'connected', threads: [], activeThreadId: null, commands: [] }) });
    const sent = sentMessages(last());
    expect(sent).toHaveLength(1);
    expect(sent[0].content).toBe('Sam to Echo: are you there?');
    expect(sent[0].metadata).toEqual({ attachments: [{ fileId: 'f1' }] });
    expect(useChatStore.getState().pendingMessages).toEqual([]);
  });

  it('the attempt count keeps rising across refusals (it used to be reset by the open that came first)', async () => {
    const { useChatStore } = await fresh();
    openThenClose(1013);
    vi.advanceTimersByTime(10000);
    openThenClose(1013);
    expect(useChatStore.getState().reconnectAttempt).toBe(2);
  });

  it('the banner shows the sentence and the queued count together', async () => {
    const { TOO_MANY_WINDOWS_NOTICE } = await fresh();
    const { ConnectionStatus } = await import('../components/ConnectionStatus');
    const html = renderToStaticMarkup(React.createElement(ConnectionStatus, { state: 'disconnected', error: { code: 'too_many_windows', message: TOO_MANY_WINDOWS_NOTICE }, pendingCount: 1 }));
    expect(html).toContain(TOO_MANY_WINDOWS_NOTICE);
    expect(html).toContain('1 message queued');
  });

  const connectedMsg = JSON.stringify({ type: 'connected', threads: [], activeThreadId: null, commands: [] });

  it('after an accepted socket closes, the next socket is not trusted until it too is accepted (a message waits)', async () => {
    const { useChatStore } = await fresh();
    last().onopen?.();
    last().onmessage?.({ data: connectedMsg });
    last().onclose?.({ code: 1006 });
    vi.advanceTimersByTime(1000);
    const second = last();
    second.onopen?.();
    useChatStore.getState().send(msg);
    expect(sentMessages(second)).toEqual([]);
    expect(useChatStore.getState().pendingMessages).toHaveLength(1);
    second.onmessage?.({ data: connectedMsg });
    expect(sentMessages(second)).toHaveLength(1);
  });

  it('the retry counter starts again when the server says connected', async () => {
    const { useChatStore } = await fresh();
    openThenClose(1013);
    vi.advanceTimersByTime(10000);
    openThenClose(1013);
    vi.advanceTimersByTime(20000);
    expect(useChatStore.getState().reconnectAttempt).toBe(2);
    last().onopen?.();
    expect(useChatStore.getState().reconnectAttempt).toBe(2); // opening is not being accepted
    last().onmessage?.({ data: connectedMsg });
    expect(useChatStore.getState().reconnectAttempt).toBe(0);
  });

  it('the queued line says "1 message queued" and "2 messages queued"', async () => {
    const { TOO_MANY_WINDOWS_NOTICE } = await fresh();
    const { ConnectionStatus } = await import('../components/ConnectionStatus');
    const html = (n: number) => renderToStaticMarkup(React.createElement(ConnectionStatus, { state: 'disconnected', error: { code: 'too_many_windows', message: TOO_MANY_WINDOWS_NOTICE }, pendingCount: n }));
    expect(html(1)).toContain('1 message queued');
    expect(html(1)).not.toContain('1 messages');
    expect(html(2)).toContain('2 messages queued');
  });
});

