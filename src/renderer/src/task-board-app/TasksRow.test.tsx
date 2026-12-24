// The sidebar's Tasks row (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md, N1, N2; Q2) and the board's
// opener (§18, `openTaskBoard`): drawn only while the board is on; its count the blocking tasks in the warning tone, else
// the open ones muted, else none; and an Open the page at a task or at the list.
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BoardState } from '@shared/ipc/schema/task-board';
import { openTaskBoard } from '../main/task-board';
import { useLayout } from '../stores/layout';
import { resetTaskBoardStore, useTaskBoard } from '../stores/task-board';
import { resetShellStores } from '../test-support/shell-stores';
import { rowCount, TasksRow } from './TasksRow';

const ON: BoardState = { on: true, seq: 3, counts: { open: 0, blocking: 0 }, why: null, wakesMaws: false };
const row = () => document.querySelector('[data-tasks-row]') as HTMLButtonElement | null;
const told = (state: BoardState) => act(() => useTaskBoard.setState({ state }));

beforeEach(() => {
  resetShellStores();
  resetTaskBoardStore();
});
afterEach(cleanup);

describe('rowCount', () => {
  it('is the blocking tasks in the warning tone, else the open ones muted, else none', () => {
    expect(rowCount({ open: 9, blocking: 3 })).toEqual({ n: 3, tone: 'warning' });
    expect(rowCount({ open: 2, blocking: 0 })).toEqual({ n: 2, tone: 'muted' });
    expect(rowCount({ open: 0, blocking: 0 })).toBeNull();
    expect(rowCount(null)).toBeNull();
  });
});

describe('the Tasks row', () => {
  it('is drawn only while the board is on', () => {
    render(<TasksRow />);
    expect(row(), 'the state not known yet').toBeNull();
    told({ on: false });
    expect(row()).toBeNull();
    told(ON);
    expect(row()!.textContent).toBe('Tasks');
  });
});

describe('openTaskBoard', () => {
  it('opens the page at a task, and a second Open at another changes only its task', () => {
    act(() => openTaskBoard('t7'));
    expect(useLayout.getState().destination).toEqual({ kind: 'taskBoard', task: 't7' });
    act(() => openTaskBoard('t9'));
    expect(useLayout.getState().destination).toEqual({ kind: 'taskBoard', task: 't9' });
    act(() => openTaskBoard());
    expect(useLayout.getState().destination).toEqual({ kind: 'taskBoard', task: null });
  });
});
