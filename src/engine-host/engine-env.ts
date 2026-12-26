// What an engine process takes from the captured login-shell environment, and what the inference route sets on it (charter
// D-19, §7.2): one rule for a session's launch (launch.ts) and for the app's own one-shot call (src/main/pulls/account-engine.ts).
import { GATEWAY_KEYS, type Route } from '@shared/engine/route';

export const GATEWAY_AUTH_TOKEN = 'claudeusage-local-gateway'; // D-19: a non-secret marker; the relay substitutes the real token

const ALLOWED_KEYS = new Set([
  'PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'TZ', 'LANG', 'SSH_AUTH_SOCK',
  'ENABLE_TOOL_SEARCH', 'MCP_TIMEOUT', 'MCP_CONNECT_TIMEOUT_MS', 'MAX_THINKING_TOKENS',
]);
const ALLOWED_PREFIXES = ['LC_', 'XDG_', 'HOMEBREW_', 'GIT_', 'CLAUDE_', 'ANTHROPIC_', 'DISABLE_', 'OTEL_'];

// Excluded whatever the capture holds: what a parent Claude session injects into its children (pass 2 had to scrub
// them for a clean child), the git worktree pins, and the host's own runtime noise.
const EXCLUDED_KEYS = new Set([
  'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE',
  'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CODE_CHILD_SESSION', 'CLAUDE_CODE_SESSION_ATTENDED', 'CLAUDE_PID',
  'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_MESSAGING_TOKEN', 'CLAUDE_CODE_EXECPATH', 'CLAUDE_EFFORT', 'CLAUDECODE',
  'CLAUDE_CODE_SSE_PORT', 'CLAUDE_CODE_USER_DIALOG_TIMEOUT_MS', 'CLAUDE_CODE_ENTRYPOINT',
  'NODE_OPTIONS', 'ELECTRON_RUN_AS_NODE',
  'MAWS_LAUNCHED_BY', // P5 O12 M11: only the spec names a spawner (buildEnvironment)
]);
const EXCLUDED_PREFIXES = ['CMUX_', 'ELECTRON_'];

function isAllowed(key: string): boolean {
  if (EXCLUDED_KEYS.has(key) || EXCLUDED_PREFIXES.some((p) => key.startsWith(p))) return false;
  return ALLOWED_KEYS.has(key) || ALLOWED_PREFIXES.some((p) => key.startsWith(p));
}

/** The captured environment's part an engine may have. */
export const capturedEnvironment = (captured: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(captured).filter(([key]) => isAllowed(key)));

/** Puts `route` on an engine's environment. The machine route sets and deletes nothing of the gateway keys, so the
 * captured ANTHROPIC_* and CLAUDE_* keys reach the engine as the allowlist passed them, as in the terminal. */
export function routeEnvironment(env: Record<string, string>, route: Route, relayUrl: string): void {
  if (route === 'gateway') {
    env.ANTHROPIC_BASE_URL = relayUrl;
    env.ANTHROPIC_AUTH_TOKEN = GATEWAY_AUTH_TOKEN;
    env.ENABLE_TOOL_SEARCH = 'true';
  } else if (route === 'direct') {
    for (const key of GATEWAY_KEYS) delete env[key]; // `directSettings` does the rest (pass 2 verified)
  }
}

/** The direct route's `--settings` env, over a base URL the person's own settings hold. */
export const directSettings = (): Record<string, string> => ({ ANTHROPIC_BASE_URL: '', ANTHROPIC_AUTH_TOKEN: '' });
