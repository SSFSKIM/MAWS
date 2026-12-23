// The stand-in for the Task Board's verbs (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §14, M1): it
// replays every door step of the pinned set to the pin's own output and store, refuses a line the pin did not describe
// with nothing changed, and answers the readers from the store in the model's shapes. The Task Board's B6 (M2,
// docs/doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md §25): it reads as the pin's readers at the set's
// version 6 do, replays the pin's reopen steps, and plays a sminos of version 5 where FAKE_SMINOS_BOARD_SET says so. The
// Task Board's B7 (M2, docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §32): it plays the set's version 7
// unless told otherwise (`stage`, `file`, a line's files and the readers' files), and version 6 as a sminos of before B7.
// The Task Board's B8 (M2, docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md §41): it plays the set's version 8
// unless told otherwise (each task's `deferred` judged by the date FAKE_SMINOS_BOARD_TODAY names, each outcome's and
// waiting row's, and the door's `defer` and `undefer` replayed), and version 7 as a sminos of before B8. B8's M5 (§46): it
// plays the set's version 9 unless told otherwise (a closing's `by` and `dismissed` as they read, an outcome's and a waiting
// row's `by`, a task's `closings`, and the door's `dismiss` replayed), and version 8 as a sminos of before M4. The Task
// Board's B10 (M2, docs/doperpowers/plans/2026-12-06-task-board-b10-delivered.md §54) and B9 (M2,
// docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md §51): it plays the set's version 11
// (an outcome's `delivery` from 10, from FAKE_SMINOS_BOARD_RECEIPTS or a sending's own push; each task's and
// agent's comment's `links` as the pin's readers give them, and `file` for a linked copy, from 11), version 10 as a sminos
// of before B9 and version 9 as one of before B10. The hosted store's H8 (T7,
// docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md, section 4): it plays the set's version 12 unless told otherwise
// (a line's `press` and `deferral`, and the readers' `press`), and version 11 as a sminos of before it.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BoardShownSchema, BoardSnapshotSchema, BoardVerdictSchema, BoardWaitingSchema } from '@shared/task-board/model';
import { boardStamp } from '../../src/services/task-board/stamp';
import { FAKE_SMINOS_BOARD, TASK_BOARD_FIXTURES, boardStep, doorSteps, heardCalls, seedStore, stageStep, storeOf } from './task-board-records';
import { DELIVERY_STEP, pinDeliveries } from './task-board-delivery';

const scratch: string[] = [];
afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'maws-board-stand-in-'));
  scratch.push(dir);
  return dir;
};

const KEY = '0b0a0d00-0000-4000-8000-000000000001';
const OTHER = '0b0a0d00-0000-4000-8000-000000000002';

function standIn(home: string, args: string[], input: string | Buffer = '', knobs: Record<string, string> = {}) {
  const ran = spawnSync(FAKE_SMINOS_BOARD, args, { input, encoding: 'utf8', env: { PATH: process.env.PATH ?? '', SMINOS_HOME: home, ...knobs } });
  return { code: ran.status, stdout: ran.stdout, stderr: ran.stderr };
}
/** The files under a home's tasks/files/, each by its name with its bytes' SHA-256. */
const filesOf = (home: string): Record<string, string> => {
  const dir = join(home, 'tasks', 'files');
  return existsSync(dir) ? Object.fromEntries(readdirSync(dir).sort().map((name) => [name, createHash('sha256').update(readFileSync(join(dir, name))).digest('hex')])) : {};
};
const act = (home: string, input: string, knobs: Record<string, string> = {}) => standIn(home, ['task', 'act'], input, knobs);
const store = (home: string): string => readFileSync(join(home, 'tasks', 'state.json'), 'utf8');
const json = (text: string): unknown => JSON.parse(text);
const lineOf = (name: string): string => boardStep(name).stdin!.trimEnd();

