// The importer against synthetic exports in the interchange format (docs/MEMORY-PORTABILITY.md), end to end: JSONL files, the real CLI,
// a companion database file, and the app's own read path. Each case is one the interchange specification asks to be tested.
import { describe, it, expect, beforeEach } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { HASH_ENCODING, contentHash, importRecords } from './interchange.js';
import { main } from '../memory-cli.js';

/** A synthetic exporter: the source keeps immutable row ids, and every run writes the whole store again. */
class Exporter {
  run = 0;
  constructor(readonly instance = 'source-a') {}
  record(store: string, stable_id: unknown, payload: Record<string, unknown>, o: { created?: string | null; modified?: string | null; author?: string; derivation?: string; parents?: unknown[]; visibility?: string | null; consent?: string | null } = {}) {
    const created = o.created === undefined ? '2025-01-01T09:00:00.123Z' : o.created;
    const modified = o.modified === undefined ? created : o.modified;
    const r: Record<string, unknown> = {
      instance_label: this.instance, store_class: store, stable_id, created_at: created, modified_at: modified, date_unknown: created === null || modified === null,
      exporter_version: 'synthetic-1', export_run_id: `run-${this.run}`, author_kind: o.author ?? 'person', derivation: o.derivation ?? 'original',
      visibility: o.visibility === undefined ? 'owner' : o.visibility, consent: o.consent === undefined ? 'granted' : o.consent, parent_refs: o.parents ?? [],
      hash_encoding: HASH_ENCODING, payload,
    };
    return { ...r, content_hash: contentHash(r) };
  }
  thread(id: string, title: string, o = {}) { return this.record('thread_history', ['thread', id], { kind: 'thread', thread_id: id, title, thread_type: 'chat', lane: 'main' }, o); }
  row(thread: string, id: string, ordinal: number, role: string, content: string, extra: Record<string, unknown> = {}, o = {}) {
    return this.record('thread_history', ['message', thread, id], { kind: 'message', thread_id: thread, ordinal, role, content, runtime: 'legacy', provider: 'p1', attachments: [], ...extra }, o);
  }
  write(dir: string, records: unknown[]): string {
    this.run++;
    const file = join(dir, `export-${this.run}.jsonl`);
    writeFileSync(file, records.map((r) => JSON.stringify({ ...(r as object), export_run_id: `run-${this.run}` })).join('\n') + '\n');
    return file;
  }
}

let dir = '';
let db = '';
const cli = (...args: string[]) => JSON.parse(main(args));
const rows = () => {
  const c = openDb(db);
  try { return c.prepare('SELECT m.content, m.role, m.created_at, m.edited_at, m.metadata, t.archived_at FROM messages m JOIN threads t ON t.id = m.thread_id ORDER BY m.thread_id, m.sequence').all() as any[]; } finally { c.close(); }
};
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'interchange-it-')); db = join(dir, 'companion.db'); });

