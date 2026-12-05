import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { NOTICE_RESERVE_VAR } from '../lib/noticeReserve';

// The pieces live in different files; these hold the contract between them. (The environment has no DOM, so the
// composer itself cannot be mounted here; the real-browser run covers that.)
const src = new URL('..', import.meta.url).pathname;
const read = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8');
function files(dir: string): string[] {
  return readdirSync(dir).flatMap(n => { const p = join(dir, n); return statSync(p).isDirectory() ? files(p) : /\.(tsx|ts|css)$/.test(n) && !/\.test\./.test(n) ? [p] : []; });
}
/** Every `.message-list { ... }` rule body (the list, not -container or -row), with its file. */
function listRules(): { file: string; body: string }[] {
  const out: { file: string; body: string }[] = [];
  for (const f of files(src)) {
    const t = readFileSync(f, 'utf8');
    for (const m of t.matchAll(/(^|[\s,}])\.message-list\s*\{([^}]*)\}/g)) out.push({ file: f, body: m[2] });
  }
  return out;
}

describe('the message list reserves the notice', () => {
  it('both bottom paddings of the list use the variable the composer publishes, and nothing else sets the list\'s padding', () => {
    const withPadding = listRules().filter(r => /padding/.test(r.body));
    expect(withPadding).toHaveLength(2);
    for (const r of withPadding) {
      expect(r.file.endsWith('/components/MessageList.tsx')).toBe(true);
      expect(r.body).toMatch(new RegExp(`padding:[^;]*calc\\([^;]*var\\(${NOTICE_RESERVE_VAR}, 0px\\)\\)`));
    }
    // the base values are untouched (no notice: the same padding as before)
    expect(withPadding[0].body).toContain('calc(5.5rem + var(--notice-reserve, 0px))');
    expect(withPadding[1].body).toContain('calc(6rem + env(safe-area-inset-bottom, 0px) + var(--notice-reserve, 0px))');
  });
  it('no rule anywhere sets padding on the list container', () => {
    for (const f of files(src)) {
      const t = readFileSync(f, 'utf8');
      for (const m of t.matchAll(/\.message-list-container\b[^{}]*\{([^}]*)\}/g)) {
        expect(m[1], `${f}: ${m[0].slice(0, 60)}`).not.toMatch(/padding-bottom|padding:/ );
      }
    }
  });
  it('the composer is the measured element and is handed to the watcher', () => {
    const c = read('./Composer.tsx');
    expect(c).toMatch(/<div\s+ref=\{composerRef\}\s+className=\{`composer/);
    expect(c).toContain('watchNoticeReserve(composerRef.current)');
    expect(c).toMatch(/useEffect\(\(\) => \(composerRef\.current \? watchNoticeReserve\(composerRef\.current\) : undefined\), \[\]\)/);
  });
});
