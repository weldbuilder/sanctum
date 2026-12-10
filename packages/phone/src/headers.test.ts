// Every file in packages/phone/src is either carried from Aerie or written for Sanctum (carried.json lists which).
// NOTE on the name test below: a few of the barred words are ordinary English words as well as names (a bird, a valley, a grain). The test cannot tell which was meant, and it prints only the file
// and line of a hit. If you meant the ordinary word, reword the line (another word, or "valley" and so on); do not weaken the test. If it really is a person or a handle, remove it.
// A carried file keeps Aerie's first line exactly. One that differs from Aerie's copy says so on a second line ("Modified for Sanctum, 2026: ..."),
// and one that does not differ has no such line. A file written for Sanctum carries no Aerie line. Aerie's licence is in the package.
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkg = fileURLToPath(new URL('..', import.meta.url));
const srcDir = join(pkg, 'src');
const manifest = JSON.parse(readFileSync(join(pkg, 'carried.json'), 'utf8')) as { carried: Record<string, string>; sanctumOnly: string[] };
const AERIE = 'Copyright 2026 Aerie Systems. Licensed under the Apache License 2.0. Porting code from here? Keep this line, and credit Aerie in your NOTICE file for this and anything ported before.';
const MODIFIED = /^(?:\/\/|\/\*) Modified for Sanctum, 2026: \S+( \S+){1,4}\.?( \*\/)?$/;

function files(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...files(p)); else out.push(p);
  }
  return out;
}
const all = files(srcDir).map((p) => relative(srcDir, p).split(sep).join('/')).sort();
const firstLines = (rel: string): [string, string] => { const t = readFileSync(join(srcDir, rel), 'utf8').split('\n'); return [t[0] ?? '', t[1] ?? '']; };
const wrap = (rel: string) => (rel.endsWith('.css') ? `/* ${AERIE} */` : `// ${AERIE}`);

