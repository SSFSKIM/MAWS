// The sidebar's Tasks row (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md, N1, N2; Q2) and the board's
// opener (§18, `openTaskBoard`): drawn only while the board is on; its count the blocking tasks with the mark in the
// warning tone, else the open ones muted, else none; current while the board's page is open; and its press, like every
// Open, the page at a task or at the list.
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BoardState } from '@shared/ipc/schema/task-board';
import { TASK_MARK } from '@shared/task-board/counts';
import { openTaskBoard } from '../main/task-board';
import { useLayout } from '../stores/layout';
import { resetTaskBoardStore, useTaskBoard } from '../stores/task-board';
import { accessibleText } from '../test-support/accessible-text';
import { resetShellStores } from '../test-support/shell-stores';
import { rowCount, TasksRow } from './TasksRow';

const on = (counts: { open: number; blocking: number } | null): BoardState => ({ on: true, seq: 3, counts, why: counts === null ? 'unreadable' : null, wakesMaws: false });
const row = () => document.querySelector('[data-tasks-row]') as HTMLButtonElement | null;
const count = () => row()?.querySelector('[data-tasks-count]') ?? null;
const told = (state: BoardState | null) => act(() => useTaskBoard.setState({ state }));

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
    told(on({ open: 0, blocking: 0 }));
    expect(row()!.textContent).toBe('Tasks');
  });

  it('counts the blocking tasks with the mark in the warning tone; with none blocking the open ones muted; with none open, or none read, nothing', () => {
    render(<TasksRow />);
    told(on({ open: 9, blocking: 3 }));
    expect(count()!.getAttribute('data-tasks-count')).toBe('warning');
    expect(count()!.className).toContain('text-warning');
    expect(count()!.textContent).toBe(`${TASK_MARK}3 blocking tasks`);
    told(on({ open: 2, blocking: 0 }));
    expect(count()!.getAttribute('data-tasks-count')).toBe('muted');
    expect(count()!.className).toContain('text-fg-muted');
    expect(count()!.textContent).toBe('2 open tasks');
    told(on({ open: 0, blocking: 0 }));
    expect(count()).toBeNull();
    told(on(null));
    expect(count(), 'the board unreadable: the row with no count').toBeNull();
    expect(row()).not.toBeNull();
  });

  // The branch review of B3a asked that the count be announced once: the mark is hidden from the tree, and the number is
  // said once, with what it counts after it
  it('is announced once: the row’s word, the number and what it counts', () => {
    render(<TasksRow />);
    told(on({ open: 9, blocking: 3 }));
    expect(accessibleText(row()!)).toBe('Tasks3 blocking tasks');
    told(on({ open: 2, blocking: 0 }));
    expect(accessibleText(row()!)).toBe('Tasks2 open tasks');
  });

  it('opens the board’s page at the list, and reads as current while it is open', () => {
    render(<TasksRow />);
    told(on({ open: 1, blocking: 1 }));
    expect(row()!.getAttribute('aria-current')).toBeNull();
    act(() => fireEvent.click(row()!));
    expect(useLayout.getState().destination).toEqual({ kind: 'taskBoard', task: null });
    expect(row()!.getAttribute('aria-current')).toBe('page');
    act(() => useLayout.getState().openDestination({ kind: 'projects' }));
    expect(row()!.getAttribute('aria-current')).toBeNull();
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
