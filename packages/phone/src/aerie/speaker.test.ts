// Sanctum's message rows carry no companion id: a companion message with no speaker of its own is given the single companion's slug.
import { describe, it, expect, afterEach } from 'vitest';
import { speakerSlug, toPhoneMessage } from './adapter';
import { setSingleCompanionSlug, getSingleCompanionSlug } from '../lib/single-companion';
import type { AerieMessage } from './index';

const row = (over: Partial<AerieMessage> = {}): AerieMessage => ({
  id: 'm1', thread_id: 't', sequence: 1, role: 'companion', content: 'hello', content_type: 'text', platform: 'web', metadata: null,
  companion_id: null, reply_to_id: null, edited_at: null, original_content: null, created_at: '2026-01-01T00:00:00Z', delivered_at: null, read_at: null,
  ...over,
} as unknown as AerieMessage);

afterEach(() => setSingleCompanionSlug(null));

describe('speakerSlug', () => {
  it('uses the slug in the message metadata first', () => {
    expect(speakerSlug(row({ metadata: { companionSlug: 'second' } as any }), 'echo')).toBe('second');
  });
  it('then a usable companion_id', () => {
    expect(speakerSlug(row({ companion_id: 'second' } as any), 'echo')).toBe('second');
  });
  it('then the single companion\'s slug, for a companion message only', () => {
    expect(speakerSlug(row(), 'echo')).toBe('echo');
    expect(speakerSlug(row({ role: 'user' }), 'echo')).toBeUndefined();
    expect(speakerSlug(row({ role: 'system' }), 'echo')).toBeUndefined();
  });
  it('and nothing when no companion is known yet', () => {
    expect(speakerSlug(row(), null)).toBeUndefined();
  });
});

describe('the phone message', () => {
  it('names the single companion as the speaker once its slug is known, and not before', () => {
    expect(toPhoneMessage(row()).companionSlug).toBeUndefined();
    setSingleCompanionSlug('echo');
    expect(getSingleCompanionSlug()).toBe('echo');
    expect(toPhoneMessage(row()).companionSlug).toBe('echo');
    expect(toPhoneMessage(row({ metadata: { companionSlug: 'second' } as any })).companionSlug).toBe('second');
    expect(toPhoneMessage(row({ role: 'user' })).companionSlug).toBeUndefined();
  });
  it('an empty or missing slug clears it', () => {
    setSingleCompanionSlug('echo');
    setSingleCompanionSlug('');
    expect(getSingleCompanionSlug()).toBeNull();
    setSingleCompanionSlug(undefined);
    expect(getSingleCompanionSlug()).toBeNull();
  });
});
