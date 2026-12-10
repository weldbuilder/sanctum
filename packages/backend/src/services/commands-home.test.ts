// The command list the person sees is read from the home itself (what the companion wrote), not from the copy a Claude run is handed.
import { afterAll, expect, it, vi } from 'vitest';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const home = mkdtempSync(join(tmpdir(), 'sanctum-cmdhome-'));
afterAll(() => rmSync(home, { recursive: true, force: true }));
vi.mock('../config.js', async (orig) => ({ ...(await orig<typeof import('../config.js')>()), getSanctumConfig: () => ({ agent: { cwd: home }, identity: {} }) }));

import { buildCommandRegistry } from './commands.js';

it('the template skills and a companion-written command are listed', () => {
  cpSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'companion-home', '.claude', 'skills'), join(home, '.claude', 'skills'), { recursive: true });
  mkdirSync(join(home, '.claude', 'commands'), { recursive: true });
  writeFileSync(join(home, '.claude', 'commands', 'tea.md'), '---\ndescription: Make tea\n---\nPut the kettle on for Sam.\n');
  const names = buildCommandRegistry().filter((c) => c.category !== 'builtin').map((c) => c.name).sort();
  expect(names).toEqual(['browser', 'story-shelf', 'tea']);
});
