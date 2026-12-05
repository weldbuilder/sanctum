// The starter identity ships with `<< ... >>` blanks and an HTML comment block that says how to fill them in. Setup records the starter as
// ratified, so nothing else says the blanks are still there: this finds them. Reading only; it never changes a file or what is ratified.
import { getSanctumConfig } from '../../config.js';
import { identityPlaceholders } from '../../../../../scripts/setup-lib.mjs';
import { readIdentity } from './source.js';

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
