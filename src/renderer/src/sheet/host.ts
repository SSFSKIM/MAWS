// What a surface gives the sheet's components (the composite's X5; the C3 plan's §G): how to send inbox lines, open a
// link, fetch a body, and, where the surface can, save a pasted image and open a referenced file. The app's host is
// R/tools/sheet's; C4's page and desk-web bring their own. The question sheet's C6.1 (Y2): a body is what a remote host
// hands the viewer, which may say it is too large to send to this device; a local host's bodies satisfy it as they are.
// The question sheet's C9 (its MAWS plan's E6, §I4): a surface that serves a sealed frame's document at an address of its
// own gives `frame`, and the card runs an option's HTML preview there through B7's frame part, whose opening of a pressed
// web link is the host's `openLink`; one that gives none draws such a preview as its text under "Not run here.".
import type { SealedFrameLoad } from '@shared/sealed-frame/host';
import type { SheetBodyRequest, SheetImageType, SheetLine, SheetPutResult } from '@shared/sheet/model';
import type { RemoteSheetBody } from '@shared/sheet/view';

export interface SheetHost {
  by: 'maws' | 'page' | 'desk';
  newKey(): string; // one per act, of [A-Za-z0-9._:-], 8 to 128
  send(session: string, lines: SheetLine[]): Promise<SheetPutResult>;
  openLink(url: string): void; // an http or https link of agent-written Markdown; no other link reaches a host but through `openPath`
  body(session: string, of: SheetBodyRequest): Promise<RemoteSheetBody>;
  // absent: pasting is not offered (the phone). The host downscales.
  saveImage?: (session: string, image: { mediaType: SheetImageType; bytes: Uint8Array }) => Promise<{ ok: true; path: string } | { ok: false; why: string }>;
  openFile?: (abs: string, line: number | null) => void; // a reference's file as it is now; absent: no such control
  // MAWS issue 1073: a surface that opens a file as a transcript's path link does (the app) gives `openPath`, handed a path link's
  // path and line as the transcript's link reads them (an image's source, its path alone), for the session the sheet is
  // of; `main`, a Command-click's; `agent`, the subagent that asked, whose text the link stands in. One that gives none (C4's
  // page, desk-web) draws a path link naming no reference refused, its title saying it opens in the app.
  // `conversation`, with `agent`: the sheet's key, the engine session the subagent asked in.
  openPath?: (path: string, line: number | undefined, options: { main: boolean; agent?: string; conversation?: string }) => void;
  // MAWS issue 1073: whether the window holds the sheet's session, against whose folder a relative path resolves; false: a
  // relative path link is drawn refused, its title saying so, and an absolute one still opens. Absent: held.
  sessionHeld?: boolean;
  // C9: an address that serves a frame's document as it is handed, under the sealed frame's policy, with its release; one a
  // call, none kept. Absent: this surface runs no HTML preview.
  frame?(document: string): Promise<SealedFrameLoad>;
}
