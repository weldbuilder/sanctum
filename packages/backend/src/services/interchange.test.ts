// The interchange envelope and the thread-history store: identity, hashing, receipts, revisions, holds, dry run, undo.
import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openDb } from './db.js';
import { HASH_ENCODING, canonical, contentHash, importRecords, invalidReason, undoBatch } from './interchange.js';

const T0 = '2025-03-01T10:00:00.000Z';
function rec(stable_id: string | string[], payload: Record<string, unknown>, over: Record<string, unknown> = {}) {
  const r: Record<string, unknown> = {
    instance_label: 'echo-a', store_class: 'thread_history', stable_id, created_at: T0, modified_at: T0, date_unknown: false,
    exporter_version: '1', export_run_id: 'run-1', author_kind: 'person', derivation: 'original', visibility: 'private', consent: 'owner',
    hash_encoding: HASH_ENCODING, payload, ...over,
  };
  r.date_unknown = r.created_at === null || r.modified_at === null;
  r.content_hash = contentHash(r);
  return r;
}
const thread = (over = {}) => rec(['thread', 't1'], { kind: 'thread', thread_id: 't1', title: 'Garden plans', thread_type: 'named', lane: null }, over);
const msg = (id: string, ordinal: number, content: string, extra: Record<string, unknown> = {}, over = {}) =>
  rec(['message', id], { kind: 'message', thread_id: 't1', ordinal, role: 'person', content, ...extra }, over);
