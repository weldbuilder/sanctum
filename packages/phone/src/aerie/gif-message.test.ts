// A gif the companion sends is stored with no text and its address in the metadata; the phone shows it as the picture.
import { describe, it, expect } from 'vitest';
import { toPhoneMessage } from './adapter';
import type { AerieMessage } from './index';

const gif = (metadata: Record<string, unknown> | null, content = ''): AerieMessage => ({
  id: 'g1', thread_id: 't', sequence: 1, role: 'companion', content, content_type: 'gif', platform: 'web', metadata,
  companion_id: null, reply_to_id: null, edited_at: null, original_content: null, created_at: '2026-01-01T00:00:00Z', delivered_at: null, read_at: null,
} as unknown as AerieMessage);

describe('a gif message', () => {
  it('shows the picture at its https address', () => {
    const m = toPhoneMessage(gif({ gif_url: 'https://media.giphy.com/media/abc/giphy.gif', gif_title: 'Cat', source: 'giphy' }));
    expect(m.content).toContain('[IMG]:https://media.giphy.com/media/abc/giphy.gif');
  });
  it('shows text beside it when there is some, and nothing odd when there is none', () => {
    expect(toPhoneMessage(gif({ gif_url: 'https://x.example/y.gif' }, 'look')).content).toBe('look [IMG]:https://x.example/y.gif');
    expect(toPhoneMessage(gif({ gif_url: 'https://x.example/y.gif' })).content.trim()).toBe('[IMG]:https://x.example/y.gif');
  });
  it('never shows an address that is not https (it stays an empty bubble, as before)', () => {
    for (const url of ['http://x.example/y.gif', 'javascript:alert(1)', 'data:image/gif;base64,AAAA', '', 3, null]) {
      expect(toPhoneMessage(gif({ gif_url: url })).content, String(url)).toBe('');
    }
    expect(toPhoneMessage(gif(null)).content).toBe('');
  });
});
