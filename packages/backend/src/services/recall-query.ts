// What Revien is asked: the current message, with the recent exchange behind it.
//
// A short reply ("yes, that one") says nothing by itself, so the query is built from the message first, then the companion's previous
// reply, then the person's previous message. The message is kept whole up to the cap; what is left of the cap is shared by the older two
// (each clipped to fit). Only what was said is used: system lines, tool output and the recalled block are never part of it, because they are
// not in the thread's messages. The first turn of a thread has nothing before it and sends the message alone, exactly as before.
import { getDb } from './db.js';

/** The longest query Revien is sent. */
export const RECALL_QUERY_MAX = 2000;
const SEP = '\n\n';

function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim();
  if (max <= 0) return '';
  return t.length <= max ? t : t.slice(0, max).trimEnd();
}

/** Is this stored user message the one being answered? The turn's text can differ from what was saved (a voice-tone line in front of it, a
 *  Discord batch framed for the model), so it also counts when the turn's text ends with the stored text, or holds a stored text long enough
 *  (8 characters) that a short earlier message ("ok") cannot be mistaken for it. Only the newest user message is ever tested. */
function isCurrent(cur: string, stored: string): boolean {
  const t = stored.replace(/\s+/g, ' ').trim();
  if (!t) return false;
  if (t === cur || cur.endsWith(t) || (t.length >= 8 && cur.includes(t))) return true;
  // A Discord message is saved with raw mention tokens (<@123>, <@&9>, <#5>) and framed for the model with names (@Echo), so the two
  // never match as written: compare what is left once the tokens are out.
  const bare = t.replace(/<[@#][!&]?\d+>/g, ' ').replace(/\s+/g, ' ').trim();
  return bare !== t && bare.length > 0 && (cur.endsWith(bare) || (bare.length >= 8 && cur.includes(bare)));
}

/** The newest companion reply and the newest earlier user message of a thread, other than the message being answered. */
export function previousExchange(threadId: string, current: string): { reply: string; user: string } {
  try {
    const rows = getDb().prepare(
      "SELECT role, content FROM messages WHERE thread_id = ? AND deleted_at IS NULL AND role IN ('user', 'companion') ORDER BY sequence DESC LIMIT 8",
    ).all(threadId) as Array<{ role: string; content: string }>;
    const cur = current.replace(/\s+/g, ' ').trim();
    let skippedCurrent = false;
    let reply = '';
    let user = '';
    for (const r of rows) {
      const text = String(r.content ?? '').trim();
      if (!text) continue;
      if (r.role === 'user' && !skippedCurrent && isCurrent(cur, text)) { skippedCurrent = true; continue; } // the message being answered, already saved
      if (r.role === 'companion' && !reply) reply = text;
      else if (r.role === 'user' && !user) user = text;
      if (reply && user) break;
    }
    return { reply, user };
  } catch { return { reply: '', user: '' }; }
}

/** The query for one message in a thread: the message (up to the cap), then the previous reply, then the previous user message. */
export function buildRecallQuery(message: string, threadId?: string): string {
  const q = String(message ?? '').trim().slice(0, RECALL_QUERY_MAX);
  if (!q || !threadId) return q;
  let room = RECALL_QUERY_MAX - q.length - SEP.length;
  if (room < 20) return q;
  const { reply, user } = previousExchange(threadId, q);
  const parts = [q];
  if (reply) {
    const r = clip(reply, user ? Math.floor(room / 2) : room);
    if (r) { parts.push(r); room -= r.length + SEP.length; }
  }
  if (user && room >= 20) {
    const u = clip(user, room);
    if (u) parts.push(u);
  }
  return parts.join(SEP);
}
