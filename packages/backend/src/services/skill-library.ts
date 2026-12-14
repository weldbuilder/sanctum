// The skill library (docs/SKILLS.md): skills the app keeps beside each companion's own, in three tiers.
//
//   core      written by the person; every companion sees it
//   shared    a companion proposes, the person approves each publish; a companion sees it once it is adopted
//   personal  the companion's own home .claude/skills; only that companion sees it (not kept here)
//
// The library sits outside every home (data/skill-library), so no companion can rewrite it. Every version is kept as its own folder, and one ledger
// line per event records who did what; the current version, the proposals and the adoptions are read back from the ledger. A skill enters the
// library through the same reader as a Claude run's copy (home-plugin.ts), so what is kept is text whose frontmatter the app wrote: no hooks, no
// allowed-tools, no inline shell. A library skill grants nothing: no permission, credential or memory access.
import { appendFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import yaml from 'js-yaml';
import { readSkillFolder } from './home-plugin.js';
import { fileWriteCapability } from './consent/tools.js';
import { companionId, getProcessConfig, tenancyEnabled } from '../tenancy/context.js';
import { PROJECT_ROOT, type SanctumConfig } from '../config.js';

export type Tier = 'core' | 'shared' | 'personal';
export type Action = 'publish' | 'rollback' | 'retire' | 'propose' | 'reject' | 'adopt' | 'drop';

export interface LedgerEvent {
  at: string;
  action: Action;
  /** 'person', or the companion's id. */
  by: string;
  tier?: Exclude<Tier, 'personal'>;
  name: string;
  version?: number;
  /** propose / reject, and the publish that approves a proposal. */
  proposal?: string;
  /** The companion a shared skill was proposed by (publish) or adopted for (adopt / drop). */
  companion?: string;
  /** A core version promoted from a shared one: which version, and the proposal that shared version came from. */
  promotedFrom?: { tier: 'shared'; version: number; proposal?: string };
  note?: string;
}

export interface LibrarySkill {
  tier: Tier;
  name: string;
  description: string;
  /** Library skills only. */
  version?: number;
  /** Who wrote the current version: 'person' or a companion's id. */
  author?: string;
  dir: string;
  /** Set when a skill of a higher tier has the same name: this one is not delivered. */
  shadowedBy?: Tier;
}

export class SkillLibraryError extends Error {
  constructor(public code: 'bad_name' | 'no_skill' | 'unknown' | 'taken' | 'not_pending', message: string) { super(message); }
}

/** A library name: what a folder and a slash command can both carry. `_` folders are the repository's own and never reach a companion. */
const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
const TIER_ORDER: Tier[] = ['core', 'shared', 'personal'];

const ledgerFile = (root: string) => join(root, 'ledger.jsonl');
const versionDir = (root: string, tier: string, name: string, v: number) => join(root, tier, name, `v${v}`);
const proposalDir = (root: string, id: string) => join(root, 'proposals', id);

export function readLedger(root: string): LedgerEvent[] {
  if (!existsSync(ledgerFile(root))) return [];
  return readFileSync(ledgerFile(root), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as LedgerEvent);
}

function record(root: string, e: Omit<LedgerEvent, 'at'>): LedgerEvent {
  const full = { at: new Date().toISOString(), ...e };
  mkdirSync(root, { recursive: true });
  appendFileSync(ledgerFile(root), `${JSON.stringify(full)}\n`);
  return full;
}

/** What the ledger says now: the live version of each library skill, the proposals still waiting, and who adopted what. */
export function libraryState(root: string) {
  const live = new Map<string, { tier: 'core' | 'shared'; name: string; version: number; author: string }>();
  const versions = new Map<string, Map<number, string>>(); // key -> version -> author
  const proposals = new Map<string, { name: string; companion: string; at: string; note?: string }>();
  const adopted = new Map<string, Set<string>>(); // companion -> shared names
  for (const e of readLedger(root)) {
    const key = `${e.tier}/${e.name}`;
    if (e.action === 'publish') {
      const author = e.companion ?? e.by;
      if (!versions.has(key)) versions.set(key, new Map());
      versions.get(key)!.set(e.version!, author);
      live.set(key, { tier: e.tier!, name: e.name, version: e.version!, author });
      if (e.proposal) proposals.delete(e.proposal);
    } else if (e.action === 'rollback') {
      live.set(key, { tier: e.tier!, name: e.name, version: e.version!, author: versions.get(key)?.get(e.version!) ?? e.by });
    } else if (e.action === 'retire') live.delete(key);
    else if (e.action === 'propose') proposals.set(e.proposal!, { name: e.name, companion: e.by, at: e.at, note: e.note });
    else if (e.action === 'reject') proposals.delete(e.proposal!);
    else if (e.action === 'adopt') { if (!adopted.has(e.companion!)) adopted.set(e.companion!, new Set()); adopted.get(e.companion!)!.add(e.name); }
    else if (e.action === 'drop') adopted.get(e.companion!)?.delete(e.name);
  }
  return { live, versions, proposals, adopted };
}

function checkName(name: string): void {
  if (!NAME.test(name)) throw new SkillLibraryError('bad_name', `"${name}" is not a library name: lowercase letters, digits and hyphens, starting with a letter or digit`);
}

/** Copy one skill folder into `dest` as the app's own text. */
function store(src: string, name: string, dest: string): void {
  if (!existsSync(join(src, 'SKILL.md'))) throw new SkillLibraryError('no_skill', `${name} has no SKILL.md`);
  const { files } = readSkillFolder(src, name);
  for (const f of files) {
    const to = join(dest, f.rel.slice(name.length + 1));
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, f.data);
  }
}

