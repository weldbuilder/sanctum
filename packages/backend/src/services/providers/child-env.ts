// The environment every provider child process (Claude Code, Codex) starts from.
// MIND_API_KEY is the Mind's bearer; the backend calls the Mind, a child never does (dsh's allowlist
// already leaves it out). Names are matched case-insensitively: Windows environment keys are case-insensitive, so `Mind_Api_Key`
// in process.env is the same variable.
// Added on top, to narrow what a git command a child runs by itself in the companion's home can start (not everything a repository's config
// can name: filters and an external diff still run, which is why consent/tools.ts gates writes into a .git):
//   CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS  the Claude CLI skips its git status at session start (and its git instructions)
//   GIT_OPTIONAL_LOCKS=0                  `git status` does not rewrite the index, so no index hook runs
//   core.fsmonitor=false                  `git status` does not start the command this names
//   safe.bareRepository=explicit          a folder that only looks like a bare repository (HEAD, objects/, refs/, config) is not opened as one
//   log.showSignature=false               `git log` does not start the signature program
// The three are passed as command-line config (GIT_CONFIG_COUNT), which overrides a repository's own config. The companion's own git use
// through the gated shell keeps everything else (its hooks, filters, signing, credentials).
const WITHHELD = new Set(['MIND_API_KEY']);
const GIT_LOCK: Array<[string, string]> = [['core.fsmonitor', 'false'], ['safe.bareRepository', 'explicit'], ['log.showSignature', 'false']];

/** `base` (default process.env) as a plain copy, without the backend's own secrets, with the git lock above. */
export function childEnv<T extends Record<string, string | undefined> = NodeJS.ProcessEnv>(base: T = process.env as unknown as T): T {
  const env: Record<string, string | undefined> = { ...base };
  for (const name of Object.keys(env)) if (WITHHELD.has(name.toUpperCase())) delete env[name];
  const n = Number(env.GIT_CONFIG_COUNT) || 0; // after any config the operator already passes this way
  GIT_LOCK.forEach(([k, v], i) => { env[`GIT_CONFIG_KEY_${n + i}`] = k; env[`GIT_CONFIG_VALUE_${n + i}`] = v; });
  Object.assign(env, { GIT_CONFIG_COUNT: String(n + GIT_LOCK.length), GIT_OPTIONAL_LOCKS: '0', CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS: '1' });
  return env as T;
}
