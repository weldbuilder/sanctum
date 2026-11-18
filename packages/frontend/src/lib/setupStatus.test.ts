import { describe, it, expect } from 'vitest';
import { identityLine, type SetupItem } from './setupStatus';

const id = (over: Partial<SetupItem> = {}): SetupItem => ({ id: 'identity', label: 'Identity', state: 'needs_setup', hint: "Your companion's identity file still has blanks to fill in.", settings_tab: 'you', blanks: ['their name', 'your name', 'a line', 'a fourth'], ...over });

describe('identityLine', () => {
  it('says the hint and quotes the first three blanks', () => {
    expect(identityLine([id()])).toEqual({ hint: "Your companion's identity file still has blanks to fill in.", quoted: ['“their name”', '“your name”', '“a line”'] });
  });
  it('says nothing when nothing is left, or the status is not known yet', () => {
    expect(identityLine([id({ state: 'ready', blanks: undefined })])).toBeNull();
    expect(identityLine(null)).toBeNull();
    expect(identityLine([])).toBeNull();
  });
});
