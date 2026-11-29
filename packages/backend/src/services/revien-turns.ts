// Which Revien node each finished turn became, and the archive requests that follow a removal in the app.
//
// Revien never deletes: when a message or a thread is removed, the app asks Revien to ARCHIVE (POST /v1/nodes/{id}/invalidate,
// the reversible soft-invalidate: the node leaves recall but stays in the graph). Never a forget or delete route.
// One node holds BOTH the user line and the reply, so removing either message archives the whole turn's node.
// The request is recorded first (archive_requested_at, in the tenant's own database) and sent after; a Revien that is down
// leaves it pending, and it is sent on the next successful Revien call or on a timer. A removal never waits on Revien.
import { getDb } from './db.js';
import { bindCurrentTenant, tenantLocal } from '../tenancy/context.js';
import { revienSettings, revienPost, RevienHttpError } from './revien-http.js';
import { forgetScratchForNodes } from './memory-scratch.js';
import { clearRefused } from './memory-state.js';
import { runCascade, cascadeTuning, turnsAwaitingCascade } from './revien-cascade.js';

const FLUSH_BATCH = 50;
const RETRY_MS = 5 * 60_000;

/** The body of every archive request: a reason Revien keeps in the node's audit trail, and who asked. */
export const ARCHIVE_BODY = { reason: 'removed in Sanctum', construct_id: 'sanctum' } as const;

// Removals made while a turn's ingest was still in flight: the node id arrives after the message is gone, so it is archived on arrival.
const removed = tenantLocal(() => ({ messages: new Set<string>(), threads: new Set<string>() }));
const MAX_REMOVED = 500;
function noteRemoved(set: Set<string>, ids: string[]): void {
  for (const id of ids) { set.delete(id); set.add(id); }
  while (set.size > MAX_REMOVED) set.delete(set.values().next().value as string);
}

export function recordTurn(t: { nodeId: string; threadId: string; userMessageId?: string; companionMessageId?: string }): void {
  try {
    getDb().prepare(
      'INSERT OR IGNORE INTO revien_turns (node_id, thread_id, user_message_id, companion_message_id, created_at) VALUES (?, ?, ?, ?, ?)',
    ).run(t.nodeId, t.threadId, t.userMessageId ?? null, t.companionMessageId ?? null, new Date().toISOString());
    // A message of this turn (or its thread) was removed while the ingest was in flight: archive the node now that it has an id.
    const gone = removed.get();
    if (gone.threads.has(t.threadId) || (t.userMessageId && gone.messages.has(t.userMessageId)) || (t.companionMessageId && gone.messages.has(t.companionMessageId))) {
      request('node_id = ?', [t.nodeId]);
    }
  } catch (err) {
    console.warn(`[revien] could not keep the turn's node id (${err instanceof Error ? err.message : String(err)})`);
  }
}

const state = tenantLocal(() => ({ flushing: false, again: false, blocked: false, timer: null as ReturnType<typeof setTimeout> | null }));

function request(where: string, args: unknown[]): number {
  try {
    state.get().again = true; // a flush already running must look again before it ends
    const db = getDb();
    const rows = db.prepare(`SELECT node_id FROM revien_turns WHERE archived_at IS NULL AND (${where})`).all(...args) as Array<{ node_id: string }>;
    if (!rows.length) return 0;
    const at = new Date().toISOString();
    const mark = db.prepare('UPDATE revien_turns SET archive_requested_at = COALESCE(archive_requested_at, ?) WHERE node_id = ?');
    for (const r of rows) mark.run(at, r.node_id);
    forgetScratchForNodes(rows.map((r) => r.node_id)); // an archived turn is no longer a scratch line
    void flushPendingArchives();
    return rows.length;
  } catch (err) {
    console.warn(`[revien] could not record an archive request (${err instanceof Error ? err.message : String(err)})`);
    return 0;
  }
}

/** A message was removed: archive the turn node that holds it (user line or reply). Returns how many nodes were asked for. */
export function archiveTurnsForMessages(messageIds: string[]): number {
  const ids = messageIds.filter(Boolean);
  if (!ids.length) return 0;
  try { noteRemoved(removed.get().messages, ids); } catch { /* no tenant */ }
  const ph = ids.map(() => '?').join(',');
  return request(`user_message_id IN (${ph}) OR companion_message_id IN (${ph})`, [...ids, ...ids]);
}

/** A thread was removed: archive every node of that thread. */
export function archiveTurnsForThread(threadId: string): number {
  try { noteRemoved(removed.get().threads, [threadId]); } catch { /* no tenant */ }
  return request('thread_id = ?', [threadId]);
}

function pendingCount(): number {
  try { return (getDb().prepare('SELECT COUNT(*) AS n FROM revien_turns WHERE archive_requested_at IS NOT NULL AND archived_at IS NULL').get() as { n: number }).n; } catch { return 0; }
}

