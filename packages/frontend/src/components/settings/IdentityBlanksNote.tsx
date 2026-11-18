/** Settings, You & them: while the identity files still hold `<< ... >>` blanks, one line says so and quotes the first three. Nothing else changes. */
import React, { useEffect } from 'react';
import { useSetupStatus } from '../../store/setupStatus';
import { SetupDot } from '../SetupDot';
import { identityLine } from '../../lib/setupStatus';

export function IdentityBlanksNote() {
  const items = useSetupStatus((s) => s.items);
  useEffect(() => { void useSetupStatus.getState().refresh(true); }, []);
  const line = identityLine(items);
  if (!line) return null;
  return (
    <p className="identity-blanks-note" role="status">
      <SetupDot state="needs_setup" decorative />{' '}{line.hint}{line.quoted.length > 0 && <> First blanks: {line.quoted.join(', ')}.</>}
      <style>{`
        .identity-blanks-note { margin: 0.75rem 0 0.25rem; font-size: 0.8125rem; line-height: 1.45; color: var(--status-warning-text); }
      `}</style>
    </p>
  );
}
