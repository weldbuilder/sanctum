import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { main } from './memory-cli.js';
import { HASH_ENCODING, contentHash } from './services/interchange.js';

const T = '2025-03-01T10:00:00.000Z';
const rec = (stable_id: string[], payload: object) => {
  const r: Record<string, unknown> = { instance_label: 'echo-a', store_class: 'thread_history', stable_id, created_at: T, modified_at: T, date_unknown: false,
    exporter_version: '1', export_run_id: 'r', author_kind: 'person', derivation: 'original', visibility: 'private', consent: 'owner', hash_encoding: HASH_ENCODING, payload };
  return { ...r, content_hash: contentHash(r) };
};

describe('npm run memory', () => {
  it('dry-runs by default, applies with --apply, undoes a batch, and refuses without a named database', () => {
    const dir = mkdtempSync(join(tmpdir(), 'memory-cli-'));
    const file = join(dir, 'records.jsonl'), db = join(dir, 'c.db');
    writeFileSync(file, [rec(['thread', 't1'], { kind: 'thread', thread_id: 't1', title: 'Sam' }), rec(['message', 'm1'], { kind: 'message', thread_id: 't1', ordinal: 0, role: 'person', content: 'hi' })].map((r) => JSON.stringify(r)).join('\n') + '\nnot json\n');
    expect(() => main(['import', file])).toThrow(/usage/);
    expect(JSON.parse(main(['import', file, '--db', db]))).toMatchObject({ applied: false, read: 3, counts: { new: 2, invalid: 1 } });
    const applied = JSON.parse(main(['import', file, '--db', db, '--apply']));
    expect(applied.counts.new).toBe(2);
    expect(JSON.parse(main(['import', file, '--db', db, '--apply'])).counts).toMatchObject({ new: 0, replay: 2 });
    expect(JSON.parse(main(['undo', applied.batch, '--db', db]))).toEqual({ batch: applied.batch, removed: 2 });
  });
});