describe('the board’s stand-in, its door', { timeout: 30_000 }, () => {
  it.each(doorSteps().map((name) => ({ name })))('replays $name to the pin’s output and store, and its waiting reads under the model', ({ name }) => {
    const home = tempDir();
    seedStore(home, name, 'before');
    stageStep(home, name);
    const step = boardStep(name);
    const ran = act(home, step.stdin ?? '');
    expect({ code: ran.code, stdout: ran.stdout }).toEqual({ code: step.exit, stdout: step.stdout });
    expect(store(home)).toBe(storeOf(name, 'after'));
    expect(filesOf(home)).toEqual(filesOf(join(TASK_BOARD_FIXTURES, name, 'after'))); // B7: the files under `after`, by name and byte
    expect(existsSync(join(home, 'tasks.next', '1'))).toBe(false); // the staging is used
    const waiting = standIn(home, ['task', 'waiting', '--json']);
    expect(waiting.code).toBe(0);
    expect(BoardWaitingSchema.safeParse(json(waiting.stdout)).error).toBeUndefined();
  });

  it('holds door steps, a deliverer’s `shown` and `tell`, the two with an explicit `wake`, and the human’s reopens among them', () => {
    expect(doorSteps()).toEqual(expect.arrayContaining(['done-current', 'shown-by-a-deliverer', 'tell-sends-now', 'tell-not-running', 'decline-needed-wake', 'done-blocking-no-wake']));
    expect(doorSteps()).toEqual(expect.arrayContaining(['reopen-a-done', 'reopen-a-declined', 'reopen-a-withdrawn', 'reopen-open', 'reopen-stale', 'reopen-unknown', 'reopen-same-line-twice', 'tell-form-2']));
  });

  it('writes a line’s wake on its outcome as the pin’s steps with an explicit `wake` do: the line’s, not the default', () => {
    const explicit = doorSteps().filter((name) => /"wake":(true|false)/.test(boardStep(name).stdin ?? ''));
    expect(explicit.sort()).toEqual(['decline-needed-wake', 'defer-wake-maws', 'done-blocking-no-wake']);
    for (const name of explicit) {
      const line = json(lineOf(name)) as { act: string; task: string; wake: boolean };
      const verdict = json(boardStep(name).stdout) as { outcome: string };
      const after = json(storeOf(name, 'after')!) as { tasks: Record<string, { class: string; outcomes: { key: string; wake: boolean }[] }> };
      const task = after.tasks[line.task]!;
      expect([name, task.outcomes.find((outcome) => outcome.key === verdict.outcome)?.wake]).toEqual([name, line.wake]);
      // each goes against its default: a done's and a decline's is its class's, a deferral's false (B8's L7)
      expect([name, line.act === 'defer' ? false : task.class === 'blocking']).toEqual([name, !line.wake]);
    }
  });

  it('refuses a line that differs from its staged step in anything but its key, its wake and its press, prints nothing and changes nothing', () => {
    const line = lineOf('done-current');
    const variants = [
      line.replace('logged in with account B', 'logged in with account C'),
      line.replace('"revision":2', '"revision":1'),
      line.replace('"wake":null', '"wake":null,"by":"page"'),
      line.replace('"act":"done","task":"t1"', '"task":"t1","act":"done"'),
      line.replace('"revision":2', '"revision":2.0'),
      `${line}\n${line}`,
      '',
    ];
    for (const variant of variants) {
      const home = tempDir();
      seedStore(home, 'done-current');
      stageStep(home, 'done-current');
      const before = store(home);
      const ran = act(home, `${variant}\n`);
      expect({ variant, code: ran.code, stdout: ran.stdout }).toEqual({ variant, code: 1, stdout: '' });
      expect(store(home)).toBe(before);
      expect(existsSync(join(home, 'tasks.next', '1', 'case.json'))).toBe(true);
    }
  });

  it('binds a step’s key to the key it is handed, and holds every later step to that binding: an act, then the same line again', async () => {
    const home = tempDir();
    seedStore(home, 'done-current');
    stageStep(home, 'done-current');
    stageStep(home, 'same-line-twice');
    stageStep(home, 'same-line-twice');
    const fixtureKey = (json(lineOf('done-current')) as { key: string }).key;
    const line = lineOf('done-current').replace(fixtureKey, KEY);
    const first = act(home, `${line}\n`);
    expect(first).toMatchObject({ code: 0, stdout: boardStep('done-current').stdout.replace(fixtureKey, KEY) });
    const applied = store(home);
    expect(applied).toBe(storeOf('done-current', 'after')!.replaceAll(fixtureKey, KEY));
    // The same line again answers the first verdict over a store it does not write: its stamp does not move
    const stamp = await boardStamp(home);
    expect(act(home, `${line}\n`)).toMatchObject({ code: 0, stdout: first.stdout });
    expect(store(home)).toBe(applied);
    expect(await boardStamp(home)).toBe(stamp);
    // Under another key it is not the step's line
    expect(act(home, `${line.replace(KEY, OTHER)}\n`)).toMatchObject({ code: 1, stdout: '' });
    expect(store(home)).toBe(applied);
  });

  it('holds a step that repeats an earlier step’s line to the very text that one was handed, its wake with it', async () => {
    const home = tempDir();
    seedStore(home, 'done-current');
    stageStep(home, 'done-current');
    stageStep(home, 'same-line-twice');
    const line = lineOf('done-current').replace('"wake":null', '"wake":true');
    expect(act(home, `${line}\n`)).toMatchObject({ code: 0 });
    const applied = store(home);
    const stamp = await boardStamp(home);
    for (const other of [line.replace('"wake":true', '"wake":false'), lineOf('done-current')]) {
      expect(act(home, `${other}\n`), other).toMatchObject({ code: 1, stdout: '' }); // the same key, another wake: not the line sent
      expect([store(home), await boardStamp(home)]).toEqual([applied, stamp]);
      expect(existsSync(join(home, 'tasks.next', '2', 'case.json'))).toBe(true);
    }
    expect(act(home, `${line}\n`)).toMatchObject({ code: 0, stdout: boardStep('done-current').stdout });
    expect([store(home), await boardStamp(home)]).toEqual([applied, stamp]);
  });

  it('takes a wake the step has as null as true or false, and writes it on the staged outcome, deciding nothing of the telling', () => {
    const home = tempDir();
    seedStore(home, 'done-current');
    stageStep(home, 'done-current');
    const line = lineOf('done-current').replace('"wake":null', '"wake":false');
    const ran = act(home, `${line}\n`);
    expect(ran).toMatchObject({ code: 0, stdout: boardStep('done-current').stdout }); // told stays the pin's
    const after = json(store(home)) as { tasks: Record<string, { outcomes: { key: string; wake: boolean }[] }> };
    expect(after.tasks.t1!.outcomes).toEqual([expect.objectContaining({ key: 't1.1', wake: false })]); // the pin's is true: t1 is blocking
    const waiting = BoardWaitingSchema.parse(json(standIn(home, ['task', 'waiting', '--json']).stdout));
    expect(waiting.waiting).toEqual([expect.objectContaining({ key: 't1.1', wake: false })]);
    // Written as the set serializes a store: only the wake differs from the pin's after
    expect(store(home)).toBe(storeOf('done-current', 'after')!.replace('"wake": true', '"wake": false'));
  });

  it('with nothing staged applies a `seen` as the README reads it, and refuses any other line', () => {
    const home = tempDir();
    seedStore(home, 'done-current'); // seq 3; t1 at seenSeq 1, agentSeq 3
    const seen = `{"v":1,"key":"${KEY}","act":"seen","task":"t1","seq":9}`;
    const ran = act(home, `${seen}\n`);
    expect(ran.code).toBe(0);
    expect(json(ran.stdout)).toEqual({ v: 1, key: KEY, act: 'seen', verdict: 'applied', task: 't1', revision: 2, state: 'open' });
    expect(BoardVerdictSchema.safeParse(json(ran.stdout)).success).toBe(true);
    const after = json(store(home)) as { seq: number; tasks: Record<string, { seenSeq: number }>; applied: Record<string, unknown> };
    expect([after.seq, after.tasks.t1!.seenSeq, Object.keys(after.applied)]).toEqual([4, 3, [KEY]]); // never past the store's seq before the step
    const applied = store(home);
    expect(act(home, `${seen}\n`)).toMatchObject({ code: 0, stdout: ran.stdout });
    expect(store(home)).toBe(applied);
    expect(json(act(home, `${seen.replace('"seq":9', '"seq":1')}\n`).stdout)).toEqual({ v: 1, key: KEY, act: 'seen', verdict: 'refused', reason: 'key-reused' });
    expect(json(act(home, `{"v":1,"key":"${OTHER}","act":"seen","task":"t99","seq":1}\n`).stdout)).toEqual({ v: 1, key: OTHER, act: 'seen', verdict: 'unknown', task: 't99' });
    const before = store(home);
    expect(act(home, `${lineOf('done-current')}\n`)).toMatchObject({ code: 1, stdout: '' });
    expect(store(home)).toBe(before);
  });

  it('exits 3 from an act when CLAUDE_CODE_SESSION_ID is in its environment, as the door does, and still answers a reader', () => {
    const home = tempDir();
    seedStore(home, 'done-current');
    stageStep(home, 'done-current');
    const before = store(home);
    expect(act(home, boardStep('done-current').stdin!, { CLAUDE_CODE_SESSION_ID: '5eed0000-0000-4000-8000-0000000000a1' })).toMatchObject({ code: 3, stdout: '' });
    expect(store(home)).toBe(before);
    expect(standIn(home, ['task', 'list', '--json'], '', { CLAUDE_CODE_SESSION_ID: '5eed0000-0000-4000-8000-0000000000a1' }).code).toBe(0);
  });

  it('exits once with the code FAKE_SMINOS_BOARD_EXIT’s file holds, applying nothing, then acts again', () => {
    const home = tempDir();
    seedStore(home, 'done-current');
    stageStep(home, 'done-current');
    const before = store(home);
    const knob = join(tempDir(), 'exit');
    writeFileSync(knob, '75\n');
    expect(act(home, boardStep('done-current').stdin!, { FAKE_SMINOS_BOARD_EXIT: knob })).toMatchObject({ code: 75, stdout: '' });
    expect([store(home), existsSync(knob)]).toEqual([before, false]);
    expect(act(home, boardStep('done-current').stdin!, { FAKE_SMINOS_BOARD_EXIT: knob })).toMatchObject({ code: 0, stdout: boardStep('done-current').stdout });
  });

  it('records every call’s arguments, and an act’s standard input as it read it', () => {
    const home = tempDir();
    const heard = join(tempDir(), 'heard.jsonl');
    const input = `{"v":1,"key":"${KEY}","act":"seen","task":"t1","seq":0}\n`;
    act(home, input, { FAKE_SMINOS_BOARD_HEARD: heard });
    standIn(home, ['task', 'list', '--json'], '', { FAKE_SMINOS_BOARD_HEARD: heard });
    standIn(home, ['sheet', 'show', '--session', '00000000-0000-4000-8000-000000000000'], '', { FAKE_SMINOS_BOARD_HEARD: heard });
    expect(heardCalls(heard)).toEqual([
      { argv: ['task', 'act'], stdin: input },
      { argv: ['task', 'list', '--json'], stdin: '' },
      { argv: ['sheet', 'show', '--session', '00000000-0000-4000-8000-000000000000'], stdin: '' },
    ]);
  });
});

