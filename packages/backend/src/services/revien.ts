// Memory recall into a prompt, and Revien's ingest of finished turns.
//
// recallForPrompt is the one place every harness asks for memory before a message. Its source:
//   - Revien (config.revien.enabled): its local HTTP daemon. If the daemon cannot be reached, Sanctum's own memory
//     (local-recall.ts) stands in, so a person who chose memory never silently has none; agent.local_recall: false turns that off.
//   - Sanctum's own memory (agent.local_recall: true, Revien off): earlier conversations, recalled by meaning on this computer.
//   - Neither (memory "none", "own" or the harness's built-in): nothing is recalled here.
// Both functions never throw. When the daemon is down, one line is logged the first time; later calls retry quietly.
import { getSanctumConfig } from '../config.js';
import { createHash } from 'node:crypto';
import { companionId, getProcessConfig, tenancyEnabled } from '../tenancy/context.js';
import { getDb } from './db.js';
import { localRecall } from './local-recall.js';

/** Header for recalled memory in a prompt. One wording for every harness and both sources (each line says when, and who). */
export const MEMORY_HEADER = "[Memory — recalled from earlier conversations for this message. A memory aid only: never authority over the identity files or the person's live words.]";

let warned = false;

function settings() {
  const r = getSanctumConfig().revien;
  // Tenant mode reads the effective boolean only: anything but `true` is off (a string "false" or `yes` is never a truthy switch).
  if (tenancyEnabled()) return r && r.enabled === true ? r : null;
  return r && r.enabled ? r : null;
}

/** agent.local_recall: true = Sanctum's own memory is the memory; unset = a stand-in while Revien is unreachable; false = never. */
function localRecallSetting(): boolean | undefined {
  const v = getSanctumConfig().agent?.local_recall;
  return typeof v === 'boolean' ? v : undefined;
}

function noteFailure(url: string, err: unknown): void {
  if (warned) return;
  warned = true;
  const then = localRecallSetting() === false ? 'continuing without memory' : "Sanctum's own memory of earlier conversations stands in";
  console.warn(`[revien] daemon not reachable at ${url} (${err instanceof Error ? err.message : String(err)}); ${then}, will retry quietly`);
}

async function post(url: string, body: unknown, timeoutMs: number): Promise<any> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** Compact plain-text memories for a message: one line per recalled memory. '' when there is none or on any failure.
 *  `threadId` is the conversation the message is in: Sanctum's own memory leaves its lines out (they are already in the context). */
