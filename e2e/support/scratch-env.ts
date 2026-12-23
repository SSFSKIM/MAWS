// The environments the e2e runs start the app and a terminal engine with, as pure functions of the runner's environment
// (E11 W-E review m7; Decision Log 22): the scrub of every inherited CLAUDE* variable is pinned by
// test/support/scratch-env.test.ts. launch.ts and c12-prerun.ts add the side effects (the profile's directories, the
// login-shell capture) around them.
import { join } from 'node:path';
import { GATEWAY_AUTH_TOKEN, RELAY_URL } from '../../src/engine-host/launch';
import { withoutClaudeVariables } from '../../test/support/claude-env';

type Env = Record<string, string | undefined>;

// launchMaws's base environment over the profile `userData`: the runner's without its CLAUDE* variables (a parent Claude
// session's plugin dirs, ids, model and effort would reach every engine the app starts through the hosts' login-shell
// capture), nor the switches that turn the app into a dev-server client or a Node; the e2e mark, the profile, an empty
// engine store as the config home (C4 reads the config home the engine would, so the run never reads ~/.claude) and no
// ClaudeUsage data (C7: a directory that does not exist, so the status line never reads the owner's; statusline.spec.ts
// names its own copy). A test's `env`, applied by launchMaws afterwards, may still name a CLAUDE* variable on purpose.
// P5 O2 M2: the machine role is pinned to a laptop, so the engine host's idle release keeps the idle time main pushes
// (the e2e seam's included) on every runner: the mini and a VM read as servers, whose idle time is 24 hours.
// P5 O9 M5: `sminosHome`, a scratch sminos home, so lane A looks for terminal sessions' bridges there and never under
// the owner's ~/.claude/sminos (main refuses that home under a test runner, and lane A is off without one). Short, as a
// bridge's socket path must fit 103 bytes; launchMaws makes it under /tmp.
// P5 O7 M9 (m9-5, the architect's ruling): nor the runner's ANTHROPIC_* variables (a parent session's or the owner's
// shell's base URL, token and model aliases), which the machine route would read as the machine's own inference, so a
// scene's settings alone decide it; `keep` names any a spec needs from the runner, kept as the runner has them.
// The question sheet's C4 (T2): the sheet's local page forced off, and no port of the runner's, so a suite run from a
// shell that opted in (MAWS_SHEET_PAGE=1), beside a bundle an earlier build left, opens no port and takes no
// registration; the page's own rig is the one launcher that turns it on, with a scratch home and a port of its own.
// The Task Board's switch is pinned to its default (on, docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md):
// mawsd reads it from its environment before the login shell, which is the runner's, so a runner that set it off would
// lose the sidebar's Tasks row that the shell's walks count on.
export function launchEnvironment(runner: Env, userData: string, sminosHome?: string, keep: readonly string[] = []): Record<string, string> {
  const env = withoutClaudeVariables(runner);
  for (const key of Object.keys(env)) if (key.startsWith('ANTHROPIC_') && !keep.includes(key)) delete env[key];
  delete env.ELECTRON_RENDERER_URL;
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.SMINOS_HOME; // P5 O9 M5: the runner's, which may be the owner's
  delete env.DAEMON_HOME;
  delete env.SMINOS_RL10; // overrides the scratch MAWS_USER_DATA even after restart
  delete env.MAWS_SHEET_PORT; // the question sheet's C4 (T2)
  // perf-under-load: the load probe and the follow release's grace are the launch's own to set (e2e/support/load-scene.ts);
  // a runner's would switch the probe on in a launch recorded without it, or shorten the product's grace
  delete env.MAWS_LOAD_PROBE_DIR;
  delete env.MAWS_LOAD_PROBE_MS;
  delete env.MAWS_E2E_FOLLOW_RELEASE_MS;
  delete env.MAWS_E2E_INDEX_EVICT; // the transcript index's eviction seam: the follow-release launch's own to arm
  delete env.MAWS_E2E_FOLLOW_SHADOW; // the transcript index's shadow: the shadow launch's own; a runner's would answer every read twice
  return {
    ...env,
    MAWS_E2E: '1',
    MAWS_USER_DATA: userData,
    CLAUDE_CONFIG_DIR: join(userData, 'claude-config'),
    MAWS_CLAUDE_USAGE_DIR: join(userData, 'claude-usage'),
    MAWS_MACHINE_ROLE: 'laptop',
    MAWS_SHEET_PAGE: '0', // the question sheet's C4 (T2)
    MAWS_TASK_BOARD: '1', // the Task Board's default, so its sidebar row is drawn on every runner; a spec's `env` may turn it off
    ...(sminosHome !== undefined && { SMINOS_HOME: sminosHome }),
  };
}

// What a parent Claude or Electron process injects into a shell, beside the CLAUDE* variables already dropped.
const INJECTED = /^(CLAUDECODE|CLAUDE_CODE_(SESSION_ID|CHILD_SESSION|SESSION_ATTENDED|MESSAGING_SOCKET|MESSAGING_TOKEN|EXECPATH|ENTRYPOINT|SSE_PORT)|CLAUDE_PID|CLAUDE_EFFORT|ELECTRON_.*|NODE_OPTIONS|GIT_DIR|GIT_WORK_TREE|GIT_INDEX_FILE)$/;

// The terminal's environment for the pinned engine under the scratch home `config`: the base variables from the runner,
// the owner's login shell `loginShell` without anything a parent Claude or Electron process injects and without any
// CLAUDE* variable (the capture inherits the runner's, a parent Claude session's plugin dirs among them), then the
// scratch home, the relay and its marker token, and Haiku for subagents (spend); `extra` last.
export function terminalEnvironment(config: string, loginShell: Env, runner: Env, extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = { TERM: 'xterm-256color', LANG: runner.LANG ?? 'en_US.UTF-8' };
  for (const key of ['PATH', 'HOME', 'USER', 'SHELL', 'TMPDIR']) {
    const value = runner[key];
    if (value) env[key] = value;
  }
  for (const [key, v] of Object.entries(runner)) if (key.startsWith('ANTHROPIC_DEFAULT_') && v) env[key] = v;
  for (const [key, v] of Object.entries(withoutClaudeVariables(loginShell))) if (!INJECTED.test(key)) env[key] = v;
  env.TERM = 'xterm-256color';
  return { ...env, CLAUDE_CONFIG_DIR: config, ANTHROPIC_BASE_URL: RELAY_URL, ANTHROPIC_AUTH_TOKEN: GATEWAY_AUTH_TOKEN, CLAUDE_CODE_SUBAGENT_MODEL: 'haiku', ...extra };
}

// The engine's arguments for one `claude -p` exchange on `model` (printRun) and for an interactive terminal on `model`
// (ptyEngine); `args` follow (a resume, more flags).
export const printArgs = (prompt: string, model: string, args: string[] = []): string[] => ['-p', prompt, '--model', model, '--max-budget-usd', '0.5', '--output-format', 'stream-json', '--verbose', ...args];
export const ptyArgs = (model: string, args: string[]): string[] => ['--model', model, ...args];
