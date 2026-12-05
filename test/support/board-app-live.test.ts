// The Task Board's MAWS-app live run, what it decides without the app (test/support/board-app-live.ts; docs/doperpowers/
// plans/2026-11-29-task-board-b3-maws-app.md, M5's Decisions): its variables and its two kinds of run, the engine MAWS
// launches inside the scratch (run here, over a stand-in engine), the proof that a process the app started is the run's,
// what the door was handed, a start line's context, and what of a log may go into a public gate's evidence.
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { GATEWAY_AUTH_TOKEN, RELAY_URL } from '../../src/engine-host/launch';
import { lineText, readTellLine, tellLine } from '../../src/shared/task-board/lines';
import { actEvidence, APP_DRY, APP_LAST_STEP, APP_LIVE_LAST_STEP, appProcessProblems, boardAppConfig, doorActs, childSnapshot, deliveredBy, dryReply, engineWrapper, machineNames, SESSION_ALLOW, notesHidden, oneCall, pluginSkills, scratchDaemonProblems, processWords, publicText, requestShape, startContextProblems, startedProcessProblems, startLineProblems, tellOutcomeProblems, tellProblems, tellsOf, unscriptedCalls, verdictOf } from './board-app-live';
import { DOPERPOWERS_SOURCE, runKind, type ConfigDeps } from './board-live';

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
  it('has a default for each, the evidence under the checkout’s test-results/', () => {
    expect(boardAppConfig({}, deps())).toEqual({ doperpowers: DOPERPOWERS_SOURCE, ref: 'main', out: '/work/maws/test-results/board-app-live', claude: '/usr/local/bin/claude', model: 'haiku', budget: 1, until: APP_LAST_STEP, partial: false, dry: false });
  });

  it('takes each BOARD_APP_* variable and nothing of B2’s run’s', () => {
    const env = { BOARD_APP_DOPERPOWERS: '/src/dp', BOARD_APP_DOPERPOWERS_REF: 'abc', BOARD_APP_OUT: '/tmp/b3-evidence', BOARD_APP_CLAUDE: '/opt/claude', BOARD_APP_BUDGET: '0.25', BOARD_APP_UNTIL: '3', BOARD_LIVE_OUT: '/tmp/elsewhere', BOARD_LIVE_DRY: '1' };
    expect(boardAppConfig(env, deps())).toEqual({ doperpowers: '/src/dp', ref: 'abc', out: '/tmp/b3-evidence', claude: '/opt/claude', model: 'haiku', budget: 0.25, until: 3, partial: true, dry: false });
  });

  it('reads a run that stops before its kind’s last step as partial: a paid run’s is 8, B6’s steps being the dry run’s alone', () => {
    expect(APP_LIVE_LAST_STEP).toBe(8);
    expect(boardAppConfig({ BOARD_APP_UNTIL: String(APP_LIVE_LAST_STEP) }, deps()).partial, 'the full paid run').toBe(false);
    expect(boardAppConfig({ BOARD_APP_UNTIL: String(APP_LIVE_LAST_STEP - 1) }, deps()).partial).toBe(true);
    expect(boardAppConfig({ BOARD_APP_UNTIL: String(APP_LIVE_LAST_STEP), BOARD_APP_DRY: '1' }, deps()).partial).toBe(true);
    expect(boardAppConfig({ BOARD_APP_DRY: '1' }, deps()).partial).toBe(false);
  });

  it('takes BOARD_APP_DRY=1 as a dry run, and nothing else as one', () => {
    expect(APP_DRY).toBe('BOARD_APP_DRY');
    expect(APP_DRY).not.toMatch(/^MAWS_.*LIVE/); // the gate tool refuses such a variable without --live
    expect(boardAppConfig({ BOARD_APP_DRY: '1' }, deps()).dry).toBe(true);
    expect(() => boardAppConfig({ BOARD_APP_DRY: 'yes' }, deps())).toThrow(/BOARD_APP_DRY is 1/);
  });

  it('runs as a live gate’s run or as its own dry one, never as neither nor as both', () => {
    expect(runKind({ MAWS_LIVE: '1' }, APP_DRY)).toBe('live');
    expect(runKind({ BOARD_APP_DRY: '1' }, APP_DRY)).toBe('dry');
    expect(() => runKind({ BOARD_LIVE_DRY: '1' }, APP_DRY)).toThrow(/MAWS_LIVE=1 .* or BOARD_APP_DRY=1 .*neither is set/);
    expect(() => runKind({ MAWS_LIVE: '1', BOARD_APP_DRY: '1' }, APP_DRY)).toThrow(/BOARD_APP_DRY=1 \(a dry run\) are both set/);
    expect(() => runKind({}, APP_DRY)).toThrow(/neither is set/);
  });

  it.each([
    [{ BOARD_APP_BUDGET: '0' }, /positive/],
    [{ BOARD_APP_UNTIL: '23' }, /from 0 to 22/],
    [{ BOARD_APP_UNTIL: '1.5' }, /whole number/],
    [{ BOARD_APP_OUT: '/home/someone/evidence' }, /BOARD_APP_OUT must lie under the checkout’s test-results\//],
    [{ MAWS_E2E_EXECUTABLE: 'dist/mac-arm64/MAWS.app/Contents/MacOS/MAWS' }, /MAWS_E2E_EXECUTABLE names a packaged app: the run is of the app built from this checkout/],
  ])('refuses %j', (env, why) => {
    expect(() => boardAppConfig(env, deps())).toThrow(why);
  });

  it('refuses an evidence directory that exists, and a run with no engine', () => {
    expect(() => boardAppConfig({}, deps({ exists: (p) => p === '/work/maws/test-results/board-app-live' }))).toThrow(/BOARD_APP_OUT must name a directory that does not exist yet/);
    expect(() => boardAppConfig({}, deps({ onPath: () => null }))).toThrow(/BOARD_APP_CLAUDE/);
  });
});

