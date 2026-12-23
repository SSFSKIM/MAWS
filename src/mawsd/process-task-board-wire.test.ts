// The Task Board's wire in a running `mawsd` (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md M1's Proves;
// §16, §17): the daemon in this process with the product's options (test/support/mawsd-scene.ts), the real spine loaded
// from the services entry with B2's real service and B3's watch, over a scratch profile and a scratch sminos home seeded
// from the Task Board's pin, and the board's stand-in (test/support/fake-sminos-board.mjs) named in MAWS_SMINOS_CLI. A
// window is stood in for by a raw app on machine.sock with this build's hello, which asks `taskBoard.*` as a window does
// and hears `taskBoard.changed`. The service runs the command with the login shell's environment, so the shell's capture
// is this suite's (the stand-in's knobs ride on it), never this machine's.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, onTestFailed, vi } from 'vitest';
import { PEER_CAPABILITIES } from '@shared/host/socket-protocol';
import { MawsdScene, sleep, until, type RawApp } from '../../test/support/mawsd-scene';
import { FAKE_SMINOS_BOARD, TASK_BOARD_FIXTURES, TASK_BOARD_SET, boardStep, heardCalls, seedStore, stageStep } from '../../test/support/task-board-records';
import type { DaemonOptions } from './daemon';

let loginShell: Record<string, string> = {};
vi.mock('@shared/host/shell-env', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@shared/host/shell-env')>();
  return { ...actual, captureShellEnvironment: async () => ({ ...loginShell }) };
});

const ASKER = '5eed0000-0000-4000-8000-0000000000a1'; // the asker of every task of the steps seeded here
const SESSION_VARIABLE = { CLAUDE_CODE_SESSION_ID: '5eed0000-0000-4000-8000-0000000000ee' }; // a stand-in id: the parent session MAWS must not hand on
vi.setConfig({ testTimeout: 60_000 });

let scene: MawsdScene;
let home: string;
let heard: string;
let targets: string;

beforeEach(() => {
  scene = new MawsdScene('maws-tbw-');
  home = join(scene.root, 'sminos');
  heard = join(scene.root, 'heard.jsonl');
  targets = join(scene.root, 'targets.json');
  mkdirSync(home, { recursive: true });
  mkdirSync(join(scene.root, 'home'), { recursive: true });
  writeFileSync(targets, '{}');
  loginShell = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: join(scene.root, 'home'), FAKE_SMINOS_BOARD_HEARD: heard, FAKE_SMINOS_TARGETS: targets };
  onTestFailed(() => void process.stdout.write(`--- mawsd's log\n${scene.logs.join('\n')}\n`));
  for (const method of ['error', 'warn', 'info', 'log'] as const) vi.spyOn(console, method).mockImplementation(() => {});
});
afterEach(async () => {
  await scene.dispose();
  vi.restoreAllMocks();
});

function options(env: Record<string, string> = {}): Partial<DaemonOptions> {
  return {
    env: { MAWS_USER_DATA: scene.root, MAWS_TASK_BOARD: '1', MAWS_TASK_BOARD_WAKE: '0', SMINOS_HOME: home, HOME: join(scene.root, 'home'), CLAUDE_CONFIG_DIR: join(scene.root, 'claude'), MAWS_SMINOS_CLI: FAKE_SMINOS_BOARD, ...env },
    permanentClient: true,
    claimSpine: true,
    spine: { wakeOnEvents: true },
  };
}

/** The daemon, and a window's stand-in on machine.sock that has told it it is ready. */
async function window(env: Record<string, string> = {}): Promise<RawApp> {
  await scene.start(options(env));
  const app = await scene.app('machine', { capabilities: [...PEER_CAPABILITIES.app] });
  expect(app.welcomed()).toBe(true);
  app.ready();
  return app;
}

/** A command's value; the test fails on an error. */
async function ask(app: RawApp, name: string, input: unknown = {}): Promise<unknown> {
  const answer = await app.request(name, input, 30_000);
  if (answer.ok !== true) throw new Error(`${name}: ${JSON.stringify(answer)}`);
  return answer.value;
}

