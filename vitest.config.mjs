import { fileURLToPath } from 'node:url';
import { defineConfig, configDefaults } from 'vitest/config';
export default defineConfig({
  resolve: {
    // The carried phone tests (packages/phone, from Aerie) are written for node:test and import the shared types by package name; vitest runs them as they are.
    alias: { 'node:test': fileURLToPath(new URL('./vitest.node-test.mjs', import.meta.url)), '@aerie/shared': fileURLToPath(new URL('./packages/phone/src/aerie-shared/index.ts', import.meta.url)),
      // The tests read the shared package's SOURCE, never its build: a stale packages/shared/dist cannot hide a regression (npm run check builds it for the type check).
      '@sanctum/shared': fileURLToPath(new URL('./packages/shared/src/index.ts', import.meta.url)) },
  },
  test: {
    // CI runners get starved when two PRs test at once: a test that takes 200 ms alone has hit vitest's 5 s default there. The budget is for the runner, not the test.
    testTimeout: 20_000,
    hookTimeout: 30_000, // setup that starts several tenants passes 10 s on a slow Windows runner
    setupFiles: [fileURLToPath(new URL('./vitest.setup.mjs', import.meta.url))],
    // Agent worktrees live under .claude/worktrees; a local `npm test` must never collect their suites.
    exclude: [...configDefaults.exclude, '**/.claude/**', '**/.update-stage/**', '**/.update-rollback/**', '**/.update-rollback.next/**'],
  },
});
