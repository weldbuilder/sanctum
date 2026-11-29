// What an archive reaches beyond the turn's own node: what Revien learned ONLY from that turn, for the claim types listed below.
//
// Revien turns a saved turn into one stored conversation node (the "context" node) plus the facts, preferences, decisions, actions, events,
// entities and topics it extracted from it. Archiving only the context node would leave the claims in recall, so after a turn is archived this
// soft-invalidates (POST /v1/nodes/{id}/invalidate, reversible, nothing deleted or forgotten) each claim learned only from it.
//
// How "learned only from this turn" is decided, over REST, from Revien's own code:
//   Revien's ingest writes, for every node it extracts, one edge to the turn's context node (MENTIONED_BY, DECIDED_IN or RELATED_TO), and
//   when dedup merges a node into one that already exists the edge is remapped, so a node seen in several turns has an edge to EACH of
//   their context nodes (ingestion/pipeline.py, "Store edges with remapped IDs"). GET /v1/nodes/{id} returns a node with its edges and its
//   neighbours' types. The exact ownership table (node_provenance) is not readable over REST: its only door, GET .../forget/preview, is a
//   forget plan (wording rules, a scan of every node, the capture lock) and lists only units that vouched for the wording, so it is not used.
// A node is archived only if ALL of these hold; in any doubt it is KEPT (counted in one debug line, never named with its text):
//   - it is a claim of a type in CASCADED_TYPES, not pinned, not curated, and was extracted (source_type extracted or inferred);
//   - its OWN source_id starts with `sanctum-mobile:` (what this app's ingest sends). A node keeps its creator's source_id for life: Revien's
//     dedup returns the existing node on a merge and only touches its access count and provenance (ingestion/dedup.py deduplicate_node), so a
//     node another client created can never carry ours. Origin fields are not used: any REST client can declare api/live;
//   - EVERY context node that holds it is one this tenant recorded in revien_turns and has itself archived or asked to archive. A holder
//     that is not in revien_turns (another client's, or one this app did not save) counts as live, so the node stays.
// Holders are judged from the app's own table, so no context needs to be read from Revien: work is one read for the turn's own context and
// one per candidate (shared across turns in a run). Every decision is a row in revien_cascade, so nothing is read or decided twice, a turn that
// cannot finish within its share of the budget yields to the next and comes back, and the reads are a rate (a window per tenant), not per run.
import { getDb } from './db.js';
import { revienGet, revienPost, RevienHttpError, type RevienSettings } from './revien-http.js';
import { forgetScratchForNodes } from './memory-scratch.js';
import { tenantLocal } from '../tenancy/context.js';

/** Tunable limits (tests change them). `readsPerWindow` reads of Revien per `windowMs` per tenant, however many flushes or turns ask;
 *  `perTurnReads` is one turn's share of a run, after which it yields to the next turn and comes back. */
export const cascadeTuning = { readsPerWindow: 60, windowMs: 60_000, perTurnReads: 25, paceMs: 25, continueMs: 30_000 };

/** The node types an archive reaches. Claims only: a fact, preference, decision, action or event belongs to the turn that said it.
 *  ENTITY and TOPIC are left alone for now: Revien's dedup does not skip an invalidated node, so a name or topic archived with a removed turn
 *  and said again later merges into the archived node and never returns to recall, and Revien has no route to undo an invalidation. Add
 *  'entity' and 'topic' here (one line) once Revien can restore an archived node or dedup skips invalid ones. */
export const CASCADED_TYPES: ReadonlySet<string> = new Set(['fact', 'preference', 'decision', 'action', 'event']);
const KNOWN_TYPES = new Set(['entity', 'topic', ...CASCADED_TYPES]);
const HOLDING_EDGES = new Set(['mentioned_by', 'decided_in', 'related_to']);
/** What this app's ingest puts in source_id (revien.ts ingestTurn). */
const SANCTUM_SOURCE = 'sanctum-mobile:';

export const CASCADE_BODY = { reason: 'learned only from a turn removed in Sanctum', construct_id: 'sanctum' } as const;

export type CascadeOutcome = { stop: 'down' | 'blocked' | null; more: boolean; retryMs?: number };

class Stop extends Error { constructor(readonly kind: 'down' | 'blocked', readonly budget = false, readonly retryMs = 0) { super(kind); } }
class Yield extends Error {}
const sleep = (ms: number) => (ms > 0 ? new Promise<void>((r) => setTimeout(r, ms)) : Promise.resolve());

function classify(err: unknown): Stop {
  if (err instanceof RevienHttpError && (err.status === 401 || err.status === 403)) return new Stop('blocked');
  return new Stop('down');
}

// The read budget is a rate: so many reads per window for the tenant, kept across runs.
const windowState = tenantLocal(() => ({ start: 0, used: 0 }));
function takeRead(): void {
  const w = windowState.get();
  const now = Date.now();
  if (now - w.start >= cascadeTuning.windowMs) { w.start = now; w.used = 0; }
  if (w.used >= cascadeTuning.readsPerWindow) throw new Stop('down', true, Math.max(1, w.start + cascadeTuning.windowMs - now));
  w.used++;
}
/** Test hook: forget the read window. */
export function _resetCascadeWindow(): void { windowState.reset(); }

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

interface Run { r: RevienSettings; nodes: Map<string, any | null>; kept: number; turnReads: number }

/** One read of a node (shared across the turns of a run). */
async function read(run: Run, id: string): Promise<any | null> {
  if (run.nodes.has(id)) return run.nodes.get(id) ?? null;
  if (run.turnReads >= cascadeTuning.perTurnReads) throw new Yield();
  takeRead();
  run.turnReads++;
  await sleep(cascadeTuning.paceMs);
  let d: any | null;
  try { d = await revienGet(`${run.r.url}/v1/nodes/${encodeURIComponent(id)}`, run.r.timeout_ms); } catch (err) {
    if (err instanceof RevienHttpError && err.status === 404) d = null; else throw classify(err);
  }
  run.nodes.set(id, d);
  return d;
}