describe('the board’s stand-in, its readers', { timeout: 30_000 }, () => {
  it('answers the locator’s probe as C3’s stand-in does, exit 3', () => {
    expect(standIn(tempDir(), ['sheet', 'show', '--session', '00000000-0000-4000-8000-000000000000']).code).toBe(3);
  });

  it('answers no store with an empty board, a show with exit 3, and a store it cannot read with exit 1', () => {
    const home = tempDir();
    expect(standIn(home, ['task', 'list', '--json'])).toMatchObject({ code: 0, stdout: '{"v":1,"set":12,"seq":0,"tasks":[]}\n' });
    expect(standIn(home, ['task', 'show', 't1', '--json']).code).toBe(3);
    seedStore(home, 'done-current');
    writeFileSync(join(home, 'tasks', 'state.json'), '{"v":1,');
    expect(standIn(home, ['task', 'list', '--json']).code).toBe(1);
  });

  it('lists the open tasks by number with their targets, gone in a terminal where none is given, and the closed tasks apart', () => {
    const home = tempDir();
    seedStore(home, 'done-current', 'after'); // t1 done, t2 open
    const open = BoardSnapshotSchema.parse(json(standIn(home, ['task', 'list', '--json']).stdout));
    expect(open.tasks.map((task) => [task.id, task.state, task.target.state, task.target.runner, task.updated])).toEqual([['t2', 'open', 'gone', 'terminal', false]]);
    expect('project_name' in open.tasks[0]!).toBe(false); // a sminos before the set's version 3 prints none
    const closed = BoardSnapshotSchema.parse(json(standIn(home, ['task', 'list', '--closed', '--json']).stdout));
    expect(closed.tasks.map((task) => [task.id, task.state])).toEqual([['t1', 'done']]);
    const shown = BoardShownSchema.parse(json(standIn(home, ['task', 'show', 't1', '--json']).stdout));
    expect([shown.seq, shown.task.id, shown.task.updated]).toEqual([4, 't1', true]);
  });

  it('gives each asker the target FAKE_SMINOS_TARGETS names, and its project’s name on the task and on its target', () => {
    const home = tempDir();
    seedStore(home, 'done-current');
    const file = join(tempDir(), 'targets.json');
    writeFileSync(file, JSON.stringify({ '5eed0000-0000-4000-8000-0000000000a1': { state: 'stopped', wake: 'held', why: 'mode', project_name: 'web-console' } }));
    const board = BoardSnapshotSchema.parse(json(standIn(home, ['task', 'list', '--json'], '', { FAKE_SMINOS_TARGETS: file }).stdout));
    expect(board.tasks.map((task) => [task.id, task.project_name, task.target.project_name, task.target.state, task.target.wake, task.target.why])).toEqual([
      ['t1', 'web-console', 'web-console', 'stopped', 'held', 'mode'],
      ['t2', 'web-console', 'web-console', 'stopped', 'held', 'mode'],
    ]);
  });

  it('gives an asker the thread FAKE_SMINOS_TARGETS names, where the store’s asker has none', () => {
    const home = tempDir();
    seedStore(home, 'done-current');
    const file = join(tempDir(), 'targets.json');
    writeFileSync(file, JSON.stringify({ '5eed0000-0000-4000-8000-0000000000a1': { state: 'stopped', wake: 'woken', thread: '7d000000-0000-4000-8000-0000000000b9', project: 'harbour' } }));
    const board = BoardSnapshotSchema.parse(json(standIn(home, ['task', 'list', '--json'], '', { FAKE_SMINOS_TARGETS: file }).stdout));
    expect(board.tasks.map((task) => [task.id, task.target.thread, task.target.project, task.askers[0]!.thread])).toEqual([
      ['t1', '7d000000-0000-4000-8000-0000000000b9', 'harbour', null],
      ['t2', '7d000000-0000-4000-8000-0000000000b9', 'harbour', null],
    ]);
  });

  it('lists in `waiting` an outcome shown but still owed a telling, its `shown` set, and not a shown one owed none, as the pin’s reader step does', () => {
    const home = tempDir();
    seedStore(home, 'waiting-owed-after-shown');
    const file = join(tempDir(), 'targets.json');
    // The pin's world: a3 is a MAWS-run session in no project, its process gone
    writeFileSync(file, JSON.stringify({ '5eed0000-0000-4000-8000-0000000000a3': { runner: 'maws', project: null, project_name: null } }));
    const step = boardStep('waiting-owed-after-shown');
    expect(step.argv).toEqual(['task', 'waiting', '--json']);
    expect(standIn(home, step.argv, '', { FAKE_SMINOS_TARGETS: file })).toMatchObject({ code: step.exit, stdout: step.stdout });
    expect(store(home)).toBe(storeOf('waiting-owed-after-shown', 'after')); // a reader leaves the store as the pin's step does
    expect(BoardWaitingSchema.parse(json(step.stdout)).waiting.map((row) => [row.key, row.shown?.session, row.retold])).toEqual([['t1.1', '5eed0000-0000-4000-8000-0000000000a3', null]]);
  });

  it('gives every outcome a reader prints its `retold`, null where the store has none', () => {
    const home = tempDir();
    seedStore(home, 'done-current', 'after');
    const shown = BoardShownSchema.parse(json(standIn(home, ['task', 'show', 't1', '--json']).stdout));
    expect(shown.task.outcomes.map((outcome) => [outcome.key, outcome.retold])).toEqual([['t1.1', null]]);
    const told = tempDir();
    seedStore(told, 'tell-sends-now', 'after');
    const retold = BoardShownSchema.parse(json(standIn(told, ['task', 'show', 't1', '--json']).stdout));
    expect(retold.task.outcomes.map((outcome) => outcome.retold)).toEqual([boardStep('tell-sends-now').now]);
  });

  it('answers every store of the pin’s door steps in the model’s shapes', () => {
    for (const name of doorSteps()) {
      for (const side of ['before', 'after'] as const) {
        const home = tempDir();
        seedStore(home, name, side);
        for (const args of [['task', 'list', '--json'], ['task', 'list', '--closed', '--json'], ['task', 'waiting', '--json']]) {
          const ran = standIn(home, args);
          const schema = args[1] === 'waiting' ? BoardWaitingSchema : BoardSnapshotSchema;
          expect(schema.safeParse(json(ran.stdout)).error, `${name} ${side} ${args.join(' ')}`).toBeUndefined();
        }
      }
    }
}, 120_000); // some six hundred runs of the stand-in, one after another
});

