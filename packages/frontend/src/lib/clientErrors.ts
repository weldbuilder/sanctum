import { BASE } from './base';

/** The body POST /api/client-errors takes: where it happened, what it said, and the top of the stack. Nothing the person typed or saw. */
export function errorReport(error: unknown, route: string): { route: string; message: string; stack: string } {
  const e = error instanceof Error ? error : new Error(String(error));
  return {
    route: route.split(/[?#]/)[0].slice(0, 80),
    message: String(e.message || e.name || 'error').slice(0, 200),
    stack: String(e.stack || '').split('\n').slice(0, 20).map((l) => l.slice(0, 200)).join('\n'),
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