function cascadePending(): boolean { return turnsAwaitingCascade(1).length > 0; }

/** Revien refused this app's writes (401/403): archives wait until a write is accepted. */
export function blockArchives(): void { state.get().blocked = true; }

/** After Revien refused the app's request (401/403) archives stop until the status changes: a refusal is not going to pass by retrying. */
export function resumeArchives(): void { state.get().blocked = false; void flushPendingArchives(); }

/** Send the archive requests still pending. Quiet and best-effort: Revien down leaves them for next time (and arms a retry timer).
 *  A request that arrives while this runs is picked up before it ends; one node Revien refuses does not hold up the others. */
export async function flushPendingArchives(): Promise<void> {
  const s = state.get();
  const r = revienSettings();
  if (!r || s.flushing || s.blocked) return;
  s.flushing = true;
  let soon = false; // more cascade work than one run's budget
  let soonMs = 0;
  try {
    const db = getDb();
    const done = db.prepare('UPDATE revien_turns SET archived_at = ? WHERE node_id = ?');
    const failed = new Set<string>(); // refused this run: tried again later, not now
    let stop = false;
    do {
      s.again = false;
      for (;;) {
        const skip = [...failed];
        const rows = db.prepare(
          `SELECT node_id FROM revien_turns WHERE archive_requested_at IS NOT NULL AND archived_at IS NULL${skip.length ? ` AND node_id NOT IN (${skip.map(() => '?').join(',')})` : ''} ORDER BY archive_requested_at LIMIT ?`,
        ).all(...skip, FLUSH_BATCH) as Array<{ node_id: string }>;
        if (!rows.length) break;
        for (const row of rows) {
          try {
            await revienPost(`${r.url}/v1/nodes/${encodeURIComponent(row.node_id)}/invalidate`, ARCHIVE_BODY, r.timeout_ms);
            done.run(new Date().toISOString(), row.node_id);
            if (clearRefused()) console.log('[revien] recall is back to normal');
          } catch (err) {
            if (err instanceof RevienHttpError) {
              if (err.status === 404) { done.run(new Date().toISOString(), row.node_id); continue; } // the node is not there: nothing to archive
              if (err.status === 401 || err.status === 403) { s.blocked = true; stop = true; break; } // refused for lack of a token: wait for a change
              failed.add(row.node_id); continue; // this node only: the rest go on
            }
            stop = true; break; // unreachable: the rest would fail the same way
          }
        }
        if (stop) break;
      }
      // The turns' own nodes are archived: now what Revien learned only from them (bounded per run; the rest continues later).
      if (!stop) {
        const c = await runCascade(r);
        if (c.stop === 'blocked') { s.blocked = true; stop = true; } else if (c.stop) stop = true;
        else if (c.more) { soon = true; soonMs = c.retryMs ?? 0; }
      }
    } while (s.again && !stop);
  } catch { /* the database is parked or gone: nothing to send */ } finally {
    s.flushing = false;
  }
  if (!s.blocked && (soon || pendingCount() > 0 || cascadePending()) && !s.timer) {
    s.timer = setTimeout(bindCurrentTenant(() => { s.timer = null; void flushPendingArchives(); }), soon ? (soonMs || cascadeTuning.continueMs) : RETRY_MS);
    s.timer.unref?.();
  }
}

/** The ids of a message and every message after it in its thread: what a regenerate removes (see db.deleteMessagesFrom). */
export function messageIdsFrom(threadId: string, messageId: string): string[] {
  try {
    const db = getDb();
    const t = db.prepare('SELECT sequence FROM messages WHERE id = ?').get(messageId) as { sequence: number } | undefined;
    if (!t) return [messageId];
    return (db.prepare('SELECT id FROM messages WHERE thread_id = ? AND sequence >= ?').all(threadId, t.sequence) as Array<{ id: string }>).map((r) => r.id);
  } catch { return [messageId]; }
}

/** The newest user message of a thread that has not been removed: the user line of the turn being run, for the callers
 *  (a slash command, an attachment send) that do not hand its id over. Undefined when there is none or the lookup fails. */
export function latestUserMessageId(threadId: string): string | undefined {
  try {
    const row = getDb().prepare(
      "SELECT id FROM messages WHERE thread_id = ? AND role = 'user' AND deleted_at IS NULL ORDER BY sequence DESC LIMIT 1",
    ).get(threadId) as { id: string } | undefined;
    return row?.id;
  } catch { return undefined; }
}

/** Test hook: forget what this module holds in memory (removed ids, a stopped queue, the retry timer). */
export function _resetTurnState(): void {
  const t = state.get().timer; if (t) clearTimeout(t);
  removed.reset(); state.reset();
}
