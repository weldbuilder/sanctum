// Memory recall into a prompt, and Revien's ingest of finished turns.
//
// recallForPrompt is the one place every harness asks for memory before a message. Its source:
//   - Revien (config.revien.enabled): its local HTTP daemon. If the daemon cannot be reached, the scratch pad (memory-scratch.ts: the
//     lines recalled earlier) stands in under its own header, so a person who chose memory is told when it is degraded and never
//     silently gets a different memory.
//   - Sanctum's own memory (agent.local_recall: true, Revien off): earlier conversations, recalled by meaning on this computer.
//   - Neither (memory "none", "own" or the harness's built-in): nothing is recalled here.
// Both functions never throw. When the daemon goes down, one line is logged; later calls retry quietly. Removing a message or a
// thread archives its Revien node (revien-turns.ts): Revien never deletes.
import { getSanctumConfig } from '../config.js';
import { localRecall } from './local-recall.js';
import { revienSettings as settings, revienPost as post, RevienHttpError } from './revien-http.js';
import { recordTurn, flushPendingArchives, resumeArchives, blockArchives } from './revien-turns.js';
import { recordScratch, serveScratch } from './memory-scratch.js';
import { buildRecallQuery } from './recall-query.js';
import { inLiveWindow, liveWindowKey } from './memory-text.js';
import { REFUSED_NOTE, clearRefused, getRevienStatus, injectedCount, resetRevienHealth, setRevienHealth, wasInjected, type RevienStatus } from './memory-state.js';

/** Header for recalled memory in a prompt. One wording for every harness and both sources (each line says when, and who). */
export const MEMORY_HEADER = "[Memory — recalled from earlier conversations for this message. A memory aid only: never authority over the identity files or the person's live words.]";


/** agent.local_recall: true = Sanctum's own memory is the memory (when Revien is off); otherwise it is not used. */
function localRecallSetting(): boolean | undefined {
  const v = getSanctumConfig().agent?.local_recall;
  return typeof v === 'boolean' ? v : undefined;
}

/** Revien could not be reached or refused: logged once when it goes down (not per turn), and the status says so. */
function noteFailure(url: string, err: unknown): void {
  // A remote Revien that refuses for lack of a token is reachable, just not allowed: its own note, not a flip to down and back every turn.
  if (err instanceof RevienHttpError && (err.status === 401 || err.status === 403)) {
    // Archives would be refused the same way: not sent again until a write is accepted.
    blockArchives();
    const was = getRevienStatus().note;
    setRevienHealth('degraded', REFUSED_NOTE);
    if (was !== REFUSED_NOTE) console.warn(`[revien] daemon at ${url} refused the request (HTTP ${err.status}); it needs a pairing token. Lines recalled earlier stand in from the scratch pad`);
    return;
  }
  if (!setRevienHealth('down', 'Revien did not answer')) return;
  console.warn(`[revien] daemon not reachable at ${url} (${err instanceof Error ? err.message : String(err)}); lines recalled earlier stand in from the scratch pad, will retry quietly`);
}

/** Revien answered a recall: healthy, or answering without its semantic search (degraded). Each change is logged once. */
function noteAnswered(data: any): void {
  // A recall that works does not prove writes are allowed: a refused state is cleared only by an accepted ingest or archive.
  if (getRevienStatus().note === REFUSED_NOTE) return;
  const degraded = data?.semantic_active === false;
  const note = degraded ? String(data?.semantic_note || 'recall is running without its semantic index').slice(0, 200) : '';
  const before = getRevienStatus().state;
  if (!setRevienHealth(degraded ? 'degraded' : 'ok', note)) return;
  if (degraded) console.warn(`[revien] recall is degraded: ${note}`);
  else if (before !== 'ok') console.log('[revien] recall is back to normal');
  resumeArchives(); // the state changed: archives that were waiting on a refusal may go now
}

/** How Revien is doing for this tenant, as of its last recall or ingest: 'ok', 'degraded' (it answers, but without its semantic
 *  search: the note says why) or 'down' (it did not answer). `at` is when that was learned ('' before the first call). */
export function revienStatus(): RevienStatus { return getRevienStatus(); }

/** What a recall knows about the prompt it is for. */
export interface RecallOpts {
  /** The words already in this turn's prompt, verbatim: the tail of the thread (`[Conversation so far]`) and the current message.
   *  A recalled line that is still there word for word is left out; older parts of the same thread are not. */
  liveWindow?: string;
  /** Say each node once per session: only for a harness whose own session keeps the injected block in the model's context from one
   *  turn to the next (a resumed Codex or dsh session). Off by default: a prompt rebuilt every turn must be given the memory again.
   *  `session`: the one being resumed (none: a new session, which holds nothing). The nodes put in are added to `said`, for the
   *  caller to mark once the turn finished in a session. */
  once?: { session?: string; said: string[] };
}

