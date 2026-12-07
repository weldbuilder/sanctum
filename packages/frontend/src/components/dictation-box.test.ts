import { describe, it, expect } from 'vitest';
import { boxAfterDictation } from './dictation-box';

describe('boxAfterDictation', () => {
  it('never loses typed text, and gives back an untouched box', () => {
    expect(boxAfterDictation('', 'words', 'words')).toBe('');
    expect(boxAfterDictation('abc', 'words', 'words')).toBe('abc');
    expect(boxAfterDictation('abc', 'words', 'words!')).toBe('abc!');
    expect(boxAfterDictation('abc', 'words', 'edited')).toBe('edited');
    expect(boxAfterDictation('abc', 'words', '')).toBe('');
  });
});
