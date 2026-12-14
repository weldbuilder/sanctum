// npm run memory -- import <records.jsonl> --db <companion.db> [--apply]
// npm run memory -- undo <batch> --db <companion.db>
// The database is always named: an import never picks a live companion by itself. Without --apply it is a dry run.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openDb } from './services/db.js';
import { importRecords, undoBatch } from './services/interchange.js';

export function main(argv: string[]): string {
  const [cmd, target] = argv;
  const at = (p: string) => p && resolve(process.env.INIT_CWD ?? '.', p); // npm -w runs in the backend folder; paths are the caller's
  const db = at(argv[argv.indexOf('--db') + 1]);
  if (!target || !argv.includes('--db') || !db || (cmd !== 'import' && cmd !== 'undo')) throw new Error('usage: memory import <records.jsonl> --db <file> [--apply] | memory undo <batch> --db <file>');
  const conn = openDb(db);
  try {
    if (cmd === 'undo') return JSON.stringify({ batch: target, removed: undoBatch(conn, target) }, null, 2);
    const records = readFileSync(at(target), 'utf8').split('\n').filter((l) => l.trim()).map((l) => { try { return JSON.parse(l); } catch { return null; } });
    return JSON.stringify(importRecords(conn, records, { apply: argv.includes('--apply') }), null, 2);
  } finally { conn.close(); }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try { console.log(main(process.argv.slice(2))); } catch (e) { console.error((e as Error).message); process.exit(2); }
}