/** What this app knows of a context node: 'dead' (one of this tenant's turns that is archived or asked to be), 'live' (one of its turns
 *  that is not), or 'foreign' (not recorded here: another client's, treated as live). */
function holderState(id: string): 'dead' | 'live' | 'foreign' {
  const row = getDb().prepare('SELECT archived_at, archive_requested_at FROM revien_turns WHERE node_id = ?').get(id) as { archived_at: string | null; archive_requested_at: string | null } | undefined;
  if (!row) return 'foreign';
  return row.archived_at || row.archive_requested_at ? 'dead' : 'live';
}

/** Why a node must be kept ('' = it may be invalidated). */
function keepReason(turnNodeId: string, id: string, d: any): string {
  const n = d?.node;
  if (!n) return 'absent';
  if (n.invalidated_at) return 'already_invalid';
  if (!CASCADED_TYPES.has(String(n.node_type))) return KNOWN_TYPES.has(String(n.node_type)) ? 'entity_or_topic' : 'type';
  if (n.pinned) return 'pinned';
  if (n.metadata?.curated) return 'curated';
  if (n.source_type !== 'extracted' && n.source_type !== 'inferred') return 'source_type';
  if (typeof n.source_id !== 'string' || !n.source_id.startsWith(SANCTUM_SOURCE)) return 'not_saved_by_sanctum';
  const types = new Map<string, string>((d.connected_nodes ?? []).map((c: any) => [c.node_id, String(c.node_type)] as [string, string]));
  for (const e of d.edges ?? []) {
    if (e.invalidated_at || !HOLDING_EDGES.has(String(e.edge_type))) continue;
    const other = e.source_node_id === id ? e.target_node_id : e.source_node_id;
    if (other === turnNodeId || types.get(other) !== 'context') continue;
    const h = holderState(other);
    if (h === 'foreign') return 'held_by_other_source';
    if (h === 'live') return 'held_by_live_turn';
  }
  return '';
}

function record(turnNodeId: string, nodeId: string, action: 'invalidated' | 'kept', reason: string): void {
  getDb().prepare('INSERT OR REPLACE INTO revien_cascade (turn_node_id, node_id, action, reason, at) VALUES (?, ?, ?, ?, ?)').run(turnNodeId, nodeId, action, reason, new Date().toISOString());
}

async function cascadeOne(run: Run, turnNodeId: string): Promise<void> {
  const db = getDb();
  run.turnReads = 0;
  const done = new Set((db.prepare('SELECT node_id FROM revien_cascade WHERE turn_node_id = ?').all(turnNodeId) as Array<{ node_id: string }>).map((x) => x.node_id));
  const ctx = await read(run, turnNodeId);
  const candidates: Array<{ id: string; type: string }> = [];
  if (ctx) {
    const types = new Map<string, string>((ctx.connected_nodes ?? []).map((c: any) => [c.node_id, String(c.node_type)] as [string, string]));
    for (const e of ctx.edges ?? []) {
      if (e.invalidated_at || !HOLDING_EDGES.has(String(e.edge_type))) continue;
      const other = e.source_node_id === turnNodeId ? e.target_node_id : e.source_node_id;
      const t = types.get(other);
      if (other !== turnNodeId && t && t !== 'context' && !candidates.some((c) => c.id === other)) candidates.push({ id: other, type: t });
    }
  }
  for (const c of candidates) {
    if (done.has(c.id)) continue;
    // A type that is not reached is decided from the context's own listing, with no read of the node.
    if (!CASCADED_TYPES.has(c.type)) { run.kept++; record(turnNodeId, c.id, 'kept', KNOWN_TYPES.has(c.type) ? 'entity_or_topic' : 'type'); continue; }
    const d = await read(run, c.id);
    const why = d ? keepReason(turnNodeId, c.id, d) : 'absent';
    if (!why) {
      try {
        await revienPost(`${run.r.url}/v1/nodes/${encodeURIComponent(c.id)}/invalidate`, CASCADE_BODY, run.r.timeout_ms);
      } catch (err) {
        if (!(err instanceof RevienHttpError && err.status === 404)) throw classify(err);
      }
      record(turnNodeId, c.id, 'invalidated', 'only_this_turn');
      forgetScratchForNodes([c.id]);
    } else {
      run.kept++;
      record(turnNodeId, c.id, 'kept', why);
    }
  }
  db.prepare('INSERT OR REPLACE INTO revien_cascade_state (turn_node_id, done_at) VALUES (?, ?)').run(turnNodeId, new Date().toISOString());
}

/** Cascade the archived turns that still need it, within the tenant's read rate. Never throws. */
export async function runCascade(r: RevienSettings): Promise<CascadeOutcome> {
  const run: Run = { r, nodes: new Map(), kept: 0, turnReads: 0 };
  let stop: CascadeOutcome['stop'] = null;
  let more = false;
  let retryMs: number | undefined;
  for (const id of turnsAwaitingCascade(200)) {
    try {
      await cascadeOne(run, id);
    } catch (err) {
      if (err instanceof Yield) { more = true; continue; } // this turn used its share: the next one goes, this one comes back
      if (err instanceof Stop) { if (err.budget) { more = true; retryMs = err.retryMs; } else stop = err.kind; }
      break;
    }
  }
  if (run.kept > 0) console.debug(`[revien] archive cascade: ${run.kept} node(s) kept (a name or topic, held by a live or foreign turn, pinned, curated or not saved by this app)`);
  return { stop, more, retryMs };
}
