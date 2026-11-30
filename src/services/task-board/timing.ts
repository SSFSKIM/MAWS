// The board's service's timing (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §8), apart from the
// service so that a caller's budget reads it without composing anything. Each bound covers finding the command and
// running it.
export const BOARD_TIMING = {
  readMs: 10_000, // one read of the board, one task or the closed tasks
  actMs: 25_000, // one call of the door: it can wait ten seconds for the store's lock and ten for a sending
} as const;

export type BoardTiming = { [K in keyof typeof BOARD_TIMING]: number };
