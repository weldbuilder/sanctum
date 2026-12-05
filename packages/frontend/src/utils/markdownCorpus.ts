// Ordinary messages weighted towards emphasis: 20 kinds (glossaries, lists, tables, quotes, snake_case, URLs, maths, chat
// logs, rule-of-3 emphasis, strikethrough, headings, changelogs ...), deterministic per index. Used to show that what the
// slow-message detector says no to is drawn exactly as marked alone draws it.
export function genEmph(idx: number, big: boolean): string {
  let seed = idx * 7919 + 1;
  const rnd = () => { seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) | 0; seed ^= seed >>> 13; return ((seed >>> 0) % 1000003) / 1000003; };
  const pick = <T,>(a: T[]): T => a[Math.floor(rnd() * a.length)];
  const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
  const W = 'the garden tea rain note list step run code fix this that when where light stone river window letter morning quiet open close small large'.split(' ');
  const w = () => pick(W);
  const ws = (a: number, b: number) => Array.from({ length: int(a, b) }, w).join(' ');
  const snake = () => Array.from({ length: int(2, 4) }, w).join('_');
  const cjk = '強調 中文 日本語 漢字 テスト 한국어'.split(' ');
  const emph = () => pick([`**${ws(1, 3)}**`, `*${ws(1, 3)}*`, `_${ws(1, 2)}_`, `__${ws(1, 2)}__`, `~~${ws(1, 2)}~~`, `***${ws(1, 2)}***`, `_${w()} **${w()}** ${w()}_`, `**${w()} *${w()}* ${w()}**`, '`' + snake() + '`']);
  const line = () => { const a: string[] = []; const n = int(2, 10); for (let k = 0; k < n; k++) a.push(rnd() < 0.3 ? emph() : rnd() < 0.15 ? snake() : w()); return a.join(' '); };
  const scale = big ? 1 : 0.15;
  const L = (a: number, b: number) => Math.max(3, Math.floor(int(a, b) * scale));
  const kind = idx % 20;
  const rows: string[] = [];
  switch (kind) {
    case 0: { const n = L(200, 3000); for (let k = 0; k < n; k++) rows.push(`**${pick([w(), ws(1, 3), snake(), w().toUpperCase()])}**${pick([':', ' -', ' —', ':'])} ${pick([line(), ws(3, 12)])}`); break; }
    case 1: { const n = L(2000, 5000); const m = pick(['- ', '* ', '+ ', '1. ']); for (let k = 0; k < n; k++) rows.push((m === '1. ' ? (k + 1) + '. ' : m) + pick([`**${w()}** ${ws(1, 5)}`, `*${w()}* ${ws(1, 5)}`, `~~${w()}~~ ${ws(1, 4)}`, line(), `**${w()}**: *${ws(1, 3)}*`])); break; }
    case 2: { const n = L(200, 2000); rows.push('| Name | Value | Note |', '|---|:-:|---|'); for (let k = 0; k < n; k++) rows.push(`| **${w()}** | ${pick(['*' + w() + '*', snake(), '`' + snake() + '`', String(k)])} | ${pick([line(), ws(1, 4)])} |`); break; }
    case 3: { const n = L(200, 2500); for (let k = 0; k < n; k++) rows.push(`> **${ws(1, 2)}**: ${ws(2, 8)}${rnd() < 0.3 ? ' *' + w() + '*' : ''}`); break; }
    case 4: { const n = L(150, 1500); for (let k = 0; k < n; k++) rows.push(Array.from({ length: int(3, 9) }, () => (rnd() < 0.6 ? snake() : w())).join(' ') + pick(['.', ',', ' =', '();', ''])); break; }
    case 5: { const n = L(300, 2500); for (let k = 0; k < n; k++) rows.push(pick([`see https://ex.com/${snake()}/${snake()}?q=${w()}_${w()}&x=*`, `mail ${snake()}@example.com`, `https://www.ex.org/a*b*c/${snake()}`, `<https://ex.com/${snake()}>`, `[${snake()}](https://ex.com/${snake()}_${w()})`, `www.${w()}.com/${snake()}`, `ftp://files.ex.com/${snake()}.txt`])); break; }
    case 6: { const n = L(500, 3000); for (let k = 0; k < n; k++) rows.push(pick([`${int(1, 9)}*${int(1, 9)}*${int(1, 9)} = ${int(1, 999)}`, `a*b + c*d`, `x = y*z`, `2 * 3 = 6`, `f(x)*g(x)`, `${w()}*${w()}`])); break; }
    case 7: { const n = L(300, 2500); for (let k = 0; k < n; k++) rows.push(pick([`***${ws(1, 2)}*** ${ws(1, 4)}`, `_italic with **${w()}** inside_ ${w()}`, `**bold with _${w()}_ inside** ${w()}`, `*${w()} **${w()}** ${w()}*`])); break; }
    case 8: { const n = L(400, 2500); for (let k = 0; k < n; k++) rows.push(pick(['*foo**bar**baz*', '**foo*bar**baz*', '*foo**bar*', '**foo*bar*baz**', '*a **b** c*', '***a** b*', '***a* b**', '**a*b**c*']) + ' ' + w()); break; }
    case 9: { const n = L(400, 3000); for (let k = 0; k < n; k++) rows.push(pick([`${w()}_${w()}_${w()}`, `a*b*c`, `${w()}*${w()}*${w()}`, `x_${int(1, 99)}`, `__init__`, `foo__bar__baz`])); break; }
    case 10: { const n = L(500, 2500); for (let k = 0; k < n; k++) rows.push(pick([`~~${ws(1, 3)}~~ ${w()}`, `~${w()}~ ${w()}`, `~~${w()}~~ and ~~${w()}~~`, `~/${snake()}`, `~${int(1, 99)} items`])); break; }
    case 11: { const n = L(300, 2000); for (let k = 0; k < n; k++) { const m = pick(['*', '**', '_', '~~']); rows.push(`${m}${ws(1, 3)}`, `${ws(1, 3)}${m} ${w()}`); } break; }
    case 12: { const n = L(300, 2500); for (let k = 0; k < n; k++) rows.push(pick([`「*${pick(cjk)}*」`, `**${pick(cjk)}**です`, `(*${w()}*)`, `"**${w()}**"`, `**${w()}**.`, `*${pick(cjk)}*${pick(cjk)}`, `—*${w()}*—`, `*${w()}*,`, `¡**${w()}**!`])); break; }
    case 13: { const n = L(500, 1500); const who = ['Sam', 'Echo']; for (let k = 0; k < n; k++) rows.push(`${who[k % 2]}: ${pick(['*', '*', '_'])}${pick(['waves', 'smiles softly', 'laughs', 'looks out the window', 'pours the tea', 'nods'])}${pick(['*', '*', '_'])} ${ws(2, 10)}${rnd() < 0.2 ? ' *' + w() + '*' : ''}`); break; }
    case 14: { const n = L(300, 3000); for (let k = 0; k < n; k++) rows.push(`- **${pick(['fix', 'feat', 'docs', 'chore', 'perf'])}${pick(['', '(' + w() + ')'])}**: ${ws(2, 8)} (#${int(1, 9999)})${pick(['', ' by @' + snake(), ' `' + snake() + '`'])}`); break; }
    case 15: { const n = L(200, 1500); for (let k = 0; k < n; k++) rows.push(pick(['Rated 5* by ' + w(), '*Note:* ' + ws(2, 5), '* ' + ws(1, 3), '_' + w() + ' ' + w(), 'Price: $' + int(1, 99) + '*', w() + '*', '**' + w() + ':** ' + ws(1, 4)])); break; }
    case 16: { const n = L(100, 800); for (let k = 0; k < n; k++) { rows.push(`## ${pick([w(), '*' + w() + '*', '**' + w() + '**'])}`, line(), ''); } break; }
    case 17: { const n = L(200, 2000); for (let k = 0; k < n; k++) rows.push(`${'  '.repeat(int(0, 3))}- ${line()}`); break; }
    case 18: { const n = L(300, 2500); for (let k = 0; k < n; k++) rows.push(line() + pick(['', '', '  ', '\\'])); break; }
    default: { const n = int(1, 12); for (let k = 0; k < n; k++) rows.push(rnd() < 0.2 ? '' : line()); }
  }
  let s = rows.join('\n');
  if (rnd() < 0.15) { const parts = s.split('\n'); const cut = int(1, Math.max(1, parts.length - 1)); parts.splice(cut, 0, ''); s = parts.join('\n'); }
  return s;
}
