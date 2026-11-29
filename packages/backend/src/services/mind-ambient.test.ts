// The Mind is deliberate, Revien is ambient: no lane asks the Mind to search or surface for a message.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(here, rel), 'utf-8');

describe('no per-message Mind recall on any lane', () => {
  it.each(['hooks.ts', 'agent.ts', 'mind-client.ts', 'providers/codex.ts', 'providers/dsh.ts', 'providers/openai-compat-harness.ts', 'revien.ts'])('%s never names mind_search, mind_surface or the old recall block', (file) => {
    const src = read(file);
    expect(src).not.toMatch(/mind_search|mind_surface|mindRecallBlock|Associative memory/);
  });
  it('the wake still calls mind_orient, and so does the state line', () => {
    const src = read('mind-client.ts');
    expect(src.match(/'mind_orient'/g)?.length).toBe(2);
  });
});
