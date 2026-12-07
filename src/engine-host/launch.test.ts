import { afterEach, describe, expect, it } from 'vitest';
import { canonicalize } from 'org-protocol';
import type { LaunchedBySpec, LaunchSpec } from '@shared/engine/launch-spec';
import { LaunchSpecSchema } from '@shared/engine/launch-spec';
import type { AppSessionId } from '@shared/graph/ids';
import { parseJournalRow } from '@shared/wire/journal';
import { GATEWAY_KEYS } from '@shared/engine/route'; // P5 O7 M9
import { FULL_MAWS_TOOL_SET, withArtifacts, type MawsToolSet } from '@shared/maws/tool-set'; // board ticket 421
import {
  buildLaunch,
  launchHomeKeys,
  launchSminosHome,
  CHARTER_PIN,
  ENGINE_FLAGS,
  GATEWAY_AUTH_TOKEN,
  getBinaryConfig,
  LaunchSpecConflict,
  mergeFlagSettings,
  QUESTION_SHEET_ENV, // the question sheet's C5
  QUESTION_SHEET_FORM,
  RELAY_URL,
  setBinaryConfig,
  sheetBelowFloor, // board ticket 1114
  spawnMeta,
  tellModDir,
} from './launch';
import { MOD_FLOOR_ENGINE_VERSION, TESTED_ENGINE_VERSION } from './engine-compat'; // board ticket 1114: the sheet's floor

// W13: the binary probe's answer for a launch (launcher.ts passes it): a real path and its `--version`
const ENGINE_BIN = '/Users/u/.local/share/claude/versions/2.1.287';
const ENGINE_VERSION = '2.1.287';
const SPAWNER_PID = 4242; // the host that would spawn the plan (launcher.ts passes its own pid)
const OPTS = { relayUrl: RELAY_URL, bin: ENGINE_BIN, engineVersion: ENGINE_VERSION, spawnerPid: SPAWNER_PID };
const SETTINGS_FLAG = '--settings';

function spec(overrides: Partial<LaunchSpec> = {}): LaunchSpec {
  return LaunchSpecSchema.parse({
    appSessionId: 'app-1',
    cwd: '/tmp/maws-launch-test',
    additionalDirectories: [],
    model: null,
    effort: null,
    permissionMode: null,
    gateway: 'gateway',
    subagentModel: null,
    resume: null,
    sessionId: null,
    trust: null,
    mcpConfig: null,
    extraSettings: null,
    maxBudgetUsd: null,
    replay: null,
    inheritGrantsFrom: null, // C10
    ...overrides,
  });
}

// A login-shell capture as the owner's Mac would produce it from inside a Claude Code terminal: the shell's own
// exports, the gateway variables ClaudeUsage writes, the parent-session variables a child must never inherit, and
// noise that never reaches an engine.
const CAPTURED: Record<string, string> = {
  PATH: '/opt/homebrew/bin:/usr/bin:/bin',
  HOME: '/Users/owner',
  USER: 'owner',
  LOGNAME: 'owner',
  SHELL: '/bin/zsh',
  TMPDIR: '/var/folders/xx/T/',
  TZ: 'Asia/Seoul',
  LANG: 'en_US.UTF-8',
  LC_ALL: 'en_US.UTF-8',
  LC_CTYPE: 'UTF-8',
  SSH_AUTH_SOCK: '/private/tmp/agent.sock',
  XDG_CONFIG_HOME: '/Users/owner/.config',
  HOMEBREW_PREFIX: '/opt/homebrew',
  GIT_AUTHOR_NAME: 'Owner',
  GIT_DIR: '/somewhere/.git',
  GIT_WORK_TREE: '/somewhere',
  GIT_INDEX_FILE: '/somewhere/.git/index',
  CLAUDE_CONFIG_DIR: '/Users/owner/.claude',
  ANTHROPIC_DEFAULT_HAIKU_MODEL: 'gpt-5-mini',
  ANTHROPIC_BASE_URL: 'http://127.0.0.1:9999',
  ENABLE_TOOL_SEARCH: 'false',
  MCP_TIMEOUT: '30000',
  MCP_CONNECT_TIMEOUT_MS: '5000',
  MAX_THINKING_TOKENS: '8000',
  DISABLE_TELEMETRY: '1',
  OTEL_EXPORTER_OTLP_ENDPOINT: 'http://localhost:4318',
  // excluded whatever the capture holds
  CLAUDE_CODE_SESSION_ID: 'parent-session',
  CLAUDE_CODE_CHILD_SESSION: '1',
  CLAUDE_CODE_SESSION_ATTENDED: '1',
  CLAUDE_PID: '123',
  CLAUDE_CODE_MESSAGING_SOCKET: '/tmp/sock',
  CLAUDE_CODE_MESSAGING_TOKEN: 'tok',
  CLAUDE_CODE_EXECPATH: '/x/claude',
  CLAUDE_EFFORT: 'high',
  CLAUDECODE: '1',
  CLAUDE_CODE_SSE_PORT: '4444',
  CLAUDE_CODE_USER_DIALOG_TIMEOUT_MS: '1000',
  CLAUDE_CODE_ENTRYPOINT: 'cli',
  CMUX_SOCKET: '/tmp/cmux',
  NODE_OPTIONS: '--max-old-space-size=8192',
  ELECTRON_RUN_AS_NODE: '1',
  ELECTRON_NO_ATTACH_CONSOLE: '1',
  // never allowlisted
  AWS_SECRET_ACCESS_KEY: 'aws-secret',
  EDITOR: 'vim',
  TERM: 'xterm-256color',
};

const EXCLUDED_KEYS = [
  'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CODE_CHILD_SESSION', 'CLAUDE_CODE_SESSION_ATTENDED', 'CLAUDE_PID',
  'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_MESSAGING_TOKEN', 'CLAUDE_CODE_EXECPATH', 'CLAUDE_EFFORT',
  'CLAUDECODE', 'CLAUDE_CODE_SSE_PORT', 'CLAUDE_CODE_USER_DIALOG_TIMEOUT_MS', 'CMUX_SOCKET', 'NODE_OPTIONS',
  'ELECTRON_RUN_AS_NODE', 'ELECTRON_NO_ATTACH_CONSOLE', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE',
  'AWS_SECRET_ACCESS_KEY', 'EDITOR',
];

function settingsOf(args: string[]): Record<string, unknown> {
  const i = args.lastIndexOf(SETTINGS_FLAG);
  expect(i).toBeGreaterThan(-1);
  return JSON.parse(args[i + 1]!) as Record<string, unknown>;
}

