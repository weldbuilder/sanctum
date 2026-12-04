import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { HEDGEWITCH_NOTICE, MATERIALS, NOTICE_DRAWER_SHADOW_ALPHA, NOTICE_PLATE, hedgewitchNoticePairs, hedgewitchTexturedPairs, texturedPairs, type HedgewitchNoticeValues } from './materials';
import { contrastRatio } from './contrast';
import { MATERIAL_IDS } from './types';
import { buildSkinsCss } from './skins-css';

const css = buildSkinsCss();
const HW_CSS = readFileSync(new URL('../theme-hedgewitch.css', import.meta.url), 'utf8');
const SKINS_CSS = readFileSync(new URL('./skins.css', import.meta.url), 'utf8');

/** Reads the notice's values out of theme-hedgewitch.css: the first :root palette (error ink, bar edge, the --composer-bg gradient) and the Extra readable block (flat paper and control border). */
function hedgewitchValuesFrom(text: string): HedgewitchNoticeValues {
  const first = (re: RegExp, from = text) => { const m = re.exec(from); if (!m) throw new Error(`theme-hedgewitch.css: ${re} not found`); return m; };
  const grad = first(/--composer-bg:\s*linear-gradient\(180deg,\s*(#[0-9a-fA-F]{6}) 0%,\s*(#[0-9a-fA-F]{6}) 100%\)/);
  const start = text.indexOf(':root[data-readability="extra"]:not([data-material])');
  if (start < 0) throw new Error('theme-hedgewitch.css: the Extra readable block is missing');
  const extra = text.slice(start, text.indexOf('}', start));
  return {
    ink: first(/--status-error-text:\s*(#[0-9a-fA-F]{6})/)[1],
    edge: first(/--composer-border:\s*(#[0-9a-fA-F]{6})/)[1],
    paper: [grad[1], grad[2]],
    extraPaper: first(/--composer-bg:\s*(#[0-9a-fA-F]{6})/, extra)[1],
    extraEdge: first(/--control-border:\s*(#[0-9a-fA-F]{6})/, extra)[1],
  };
}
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

  it('Hedgewitch\'s notice rule names the bar\'s own edge token (--composer-border), never the customisable Companion accent', () => {
    expect(HW_CSS).toContain(':root:not([data-material]) .upload-error,\n:root[data-material="hedgewitch"] .upload-error {\n  background: var(--composer-bg);\n  color: var(--status-error-text);\n  border-color: var(--composer-border);\n}');
    const rule = HW_CSS.slice(HW_CSS.indexOf(':root:not([data-material]) .upload-error,'));
    expect(rule.slice(0, rule.indexOf('}'))).not.toContain('--amber');
  });

  it('Hedgewitch\'s notice pairs hold the values the stylesheet really has (theme-hedgewitch.css is parsed, not copied)', () => {
    const v = hedgewitchValuesFrom(HW_CSS);
    expect(v).toEqual(HEDGEWITCH_NOTICE); // the constants behind hedgewitchTexturedPairs cannot drift from the stylesheet either
    // in Extra readable --composer-border follows the control border (skins.css)
    expect(SKINS_CSS).toMatch(/:root\[data-readability="extra"\] \{[^}]*--composer-border: var\(--control-border\);/);
    for (const p of hedgewitchNoticePairs(v)) expect(contrastRatio(p.fg, p.bg), p.id).toBeGreaterThanOrEqual(p.min + 0.1);
    expect(hedgewitchNoticePairs(v).length).toBe(2 * 3 + 3);
  });

  it('holds each plated skin\'s notice edge to 3:1 on its surface (normal and Extra readable) and the dark ink under the phone drawer\'s shadow', () => {
    for (const id of Object.keys(EXPECTED)) {
      const m = MATERIALS[id as keyof typeof MATERIALS], r = m.roles!, pairs = texturedPairs(m);
      const edges = pairs.filter(p => p.id.startsWith('notice edge'));
      expect(edges.some(p => p.id.includes('Extra readable') && p.bg === r.composer && p.fg === r.trim), `${id} Extra readable edge`).toBe(true);
      expect(edges.filter(p => !p.id.includes('Extra readable')).length, `${id} decorated edge`).toBeGreaterThanOrEqual(1);
      for (const p of edges) expect(contrastRatio(p.fg, p.bg), `${id} ${p.id}`).toBeGreaterThanOrEqual(3.1);
      const shadow = pairs.filter(p => p.id.includes('phone drawer shadow'));
      expect(shadow.length, id).toBe(m.scheme === 'light' ? 1 : 0); // light inks on dark strips only gain from the shadow
      for (const p of shadow) expect(contrastRatio(p.fg, p.bg), p.id).toBeGreaterThanOrEqual(4.6);
    }
    expect(NOTICE_DRAWER_SHADOW_ALPHA).toBeGreaterThanOrEqual(0.06);
  });

  it('holds the notice\'s error ink to 4.5:1 (plus the texture margin) on the worst texture of the bar and, in Extra readable, on the flat bar', () => {
    for (const id of Object.keys(EXPECTED)) {
      const m = MATERIALS[id as keyof typeof MATERIALS], pairs = texturedPairs(m).filter(p => p.id.startsWith('notice error ink'));
      expect(pairs.filter(p => p.id.includes('worst texture')).length, `${id} textured`).toBeGreaterThanOrEqual(1);
      const extra = pairs.filter(p => p.id.startsWith('notice error ink on the chat bar (Extra readable'));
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
