// The first import of main.tsx: the companion scope (lib/companion-scope.ts) is in place before any other module runs.
import { installCompanionScope } from './companion-scope';

if (typeof window !== 'undefined') installCompanionScope(window);
