// The lock screen can be unlocked without a swipe: a button, which a keyboard reaches and Enter or Space presses, and a tap or click presses.
import React from 'react';
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { LockScreen } from './LockScreen';

const markup = () => renderToStaticMarkup(
  <LockScreen onUnlock={() => {}} face={'classic' as never} position={'center' as never} size={'medium' as never} shortcuts={[null, null]} onOpenApp={() => {}}
    show={'nothing' as never} unread={{ count: 0, newestAt: null, firstLine: null } as never} faces={[]} />,
);

describe('the lock screen', () => {
  it('has an Unlock button a keyboard can reach (a real button, so Enter and Space press it)', () => {
    const html = markup();
    expect(html).toMatch(/<button[^>]*type="button"[^>]*>[^]*Swipe up to unlock[^]*<\/button>/);
    expect(html).toMatch(/<button[^>]*aria-label="Unlock"/);
    expect(html).not.toMatch(/tabindex="-1"[^>]*>[^]*Swipe up to unlock/);
  });
});
