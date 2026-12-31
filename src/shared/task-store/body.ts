// A `task` record's body (the hosted store's H3, "The record": docs/doperpowers/plans/2026-12-06-hosted-store-h3-tasks.md),
// in a module of its own that imports nothing, so that a browser-only reader of a copy takes its type without loading
// ./records.ts, which imports Node's `crypto` (the hosted store's H7, "Constraints that bind every milestone").

/**
 * A record's body: the task as the reader printed it, whether this machine's MAWS is set to start a session it runs, and
 * (H8) `targetAppSessionId`, the MAWS session its target runs as, absent where MAWS does not run it. A reader of before
 * that member passes it over.
 */
export type TaskBody = { v: 1; task: Record<string, unknown>; wakesMaws: boolean; takesFiles?: true; takesDismiss?: true; targetAppSessionId?: string };
