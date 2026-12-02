/**
 * GET/PUT /api/preferences, shared by the tabs that edit sanctum.yaml-backed settings (You & them, Mind, Channels, Permissions, Rhythm's paths).
 * Each tab loads its own copy and posts its draft; the server writes only keys that differ from the file (the PUT's `written`).
 */
import React, { useCallback, useEffect, useState } from 'react';
import { SaveIndicator } from './primitives';
import { announcePrefsSaved } from '../../lib/prefsEvents';

/** agent.dsh as saved in yaml; '' = unset. api_key_env is a variable NAME, never a key. */
export interface DshPrefs {
  model: string;
  model_autonomous: string;
  model_provider: string;
  base_url: string;
  api_key_env: string;
}
export const DSH_EMPTY: DshPrefs = { model: '', model_autonomous: '', model_provider: '', base_url: '', api_key_env: '' };

export type MemoryChoice = 'revien' | 'sanctum' | 'harness' | 'none';

export interface Preferences {
  identity: { companion_name: string; user_name: string; timezone: string };
  agent: {
    model: string;
    model_autonomous: string;
    provider?: 'claude' | 'codex' | 'dsh';
    app_write?: boolean;
    dsh?: DshPrefs;
    codex?: {
      model: string;
      model_provider: string;
      model_autonomous: string;
      sandbox_mode: 'read-only' | 'workspace-write' | 'danger-full-access';
      network_access: boolean;
      additional_directories: string[];
    };
    rolling?: { claude: boolean; codex: boolean; model: string; model_provider: string };
    summarizer?: { provider: string; model: string; base_url: string; api_key_env: string };
  };
  /** Read-only: PM2 pins PORT in env, which overrides sanctum.yaml at boot. */
  server?: { port?: number };
  hooks?: { workspace_root?: string; vault_path?: string; extra_write_paths?: string[] };
  orchestrator: { enabled: boolean; wake_prompts_path?: string };
  voice: { enabled: boolean; elevenlabs_voice_id?: string };
  discord: { enabled: boolean };
  telegram: { enabled: boolean };
  handoff?: { enabled: boolean };
  integrations?: { browser_url?: string };
  command_center?: { enabled?: boolean };
  /** What shows (`hidden`) and the layout choice; `layout_choice: false` is how a tenant host says the choice is not offered. */
  ui?: { hidden?: string[]; layout?: string; layout_choice?: boolean };
  security?: { connect_allow?: string[] };
  auth: { has_password: boolean };
  /** One memory system at a time; the server writes revien.enabled, agent.harness_memory and agent.local_recall together. */
  memory?: MemoryChoice;
  /** The file turns on more than the one system `memory` names (read-only; saving the choice normalises it). */
  memory_mixed?: boolean;
  imagegen?: { provider: 'none' | 'runware' | 'replicate'; model: string; reference_model?: string; size: string; safety_checker: boolean };
  sources?: Record<string, string>;
}

export function deepMerge(target: any, source: any): any {
  const out = { ...target };
  for (const key of Object.keys(source)) {
    if (source[key] !== null && typeof source[key] === 'object' && !Array.isArray(source[key]) && typeof out[key] === 'object' && out[key] !== null) {
      out[key] = { ...out[key], ...source[key] };
    } else {
      out[key] = source[key];
    }
  }
  return out;
}

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';

/** What GET /api/preferences said: the preferences, "setup has not run" (404 no_config), or nothing usable. */
export type PrefsRead = { kind: 'ready'; prefs: Preferences } | { kind: 'no_config' } | { kind: 'failed' };
export function readPrefsReply(status: number, body: unknown): PrefsRead {
  const b = body as { error?: unknown; identity?: unknown } | null;
  if (status === 404 && b && b.error === 'no_config') return { kind: 'no_config' };
  if (status >= 200 && status < 300 && b && b.identity) return { kind: 'ready', prefs: body as Preferences };
  return { kind: 'failed' };
}

export const NOT_SET_UP_TEXT = 'Sanctum is not set up yet. Run setup, then come back.';

/** What a tab shows until its preferences are here: "Loading…", or, when the server says setup has not run, that. `onSetup` opens the in-app setup where the tab has one. */
export function PrefsPending({ notSetUp, onSetup }: { notSetUp: boolean; onSetup?: () => void }) {
  if (!notSetUp) return <div className="prefs-loading"><span className="sp-empty-text">Loading…</span></div>;
  return (
    <div className="prefs-loading" data-testid="prefs-not-set-up">
      <span className="sp-empty-text">{NOT_SET_UP_TEXT}</span>
      {onSetup && <> <button type="button" className="sp-btn small" onClick={onSetup}>Open setup</button></>}
    </div>
  );
}

/** What "save" sends: the draft without `ui` and `security`. Those save from their own controls (what shows, the layout choice) and are read-only here, so a draft
 *  read earlier (a second tab) can never put an old layout or hidden list back. */
export function bodyForSaveAll(draft: Preferences): Omit<Preferences, 'ui' | 'security'> {
  const { ui: _ui, security: _security, ...rest } = draft as Preferences & { ui?: unknown; security?: unknown };
  return rest as Omit<Preferences, 'ui' | 'security'>;
}

