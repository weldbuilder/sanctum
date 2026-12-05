/**
 * A tiny stand-in for React's hooks, for tests only: the repo has no DOM test library, and a component's effects never run under
 * react-dom/server. This runs a function component's hooks (useState, useRef, useEffect, useCallback, useMemo) for real, re-renders
 * when state changes, and runs effect cleanups on unmount. It draws nothing; the test reads the elements the component returned.
 * A test file swaps it in with vi.doMock('react', ...) (see DictationMic.test.tsx).
 * The phone package's own copy of the rooms' helper (the two packages share no code), with useSyncExternalStore and useLayoutEffect added for the
 * phone's store hooks.
 */
type Cell = Record<string, any>;

let active: Runtime | null = null;

class Runtime {
  cells: Cell[] = [];
  i = 0;
  effects: (() => void)[] = [];
  rendering = false;
  dirty = false;
  mounted = true;
  out: any = null;
  constructor(private readonly fn: (props: any) => any, public props: any) {}

  render(): void {
    if (!this.mounted) return;
    this.rendering = true;
    try {
      do {
        this.dirty = false;
        this.i = 0;
        const prev = active;
        active = this;
        try { this.out = this.fn(this.props); } finally { active = prev; }
        const run = this.effects; this.effects = [];
        for (const e of run) e();
      } while (this.dirty);
    } finally { this.rendering = false; }
  }
  schedule(): void { if (this.rendering) this.dirty = true; else this.render(); }
}

const rt = (): Runtime => { if (!active) throw new Error('a hook was called outside a render'); return active; };
const changed = (a?: unknown[], b?: unknown[]) => !a || !b || a.length !== b.length || a.some((x, k) => !Object.is(x, b[k]));

export const hooks = {
  useState<T>(init: T | (() => T)): [T, (v: T | ((p: T) => T)) => void] {
    const r = rt(); const k = r.i++;
    if (!r.cells[k]) r.cells[k] = { v: typeof init === 'function' ? (init as () => T)() : init };
    const c = r.cells[k];
    return [c.v, (n) => { const nv = typeof n === 'function' ? (n as (p: T) => T)(c.v) : n; if (!Object.is(nv, c.v)) { c.v = nv; r.schedule(); } }];
  },
  useRef<T>(init: T): { current: T } {
    const r = rt(); const k = r.i++;
    if (!r.cells[k]) r.cells[k] = { current: init };
    return r.cells[k] as { current: T };
  },
  useMemo<T>(f: () => T, deps?: unknown[]): T {
    const r = rt(); const k = r.i++;
    const c = r.cells[k];
    if (!c || changed(c.deps, deps)) r.cells[k] = { deps, v: f() };
    return r.cells[k].v;
  },
  useCallback<T>(f: T, deps?: unknown[]): T { return hooks.useMemo(() => f, deps); },
  useSyncExternalStore<T>(subscribe: (fn: () => void) => () => void, get: () => T): T {
    const r = rt(); const k = r.i++;
    const cell: Cell = r.cells[k] ?? (r.cells[k] = {});
    const value = get();
    cell.last = value;
    if (!cell.subscribed) {
      cell.subscribed = true;
      r.effects.push(() => { cell.cleanup = subscribe(() => { const now = get(); if (!Object.is(now, cell.last)) { cell.last = now; r.schedule(); } }); });
    }
    return value;
  },
  useLayoutEffect(f: () => void | (() => void), deps?: unknown[]): void { hooks.useEffect(f, deps); },
  useEffect(f: () => void | (() => void), deps?: unknown[]): void {
    const r = rt(); const k = r.i++;
    const prev = r.cells[k];
    if (prev && !changed(prev.deps, deps)) return;
    const cell: Cell = { deps, cleanup: prev?.cleanup };
    r.cells[k] = cell;
    r.effects.push(() => { cell.cleanup?.(); const c = f(); cell.cleanup = typeof c === 'function' ? c : undefined; });
  },
};

export interface Mounted {
  /** The elements the component last returned. */
  tree: () => any;
  rerender: (props?: any) => void;
  unmount: () => void;
}

export function mount(fn: (props: any) => any, props: any = {}): Mounted {
  const r = new Runtime(fn, props);
  r.render();
  return {
    tree: () => r.out,
    rerender: (p) => { if (p) r.props = p; r.render(); },
    unmount: () => {
      r.mounted = false;
      for (const c of r.cells) { if (c?.cleanup) { const f = c.cleanup; c.cleanup = undefined; f(); } }
    },
  };
}

/** Every element in a returned tree that matches. */
export function findAll(node: any, pred: (el: any) => boolean, out: any[] = []): any[] {
  if (node == null || typeof node !== 'object') return out;
  if (Array.isArray(node)) { for (const n of node) findAll(n, pred, out); return out; }
  if (node.props) { if (pred(node)) out.push(node); findAll(node.props.children, pred, out); }
  return out;
}

/** Press a control the way a person can: a disabled one does nothing, and a test that tries it is wrong, so it throws. */
export function click(el: { props: { disabled?: boolean; onClick?: (e?: unknown) => void } }): void {
  if (el.props.disabled) throw new Error('a disabled control cannot be pressed');
  el.props.onClick?.({ preventDefault() {}, stopPropagation() {} });
}
