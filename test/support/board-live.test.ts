// The Task Board's live run, what it decides without running anything (test/support/board-live.ts; docs/doperpowers/
// plans/2026-11-28-task-board-b2-local-page.md, M5's Decisions): its variables and their defaults, the refusal of a
// real home, a process's environment read from `ps -E`, the plugins' listing, the pinned commit, the line above the
// prompt, the project's log by identity, what the run reads of a transcript, the spend its cap watches, the bounds its
// timed steps hold and step 9's evidence.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { GATEWAY_AUTH_TOKEN, RELAY_URL } from '../../src/engine-host/launch';
import {
  bashCallsFrom, boardLiveConfig, boundFrom, commandProblems, DEFAULT_PORT, doneNoticeProblems, DOPERPOWERS_SOURCE, envHas, envValue, firstMessageFrom, hookContextFrom, inertProblems, installPathOf, isNoticeTo, jsonLines, LAST_STEP, modelCalls,
  newEvents, outcomeProblems, pinnedCommit, pluginDirs, pluginProblems, RELAY_TOKEN, rowsDiagnostic, runKind, scratchRefusal, CAPTURE_SHELL, daemonEntryChanges, daemonEnvProblems, daemonLogNames, doorEnvProblems, engineDaemonEntry, parseEnv0, pinnedModelProblems, preWakeDaemonProblems, redacted, type DoorEnvDeps, spendBreach, spendOf, taskLine, textsOf, transcriptRows, within, type ConfigDeps, type LogEvent, type Row,
  readerSetProblem, reopenMadeProblems, SET_B6, sendingsOf, standInRecord, startHookCommands, startPayload, tasksNotices,
  LIVE_LAST_STEP, latencyVerdict, logControlProblems, memberProblem, partialOf, recordedOf, showHistoryProblem, withdrawnThenReopenedProblem,
  reopenEvidence, softFailure, writerAliases, doneFromCard, namingProcesses,
  LATER_SETS, OLDER_SMINOS, olderSminosProblem, pinnedSet, releasedSetProblem, shownFilePath,
  dayAfter, dayInZone, deferOutcomeProblems, msToZoneMidnight, pageTitleOf, runShellDeferrals, SET_B8, shellDeferralProblems, shellDeferrals, startNamesProblems, verdictLine, ZONES, zoneTurn,
  dismissedProblems, movedSendingProblems, newOutcomeKeys, OTHERS_DONE, OTHERS_REOPENED, runShellSteps, SET_B8_CLOSERS, sessionDoneProblems, sessionOutcomeProblems, shellDismissals, showClosedProblems, showWho, startSentenceProblems, wordsInLogProblems, type ClosedStoreTask,
  nothingMadeProblems, oneMadeKey, reopenedHistoryProblems, sessionActMadeProblems, untilRowOf,
  B9_NOT_COPIED, b9Body, linkedSaid, notCopiedOf, PRE_LINKS_SMINOS, SET_B9,
  deliveredLine, deliveredProblems, SET_B10, showTime,
} from './board-live';
import { SET_DEFERS, SET_DISMISS, SET_LINKS, SET_REOPENS } from '@shared/task-board/model';

const deps = (over: Partial<ConfigDeps> = {}): ConfigDeps => ({
  root: '/work/maws',
  home: '/home/someone',
  tempRoots: ['/tmp'],
  exists: () => false,
  real: (path) => path,
  onPath: (name) => `/usr/local/bin/${name}`,
  ...over,
});

