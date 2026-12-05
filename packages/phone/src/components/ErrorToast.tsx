// The pop-up at the bottom of Messages ("Failed to read…", "Only 3 more documents can be added"). It sits above everything that floats over the message box
// and under the header, by measuring them (lib/toast-place.ts). It is announced to screen readers: the wrapper is always there, and its words change.
// Written for Sanctum.
import React, { useLayoutEffect, useRef, useState } from 'react';
import { placeToast, type ToastPlace } from '../lib/toast-place';
import { setFloatReserve } from '../lib/float-reserve';

/** The measured top of the message box and of everything marked as floating above it. */
export function measureFloorTop(root: ParentNode = document): number | null {
  const wrap = root.querySelector<HTMLElement>('.aerie-composer-wrap');
  if (!wrap) return null;
  let top = wrap.getBoundingClientRect().top;
  for (const el of Array.from(wrap.querySelectorAll<HTMLElement>('[data-float-above]'))) {
    const r = el.getBoundingClientRect();
    if (r.height > 0) top = Math.min(top, r.top);
  }
  return top;
}

export function measureHeaderBottom(root: ParentNode = document): number | null {
  const header = root.querySelector<HTMLElement>('[data-messages-header]');
  return header ? header.getBoundingClientRect().bottom : null;
}

/** Taps pass through the pop-up (Stop generating and the box stay reachable) except where it scrolls inside its own window above the box. */
export function toastPointerEvents(place: ToastPlace | null): 'auto' | 'none' {
  return place && place.scrolls && !place.overlapsBox ? 'auto' : 'none';
}

export function ErrorToast({ message, accent }: { message: string | null; accent: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<ToastPlace | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!message || !el) { setPlace(null); return; }
    const measure = () => {
      // Its own height, free of the cap it is given.
      const prev = el.style.maxHeight;
      el.style.maxHeight = 'none';
      const toastHeight = el.scrollHeight;
      el.style.maxHeight = prev;
      const vv = window.visualViewport;
      setPlace(placeToast({
        viewportHeight: vv ? vv.height + vv.offsetTop : window.innerHeight,
        floorTop: measureFloorTop(),
        headerBottom: measureHeaderBottom(),
        toastHeight,
      }));
    };
    measure();
    window.addEventListener('resize', measure);
    window.visualViewport?.addEventListener('resize', measure);
    window.visualViewport?.addEventListener('scroll', measure);
    // What floats above the box comes and goes while the toast is up (Stop generating, a reply bar): follow it.
    const wrap = document.querySelector('.aerie-composer-wrap');
    const watcher = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    if (wrap) watcher?.observe(wrap);
    const mutation = typeof MutationObserver === 'undefined' || !wrap ? null : new MutationObserver(measure);
    mutation?.observe(wrap!, { childList: true, subtree: true });
    return () => {
      window.removeEventListener('resize', measure);
      window.visualViewport?.removeEventListener('resize', measure);
      window.visualViewport?.removeEventListener('scroll', measure);
      watcher?.disconnect();
      mutation?.disconnect();
    };
  }, [message]);

  // The messages are moved up out from under it (not covered): room for the band from its top down to the message box.
  useLayoutEffect(() => {
    if (!message || !place) { setFloatReserve('toast', 0); return; }
    const wrap = document.querySelector('.aerie-composer-wrap');
    setFloatReserve('toast', wrap ? wrap.getBoundingClientRect().top - place.top : 0);
    return () => setFloatReserve('toast', 0);
  }, [message, place?.top, place?.maxHeight]);

  return (
    <div role="status" aria-live="polite" aria-atomic="true">
      {message && (
        <div
          ref={ref}
          data-toast=""
          className="aerie-on-accent fixed left-1/2 z-50 w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-[var(--shape-control)] px-4 py-2 text-xs font-medium opacity-90 backdrop-blur-sm"
          style={{
            backgroundColor: accent,
            // Taps pass through it (Stop generating and the box stay reachable), except where it scrolls inside its own window above the box: there it
            // takes the touch so its words can be read.
            pointerEvents: toastPointerEvents(place),
            top: place ? place.top : undefined,
            bottom: place ? undefined : '6rem',
            maxHeight: place ? place.maxHeight : undefined,
            overflowY: place?.scrolls ? 'auto' : 'hidden',
            visibility: place ? 'visible' : 'hidden',
          }}
        >
          {message}
        </div>
      )}
    </div>
  );
}