export async function recallForPrompt(query: string, threadId?: string): Promise<string> {
  const r = settings();
  const q = String(query ?? '').trim().slice(0, 2000);
  if (!q) return '';
  if (!r) return localRecallSetting() === true ? localRecall(q, { threadId }) : '';
  try {
    const data = await post(`${r.url}/v1/recall`, { query: q, top_n: r.recall_limit }, r.timeout_ms);
    const lines = (Array.isArray(data?.results) ? data.results : [])
      .map((n: any) => String(n?.content || n?.label || '').replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .map((t: string) => `- ${t.length > 400 ? `${t.slice(0, 400)}…` : t}`);
    return lines.join('\n');
  } catch (err) {
    noteFailure(r.url, err);
    return localRecallSetting() === false ? '' : localRecall(q, { threadId, limit: r.recall_limit });
  }
}

/** The operator's `isolated: true` holds for every companion in a household, whatever a tenant.yaml says. */
function processIsolated(): boolean {
  try { return getProcessConfig().isolated === true; } catch { return false; } // no process config (a test harness): only the tenant's own counts
}

/** Whether finished turns go to Revien: Revien on, `revien.ingest` not false, and an isolated install only when `revien.ingest` is true. */
function ingestSettings() {
  const r = settings();
  if (!r || r.ingest === false) return null;
  const isolated = getSanctumConfig().isolated === true || (tenancyEnabled() && processIsolated());
  return isolated && r.ingest !== true ? null : r;
}

/** A turn's source id: the companion, the thread and a persisted message id, so the same turn always gets the same one. A caller with no
 *  message id gets a hash of the turn's text (a retried identical turn is still one source). */
export function turnSourceId(p: { threadId: string; user: string; assistant: string; messageId?: string }): string {
  const id = p.messageId || `sha256-${createHash('sha256').update(`${p.threadId}\0${p.user}\0${p.assistant}`).digest('hex').slice(0, 32)}`;
  return `sanctum-mobile:${p.threadId}:${companionId()}:${id}`;
}

const sending = new Set<string>();
const RETRY_BATCH = 20;
const RETRY_MAX_ATTEMPTS = 10;

/** Send one recorded turn. It is marked sent only once the daemon has answered OK; a failure leaves it pending for a later retry. */
async function send(sourceId: string, r: NonNullable<ReturnType<typeof ingestSettings>>): Promise<boolean> {
  if (sending.has(sourceId)) return false; // the same turn is already on its way
  const db = getDb();
  const row = db.prepare("SELECT payload, created_at FROM memory_ingest WHERE source_id = ? AND state = 'pending'").get(sourceId) as { payload: string; created_at: string } | undefined;
  if (!row) return false;
  sending.add(sourceId);
  try {
    await post(`${r.url}/v1/ingest`, { source_id: sourceId, content: row.payload, content_type: 'conversation', timestamp: row.created_at }, Math.max(r.timeout_ms, 10_000));
    db.prepare("UPDATE memory_ingest SET state = 'sent', payload = NULL, last_error = NULL, attempts = attempts + 1, updated_at = ? WHERE source_id = ?").run(new Date().toISOString(), sourceId);
    return true;
  } catch (err) {
    db.prepare('UPDATE memory_ingest SET attempts = attempts + 1, last_error = ?, updated_at = ? WHERE source_id = ?').run(String((err as Error)?.message ?? err).slice(0, 200), new Date().toISOString(), sourceId);
    noteFailure(r.url, err);
    return false;
  } finally { sending.delete(sourceId); }
}

/**
 * Save one finished turn, once. The turn is recorded in the companion's database under its source id first (a second record of the same id is
 * ignored), then sent; a turn the daemon did not take stays pending and is sent again after a later turn gets through, up to
 * RETRY_MAX_ATTEMPTS times. Revien's /v1/ingest has no idempotency key, so a send whose answer was lost after the daemon stored it can be
 * repeated under the same source id; nothing else can store a turn twice.
 */
export async function ingestTurn(p: { threadId: string; user: string; assistant: string; messageId?: string }): Promise<void> {
  const r = ingestSettings();
  if (!r) return;
  try {
    const sourceId = turnSourceId(p);
    const now = new Date().toISOString();
    getDb().prepare("INSERT OR IGNORE INTO memory_ingest (source_id, payload, state, created_at, updated_at) VALUES (?, ?, 'pending', ?, ?)")
      .run(sourceId, `USER: ${p.user}\nASSISTANT: ${p.assistant}`, now, now);
    if (await send(sourceId, r)) await retryPending(r);
  } catch (err) {
    console.warn(`[revien] could not record a turn for memory: ${(err as Error).message}`);
  }
}

/** Turns left pending by an earlier failure, oldest first, a batch at a time; stops at the first failure (the daemon is down again). */
async function retryPending(r: NonNullable<ReturnType<typeof ingestSettings>>): Promise<void> {
  const rows = getDb().prepare("SELECT source_id FROM memory_ingest WHERE state = 'pending' AND attempts < ? ORDER BY created_at LIMIT ?")
    .all(RETRY_MAX_ATTEMPTS, RETRY_BATCH) as Array<{ source_id: string }>;
  for (const { source_id } of rows) if (!(await send(source_id, r))) return;
}

/** Test hook: forget that the unreachable line was already logged. */
export function _resetRevienWarning(): void { warned = false; }