function nextVersion(root: string, tier: 'core' | 'shared', name: string): number {
  const vs = libraryState(root).versions.get(`${tier}/${name}`);
  return vs ? Math.max(...vs.keys()) + 1 : 1;
}

/** The person writes a core skill (a new one, or a new version) from a skill folder. */
export function publishCore(root: string, name: string, src: string): LedgerEvent {
  checkName(name);
  const version = nextVersion(root, 'core', name);
  store(src, name, versionDir(root, 'core', name, version));
  return record(root, { action: 'publish', by: 'person', tier: 'core', name, version });
}

/** The person promotes a shared version to core as it is, without rewriting it: the core version keeps the shared version's author and names
 *  where it came from. The shared skill's history stays; a core skill of the same name now shadows it. */
export function promote(root: string, name: string, version?: number): LedgerEvent {
  const st = libraryState(root);
  const v = version ?? st.live.get(`shared/${name}`)?.version;
  const author = v === undefined ? undefined : st.versions.get(`shared/${name}`)?.get(v);
  if (v === undefined || author === undefined) throw new SkillLibraryError('unknown', `shared ${name} has no version ${version ?? '(live)'}`);
  const proposal = readLedger(root).find((e) => e.action === 'publish' && e.tier === 'shared' && e.name === name && e.version === v)?.proposal;
  const next = nextVersion(root, 'core', name);
  store(versionDir(root, 'shared', name, v), name, versionDir(root, 'core', name, next));
  return record(root, { action: 'publish', by: 'person', tier: 'core', name, version: next, companion: author, promotedFrom: { tier: 'shared', version: v, ...(proposal ? { proposal } : {}) } });
}

/** A companion offers one of its own skills to the shared tier. Nothing is shared until the person approves. */
export function propose(root: string, companion: string, name: string, src: string, note?: string): string {
  checkName(name);
  if (libraryState(root).live.has(`core/${name}`)) throw new SkillLibraryError('taken', `${name} is a core skill; a shared skill cannot take its name`);
  const id = randomUUID();
  store(src, name, proposalDir(root, id));
  record(root, { action: 'propose', by: companion, name, proposal: id, ...(note ? { note: note.slice(0, 500) } : {}) });
  return id;
}

/** The person approves a proposal: it becomes the shared skill's next version, authored by the companion that proposed it. */
export function approve(root: string, id: string): LedgerEvent {
  const p = libraryState(root).proposals.get(id);
  if (!p) throw new SkillLibraryError('not_pending', 'no proposal waiting with that id');
  const version = nextVersion(root, 'shared', p.name);
  const dest = versionDir(root, 'shared', p.name, version);
  mkdirSync(dirname(dest), { recursive: true });
  store(proposalDir(root, id), p.name, dest);
  return record(root, { action: 'publish', by: 'person', tier: 'shared', name: p.name, version, proposal: id, companion: p.companion });
}

export function reject(root: string, id: string): LedgerEvent {
  const p = libraryState(root).proposals.get(id);
  if (!p) throw new SkillLibraryError('not_pending', 'no proposal waiting with that id');
  return record(root, { action: 'reject', by: 'person', name: p.name, proposal: id });
}

