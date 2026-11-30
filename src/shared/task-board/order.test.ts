// The board's order (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §7): the command's own rule (B1's
// §3, `board_order` in sminos_tasks.py): blocking, then needed by due date with the undated last, then optional; ties by
// the id's number.
import { describe, expect, it } from 'vitest';
import { boardOrder } from './order';

type Row = { id: string; class: 'blocking' | 'needed' | 'optional'; due: string | null };
const row = (id: string, cls: Row['class'], due: string | null = null): Row => ({ id, class: cls, due });

describe('boardOrder', () => {
  it('puts blocking first, then needed by due date with the undated last, then optional', () => {
    const tasks = [row('t1', 'optional'), row('t2', 'needed'), row('t3', 'needed', '2027-01-05'), row('t4', 'blocking'), row('t5', 'needed', '2026-12-01'), row('t6', 'blocking', '2026-01-01')];
    expect(boardOrder(tasks).map((task) => task.id)).toEqual(['t4', 't6', 't5', 't3', 't2', 't1']);
  });

  it('reads no due date outside the needed class: a blocking or an optional task is ordered by its number alone', () => {
    expect(boardOrder([row('t3', 'optional', '2026-01-01'), row('t2', 'optional', '2030-01-01'), row('t9', 'blocking', '2020-01-01'), row('t8', 'blocking')]).map((task) => task.id)).toEqual(['t8', 't9', 't2', 't3']);
  });

  it('breaks a tie by the id’s number, not its text, with no cap on the number', () => {
    const ids = ['t10', 't9', 't100', 't2', 't12345678901234567890', 't1'];
    expect(boardOrder(ids.map((id) => row(id, 'needed', '2027-01-05'))).map((task) => task.id)).toEqual(['t1', 't2', 't9', 't10', 't100', 't12345678901234567890']);
  });

  it('returns a new array and leaves the one it was given as it was', () => {
    const tasks = [row('t2', 'optional'), row('t1', 'blocking')];
    expect(boardOrder(tasks)).not.toBe(tasks);
    expect(tasks.map((task) => task.id)).toEqual(['t2', 't1']);
  });
});
