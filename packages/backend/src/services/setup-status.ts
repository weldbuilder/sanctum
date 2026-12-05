// What is set up, what is not, and what is not working right now: one list for the app's markers and notices (GET /api/setup-status).
//
// Two halves. `setupItems(facts)` is pure: it turns plain facts into the list, so every item and state can be tested without a server.
// `gatherFacts(deps)` reads the checks that already exist (imagegen, voice keys, the Mind watchdog, the bot tokens, Google, push, the
// summarizer and fallback blocks) and never throws: a check that fails is read as "not there".
//
// States: ready (nothing to show), needs_setup (the person has not finished it), degraded (set up, but not working right now), off
// (deliberately off, or an optional extra nobody has begun: never a marker).
import type { MindState } from '@sanctum/shared';
import { getSanctumConfig } from '../config.js';
import { envFor } from '../tenancy/context.js';
import { imagegenStatusReason } from './imagegen/index.js';
import { countStickers } from './media/stickers.js';
import { countReferences } from './media/references.js';
import { browserToolsConfigured } from './browser-gate.js';
import { getMindWatchdog } from './mind-watchdog.js';
import { memoryChoiceOf, type MemoryChoice } from './preferences-merge-extra.js';
import { resolveSetting } from './settings/index.js';
import { hasBotToken } from './bot-token.js';
import { currentYamlLayer } from './config-file.js';
import { getStatus as googleStatus } from './google-auth.js';
import { checkSummarizerConfig } from './summarizer/config.js';
import { fallbackReady } from './providers/router.js';
import { reachable } from './reachable.js';

export type SetupState = 'ready' | 'needs_setup' | 'degraded' | 'off';
export type SettingsTab = 'you' | 'mind' | 'rhythm' | 'channels' | 'permissions' | 'look' | 'status';

export interface SetupItem {
  id: string;
  label: string;
  state: SetupState;
  /** One plain sentence: what is needed, or what is wrong. */
  hint: string;
  /** The Settings tab that fixes it; null where the fix is not in Settings (the sticker and reference libraries live in Files; push and the fallback brain are set in .env and sanctum.yaml). */
  settings_tab: SettingsTab | null;
  /** identity only, while blanks remain: the first three, as written in the file. */
  blanks?: string[];
}

/** `switch`: 'off' only when voice.enabled was set to false by someone (sanctum.yaml, or the Settings page, which writes it); never set is 'unset'. There is no .env name for it. */
export interface VoiceTypingFacts { switch: 'off' | 'on' | 'unset'; speechKey: boolean }

export interface ChannelFacts { enabled: boolean; token: boolean; service: boolean; connected: boolean }

export interface SetupFacts {
  pictures: 'offered' | 'not_configured' | 'app_write_off';
  voice: { enabled: boolean; keys: boolean; /** What voice TYPING (dictation) needs: whether the switch was set at all, and whether the speech-to-text key is there. */ typing?: VoiceTypingFacts };
  stickers: number;
  references: number;
  /** Which memory the person chose, and whether Revien answered (null when the choice is not Revien). */
  memory: { choice: MemoryChoice; revienUp: boolean | null };
  /** The Mind's state, or 'slow' when it did not answer in time. */
  mind: MindState | 'slow';
  browser: boolean;
  discord: ChannelFacts;
  telegram: ChannelFacts;
  google: { configured: boolean; accounts: number; broken: boolean };
  /** Push has its VAPID keys and contact (the service only configures with all three). */
  push: boolean;
  summarizerProblems: number;
  fallback: { chosen: boolean; ready: boolean };
  /** The `<< ... >>` blanks left in the identity files; null when there is no identity folder to read. */
  identityBlanks: string[] | null;
  password: boolean;
}

const item = (id: string, label: string, state: SetupState, hint: string, settings_tab: SettingsTab | null): SetupItem => ({ id, label, state, hint, settings_tab });