// The Task Board's B6 (M2, §25): the set's version 6 as its readers print it, and a sminos of version 5 played
describe('the board’s stand-in, at the set’s version 6 and playing version 5', { timeout: 30_000 }, () => {
  const playing = (version: number): Record<string, string> => {
    const file = join(tempDir(), 'set');
    writeFileSync(file, `${version}\n`);
    return { FAKE_SMINOS_BOARD_SET: file };
  };
  const listOf = (home: string, knobs: Record<string, string> = {}, args = ['task', 'list', '--json']) => json(standIn(home, args, '', knobs).stdout) as { set?: number; tasks: Record<string, unknown>[] };

  it('gives every reader’s answer `set`, every task its `updatedAt` and `reopens`, and every outcome and waiting row its `form`', () => {
    const home = tempDir();
    seedStore(home, 'reopen-a-done', 'after'); // t1 reopened from a done, its outcome of form 2; t2 open, written by version 5
    const list = listOf(home, playing(6));
    expect(list.set).toBe(6);
    expect(BoardSnapshotSchema.parse(list).tasks.map((task) => [task.id, task.updatedAt, task.reopens?.length, task.outcomes.map((o) => o.form)])).toEqual([
      ['t1', '2026-11-27T16:25:00.000Z', 1, [2]],
      ['t2', '2026-11-27T16:05:00.000Z', 0, []],
    ]);
    const shown = BoardShownSchema.parse(json(standIn(home, ['task', 'show', 't1', '--json']).stdout));
    expect([shown.set, shown.task.reopens?.[0]?.was.how]).toEqual([12, 'done']); // version 12, its default, reads them too
    const waiting = BoardWaitingSchema.parse(json(standIn(home, ['task', 'waiting', '--json'], '', playing(6)).stdout));
    expect([waiting.set, waiting.waiting.map((row) => [row.key, row.form])]).toEqual([6, [['t1.1', 2]]]);
  });

  it('prints the pin’s reader step byte for byte, `set` and `form` where the pin’s reader puts them', () => {
    const home = tempDir();
    seedStore(home, 'waiting-owed-after-shown');
    const file = join(tempDir(), 'targets.json');
    writeFileSync(file, JSON.stringify({ '5eed0000-0000-4000-8000-0000000000a3': { runner: 'maws', project: null, project_name: null } }));
    expect(standIn(home, ['task', 'waiting', '--json'], '', { FAKE_SMINOS_TARGETS: file }).stdout).toBe(boardStep('waiting-owed-after-shown').stdout);
  });

  it('gives a task with no stored `updatedAt` the latest time it carries, and one whose stored time is older than a comment the comment’s', () => {
    const home = tempDir();
    seedStore(home, 'done-current', 'after'); // t1 done at 16:15, its updatedAt stored; t2 written by version 5, none stored
    const path = join(home, 'tasks', 'state.json');
    const store = json(readFileSync(path, 'utf8')) as { tasks: Record<string, { updatedAt?: string; comments: unknown[] }> };
    store.tasks.t1!.updatedAt = '2026-11-27T16:01:00.000Z'; // as an older writer left it after adding a comment later
    store.tasks.t1!.comments.push({ n: 1, seq: 4, by: 'human', at: '2026-11-27T16:20:00.000Z', text: 'later', outcome: null });
    writeFileSync(path, JSON.stringify(store));
    const tasks = Object.fromEntries(listOf(home, {}, ['task', 'list', '--json']).tasks.concat(listOf(home, {}, ['task', 'list', '--closed', '--json']).tasks).map((task) => [task.id, task.updatedAt]));
    expect(tasks).toEqual({ t1: '2026-11-27T16:20:00.000Z', t2: '2026-11-27T16:05:00.000Z' });
  });

  it('plays version 5 as such a sminos reads: no `set`, a task’s `updatedAt`, `reopens` and an outcome’s `form` as stored, absent where none is', () => {
    const home = tempDir();
    seedStore(home, 'reopen-a-done', 'after');
    const five = playing(5);
    const list = listOf(home, five);
    expect('set' in list).toBe(false);
    const [t1, t2] = list.tasks;
    expect([t1!.updatedAt, (t1!.reopens as unknown[]).length, (t1!.outcomes as { form?: number }[]).map((o) => o.form)]).toEqual(['2026-11-27T16:25:00.000Z', 1, [2]]); // handed on as stored
    expect(['updatedAt' in t2!, 'reopens' in t2!]).toEqual([false, false]);
    const waiting = json(standIn(home, ['task', 'waiting', '--json'], '', five).stdout) as { waiting: Record<string, unknown>[] };
    expect(['set' in waiting, waiting.waiting.some((row) => 'form' in row)]).toEqual([false, false]);
    expect(BoardSnapshotSchema.safeParse(list).success).toBe(true);
  });

  it('refuses a call of the door that holds a reopen with exit 2 at version 5, nothing applied, and replays it at 6, the version read at each call', () => {
    const home = tempDir();
    seedStore(home, 'reopen-a-done');
    stageStep(home, 'reopen-a-done');
    const knobs = playing(5);
    const before = store(home);
    const line = lineOf('reopen-a-done');
    expect(act(home, `${line}\n`, knobs)).toMatchObject({ code: 2, stdout: '' });
    expect(store(home)).toBe(before);
    expect(existsSync(join(home, 'tasks.next', '1', 'case.json'))).toBe(true);
    writeFileSync(knobs.FAKE_SMINOS_BOARD_SET!, '6\n');
    expect(act(home, `${line}\n`, knobs)).toMatchObject({ code: 0, stdout: boardStep('reopen-a-done').stdout });
    expect(store(home)).toBe(storeOf('reopen-a-done', 'after'));
  });

  it('writes a door step at version 5 as an older sminos does: a stored `updatedAt` left as it was, none added, and a new outcome with no `form`', () => {
    const home = tempDir();
    seedStore(home, 'done-current');
    const path = join(home, 'tasks', 'state.json');
    const seeded = json(store(home)) as { tasks: Record<string, Record<string, unknown>> };
    seeded.tasks.t1!.updatedAt = '2026-11-27T16:01:00.000Z'; // as a door of version 6 left it, before this one at 5
    writeFileSync(path, JSON.stringify(seeded));
    stageStep(home, 'done-current');
    const five = playing(5);
    expect(act(home, `${lineOf('done-current')}\n`, five)).toMatchObject({ code: 0, stdout: boardStep('done-current').stdout });
    // the pin's after-image, as a door of version 5 writes it
    const want = json(storeOf('done-current', 'after')!) as { tasks: Record<string, { updatedAt?: string; outcomes: Record<string, unknown>[] }> };
    want.tasks.t1!.updatedAt = '2026-11-27T16:01:00.000Z';
    delete want.tasks.t1!.outcomes[0]!.form;
    expect(json(store(home))).toEqual(want);
    // and read back at 5 as written
    const closed = listOf(home, five, ['task', 'list', '--closed', '--json']).tasks;
    expect(closed.map((task) => [task.id, task.updatedAt, (task.outcomes as Record<string, unknown>[]).map((o) => 'form' in o)])).toEqual([['t1', '2026-11-27T16:01:00.000Z', [false]]]);
    expect(listOf(home, five).tasks.map((task) => [task.id, 'updatedAt' in task])).toEqual([['t2', false]]);
  });

  it('still applies a `seen` at version 5', () => {
    const home = tempDir();
    seedStore(home, 'done-current');
    const seen = `{"v":1,"key":"${KEY}","act":"seen","task":"t2","seq":1}`;
    expect(json(act(home, `${seen}\n`, playing(5)).stdout)).toMatchObject({ act: 'seen', verdict: 'applied', task: 't2' });
  });
});