export function usePreferences(base: string, reloadKey = 0) {
  const [draft, setDraft] = useState<Preferences | null>(null);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [notSetUp, setNotSetUp] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch(`${base}/api/preferences`);
        const read = readPrefsReply(res.status, await res.json().catch(() => null));
        if (!alive) return;
        if (read.kind === 'ready') { setDraft(read.prefs); setDirty(false); setNotSetUp(false); }
        else if (read.kind === 'no_config') setNotSetUp(true);
      } catch { /* backend not yet up */ }
    })();
    return () => { alive = false; };
  }, [base, reloadKey]);

  const patchDraft = useCallback((update: any) => {
    setDraft(prev => (prev ? (deepMerge(prev, update) as Preferences) : null));
    setDirty(true);
  }, []);

  const flash = (s: SaveStatus) => { setSaveStatus(s); setTimeout(() => setSaveStatus('idle'), 2200); };

  /** Switches that save at once: posts only the changed slice. */
  const patchImmediate = useCallback(async (update: any) => {
    setDraft(prev => (prev ? (deepMerge(prev, update) as Preferences) : null));
    setSaveStatus('saving');
    setSaveError(null);
    try {
      const res = await fetch(`${base}/api/preferences`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(update) });
      if (res.ok) { flash('saved'); announcePrefsSaved(); }
      else {
        const data = await res.json().catch(() => ({})) as { error?: string };
        setSaveError(data.error ?? `Save failed (HTTP ${res.status})`);
        flash('error');
      }
    } catch { flash('error'); }
  }, [base]);

  const saveAll = useCallback(async () => {
    if (!draft) return;
    setSaveStatus('saving');
    setSaveError(null);
    try {
      const res = await fetch(`${base}/api/preferences`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(bodyForSaveAll(draft)) });
      if (res.ok) { setDirty(false); flash('saved'); announcePrefsSaved(); }
      else {
        const data = await res.json().catch(() => ({})) as { error?: string };
        setSaveError(data.error ?? `Save failed (HTTP ${res.status})`);
        flash('error');
      }
    } catch {
      setSaveError('Network error — nothing was saved');
      flash('error');
    }
  }, [base, draft]);

  return { draft, patchDraft, patchImmediate, saveAll, saveStatus, saveError, dirty, notSetUp };
}

export function PrefsSaveBar({ saveStatus, saveError, dirty, onSave }: { saveStatus: SaveStatus; saveError: string | null; dirty: boolean; onSave: () => void }) {
  return (
    <div className="prefs-save-bar">
      {saveError && <span className="prefs-save-error">{saveError}</span>}
      <SaveIndicator status={saveStatus} />
      {dirty && (
        <button className="sp-btn sp-btn-primary" onClick={onSave} disabled={saveStatus === 'saving'}>
          {saveStatus === 'saving' ? 'saving…' : 'save changes'}
        </button>
      )}
    </div>
  );
}

/** Shared by the tabs that use usePreferences. */
export const PREFS_CSS = `
.prefs-section { padding-bottom: 2rem; }
.prefs-loading { padding: 2rem 0; }
.prefs-form-block { display: flex; flex-direction: column; gap: 0.75rem; padding: 0.875rem 0; }
.prefs-save-bar { display: flex; align-items: center; justify-content: flex-end; gap: 0.75rem; margin-top: 1.5rem; }
.prefs-save-error { font-size: 0.75rem; font-style: italic; color: var(--status-error-text); margin-right: auto; line-height: 1.4; }
.prefs-radio { display: flex; flex-direction: column; gap: 0.5rem; padding: 0.5rem 0; }
.prefs-radio-opt {
  display: flex; align-items: flex-start; gap: 0.75rem; min-height: 40px; padding: 0.5rem 0.75rem; cursor: pointer;
  border: 1px solid var(--settings-field-border); border-radius: 0.5rem;
}
.prefs-radio-opt.sel { border-color: var(--field-border-focus, var(--amber)); background: var(--bg-active); }
.prefs-radio-opt input { accent-color: var(--amber); margin-top: 0.25rem; width: 1.125rem; height: 1.125rem; flex-shrink: 0; }
/* Hedgewitch is a light colour scheme on dark plates, so a native unchecked radio is drawn as a bright white disc that reads as selected. Drawn for the dark plate it is clearly empty.
   Scoped to Hedgewitch alone: no other skin's radio changes. */
:root[data-material="hedgewitch"] .prefs-radio-opt input, :root:not([data-material]) .prefs-radio-opt input { color-scheme: dark; }
.prefs-radio-text { display: flex; flex-direction: column; gap: 0.125rem; min-width: 0; }
.prefs-radio-label { font-size: 0.9375rem; color: var(--text-primary); }
.prefs-radio-hint { font-size: 0.8125rem; color: var(--text-secondary); line-height: 1.45; }
.prefs-keystate { font-size: 0.8125rem; font-weight: 600; }
.prefs-keystate.set { color: var(--status-success-text); }
.prefs-keystate.unset { color: var(--status-warning-text); }
`;
