// Copyright 2026 Aerie Systems. Licensed under the Apache License 2.0. Porting code from here? Keep this line, and credit Aerie in your NOTICE file for this and anything ported before.
// Modified for Sanctum, 2026: extracted from App.tsx.
// The scroll area that holds the messages: Aerie's <main> element from App.tsx, moved here so its bottom padding by the float reserve (--float-reserve, lib/float-reserve.ts)
// can be tested. The pop-up and the voice line move the last messages up instead of covering them.
import React from 'react';

/** The padding under the last message: the usual room, and the reserve while something floats over the list. */
export const LIST_BOTTOM_PADDING = 'calc(1.5rem + var(--float-reserve, 0px))';

export function MessageListFrame({ scrollRef, children }: { scrollRef: React.Ref<HTMLElement>; children?: React.ReactNode }) {
  return (
    <main ref={scrollRef} data-message-list="" style={{ paddingBottom: LIST_BOTTOM_PADDING }} className="aerie-wallpaper-text flex-1 overflow-y-auto overflow-x-hidden px-4 pt-6 pb-6 scrollbar-hide relative z-1">
      {children}
    </main>
  );
}