describe('the run’s variables', () => {
  it('has a default for everything but where the model comes from, which is the run’s own variables or else the relay', () => {
    expect(boardLiveConfig({}, deps())).toEqual({
      doperpowers: DOPERPOWERS_SOURCE,
      ref: 'main',
      out: '/work/maws/test-results/board-live',
      claude: '/usr/local/bin/claude',
      model: 'haiku',
      budget: 1,
      port: DEFAULT_PORT,
      until: LAST_STEP,
      partial: false,
      dry: false,
      route: 'relay',
      modelEnv: { ANTHROPIC_BASE_URL: RELAY_URL, ANTHROPIC_AUTH_TOKEN: RELAY_TOKEN, ENABLE_TOOL_SEARCH: 'true', ANTHROPIC_MODEL: 'haiku', CLAUDE_CODE_SUBAGENT_MODEL: 'haiku' },
    });
    expect(RELAY_TOKEN).toBe(GATEWAY_AUTH_TOKEN);
  });

  it('takes each BOARD_LIVE_* variable, and the model’s variables the run’s environment carries, and nothing else of it', () => {
    const config = boardLiveConfig(
      {
        BOARD_LIVE_DOPERPOWERS: '/src/doperpowers',
        BOARD_LIVE_DOPERPOWERS_REF: 'abc123',
        BOARD_LIVE_OUT: '/tmp/board-evidence',
        BOARD_LIVE_CLAUDE: '/opt/claude',
        BOARD_LIVE_MODEL: 'haiku',
        BOARD_LIVE_BUDGET: '0.5',
        BOARD_LIVE_PORT: '47600',
        BOARD_LIVE_UNTIL: '4',
        ANTHROPIC_API_KEY: 'key',
        ANTHROPIC_DEFAULT_HAIKU_MODEL: 'claude-haiku-4-5',
        UNRELATED_VARIABLE: 'not the model’s',
      },
      deps(),
    );
    expect(config).toEqual({
      doperpowers: '/src/doperpowers', ref: 'abc123', out: '/tmp/board-evidence', claude: '/opt/claude', model: 'haiku', budget: 0.5, port: 47600, until: 4, partial: true, dry: false, route: 'environment',
      modelEnv: { ANTHROPIC_API_KEY: 'key', ANTHROPIC_DEFAULT_HAIKU_MODEL: 'claude-haiku-4-5', ANTHROPIC_MODEL: 'haiku', CLAUDE_CODE_SUBAGENT_MODEL: 'haiku' },
    });
  });

  it('pins Haiku: BOARD_LIVE_MODEL may only name it again, and no variable names another', () => {
    expect(() => boardLiveConfig({ BOARD_LIVE_MODEL: 'sonnet' }, deps())).toThrow(/the run's model is haiku, pinned/);
    expect(() => boardLiveConfig({ BOARD_LIVE_MODEL: 'claude-haiku-4-5' }, deps())).toThrow(/pinned/);
    expect(boardLiveConfig({ BOARD_LIVE_PAID_MODEL: 'sonnet' }, deps()).modelEnv.ANTHROPIC_MODEL).toBe('haiku');
    expect(boardLiveConfig({ ANTHROPIC_API_KEY: 'k', ANTHROPIC_MODEL: 'opus' }, deps()).modelEnv.ANTHROPIC_MODEL).toBe('haiku');
  });

  it('takes BOARD_LIVE_DRY=1 as a dry run, and nothing else as one', () => {
    expect(boardLiveConfig({ BOARD_LIVE_DRY: '1' }, deps()).dry).toBe(true);
    expect(boardLiveConfig({}, deps()).dry).toBe(false);
    expect(() => boardLiveConfig({ BOARD_LIVE_DRY: 'yes' }, deps())).toThrow(/BOARD_LIVE_DRY is 1/);
  });

  it('runs as a live gate’s run or a dry one, never as neither, which would pass having run nothing, nor as both', () => {
    expect(runKind({ MAWS_LIVE: '1' })).toBe('live');
    expect(runKind({ BOARD_LIVE_DRY: '1' })).toBe('dry');
    expect(runKind({ MAWS_LIVE: '1', BOARD_LIVE_DRY: '' })).toBe('live');
    expect(() => runKind({ MAWS_LIVE: '1', BOARD_LIVE_DRY: '1' })).toThrow(/both set: a run is one or the other/);
    expect(() => runKind({})).toThrow(/MAWS_LIVE=1 .* or BOARD_LIVE_DRY=1/);
    expect(() => runKind({ MAWS_LIVE: '', BOARD_LIVE_DRY: '' })).toThrow(/neither is set/);
  });

  it('reads a run that stops before its kind’s last step as partial: a live run’s is 11, B6’s steps being the dry run’s alone', () => {
    expect(LIVE_LAST_STEP).toBe(11);
    expect(boardLiveConfig({ BOARD_LIVE_UNTIL: String(LAST_STEP - 1), BOARD_LIVE_DRY: '1' }, deps()).partial).toBe(true);
    expect(boardLiveConfig({ BOARD_LIVE_UNTIL: String(LAST_STEP), BOARD_LIVE_DRY: '1' }, deps()).partial).toBe(false);
    expect(boardLiveConfig({ BOARD_LIVE_UNTIL: String(LIVE_LAST_STEP - 1) }, deps()).partial).toBe(true);
    expect(boardLiveConfig({ BOARD_LIVE_UNTIL: String(LIVE_LAST_STEP) }, deps()).partial, 'the full live run').toBe(false);
    expect(boardLiveConfig({}, deps()).partial).toBe(false);
    expect(partialOf(8, false, { live: 8, dry: 14 })).toBe(false);
    expect(partialOf(8, true, { live: 8, dry: 14 })).toBe(true);
  });

  it('reads a model variable that names no credential as no route of its own: the relay', () => {
    expect(boardLiveConfig({ ANTHROPIC_DEFAULT_HAIKU_MODEL: 'x' }, deps()).route).toBe('relay');
    expect(boardLiveConfig({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:9', ANTHROPIC_AUTH_TOKEN: 't' }, deps()).modelEnv).toEqual({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:9', ANTHROPIC_AUTH_TOKEN: 't', ANTHROPIC_MODEL: 'haiku', CLAUDE_CODE_SUBAGENT_MODEL: 'haiku' });
  });

  it('finds the engine on PATH, else in ~/.local/bin, else refuses', () => {
    expect(boardLiveConfig({}, deps({ onPath: () => null, exists: (p) => p === '/home/someone/.local/bin/claude' })).claude).toBe('/home/someone/.local/bin/claude');
    expect(() => boardLiveConfig({}, deps({ onPath: () => null }))).toThrow(/BOARD_LIVE_CLAUDE/);
  });

  it.each([
    [{ BOARD_LIVE_PORT: '47590' }, /not 47590/],
    [{ BOARD_LIVE_PORT: '80' }, /1024 to 65535/],
    [{ BOARD_LIVE_BUDGET: '0' }, /positive/],
    [{ BOARD_LIVE_BUDGET: 'lots' }, /positive/],
    [{ BOARD_LIVE_UNTIL: '2.5' }, /whole number/],
    [{ BOARD_LIVE_UNTIL: '99' }, /from 0 to 54/],
    [{ BOARD_LIVE_OUT: '/home/someone/evidence' }, /test-results\/ \(ignored by git\) or a temporary directory/],
    [{ BOARD_LIVE_OUT: 'docs/evidence' }, /test-results/],
    [{ BOARD_LIVE_OUT: '/tmp' }, /test-results/],
  ])('refuses %j', (env, why) => {
    expect(() => boardLiveConfig(env, deps())).toThrow(why);
  });

  it('refuses an evidence directory that exists, and takes one under a temporary directory by its real path', () => {
    expect(() => boardLiveConfig({}, deps({ exists: (p) => p === '/work/maws/test-results/board-live' }))).toThrow(/does not exist yet/);
    expect(boardLiveConfig({ BOARD_LIVE_OUT: '/var/t/x' }, deps({ tempRoots: ['/private/var/t'], real: (p) => p.replace(/^\/var/, '/private/var') })).out).toBe('/var/t/x');
  });
});

describe('no real home', () => {
  const real = ['/home/someone', '/home/someone/.claude', '/home/someone/.sminos'];
  const homes = { config: '/tmp/b2.x/home/.claude', sminos: '/tmp/b2.x/s', profile: '/tmp/b2.x/p', home: '/tmp/b2.x/home' };

  it('lets a run start whose every home lies under its own scratch root', () => {
    expect(scratchRefusal('/tmp/b2.x', homes, real)).toBeNull();
  });

  it('refuses a home outside the scratch root, a home that is or holds a real one, and a root inside a real home', () => {
    expect(scratchRefusal('/tmp/b2.x', { ...homes, sminos: '/home/someone/.sminos' }, real)).toMatch(/sminos .* not under the run’s scratch root/);
    expect(scratchRefusal('/tmp/b2.x', { ...homes, config: '/tmp/b2.x' }, real)).toMatch(/config .* not under/);
    expect(scratchRefusal('/home/someone/scratch', { config: '/home/someone/scratch/c' }, real)).toMatch(/overlap/);
    expect(scratchRefusal('/tmp/b2.x', homes, [...real, '/tmp/b2.x/s'])).toMatch(/overlap/);
  });

  it('reads a path as within a directory by its parts, not its letters', () => {
    expect(within('/tmp/b2.xy', '/tmp/b2.x')).toBe(false);
    expect(within('/tmp/b2.x/a', '/tmp/b2.x')).toBe(true);
    expect(within('/tmp/b2.x', '/tmp/b2.x')).toBe(true);
    expect(within('/tmp/b2.x', '/tmp/b2.x', false)).toBe(false);
  });
});

describe('a process’s environment, from ps -E', () => {
  const line = '/opt/claude --bg --resume 1f --permission-mode dontAsk HOME=/tmp/b2.x/home CLAUDE_CONFIG_DIR=/tmp/b2.x/home/.claude SMINOS_HOME=/tmp/b2.x/s ANTHROPIC_BASE_URL=http://127.0.0.1:8641';

  it('holds a variable at its value only as a whole word', () => {
    expect(envHas(line, 'CLAUDE_CONFIG_DIR', '/tmp/b2.x/home/.claude')).toBe(true);
    expect(envHas(line, 'ANTHROPIC_BASE_URL', 'http://127.0.0.1:8641')).toBe(true);
    expect(envHas(line, 'SMINOS_HOME', '/tmp/b2.x')).toBe(false); // a prefix of the value
    expect(envHas(line, 'HOME', '/tmp/b2.x/s')).toBe(false); // SMINOS_HOME's value under another key's name
    expect(envHas(line, 'CLAUDE_CODE_SESSION_ID', '1f')).toBe(false);
  });

  it('reads a value', () => {
    expect(envValue(line, 'SMINOS_HOME')).toBe('/tmp/b2.x/s');
    expect(envValue(line, 'CLAUDE_CODE_SESSION_ID')).toBeNull();
  });
});

describe('the plugins, as `claude plugin list --json` lists them', () => {
  const row = (id: string, over: Record<string, unknown> = {}) => ({ id, version: '1', scope: 'user', enabled: true, installPath: `/tmp/b2.x/home/.claude/plugins/cache/doperpowers/${id.split('@')[0]}/1`, ...over });

  it('are both installed at user scope and enabled', () => {
    const listing = [row('sminos@doperpowers'), row('task@doperpowers'), row('other@elsewhere', { enabled: false })];
    expect(pluginProblems(listing)).toEqual([]);
    expect(installPathOf(listing, 'task@doperpowers')).toBe('/tmp/b2.x/home/.claude/plugins/cache/doperpowers/task/1');
  });

  it('says what is missing', () => {
    expect(pluginProblems([row('sminos@doperpowers', { enabled: false }), row('task@doperpowers', { scope: 'project' })])).toEqual(['sminos@doperpowers is installed but not enabled', 'task@doperpowers is not installed at user scope']);
    expect(pluginProblems({ plugins: [] })).toEqual(['`claude plugin list --json` did not answer a list']);
    expect(pluginProblems([row('sminos@doperpowers', { installPath: '' }), row('task@doperpowers')])).toEqual(['sminos@doperpowers names no install path']);
  });
});

describe('the commands a session runs, the installed plugins’ own', () => {
  const clone = '/tmp/b2l.x/dp';
  const cache = (name: string, version: string) => `/tmp/b2l.x/home/.claude/plugins/cache/doperpowers/${name}/${version}`;
  const listing = [
    { id: 'sminos@doperpowers', scope: 'user', enabled: true, installPath: cache('sminos', '1.69.0') },
    { id: 'task@doperpowers', scope: 'user', enabled: true, installPath: cache('task', '0.5.0') },
  ];
  const marketplace = { plugins: [{ name: 'doperpowers', source: './' }, { name: 'sminos', source: './sminos' }, { name: 'task', source: './task' }, { name: 'ci-kit', source: { source: 'url', url: 'https://example.invalid/ci-kit.git' } }] };
  const wanted = [
    { command: 'sminos', dirs: pluginDirs(listing, marketplace, clone, 'sminos@doperpowers') },
    { command: 'task', dirs: pluginDirs(listing, marketplace, clone, 'task@doperpowers') },
  ];
  const real = (path: string) => path;
  const root = '/tmp/b2l.x';

  it('names each plugin’s install path and its source in the scratch’s own marketplace clone', () => {
    expect(wanted[0]!.dirs).toEqual([cache('sminos', '1.69.0'), `${clone}/sminos`]);
    expect(pluginDirs(listing, { plugins: [{ name: 'sminos', source: '../elsewhere' }] }, clone, 'sminos@doperpowers')).toEqual([cache('sminos', '1.69.0')]);
    expect(pluginDirs(listing, null, clone, 'sminos@doperpowers')).toEqual([cache('sminos', '1.69.0')]);
  });

  it('accepts the commands from the install path, the cache copy', () => {
    expect(commandProblems([`${cache('sminos', '1.69.0')}/bin/sminos`, `${cache('task', '0.5.0')}/bin/task`], wanted, real, root)).toEqual([]);
  });

  it('accepts the commands from the marketplace clone’s plugin directories, as the first live run found them', () => {
    expect(commandProblems([`${clone}/sminos/bin/sminos`, `${clone}/task/bin/task`], wanted, real, root)).toEqual([]);
  });

  it('refuses a command outside both, a binary outside the scratch above all, and a command not found', () => {
    expect(commandProblems(['/usr/local/bin/sminos', `${clone}/task/bin/task`], wanted, real, root)).toEqual([expect.stringMatching(/^sminos at \/usr\/local\/bin\/sminos is outside the scratch/)]);
    expect(commandProblems([`${clone}/web/bin/sminos`, `${clone}/task/bin/task`], wanted, real, root)).toHaveLength(1);
    expect(commandProblems([`${clone}/sminos/bin/sminos`], wanted, real, root)).toEqual(["the session's shell found no task"]);
  });

  it('wants exactly one line per command and no other line', () => {
    const both = [`${clone}/sminos/bin/sminos`, `${clone}/task/bin/task`];
    expect(commandProblems([...both, `${cache('sminos', '1.69.0')}/bin/sminos`], wanted, real, root)).toEqual([expect.stringMatching(/^the session's shell found sminos 2 times/)]);
    expect(commandProblems([...both, 'sminos: aliased to echo'], wanted, real, root)).toEqual(["the session's shell printed a line that is none of the commands: sminos: aliased to echo"]);
  });

  it('holds the scratch as a directory, not a prefix of a name', () => {
    const neighbour = (path: string) => path.replace('/tmp/b2l.x/', '/tmp/b2l.xy/');
    const dirs = (command: string) => [neighbour(`${clone}/${command}`)];
    expect(commandProblems([neighbour(`${clone}/sminos/bin/sminos`), `${clone}/task/bin/task`], [{ command: 'sminos', dirs: dirs('sminos') }, wanted[1]!], real, root)).toEqual([expect.stringMatching(/^sminos at \/tmp\/b2l\.xy\/.* is outside the scratch/)]);
  });

  it('compares by real path', () => {
    const linked = (path: string) => (path.startsWith('/private/') ? path : `/private${path}`); // /tmp, a link to /private/tmp
    expect(commandProblems([`/private${clone}/sminos/bin/sminos`, `${clone}/task/bin/task`], wanted, linked, linked(root))).toEqual([]);
  });
});

describe('the commands’ paths on a real filesystem', () => {
  const made: string[] = [];
  afterAll(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
  const real = (path: string) => (existsSync(path) ? realpathSync(path) : path);
  const scratch = () => {
    const root = mkdtempSync(join(tmpdir(), 'b2l-paths-'));
    const outside = mkdtempSync(join(tmpdir(), 'b2l-outside-'));
    made.push(root, outside);
    for (const command of ['sminos', 'task']) {
      mkdirSync(join(root, 'dp', command, 'bin'), { recursive: true });
      writeFileSync(join(outside, command), '#!/bin/sh\n');
    }
    const wanted = ['sminos', 'task'].map((command) => ({ command, dirs: [join(root, 'dp', command)] }));
    return { root, outside, wanted, found: wanted.map(({ command }) => join(root, 'dp', command, 'bin', command)) };
  };

  it('refuses a command that is a link out of the scratch, on the found side and on the wanted side alike', () => {
    const { root, outside, wanted, found } = scratch();
    symlinkSync(join(outside, 'sminos'), found[0]!);
    writeFileSync(found[1]!, '#!/bin/sh\n');
    expect(commandProblems(found, wanted, real, root)).toEqual([expect.stringMatching(/^sminos at .* is outside the scratch/)]);
  });

  it('accepts a link that stays inside it', () => {
    const { root, wanted, found } = scratch();
    for (const path of found) writeFileSync(`${path}.real`, '#!/bin/sh\n');
    for (const path of found) symlinkSync(`${path}.real`, path);
    expect(commandProblems(found, wanted, real, root)).toEqual([]);
  });
});

describe('what the terminal’s inert command saw', () => {
  const want = { home: '/tmp/b2l.x/home', config: '/tmp/b2l.x/home/.claude', sminosHome: '/tmp/b2l.x/s', tmp: '/tmp/b2l.x/tmp', work: '/tmp/b2l.x/work', bin: '/tmp/b2l.x/bin', claude: '/tmp/b2l.x/bin/claude' };
  const seen = { pid: '4242', home: want.home, config: want.config, sminos_home: want.sminosHome, tmpdir: want.tmp, pwd: want.work, path0: want.bin, claude: want.claude, sminos: '', task: '' };
  const real = (path: string) => path;

  it('accepts a launch in the scratch: its homes, its project, its engine first on PATH', () => {
    expect(inertProblems(seen, want, real)).toEqual([]);
    expect(inertProblems({ ...seen, home: `/private${want.home}` }, want, (path) => path.replace(/^\/private/, ''))).toEqual([]);
  });

  it('names each fact that is not the scratch’s', () => {
    expect(inertProblems({ ...seen, home: '/Users/someone', path0: '/usr/local/bin', claude: '/usr/local/bin/claude' }, want, real)).toEqual([
      `home is "/Users/someone", not ${want.home}`,
      `path0 is "/usr/local/bin", not ${want.bin}`,
      `claude is "/usr/local/bin/claude", not ${want.claude}`,
    ]);
    const noConfig = Object.fromEntries(Object.entries(seen).filter(([key]) => key !== 'config'));
    expect(inertProblems({ ...noConfig, pid: '' }, want, real)).toEqual(['no pid: ""', `config is null, not ${want.config}`]);
  });
});

describe('the door’s environment, as the barrier records it', () => {
  const want = {
    home: '/tmp/b2l.x/home', config: '/tmp/b2l.x/home/.claude', sminosHome: '/tmp/b2l.x/s', bin: '/tmp/b2l.x/bin', claude: '/tmp/b2l.x/bin/claude',
    modelEnv: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:8641', ANTHROPIC_AUTH_TOKEN: 'marker', ANTHROPIC_MODEL: 'haiku', CLAUDE_CODE_SUBAGENT_MODEL: 'haiku' },
  };
  const door: Record<string, string> = {
    HOME: want.home, CLAUDE_CONFIG_DIR: want.config, SMINOS_HOME: want.sminosHome, CLAUDE_CODE_ENABLE_FUNCTION_HOOKS: '1', PATH: `${want.bin}:/usr/bin:/bin`, ...want.modelEnv,
  };
  const deps = (over: Partial<DoorEnvDeps> = {}): DoorEnvDeps => ({ real: (path) => path, exists: () => false, firstOnPath: (name, path) => (name === 'claude' && path.startsWith(want.bin) ? want.claude : '/usr/local/bin/claude'), ...over });

  it('reads `env -0`: each NUL-terminated pair split at its first =, a value with = and newlines kept whole', () => {
    expect(parseEnv0('A=1\0B=x=y\nz\0EMPTY=\0')).toEqual({ A: '1', B: 'x=y\nz', EMPTY: '' });
    expect(parseEnv0('')).toEqual({});
  });

  it('passes the daemon’s own environment: the scratch’s homes, the run’s model, function hooks, its engine first on PATH', () => {
    expect(doorEnvProblems(door, want, deps())).toEqual([]);
  });

  it('names each key that is wrong, and never a value', () => {
    // a login profile's environment: the machine's PATH first, its gateway settings, a model of its own, a session's id
    const profiled: Record<string, string> = { ...door, PATH: `/usr/local/bin:${want.bin}:/usr/bin`, ANTHROPIC_BASE_URL: 'https://gateway.example.invalid', ANTHROPIC_MODEL: 'secret-model-name', CLODEX_SETTINGS: '/etc/clodex.json', CLAUDE_CODE_SESSION_ID: '1f' };
    delete profiled.ANTHROPIC_AUTH_TOKEN;
    const problems = doorEnvProblems(profiled, want, deps());
    expect(problems).toEqual([
      'ANTHROPIC_BASE_URL is not the run’s',
      'ANTHROPIC_AUTH_TOKEN is not the run’s',
      'ANTHROPIC_MODEL is not the run’s',
      'PATH’s first entry is not the scratch’s engine directory',
      'the first claude on PATH is not the scratch’s',
      'CLODEX_SETTINGS is set',
      'CLAUDE_CODE_SESSION_ID is set',
    ]);
    for (const value of ['gateway.example.invalid', 'secret-model-name', '/etc/clodex.json', '1f']) expect(problems.join('\n')).not.toContain(value);
  });

  it('wants the scratch’s homes, function hooks on, and no gateway settings file under that HOME', () => {
    const elsewhere: Record<string, string> = { ...door, HOME: '/Users/someone', SMINOS_HOME: '/Users/someone/.sminos', CLAUDE_CODE_ENABLE_FUNCTION_HOOKS: '' };
    delete elsewhere.CLAUDE_CONFIG_DIR;
    expect(doorEnvProblems(elsewhere, want, deps())).toEqual(['HOME is not the scratch’s', 'CLAUDE_CONFIG_DIR is not the scratch’s', 'SMINOS_HOME is not the scratch’s', 'CLAUDE_CODE_ENABLE_FUNCTION_HOOKS is not 1']);
    expect(doorEnvProblems(door, want, deps({ exists: (path) => path === `${want.home}/.claude/clodex-settings.json` }))).toEqual(['HOME holds .claude/clodex-settings.json']);
  });

  it('compares the paths by their real paths', () => {
    const linked = { ...door, HOME: `/private${want.home}`, PATH: `/private${want.bin}:/usr/bin` };
    const real = (path: string) => path.replace(/^\/private/, '');
    expect(doorEnvProblems(linked, want, deps({ real, firstOnPath: () => `/private${want.claude}` }))).toEqual([]);
  });
});

describe('the engine daemon’s directory outside the scratch', () => {
  const config = '/private/tmp/b2l.VI4yVO/home/.claude';

  it('names a configuration’s entry as the engine does: the first 8 hex of the sha256 of its resolved path, NFC', () => {
    expect(engineDaemonEntry(config)).toBe('6a6876c4'); // paid run 2's, as the mini showed it
    expect(engineDaemonEntry('/Users/x/.claude')).toBe(createHash('sha256').update('/Users/x/.claude').digest('hex').slice(0, 8));
    expect(engineDaemonEntry('/Users/x/./y/../.claude')).toBe(engineDaemonEntry('/Users/x/.claude'));
    expect(engineDaemonEntry('/tmp/cafe\u0301/.claude')).toBe(engineDaemonEntry('/tmp/caf\u00e9/.claude'));
  });

  it('tells the run’s own new entry from any other new one, and names a sibling that went', () => {
    const before = ['eb93d233', '0f0f170c'];
    expect(daemonEntryChanges(before, ['eb93d233', '6a6876c4', 'c0ffee00'], '6a6876c4')).toEqual({ ours: true, foreign: ['c0ffee00'], gone: ['0f0f170c'] });
    expect(daemonEntryChanges(before, before, '6a6876c4')).toEqual({ ours: false, foreign: [], gone: [] });
    // an entry there before the run is never the run's new one, whatever its name
    expect(daemonEntryChanges(['6a6876c4'], ['6a6876c4'], '6a6876c4')).toEqual({ ours: false, foreign: [], gone: [] });
  });
});

describe('the engine daemon the wake goes through', () => {
  const want = {
    home: '/tmp/b2l.x/home', config: '/tmp/b2l.x/home/.claude', sminosHome: '/tmp/b2l.x/s', bin: '/tmp/b2l.x/bin', claude: '/tmp/b2l.x/bin/claude',
    modelEnv: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:8641', ANTHROPIC_AUTH_TOKEN: 'marker', ANTHROPIC_MODEL: 'haiku' },
  };
  const deps: DoorEnvDeps = { real: (path) => path, exists: () => false, firstOnPath: (_name, path) => (path.startsWith(want.bin) ? want.claude : '/usr/local/bin/claude') };
  const good = `claude daemon run --origin transient HOME=${want.home} CLAUDE_CONFIG_DIR=${want.config} SMINOS_HOME=${want.sminosHome} CLAUDE_CODE_ENABLE_FUNCTION_HOOKS=1 PATH=${want.bin}:/usr/bin:/bin ANTHROPIC_BASE_URL=http://127.0.0.1:8641 ANTHROPIC_AUTH_TOKEN=marker ANTHROPIC_MODEL=haiku`;

  it('reads a daemon’s `ps -E` line as the door’s environment is read, by the same check', () => {
    expect(daemonEnvProblems(good, want, deps)).toEqual([]);
    const pathHelper = good.replace(`PATH=${want.bin}:`, `PATH=/usr/local/bin:${want.bin}:`).replace(' ANTHROPIC_BASE_URL=http://127.0.0.1:8641', '');
    expect(daemonEnvProblems(pathHelper, want, deps)).toEqual(['ANTHROPIC_BASE_URL is not the run’s', 'PATH’s first entry is not the scratch’s engine directory', 'the first claude on PATH is not the scratch’s']);
  });

  it('finds the session’s bg job in the daemon’s log, by the first 8 of its id', () => {
    const sid = '35914299-72e2-403a-ae99-96591a5f7609';
    expect(daemonLogNames('[2026-11-30T09:54:00.000Z] [bg] bg claimed-spare 35914299 (spare)\n', sid)).toBe(true);
    expect(daemonLogNames('[t] [bg] bg spawned 35914299 (slash)\n', sid)).toBe(true);
    expect(daemonLogNames('[t] [bg] bg refused 35914299 (spare): gone\n[t] [bg] bg claimed-spare 359142990 (spare)\n', sid)).toBe(false);
  });

  it('keeps no credential the run holds out of a copied log, the longest first, in one pass', () => {
    expect(redacted('auth marker-long-token ok; key sk-123', ['marker-long-token', 'sk-123', ''])).toBe('auth [redacted] ok; key [redacted]');
    // a secret inside another: the longer is taken whole, and nothing of it is left to read
    expect(redacted('token abc-def-ghi; short abc', ['abc', 'abc-def-ghi'])).toBe('token [redacted]; short [redacted]');
    expect(redacted('a.b*c (x)', ['.b*c', '(x)'])).toBe('a[redacted] [redacted]');
  });

  it('before the wake, holds a control socket in the scratch’s entry to a running daemon proven the scratch’s', () => {
    expect(preWakeDaemonProblems({ socket: false, verdict: { running: false, problems: [] } })).toEqual([]);
    expect(preWakeDaemonProblems({ socket: true, verdict: { running: true, problems: [] } })).toEqual([]);
    expect(preWakeDaemonProblems({ socket: true, verdict: { running: false, problems: [] } })).toEqual(['the scratch’s engine entry has a control socket whose owner is no running daemon proven the scratch’s']);
    expect(preWakeDaemonProblems({ socket: true, verdict: { running: false, problems: ['the account’s processes could not be scanned'] } })).toEqual(['the account’s processes could not be scanned', 'the scratch’s engine entry has a control socket whose owner is no running daemon proven the scratch’s']);
    expect(preWakeDaemonProblems({ socket: false, verdict: { running: true, problems: ['PATH’s first entry is not the scratch’s engine directory'] } })).toEqual(['PATH’s first entry is not the scratch’s engine directory']);
  });

  it('never asks the engine to stop its daemon: that verb also stops the account’s installed background service', () => {
    const sources = [
      ...['board-live.rig.ts', 'board-live.ts', 'live.ts'].map((name) => resolve(__dirname, '../../apps/sheet-page/e2e', name)),
      ...['board-live.ts', 'board-live-lifecycle.ts', 'live-waits.ts', 'sminos-board-barrier.sh'].map((name) => resolve(__dirname, name)),
    ];
    for (const file of sources) {
      const text = readFileSync(file, 'utf8');
      expect(text, file).not.toMatch(/['"`]daemon['"`]\s*,\s*['"`]stop['"`]/);
      expect(text, file).not.toMatch(/daemon\s+stop\b/);
    }
  });

  it('wants every model call of the woken session’s rows on the pinned model', () => {
    const call = (id: string, model: string): Row => ({ type: 'assistant', message: { id, model, usage: { input_tokens: 1, output_tokens: 1 } } }) as Row;
    expect(pinnedModelProblems([call('a', 'claude-haiku-5-5')], 'haiku')).toEqual([]);
    expect(pinnedModelProblems([call('a', 'claude-haiku-5-5'), call('b', 'claude-opus-5-5')], 'haiku')).toEqual(['a call on claude-opus-5-5, not the pinned haiku']);
    expect(pinnedModelProblems([], 'haiku')).toEqual(['no model call in the woken session’s rows']);
  });
});

describe('the daemon’s SHELL, which the capture runs', () => {
  const made: string[] = [];
  afterAll(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
  const rig = () => {
    const dir = mkdtempSync(join(tmpdir(), 'b2l-shell-'));
    made.push(dir);
    const shell = join(dir, 'shell');
    writeFileSync(shell, CAPTURE_SHELL, { mode: 0o755 });
    const profile = join(dir, 'profile');
    writeFileSync(profile, 'MARK=profile; export MARK\n');
    writeFileSync(join(dir, '.profile'), `. ${profile}\n`);
    return { shell, env: { PATH: '/usr/bin:/bin', HOME: dir, ENV: profile, MARK: 'mine' } };
  };

  it('runs the captured command with no profile, where a login shell runs the profile into it', () => {
    const { shell, env } = rig();
    expect(spawnSync('/bin/sh', ['-ilc', 'printf %s "$MARK"'], { env, encoding: 'utf8' }).stdout).toBe('profile'); // the control: a login shell
    expect(spawnSync(shell, ['-ilc', 'printf %s "$MARK"'], { env, encoding: 'utf8' }).stdout).toBe('mine');
  });

  it('passes any other use to /bin/sh as it came', () => {
    const { shell, env } = rig();
    expect(spawnSync(shell, ['-c', 'printf %s "$0:$1"', 'a', 'b'], { env, encoding: 'utf8' }).stdout).toBe('a:b');
  });
});

describe('the pin and the line above the prompt', () => {
  it('reads the set’s merge commit from the pin’s own provenance', () => {
    expect(pinnedCommit(readFileSync(resolve(__dirname, '../fixtures/task-board/PROVENANCE.md'), 'utf8'))).toMatch(/^[0-9a-f]{40}$/);
    expect(() => pinnedCommit('# nothing')).toThrow(/no merge commit/);
  });

  it('writes the tasks’ line as the mod does', () => {
    expect(taskLine(3, 2, 'http://sheet.localhost:47592/tasks')).toBe('3 tasks for the human (2 blocking) · http://sheet.localhost:47592/tasks');
    expect(taskLine(1, 0, 'u')).toBe('1 task for the human · u');
  });
});

describe('the project’s log, by identity', () => {
  const at = (writer: string, seq: number, more: Partial<LogEvent> = {}): LogEvent => ({ writer, seq, kind: 'say', ...more });

  it('knows a new event by its writer and seq, whatever else it holds', () => {
    const baseline = [at('m/1', 1), at('m/1', 2), at('s/2', 1)];
    const notice = at('m/1', 3, { kind: 'human', notice: 'tasks', to: [{ session: 'S', alias: null }] });
    expect(newEvents(baseline, [...baseline, notice])).toEqual([notice]);
    expect(newEvents(baseline, [at('m/1', 2, { text: 'changed' })])).toEqual([]);
    expect(isNoticeTo(notice, 'S')).toBe(true);
    expect(isNoticeTo(notice, 'T')).toBe(false);
    expect(isNoticeTo({ ...notice, notice: undefined }, 'S')).toBe(false);
    expect(isNoticeTo({ ...notice, to: '*' }, 'S')).toBe(false);
  });

  it('reads --json output a line an event, and finds a text anywhere in one', () => {
    expect(jsonLines('{"a":1}\n\nnot json\n{"b":2}\n')).toEqual([{ a: 1 }, { b: 2 }]);
    expect(textsOf({ kind: 'human', text: ['one', { nested: 'two' }], seq: 3 })).toEqual(['human', 'one', 'two']);
  });
});

describe('a transcript', () => {
  const rows: Row[] = [
    { type: 'user', message: { role: 'user', content: 'before the wake' } },
    { type: 'attachment', attachment: { type: 'hook_additional_context', hookName: 'SessionStart', content: ['The human acted on tasks you assigned: declined t3; marked t1 done.'] } },
    { type: 'user', message: { role: 'user', content: [{ type: 'text', text: '[tasks v2] The human marked t1 done, a task you assigned: "logged in". The task whole: sminos task show t1' }] } },
    { type: 'assistant', message: { id: 'm1', model: 'claude-haiku-4-5', content: [{ type: 'tool_use', id: 'u1', name: 'Bash', input: { command: 'sminos task show t1' } }], usage: { input_tokens: 10, output_tokens: 1 } } },
    { type: 'assistant', message: { id: 'm1', model: 'claude-haiku-4-5', content: [], usage: { input_tokens: 10, output_tokens: 5 } } },
    { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'u1', content: 'note: logged in with account B' }] } },
    { type: 'assistant', message: { id: 'm2', model: 'claude-haiku-4-5', content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 20, output_tokens: 2, cache_read_input_tokens: 7 } } },
  ];

  it('finds the first message put to the session from a row on, a tool’s result being none', () => {
    expect(firstMessageFrom(rows, 1)).toEqual({ index: 2, text: '[tasks v2] The human marked t1 done, a task you assigned: "logged in". The task whole: sminos task show t1' });
    expect(firstMessageFrom(rows, 3)).toBeNull();
  });

  it('reads the hooks’ context and the Bash calls with their results', () => {
    expect(hookContextFrom(rows, 1)).toEqual([{ hook: 'SessionStart', text: 'The human acted on tasks you assigned: declined t3; marked t1 done.', saved: false }]);
    expect(bashCallsFrom(rows, 0)).toEqual([{ command: 'sminos task show t1', result: 'note: logged in with account B' }]);
  });

  it('reads a SessionStart hook’s plain output, as the engine records it, its content else its stdout', () => {
    const start = (attachment: NonNullable<Row['attachment']>): Row => ({ type: 'attachment', attachment });
    const resumed = [
      start({ type: 'hook_success', hookName: 'SessionStart:resume', hookEvent: 'SessionStart', content: 'Tasks: declined t3; marked t1 done.', stdout: 'Tasks: declined t3; marked t1 done.\n' }),
      start({ type: 'hook_success', hookName: 'SessionStart:resume', hookEvent: 'SessionStart', stdout: 'from stdout alone' }),
      start({ type: 'hook_success', hookName: 'PostToolUse:Bash', hookEvent: 'PostToolUse', content: 'marked t9 done' }), // another event's
      start({ type: 'hook_additional_context', hookName: 'SessionStart', content: ['as JSON additionalContext'] }),
    ];
    expect(hookContextFrom(resumed, 0)).toEqual([
      { hook: 'SessionStart:resume', text: 'Tasks: declined t3; marked t1 done.', saved: false },
      { hook: 'SessionStart:resume', text: 'from stdout alone', saved: false },
      { hook: 'SessionStart', text: 'as JSON additionalContext', saved: false },
    ]);
  });

  it('marks a start output too large to keep, the row holding a pointer to its file', () => {
    const pointer: Row = { type: 'attachment', attachment: { type: 'hook_success', hookName: 'SessionStart:resume', hookEvent: 'SessionStart', content: 'Output too large (41 KB), saved to: /tmp/b2l.x/home/.claude/out/1.txt' } };
    expect(hookContextFrom([pointer], 0)).toEqual([{ hook: 'SessionStart:resume', text: 'Output too large (41 KB), saved to: /tmp/b2l.x/home/.claude/out/1.txt', saved: true }]);
  });

  it('writes each row after a point as its kinds and its text’s start, redacted, for a failure’s evidence', () => {
    const tail = [
      ...rows.slice(0, 2),
      { type: 'attachment', attachment: { type: 'hook_success', hookName: 'SessionStart:resume', hookEvent: 'SessionStart', content: `key sk-secret ${'x'.repeat(400)}` } },
    ] as Row[];
    const lines = rowsDiagnostic(tail, 1, ['sk-secret']).split('\n').map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toEqual({ type: 'attachment', attachment: 'hook_additional_context', hookName: 'SessionStart', hookEvent: null, text: 'The human acted on tasks you assigned: declined t3; marked t1 done.' });
    expect(lines[1]).toMatchObject({ attachment: 'hook_success', hookEvent: 'SessionStart' });
    expect(lines[1]!.text).toHaveLength(300);
    expect(String(lines[1]!.text)).toMatch(/^key \[redacted\] x+$/);
  });

  it('counts each model call once, at its last row', () => {
    expect(modelCalls(rows)).toEqual({ calls: 2, models: ['claude-haiku-4-5'], usage: { input_tokens: 30, output_tokens: 7, cache_creation_input_tokens: 0, cache_read_input_tokens: 7 } });
  });
});

describe('the spend, watched against the cap', () => {
  const call = (id: string, model: string | undefined, usage: Record<string, number>): Row => ({ type: 'assistant', message: { id, model, content: [], usage } });

  it('prices each Haiku call by its own model, once at its last row, a long Haiku 5.5 prompt at its longer rate', () => {
    const spend = spendOf([
      call('a', 'claude-haiku-4-5-20251001', { input_tokens: 1_000_000, output_tokens: 0 }),
      call('a', 'claude-haiku-4-5-20251001', { input_tokens: 1_000_000, output_tokens: 1_000_000 }), // its last row: US$1 + US$5
      call('b', 'claude-haiku-5-5', { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 100_000, cache_read_input_tokens: 0 }), // a prompt of 100,000: US$0.0125
      call('c', 'claude-haiku-5-5', { input_tokens: 0, output_tokens: 1_000_000, cache_read_input_tokens: 200_000 }), // a long prompt: 0.2 x 0.05 + 2.5
      call('d', '<synthetic>', { input_tokens: 0, output_tokens: 0 }),
    ]);
    expect(spend.calls).toBe(3);
    expect(spend.unpriced).toEqual([]);
    expect(spend.usd).toBeCloseTo(6 + 0.0125 + 0.01 + 2.5, 6);
    expect(spendBreach(spend, 10)).toBeNull();
    expect(spendBreach(spend, 5)).toMatch(/passed the run's cap of US\$5/);
  });

  it('fails closed: a billed call of another family, an unknown Haiku, or no model named stops the run whatever its size', () => {
    const spend = spendOf([
      call('a', 'claude-sonnet-5-5', { input_tokens: 1, output_tokens: 1 }),
      call('b', undefined, { input_tokens: 1, output_tokens: 0 }),
      call('c', '<synthetic>', { input_tokens: 3, output_tokens: 0 }),
      call('e', 'claude-haiku-9', { input_tokens: 1, output_tokens: 0 }),
    ]);
    expect(spend.unpriced.sort()).toEqual(['(no model named)', '<synthetic>', 'claude-haiku-9', 'claude-sonnet-5-5']);
    expect(spendBreach(spend, 100)).toMatch(/cannot price/);
  });

  it('counts a complete row that does not parse as past the cap; only a last line still being written is left out, and only while live', () => {
    const good = JSON.stringify(call('a', 'claude-haiku-4-5', { input_tokens: 1, output_tokens: 1 }));
    expect(transcriptRows(`${good}\n${good}\n`, true)).toMatchObject({ broken: 0 });
    expect(transcriptRows(`${good}\n{"type":"assist`, true)).toMatchObject({ broken: 0, rows: [{ type: 'assistant' }] });
    expect(transcriptRows(`${good}\n{"type":"assist`, false).broken).toBe(1);
    expect(transcriptRows(`not json\n${good}\n`, true).broken).toBe(1);
    expect(spendBreach(spendOf([], 1), 100)).toMatch(/do not parse/);
    expect(spendOf([], 0).broken).toBe(0);
  });
});

describe('the timed steps', () => {
  it('times a bound from the moment the run saw, and leaves at least a millisecond to a wait', () => {
    let now = 1_000;
    const bound = boundFrom(1_000, 5_000, () => now);
    now = 3_500;
    expect(bound.elapsed()).toBe(2_500);
    expect(bound.left()).toBe(2_500);
    now = 7_000;
    expect(bound.left()).toBe(1);
    expect(bound.elapsed()).toBe(6_000);
  });
});

describe('step 9’s evidence', () => {
  // B6 (the set's version 6): the notice carries the human's words as one JSON string; a note with a quotation mark and
  // a line break is escaped in it, and read back whole
  const note = 'logged in with "account B"\nthen out';
  const text = `[tasks v2] The human marked t1 done, a task you assigned: ${JSON.stringify(note)}. The task whole: sminos task show t1`;
  const notice: LogEvent = { writer: 'm/1', seq: 4, kind: 'human', notice: 'tasks', to: [{ session: 'S', alias: 'a' }], text };
  const want = { notice: { kind: 'done', task: 't1', words: note, clause: 'asker', agent: null } as const, session: 'S' };

  it('takes as the Done’s notice exactly one new event, the second form of that act with the human’s words whole and the asker’s clause, to the asker alone', () => {
    expect(doneNoticeProblems([notice], want)).toEqual([]);
    expect(doneNoticeProblems([], want)).toEqual(['the log holds 0 new events, not one: none']);
    expect(doneNoticeProblems([notice, { ...notice, seq: 5, kind: 'say' }], want)[0]).toMatch(/2 new events/);
    expect(doneNoticeProblems([{ ...notice, text: `${text}!` }], want)[0]).toMatch(/is not the notice of/);
    expect(doneNoticeProblems([notice], { ...want, notice: { ...want.notice, words: 'logged in' } })[0]).toMatch(/is not the notice of/);
    expect(doneNoticeProblems([notice], { ...want, notice: { ...want.notice, kind: 'comment' } })[0]).toMatch(/is not the notice of/);
    expect(doneNoticeProblems([{ ...notice, text: text.replace('a task you assigned', 'a task assigned by the conversation this one replaced at a /clear') }], want)[0]).toMatch(/is not the notice of/);
    expect(doneNoticeProblems([{ ...notice, text: '[tasks v1] The human marked t1 done, a task you assigned. Read it: sminos task show t1' }], want)[0]).toMatch(/is not the notice of/);
    expect(doneNoticeProblems([{ ...notice, to: [{ session: 'S' }, { session: 'T' }] }], want)[0]).toMatch(/not the asker S alone/);
    expect(doneNoticeProblems([{ ...notice, notice: undefined }], want)[0]).toMatch(/not the board's notice/);
  });

  it('holds the outcome a verdict named to its act, its showing and, for a wake, its sending', () => {
    const send = { state: 'sent', how: 'notice', at: 'x', session: 'S', agent: null, liveOnly: false, project: 'p', answer: 'woken' };
    const done = { key: 't1.2', kind: 'done', text: 'note', wake: true, shown: { session: 'S' }, send };
    const want = { key: 't1.2', kind: 'done', text: 'note', session: 'S', woke: true };
    expect(outcomeProblems(done, want)).toEqual([]);
    expect(outcomeProblems({ ...done, send: { ...send, answer: 'woken?' } }, want)).toEqual([]);
    expect(outcomeProblems(undefined, want)).toEqual(['no outcome t1.2']);
    expect(outcomeProblems({ ...done, send: { ...send, answer: 'owed' } }, want)).toEqual(['t1.2\'s send was answered "owed", not a wake (woken or woken?)']);
    expect(outcomeProblems({ ...done, send: { ...send, liveOnly: true, session: 'T' } }, want)).toHaveLength(2);
    expect(outcomeProblems({ ...done, shown: null }, want)).toEqual(['t1.2 is shown to null, not S']);
    const declined = { key: 't3.1', kind: 'declined', text: 'not mine', wake: false, shown: { session: 'S' }, send: null };
    expect(outcomeProblems(declined, { key: 't3.1', kind: 'declined', text: 'not mine', session: 'S', woke: false })).toEqual([]);
    expect(outcomeProblems(declined, { key: 't3.1', kind: 'done', text: 'not mine', session: 'S', woke: false })).toHaveLength(1);
  });
});

// The Task Board's B6, M6 (docs/doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md, M6's Decisions and
// Concrete Steps): what both rigs decide of their B6 steps without running anything.
describe('B6’s steps: the installed reader’s set, the asker made a member by the plugin’s start hooks, what a reopen did not make', () => {
  it('runs on a reader whose set is 6 or more, a later set among them, and names why another cannot', () => {
    expect(SET_B6, 'the board’s own version of a door that takes a reopen').toBe(SET_REOPENS);
    expect(readerSetProblem('{"v":1,"set":6,"seq":0,"tasks":[]}')).toBeNull();
    expect(readerSetProblem('{"v":1,"set":7,"seq":3,"tasks":[]}\n')).toBeNull();
    expect(readerSetProblem('{"v":1,"set":5,"seq":0,"tasks":[]}')).toMatch(/set 5/);
    expect(readerSetProblem('{"v":1,"seq":0,"tasks":[]}')).toMatch(/no set/);
    expect(readerSetProblem('{"v":1,"set":"6","seq":0,"tasks":[]}')).toMatch(/no set/);
    expect(readerSetProblem('usage: sminos task')).toMatch(/not JSON/);
  });

  // the sminos plugin's hooks.json as it reads at the set's version 6, a hook of another type beside its own
  const hooks = {
    modules: ['./mods/register.tsx'],
    hooks: {
      SessionStart: [
        { matcher: 'startup|resume|clear|fork', hooks: [{ type: 'command', command: '"${CLAUDE_PLUGIN_ROOT}/hooks/smns-record.sh"' }] },
        { matcher: 'startup|resume|clear|compact|fork', hooks: [{ type: 'command', command: '"${CLAUDE_PLUGIN_ROOT}/hooks/smns-guide.sh"', timeout: 10 }] },
        { matcher: 'startup|resume|clear|compact|fork', hooks: [{ type: 'command', command: '"${CLAUDE_PLUGIN_ROOT}/hooks/smns-tasks.sh"', timeout: 30 }, { type: 'prompt', prompt: 'not a command' }] },
        { matcher: 'compact', hooks: [{ type: 'command', command: '"${CLAUDE_PLUGIN_ROOT}/hooks/smns-derive.sh"', timeout: 10 }] },
      ],
      Stop: [{ hooks: [{ type: 'command', command: '"${CLAUDE_PLUGIN_ROOT}/hooks/smns-record.sh"' }] }],
    },
  };

  it('takes the start hooks the engine runs for a source, each matcher read whole as a pattern, the command hooks alone and in order', () => {
    const at = (name: string) => `"\${CLAUDE_PLUGIN_ROOT}/hooks/${name}"`;
    expect(startHookCommands(hooks, 'startup')).toEqual([at('smns-record.sh'), at('smns-guide.sh'), at('smns-tasks.sh')]);
    expect(startHookCommands(hooks, 'compact')).toEqual([at('smns-guide.sh'), at('smns-tasks.sh'), at('smns-derive.sh')]);
    expect(startHookCommands(hooks, 'start'), 'a part of a name is no match').toEqual([]);
    expect(startHookCommands({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'a' }] }, { matcher: '*', hooks: [{ type: 'command', command: 'b' }] }, { matcher: '', hooks: [{ type: 'command', command: 'c' }] }] } }, 'startup'), 'no matcher, "*" and "" match every source').toEqual(['a', 'b', 'c']);
    expect(startHookCommands({}, 'startup')).toEqual([]);
    expect(startHookCommands(null, 'startup')).toEqual([]);
  });

  it('stands in for the engine’s record of a running session and for its start’s payload, as sminos reads them', () => {
    expect(standInRecord({ pid: 4242, session: 'S', cwd: '/tmp/b2l.x/work', startedAt: 1_700_000_000_000 })).toEqual({ pid: 4242, sessionId: 'S', cwd: '/tmp/b2l.x/work', startedAt: 1_700_000_000_000, kind: 'interactive', entrypoint: 'cli', status: 'idle' });
    // B10: an inbox named as an engine names its own, where one is given
    expect(standInRecord({ pid: 4242, session: 'S', cwd: '/tmp/b2l.x/work', startedAt: 1_700_000_000_000, inbox: '/tmp/b2l.x/b10.sock' })).toMatchObject({ sessionId: 'S', messagingSocketPath: 'uds:/tmp/b2l.x/b10.sock' });
    expect(JSON.parse(startPayload({ session: 'S', transcript: '/tmp/b2l.x/home/.stand-in/S.jsonl', cwd: '/tmp/b2l.x/work', source: 'startup' }))).toEqual({ session_id: 'S', transcript_path: '/tmp/b2l.x/home/.stand-in/S.jsonl', cwd: '/tmp/b2l.x/work', hook_event_name: 'SessionStart', source: 'startup' });
  });

  // three tasks as `sminos task show --json` reads them: a done waiting for its asker, a decline, and one with none
  const done = { key: 't1.1', kind: 'done', text: 'logged in', wake: false, shown: null, send: null, retold: null };
  const declined = { key: 't2.1', kind: 'declined', text: 'not mine', wake: false, shown: null, send: null, retold: null };
  const tasks = [{ id: 't1', outcomes: [done] }, { id: 't2', outcomes: [declined] }, { id: 't3', outcomes: [] }];
  const notice: LogEvent = { writer: 'm/1', seq: 4, kind: 'human', notice: 'tasks', to: [{ session: 'S' }], text: '[tasks v2] …' };
  const joined: LogEvent = { writer: 'm/1', seq: 3, kind: 'joined' };
  const before = { sendings: sendingsOf(tasks), log: [joined, notice] };

  it('reads each task’s outcomes by key with what was sent for each, and the log’s notices of the board whoever they are to', () => {
    expect(Object.keys(sendingsOf(tasks))).toEqual(['t1', 't2', 't3']);
    expect(Object.keys(sendingsOf(tasks).t1!)).toEqual(['t1.1']);
    expect(sendingsOf([{ id: 't9' }]), 'a task with no outcomes field').toEqual({ t9: {} });
    expect(tasksNotices([joined, notice, { ...notice, seq: 5, to: [{ session: 'T' }] }, { ...notice, seq: 6, notice: undefined }])).toEqual([notice, { ...notice, seq: 5, to: [{ session: 'T' }] }]);
  });

  it('finds nothing a reopen made where every outcome has the keys it had with what was sent for it, and the log no new notice, whatever else it gained', () => {
    const after = { sendings: sendingsOf(tasks), log: [notice, joined, { writer: 'm/1', seq: 9, kind: 'say', text: 'hello' }] };
    expect(reopenMadeProblems(before, after)).toEqual([]);
  });

  it('names an outcome key a task did not have, one it lost, a sending, showing or retelling that moved, and a notice the log did not hold', () => {
    const changed = (over: Record<string, unknown>) => sendingsOf([{ id: 't1', outcomes: [{ ...done, ...over }] }, tasks[1]!, tasks[2]!]);
    expect(reopenMadeProblems(before, { ...before, sendings: sendingsOf([{ id: 't1', outcomes: [done, { ...done, key: 't1.2' }] }, tasks[1]!, tasks[2]!]) })).toEqual(['t1 has an outcome it did not have: t1.2']);
    expect(reopenMadeProblems(before, { ...before, sendings: sendingsOf([{ id: 't1', outcomes: [done] }, { id: 't2', outcomes: [] }, tasks[2]!]) })).toEqual(['t2 no longer has its outcome t2.1']);
    expect(reopenMadeProblems(before, { ...before, sendings: sendingsOf([tasks[0]!, tasks[2]!]) })).toEqual(['t2 no longer has its outcome t2.1']);
    expect(reopenMadeProblems(before, { ...before, sendings: sendingsOf([...tasks, { id: 't4', outcomes: [{ ...done, key: 't4.1' }] }]) })).toEqual(['t4 has an outcome it did not have: t4.1']);
    expect(reopenMadeProblems(before, { ...before, sendings: changed({ send: { state: 'due' } }) })[0]).toMatch(/^t1\.1: what was sent for it moved/);
    expect(reopenMadeProblems(before, { ...before, sendings: changed({ shown: { session: 'S' } }) })[0]).toMatch(/^t1\.1: what was sent for it moved/);
    expect(reopenMadeProblems(before, { ...before, sendings: changed({ retold: '2026-12-01T00:00:00.000Z' }) })[0]).toMatch(/^t1\.1: what was sent for it moved/);
    expect(reopenMadeProblems(before, { ...before, sendings: changed({ text: 'another note', wake: true }) }), 'only the sending record is held, not the note').toEqual([]);
    expect(reopenMadeProblems(before, { ...before, log: [joined, notice, { ...notice, seq: 7 }] })).toEqual(['the log holds a tasks notice it did not hold: m/1#7']);
  });
});

