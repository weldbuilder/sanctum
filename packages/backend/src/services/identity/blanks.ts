// The starter identity ships with `<< ... >>` blanks and an HTML comment block that says how to fill them in. Setup records the starter as
// ratified, so nothing else says the blanks are still there: this finds them. Reading only; it never changes a file or what is ratified.
import { getSanctumConfig } from '../../config.js';
import { HTML_COMMENT, readIdentity } from './source.js';

/** The `<< ... >>` blanks in `text`, as written (spaces trimmed inside the marks), in order. Comment blocks are not looked into. */
export function identityPlaceholders(text: string): string[] {
  // Not looked into: comment blocks (instructions), fenced code and inline code (an example of the `<< >>` mark is not a blank).
  const body = text.replace(HTML_COMMENT, '').replace(/```[\s\S]*?(```|$)/g, '').replace(/`[^`\n]*`/g, '');
  const out: string[] = [];
  for (const m of body.matchAll(/<<\s*([^<>\n][^\n]*?)\s*>>/g)) out.push(m[1].trim() || '...');
  return out;
}

/** Every blank in the identity files of the running home, as `file: text`; null when there is no identity folder to read. */
export function identityBlanksNow(): string[] | null {
  try {
    const set = readIdentity(getSanctumConfig().agent.cwd);
    const out: string[] = [];
    for (const f of set.files) for (const p of identityPlaceholders(f.text)) out.push(p);
    return out;
  } catch {
    return null;
  }
}
