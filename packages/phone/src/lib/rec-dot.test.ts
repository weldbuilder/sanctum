import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const css = readFileSync(fileURLToPath(new URL('../index.css', import.meta.url)), 'utf8');
/** The whole body of a block that starts at `head`, braces balanced (a keyframes block holds blocks of its own). */
function block(head: string): string {
  const at = css.indexOf(head);
  if (at < 0) return '';
  const open = css.indexOf('{', at);
  let depth = 0;
  for (let i = open; i < css.length; i++) { if (css[i] === '{') depth++; else if (css[i] === '}' && --depth === 0) return css.slice(open + 1, i); }
  return '';
}

describe('the recording dot keeps its contrast while it pulses', () => {
  it('pulses by size and never fades: no opacity anywhere in its keyframes or its rule', () => {
    const keyframes = block('@keyframes aerie-rec-pulse');
    expect(keyframes).toContain('0%, 100%');
    expect(keyframes).toContain('50%'); // the middle step is read too, not only the first
    expect(keyframes).toContain('scale(0.7)');
    expect(keyframes).not.toMatch(/opacity/);
    expect(block('.aerie-rec-dot')).not.toMatch(/opacity/);
  });
  it('is the text colour, and does not animate under reduced motion', () => {
    expect(block('.aerie-rec-dot')).toContain('background: currentColor');
    expect(/prefers-reduced-motion: reduce\)\s*\{\s*\.aerie-rec-dot\s*\{\s*animation:\s*none/.test(css)).toBe(true);
  });
});
