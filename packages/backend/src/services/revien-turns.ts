// Which Revien node each finished turn became (the archive on removal is added in the next commit).
//
// One node holds BOTH the user line and the reply of a turn, so it is kept with the ids of both messages.
import { getDb } from './db.js';

export function recordTurn(t: { nodeId: string; threadId: string; userMessageId?: string; companionMessageId?: string }): void {
  try {
    getDb().prepare(
      'INSERT OR IGNORE INTO revien_turns (node_id, thread_id, user_message_id, companion_message_id, created_at) VALUES (?, ?, ?, ?, ?)',
    ).run(t.nodeId, t.threadId, t.userMessageId ?? null, t.companionMessageId ?? null, new Date().toISOString());
  } catch (err) {
    console.warn(`[revien] could not keep the turn's node id (${err instanceof Error ? err.message : String(err)})`);
  }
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
