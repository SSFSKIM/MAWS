// The person's stateful MCP servers (`engine.statefulMcpServers`; charter §4.4 as amended 2026-09-29) matched against
// what a live session reports (perf-under-load M14: docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M14's
// Decisions). Read by the engine host's hold (src/engine-host/budget.ts `hardReasons`) and by the copy that names it.

// Whether a server a session reports is one the person listed as stateful. A plugin's server is reported
// `plugin:<plugin>:<server>` when the plugin is installed and by its bare name when it is loaded from a folder
// (--plugin-dir), its source `plugin` either way; Settings' row suggests the reported form and a person may type either.
// So a listing in one form holds a server reported in the other: holding a server in an ambiguous case keeps its state,
// releasing it would lose it silently. A bare name whose source says it is not a plugin's (the person's own, `user`,
// `project`, `local`, or set at launch, `dynamic`, `sdk`) is matched exactly; an unreported or unfamiliar source keeps the
// cross-form hold. Exact otherwise, case included.
export function listedStateful(stateful: ReadonlySet<string>, server: { name: string; source: string | null }): boolean {
  const { name } = server;
  if (stateful.has(name)) return true;
  const own = pluginServer(name);
  if (own !== null) return stateful.has(own); // reported as an installed plugin's, listed bare
  if (server.source !== null && NOT_A_PLUGIN.has(server.source)) return false;
  for (const listed of stateful) if (pluginServer(listed) === name) return true; // reported bare, listed as a plugin's
  return false;
}

// The engine's sources of a server that is not a plugin's (spikes/protocol-probe/fixtures: init's `mcp_servers[].source`).
const NOT_A_PLUGIN: ReadonlySet<string> = new Set(['user', 'project', 'local', 'dynamic', 'sdk']);

// The server's own name in a plugin's `plugin:<plugin>:<server>` (a plugin's name has no colon; a server's may), else null.
function pluginServer(name: string): string | null {
  if (!name.startsWith('plugin:')) return null;
  const at = name.indexOf(':', 'plugin:'.length);
  return at < 0 ? null : name.slice(at + 1);
}
