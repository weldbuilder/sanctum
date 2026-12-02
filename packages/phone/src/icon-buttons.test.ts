// A button that is only a picture needs a name a screen reader can say. This reads the source of the shell and the components for <button>s whose
// opening tag has no aria-label, title or aria-labelledby and whose content is only icons.
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const src = fileURLToPath(new URL('.', import.meta.url));
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));
const tsx = [join(src, 'App.tsx'), ...files(join(src, 'components')), ...files(join(src, 'aerie'))].filter((f) => f.endsWith('.tsx') && !f.includes('.test.'));

/** The `<button ...>` opening tags (with their content) in a source text. */
function buttons(text: string): Array<{ open: string; body: string; at: number }> {
  const out: Array<{ open: string; body: string; at: number }> = [];
  let i = 0;
  while ((i = text.indexOf('<button', i)) !== -1) {
    let j = i + 7, depth = 0;
    for (; j < text.length; j++) {
      const c = text[j];
      if (c === '{') depth++; else if (c === '}') depth--;
      else if (c === '>' && depth === 0 && text[j - 1] !== '=') break;
    }
    const open = text.slice(i, j + 1);
    const end = open.endsWith('/>') ? j + 1 : text.indexOf('</button>', j);
    out.push({ open, body: open.endsWith('/>') ? '' : text.slice(j + 1, end), at: i });
    i = j;
  }
  return out;
}

const iconOnly = (body: string): boolean => {
  // Take away the tags themselves (and the icons, which are self-closing); anything left that is a word or an expression is text.
  const bare = body.replace(/<[A-Za-z][^>]*\/>/g, '').replace(/<\/?[A-Za-z][^>]*>/g, '');
  return !/[A-Za-z{]/.test(bare);
};

describe('icon-only buttons', () => {
  it('every one has an aria-label, a title or aria-labelledby', () => {
    const bad: string[] = [];
    for (const f of tsx) {
      const text = readFileSync(f, 'utf8');
      for (const b of buttons(text)) {
        if (/aria-label|aria-labelledby|\btitle=/.test(b.open)) continue;
        if (iconOnly(b.body)) bad.push(`${relative(src, f).split(sep).join('/')}:${text.slice(0, b.at).split('\n').length}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