// The Task Board's B7 (M2, §32): the set's version 7, and a sminos of version 6 played
describe('the board’s stand-in, at the set’s version 7 and playing version 6', { timeout: 30_000 }, () => {
  const playing = (version: number): Record<string, string> => {
    const file = join(tempDir(), 'set');
    writeFileSync(file, `${version}\n`);
    return { FAKE_SMINOS_BOARD_SET: file };
  };
  const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('\0fixture: a picture')]);
  const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
  const bytesOut = (home: string, args: string[], knobs: Record<string, string> = {}) => {
    const ran = spawnSync(FAKE_SMINOS_BOARD, args, { env: { PATH: process.env.PATH ?? '', SMINOS_HOME: home, ...knobs } });
    return { code: ran.status, stdout: ran.stdout };
  };

  it('gives every task, comment and outcome its `files`, `[]` where the store has none, and a human’s comment those of its outcome', () => {
    const home = tempDir();
    seedStore(home, 'comment-by-the-human-with-a-file', 'after');
    const shown = json(standIn(home, ['task', 'show', 't1', '--json']).stdout) as { set: number; task: { files: unknown[]; comments: { by: unknown; files: unknown[] }[]; outcomes: { files: unknown[] }[] } };
    expect(BoardShownSchema.safeParse(shown).error).toBeUndefined();
    expect(shown.set).toBe(12);
    expect(shown.task.files).toHaveLength(2); // the assign's two
    const human = shown.task.comments.find((comment) => comment.by === 'human')!;
    expect(human.files).toEqual(shown.task.outcomes[0]!.files);
    expect(human.files).toEqual([expect.objectContaining({ name: 'shot.png', kind: 'image/png' })]);
    const empty = tempDir();
    seedStore(empty, 'done-current', 'after');
    const closed = json(standIn(empty, ['task', 'list', '--closed', '--json']).stdout) as { tasks: { files: unknown[]; outcomes: { files: unknown[] }[] }[] };
    expect(closed.tasks.map((task) => [task.files, task.outcomes.map((o) => o.files)])).toEqual([[[], [[]]]]);
  });

  it('plays version 6 as a sminos of before B7 reads: `set` 6, the store’s files handed on as stored and none added', () => {
    const home = tempDir();
    seedStore(home, 'comment-by-the-human-with-a-file', 'after');
    const shown = json(standIn(home, ['task', 'show', 't1', '--json'], '', playing(6)).stdout) as { set: number; task: { files: unknown[]; comments: Record<string, unknown>[]; outcomes: Record<string, unknown>[] } };
    expect(shown.set).toBe(6);
    expect(shown.task.files).toHaveLength(2); // as the store holds them
    expect(shown.task.comments.map((comment) => 'files' in comment)).toEqual([false]);
    expect(shown.task.outcomes.map((outcome) => 'files' in outcome)).toEqual([true]); // the outcome's own, stored
  });

  it('stages bytes from standard input and from a path to one copy named by their SHA-256 and kind, and prints the stage fixture’s answer', () => {
    const home = tempDir();
    const step = boardStep('stage');
    const input = readFileSync(join(TASK_BOARD_FIXTURES, 'stage', 'stdin.bin'));
    expect(standIn(home, ['task', 'stage'], input)).toMatchObject({ code: 0, stdout: step.stdout });
    expect(filesOf(home)).toEqual(filesOf(join(TASK_BOARD_FIXTURES, 'stage', 'after')));
    const path = join(tempDir(), 'shot.png');
    writeFileSync(path, PNG);
    expect(json(standIn(home, ['task', 'stage', path]).stdout)).toEqual({ v: 1, set: 12, file: { id: sha(PNG), kind: 'image/png', bytes: PNG.length } });
    expect(json(standIn(home, ['task', 'stage', '-'], PNG, playing(7)).stdout)).toEqual({ v: 1, set: 7, file: { id: sha(PNG), kind: 'image/png', bytes: PNG.length } });
    expect(Object.keys(filesOf(home)).sort()).toEqual([`${sha(input)}.png`, `${sha(PNG)}.png`].sort());
  });

  it('refuses bytes of no kind and bytes past their bound with exit 2, naming the bound, and copies nothing', () => {
    const home = tempDir();
    const kind = standIn(home, ['task', 'stage'], 'notes, not a picture');
    expect([kind.code, kind.stderr]).toEqual([2, expect.stringContaining('is no image or video the board takes')]);
    const large = standIn(home, ['task', 'stage'], Buffer.concat([PNG, Buffer.alloc(16 * 1024 * 1024)]));
    expect([large.code, large.stderr]).toEqual([2, expect.stringContaining('is larger than 16 MB')]);
    expect(filesOf(home)).toEqual({});
  });

  it('prints a held copy’s bytes and nothing else; exit 2 for an id that is not one, 3 for one it does not hold or whose bytes are not its kind', () => {
    const home = tempDir();
    seedStore(home, 'done-with-a-staged-file', 'before');
    const id = '4dace030c5812a646f2bca6b76c57bbf65830c68e79629b9df1024d14c7e6ad7';
    const held = bytesOut(home, ['task', 'file', id]);
    expect(held.code).toBe(0);
    expect(held.stdout.equals(readFileSync(join(home, 'tasks', 'files', `${id}.png`)))).toBe(true);
    expect(bytesOut(home, ['task', 'file', '0'.repeat(64)])).toMatchObject({ code: 3, stdout: Buffer.alloc(0) });
    expect(bytesOut(home, ['task', 'file', '../x'])).toMatchObject({ code: 2, stdout: Buffer.alloc(0) });
    const wrong = '1'.repeat(64);
    mkdirSync(join(home, 'tasks', 'files'), { recursive: true });
    writeFileSync(join(home, 'tasks', 'files', `${wrong}.png`), 'not a picture');
    expect(bytesOut(home, ['task', 'file', wrong])).toMatchObject({ code: 3, stdout: Buffer.alloc(0) });
  });

  it('knows neither `stage` nor `file` at version 6, and refuses a call of the door that holds a line with files, nothing applied', () => {
    const home = tempDir();
    const six = playing(6);
    expect(standIn(home, ['task', 'stage'], PNG, six)).toMatchObject({ code: 2, stderr: expect.stringContaining("invalid choice: 'stage'") });
    expect(standIn(home, ['task', 'file', '0'.repeat(64)], '', six)).toMatchObject({ code: 2, stderr: expect.stringContaining("invalid choice: 'file'") });
    expect(filesOf(home)).toEqual({});
    seedStore(home, 'done-with-a-staged-file');
    stageStep(home, 'done-with-a-staged-file');
    const before = store(home);
    const line = lineOf('done-with-a-staged-file');
    expect(act(home, `${line}\n`, six)).toMatchObject({ code: 2, stdout: '' });
    expect(store(home)).toBe(before);
    expect(act(home, `${line}\n`)).toMatchObject({ code: 0, stdout: boardStep('done-with-a-staged-file').stdout }); // at 12, its default, the version read at each call
    expect(store(home)).toBe(storeOf('done-with-a-staged-file', 'after'));
  });
});

// The Task Board's B8 (M2, §41): the set's version 8, and a sminos of version 7 played
describe('the board’s stand-in, at the set’s version 8 and playing version 7', { timeout: 30_000 }, () => {
  const knob = (name: 'FAKE_SMINOS_BOARD_SET' | 'FAKE_SMINOS_BOARD_TODAY', value: string): Record<string, string> => {
    const file = join(tempDir(), name);
    writeFileSync(file, `${value}\n`);
    return { [name]: file };
  };
  const listOf = (home: string, knobs: Record<string, string> = {}, args = ['task', 'list', '--json']) => json(standIn(home, args, '', knobs).stdout) as { set?: number; tasks: { id: string; deferred?: unknown; outcomes: { deferred?: unknown }[] }[] };
  const deferralsOf = (home: string, knobs: Record<string, string> = {}) => listOf(home, knobs).tasks.map((task) => [task.id, task.deferred === null || task.deferred === undefined ? task.deferred : (task.deferred as { until: unknown }).until]);

  it('prints the pin’s reader step over three deferrals as the pin’s reader does: the one that stands, the others null, every outcome its own', () => {
    const home = tempDir();
    seedStore(home, 'list-deferrals');
    const step = boardStep('list-deferrals');
    const targets = join(tempDir(), 'targets.json');
    writeFileSync(targets, JSON.stringify({ '5eed0000-0000-4000-8000-0000000000a1': { project_name: null } }));
    const ran = standIn(home, step.argv, '', { ...knob('FAKE_SMINOS_BOARD_TODAY', step.now.slice(0, 10)), FAKE_SMINOS_TARGETS: targets });
    expect(ran.code).toBe(step.exit);
    expect(json(ran.stdout)).toEqual(json(step.stdout));
    expect(BoardSnapshotSchema.safeParse(json(ran.stdout)).error).toBeUndefined();
    expect(store(home)).toBe(storeOf('list-deferrals', 'after')); // a reader writes nothing
  });

  it('judges a deferral’s day by the date FAKE_SMINOS_BOARD_TODAY names, read at each call, and writes nothing when the day comes', async () => {
    const home = tempDir();
    seedStore(home, 'defer-to-a-day', 'after'); // t2 deferred until 2099-12-10
    const before = store(home);
    const stamp = await boardStamp(home);
    const today = knob('FAKE_SMINOS_BOARD_TODAY', '2099-12-09');
    expect(deferralsOf(home, today)).toEqual([['t1', null], ['t2', '2099-12-10']]);
    writeFileSync(today.FAKE_SMINOS_BOARD_TODAY!, '2099-12-10\n');
    expect(deferralsOf(home, today)).toEqual([['t1', null], ['t2', null]]); // its day has come: open again
    const shown = BoardShownSchema.parse(json(standIn(home, ['task', 'show', 't2', '--json'], '', today).stdout));
    expect([shown.task.deferred, shown.task.outcomes.map((outcome) => outcome.deferred)]).toEqual([null, [{ until: '2099-12-10' }]]); // the outcome keeps the day it named
    expect([store(home), await boardStamp(home)]).toEqual([before, stamp]);
    expect(deferralsOf(home)).toEqual([['t1', null], ['t2', '2099-12-10']]); // no file: the process's own date, long before 2099
  });

  it('gives every waiting row its `deferred`, a deferral’s day where its outcome holds one', () => {
    const home = tempDir();
    seedStore(home, 'defer-to-a-day', 'after');
    const waiting = BoardWaitingSchema.parse(json(standIn(home, ['task', 'waiting', '--json']).stdout));
    expect([waiting.set, waiting.waiting.map((row) => [row.key, row.kind, row.form, row.deferred])]).toEqual([12, [['t2.1', 'comment', 4, { until: '2099-12-10' }]]]);
  });

  it('passes over a damaged record and an outcome whose day does not read, as the pin’s readers do', () => {
    const home = tempDir();
    seedStore(home, 'defer-to-a-day', 'after');
    const path = join(home, 'tasks', 'state.json');
    const stored = json(store(home)) as { tasks: Record<string, { deferred: Record<string, unknown>; outcomes: Record<string, unknown>[] }> };
    for (const damaged of [{ until: '2099-02-30' }, { seq: '3' }, { outcome: 't2' }, { at: null }]) {
      const copy = structuredClone(stored);
      copy.tasks.t2!.deferred = { ...copy.tasks.t2!.deferred, ...damaged };
      copy.tasks.t2!.outcomes[0]!.deferred = { until: '2099-02-30' };
      writeFileSync(path, JSON.stringify(copy));
      const t2 = listOf(home).tasks.find((task) => task.id === 't2')!;
      expect([t2.deferred, t2.outcomes[0]!.deferred], JSON.stringify(damaged)).toEqual([null, null]);
    }
  });

  it('plays version 7 as a sminos of before B8 reads: `set` 7, every stored `deferred` handed on unjudged, none on a waiting row', () => {
    const home = tempDir();
    seedStore(home, 'list-deferrals');
    const seven = knob('FAKE_SMINOS_BOARD_SET', '7');
    const list = listOf(home, seven);
    const stored = json(store(home)) as { tasks: Record<string, { deferred: unknown; outcomes: { deferred?: unknown }[] }> };
    expect(list.set).toBe(7);
    expect(list.tasks.map((task) => [task.deferred, task.outcomes.map((outcome) => outcome.deferred)])).toEqual(list.tasks.map((task) => [stored.tasks[task.id]!.deferred, stored.tasks[task.id]!.outcomes.map((outcome) => outcome.deferred)]));
    const waiting = json(standIn(home, ['task', 'waiting', '--json'], '', seven).stdout) as { set: number; waiting: Record<string, unknown>[] };
    expect([waiting.set, waiting.waiting.length > 0, waiting.waiting.some((row) => 'deferred' in row)]).toEqual([7, true, false]);
    expect(BoardSnapshotSchema.safeParse(list).success).toBe(true);
  });

  it('refuses a call of the door that holds a defer or an undefer with exit 2 at version 7, nothing applied, and replays it at 8, the version read at each call', () => {
    for (const name of ['defer-to-a-day', 'undefer']) {
      const home = tempDir();
      seedStore(home, name);
      stageStep(home, name);
      const seven = knob('FAKE_SMINOS_BOARD_SET', '7');
      const before = store(home);
      const line = lineOf(name);
      expect(act(home, `${line}\n`, seven), name).toMatchObject({ code: 2, stdout: '' });
      expect(store(home), name).toBe(before);
      expect(existsSync(join(home, 'tasks.next', '1', 'case.json')), name).toBe(true);
      writeFileSync(seven.FAKE_SMINOS_BOARD_SET!, '8\n');
      expect(act(home, `${line}\n`, seven), name).toMatchObject({ code: 0, stdout: boardStep(name).stdout });
      expect(store(home), name).toBe(storeOf(name, 'after'));
    }
  });
});

