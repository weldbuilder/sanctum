// PUT /api/preferences: the summarizer and picture-making slices, kept out of the route so they can be tested without a server.
// Both mutate the parsed yaml in place and return an error string for a 400, else null. Values equal to what the panel was shown are
// weeded out afterwards by settleWrittenKeys, so only a real change reaches the file.

import { cleanHidden, cleanLayout, cleanConnectAllow, CONNECT_ALLOW_MAX } from '@sanctum/shared';

export const SUMMARIZER_PROVIDERS = ['', 'claude', 'codex', 'dsh', 'openai-compat'] as const;
export const SUMMARIZER_STRING_FIELDS = ['model', 'base_url', 'api_key_env'] as const;
export const IMAGEGEN_PROVIDERS = ['none', 'runware', 'replicate'] as const;
export const IMAGEGEN_SIZES = ['1024x1024', '1024x1536', '1536x1024'] as const;

export const API_KEY_ENV_MESSAGE = 'agent.summarizer.api_key_env: this field takes the NAME of the variable, e.g. SUMMARIZER_API_KEY, not the key itself';
const KEY_SHAPES = [/^sk-/i, /^gsk_/i, /^r8_/i, /^xai-/i, /^AIza/, /^ghp_/i, /^github_pat_/i, /[0-9a-f]{32,}/i, /[a-z]{8,}/];

/** null when v is an env-var NAME (upper case, <= 64 chars, or empty); else the 400 message. Keys that look like keys are refused first. */
export function apiKeyEnvError(v: unknown): string | null {
  if (typeof v !== 'string') return API_KEY_ENV_MESSAGE;
  const t = v.trim();
  if (t === '') return null;
  if (KEY_SHAPES.some(re => re.test(t))) return API_KEY_ENV_MESSAGE;
  return /^[A-Z][A-Z0-9_]{0,63}$/.test(t) ? null : API_KEY_ENV_MESSAGE;
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : undefined);

export function mergeSummarizer(agent: Record<string, any>, updates: Record<string, any>): string | null {
  const u = updates.summarizer;
  if (u === undefined) return null;
  if (!u || typeof u !== 'object' || Array.isArray(u)) return 'agent.summarizer must be an object';
  if (u.provider !== undefined && !(SUMMARIZER_PROVIDERS as readonly unknown[]).includes(u.provider)) {
    return `agent.summarizer.provider must be one of "", ${SUMMARIZER_PROVIDERS.filter(Boolean).join(', ')}`;
  }
  if (u.api_key_env !== undefined) {
    const bad = apiKeyEnvError(u.api_key_env);
    if (bad) return bad;
  }
  if (!agent.summarizer) agent.summarizer = {};
  if (u.provider !== undefined) agent.summarizer.provider = u.provider;
  for (const k of SUMMARIZER_STRING_FIELDS) {
    const v = str(u[k]);
    if (v !== undefined) agent.summarizer[k] = v;
  }
  return null;
}

export function mergeImagegen(parsed: Record<string, any>, updates: Record<string, any>): string | null {
  const u = updates.imagegen;
  if (u === undefined) return null;
  if (!u || typeof u !== 'object' || Array.isArray(u)) return 'imagegen must be an object';
  if (u.provider !== undefined && !(IMAGEGEN_PROVIDERS as readonly unknown[]).includes(u.provider)) return `imagegen.provider must be one of ${IMAGEGEN_PROVIDERS.join(', ')}`;
  if (u.size !== undefined && !(IMAGEGEN_SIZES as readonly unknown[]).includes(u.size)) return `imagegen.size must be one of ${IMAGEGEN_SIZES.join(', ')}`;
  if (u.safety_checker !== undefined && typeof u.safety_checker !== 'boolean') return 'imagegen.safety_checker must be true or false';
  if (!parsed.imagegen) parsed.imagegen = {};
  if (u.provider !== undefined) parsed.imagegen.provider = u.provider;
  if (u.size !== undefined) parsed.imagegen.size = u.size;
  if (u.safety_checker !== undefined) parsed.imagegen.safety_checker = u.safety_checker;
  const model = str(u.model);
  if (model !== undefined) parsed.imagegen.model = model;
  const referenceModel = str(u.reference_model);
  if (referenceModel !== undefined) parsed.imagegen.reference_model = referenceModel;
  return null;
}

// ── what shows: ui.hidden, and which layout: ui.layout ──────────────────────
/** PUT { ui: { hidden: [ids], layout: 'rooms' | 'phone' } }: known ids only (an unknown one is a 400), kept in the list's own order so an echo of what was shown changes nothing.
 *  A layout other than the two is a 400. Both are written only when they change what the file says. */
