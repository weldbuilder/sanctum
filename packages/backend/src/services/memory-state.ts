// Small in-memory state about recall, one per tenant (it is lost on a restart, by design).
//  - which Revien nodes were already put into a thread's prompts (so a node is said once per session);
//  - what Revien last said about its own health.
import { tenantLocal } from '../tenancy/context.js';

/** Node ids kept per thread, and threads kept: bounded, oldest first out. */
export const MAX_IDS_PER_THREAD = 200;
const MAX_THREADS = 100;

const injected = tenantLocal(() => new Map<string, Set<string>>());

const key = (threadId?: string) => threadId || '*';

export function injectedCount(threadId?: string): number {
  return injected.get().get(key(threadId))?.size ?? 0;
}

export function wasInjected(threadId: string | undefined, nodeId: string): boolean {
  return injected.get().get(key(threadId))?.has(nodeId) ?? false;
}

export function markInjected(threadId: string | undefined, nodeIds: string[]): void {
  if (!nodeIds.length) return;
  const m = injected.get();
  const k = key(threadId);
  const set = m.get(k) ?? new Set<string>();
  m.delete(k); m.set(k, set); // most recently used last
  for (const id of nodeIds) { set.delete(id); set.add(id); }
  while (set.size > MAX_IDS_PER_THREAD) set.delete(set.values().next().value as string);
  while (m.size > MAX_THREADS) m.delete(m.keys().next().value as string);
}

/** A thread's session reset (or, with no id, every thread's): what was injected is no longer in front of the model. */
export function resetInjected(threadId?: string): void {
  try {
    if (threadId === undefined) { injected.get().clear(); sentState.get().clear(); }
    else { injected.get().delete(key(threadId)); sentState.get().delete(key(threadId)); }
  } catch { /* no tenant to reset */ }
}

// The Mind's state line, per thread: what was last sent in a session that keeps its own history (a resumed harness session).
const sentState = tenantLocal(() => new Map<string, string>());

/** The state line to put into this turn's prompt. `everyTurn`: the prompt is rebuilt each turn and the line is not in the history, so it
 *  goes every time. Otherwise (a session that keeps its history) it goes only when its text changed since it was last sent in the session. */
export function mindStateFor(threadId: string | undefined, text: string, everyTurn: boolean): string {
  if (!text || everyTurn) return text;
  const m = sentState.get();
  const k = key(threadId);
  if (m.get(k) === text) return '';
  m.delete(k); m.set(k, text);
  while (m.size > MAX_THREADS) m.delete(m.keys().next().value as string);
  return text;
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
