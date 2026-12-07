// Whether an address answers at all: any HTTP reply counts, a refused connection or a timeout does not. Never throws, never reads the body.
export async function reachable(url: string, timeoutMs = 1500): Promise<boolean> {
  try {
    const res = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(timeoutMs), redirect: 'manual' });
    await res.body?.cancel().catch(() => {});
    return true;
  } catch {
    return false;
  }
}