/** Make an earlier version the live one again. No version is ever deleted, so a rollback can itself be rolled forward. */
export function rollback(root: string, tier: 'core' | 'shared', name: string, version: number): LedgerEvent {
  if (!libraryState(root).versions.get(`${tier}/${name}`)?.has(version)) throw new SkillLibraryError('unknown', `${tier} ${name} has no version ${version}`);
  return record(root, { action: 'rollback', by: 'person', tier, name, version });
}

/** Take a skill out of use. Its versions stay; publishing or rolling back brings it back. */
export function retire(root: string, tier: 'core' | 'shared', name: string): LedgerEvent {
  if (!libraryState(root).live.has(`${tier}/${name}`)) throw new SkillLibraryError('unknown', `no live ${tier} skill ${name}`);
  return record(root, { action: 'retire', by: 'person', tier, name });
}

export function adopt(root: string, companion: string, name: string, by: string): LedgerEvent {
  if (!libraryState(root).live.has(`shared/${name}`)) throw new SkillLibraryError('unknown', `no shared skill ${name}`);
  return record(root, { action: 'adopt', by, companion, name });
}

export function drop(root: string, companion: string, name: string, by: string): LedgerEvent {
  return record(root, { action: 'drop', by, companion, name });
}

function describe(dir: string): string {
  try {
    const file = join(dir, 'SKILL.md');
    if (!lstatSync(file).isFile()) return ''; // a link is not read
    const m = /^\s*---\s*\n([\s\S]*?)---/.exec(readFileSync(file, 'utf8'));
    const fm = m ? yaml.load(m[1], { schema: yaml.CORE_SCHEMA }) as { description?: unknown } : null;
    return typeof fm?.description === 'string' ? fm.description : '';
  } catch { return ''; }
}

/** Every skill one companion can see, in tier order: core, its adopted shared skills, then its own (`personalDir`, its home's .claude/skills).
 *  A name a higher tier already holds is listed with `shadowedBy` and is not delivered. The one discovery call every harness and the app use. */
export function skillsFor(root: string, companion: string, personalDir: string | null): LibrarySkill[] {
  const { live, adopted } = libraryState(root);
  const out: LibrarySkill[] = [];
  const holder = new Map<string, Tier>();
  const add = (s: Omit<LibrarySkill, 'description' | 'shadowedBy'>) => {
    const first = holder.get(s.name);
    if (!first) holder.set(s.name, s.tier);
    out.push({ ...s, description: describe(s.dir), ...(first ? { shadowedBy: first } : {}) });
  };
  for (const tier of TIER_ORDER.slice(0, 2) as Array<'core' | 'shared'>) {
    for (const s of [...live.values()].filter((x) => x.tier === tier).sort((a, b) => a.name.localeCompare(b.name))) {
      if (tier === 'shared' && !adopted.get(companion)?.has(s.name)) continue;
      add({ tier, name: s.name, version: s.version, author: s.author, dir: versionDir(root, tier, s.name, s.version) });
    }
  }
  if (personalDir && existsSync(personalDir)) {
    for (const e of readdirSync(personalDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.isDirectory() && !e.name.startsWith('_') && existsSync(join(personalDir, e.name, 'SKILL.md'))) add({ tier: 'personal', name: e.name, dir: join(personalDir, e.name) });
    }
  }
  return out;
}

/** Where the library is kept: beside the install's database (the house's, in a household), outside every home. null when the flag is off, for an
 *  in-memory database (tests), and when the companion could write the folder without a gate, which would make the library its own. */
export function libraryRoot(cfg: Pick<SanctumConfig, 'skills' | 'agent' | 'server'>): string | null {
  if (!cfg.skills?.library) return null;
  const db = (tenancyEnabled() ? getProcessConfig() : cfg).server.db_path;
  if (db === ':memory:') return null;
  const root = join(dirname(resolve(db)), 'skill-library');
  return fileWriteCapability(root, { agentCwd: cfg.agent.cwd, installDir: PROJECT_ROOT }) === null ? null : root;
}

/** The library skills a run hands this companion, in tier order, none shadowed. [] while the flag is off. */
export function deliveredLibrarySkills(cfg: Pick<SanctumConfig, 'skills' | 'agent' | 'server'>): Array<{ name: string; dir: string }> {
  try {
    const root = libraryRoot(cfg);
    return root ? skillsFor(root, companionId(), null).filter((s) => !s.shadowedBy) : [];
  } catch (e) { console.warn(`[skill-library] this run gets no library skills: ${(e as Error).message}`); return []; }
}
