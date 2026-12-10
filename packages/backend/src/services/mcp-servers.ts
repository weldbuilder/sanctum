import { existsSync } from 'node:fs';
import { readOwnText } from '../tenancy/own-files.js';
import { mindRootFrom } from './mind-client.js';
import { mcpServerName } from './consent/tools.js';

type Servers = Record<string, Record<string, unknown>>;

/** The MCP servers a companion runs with: the entries of .mcp.json, then `builtIns` (name → url: the servers Sanctum registers itself, with its
 *  internal-token `headers`). Also the names that are NOT outside servers, decided by how an entry got here and never by what it is called:
 *  a built-in Sanctum registered (or a hand-written entry that points at the same url), and the first entry that is the Mind (its url root is
 *  `mindRoot`, the root Settings → Mind resolved). A hand-written entry that merely carries a built-in's name is outside, and Sanctum's own then stays unregistered. */
export function loadMcpServers(path: string, builtIns: Record<string, string>, headers: Record<string, string>, mindRoot?: string): { servers: Servers; own: Set<string> } {
  const servers: Servers = {};
  const own = new Set<string>();
  try {
    const entries = existsSync(path) ? (JSON.parse(readOwnText(path)).mcpServers ?? {}) as Record<string, any> : {};
    const seen = new Set<string>();
    for (const [name, c] of Object.entries(entries)) {
      // Two entries the SDK would write the same way ("a b" and "a_b") cannot be told apart in a tool's name either: only the first is loaded.
      if (seen.has(mcpServerName(name))) { console.warn(`.mcp.json entry "${name}" was not loaded: another entry is already written "${mcpServerName(name)}" by the SDK. Rename it.`); continue; }
      seen.add(mcpServerName(name));
      // A tool is called mcp__<server>__<tool>: with `__` in the server's name the two cannot be told apart, so such an entry is not loaded.
      if (mcpServerName(name).includes('__')) { console.warn(`.mcp.json entry "${name}" was not loaded: a server name may not contain a double underscore (as the SDK writes it: "${mcpServerName(name)}"). Rename it.`); continue; }
      if (c.type === 'url' || c.type === 'http') servers[name] = { type: 'http', url: c.url, headers: c.headers };
      else if (c.type === 'sse') servers[name] = { type: 'sse', url: c.url, headers: c.headers };
      else if (!c.type || c.type === 'stdio') servers[name] = { command: c.command, args: c.args, env: c.env };
    }
    const mind = Object.entries(entries).find(([n, c]) => n in servers && mindRoot && typeof c.url === 'string' && mindRootFrom(c.url) === mindRoot);
    if (mind) own.add(mind[0]);
    if (Object.keys(entries).length) console.log(`Loaded ${Object.keys(servers).length} MCP servers from .mcp.json: ${Object.keys(servers).join(', ')}`);
  } catch (err) {
    console.warn('Failed to load .mcp.json:', err instanceof Error ? err.message : err);
  }
  for (const [name, url] of Object.entries(builtIns)) {
    const same = Object.entries(servers).find(([, s]) => s.url === url);
    if (same) own.add(same[0]);
    else if (!servers[name]) { servers[name] = { type: 'http', url, headers }; own.add(name); }
  }
  return { servers, own };
}
