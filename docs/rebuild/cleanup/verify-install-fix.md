SHIP

# Verify: bash/install-fix (root .npmrc `onnxruntime-node-install-cuda=skip`, .npmrc in the Dockerfile's first COPY)

Branch head 8b98588 on main b35834a. Linux x64, Node 22.23.5, npm 10.9.9 (plus npm 11.21.3 via npx). No code changed, nothing committed or pushed.

## Blockers

None found.

## Smaller findings

1. **The .npmrc comment is wrong in two places.**
   - It says "speech runtime". The only user of onnxruntime-node is `@huggingface/transformers` in `packages/backend/src/services/embeddings.ts`, which runs the local text-embedding model (all-MiniLM-L6-v2). Nothing in the tree uses it for speech.
   - It says "move to a … release whose install does not download". No such release exists for Linux x64. I read the install scripts of 1.21.1, 1.22.0, 1.23.2, 1.24.3, 1.30.0 and 1.31.1 from the registry:
     - 1.21.x downloads the GPU tarball from GitHub releases, which returns 404.
     - 1.22 and later download the CUDA libraries by default from NuGet (`Microsoft.ML.OnnxRuntime.Gpu.Linux`, 236 MB for 1.30.0; NuGet answered 200 from here).
   - Suggested wording: "the embeddings runtime", and "before then, find another way to skip it". Optional.
   - It says "on Linux". The download only happens on linux/x64, so linux/arm64 (which the image build also targets) is not affected.
2. **A person's own root `.npmrc` (read from code, and confirmed by calling the real functions):**
   - Downloaded-folder (tar) mode: an update now overwrites it with the repo's file. `.npmrc` is not in `protectedPaths`, and `archivePlan` puts it in the plan. The old file is kept in the rollback copy.
   - Git mode: an untracked `.npmrc` in the root makes the update refuse with "local changes: ?? .npmrc". Any untracked file did this before the fix too. But someone who worked around this exact bug with a local `.npmrc` is the likely case, and they have to delete theirs before updating.
   - Not worth a code change for this fix. Worth one line in release notes, if there are any.
3. **Some settings override the file (tested).** The variables `ONNXRUNTIME_NODE_INSTALL_CUDA=v12` or `npm_config_onnxruntime_node_install_cuda=v12`, or the command-line flag, all beat the project `.npmrc`. Those installs still 404, which is expected and correct. A user `~/.npmrc` with `v12` does NOT beat it: project config wins (tested).
4. **npm 11 adds a second warning.** It prints "Unknown env config" as well as "Unknown project config" when a parent npm passes the key down through the environment (for example `npm start` → updater → `npm ci`). This is cosmetic. `errorTail` skips `npm warn` lines.

## What held (ran)

| # | Case | Result |
|---|------|--------|
| 1 | Old install at origin/main, `ONNXRUNTIME_NODE_INSTALL_CUDA=skip npm ci` | ok (43 s) |
| 2 | **Negative control, tar mode:** old install's own `updater-core.mjs` `stageUpdate`, tarball of origin/main (no .npmrc), no ONNX env | stage `npm ci` failed: `Failed to download the binaries: 404` (bug reproduced through the updater) |
| 3 | **Tar mode end-to-end:** same old install, the real GitHub codeload tarball of `bash/install-fix` (fetched live, 18 MB), `stageUpdate` + `applyStaged`, no ONNX env | staged `npm ci` + build ok; `.npmrc` in `plan.files`; swapped; `.npmrc` and the new Dockerfile now in the root; `require('onnxruntime-node')` ok |
| 4 | **Git mode end-to-end:** clone of a local bare remote at main, fix pushed to the remote's main, old install's `updater-core` run under `npm exec -w packages/backend` (22 npm_* variables inherited, like the in-app updater under `npm start`), no ONNX env | `git fetch`, worktree stage, `npm ci` + build ok, `git merge --ff-only 8b985889`, swapped; tree clean; runtime loads |
| 5 | Real codeload tarball file list vs `git archive` of the fix | identical, `.npmrc` present (no `export-ignore`; no `.npmignore`; `.dockerignore` does not exclude it) |
| 6 | `npm rebuild onnxruntime-node` from the root / from `packages/backend` / `--prefix <root>` from /tmp / `-w packages/backend` | with the file: all exit 0, no download. Without the file: all four exit 1 with a 404. So the root .npmrc covers every invocation style in the tree |
| 7 | User `~/.npmrc` `v12` + project `skip` | `skip` wins |
| 8 | env `npm_config_…=v12`, or `ONNXRUNTIME_NODE_INSTALL_CUDA=v12` | overrides the file, 404 (expected) |
| 9 | npm 11.21.3: rebuild with / without the file | 0 / 1 (404); prints the warnings |
| 10 | `childEnv()` output under `npm exec -w` | strips only prefix/workspace/global keys; `npm_config_onnxruntime_node_install_cuda` passes through. This does not matter: the stage's own .npmrc is read (cases 3 and 4) |
| 11 | vitest `docker-entrypoint`, `updater-core`, `install` tests at the fix commit, in `unshare -Urn` | 83 passed, 1 skipped |
| 12 | `npm pack --dry-run` | `.npmrc` not packed; all four package.json files are `private: true`, so publish is impossible anyway |

