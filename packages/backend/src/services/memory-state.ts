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
    if (threadId === undefined) injected.get().clear();
    else injected.get().delete(key(threadId));
  } catch { /* no tenant to reset */ }
}

// What Revien put into the prompt of a thread's latest turn, for the Claude path where the Mind's block arrives later, from a hook.
const RECALLED_TTL_MS = 60_000;
const lastRecalled = tenantLocal(() => new Map<string, { text: string; at: number }>());

export function setRecalledBlock(threadId: string | undefined, text: string): void {
  const m = lastRecalled.get();
  m.delete(key(threadId)); m.set(key(threadId), { text, at: Date.now() });
  while (m.size > MAX_THREADS) m.delete(m.keys().next().value as string);
}

/** The lines Revien put into this thread's latest prompt, while that turn is still the current one ('' otherwise). */
export function recalledBlock(threadId: string | undefined): string {
  const v = lastRecalled.get().get(key(threadId));
  return v && Date.now() - v.at < RECALLED_TTL_MS ? v.text : '';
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
