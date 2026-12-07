import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// These read source text because the test environment cannot mount components or apply CSS; the browser run covers
// the rest. They catch the edits that would quietly turn the reserve off with every other test green.
const src = fileURLToPath(new URL('..', import.meta.url)); // a URL's pathname is not a path on Windows
const files = (dir: string): string[] => readdirSync(dir).flatMap(n => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? files(p) : /\.(tsx?|css)$/.test(n) ? [p] : [];
});
const bottomPaddings = (body: string) => body.replace(/\/\*[\s\S]*?\*\//g, '').split(';').map(d => d.trim())
  .filter(d => /^padding(-bottom)?\s*:/.test(d));

describe('the notice reserve wiring', () => {
  it('each .message-list rule that pads it does so once, adding the reserve last', () => {
    const rules = files(src).flatMap(f => [...readFileSync(f, 'utf8').matchAll(/(?:^|[\s,}])\.message-list\s*\{([^}]*)\}/g)]
      .map(m => ({ f, decls: bottomPaddings(m[1]) }))).filter(r => r.decls.length);
    expect(rules.map(r => /[\\/]components[\\/]MessageList\.tsx$/.test(r.f))).toEqual([true, true]);
    for (const r of rules) {
      expect(r.decls).toHaveLength(1); // a second one in the same rule would win
      expect(r.decls[0]).toMatch(/\+ var\(--notice-reserve, 0px\)\)$/);
    }
  });

  it('the composer hands its own element to the watcher once, on mount', () => {
    const c = readFileSync(new URL('./Composer.tsx', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    expect(c).toMatch(/<div\s+ref=\{composerRef\}\s+className=\{`composer/);
    expect(c).toContain('useEffect(() => (composerRef.current ? watchNoticeReserve(composerRef.current) : undefined), []);');
  });

  it('caps the upload error at two lines on its padless span, so the reserve (and the slide when it goes) stays small', () => {
    const c = readFileSync(new URL('./Composer.tsx', import.meta.url), 'utf8');
    const rule = /\.upload-error > span \{([^}]*)\}/.exec(c)?.[1] ?? '';
    expect(rule).toContain('display: -webkit-box;');
    expect(rule).toContain('-webkit-line-clamp: 2;');
    expect(rule).toMatch(/overflow: hidden;[^\n]*\n\s*overflow: visible clip;/); // clip second: Safari 15 drops it, keeps hidden
    expect(c).toContain('<span>{uploadError}</span>');
  });
});