// The Task Board's B8 (M5, §46): the set's version 9, and a sminos of version 8 played
describe('the board’s stand-in, at the set’s version 9 and playing version 8', { timeout: 30_000 }, () => {
  const eight = (): Record<string, string> => {
    const file = join(tempDir(), 'set');
    writeFileSync(file, '8\n');
    return { FAKE_SMINOS_BOARD_SET: file };
  };
  const A2 = '5eed0000-0000-4000-8000-0000000000a2';
  const noName = (): Record<string, string> => {
    const targets = join(tempDir(), 'targets.json');
    writeFileSync(targets, JSON.stringify({ '5eed0000-0000-4000-8000-0000000000a1': { project_name: null } }));
    return { FAKE_SMINOS_TARGETS: targets };
  };

  it.each(['list-closings', 'show-closings'])('prints the pin’s reader step %s as the pin’s reader does: who closed each task, and each entry of `closings` as it reads', (name) => {
    const home = tempDir();
    seedStore(home, name);
    const step = boardStep(name);
    const ran = standIn(home, step.argv, '', noName());
    expect(ran.code).toBe(step.exit);
    expect(json(ran.stdout)).toEqual(json(step.stdout));
    expect((step.argv.includes('show') ? BoardShownSchema : BoardSnapshotSchema).safeParse(json(ran.stdout)).error).toBeUndefined();
    expect(store(home)).toBe(storeOf(name, 'after')); // a reader writes nothing
  });

  it('gives every outcome and waiting row its `by`, null for the human’s acts, and every task its `closings`, `[]` where the store holds none', () => {
    const home = tempDir();
    seedStore(home, 'done-current', 'after');
    const closed = json(standIn(home, ['task', 'list', '--closed', '--json']).stdout) as { set: number; tasks: { closings: unknown[]; outcomes: { by: unknown }[] }[] };
    expect([closed.set, closed.tasks.map((task) => [task.closings, task.outcomes.map((outcome) => outcome.by)])]).toEqual([12, [[[], [null]]]]);
    const waiting = json(standIn(home, ['task', 'waiting', '--json']).stdout) as { waiting: Record<string, unknown>[] };
    expect(waiting.waiting.map((row) => [row.key, row.by])).toEqual([['t1.1', null]]);
    expect(Object.keys(waiting.waiting[0]!).slice(-4)).toEqual(['deferred', 'by', 'press', 'target']); // where the pin's reader puts it
    const told = tempDir();
    seedStore(told, 'session-done-blocking', 'after');
    const row = BoardWaitingSchema.parse(json(standIn(told, ['task', 'waiting', '--json']).stdout)).waiting.find((entry) => entry.form === 5)!;
    expect([row.kind, row.by?.session]).toEqual(['done', A2]);
  });

  it('passes over a `by` and an entry of `closings` that do not read, and a `dismissed` that is not true, as the pin’s readers do', () => {
    const home = tempDir();
    seedStore(home, 'list-closings');
    const path = join(home, 'tasks', 'state.json');
    const stored = json(store(home)) as { tasks: Record<string, { closed: Record<string, unknown>; closings?: unknown[]; outcomes: Record<string, unknown>[] }> };
    stored.tasks.t1!.closed.by = { thread: null, session: A2, alias: 7, project: null };
    stored.tasks.t1!.closed.dismissed = false;
    stored.tasks.t1!.outcomes[0]!.by = { session: A2 };
    stored.tasks.t2!.closings = [
      ...stored.tasks.t2!.closings!,
      { how: 'withdrawn', seq: 9, at: '2026-11-27T16:21:00.000Z', text: '' },
      { how: 'done', seq: 9, at: '2026-11-27T16:21:60.000Z', text: '', dismissed: true },
      { how: 'done', seq: 9, at: '2026-11-27T16:21:00.000Z', text: 'mine', dismissed: true, by: { thread: null, session: A2, alias: null, project: null } },
    ];
    writeFileSync(path, JSON.stringify(stored));
    const tasks = (json(standIn(home, ['task', 'list', '--closed', '--json']).stdout) as { tasks: { closed: Record<string, unknown>; closings: Record<string, unknown>[]; outcomes: { by: unknown }[] }[] }).tasks;
    expect([Object.keys(tasks[0]!.closed).sort(), tasks[0]!.outcomes[0]!.by]).toEqual([['at', 'how', 'seq', 'text'], null]);
    expect(tasks[1]!.closings.slice(2)).toEqual([{ how: 'done', seq: 9, at: '2026-11-27T16:21:00.000Z', text: 'mine', dismissed: true }]); // a dismissal wins, given with no `by`
    expect(tasks[1]!.closings).toHaveLength(3);
  });

  it('plays version 8 as a sminos of before M4 reads: `set` 8, a closing, an outcome’s `by` and `closings` handed on as stored, none on a waiting row', () => {
    const home = tempDir();
    seedStore(home, 'list-closings');
    const listed = json(standIn(home, ['task', 'list', '--closed', '--json'], '', eight()).stdout) as { set: number; tasks: { id: string; closed: unknown; closings?: unknown; outcomes: { by?: unknown }[] }[] };
    const stored = json(store(home)) as { tasks: Record<string, { closed: unknown; closings?: unknown; outcomes: { by?: unknown }[] }> };
    expect(listed.set).toBe(8);
    expect(listed.tasks.map((task) => [task.closed, task.closings, task.outcomes.map((outcome) => outcome.by)])).toEqual(listed.tasks.map((task) => [stored.tasks[task.id]!.closed, stored.tasks[task.id]!.closings, stored.tasks[task.id]!.outcomes.map((outcome) => outcome.by)]));
    expect('closings' in listed.tasks[0]!).toBe(false); // t1's store holds none
    const told = tempDir();
    seedStore(told, 'session-done-blocking', 'after');
    const waiting = json(standIn(told, ['task', 'waiting', '--json'], '', eight()).stdout) as { set: number; waiting: Record<string, unknown>[] };
    expect([waiting.set, waiting.waiting.length > 0, waiting.waiting.some((row) => 'by' in row)]).toEqual([8, true, false]);
    expect(BoardSnapshotSchema.safeParse(listed).success).toBe(true);
  });

  it('refuses a call of the door that holds a dismiss with exit 2 at version 8, nothing applied, and replays it at 9, the version read at each call', () => {
    const home = tempDir();
    seedStore(home, 'dismiss');
    stageStep(home, 'dismiss');
    const knobs = eight();
    const before = store(home);
    const line = lineOf('dismiss');
    expect(act(home, `${line}\n`, knobs)).toMatchObject({ code: 2, stdout: '' });
    expect(store(home)).toBe(before);
    expect(existsSync(join(home, 'tasks.next', '1', 'case.json'))).toBe(true);
    writeFileSync(knobs.FAKE_SMINOS_BOARD_SET!, '9\n');
    expect(act(home, `${line}\n`, knobs)).toMatchObject({ code: 0, stdout: boardStep('dismiss').stdout });
    expect(store(home)).toBe(storeOf('dismiss', 'after'));
  });
});