## Install sites checked (read)

| Site | How it runs | Covered? |
|------|-------------|----------|
| `scripts/updater-core.mjs` `installDeps` | `npm ci` with cwd = stage, or the root on rollback | yes (cases 3, 4) |
| `install.sh` | `as_svc npm --prefix "$INSTALL_DIR" ci`, as the service user via `runuser`/`sudo -u -H env HOME=…`, which drops the caller's env | yes: `--prefix` reads the project .npmrc (case 6). Project config beats that user's userconfig (case 7, inferred for another uid) |
| `.github/workflows/ci.yml` | `npm ci` at the checkout root; ubuntu-latest and windows-latest | yes on Linux; Windows does not download (see below) |
| `.github/workflows/image.yml` | docker build, amd64 + arm64 | the Dockerfile copies .npmrc before `npm ci`; arm64 never downloads |
| Dockerfile stage 1 | `RUN npm ci` after `COPY package.json package-lock.json .npmrc ./` | yes. Stage 2 runs no npm (no prune or rebuild); it inherits /app, including .npmrc, which is harmless |
| README / UPGRADING / RESONANT / MODELS docs | `npm install` in the app folder | yes (root) |
| docs/HOSTING.md, docs/MULTI-TENANT.md | `npm ci` / `npm install` as the service user in the app folder | yes (root) |
| `deploy/sanctum.service` | `npm start` (no install) | n/a |
| `scripts/build.mjs`, `package.json` scripts | `npm run … --workspace=` (no install) | n/a |

No `--ignore-scripts` anywhere.

## Questions answered by reasoning (read, not run)

- **Windows / macOS.** The 1.21.0 `install.js` only downloads when `os.platform()==='linux' && os.arch()==='x64'`, or when the flag forces it. Elsewhere it exits 0, and `skip` exits 0 even earlier, so nothing changes. npm 10 says nothing about the unknown key; npm 11 warns.
- **Someone with an NVIDIA card.** I see no way they could have had CUDA working through this install while the file returns 404. A fresh `npm ci` without a skip setting fails outright. An old `node_modules` that still held the CUDA libraries is thrown away by the next `npm ci`, and every update runs one. And Sanctum never asks for CUDA: `embeddings.ts` sets no device, and transformers.js's Node default is `['cpu']` (read in `node_modules/@huggingface/transformers/src/backends/onnx.js`). So skipping costs nothing. Anyone who wants CUDA anyway can still override with the environment variable (case 8).
- **Smaller or more durable fix (ponytail).** The .npmrc line is the right rung. An `overrides` bump is worse:
  - transformers 3.8.1 pins onnxruntime-node 1.21.0 exactly, so overriding it means an untested runtime/API combination;
  - every newer release still downloads by default (236 MB from NuGet), so the same skip setting would be needed anyway;
  - moving to transformers 4.x (which uses 1.30.0) is a major upgrade for the same result.
  The key survives a future bump: 1.22+ still read `npm_config_onnxruntime_node_install_cuda=skip` as a fallback (read in 1.31.1's `install-utils.js`). The real limit is the one the comment names: npm 12 dropping unknown keys.

## Hygiene

Both commits (1b47be6, 8b98588) have author and committer exactly `Bash <339706802+weldbuilder@users.noreply.github.com>`. Each message is a subject only: no body, no trailers. The diff contains no personal names.

## Could not verify

- **Real `docker build`.** The docker client is installed but there is no daemon (`/var/run/docker.sock` is missing). I did not start one. The Dockerfile was checked by reading it, and through the passing `docker-entrypoint.test.mjs`.
- **`update.mjs` itself.** I drove `stageUpdate`/`applyStaged` from the old install's own `updater-core.mjs`, with `fetch` stubbed only for the version check (and, in tar mode, to hand over the real downloaded tarball). I did not run `node scripts/update.mjs`: after an update it runs `mind-check.js`, which probes the model. `update.mjs` adds only recovery and that line around `runUpdate`.
- **Git-mode negative control.** The tar-mode one (case 2) runs the same `installDeps`.
- **Whether the 404 is upstream or this sandbox's proxy.** Every onnxruntime release asset I probed (GPU, CPU, Windows, v1.21.0 to v1.31.1) returns 404 with `Server: github.com`, while a cli/cli release asset returns 302. That points to upstream, but I could not prove it.
- **A real inference run.** I loaded the binding only; the model download was not attempted.
- **Another uid.** `install.sh` running as a different user is inferred from the precedence tests, not run as another uid.