describe('launch contract builds the X6 command line and environment', () => {
  it('names the relay by loopback URL and the fixed flag set', () => {
    expect(RELAY_URL).toBe('http://127.0.0.1:8641');
    expect(GATEWAY_AUTH_TOKEN).toBe('claudeusage-local-gateway');
    expect(ENGINE_FLAGS).toEqual([
      '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
      '--permission-prompt-tool', 'stdio', '--allow-dangerously-skip-permissions', '--include-partial-messages', '--forward-subagent-text',
      '--replay-user-messages', '--include-hook-events', '--setting-sources', 'user,project,local',
    ]);
  });

  it('starts args with exactly the §4.1 flag set, never passes --strict-mcp-config, and ends with --settings', () => {
    const plan = buildLaunch(spec(), CAPTURED, OPTS);
    expect(plan.bin).toBe(ENGINE_BIN);
    expect(plan.cwd).toBe('/tmp/maws-launch-test');
    expect(plan.args.slice(0, ENGINE_FLAGS.length)).toEqual(ENGINE_FLAGS);
    expect(plan.args).not.toContain('--strict-mcp-config');
    expect(plan.args.at(-2)).toBe(SETTINGS_FLAG);
    expect(settingsOf(plan.args)).toEqual({ dialogExpiry: 'never' });
    expect(plan.flagSettings).toEqual({ dialogExpiry: 'never' });
  });

  // the direct tell (the charter's Decision Log, 2026-11-24): the built-in mod's folder, beside the build
  it('passes the built-in tell mod with --plugin-dir when the launcher found it, and nothing when it did not', () => {
    const plan = buildLaunch(spec(), CAPTURED, { ...OPTS, tellMod: '/Applications/MAWS.app/Contents/Resources/mods/maws-tell' });
    const at = plan.args.indexOf('--plugin-dir');
    expect(plan.args.slice(at, at + 2)).toEqual(['--plugin-dir', '/Applications/MAWS.app/Contents/Resources/mods/maws-tell']);
    expect(plan.args.slice(0, ENGINE_FLAGS.length)).toEqual(ENGINE_FLAGS);
    expect(buildLaunch(spec(), CAPTURED, OPTS).args).not.toContain('--plugin-dir');
    expect(buildLaunch(spec(), CAPTURED, { ...OPTS, tellMod: null }).args).not.toContain('--plugin-dir');
  });

  it('finds the tell mod beside a packaged app\'s archive, or under a checkout\'s root', () => {
    expect(tellModDir('/Applications/MAWS.app/Contents/Resources/app.asar/out/main/engine-host.js')).toBe('/Applications/MAWS.app/Contents/Resources/mods/maws-tell');
    expect(tellModDir('/work/maws/out/main/engine-host.js')).toBe('/work/maws/mods/maws-tell');
  });

  it('places the optional flags in the stated order after the fixed set', () => {
    const plan = buildLaunch(
      spec({
        model: 'sonnet',
        permissionMode: 'auto',
        additionalDirectories: ['/a', '/b'],
        sessionId: '11111111-1111-4111-8111-111111111111' as LaunchSpec['sessionId'],
        mcpConfig: { mcpServers: { x: { command: 'node' } } },
        maxBudgetUsd: 0.5,
        effort: 'high',
      }),
      CAPTURED,
      OPTS,
    );
    expect(plan.args.slice(ENGINE_FLAGS.length)).toEqual([
      '--model', 'sonnet',
      '--permission-mode', 'auto',
      '--add-dir', '/a', '--add-dir', '/b',
      '--session-id', '11111111-1111-4111-8111-111111111111',
      '--mcp-config', JSON.stringify({ mcpServers: { x: { command: 'node' } } }),
      '--max-budget-usd', '0.5',
      '--disallowedTools', 'AskUserQuestion', '--allowedTools', 'mcp__maws__ask', // P2-C2: the app's initialize offers the maws server; P4-R7z: its ask tool alone allowed
      SETTINGS_FLAG, JSON.stringify({ dialogExpiry: 'never', effortLevel: 'high' }),
    ]);
    expect(plan.sessionId).toBe('11111111-1111-4111-8111-111111111111');
  });

  it('mints a UUID v4 --session-id and an eight-character base32 launchId when the spec pins neither', () => {
    const plan = buildLaunch(spec(), CAPTURED, OPTS);
    const i = plan.args.indexOf('--session-id');
    expect(i).toBeGreaterThan(-1);
    expect(plan.args[i + 1]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(plan.sessionId).toBe(plan.args[i + 1]);
    expect(plan.launchId).toMatch(/^[a-z2-7]{8}$/);
    expect(buildLaunch(spec(), CAPTURED, OPTS).launchId).not.toBe(plan.launchId);
  });

  it('never pins --session-id on a non-fork resume, pins a fork like a new session, and refuses a pinned id on a non-fork resume', () => {
    const resumed = buildLaunch(spec({ resume: { sessionId: 'abc' as LaunchSpec['sessionId'] & string, fork: false } }), CAPTURED, OPTS);
    expect(resumed.args).toContain('--resume');
    expect(resumed.args[resumed.args.indexOf('--resume') + 1]).toBe('abc');
    expect(resumed.args).not.toContain('--session-id');
    expect(resumed.args).not.toContain('--fork-session');
    expect(resumed.sessionId).toBe('abc');

    // a fork is pinned like a new session (C10's ask; SPEC 35.16.5: --session-id is accepted beside --resume with --fork-session)
    const forked = buildLaunch(spec({ resume: { sessionId: 'abc' as LaunchSpec['sessionId'] & string, fork: true }, sessionId: '22222222-2222-4222-8222-222222222222' as LaunchSpec['sessionId'] }), CAPTURED, OPTS);
    expect(forked.args.slice(ENGINE_FLAGS.length, ENGINE_FLAGS.length + 5)).toEqual(['--resume', 'abc', '--fork-session', '--session-id', '22222222-2222-4222-8222-222222222222']);
    expect(forked.sessionId).toBe('22222222-2222-4222-8222-222222222222');
    const mintedFork = buildLaunch(spec({ resume: { sessionId: 'abc' as LaunchSpec['sessionId'] & string, fork: true } }), CAPTURED, OPTS);
    const i = mintedFork.args.indexOf('--session-id');
    expect(mintedFork.args.slice(i - 3, i)).toEqual(['--resume', 'abc', '--fork-session']);
    expect(mintedFork.args[i + 1]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(mintedFork.sessionId).toBe(mintedFork.args[i + 1]);

    expect(() =>
      buildLaunch(spec({ resume: { sessionId: 'abc' as LaunchSpec['sessionId'] & string, fork: false }, sessionId: 'def' as LaunchSpec['sessionId'] & string }), CAPTURED, OPTS),
    ).toThrow(LaunchSpecConflict);
  });

  describe('environment', () => {
    it('for a gateway spec carries the D-19 variables and the host identity and lacks every excluded key', () => {
      const { env } = buildLaunch(spec({ subagentModel: 'haiku' }), CAPTURED, OPTS);
      expect(env).toMatchObject({
        ANTHROPIC_BASE_URL: RELAY_URL,
        ANTHROPIC_AUTH_TOKEN: GATEWAY_AUTH_TOKEN,
        ENABLE_TOOL_SEARCH: 'true',
        CLAUDE_CODE_FORK_SUBAGENT: 'true',
        CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING: '1',
        CLAUDE_CODE_ENTRYPOINT: 'sdk-ts',
        CLAUDE_CODE_SUBAGENT_MODEL: 'haiku',
        TERM: 'dumb',
      });
      for (const key of EXCLUDED_KEYS) expect(env, key).not.toHaveProperty(key);
    });

    // W13: MAWS's processes never race the user's own updater, whatever the capture holds
    it('sets DISABLE_AUTOUPDATER=1 under both gateway modes', () => {
      expect(buildLaunch(spec(), { ...CAPTURED, DISABLE_AUTOUPDATER: '0' }, OPTS).env.DISABLE_AUTOUPDATER).toBe('1');
      expect(buildLaunch(spec({ gateway: 'direct' }), CAPTURED, OPTS).env.DISABLE_AUTOUPDATER).toBe('1');
    });

    // C12 start: the host-facing wire option (C12 M5, the architect's ruling at M3): 2.1.283 sends
    // `system/session_state_changed` only under it, and the probe found nothing else in the launch changing
    // (spikes/protocol-probe/fixtures/pass3/launch-env-state-events.jsonl against launch-env-state-events-unset.jsonl).
    it('sets CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1 under both gateway modes, over any value the capture holds', () => {
      const captured = { ...CAPTURED, CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: '0' };
      expect(buildLaunch(spec(), captured, OPTS).env.CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS).toBe('1');
      expect(buildLaunch(spec({ gateway: 'direct' }), captured, OPTS).env.CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS).toBe('1');
    });
    // C12 end

    // P4-A2 (X35): the API streams a tool input's text only under this variable (the execution document's Surprise 10);
    // Desktop sets it for every session; MAWS sets it under both gateway modes and keeps an explicit value the owner's
    // environment carries
    it('sets CLAUDE_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING=1 under both gateway modes, keeping an explicit value from the capture', () => {
      expect(buildLaunch(spec(), CAPTURED, OPTS).env.CLAUDE_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING).toBe('1');
      expect(buildLaunch(spec({ gateway: 'direct' }), CAPTURED, OPTS).env.CLAUDE_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING).toBe('1');
      expect(buildLaunch(spec(), { ...CAPTURED, CLAUDE_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING: '0' }, OPTS).env.CLAUDE_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING).toBe('0');
    });

    // E1 start (P1 A-17; E0a Q4): the AskUserQuestion preview format is a launch variable only, and the owner's shell may
    // export another value under the CLAUDE_ prefix, so MAWS sets html at every launch over whatever the capture holds
    it('sets CLAUDE_CODE_QUESTION_PREVIEW_FORMAT=html under both gateway modes, over an inherited value', () => {
      expect(buildLaunch(spec(), CAPTURED, OPTS).env.CLAUDE_CODE_QUESTION_PREVIEW_FORMAT).toBe('html');
      const captured = { ...CAPTURED, CLAUDE_CODE_QUESTION_PREVIEW_FORMAT: 'markdown' };
      expect(buildLaunch(spec(), captured, OPTS).env.CLAUDE_CODE_QUESTION_PREVIEW_FORMAT).toBe('html');
      expect(buildLaunch(spec({ gateway: 'direct' }), captured, OPTS).env.CLAUDE_CODE_QUESTION_PREVIEW_FORMAT).toBe('html');
    });
    // E1 end

    // sminos membership (2026-10-18): the mark sminos admits a MAWS session by, whose sdk-ts entrypoint would otherwise
    // read as another tool's headless run. Its value is the engine's parent, the host that spawns the plan, so a copy a
    // capture holds (an inherited one) never stands in for it.
    it("sets SMNS_MEMBER to the spawner's pid under both gateway modes, over any value the capture holds", () => {
      const captured = { ...CAPTURED, SMNS_MEMBER: '999' };
      expect(buildLaunch(spec(), captured, OPTS).env.SMNS_MEMBER).toBe(String(SPAWNER_PID));
      expect(buildLaunch(spec({ gateway: 'direct' }), captured, OPTS).env.SMNS_MEMBER).toBe(String(SPAWNER_PID));
    });

    // P5-O12: the lane B marker sminos's bridge stands down on (observer mode), bound to the engine by SMNS_MEMBER
    it('sets MAWS_LANE=B under both gateway modes, over any value the capture holds', () => {
      const captured = { ...CAPTURED, MAWS_LANE: 'A' };
      expect(buildLaunch(spec(), captured, OPTS).env.MAWS_LANE).toBe('B');
      expect(buildLaunch(spec({ gateway: 'direct' }), captured, OPTS).env.MAWS_LANE).toBe('B');
    });

    // P5 O12 M11 (Interfaces §H): the spawner of a session a remote member spawned, beside the lane B marker, as the
    // canonical JSON sminos's record parses; only the spec names one, so a capture taken inside a MAWS-launched session
    // (a mawsd started from its shell) never hands that session's spawner to another
    it('sets MAWS_LAUNCHED_BY from spec.launchedBy under both gateway modes, over any value the capture holds, and never from the capture', () => {
      const launchedBy: LaunchedBySpec = { appSessionId: 'app-1' as AppSessionId, member: 'mem-a', device: 'dev-1', opId: 'op-0123456789abcdef', proofFile: '/p/sessions/launched-by/app-1.json' };
      const captured = { ...CAPTURED, MAWS_LAUNCHED_BY: JSON.stringify({ ...launchedBy, member: 'mallory' }) };
      for (const gateway of ['gateway', 'direct'] as const) {
        const { env } = buildLaunch(spec({ gateway, launchedBy }), captured, OPTS);
        expect(env.MAWS_LAUNCHED_BY).toBe(canonicalize(launchedBy));
        expect(JSON.parse(env.MAWS_LAUNCHED_BY!)).toEqual(launchedBy);
        expect(env).toMatchObject({ MAWS_LANE: 'B', SMNS_MEMBER: String(SPAWNER_PID) });
        expect(buildLaunch(spec({ gateway }), captured, OPTS).env).not.toHaveProperty('MAWS_LAUNCHED_BY');
      }
    });

    it('passes the allowlisted shell keys through, by name and by prefix', () => {
      const { env } = buildLaunch(spec(), CAPTURED, OPTS);
      expect(env).toMatchObject({
        PATH: CAPTURED.PATH, HOME: CAPTURED.HOME, USER: 'owner', LOGNAME: 'owner', SHELL: '/bin/zsh',
        TMPDIR: CAPTURED.TMPDIR, TZ: 'Asia/Seoul', LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8', LC_CTYPE: 'UTF-8',
        SSH_AUTH_SOCK: CAPTURED.SSH_AUTH_SOCK, XDG_CONFIG_HOME: CAPTURED.XDG_CONFIG_HOME,
        HOMEBREW_PREFIX: '/opt/homebrew', GIT_AUTHOR_NAME: 'Owner', CLAUDE_CONFIG_DIR: CAPTURED.CLAUDE_CONFIG_DIR,
        ANTHROPIC_DEFAULT_HAIKU_MODEL: 'gpt-5-mini', MCP_TIMEOUT: '30000', MCP_CONNECT_TIMEOUT_MS: '5000',
        MAX_THINKING_TOKENS: '8000', DISABLE_TELEMETRY: '1', OTEL_EXPORTER_OTLP_ENDPOINT: CAPTURED.OTEL_EXPORTER_OTLP_ENDPOINT,
      });
      expect(env).not.toHaveProperty('CLAUDE_CODE_SUBAGENT_MODEL');
    });

    it('for a direct spec drops the three gateway keys even when the capture holds them', () => {
      const { env, args } = buildLaunch(spec({ gateway: 'direct' }), CAPTURED, OPTS);
      expect(env).not.toHaveProperty('ANTHROPIC_BASE_URL');
      expect(env).not.toHaveProperty('ANTHROPIC_AUTH_TOKEN');
      expect(env).not.toHaveProperty('ENABLE_TOOL_SEARCH');
      expect(env.ANTHROPIC_DEFAULT_HAIKU_MODEL).toBe('gpt-5-mini');
      expect(settingsOf(args)).toEqual({ dialogExpiry: 'never', env: { ANTHROPIC_BASE_URL: '', ANTHROPIC_AUTH_TOKEN: '' } });
    });

    // P5 O7 M9 (reviewer-high re-review, the architect's rule): an older host gets legacy direct only where the credential
    // source and the endpoint are the machine route's, so legacy direct changes nothing but GATEWAY_KEYS: the provider
    // switches (CLAUDE_CODE_USE_BEDROCK, CLAUDE_CODE_USE_VERTEX) and the credential helpers (apiKeyHelper, awsAuthRefresh,
    // awsCredentialExport) reach the engine as on the machine route, which is what makes them no equivalence key
    it('for a direct spec changes only the gateway keys: the provider switches and credential helpers stand as on the machine route', () => {
      const captured = { ...CAPTURED, CLAUDE_CODE_USE_BEDROCK: '1', CLAUDE_CODE_USE_VERTEX: '1' };
      const helpers = { apiKeyHelper: '/opt/helpers/api-key', awsAuthRefresh: 'aws sso login --profile work', awsCredentialExport: '/opt/helpers/aws-credentials' };
      const extraSettings = { ...helpers, env: { CLAUDE_CODE_USE_BEDROCK: '1', CLAUDE_CODE_USE_VERTEX: '1' } };
      const direct = buildLaunch(spec({ gateway: 'direct', extraSettings }), captured, OPTS);
      const machine = buildLaunch(spec({ gateway: 'direct', route: 'machine', extraSettings }), captured, OPTS);
      expect(direct.env).toMatchObject({ CLAUDE_CODE_USE_BEDROCK: '1', CLAUDE_CODE_USE_VERTEX: '1' });
      for (const key of GATEWAY_KEYS) expect(direct.env).not.toHaveProperty(key);
      const { ANTHROPIC_BASE_URL: _url, ANTHROPIC_AUTH_TOKEN: _token, ENABLE_TOOL_SEARCH: _search, ...ungated } = machine.env;
      void _url;
      void _token;
      void _search;
      expect(direct.env).toEqual(ungated); // nothing else of the environment differs
      expect(direct.flagSettings).toEqual({ ...helpers, env: { CLAUDE_CODE_USE_BEDROCK: '1', CLAUDE_CODE_USE_VERTEX: '1', ANTHROPIC_BASE_URL: '', ANTHROPIC_AUTH_TOKEN: '' }, dialogExpiry: 'never' });
      expect(machine.flagSettings).toEqual({ ...extraSettings, dialogExpiry: 'never' });
      expect(settingsOf(direct.args)).toEqual(direct.flagSettings);
    });

    // P5 O7 M9 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, M9 "The route"): the machine route injects
    // nothing and blanks nothing, whatever the legacy field beside it says
    it.each(['gateway', 'direct'] as const)('for a machine spec (legacy %s) passes the captured ANTHROPIC_* and CLAUDE_* keys through, sets no gateway key and adds no settings env', (gateway) => {
      const captured = { ...CAPTURED, ANTHROPIC_AUTH_TOKEN: 'the-machines-own-token', CLAUDE_CODE_USE_BEDROCK: '1' };
      const plan = buildLaunch(spec({ gateway, route: 'machine' }), captured, OPTS);
      expect(plan.env).toMatchObject({
        ANTHROPIC_BASE_URL: 'http://127.0.0.1:9999', ANTHROPIC_AUTH_TOKEN: 'the-machines-own-token', ENABLE_TOOL_SEARCH: 'false',
        ANTHROPIC_DEFAULT_HAIKU_MODEL: 'gpt-5-mini', CLAUDE_CONFIG_DIR: CAPTURED.CLAUDE_CONFIG_DIR, CLAUDE_CODE_USE_BEDROCK: '1',
      });
      for (const key of EXCLUDED_KEYS) expect(plan.env).not.toHaveProperty(key); // a parent session's still never reach it
      expect(settingsOf(plan.args)).toEqual({ dialogExpiry: 'never' });
      expect(plan.flagSettings).toEqual({ dialogExpiry: 'never' });
      expect(plan).toMatchObject({ route: 'machine', gateway });
      expect(spawnMeta(plan, { appVersion: '0.0.0-test' })).toMatchObject({ gateway, route: 'machine' });
    });

    it('for a machine spec over a capture with no base URL sets none, and passes a caller env through unprotected', () => {
      const { ANTHROPIC_BASE_URL: _url, ENABLE_TOOL_SEARCH: _search, ...bare } = CAPTURED;
      void _url;
      void _search;
      const plan = buildLaunch(spec({ route: 'machine', extraSettings: { env: { FOO: 'bar' } } }), bare, OPTS);
      expect(plan.env).not.toHaveProperty('ANTHROPIC_BASE_URL');
      expect(plan.env).not.toHaveProperty('ANTHROPIC_AUTH_TOKEN');
      expect(plan.env).not.toHaveProperty('ENABLE_TOOL_SEARCH');
      expect(plan.flagSettings).toEqual({ env: { FOO: 'bar' }, dialogExpiry: 'never' });
    });

    it('reads `route` before the legacy field: a gateway or direct route launches as its legacy spec does, and records no route', () => {
      expect(buildLaunch(spec({ gateway: 'direct', route: 'gateway' }), CAPTURED, OPTS).env).toMatchObject({ ANTHROPIC_BASE_URL: RELAY_URL, ANTHROPIC_AUTH_TOKEN: GATEWAY_AUTH_TOKEN });
      const direct = buildLaunch(spec({ gateway: 'gateway', route: 'direct' }), CAPTURED, OPTS);
      expect(direct.env).not.toHaveProperty('ANTHROPIC_BASE_URL');
      expect(direct.gateway).toBe('direct');
      expect(direct).not.toHaveProperty('route'); // a plan names its route only on the machine route
      const legacy = spawnMeta(buildLaunch(spec(), CAPTURED, OPTS), { appVersion: '0.0.0-test' });
      expect(legacy).not.toHaveProperty('route'); // the row an older adopter reads stays as it was
    });

    it('is constructed, never inherited: a key process.env holds but the capture lacks is absent', () => {
      process.env.MAWS_LAUNCH_TEST_LEAK = 'leak';
      try {
        const { env } = buildLaunch(spec(), CAPTURED, OPTS);
        expect(env).not.toHaveProperty('MAWS_LAUNCH_TEST_LEAK');
        expect(env).not.toHaveProperty('EDITOR');
      } finally {
        delete process.env.MAWS_LAUNCH_TEST_LEAK;
      }
    });
  });

  describe('launch settings merge protects the X6 keys', () => {
    it('keeps a caller env key beside the two the host sets on a direct spec', () => {
      const extraSettings = { permissions: { ask: ['Bash(git log:*)'] }, env: { FOO: 'bar' } };
      const { args, flagSettings } = buildLaunch(spec({ gateway: 'direct', extraSettings }), CAPTURED, OPTS);
      const expected = {
        permissions: { ask: ['Bash(git log:*)'] },
        env: { FOO: 'bar', ANTHROPIC_BASE_URL: '', ANTHROPIC_AUTH_TOKEN: '' },
        dialogExpiry: 'never',
      };
      expect(settingsOf(args)).toEqual(expected);
      expect(flagSettings).toEqual(expected);
      expect(extraSettings.env).toEqual({ FOO: 'bar' }); // the caller's object is not mutated
    });

    it.each([
      ['dialogExpiry', 'gateway', { dialogExpiry: '5m' }, null],
      ['env.ANTHROPIC_BASE_URL', 'gateway', { env: { ANTHROPIC_BASE_URL: 'https://x' } }, null],
      ['env.ANTHROPIC_BASE_URL', 'direct', { env: { ANTHROPIC_BASE_URL: 'https://x' } }, null],
      ['env.ANTHROPIC_AUTH_TOKEN', 'gateway', { env: { ANTHROPIC_AUTH_TOKEN: 'x' } }, null],
      ['effortLevel', 'gateway', { effortLevel: 'low' }, 'high'],
    ] as const)('refuses %s from extraSettings under %s as a conflict naming the key', (key, gateway, extraSettings, effort) => {
      let caught: unknown;
      try {
        buildLaunch(spec({ gateway, extraSettings: extraSettings as Record<string, unknown>, effort }), CAPTURED, OPTS);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(LaunchSpecConflict);
      expect((caught as LaunchSpecConflict).key).toBe(key);
      expect((caught as LaunchSpecConflict).message).toContain(key);
    });

    it('lets a caller set effortLevel when effort is null, and passes other keys through untouched', () => {
      const merged = mergeFlagSettings(spec({ effort: null, extraSettings: { effortLevel: 'low', fileCheckpointingEnabled: true, enableWorkflows: true } }));
      expect(merged).toEqual({ effortLevel: 'low', fileCheckpointingEnabled: true, enableWorkflows: true, dialogExpiry: 'never' });
    });

    it('accepts a protected key whose value equals the host\'s own', () => {
      expect(mergeFlagSettings(spec({ extraSettings: { dialogExpiry: 'never' } }))).toEqual({ dialogExpiry: 'never' });
      expect(mergeFlagSettings(spec({ gateway: 'direct', extraSettings: { env: { ANTHROPIC_BASE_URL: '' } } }))).toEqual({
        dialogExpiry: 'never', env: { ANTHROPIC_BASE_URL: '', ANTHROPIC_AUTH_TOKEN: '' },
      });
    });
  });

  it('describes the spawn as a journal-ready meta row with env key names, never values', () => {
    const plan = buildLaunch(spec({ gateway: 'gateway' }), CAPTURED, OPTS);
    const frame = spawnMeta(plan, { appVersion: '0.0.0-test' });
    expect(frame).toMatchObject({
      event: 'spawn', bin: ENGINE_BIN, args: plan.args, cwd: plan.cwd, gateway: 'gateway',
      engineVersion: ENGINE_VERSION, appVersion: '0.0.0-test', charterPin: CHARTER_PIN, launchId: plan.launchId, sessionId: plan.sessionId,
    });
    expect(frame.envKeys).toEqual(Object.keys(plan.env).sort());
    expect(JSON.stringify(frame)).not.toContain(GATEWAY_AUTH_TOKEN);
    expect(() => parseJournalRow({ seq: 1, direction: 'meta', at: new Date().toISOString(), frame })).not.toThrow();
  });
});

// C11's ask (M5): one binary configuration per host, the owner's chosen path or null (W13: the installed Claude Code,
// which binary-info.ts resolves); the plan carries the probe's real path and version, and a built plan keeps them.
describe('binary configuration', () => {
  afterEach(() => setBinaryConfig({ binaryPath: null }));

  it('defaults to no chosen path', () => {
    expect(getBinaryConfig()).toEqual({ binaryPath: null });
  });

  it('puts the probe’s path and version in the plan and the spawn meta row; a built plan keeps its own', () => {
    const before = buildLaunch(spec(), CAPTURED, OPTS);
    const plan = buildLaunch(spec(), CAPTURED, { ...OPTS, bin: '/opt/claude/2.1.290', engineVersion: '2.1.290' });
    expect(plan.bin).toBe('/opt/claude/2.1.290');
    expect(plan.engineVersion).toBe('2.1.290');
    expect(spawnMeta(plan, { appVersion: 'x' })).toMatchObject({ bin: '/opt/claude/2.1.290', engineVersion: '2.1.290' });
    expect(before).toMatchObject({ bin: ENGINE_BIN, engineVersion: ENGINE_VERSION });
  });

  it('refuses a relative binary path: a chosen binary is named by absolute path', () => {
    expect(() => setBinaryConfig({ binaryPath: 'claude' })).toThrow(/absolute/);
    expect(getBinaryConfig().binaryPath).toBeNull();
  });
});

describe('LaunchSpecSchema', () => {
  it('is strict and typed as the X6 contract describes', () => {
    expect(() => LaunchSpecSchema.parse({ ...spec(), extra: 1 })).toThrow();
    expect(() => spec({ effort: 'ultra' as LaunchSpec['effort'] })).toThrow();
    expect(() => spec({ gateway: 'proxy' as LaunchSpec['gateway'] })).toThrow();
    expect(() => spec({ maxBudgetUsd: 0 })).toThrow();
    expect(() => spec({ trust: { accepted: false, directory: '/x' } as unknown as LaunchSpec['trust'] })).toThrow();
    expect(spec({ trust: { accepted: true, directory: '/x' } }).trust).toEqual({ accepted: true, directory: '/x' });
  });

  // P5 O12 M11: the spawner carries its five fields, no more (the sealed action stays in the proof file), none empty
  it('takes launchedBy as exactly its five non-empty fields', () => {
    const launchedBy: LaunchedBySpec = { appSessionId: 'app-1' as AppSessionId, member: 'mem-a', device: 'dev-1', opId: 'op-0123456789abcdef', proofFile: '/p/app-1.json' };
    expect(spec({ launchedBy }).launchedBy).toEqual(launchedBy);
    expect(() => spec({ launchedBy: { ...launchedBy, action: {} } as LaunchedBySpec })).toThrow();
    expect(() => spec({ launchedBy: { ...launchedBy, member: '' } })).toThrow();
  });
});

// P2-C start (2026-10-09): the to-human contract's two flags (the P2-C document, Design §2; Interfaces X6)
describe('the owner channel’s flags (P2-C)', () => {
  const CONTRACT = '# Messages to the human (MAWS to-human contract 1)\n\nbody';
  const tail = (args: string[]) => args.slice(ENGINE_FLAGS.length);

  it('emits --append-system-prompt and --system-prompt-snapshot off after --max-budget-usd and before --settings', () => {
    const plan = buildLaunch(spec({ maxBudgetUsd: 0.5, appendSystemPrompt: CONTRACT, systemPromptSnapshot: 'off' }), CAPTURED, { ...OPTS, declaresSystemPromptSnapshot: true });
    expect(tail(plan.args)).toEqual([
      '--session-id', plan.sessionId,
      '--max-budget-usd', '0.5',
      '--append-system-prompt', CONTRACT,
      '--system-prompt-snapshot', 'off',
      '--disallowedTools', 'AskUserQuestion', '--allowedTools', 'mcp__maws__ask', // P2-C2; P4-R7z
      SETTINGS_FLAG, JSON.stringify({ dialogExpiry: 'never' }),
    ]);
  });

  it('omits "off" for a binary that does not declare the flag, and keeps the append', () => {
    for (const declares of [false, undefined]) {
      const plan = buildLaunch(spec({ appendSystemPrompt: CONTRACT, systemPromptSnapshot: 'off' }), CAPTURED, { ...OPTS, declaresSystemPromptSnapshot: declares });
      expect(plan.args).not.toContain('--system-prompt-snapshot');
      expect(plan.args).toContain('--append-system-prompt');
    }
  });

  it('passes neither when the spec carries neither (absent or null)', () => {
    for (const keys of [{}, { appendSystemPrompt: null, systemPromptSnapshot: null }]) {
      const plan = buildLaunch(spec(keys), CAPTURED, { ...OPTS, declaresSystemPromptSnapshot: true });
      expect(plan.args).not.toContain('--append-system-prompt');
      expect(plan.args).not.toContain('--system-prompt-snapshot');
    }
  });

  it('passes "off" alone, without an append (a lane switched off on a session that recorded the contract)', () => {
    const plan = buildLaunch(spec({ systemPromptSnapshot: 'off' }), CAPTURED, { ...OPTS, declaresSystemPromptSnapshot: true });
    expect(tail(plan.args).slice(-8)).toEqual(['--system-prompt-snapshot', 'off', '--disallowedTools', 'AskUserQuestion', '--allowedTools', 'mcp__maws__ask', SETTINGS_FLAG, JSON.stringify({ dialogExpiry: 'never' })]);
    expect(plan.args).not.toContain('--append-system-prompt');
  });

  it('bounds the appended text to 16 384 characters and admits only "off" for the snapshot', () => {
    expect(() => spec({ appendSystemPrompt: '' })).toThrow();
    expect(() => spec({ appendSystemPrompt: 'x'.repeat(16_385) })).toThrow();
    expect(spec({ appendSystemPrompt: 'x'.repeat(16_384) }).appendSystemPrompt).toHaveLength(16_384);
    expect(() => spec({ systemPromptSnapshot: 'on' as unknown as 'off' })).toThrow();
  });
});
// P2-C end

// P2-C2 (the P2 spec's Decision Log 33): MAWS's own ask is the one ask where the launch offers the `maws` server
describe('the native ask withdrawn where the maws server is offered (P2-C2)', () => {
  const asks = (args: string[]) => args.flatMap((arg, k) => (arg === '--disallowedTools' ? [args[k + 1]] : []));

  it('passes --disallowedTools AskUserQuestion once on a launch whose initialize offers maws (the app’s own, by default)', () => {
    expect(asks(buildLaunch(spec(), CAPTURED, OPTS).args)).toEqual(['AskUserQuestion']);
    expect(asks(buildLaunch(spec(), CAPTURED, { ...OPTS, sdkMcpServers: ['maws'] }).args)).toEqual(['AskUserQuestion']);
    const plan = buildLaunch(spec(), CAPTURED, OPTS);
    expect(plan.args.slice(0, ENGINE_FLAGS.length)).toEqual([...ENGINE_FLAGS]); // --permission-prompt-tool stdio as it was
  });

  it('leaves the native ask, the only one, on a launch without the maws server', () => {
    expect(asks(buildLaunch(spec(), CAPTURED, { ...OPTS, sdkMcpServers: [] }).args)).toEqual([]);
    expect(asks(buildLaunch(spec(), CAPTURED, { ...OPTS, sdkMcpServers: ['other'] }).args)).toEqual([]);
  });

  it.each(['default', 'auto', 'plan'] as const)('lets the agent ask without a separate tool approval in %s mode, without granting other MAWS tools', (permissionMode) => {
    const allowed = (args: string[]) => {
      const start = args.indexOf('--allowedTools');
      if (start === -1) return [];
      const rest = args.slice(start + 1);
      const end = rest.findIndex((arg) => arg.startsWith('--'));
      return end === -1 ? rest : rest.slice(0, end);
    };
    // P4-R7z: the to-human plugin's message tool needs no entry (the plugin answers its calls; the engine asks nothing)
    expect(allowed(buildLaunch(spec({ permissionMode }), CAPTURED, OPTS).args)).toEqual(['mcp__maws__ask']);
    expect(allowed(buildLaunch(spec({ permissionMode }), CAPTURED, { ...OPTS, sdkMcpServers: [] }).args)).toEqual([]);
    expect(allowed(buildLaunch(spec({ permissionMode }), CAPTURED, { ...OPTS, sdkMcpServers: ['other'] }).args)).toEqual([]);
  });
});

// Board ticket 421 (docs/doperpowers/plans/2026-11-23-tool-choice.md, Interfaces §C; A2's and A3's launch half): the
// spec's set decides the two ask flags alone, and every launch's spawn row records the set it serves.
describe('the set of MAWS’s tools on the launch line and the spawn row (board ticket 421)', () => {
  const PINNED: Partial<LaunchSpec> = { sessionId: '33333333-3333-4333-8333-333333333333' as LaunchSpec['sessionId'] };
  const engineAsk: MawsToolSet = { ...FULL_MAWS_TOOL_SET, question: 'engine' };

  it('a spec with no set, or the full set, launches the line as it was, the two ask flags included', () => {
    const before = buildLaunch(spec(PINNED), CAPTURED, OPTS);
    expect(buildLaunch(spec({ ...PINNED, mawsTools: FULL_MAWS_TOOL_SET }), CAPTURED, OPTS).args).toEqual(before.args);
    expect(before.args.join(' ')).toContain('--disallowedTools AskUserQuestion --allowedTools mcp__maws__ask');
    expect(before.mawsTools).toEqual(FULL_MAWS_TOOL_SET);
  });

  it('the engine’s question tool: neither flag, and nothing else on the line moves', () => {
    const full = buildLaunch(spec(PINNED), CAPTURED, OPTS).args;
    const engine = buildLaunch(spec({ ...PINNED, mawsTools: engineAsk }), CAPTURED, OPTS).args;
    expect(engine).not.toContain('--disallowedTools');
    expect(engine).not.toContain('--allowedTools');
    expect(engine).not.toContain('mcp__maws__ask');
    expect(engine).toEqual(full.filter((arg) => !['--disallowedTools', 'AskUserQuestion', '--allowedTools', 'mcp__maws__ask'].includes(arg)));
  });

  it('a group switched off changes nothing on the line: the host lists the set, the engine is told nothing', () => {
    const full = buildLaunch(spec(PINNED), CAPTURED, OPTS).args;
    for (const mawsTools of [withArtifacts(FULL_MAWS_TOOL_SET, false), { ...FULL_MAWS_TOOL_SET, auxiliary: false }]) expect(buildLaunch(spec({ ...PINNED, mawsTools }), CAPTURED, OPTS).args).toEqual(full);
  });

  it('the spawn row records the set every launch serves, the full set included', () => {
    const chosen: MawsToolSet = { ...withArtifacts(FULL_MAWS_TOOL_SET, false), question: 'engine' };
    expect(spawnMeta(buildLaunch(spec(), CAPTURED, OPTS), { appVersion: 'x' }).mawsTools).toEqual(FULL_MAWS_TOOL_SET);
    const frame = spawnMeta(buildLaunch(spec({ mawsTools: chosen }), CAPTURED, OPTS), { appVersion: 'x' });
    expect(frame.mawsTools).toEqual(chosen);
    expect(() => parseJournalRow({ seq: 1, direction: 'meta', at: new Date().toISOString(), frame })).not.toThrow();
  });

  it('the spec refuses a set with documents but no artifacts', () => {
    expect(() => spec({ mawsTools: { ...FULL_MAWS_TOOL_SET, artifacts: false } })).toThrow(/documents and dashboards need artifacts/);
  });
});

// The question sheet's C5 (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md, F1, F2, F26, F31, F32, §R;
// A.n's, A.o's and A.p's launch at the unit level): a launch whose set's question tool is the engine's and whose spec names
// the sminos home carries MAWS_QUESTION_SHEET, `2:` and the id the launch runs under, and the spawn row names it among
// the environment's keys; no other launch has the key, whatever the capture holds. The full set's line above is untouched.
describe('a sheet launch: MAWS_QUESTION_SHEET (the question sheet’s C5)', () => {
  const HOME = '/tmp/maws-launch-test-sminos';
  const DEFAULT: Partial<LaunchSpec> = { mawsTools: { ...FULL_MAWS_TOOL_SET, question: 'engine' }, extraSettings: { env: { SMINOS_HOME: HOME } } };
  const capturedWith = { ...CAPTURED, MAWS_QUESTION_SHEET: '2:captured', SMINOS_HOME: '/tmp/captured-sminos' };
  const SHEET_OPTS = { ...OPTS, engineVersion: TESTED_ENGINE_VERSION }; // an engine at or above the sheet's floor (board ticket 1114)

  it('is the form and the session’s id, 2:<id>: the id minted for a spec that pins none (a prestart’s), else the pinned one', () => {
    expect(QUESTION_SHEET_ENV).toBe('MAWS_QUESTION_SHEET');
    expect(QUESTION_SHEET_FORM).toBe(2);
    const prestarted = buildLaunch(spec({ ...DEFAULT, sessionId: null }), CAPTURED, SHEET_OPTS);
    expect(prestarted.env.MAWS_QUESTION_SHEET).toBe(`2:${prestarted.sessionId}`);
    expect(prestarted.args[prestarted.args.indexOf('--session-id') + 1]).toBe(prestarted.sessionId);
    const pinned = buildLaunch(spec({ ...DEFAULT, sessionId: '44444444-4444-4444-8444-444444444444' as LaunchSpec['sessionId'] }), CAPTURED, SHEET_OPTS);
    expect(pinned.env.MAWS_QUESTION_SHEET).toBe('2:44444444-4444-4444-8444-444444444444');
  });

  it('names the resumed session on a resume, and a fork’s own pinned id on a fork', () => {
    const resumed = buildLaunch(spec({ ...DEFAULT, resume: { sessionId: '55555555-5555-4555-8555-555555555555' as LaunchSpec['sessionId'] & string, fork: false } }), CAPTURED, SHEET_OPTS);
    expect(resumed.env.MAWS_QUESTION_SHEET).toBe('2:55555555-5555-4555-8555-555555555555');
    const forked = buildLaunch(spec({ ...DEFAULT, resume: { sessionId: '55555555-5555-4555-8555-555555555555' as LaunchSpec['sessionId'] & string, fork: true }, sessionId: '66666666-6666-4666-8666-666666666666' as LaunchSpec['sessionId'] }), CAPTURED, SHEET_OPTS);
    expect(forked.env.MAWS_QUESTION_SHEET).toBe('2:66666666-6666-4666-8666-666666666666');
  });

  it('a Default launch’s environment and settings: the variable over any captured value, the home in the settings alone, and the spawn row’s keys naming it', () => {
    const plan = buildLaunch(spec({ ...DEFAULT, sessionId: null }), capturedWith, SHEET_OPTS);
    expect(plan.env.MAWS_QUESTION_SHEET).toBe(`2:${plan.sessionId}`);
    expect(plan.env).not.toHaveProperty('SMINOS_HOME'); // the home travels in the settings, never through the allowlist
    expect(settingsOf(plan.args)).toEqual({ dialogExpiry: 'never', env: { SMINOS_HOME: HOME } });
    const row = spawnMeta(plan, { appVersion: 'x' });
    expect(row.envKeys).toContain('MAWS_QUESTION_SHEET');
    expect(JSON.stringify(row)).not.toContain(`2:${plan.sessionId}`); // the row keeps names, never values
  });

  it('a session set to MAWS has neither variable, whatever the capture holds, and its line is the full set’s', () => {
    for (const mawsTools of [undefined, FULL_MAWS_TOOL_SET, { ...withArtifacts(FULL_MAWS_TOOL_SET, false), question: 'maws' as const }]) {
      const plan = buildLaunch(spec({ ...(mawsTools && { mawsTools }), sessionId: '33333333-3333-4333-8333-333333333333' as LaunchSpec['sessionId'] }), capturedWith, SHEET_OPTS);
      expect(plan.env).not.toHaveProperty('MAWS_QUESTION_SHEET');
      expect(plan.env).not.toHaveProperty('SMINOS_HOME');
      expect(spawnMeta(plan, { appVersion: 'x' }).envKeys).not.toContain('MAWS_QUESTION_SHEET');
      expect(plan.args.join(' ')).toContain('--disallowedTools AskUserQuestion --allowedTools mcp__maws__ask');
    }
    // and MAWS's ask with a home named anyway (no spine writes it there) is still no sheet launch
    expect(buildLaunch(spec({ extraSettings: { env: { SMINOS_HOME: HOME } } }), capturedWith, SHEET_OPTS).env).not.toHaveProperty('MAWS_QUESTION_SHEET');
  });

  it('a Default launch whose spec names no home has no variable: a sheet nobody could answer is not made', () => {
    for (const extraSettings of [null, { env: {} }, { env: { SMINOS_HOME: '' } }, { env: { CUA_BROWSER_BACKENDS: '/tmp/cua.sock' } }]) {
      const plan = buildLaunch(spec({ mawsTools: { ...FULL_MAWS_TOOL_SET, question: 'engine' }, extraSettings }), capturedWith, SHEET_OPTS);
      expect(plan.env, JSON.stringify(extraSettings)).not.toHaveProperty('MAWS_QUESTION_SHEET');
    }
  });

  // Board ticket 1114: below the sheet's floor (the built-in mods', which covers the mod API sminos's sheet calls) a sheet
  // launch is made without the sheet; everything else of its line is the sheet launch's
  it('an engine below the floor gets no variable and the same line otherwise; at the floor and above, or an unparsed version, the sheet', () => {
    expect(MOD_FLOOR_ENGINE_VERSION).toBe('2.1.328');
    const sheetSpec = spec({ ...DEFAULT, sessionId: '77777777-7777-4777-8777-777777777777' as LaunchSpec['sessionId'] });
    const at = (engineVersion: string) => buildLaunch(sheetSpec, capturedWith, { ...OPTS, engineVersion });
    for (const version of ['2.1.327', '2.1.312']) {
      const below = at(version);
      expect(below.env, version).not.toHaveProperty('MAWS_QUESTION_SHEET');
      expect(spawnMeta(below, { appVersion: 'x' }).envKeys).not.toContain('MAWS_QUESTION_SHEET');
      expect(below.args).toEqual(at(MOD_FLOOR_ENGINE_VERSION).args); // the engine's own question tool: neither ask flag, the home still named
      expect(below.args.join(' ')).not.toContain('--disallowedTools');
      expect(settingsOf(below.args)).toEqual({ dialogExpiry: 'never', env: { SMINOS_HOME: HOME } });
      expect(below.mawsTools.question).toBe('engine');
      expect(sheetBelowFloor(sheetSpec, version)).toBe(true);
    }
    for (const version of [MOD_FLOOR_ENGINE_VERSION, TESTED_ENGINE_VERSION, '2.2.0', 'dev']) {
      expect(at(version).env.MAWS_QUESTION_SHEET, version).toBe('2:77777777-7777-4777-8777-777777777777');
      expect(sheetBelowFloor(sheetSpec, version)).toBe(false);
    }
    // a launch that is no sheet launch is never one held below the floor
    expect(sheetBelowFloor(spec(), '2.1.312')).toBe(false);
    expect(sheetBelowFloor(spec({ mawsTools: { ...FULL_MAWS_TOOL_SET, question: 'engine' } }), '2.1.312')).toBe(false);
  });
});

it('disables paid tool summaries even when the login shell enables them', () => {
  const plan = buildLaunch(spec(), { ...CAPTURED, CLAUDE_CODE_EMIT_TOOL_USE_SUMMARIES: 'true' }, OPTS);
  expect(plan.env.CLAUDE_CODE_EMIT_TOOL_USE_SUMMARIES).toBe('false');
});

// P5 O16 M2: a hosted launch (D48's --await-initialize; Interfaces §C's environment)
// MAWS #974: the engine's sminos registers in the home MAWS's `release`, its `--end` and its held listing use, so every
// launch names it in its settings' env, where its argument list records it for an adopter; a sheet launch's own stands
describe('the sminos home on every launch (MAWS #974)', () => {
  it('names the home the launcher gives in the settings’ env, never the capture’s, and reads it back from the arguments', () => {
    const plan = buildLaunch(spec({ sessionId: null }), { ...CAPTURED, SMINOS_HOME: '/elsewhere' }, { ...OPTS, sminosHome: '/scratch/sminos' });
    expect(settingsOf(plan.args)).toMatchObject({ env: { SMINOS_HOME: '/scratch/sminos' } });
    expect(plan.env).not.toHaveProperty('SMINOS_HOME');
    expect(launchSminosHome(plan.args)).toBe('/scratch/sminos');
  });

  it('keeps a sheet launch’s own home, and names none where the launcher gives none', () => {
    const own = '/scratch/sheet-home';
    const sheet = buildLaunch(spec({ mawsTools: { ...FULL_MAWS_TOOL_SET, question: 'engine' }, extraSettings: { env: { SMINOS_HOME: own } }, sessionId: null }), CAPTURED, { ...OPTS, engineVersion: TESTED_ENGINE_VERSION, sminosHome: '/scratch/other' });
    expect(launchSminosHome(sheet.args)).toBe(own);
    expect(sheet.env.MAWS_QUESTION_SHEET).toBeDefined();
    expect(launchSminosHome(buildLaunch(spec({ sessionId: null }), CAPTURED, OPTS).args)).toBeNull();
  });

  // MAWS #1131: an adopted engine's home is proven only where its launch's settings name neither of sminos's variables
  it('reads which of sminos’s home variables the launch’s settings name, whatever their values', () => {
    expect(launchHomeKeys(buildLaunch(spec({ sessionId: null }), CAPTURED, OPTS).args)).toEqual([]);
    expect(launchHomeKeys(buildLaunch(spec({ sessionId: null }), CAPTURED, { ...OPTS, sminosHome: '/scratch/sminos' }).args)).toEqual(['SMINOS_HOME']);
    expect(launchHomeKeys(buildLaunch(spec({ sessionId: null, extraSettings: { env: { DAEMON_HOME: '' } } }), CAPTURED, OPTS).args)).toEqual(['DAEMON_HOME']);
    expect(launchHomeKeys(['--model', 'x'])).toEqual([]);
    expect(launchHomeKeys(['--settings', '/etc/claude/settings.json']), 'a settings file’s path is not read here').toBeNull();
    expect(launchHomeKeys(['--settings']), 'no value').toBeNull();
  });
});

describe('a launch under a session host (P5 O16 M2)', () => {
  it('passes --await-initialize right after the fixed flags only when the binary declares it', () => {
    expect(buildLaunch(spec(), CAPTURED, OPTS).args).not.toContain('--await-initialize');
    expect(buildLaunch(spec(), CAPTURED, { ...OPTS, declaresAwaitInitialize: false }).args).not.toContain('--await-initialize');
    const args = buildLaunch(spec(), CAPTURED, { ...OPTS, declaresAwaitInitialize: true }).args;
    expect(args.slice(0, ENGINE_FLAGS.length + 1)).toEqual([...ENGINE_FLAGS, '--await-initialize']);
  });

  it('sets MAWS_HOLDER_SOCKET to the gate\'s path over any value the capture holds, and never without a holder', () => {
    const captured = { ...CAPTURED, MAWS_HOLDER_SOCKET: '/elsewhere' };
    expect(buildLaunch(spec(), captured, { ...OPTS, holder: { gateSocket: '/p/supervisor/gate.sock' } }).env.MAWS_HOLDER_SOCKET).toBe('/p/supervisor/gate.sock');
    expect(buildLaunch(spec(), captured, OPTS).env).not.toHaveProperty('MAWS_HOLDER_SOCKET');
  });

  // P5 O17 M7 fix 4: the engine host takes MAWS_ENGINE_HOST_SPAWNER out of its own environment at start (spawner.ts);
  // should a capture still hold it, a hosted launch carries none of it
  it('never carries MAWS_ENGINE_HOST_SPAWNER into a hosted launch, whatever the capture holds', () => {
    const captured = { ...CAPTURED, MAWS_ENGINE_HOST_SPAWNER: 'mawsd' };
    expect(buildLaunch(spec(), captured, { ...OPTS, holder: { gateSocket: '/p/supervisor/gate.sock' } }).env).not.toHaveProperty('MAWS_ENGINE_HOST_SPAWNER');
  });
});
