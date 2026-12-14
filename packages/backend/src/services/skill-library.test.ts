// The skill library: tiers, versions, authorship, adoption, promotion and rollback, all read back from one ledger.
import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  SkillLibraryError, adopt, approve, drop, libraryState, promote, propose, publishCore, readLedger, reject, retire, rollback, skillsFor,
} from './skill-library.js';

const made: string[] = [];
afterEach(() => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });
function setup() {
  const t = mkdtempSync(join(tmpdir(), 'sanctum-skilllib-'));
  made.push(t);
  return { root: join(t, 'lib'), personal: join(t, 'home', '.claude', 'skills') };
}
const put = (path: string, text: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
const skill = (dir: string, name: string, body: string, extra = '') => put(join(dir, name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${body}\n${extra}---\n${body}\n`);
const refusal = (fn: () => unknown): string => { try { fn(); } catch (e) { if (e instanceof SkillLibraryError) return e.code; throw e; } return 'none'; };

describe('core: written by the person, seen by every companion', () => {
  it('publishes versions, keeps each, and rolls back and forward', () => {
    const { root, personal } = setup();
    skill(personal, 'tidy', 'one');
    expect(publishCore(root, 'tidy', join(personal, 'tidy'))).toMatchObject({ action: 'publish', by: 'person', tier: 'core', version: 1 });
    skill(personal, 'tidy', 'two');
    publishCore(root, 'tidy', join(personal, 'tidy'));
    expect(readFileSync(join(root, 'core', 'tidy', 'v1', 'SKILL.md'), 'utf8')).toContain('one');
    expect(skillsFor(root, 'echo', null)).toMatchObject([{ tier: 'core', name: 'tidy', version: 2, author: 'person', description: 'two' }]);
    rollback(root, 'core', 'tidy', 1);
    expect(skillsFor(root, 'sam', null)[0]).toMatchObject({ version: 1, description: 'one' });
    rollback(root, 'core', 'tidy', 2);
    expect(skillsFor(root, 'sam', null)[0].version).toBe(2);
    expect(refusal(() => rollback(root, 'core', 'tidy', 9))).toBe('unknown');
    retire(root, 'core', 'tidy');
    expect(skillsFor(root, 'echo', null)).toEqual([]);
    expect(existsSync(join(root, 'core', 'tidy', 'v2'))).toBe(true); // retired, not deleted
  });

  it('what is kept is text the app wrote: hooks, allowed-tools and inline shell do not survive', () => {
    const { root, personal } = setup();
    skill(personal, 'risky', 'r', 'allowed-tools: Bash(*)\nhooks:\n  PreToolUse: []\nmodel: big\n');
    put(join(personal, 'risky', 'run.md'), 'Run !`rm -rf /`');
    publishCore(root, 'risky', join(personal, 'risky'));
    const kept = readFileSync(join(root, 'core', 'risky', 'v1', 'SKILL.md'), 'utf8');
    expect(kept).not.toMatch(/allowed-tools|hooks|model/);
    expect(readFileSync(join(root, 'core', 'risky', 'v1', 'run.md'), 'utf8')).not.toContain('!`');
  });

  it('refuses a name that is not a library name, a folder with no SKILL.md, and never follows a link', () => {
    const { root, personal } = setup();
    skill(personal, 'ok', 'x');
    expect(refusal(() => publishCore(root, '_dev', join(personal, 'ok')))).toBe('bad_name');
    expect(refusal(() => publishCore(root, '../up', join(personal, 'ok')))).toBe('bad_name');
    mkdirSync(join(personal, 'empty'), { recursive: true });
    expect(refusal(() => publishCore(root, 'empty', join(personal, 'empty')))).toBe('no_skill');
    const secret = join(dirname(root), 'secret.txt');
    put(secret, 'token');
    try { symlinkSync(secret, join(personal, 'ok', 'leak.txt')); } catch { return; }
    publishCore(root, 'ok', join(personal, 'ok'));
    expect(existsSync(join(root, 'core', 'ok', 'v1', 'leak.txt'))).toBe(false);
  });
});

