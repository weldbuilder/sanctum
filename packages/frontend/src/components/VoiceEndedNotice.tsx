import React from 'react';
import { voiceEndedNotice, type VoiceEndReason } from './voiceSession';

/** The short sentence shown when the server ended a recording. Same element and class as the composer's other notices. */
export function VoiceEndedNotice({ reason }: { reason: VoiceEndReason | null | undefined }) {
  const text = voiceEndedNotice(reason);
  if (!text) return null;
  return <div className="upload-error" role="status" data-testid="voice-ended-notice">{text}</div>;
}
