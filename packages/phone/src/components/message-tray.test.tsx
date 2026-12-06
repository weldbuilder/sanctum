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
