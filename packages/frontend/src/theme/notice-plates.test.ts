import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { MATERIALS, NOTICE_PLATE, hedgewitchTexturedPairs, texturedPairs } from './materials';
import { contrastRatio } from './contrast';
import { MATERIAL_IDS } from './types';
import { buildSkinsCss } from './skins-css';

const css = buildSkinsCss();
const lines = css.split('\n');
const noticeRules = (id: string) => lines.filter(l => l.startsWith(`:root[data-material="${id}"]`) && l.includes('.upload-error'));

/** Each skin by name, with the exact surface, ink, edge and corner its composer notice wears. Written out in full (not derived from the generator) so a change to any of them turns this red. */
const EXPECTED: Record<string, { surface: string; kind: 'composer' | 'chrome'; flatInk: string; texturedInkSuffix: string; edge: string; radius: number }> = {
  // Ember: the black leather of its chat bar (--composer-bg and its own leather), the skin's error ink, the copper edge, 8px like the bar.
  'smoked-copper': { surface: '--composer-bg', kind: 'composer', flatInk: 'var(--status-error-text)', texturedInkSuffix: '', edge: 'var(--skin-trim)', radius: 8 },
  // Moonlit Cloister, Rain Greenhouse, Celestial: the chrome (the bar's navy) and its texture, squared like their chips.
  'midnight-ink': { surface: '--surface-chrome', kind: 'chrome', flatInk: 'var(--status-error-text)', texturedInkSuffix: '', edge: 'var(--skin-trim)', radius: 4 },
  'botanical-linen': { surface: '--surface-chrome', kind: 'chrome', flatInk: 'var(--status-error-text)', texturedInkSuffix: '', edge: 'var(--skin-trim)', radius: 4 },
  'indigo-silk': { surface: '--surface-chrome', kind: 'chrome', flatInk: 'var(--status-error-text)', texturedInkSuffix: '', edge: 'var(--skin-trim)', radius: 4 },
  // Oxblood Library: the wood with the chrome's error ink while the bar is wood; the parchment bar's own paper red in Extra readable; the tan edge.
  'mounted-paper': { surface: '--surface-chrome', kind: 'chrome', flatInk: 'var(--status-error-text)', texturedInkSuffix: ' color: var(--status-error-chrome);', edge: 'var(--skin-trim)', radius: 5 },
};

describe('the composer notice strip wears the chat bar (NOTICE_PLATE)', () => {
  it('is exactly Ember, Moonlit Cloister, Rain Greenhouse, Celestial and the Oxblood Library, by name', () => {
    expect([...NOTICE_PLATE].sort()).toEqual(['botanical-linen', 'indigo-silk', 'midnight-ink', 'mounted-paper', 'smoked-copper']);
  });

  it('keeps Crimson Velvet (main\'s look) and Hedgewitch (its own stylesheet) out of the set', () => {
    expect(NOTICE_PLATE.has('black-damask')).toBe(false);
    expect(NOTICE_PLATE.has('hedgewitch')).toBe(false);
  });

  for (const [id, e] of Object.entries(EXPECTED)) {
    it(`${id}: exactly two notice rules, with the bar's surface, ink, edge and corner`, () => {
      const veilVar = e.kind === 'composer' ? '--skin-veil-composer' : '--skin-veil-chrome';
      const flat = `:root[data-material="${id}"] .upload-error { background-color: var(--composer-bg); color: ${e.flatInk}; border-color: ${e.edge}; border-radius: ${e.radius}px; }`;
      const blend = e.kind === 'chrome' ? ' background-blend-mode: normal, var(--skin-tex-chrome-blend, normal);' : '';
      const textured = `:root[data-material="${id}"][data-surface-decor="on"]:not([data-readability="extra"]) .upload-error { background-color: var(${e.surface}); background-image: linear-gradient(color-mix(in srgb, var(${e.surface}) var(${veilVar}), transparent), color-mix(in srgb, var(${e.surface}) var(${veilVar}), transparent)), var(--skin-tex-${e.kind}); background-size: auto, var(--skin-tex-${e.kind}-size); background-repeat: no-repeat, repeat;${blend}${e.texturedInkSuffix} }`;
      // the flat rule has no decoration or readability condition: it is what the strip wears in Extra readable and with decorations off, where the bar is the flat composer colour
      expect(noticeRules(id)).toEqual([flat, textured]);
    });
  }

  it('no other skin has a notice rule in the generated CSS (Crimson Velvet keeps main\'s box)', () => {
    for (const id of MATERIAL_IDS) if (!(id in EXPECTED)) expect(noticeRules(id), id).toEqual([]);
    expect(lines.filter(l => l.includes('.upload-error')).length).toBe(Object.keys(EXPECTED).length * 2);
  });

  it('Hedgewitch\'s notice rule is the approved one in theme-hedgewitch.css', () => {
    const hw = readFileSync(new URL('../theme-hedgewitch.css', import.meta.url), 'utf8');
    expect(hw).toContain(':root:not([data-material]) .upload-error,\n:root[data-material="hedgewitch"] .upload-error {\n  background: var(--composer-bg);\n  color: var(--status-error-text);\n  border-color: var(--amber);\n}');
  });

  it('holds the notice\'s error ink to 4.5:1 (plus the texture margin) on the worst texture of the bar and, in Extra readable, on the flat bar', () => {
    for (const id of Object.keys(EXPECTED)) {
      const m = MATERIALS[id as keyof typeof MATERIALS], pairs = texturedPairs(m).filter(p => p.id.startsWith('notice error ink'));
      expect(pairs.filter(p => p.id.includes('worst texture')).length, `${id} textured`).toBeGreaterThanOrEqual(1);
      const extra = pairs.filter(p => p.id.includes('Extra readable'));
      expect(extra, `${id} Extra readable`).toHaveLength(1);
      expect(extra[0].bg, id).toBe(m.roles!.composer); // the bar's flat colour in Extra readable (the Library's is parchment)
      expect(extra[0].fg, id).toBe(m.roles!.error);
      for (const p of pairs) expect(contrastRatio(p.fg, p.bg), `${id} ${p.id}`).toBeGreaterThanOrEqual(4.6);
    }
    const hw = hedgewitchTexturedPairs().filter(p => p.id.startsWith('notice error ink'));
    expect(hw.some(p => p.id.includes('Extra readable'))).toBe(true);
    for (const p of hw) expect(contrastRatio(p.fg, p.bg), p.id).toBeGreaterThanOrEqual(4.6);
  });
});