describe('headers of the carried Aerie files', () => {
  it('every file is listed, as carried or as written for Sanctum, and nothing listed is missing', () => {
    const listed = [...Object.keys(manifest.carried), ...manifest.sanctumOnly].sort();
    expect(all).toEqual(listed);
  });

  it('the package holds the Apache-2.0 text', () => {
    const text = readFileSync(join(pkg, 'LICENSE'), 'utf8');
    expect(text).toContain('Apache License');
    expect(text).toContain('Version 2.0, January 2004');
  });

  it('every carried file keeps Aerie\'s first line exactly', () => {
    const wrong = Object.keys(manifest.carried).filter((rel) => firstLines(rel)[0] !== wrap(rel));
    expect(wrong).toEqual([]);
  });

  it('a carried file that differs from Aerie\'s copy has the second line, and one that does not has none', () => {
    const missing: string[] = [];
    const extra: string[] = [];
    for (const [rel, original] of Object.entries(manifest.carried)) {
      const same = createHash('sha256').update(readFileSync(join(srcDir, rel))).digest('hex') === original;
      const second = firstLines(rel)[1];
      const says = /Modified for Sanctum, 2026:/.test(second);
      if (!same && !MODIFIED.test(second)) missing.push(rel);
      if (same && says) extra.push(rel);
    }
    expect(missing).toEqual([]);
    expect(extra).toEqual([]);
  });

  it('a file written for Sanctum carries no Aerie line', () => {
    const wrong = manifest.sanctumOnly.filter((rel) => firstLines(rel)[0].includes('Copyright 2026 Aerie'));
    expect(wrong).toEqual([]);
  });

  it('the modified-line wording is a few words after the colon', () => {
    expect(MODIFIED.test('// Modified for Sanctum, 2026: no voice or GIF.')).toBe(true);
    expect(MODIFIED.test('// Modified for Sanctum, 2026: smaller app registry.')).toBe(true);
    expect(MODIFIED.test('// Modified for Sanctum')).toBe(false);
  });

  it('no contributor of the upstream projects, and no handle of theirs, is named in the package, the credits or the docs this branch touches', () => {
    // Held as truncated hashes of the lowercase word, so this file names nobody. A word counts when it is a whole word, in any case, or one word of a camelCase or
    // dashed name (a barred word inside a longer ordinary word is not a hit). The licence texts of the fonts are exempt: a licence has to name its holder.
    // NOTICE keeps the credit to Resonant that was there before this branch, which names that project's two authors (three of the words above): those three are allowed in NOTICE only.
    const barred = new Set(['cb93b9e2a8713d62', 'e560f6cb8384862b', '25b93b7b3bb6c1ed', '051945a27551270c', 'b1e3c2ec1a80a8cc', '4000f2014d95492e', '6915771be1c5aa0c', '0a5d17d3b19f82f8', 'aae5be5f6474904b', '8192ccdff1a650ff', '8b49bda2606fd82b', '12f06bc93647b0ab', '1dccadfba3d385c9', 'd9452a128549a4e2', 'ad8a106fb2bb5099', 'f111830d7a658384']);
    const root = join(pkg, '..', '..');
    const publicFiles = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === 'licenses' ? [] : publicFiles(join(dir, e.name))) : /\.(webmanifest|json|html|txt|md|svg)$/.test(e.name) ? [join(dir, e.name)] : []));
    const targets = [
      ...all.map((r) => join(srcDir, r)), join(pkg, 'package.json'), join(pkg, 'index.html'), join(pkg, 'carried.json'), ...publicFiles(join(pkg, 'public')),
      ...['NOTICE', 'THIRD-PARTY.md', 'UPGRADE.md', 'README.md', 'docs/CONFIGURATION.md', 'docs/MULTI-TENANT.md'].map((f) => join(root, f)),
    ];
    // THIRD-PARTY.md keeps the copyright line of the MIT-licensed Spotify connector, as its licence requires: the one line equal to the Copyright line of the connector's LICENSE, and no other.
    const connectorCopyright = readFileSync(join(root, 'examples', 'spotify', 'connector', 'LICENSE'), 'utf8').split('\n').find((line) => line.startsWith('Copyright'));
    const licenceHolderLine = (file: string, line: string) => file.endsWith(`${sep}THIRD-PARTY.md`) && connectorCopyright !== undefined && line === connectorCopyright;
    const resonantAuthors = new Set(['6915771be1c5aa0c', '8192ccdff1a650ff', '0a5d17d3b19f82f8']);
    const hit: string[] = [];
    for (const file of targets) {
      readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
        if (licenceHolderLine(file, line)) return;
        let onThisLine = false;
        for (const word of line.match(/[A-Za-z]+/g) ?? []) {
          for (const part of new Set([word, ...word.split(/(?<=[a-z])(?=[A-Z])/)])) {
            const key = createHash('sha256').update(part.toLowerCase()).digest('hex').slice(0, 16);
            if (file.endsWith(`${sep}NOTICE`) && resonantAuthors.has(key)) continue;
            // The file and the line only: never the word, so this test names nobody even when it fails.
            if (barred.has(key) && !onThisLine) { onThisLine = true; hit.push(`${relative(root, file).split(sep).join('/')}:${i + 1}`); } // once per line
          }
        }
      });
    }
    expect(hit).toEqual([]);
  });

  it('shows nobody the name Aerie: it appears in licence and credit text and code names only', () => {
    const shown: string[] = [];
    for (const rel of all.filter((r) => /\.(tsx?|css)$/.test(r) && !/\.test\./.test(r))) {
      const text = readFileSync(join(srcDir, rel), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').split('\n')
        .filter((line) => !/^\s*\/\//.test(line) && !/console\.|^import |from '/.test(line)).join('\n');
      if (/\bAerie\b/.test(text)) shown.push(rel);
    }
    expect(shown).toEqual([]);
  });

  it('no demo companion of Aerie is drawn to the person: the sample companion is Echo', () => {
    const shown: string[] = [];
    for (const rel of all.filter((r) => /\.tsx?$/.test(r) && !/\.test\./.test(r))) {
      const text = readFileSync(join(srcDir, rel), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((line) => !/^\s*\/\//.test(line) && !/console\./.test(line)).join('\n');
      const hit = /["'`>][^"'`<\n]*\b(Cedar|Birch|Willow|Juniper|Ivy)\b|\b(cedar|birch|willow|juniper|ivy)["']/.exec(text);
      if (hit) shown.push(`${rel}: ${hit[0].trim().slice(0, 50)}`);
    }
    expect(shown).toEqual([]);
  });

  it('the fonts carry their licence texts', () => {
    const fonts = join(pkg, 'public', 'fonts');
    expect(existsSync(join(fonts, 'licenses'))).toBe(true);
    const lic = readdirSync(join(fonts, 'licenses'));
    for (const family of ['Geist', 'Lora', 'Caveat', 'RobotoSlab', 'SpecialElite']) expect(lic.some((n) => n.startsWith(family)), family).toBe(true);
  });
});