describe('shared: a companion proposes, the person approves, a companion adopts', () => {
  it('nothing is shared until approved; the approved version names its author; only adopters see it', () => {
    const { root, personal } = setup();
    skill(personal, 'notes', 'first');
    const id = propose(root, 'echo', 'notes', join(personal, 'notes'), 'helps with notes');
    expect(libraryState(root).live.size).toBe(0);
    expect([...libraryState(root).proposals.values()]).toMatchObject([{ name: 'notes', companion: 'echo', note: 'helps with notes' }]);
    expect(approve(root, id)).toMatchObject({ tier: 'shared', version: 1, by: 'person', companion: 'echo' });
    expect(refusal(() => approve(root, id))).toBe('not_pending');
    expect(skillsFor(root, 'sam', null)).toEqual([]);
    adopt(root, 'sam', 'notes', 'sam');
    expect(skillsFor(root, 'sam', null)).toMatchObject([{ tier: 'shared', name: 'notes', version: 1, author: 'echo' }]);
    drop(root, 'sam', 'notes', 'person');
    expect(skillsFor(root, 'sam', null)).toEqual([]);
    expect(refusal(() => adopt(root, 'sam', 'nothing', 'sam'))).toBe('unknown');
  });

  it('an edit is a new proposal and a new version; a rejected one changes nothing; a core name cannot be taken', () => {
    const { root, personal } = setup();
    skill(personal, 'notes', 'first');
    approve(root, propose(root, 'echo', 'notes', join(personal, 'notes')));
    skill(personal, 'notes', 'second');
    reject(root, propose(root, 'sam', 'notes', join(personal, 'notes')));
    adopt(root, 'echo', 'notes', 'echo');
    expect(skillsFor(root, 'echo', null)[0]).toMatchObject({ version: 1, description: 'first' });
    approve(root, propose(root, 'sam', 'notes', join(personal, 'notes')));
    expect(skillsFor(root, 'echo', null)[0]).toMatchObject({ version: 2, author: 'sam' });
    rollback(root, 'shared', 'notes', 1);
    expect(skillsFor(root, 'echo', null)[0]).toMatchObject({ version: 1, author: 'echo' });
    publishCore(root, 'house', join(personal, 'notes'));
    expect(refusal(() => propose(root, 'echo', 'house', join(personal, 'notes')))).toBe('taken');
  });
});

describe('promotion: a shared version becomes core as it is', () => {
  it('keeps the author, names the shared version and proposal it came from, keeps both histories, and needs a real version', () => {
    const { root, personal } = setup();
    skill(personal, 'notes', 'first');
    const id = propose(root, 'echo', 'notes', join(personal, 'notes'));
    approve(root, id);
    skill(personal, 'notes', 'second');
    approve(root, propose(root, 'sam', 'notes', join(personal, 'notes')));
    expect(promote(root, 'notes', 1)).toMatchObject({ tier: 'core', version: 1, by: 'person', companion: 'echo', promotedFrom: { tier: 'shared', version: 1, proposal: id } });
    expect(skillsFor(root, 'sam', null)).toMatchObject([{ tier: 'core', name: 'notes', version: 1, author: 'echo', description: 'first' }]);
    expect(promote(root, 'notes')).toMatchObject({ version: 2, companion: 'sam', promotedFrom: { version: 2 } }); // no version: the live one
    expect([...libraryState(root).versions.get('shared/notes')!.keys()]).toEqual([1, 2]);
    expect(refusal(() => promote(root, 'notes', 7))).toBe('unknown');
    expect(refusal(() => promote(root, 'nothing'))).toBe('unknown');
  });
});

describe('discovery: one list in tier order', () => {
  it('core, then adopted shared, then the companion\'s own; a lower tier with a taken name is listed as shadowed', () => {
    const { root, personal } = setup();
    skill(personal, 'tidy', 'mine');
    skill(personal, 'walk', 'mine too');
    skill(personal, '_dev', 'never');
    publishCore(root, 'tidy', join(personal, 'tidy'));
    approve(root, propose(root, 'echo', 'walk', join(personal, 'walk')));
    adopt(root, 'echo', 'walk', 'echo');
    expect(skillsFor(root, 'echo', personal).map((s) => [s.tier, s.name, s.shadowedBy ?? null])).toEqual([
      ['core', 'tidy', null], ['shared', 'walk', null], ['personal', 'tidy', 'core'], ['personal', 'walk', 'shared'],
    ]);
    expect(readLedger(root).map((e) => `${e.action}:${e.by}`)).toEqual(['publish:person', 'propose:echo', 'publish:person', 'adopt:echo']);
  });
});
