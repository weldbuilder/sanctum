// The real socket module with a fake WebSocket: a story_update from the server becomes the window event the Shelf app re-reads on.
import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';

class FakeSocket {
  static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
  static last: FakeSocket;
  readyState = 0;
  onopen: (() => void) | null = null; onclose: (() => void) | null = null; onmessage: ((e: { data: string }) => void) | null = null; onerror: ((e: unknown) => void) | null = null;
  constructor(public url: string) { FakeSocket.last = this; }
  send() {}
  close() { this.readyState = 3; }
  open() { this.readyState = 1; this.onopen?.(); }
  say(o: object) { this.onmessage?.({ data: JSON.stringify(o) }); }
}

let socket: typeof import('./socket');
beforeAll(async () => { vi.resetModules(); socket = await import('./socket'); });
afterAll(() => { vi.resetModules(); });
afterEach(() => { socket.disconnect(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('story_update', () => {
  it('is handed to the page as aerie:story-update, naming the book', () => {
    const heard: unknown[] = [];
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', FakeSocket);
    vi.stubGlobal('window', { location: { protocol: 'http:', host: 'x.test' }, addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout, dispatchEvent: (e: CustomEvent) => { heard.push([e.type, e.detail]); return true; } });
    vi.stubGlobal('document', { hidden: false, visibilityState: 'visible', addEventListener() {}, removeEventListener() {} });
    vi.stubGlobal('navigator', { onLine: true });
    vi.spyOn(console, 'log').mockImplementation(() => {});
    socket.connect();
    FakeSocket.last.open();
    heard.length = 0;
    FakeSocket.last.say({ type: 'story_update', bookId: 'b1' });
    expect(heard).toEqual([['aerie:story-update', { bookId: 'b1' }]]);
  });
});
