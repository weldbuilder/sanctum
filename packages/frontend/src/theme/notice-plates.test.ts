import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { NOTICE_PLATE } from './materials';
import { MATERIAL_IDS } from './types';
import { buildSkinsCss } from './skins-css';

const css = buildSkinsCss();
const MEMBERS = ['smoked-copper', 'midnight-ink', 'botanical-linen', 'indigo-silk', 'mounted-paper'];
const noticeRules = (id: string) => css.split('\n').filter(l => l.startsWith(`:root[data-material="${id}"]`) && l.includes('.upload-error'));

describe('the composer notice strip wears the chat bar (NOTICE_PLATE)', () => {
  it('pins which skins are in the set: Ember, Moonlit Cloister, Rain Greenhouse, Celestial and the Oxblood Library', () => {
    expect([...NOTICE_PLATE].sort()).toEqual([...MEMBERS].sort());
  });

  it('keeps Crimson Velvet (main\'s look) and Hedgewitch (its own stylesheet) out of the set', () => {
    expect(NOTICE_PLATE.has('black-damask')).toBe(false);
    expect(NOTICE_PLATE.has('hedgewitch')).toBe(false);
  });

  it('the generated CSS has a notice rule for each member (flat colour, and the bar\'s texture with decorations on) and none for the others', () => {
    for (const id of MATERIAL_IDS) {
      const rules = noticeRules(id);
      if (NOTICE_PLATE.has(id)) {
        expect(rules, id).toHaveLength(2);
        expect(rules.some(r => r.includes('border-color:') && r.includes('color: var(--status-error-text)')), id).toBe(true);
        expect(rules.some(r => r.includes('[data-surface-decor="on"]') && r.includes('background-image:')), id).toBe(true);
      } else {
        expect(rules, id).toEqual([]);
      }
    }
  });

  it('Hedgewitch\'s notice rule is the approved one in theme-hedgewitch.css', () => {
    const hw = readFileSync(new URL('../theme-hedgewitch.css', import.meta.url), 'utf8');
    expect(hw).toContain(':root:not([data-material]) .upload-error,\n:root[data-material="hedgewitch"] .upload-error {\n  background: var(--composer-bg);\n  color: var(--status-error-text);\n  border-color: var(--amber);\n}');
  });
});
