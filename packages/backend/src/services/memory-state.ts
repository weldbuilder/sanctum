// Small in-memory state about recall, one per tenant (it is lost on a restart, by design): what Revien last said about its own health.
import { tenantLocal } from '../tenancy/context.js';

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
