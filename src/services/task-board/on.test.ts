// The board's switch (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md P3, §11): the daemon's own
// environment, then the login shell's, then the constant; the login shell asked only when the daemon's does not say.
import { describe, expect, it, vi } from 'vitest';
import { TASK_BOARD_DEFAULT_ON, boardOn } from './on';

describe('boardOn', () => {
  it('takes MAWS_TASK_BOARD from the daemon’s own environment first, and does not ask the login shell then', async () => {
    const login = vi.fn(async () => ({ MAWS_TASK_BOARD: '0' }));
    expect(await boardOn({ MAWS_TASK_BOARD: '1' }, login)).toBe(true);
    expect(await boardOn({ MAWS_TASK_BOARD: '0' }, async () => ({ MAWS_TASK_BOARD: '1' }))).toBe(false);
    expect(login).not.toHaveBeenCalled();
  });

  it('takes the login shell’s when the daemon’s own says neither 1 nor 0', async () => {
    for (const own of [undefined, '', 'yes', 'true', ' 1']) {
      expect(await boardOn({ MAWS_TASK_BOARD: own }, async () => ({ MAWS_TASK_BOARD: '1' })), String(own)).toBe(true);
      expect(await boardOn({ MAWS_TASK_BOARD: own }, async () => ({ MAWS_TASK_BOARD: '0' })), String(own)).toBe(false);
    }
  });

  it('falls to the constant when neither says, and when the login shell cannot be had', async () => {
    expect(TASK_BOARD_DEFAULT_ON).toBe(true); // on since M5's live steps passed
    expect(await boardOn({}, async () => ({}))).toBe(TASK_BOARD_DEFAULT_ON);
    expect(await boardOn({}, async () => ({ MAWS_TASK_BOARD: 'on' }))).toBe(TASK_BOARD_DEFAULT_ON);
    expect(await boardOn({}, () => Promise.reject(new Error('the capture failed')))).toBe(TASK_BOARD_DEFAULT_ON);
  });
});