const count = (db: ReturnType<typeof openDb>, table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

describe('the envelope', () => {
  it('hashes a canonical encoding: key order is irrelevant, array order and absent-vs-null are not, run metadata is outside', () => {
    expect(canonical({ b: 1, a: [2, 1] })).toBe('{"a":[2,1],"b":1}');
    expect(canonical({ a: 1, b: undefined })).not.toBe(canonical({ a: 1, b: null }));
    const r = msg('m1', 0, 'hi');
    expect(contentHash({ ...r, export_run_id: 'run-2', exporter_version: '9' })).toBe(r.content_hash);
    expect(contentHash({ ...r, payload: { ...(r.payload as object), content: 'hi!' } })).not.toBe(r.content_hash);
  });
  it('refuses what it cannot trust', () => {
    expect(invalidReason(msg('m1', 0, 'hi'))).toBeNull();
    expect(invalidReason({ ...msg('m1', 0, 'hi'), content_hash: 'x' })).toBe('content_hash_mismatch');
    expect(invalidReason(msg('m1', 0, 'hi', {}, { created_at: '2025-03-01T10:00:00+01:00' }))).toBe('timestamp_not_utc');
    expect(invalidReason({ ...msg('m1', 0, 'hi'), date_unknown: true })).toBe('date_unknown_mismatch');
    expect(invalidReason(msg('m1', 0, 'hi', {}, { author_kind: 'robot' }))).toBe('bad_author_kind');
  });
});

describe('thread history', () => {
  it('imports historical rows with provenance, and a second pass creates zero new and zero revisions', () => {
    const db = openDb(':memory:');
    const all = [msg('m1', 0, 'hello'), thread(), msg('m2', 1, 'hi there', {}, { author_kind: 'companion' })];
    (all[2].payload as any).role = 'companion';
    all[2].content_hash = contentHash(all[2]);
    const first = importRecords(db, all, { apply: true, now: () => '2026-01-01T00:00:00.000Z' });
    expect(first.counts).toMatchObject({ new: 3, invalid: 0, held: 0 });
    const t = db.prepare('SELECT * FROM threads').get() as any;
    expect(t).toMatchObject({ name: 'Garden plans', created_at: T0, archived_at: T0 });
    const rows = db.prepare('SELECT * FROM messages ORDER BY sequence').all() as any[];
    expect(rows.map((r) => [r.role, r.content, r.created_at])).toEqual([['user', 'hello', T0], ['companion', 'hi there', T0]]);
    expect(JSON.parse(rows[0].metadata)).toMatchObject({ historical: true, import: { instance_label: 'echo-a', author_kind: 'person', visibility: 'private', consent: 'owner' } });

    const again = importRecords(db, all.map((r) => ({ ...r, export_run_id: 'run-2' })), { apply: true, now: () => '2027-01-01T00:00:00.000Z' });
    expect(again.counts).toMatchObject({ new: 0, revision: 0, replay: 3 });
    expect(count(db, 'messages')).toBe(2);
    // imported_at is the first successful import, kept on every later pass
    expect((db.prepare('SELECT DISTINCT imported_at AS t FROM memory_import').all() as any[]).map((r) => r.t)).toEqual(['2026-01-01T00:00:00.000Z']);
  });

  it('turn key: a retry stored under a fresh id adds zero; identical independent turns stay distinct', () => {
    const db = openDb(':memory:');
    const r = importRecords(db, [thread(), msg('m1', 0, 'ok', { turn_key: 'turn-1' }), msg('m1-retry', 1, 'ok', { turn_key: 'turn-1' }), msg('m2', 2, 'ok'), msg('m3', 3, 'ok')], { apply: true });
    expect(r.counts).toMatchObject({ new: 4, duplicate: 1 });
    expect((db.prepare('SELECT content FROM messages').all() as any[]).length).toBe(3);
  });

  it('a changed payload is a revision only when it is plainly newer; otherwise it is held or kept as history', () => {
    const db = openDb(':memory:');
    importRecords(db, [thread(), msg('m1', 0, 'first')], { apply: true });
    const T1 = '2025-03-02T10:00:00.000Z';
    expect(importRecords(db, [msg('m1', 0, 'second', {}, { modified_at: T1 })], { apply: true }).counts.revision).toBe(1);
    expect(db.prepare('SELECT content, original_content, edited_at FROM messages').get()).toEqual({ content: 'second', original_content: 'first', edited_at: T1 });
    expect(importRecords(db, [msg('m1', 0, 'older', {}, { modified_at: '2025-03-01T12:00:00.000Z' })], { apply: true }).counts.superseded).toBe(1);
    const same = importRecords(db, [msg('m1', 0, 'rival', {}, { modified_at: T1 })], { apply: true });
    expect(same.notes).toEqual([{ stable_id: '["message","m1"]', outcome: 'held', reason: 'revision_order_ambiguous' }]);
    expect((db.prepare('SELECT content FROM messages').get() as any).content).toBe('second');
  });

  it('held: unresolved permissions and unknown dates stay out of the thread, with no time made up', () => {
    const db = openDb(':memory:');
    const r = importRecords(db, [thread(), msg('m1', 0, 'a', {}, { consent: 'unknown' }), msg('m2', 1, 'b', {}, { visibility: null }), msg('m3', 2, 'c', {}, { created_at: null })], { apply: true });
    expect(r.counts).toMatchObject({ new: 1, held: 3 });
    expect(r.notes.map((n) => n.reason)).toEqual(['permission_unresolved', 'permission_unresolved', 'created_unknown']);
    expect(count(db, 'messages')).toBe(0);
    expect(JSON.stringify(r)).not.toContain('"a"'); // a report carries ids and reasons, never text
  });

  it('dry run: the same counts, and nothing written', () => {
    const db = openDb(':memory:');
    const all = [thread(), msg('m1', 0, 'hello'), { nonsense: true }];
    const dry = importRecords(db, all);
    expect(dry).toMatchObject({ applied: false, read: 3, counts: { new: 2, invalid: 1 } });
    expect([count(db, 'threads'), count(db, 'messages'), count(db, 'memory_import')]).toEqual([0, 0, 0]);
    expect(importRecords(db, all, { apply: true }).counts).toEqual(dry.counts);
  });

  it('undo takes exactly one batch back out, revisions included', () => {
    const db = openDb(':memory:');
    const a = importRecords(db, [thread(), msg('m1', 0, 'first')], { apply: true });
    const b = importRecords(db, [msg('m1', 0, 'second', {}, { modified_at: '2025-03-02T10:00:00.000Z' }), msg('m2', 1, 'more')], { apply: true });
    expect(undoBatch(db, b.batch)).toBe(2);
    expect(db.prepare('SELECT content, original_content, edited_at FROM messages').all()).toEqual([{ content: 'first', original_content: null, edited_at: null }]);
    undoBatch(db, a.batch);
    expect([count(db, 'threads'), count(db, 'messages'), count(db, 'memory_import')]).toEqual([0, 0, 0]);
  });

  it('two connections importing the same records into one database file add each record once', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'interchange-')), 'c.db');
    const one = openDb(file), two = openDb(file);
    const all = [thread(), msg('m1', 0, 'hello')];
    const [x, y] = [importRecords(one, all, { apply: true }), importRecords(two, all, { apply: true })];
    expect(x.counts.new + y.counts.new).toBe(2);
    expect(count(one, 'messages')).toBe(1);
  });
});
