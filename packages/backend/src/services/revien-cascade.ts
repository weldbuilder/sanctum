// What an archive reaches beyond the turn's own node: everything Revien learned ONLY from that turn.
//
// Revien turns a saved turn into one stored conversation node (the "context" node) plus the facts, entities, decisions, topics and
// preferences it extracted from it. Archiving only the context node would leave those extracted nodes in recall, so after a turn is
// archived this soft-invalidates (POST /v1/nodes/{id}/invalidate, reversible, nothing deleted or forgotten) every node learned only from it.
//
// How "learned only from this turn" is decided, over REST, from Revien's own code:
//   Revien's ingest writes, for every node it extracts, one edge to the turn's context node (MENTIONED_BY, DECIDED_IN or RELATED_TO), and
//   when dedup merges a node into one that already exists the edge is remapped, so a node seen in several turns has an edge to EACH of
//   their context nodes (ingestion/pipeline.py, the "Store edges with remapped IDs" step). GET /v1/nodes/{id} returns a node with its edges
//   and its neighbours' types, so: a node qualifies only if no OTHER context node it is linked to is still live (invalidated or absent
//   contexts do not count). The exact ownership table (node_provenance) is not readable over REST: its only door is
//   GET /v1/nodes/{id}/forget/preview, which is a forget plan (wording rules, a scan of every node, the capture lock), lists only units that
//   vouched for the wording, and refuses context nodes, so it is not an answer to "who else holds this node" and is not used.
// Where the edges cannot prove it, the node is KEPT: a pinned node, a curated one, one not extracted from conversation (a skill, a vault
// note, an import: origin is not api/live), a type that is not a conversation claim, or one whose holders could not be read. Kept nodes are
// counted in a debug line, never named with their text.
// The work is bounded per run (reads and writes capped, paced), resumable (every decision is a row in revien_cascade) and never blocks a delete.
import { getDb } from './db.js';
import { revienGet, revienPost, RevienHttpError, type RevienSettings } from './revien-http.js';
import { forgetScratchForNodes } from './memory-scratch.js';

/** Tunable limits (tests set the pace to 0). */
export const cascadeTuning = { readsPerRun: 60, paceMs: 25, continueMs: 30_000 };

const ALLOWED_TYPES = new Set(['entity', 'topic', 'decision', 'fact', 'preference', 'event', 'action']);
const HOLDING_EDGES = new Set(['mentioned_by', 'decided_in', 'related_to']);

export const CASCADE_BODY = { reason: 'learned only from a turn removed in Sanctum', construct_id: 'sanctum' } as const;

export type CascadeOutcome = { stop: 'down' | 'blocked' | null; more: boolean };

class Stop extends Error { constructor(readonly kind: 'down' | 'blocked', readonly budget = false) { super(kind); } }
const sleep = (ms: number) => (ms > 0 ? new Promise<void>((r) => setTimeout(r, ms)) : Promise.resolve());

function classify(err: unknown): Stop {
  if (err instanceof RevienHttpError && (err.status === 401 || err.status === 403)) return new Stop('blocked');
  return new Stop('down');
}

/** Turns that are archived and whose cascade is not finished. */
export function turnsAwaitingCascade(limit: number): string[] {
  try {
    return (getDb().prepare(
      'SELECT t.node_id FROM revien_turns t WHERE t.archived_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM revien_cascade_state s WHERE s.turn_node_id = t.node_id) ORDER BY t.archived_at LIMIT ?',
    ).all(limit) as Array<{ node_id: string }>).map((r) => r.node_id);
  } catch { return []; }
}

/** The node ids an archive invalidated (the record a restore would read). */
export function cascadedNodes(turnNodeId: string): string[] {
  try { return (getDb().prepare("SELECT node_id FROM revien_cascade WHERE turn_node_id = ? AND action = 'invalidated' ORDER BY at").all(turnNodeId) as Array<{ node_id: string }>).map((r) => r.node_id); } catch { return []; }
}

interface Run { r: RevienSettings; reads: number; live: Map<string, boolean | null>; kept: number }

async function read(run: Run, id: string): Promise<any | null> {
  if (run.reads >= cascadeTuning.readsPerRun) throw new Stop('down', true); // budget spent: continue on a later run
  run.reads++;
  await sleep(cascadeTuning.paceMs);
  try { return await revienGet(`${run.r.url}/v1/nodes/${encodeURIComponent(id)}`, run.r.timeout_ms); } catch (err) {
    if (err instanceof RevienHttpError && err.status === 404) return null;
    throw classify(err);
  }
}

