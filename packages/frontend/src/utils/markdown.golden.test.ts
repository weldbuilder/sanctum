import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { MARKDOWN_CASES } from './markdownCases';

// The repo has no jsdom, and DOMPurify has no `sanitize` without a DOM, so the sanitiser is replaced by an identity
// function. This test therefore pins what `marked` (with the app's options) produces for ordinary messages, and that
// renderMarkdown still hands that string on. It does not cover DOMPurify's own filtering.
vi.mock('dompurify', () => ({ default: { sanitize: (html: string) => html } }));

import { renderMarkdown } from './markdown';

const GOLDEN = fileURLToPath(new URL('./markdown.golden.json', import.meta.url));
const hash = (s: string) => createHash('sha256').update(s).digest('hex');

describe('ordinary markdown renders exactly as it did before the nesting guard', () => {
  it('has at least 58 varied inputs', () => {
    expect(Object.keys(MARKDOWN_CASES).length).toBeGreaterThanOrEqual(58);
  });

  const current = Object.fromEntries(Object.entries(MARKDOWN_CASES).map(([k, v]) => [k, hash(renderMarkdown(v))]));

  // Run once with GOLDEN_WRITE=1 on the unchanged renderer to (re)create the file.
  if (process.env.GOLDEN_WRITE === '1') {
    writeFileSync(GOLDEN, JSON.stringify(current, null, 2) + '\n');
  }
  const golden = JSON.parse(readFileSync(GOLDEN, 'utf8')) as Record<string, string>;

  it('covers every input and no stale entries', () => {
    expect(Object.keys(golden).sort()).toEqual(Object.keys(MARKDOWN_CASES).sort());
  });

  for (const name of Object.keys(MARKDOWN_CASES)) {
    it(`output hash matches golden: ${name}`, () => {
      expect(current[name]).toBe(golden[name]);
    });
  }
});
