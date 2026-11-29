// The board's components (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §13), as a consumer imports
// them: the page (B2), the app (B3) and the phone (B4) import this file and `src/shared/task-board/`, and nothing else of
// this directory. A consumer supplies a TaskBoardHost, the snapshot and the closed tasks, the chosen task and what a
// choice does, and a place to keep the BoardMemory.
export type { TaskBoardHost } from './host';
export { again, answered, EMPTY_BOARD_MEMORY, EMPTY_TASK_MEMORY, opened, press, taskMemory, viewing, wakeChoice, type BoardMemory, type TaskMemory } from './memory';
