// The scratch pad: a small cache of what memory recently recalled, the degraded-mode fallback.
//
// Every line Sanctum puts into a prompt from Revien or the Mind is written here (capped, oldest pruned). When the memory the person
// chose cannot answer (Revien does not respond or times out; the Mind is unreachable), the lines that match the query best are
// served instead, under a header that says plainly what they are. They are never served while the service answers, and a turn that
// was archived (removed in the app) is taken out. Per tenant: it lives in the tenant's own database.
// Every function is best-effort and never throws: a scratch pad that fails is simply empty.
import { getDb } from './db.js';
import { SCRATCH_HEADER, inLiveWindow, liveWindowKey } from './memory-text.js';

export const SCRATCH_CAP = 300;
export type ScratchSource = 'revien' | 'mind';
export interface ScratchLine { text: string; nodeId?: string }

/** Remember lines that were injected. The same line from the same source is kept once (moved to newest). */
export function recordScratch(source: ScratchSource, lines: ScratchLine[], threadId?: string): void {
  if (!lines.length) return;
  try {
    const db = getDb();
    const at = new Date().toISOString();
    const drop = db.prepare('DELETE FROM memory_scratch WHERE source = ? AND text = ?');
    const add = db.prepare('INSERT INTO memory_scratch (thread_id, source, node_id, text, recalled_at) VALUES (?, ?, ?, ?, ?)');
    db.transaction(() => {
      for (const l of lines) {
        const text = l.text.trim();
        if (!text) continue;
        drop.run(source, text);
        add.run(threadId ?? null, source, l.nodeId ?? null, text, at);
      }
      db.prepare('DELETE FROM memory_scratch WHERE id NOT IN (SELECT id FROM memory_scratch ORDER BY id DESC LIMIT ?)').run(SCRATCH_CAP);
    })();
  } catch { /* the pad is a convenience */ }
}

/** Archived turns' lines leave the pad. */
export function forgetScratchForNodes(nodeIds: string[]): void {
  const ids = nodeIds.filter(Boolean);
  if (!ids.length) return;
  try { getDb().prepare(`DELETE FROM memory_scratch WHERE node_id IN (${ids.map(() => '?').join(',')})`).run(...ids); } catch { /* ignore */ }
}

// Words too common to say anything about what a line is for.
const STOP = new Set(['the', 'and', 'for', 'that', 'this', 'with', 'you', 'your', 'are', 'was', 'were', 'what', 'have', 'has', 'had', 'but', 'not', 'from', 'she', 'her', 'his', 'him', 'they', 'them', 'their', 'there', 'about', 'would', 'could', 'should', 'will', 'can', 'did', 'does', 'how', 'why', 'when', 'where', 'who', 'its', 'our', 'out', 'all', 'any', 'just', 'like', 'get', 'got']);

function tokens(text: string): Set<string> {
  return new Set((text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length >= 3 && !STOP.has(w)));
}

/** The scratch block for a query: up to `limit` lines of the given source that share words with it, best match first (newest breaks
 *  a tie), minus anything still verbatim in the live window. '' when nothing matches or the pad is empty. */
export function serveScratch(source: ScratchSource, query: string, limit: number, opts: { liveWindow?: string } = {}): string {
  try {
    const q = tokens(query);
    if (!q.size) return '';
    const rows = getDb().prepare('SELECT text FROM memory_scratch WHERE source = ? ORDER BY id DESC').all(source) as Array<{ text: string }>;
    const windowKey = liveWindowKey(opts.liveWindow);
    const scored: Array<{ text: string; score: number; order: number }> = [];
    rows.forEach((r, order) => {
      let score = 0;
      for (const t of tokens(r.text)) if (q.has(t)) score++;
      if (score > 0 && !inLiveWindow(r.text, windowKey)) scored.push({ text: r.text, score, order });
    });
    scored.sort((a, b) => b.score - a.score || a.order - b.order);
    const top = scored.slice(0, Math.max(1, limit));
    return top.length ? `${SCRATCH_HEADER}\n${top.map((t) => `- ${t.text}`).join('\n')}` : '';
  } catch { return ''; }
}
