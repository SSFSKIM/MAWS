// What a surface gives the sheet's components (the composite's X5; the C3 plan's §G): how to send inbox lines, open a
// link, fetch a body, and, where the surface can, save a pasted image and open a referenced file. The app's host is
// R/tools/sheet's; C4's page and desk-web bring their own. The question sheet's C6.1 (Y2): a body is what a remote host
// hands the viewer, which may say it is too large to send to this device; a local host's bodies satisfy it as they are.
// The question sheet's C9 (its MAWS plan's E6, §I4): a surface that serves a sealed frame's document at an address of its
// own gives `frame`, and the card runs an option's HTML preview there through B7's frame part, whose opening of a pressed
// web link is the host's `openLink`; one that gives none draws such a preview as its text under "Not run here.".
// Track V (E6, E8, §I4): a surface that reads a question's files gives `file`, an object URL of its own making for one
// of them, which the card hands B7's file part; one that gives none draws a placed picture as the chip it is today and a
// video as its name, and asks for no body but a reference opened.
import type { AttachedFileLoad } from '@shared/attached-files/host';
import type { AttachedKind } from '@shared/attached-files/kinds';
import type { SealedFrameLoad } from '@shared/sealed-frame/host';
import type { SheetClosedLine, SheetClosedQuestion } from '@shared/sheet/closed';
import type { SheetBodyRequest, SheetImageType, SheetLine, SheetPutResult, SheetSummary } from '@shared/sheet/model';
import type { SheetShown } from '@shared/sheet/store-host';
import type { PartCopy, PressHost, Pressed, StoreMachine } from '@shared/store-host/host';
import type { RemoteSheetBody } from '@shared/sheet/view';

/** The door's answer to a Send. `press` (H8): the press at the hub that carries the lines, where the host sent them there.
 *  `unsure` (H8), beside a `failed`: the machine may have taken the lines, and its answer is what did not come. */
export type SheetSendResult = SheetPutResult & { press?: string; unsure?: true };

/** A scaled paste held only with an unsent draft, until a Send chooses which road carries it. */
export type DraftPicture = { mediaType: SheetImageType; data: string };

export interface SheetHost {
  elsewhereName?: string; // where to look for earlier questions and play a recording
  by: 'maws' | 'page' | 'desk';
  newKey(): string; // one per act, of [A-Za-z0-9._:-], 8 to 128
  send(session: string, lines: SheetLine[]): Promise<SheetSendResult>;
  openLink(url: string, options?: { external?: boolean }): void; // `external`: ⌘ was held, so it leaves the app. An http or https link of agent-written Markdown; no other link reaches a host but through `openPath`
  body(session: string, of: SheetBodyRequest): Promise<RemoteSheetBody>;
  // absent: pasting is not offered (the phone). The host downscales.
  saveImage?: (session: string, image: { mediaType: SheetImageType; bytes: Uint8Array }) => Promise<{ ok: true; path: string; picture?: DraftPicture } | { ok: false; why: string }>;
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
  // The hosted store's H7 (S19): whether the sheet's Markdown draws a closed `mermaid` fence as a diagram. `{ diagrams:
  // false }`: as code, the diagram's module never requested (a page on Fleet Web's origin). Absent: diagrams draw
  readonly markdown?: { diagrams: boolean };
  // C9: an address that serves a frame's document as it is handed, under the sealed frame's policy, with its release; one a
  // call, none kept. Absent: this surface runs no HTML preview.
  frame?(document: string): Promise<SealedFrameLoad>;
  // C9, Track V: one of the session's question's files, a picture or a video by its hash, as an object URL typed `kind`
  // with its release; made only of bytes whose first bytes are `kind`'s and within its bound, else `gone`. A read
  // `signal` ends, or whose bytes end short, is `failed` and asks for nothing more. Absent: this surface reads no file.
  file?(session: string, file: { sha256: string; kind: AttachedKind }, signal: AbortSignal): Promise<AttachedFileLoad>;
  // C11: the session's previous questions, had by a surface of the machine that holds the record, and by the hosted page
  // for as long as the hub keeps them. Absent: the sheet draws no line for them (another machine's sheet, the phone)
  history?: SheetHistory;
}

/** A closed question as a surface has it. `cut`: its start alone, the whole being too large for where this surface reads, and on its machine (`SheetHistory.mac`). */
export type KeptClosed = SheetClosedQuestion & { cut?: true };

/** C11 (the composite's §8, "Previous questions"): a record's closed questions, each read when it is asked for. */
export interface SheetHistory {
  list(session: string): Promise<SheetClosedLine[] | null>; // the one closed last first; null: not read now
  question(session: string, id: string): Promise<KeptClosed | null>; // as it stood when it closed; null: not read now
  body(session: string, id: string, ref: string): Promise<RemoteSheetBody>; // a text or an image that question captured, by its hash
  mac?: string; // the machine that has the whole of a question the hub had no room for
  // the same picture as `SheetHost.file` answers one, where the surface reads files; a recording is never asked for
  file?(session: string, id: string, file: { sha256: string; kind: AttachedKind }, signal: AbortSignal): Promise<AttachedFileLoad>;
}

// The hosted store's H7 (Z7, S1, S16; docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md, "The sheet"): a
// surface that draws a machine's sheets from a store's copy has no door that answers a put; the hub records a press, and
// each line's verdict comes with the copy. So its host is this one, the door's without `send`, and the components tell
// the two by `'press' in host`. What each member holds to on a store's host is that document's table under "The sheet".
export interface StoreSheetHost extends Omit<SheetHost, 'send'>, PressHost {
  /** One Send: one press of these lines, which the door appends together. `session` is the record's storage session;
   *  `shown` is what the sheet drew, and every bound the press signs is read from it (S16). It resolves for every
   *  outcome of a Send that left the page: a Send whose arrival is not known is `unknown` with its key, which only
   *  `again` sends again (Z2). A rejection says nothing left the page; the sheet keeps the drafts and offers no retry.
   *  `tried` (H8): the lines were first tried over the machine's link. */
  press(session: string, lines: SheetLine[], shown: SheetShown, tried?: boolean): Promise<Pressed>;
}

/** One machine's sheets in an overview of several. `stubs`: records too large to send, by storage session. */
export interface SheetPart {
  machine: StoreMachine;
  sessions: readonly SheetSummary[];
  stubs: readonly { session: string; title: string }[];
  copy: PartCopy | null;
}