describe('B6’s steps, held to what they claim: the stopped member, the log reader calibrated, the two seconds judged, the history in order', () => {
  it('reads strictly where a dropped line would hide an event: a line that does not parse is an error naming it', () => {
    expect(jsonLines('{"a":1}\n\n{"b":2}\n', { strict: true })).toEqual([{ a: 1 }, { b: 2 }]);
    expect(() => jsonLines('{"a":1}\nnot json\n', { strict: true })).toThrow(/line 2 .*does not parse: not json/);
    expect(jsonLines('{"a":1}\nnot json\n'), 'the transcripts’ reader still leaves a broken line out').toEqual([{ a: 1 }]);
  });

  it('reads the writer and seq `sminos say` recorded, a writer holding a colon or a slash included', () => {
    expect(recordedOf('recorded host.local/human:1 in work\n')).toEqual({ writer: 'host.local/human', seq: 1 });
    expect(recordedOf('recorded a:b/human:12 in work\n')).toEqual({ writer: 'a:b/human', seq: 12 });
    expect(recordedOf('nothing recorded\n')).toBeNull();
  });

  it('holds the log reader to the rig’s own message: absent from the baseline, present after by writer and seq, its text whole', () => {
    const control = { writer: 'm/human', seq: 4, text: 'the rig’s own line' };
    const said: LogEvent = { writer: 'm/human', seq: 4, kind: 'human', text: control.text };
    const other: LogEvent = { writer: 'm/s1', seq: 2, kind: 'say', text: 'x' };
    expect(logControlProblems([other], [other, said], control)).toEqual([]);
    expect(logControlProblems([other], [other], control)).toEqual(['the log reader did not see the rig’s own message m/human#4: what it reads proves nothing about a notice']);
    expect(logControlProblems([], [], control)).toHaveLength(1);
    expect(logControlProblems([said], [said], control)).toEqual(['the baseline already held the rig’s own message m/human#4, written after it was read']);
    expect(logControlProblems([], [{ ...said, text: 'another' }], control)).toEqual(['m/human#4 reads “another”, not the rig’s own message']);
  });

  it('finds the asker a stopped member, or says what it is', () => {
    const sid = '5eed0000-0000-4000-8000-0000000000b6';
    expect(memberProblem([{ session: sid, state: 'stopped' }], sid)).toBeNull();
    expect(memberProblem([{ session: 'other', state: 'stopped' }], sid)).toBe(`${sid} is no member of the scratch project`);
    expect(memberProblem([{ session: sid, state: 'idle' }], sid)).toBe(`${sid} is a member but idle, not stopped: a human’s act on its tasks would not wait for its next start`);
  });

  it('judges a measured time against the load-aware budget: the bound on a quiet machine, its loose ceiling on a loaded one', () => {
    const quiet = { load: 0.5, cores: 8 };
    const loaded = { load: 40, cores: 8 };
    expect(latencyVerdict('under Open', 1_200, 2_000, quiet, 0, {})).toEqual({ ms: 1_200, ceiling: 2_000, loosened: null, problem: null });
    expect(latencyVerdict('under Open', 2_400, 2_000, quiet, 0, {}).problem).toBe('under Open: 2400 ms, past 2000 ms');
    const late = latencyVerdict('under Open', 2_400, 2_000, loaded, 0, {});
    expect(late.problem, 'within the loaded ceiling').toBeNull();
    expect(late.ceiling).toBe(10_000);
    expect(late.loosened).toMatch(/^under Open: 2400 ms against 2000 ms, held to 10000 ms at load 40/);
  });

  it('holds a reopened withdrawal’s history to both events, in order, the withdrawal’s reason kept', () => {
    const want = { reason: 'not needed now', reopened: 'reopened it' };
    const withdrawn = { kind: 'withdrawn', text: 'Withdrawn: not needed now' };
    const reopened = { kind: 'person', text: 'You reopened it' };
    expect(withdrawnThenReopenedProblem([{ kind: 'person', text: 'a note' }, withdrawn, reopened], want)).toBeNull();
    expect(withdrawnThenReopenedProblem([reopened], want), 'the reopen alone').toBe('the history ends person, not withdrawn then the reopen');
    expect(withdrawnThenReopenedProblem([reopened, withdrawn], want)).toBe('the history ends person, withdrawn, not withdrawn then the reopen');
    expect(withdrawnThenReopenedProblem([{ ...withdrawn, text: 'Withdrawn' }, reopened], want)).toBe('the withdrawal does not keep its reason, “not needed now”');
    expect(withdrawnThenReopenedProblem([withdrawn, { ...reopened, text: 'a comment' }], want)).toBe('the last event is not the reopen');
  });

  it('holds `sminos task show`’s text to a withdrawn line, its reason, then a reopened line', () => {
    const text = 't3 optional "Order a proof"\n  withdrawn  2026-12-02 08:00  not needed now\n  reopened  2026-12-02 08:05\n';
    expect(showHistoryProblem(text, 'not needed now')).toBeNull();
    expect(showHistoryProblem('t3\n  reopened  2026-12-02 08:05\n', 'not needed now')).toBe('no withdrawn line');
    expect(showHistoryProblem('t3\n  withdrawn  x  not needed now\n', 'not needed now')).toBe('no reopened line');
    expect(showHistoryProblem('t3\n  reopened  y\n  withdrawn  x  not needed now\n', 'not needed now')).toBe('the withdrawn line is not before the reopened one');
    expect(showHistoryProblem('t3\n  withdrawn  x\n  reopened  y\n', 'not needed now')).toBe('the withdrawn line does not keep its reason, “not needed now”');
  });
});

