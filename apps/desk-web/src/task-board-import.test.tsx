// @vitest-environment happy-dom
// The Task Board's components as a consumer imports them (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md
// §13): through MAWS's `src/renderer/src/task-board` alone, in the desk's own test project, which bundles MAWS's
// renderer modules as they stand. The pin's own list is drawn as the board, in the command's order, and a row chosen
// says so to the consumer.
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_BOARD_VIEW } from '@shared/task-board/view';
import { EMPTY_BOARD_MEMORY, TaskBoard, type TaskBoardHost } from '../../../src/renderer/src/task-board';
import { PIN_LIST } from '../../../src/renderer/src/task-board/test-support/pin';

afterEach(cleanup);

const host: TaskBoardHost = {
  newKey: () => '00000000-0000-4000-8000-000000000001',
  act: () => Promise.resolve({ ok: false, why: 'failed', message: 'not in this test' }),
  current: () => true,
  wakesMawsSessions: false,
  takesReopen: false,
  takesFiles: false,
  openLink: () => {},
};

describe('the board in the desk', () => {
  it('draws the pin’s list as the board, and reports a row chosen', () => {
    const chosen: (string | null)[] = [];
    render(<TaskBoard board={{ ok: true, board: PIN_LIST, defers: true }} closed={null} card={() => null} chosen={null} onChoose={(task) => chosen.push(task)} host={host} memory={EMPTY_BOARD_MEMORY} onMemory={() => {}} view={DEFAULT_BOARD_VIEW} onView={() => {}} />);
    // the board's order, by class; the pin's t4, deferred (the set's version 8), is Later's, not Open's (B8's M3)
    expect([...document.querySelectorAll('[data-task-row]')].map((row) => row.getAttribute('data-task-row'))).toEqual(['t1', 't2', 't6', 't3']); // t6, the set's version 10's, needed and undated
    expect([...document.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent)).toEqual(['Open4', 'Later1', 'Closed']);
    expect(document.querySelector('[data-task-row="t1"]')!.textContent).toContain(PIN_LIST.tasks[0]!.title);
    fireEvent.click(document.querySelector('[data-task-row="t2"] button')!);
    expect(chosen).toEqual(['t2']);
  });
});
