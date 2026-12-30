import { afterEach, describe, expect, it } from 'vitest';
import { canonicalize } from 'org-protocol';
import type { LaunchedBySpec, LaunchSpec } from '@shared/engine/launch-spec';
import { LaunchSpecSchema } from '@shared/engine/launch-spec';
import type { AppSessionId } from '@shared/graph/ids';
import { parseJournalRow } from '@shared/wire/journal';
import { FULL_MAWS_TOOL_SET, withArtifacts, type MawsToolSet } from '@shared/maws/tool-set'; // board ticket 421
import {
  buildLaunch,
  launchSminosHome,
  CHARTER_PIN,
  ENGINE_FLAGS,
  GATEWAY_AUTH_TOKEN,
  getBinaryConfig,
  LaunchSpecConflict,
  QUESTION_SHEET_ENV, // the question sheet's C5
  QUESTION_SHEET_FORM,
  RELAY_URL,
  setBinaryConfig,
  sheetBelowFloor, // board ticket 1114
  spawnMeta,
  tellModDir,
  argvOf,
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
      // the login shell's own values of the host's options, which the allowlist passes: the host's win
      const shell = {
        CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: '0', CLAUDE_CODE_QUESTION_PREVIEW_FORMAT: 'markdown', CLAUDE_CODE_EMIT_TOOL_USE_SUMMARIES: 'true',
        CLAUDE_CODE_NOTIFICATIONS_HOST: 'true', DISABLE_AUTOUPDATER: '0',
      };
      const { env } = buildLaunch(spec({ subagentModel: 'haiku' }), { ...CAPTURED, ...shell }, OPTS);
      expect(env).toMatchObject({
        ANTHROPIC_BASE_URL: RELAY_URL,
        ANTHROPIC_AUTH_TOKEN: GATEWAY_AUTH_TOKEN,
        ENABLE_TOOL_SEARCH: 'true',
        CLAUDE_CODE_FORK_SUBAGENT: 'true',
        CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING: '1',
        CLAUDE_CODE_ENTRYPOINT: 'sdk-ts',
        CLAUDE_CODE_SUBAGENT_MODEL: 'haiku',
        CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: '1',
        CLAUDE_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING: '1',
        CLAUDE_CODE_QUESTION_PREVIEW_FORMAT: 'html',
        CLAUDE_CODE_EMIT_TOOL_USE_SUMMARIES: 'false', // paid summaries stay off
        CLAUDE_CODE_NOTIFICATIONS_HOST: '1', // without it a mod's notification answers `no-surface`
        DISABLE_AUTOUPDATER: '1',
        TERM: 'dumb',
      });
      for (const key of EXCLUDED_KEYS) expect(env, key).not.toHaveProperty(key);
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

  it('refuses a relative binary path: a chosen binary is named by absolute path', () => {
    expect(() => setBinaryConfig({ binaryPath: 'claude' })).toThrow(/absolute/);
    expect(getBinaryConfig().binaryPath).toBeNull();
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
});
// P2-C end

// P2-C2 (the P2 spec's Decision Log 33): MAWS's own ask is the one ask where the launch offers the `maws` server
describe('the native ask withdrawn where the maws server is offered (P2-C2)', () => {
  const asks = (args: string[]) => args.flatMap((arg, k) => (arg === '--disallowedTools' ? [args[k + 1]] : []));

  it('leaves the native ask, the only one, on a launch without the maws server', () => {
    expect(asks(buildLaunch(spec(), CAPTURED, { ...OPTS, sdkMcpServers: [] }).args)).toEqual([]);
    expect(asks(buildLaunch(spec(), CAPTURED, { ...OPTS, sdkMcpServers: ['other'] }).args)).toEqual([]);
  });
});

// Board ticket 421 (docs/doperpowers/plans/2026-11-23-tool-choice.md, Interfaces §C; A2's and A3's launch half): the
// spec's set decides the two ask flags alone, and every launch's spawn row records the set it serves.
describe('the set of MAWS’s tools on the launch line and the spawn row (board ticket 421)', () => {
  const PINNED: Partial<LaunchSpec> = { sessionId: '33333333-3333-4333-8333-333333333333' as LaunchSpec['sessionId'] };
  const engineAsk: MawsToolSet = { ...FULL_MAWS_TOOL_SET, question: 'engine' };

  it('the engine’s question tool: neither flag, and nothing else on the line moves', () => {
    const full = buildLaunch(spec(PINNED), CAPTURED, OPTS).args;
    const engine = buildLaunch(spec({ ...PINNED, mawsTools: engineAsk }), CAPTURED, OPTS).args;
    expect(engine).not.toContain('--disallowedTools');
    expect(engine).not.toContain('--allowedTools');
    expect(engine).not.toContain('mcp__maws__ask');
    expect(engine).toEqual(full.filter((arg) => !['--disallowedTools', 'AskUserQuestion', '--allowedTools', 'mcp__maws__ask'].includes(arg)));
  });

  it('the spawn row records the set every launch serves, the full set included', () => {
    const chosen: MawsToolSet = { ...withArtifacts(FULL_MAWS_TOOL_SET, false), question: 'engine' };
    expect(spawnMeta(buildLaunch(spec(), CAPTURED, OPTS), { appVersion: 'x' }).mawsTools).toEqual(FULL_MAWS_TOOL_SET);
    // RW9 F6: the words before the engine's are how its process starts, and no part of what the row says it was run as
    const entered = buildLaunch(spec({ ...PINNED, enter: ['/bin/sh', '-c', 'x'] }), CAPTURED, OPTS);
    expect(argvOf(entered)).toEqual(['/bin/sh', '-c', 'x', entered.bin, ...entered.args]);
    expect(spawnMeta(entered, { appVersion: 'x' })).toMatchObject({ bin: OPTS.bin, args: buildLaunch(spec(PINNED), CAPTURED, OPTS).args });
    const frame = spawnMeta(buildLaunch(spec({ mawsTools: chosen }), CAPTURED, OPTS), { appVersion: 'x' });
    expect(frame.mawsTools).toEqual(chosen);
    expect(() => parseJournalRow({ seq: 1, direction: 'meta', at: new Date().toISOString(), frame })).not.toThrow();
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
});

// P5 O16 M2: a hosted launch (D48's --await-initialize; Interfaces §C's environment)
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
});