describe('the log’s writer ids in evidence that leaves the machine: aliased, never raw', () => {
  const HOST = 'harbour-mini.example';
  const human = `${HOST}/human`;
  const asker = `${HOST}/5eed0000-0000-4000-8000-0000000000b6`;
  const log: LogEvent[] = [
    { writer: asker, seq: 2, kind: 'say', text: 'joined' },
    { writer: human, seq: 1, kind: 'human', notice: 'tasks', text: 'a notice' },
  ];

  it('gives each writer one alias for the run, the human’s its own name, and rewrites a text naming a writer or its machine', () => {
    const writers = writerAliases();
    expect(writers.events(log).map((e) => e.writer)).toEqual(['session-writer-1', 'human-writer']);
    expect(writers.of(asker), 'the same alias on every read').toBe('session-writer-1');
    expect(writers.of(`${HOST}/another`)).toBe('session-writer-2');
    expect(writers.text(`the log holds a tasks notice it did not hold: ${human}#1, from ${HOST}`)).toBe('the log holds a tasks notice it did not hold: human-writer#1, from this-machine');
    expect(writers.text('nothing of the log'), 'a text naming no writer as it was').toBe('nothing of the log');
  });

  it('writes a reopen step’s evidence with no raw writer id and no machine name, its aliases those of the diagnostics', () => {
    const writers = writerAliases();
    const sendings = { t1: { 't1.1': JSON.stringify({ state: 'sent', how: 'notice', writer: human, project: 'local-work' }) } };
    const ownLine = { writer: human, seq: 3, text: 'the run’s own line' };
    const written = reopenEvidence(writers, { sendings, log }, { sendings, log: [...log, { writer: human, seq: 3, kind: 'human', text: ownLine.text }] }, ownLine);
    expect(written).not.toContain(HOST);
    expect(written).not.toContain(human);
    expect(written).not.toContain(asker);
    expect(JSON.parse(written).ownLine).toEqual({ writer: 'human-writer', seq: 3, text: ownLine.text });
    expect(writers.text(logControlProblems(log, log, ownLine)[0]!)).toBe('the log reader did not see the rig’s own message human-writer#3: what it reads proves nothing about a notice');
  });
});

