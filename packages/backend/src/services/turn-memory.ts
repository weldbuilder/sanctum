// What a harness puts into one turn's prompt from memory: Revien's recall and the Mind's state line.
import { recallForPrompt, MEMORY_HEADER } from './revien.js';
import { wrapMemory } from './memory-text.js';
import { mindStateBlock } from './mind-client.js';
import { mindStateFor } from './memory-state.js';

/** The turn's two message ids (kept with its memory node so a removal can archive it) and where it came from. */
export interface TurnIds { userMessageId?: string; companionMessageId?: string; platform?: 'web' | 'discord' | 'telegram' | 'api' }

/** `historyLines` is the thread's tail the prompt already carries: recall leaves out what it says word for word.
 *  `rolling`: the prompt is rebuilt every turn and holds none of this, so each turn is given its memory and state line again.
 *  Otherwise a resumed session keeps them in its own context: a node is said once, the state line only when it changed. */
export async function turnMemory(o: { threadId?: string; userContent: string; historyLines?: string[]; rolling: boolean }): Promise<{ memoryBlock: string; mindBlock: string }> {
  const [memory, mind] = await Promise.all([
    recallForPrompt(o.userContent, o.threadId, { liveWindow: [...(o.historyLines ?? []), o.userContent].join('\n'), once: !o.rolling }),
    mindStateBlock(),
  ]);
  return { memoryBlock: memory ? wrapMemory(MEMORY_HEADER, memory) : '', mindBlock: mindStateFor(o.threadId, mind, o.rolling) };
}
