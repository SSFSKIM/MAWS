// The e2e runs' scratch environments drop every inherited CLAUDE* variable (E11 W-E review m7, Decision Log 22;
// e2e/support/scratch-env.ts): the app's launch and the C12 pre-run's terminal engine.
import { describe, expect, it } from 'vitest';
import { GATEWAY_AUTH_TOKEN, RELAY_URL } from '../../src/engine-host/launch';
import { launchEnvironment, printArgs, ptyArgs, terminalEnvironment } from '../../e2e/support/scratch-env';

// A runner inside a Claude session (Decision Log 22's list), with what must stay.
const PARENT_SESSION = {
  CLAUDE_CODE_PLUGIN_DIRS: '/Users/owner/.claude/mods/prompt-autosave',
  CLAUDE_CODE_SESSION_ID: 'parent-session',
  CLAUDE_CODE_SUBAGENT_MODEL: 'opus',
  CLAUDE_MODEL: 'opus',
  CLAUDE_CONFIG_DIR: '/Users/owner/.claude',
  CLAUDECODE: '1',
};
const RUNNER = { ...PARENT_SESSION, PATH: '/usr/bin', HOME: '/Users/owner', LANG: 'en_GB.UTF-8', ANTHROPIC_DEFAULT_HAIKU_MODEL: 'claude-haiku', UNSET: undefined };
const claudeKeys = (env: Record<string, string>) => Object.keys(env).filter((key) => key.startsWith('CLAUDE')).sort();

describe('launchEnvironment', () => {
  it("drops the runner's CLAUDE* variables and the dev and Node switches, and sets the profile's scratch config home", () => {
    const env = launchEnvironment({ ...RUNNER, ELECTRON_RENDERER_URL: 'http://localhost:5173', ELECTRON_RUN_AS_NODE: '1' }, '/tmp/maws-e2e-x');
    expect(env).toEqual({
      PATH: '/usr/bin', HOME: '/Users/owner', LANG: 'en_GB.UTF-8',
      MAWS_E2E: '1', MAWS_USER_DATA: '/tmp/maws-e2e-x', CLAUDE_CONFIG_DIR: '/tmp/maws-e2e-x/claude-config', MAWS_CLAUDE_USAGE_DIR: '/tmp/maws-e2e-x/claude-usage',
      MAWS_MACHINE_ROLE: 'laptop', // P5 O2 M2: the idle release keeps main's idle time on every runner
      MAWS_SHEET_PAGE: '0', // the question sheet's C4 (T2)
      MAWS_TASK_BOARD: '1', // the Task Board's default, whatever the runner's shell says
    });
  });

  // The Task Board's switch, pinned to its default (on since its B2 M5): the sidebar's Tasks row is drawn on every runner,
  // where the runner's own environment or login shell (which the spine reads) could otherwise turn it off
  it('pins the Task Board on, over a runner whose environment turns it off', () => {
    expect(launchEnvironment({ ...RUNNER, MAWS_TASK_BOARD: '0' }, '/tmp/maws-e2e-x').MAWS_TASK_BOARD).toBe('1');
  });

  // The question sheet's C4 (T2): a runner whose shell opted in to the sheet's page starts no daemon that serves it
  it('forces the sheet’s local page off and drops the runner’s port for it', () => {
    const env = launchEnvironment({ ...RUNNER, MAWS_SHEET_PAGE: '1', MAWS_SHEET_PORT: '47591' }, '/tmp/maws-e2e-x');
    expect(env.MAWS_SHEET_PAGE).toBe('0');
    expect(env.MAWS_SHEET_PORT).toBeUndefined();
  });

  // P5 O7 M9 (m9-5, the architect's ruling): the machine route reads whatever the machine's environment names, so the
  // hermetic launch names no runner's inference: no ANTHROPIC_* variable unless the spec keeps one by name
  it("drops the runner's ANTHROPIC_* variables, keeping only those the spec names", () => {
    const runner = { ...RUNNER, ANTHROPIC_BASE_URL: 'http://127.0.0.1:8641', ANTHROPIC_AUTH_TOKEN: 'runner-token', ANTHROPIC_DEFAULT_SONNET_MODEL: 'claude-sonnet' };
    expect(Object.keys(launchEnvironment(runner, '/tmp/maws-e2e-x')).filter((key) => key.startsWith('ANTHROPIC'))).toEqual([]);
    const kept = launchEnvironment(runner, '/tmp/maws-e2e-x', undefined, ['ANTHROPIC_DEFAULT_SONNET_MODEL', 'ANTHROPIC_MISSING']);
    expect(Object.entries(kept).filter(([key]) => key.startsWith('ANTHROPIC'))).toEqual([['ANTHROPIC_DEFAULT_SONNET_MODEL', 'claude-sonnet']]);
  });

  it('names a scratch sminos home in place of the runner’s (P5 O9 M5)', () => {
    const env = launchEnvironment({ ...RUNNER, SMINOS_HOME: '/Users/owner/.claude/sminos', DAEMON_HOME: '/Users/owner/.claude/sminos' }, '/tmp/maws-e2e-x', '/tmp/mws-x');
    expect(env.SMINOS_HOME).toBe('/tmp/mws-x');
    expect(env.DAEMON_HOME).toBeUndefined();
    expect(launchEnvironment({ ...RUNNER, SMINOS_HOME: '/Users/owner/.claude/sminos' }, '/tmp/maws-e2e-x').SMINOS_HOME).toBeUndefined();
  });

  // perf-under-load, Landing 3's review (scalpel-5#2): a launch sets the load probe and the release grace itself or not at
  // all, so a runner that exported them cannot switch the probe on in an arm recorded as probe-off, nor shorten the grace
  it("drops the runner's load probe switches, its release-grace override and the index's test switches", () => {
    const env = launchEnvironment({ ...RUNNER, MAWS_LOAD_PROBE_DIR: '/tmp/probe', MAWS_LOAD_PROBE_MS: '1000', MAWS_E2E_FOLLOW_RELEASE_MS: '20000', MAWS_E2E_INDEX_EVICT: '1', MAWS_E2E_FOLLOW_SHADOW: '1' }, '/tmp/maws-e2e-x');
    expect(env.MAWS_LOAD_PROBE_DIR).toBeUndefined();
    expect(env.MAWS_LOAD_PROBE_MS).toBeUndefined();
    expect(env.MAWS_E2E_FOLLOW_RELEASE_MS).toBeUndefined();
    expect(env.MAWS_E2E_INDEX_EVICT).toBeUndefined();
    expect(env.MAWS_E2E_FOLLOW_SHADOW).toBeUndefined();
  });
});

