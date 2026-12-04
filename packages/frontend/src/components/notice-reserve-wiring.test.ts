import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const read = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8');

describe('the message list reserves the composer notice', () => {
  it('adds --notice-reserve to both bottom paddings, defaulting to 0 so no notice changes nothing', () => {
    const css = read('./MessageList.tsx');
    expect(css).toContain('padding: 1.5rem 1rem calc(5.5rem + var(--notice-reserve, 0px));');
    expect(css).toContain('calc(6rem + env(safe-area-inset-bottom, 0px) + var(--notice-reserve, 0px))');
  });
  it('the composer watches its own notices', () => {
    expect(read('./Composer.tsx')).toContain('watchNoticeReserve(composerRef.current)');
  });
});
