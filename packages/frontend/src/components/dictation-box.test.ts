import { describe, it, expect } from 'vitest';
import { boxAfterDictation, landTranscript } from './dictation-box';

describe('boxAfterDictation', () => {
  it('never loses typed text, and gives back an untouched box', () => {
    expect(boxAfterDictation('', 'words', 'words')).toBe('');
    expect(boxAfterDictation('abc', 'words', 'words')).toBe('abc');
    expect(boxAfterDictation('abc', 'words', 'words!')).toBe('abc!');
    expect(boxAfterDictation('abc', 'words', 'edited')).toBe('edited');
    expect(boxAfterDictation('abc', 'words', '')).toBe('');
  });
});

describe('landTranscript', () => {
  function composer(typedBefore = '') {
    let box = typedBefore;
    const timers: (() => void)[] = [];
    const deps = { getValue: () => box, setValue: (v: string) => { box = v; }, after: (fn: () => void) => { timers.push(fn); } };
    return { deps, box: () => box, type: (v: string) => { box = v; }, settle: () => { while (timers.length) timers.shift()!(); } };
  }
  it('shows the words, then gives back what was typed before; what was typed during the pause stays', () => {
    const c = composer('Sam, about tomorrow:');
    landTranscript(c.deps, 'hello from Echo');
    expect(c.box()).toBe('hello from Echo');
    c.settle();
    expect(c.box()).toBe('Sam, about tomorrow:');
    const d = composer('start ');
    landTranscript(d.deps, 'hello from Echo');
    d.type('hello from Echo and more');
    d.settle();
    expect(d.box()).toBe('start  and more');
    const e = composer('old');
    landTranscript(e.deps, 'hello from Echo');
    e.type('something else entirely');
    e.settle();
    expect(e.box()).toBe('something else entirely');
  });
});
