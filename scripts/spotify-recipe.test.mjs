import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// examples/spotify/connector is a third-party MIT connector carried as it came, bar the files listed as changed (carried.json).
// The connector's own tests (connector/test) run under the root vitest as they are.
const recipe = fileURLToPath(new URL('../examples/spotify/', import.meta.url));
const manifest = JSON.parse(readFileSync(join(recipe, 'carried.json'), 'utf8'));
const sha = (rel) => createHash('sha256').update(readFileSync(join(recipe, 'connector', rel))).digest('hex');
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
const present = walk(join(recipe, 'connector')).map((p) => relative(join(recipe, 'connector'), p).split(sep).join('/')).sort();

describe('the carried Spotify connector', () => {
  it('every file is listed once, and nothing listed is missing', () => {
    expect(present).toEqual([...Object.keys(manifest.carried), ...Object.keys(manifest.changed), ...manifest.written].sort());
  });

  it('carried files are byte-identical to the original', () => {
    expect(Object.entries(manifest.carried).filter(([rel, hash]) => sha(rel) !== hash).map(([rel]) => rel)).toEqual([]);
  });

  it('a changed file differs from the original and says so on its first line', () => {
    for (const [rel, hash] of Object.entries(manifest.changed)) {
      expect(sha(rel), rel).not.toBe(hash);
      expect(readFileSync(join(recipe, 'connector', rel), 'utf8').split('\n')[0], rel).toMatch(/^\/\/ Modified for Sanctum, 2026: \S+( \S+){3,}\.$/);
    }
  });

  it('the hosted mode is not shipped', () => {
    expect(present.filter((rel) => /remote|docker|railway|render/i.test(rel))).toEqual([]);
  });
});