export function mergeUi(parsed: Record<string, any>, updates: Record<string, any>, tenant = false): string | null {
  const u = updates.ui;
  if (u === undefined) return null;
  if (!u || typeof u !== 'object' || Array.isArray(u)) return 'ui must be an object';
  if (u.hidden !== undefined) {
    const clean = cleanHidden(u.hidden);
    if (!clean.ok) return clean.bad === 'a list' ? 'ui.hidden must be a list of ids' : `ui.hidden: "${clean.bad}" is not something that can be hidden`;
    if (!parsed.ui || typeof parsed.ui !== 'object') parsed.ui = {};
    parsed.ui.hidden = clean.ids;
  }
  if (u.layout !== undefined) {
    const layout = cleanLayout(u.layout);
    if (layout === null) return 'ui.layout must be "rooms" or "phone"';
    // A tenant has no phone layout: the rooms are the only answer, so an echo of that is a no-op and anything else is refused.
    if (tenant) { if (layout !== 'rooms') return 'ui.layout: the phone layout is not available on a tenant host'; return null; }
    if (!parsed.ui || typeof parsed.ui !== 'object') parsed.ui = {};
    if (parsed.ui.layout !== layout) parsed.ui.layout = layout;
  }
  return null;
}

/** PUT { security: { connect_allow: ['https://host', ...] } }: https origins only, no wildcard, path or port, at most 20 (a bad one is a 400 that names it). */
export function mergeSecurity(parsed: Record<string, any>, updates: Record<string, any>, tenant = false): string | null {
  const s = updates.security;
  if (s === undefined) return null;
  if (!s || typeof s !== 'object' || Array.isArray(s)) return 'security must be an object';
  if (s.connect_allow === undefined) return null;
  // The connect list belongs to the operator's own file (the page's policy is one for the whole server): a tenant's is never applied, so it is never saved.
  if (tenant) return Array.isArray(s.connect_allow) && s.connect_allow.length === 0 ? null : 'security.connect_allow is set by the operator, not on a tenant host';
  const clean = cleanConnectAllow(s.connect_allow);
  if (!clean.ok) return clean.bad === 'a list' ? 'security.connect_allow must be a list of https://host origins' : `security.connect_allow: "${clean.bad}" is not an https://host origin (no wildcard, path or port; at most ${CONNECT_ALLOW_MAX})`;
  if (!parsed.security || typeof parsed.security !== 'object') parsed.security = {};
  parsed.security.connect_allow = clean.origins;
  return null;
}

// ── memory: one choice, three keys ──────────────────────────────────────────
// The wizard forces one memory system (scripts/setup-lib.mjs applyMemoryChoice); the panel does the same through one radio.
export const MEMORY_CHOICES = ['revien', 'sanctum', 'harness', 'none'] as const;
export type MemoryChoice = (typeof MEMORY_CHOICES)[number];

/** The choice a yaml tree amounts to (the same reading as the wizard's default); an absent revien block is the shipped default: Revien on. */
export function memoryChoiceOf(file: Record<string, any> | undefined, provider?: string): MemoryChoice {
  const revienOn = file?.revien?.enabled !== false;
  if (file?.agent?.local_recall === true && !revienOn) return 'sanctum';
  if (file?.agent?.harness_memory === true && provider !== 'dsh') return 'harness'; // dsh has no harness memory: the flag does nothing there
  return revienOn ? 'revien' : 'none';
}

/** True when all three keys already say exactly this choice (a mixed file, e.g. Revien on beside harness memory, is not). */
export function memoryTrioIs(file: Record<string, any>, choice: MemoryChoice): boolean {
  if (memoryChoiceOf(file) !== choice) return false; // strict: the harness flag counts on every provider
  const revienOn = file?.revien?.enabled !== false;
  const harness = file?.agent?.harness_memory === true;
  const local = file?.agent?.local_recall === true;
  return revienOn === (choice === 'revien') && harness === (choice === 'harness') && (choice === 'sanctum' ? local : !local);
}

/** True when the file turns on more than one memory system (reads as one choice, but the rest are still on). */
export function memoryIsMixed(file: Record<string, any> | undefined, provider?: string): boolean {
  if (!file) return false;
  return !memoryTrioIs(file, memoryChoiceOf(file, provider));
}

/** Writes the trio revien.enabled / agent.harness_memory / agent.local_recall for a choice (only 'sanctum' keeps local_recall). */
export function mergeMemory(parsed: Record<string, any>, updates: Record<string, any>): string | null {
  if (updates.memory === undefined) return null;
  const choice = typeof updates.memory === 'string' ? updates.memory : (updates.memory as any)?.choice;
  if (!(MEMORY_CHOICES as readonly unknown[]).includes(choice)) return `memory must be one of ${MEMORY_CHOICES.join(', ')}`;
  if (memoryTrioIs(parsed, choice)) return null; // the file already spells this choice completely: leave it alone
  parsed.revien = { ...(parsed.revien || {}), enabled: choice === 'revien' };
  parsed.agent = { ...(parsed.agent || {}), harness_memory: choice === 'harness' };
  if (choice === 'sanctum') parsed.agent.local_recall = true; else delete parsed.agent.local_recall;
  return null;
}