describe('a run’s recorded verdict', () => {
  it('counts the soft checks that failed, each by its first line, so a run red in its report is red in its steps’ record too', () => {
    expect(softFailure([])).toBeNull();
    expect(softFailure([{ message: 'Error: S a stopped member of the scratch project\n\nexpect(received).toBeNull()' }])?.message).toBe('1 soft check failed: Error: S a stopped member of the scratch project');
    expect(softFailure([{ message: 'a\nb' }, {}])?.message).toBe('2 soft checks failed: a; (no message)');
  });
});

describe('a Done pressed on the card of a stopped asker', () => {
  it('asks for what the card drew: a box cleared asks no wake and is told at the next start; no box, a held asker’s, leaves the wake to the class', () => {
    expect(doneFromCard(true)).toEqual({ wake: false, told: 'next-start' });
    expect(doneFromCard(false)).toEqual({ wake: null, told: 'wake' });
  });

  it('finds the processes whose command line names a session, the rig’s own reader aside', () => {
    const sid = '5eed0000-0000-4000-8000-0000000000b6';
    const ps = ` 101 /bin/sleep 300\n 202 claude --resume ${sid} --print\n 303 /bin/ps -Ao pid=,command=\n`;
    expect(namingProcesses(ps, sid)).toEqual([`202 claude --resume ${sid} --print`]);
    expect(namingProcesses(' 101 /bin/sleep 300\n', sid)).toEqual([]);
  });
});

