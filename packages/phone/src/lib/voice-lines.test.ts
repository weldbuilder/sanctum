import { describe, it, expect } from 'vitest';
import { VOICE_END_NOTICES } from '@sanctum/shared';
import { plainVoiceError, isVoiceReason, MAX_RAW_VOICE_TEXT } from './voice-lines';

describe('the sentence is chosen by reason, never by the words of an error', () => {
  it('has one plain sentence for every reason', () => {
    const reasons = ['idle', 'too_long', 'busy', 'lost', 'too_fast', 'server_busy', 'no_audio', 'not_configured', 'no_speech', 'failed', 'mic_blocked', 'no_mic', 'connection', 'offline', 'start_failed', 'unsupported'] as const;
    const lines = reasons.map((r) => plainVoiceError('whatever the server wrote', r));
    expect(new Set(lines).size).toBe(reasons.length);
    for (const l of lines) { expect(l).not.toMatch(/whatever/); expect(l.length).toBeGreaterThan(20); expect(l).not.toMatch(/\b(you failed|your fault|you must|wrong)\b/i); }
  });
  it('the exact sentences the spec names', () => {
    expect(plainVoiceError('x', 'idle')).toBe('The recording stopped because no sound was arriving. Tap the mic to try again.');
    expect(plainVoiceError('x', 'offline')).toBe("You are offline, so voice typing can't start.");
  });
  it('a reason the rooms have a sentence for reads the same on the phone', () => {
    for (const [reason, sentence] of Object.entries(VOICE_END_NOTICES)) expect(plainVoiceError('x', reason), reason).toBe(sentence);
  });
  it('a dropped connection does not say that nothing was recorded', () => {
    expect(plainVoiceError('Nothing was recorded', 'connection')).not.toMatch(/nothing was recorded/i);
    expect(plainVoiceError(undefined, 'connection')).toMatch(/connection dropped/i);
  });
  it('without a reason: the server\'s own words if there are some and they are short, else a general line, and the same reason wins over any words', () => {
    expect(plainVoiceError('Short and plain.')).toBe('Short and plain.');
    expect(plainVoiceError('x'.repeat(MAX_RAW_VOICE_TEXT))).toBe('x'.repeat(MAX_RAW_VOICE_TEXT));
    const general = plainVoiceError('x'.repeat(MAX_RAW_VOICE_TEXT + 1));
    expect(general).not.toContain('xxx');
    expect(plainVoiceError('')).toBe(general);
    expect(plainVoiceError('   ')).toBe(general);
    expect(plainVoiceError(undefined, 'something-new')).toBe(general);
    expect(plainVoiceError('provider said no', 'failed')).not.toMatch(/provider/);
  });
  it('knows its reasons and nothing else', () => {
    expect(isVoiceReason('idle')).toBe(true);
    for (const x of ['', 'IDLE', 'toString', '__proto__', 7, null, undefined]) expect(isVoiceReason(x), String(x)).toBe(false);
  });
});
