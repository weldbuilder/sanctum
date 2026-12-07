// Discord's own syntax in a message (emotes, stickers) is shown as text. The phone never asks Discord's servers for a picture on its behalf.
import { describe, it, expect } from 'vitest';
import { parseMessageContent } from './message-content';

const parse = (content: string, via?: string) => parseMessageContent({ content, via }, undefined, () => null);

describe('Discord syntax in a message', () => {
  it('an emote shows its name, not a picture', () => {
    const c = parse('hi <:wave:123> and <a:spin:456>');
    expect(c.textContent).toBe('hi :wave: and :spin:');
    expect(c.textContent).not.toContain('discordapp');
  });
  it('a bridged sticker shows its name, not a picture from Discord', () => {
    const c = parse('<dsticker:Wave:99.png>', 'discord');
    expect(c.textContent).not.toContain('discordapp');
    expect(c.textContent).toContain('Wave');
  });
  it('mentions are still dropped', () => {
    expect(parse('<@123> hi <#456>', 'discord').textContent).toBe('hi');
  });
});