// The Task Board's B9 (M2, docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md §51): the set's version 11, and
// a sminos of version 10 played
describe('the board’s stand-in, at the set’s versions since 11 and playing version 10', { timeout: 30_000 }, () => {
  const ten = (): Record<string, string> => {
    const file = join(tempDir(), 'set');
    writeFileSync(file, '10\n');
    return { FAKE_SMINOS_BOARD_SET: file };
  };
  const bytesOut = (home: string, args: string[], knobs: Record<string, string> = {}) => {
    const ran = spawnSync(FAKE_SMINOS_BOARD, args, { env: { PATH: process.env.PATH ?? '', SMINOS_HOME: home, ...knobs } });
    return { code: ran.status, stdout: ran.stdout };
  };
  type Holder = { by?: unknown; links?: unknown };
  const linksOf = (shown: { task: Holder & { comments: Holder[] } }) => [shown.task.links, shown.task.comments.map((comment) => comment.links)];

  it('gives every task and comment its `links` as the pin’s reader step does, a human’s comment `[]`', () => {
    const home = tempDir();
    seedStore(home, 'show-links');
    const step = boardStep('show-links');
    const shown = json(standIn(home, step.argv).stdout) as { set: number; task: Holder & { comments: Holder[] } };
    expect(BoardShownSchema.safeParse(shown).error).toBeUndefined();
    expect([shown.set, ...linksOf(shown)]).toEqual([12, ...linksOf(json(step.stdout) as { task: Holder & { comments: Holder[] } })]);
    const human = tempDir();
    seedStore(human, 'comment-by-the-human-with-a-file', 'after');
    const listed = json(standIn(human, ['task', 'list', '--json']).stdout) as { tasks: (Holder & { comments: Holder[] })[] };
    expect(listed.tasks.map((task) => [task.links, task.comments.map((comment) => [comment.by === 'human', comment.links])])).toEqual([[[], [[true, []]]]]);
  });

  it('leaves out of `links` a stored entry that does not read, and changes nothing for it', () => {
    const home = tempDir();
    seedStore(home, 'show-links');
    const stored = json(store(home)) as { tasks: Record<string, { links: unknown[] }> };
    const good = stored.tasks.t1!.links;
    stored.tasks.t1!.links = [...good, { ...(good[0] as object), kind: 'text/html' }, { ...(good[0] as object), path: 'x'.repeat(1025) }, { ...(good[0] as object), at: undefined }];
    writeFileSync(join(home, 'tasks', 'state.json'), JSON.stringify(stored));
    const before = store(home);
    const shown = json(standIn(home, ['task', 'show', 't1', '--json']).stdout) as { task: { links: unknown[] } };
    expect(shown.task.links).toEqual(good);
    expect(store(home)).toBe(before);
  });

  it('prints a linked copy’s bytes where no file of the seven holds its id, of each kind; a copy past its kind’s bound is exit 3', () => {
    const home = tempDir();
    seedStore(home, 'assign-with-links', 'after');
    seedStore(home, 'show-links');
    const dir = join(home, 'tasks', 'files');
    const linked = readdirSync(dir).filter((name) => name.endsWith('.linked'));
    expect(linked.length).toBeGreaterThanOrEqual(4); // text, other and a picture among them
    for (const name of linked) {
      const ran = bytesOut(home, ['task', 'file', name.slice(0, 64)]);
      expect([name, ran.code, ran.stdout.equals(readFileSync(join(dir, name)))]).toEqual([name, 0, true]);
    }
    const large = Buffer.alloc(16 * 1024 * 1024 + 1, 'a');
    const id = createHash('sha256').update(large).digest('hex');
    writeFileSync(join(dir, `${id}.linked`), large);
    expect(bytesOut(home, ['task', 'file', id])).toMatchObject({ code: 3, stdout: Buffer.alloc(0) });
  });

  it('plays version 10 as a sminos of before B9 reads: `links` handed on as stored, none added, and no linked copy printed', () => {
    const home = tempDir();
    seedStore(home, 'show-links');
    const stored = json(store(home)) as { tasks: Record<string, Holder & { comments: Holder[] }> };
    const shown = json(standIn(home, ['task', 'show', 't1', '--json'], '', ten()).stdout) as { set: number; task: Holder & { comments: Holder[] } };
    expect([shown.set, ...linksOf(shown)]).toEqual([10, stored.tasks.t1!.links, stored.tasks.t1!.comments.map((comment) => comment.links)]);
    const bare = tempDir();
    seedStore(bare, 'done-current', 'after');
    const listed = json(standIn(bare, ['task', 'list', '--closed', '--json'], '', ten()).stdout) as { tasks: Record<string, unknown>[] };
    expect(listed.tasks.map((task) => 'links' in task)).toEqual([false]);
    const id = readdirSync(join(home, 'tasks', 'files'))[0]!.slice(0, 64);
    expect(bytesOut(home, ['task', 'file', id], ten())).toMatchObject({ code: 3, stdout: Buffer.alloc(0) });
  });
});

