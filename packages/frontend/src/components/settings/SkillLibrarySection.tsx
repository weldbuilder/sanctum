/**
 * The skill library (docs/SKILLS.md), in Settings → Status. Shown only while `skills.library` is on (GET /api/skill-library answers 404
 * otherwise, and nothing is drawn). The person decides proposals, promotes a shared version to core, rolls back, retires, and adopts
 * shared skills for this companion. No colour of its own: the settings primitives and the skin's tokens only.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Btn, EmptyState, Eyebrow, Pill } from './primitives';
import { Disclosure } from './Disclosure';

export interface LibrarySkillRow {
  tier: 'core' | 'shared';
  name: string;
  version: number;
  author: string;
  versions: Array<{ version: number; author: string }>;
  adoptedBy: string[];
}
export interface LibraryState {
  library: LibrarySkillRow[];
  proposals: Array<{ id: string; name: string; companion: string; at: string; note?: string }>;
  /** Which companion this page belongs to, as adoptions name it. */
  companion: string;
}
export type LibraryAction =
  | { kind: 'approve' | 'reject'; id: string }
  | { kind: 'promote'; name: string; version: number }
  | { kind: 'rollback'; tier: 'core' | 'shared'; name: string; version: number }
  | { kind: 'retire'; tier: 'core' | 'shared'; name: string }
  | { kind: 'adopt' | 'drop'; name: string };

const who = (author: string) => (author === 'person' ? 'you' : author);
const MUTED = 'var(--text-muted, #8a8178)';

export function SkillLibraryView({ state, busy, error, onAction }: {
  state: LibraryState;
  busy: boolean;
  error: string | null;
  onAction: (a: LibraryAction) => void;
}) {
  const row = (s: LibrarySkillRow) => {
    const earlier = s.versions.filter((v) => v.version !== s.version);
    const adopted = s.adoptedBy.includes(state.companion);
    return (
      <div key={`${s.tier}/${s.name}`} className="slib-row">
        <div className="slib-info">
          <span className="slib-name">{s.name}</span>
          <span className="slib-desc">version {s.version} by {who(s.author)}{s.tier === 'shared' && s.adoptedBy.length ? ` · used by ${s.adoptedBy.join(', ')}` : ''}</span>
          <div className="slib-actions">
            {s.tier === 'shared' && <Btn small disabled={busy} onClick={() => onAction({ kind: adopted ? 'drop' : 'adopt', name: s.name })}>{adopted ? 'Stop using' : 'Use'}</Btn>}
            {s.tier === 'shared' && <Btn small disabled={busy} onClick={() => onAction({ kind: 'promote', name: s.name, version: s.version })}>Make core</Btn>}
            {earlier.map((v) => (
              <Btn key={v.version} small variant="ghost" disabled={busy} onClick={() => onAction({ kind: 'rollback', tier: s.tier, name: s.name, version: v.version })}>Back to {v.version}</Btn>
            ))}
            <Btn small variant="ghost" disabled={busy} onClick={() => onAction({ kind: 'retire', tier: s.tier, name: s.name })}>Retire</Btn>
          </div>
        </div>
        <div className="slib-right"><Pill color={MUTED} label={s.tier} /></div>
      </div>
    );
  };
  const core = state.library.filter((s) => s.tier === 'core');
  const shared = state.library.filter((s) => s.tier === 'shared');
  return (
    <div className="slib">
      {error && <p className="slib-error" role="alert">{error}</p>}
      <Eyebrow label="waiting for you" sub={state.proposals.length ? `${state.proposals.length}` : undefined} />
      {state.proposals.length === 0 ? <EmptyState message="No skill is waiting to be shared." /> : (
        <div className="slib-list">
          {state.proposals.map((p) => (
            <div key={p.id} className="slib-row">
              <div className="slib-info">
                <span className="slib-name">{p.name}</span>
                <span className="slib-desc">offered by {p.companion}{p.note ? `: ${p.note}` : ''}</span>
                <div className="slib-actions">
                  <Btn small disabled={busy} onClick={() => onAction({ kind: 'approve', id: p.id })}>Share</Btn>
                  <Btn small variant="ghost" disabled={busy} onClick={() => onAction({ kind: 'reject', id: p.id })}>Decline</Btn>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      <Eyebrow label="core" sub="every companion" />
      {core.length ? <div className="slib-list">{core.map(row)}</div> : <EmptyState message="No core skills yet." />}
      <Eyebrow label="shared" sub="once a companion uses it" />
      {shared.length ? <div className="slib-list">{shared.map(row)}</div> : <EmptyState message="No shared skills yet." />}
      <p className="slib-note">A skill is text. Sharing or using one grants no permission, credential or memory access.</p>
      <style>{SLIB_CSS}</style>
    </div>
  );
}

const SLIB_CSS = `
  .slib-list { display: flex; flex-direction: column; border-top: 1px solid var(--divider); }
  .slib-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 0.75rem; padding: 0.625rem 0; border-bottom: 1px solid var(--divider); }
  .slib-info { display: flex; flex-direction: column; gap: 0.125rem; min-width: 0; }
  .slib-name { font-size: 0.875rem; color: var(--text-primary); }
  .slib-desc { font-size: 0.75rem; color: var(--text-secondary); line-height: 1.4; }
  @media (min-width: 769px) { .settings-view .slib-name, .settings-view .slib-desc { font-size: 14px; } }
  .slib-right { display: flex; flex-shrink: 0; }
  .slib-actions { display: flex; flex-wrap: wrap; gap: 0.375rem; margin-top: 0.375rem; }
  .slib-error { color: var(--status-error-text); font-size: 0.8125rem; margin: 0 0 0.75rem; }
  .slib-note { color: var(--text-muted); font-size: 0.8125rem; margin: 1rem 0 0; }
`;

function request(a: LibraryAction): { path: string; body?: unknown } {
  switch (a.kind) {
    case 'approve': case 'reject': return { path: `proposals/${encodeURIComponent(a.id)}/${a.kind}` };
    case 'promote': return { path: 'promote', body: { name: a.name, version: a.version } };
    case 'rollback': return { path: 'rollback', body: { tier: a.tier, name: a.name, version: a.version } };
    case 'retire': return { path: 'retire', body: { tier: a.tier, name: a.name } };
    default: return { path: a.kind, body: { name: a.name } };
  }
}

/** The section, folded away like the other Status panels; nothing at all while the library is off. */
export function SkillLibrarySection({ base }: { base: string }) {
  const [state, setState] = useState<LibraryState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`${base}/api/skill-library`);
      if (!res.ok) { setState(null); return; }
      const { result } = await res.json();
      setState({ library: result.library, proposals: result.proposals, companion: result.companion });
    } catch { setState(null); }
  }, [base]);
  useEffect(() => { void load(); }, [load]);

  const act = async (a: LibraryAction) => {
    const { path, body } = request(a);
    setBusy(true); setError(null);
    try {
      const res = await fetch(`${base}/api/skill-library/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
      if (!res.ok) setError((await res.json().catch(() => null))?.detail ?? 'That did not go through. Nothing changed.');
      await load();
    } catch { setError('That did not go through. Nothing changed.'); }
    setBusy(false);
  };

  if (!state) return null;
  return (
    <Disclosure title="skill library" sub="core, shared, and what waits for you">
      <SkillLibraryView state={state} busy={busy} error={error} onAction={(a) => void act(a)} />
    </Disclosure>
  );
}
