// The runtime's own events (`events` in docs/EXTERNAL-RUNTIME.md): one stream the app holds open, so what the runtime says
// unprompted (a proactive message, a renamed thread, a delivered steer, its health) reaches every open surface.
// Reconnects from the last event id it saw (kept in the database, so a restart resumes too), and syncs what a gap may have
// missed. Everything it adds goes through the same de-duplicating cache as a sync, so a repeat is harmless.
import { getConfig, setConfig } from '../db.js';
import { bindCurrentTenant, tenantLocal } from '../../tenancy/context.js';
import { liveAgent } from '../agent.js';
import { streamEvents, type Health, type StreamEvent } from './client.js';
import { cacheRuntimeMessage, isStreamingTurn, localThreadOf, markDelivered, syncThreads, upsertLocalThread } from './turn.js';

const LAST_ID = 'external.events.last';
const evLocal = tenantLocal<{ ac: AbortController | null; health: Health | null }>(() => ({ ac: null, health: null }));

export const lastHealth = (): Health | null => evLocal.get().health;

export function startEvents(): void {
  const st = evLocal.get();
  if (st.ac) return;
  st.ac = new AbortController();
  void bindCurrentTenant(listen)(st.ac.signal);
}

export function stopEvents(): void {
  const st = evLocal.get();
  st.ac?.abort();
  st.ac = null;
}

const pause = (ms: number, signal: AbortSignal) => new Promise<void>(r => {
  const t = setTimeout(r, ms);
  signal.addEventListener('abort', () => { clearTimeout(t); r(); }, { once: true });
});

async function listen(signal: AbortSignal): Promise<void> {
  let delay = 1_000;
  while (!signal.aborted) {
    try {
      for await (const ev of streamEvents(signal, getConfig(LAST_ID) || undefined)) {
        delay = 1_000;
        await handleEvent(ev);
        if (ev.id) setConfig(LAST_ID, ev.id);
      }
    } catch (err) {
      if (signal.aborted) return;
      console.warn(`[external] the event stream dropped: ${(err as Error).message}`);
    }
    if (signal.aborted) return;
    await pause(delay, signal);
    delay = Math.min(delay * 2, 60_000);
    // Whatever the gap held that the runtime cannot replay comes in through history.
    await syncThreads().catch(err => console.warn(`[external] sync after reconnect failed: ${err.message}`));
  }
}

export async function handleEvent(ev: StreamEvent): Promise<void> {
  const d = ev.data;
  switch (ev.event) {
    case 'message': {
      const local = localThreadOf(String(d.threadId));
      if (!local) { await syncThreads(); return; } // a thread the app has not seen: the sync brings it and its messages
      const m = d.message;
      if (m?.role === 'companion' && m.turnId && isStreamingTurn(m.turnId)) return; // the open stream saves that reply
      const added = cacheRuntimeMessage(local, m);
      if (added && d.notify === true && m.role === 'companion') liveAgent()?.pushReply(local, m.text);
      return;
    }
    case 'thread.updated':
      upsertLocalThread(d);
      return;
    case 'input.delivered':
      markDelivered(String(d.inputId));
      return;
    case 'health':
      evLocal.get().health = d;
      return;
    case 'sync.required': // the runtime cannot replay from our last id
      setConfig(LAST_ID, '');
      await syncThreads();
      return;
  }
}