// The Task Board's B10 (M2, §54): the set's version 10, an outcome's `delivery`, played at 11 and 10 alike; and a sminos
// of before B10 played at 9
describe('the board’s stand-in, at the set’s versions since 11 and playing versions 10 and 9', { timeout: 30_000 }, () => {
  const knob = (name: 'FAKE_SMINOS_BOARD_SET' | 'FAKE_SMINOS_BOARD_RECEIPTS' | 'FAKE_SMINOS_TARGETS', value: unknown): Record<string, string> => {
    const file = join(tempDir(), name);
    writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
    return { [name]: file };
  };
  const noName = () => knob('FAKE_SMINOS_TARGETS', { '5eed0000-0000-4000-8000-0000000000a1': { project_name: null } });
  type Shown = { set?: number; task: { links?: unknown; comments: { links?: unknown }[]; outcomes: { key: string; delivery?: unknown }[] } };
  const shownOf = (home: string, knobs: Record<string, string> = {}) => json(standIn(home, ['task', 'show', 't1', '--json'], '', knobs).stdout) as Shown;

  it('prints the pin’s reader step `show-delivery` as the pin’s reader does, given the deliveries it judged', () => {
    const home = tempDir();
    seedStore(home, DELIVERY_STEP);
    const step = boardStep(DELIVERY_STEP);
    const ran = standIn(home, step.argv, '', { ...noName(), ...knob('FAKE_SMINOS_BOARD_RECEIPTS', pinDeliveries()) });
    expect(ran.code).toBe(step.exit);
    expect(json(ran.stdout)).toEqual(json(step.stdout));
    expect(BoardShownSchema.safeParse(json(ran.stdout)).error).toBeUndefined();
    expect(store(home)).toBe(storeOf(DELIVERY_STEP, 'after')); // a reader writes nothing
  });

  it('with no receipts, says delivered or woken only for a sending whose own answer was a push, at its time, and null for every other outcome', () => {
    const home = tempDir();
    seedStore(home, DELIVERY_STEP);
    const stored = json(store(home)) as { tasks: { t1: { outcomes: Record<string, unknown>[] } } };
    const sends = stored.tasks.t1.outcomes.map((outcome) => outcome.send as Record<string, unknown>);
    for (const [i, answer] of ['sent?', 'woken', 'woken?'].entries()) sends[i]!.answer = answer;
    writeFileSync(join(home, 'tasks', 'state.json'), JSON.stringify(stored));
    const at = sends[0]!.at;
    expect(shownOf(home).task.outcomes.map((outcome) => outcome.delivery)).toEqual([
      { state: 'delivered', at, answer: 'sent?' },
      { state: 'woken', at, answer: 'woken' },
      { state: 'woken', at, answer: 'woken?' },
      { state: 'delivered', at, answer: 'sent' },
      null,
      null,
      null,
      null,
      null, // a `tell`
    ]);
  });

  it('reads the receipts’ file at each call, so a notice moves from owed to delivered with the store unwritten; a waiting row carries none', () => {
    const home = tempDir();
    seedStore(home, DELIVERY_STEP);
    const before = store(home);
    const receipts = knob('FAKE_SMINOS_BOARD_RECEIPTS', { 't1.7': { state: 'owed', at: null, answer: 'owed' } });
    expect(shownOf(home, receipts).task.outcomes[6]!.delivery).toEqual({ state: 'owed', at: null, answer: 'owed' });
    writeFileSync(receipts.FAKE_SMINOS_BOARD_RECEIPTS!, JSON.stringify({ 't1.7': { state: 'delivered', at: '2026-11-27T16:40:00.000Z', answer: 'sent' } }));
    expect(shownOf(home, receipts).task.outcomes[6]!.delivery).toEqual({ state: 'delivered', at: '2026-11-27T16:40:00.000Z', answer: 'sent' });
    expect(store(home)).toBe(before);
    const listed = json(standIn(home, ['task', 'list', '--json'], '', receipts).stdout) as { tasks: { outcomes: { delivery?: unknown }[] }[] };
    expect(listed.tasks[0]!.outcomes[6]!.delivery).toEqual({ state: 'delivered', at: '2026-11-27T16:40:00.000Z', answer: 'sent' });
    const waiting = json(standIn(home, ['task', 'waiting', '--json'], '', receipts).stdout) as { waiting: Record<string, unknown>[] };
    expect(waiting.waiting.some((row) => 'delivery' in row)).toBe(false);
  });

  it('gives `delivery` and `links` at 11 and above, `delivery` alone at 10; at 9 neither, the receipts unread', () => {
    const home = tempDir();
    seedStore(home, DELIVERY_STEP);
    const receipts = knob('FAKE_SMINOS_BOARD_RECEIPTS', pinDeliveries());
    const eleven = shownOf(home, receipts);
    expect([eleven.set, 'links' in eleven.task, eleven.task.comments.every((comment) => 'links' in comment), eleven.task.outcomes[0]!.delivery]).toEqual([12, true, true, pinDeliveries()['t1.1']]);
    const ten = shownOf(home, { ...receipts, ...knob('FAKE_SMINOS_BOARD_SET', '10\n') });
    expect([ten.set, 'links' in ten.task, ten.task.comments.some((comment) => 'links' in comment), ten.task.outcomes[0]!.delivery]).toEqual([10, false, false, pinDeliveries()['t1.1']]);
    const nine = shownOf(home, { ...receipts, ...knob('FAKE_SMINOS_BOARD_SET', '9\n') });
    expect([nine.set, 'links' in nine.task, nine.task.outcomes.some((outcome) => 'delivery' in outcome)]).toEqual([9, false, false]);
    expect(BoardShownSchema.safeParse(nine).error).toBeUndefined();
  });
});

// The hosted store's H8 (T7): the set's version 12, and a sminos of version 11 played
describe('the board’s stand-in, at the set’s version 12 and playing version 11', { timeout: 30_000 }, () => {
  const eleven = (): Record<string, string> => {
    const file = join(tempDir(), 'set');
    writeFileSync(file, '11\n');
    return { FAKE_SMINOS_BOARD_SET: file };
  };
  const unpressed = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(unpressed);
    if (value === null || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).filter(([name]) => name !== 'press').map(([name, held]) => [name, unpressed(held)]));
  };
  // a step as it is staged where nobody waited: the pin's own, its line and its after-image less every `press`
  const stageUnpressed = (home: string, name: string) => {
    stageStep(home, name);
    const dir = join(home, 'tasks.next', '1');
    const step = json(readFileSync(join(dir, 'case.json'), 'utf8')) as { stdin: string };
    writeFileSync(join(dir, 'case.json'), JSON.stringify({ ...step, stdin: `${JSON.stringify(unpressed(json(step.stdin)))}\n` }));
    const after = join(dir, 'after', 'tasks', 'state.json');
    writeFileSync(after, `${JSON.stringify(unpressed(json(readFileSync(after, 'utf8'))), null, 1)}\n`);
  };

  it.each(['press-done', 'press-decline', 'press-comment', 'press-reopen', 'press-dismiss', 'press-defer', 'press-undefer', 'press-ahead-of-the-clock'])('%s: writes a line’s `press`, which the staged step has not, on the records the pin’s door writes it on', (name) => {
    const home = tempDir();
    seedStore(home, name);
    stageUnpressed(home, name);
    expect(act(home, boardStep(name).stdin!)).toMatchObject({ code: 0, stdout: boardStep(name).stdout });
    expect(store(home)).toBe(storeOf(name, 'after'));
  });

  it('answers a line again whatever time it is given with, and writes nothing for it', () => {
    const home = tempDir();
    seedStore(home, 'press-done');
    stageStep(home, 'press-done');
    stageStep(home, 'press-same-line-another-time');
    expect(act(home, boardStep('press-done').stdin!).code).toBe(0);
    const applied = store(home);
    expect(act(home, boardStep('press-done').stdin!.replace(/,"press":\{[^}]*\}/, ''))).toMatchObject({ code: 0, stdout: boardStep('press-done').stdout });
    expect(store(home)).toBe(applied);
  });

  it('gives `press` as the pin’s reader step does, one that does not read as none', () => {
    const home = tempDir();
    seedStore(home, 'show-press');
    const step = boardStep('show-press');
    const noName = join(tempDir(), 'targets');
    writeFileSync(noName, JSON.stringify({ '5eed0000-0000-4000-8000-0000000000a1': { project_name: null } }));
    const shownAt = (knobs: Record<string, string> = {}) => json(standIn(home, step.argv, '', { FAKE_SMINOS_TARGETS: noName, ...knobs }).stdout);
    expect(shownAt()).toEqual(json(step.stdout));
    const stored = json(store(home)) as { tasks: Record<string, { outcomes: { press: unknown }[]; deferred: { press: unknown } }> };
    for (const record of [stored.tasks.t2!.outcomes[0]!, stored.tasks.t2!.deferred]) record.press = { at: 'nine' };
    writeFileSync(join(home, 'tasks', 'state.json'), JSON.stringify(stored));
    const broken = shownAt() as { task: { outcomes: { press: unknown }[]; deferred: object } };
    expect([broken.task.outcomes[0]!.press, 'press' in broken.task.deferred]).toEqual([null, false]);
    // a reader of before it hands on what the store holds, and adds none
    const older = shownAt(eleven()) as { set: number; task: { outcomes: { press: unknown }[] } };
    expect([older.set, older.task.outcomes[0]!.press]).toEqual([11, { at: 'nine' }]);
  });

  it('at 11 refuses the whole call that holds a line with a `press` or a `deferral`, and at 12 one whose `press` is no time', () => {
    for (const name of ['press-done', 'undefer-none-shown']) {
      const home = tempDir();
      seedStore(home, name);
      stageStep(home, name);
      const before = store(home);
      expect(act(home, boardStep(name).stdin!, eleven())).toMatchObject({ code: 2, stdout: '' });
      expect(store(home)).toBe(before);
    }
    const home = tempDir();
    seedStore(home, 'press-done');
    stageStep(home, 'press-done');
    expect(act(home, boardStep('press-done').stdin!.replace(/"at":"[^"]*"/, '"at":"2026-02-30T09:00:00.000Z"'))).toMatchObject({ code: 2, stdout: '' });
  });
});