function channel(id: 'discord' | 'telegram', label: string, f: ChannelFacts): SetupItem {
  if (!f.enabled && !f.token) return item(id, label, 'off', `${label} is not connected.`, 'channels');
  if (!f.enabled) return item(id, label, 'off', `${label} has a token but is switched off.`, 'channels');
  if (!f.token) return item(id, label, 'needs_setup', `${label} is switched on but has no bot token.`, 'channels');
  if (f.service && f.connected) return item(id, label, 'ready', `${label} is connected.`, 'channels');
  return item(id, label, 'degraded', `${label} is set up but not connected right now.`, 'channels');
}

/** The status list, in the order the app reads it. */
export function setupItems(f: SetupFacts): SetupItem[] {
  const out: SetupItem[] = [];

  out.push(
    f.pictures === 'offered' ? item('pictures', 'Pictures', 'ready', 'Picture making is on.', 'mind')
      : f.pictures === 'app_write_off' ? item('pictures', 'Pictures', 'off', 'App writes are switched off, so your companion cannot send pictures.', 'permissions')
      : item('pictures', 'Pictures', 'needs_setup', 'Picture making needs a provider and its key.', 'mind'),
  );

  const voiceBegun = f.voice.enabled || f.voice.keys;
  out.push(
    f.voice.enabled && f.voice.keys ? item('voice', 'Voice', 'ready', 'Voice is on.', 'channels')
      : f.voice.enabled ? item('voice', 'Voice', 'needs_setup', 'Voice is switched on but is missing its ElevenLabs key or voice id.', 'channels')
      : item('voice', 'Voice', 'off', voiceBegun ? 'Voice has its keys but is switched off.' : 'Voice is not set up.', 'channels'),
  );

  // Stickers are an extra nobody has to begin: none yet is `off`, never a marker.
  out.push(f.stickers > 0
    ? item('stickers', 'Stickers', 'ready', `${f.stickers} sticker${f.stickers === 1 ? '' : 's'} to send.`, null)
    : item('stickers', 'Stickers', 'off', 'There are no stickers yet; add one in Files.', null));

  const picturesReady = f.pictures === 'offered';
  out.push(f.references > 0
    ? item('references', 'References', 'ready', `${f.references} reference picture${f.references === 1 ? '' : 's'} to look like.`, null)
    : picturesReady
      ? item('references', 'References', 'needs_setup', 'Add a reference picture in Files so generated pictures can look like your companion.', null)
      : item('references', 'References', 'off', 'References wait for picture making to be set up.', null));

  const m = f.memory;
  out.push(
    m.choice === 'none' ? item('memory', 'Memory', 'off', 'Memory is switched off.', 'mind')
      : m.choice === 'revien' && m.revienUp === false ? item('memory', 'Memory', 'degraded', 'Memory is set to Revien, but Revien is not answering right now.', 'mind')
      : item('memory', 'Memory', 'ready', 'Memory is on.', 'mind'),
  );

  out.push(
    f.mind === 'ok' ? item('mind', 'Mind', 'ready', 'The Mind is answering.', 'mind')
      : f.mind === 'off' || f.mind === 'incomplete' ? item('mind', 'Mind', 'needs_setup', 'The Mind room needs its address, mind id and key.', 'mind')
      : f.mind === 'unauthorized' ? item('mind', 'Mind', 'degraded', 'The Mind refused the key.', 'mind')
      : f.mind === 'forbidden' ? item('mind', 'Mind', 'degraded', 'The Mind does not allow this mind id.', 'mind')
      : item('mind', 'Mind', 'degraded', 'The Mind is not answering right now.', 'mind'),
  );

  out.push(f.browser
    ? item('browser', 'Browser', 'ready', 'The browser seat is set.', 'channels')
    : item('browser', 'Browser', 'needs_setup', 'The Browser room needs a browser seat address.', 'channels'));

  out.push(channel('discord', 'Discord', f.discord), channel('telegram', 'Telegram', f.telegram));

  const g = f.google;
  out.push(
    !g.configured && g.accounts === 0 ? item('google', 'Google', 'off', 'Google is not connected.', 'status')
      : !g.configured ? item('google', 'Google', 'needs_setup', 'Google needs its client id and secret.', 'status')
      : g.accounts === 0 ? item('google', 'Google', 'needs_setup', 'Google has its client but no account is signed in.', 'status')
      : g.broken ? item('google', 'Google', 'degraded', 'A Google account needs to be signed in again.', 'status')
      : item('google', 'Google', 'ready', 'Google is connected.', 'status'),
  );

  out.push(
    f.push ? item('push', 'Push', 'ready', 'Push notices are on.', null)
      : item('push', 'Push', 'off', 'Push notices are not set up; they need VAPID keys in .env.', null),
  );

  out.push(f.summarizerProblems > 0
    ? item('summarizer', 'Summarizer', 'needs_setup', 'The summarizer is missing its model or address, so summaries fail.', 'mind')
    : item('summarizer', 'Summarizer', 'ready', 'The summarizer is set.', 'mind'));

  out.push(
    !f.fallback.chosen ? item('fallback_brain', 'Fallback brain', 'off', 'No fallback brain is set; agent.fallback in sanctum.yaml turns one on.', null)
      : f.fallback.ready ? item('fallback_brain', 'Fallback brain', 'ready', 'The fallback brain is ready.', null)
      : item('fallback_brain', 'Fallback brain', 'needs_setup', 'The fallback brain is missing its address, model or key; set agent.fallback in sanctum.yaml.', null),
  );

  const blanks = f.identityBlanks;
  if (blanks === null) out.push(item('identity', 'Identity', 'ready', 'Your companion has an identity.', 'you'));
  else if (blanks.length > 0) out.push({ ...item('identity', 'Identity', 'needs_setup', IDENTITY_BLANKS_HINT, 'you'), blanks: blanks.slice(0, 3) });
  else out.push(item('identity', 'Identity', 'ready', 'Your companion has an identity.', 'you'));

  out.push(f.password
    ? item('password', 'Password', 'ready', 'A password is set.', 'status')
    : item('password', 'Password', 'needs_setup', 'No password is set, so anyone who can reach this address can open it.', 'status'));

  return out;
}

