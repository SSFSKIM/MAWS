// What every row component of one mounted transcript shares (C6 execution document, Public surface): the store key,
// the callbacks C5, C7 and C8 supply (TranscriptActions; any the caller omits is a no-op), the rewind interface, the
// request-card renderer, and view-only disclosure state (bubbles, pasted blocks, thinking) that must survive a row
// scrolling out of the virtualised list and back.
import { createContext, useCallback, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { TurnState } from '../model/reduce'; // RW10 G7
import type { FateStep } from '@shared/sessions/fate'; // RW10 G7
import type { RecordedRef } from '../model/sminos';
import type { AppSessionId, MessageUuid, SessionId } from '@shared/graph/ids';
import type { SheetSessionKnown } from '../../stores/sheet'; // the question sheet's C6.2
import type { ArtifactLocation } from '@shared/artifacts/link'; // P4-B4
import type { MachineRef } from '@shared/machine/ref';
import type { ArtifactOpenAt } from '../../artifacts/open-at';
import { isFarKey, savedCopyOf } from '../model/keys'; // RW5
import type { AskRowData, Cell, CellId, Row, RowId, Spill, SubagentRef, TurnId } from '../model/rows';
import { editCrossing, type AnswerAction } from '../model/answer-actions'; // UX wave U3b
import type { AgentId, TaskId, ToolUseId } from '@shared/graph/ids'; // UX wave U3
import type { BlockedCall } from '../model/blocked'; // UX wave U1c
import { WorkMotion } from './motion';

export interface TranscriptActions {
  openSubagent(ref: SubagentRef): void; // C8: Subagents tool with that agent selected
  openFullLog(cell: Cell, appSessionId?: AppSessionId | null): void; // C8: destination of "Open full log"
  // A keyboard activation or a popover can belong to a different session from the focused pane.
  reviewChanges(turnId: TurnId, path?: string, appSessionId?: AppSessionId | null): void;
  // UX wave U5b-2 (docs/doperpowers/plans/2026-11-15-ux-wave-U5b-review-source-control.md, R8, decision 28): the chip of a
  // comment that names a commit opens Review on that commit at that file (Review's folder implements it, App.tsx registers
  // it). Optional, with no default: a mount that omits it (the desk) draws such a chip as a label.
  openCommit?(appSessionId: AppSessionId, commit: string, path?: string): void;
  // C5: the layout store action openTab({ kind: 'file', path, line }). P5 O6 M4: `appSessionId` is the session of the row
  // the chip is in, when it is in a mounted transcript, so the file opens on that session's machine. UX wave U6b-1: the
  // file opens beside the chat, and `main` (a path link's ⌘-click) asks for the main area. UX wave U6b-4c (decision 9):
  // `agent`, the subagent whose transcript the click is in, which a child's mount adds to every open (Transcript.tsx), with
  // `conversation`, the engine session the session was in when that mount drew the child's rows (the branch panel); a
  // mount may ignore both.
  openFile(path: string, line?: number, appSessionId?: AppSessionId | null, options?: { main?: boolean; agent?: string; conversation?: SessionId }): void;
  // The picture a message to the person links (markdown/pictures.tsx): its `data:` source, read through the session's own
  // file reads (tools/code/picture-file.ts), or null where the file is none of the session's, is gone, is no picture this
  // window draws, or is too large. Absent on a mount that reads no session's files (the desk), whose messages keep links.
  readPicture?(appSessionId: AppSessionId, path: string): Promise<string | null>;
  // C5: layout.openExternal. P5 O7 M3: `appSessionId` is the session of the row the link is in, when it is in a mounted
  // transcript: a loopback link of another machine's session opens forwarded in the in-app browser (App.tsx's E4d block).
  // UX wave U6b-4b (R3, decision 13): `external`, a ⌘-click, asks for the system browser where the mount would open the
  // link in the app (a loopback link of a session on this Mac: tools/browser/local-link.ts); a mount may ignore it.
  // RW10 P5: `machine`, whose link it is where that isn't the session's to say: history read from another, or of no session.
  openExternal(url: string, appSessionId?: AppSessionId | null, options?: { external?: boolean; machine?: string }): void;
  editAndResubmit(row: Extract<Row, { kind: 'user' }>): void; // C7: prefill the composer; forks history (§4.2)
  editPrompt(row: Extract<Row, { kind: 'user' }>): void; // C7 (W1): a prompt that never reached the model (a hook blocked it) back into the composer, as a new message
  // The row's session names the machine. The default loader reads a local path here, a result reference elsewhere.
  loadSpill(spill: Spill, appSessionId?: AppSessionId | null): Promise<string>;
  // E1 start: the `maws` server's rows (tools/maws/actions.ts, registered from App.tsx's E1 block)
  openAsk(appSessionId: AppSessionId, ask: AskRowData): void; // the Question sheet with this ask, from the capsule's own data (residue 14)
  openDelivered(appSessionId: AppSessionId, path: string): Promise<string | null>; // files.openExternal; what to show inline when it was refused, null when opened
  revealDelivered(appSessionId: AppSessionId, path: string): Promise<string | null>; // files.reveal; the same
  // E1 end
  // The question sheet's C3 M4 (docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md §H): the side column's
  // sheet of the session, at that question (null: at none), shown because the person asked (a row's Open, a line of the
  // "Waiting for you" card, a notice's button, Needs you). The app's opens R/tools/sheet's tool; nothing else does (O-17).
  // A no-op in NO_ACTIONS: a mount with no side column (the desk) draws no Open.
  openSheet(appSessionId: AppSessionId, questionId: string | null, session?: string): void; // board 940: `session`, the record the question is on
  // The Task Board's B3 M3 (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §19, Q12): this machine's board at
  // that task, from a task's line (the "Waiting for you" card, a session's status, the channel, the hover card). The app's
  // is R/main/task-board.ts's. A no-op in NO_ACTIONS: a mount with no board of this machine (the desk) draws no Open.
  openTaskBoard(task: string, machine?: string): void; // H8: `machine`, another Mac's task
  // Tool rows (spec 2026-12-23): going to a session a row names, and a New chat on a machine it names (null where none can
  // be started there now); absent, as in the desk, a name is its words. How a named session stands is no action (known/).
  known?: { open(key: string): void; newSessionOn(machine: string, from: AppSessionId | null): (() => void) | null };
  openSideThread(parentAppSessionId: AppSessionId, childAppSessionId: AppSessionId): void; // E3: the Side pane on that thread (side/actions.ts, registered from App.tsx's E3 block)
  // E7 start: the Reply under a message from another session and the Message on a listing row (tools/agents/actions.ts,
  // registered with C8b's callbacks): one steer asking the session to SendMessage the text, and the walk of that ask
  replyToPeer(appSessionId: AppSessionId, target: PeerAddress, text: string): Promise<void>;
  peerReplies: PeerReplies;
  // E7 end
  // E2 start: the artifact row's Open and a delivered file's name (tools/maws/actions.ts, registered from App.tsx's E2 block).
  // P3-L M6b: the panel's Artifacts tool on the artifact (a delivery's id is the artifact's), at the version `at` asks for
  // P4-B4: at the place `location` names (an artifact link's fragment), its version, when it names one, the version shown
  openArtifact(appSessionId: AppSessionId, artifactId: string, at?: ArtifactOpenAt, location?: ArtifactLocation): void; // P3-L M6b fix wave 2: none, the latest
  // E2 end
  // P3-F wave S (F14): an artifact link's ⌘-click, the artifact in a main tab of its own (library/actions.ts's
  // openArtifactTab, registered from App.tsx's E2 block and installed in its host actions); when omitted, as in the
  // desk, an artifact link is its text
  // P5 O7 M5a: `machine`, the machine the link's source is on (its session's, the Markdown artifact's), so an artifact the
  // page has not listed yet opens there
  openArtifactTab?(artifactId: string, location?: ArtifactLocation, machine?: MachineRef): void; // P4-B4: location, as openArtifact's
  // UX wave U6d: the main tab that already shows this artifact, brought forward at `location`; false, and nothing done, when the strip holds none.
  // An artifact mention's click asks it first (card C5, "Show that tab"; Link.tsx's openArtifactMention); when omitted,
  // the click opens beside the chat as before
  showOpenArtifactTab?(appSessionId: AppSessionId, artifactId: string, location?: ArtifactLocation): boolean;
  // UX wave U10b: undo an agent's delete on the session's machine. Resolves null when the artifact is live again, else the sentence to show.
  // library/actions.ts's undeleteSessionArtifact, registered from App.tsx's E2 block beside openArtifact; when omitted, as
  // in the desk, the delete's row draws no Undo
  undeleteArtifact?(appSessionId: AppSessionId, artifactId: string): Promise<string | null>;
  // E4d start: a page element comment's chip (tools/browser/comment/actions.ts, registered from App.tsx's E4d block)
  openBrowserUrl(appSessionId: AppSessionId, url: string): void; // the in-app browser on the page: the session's, a side thread's parent's
  // E4d end
  // E4c start: a browser action row's Open tab (tools/browser/agent/actions.ts, registered from App.tsx's E4c block)
  openBrowserTab(appSessionId: AppSessionId, tabId: string): void; // the Browser tool on that tab
  // E4c end
  // P2-F L121: a mark under a user row that its mount knows of (the comment card's check on a reply the engine took);
  // none when omitted. `shown` is what the line draws, `name` its words, its accessible name and tooltip where the two
  // differ (the word cut, P443: the check named "Sent to Claude")
  userRowMark?(row: Extract<Row, { kind: 'user' }>): { shown: string; name: string } | null;
  // Why a dropped prompt never ran, when its mount knows (the desk: its turn was undone before the session read it), said
  // in place of Not sent; Not sent when omitted or null
  droppedRowMark?(row: Extract<Row, { kind: 'user' }>): string | null;
  // UX wave U3 (the U3a document, decision 22, Interfaces I): what opens a background task's output for the row's
  // session, or null where this mount cannot open one. Optional, with no default: a mount that omits it draws no
  // "Open output" on a task's notice.
  outputAction?(appSessionId: AppSessionId | null): ((output: TaskOutput) => void) | null;
  /** UX wave U1c: the control under a blocked call's line, for the row's session. Optional, with no default: a mount that omits it draws none. */
  renderBlockedCall?(props: BlockedCallProps): ReactNode;
  // UX wave U3b (the U3b document, decision 14, Interfaces §D): "Fork from here" under an answer. Optional, with no
  // default: a mount that omits it draws no Fork (the desk; another machine's terminal session).
  forkFrom?: {
    /** Why the fork cannot run now for this session, in U9's words; null when it can. A hook. */
    useUnavailable(appSessionId: AppSessionId): string | null;
    /** Forks in place from before `rewindTo` (null: the whole conversation). Opens the fork's tab or says why not; never throws. */
    run(appSessionId: AppSessionId, rewindTo: MessageUuid | null): Promise<void>;
  };
  // UX wave U3b, landing 2 (decision 35, Interfaces §P; ticket 698): Edit above a compaction is drawn only while the
  // session's running process made every boundary its rewind crosses. Optional, with no default: a mount that omits it
  // (the desk, another machine's terminal session) draws no Edit above any compaction.
  /** The launch of the session's engine process while it runs (its status's `launchId`, the process neither `exiting` nor
   *  `exited`); null when it does not run or this window holds no status for it. A hook. */
  useRunningLaunch?(appSessionId: AppSessionId): string | null;
}

// UX wave U1c (the U1c document, Interfaces §D): what the control under a blocked call's line is given: the row's cell (a
// press remembers it: M3's review, finding 1), the name the rule read from the store's row, whether the row is blocked
// again, whether its grant waits, and whether the row's line names the subject whole (`lineNamesWhole`), so the control
// draws the subject itself only when the line does not.
export interface BlockedCallProps { cell: CellId; call: BlockedCall; again: boolean; grant: 'none' | 'waiting'; onLine: boolean }

// UX wave U3: a task notice's output, as "Open output" hands it to the mount: the file the engine named, the task's id
// and the line's words as the view's title.
export interface TaskOutput {
  taskId: TaskId | null;
  toolUseId?: ToolUseId | null;
  conversation?: SessionId;
  outputAgent?: AgentId;
  branch?: string;
  path: string;
  title: string;
}

// E7 start: who a Reply or a Message goes to, and what became of the last one to that address (E7 execution document,
// Design §4): asked (the steer answered), forwarded (the session's SendMessage carries the text), sent, recorded (RW10 G7:
// how far it is known to have come where that is less than sent), or failed with the reason. A source the row subscribes to, so the transcript reads the agent tools' relay store without importing it.
export interface PeerAddress {
  address: string; // SendMessage's `to`
  name: string | null; // the sender's name, when the envelope gave one
  mode: 'reply' | 'message';
}
export interface PeerReply {
  text: string;
  state: { kind: 'asked'; sentAt: string; parentTurnOpenAtSend: boolean } | { kind: 'forwarded' } | { kind: 'sent'; reworded?: true; refs?: RecordedRef[] } | { kind: 'recorded'; step: FateStep; machine: string | null; why: string | null; reworded?: true; refs?: RecordedRef[] } | { kind: 'failed'; message: string; reworded?: true; refs?: RecordedRef[] };
}
export interface PeerReplies {
  subscribe(listener: () => void): () => void;
  get(appSessionId: AppSessionId, address: string): PeerReply | undefined; // the same object until it changes
  dismiss(appSessionId: AppSessionId, address: string): void;
  /** RW10 G7: MAWS started again, the last one is found in the session's conversation: its turns, in order. */
  recall?(appSessionId: AppSessionId, target: PeerAddress, turns: readonly TurnState[]): void;
}
const NO_PEER_REPLIES: PeerReplies = { subscribe: () => () => {}, get: () => undefined, dismiss: () => {} };
// E7 end

export interface RewindInterface {
  canUndo(turnId: TurnId): Promise<{ ok: boolean; reason: string | null; files?: string[] | null }>; // dry run; disables the button with the reason as tooltip
  undo(turnId: TurnId): Promise<void>;
  unavailable?: string | null; // P5 O9 M5: why this session can't roll files back here; the control stays, disabled, with it
}

const noop = () => {};
export const NO_ACTIONS: TranscriptActions = {
  openSubagent: noop, openFullLog: noop, reviewChanges: noop, openFile: noop, openExternal: noop, editAndResubmit: noop, editPrompt: noop,
  loadSpill: () => Promise.reject(new Error('loadSpill: no adapter supplied')),
  openAsk: noop, openDelivered: () => Promise.resolve(null), revealDelivered: () => Promise.resolve(null), // E1
  openSideThread: noop, // E3
  openSheet: noop, // the question sheet's C3 M4
  openTaskBoard: noop, // the Task Board's B3 M3
  replyToPeer: () => Promise.resolve(), peerReplies: NO_PEER_REPLIES, // E7
  openArtifact: noop, // E2; P3-L M6b
  // E4d start
  openBrowserUrl: noop,
  // E4d end
  // E4c start
  openBrowserTab: noop,
  // E4c end
};
// The actions a row reads outside any Transcript (a standalone Markdown surface, the row tests): the host's defaults.
// MAWS's (`DEFAULT_ACTIONS`: fs.readSpill and layout.openExternal over IPC) live in ./default-actions.ts, which installs
// them here when it loads, so this module and everything that reads it — the rows, Markdown, the to-human presenter —
// import without MAWS's IPC client (the desk's web app imports them; docs/doperpowers/specs/2026-10-15-desk-design.md).
let hostActions: TranscriptActions = NO_ACTIONS;
export function setHostActions(actions: TranscriptActions): void {
  hostActions = actions;
}

// UX wave U6b-4b (docs/doperpowers/plans/2026-11-18-ux-wave-U6b-4b-links.md, decision 17): whether the Markdown pipeline
// turns a `file:` link with an empty host into a path link (sanitize.ts, `remarkTranscriptSources`). Off until one of the
// window's two entries (App.tsx, harness/main.tsx) turns it on as it loads; the desk's web app, which mounts this
// Markdown with no file action, never does, so a `file:` link there stays its text. Here and not in default-actions.ts,
// which the desk loads too; a light module, so the Markdown chunk is not imported to set a flag.
let fileLinks = false;
/** Whether a `file:` link is turned into a path link. Off until one of the window's entries turns it on; the desk's web app never does. */
export function turnFileLinks(on: boolean): void {
  fileLinks = on;
}
export function fileLinksTurned(): boolean {
  return fileLinks;
}

// Open/closed flags by id, kept per mounted transcript rather than in a row's own state; and the values a part keeps
// past its own mount (a folded or virtualised composer's draft), by id. UX wave U3b, landing 2 (M9; Interfaces §K):
// `open` and `close` set a flag outright, for find, which opens what holds a match and closes it again.
export class Disclosures {
  private opened = new Set<string>();
  private values = new Map<string, unknown>();
  private keepers = new Map<string, Map<object, () => void>>();
  private listeners = new Set<() => void>();
  isOpen = (id: string) => this.opened.has(id);
  has = (id: string) => this.values.has(id);
  kept = <T,>(id: string) => this.values.get(id) as T;
  // `by`, the mount that kept it, is not told: it holds the value already
  keep = (id: string, value: unknown, by?: object) => {
    this.values.set(id, value);
    for (const [mount, listener] of this.keepers.get(id) ?? []) if (mount !== by) listener();
  };
  // a mount told when another one (an earlier mount whose work outlived it) keeps a value under the id
  subscribeKept = (id: string, mount: object, listener: () => void) => {
    const mounts = this.keepers.get(id) ?? new Map<object, () => void>();
    this.keepers.set(id, mounts.set(mount, listener));
    return () => {
      mounts.delete(mount);
      if (mounts.size === 0 && this.keepers.get(id) === mounts) this.keepers.delete(id);
    };
  };
  toggle = (id: string) => {
    if (!this.opened.delete(id)) this.opened.add(id);
    for (const listener of this.listeners) listener();
  };
  open = (id: string) => {
    if (!this.opened.has(id)) this.toggle(id);
  };
  close = (id: string) => {
    if (this.opened.has(id)) this.toggle(id);
  };
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
}

// UX wave U3b (Interfaces §C): which answers of the drawn list carry the action row, as the mount placed them once per
// change of its list. A row reads its own entry, the same object until that entry's value changes, so a change of the
// list re-renders only the rows whose entry changed.
export interface AnswerActionsSource {
  subscribe(listener: () => void): () => void;
  get(id: RowId): AnswerAction | undefined;
}
export class AnswerActionsStore implements AnswerActionsSource {
  private entries = new Map<RowId, AnswerAction>();
  private listeners = new Set<() => void>();
  get = (id: RowId) => this.entries.get(id);
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  publish(next: ReadonlyMap<RowId, AnswerAction>): void {
    let changed = next.size !== this.entries.size;
    const kept = new Map<RowId, AnswerAction>();
    for (const [id, entry] of next) {
      const before = this.entries.get(id);
      const same = before !== undefined && before.turnId === entry.turnId && before.rewindTo === entry.rewindTo && before.fork === entry.fork;
      kept.set(id, same ? before : entry);
      if (!same) changed = true;
    }
    this.entries = kept;
    if (changed) for (const listener of this.listeners) listener();
  }
}

// UX wave U3b, landing 2 (decision 35, Interfaces §P): whether Edit may be drawn on a message above a compaction. The mount
// publishes, once per change of its list, the launches that made the boundaries each such message's rewind crosses, and
// its running launch as it changes; a message's entry is whether that launch made every one. A message with no entry is
// below every compaction. A row reads its own entry, so a change of either re-renders only the rows whose entry changed.
export interface EditAboveSource {
  subscribe(listener: () => void): () => void;
  get(id: RowId): boolean | undefined;
}
export class EditAboveStore implements EditAboveSource {
  private crossed: ReadonlyMap<RowId, readonly (string | null)[]> = new Map();
  private running: string | null = null;
  private entries = new Map<RowId, boolean>();
  private listeners = new Set<() => void>();
  get = (id: RowId) => this.entries.get(id);
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  publish(crossed: ReadonlyMap<RowId, readonly (string | null)[]>): void {
    this.crossed = crossed;
    this.settle();
  }
  setRunningLaunch(launch: string | null): void {
    if (launch === this.running) return;
    this.running = launch;
    this.settle();
  }
  private settle(): void {
    const next = new Map<RowId, boolean>();
    let changed = false;
    for (const [id, launches] of this.crossed) {
      const edit = editCrossing(launches, this.running);
      next.set(id, edit);
      if (this.entries.get(id) !== edit) changed = true;
    }
    if (next.size !== this.entries.size) changed = true;
    this.entries = next;
    if (changed) for (const listener of this.listeners) listener();
  }
}

// UX wave U3b, landing 2 (M10; decisions 31 and 34): what a mounted row asks to have its find marks registered, once the
// mount's find chunk has loaded; before that, and in a transcript that is never searched, nothing. The chunk's mount sets
// `attach`, and a row's frame calls it with its element while it stays mounted.
export class FindMarks {
  private current: ((row: RowId, element: Element) => () => void) | null = null;
  private listeners = new Set<() => void>();
  attach = () => this.current;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  set(attach: ((row: RowId, element: Element) => () => void) | null): void {
    if (attach === this.current) return;
    this.current = attach;
    for (const listener of this.listeners) listener();
  }
}

export interface TranscriptContextValue {
  storeKey: string;
  variant: 'session' | 'child';
  actions: TranscriptActions;
  rewind: RewindInterface | null;
  renderRequest: ((slot: Extract<Row, { kind: 'request_slot' }>) => ReactNode) | null;
  disclosures: Disclosures;
  idPrefix: string; // unique per mounted transcript: row element ids are `<idPrefix>-<rowId>`
  sessionDirectory?: string | null; // additive: where the session runs (its record's), for a shell call that names no cwd
  sessionCwd?: string | null; // additive (UX wave U8c-2, §K): the agent's folder while the session is in its launch folder
  motion?: WorkMotion; // additive (W8): the work area's fold as motion, one per mounted transcript
  // additive (P2-E1): 'local' draws the owner channel through MAWS's own presenter whatever the engine surface's
  // attachment (the comment card's thread, until P2-C's module takes the option over); absent, as before
  presentation?: 'local';
  // additive (board 525): who wrote a prompt, as the reader names them; null, or absent, where it is the reader's own
  // ("Your message"): a session another member owns names its owners
  promptAuthor?: (row: { id: string; messageUuid: string | null }) => string | null;
  // additive (Peers M3, docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §7): a mount that withholds the rows'
  // acts that change the session (a bubble's Edit, a message's Reply, a listing's Message): 'answers' leaves only a
  // waiting request's answer, 'none' leaves none; absent, every act is drawn as before
  acts?: 'answers' | 'none';
  landed?: { row: RowId; words: string | null } | null; // RW10 P2: the row of the place last gone to, while it is in reach
  answerActions?: AnswerActionsSource; // additive (UX wave U3b): absent outside a mounted transcript, which places none
  editAbove?: EditAboveSource; // additive (UX wave U3b, landing 2): absent outside a mounted transcript, whose rows keep today's Edit
  findMarks?: FindMarks; // additive (UX wave U3b, landing 2, M10): absent outside a mounted transcript, whose rows are never marked
  // additive (UX wave U3b, landing 2): set only on find's off-screen drawing of a row (view/find/words.ts), whose words
  // are all it is for. Its markdown draws code unhighlighted and a mermaid fence as code, and starts neither the
  // highlighter nor mermaid's import: neither changes the words find reads (decision 27), and both cost a task find
  // cannot split (decision 29)
  offscreen?: true;
  // additive (board ticket 789): keep a row where it is on screen for the given time while rows above it open or close;
  // the mounted list's, absent outside one
  keepInPlace?: (rowId: RowId, ms: number) => void;
  // additive (the question sheet's C6.2, Z13): what a sheet row hands the sheet store's selector beside its session, so a
  // session of another machine finds its sheet with no summary: whether it is a terminal session, and the engine session
  // its record names. Filled by the app's panes; absent elsewhere (the desk, a row test), where a row finds its sheet by
  // its summary alone
  sheetSession?: SheetSessionKnown;
}

const TranscriptContext = createContext<TranscriptContextValue>({
  storeKey: '', variant: 'session', get actions() { return hostActions; }, rewind: null, renderRequest: null, disclosures: new Disclosures(), idPrefix: 'transcript',
});

export const TranscriptProvider = TranscriptContext.Provider;
export const useTranscriptContext = () => useContext(TranscriptContext);
export const useActions = () => useContext(TranscriptContext).actions;
/** RW10 P5: an action as the mount gives it; null where it gives none, and what would call it is then words, or not there, and nothing to press. */
export function useGiven<K extends keyof TranscriptActions>(name: K): NonNullable<TranscriptActions[K]> | null {
  const action = useActions()[name];
  return action === undefined || action === NO_ACTIONS[name] ? null : (action as NonNullable<TranscriptActions[K]>);
}
export const rowElementId = (idPrefix: string, rowId: string) => `${idPrefix}-${rowId}`;
// E1: the app session a row belongs to: the store key is the session's id, or `<appSessionId>:<agentId>` for a child's
// transcript (ipcSource), whose rows act on the parent session; null outside a mounted transcript.
export const useRowSession = (): AppSessionId | null => sessionOfStoreKey(useContext(TranscriptContext).storeKey);
const NO_SOURCE = () => () => {};
/** UX wave U3b, landing 2 (decision 35): the row's entry of its mount's Edit rule above a compaction; undefined below every
 *  compaction and outside a mounted transcript. */
export function useEditAbove(id: RowId): boolean | undefined {
  const source = useContext(TranscriptContext).editAbove;
  return useSyncExternalStore(source?.subscribe ?? NO_SOURCE, () => source?.get(id));
}
/** The session of a transcript's store key (`<appSessionId>` or `<appSessionId>:<agentId>`); null for none, as of a saved copy's or a far window's. */
export const sessionOfStoreKey = (storeKey: string): AppSessionId | null =>
  storeKey === '' || savedCopyOf(storeKey) !== null || isFarKey(storeKey) ? null : ((storeKey.includes(':') ? storeKey.slice(0, storeKey.indexOf(':')) : storeKey) as AppSessionId);
// The list's scroll container: the one mounted element a divider's aria-controls can name (its rows are virtual).
export const listElementId = (idPrefix: string) => `${idPrefix}-list`;

const NO_MOTION = new WorkMotion(); // a row rendered outside a Transcript (the row tests)
export const useWorkMotion = () => useContext(TranscriptContext).motion ?? NO_MOTION;

// One disclosure of this transcript: [open, toggle].
export function useDisclosure(id: string): [boolean, () => void] {
  const { disclosures } = useContext(TranscriptContext);
  const open = useSyncExternalStore(disclosures.subscribe, () => disclosures.isOpen(id));
  return [open, () => disclosures.toggle(id)];
}

// A part's state that outlives its mount within this transcript: read from what was kept under the id when it mounts
// again, else from `initial`; every set is kept, a set arriving after the part unmounted included, and reaches the
// mount shown now (fix wave, scalpel-2#1: a send that answers after the fold remounted its box clears the new box).
export function useKeptState<T>(id: string, initial: () => T): [T, (next: T) => void] {
  const { disclosures } = useContext(TranscriptContext);
  const [value, setValue] = useState<T>(() => (disclosures.has(id) ? disclosures.kept<T>(id) : initial()));
  const [mount] = useState(() => ({}));
  useEffect(() => {
    const take = () => {
      if (disclosures.has(id)) setValue(() => disclosures.kept<T>(id));
    };
    take(); // a value kept between this mount's first render and now
    return disclosures.subscribeKept(id, mount, take);
  }, [disclosures, id, mount]);
  const set = useCallback(
    (next: T) => {
      disclosures.keep(id, next, mount);
      setValue(next);
    },
    [disclosures, id, mount],
  );
  return [value, set];
}

// A fresh Disclosures per mounted transcript.
export const useDisclosures = () => useState(() => new Disclosures())[0];

// A standalone Markdown surface supplies its own session-bound file action without inventing a transcript store.
export function TranscriptActionsProvider({ actions, children }: { actions: Partial<TranscriptActions>; children: ReactNode }) {
  const context = useTranscriptContext();
  return <TranscriptProvider value={{ ...context, actions: { ...context.actions, ...actions } }}>{children}</TranscriptProvider>;
}

// A standalone Markdown surface that reaches none of the host's actions (the question sheet's, the Task Board's): its
// actions are NO_ACTIONS and what it gives, never the ambient context's, so an action the host adds later does not reach
// it; the rest of the context is kept.
export function OwnTranscriptActionsProvider({ actions, children }: { actions?: Partial<TranscriptActions>; children: ReactNode }) {
  const context = useTranscriptContext();
  return <TranscriptProvider value={{ ...context, actions: { ...NO_ACTIONS, ...actions } }}>{children}</TranscriptProvider>;
}
