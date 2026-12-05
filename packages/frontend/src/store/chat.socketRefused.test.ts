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
  send() {}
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
