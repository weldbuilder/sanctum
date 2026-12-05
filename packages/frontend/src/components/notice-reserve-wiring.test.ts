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

/** The declarations in a rule body that set the bottom padding, in order. */
const bottomPadding = (body: string) => body.replace(/\/\*[\s\S]*?\*\//g, '').split(';').map(d => d.trim()).filter(d => /^padding(-bottom|-block|-block-end)?\s*:/.test(d));

describe('the message list reserves the notice', () => {
  it('each bottom padding of the list is set once, with the variable the composer publishes, and nothing else sets the list\'s padding', () => {
    const rules = listRules().filter(r => /padding/.test(r.body));
    expect(rules).toHaveLength(2);
    for (const r of rules) {
      expect(r.file.endsWith('/components/MessageList.tsx')).toBe(true);
      const decls = bottomPadding(r.body);
      expect(decls, 'one padding declaration per rule: a later one in the same rule would win').toHaveLength(1);
      expect(decls[0]).toMatch(new RegExp(`calc\\([^;]*var\\(${NOTICE_RESERVE_VAR}, 0px\\)\\)$`));
      expect(decls[0]).not.toMatch(/!important/);
    }
    expect(rules[0].body).toContain('calc(5.5rem + var(--notice-reserve, 0px))');
    expect(rules[1].body).toContain('calc(6rem + env(safe-area-inset-bottom, 0px) + var(--notice-reserve, 0px))');
  });
  it('a later padding override in the same rule is caught (the check itself)', () => {
    expect(bottomPadding('padding: 1rem calc(5.5rem + var(--notice-reserve, 0px)); padding-bottom: 5.5rem')).toHaveLength(2);
    expect(bottomPadding('padding: 1rem 1rem calc(5.5rem + var(--notice-reserve, 0px)); min-height: 100%')).toHaveLength(1);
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
    // sending releases any held padding first, as it always took the reader to the bottom
    // every way of sending (a message, a steer, a slash command) goes through releaseThen
    expect(c).toMatch(/releaseThen\(composerRef\.current, \(\) => onSend\(content/);
    expect(c).toMatch(/releaseThen\(composerRef\.current, \(\) => send\(\{ type: 'command'/);
    expect((c.match(/onSend\(/g) ?? []).length - (c.match(/onSend: /g) ?? []).length).toBeLessThanOrEqual(2);
    expect(c).toMatch(/useEffect\(\(\) => \{ if \(composerRef\.current\) holdEndsWithThread\(composerRef\.current\); \}, \[activeThreadId\]\)/);
    expect(c).toMatch(/useEffect\(\(\) => \(composerRef\.current \? watchNoticeReserve\(composerRef\.current\) : undefined\), \[\]\)/);
  });
});