// The Task Board's B7, M8 (docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md, M8's Decisions and Concrete
// Steps): what both rigs decide of their B7 steps without running anything.
describe('B7’s steps: the installed board held to the pin, the older sminos, a file’s path as `task show` prints it', () => {
  const provenance = readFileSync(resolve(__dirname, '../fixtures/task-board/PROVENANCE.md'), 'utf8');
  const pin = { set: 7, digest: 'a'.repeat(64) };
  const reader = (set: unknown) => JSON.stringify({ v: 1, set, seq: 0, tasks: [] });
  const manifest = (version: unknown, digest: unknown) => JSON.stringify({ digest, files: {}, version });

  it('reads the pinned set’s version and digest from PROVENANCE.md, as its manifest carries them', () => {
    const pinned = pinnedSet(provenance);
    const own = JSON.parse(readFileSync(resolve(__dirname, '../fixtures/task-board/set/MANIFEST.json'), 'utf8')) as { version: number; digest: string };
    expect(pinned).toEqual({ set: own.version, digest: own.digest });
    expect(pinned).toEqual({ set: 11, digest: 'a39d8ca5b04093714a0038407e6a338de11200299b820c0d28cdf4231ad6cd03' }); // B10's M2: the set B9's M1 published, after B10's M1's 10
    expect(() => pinnedSet('# nothing')).toThrow(/no version and digest/);
  });

  it('takes an installed board whose reader gives the pinned set and whose manifest carries its version and digest, and names why it refuses any other', () => {
    const held = [pin];
    expect(releasedSetProblem(reader(7), manifest(7, pin.digest), held)).toBeNull();
    expect(releasedSetProblem(`${reader(7)}\n`, manifest(7, pin.digest), held), 'a trailing line ending').toBeNull();
    expect(releasedSetProblem(reader(6), manifest(7, pin.digest), held)).toMatch(/gives set 6, not 7/);
    expect(releasedSetProblem(reader(8), manifest(7, pin.digest), held)).toMatch(/gives set 8, not 7/);
    expect(releasedSetProblem(JSON.stringify({ v: 1, seq: 0, tasks: [] }), manifest(7, pin.digest), held)).toMatch(/gives no set/);
    expect(releasedSetProblem(reader('7'), manifest(7, pin.digest), held)).toMatch(/gives no set/);
    expect(releasedSetProblem('usage: sminos task', manifest(7, pin.digest), held)).toMatch(/reader’s answer is not JSON/);
    expect(releasedSetProblem(reader(7), manifest(7, 'b'.repeat(64)), held)).toMatch(/digest b{64}, not set 7’s a{64}/);
    expect(releasedSetProblem(reader(7), manifest(6, pin.digest), held)).toMatch(/version 6, not the reader’s 7/);
    expect(releasedSetProblem(reader(7), '{', held)).toMatch(/MANIFEST\.json is not JSON/);
  });

  it('takes a later set that keeps the pin’s acts under its own digest alone; none is named after set 11’s pin', () => {
    const later = { set: 8, digest: 'c'.repeat(64) };
    const held = [pin, later];
    expect(releasedSetProblem(reader(8), manifest(8, later.digest), held)).toBeNull();
    expect(releasedSetProblem(reader(7), manifest(7, pin.digest), held), 'the pin still').toBeNull();
    expect(releasedSetProblem(reader(8), manifest(8, pin.digest), held), 'a later set under the pin’s digest').toMatch(/digest a{64}, not set 8’s c{64}/);
    expect(releasedSetProblem(reader(8), manifest(7, pin.digest), held), 'a reader and a manifest of two sets').toMatch(/version 7, not the reader’s 8/);
    expect(releasedSetProblem(reader(9), manifest(9, 'd'.repeat(64)), held), 'a set not named is refused').toMatch(/gives set 9, not 7 or 8/);
    expect(LATER_SETS).toEqual([]);
  });

  it('names the last sminos release before B7’s M1 by its release commit, and refuses an archive that is not it', () => {
    expect(OLDER_SMINOS).toEqual({ version: '1.73.0', commit: expect.stringMatching(/^[0-9a-f]{40}$/), set: 6 });
    const plugin = (version: unknown) => JSON.stringify({ name: 'sminos', version });
    expect(olderSminosProblem(plugin('1.73.0'), manifest(6, 'c'.repeat(64)))).toBeNull();
    expect(olderSminosProblem(plugin('1.74.0'), manifest(6, 'c'.repeat(64)))).toMatch(/1\.74\.0, not 1\.73\.0/);
    expect(olderSminosProblem(plugin('1.73.0'), manifest(7, 'c'.repeat(64)))).toMatch(/set’s version 7, not 6/);
    expect(olderSminosProblem('{', manifest(6, 'c'.repeat(64)))).toMatch(/not JSON/);
    expect(olderSminosProblem(plugin('1.73.0'), '')).toMatch(/not JSON/);
  });

  it('finds the path `sminos task show` prints for a file, under the sminos home it was run over', () => {
    const id = 'd'.repeat(64);
    const text = ['t9  needed  open  "Rotate the key"', 'files', `  console.png  image/png  445 bytes  /tmp/b2l.x/s/tasks/files/${id}.png`, `  other.png  image/png  445 bytes  /tmp/b2l.x/s/tasks/files/${'e'.repeat(64)}.png`].join('\n');
    expect(shownFilePath(text, '/tmp/b2l.x/s', id)).toBe(`/tmp/b2l.x/s/tasks/files/${id}.png`);
    expect(shownFilePath(text.replace(`${id}.png`, `${id}.mp4`), '/tmp/b2l.x/s', id)).toBe(`/tmp/b2l.x/s/tasks/files/${id}.mp4`);
    expect(shownFilePath(text, '/tmp/b2l.y/s', id), 'another home').toBeNull();
    expect(shownFilePath(text, '/tmp/b2l.x/s', 'f'.repeat(64)), 'a file it does not print').toBeNull();
    expect(shownFilePath(`${text}\n  again.png  image/png  445 bytes  /tmp/b2l.x/s/tasks/files/${id}.png`, '/tmp/b2l.x/s', id), 'printed twice, the one path').toBe(`/tmp/b2l.x/s/tasks/files/${id}.png`);
  });
});

describe('B8’s steps: the reader at 8, the day’s turn by the zone, a deferral’s outcome, the start line, the page’s title', () => {
  it('holds the installed reader to the set’s version 8, the board’s own for a door that takes a deferral', () => {
    expect(SET_B8).toBe(SET_DEFERS);
    expect(readerSetProblem('{"v":1,"set":8,"seq":0,"tasks":[]}', SET_B8)).toBeNull();
    expect(readerSetProblem('{"v":1,"set":9,"seq":0,"tasks":[]}', SET_B8), 'a later set keeps the deferral').toBeNull();
    expect(readerSetProblem('{"v":1,"set":7,"seq":0,"tasks":[]}', SET_B8)).toMatch(/set 7, older than the set’s version 8/);
    expect(readerSetProblem('{"v":1,"set":7,"seq":0,"tasks":[]}'), 'B6’s floor still 6').toBeNull();
  });

  it('turns the day between the two zones at every hour of a day, across a month’s and a year’s end', () => {
    expect(ZONES.behind.hours - ZONES.ahead.hours).toBe(-26);
    for (const start of ['2026-12-31T00:00:00Z', '2026-02-28T00:00:00Z', '2028-02-28T00:00:00Z']) {
      for (let minutes = 0; minutes < 24 * 60; minutes += 17) {
        const at = Date.parse(start) + minutes * 60_000;
        const turn = zoneTurn(at);
        expect(turn.turns, new Date(at).toISOString()).toBe(true);
        expect(turn.until > turn.behind && turn.until <= turn.ahead).toBe(true);
      }
    }
    // 11:00 UTC: 23:00 the day before under the first zone, 01:00 two days on under the second
    expect(zoneTurn(Date.parse('2026-12-31T11:00:00Z'))).toEqual({ behind: '2026-12-30', ahead: '2027-01-01', until: '2026-12-31', turns: true });
    expect(zoneTurn(Date.parse('2026-12-31T13:00:00Z'))).toEqual({ behind: '2026-12-31', ahead: '2027-01-01', until: '2027-01-01', turns: true });
    expect(dayInZone(Date.parse('2026-12-05T10:00:00Z'), 14)).toBe('2026-12-06');
    expect(dayAfter('2028-02-28')).toBe('2028-02-29');
    expect(dayAfter('2026-12-31')).toBe('2027-01-01');
    // the first zone's date turns at noon UTC
    expect(msToZoneMidnight(Date.parse('2026-12-05T11:58:00Z'), ZONES.behind.hours)).toBe(120_000);
    expect(msToZoneMidnight(Date.parse('2026-12-05T12:00:00Z'), ZONES.behind.hours)).toBe(86_400_000);
    expect(msToZoneMidnight(Date.parse('2026-12-05T09:30:00Z'), ZONES.ahead.hours)).toBe(30 * 60_000);
  });

  it('reads a deferral’s outcome: form 4, its day, and sent for the live alone or not at all', () => {
    const sent = { state: 'sent', how: 'notice', liveOnly: true, session: 'S' };
    const outcome = { key: 't1.1', kind: 'comment', text: 'after the release', form: 4, deferred: { until: '2099-12-10' }, send: sent };
    const want = { key: 't1.1', until: '2099-12-10', text: 'after the release', session: 'S', sent: 'live' as const };
    expect(deferOutcomeProblems(outcome, want)).toEqual([]);
    expect(deferOutcomeProblems(undefined, want)).toEqual(['no outcome t1.1']);
    expect(deferOutcomeProblems({ ...outcome, form: 1 }, want)).toEqual(['t1.1 is of form 1, not 4']);
    expect(deferOutcomeProblems({ ...outcome, deferred: { until: null } }, want)).toEqual(['t1.1’s deferral names {"until":null}, not until "2099-12-10"']);
    expect(deferOutcomeProblems({ ...outcome, send: { ...sent, liveOnly: false } }, want)).toEqual(["t1.1's send has liveOnly false, not true"]);
    expect(deferOutcomeProblems({ ...outcome, kind: 'done' }, want)[0]).toMatch(/is a done/);
    const quiet = { ...outcome, deferred: { until: null }, text: '', send: null };
    expect(deferOutcomeProblems(quiet, { ...want, until: null, text: '', sent: 'none' })).toEqual([]);
    expect(deferOutcomeProblems({ ...quiet, send: { state: 'due' } }, { ...want, until: null, text: '', sent: 'none' })[0]).toMatch(/where nothing is sent or due/);
  });

  it('holds a start line to each act named whole, and to none of the titles and notes', () => {
    const line = 'tasks: the human acted on 3 of your tasks: deferred t2; deferred t12; marked t7 done. Read one: sminos task show t2';
    expect(startNamesProblems(line, ['deferred t2', 'deferred t12', 'marked t7 done'], ['Sign the lease', 'after the release'])).toEqual([]);
    expect(startNamesProblems('…: deferred t12. Read one', ['deferred t1'], [])).toEqual(['it does not name “deferred t1”']);
    expect(startNamesProblems(line, [], ['t12; marked'])).toEqual(['it holds “t12; marked”']);
  });

  it('writes the page’s title over its open blocking tasks', () => {
    expect(pageTitleOf(2)).toBe('(2) Tasks');
    const now = Date.parse('2026-12-05T12:00:00Z');
    const untilRow = (shown: string) => `until ${shown}`;
    expect(['2026-12-06', '2026-12-31', '2027-01-04', '2099-12-10'].map((day) => untilRowOf(day, now, untilRow))).toEqual(['until Dec 6', 'until Dec 31', 'until Jan 4, 2027', 'until Dec 10, 2099']);
    expect(pageTitleOf(0)).toBe('Tasks');
  });
});

describe('B8’s terminal step, shared by both rigs', () => {
  const said = (verdict: Record<string, unknown>) => `key 5eed\n${JSON.stringify({ v: 1, ...verdict })}\n`;
  const answers: Record<string, { status: number; stdout: string; stderr: string }> = {
    defer: { status: 0, stdout: said({ act: 'defer', verdict: 'applied', task: 't7' }), stderr: '' },
    undefer: { status: 0, stdout: said({ act: 'undefer', verdict: 'applied', task: 't7' }), stderr: '' },
    'undefer-again': { status: 3, stdout: said({ act: 'undefer', verdict: 'open', task: 't7' }), stderr: '' },
    revise: { status: 0, stdout: 't7 revision 2\n', stderr: '' },
    stale: { status: 3, stdout: said({ act: 'defer', verdict: 'stale', task: 't7', revision: 2 }), stderr: '' },
    'until-past': { status: 3, stdout: said({ act: 'defer', verdict: 'refused', reason: 'until-past' }), stderr: '' },
  };

  it('reads a verdict from a JSON last line alone: a revise’s words are no verdict, and do not throw', () => {
    expect(verdictLine(answers.defer!.stdout)).toMatchObject({ verdict: 'applied' });
    expect([verdictLine('t7 revision 2\n'), verdictLine(''), verdictLine('[1]'), verdictLine('null')]).toEqual([null, null, null, null]);
  });

  it('holds the revise to the line it prints, and each door verb to its exit and verdict', () => {
    const steps = shellDeferrals('t7', '2099-12-10', 'New title');
    expect(steps.map((step) => step.name)).toEqual(['defer', 'undefer', 'undefer-again', 'revise', 'stale', 'until-past']);
    for (const step of steps) expect(shellDeferralProblems(step, answers[step.name]!), step.name).toEqual([]);
    const revise = steps.find((step) => step.name === 'revise')!;
    expect(revise.asAsker).toBe(true);
    expect(shellDeferralProblems(revise, { status: 0, stdout: 't7 revision 3\n', stderr: '' })).toEqual(['revise: printed "t7 revision 3", not "t7 revision 2"']);
    expect(shellDeferralProblems(steps[4]!, { status: 0, stdout: said({ act: 'defer', verdict: 'applied', task: 't7' }), stderr: '' })).toEqual(['stale: exit 0, not 3', 'stale: verdict "applied", not "stale"', 'stale: revision undefined, not 2']);
    expect(shellDeferralProblems(steps[0]!, { status: 2, stdout: '', stderr: 'usage\n' })).toEqual(['defer: exit 2, not 0 (usage)', 'defer: no verdict on its last line']);
  });

  it('runs the six in order, the asker’s session for the revise alone, the board read once after the first defer; and stops at the first wrong answer', async () => {
    const calls: { args: string[]; extra: Record<string, string> }[] = [];
    const after: number[] = [];
    const shell = async (args: string[], extra: Record<string, string>) => {
      calls.push({ args, extra });
      const name = ['defer', 'undefer', 'undefer-again', 'revise', 'stale', 'until-past'][calls.length - 1]!;
      return answers[name]!;
    };
    const run = await runShellDeferrals(shell, { task: 't7', until: '2099-12-10', title: 'New title', asker: { CLAUDE_CODE_SESSION_ID: 's' }, afterDefer: async (at) => after.push(at) });
    expect(calls.map((call) => call.args.slice(0, 3).join(' '))).toEqual(['task defer t7@1', 'task undefer t7', 'task undefer t7', 'task revise t7', 'task defer t7@1', 'task defer t7@2']);
    expect(calls.map((call) => Object.keys(call.extra).length)).toEqual([0, 0, 0, 1, 0, 0]);
    expect(after).toHaveLength(1);
    expect(run.ran.revise).toEqual({ status: 0, answer: null, printed: 't7 revision 2' });
    let n = 0;
    const wrong = async () => (++n === 2 ? { status: 3, stdout: said({ act: 'undefer', verdict: 'open', task: 't7' }), stderr: '' } : answers.defer!);
    await expect(runShellDeferrals(wrong, { task: 't7', until: '2099-12-10', title: 'x', asker: {}, afterDefer: async () => 0 })).rejects.toThrow('undefer: exit 3, not 0');
    expect(n).toBe(2);
  });
});

