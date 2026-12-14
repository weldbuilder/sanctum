# Combining development branches

Work that is developed on separate branches is combined and tested in a throwaway checkout before anything reaches `main` or an
install. `scripts/integration-env.mjs` does it in one command:

```bash
node scripts/integration-env.mjs ../sanctum-integration feature/one feature/two --roundtrip
```

- **Where:** a new folder outside this checkout and outside the system temp folder (some setup tests treat temp as a sandbox): a git
  worktree at `--base` (default `origin/main`) on a local `integration/<time>` branch. Nothing is pushed.
- **Merging:** the branches are fetched from `origin` and merged in the order given. The first conflict stops the run, names the files and
  undoes that merge, so the worktree holds the branches before it.
- **Isolation:** the worktree gets its own `sanctum.yaml`: `isolated: true` (no production memory service is read or written, docs/CONFIGURATION.md
  "`revien`"), its database and files under `integration-data/`, the scheduler off, port 3399. It never reads an install's data folder, homes or `.env`.
- **Tests:** `npm run check` and `npm test` (`--no-test` skips them). Dependencies are this checkout's `node_modules`, linked; `--install` runs a
  clean `npm ci` instead (do that when the branches change the lockfile).
- **Upgrade and roll back (`--roundtrip`):** the base version makes a database (threads, messages, settings); the combined version opens a copy,
  keeps every row, adds its own tables and imports into it; the base version opens that copy again, reads the old and the imported threads, and
  writes. Each version also loads a config that has the newer keys. Files across a real update and roll back are covered by
  `scripts/upgrade-personal.test.mjs` (homes, data, secrets, config, plugins and tenants, byte for byte).
- **Afterwards:** `git worktree remove --force <dir>` and `git branch -D integration/<time>` (the script prints both).