/** The board's state once the watch has read the store (its `seq` set), asked as a window asks it. */
async function readState(app: RawApp): Promise<Record<string, unknown>> {
  let state: Record<string, unknown> = {};
  await vi.waitFor(
    async () => {
      state = (await ask(app, 'taskBoard.state')) as Record<string, unknown>;
      if (state.on !== true || (state.seq === null && state.why === null)) throw new Error(`not read yet: ${JSON.stringify(state)}`);
    },
    { timeout: 20_000, interval: 100 },
  );
  return state;
}

const store = () => (existsSync(join(home, 'tasks', 'state.json')) ? readFileSync(join(home, 'tasks', 'state.json')) : null);
const boardRuns = () => heardCalls(heard).filter((call) => call.argv[0] === 'task');
const acts = () => boardRuns().filter((call) => call.argv.join(' ') === 'task act');
const stdoutOf = (name: string) => boardStep(name).stdout.trim().split('\n').map((line) => JSON.parse(line) as unknown);
const replaceStore = (step: string, side: 'before' | 'after') => {
  const next = join(home, 'tasks', 'state.json.next');
  copyFileSync(join(TASK_BOARD_FIXTURES, step, side, 'tasks', 'state.json'), next);
  renameSync(next, join(home, 'tasks', 'state.json'));
};
/** What the stand-in prints for a reader over the home as it stands. */
const printed = (...args: string[]): unknown => {
  const ran = spawnSync(process.execPath, [FAKE_SMINOS_BOARD, 'task', ...args], { env: { PATH: process.env.PATH ?? '', SMINOS_HOME: home, FAKE_SMINOS_TARGETS: targets }, encoding: 'utf8' });
  return JSON.parse(ran.stdout) as unknown;
};

describe('the board’s data over the wire, as the command gives it (C.a)', () => {
  it('answers the snapshot, the closed tasks and one task the stand-in prints, and a state whose counts are the snapshot’s open and open blocking tasks, a task whose target has ended among them', async () => {
    seedStore(home, 'done-current', 'before'); // t1 open blocking, t2 open needed
    writeFileSync(targets, JSON.stringify({ [ASKER]: { state: 'ended' } }));
    const app = await window();
    expect(await ask(app, 'taskBoard.board')).toEqual({ ok: true, board: printed('list', '--json'), files: true, defers: true, dismisses: true, links: true, namesDeferral: true }); // B7: this service reads and stages files; B8: and judges and sends deferrals, and sends dismissals (M5); B9: and hands on linked copies
    expect(await readState(app)).toEqual({ on: true, seq: 3, counts: { open: 2, blocking: 1 }, why: null, wakesMaws: false });

    replaceStore('done-current', 'after'); // t1 done
    expect(await ask(app, 'taskBoard.closed')).toEqual({ ok: true, board: printed('list', '--closed', '--json'), files: true, defers: true, dismisses: true, links: true, namesDeferral: true });
    expect(await ask(app, 'taskBoard.closed')).toMatchObject({ ok: true, board: { seq: 4, tasks: [{ id: 't1', state: 'done' }] } });
    const shown = printed('show', 't1', '--json') as { seq: number; set: number; task: unknown };
    expect(await ask(app, 'taskBoard.task', { task: 't1' })).toEqual({ ok: true, seq: shown.seq, task: shown.task, set: shown.set, files: true, defers: true, dismisses: true, links: true, namesDeferral: true }); // B6: the reader's set beside the task; B7: files; B8: deferrals; B9: linked copies
    expect(await ask(app, 'taskBoard.task', { task: 't9' })).toEqual({ ok: true, task: null });
    expect(await ask(app, 'taskBoard.task', { task: '../t1' })).toEqual({ ok: true, task: null }); // no task's form: nothing run
    expect(boardRuns().map((call) => call.argv.join(' '))).not.toContain('task show ../t1 --json');
  });
});