describe('terminalEnvironment', () => {
  const loginShell = { ...PARENT_SESSION, CLAUDE_EFFORT: 'high', CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS: '1', PATH: '/opt/homebrew/bin:/usr/bin', EDITOR: 'vim', NODE_OPTIONS: '--inspect', ELECTRON_RUN_AS_NODE: '1' };

  it("keeps none of the owner's CLAUDE* variables, from the runner or the login shell, and sets the scratch home, relay and Haiku subagents", () => {
    const env = terminalEnvironment('/tmp/maws-c12-prerun-x/claude-config', loginShell, RUNNER);
    expect(claudeKeys(env)).toEqual(['CLAUDE_CODE_SUBAGENT_MODEL', 'CLAUDE_CONFIG_DIR']);
    expect(env).toEqual({
      TERM: 'xterm-256color', LANG: 'en_GB.UTF-8', PATH: '/opt/homebrew/bin:/usr/bin', HOME: '/Users/owner', ANTHROPIC_DEFAULT_HAIKU_MODEL: 'claude-haiku', EDITOR: 'vim',
      CLAUDE_CONFIG_DIR: '/tmp/maws-c12-prerun-x/claude-config', ANTHROPIC_BASE_URL: RELAY_URL, ANTHROPIC_AUTH_TOKEN: GATEWAY_AUTH_TOKEN, CLAUDE_CODE_SUBAGENT_MODEL: 'haiku',
    });
  });

  it('adds what the caller names last (the teammate sitting’s switch)', () => {
    const env = terminalEnvironment('/tmp/scratch', loginShell, RUNNER, { CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS: '1' });
    expect(claudeKeys(env)).toEqual(['CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS', 'CLAUDE_CODE_SUBAGENT_MODEL', 'CLAUDE_CONFIG_DIR']);
  });
});

describe("the terminal engine's arguments", () => {
  it('run on the model the caller names', () => {
    expect(printArgs('hi', 'haiku')).toEqual(['-p', 'hi', '--model', 'haiku', '--max-budget-usd', '0.5', '--output-format', 'stream-json', '--verbose']);
    expect(printArgs('hi', 'sonnet', ['--resume', 's1']).slice(2, 4)).toEqual(['--model', 'sonnet']);
    expect(ptyArgs('haiku', ['--resume', 's1'])).toEqual(['--model', 'haiku', '--resume', 's1']);
  });
});
