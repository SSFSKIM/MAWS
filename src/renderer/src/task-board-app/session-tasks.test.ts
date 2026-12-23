// What a task number in a session's messages is read against (./session-tasks.ts): this machine's board, for its own
// sessions, while it is on. Which tasks are a session's is told where its card is (panel/summary/session-tasks.test.tsx).
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { addressOf } from '@shared/machine/address';
import { fakeClient } from '../../../../test/support/fake-client';
import { at, OTHER_MACHINE } from '../../../../test/support/machine';
import { resetTaskBoardStore, taskBoard, useTaskBoard } from '../stores/task-board';
import { preloadOf } from '../test-support/preload-of';
import { windowBoardTasks } from './session-tasks';

const HERE = at('app-a' as AppSessionId);
beforeEach(() => {
  resetTaskBoardStore();
  window.maws = preloadOf(fakeClient({}));
  useTaskBoard.setState({ state: { on: true, seq: 1, counts: null, why: null, wakesMaws: false }, titles: new Map([['t7', 'Renew the key']]) });
});
afterEach(resetTaskBoardStore);

it('names a task this machine’s board holds, for this machine’s sessions alone, while the board is on', () => {
  expect(windowBoardTasks.titleOf('t7', HERE)).toBe('Renew the key');
  expect(windowBoardTasks.titleOf('t8', HERE)).toBeNull();
  expect(windowBoardTasks.titleOf('t7', addressOf(OTHER_MACHINE, 'app-a' as AppSessionId)), 'another machine’s t7 is another task').toBeNull();
  expect(windowBoardTasks.titleOf('t7', null)).toBeNull();
  useTaskBoard.setState({ state: { on: false } });
  expect(windowBoardTasks.titleOf('t7', HERE)).toBeNull();
});

it('keeps the board and its closed tasks read while a number listens', () => {
  const release = vi.fn();
  const watch = vi.spyOn(taskBoard, 'watch').mockReturnValue(release);
  const heard = vi.fn();
  const off = windowBoardTasks.subscribe(heard);
  expect(watch).toHaveBeenCalledWith({ closed: true });
  useTaskBoard.setState({ titles: new Map() });
  expect(heard).toHaveBeenCalledTimes(1);
  off();
  expect(release).toHaveBeenCalledTimes(1);
  watch.mockRestore();
});