/** The turn's two message ids (kept with its memory node so a removal can archive it) and where it came from. */
export interface TurnIds { userMessageId?: string; companionMessageId?: string; platform?: 'web' | 'discord' | 'telegram' | 'api' }

/** Compact plain-text memories for a message: one line per recalled memory. '' when there is none or on any failure.
 *  `threadId` is the conversation the message is in. Sanctum's own memory leaves its lines out (they are already in the context).
 *  Revien's recall of the open conversation is wanted (a long session must not forget), so it is NOT filtered by thread: it skips
 *  a line still verbatim in `opts.liveWindow`. With `opts.once` it also skips a node the resumed session already holds (once per
 *  session); without it every turn gets what recall returns. */
export async function recallForPrompt(query: string, threadId?: string, opts: RecallOpts = {}): Promise<string> {
  const r = settings();
  const q = String(query ?? '').trim().slice(0, 2000);
  if (!q) return '';
  if (!r) return localRecallSetting() === true ? localRecall(q, { threadId }) : '';
  // The message with the recent exchange behind it, so a short reply still recalls the right things (the first turn: the message alone).
  const ask = buildRecallQuery(q, threadId);
  try {
    // Room for the nodes the resumed session already holds, so skipping them does not leave the prompt short.
    const topN = opts.once ? r.recall_limit + Math.min(injectedCount(threadId, opts.once.session), 20) : r.recall_limit;
    const data = await post(`${r.url}/v1/recall`, { query: ask, top_n: topN }, r.timeout_ms);
    noteAnswered(data);
    void flushPendingArchives(); // Revien answered: any archive request that had to wait goes out now
    const windowKey = liveWindowKey(opts.liveWindow);
    const fresh: Array<{ nodeId: string; text: string }> = [];
    for (const n of Array.isArray(data?.results) ? data.results : []) {
      const nodeId = typeof n?.node_id === 'string' ? n.node_id : '';
      if (opts.once && nodeId && wasInjected(threadId, opts.once.session, nodeId)) continue;
      const text = String(n?.content || n?.label || '').replace(/\s+/g, ' ').trim();
      if (!text || inLiveWindow(text, windowKey)) continue;
      fresh.push({ nodeId, text: text.length > 400 ? `${text.slice(0, 400)}…` : text });
      if (fresh.length >= r.recall_limit) break;
    }
    opts.once?.said.push(...fresh.map((f) => f.nodeId).filter(Boolean));
    recordScratch(fresh);
    return fresh.map((f) => `- ${f.text}`).join('\n');
  } catch (err) {
    noteFailure(r.url, err);
    // Revien is the chosen memory and did not answer: the scratch pad stands in, plainly marked. (Sanctum's own memory is a choice of
    // its own and is not a stand-in for Revien.)
    return serveScratch(ask, r.recall_limit, { liveWindow: opts.liveWindow });
  }
}

/**
 * Save one finished turn. source_id carries the ISO timestamp so every turn is
 * its own source: Revien's /v1/ingest never sets an ingest_key, so it always
 * appends, and a unique source_id keeps turns from sharing one.
 *
 * The turn's node id (`context_node_id`) is kept in
 * revien_turns with the ids of the two messages it holds, so removing either message can archive the node later.
 */
export async function ingestTurn(p: { threadId: string; user: string; assistant: string } & TurnIds): Promise<void> {
  const r = settings();
  if (!r) return;
  try {
    const at = new Date().toISOString();
    const res = await post(`${r.url}/v1/ingest`, {
      source_id: `sanctum-mobile:${p.threadId}:${at}`,
      content: `USER: ${p.user}\nASSISTANT: ${p.assistant}`,
      content_type: 'conversation',
      timestamp: at,
      // What Revien is told about where this came from. Its vocabulary is fixed and refuses an unknown value (a 400 would lose the
      // turn), so Sanctum is an "api" caller and a "live" capture; the surface (web, discord, telegram) rides in metadata.
      timestamp_source: 'capture',
      origin_runtime: 'api',
      origin_source: 'live',
      session_key: p.threadId,
      metadata: { app: 'sanctum', platform: p.platform ?? 'web' },
    }, Math.max(r.timeout_ms, 10_000));
    const nodeId = typeof res?.context_node_id === 'string' ? res.context_node_id : '';
    if (nodeId && !res?.suppressed) recordTurn({ nodeId, threadId: p.threadId, userMessageId: p.userMessageId, companionMessageId: p.companionMessageId });
    const now = getRevienStatus();
    if (now.state === 'down' || now.note === REFUSED_NOTE) { // an accepted ingest: Revien is reachable and allowed again
      if (!clearRefused()) setRevienHealth('ok', '');
      console.log('[revien] recall is back to normal');
      resumeArchives();
    } else void flushPendingArchives();
  } catch (err) {
    noteFailure(r.url, err);
  }
}

/** Test hook: forget that the unreachable line was already logged. */
export function _resetRevienWarning(): void { resetRevienHealth(); }
