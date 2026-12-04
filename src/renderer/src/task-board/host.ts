// What a surface gives the board's components (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §13): a
// key for each press, the door for one line, whether a task has been read on the connection a line would go out on
// (P21), whether MAWS on this machine wakes a MAWS-run session (P12), whether the door takes a reopen (the Task Board's
// B6, §28, W19), and how to open a web link. The page's host is
// apps/sheet-page/src/board/host.ts; the app's (B3) and the phone's (B4) bring their own.
//
// The Task Board's B7 (§35, Y18): a surface that reads a task's files over its own authenticated path gives `file`, the
// attached-file component's host (@shared/attached-files/host); one that gives none draws each file by its name (K34).
// And (§36, Y24, Y27): a surface that serves a frame's document at an address of its own gives `frame` and `open`, the
// sealed frame component's host (@shared/sealed-frame/host); one that gives none draws each block as its source (K37).
import type { AttachedFileHost } from '@shared/attached-files/host';
import type { SealedFrameHost } from '@shared/sealed-frame/host';
import type { BoardActLine, BoardActResult } from '@shared/task-board/model';

export interface TaskBoardHost extends Partial<AttachedFileHost>, Partial<SealedFrameHost> {
  newKey(): string; // a UUID in lower case; from crypto.getRandomValues where the surface has no randomUUID (T21)
  act(line: BoardActLine): Promise<BoardActResult>; // one press, one line
  current(task: string): boolean; // P21: the surface has read this task on the connection it would send on; a card whose task is not current offers no act
  readonly wakesMawsSessions: boolean; // P12: MAWS on this machine starts a MAWS-run session an act asked to wake; read when a card is drawn and at a press
  // B6's W19: a board read carrying the set's version 6 or more was started and applied in the present generation of the
  // connection a line would go out on; read when a card is drawn and at a press. A new reopen line goes out only while it
  // is true, and is not held to `current`: a closed card shows no choice the asker's state could move, and the door's
  // revision check guards it
  readonly takesReopen: boolean;
  openLink(url: string): void; // an http or https link; no other link reaches a host
}
