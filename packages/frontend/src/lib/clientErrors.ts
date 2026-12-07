import { BASE } from './base';

/** The body POST /api/client-errors takes: where it happened, what it said, and the stack. Nothing the person typed or saw. The server cuts every field. */
export function errorReport(error: unknown, route: string): { route: string; message: string; stack: string } {
  const e = error instanceof Error ? error : new Error(String(error));
  return {
    route: route.split(/[?#]/)[0], // the query can hold what the person typed: it never leaves the browser
    message: String(e.message || e.name || 'error'),
    stack: String(e.stack || ''),
  };
}

/** Tell the server (once per call; the caller keeps it to once per error). Never throws, never waits. */
export function reportClientError(error: unknown, route: string): void {
  try {
    void fetch(`${BASE}/api/client-errors`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(errorReport(error, route)),
    }).catch(() => {});
  } catch { /* nothing to tell */ }
}
