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
// And (§37, Y23, Y32, Y35): a surface that stages a file over its own path gives `stage`, and says in `takesFiles` whether
// the connection a line would go out on takes files. A card offers attaching only where both hold; a staging is asked of
// none that does not take files, and a line with files, new or sent before, goes out only while it does: one held so
// stays as it was under its key.
//
// The Task Board's B9 (§52, N22): a surface that reads a task's linked copies over its own authenticated path gives
// `linked`, and `save` where it can save a copy as a download (@shared/attached-files/host's LinkedCopyHost); one that
// gives no `linked` opens a copy of text or of another kind with K63's sentence, a picture's and a video's still through
// `file`.
import type { AttachedFileHost, AttachedStageHost, LinkedCopyHost } from '@shared/attached-files/host';
import type { SealedFrameHost } from '@shared/sealed-frame/host';
import type { PressHost, Pressed } from '@shared/store-host/host';
import type { BoardActLine, BoardActResult } from '@shared/task-board/model';

export interface TaskBoardHost extends Partial<AttachedFileHost>, Partial<SealedFrameHost>, Partial<AttachedStageHost>, Partial<LinkedCopyHost> {
  newKey(): string; // a UUID in lower case; from crypto.getRandomValues where the surface has no randomUUID (T21)
  act(line: BoardActLine): Promise<BoardActResult>; // one press, one line
  current(task: string): boolean; // P21: the surface has read this task on the connection it would send on; a card whose task is not current offers no act
  readonly wakesMawsSessions: boolean; // P12: MAWS on this machine starts a MAWS-run session an act asked to wake; read when a card is drawn and at a press
  // B6's W19: a board read carrying the set's version 6 or more was started and applied in the present generation of the
  // connection a line would go out on; read when a card is drawn and at a press. A new reopen line goes out only while it
  // is true, and is not held to `current`: a closed card shows no choice the asker's state could move, and the door's
  // revision check guards it
  readonly takesReopen: boolean;
  // B7's Y23: a board read carrying the set's version 7 or more and the service's word that it takes files was started and
  // applied in the present generation of the connection a line would go out on; read when a card is drawn, at a choice
  // of a file and at a press, as `takesReopen` is
  readonly takesFiles: boolean;
  readonly filesClosed?: string; // when this surface would offer Attach but the other machine cannot take it
  // B8's L16: a board read carrying the set's version 8 or more and the service's word that it judges and sends deferrals
  // was started and applied in the present generation of the connection a line would go out on; read when a card is
  // drawn and at a press, as `takesReopen` is. A new `defer` or `undefer` line, or one sent before, goes out only while
  // it is true, and a new one is held to `current` too (L20). Absent: false, a host that offers no deferral
  readonly takesDefer?: boolean;
  // B8's L36, L39: a board read carrying the set's version 9 or more and the service's word that it sends dismissals was
  // started and applied in the present generation of the connection a line would go out on; read as `takesDefer` is. A
  // new `dismiss` line, or one sent before, goes out only while it is true, and a new one is held to `current` too.
  // Absent: false, a host that offers no dismissal
  readonly takesDismiss?: boolean;
  openLink(url: string): void; // an http or https link; no other link reaches a host but through `openPath`
  // B7c (MAWS issue 1055): a surface that opens a file on its machine as a transcript's path link does (the app) gives
  // `openPath`, handed a card's path link's path and line as the transcript's chip reads them (an image's source, its
  // path alone), and the engine session that wrote the words the link stands in, as the task records it (the body's
  // asker, a comment's author), for a relative path to resolve against its working folder; one that gives none draws a
  // path link refused, its title saying it opens in the app. A link naming one of the task's files needs neither: it
  // opens through `file`. `options.main`: a Command-click's, the main area rather than beside the chat, as the chip's.
  openPath?(path: string, line: number | undefined, session: string, options?: { main?: boolean }): void;
  // H8: why a path link opens nothing here for now, its title in the place of the words for a surface with no `openPath`
  readonly pathClosed?: string;
  // B7c: whether the engine session that wrote a card's words is one this machine holds, which a relative path resolves
  // against; where it is not, a relative path link is drawn refused, its title saying so, and an absolute one still opens
  // (`openPath`). Absent: every path link opens as `openPath` says.
  writerHere?(session: string): boolean;
  // The hosted store's H7 (S19): whether the Markdown the board draws (a task's body, its comments, a withdrawal's and a
  // closing's note) draws a closed `mermaid` fence as a diagram. `{ diagrams: false }`: as code, the diagram's module never
  // requested (a page on Fleet Web's origin). Absent: diagrams draw. A sealed block is a frame's, untouched by it
  readonly markdown?: { diagrams: boolean };
}

// The hosted store's H7 (Z7, S1; docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md): a surface that draws
// a machine's board from a store's copy has no door that answers a line with its verdict; the hub records a press, and
// its answer comes with the copy. So its host is this one, the door's without `act`, and the components tell the two by
// `'press' in host`. What each member holds to on a store's host is that document's table under "The board".
export interface StoreBoardHost extends Omit<TaskBoardHost, 'act'>, PressHost {
  /** One press of one line. It settles once the hub answered or the arrival is not known, and never rejects. */
  press(line: BoardActLine): Promise<Pressed>;
}
