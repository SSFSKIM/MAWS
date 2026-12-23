// The board's stand-in, its `list --all --json` (docs/doperpowers/plans/2026-12-06-hosted-store-h3-tasks.md, M2): the
// open tasks and every closed one from one read of its store, in the order of their ids' numbers, each printed as
// `list` and `list --closed` print it. Beside the stand-in's own suite, which this milestone leaves as it is.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BoardSnapshotSchema, SET_PRESSED } from '@shared/task-board/model';
import { FAKE_SMINOS_BOARD, seedStore } from './task-board-records';

const scratch: string[] = [];
afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'maws-board-all-'));
  scratch.push(dir);
  return dir;
};

type Answer = { v: 1; set?: number; seq: number; tasks: Array<{ id: string; state: string }> };
function list(home: string, flags: string[], knobs: Record<string, string> = {}): Answer {
  const ran = spawnSync(FAKE_SMINOS_BOARD, ['task', 'list', ...flags, '--json'], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '', SMINOS_HOME: home, ...knobs } });
  expect({ code: ran.status, stderr: ran.stderr }).toEqual({ code: 0, stderr: '' });
  return JSON.parse(ran.stdout) as Answer;
}
const byNumber = (a: { id: string }, b: { id: string }) => Number(a.id.slice(1)) - Number(b.id.slice(1));

describe('the board’s stand-in, its `list --all --json`', { timeout: 30_000 }, () => {
  it('prints the open tasks and every closed one, by their ids’ numbers, each as the open and closed lists print it', () => {
    const home = tempDir();
    seedStore(home, 'done-current', 'after'); // t1 done, t2 open
    const all = list(home, ['--all']);
    const open = list(home, []);
    const closed = list(home, ['--closed']);
    expect(all.tasks.map((task) => [task.id, task.state])).toEqual([['t1', 'done'], ['t2', 'open']]);
    expect(all).toEqual({ ...open, tasks: [...open.tasks, ...closed.tasks].sort(byNumber) });
    expect(BoardSnapshotSchema.safeParse(all).error).toBeUndefined();
  });

  it('orders ten and more tasks by number, not by text', () => {
    const home = tempDir();
    const tasks: Record<string, unknown> = {};
    mkdirSync(join(home, 'tasks'), { recursive: true });
    for (const n of [12, 2, 10, 1]) tasks[`t${n}`] = { ...storeTask(n), state: n % 2 === 0 ? 'open' : 'done', closed: n % 2 === 0 ? null : { at: '2026-11-27T16:15:00.000Z', how: 'done', seq: n, text: '' } };
    writeFileSync(join(home, 'tasks', 'state.json'), JSON.stringify({ v: 1, version: 1, seq: 12, nextId: 13, tasks, applied: {}, successors: {} }));
    expect(list(home, ['--all']).tasks.map((task) => task.id)).toEqual(['t1', 't2', 't10', 't12']);
  });

  it('prints `set` as the version it plays, and an empty board where there is no store', () => {
    const home = tempDir();
    expect(list(home, ['--all'])).toEqual({ v: 1, set: SET_PRESSED, seq: 0, tasks: [] }); // the pin's version, the pressed time's (H8)
    const set = join(tempDir(), 'set');
    writeFileSync(set, '5');
    seedStore(home, 'done-current', 'after');
    const older = list(home, ['--all'], { FAKE_SMINOS_BOARD_SET: set });
    expect(older).not.toHaveProperty('set');
    expect(older.tasks.map((task) => task.id)).toEqual(['t1', 't2']);
  });
});

// A stored task of the set's shape, as the pin's stores hold one
function storeTask(n: number): Record<string, unknown> {
  return {
    acts: 0, agentSeq: 1, askers: [{ agent: null, alias: null, session: '5eed0000-0000-4000-8000-0000000000a1', thread: null }], body: '', born: n, class: 'needed',
    comments: [], createdAt: '2026-11-27T16:00:00.000Z', due: null, id: `t${n}`, outcomes: [], project: null, revision: 1, seenSeq: 1, tags: [], title: `Task ${n}`,
  };
}
