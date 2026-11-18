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

const FLUSH_BATCH = 50;
const RETRY_MS = 5 * 60_000;

/** The body of every archive request: a reason Revien keeps in the node's audit trail, and who asked. */
export const ARCHIVE_BODY = { reason: 'removed in Sanctum', construct_id: 'sanctum' } as const;

export function recordTurn(t: { nodeId: string; threadId: string; userMessageId?: string; companionMessageId?: string }): void {
  try {
    getDb().prepare(
      'INSERT OR IGNORE INTO revien_turns (node_id, thread_id, user_message_id, companion_message_id, created_at) VALUES (?, ?, ?, ?, ?)',
    ).run(t.nodeId, t.threadId, t.userMessageId ?? null, t.companionMessageId ?? null, new Date().toISOString());
  } catch (err) {
    console.warn(`[revien] could not keep the turn's node id (${err instanceof Error ? err.message : String(err)})`);
  }
}

const state = tenantLocal(() => ({ flushing: false, timer: null as ReturnType<typeof setTimeout> | null }));

function request(where: string, args: unknown[]): number {
  try {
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
  const ph = ids.map(() => '?').join(',');
  return request(`user_message_id IN (${ph}) OR companion_message_id IN (${ph})`, [...ids, ...ids]);
}

/** A thread was removed: archive every node of that thread. */
export function archiveTurnsForThread(threadId: string): number {
  return request('thread_id = ?', [threadId]);
}

function pendingCount(): number {
  try { return (getDb().prepare('SELECT COUNT(*) AS n FROM revien_turns WHERE archive_requested_at IS NOT NULL AND archived_at IS NULL').get() as { n: number }).n; } catch { return 0; }
}

/** Send the archive requests still pending. Quiet and best-effort: Revien down leaves them for next time (and arms a retry timer). */
export async function flushPendingArchives(): Promise<void> {
  const s = state.get();
  const r = revienSettings();
  if (!r || s.flushing) return;
  s.flushing = true;
  try {
    const db = getDb();
    const rows = db.prepare(
      'SELECT node_id FROM revien_turns WHERE archive_requested_at IS NOT NULL AND archived_at IS NULL ORDER BY archive_requested_at LIMIT ?',
    ).all(FLUSH_BATCH) as Array<{ node_id: string }>;
    const done = db.prepare('UPDATE revien_turns SET archived_at = ? WHERE node_id = ?');
    for (const row of rows) {
      try {
        await revienPost(`${r.url}/v1/nodes/${encodeURIComponent(row.node_id)}/invalidate`, ARCHIVE_BODY, r.timeout_ms);
        done.run(new Date().toISOString(), row.node_id);
      } catch (err) {
        if (err instanceof RevienHttpError && err.status === 404) { done.run(new Date().toISOString(), row.node_id); continue; } // the node is not there: nothing to archive
        break; // unreachable or refusing: the rest wait
      }
    }
  } catch { /* the database is parked or gone: nothing to send */ } finally {
    s.flushing = false;
  }
  if (pendingCount() > 0 && !s.timer) {
    s.timer = setTimeout(bindCurrentTenant(() => { s.timer = null; void flushPendingArchives(); }), RETRY_MS);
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
