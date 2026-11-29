// The two things every Revien call needs: whether Revien is the chosen memory (and where it listens), and one JSON POST.
// Split out of revien.ts so the archive queue can reach Revien without importing the recall code.
import { getSanctumConfig } from '../config.js';
import { tenancyEnabled } from '../tenancy/context.js';

export interface RevienSettings { enabled: boolean; url: string; recall_limit: number; timeout_ms: number }

/** The tenant's Revien settings, or null when Revien is not the chosen memory. */
export function revienSettings(): RevienSettings | null {
  const r = getSanctumConfig().revien as RevienSettings | undefined;
  // Tenant mode reads the effective boolean only: anything but `true` is off (a string "false" or `yes` is never a truthy switch).
  if (tenancyEnabled()) return r && r.enabled === true ? r : null;
  return r && r.enabled ? r : null;
}

/** An HTTP failure from Revien, with the status so a caller can tell "gone" (404) from "down". */
export class RevienHttpError extends Error {
  constructor(readonly status: number) { super(`HTTP ${status}`); }
}

export async function revienPost(url: string, body: unknown, timeoutMs: number): Promise<any> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new RevienHttpError(res.status);
  return res.json();
}

/** A read from Revien (GET). Same failure shape as revienPost. */
export async function revienGet(url: string, timeoutMs: number): Promise<any> {
  const res = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new RevienHttpError(res.status);
  return res.json();
}