describe('B8’s M6 steps: who closed a task, what a session’s done and reopen made, a dismissal, the start line’s sentences', () => {
  const S = '5eed0000-0000-4000-8000-0000000000d8';
  const S2 = '5eed0000-0000-4000-8000-0000000000d9';
  const by = (session: string, alias: string | null = 'harbour-two') => ({ thread: null, session, alias, project: 'p' });
  const sent = (liveOnly: boolean) => ({ state: 'sent', how: 'notice', session: S, liveOnly, at: 'x', agent: null, project: 'p', answer: 'sent' });
  const done = (over: Partial<ClosedStoreTask> = {}): ClosedStoreTask => ({
    id: 't7',
    state: 'done',
    revision: 1,
    closed: { how: 'done', seq: 9, at: 'a', text: 'ran it', by: by(S2) },
    closings: [],
    outcomes: [{ key: 't7.1', kind: 'done', text: 'ran it', form: 5, wake: true, revision: 1, by: by(S2), send: sent(false) }],
    ...over,
  });

  it('holds M6’s steps to the set’s version 9, the board’s own for a door that takes a dismissal', () => {
    expect(SET_B8_CLOSERS).toBe(SET_DISMISS);
    expect(readerSetProblem('{"v":1,"set":9,"seq":0,"tasks":[]}', SET_B8_CLOSERS)).toBeNull();
    expect(readerSetProblem('{"v":1,"set":8,"seq":0,"tasks":[]}', SET_B8_CLOSERS)).toMatch(/set 8, older than the set’s version 9/);
  });

  it('reads another session’s done: the closing its, one outcome made, a done’s of form 5 by it, sent to the asker as a notice that can wake', () => {
    const read = sessionDoneProblems(done(), { session: S2, text: 'ran it', own: false, before: [] });
    expect(read.problems).toEqual([]);
    expect(sessionOutcomeProblems(read.made, { kind: 'session-done', by: S2, asker: S, text: 'ran it', blocking: true })).toEqual([]);
    expect(sessionOutcomeProblems(read.made, { kind: 'session-done', by: S2, asker: S, text: 'ran it', blocking: false })).toEqual(['t7.1 has wake true, not false', "t7.1's send has liveOnly false, not true"]);
    expect(sessionOutcomeProblems({ ...read.made!, form: 1, by: null }, { kind: 'session-done', by: S2, asker: S, text: 'ran it', blocking: true })).toEqual(['t7.1 has form 1, not 5', `t7.1 names null, not the session ${S2}`]);
    expect(sessionOutcomeProblems(null, { kind: 'session-done', by: S2, asker: S, text: 'ran it', blocking: true })).toEqual(['no outcome was made']);
    expect(sessionDoneProblems(done(), { session: S2, text: 'ran it', own: false, before: ['t7.1'] }).problems).toEqual(['t7 has 0 new outcomes, not one: none']);
    expect(sessionDoneProblems(done({ closed: { how: 'done', seq: 9, at: 'a', text: 'ran it' } }), { session: S2, text: 'ran it', own: false, before: [] }).problems).toEqual([`t7’s closing names null, not the session ${S2}`]);
  });

  it('reads a session’s own done: its closing, the same last in `closings`, and no outcome', () => {
    const own = done({ closed: { how: 'done', seq: 9, at: 'a', text: 'mine', by: by(S) }, closings: [{ how: 'done', seq: 9, at: 'a', text: 'mine', by: by(S) }], outcomes: [] });
    expect(sessionDoneProblems(own, { session: S, text: 'mine', own: true, before: [] }).problems).toEqual([]);
    expect(sessionDoneProblems({ ...own, closings: [] }, { session: S, text: 'mine', own: true, before: [] }).problems).toEqual(['t7’s last closing kept is null, not the session’s own done']);
    expect(sessionDoneProblems({ ...own, outcomes: done().outcomes }, { session: S, text: 'mine', own: true, before: [] }).problems).toEqual(['t7, the session’s own done, made outcomes: t7.1']);
  });

  it('reads another session’s reopen: a comment’s kind, no words, no wake, form 6 at its revision, sent for the live alone', () => {
    const reopen = { key: 't7.2', kind: 'comment', text: '', form: 6, wake: false, revision: 2, by: by(S2), send: sent(true) };
    expect(sessionOutcomeProblems(reopen, { kind: 'session-reopen', by: S2, asker: S, revision: 2 })).toEqual([]);
    expect(sessionOutcomeProblems({ ...reopen, text: 'why', send: sent(false) }, { kind: 'session-reopen', by: S2, asker: S, revision: 2 })).toEqual(['t7.2 has text "why", not ""', "t7.2's send has liveOnly false, not true"]);
  });

  it('reads a dismissal: marked, the note, no closer, the same last in `closings`, no deferral', () => {
    const closing = { how: 'done', seq: 12, at: 'a', text: 'already merged', dismissed: true };
    const task = done({ closed: closing, closings: [closing], outcomes: [], deferred: null });
    expect(dismissedProblems(task, { text: 'already merged' })).toEqual([]);
    expect(dismissedProblems({ ...task, closed: { ...closing, by: by(S) } }, { text: 'already merged' })).toEqual([`t7’s dismissal names a session, ${JSON.stringify(by(S))}`]);
    expect(dismissedProblems({ ...task, deferred: { until: null } }, { text: 'already merged' })).toEqual(['t7 still holds a deferral']);
    expect(dismissedProblems({ ...task, state: 'open', closed: null, closings: [] }, { text: 'already merged' })).toHaveLength(3);
  });

  it('reads `sminos task show` as text: who marked it done, or that the human dismissed it, each with its history line', () => {
    expect(showWho({ session: S2, alias: 'harbour-two' })).toBe('harbour-two');
    expect(showWho({ session: S2, alias: null })).toBe('[5eed0000]');
    const text = 't7 blocking "Sign it" …\n  asked by quay [5eed0000], at revision 1, done by harbour-two\n  created 2026-12-05 10:00\n\n  done  2026-12-05 10:01  by harbour-two  "ran it"\n    sent to quay';
    expect(showClosedProblems(text, { who: 'harbour-two', note: 'ran it' })).toEqual([]);
    expect(showClosedProblems(text, { who: '[5eed0000]', note: 'ran it' })).toHaveLength(2);
    const dismissed = '  asked by quay, at revision 1, done, dismissed by the human: nobody was told\n\n  dismissed  2026-12-05 10:01  "already merged"';
    expect(showClosedProblems(dismissed, { dismissed: true, note: 'already merged' })).toEqual([]);
    expect(showClosedProblems(text, { dismissed: true, note: 'ran it' })).toEqual(['it does not say the human dismissed it and nobody was told', 'no history line “dismissed … "ran it"”']);
  });

  it('tells what an act made from what moved: a new outcome key by its task, and any sending record that moved or went', () => {
    const before = sendingsOf([{ id: 't7', outcomes: [{ key: 't7.1', send: null }] }, { id: 't8', outcomes: [] }]);
    const after = sendingsOf([{ id: 't7', outcomes: [{ key: 't7.1', send: null }, { key: 't7.2', send: { state: 'sent' } }] }, { id: 't8', outcomes: [] }]);
    expect(newOutcomeKeys(before, after)).toEqual([{ task: 't7', key: 't7.2' }]);
    expect(movedSendingProblems(before, after)).toEqual([]);
    const moved = sendingsOf([{ id: 't7', outcomes: [{ key: 't7.1', shown: { session: S } }] }]);
    expect(movedSendingProblems(before, moved)).toEqual([`t7.1: what was sent for it moved, from {"send":null,"shown":null,"retold":null} to {"send":null,"shown":{"session":"${S}"},"retold":null}`]);
    expect(movedSendingProblems(before, sendingsOf([{ id: 't7', outcomes: [] }]))).toEqual(['t7 no longer has its outcome t7.1']);
  });

  describe('what an act made between two readings, and a reopened task’s history: one reading of them for both rigs', () => {
    const own = { writer: 'm/human', seq: 5, text: 'the run’s own line' };
    const ownEvent: LogEvent = { writer: own.writer, seq: own.seq, kind: 'say', text: own.text };
    const reopenNotice = (to: string, task = 't7', seq = 6): LogEvent => ({ writer: 'm/human', seq, kind: 'human', notice: 'tasks', to: [{ session: to }], text: `[tasks v6] Another session reopened ${task}, a task you assigned. Its comment is in the task: sminos task show ${task}` });
    const before = { sendings: sendingsOf([{ id: 't7', outcomes: [{ key: 't7.1', send: { state: 'sent' } }] }, { id: 't8', outcomes: [] }]), log: [] as LogEvent[] };
    const reopened = sendingsOf([{ id: 't7', outcomes: [{ key: 't7.1', send: { state: 'sent' } }, { key: 't7.2', send: { state: 'sent' } }] }, { id: 't8', outcomes: [] }]);
    const want = { task: 't7', key: 't7.2', kind: 'session-reopen' as const, asker: S };

    it('takes the one outcome key a task holds that the first reading did not', () => {
      expect(oneMadeKey(before.sendings, { id: 't7', outcomes: [{ key: 't7.1' }, { key: 't7.2' }] })).toEqual({ key: 't7.2', problems: [] });
      expect(oneMadeKey(before.sendings, { id: 't7', outcomes: [{ key: 't7.1' }] })).toEqual({ key: null, problems: ['t7 has 0 new outcomes, not one: none'] });
      expect(oneMadeKey(before.sendings, { id: 't8', outcomes: [{ key: 't8.1' }, { key: 't8.2' }] }).problems).toEqual(['t8 has 2 new outcomes, not one: t8.1, t8.2']);
    });

    it('reads another session’s act as that outcome and no other, nothing moved, the reader calibrated, one notice of its form to the asker', () => {
      const after = { sendings: reopened, log: [ownEvent, reopenNotice(S)] };
      expect(sessionActMadeProblems(before, after, own, want)).toEqual([]);
      expect(sessionActMadeProblems(before, after, own, { ...want, key: 't7.3' }), 'another key').toEqual(['the outcomes made are [{"task":"t7","key":"t7.2"}], not t7.3 of t7 alone']);
      const moved = sendingsOf([{ id: 't7', outcomes: [{ key: 't7.1', send: { state: 'due' } }, { key: 't7.2', send: { state: 'sent' } }] }, { id: 't8', outcomes: [] }]);
      expect(sessionActMadeProblems(before, { ...after, sendings: moved }, own, want)[0]).toMatch(/^t7\.1: what was sent for it moved/);
      expect(sessionActMadeProblems(before, { ...after, log: [reopenNotice(S)] }, own, want), 'the reader saw not the rig’s own line').toEqual([expect.stringMatching(/did not see the rig’s own message/)]);
      expect(sessionActMadeProblems(before, { ...after, log: [ownEvent, reopenNotice(S2)] }, own, want), 'to another session').toEqual([expect.stringMatching(/not the asker/)]);
      expect(sessionActMadeProblems(before, { ...after, log: [ownEvent, reopenNotice(S), reopenNotice(S, 't7', 7)] }, own, want), 'two notices').toEqual([expect.stringMatching(/2 new events, not one/)]);
      expect(sessionActMadeProblems(before, after, own, { ...want, kind: 'session-done' }), 'another form').toEqual([expect.stringMatching(/is not the notice of/)]);
    });

    it('reads an act that made nothing: the reader calibrated, no outcome, sending or notice made or moved', () => {
      expect(nothingMadeProblems(before, { ...before, log: [ownEvent] }, own)).toEqual([]);
      expect(nothingMadeProblems(before, { ...before, log: [] }, own)).toEqual([expect.stringMatching(/did not see the rig’s own message/)]);
      expect(nothingMadeProblems(before, { sendings: reopened, log: [ownEvent, reopenNotice(S)] }, own)).toEqual(['t7 has an outcome it did not have: t7.2', 'the log holds a tasks notice it did not hold: m/human#6']);
    });

    it('holds a reopened task’s history to the closing it undid, with its words, then the comment, the line on what was sent under it where asked', () => {
      const closed = { kind: 'closed', closer: 'session', text: 'harbour-two marked it done  ran it', sent: true };
      const comment = { kind: 'agent', closer: null, text: 'the console still asks', sent: true };
      const read = { closer: 'session', closing: ['harbour-two', 'ran it'], comment: 'the console still asks', sent: true };
      expect(reopenedHistoryProblems([{ kind: 'person', closer: null, text: 'asked', sent: false }, closed, comment], read)).toEqual([]);
      expect(reopenedHistoryProblems([comment, closed], read)).toEqual(['the comment stands before the closing it undid: agent, closed (session)']);
      expect(reopenedHistoryProblems([closed, { ...comment, sent: false }], read)).toEqual(['no line on what was sent stands under the comment']);
      expect(reopenedHistoryProblems([closed, { ...comment, sent: false }], { closer: read.closer, closing: read.closing, comment: read.comment }), 'the line not asked for').toEqual([]);
      expect(reopenedHistoryProblems([{ ...closed, closer: 'dismissed' }, comment], read)).toEqual(['no session closing holding ["harbour-two","ran it"] in the history: closed (dismissed), agent']);
      expect(reopenedHistoryProblems([closed], read)).toEqual(['no comment holding “the console still asks” in the history: closed (session)']);
    });
  });

  it('finds a session’s words in any event of the log', () => {
    const events: LogEvent[] = [{ writer: 'w', seq: 3, kind: 'human', notice: 'tasks', text: '[tasks v5] Another session marked t7 done' }, { writer: 'w', seq: 4, kind: 'say', text: 'ran it twice' }];
    expect(wordsInLogProblems(events, ['ran it', ''])).toEqual(['w#4 holds “ran it”']);
    expect(wordsInLogProblems(events, ['console'])).toEqual([]);
  });

  it('reads the start line’s sentences for other sessions’ acts by their ids, whole, and an id that must not be named anywhere', () => {
    const line = `Tasks you assigned to the human: 2 open (1 blocking).\n${OTHERS_DONE}t7; t17. Read one: sminos task show t7\n${OTHERS_REOPENED}t7 (and 1 more: sminos task waiting --mine). Read one: sminos task show t7`;
    expect(startSentenceProblems(line, OTHERS_DONE, ['t7', 't17'], ['t1', 't9'])).toEqual([]);
    expect(startSentenceProblems(line, OTHERS_REOPENED, ['t7'])).toEqual([]);
    expect(startSentenceProblems(line, OTHERS_DONE, ['t1'])).toEqual([`“${OTHERS_DONE.trim()}” does not name t1: ["t7","t17"]`]);
    expect(startSentenceProblems(line, OTHERS_DONE, [], ['t17'])).toEqual(['it names t17']);
    expect(startSentenceProblems('Tasks you assigned to the human: 1 open (0 blocking).', OTHERS_DONE, ['t7'])).toEqual([`no sentence “${OTHERS_DONE.trim()}”`]);
  });
});

