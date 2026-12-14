// Memory interchange (docs/MEMORY-PORTABILITY.md): the common record envelope, and thread history as its first typed
// store. An import reads records, never writes back to where they came from, and writes one companion database in one
// transaction. A dry run is the same code in a transaction that is rolled back.
import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';

export const HASH_ENCODING = 'canonical-json-v1';
/** Run metadata: it describes one export run, not the record, so it is outside the content hash. */
const RUN_FIELDS = ['exporter_version', 'export_run_id', 'content_hash', 'hash_encoding'];
const AUTHOR_KINDS = ['companion', 'person', 'system', 'unknown'];
const DERIVATIONS = ['original', 'derived', 'summarized', 'unknown'];
const ROLES: Record<string, 'user' | 'companion' | 'system'> = { person: 'user', companion: 'companion', system: 'system' };

export interface Envelope {
  instance_label: string;
  store_class: string;
  stable_id: string | (string | number)[];
  created_at: string | null;
  modified_at: string | null;
  date_unknown: boolean;
  exporter_version: string;
  export_run_id: string;
  author_kind: string;
  derivation: string;
  visibility?: string | null;
  consent?: string | null;
  parent_refs?: unknown[];
  content_hash: string;
  hash_encoding: string;
  payload: Record<string, any>;
}

export type Outcome = 'new' | 'revision' | 'superseded' | 'duplicate' | 'replay' | 'held' | 'collision' | 'invalid';
export interface Report {
  batch: string; applied: boolean; read: number;
  counts: Record<Outcome, number>;
  /** Ids and reason codes only: a report never carries a record's text. */
  notes: { stable_id: string; outcome: Outcome; reason: string }[];
}

/** UTF-8 JSON with sorted keys and array order kept; an absent key is not a null one. */
export function canonical(v: unknown): string {
  if (v === null || typeof v !== 'object') {
    if (typeof v === 'number' && !Number.isFinite(v)) throw new Error('non-finite number');
    return JSON.stringify(v);
  }
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
}

/** The hash of a record's logical content. A message's `ordinal` is ordering metadata only (a row inserted before it moves it), so it is outside. */
export function contentHash(rec: Record<string, unknown>): string {
  const body: Record<string, unknown> = Object.fromEntries(Object.entries(rec).filter(([k]) => !RUN_FIELDS.includes(k)));
  if (body.payload && typeof body.payload === 'object') { const { ordinal: _o, ...rest } = body.payload as Record<string, unknown>; body.payload = rest; }
  return createHash('sha256').update(canonical(body), 'utf8').digest('hex');
}

/** A composite key is an ordered tuple; a plain id is a tuple of one. */
export const idKey = (id: Envelope['stable_id']): string => canonical(Array.isArray(id) ? id : [id]);
const utc = (t: unknown) => t === null || (typeof t === 'string' && /Z$/.test(t) && !Number.isNaN(Date.parse(t)));
const str = (s: unknown) => typeof s === 'string' && s.length > 0;

/** Why a record cannot be read as an envelope, or null. */
export function invalidReason(r: any): string | null {
  if (!r || typeof r !== 'object') return 'not_an_object';
  for (const k of ['instance_label', 'store_class', 'exporter_version', 'export_run_id']) if (!str(r[k])) return `missing_${k}`;
  if (!str(r.stable_id) && !(Array.isArray(r.stable_id) && r.stable_id.length > 0)) return 'missing_stable_id';
  if (!utc(r.created_at) || !utc(r.modified_at)) return 'timestamp_not_utc';
  if (r.date_unknown !== (r.created_at === null || r.modified_at === null)) return 'date_unknown_mismatch';
  if (!AUTHOR_KINDS.includes(r.author_kind)) return 'bad_author_kind';
  if (!DERIVATIONS.includes(r.derivation)) return 'bad_derivation';
  if (!r.payload || typeof r.payload !== 'object') return 'missing_payload';
  if (r.hash_encoding !== HASH_ENCODING) return 'unknown_hash_encoding';
  if (r.content_hash !== contentHash(r)) return 'content_hash_mismatch';
  return null;
}

