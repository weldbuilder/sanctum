// Small in-memory state about recall, one per tenant (it is lost on a restart, by design).
//  - which Revien nodes and Mind state line a thread's session already holds (so each is said once per session);
//  - what Revien last said about its own health.
import { tenantLocal } from '../tenancy/context.js';

/** Node ids kept per thread, and threads kept: bounded, oldest first out. */
export const MAX_IDS_PER_THREAD = 200;
const MAX_THREADS = 100;

// What a thread's provider session already holds: recall's node ids and the Mind's last state line. Written only once a turn finished
// in that session, and read with the id of the session being resumed, so a new or another session simply holds nothing.
const said = tenantLocal(() => new Map<string, { session: string; nodes: Set<string>; state: string }>());

const key = (threadId?: string) => threadId || '*';

function heldBy(threadId: string | undefined, session: string | undefined) {
  const s = session ? said.get().get(key(threadId)) : undefined;
  return s?.session === session ? s : undefined;
}

export function injectedCount(threadId: string | undefined, session: string | undefined): number {
  return heldBy(threadId, session)?.nodes.size ?? 0;
}

export function wasInjected(threadId: string | undefined, session: string | undefined, nodeId: string): boolean {
  return heldBy(threadId, session)?.nodes.has(nodeId) ?? false;
}

/** A turn finished in `session` carrying these nodes (and this state line, if one was sent). A thread keeps one session's marks. */
export function markInjected(threadId: string | undefined, session: string, nodeIds: string[], state = ''): void {
  if (!session) return;
  const m = said.get();
  const k = key(threadId);
  const s = heldBy(threadId, session) ?? { session, nodes: new Set<string>(), state: '' };
  m.delete(k); m.set(k, s); // most recently used last
  for (const id of nodeIds) { s.nodes.delete(id); s.nodes.add(id); }
  if (state) s.state = state;
  while (s.nodes.size > MAX_IDS_PER_THREAD) s.nodes.delete(s.nodes.values().next().value as string);
  while (m.size > MAX_THREADS) m.delete(m.keys().next().value as string);
}

/** The Mind's state line for this turn's prompt. `everyTurn`: the prompt is rebuilt each turn and the line is not in the history, so it
 *  goes every time. Otherwise it goes unless `session` (the one being resumed) already holds this exact text. */
export function mindStateFor(threadId: string | undefined, session: string | undefined, text: string, everyTurn: boolean): string {
  return text && !everyTurn && heldBy(threadId, session)?.state === text ? '' : text;
}

// What Revien last said about its own health, for the status endpoint and for logging each change once.
export type RevienState = 'ok' | 'degraded' | 'down';
export interface RevienStatus { state: RevienState; note: string; at: string }

const health = tenantLocal((): RevienStatus => ({ state: 'ok', note: '', at: '' }));

export function getRevienStatus(): RevienStatus { return { ...health.get() }; }

/** Record the latest health. Returns true when the state itself changed (the caller logs then, and only then). */
export function setRevienHealth(state: RevienState, note: string): boolean {
  const before = health.get();
  const changed = before.state !== state;
  health.set({ state, note, at: new Date().toISOString() });
  return changed;
}

export function resetRevienHealth(): void { health.set({ state: 'ok', note: '', at: '' }); }

/** Revien answers but refuses this app's requests for lack of a token (401/403). Cleared only by an accepted write: an ingest or an archive. */
export const REFUSED_NOTE = 'Revien refused the request; it needs a pairing token';

/** An accepted write: if the status was "refused", it is not any more. True when it was (the caller logs and resumes archives). */
export function clearRefused(): boolean {
  if (health.get().note !== REFUSED_NOTE) return false;
  health.set({ state: 'ok', note: '', at: new Date().toISOString() });
  return true;
}