export const IDENTITY_BLANKS_HINT = "Your companion's identity file still has blanks to fill in.";

// ── the real checks ─────────────────────────────────────────────────────────

/** Where the facts come from; tests swap any of these. */
export interface SetupSources {
  pushConfigured: () => boolean;
  channel: (id: 'discord' | 'telegram') => { service: boolean; connected: boolean };
  /** Whether Revien answers: the one place to swap for revienStatus() once it is exported. */
  revienUp: () => Promise<boolean>;
  identityBlanks: () => string[] | null;
}

const MIND_WAIT_MS = 2500;

async function mindState(): Promise<MindState | 'slow'> {
  try {
    const wait = new Promise<'slow'>((r) => { const t = setTimeout(() => r('slow'), MIND_WAIT_MS); (t as { unref?: () => void }).unref?.(); });
    const s = await Promise.race([getMindWatchdog().current(), wait]);
    return s === 'slow' ? 'slow' : s.state;
  } catch { return 'offline'; }
}

const safe = <T,>(fn: () => T, fallback: T): T => { try { return fn(); } catch { return fallback; } };

const REVIEN_TTL_MS = 30_000;
const revienCache = new Map<string, { at: number; up: boolean }>();
/** Revien's address answers, behind a 30 second cache so a page of markers never means a request per look. Swap this body for revienStatus() when it is exported. */
export async function revienReachable(url: string, now: () => number = Date.now, probe: (u: string) => Promise<boolean> = reachable): Promise<boolean> {
  const hit = revienCache.get(url);
  if (hit && now() - hit.at < REVIEN_TTL_MS) return hit.up;
  const up = await probe(url);
  revienCache.set(url, { at: now(), up });
  return up;
}
export function _resetRevienCache(): void { revienCache.clear(); }

