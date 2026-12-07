import { describe, it, expect, afterAll } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { identityPlaceholders } from '../../../../../scripts/setup-lib.mjs';
import { isIdentityName, readFolder, renderIdentity } from './source.js';
import { digestOfFiles, hashEntries, walkTree } from '../plugin-ratify.js';

const STARTER = `<!--
  Replace every << >> with your own words, then delete these comment lines.
-->
# Profile
- Companion: << their name >>
- Me: << your name, and what they call you >>
  - "<< something they would actually say >>"
An empty << >> counts too.
`;

describe('identityPlaceholders', () => {
  it('finds each << ... >> span in order, and leaves the HTML comment alone', () => {
    expect(identityPlaceholders(STARTER)).toEqual(['their name', 'your name, and what they call you', 'something they would actually say', '...']);
  });
  it('finds none in a finished file', () => {
    expect(identityPlaceholders('I am Echo.\n- a < b and c > d\n')).toEqual([]);
  });
  it('finds a blank that runs inside a quoted line', () => {
    expect(identityPlaceholders('say "<< one >>" and <<two>>')).toEqual(['one', 'two']);
  });
});

describe('code is not a blank', () => {
  it('does not count << >> inside inline code or a fenced block', () => {
    expect(identityPlaceholders('Write `<< name >>` like that.\n```\n<< in a fence >>\n```\nI am << real >>.')).toEqual(['real']);
  });
});

describe('renderIdentity drops comment blocks, the ratified digest still covers the file bytes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'blanks-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('leaves the comment out of the text', () => {
    const text = renderIdentity([{ name: 'profile.md', text: STARTER }, { name: 'companion.md', text: '<!-- note -->\nI am << name >>.' }]);
    expect(text).not.toContain('<!--');
    expect(text).not.toContain('Replace every');
    expect(text).toContain('Companion: << their name >>');
    expect(text).toContain('I am << name >>.');
  });

  it('computes the digest over what is on disk, comment included', () => {
    mkdirSync(join(dir, 'identity'));
    writeFileSync(join(dir, 'identity', 'profile.md'), STARTER);
    const real = join(dir, 'identity');
    const { top, entries } = walkTree(real, { flat: true, keep: isIdentityName, label: 'identity folder', skipped: [] });
    const onDisk = hashEntries(entries).digest;
    const bytes = digestOfFiles({ 'profile.md': createHash('sha256').update(readFileSync(join(real, 'profile.md'))).digest('hex') });
    expect(onDisk).toBe(bytes);
    const rendered = renderIdentity(readFolder(top).files);
    const overRendered = digestOfFiles({ 'profile.md': createHash('sha256').update(rendered).digest('hex') });
    expect(onDisk).not.toBe(overRendered);
    expect(readFileSync(join(real, 'profile.md'), 'utf8')).toBe(STARTER);
  });
});
