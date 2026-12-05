// What a harness puts into one turn's prompt from memory: Revien's recall and the Mind's state line.
import { recallForPrompt, MEMORY_HEADER } from './revien.js';
import { wrapMemory } from './memory-text.js';
import { mindStateBlock } from './mind-client.js';
import { markInjected, mindStateFor } from './memory-state.js';

/** `historyLines` is the thread's tail the prompt already carries: recall leaves out what it says word for word.
 *  `rolling`: the prompt is rebuilt every turn and holds none of this, so each turn is given its memory and state line again.
 *  Otherwise a resumed `session` keeps them in its own context: a node is said once, the state line only when it changed. A new session
 *  (no `session`) holds nothing. `said(id)` records what this turn carried as held by session `id`: call it only once the turn finished there. */
export async function turnMemory(o: { threadId?: string; userContent: string; historyLines?: string[]; rolling: boolean; session?: string }): Promise<{ memoryBlock: string; mindBlock: string; said: (session: string) => void }> {
  const once = o.rolling ? undefined : { session: o.session, said: [] as string[] };
  const [memory, mind] = await Promise.all([
    recallForPrompt(o.userContent, o.threadId, { liveWindow: [...(o.historyLines ?? []), o.userContent].join('\n'), once }),
    mindStateBlock(),
  ]);
  const mindBlock = mindStateFor(o.threadId, o.session, mind, o.rolling);
  return { memoryBlock: memory ? wrapMemory(MEMORY_HEADER, memory) : '', mindBlock, said: (session) => { if (once) markInjected(o.threadId, session, once.said, mindBlock); } };
}