export async function gatherFacts(src: SetupSources): Promise<SetupFacts> {
  const cfg = getSanctumConfig();
  const env = safe(() => envFor('the voice keys'), process.env as Record<string, string | undefined>);
  const choice = memoryChoiceOf(
    { revien: { enabled: cfg.revien?.enabled }, agent: { local_recall: cfg.agent?.local_recall, harness_memory: cfg.agent?.harness_memory } },
    String(cfg.agent?.provider ?? 'claude'),
  );
  const chan = (id: 'discord' | 'telegram'): ChannelFacts => ({
    enabled: safe(() => resolveSetting(`${id}.enabled`).value === true, false),
    token: safe(() => hasBotToken(id), false),
    ...src.channel(id),
  });
  const google = safe(() => {
    const s = googleStatus();
    return { configured: s.configured, accounts: s.accounts.length, broken: s.accounts.some((a) => !!a.error) };
  }, { configured: false, accounts: 0, broken: false });
  const fb = cfg.agent?.fallback;
  const [mind, revienUp] = await Promise.all([
    mindState(),
    choice === 'revien' ? src.revienUp().catch(() => false) : Promise.resolve(null),
  ]);
  return {
    pictures: safe(() => imagegenStatusReason(), 'not_configured'),
    voice: {
      enabled: safe(() => resolveSetting('voice.enabled').value === true, false),
      keys: !!env.ELEVENLABS_API_KEY && !!(env.ELEVENLABS_VOICE_ID || cfg.voice?.elevenlabs_voice_id),
      typing: {
        switch: safe((): VoiceTypingFacts['switch'] => {
          // From the file as Settings left it, so a save shows at once (the rest of the server does not act on this switch: nothing needs a restart).
          const layer = currentYamlLayer();
          const r = layer ? resolveSetting('voice.enabled', { yaml: layer }) : resolveSetting('voice.enabled');
          return r.value === true ? 'on' : r.value === false && r.source !== 'default' ? 'off' : 'unset';
        }, 'unset'),
        speechKey: !!env.GROQ_API_KEY,
      },
    },
    stickers: safe(() => countStickers(), 0),
    references: safe(() => countReferences(), 0),
    memory: { choice, revienUp },
    mind,
    browser: safe(() => browserToolsConfigured(cfg), false),
    discord: chan('discord'),
    telegram: chan('telegram'),
    google,
    push: safe(() => src.pushConfigured(), false),
    summarizerProblems: safe(() => checkSummarizerConfig(cfg, cfg.agent.provider, '', () => {}).length, 0),
    fallback: { chosen: !!fb?.provider && fb.mode !== 'off' && !!fb.mode, ready: safe(() => fallbackReady(), false) },
    identityBlanks: src.identityBlanks(),
    password: !!cfg.auth?.password,
  };
}

/** The list for the running app. */
export async function currentSetupStatus(src: SetupSources): Promise<{ items: SetupItem[]; voice_typing: VoiceTypingFacts }> {
  const facts = await gatherFacts(src);
  // `voice_typing` is additional: the `voice` item above keeps its meaning for the rooms (the companion's voice, which needs the switch and the
  // ElevenLabs key). Dictation needs only the speech key, and an explicit "off" is the only thing that switches it off.
  return { items: setupItems(facts), voice_typing: facts.voice.typing ?? { switch: 'unset', speechKey: true } };
}

/** The real sources, from the Express app's services. */
export function liveSources(locals: Record<string, any>, identityBlanks: () => string[] | null): SetupSources {
  return {
    pushConfigured: () => safe(() => !!(locals.pushService as { isConfigured?: () => boolean } | undefined)?.isConfigured?.(), false),
    channel: (id) => {
      const svc = locals[id === 'discord' ? 'discordService' : 'telegramService'] as { isConnected?: () => boolean } | null | undefined;
      return { service: !!svc, connected: safe(() => !!svc?.isConnected?.(), false) };
    },
    revienUp: () => revienReachable(getSanctumConfig().revien.url),
    identityBlanks,
  };
}
