// What a surface gives the sealed frame component (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-
// files-html.md §36, Y24, Y27): an address of its own making for one frame's document, which the component frames and
// releases, and the opening of a web address a press in the frame asked for, once the component has checked it. On the
// local page the address is a ticket of the frame host (`POST /api/frames`); in the app, a sealed token of main's file
// frames (`layout.sealedFrame`). Neutral: the board's host supplies it (src/renderer/src/task-board/host.ts) and the
// question sheet's can too; it names nothing of either.

/** A frame's document at an address: `release` lets the address go (a token released, a ticket forgotten). */
export type SealedFrameLoad = { ok: true; url: string; release(): void } | { ok: false };

export interface SealedFrameHost {
  /** An address that serves `document` as it is handed, under the sealed frame's policy; `ok: false` where none can be had now. */
  frame(document: string): Promise<SealedFrameLoad>;
  /** Opens an `http:` or `https:` address the component has checked (Y27): a new tab with no opener, or the system's browser. */
  open(href: string): void;
}
