// The board's components (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §13), as a consumer imports
// them: the page (B2), the app (B3) and the phone (B4) import this file and `src/shared/task-board/`, and nothing else of
// this directory. A consumer supplies a TaskBoardHost, the snapshot and the closed tasks, the chosen task and what a
// choice does, and a place to keep the BoardMemory; for styles, the app's tokens, the Markdown's two stylesheets and a
// Tailwind `@source` naming this directory.
export type { StoreBoardHost, TaskBoardHost } from './host';
export type { BoardPart, BoardPartsProps, BoardStub, TaskRef } from './parts';
export type { PartCopy, PressHost, Pressed, PressStanding, StoreMachine, StorePress } from '@shared/store-host/host'; // Z7's neutral part, for a store's host
export { again, answered, carriesFiles, closePress, EMPTY_BOARD_MEMORY, pressMark, EMPTY_TASK_MEMORY, fold, opened, press, taskMemory, unfold, verdictFor, viewing, wakeChoice, type BoardMemory, type DraftFile, type TaskMemory } from './memory';
export { TaskBoard, BOARD_WIDE_PX, type BoardLayout, type BoardLayoutProps, type LeftStore, type ListLeft, type OneBoardProps, type TaskBoardProps } from './TaskBoard';
export { TaskList, type BoardTab, type BoardUnreadableRead, type DrawnRow, type ListPart, type ListRowsProps, type TaskListProps } from './TaskList';
export { StubCard, TaskCard, NOTE_MAX, type CardHost, type TaskAct, type TaskCardProps } from './TaskCard';
export { TaskMarkdown, type TaskMarkdownProps } from './TaskMarkdown';
export { BOARD_WORDS } from './copy';
export { actWord, notAppliedWhy } from './press-words';