export function ensureSchema(db: Database.Database): void {
  // One row per (record, content): the receipt. The newest applied row of a stable id is its mapping to a local row.
  db.exec(`CREATE TABLE IF NOT EXISTS memory_import (
    instance_label TEXT NOT NULL, store_class TEXT NOT NULL, stable_id TEXT NOT NULL, content_hash TEXT NOT NULL,
    hash_encoding TEXT NOT NULL, outcome TEXT NOT NULL, reason TEXT, local_id TEXT, batch TEXT NOT NULL,
    imported_at TEXT NOT NULL, record TEXT NOT NULL,
    PRIMARY KEY (instance_label, store_class, stable_id, content_hash))`);
}

const localId = (kind: string, ...parts: string[]) => `import-${kind}-${createHash('sha256').update(canonical(parts)).digest('hex').slice(0, 24)}`;
const later = (a: string | null, b: string | null) => a !== null && b !== null && Date.parse(a) > Date.parse(b);

/** Import records into one companion database. Without `apply`, the same work is rolled back and only the report stays. */
export function importRecords(db: Database.Database, records: unknown[], opts: { apply?: boolean; now?: () => string } = {}): Report {
  ensureSchema(db);
  const now = opts.now ?? (() => new Date().toISOString());
  const report: Report = { batch: randomUUID(), applied: !!opts.apply, read: records.length, counts: { new: 0, revision: 0, superseded: 0, duplicate: 0, replay: 0, held: 0, collision: 0, invalid: 0 }, notes: [] };
  const note = (id: string, outcome: Outcome, reason = '') => { report.counts[outcome]++; if (reason) report.notes.push({ stable_id: id, outcome, reason }); };
  // Threads before their messages, each kind in the order it was exported.
  const ordered = records.map((r, i) => ({ r: r as any, i })).sort((a, b) => kindRank(a.r) - kindRank(b.r) || a.i - b.i);
  const run = db.transaction(() => {
    for (const { r } of ordered) {
      const bad = invalidReason(r);
      if (bad) { note(typeof r?.stable_id === 'string' ? r.stable_id : '?', 'invalid', bad); continue; }
      const rec = r as Envelope;
      const key = idKey(rec.stable_id);
      const row = (outcome: Outcome, reason: string | null, local: string | null) => {
        const first = db.prepare('SELECT MIN(imported_at) AS t FROM memory_import WHERE instance_label=? AND store_class=? AND stable_id=?').get(rec.instance_label, rec.store_class, key) as { t: string | null };
        db.prepare('INSERT INTO memory_import VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(rec.instance_label, rec.store_class, key, rec.content_hash, rec.hash_encoding, outcome, reason, local, report.batch, first.t ?? now(), JSON.stringify(rec));
        note(key, outcome, reason ?? '');
      };
      const seen = db.prepare('SELECT local_id FROM memory_import WHERE instance_label=? AND store_class=? AND stable_id=? AND content_hash=?').get(rec.instance_label, rec.store_class, key, rec.content_hash) as { local_id: string | null } | undefined;
      if (seen) { if (seen.local_id && rec.payload?.kind === 'message') moveTo(db, seen.local_id, rec.payload.ordinal); note(key, 'replay'); continue; }
      if (rec.store_class !== 'thread_history') { row('held', 'unsupported_store_class', null); continue; }
      const [outcome, reason, local] = threadHistory(db, rec, key);
      row(outcome, reason, local);
    }
    if (!opts.apply) throw ROLLBACK;
  });
  // IMMEDIATE takes the write lock before the first receipt is read, so two imports at once cannot both add a record.
  try { run.immediate(); } catch (e) { if (e !== ROLLBACK) throw e; }
  return report;
}
const ROLLBACK = Symbol('dry run');
const kindRank = (r: any) => (r?.payload?.kind === 'thread' ? 0 : 1);

type Applied = [Outcome, string | null, string | null];

/** The newest applied receipt of a stable id: its local row and the record it holds. */
function current(db: Database.Database, rec: Envelope, key: string): { local_id: string; record: string } | undefined {
  return db.prepare(`SELECT local_id, record FROM memory_import WHERE instance_label=? AND store_class=? AND stable_id=? AND outcome IN ('new','revision')
    ORDER BY rowid DESC LIMIT 1`).get(rec.instance_label, rec.store_class, key) as any;
}

function threadHistory(db: Database.Database, rec: Envelope, key: string): Applied {
  const p = rec.payload;
  if (p.kind !== 'thread' && p.kind !== 'message') return ['invalid', 'unknown_kind', null];
  if (!str(p.thread_id)) return ['invalid', 'missing_thread_id', null];
  if (p.kind === 'thread' && !str(p.title)) return ['invalid', 'missing_title', null];
  if (p.kind === 'message' && (!Number.isInteger(p.ordinal) || !(p.role in ROLES) || typeof p.content !== 'string')) return ['invalid', 'bad_message', null];
  // Nothing is shown or recalled whose permissions or dates are unknown: a time is never made up from the import's own.
  if (!str(rec.visibility) || rec.visibility === 'unknown' || !str(rec.consent) || rec.consent === 'unknown') return ['held', 'permission_unresolved', null];
  if (rec.created_at === null) return ['held', 'created_unknown', null]; // a known modification time alone cannot place it, and none is made up

  const prev = current(db, rec, key);
  if (prev) {
    const old = JSON.parse(prev.record) as Envelope;
    if (later(old.modified_at, rec.modified_at)) return ['superseded', 'older_revision', null];
    if (!later(rec.modified_at, old.modified_at)) return ['held', 'revision_order_ambiguous', null];
    if (p.kind === 'thread') db.prepare('UPDATE threads SET name=? WHERE id=?').run(p.title, prev.local_id);
    else {
      // A revision is the same memory: its text, and its provenance and lineage, become the newer record's (the first text is kept).
      db.prepare('UPDATE messages SET content=?, edited_at=?, metadata=?, original_content=COALESCE(original_content, content) WHERE id=?').run(p.content, rec.modified_at, JSON.stringify(importMetadata(rec)), prev.local_id);
      resequence(db, (db.prepare('SELECT thread_id FROM messages WHERE id=?').get(prev.local_id) as { thread_id: string }).thread_id);
    }
    return ['revision', null, prev.local_id];
  }

  const threadLocal = localId('thread', rec.instance_label, p.thread_id);
  if (p.kind === 'thread') {
    if (db.prepare('SELECT 1 FROM threads WHERE id=?').get(threadLocal)) return ['collision', 'local_thread_exists', null];
    // Imported history is historical: archived, so it never becomes a live conversation.
    const last = rec.modified_at ?? rec.created_at;
    db.prepare("INSERT INTO threads (id, name, type, created_at, archived_at, last_activity_at) VALUES (?,?,'named',?,?,?)").run(threadLocal, p.title, rec.created_at, last, last);
    return ['new', null, threadLocal];
  }
  if (!db.prepare('SELECT 1 FROM memory_import WHERE instance_label=? AND store_class=? AND local_id=? AND outcome=?').get(rec.instance_label, rec.store_class, threadLocal, 'new')) return ['held', 'thread_not_imported', null];
  // A retry the source stored under a fresh id has the same logical turn key and the same content: it adds nothing.
  if (str(p.turn_key)) {
    const twin = db.prepare(`SELECT id FROM messages WHERE thread_id=? AND json_extract(metadata,'$.import.turn_key')=? AND content=?`).get(threadLocal, p.turn_key, p.content) as { id: string } | undefined;
    if (twin) return ['duplicate', 'same_turn_key', twin.id];
  }
  const id = localId('message', rec.instance_label, key);
  const metadata = importMetadata(rec);
  const end = (db.prepare('SELECT COALESCE(MAX(sequence), -1) + 1 AS n FROM messages WHERE thread_id=?').get(threadLocal) as { n: number }).n;
  db.prepare("INSERT INTO messages (id, thread_id, sequence, role, content, platform, metadata, created_at) VALUES (?,?,?,?,?,'api',?,?)")
    .run(id, threadLocal, end, ROLES[p.role], p.content, JSON.stringify(metadata), rec.created_at);
  resequence(db, threadLocal);
  return ['new', null, id];
}

/** What an imported message keeps of its record: it is historical, and its provenance, restrictions, lineage and the source's other fields. */
function importMetadata(rec: Envelope): Record<string, unknown> {
  const { kind: _k, thread_id: _t, ordinal, role: _r, content: _c, ...extra } = rec.payload;
  return {
    historical: true,
    import: { instance_label: rec.instance_label, stable_id: idKey(rec.stable_id), author_kind: rec.author_kind, derivation: rec.derivation, visibility: rec.visibility,
      consent: rec.consent, parent_refs: rec.parent_refs ?? [], modified_at: rec.modified_at, turn_key: rec.payload.turn_key ?? null, ordinal, extra },
  };
}

/** An imported thread's rows in the order their source gives now: by ordinal, then time. Only imported (archived) threads are renumbered. */
function resequence(db: Database.Database, thread: string): void {
  const ids = (db.prepare(`SELECT id FROM messages WHERE thread_id=? ORDER BY CAST(json_extract(metadata,'$.import.ordinal') AS INTEGER), created_at, id`).all(thread) as { id: string }[]).map((r) => r.id);
  const set = db.prepare('UPDATE messages SET sequence=? WHERE id=?');
  ids.forEach((id, i) => set.run(-1 - i, id)); // (two passes: the (thread, sequence) index is unique)
  ids.forEach((id, i) => set.run(i, id));
}

/** A row the source moved (rows inserted or reordered before it): its content is the same, only its place changes. */
function moveTo(db: Database.Database, id: string, ordinal: unknown): void {
  if (!Number.isInteger(ordinal)) return;
  const row = db.prepare('SELECT thread_id, metadata FROM messages WHERE id=?').get(id) as { thread_id: string; metadata: string } | undefined;
  if (!row || JSON.parse(row.metadata).import?.ordinal === ordinal) return;
  db.prepare(`UPDATE messages SET metadata=json_set(metadata,'$.import.ordinal',?) WHERE id=?`).run(ordinal, id);
  resequence(db, row.thread_id);
}

/** Take one batch back out: its new rows go, its revisions return to the content they replaced, its receipts go. */
export function undoBatch(db: Database.Database, batch: string): number {
  ensureSchema(db);
  const rows = db.prepare('SELECT rowid, * FROM memory_import WHERE batch=? ORDER BY rowid DESC').all(batch) as any[];
  db.transaction(() => {
    for (const r of rows) {
      const rec = JSON.parse(r.record) as Envelope;
      if (r.outcome === 'revision') {
        const before = db.prepare(`SELECT outcome, record FROM memory_import WHERE instance_label=? AND store_class=? AND stable_id=? AND outcome IN ('new','revision') AND rowid<? ORDER BY rowid DESC LIMIT 1`)
          .get(r.instance_label, r.store_class, r.stable_id, r.rowid) as { outcome: string; record: string };
        const was = JSON.parse(before.record) as Envelope;
        if (rec.payload.kind === 'thread') db.prepare('UPDATE threads SET name=? WHERE id=?').run(was.payload.title, r.local_id);
        else db.prepare(`UPDATE messages SET content=?, edited_at=?, metadata=?, original_content=CASE WHEN ?='new' THEN NULL ELSE original_content END WHERE id=?`)
          .run(was.payload.content, before.outcome === 'new' ? null : was.modified_at, JSON.stringify(importMetadata(was)), before.outcome, r.local_id);
      } else if (r.outcome === 'new') {
        if (rec.payload.kind === 'message') db.prepare('DELETE FROM messages WHERE id=?').run(r.local_id);
        else db.prepare('DELETE FROM threads WHERE id=? AND NOT EXISTS (SELECT 1 FROM messages WHERE thread_id=?)').run(r.local_id, r.local_id);
      }
    }
    db.prepare('DELETE FROM memory_import WHERE batch=?').run(batch);
  })();
  return rows.length;
}
