// The scroll area that holds the messages. Its bottom padding is the usual 1.5rem plus the room kept for what floats over it (--float-reserve, lib/float-reserve.ts):
// the pop-up and the voice line move the last messages up instead of covering them. Written for Sanctum.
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