/** Is this context node still live? null = absent. */
async function contextLive(run: Run, id: string): Promise<boolean> {
  if (run.live.has(id)) return run.live.get(id) === true;
  const d = await read(run, id);
  const live = !!d && !d.node?.invalidated_at;
  run.live.set(id, live);
  return live;
}

/** Why a node must be kept ('' = it may be invalidated). Reads its holders. */
async function keepReason(run: Run, turnNodeId: string, id: string, d: any): Promise<string> {
  const n = d?.node;
  if (!n) return 'absent';
  if (n.invalidated_at) return 'already_invalid';
  if (!ALLOWED_TYPES.has(String(n.node_type))) return 'type';
  if (n.pinned) return 'pinned';
  if (n.metadata?.curated) return 'curated';
  if (n.source_type !== 'extracted' && n.source_type !== 'inferred') return 'source_type';
  if (n.origin_runtime !== 'api' || n.origin_source !== 'live') return 'not_from_conversation';
  const types = new Map<string, string>((d.connected_nodes ?? []).map((c: any) => [c.node_id, String(c.node_type)] as [string, string]));
  for (const e of d.edges ?? []) {
    if (e.invalidated_at || !HOLDING_EDGES.has(String(e.edge_type))) continue;
    const other = e.source_node_id === id ? e.target_node_id : e.source_node_id;
    if (other === turnNodeId || types.get(other) !== 'context') continue;
    if (await contextLive(run, other)) return 'held_by_live_turn';
  }
  return '';
}

function record(turnNodeId: string, nodeId: string, action: 'invalidated' | 'kept', reason: string): void {
  getDb().prepare('INSERT OR REPLACE INTO revien_cascade (turn_node_id, node_id, action, reason, at) VALUES (?, ?, ?, ?, ?)').run(turnNodeId, nodeId, action, reason, new Date().toISOString());
}

async function cascadeOne(run: Run, turnNodeId: string): Promise<void> {
  const db = getDb();
  const done = new Set((db.prepare('SELECT node_id FROM revien_cascade WHERE turn_node_id = ?').all(turnNodeId) as Array<{ node_id: string }>).map((x) => x.node_id));
  const ctx = await read(run, turnNodeId);
  const candidates: string[] = [];
  if (ctx) {
    const types = new Map<string, string>((ctx.connected_nodes ?? []).map((c: any) => [c.node_id, String(c.node_type)] as [string, string]));
    for (const e of ctx.edges ?? []) {
      if (e.invalidated_at || !HOLDING_EDGES.has(String(e.edge_type))) continue;
      const other = e.source_node_id === turnNodeId ? e.target_node_id : e.source_node_id;
      if (other !== turnNodeId && types.get(other) && types.get(other) !== 'context' && !candidates.includes(other)) candidates.push(other);
    }
  }
  for (const id of candidates) {
    if (done.has(id)) continue;
    const d = await read(run, id);
    const why = d ? await keepReason(run, turnNodeId, id, d) : 'absent';
    if (!why) {
      try {
        await revienPost(`${run.r.url}/v1/nodes/${encodeURIComponent(id)}/invalidate`, CASCADE_BODY, run.r.timeout_ms);
      } catch (err) {
        if (!(err instanceof RevienHttpError && err.status === 404)) throw classify(err);
      }
      record(turnNodeId, id, 'invalidated', 'only_this_turn');
      forgetScratchForNodes([id]);
    } else {
      run.kept++;
      record(turnNodeId, id, 'kept', why);
    }
  }
  db.prepare('INSERT OR REPLACE INTO revien_cascade_state (turn_node_id, done_at) VALUES (?, ?)').run(turnNodeId, new Date().toISOString());
}

/** Cascade the archived turns that still need it, within this run's budget. Never throws. */
export async function runCascade(r: RevienSettings): Promise<CascadeOutcome> {
  const run: Run = { r, reads: 0, live: new Map(), kept: 0 };
  let stop: CascadeOutcome['stop'] = null;
  let more = false;
  try {
    for (const id of turnsAwaitingCascade(50)) await cascadeOne(run, id);
  } catch (err) {
    if (err instanceof Stop) { if (err.budget) more = true; else stop = err.kind; }
  }
  if (run.kept > 0) console.debug(`[revien] archive cascade: ${run.kept} node(s) kept (held by a live turn, pinned, curated or not from conversation)`);
  return { stop, more };
}
