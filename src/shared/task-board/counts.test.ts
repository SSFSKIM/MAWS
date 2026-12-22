// What the board counts (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §7): the open tasks and the
// blocking ones among them; a closed task counts in neither.
import { describe, expect, it } from 'vitest';
import { TASK_MARK, boardCounts } from './counts';

describe('boardCounts', () => {
  it('counts the open tasks and the blocking ones among them, and no closed one', () => {
    const tasks = [
      { state: 'open', class: 'blocking' },
      { state: 'open', class: 'needed' },
      { state: 'open', class: 'blocking' },
      { state: 'done', class: 'blocking' },
      { state: 'declined', class: 'needed' },
      { state: 'withdrawn', class: 'blocking' },
    ] as const;
    expect(boardCounts(tasks)).toEqual({ open: 3, blocking: 2 });
    expect(boardCounts([])).toEqual({ open: 0, blocking: 0 });
  });

  it('counts no deferred task, a blocking one among them, in either count (B8: L17, K51)', () => {
    const deferral = { seq: 7, at: '2026-11-27T16:20:00.000Z', until: '2099-12-10', text: '', outcome: 't4.1' };
    const tasks = [
      { state: 'open', class: 'blocking', deferred: deferral },
      { state: 'open', class: 'blocking', deferred: { ...deferral, until: null } },
      { state: 'open', class: 'needed', deferred: deferral },
      { state: 'open', class: 'blocking', deferred: null },
      { state: 'open', class: 'needed' },
    ] as const;
    expect(boardCounts(tasks)).toEqual({ open: 2, blocking: 1 });
  });

  it('names the task mark as one character, U+25A1', () => {
    expect([...TASK_MARK].map((point) => point.codePointAt(0))).toEqual([0x25a1]);
  });
});
