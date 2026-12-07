import { describe, it, expect } from 'vitest';
import { VOICE_END_NOTICES } from '@sanctum/shared';
import { transcriptionFromStatus, voiceEndedNotice } from './voiceSession';

describe('the notice when the server ends a recording', () => {
  it('the sentences carry no jargon, no blame and no raw text', () => {
    for (const t of Object.values(VOICE_END_NOTICES)) {
      expect(t).not.toMatch(/error|fail|invalid|exceed|timeout|server|websocket|you (did|should)/i);
    }
  });
});

describe('transcriptionFromStatus', () => {
  it('drops a reason it has no sentence for, and processing and complete carry none', () => {
    expect(transcriptionFromStatus({ status: 'error', error: 'x', reason: 'weird' }).reason).toBeNull();
    expect(transcriptionFromStatus({ status: 'error', error: 'x', reason: 'toString' }).reason).toBeNull();
    expect(transcriptionFromStatus({ status: 'error', error: 'x', reason: ['idle'] as never }).reason).toBeNull();
    expect(transcriptionFromStatus({ status: 'error', error: 'x', reason: { toString: () => 'idle' } as never }).reason).toBeNull();
    for (const bad of ['whatever', 'toString', 'constructor', '__proto__', 'hasOwnProperty']) expect(voiceEndedNotice(bad as never), bad).toBeNull();
    expect(transcriptionFromStatus({ status: 'processing' })).toEqual({ status: 'processing', text: null, error: null, reason: null });
    expect(transcriptionFromStatus({ status: 'complete', text: 'hi Sam' })).toEqual({ status: 'complete', text: 'hi Sam', error: null, reason: null });
  });
});
