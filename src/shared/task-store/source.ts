// What the endpoint's board kind asks of mawsd (docs/doperpowers/plans/2026-12-06-hosted-store-h3-tasks.md, T1, T6 to T9;
// Interfaces, "The machine's side"): the board's service across the spine, and what mawsd knows of the sminos home
// without it. mawsd's seam (src/mawsd/task-store-seam.ts) makes one; no call throws. The type lives here, not in
// src/services/, because the endpoint module imports nothing of the services library; the service's `TaskBoardStore`
// answers in these shapes too.
//
// The Task Board's B9 (M2; docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md §51, J11): `linked`, a page
// of a linked copy's bytes, of any of the nine kinds, as the service's `linked()` reads one.
import type { BoardFileRead, BoardLinkedRead } from '@shared/task-board/model';

/** One whole read of the board (`sminos task list --all --json`): each task the object the reader printed, unread. `set`: the reader's, null where it printed none. */
export type TaskWhole = { seq: number; set: number | null; tasks: Record<string, unknown>[] };

/**
 * One run of the door with one line, uninterpreted: its exit and every JSON object it printed on standard output, one a
 * line. `code` null: no answer in time, or an output past its bound. `ran: false`: the command could not be found or
 * started, or the text was not one line, and nothing ran.
 */
export type TaskHanded = { ran: true; code: number | null; printed: Record<string, unknown>[] } | { ran: false; why: string };

export type TaskSource = {
  /** The board's own switch, asked once; no spine. */
  on(): Promise<boolean>;
  /** The wake switch, asked once; no spine. */
  wakes(): Promise<boolean>;
  /** `boardStamp` of the store's file, `receiptsStamp` of sminos's delivery receipts, the machine's local date and the wake switch; no spine. Null: no sminos home. */
  stamp(): Promise<string | null>;
  /** The store's file alone as `boardStamp` words it, by a synchronous `stat`; null until the home is known. */
  statNow(): string | null;
  /** The store's directory; no spine. Answers its stop. */
  watch(changed: () => void): () => void;
  /**
   * Null: it could not be read, or the service reads another sminos home than the stamp's. The board's service gives
   * each call a command begun after it: a call that arrives while a command runs is handed the next one, started once
   * that one ends, and never the running one's answer.
   */
  whole(): Promise<TaskWhole | null>;
  /** The service's `setVersion()`: the version of the published set the installed door ships beside itself. */
  doorSet(): Promise<number | null>;
  /**
   * One line to the door. `stands` is asked, with no await after it, immediately before the door is started (T7's last
   * look, after the waits for the spine and the command); false there, nothing runs and the answer is
   * `{ ran: false, why: 'moved' }`, as it is where the service runs under another sminos home than the stamp's.
   */
  hand(text: string, stands: () => boolean): Promise<TaskHanded>;
  kept(text: string, stands: () => boolean): Promise<TaskHanded>;
  stage(path: string, stands: () => boolean): Promise<{ ok: true; id: string } | { ok: false; why: string }>;
  file(id: string, offset: number, length: number): Promise<BoardFileRead>;
  /** B9 (J11): a page of the linked copy `id`, its kind read from its bytes; the service's `linked()`, behind `file`'s guard. */
  linked(id: string, offset: number, length: number): Promise<BoardLinkedRead>;
};

export const TASK_STORE_TIMING = {
  linkWaitMs: 10_000, // T6: how long a stamp waits for sminos's restatement that is open before it answers null
} as const;
/** The timing's numbers as a test may give them (`as const` alone would hold each to its literal). */
export type TaskStoreTiming = { -readonly [K in keyof typeof TASK_STORE_TIMING]: number };

/** `MAWS_STORE_TASKS` (T2) on (`on`) or off, and the source the kind reads the board through. */
export type TaskStoreOptions = { source: TaskSource; on: boolean; timing?: Partial<TaskStoreTiming> };
