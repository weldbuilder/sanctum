// Copyright 2026 Aerie Systems. Licensed under the Apache License 2.0. Porting code from here? Keep this line, and credit Aerie in your NOTICE file for this and anything ported before.
// Modified for Sanctum, 2026: icon only.
// A status's icon, drawn the way the phone draws every emoji.
import React from 'react';
import { cn } from '../lib/utils';
import type { CustomEmoji } from '../types';
import { ReactionGlyph } from './EmojiBrowser';

/** A status's icon: the emoji, their person custom one, or the fallback (a sigil) when none was picked. */
export function StatusIcon({ icon, fallback, customEmojis, className }: { icon: string | null | undefined; fallback?: string; customEmojis?: CustomEmoji[]; className?: string }) {
  const shown = icon || fallback;
  if (!shown) return null;
  return (
    <span className={cn('inline-flex items-center justify-center leading-none whitespace-nowrap', className)}>
      <ReactionGlyph text={shown} customEmojis={customEmojis} imgClassName="h-[1.1em] w-auto" />
    </span>
  );
}