describe('M6’s terminal step, shared by both rigs', () => {
  const said = (verdict: Record<string, unknown>) => `${JSON.stringify({ v: 1, ...verdict })}\n`;
  const answers: Record<string, { status: number; stdout: string; stderr: string }> = {
    dismiss: { status: 0, stdout: said({ act: 'dismiss', verdict: 'applied', task: 't3', revision: 2, state: 'done' }), stderr: '' },
    'dismiss-again': { status: 3, stdout: said({ act: 'dismiss', verdict: 'closed', task: 't3', revision: 2, state: 'done' }), stderr: '' },
    'dismiss-in-a-session': { status: 3, stdout: '', stderr: 'sminos: this act is the human’s …\n' },
    revise: { status: 0, stdout: 't1 revision 3\n', stderr: '' },
    stale: { status: 3, stdout: said({ act: 'dismiss', verdict: 'stale', task: 't1', revision: 3, state: 'open' }), stderr: '' },
  };

  it('runs the five in order, the second member’s session for its refused dismiss and the asker’s for the revise, the board read once after the first', async () => {
    const steps = shellDismissals({ dismissed: 't3', refused: 't4', stale: 't1' });
    expect(steps.map((step) => step.name)).toEqual(['dismiss', 'dismiss-again', 'dismiss-in-a-session', 'revise', 'stale']);
    for (const step of steps) expect(shellDeferralProblems(step, answers[step.name]!), step.name).toEqual([]);
    expect(shellDeferralProblems(steps[2]!, { status: 0, stdout: said({ act: 'dismiss', verdict: 'applied' }), stderr: '' })).toEqual(['dismiss-in-a-session: exit 0, not 3']);
    const calls: { args: string[]; extra: Record<string, string> }[] = [];
    const after: number[] = [];
    const shell = async (args: string[], extra: Record<string, string>) => {
      calls.push({ args, extra });
      return answers[steps[calls.length - 1]!.name]!;
    };
    const run = await runShellSteps(shell, steps, { asker: { CLAUDE_CODE_SESSION_ID: 'S' }, second: { CLAUDE_CODE_SESSION_ID: 'S2' }, afterName: 'dismiss', after: async (at) => after.push(at) });
    expect(calls.map((call) => call.args.join(' '))).toEqual(['task dismiss t3@2', 'task dismiss t3@2', 'task dismiss t4', 'task revise t1 --title x', 'task dismiss t1@2']);
    expect(calls.map((call) => call.extra.CLAUDE_CODE_SESSION_ID ?? null)).toEqual([null, null, 'S2', 'S', null]);
    expect(after).toHaveLength(1);
    expect(run.ran['dismiss-in-a-session']).toEqual({ status: 3, answer: null, printed: '' });
  });
});

// The Task Board's B10, M2 (docs/doperpowers/plans/2026-12-06-task-board-b10-delivered.md, M2's Gate): what both rigs'
// B10 step decides without running anything
describe('B10’s step: a notice delivered, as `task show` and the card say it', () => {
  const ASKER = '5eed0010-0000-4000-8000-0000000000f1';
  const sent = { state: 'sent', how: 'notice', at: '2026-12-06T14:02:00.000Z', session: ASKER, agent: null, liveOnly: true, project: 'p', answer: 'sent' };
  const delivered = { state: 'delivered', at: '2026-12-06T14:02:00.000Z', answer: 'sent' };

  it('runs from the set’s version 10, the readers’ `delivery`', () => {
    expect(SET_B10).toBe(10);
    expect(readerSetProblem('{"v":1,"set":11,"seq":0,"tasks":[]}', SET_B10)).toBeNull();
    expect(readerSetProblem('{"v":1,"set":9,"seq":0,"tasks":[]}', SET_B10)).not.toBeNull();
  });

  it('takes a notice sent to the asker and delivered at a time in the store’s form, with sminos’s word for a push', () => {
    expect(deliveredProblems({ key: 't9.1', at: '2026-12-06T14:01:59.990Z', send: sent, delivery: delivered }, { asker: ASKER })).toEqual([]);
    expect(deliveredProblems({ key: 't9.1', at: '2026-12-06T14:01:59.990Z', send: { ...sent, at: '2026-12-06T14:02:00.004Z' }, delivery: delivered }, { asker: ASKER }), 'pushed inside the door’s call: settled before the sending’s time was stamped').toEqual([]);
    expect(deliveredProblems({ key: 't9.1', send: { ...sent, answer: 'awaiting-admission' }, delivery: { ...delivered, at: '2026-12-06T14:02:05.000Z' } }, { asker: ASKER }), 'a session MAWS runs, delivered at its admission').toEqual([]);
    expect(deliveredProblems({ key: 't9.1', send: sent, delivery: { ...delivered, answer: 'sent?' } }, { asker: ASKER })).toEqual([]);
  });

  it('names what is wrong: no outcome, no delivery, another state, no time, a time before the act, another word, another session', () => {
    expect(deliveredProblems(undefined, { asker: ASKER })).toEqual(['no such outcome']);
    expect(deliveredProblems({ key: 't9.1', send: sent }, { asker: ASKER })).toEqual(['t9.1 carries no delivery']);
    expect(deliveredProblems({ key: 't9.1', send: sent, delivery: { state: 'owed', at: null, answer: 'owed' } }, { asker: ASKER })).toEqual([
      "t9.1's delivery is owed, not delivered",
      "t9.1's delivery has no time in the store's form: null",
      `t9.1's delivery says "owed", not sminos's word for a push`,
    ]);
    expect(deliveredProblems({ key: 't9.1', at: '2026-12-06T14:01:59.990Z', send: sent, delivery: { ...delivered, at: '2026-12-06T14:01:59.000Z' } }, { asker: ASKER })).toEqual(['t9.1 was delivered at 2026-12-06T14:01:59.000Z, before its act at 2026-12-06T14:01:59.990Z']);
    expect(deliveredProblems({ key: 't9.1', send: { ...sent, session: 'other' }, delivery: delivered }, { asker: ASKER })[0]).toMatch(/not a notice sent to/);
  });

  it('writes a time as `sminos task show` does: the machine’s zone, to the minute', () => {
    const at = new Date(2026, 11, 6, 9, 5, 30).toISOString();
    expect(showTime(at)).toBe('2026-12-06 09:05');
  });

  it('matches the card’s whole line: the clock where the time is today’s, the day and clock where it is not, any space in the time', () => {
    const delivered = (who: string, at: string) => `Delivered to ${who} at ${at}`; // K68 as copy.ts writes it, which tsconfig.node.json does not list
    const at = new Date(2026, 11, 6, 14, 2).toISOString();
    const today = deliveredLine(delivered, 'relay-fix', at, new Date(2026, 11, 6, 18, 0).getTime());
    expect(today.test('Delivered to relay-fix at 2:02 PM')).toBe(true);
    expect(today.test('Delivered to relay-fix at 2:02\u202fPM')).toBe(true);
    expect(today.test('Delivered to relay-fix at 2:03 PM')).toBe(false);
    expect(today.test('Delivered to relay-fix at 2:02 PM, again')).toBe(false);
    const later = deliveredLine(delivered, 'session 5eed0010', at, new Date(2026, 11, 7, 9, 0).getTime());
    expect(later.test('Delivered to session 5eed0010 at Dec 6, 2:02 PM')).toBe(true);
    expect(later.test('Delivered to session 5eed0010 at 2:02 PM')).toBe(false);
  });

  it('draws the time in the renderer’s zone where one is named: the app relaunched under another zone (step 28) draws its own', () => {
    const delivered = (who: string, at: string) => `Delivered to ${who} at ${at}`;
    const at = '2026-12-06T23:30:00.000Z';
    const now = Date.parse('2026-12-06T23:40:00.000Z');
    expect(deliveredLine(delivered, 'S10', at, now, 'Pacific/Kiritimati').test('Delivered to S10 at 1:30 PM'), 'UTC+14: the next day there, and today').toBe(true);
    expect(deliveredLine(delivered, 'S10', at, now, 'UTC').test('Delivered to S10 at 11:30 PM')).toBe(true);
    expect(deliveredLine(delivered, 'S10', at, now, 'UTC').test('Delivered to S10 at 1:30 PM')).toBe(false);
    expect(deliveredLine(delivered, 'S10', at, Date.parse('2026-12-07T09:00:00.000Z'), 'Pacific/Honolulu').test('Delivered to S10 at 1:30 PM'), 'UTC−10, the same day').toBe(true);
    expect(deliveredLine(delivered, 'S10', at, Date.parse('2026-12-07T12:00:00.000Z'), 'Pacific/Honolulu').test('Delivered to S10 at Dec 6, 1:30 PM'), 'UTC−10, a day later').toBe(true);
  });
});

// The Task Board's B9, M3: what both rigs' B9 steps decide without running anything
describe('B9’s steps, shared by both rigs', () => {
  it('runs from the links version, and names the sminos of the commit before its M1 by that commit, refusing an archive that is not it', () => {
    expect(SET_B9).toBe(SET_LINKS);
    expect(PRE_LINKS_SMINOS).toEqual({ version: '1.93.0', commit: expect.stringMatching(/^[0-9a-f]{40}$/), set: SET_LINKS - 1 });
    const pluginOf = (version: unknown) => JSON.stringify({ name: 'sminos', version });
    const manifestOf = (version: number) => JSON.stringify({ version, digest: 'c'.repeat(64) });
    expect(olderSminosProblem(pluginOf('1.93.0'), manifestOf(10), PRE_LINKS_SMINOS)).toBeNull();
    expect(olderSminosProblem(pluginOf('1.94.0'), manifestOf(10), PRE_LINKS_SMINOS)).toMatch(/1\.94\.0, not 1\.93\.0/);
    expect(olderSminosProblem(pluginOf('1.93.0'), manifestOf(11), PRE_LINKS_SMINOS)).toMatch(/set’s version 11, not 10/);
    expect(olderSminosProblem(pluginOf('1.93.0'), manifestOf(10)), 'B7’s release, unless another is named').toMatch(/not 1\.73\.0/);
  });

  it('reads §49’s lines from a command’s standard error: the copied paths, each link not copied with its reason, each copy kept', () => {
    const assigned = [
      'linked: copied docs/report.md (204 bytes), shots/console.png (1 KB)',
      'linked: not copied, notes/gone.md: it could not be read (No such file or directory). Its link opens in the MAWS app only',
      'linked: not copied, build/: it is a folder. Its link opens in the MAWS app only',
      'linked: not copied, ~/.ssh/config: the board never copies from there. Its link opens in the MAWS app only',
      'linked: not copied, .env: the board never copies from there. Its link opens in the MAWS app only',
      '',
    ].join('\n');
    const said = linkedSaid(assigned);
    expect(said.copied).toEqual(['docs/report.md', 'shots/console.png']);
    expect(notCopiedOf(said)).toEqual(B9_NOT_COPIED);
    expect(said.kept).toEqual([]);
    expect(said.other).toEqual([]);
    const revised = linkedSaid('key: abc\nlinked: copied /tmp/b9/clip.webm (12 KB)\nlinked: kept the copy of docs/report.md made Dec 6, 17:40: the file could not be read now (No such file or directory)\nlinked: something new\n');
    expect(revised).toEqual({ copied: ['/tmp/b9/clip.webm'], notCopied: [], kept: ['docs/report.md'], other: ['linked: something new'] });
  });

  it('writes the first task’s body with the picture, and without it for the sweep’s revise', () => {
    expect(b9Body()).toContain('![the console](shots/console.png)');
    expect(b9Body(false)).not.toContain('shots/console.png');
    for (const [path] of B9_NOT_COPIED) expect(b9Body(false)).toContain(`(${path})`);
    expect(b9Body(false)).toContain('(docs/report.md#L3)');
  });
});
