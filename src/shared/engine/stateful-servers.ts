// The person's stateful MCP servers (`engine.statefulMcpServers`; charter §4.4 as amended 2026-09-29) matched against
// what a live session reports (perf-under-load M14: docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M14's
// Decisions). Read by the engine host's hold (src/engine-host/budget.ts `hardReasons`) and by the copy that names it.

// Whether a server a session reports is one the person listed as stateful. A plugin's server is reported
// `plugin:<plugin>:<server>` when the plugin is installed and by its bare name when it is loaded from a folder
// (--plugin-dir); Settings' row suggests the reported form and a person may type either. So a listing in one form holds a server reported in the other: holding a
// server in an ambiguous case keeps its state, releasing it would lose it silently. Exact otherwise, case included.
export function listedStateful(stateful: ReadonlySet<string>, name: string): boolean {
  if (stateful.has(name)) return true;
  const server = pluginServer(name);
  if (server !== null) return stateful.has(server); // reported as an installed plugin's, listed bare
  for (const listed of stateful) if (pluginServer(listed) === name) return true; // reported bare, listed as a plugin's
  return false;
}

// The server's own name in a plugin's `plugin:<plugin>:<server>` (a plugin's name has no colon; a server's may), else null.
function pluginServer(name: string): string | null {
  if (!name.startsWith('plugin:')) return null;
  const at = name.indexOf(':', 'plugin:'.length);
  return at < 0 ? null : name.slice(at + 1);
}
