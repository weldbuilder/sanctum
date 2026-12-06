// What a harness puts into one turn's prompt from memory: Revien's recall and the Mind's state line.
import { recallForPrompt, MEMORY_HEADER } from './revien.js';
import { wrapMemory } from './memory-text.js';
import { mindStateBlock } from './mind-client.js';

/** Both go into every turn's prompt: a resumed session may have compacted away what it was given before, and nothing reports that.
 *  `historyLines` is the thread's tail the prompt already carries: recall leaves out what it says word for word. */
export async function turnMemory(o: { threadId?: string; userContent: string; historyLines?: string[] }): Promise<{ memoryBlock: string; mindBlock: string }> {
  const [memory, mindBlock] = await Promise.all([
    recallForPrompt(o.userContent, o.threadId, { liveWindow: [...(o.historyLines ?? []), o.userContent].join('\n') }),
    mindStateBlock(),
  ]);
  return { memoryBlock: memory ? wrapMemory(MEMORY_HEADER, memory) : '', mindBlock };
}
