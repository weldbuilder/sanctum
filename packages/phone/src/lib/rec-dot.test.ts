import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const css = readFileSync(fileURLToPath(new URL('../index.css', import.meta.url)), 'utf8');
const rule = (name: string) => new RegExp(`${name}\\s*\\{([^}]*(?:\\{[^}]*\\}[^}]*)*)\\}`).exec(css)?.[1] ?? '';

describe('the recording dot keeps its contrast while it pulses', () => {
  it('pulses by size and never fades: no opacity anywhere in its keyframes or its rule', () => {
    const keyframes = rule('@keyframes aerie-rec-pulse');
    expect(keyframes).toContain('transform');
    expect(keyframes).not.toMatch(/opacity/);
    expect(/\.aerie-rec-dot\s*\{[^}]*\}/.exec(css)?.[0] ?? '').not.toMatch(/opacity/);
  });
  it('is the text colour, and does not animate under reduced motion', () => {
    expect(/\.aerie-rec-dot\s*\{[^}]*\}/.exec(css)?.[0]).toContain('background: currentColor');
    expect(/prefers-reduced-motion: reduce\)\s*\{\s*\.aerie-rec-dot\s*\{\s*animation:\s*none/.test(css)).toBe(true);
  });
});
