// Written for Sanctum. Watch an element's size and apply the answer BEFORE the next paint: a resize that wraps a row of reactions must not show one frame
// of it over the date line. The change is applied through `flush` (React's flushSync in the app), so the re-render happens inside the observer callback
// instead of being scheduled for a later frame.
import { flushSync } from 'react-dom';

export function watchResize(el: Element, measure: () => void, flush: (fn: () => void) => void = flushSync): () => void {
  if (typeof ResizeObserver === 'undefined') return () => {};
  const watcher = new ResizeObserver(() => flush(measure));
  watcher.observe(el);
  return () => watcher.disconnect();
}
