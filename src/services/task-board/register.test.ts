// The wire's handlers over the board (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §16, §17; Q3): each
// command answers what B2's service or the watch answers, a window's lines reach the service as the very strings it
// sent, and a board read a window made feeds the watch. The service and the watch are scripted here; the daemon's suite
// (src/mawsd/process-task-board-wire.test.ts) holds the same over the real service and the board's stand-in.
import { describe, expect, it } from 'vitest';
import type { BoardState } from '@shared/ipc/schema/task-board';
import type { BoardActResult, BoardRead, TaskRead } from '@shared/task-board/model';
import { registerTaskBoard } from './register';
import type { TaskBoardService } from './service';
import type { BoardWatch } from './watch';

const BOARD: BoardRead = { ok: true, board: { v: 1, seq: 4, tasks: [] } };
const CLOSED: BoardRead = { ok: true, board: { v: 1, seq: 4, tasks: [] } };
const TASK: TaskRead = { ok: true, task: null };
const VERDICTS: BoardActResult = { ok: false, why: 'refused', message: 'An act carries at least one line.' };
const STATE: BoardState = { on: true, seq: 4, counts: { open: 0, blocking: 0 }, why: null, wakesMaws: false };

function wired() {
  const calls: unknown[][] = [];
  const fed: BoardRead[] = [];
  const service: TaskBoardService = {
    board: async () => {
      calls.push(['board']);
      return BOARD;
    },
    closed: async () => {
      calls.push(['closed']);
      return CLOSED;
    },
    task: async (id) => {
      calls.push(['task', id]);
      return TASK;
    },
    act: async (lines) => {
      calls.push(['act', lines]);
      return VERDICTS;
    },
    // the waker's verbs (B3's M4), which nothing here asks
    waiting: () => Promise.reject(new Error('not asked here')),
    tell: () => Promise.reject(new Error('not asked here')),
    setVersion: () => Promise.reject(new Error('not asked here')),
    stop: () => {},
  };
  const watch: BoardWatch = { state: () => STATE, snapshot: () => null, onRead: () => () => {}, onStamp: () => () => {}, feed: (read) => void fed.push(read), stop: () => {} };
  const handlers = new Map<string, (input: never, context: never) => unknown>();
  registerTaskBoard(service, watch, ((name: string, handler: (input: never, context: never) => unknown) => void handlers.set(name, handler)) as never);
  const call = (name: string, input: unknown) => handlers.get(name)!(input as never, { remote: false } as never);
  return { calls, fed, handlers, call };
}

describe('the taskBoard handlers', () => {
  it('registers the five commands', () => {
    expect([...wired().handlers.keys()].sort()).toEqual(['taskBoard.act', 'taskBoard.board', 'taskBoard.closed', 'taskBoard.state', 'taskBoard.task']);
  });

  it('answers the state from the watch, and the reads from the service; a board read feeds the watch', async () => {
    const at = wired();
    expect(await at.call('taskBoard.state', {})).toEqual(STATE);
    expect(await at.call('taskBoard.board', {})).toEqual(BOARD);
    expect(at.fed).toEqual([BOARD]);
    expect(await at.call('taskBoard.closed', {})).toEqual(CLOSED);
    expect(await at.call('taskBoard.task', { task: 't7' })).toEqual(TASK);
    expect(at.fed).toEqual([BOARD]); // only the open board is the watch's
    expect(at.calls).toEqual([['board'], ['closed'], ['task', 't7']]);
  });

  it('hands the service the lines as the strings the window sent, and answers its result', async () => {
    const at = wired();
    const lines = ['{"v":1, "key":"x"}', '{"v":1,"key":"\\u00e9"}', ''];
    expect(await at.call('taskBoard.act', { lines })).toEqual(VERDICTS);
    expect(at.calls).toEqual([['act', lines]]);
    expect((at.calls[0]![1] as string[]).every((line, i) => line === lines[i])).toBe(true);
  });
});
