// The tray of actions under a bubble: closed, none of its buttons can be reached by Tab (they are only hidden, not gone, so a mouse hover still shows them).
// The keys (Enter, Space, Escape) need a mounted bubble; there is no DOM here, so they are not pressed in this file.
import React from 'react';
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MessageBubble } from './MessageBubble';
import { THEMES } from '../lib/theme';

const themeConfig = Object.values(THEMES)[0] as never;
const html = renderToStaticMarkup(
  <MessageBubble message={{ id: 'm1', timestamp: '2026-01-01T00:00:00Z', direction: 'outbound', content: 'hello', read: 0 } as never} themeConfig={themeConfig} themeMode="dark" onDelete={() => {}} onReply={() => {}} />,
);

describe('the message tray', () => {
  it('is hidden from Tab and screen readers while closed (visibility, so hover still shows it)', () => {
    const tray = /<div class="[^"]*absolute transition-all[^"]*"[^>]*>/.exec(html)?.[0] ?? '';
    expect(tray).toContain('invisible');
    expect(tray).toContain('group-hover:visible');
  });
  it('the bubble is a focus stop that names itself', () => {
    expect(html).toMatch(/role="group"[^>]*aria-label="Message"[^>]*tabindex="0"/);
  });
});

describe('the reaction row', () => {
  const withReactions = renderToStaticMarkup(
    <MessageBubble message={{ id: 'm2', timestamp: '2026-01-01T00:00:00Z', direction: 'outbound', content: 'hi', read: 0, reactions: [':a_really_long_shortcode_name_one:', ':a_really_long_shortcode_name_two:', ':a_really_long_shortcode_name_three:', '👍'] } as never} themeConfig={themeConfig} themeMode="dark" />,
  );
  it('wraps, so several long shortcodes do not run off the screen, and grows downward from the bubble', () => {
    const row = /<div class="[^"]*px-1\.5 py-0\.5 z-10[^"]*"[^>]*>/.exec(withReactions)?.[0] ?? '';
    expect(row).toContain('flex-wrap');
    expect(row).toMatch(/max-w-\[/);
    expect(row).toContain('w-max');      // sized by its own content up to the cap, not squeezed to the bubble's width
    expect(row).toContain('top-full');
    expect(row).not.toContain('-bottom-3');
  });
});

describe('a long reaction name', () => {
  const html2 = renderToStaticMarkup(
    <MessageBubble message={{ id: 'm3', timestamp: '2026-01-01T00:00:00Z', direction: 'outbound', content: 'hi', read: 0, reactions: [':a_really_long_shortcode_name_that_keeps_going_and_going_forever:'] } as never} themeConfig={themeConfig} themeMode="dark" />,
  );
  it('may shrink inside the row, and its text cell ends in an ellipsis, so it is not cut at the screen edge', () => {
    const chip = /<span class="inline-flex[^"]*items-center gap-\[2px\]">/.exec(html2)?.[0] ?? '';
    expect(chip).toContain('min-w-0');
    expect(chip).toContain('max-w-full');
    const cell = /<span class="inline-block[^"]*text-ellipsis[^"]*" title=":a_really/.exec(html2)?.[0] ?? '';
    expect(cell).toContain('overflow-hidden');
  });
});

describe('the date chip', () => {
  it('shows as usual when no delete or reroll question is up (it waits only while one is)', () => {
    const row = /<div class="[^"]*text-\[var\(--aerie-text\)\][^"]*"/.exec(html)?.[0] ?? '';
    expect(row).not.toBe('');
    expect(row).not.toContain('invisible');
  });
});
