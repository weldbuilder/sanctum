// One phase of the upgrade and roll-back round trip (scripts/integration-env.mjs --roundtrip). Run with tsx from a checkout:
//   tsx scripts/upgrade-roundtrip.mts <checkout> old-create|new-open|old-after-rollback <dir>
// old-create makes a database with the OLD version; new-open opens a copy with the NEW version (and imports into it, when the version has
// the importer); old-after-rollback opens that copy with the OLD version again, reads everything and writes. Each phase also loads a config
// written with the newer keys. One JSON line per phase; it throws on anything the old version cannot read.
import { copyFileSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const [, , checkout, phase, dir] = process.argv;
const db = await import(join(checkout, 'packages/backend/src/services/db.ts'));
const cfg = await import(join(checkout, 'packages/backend/src/config.ts'));
const out: Record<string, unknown> = { phase };
const file = join(dir, `${phase}.db`);
if (phase === 'old-create') {
  db.initDb(file);
  db.createThread({ id: 'garden', name: 'Garden', type: 'named', createdAt: '2026-01-01T00:00:00.000Z' });
  db.createMessage({ id: 'm1', threadId: 'garden', role: 'user', content: 'plant tomatoes', createdAt: '2026-01-01T00:00:01.000Z' });
  db.createMessage({ id: 'm2', threadId: 'garden', role: 'companion', content: 'which kind?', createdAt: '2026-01-01T00:00:02.000Z' });
  db.setConfig('phone.app_settings', '{"theme":"pal-smoke"}');
  db.setConfig('identity.ratified', 'sha-abc');
  db.getDb().close();
} else if (phase === 'new-open') {
  copyFileSync(join(dir, 'old-create.db'), file);
  const h = db.initDb(file);
  out.messages = db.getMessages({ threadId: 'garden' }).map((m: any) => m.content);
  out.config = [db.getConfig('phone.app_settings'), db.getConfig('identity.ratified')];
  out.newTables = h.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('memory_ingest')").all().map((r: any) => r.name);
  const icPath = join(checkout, 'packages/backend/src/services/interchange.ts');
  if (existsSync(icPath)) {
  const ic = await import(icPath);
  const r: Record<string, unknown> = { instance_label: 'src', store_class: 'thread_history', created_at: '2025-01-01T00:00:00.000Z', modified_at: '2025-01-01T00:00:00.000Z', date_unknown: false, exporter_version: '1', export_run_id: 'r', author_kind: 'person', derivation: 'original', visibility: 'owner', consent: 'granted', hash_encoding: ic.HASH_ENCODING };
  const rec = (id: unknown[], payload: object) => { const x = { ...r, stable_id: id, payload }; return { ...x, content_hash: ic.contentHash(x) }; };
  out.import = ic.importRecords(h, [rec(['thread', 'old'], { kind: 'thread', thread_id: 'old', title: 'From before' }), rec(['message', 'old', '1'], { kind: 'message', thread_id: 'old', ordinal: 0, role: 'person', content: 'an old memory' })], { apply: true }).counts;
  }
  if (out.newTables && (out.newTables as string[]).length) h.prepare("INSERT INTO memory_ingest (source_id, payload, state, attempts, created_at, updated_at) VALUES ('s1', NULL, 'sent', 1, 'x', 'x')").run();
  h.close();
} else if (phase === 'old-after-rollback') {
  copyFileSync(join(dir, 'new-open.db'), file);
  db.initDb(file);
  const threads = db.getDb().prepare('SELECT id, name, archived_at IS NOT NULL AS archived FROM threads ORDER BY id').all();
  out.threads = threads;
  out.garden = db.getMessages({ threadId: 'garden' }).map((m: any) => m.content);
  const imported = (threads as any[]).find((t) => t.id !== 'garden');
  if (imported) out.imported = db.getMessages({ threadId: imported.id }).map((m: any) => [m.content, m.metadata?.historical ?? (typeof m.metadata === 'string' ? JSON.parse(m.metadata).historical : undefined)]);
  db.createMessage({ id: 'm3', threadId: 'garden', role: 'user', content: 'still writable', createdAt: '2026-02-01T00:00:00.000Z' });
  out.afterWrite = db.getMessages({ threadId: 'garden' }).length;
  db.getDb().close();
}
// The config a newer version wrote, read by this checkout's loader.
const yaml = join(dir, `${phase}.yaml`);
writeFileSync(yaml, `identity:\n  companion_name: Echo\n  user_name: Sam\nisolated: true\nskills:\n  library: true\nrevien:\n  ingest: false\n  isolated: true\nintegrations:\n  mind_cloud:\n    isolated: true\nserver:\n  db_path: ${file}\n`);
try { const c = cfg.loadConfig(yaml); out.configLoads = { name: c.identity.companion_name, db: c.server.db_path === file }; } catch (e) { out.configLoads = `REFUSED: ${(e as Error).message}`; }
console.log(JSON.stringify(out));
