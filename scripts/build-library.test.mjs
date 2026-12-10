import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const built = readFileSync(fileURLToPath(new URL('../plugins/library/ui/index.html', import.meta.url)), 'utf8');

describe('the Library page', () => {
  it('is built from its sources: run `npm run build:library` when this fails', () => {
    const dir = mkdtempSync(join(tmpdir(), 'library-page-'));
    try {
      const out = join(dir, 'index.html');
      execFileSync(process.execPath, [fileURLToPath(new URL('./build-library.mjs', import.meta.url)), out]);
      expect(built === readFileSync(out, 'utf8')).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('defines every CSS variable it uses, and uses every one it defines (none comes from the host app)', () => {
    const used = new Set([...built.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]));
    const defined = new Set([...built.matchAll(/["']?(--[\w-]+)["']?\s*:/g)].map((m) => m[1]));
    expect([...used].filter((v) => !defined.has(v))).toEqual([]);
    expect([...defined].filter((v) => !used.has(v))).toEqual([]);
  });
});