describe('the engine MAWS launches', () => {
  const roots: string[] = [];
  afterAll(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  /** A scratch with the wrapper over a stand-in engine that prints its environment's keys of interest and its arguments. */
  function rig() {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'b3l-wrapper-')));
    roots.push(root);
    const want = { engine: join(root, 'engine'), root, home: join(root, 'home'), config: join(root, 'home/.claude'), sminosHome: join(root, 's'), model: 'haiku', relay: 'http://127.0.0.1:47001', tellMods: [join(root, 'mods/maws-tell'), join(root, 'link/mods/maws-tell')], shell: join(root, 'shell'), bin: join(root, 'bin') };
    mkdirSync(join(root, 'work'));
    writeFileSync(want.engine, '#!/bin/sh\necho "home=$HOME sminos=$SMINOS_HOME hooks=$CLAUDE_CODE_ENABLE_FUNCTION_HOOKS model=$ANTHROPIC_MODEL sub=$CLAUDE_CODE_SUBAGENT_MODEL"\necho "args=$*"\n');
    chmodSync(want.engine, 0o755);
    const wrapper = join(root, 'wrapper');
    writeFileSync(wrapper, engineWrapper(want), { mode: 0o755 });
    const env = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: want.home, CLAUDE_CONFIG_DIR: want.config, ANTHROPIC_BASE_URL: want.relay };
    const launch = (args: string[], over: Record<string, string> = {}, cwd = join(root, 'work')) => spawnSync(wrapper, args, { cwd, env: { ...env, ...over }, encoding: 'utf8', timeout: 5_000 });
    return { root, want, launch };
  }
  const SESSION = ['-p', '--output-format', 'stream-json', '--input-format', 'stream-json', '--resume', 'abc'];

  it('runs a session’s launch inside the scratch: the sminos home set, function hooks on, the run’s model pinned for subagents', () => {
    const { want, launch } = rig();
    const ran = launch([...SESSION, '--model', 'haiku']);
    expect(ran.stderr).toBe('');
    expect(ran.status).toBe(0);
    expect(ran.stdout).toBe(`home=${want.home} sminos=${want.sminosHome} hooks=1 model=haiku sub=haiku\nargs=${[...SESSION, '--model', 'haiku'].join(' ')}\n`);
    expect(launch([...SESSION, '--model=claude-haiku-5-5']).status, 'an id that names the run’s model').toBe(0);
    expect(launch(SESSION, { SMINOS_HOME: want.sminosHome }).status, 'the scratch’s sminos home, named by MAWS').toBe(0);
  });

  it('lets MAWS’s own tell mod through, as MAWS’s launch names it, by either of its paths', () => {
    const { want, launch } = rig();
    for (const dir of want.tellMods) {
      expect(launch([...SESSION, '--plugin-dir', dir]).status, dir).toBe(0);
      expect(launch([...SESSION, `--plugin-dir=${dir}`]).status, `${dir}, as one word`).toBe(0);
    }
  });

  it.each([
    ['a model that is not the run’s', [...SESSION, '--model', 'sonnet'], {}, /a model that is not the run's/],
    ['a model that is not the run’s, as one word', [...SESSION, '--model=opus'], {}, /a model that is not the run's/],
    ['a --plugin-dir', [...SESSION, '--plugin-dir', '/elsewhere'], {}, /a --plugin-dir that is not MAWS's tell mod/],
    ['a sminos plugin as a --plugin-dir', [...SESSION, '--plugin-dir=/tmp/dp/plugins/sminos'], {}, /a --plugin-dir that is not MAWS's tell mod/],
    ['the tell mod beside a plugin', [...SESSION, '--plugin-dir', '/x/mods/maws-tell/../../sminos'], {}, /a --plugin-dir that is not MAWS's tell mod/],
    ['another base URL', SESSION, { ANTHROPIC_BASE_URL: 'http://127.0.0.1:8641' }, /ANTHROPIC_BASE_URL is not the run's model stand-in/],
    ['no base URL', SESSION, { ANTHROPIC_BASE_URL: '' }, /ANTHROPIC_BASE_URL is not the run's model stand-in/],
    ['another HOME', SESSION, { HOME: '/home/someone' }, /HOME is not the scratch's/],
    ['another configuration', SESSION, { CLAUDE_CONFIG_DIR: '/home/someone/.claude' }, /CLAUDE_CONFIG_DIR is not the scratch's/],
    ['another sminos home', SESSION, { SMINOS_HOME: '/home/someone/.sminos' }, /SMINOS_HOME is not the scratch's/],
  ])('refuses a session’s launch with %s, running nothing', (_what, args, over, why) => {
    const { launch } = rig();
    const ran = launch(args, over);
    expect(ran.status).toBe(64);
    expect(ran.stdout).toBe('');
    expect(ran.stderr).toMatch(why);
  });

  it('refuses a work folder outside the scratch, by its parts and not its letters', () => {
    const { root, launch } = rig();
    const beside = `${root}-beside`;
    mkdirSync(beside);
    roots.push(beside);
    expect(launch(SESSION, {}, beside).stderr).toMatch(/work folder is outside/);
  });

  it('passes a version or help probe as it is', () => {
    const { launch } = rig();
    for (const probe of [['--version'], ['-v'], ['--help']]) {
      const ran = launch(probe, { HOME: '/home/someone' });
      expect(ran.status, probe[0]).toBe(0);
      expect(ran.stdout).toMatch(new RegExp(`args=${probe[0]}\n$`));
    }
  });

  it('passes the plugin, MCP and agents commands that run no model, on the scratch’s configuration alone', () => {
    const { launch } = rig();
    for (const read of [['plugin', 'list', '--json'], ['plugin', 'disable', 'sminos@doperpowers', '--scope', 'user'], ['mcp', 'list'], ['agents', '--json', '--all']]) {
      expect(launch(read).status, read.join(' ')).toBe(0);
      const elsewhere = launch(read, { CLAUDE_CONFIG_DIR: '/home/someone/.claude' });
      expect(elsewhere.status, `${read.join(' ')} on another configuration`).toBe(64);
      expect(elsewhere.stderr).toMatch(/CLAUDE_CONFIG_DIR is not the scratch's/);
    }
  });

  // round 8: the scratch's `claude` ran anything that was no stream-json launch, a headless `-p` that sminos's forks
  // start with the stand-in's variables stripped among them
  it.each([
    ['a headless prompt', ['-p', 'Summarise the session']],
    ['a headless prompt as --print', ['--print', 'hello']],
    ['a fork of a session', ['-p', '--resume', 'abc', '--fork-session', '--safe-mode']],
    ['stream-json input with no -p', ['--input-format', 'stream-json', '--output-format', 'stream-json']],
    ['stream-json input as one word', ['-p', '--input-format=stream-json']],
    ['an interactive session', []],
    ['an interactive resume', ['--resume', 'abc']],
    ['a background session', ['--bg', '--resume', 'abc']],
    ['a log-in', ['auth', 'login']],
    ['a token', ['setup-token']],
    ['a background job’s stop', ['stop', 'abc']],
  ])('refuses %s, running nothing', (_what, args) => {
    const { launch } = rig();
    const ran = launch(args);
    expect(ran.status).toBe(64);
    expect(ran.stdout).toBe('');
    expect(ran.stderr).toMatch(/refuses this launch/);
  });
});

describe('a process the app started, read from itself', () => {
  const want = { engine: '/tmp/b3l.x/engine-real', root: '/tmp/b3l.x', home: '/tmp/b3l.x/home', config: '/tmp/b3l.x/home/.claude', sminosHome: '/tmp/b3l.x/s', model: 'haiku', relay: RELAY_URL, tellMods: [], shell: '/tmp/b3l.x/shell', bin: '/tmp/b3l.x/bin' };
  const good = `/tmp/b3l.x/engine-real --output-format stream-json --input-format stream-json --resume 1f HOME=/tmp/b3l.x/home CLAUDE_CONFIG_DIR=/tmp/b3l.x/home/.claude SMINOS_HOME=/tmp/b3l.x/s CLAUDE_CODE_ENABLE_FUNCTION_HOOKS=1 MAWS_LANE=B SMNS_MEMBER=4242 ANTHROPIC_BASE_URL=${RELAY_URL} ANTHROPIC_AUTH_TOKEN=${GATEWAY_AUTH_TOKEN} ANTHROPIC_MODEL=haiku CLAUDE_CODE_SUBAGENT_MODEL=haiku SHELL=/tmp/b3l.x/shell PATH=/tmp/b3l.x/bin:/usr/bin:/bin`;

  it('is a session the run started: the engine, inside the scratch, MAWS’s lane B launch on the relay and the run’s model', () => {
    expect(startedProcessProblems(good, want)).toEqual([]);
  });

  it('names each key that is not the run’s, and never a value', () => {
    const bad = good.replace('SMINOS_HOME=/tmp/b3l.x/s', 'SMINOS_HOME=/home/someone/.sminos').replace(' MAWS_LANE=B', '').replace('ANTHROPIC_MODEL=haiku', 'ANTHROPIC_MODEL=opus').replace('/tmp/b3l.x/engine-real', '/usr/bin/other');
    const problems = startedProcessProblems(bad, want);
    expect(problems).toEqual(['its command is not the run’s engine', 'SMINOS_HOME is not the run’s', 'MAWS_LANE is not the run’s', 'ANTHROPIC_MODEL is not the run’s']);
    expect(problems.join(' ')).not.toMatch(/someone|opus/);
    expect(startedProcessProblems(null, want)).toEqual(['the process does not run, or its environment cannot be read']);
  });

  it('wants the woken process’s SHELL the scratch’s capture and its PATH led by the scratch’s engine directory', () => {
    expect(startedProcessProblems(good.replace('SHELL=/tmp/b3l.x/shell', 'SHELL=/bin/zsh'), want)).toEqual(['SHELL is not the run’s']);
    expect(startedProcessProblems(good.replace('PATH=/tmp/b3l.x/bin:/usr/bin:/bin', 'PATH=/usr/bin:/tmp/b3l.x/bin'), want)).toEqual(['PATH’s first entry is not the scratch’s engine directory']);
    expect(startedProcessProblems(good.replace(' PATH=/tmp/b3l.x/bin:/usr/bin:/bin', ''), want)).toEqual(['PATH’s first entry is not the scratch’s engine directory']);
  });

  it('holds the app’s own processes to the scratch’s homes, its profile, its SHELL and the switches the run set', () => {
    const appWant = { home: '/tmp/b3l.x/home', config: '/tmp/b3l.x/home/.claude', sminosHome: '/tmp/b3l.x/s', profile: '/tmp/b3l.x/p', shell: '/tmp/b3l.x/shell', wake: '1' as const };
    const line = 'node mawsd.js run --private HOME=/tmp/b3l.x/home CLAUDE_CONFIG_DIR=/tmp/b3l.x/home/.claude SMINOS_HOME=/tmp/b3l.x/s MAWS_USER_DATA=/tmp/b3l.x/p SHELL=/tmp/b3l.x/shell MAWS_TASK_BOARD=1 MAWS_TASK_BOARD_WAKE=1';
    expect(appProcessProblems(line, appWant)).toEqual([]);
    expect(appProcessProblems(line, { ...appWant, wake: '0' })).toEqual(['MAWS_TASK_BOARD_WAKE is not the run’s']);
    expect(appProcessProblems(line.replace('SHELL=/tmp/b3l.x/shell', 'SHELL=/bin/zsh'), appWant)).toEqual(['SHELL is not the run’s']);
    expect(appProcessProblems(null, appWant)).toEqual(['the process does not run, or its environment cannot be read']);
  });
});

describe('what the door was handed', () => {
  const S1 = 'd5e55100-0000-4000-8000-0000000000b1';
  const tell = lineText(tellLine('9f1c0f4e-0000-4000-8000-000000000001', 't1', S1, ['t1.2']));
  const done = '{"v":1,"key":"k2","act":"done","task":"t3","revision":2,"text":"logged in with account B","wake":true}';

  it('reads each call’s lines, in order, keeping what the evidence may show apart from the line itself', () => {
    const acts = doorActs([`${done}\n`, `${tell}\n`, 'not json\n\n']);
    expect(acts.map(actEvidence)).toEqual([
      { call: 0, act: 'done', task: 't3', key: 'k2', wake: true, revision: 2 },
      { call: 1, act: 'tell', task: 't1', key: '9f1c0f4e-0000-4000-8000-000000000001', session: S1, keys: ['t1.2'] },
      { call: 2, act: '?', task: null, key: null },
    ]);
    expect(JSON.stringify(acts.map(actEvidence))).not.toContain('account B'); // a note is never evidence
    expect(acts[0]!.text).toBe(done);
    expect(readTellLine(tellsOf(acts)[0]!.text), 'the waker’s line is the pin’s tell, lineText’s output').not.toBeNull();
    expect(doorActs(['{"act":"done","wake":null}\n'])[0]!.wake).toBeNull();
  });

  it('wants every line of a telling to be for the task, naming the asker’s session and the owed keys alone', () => {
    const tells = tellsOf(doorActs([`${tell}\n`]));
    expect(tellProblems(tells, { task: 't1', session: S1, keys: ['t1.2'] })).toEqual([]);
    // the same bytes resent after an answer not heard, and a fresh line after a kept refusal: each still the telling's own
    const fresh = lineText(tellLine('9f1c0f4e-0000-4000-8000-000000000002', 't1', S1, ['t1.2']));
    expect(tellProblems(tellsOf(doorActs([`${tell}\n`, `${tell}\n`, `${fresh}\n`])), { task: 't1', session: S1, keys: ['t1.2'] })).toEqual([]);
    expect(tellProblems(tells, { task: 't1', session: 'd5e55100-0000-4000-8000-0000000000b2', keys: ['t1.2', 't1.3'] })).toEqual([`a tell names the session ${S1}, not the asker’s`, 'a tell names the keys ["t1.2"], not ["t1.2","t1.3"]']);
    expect(tellProblems(tells, { task: 't2', session: S1, keys: ['t1.2'] })).toEqual(['a tell names t1, not t2']);
    expect(tellProblems([], { task: 't1', session: S1, keys: [] })).toEqual(['the door was handed no tell line']);
  });

  it('reads the verdict the door answered an act with, by the act’s key, and nothing for an answer it did not write', () => {
    const applied = '{"v":1,"key":"k2","act":"done","verdict":"applied","task":"t3","revision":3,"state":"done","outcome":"t3.1","told":"now"}';
    const refused = '{"v":1,"key":"k3","act":"done","verdict":"stale","task":"t2","revision":1}';
    const answer = `${applied}\nnot json\n${refused}\n`;
    expect(verdictOf(answer, 'k2')).toEqual({ key: 'k2', act: 'done', verdict: 'applied', task: 't3', told: 'now', outcome: 't3.1', reason: null });
    expect(verdictOf(answer, 'k3')).toEqual({ key: 'k3', act: 'done', verdict: 'stale', task: 't2', told: null, outcome: null, reason: null });
    expect(verdictOf('{"v":1,"key":"k6","act":"tell","verdict":"refused","reason":"not-running"}', 'k6')).toMatchObject({ act: 'tell', verdict: 'refused', reason: 'not-running' });
    expect(verdictOf(answer, 'k4'), 'no verdict of that key').toBeNull();
    expect(verdictOf(null, 'k2'), 'no answer recorded').toBeNull();
    expect(JSON.stringify(verdictOf('{"key":"k5","act":"comment","verdict":"applied","text":"a note"}', 'k5')), 'a note is never evidence').not.toContain('a note');
  });
});

describe('a telling, as the door answered it and the store kept it (step 7)', () => {
  const applied = { key: 'k1', act: 'tell', verdict: 'applied', task: 't4', told: 'now', outcome: null, reason: null };
  const refused = { key: 'k2', act: 'tell', verdict: 'refused', task: null, told: null, outcome: null, reason: 'not-running' };

  it('wants the outcome retold once a tell applied, and shown by no start line', () => {
    expect(tellOutcomeProblems([refused, applied], { retold: '2026-12-01T00:00:00.000Z', shown: null })).toEqual([]);
    expect(tellOutcomeProblems([applied], { retold: null, shown: null })).toEqual(['a tell applied, yet the outcome is not retold']);
    expect(tellOutcomeProblems([applied], { retold: '2026-12-01T00:00:00.000Z', shown: { session: 's2' } })).toEqual(['the outcome is shown, with no start line to show it']);
  });

  it('wants it not retold only when every tell was refused, and each tell answered', () => {
    expect(tellOutcomeProblems([refused, { ...refused, key: 'k3', reason: 'not-addressable' }], { retold: null, shown: null })).toEqual([]);
    expect(tellOutcomeProblems([refused], { retold: '2026-12-01T00:00:00.000Z', shown: null })).toEqual(['every tell was refused, yet the outcome is retold']);
    expect(tellOutcomeProblems([applied, null], { retold: '2026-12-01T00:00:00.000Z', shown: null })).toEqual(['1 tell has no answer from the door on record']);
    expect(tellOutcomeProblems([{ ...refused, reason: 'not-target' }], { retold: null, shown: null })).toEqual(['a tell was refused as not-target, which no telling of the asker should meet']);
    expect(tellOutcomeProblems([], { retold: null, shown: null })).toEqual(['the door was handed no tell line']);
  });

  it('takes only a tell’s own answers: applied told now, or refused for a reason a telling meets', () => {
    expect(tellOutcomeProblems([{ ...applied, told: null }], { retold: '2026-12-01T00:00:00.000Z', shown: null })).toEqual(['a tell applied with told null, not now']);
    expect(tellOutcomeProblems([{ ...refused, verdict: 'unknown', reason: null }], { retold: null, shown: null })).toEqual(['a tell was answered unknown, neither applied nor refused']);
    expect(tellOutcomeProblems([{ ...refused, reason: 'key-reused' }], { retold: null, shown: null })).toEqual(['a tell was refused as key-reused, which no telling of the asker should meet']);
    expect(tellOutcomeProblems([{ ...applied, act: 'done' }], { retold: '2026-12-01T00:00:00.000Z', shown: null })).toEqual(['an answer of done under a tell’s key']);
  });
});

// A Done's notice in the second form (B6), its note holding a quotation mark and a line break
const doneNotice = (task: string, note = 'used "account B"\nthen signed out') => `[tasks v2] The human marked ${task} done, a task you assigned: ${JSON.stringify(note)}. The task whole: sminos task show ${task}`;

describe('the started session’s first request (step 6)', () => {
  const notice = doneNotice('t1');
  const context = ['Tasks you assigned, as the human left them:', '- the human marked t3 done (t3.1)', '- the human marked t2 done (t2.1)', '- the human marked t1 done (t1.2)'].join('\n');
  const acts = ['marked t3 done', 'marked t2 done', 'marked t1 done'];

  it('wants the start context’s line for each act in the request, apart from the notice', () => {
    expect(startContextProblems([`<system-reminder>${context}</system-reminder>`, notice], context, acts)).toEqual([]);
  });

  it('is not satisfied by the notice alone, which names the act it is for', () => {
    expect(startContextProblems([notice], context, acts)).toEqual(['the request does not carry the start context’s line for marked t3 done', 'the request does not carry the start context’s line for marked t2 done', 'the request does not carry the start context’s line for marked t1 done']);
    expect(startContextProblems([notice], notice, acts)).toEqual(['the start context names no marked t3 done', 'the start context names no marked t2 done', 'the start context’s line for marked t1 done is the notice’s']);
  });
});

describe('the dry run’s model (the stand-in’s script)', () => {
  const user = (content: unknown) => ({ role: 'user', content });
  const body = (...messages: unknown[]) => ({ model: 'haiku', messages });
  const assign = 'task assign-human --class blocking --title "Log in to the console" --body-file console.md && task assign-human --class needed --title "Rotate the key"';

  it('runs the one Bash call a step’s prompt gives, as the prompt gives it, wherever the engine put the prompt among its blocks', () => {
    expect(dryReply(body(user(oneCall(assign, 'the three ids it printed'))))).toEqual({ bash: assign });
    expect(dryReply(body(user([{ type: 'text', text: '<system-reminder>\nstart context\n</system-reminder>' }, { type: 'text', text: oneCall('command -v sminos task', 'its output') }])))).toEqual({ bash: 'command -v sminos task' });
    expect(dryReply(body(user(`${oneCall('task assign-human --class blocking --title "Renew the domain"', 'the id it printed')}\n<system-reminder>more</system-reminder>`)))).toEqual({ bash: 'task assign-human --class blocking --title "Renew the domain"' });
  });

  it('answers text to everything else: the call’s result, a notice’s turn, a plain prompt, an old prompt earlier in the history', () => {
    const asked = user(oneCall(assign, 'the three ids it printed'));
    const called = { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: assign } }] };
    expect(dryReply(body(asked, called, user([{ type: 'tool_result', tool_use_id: 'toolu_1', content: 't1\nt2' }])))).toEqual({ text: 'OK' });
    expect(dryReply(body(asked, { role: 'assistant', content: 'OK' }, user(doneNotice('t3'))))).toEqual({ text: 'OK' });
    expect(dryReply(body(user('Reply with only OK.')))).toEqual({ text: 'OK' });
    expect(dryReply(body())).toEqual({ text: 'OK' });
  });

  // the engine's request ends on a message of role `system` after the person's (its environment block): dry run 3's red
  const environment = { role: 'system', content: [{ type: 'text', text: '# Environment\nYou have been invoked in the following environment:' }] };
  it('reads past the engine’s trailing system messages to the person’s prompt', () => {
    const asked = user([{ type: 'text', text: '<system-reminder>context</system-reminder>' }, { type: 'text', text: oneCall('command -v sminos task', 'its output') }]);
    expect(dryReply(body(asked, environment))).toEqual({ bash: 'command -v sminos task' });
    const called = { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'command -v sminos task' } }] };
    expect(dryReply(body(asked, { role: 'system', content: '# Environment' }, called, user([{ type: 'tool_result', tool_use_id: 'toolu_1', content: '/x/sminos' }])))).toEqual({ text: 'OK' });
    expect(dryReply(body(asked, called, environment)), 'the model’s own turn last').toEqual({ text: 'OK' });
  });

  it('names a request’s shape for the evidence: its tools, its messages’ roles and the last message’s blocks', () => {
    const asked = user([{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }]);
    expect(requestShape({ tools: [{ name: 'Bash' }, { name: 'Read' }, { type: 'web_search_20250305' }], messages: [asked, environment] })).toEqual({ tools: ['Bash', 'Read', 'web_search_20250305'], roles: ['user', 'system'], lastBlocks: ['text'] });
    expect(requestShape({ messages: [user('a title, please')] })).toEqual({ tools: [], roles: ['user'], lastBlocks: ['string'] });
    expect(requestShape({})).toEqual({ tools: [], roles: [], lastBlocks: [] });
  });
});

describe('what the started session’s transcript shows of the run’s plugins and its model', () => {
  const listing = (names?: string[], content = '') => ({ type: 'attachment', attachment: { type: 'skill_listing', content, ...(names && { names }) } });

  it('finds the installed plugins by their skills in the session’s skill listing', () => {
    expect(pluginSkills([listing(['dataviz', 'sminos:sminos', 'task:tickets', 'task:human-tasks'])], ['sminos', 'task'])).toEqual({ listed: true, skills: ['sminos:sminos', 'task:tickets', 'task:human-tasks'], missing: [] });
    expect(pluginSkills([listing(undefined, '- dataviz: charts\n- sminos:sminos: sminos’s reference: x\n- run: launch')], ['sminos', 'task'])).toEqual({ listed: true, skills: ['sminos:sminos'], missing: ['task'] });
  });

  it('says when the session listed no skills at all yet, apart from a listing that lacks the plugins', () => {
    expect(pluginSkills([{ type: 'user', message: { role: 'user', content: 'hi' } }], ['sminos'])).toEqual({ listed: false, skills: [], missing: ['sminos'] });
    expect(pluginSkills([listing(['dataviz'])], ['sminos'])).toEqual({ listed: true, skills: [], missing: ['sminos'] });
  });

  it('names a dry run’s model calls the stand-in did not answer, by the message id it issues', () => {
    const call = (id: string, model = 'claude-haiku-5-5') => ({ type: 'assistant', message: { id, model, role: 'assistant', content: [], usage: { input_tokens: 1, output_tokens: 1 } } });
    expect(unscriptedCalls([call('msg_stub_2'), call('msg_stub_2'), call('msg_stub_5')])).toEqual([]);
    expect(unscriptedCalls([call('msg_stub_2'), call('msg_01AbCdEf'), call('msg_01AbCdEf')])).toEqual(['msg_01AbCdEf']);
    expect(unscriptedCalls([call('0b4c-synthetic', '<synthetic>'), { type: 'assistant', message: { id: 'msg_01NoUsage', content: [] } }])).toEqual([]);
  });
});

describe('what the sweep says of a process it found', () => {
  it('names its program and the words its command line starts with, each by its last part, its environment left out', () => {
    expect(processWords('/opt/py/Versions/3.14/Resources/Python.app/Contents/MacOS/Python /tmp/b3l.x/home/.claude/plugins/cache/doperpowers/sminos/skills/sminos/scripts/sminos.py bridge --session abc HOME=/tmp/b3l.x/home SMINOS_HOME=/tmp/b3l.x/sminos')).toBe('Python sminos.py bridge --session');
    expect(processWords('claude HOME=/tmp/b3l.x/home')).toBe('claude');
    expect(processWords('  node /x/y/server.js')).toBe('node server.js');
  });
});

describe('the board’s words, as the run reads them', () => {
  it('wants a start line to name each act and to hold no title and no note', () => {
    const context = 'Since your last start the human acted on tasks you assigned:\n- marked t1 done\n- marked t3 done\nRead them: sminos task show t1';
    expect(startLineProblems(context, ['marked t1 done', 'marked t3 done'], ['Log in to the console', 'account B'])).toEqual([]);
    expect(startLineProblems(context, ['marked t2 done'], ['marked t1'])).toEqual(['it does not name “marked t2 done”', 'it holds “marked t1”']);
  });
});

describe('evidence a public repository’s gate uploads', () => {
  it('names no secret, no home and no version of the software installed on the runner', () => {
    const text = 'engine 2.1.312 at /Users/someone/.local/bin/claude, relay http://127.0.0.1:8641, token sk-secret-long and sk-secret; at 2026-11-30T10:00:00.000Z';
    expect(publicText(text, { secrets: ['sk-secret', 'sk-secret-long'], homes: ['/Users/someone'] })).toBe('engine [version] at [home]/.local/bin/claude, relay http://[version]:8641, token [redacted] and [redacted]; at 2026-11-30T10:00:00.000Z');
    expect(publicText('nothing to hide', { secrets: [''], homes: [] })).toBe('nothing to hide');
  });
});

describe('what a failure’s evidence leaves out', () => {
  // dry run 4's rows named the runner's machine, as sminos's notice writer carries it (`tasks@<host>`)
  it('names the machine by its host name and, where it says something, its first label', () => {
    expect(machineNames('Mac-mini.local')).toEqual(['Mac-mini.local', 'Mac-mini']);
    expect(machineNames('s.local')).toEqual(['s.local']);
    expect(machineNames('build-host')).toEqual(['build-host']);
    expect(machineNames('')).toEqual([]);
  });

  it('keeps a note’s place and length, never its words, wherever the board’s reads carry one', () => {
    const task = { id: 't1', title: 'Log in to the console', body: 'the body', outcomes: [{ key: 't1.1', kind: 'done', text: 'Done: the lease is signed', shown: null }], comments: [{ n: 1, text: 'a comment' }] };
    expect(notesHidden(task)).toEqual({ id: 't1', title: 'Log in to the console', body: '[8 chars]', outcomes: [{ key: 't1.1', kind: 'done', text: '[25 chars]', shown: null }], comments: [{ n: 1, text: '[9 chars]' }] });
    expect(notesHidden([{ text: null }, 'plain'])).toEqual([{ text: null }, 'plain']);
  });
});

describe('the scratch’s own sminos daemon (round 6: an owed notice is the daemon’s to deliver)', () => {
  const want = { pid: 4242, sminosHome: '/tmp/b3l.x/s', home: '/tmp/b3l.x/home' };
  const line = (env = 'HOME=/tmp/b3l.x/home SMINOS_HOME=/tmp/b3l.x/s SMINOS_DERIVE_EVERY=0') => `/opt/py/Python /tmp/b3l.x/home/.claude/plugins/cache/dp/sminos/1/skills/sminos/scripts/sminos.py daemon run --interval 5 ${env}`;
  const lock = 'pid 4242 since 2026-12-01T06:00:00Z';

  it('is the run’s: the scratch’s homes, derivation off, and the scratch’s run lock naming it', () => {
    expect(scratchDaemonProblems(line(), lock, want)).toEqual([]);
  });

  it('names each way it is not', () => {
    expect(scratchDaemonProblems(line('HOME=/tmp/b3l.x/home SMINOS_HOME=/Users/someone/.sminos SMINOS_DERIVE_EVERY=0'), lock, want)).toEqual(['its SMINOS_HOME is not the scratch’s']);
    expect(scratchDaemonProblems(line('HOME=/Users/someone SMINOS_HOME=/tmp/b3l.x/s SMINOS_DERIVE_EVERY=0'), lock, want)).toEqual(['its HOME is not the scratch’s']);
    expect(scratchDaemonProblems(line('HOME=/tmp/b3l.x/home SMINOS_HOME=/tmp/b3l.x/s'), lock, want)).toEqual(['its derivation is on, which forks the engine outside the model stand-in']);
    expect(scratchDaemonProblems('/opt/py/Python sminos.py tick HOME=/tmp/b3l.x/home SMINOS_HOME=/tmp/b3l.x/s SMINOS_DERIVE_EVERY=0', lock, want)).toEqual(['it is no `sminos daemon run`']);
  });

  it('is refused where the scratch’s run lock names another daemon, or none: the nudge would reach that one', () => {
    expect(scratchDaemonProblems(line(), 'pid 999 since 2026-12-01T06:00:00Z', want)).toEqual(['the scratch’s daemon lock names another process (pid 999 since …)']);
    expect(scratchDaemonProblems(line(), null, want)).toEqual(['the scratch’s daemon lock names no process']);
  });
});

describe('who pushed the notice to the started session (round 7)', () => {
  const door = { sentAt: '2026-12-01T07:24:02.853Z', answeredAt: '2026-12-01T07:24:03.086Z' };

  it('reads the receipt’s push against the door call that applied the tell: within it is the call’s own delivery', () => {
    expect(deliveredBy('2026-12-01T07:24:03.010Z', door)).toBe('the door’s call (board_notice’s deliver_next)');
  });

  it('after it, a later pass: the scratch daemon’s, the one deliverer the scratch runs between calls', () => {
    expect(deliveredBy('2026-12-01T07:24:07.500Z', door)).toBe('a later pass (the scratch’s sminos daemon)');
  });

  it('says nothing it cannot read: no push on record, or no call applied', () => {
    expect(deliveredBy(null, door)).toBeNull();
    expect(deliveredBy('2026-12-01T07:24:03.010Z', { sentAt: null, answeredAt: null })).toBeNull();
    expect(deliveredBy('2026-12-01T07:24:01.000Z', door)).toBe('before the door’s call: not this tell’s');
  });
});

describe('the commands a session of the run may run unasked (round 8)', () => {
  it('names the exact forms the steps prompt, and grants no command whole', () => {
    expect(SESSION_ALLOW).toEqual(['Bash(command -v sminos task)', 'Bash(task assign-human:*)', 'Bash(sminos task show:*)', 'Read', 'Glob', 'Grep']);
    expect(SESSION_ALLOW.filter((rule) => /^Bash\((sminos|task|claude)(:\*)?\)$|^Bash\(sminos:|^Bash\(claude/.test(rule))).toEqual([]);
  });
});

describe('the private daemon’s identity, from one look at the child the run spawned (round 8)', () => {
  const proc = { pid: 7, line: 'Python sminos.py daemon run HOME=/tmp/b3l.x/home', start: 'Mon Dec  1 07:17:01 2026' };
  it('is the scan’s line and start for the pid, read while the child had not exited on either side of it', () => {
    expect(childSnapshot(7, () => true, () => [proc])).toEqual({ line: proc.line, start: proc.start });
  });
  it('is none when the child exited before or during the look, or the look did not show it whole', () => {
    expect(childSnapshot(7, () => false, () => [proc])).toBeNull();
    let looks = 0;
    expect(childSnapshot(7, () => looks++ === 0, () => [proc]), 'exited while the scan ran: the pid may be another process’s').toBeNull();
    expect(childSnapshot(7, () => true, () => [{ pid: 7, line: proc.line }])).toBeNull();
    expect(childSnapshot(7, () => true, () => [{ ...proc, pid: 8 }])).toBeNull();
    expect(childSnapshot(7, () => true, () => null)).toBeNull();
  });
});
