// What a surface gives the board's components (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §13): a
// key for each press, the door for one line, whether a task has been read on the connection a line would go out on
// (P21), whether MAWS on this machine wakes a MAWS-run session (P12), and how to open a web link. The page's host is
// apps/sheet-page/src/board/host.ts; the app's (B3) and the phone's (B4) bring their own.
import type { BoardActLine, BoardActResult } from '@shared/task-board/model';

export interface TaskBoardHost {
  newKey(): string; // a UUID in lower case; from crypto.getRandomValues where the surface has no randomUUID (T21)
  act(line: BoardActLine): Promise<BoardActResult>; // one press, one line
  current(task: string): boolean; // P21: the surface has read this task on the connection it would send on; a card whose task is not current offers no act
  readonly wakesMawsSessions: boolean; // P12: MAWS on this machine starts a MAWS-run session an act asked to wake; read when a card is drawn and at a press
  openLink(url: string): void; // an http or https link; no other link reaches a host
}