describe('a window’s lines reach the door as it wrote them (C.b)', () => {
  it('hands the stand-in the line as the bytes the window sent and answers its verdict; refuses each line of the pin’s rejected.json, a `shown` and a `tell`, running nothing and leaving the store as it was', async () => {
    seedStore(home, 'done-current', 'before');
    stageStep(home, 'done-current');
    const app = await window();
    const line = boardStep('done-current').stdin!.trimEnd();
    expect(await ask(app, 'taskBoard.act', { lines: [line] })).toEqual({ ok: true, verdicts: stdoutOf('done-current') });
    expect(acts().map((call) => call.stdin)).toEqual([`${line}\n`]);

    const before = store();
    const rejected = JSON.parse(readFileSync(join(TASK_BOARD_SET, 'examples', 'rejected.json'), 'utf8')) as { line: string; why: string }[];
    const deliverers = ['shown-by-a-deliverer', 'tell-sends-now'].map((name) => ({ line: boardStep(name).stdin!.trimEnd(), why: name }));
    for (const { line: text, why } of [...rejected, ...deliverers]) expect(await ask(app, 'taskBoard.act', { lines: [text] }), why).toMatchObject({ ok: false, why: 'refused' });
    expect(await ask(app, 'taskBoard.act', { lines: Array.from({ length: 51 }, () => line) })).toMatchObject({ ok: false, why: 'refused' });
    expect(acts()).toHaveLength(1);
    expect(store()!.equals(before!)).toBe(true);
  });

  it('applies an act where the daemon’s own environment and its login shell both carry CLAUDE_CODE_SESSION_ID, which the stand-in exits 3 on', async () => {
    seedStore(home, 'done-current', 'before');
    stageStep(home, 'done-current');
    loginShell = { ...loginShell, ...SESSION_VARIABLE };
    const app = await window(SESSION_VARIABLE);
    expect(await ask(app, 'taskBoard.act', { lines: [boardStep('done-current').stdin!.trimEnd()] })).toEqual({ ok: true, verdicts: stdoutOf('done-current') });
    expect(acts()).toHaveLength(1);
  });
});

describe('every window is told when the board changed (§17)', () => {
  it('tells a window once of a replace of the store, by the poll, with the new state; nothing while nothing is written', async () => {
    seedStore(home, 'done-current', 'before');
    const app = await window();
    expect(await readState(app)).toMatchObject({ seq: 3 });
    // a window that came before the switch answered is told first that the board is on, nothing yet read (B8's lane-a
    // finding): the reads' states follow it
    const ON = { on: true, seq: null, counts: null, why: null, wakesMaws: false };
    const told = () => {
      const all = app.events('taskBoard.changed');
      return all[0] !== undefined && JSON.stringify(all[0]) === JSON.stringify(ON) ? all.slice(1) : all;
    };
    await until(() => told().length === 1, 5_000, 'the first state told');
    expect(told()).toEqual([{ on: true, seq: 3, counts: { open: 2, blocking: 1 }, why: null, wakesMaws: false }]);
    replaceStore('done-current', 'after');
    await until(() => told().length === 2, 2_000, 'the change told');
    expect(told()[1]).toEqual({ on: true, seq: 4, counts: { open: 1, blocking: 0 }, why: null, wakesMaws: false });
    await sleep(1_200);
    expect(told()).toHaveLength(2);
  });
});

describe('no store, and the board off', () => {
  it('with no store: `seq` 0 and no count, and the stand-in never ran', async () => {
    const app = await window();
    expect(await readState(app)).toEqual({ on: true, seq: 0, counts: { open: 0, blocking: 0 }, why: null, wakesMaws: false });
    await sleep(1_200);
    expect(boardRuns()).toEqual([]);
  });

  it('with MAWS_TASK_BOARD=0: `{ on: false }`, no event and no command', async () => {
    seedStore(home, 'done-current', 'before');
    const app = await window({ MAWS_TASK_BOARD: '0' });
    expect(await ask(app, 'taskBoard.state')).toEqual({ on: false });
    await sleep(1_200);
    expect(await ask(app, 'taskBoard.state')).toEqual({ on: false });
    expect(app.events('taskBoard.changed')).toEqual([]);
    expect(boardRuns()).toEqual([]);
  });
});