describe('importing synthetic exports', () => {
  it('rows reordered, inserted and edited between exports keep their identity; order follows the source', () => {
    const x = new Exporter();
    const first = [x.thread('t1', 'Garden'), x.row('t1', 'r1', 0, 'person', 'plant tomatoes'), x.row('t1', 'r2', 1, 'companion', 'which kind?'), x.row('t1', 'r3', 2, 'person', 'cherry')];
    expect(cli('import', x.write(dir, first), '--db', db, '--apply').counts).toMatchObject({ new: 4 });
    const second = [x.thread('t1', 'Garden'), x.row('t1', 'r1', 0, 'person', 'plant tomatoes'), x.row('t1', 'r9', 1, 'person', 'and basil'),
      x.row('t1', 'r2', 2, 'companion', 'which kind?'), x.row('t1', 'r3', 3, 'person', 'cherry, the small ones', {}, { modified: '2025-01-02T10:00:00.000Z' })];
    const again = cli('import', x.write(dir, second), '--db', db, '--apply');
    expect(again.counts).toMatchObject({ new: 1, revision: 1, replay: 3, held: 0, collision: 0 });
    expect(rows().map((r) => r.content)).toEqual(['plant tomatoes', 'and basil', 'which kind?', 'cherry, the small ones']);
    expect(rows()[3]).toMatchObject({ edited_at: '2025-01-02T10:00:00.000Z' });
  });

  it('times: precision kept, a missing modification time kept missing, two missing times held, never the import\'s clock', () => {
    const x = new Exporter();
    const file = x.write(dir, [x.thread('t1', 'Times'),
      x.row('t1', 'a', 0, 'person', 'both known', {}, { created: '2024-05-05T05:05:05.123456Z', modified: '2024-06-06T06:06:06.000Z' }),
      x.row('t1', 'b', 1, 'person', 'no modification time', {}, { created: '2024-05-05T05:05:06.000Z', modified: null }),
      x.row('t1', 'c', 2, 'person', 'no times', {}, { created: null, modified: null })]);
    const r = cli('import', file, '--db', db, '--apply');
    expect(r.counts).toMatchObject({ new: 3, held: 1 });
    expect(r.notes).toEqual([{ stable_id: '["message","t1","c"]', outcome: 'held', reason: 'created_unknown' }]);
    const [a, b] = rows();
    expect([a.created_at, JSON.parse(a.metadata).import.modified_at]).toEqual(['2024-05-05T05:05:05.123456Z', '2024-06-06T06:06:06.000Z']);
    expect([b.created_at, JSON.parse(b.metadata).import.modified_at]).toEqual(['2024-05-05T05:05:06.000Z', null]);
    const c = openDb(db);
    const firsts = (c.prepare('SELECT DISTINCT imported_at FROM memory_import').all() as { imported_at: string }[]).map((x) => x.imported_at);
    c.close();
    expect(firsts.every((t) => t > '2026')).toBe(true); // imported_at is the destination's own field, apart from the record's times
  });

  it('a system summary of a person\'s turn keeps its own author, its classification and its link; new lineage is no new memory', () => {
    const x = new Exporter();
    const turn = x.row('t1', 'r1', 0, 'person', 'a long story about the harbour');
    const summary = (parents: unknown[], modified?: string) => x.row('t1', 's1', 1, 'system', 'Summary: the harbour story', { summary_segment: [0, 0] }, { author: 'system', derivation: 'summarized', parents, modified });
    cli('import', x.write(dir, [x.thread('t1', 'Harbour'), turn, summary([['message', 't1', 'r1']])]), '--db', db, '--apply');
    const later = cli('import', x.write(dir, [x.thread('t1', 'Harbour'), turn, summary([['message', 't1', 'r1'], ['entry', 'j7']], '2025-02-01T00:00:00.000Z')]), '--db', db, '--apply');
    expect(later.counts).toMatchObject({ new: 0, revision: 1 });
    const [orig, sum] = rows();
    expect(JSON.parse(orig.metadata).import).toMatchObject({ author_kind: 'person', derivation: 'original' });
    expect(JSON.parse(sum.metadata).import).toMatchObject({ author_kind: 'system', derivation: 'summarized', parent_refs: [['message', 't1', 'r1'], ['entry', 'j7']], extra: { summary_segment: [0, 0] } });
    expect(sum.role).toBe('system');
  });

  it('a retry under a fresh id adds nothing (the attempt is kept as an alias); two identical turns authored apart stay two', () => {
    const x = new Exporter();
    const file = x.write(dir, [x.thread('t1', 'Retries'),
      x.row('t1', 'attempt-1', 0, 'person', 'good morning', { turn_key: 'turn-17' }), x.row('t1', 'attempt-2', 1, 'person', 'good morning', { turn_key: 'turn-17' }),
      x.row('t1', 'd1', 2, 'person', 'thanks'), x.row('t1', 'd2', 3, 'person', 'thanks')]);
    expect(cli('import', file, '--db', db, '--apply').counts).toMatchObject({ new: 4, duplicate: 1 });
    expect(rows().map((r) => r.content)).toEqual(['good morning', 'thanks', 'thanks']);
    const c = openDb(db);
    const alias = c.prepare(`SELECT outcome, local_id FROM memory_import WHERE stable_id = '["message","t1","attempt-2"]'`).get() as { outcome: string; local_id: string };
    const kept = c.prepare(`SELECT local_id FROM memory_import WHERE stable_id = '["message","t1","attempt-1"]'`).get() as { local_id: string };
    c.close();
    expect(alias).toEqual({ outcome: 'duplicate', local_id: kept.local_id });
  });

  it('access: unresolved permissions are held outside the thread; the source restrictions travel with each row', () => {
    const x = new Exporter();
    const r = cli('import', x.write(dir, [x.thread('t1', 'Access'), x.row('t1', 'p', 0, 'person', 'private note', {}, { visibility: 'owner-only', consent: 'granted' }),
      x.row('t1', 'q', 1, 'person', 'who may see this?', {}, { consent: null }), x.record('entry_journal', ['entry', 'j1'], { heading: 'Day one', body: 'text' })]), '--db', db, '--apply');
    expect(r.counts).toMatchObject({ new: 2, held: 2 });
    expect(r.notes.map((n: { reason: string }) => n.reason).sort()).toEqual(['permission_unresolved', 'unsupported_store_class']);
    expect(JSON.stringify(r)).not.toContain('who may see');
    expect(rows().map((x) => [x.content, JSON.parse(x.metadata).import.visibility, JSON.parse(x.metadata).historical, !!x.archived_at])).toEqual([['private note', 'owner-only', true, true]]);
  });

  it('on a fixed snapshot: dry run = import, replay creates nothing, the export file is never written', () => {
    const x = new Exporter();
    const file = x.write(dir, [x.thread('t1', 'Snap'), ...Array.from({ length: 40 }, (_, i) => x.row('t1', `r${i}`, i, i % 2 ? 'companion' : 'person', `line ${i}`)), { broken: true }]);
    const before = createHash('sha256').update(readFileSync(file)).digest('hex');
    const dry = cli('import', file, '--db', db);
    const real = cli('import', file, '--db', db, '--apply');
    const replay = cli('import', file, '--db', db, '--apply');
    expect(dry.counts).toEqual(real.counts);
    expect(real.counts).toMatchObject({ new: 41, invalid: 1 });
    expect(replay.counts).toMatchObject({ new: 0, revision: 0, replay: 41, invalid: 1 });
    expect(rows()).toHaveLength(40);
    expect(createHash('sha256').update(readFileSync(file)).digest('hex')).toBe(before);
  });

  it('interrupted part-way, nothing is kept; the retry imports everything once', () => {
    const x = new Exporter();
    const records = [x.thread('t1', 'Cut'), x.row('t1', 'a', 0, 'person', 'one'), x.row('t1', 'b', 1, 'person', 'two')];
    let calls = 0;
    const c = openDb(db);
    expect(() => importRecords(c, records, { apply: true, now: () => { if (++calls === 2) throw new Error('power cut'); return '2026-12-14T00:00:00.000Z'; } })).toThrow('power cut');
    expect((c.prepare('SELECT COUNT(*) AS n FROM memory_import').get() as { n: number }).n).toBe(0);
    c.close();
    expect(cli('import', x.write(dir, records), '--db', db, '--apply').counts).toMatchObject({ new: 3 });
  });

  it('two deliveries at once, from two processes, import each record once', async () => {
    const x = new Exporter();
    const file = x.write(dir, [x.thread('t1', 'Race'), ...Array.from({ length: 200 }, (_, i) => x.row('t1', `r${i}`, i, 'person', `row ${i}`))]);
    openDb(db).close(); // deliveries go into a companion database the app already made (two processes CREATING one file race in its migrations)
    const backend = fileURLToPath(new URL('../..', import.meta.url));
    const run = () => new Promise<any>((ok, fail) => {
      const p = spawn(process.execPath, ['--import', 'tsx', 'src/memory-cli.ts', 'import', file, '--db', db, '--apply'], { cwd: backend });
      let out = '';
      p.stdout.on('data', (d) => { out += d; });
      let err = '';
      p.stderr.on('data', (d) => { err += d; });
      p.on('exit', (code) => (code === 0 ? ok(JSON.parse(out)) : fail(new Error(`exit ${code}: ${err}`))));
    });
    const [a, b] = await Promise.all([run(), run()]);
    expect(a.counts.new + b.counts.new).toBe(201);
    expect(a.counts.replay + b.counts.replay).toBe(201);
    expect(rows()).toHaveLength(200);
  }, 60_000);
});
