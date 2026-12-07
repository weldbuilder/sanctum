import { describe, it, expect } from 'vitest';
import { cleanLayout, UI_LAYOUTS } from './ui.js';

describe('ui.layout', () => {
  it('is rooms or phone', () => {
    expect(UI_LAYOUTS).toEqual(['rooms', 'phone']);
    expect(cleanLayout('rooms')).toBe('rooms');
    expect(cleanLayout('phone')).toBe('phone');
    for (const bad of ['Phone', 'tablet', '', 1, null, undefined, {}]) expect(cleanLayout(bad)).toBeNull();
  });
});
