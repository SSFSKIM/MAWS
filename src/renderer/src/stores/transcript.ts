// The transcript store (C6 execution document, Public surface): one TranscriptState per key (`appSessionId`, or
// `appSessionId:agentId` for a child), attached to a TranscriptSource through the hydration protocol
// (source/hydrate.ts), with the reader's expansion state, follow mode and jump requests. Rows are derived once per
// change with `rowsOf`, whose per-turn memo keeps unchanged rows by reference; a streaming block's later deltas change
// no row, and the live row reads its buffer through `liveBuffer`, so a token re-renders one component.
import { create } from 'zustand';
import { beforePlace } from '@shared/graph/event-id';
import type { SessionEvent } from '@shared/graph/events';
import type { AgentId, EventId, MessageUuid, ToolUseId } from '@shared/graph/ids';
import { isMessageTool } from '@shared/owner/message-call'; // RW5
import { turnActivity, type TurnActivity } from '../transcript/model/activity';
import { drawnTurns /* RW5 */, expandedTurnRows, factRows /* RW5 */, lightFrom /* RW5 */, rowsOf, turnRows } from '../transcript/model/derive';
import { relayedMessageOf } from '@shared/owner/relayed';
import { aloneInRun, disclosureKeyOf, renamedRuns, runOfOneId } from '../transcript/model/groups'; // board ticket 852
import { marksOfText } from '../transcript/model/owner-marks';
import { carriedKeys, holdsMessage, keysOfStretch, lostKey, liveMarkedRowIds, mirrorRows, mirrorsView, movingKeysOfStretch, openKeysOf, stretchHolding } from '../owner/view/mirror'; // UX wave U2b
import type { FateLookup } from '../transcript/model/fates'; // RW10 G7
import { applyEvents, createState, replaceEvents /* RW5 */, RECEIPT_APPLIED, withAgents, withFates, withFrom, withReaderState, withUi, type AgentLookup, type AgentWaits, type ReceiptUndo, type SpillLoad, type TranscriptState, type TranscriptUi, type TurnState } from '../transcript/model/reduce';
import { drawnBy, eventsOf, rowsHolding } from '../transcript/model/said';
import type { CellId, Row, RowId, TurnId } from '../transcript/model/rows';
import { nameOfRow } from '../transcript/model/keys';
import { beginsBefore, rowNamesOf } from '../transcript/model/partly'; // RW10 G13
import { attachSource, type Attachment } from '../transcript/source/hydrate';
import type { TranscriptSource, WholeResult } from '../transcript/source/types';
import { timed } from '@shared/perf/counters'; // perf-under-load M0

export interface JumpRequest {
  rowId: RowId; // the list row to scroll to (the group holding a cell, or the row itself)
  focus: RowId | CellId; // the id to focus: the row, or a cell inside it
  align: 'start' | 'center' | 'end';
  nonce: number;
  // Additive: the jump re-resolved when a staged restart installed its state (the reader asked for it before). The view
  // moves the reader to it only if they have not moved on since.
  reissued?: boolean;
  // UX wave U3b, landing 2 (M7; decision 26, Interfaces §G), additive: `keepFocus`, the view scrolls and marks the jump
  // handled without moving the keyboard (a jump asked with `focus: false`; one re-resolved at a staged restart counts as
  // shown once it has scrolled); `gap`, the pixels kept above a row brought to `start`
  keepFocus?: true;
  gap?: number;
  place?: { words?: string }; // RW10 P2: the reader asked for this message: it is marked, and the words in it where any were named
}

// `jumpTo`'s options: `turnId` names the owning turn when the caller knows it (the search then derives that turn alone);
// UX wave U3b, landing 2 (M7; decision 26, Interfaces §G): `focus: false` leaves the keyboard where it is, `gap` keeps
// pixels above a row brought to `start`.
export interface JumpOptions { align?: JumpRequest['align']; turnId?: TurnId; focus?: false; gap?: number; place?: JumpRequest['place'] }

export interface TranscriptEntry {
  state: TranscriptState;
  rows: Row[];
  // The latest writer owns each promotion: surface cleanup must not erase detached local drawing.
  localAssistantInk?: ReadonlySet<RowId>;
  phase: 'hydrating' | 'live' | 'failed'; // failed: the snapshot rejected; the key is detached and `attach` may be called again
  error: string | null; // why the last attach failed
  following: boolean;
  sendFollowRequest: number; // explicit accepted-send requests; reader movement reports only `following`
  working: boolean; // a turn is open
  clock: { at: number; wall: number } | null; // the latest event time applied, and the wall time it arrived: a working divider ticks from it
  jump: JumpRequest | null;
  // Additive (the long-transcript window's jumps into history): a jump to a message older than what is loaded, on its way
  // or ended without landing; absent when none
  reach?: Reach;
  // Additive (the long-transcript window): the cron calls the key's older history holds, as its source's newest window
  // carried them (`cronHistory`), for the Scheduled section; absent for a source that answers its whole history
  cronHistory?: readonly SessionEvent[];
}

// What a mounted view draws the key's rows as before the mirror runs over them (`mountView`).
export type ComposeView = (entry: TranscriptEntry) => { rows: readonly Row[]; liveMarked: string };

export interface MessageAnchor {
  messageUuid: MessageUuid;
  blockIndex: number;
}

// A jump into history the transcript says something about: the pages back to the message on their way (`progress`,
// the share walked once the host has said how far; null until then), the message in none of the history (`missing`:
// a rewritten transcript, a cleared session, a rewound branch), or a page that did not load (`failed`).
export type Reach = { anchor: ReachTarget; phase: 'loading'; progress: number | null } | { anchor: ReachTarget; phase: 'missing' } | { anchor: ReachTarget; phase: 'failed'; error: string };

// What a jump into history lands on: an assistant text (a mark's anchor), or a cell of the message `messageUuid` (a
// Scheduled row's creating call), its turn named when the caller knows it.
// RW10 P1: or the message by itself, with the block of it where one is known (`landAt`).
export type ReachTarget = MessageAnchor | { messageUuid: MessageUuid; cell: CellId; turnId?: TurnId } | { messageUuid: MessageUuid };

// How `reachMessage` ended. The store has said so on the key (`reach`) for `missing` and `failed`.
export type ReachOutcome = 'landed' | 'missing' | 'failed' | 'stopped';

// How long a message the host places at or after what is loaded may take to arrive (a batch on its way) before the
// jump says it is missing.
export const REACH_ARRIVAL_MS = 2_000;
const WALKED_ARRIVAL_MS = 15_000; // RW10 P9: one a walk has found is in what the source holds, and is on its way for certain

// A receipt's undo state and a spill's load live in the state's `ui` (reduce.ts), so `rowsOf` reports them in the rows.
export { RECEIPT_APPLIED, type ReceiptUndo, type SpillLoad };

export interface TranscriptStore {
  entries: Record<string, TranscriptEntry>;
  // Whether the process producing a key's events is live, as the shell knows it (C5's digest, under its read model's
  // liveness rule); absent when nobody said (the harness, a replay source), where a working turn ticks as before.
  live: Record<string, boolean>;
  setLive(key: string, live: boolean | null): void; // null forgets what was said
  // Resolves when hydrated, or when hydration failed (phase 'failed'). Attachments are counted: the same source attached
  // again (a second surface over one ipcSource, or the view over the source its owner attached) shares the attachment,
  // and each `detach` releases one; the last unsubscribes. A source's reset clears the key and hydrates it again.
  attach(key: string, source: TranscriptSource, options?: { agentId?: AgentId | null }): Promise<void>;
  retry(key: string): Promise<void>; // hydrate a failed key again from its source, keeping its attachments
  detach(key: string): void;
  // UX wave U1c (M3's review, finding 3): keeps the key's attachment, whatever its source, as one more holder, so what
  // follows it lives on when its last view detaches; nothing when no source is attached. The returned function lets go
  // once, and lets go of nothing when another source has replaced that attachment since.
  hold(key: string): () => void;
  // Landing 2 review (board 951, sweep#5): keeps the key's state while it is detached, as one more keeper, so it is not
  // evicted (Review's selected turn, which nothing else would load again). It holds no attachment, so the state stops
  // following its source when the last view detaches. The returned function lets go once; let go, a detached key
  // counts as the most recent detach.
  keep(key: string): () => void;
  drop(key: string): void; // release every attachment and forget the state, and the key's agent lookup
  // perf-under-load M4 (board 951): hears each key whose state the store lets go, a detached key it evicts or one
  // dropped, after the notice that says so; the returned function stops it.
  onForgotten(listener: (key: string) => void): () => void;
  // L197: the agents the host knows beyond the key's loaded turns (MAWS: the session's task graph, transcript/view/
  // agent-lookup.ts; the desk: its tree), naming a message to or from one no loaded turn launched. Kept for the key
  // across its restarts and resets, until set again; undefined clears it. `waits`: its agents at work though their own
  // turn is over, which the rows that started them say.
  setAgents(key: string, agents: AgentLookup | undefined, waits?: AgentWaits): void;
  // RW10 G7: what became of the messages the key's transcript sent, as its session's machine says (view/message-fates.ts);
  // kept for the key as its agent lookup is.
  setFates(key: string, fates: FateLookup | undefined): void;
  rows(key: string): Row[];
  lastAssistantLine(key: string): string | null;
  activity(key: string): TurnActivity[]; // what each turn did whatever the reader disclosed (C8's summary); stable while no turn changes
  jumpTo(key: string, id: RowId | CellId, options?: JumpOptions): void; // expands what holds the row, then the view scrolls and focuses; `turnId` names the owning turn when the caller knows it (the search then derives that turn alone)
  jumpHandled(key: string, nonce: number): void;
  setFollowing(key: string, following: boolean): void; // a list's report, never a command to another mounted list
  requestSendFollow(key: string): void; // an accepted prompt explicitly returns mounted views to the live end
  setAssistantInk(key: string, row: RowId, turn: TurnId, ink: boolean, source?: 'surface' | 'local'): void;
  clearAssistantInk(key: string, source?: 'surface', retain?: (row: RowId) => boolean): void;
  toggleTurn(key: string, turn: TurnId): void;
  toggleGroup(key: string, group: RowId): void;
  toggleCell(key: string, cell: CellId): void;
  expandAll(key: string, options?: { cells?: boolean }): void; // every turn and group (the harness's "expand all old work"), and with `cells` every cell
  setReceipt(key: string, receipt: RowId, patch: Partial<ReceiptUndo>): void; // the receipt row's state, canUndo and canReapply follow
  setSpill(key: string, path: string, patch: Partial<SpillLoad>): void; // the spill's state and content in its cell detail follow
  toggleBoundary(key: string, boundary: RowId): void; // a rewind boundary reveals or hides the branch it hid
  // P2-C start (2026-10-09; the P2-C document, Design §7): the view the reader chose for the tab.
  // UX wave U2b (the execution document, Interfaces §C): the session's owner-channel lane as the mount knows it (a
  // marked commentary then stays in view when its turn folds) and whether the rows the mount hands the transcript from
  // outside the store hold a message, with `noTurnFold` recomputed in the same update; and a stretch of the to-human
  // view opened or closed again
  // M5: whether the mod draws the view in this window (`modDraws`, §E): it joins the flag's first term, and a change of
  // it closes every stretch the mirror held open (fold states are not carried between the mod and the mirror)
  setToHumanView(key: string, view: { lane: boolean; tailMessage: boolean; modDraws?: boolean }): void;
  // UX wave U2b (M5, R6): the reveal of a jump ends, if `id` is still the tab's revealed row: its rows ask their sites again
  clearRevealed(key: string, id: RowId | CellId): void;
  // UX wave U2b (M1's fix wave): a mounted view of the key and the rows it composes from the key's before the mirror
  // runs over them (its placed rows, browser activity and tail), with the live marks it reads, so a jump opens the
  // stretch each mounted view draws its target in; the returned function releases it (the view unmounts)
  mountView(key: string, compose: ComposeView): () => void;
  setView(key: string, view: 'report' | 'transcript'): void;
  toggleStretch(key: string, stretch: string): readonly string[]; // the keys the stretch's other record line can carry
  // board ticket 850: in each mounted view of the key (the key's own rows when none is mounted), every key the stretch
  // `stretch` names answers to (`keys`, its record lines') and the keys of its folding rows alone (`moving`, its head's
  // not among them): the rows its record line's motion moves
  stretchKeys(key: string, stretch: string): { keys: readonly string[]; moving: readonly string[] };
  // UX wave U1b (the U1b document, Interfaces §B): the calls whose row holds a waiting form, as the session's list says
  // them. An equal set changes nothing; else the turns holding a call that entered or left it derive again, every other
  // turn keeping its rows. A key whose state starts over is told again by its transcript.
  setWaitingForms(key: string, calls: ReadonlySet<ToolUseId>): void;
  // M6 (2026-10-10): a jump to the assistant text with this message uuid and block index (a mark's anchor), wherever its
  // turn has it; false when the key has no such text (not attached, not hydrated yet, or another session's)
  jumpToMessage(key: string, anchor: MessageAnchor): boolean;
  // RW10 P4: what the reader opened and folded in one transcript is so in the other, of the turns both hold: one is about
  // to stand in the other's place
  carryChoices(from: string, to: string): void;
  // RW10 P2: a jump to the message a place names, if the key draws it on its current branch: to its block or its call
  // where that is named and drawn, else to the first of it; never to a turn that was taken back, shown or not. `near`:
  // where none of the message is drawn by itself, to the turn it is in
  landAt(key: string, place: { message: MessageUuid; block?: number; words?: string; cell?: CellId; turnId?: TurnId }, options?: { near?: boolean }): boolean;
  // P2-C end
  // The long-transcript window's jumps into history: whether a source is attached to the key (its history is the
  // source's, not one kept from an earlier mount); a jump to the text wherever it is in the history, the pages back to
  // it loaded first when it is older than what is loaded (`reach` says how that goes, and how it ended when it did not
  // land); and the reader giving up on one, or dismissing how it ended.
  // UX wave U5a (Decision Log 52): read in a selector, it is current: attaching a key and its last detach both notify.
  attached(key: string): boolean;
  reachMessage(key: string, target: ReachTarget): Promise<ReachOutcome>;
  stopReach(key: string): void;
  loadOlder(key: string): void; // RW5: the page before what is loaded, asked again from the line that says it did not come
  // RW5: brings the events of a turn, or these, whole where the key holds them light (`model/cut.ts`), for what acts on
  // them: a copy, an edit, a review, a result opened. `whole` at once where all of them are, as for any other source.
  bringWhole(key: string, what: TurnId | readonly EventId[]): Promise<WholeResult>;
  /** RW10 G13: of a turn that is only partly here, the rest of its events, as light as they come. */
  bringTurn(key: string, turn: TurnId): Promise<WholeResult>;
}

const NO_ROWS: Row[] = [];
const NO_CALLS: ReadonlySet<ToolUseId> = new Set(); // UX wave U1b
const NO_ACTIVITY: TurnActivity[] = [];

// perf-under-load M4 (board 951; the spec's Design §6, "Retention is bounded"): how many detached keys keep their events
// and rows. A key's last detach makes it the most recent; past this many, the least recent lets its events and rows go
// and keeps only what the reader chose (`readerChoices`), which its next attach seeds into the key's new entry. T3 Code
// remembers 16 threads; Claude Desktop keeps 50 scroll snapshots.
export const DETACHED_KEPT = 16;

// What an evicted key keeps of its ui: the disclosure ids, the view and the marks, and none of what the reader loaded. A
// spill's text (up to 2 MiB a read) is let go and loads again when asked for.
const readerChoices = (ui: TranscriptUi): TranscriptUi => ({ ...ui, spills: new Map() });

// The buffer of a live text or thinking row: its block identity is the row id after the kind prefix (keys.ts).
export function liveBuffer(entry: TranscriptEntry | undefined, row: Row): string | null {
  if (row.turnId === null || (row.kind !== 'assistant_text' && row.kind !== 'thinking') || !row.live) return null;
  return liveBlockBuffer(entry, row.turnId, row.id.slice(row.id.indexOf(':') + 1));
}

// The buffer of a streaming block by its identity `<apiMessageId>:<blockIndex>` (a thinking cell inside a group is
// `cell:think:<identity>`).
export function liveBlockBuffer(entry: TranscriptEntry | undefined, turnId: TurnId, identity: string): string | null {
  return entry?.state.turns.get(turnId)?.live.get(identity)?.buffer ?? null;
}

/** RW5: the key's rows for what reads a fact of them, those of turns whose content is not here yet among them (`factRows`). */
export const factRowsOf = (entry: TranscriptEntry | undefined): readonly Row[] | undefined => (entry === undefined ? undefined : entry.state.cut === null && entry.state.from === undefined ? entry.rows : factRows(entry.state));

// How long a working turn has run: event time up to the latest event, then wall time since it arrived, so a live
// session and a replay (whose events are old) both tick from what the transcript last heard. With no live process
// (`live` false: a disk-backed session nobody here runs, C5's liveness rule) the events are history and the duration
// stays at the latest event's time: nothing ticks from the wall clock.
export function workingDurationMs(entry: TranscriptEntry | undefined, startedAt: string, now: number, live = true): number {
  const started = Date.parse(startedAt);
  if (!live) return Math.max(0, (entry?.clock?.at ?? started) - started);
  if (!entry?.clock) return Math.max(0, now - started);
  return Math.max(0, entry.clock.at - started + (now - entry.clock.wall));
}

// Whether a key's working turn may tick from the wall clock: unless the shell said its process is not live.
export const ticks = (store: TranscriptStore, key: string) => store.live[key] !== false;

const isExpanded = (state: TranscriptState, id: TurnId) =>
  state.ui.noTurnFold === true /* UX wave U2b: no turn folds while the view is in force */ || state.ui.expandedTurns.has(id) || (state.turns.get(id)?.state === 'open' && !state.ui.collapsedTurns.has(id));

// A copy of the ui for one change. `turns` names the turns whose rows the change touches (their stamps bump, so only
// they re-derive); `'all'` is a whole-transcript change.
function copyUi(ui: TranscriptUi, turns: Iterable<TurnId> | 'all'): TranscriptUi {
  const stamps = new Map(ui.stamps);
  if (turns !== 'all') for (const id of turns) stamps.set(id, (stamps.get(id) ?? 0) + 1);
  return {
    assistantInk: new Set(ui.assistantInk),
    expandedTurns: new Set(ui.expandedTurns), collapsedTurns: new Set(ui.collapsedTurns), expandedGroups: new Set(ui.expandedGroups),
    expandedCells: new Set(ui.expandedCells), revealedBoundaries: new Set(ui.revealedBoundaries), receipts: new Map(ui.receipts), spills: new Map(ui.spills),
    global: turns === 'all' ? ui.global + 1 : ui.global, stamps, version: ui.version + 1,
    ...(ui.ownerLane !== undefined && { ownerLane: ui.ownerLane }), ...(ui.view !== undefined && { view: ui.view }), // P2-C
    openStretches: new Set(ui.openStretches), ...(ui.tailMessage !== undefined && { tailMessage: ui.tailMessage }), ...(ui.noTurnFold !== undefined && { noTurnFold: ui.noTurnFold }), ...(ui.modDraws !== undefined && { modDraws: ui.modDraws }), ...(ui.heldMessage !== undefined && { heldMessage: ui.heldMessage }), // UX wave U2b
    ...(ui.revealed !== undefined && { revealed: ui.revealed }), // UX wave U3
    ...(ui.waitingForms !== undefined && { waitingForms: ui.waitingForms }), // UX wave U1b
  };
}

// UX wave U2b (decision 8, R5): whether the session's stored events hold a message, read over each turn's rows as
// derived (kept per rows array, so an unchanged turn is read once). Under the lane a message of a folded turn stays in
// view (`forHuman`, a message tool's call), so the folded rows hold it too; a streaming block is read by its buffer
// (`liveMarkedRowIds`), not by its row's first delta.
const turnMessages = new WeakMap<Row[], boolean>();
function holdsStoredMessage(state: TranscriptState): boolean {
  const drawn = state.cut === null ? null : new Set(drawnTurns(state)); // RW5
  for (const id of state.order) {
    if (drawn !== null && !drawn.has(id)) {
      if (holdsUndrawnMessage(state.turns.get(id)!)) return true;
      continue;
    }
    const rows = turnRows(state, id);
    if (rows === undefined) continue;
    let holds = turnMessages.get(rows);
    if (holds === undefined) turnMessages.set(rows, (holds = holdsMessage(rows, '')));
    if (holds) return true;
  }
  return state.loose.some((event) => relayedMessageOf(event) !== null); // a subagent's, sent while no turn ran
}

// RW5: the same of a turn whose rows are not drawn, some of its events being light: a message is a call of the message
// tool, whose name is whole. Its rows are not derived for it, which every write would do to a long launch's every turn.
const undrawnMessages = new WeakMap<object, boolean>();
function holdsUndrawnMessage(turn: TurnState): boolean {
  let holds = undrawnMessages.get(turn);
  if (holds === undefined) undrawnMessages.set(turn, (holds = turn.events.some((event) => (event.kind === 'tool.use' && isMessageTool(event.toolName)) || (event.kind === 'assistant.block.complete' && event.block.type === 'text' && typeof event.block.text === 'string' && marksOfText(event.block.text).marked))));
  return holds;
}

// The guess at a lane turned on, without deriving a turn: a turn whose own events complete a text with a mark, kept per
// turn state. The rows a lane off derives fold a marked commentary away, so they alone would miss it; a guess that is
// wrong either way is settled by `put` (`withViewFlag`) against the rows the lane derives.
const turnMarks = new WeakMap<object, boolean>();
function eventsHoldMark(state: TranscriptState): boolean {
  for (const id of state.order) {
    const turn = state.turns.get(id);
    if (turn === undefined) continue;
    let marked = turnMarks.get(turn);
    if (marked === undefined) {
      marked = turn.events.some((event) => event.kind === 'assistant.block.complete' && event.agentId === turn.agentId && event.block.type === 'text' && typeof event.block.text === 'string' && marksOfText(event.block.text).marked);
      turnMarks.set(turn, marked);
    }
    if (marked) return true;
  }
  return false;
}

// `noTurnFold`: the lane is on or the mod draws the view (M5; decision 8), and the session holds a message, in its
// stored events, in a streaming block of the store, or in the rows the mount hands in from outside (`tailMessage`, which
// `Transcript` writes before paint). Not sticky: when none holds one any more (a reset, a reply an interrupt cut), the
// turn fold returns. But while older history waits unloaded (`older`), a message these events held before still counts
// (`heldMessage`): one turn can outgrow the newest window, so a transcript read again on return would hold none of the
// messages it showed, and the view would leave in the middle of the turn. And a message the source says that older
// history holds (`OlderHistory.message`) counts as one read: a long session's newest window can lie whole inside one
// turn that sent its last message long before, and the view is the session's, not the window's.
interface OlderHistory {
  waits: boolean;
  message: () => boolean; // asked only when nothing held decides
}
const inForce = (state: TranscriptState, older: OlderHistory): boolean =>
  (state.ui.ownerLane === true || state.ui.modDraws === true) &&
  (state.ui.tailMessage === true || (older.waits && state.ui.heldMessage === true) || holdsStoredMessage(state) || liveMarkedRowIds(state) !== '' || older.message());

// The state with `noTurnFold` as its events, its streaming blocks, its lane and its outside rows make it: a change of
// it re-derives every turn once (no turn folds while it is set).
function withViewFlag(state: TranscriptState, older: OlderHistory): TranscriptState {
  const flag = inForce(state, older);
  const turned = flag !== (state.ui.noTurnFold === true);
  const held = flag && state.ui.heldMessage !== true && (holdsStoredMessage(state) || older.message());
  if (!turned && !held) return state;
  const ui = copyUi(state.ui, turned ? 'all' : []);
  if (turned) ui.noTurnFold = flag;
  if (held) ui.heldMessage = true;
  return withUi(state, ui);
}

// Events that take away the last message held (a rewind past it): it no longer counts as held before.
function withoutLostMessage(before: TranscriptState, after: TranscriptState): TranscriptState {
  if (after.ui.heldMessage !== true || holdsStoredMessage(after) || !holdsStoredMessage(before)) return after;
  const ui = copyUi(after.ui, []);
  delete ui.heldMessage;
  return withUi(after, ui);
}

// The turn a visible row or cell belongs to (a toggle acts on what the reader sees), or null when it is not shown.
function turnOfShown(rows: Row[], id: string): TurnId | null {
  return locate(rows, id)?.row.turnId ?? null;
}

const expandTurn = (ui: TranscriptUi, id: TurnId) => {
  ui.expandedTurns.add(id);
  ui.collapsedTurns.delete(id);
};

// The rows with every turn expanded, derived on a private memo so the store's own memo is untouched (the version -1
// never equals a real ui version). For locating rows that a collapsed turn hides.
function allExpandedRows(state: TranscriptState): Row[] {
  const turns = [...state.order, ...(state.hidden?.turns ?? [])];
  return rowsOf({ ...state, memo: new Map(), ui: { ...state.ui, expandedTurns: new Set(turns), collapsedTurns: new Set(), version: -1 } });
}

// Where a row or cell lives: the list row that shows it, and the turn and group that must be open.
function locate(rows: Row[], id: string): { row: Row; group: Row | null } | null {
  for (const row of rows) {
    if (row.id === id) return { row, group: null };
    if (row.kind === 'group' && row.cells.some((cell) => cell.id === id)) return { row, group: row };
  }
  // board ticket 852: a call alone in its run by its line's key (a key of its turn's: a later run of the same call has
  // the run's id, and is found above)
  for (const row of rows) if (row.kind === 'cell' && aloneInRun(row) && runOfOneId(row) === id) return { row, group: null };
  return null;
}

// *Virtualisation and anchoring*: a turn that finished while the reader was elsewhere stays open until they close it;
// one that finished under a following reader collapses (the default for a closed turn).
function keepFinishedTurnsOpen(previous: TranscriptState, next: TranscriptState, following: boolean): TranscriptState {
  if (following) return next;
  const keep: TurnId[] = [];
  for (const [id, turn] of next.turns) {
    const before = previous.turns.get(id);
    if (turn === before || turn.state !== 'closed' || before?.state !== 'open') continue;
    if (!next.ui.collapsedTurns.has(id) && !next.ui.expandedTurns.has(id)) keep.push(id);
  }
  if (keep.length === 0) return next;
  const ui = copyUi(next.ui, keep);
  for (const id of keep) ui.expandedTurns.add(id);
  return withUi(next, ui);
}

// Per key: the source it follows, how many holders attached it, the current hydration (null once it failed) and its
// settlement (what `attach` resolves), and the source's reset subscription.
interface Attached {
  source: TranscriptSource;
  agentId: AgentId | null;
  count: number;
  attachment: Attachment | null;
  starting: boolean; // attached and published, its hydration not yet started (perf-under-load M4, round 2)
  settled: Promise<void>;
  offReset: (() => void) | null;
  offRebuild: (() => void) | null; // the long-transcript window: the source's rebuild subscription
  offContent: (() => void) | null; // RW5: the source's content of what the key holds light
  offOlder: (() => void) | null; // RW10 G13
  replace: ((events: SessionEvent[]) => void) | null; // RW5: into the state its latest hydration fills
  // Set while the key is being started over: each hydration builds a fresh state (with this ui, what the reader had
  // opened) and installs it only once its snapshot has applied, so the old rows stay on screen until then, and stay if
  // the snapshot fails (a retry stages afresh).
  restartUi: TranscriptUi | null;
  // The last jump asked for while staging: it opened rows of the old state only, so it is resolved again on the
  // installed one, whether or not the view has handled it meanwhile.
  stagedJump: Pick<JumpRequest, 'focus' | 'align' | 'keepFocus' | 'gap' | 'place'> | null;
  // Since when (performance.now) the drawn rows are held for an older page (RETURN_HOLD_MS), over each page of one wait
  holdingSince: number | null;
  holding: (() => void) | null; // while they are held: looks again whether the wait is over
}

// Ticket 1247: a key shown again whose newest window is a resumed session’s few rows since its launch (ipc.ts’s seam): the rows drawn
// before stay while the page before the launch is read, and both are installed as one. An idle session's wait at most
// RETURN_HOLD_MS, over which nothing changes on screen but what happened while the reader was away; a session with a turn
// running, at the return or from any moment of the wait, RUNNING_HOLD_MS, about as long as a page takes when the host has
// the transcript at hand. Past either, or when the page fails, the window is installed alone and the page joins later.
export const RETURN_HOLD_MS = 1_000;
export const RUNNING_HOLD_MS = 200;
// Drawn rows enough to fill any pane by themselves: a window of so many shows the same end with or without its older history
const FILLS_A_PANE = 60;
// RW5: after the frame that draws what is there, when the page has nothing better to do, or soon. The next frame may come
// before the rows are committed and placed, so it is the one after.
const whenIdle = (run: () => void): void => {
  requestAnimationFrame(() => requestAnimationFrame(() => (typeof requestIdleCallback === 'function' ? requestIdleCallback(run, { timeout: 500 }) : setTimeout(run, 0))));
};

/**
 * Whether the state's rows fill any pane as its view draws them: the store's own, or, while MAWS draws the to-human view,
 * their mirror (`mirrorRows`), where a stretch of work is one line however long it is. False where a mod draws the view:
 * its lines are the mod's to count. Read from the newest turn back, no further than it takes: a long window's older turns
 * are derived once, as the state is installed, and not here as well.
 */
function fillsAPane(state: TranscriptState): boolean {
  if (state.ui.modDraws === true && state.ui.noTurnFold === true) return false;
  const mirrored = mirrorsView(state.ui);
  const newest: Row[][] = []; // each turn's rows, the newest turn's first
  let held = 0;
  let enough = FILLS_A_PANE; // the store's rows at which the count is (next) taken; the mirror's is over all of them, so not at each turn
  const filled = () => (mirrored ? mirrorRows([...newest].reverse().flat(), state.ui, liveMarkedRowIds(state)).length : held) >= FILLS_A_PANE;
  for (const id of drawnTurns(state).toReversed()) {
    const rows = turnRows(state, id) ?? [];
    newest.push(rows);
    held += rows.length;
    if (held < enough) continue;
    if (filled()) return true;
    enough = held * 2;
  }
  return filled();
}

export function createTranscriptStore() {
  const attachments = new Map<string, Attached>();
  const lookups = new Map<string, { agents?: AgentLookup; waits?: AgentWaits; fates?: FateLookup /* RW10 G7 */ }>(); // L197: what each key's host knows beside its events, applied to every state it starts
  const fresh = (key: string, agentId: AgentId | null, ui?: TranscriptUi): TranscriptState => {
    const state = createState(null, agentId);
    return withKnown(key, ui === undefined ? state : { ...state, ui });
  };
  const withKnown = (key: string, state: TranscriptState): TranscriptState => {
    const known = lookups.get(key);
    return withFates(withAgents(state, known?.agents, known?.waits), known?.fates);
  };
  let nonce = 0;
  const reaching = new Map<string, number>(); // each key's jump into history in progress, by its run
  const views = new Map<string, Set<ComposeView>>(); // UX wave U2b: each key's mounted views (`mountView`)
  // perf-under-load M4: the keys no holder attaches and nobody keeps, oldest detach first; and what each evicted key kept
  const detached = new Set<string>();
  const keepers = new Map<string, Set<symbol>>(); // board 951, sweep#5: each key's live `keep`s; `drop` forgets them
  const evicted = new Map<string, { ui: TranscriptUi; following: boolean }>();
  const forgetting = new Set<(key: string) => void>();
  const forgotten = (keys: Iterable<string>) => {
    for (const key of keys) for (const listener of [...forgetting]) listener(key);
  };
  let reachRun = 0;
  return create<TranscriptStore>()((setState, get, api) => {
    // perf-under-load M0 (board 951; Interfaces §A): every write's notification of the store's subscribers, timed
    const set = ((...args: unknown[]) => timed('store.notify', () => (setState as (...a: unknown[]) => void)(...args))) as typeof setState;
    const entry = (key: string) => get().entries[key] as TranscriptEntry | undefined;
    const release = (attached: Attached) => {
      attached.source.older?.stopSeek?.();
      attached.attachment?.detach();
      attached.attachment = null;
      attached.offRebuild?.();
      attached.offRebuild = null;
      attached.offReset?.();
      attached.offContent?.(); // RW5
      attached.offOlder?.();
      attached.holding?.();
    };
    // The hydration protocol (source/hydrate.ts) over the key's current state. Resolves either way; a failure is
    // recorded on the key (hydrate.ts has already unsubscribed and cleared its buffer) and `retry` starts over.
    const hydrate = (key: string, attached: Attached): Promise<void> => {
      attached.attachment?.detach();
      let staged: TranscriptState | null = attached.restartUi === null ? null : fresh(key, attached.agentId, attached.restartUi);
      let stagedAt = 0;
      const attachment = attachSource(attached.source, {
        start() { // RW10 G13
          const from = attached.source.from?.();
          if (staged !== null) staged = withFrom(staged, from);
          else if (entry(key)!.state.from !== from) put(key, { state: withFrom(entry(key)!.state, from) });
        },
        apply(events) {
          if (staged !== null) {
            staged = applyEvents(staged, events);
            stagedAt = Math.max(stagedAt, ...events.slice(-1).map((event) => Date.parse(event.at)));
            attached.holding?.(); // a turn may run now
            return;
          }
          const current = entry(key)!;
          const next = applyEvents(current.state, events);
          const at = Math.max(current.clock?.at ?? 0, ...events.slice(-1).map((event) => Date.parse(event.at)));
          put(key, { state: withoutLostMessage(current.state, keepFinishedTurnsOpen(current.state, next, current.following)), clock: { at, wall: Date.now() } });
        },
        has: (id) => (staged !== null ? staged.seen.has(id) : (entry(key)?.state.seen.has(id) ?? false)),
      });
      attached.attachment = attachment;
      let early: SessionEvent[] | null = []; // RW5: content that came before the snapshot it is of is in the state
      attached.replace = (events) => { // RW5
        if (early !== null) early.push(...events);
        else if (staged !== null) staged = replaceEvents(staged, events);
        else put(key, { state: replaceEvents(entry(key)!.state, events) });
      };
      attached.holding?.(); // the wait of the hydration this one replaces is over
      const current = () => attachments.get(key) === attached && attached.attachment === attachment;
      // Whether the staged state would take rows away that older history the source has not answered yet brings back: it
      // starts after the oldest turn drawn (a turn's id is its prompt's, whichever form its events come in), and what it
      // does hold leaves the pane short in the view the reader has now
      const reachesLess = (next: TranscriptState): boolean => {
        const drawn = entry(key);
        if (drawn === undefined || drawn.rows.length === 0 || !(attached.source.older?.state.getState().more ?? false)) return false;
        const oldest = drawnTurns(drawn.state)[0];
        if (oldest !== undefined && drawnTurns(next).includes(oldest)) return false;
        return !fillsAPane({ ...next, ui: drawn.state.ui });
      };
      // Asks for the older page and settles when the wait is over: the page came (its rebuild hydrates the key again and
      // this hydration is no longer the current one), it failed, or the bound is past.
      const olderPage = (): Promise<void> => {
        const older = attached.source.older!;
        attached.holdingSince ??= performance.now();
        const since = attached.holdingSince;
        older.loadOlder();
        older.ahead?.(new Set()); // RW5: the rows drawn before stay on screen meanwhile, so it waits for no paint
        return new Promise((resolve) => {
          const look = (waited = performance.now() - since) => {
            const bound = staged !== null && staged.current !== null ? RUNNING_HOLD_MS : RETURN_HOLD_MS;
            if (current() && older.state.getState().loadingOlder && waited < bound) return;
            for (const timer of timers) clearTimeout(timer);
            off();
            if (attached.holding === holding) attached.holding = null;
            resolve();
          };
          const holding = () => look();
          const off = older.state.subscribe(holding);
          const timers = [RUNNING_HOLD_MS, RETURN_HOLD_MS].map((bound) => setTimeout(() => look(bound), Math.max(0, since + bound - performance.now())));
          attached.holding = holding;
          look();
        });
      };
      const install = () => {
        if (staged !== null) {
          // Installed under what the reader chose up to now, not under the choices staging began with: a choice made
          // while the read was out (the report/transcript toggle, a turn opened) went to the published entry
          // (Landing 2 review, board 951, scalpel-2#2). A lookup set while staging applies too.
          const chosen = entry(key)?.state.ui;
          const drawn = withKnown(key, chosen === undefined ? staged : withUi(staged, copyUi(chosen, 'all')));
          const before = entry(key);
          let state = before === undefined ? drawn : keepFinishedTurnsOpen(before.state, drawn, before.following); // RW5: one that ended while nobody looked, too
          if (before?.state.from !== undefined && state.ui.expandedGroups.size > 0) { // RW10 G13: an open run stays open where the page gave it another first call
            const renamed = renamedRuns(state.ui.expandedGroups, allExpandedRows(state));
            if (renamed.length > 0) {
              const ui = copyUi(state.ui, 'all');
              for (const run of renamed) ui.expandedGroups.add(run);
              state = withUi(state, ui);
            }
          }
          staged = null; // later batches apply to the installed state
          attached.restartUi = null;
          attached.holdingSince = null;
          // A jump asked for during the round trip (C5 remounting a kept session at an attention item's row) was
          // resolved against the old state, and the view may already have handled it there; it is resolved again, by
          // the id it targets, on the installed one, so installing never closes what the jump opened. So is a jump
          // asked for before the restart that the view has not handled yet.
          const pending = attached.stagedJump ?? entry(key)?.jump ?? null;
          attached.stagedJump = null;
          put(key, { state, phase: 'live', clock: stagedAt > 0 ? { at: stagedAt, wall: Date.now() } : null, jump: null, cronHistory: cronHistoryOf(attached) });
          if (pending) jump(key, pending.focus, { align: pending.align, ...(pending.keepFocus && { focus: false as const }), ...(pending.gap !== undefined && { gap: pending.gap }), ...(pending.place && { place: pending.place }) }, true);
        } else put(key, { phase: 'live', cronHistory: cronHistoryOf(attached) });
        readAhead(key, attached); // RW5
      };
      attached.settled = attachment.hydrated.then(
        () => {
          const content = early ?? []; // RW5
          early = null;
          if (!current()) return;
          if (content.length > 0) attached.replace!(content);
          if (staged === null || !reachesLess(staged)) return install();
          return olderPage().then(() => {
            if (current()) return install();
            // the page's rebuild hydrates the key now: what waits for this hydration waits for that one
            return attachments.get(key) === attached && attached.attachment !== null ? attached.settled : undefined;
          });
        },
        (reason: unknown) => {
          if (!current()) return;
          attached.holdingSince = null;
          attached.attachment = null;
          put(key, { phase: 'failed', error: reason instanceof Error ? reason.message : String(reason) });
        },
      );
      return attached.settled;
    };
    // RW5: of a key that opened light, what the person will want next: the text of a prompt that waits for its turn, at
    // once, since the queue shows it and hands it back; and once what is there is painted, the newest of the content, which
    // was asked with the opening, and the running turn's.
    const readAhead = (key: string, attached: Attached) => {
      const { older } = attached.source;
      const light = (which: (state: TranscriptState) => readonly TurnId[]) => {
        const state = entry(key)?.state;
        return state?.cut ? new Set(which(state).flatMap((id) => lightFrom(state, id, true))) : new Set<EventId>();
      };
      if (older?.ahead === undefined || older.whole === undefined) return;
      const waiting = light((state) => state.order.filter((id) => state.turns.get(id)!.state === 'open' && !state.turns.get(id)!.accepted));
      if (waiting.size > 0) void older.whole(waiting);
      whenIdle(() => {
        if (attachments.get(key) !== attached || entry(key)?.phase !== 'live') return;
        older.ahead!(light((state) => (state.current === null ? [] : [state.current])));
      });
    };
    // What the source's newest window carried of its older history's cron calls, taken with the history it answered:
    // installed with it, so a staged restart that fails keeps the carry of the history it keeps.
    const cronHistoryOf = (attached: Attached) => attached.source.older?.state.getState().cronHistory;
    // Whether history older than what is loaded waits, or may: while the key is read again the source does not know yet.
    const olderWaits = (key: string, phase = entry(key)?.phase) => phase !== 'live' || (attachments.get(key)?.source.older?.state.getState().more ?? false);
    const olderHistory = (key: string, phase = entry(key)?.phase): OlderHistory => ({
      waits: olderWaits(key, phase),
      message: () => {
        const source = attachments.get(key)?.source;
        return source?.olderMessage?.() ?? source?.older?.state.getState().olderMessage ?? false;
      },
    });
    const put = (key: string, patch: Partial<TranscriptEntry>) => {
      const current = entry(key);
      if (!current) return;
      const next = { ...current, ...patch };
      if (patch.state) {
        next.state = withViewFlag(patch.state, olderHistory(key, patch.phase)); // UX wave U2b: in the same update as the events, the lane, the outside rows
        next.rows = rowsOf(next.state);
        next.working = next.state.current !== null;
        // UX wave U2b: an opening whose row the update took away passes to a surviving identity (`carriedKeys`), read over
        // the rows each mounted view composes before and after the update, as the list draws them (a standalone browser
        // activity splits a stretch there); over the key's own rows when none is mounted. Composed only when the key's
        // own rows lost a row an open key named, since a view's rows are the key's rows with its own placed among them.
        const open = next.state.ui.openStretches;
        let carried: string[] = [];
        if (open !== undefined && lostKey(current.rows, next.rows, open)) {
          const after = composedViews(key, next);
          carried = [...new Set(composedViews(key, current).flatMap((view, i) => carriedKeys(view.rows, after[i].rows, open, view.liveMarked)))];
        }
        if (carried.length > 0) {
          const ui = copyUi(next.state.ui, []);
          for (const name of carried) ui.openStretches!.add(name);
          next.state = withUi(next.state, ui);
          next.rows = rowsOf(next.state); // no turn rebuilt: the same rows, read from the state they now belong to
        }
      }
      set({ entries: { ...get().entries, [key]: next } });
    };
    const changeUi = (key: string, turns: (current: TranscriptEntry) => Iterable<TurnId> | 'all', change: (ui: TranscriptUi, state: TranscriptState) => void) => {
      const current = entry(key);
      if (!current) return;
      const ui = copyUi(current.state.ui, turns(current));
      change(ui, current.state);
      put(key, { state: withUi(current.state, ui) });
    };
    const toggle = <T>(values: Set<T>, value: T) => (values.has(value) ? values.delete(value) : values.add(value));
    // `jumpTo`, and the re-resolution of a staged jump at install (`reissued`).
    const jump = (key: string, id: RowId | CellId, options: JumpOptions, reissued: boolean) => {
      const current = entry(key);
      if (!current) return;
      const asked = { ...(options.focus === false && { keepFocus: true as const }), ...(options.gap !== undefined && { gap: options.gap }), ...(options.place && { place: options.place }) }; // UX wave U3b, landing 2 (M7)
      const request = (rowId: RowId): JumpRequest => ({ rowId, focus: id, align: options.align ?? 'center', nonce: ++nonce, ...(reissued ? { reissued } : {}), ...asked });
      const attached = attachments.get(key);
      if (attached?.restartUi) attached.stagedJump = { focus: id, align: options.align ?? 'center', ...asked }; // staging: resolved again at install
      const visible = locate(current.rows, id);
      // UX wave U3 (the U3a document, Interfaces F): the jump's target is the tab's revealed row, replacing the last; what
      // a turn's rows depend on bumps for the turns of the old target and the new (the old one's as it is shown)
      const before = current.state.ui.revealed;
      const left = before === undefined || before === id ? [] : [turnOfShown(current.rows, before)].filter((turn): turn is TurnId => turn !== null);
      const touched = (turn: TurnId | null): TurnId[] => [...new Set([...(turn === null ? [] : [turn]), ...left])];
      // UX wave U2b (Interfaces §C): in the to-human view MAWS draws, a row inside a closed stretch is out of sight: the
      // jump opens the stretch that holds it
      const closed = closedStretchesHolding(key, current, id);
      if (visible && (!visible.group || (visible.group.kind === 'group' && visible.group.expanded)) && closed.length === 0) {
        const ui = copyUi(current.state.ui, touched(visible.row.turnId));
        ui.revealed = id;
        put(key, { state: withUi(current.state, ui), jump: request(visible.row.id) });
        return;
      }
      const found = visible ?? (options.turnId && isDrawn(current.state, options.turnId) ? locate(expandedTurnRows(current.state, options.turnId), id) : null) ?? locate(allExpandedRows(current.state), id);
      if (!found) return bringRow(key, id, options);
      const ui = copyUi(current.state.ui, found.row.turnId === null ? 'all' : touched(found.row.turnId));
      ui.revealed = id; // UX wave U3
      for (const stretch of closed) ui.openStretches!.add(stretch); // UX wave U2b
      if (found.row.turnId !== null && !isExpanded(current.state, found.row.turnId)) expandTurn(ui, found.row.turnId);
      if (found.group) ui.expandedGroups.add(disclosureKeyOf(found.group) ?? found.group.id);
      put(key, { state: withUi(current.state, ui), jump: request(found.row.id) });
    };
    const isDrawn = (state: TranscriptState, turn: TurnId) => state.cut === null || drawnTurns(state).includes(turn); // RW5
    // RW5: a jump to a row that waits for its content: the ids of a light launch's rows are the whole one's, so what is
    // held says which turn has it. The turn's content and all after it is read, and the jump asked again, unless another
    // jump was meanwhile.
    // RW10 G13: of a launch held from a place on, one that is older is first read back to, by the name of what it is drawn from.
    const bringRow = (key: string, id: RowId | CellId, options: JumpOptions) => {
      const { state, jump: before } = entry(key)!;
      const { cut } = state;
      const name = nameOfRow(id);
      const older = attachments.get(key)?.source.older;
      const turn = options.turnId ?? locate(allExpandedRows({ ...state, from: undefined, cut: null }), id)?.row.turnId ?? null;
      if (state.from !== undefined && older?.back !== undefined && (turn === null || beginsBefore(state, turn) !== null)) {
        if (turn === null && name === null) return;
        void (turn === null ? older.back({ row: name! }) : get().bringTurn(key, turn)).then(async (outcome) => {
          await attachments.get(key)?.settled;
          if ((outcome === 'read' || outcome === 'whole') && entry(key)?.jump === before) jump(key, id, options, false);
        });
        return;
      }
      if (cut === null || cut.unread.size === 0) return;
      const light = turn === null ? [] : lightFrom(state, turn);
      if (light.length === 0) return;
      void get().bringWhole(key, light).then((outcome) => {
        if (outcome !== 'failed' && outcome !== 'stopped' && entry(key)?.jump === before) jump(key, id, options, false);
      });
    };
    // The keys of the closed stretches whose records hold the row or cell out of sight, while the view is the report, is
    // in force and MAWS draws it; none otherwise. Read over the rows each mounted view composes, since what a view places
    // among the key's rows (a standalone browser activity, which stays in sight) can split a stretch; over the key's own
    // rows when no view is mounted. Mounted views that compose alike name one stretch.
    const closedStretchesHolding = (key: string, current: TranscriptEntry, id: RowId | CellId): string[] => {
      if (!mirrorsView(current.state.ui)) return [];
      const open = current.state.ui.openStretches;
      const holding = composedViews(key, current).map(({ rows, liveMarked }) => stretchHolding(rows, id, liveMarked, open));
      return [...new Set(holding.filter((stretch): stretch is string => stretch !== null && !(open?.has(stretch) ?? false)))];
    };
    // The rows each mounted view of the key composes before the mirror; the key's own rows when none is mounted.
    const composedViews = (key: string, current: TranscriptEntry): ReturnType<ComposeView>[] => {
      const mounted = views.get(key);
      return mounted?.size ? [...mounted].map((compose) => compose(current)) : [{ rows: current.rows, liveMarked: liveMarkedRowIds(current.state) }];
    };
    // perf-under-load M4: a key no holder attaches is now the most recent detached one, unless somebody keeps it (sweep#5);
    // past `DETACHED_KEPT`, the oldest lets its events and rows go, keeping what the reader chose, and its agent lookup
    // goes as `drop` lets it go (scalpel-2#3: the slot's `useAgentLookup` pushes it again on mount). All in one notice.
    const settleDetached = (key: string) => {
      detached.delete(key);
      if (!keepers.has(key)) detached.add(key);
      let entries: Record<string, TranscriptEntry> | null = null;
      const gone: string[] = [];
      for (const oldest of detached) {
        if (detached.size <= DETACHED_KEPT) break;
        detached.delete(oldest);
        const left = entry(oldest);
        if (!left) continue;
        evicted.set(oldest, { ui: readerChoices(left.state.ui), following: left.following });
        lookups.delete(oldest);
        entries ??= { ...get().entries };
        delete entries[oldest];
        gone.push(oldest);
      }
      set(entries === null ? {} : { entries });
      forgotten(gone);
    };
    const stopSeek = (key: string) => {
      const source = attachments.get(key)?.source;
      source?.older?.stopSeek?.();
      source?.reach?.stopSeek();
    };
    const scoped = (turn: TurnId | null): TurnId[] | 'all' => (turn === null ? 'all' : [turn]);
    // A jump to a cell wherever its turn has it (`jumpTo`'s search); false when the key holds no such cell.
    const jumpToCell = (key: string, cell: CellId, turnId?: TurnId): boolean => {
      const current = entry(key);
      if (!current) return false;
      const found = locate(current.rows, cell) ?? (turnId && isDrawn(current.state, turnId) ? locate(expandedTurnRows(current.state, turnId), cell) : null) ?? locate(allExpandedRows(current.state), cell);
      if (!found) return false;
      jump(key, cell, { align: 'center', ...(turnId && { turnId }) }, false);
      return true;
    };

    return {
      entries: {},
      live: {},

      setLive(key, live) {
        if ((get().live[key] ?? null) === live) return;
        const next = { ...get().live };
        if (live === null) delete next[key];
        else next[key] = live;
        set({ live: next });
      },

      attach(key, source, options = {}) {
        // The same source attached again keeps the attachment: detaching would drop the batches it buffered while
        // hydrating, which the source never resends.
        const existing = attachments.get(key);
        if (existing?.source === source) {
          existing.count += 1;
          return existing.settled;
        }
        if (existing) release(existing);
        detached.delete(key);
        const kept = entry(key);
        // perf-under-load M4: an evicted key's choices go into its new entry at once, so a return left before its read
        // lands, or whose read fails, keeps them for the next
        const chosen = kept ? undefined : evicted.get(key);
        evicted.delete(key);
        // Starting a kept key over (no holder left): the snapshot is the whole history, and after an exit or a child's
        // finish nobody observed it may carry the other id form (disk uuids for live ids), which id deduplication
        // cannot recognise. The reducer state starts over in a staged state installed once the snapshot has applied;
        // what the reader opened is kept, keyed by ids that resolve again when the history is in the same form. An
        // evicted key starts over the same way, under the choices it kept.
        // Counted, with a settlement still to come, before the key says it is hydrating (perf-under-load M4, rounds 1
        // and 2): a subscriber of that notice (lane B's hold waiting to acquire) finds it attached, and one who joins
        // there waits for the hydration as the first holder does.
        let settle!: () => void;
        const settled = new Promise<void>((resolve) => (settle = resolve));
        const attached: Attached = { source, agentId: options.agentId ?? null, count: 1, attachment: null, starting: true, settled, offReset: null, offRebuild: null, offContent: null, offOlder: null, replace: null, restartUi: kept ? kept.state.ui : (chosen?.ui ?? null), stagedJump: null, holdingSince: null, holding: null };
        attachments.set(key, attached);
        if (!kept) {
          const state = fresh(key, options.agentId ?? null, chosen?.ui);
          set({ entries: { ...get().entries, [key]: { state, rows: rowsOf(state), phase: 'hydrating', error: null, following: chosen?.following ?? true, sendFollowRequest: 0, working: false, clock: null, jump: null } } });
        } else put(key, { phase: 'hydrating', error: null });
        // A subscriber of that notice let it go (a detach, a drop, another source): nothing is started for it.
        if (attachments.get(key) !== attached) {
          settle();
          return settled;
        }
        // A reset (a child source switching from its live stream to its disk transcript): the key starts over.
        attached.offReset = source.onReset?.(() => {
          if (attachments.get(key) !== attached) return;
          attached.restartUi = null; // an explicit reset empties the key at once
          attached.stagedJump = null;
          attached.holdingSince = null;
          const state = fresh(key, attached.agentId);
          put(key, { state, localAssistantInk: undefined, phase: 'hydrating', error: null, clock: null, jump: null });
          hydrate(key, attached);
        }) ?? null;
        // A rebuild (an older page joined the source's history): the key hydrates again from the source's snapshot,
        // staged under what the reader had opened, so the drawn rows stay until the rebuilt state is whole.
        attached.offRebuild = source.onRebuild?.(() => {
          if (attachments.get(key) !== attached) return;
          attached.restartUi = entry(key)?.state.ui ?? null;
          put(key, { phase: 'hydrating', error: null });
          hydrate(key, attached);
        }) ?? null;
        attached.offContent = source.onContent?.((events) => attachments.get(key) === attached && attached.replace?.(events)) ?? null; // RW5
        // RW10 G13: whether what is older holds a message can be known after the rows are drawn, and decides the view they are drawn in
        attached.offOlder = source.older?.state.subscribe((now, was) => {
          const current = entry(key);
          if (now.olderMessage !== was.olderMessage && attachments.get(key) === attached && current?.phase === 'live') put(key, { state: current.state });
        }) ?? null;
        attached.starting = false;
        void hydrate(key, attached).then(settle);
        return settled;
      },

      retry(key) {
        const attached = attachments.get(key);
        if (!attached || attached.attachment || attached.starting) return attached?.settled ?? Promise.resolve();
        put(key, { phase: 'hydrating', error: null });
        return hydrate(key, attached);
      },

      detach(key) {
        const attached = attachments.get(key);
        if (!attached || --attached.count > 0) return;
        // RW10 P9: such a walk goes on over the sources its pages make, each attached as the last is let go, and ends with the last view
        if (attached.source.reach) queueMicrotask(() => attachments.has(key) || attached.source.reach!.stopSeek());
        release(attached);
        attachments.delete(key);
        // UX wave U5a (Decision Log 52): `attached(key)` changed, so a selector that reads it is asked again
        settleDetached(key);
      },

      keep(key) {
        const token = Symbol(key);
        let mine = keepers.get(key);
        if (!mine) keepers.set(key, (mine = new Set()));
        mine.add(token);
        detached.delete(key);
        return () => {
          if (!mine.delete(token) || mine.size > 0 || keepers.get(key) !== mine) return; // let go already, or dropped since
          keepers.delete(key);
          if (!attachments.has(key) && entry(key)) settleDetached(key);
        };
      },

      hold(key) {
        const attached = attachments.get(key);
        if (!attached) return () => {};
        attached.count += 1;
        let held = true;
        return () => {
          if (!held) return;
          held = false;
          if (attachments.get(key) === attached) get().detach(key);
        };
      },

      drop(key) {
        const attached = attachments.get(key);
        attached?.source.reach?.stopSeek();
        if (attached) release(attached);
        attachments.delete(key);
        lookups.delete(key);
        detached.delete(key); // perf-under-load M4
        evicted.delete(key);
        keepers.delete(key); // sweep#5: forgotten whole
        const entries = { ...get().entries };
        delete entries[key];
        set({ entries });
        forgotten([key]);
      },

      onForgotten(listener) {
        forgetting.add(listener);
        return () => forgetting.delete(listener);
      },

      setAgents(key, agents, waits) {
        lookups.set(key, { ...lookups.get(key), agents, waits });
        const current = entry(key);
        if (current && (current.state.agents !== agents || current.state.waits !== waits)) put(key, { state: withAgents(current.state, agents, waits) });
      },

      setFates(key, fates) {
        lookups.set(key, { ...lookups.get(key), fates });
        const current = entry(key);
        if (current && current.state.fates !== fates) put(key, { state: withFates(current.state, fates) });
      },

      rows: (key) => entry(key)?.rows ?? NO_ROWS,
      activity: (key) => {
        const current = entry(key);
        return current ? turnActivity(current.state) : NO_ACTIVITY;
      },

      lastAssistantLine(key) {
        const current = entry(key);
        const row = current?.rows.findLast((candidate) => candidate.kind === 'assistant_text');
        if (!current || row?.kind !== 'assistant_text') return null;
        const text = liveBuffer(current, row) ?? row.markdown;
        return text.split('\n').map((line) => line.trim()).findLast((line) => line.length > 0) ?? null;
      },

      jumpTo: (key, id, options = {}) => jump(key, id, options, false),

      jumpHandled(key, handled) {
        if (entry(key)?.jump?.nonce === handled) put(key, { jump: null });
      },

      setFollowing(key, following) {
        if (entry(key) && entry(key)!.following !== following) put(key, { following });
      },

      requestSendFollow(key) {
        const current = entry(key);
        if (current) put(key, { following: true, sendFollowRequest: current.sendFollowRequest + 1 });
      },

      setAssistantInk(key, row, turn, ink, source = 'surface') {
        const current = entry(key);
        if (!current) return;
        const local = ink && source === 'local';
        const changedInk = current.state.ui.assistantInk.has(row) !== ink;
        if (!changedInk && (current.localAssistantInk?.has(row) ?? false) === local) return;
        const localAssistantInk = new Set(current.localAssistantInk);
        if (local) localAssistantInk.add(row); else localAssistantInk.delete(row);
        const patch: Partial<TranscriptEntry> = { localAssistantInk };
        if (changedInk) {
          const ui = copyUi(current.state.ui, [turn]);
          if (ink) ui.assistantInk.add(row); else ui.assistantInk.delete(row);
          patch.state = withUi(current.state, ui);
        }
        put(key, patch);
      },
      clearAssistantInk(key, source, retain) {
        const current = entry(key);
        if (!current?.state.ui.assistantInk.size) return;
        const remove = [...current.state.ui.assistantInk].filter((row) => !retain?.(row) && (source !== 'surface' || !current.localAssistantInk?.has(row)));
        if (!remove.length) return;
        const ui = copyUi(current.state.ui, 'all');
        for (const row of remove) ui.assistantInk.delete(row);
        put(key, { state: withUi(current.state, ui), ...(source ? {} : { localAssistantInk: undefined }) });
      },
      toggleTurn(key, turn) {
        changeUi(key, () => [turn], (ui, state) => {
          if (isExpanded(state, turn)) {
            ui.expandedTurns.delete(turn);
            ui.collapsedTurns.add(turn);
          } else expandTurn(ui, turn);
        });
      },

      // board ticket 852: a run's line presses by its row's id (a run of one's, by its key); what opens is the run's one
      // disclosure key of its turn's (`disclosureKeyOf`), the same before and after the run unwraps
      toggleGroup: (key, group) => {
        const shown = locate(entry(key)?.rows ?? [], group);
        const disclosure = (shown && disclosureKeyOf(shown.row)) ?? group;
        changeUi(key, () => scoped(shown?.row.turnId ?? null), (ui) => toggle(ui.expandedGroups, disclosure));
      },
      toggleCell: (key, cell) => changeUi(key, (current) => scoped(turnOfShown(current.rows, cell)), (ui) => toggle(ui.expandedCells, cell)),

      setReceipt(key, receipt, patch) {
        const current = entry(key);
        if (!current) return;
        const receipts = new Map(current.state.ui.receipts).set(receipt, { ...(current.state.ui.receipts.get(receipt) ?? RECEIPT_APPLIED), ...patch });
        put(key, { state: withReaderState(current.state, { receipts }) });
      },
      setSpill(key, path, patch) {
        const current = entry(key);
        if (!current) return;
        const spills = new Map(current.state.ui.spills).set(path, { state: 'not_loaded', content: null, error: null, ...current.state.ui.spills.get(path), ...patch });
        put(key, { state: withReaderState(current.state, { spills }) });
      },
      toggleBoundary: (key, boundary) => changeUi(key, () => 'all', (ui) => toggle(ui.revealedBoundaries, boundary)),

      // P2-C start (2026-10-09)
      // UX wave U2b (R5): the flag is guessed with the lane as it will be, from the turns as they are (no turn derived
      // for it), so a lane turned on over a history that holds a message derives every turn once; `put` settles it
      // M5: the mod drawing joins the guess as the lane does (with the lane off a folded turn's rows hold no marked
      // commentary), and a change of who draws closes every stretch the mirror held open
      setToHumanView(key, { lane, tailMessage, modDraws }) {
        const current = entry(key);
        if (!current) return;
        const was = current.state.ui;
        const draws = modDraws ?? was.modDraws ?? false;
        const laneChanged = (was.ownerLane ?? false) !== lane;
        const drawsChanged = (was.modDraws ?? false) !== draws;
        if (!laneChanged && (was.tailMessage ?? false) === tailMessage && !drawsChanged) return;
        const flag = inForce({ ...current.state, ui: { ...was, ownerLane: lane, tailMessage, modDraws: draws } }, olderHistory(key)) || ((lane || draws) && (laneChanged || drawsChanged) && eventsHoldMark(current.state));
        const flagChanged = flag !== (was.noTurnFold === true);
        changeUi(key, () => (laneChanged || drawsChanged || flagChanged ? 'all' : []), (ui) => {
          ui.ownerLane = lane;
          ui.tailMessage = tailMessage;
          ui.noTurnFold = flag;
          if (modDraws !== undefined) ui.modDraws = modDraws;
          if (drawsChanged) ui.openStretches = new Set();
        });
      },
      clearRevealed(key, id) {
        const current = entry(key);
        if (current?.state.ui.revealed !== id) return;
        const turn = turnOfShown(current.rows, id);
        changeUi(key, () => (turn === null ? 'all' : [turn]), (ui) => void delete ui.revealed);
      },
      setView(key, view) {
        if (entry(key)?.state.ui.view === view) return;
        changeUi(key, () => [], (ui) => void (ui.view = view));
      },
      // UX wave U2b: a press on a closed record line opens its stretch by the key the line carries; one on an open
      // stretch's `‹ fold to report` folds it, taking every open key it holds (two opened stretches can since have met)
      toggleStretch(key, stretch) {
        const current = entry(key);
        if (!current) return [stretch];
        const open = current.state.ui.openStretches ?? new Set<string>();
        const views = composedViews(key, current);
        const held = open.has(stretch) ? new Set([stretch, ...views.flatMap(({ rows, liveMarked }) => openKeysOf(rows, stretch, open, liveMarked))]) : null;
        changeUi(key, () => [], (ui) => {
          if (held === null) ui.openStretches!.add(stretch);
          else for (const name of held) ui.openStretches!.delete(name);
        });
        // opened, its open line carries the key just written; folded, its closed line carries its first row's key, one of
        // the keys its rows answer to
        return held === null ? [stretch] : [...new Set([stretch, ...views.flatMap(({ rows, liveMarked }) => keysOfStretch(rows, stretch, liveMarked))])];
      },
      stretchKeys(key, stretch) {
        const current = entry(key);
        const views = current ? composedViews(key, current) : [];
        return {
          keys: [...new Set([stretch, ...views.flatMap(({ rows, liveMarked }) => keysOfStretch(rows, stretch, liveMarked))])],
          moving: [...new Set(views.flatMap(({ rows, liveMarked }) => movingKeysOfStretch(rows, stretch, liveMarked)))],
        };
      },
      mountView(key, compose) {
        let mounted = views.get(key);
        if (!mounted) views.set(key, (mounted = new Set()));
        mounted.add(compose);
        return () => {
          mounted.delete(compose);
          if (mounted.size === 0 && views.get(key) === mounted) views.delete(key);
        };
      },
      // UX wave U1b
      setWaitingForms(key, calls) {
        const current = entry(key);
        if (!current) return;
        const held = current.state.ui.waitingForms ?? NO_CALLS;
        const changed = [...calls].filter((call) => !held.has(call)).concat([...held].filter((call) => !calls.has(call)));
        if (changed.length === 0) return;
        const turns = new Set(changed.flatMap((call) => current.state.index.toolUses.get(call) ?? []));
        changeUi(key, () => turns, (ui) => void (ui.waitingForms = new Set(calls)));
      },
      attached: (key) => attachments.has(key),

      carryChoices(from, to) {
        const [source, target] = [entry(from)?.state, entry(to)?.state];
        if (source === undefined || target === undefined) return;
        const both = source.order.filter((id) => target.turns.has(id));
        const { ui } = source;
        const own = new Set<string>(both.flatMap((id) => expandedTurnRows(source, id).flatMap((row) => [row.id, disclosureKeyOf(row) ?? row.id, ...(row.kind === 'group' ? row.cells.map((cell) => cell.id) : [])])));
        const carry = <T extends string>(at: ReadonlySet<T>, into: Set<T>, about: (id: T) => boolean) => {
          for (const id of [...into]) if (about(id) && !at.has(id)) into.delete(id);
          for (const id of at) if (about(id)) into.add(id);
        };
        const shared = new Set(both);
        changeUi(to, () => both, (next) => {
          carry(ui.expandedTurns, next.expandedTurns, (id) => shared.has(id));
          carry(ui.collapsedTurns, next.collapsedTurns, (id) => shared.has(id));
          carry(ui.expandedGroups, next.expandedGroups, (id) => own.has(id));
          carry(ui.expandedCells, next.expandedCells, (id) => own.has(id));
          for (const stretch of ui.openStretches ?? []) next.openStretches!.add(stretch);
        });
      },

      landAt(key, { message, block, words, cell, turnId }, { near = false } = {}) {
        const state = entry(key)?.state;
        const turn = state?.index.messages.get(message) ?? state?.index.hooks.get(message);
        if (state === undefined) return false;
        // of what the engine or an agent said, which no turn's index names: the row that draws it, between two turns too
        const landOnRow = (): boolean => {
          const events = eventsOf(state, message);
          const isOf = drawnBy(events);
          const row = rowsHolding(state, entry(key)!.rows, events).find((each) => isOf(each.id));
          if (row !== undefined) jump(key, row.id, { ...(row.turnId !== null && { turnId: row.turnId }), place: { ...(words !== undefined && { words }) } }, false);
          return row !== undefined;
        };
        if (turn === undefined) return landOnRow();
        if (state.hidden?.turns.includes(turn) === true || !isDrawn(state, turn)) return false;
        if (cell !== undefined && jumpToCell(key, cell, turnId ?? turn)) return true;
        const events = state.turns.get(turn)!.events.filter((event) => 'messageUuid' in event && event.messageUuid === message && !(state.from !== undefined && beforePlace(event, state.from)));
        const named = events.filter((event) => block !== undefined && event.kind === 'assistant.block.complete' && event.blockIndex === block);
        const names = [...named, ...events].flatMap(rowNamesOf);
        if (names.length === 0 && !near) return landOnRow();
        const rows = expandedTurnRows(state, turn);
        const cells = rows.flatMap((row) => (row.kind === 'group' ? row.cells : row.kind === 'cell' ? [row] : []));
        const found = names.flatMap((name) => {
          const call = name.startsWith('call:') ? name.slice('call:'.length) : null;
          return cells.find((each) => nameOfRow(each.id) === name || each.reads?.some((read) => read === call))?.id ?? rows.find((row) => row.kind !== 'group' && nameOfRow(row.id) === name)?.id ?? [];
        })[0];
        if (found === undefined && landOnRow()) return true;
        const at = found ?? (near ? rows.find((row) => row.kind !== 'time' && row.kind !== 'divider')?.id : undefined);
        if (at === undefined) return false;
        jump(key, at, { turnId: turn, place: { ...(words !== undefined && { words }) } }, false);
        return true;
      },

      async reachMessage(key, target) {
        const anchor = target;
        const place = { message: target.messageUuid, ...('blockIndex' in target && { block: target.blockIndex }), ...('cell' in target && { cell: target.cell, ...(target.turnId !== undefined && { turnId: target.turnId }) }) };
        const land = () => ('cell' in target ? jumpToCell(key, target.cell, target.turnId) : 'blockIndex' in target ? get().jumpToMessage(key, target) : get().landAt(key, place));
        const landNear = () => land() || get().landAt(key, place); // once nothing more of it is to come: a block that is gone doesn't take the message with it
        const run = ++reachRun;
        const previous = reaching.get(key);
        reaching.set(key, run);
        if (previous !== undefined) stopSeek(key);
        const mine = () => reaching.get(key) === run;
        const end = (outcome: ReachOutcome, reach?: Reach): ReachOutcome => {
          if (!mine()) return 'stopped';
          reaching.delete(key);
          if (entry(key) && entry(key)!.reach !== reach) put(key, { reach });
          return outcome;
        };
        if (land()) return end('landed');
        const attached = attachments.get(key);
        const pages = attached?.source.older?.seek ? attached.source.older : attached?.source.reach;
        put(key, { reach: { anchor, phase: 'loading', progress: null } });
        let walked = false;
        if (attached && pages?.seek) {
          const result = await pages.seek(anchor.messageUuid, (progress) => {
            walked = true;
            if (mine()) put(key, { reach: { anchor, phase: 'loading', progress } });
          });
          if (!mine()) return 'stopped';
          if (result.outcome === 'stopped') return end('stopped');
          if (result.outcome === 'failed') return end('failed', { anchor, phase: 'failed', error: result.error });
          if (result.outcome === 'absent') return end('missing', { anchor, phase: 'missing' });
          if (result.outcome === 'found') {
            await (attachments.get(key) ?? attached).settled; // the rebuild the page started
            if (!mine()) return 'stopped';
            return landNear() ? end('landed') : end('missing', { anchor, phase: 'missing' });
          }
        }
        // The text is not older than what is loaded: it is on its way, or in none of the history.
        const landed = await new Promise<boolean>((resolve) => {
          let done = false;
          const finish = (value: boolean) => {
            done = true;
            clearTimeout(timer);
            off();
            resolve(value);
          };
          const timer = setTimeout(() => finish(mine() && landNear()), walked ? WALKED_ARRIVAL_MS : REACH_ARRIVAL_MS);
          let searched: TranscriptEntry | undefined; // searched without the text: unchanged, it is not searched again
          const check = () => {
            if (done) return;
            if (!mine()) return finish(false);
            const current = entry(key);
            if (current?.phase !== 'live' || current === searched) return;
            done = true; // the jump's own change re-enters here
            if (land()) return finish(true);
            done = false;
            searched = entry(key);
          };
          const off = api.subscribe(check);
          check(); // what is loaded now: a page the reader asked for may have brought the text while the seek waited for it
        });
        return landed ? end('landed') : end('missing', { anchor, phase: 'missing' });
      },

      loadOlder: (key) => attachments.get(key)?.source.older?.loadOlder(),

      async bringTurn(key, turn) {
        for (;;) {
          const attached = attachments.get(key);
          if (attached === undefined) return 'stopped';
          await attached.settled;
          const begins = entry(key) === undefined ? null : beginsBefore(entry(key)!.state, turn);
          if (begins === null) return 'whole';
          const outcome = (await attachments.get(key)?.source.older?.back?.(begins)) ?? 'failed';
          if (outcome !== 'read') return outcome === 'none' ? 'whole' : outcome;
        }
      },

      async bringWhole(key, what) {
        if (typeof what === 'string') {
          const outcome = await get().bringTurn(key, what);
          if (outcome !== 'whole') return outcome;
        }
        const light = (): readonly EventId[] => {
          const state = entry(key)?.state;
          const { cut } = state ?? {};
          if (state === undefined || !cut) return [];
          return typeof what === 'string' ? lightFrom(state, what, true) : what.filter((id) => cut.unread.has(id) || cut.heads.has(id) || cut.witnesses.has(id));
        };
        // While the key is read again its source may know nothing of the rows still drawn: asked once those of the new
        // read are, and again when a new one began meanwhile.
        while (light().length > 0) {
          const attached = attachments.get(key);
          if (attached === undefined) return 'stopped';
          const { settled } = attached;
          await settled;
          const again = () => attachments.get(key)?.settled !== settled;
          const outcome = again() ? 'stopped' : ((await attached.source.older?.whole?.(light())) ?? 'failed');
          if (!again()) return outcome === 'whole' && light().length > 0 ? 'stopped' : outcome;
        }
        return 'whole';
      },

      stopReach(key) {
        if (reaching.delete(key)) stopSeek(key);
        if (entry(key)?.reach) put(key, { reach: undefined });
      },

      jumpToMessage(key, { messageUuid, blockIndex }) {
        const current = entry(key);
        if (!current) return false;
        const text = (row: Row) => row.kind === 'assistant_text' && row.messageUuid === messageUuid && row.blockIndex === blockIndex;
        const row = current.rows.find(text) ?? allExpandedRows(current.state).find(text);
        if (!row) return false;
        jump(key, row.id, { ...(row.turnId !== null && { turnId: row.turnId }) }, false);
        return true;
      },
      // P2-C end

      expandAll(key, options = {}) {
        changeUi(key, () => 'all', (ui, state) => {
          for (const id of state.order) expandTurn(ui, id);
          for (const row of allExpandedRows(state)) {
            const disclosure = disclosureKeyOf(row); // board ticket 852: a run's, or a call alone in its run's
            if (disclosure !== null) ui.expandedGroups.add(disclosure);
            if (!options.cells) continue;
            if (row.kind === 'group') for (const cell of row.cells) ui.expandedCells.add(cell.id);
            else if (row.kind === 'cell') ui.expandedCells.add(row.id);
          }
        });
      },
    };
  });
}

export const useTranscriptStore = createTranscriptStore();

// Development only: a hot update of this module, or of one it imports (transcript/model/ propagates here), would make a
// second store that the mounted transcript never reads, so the page reloads instead (main's window guard lets the dev
// server's page reload itself: `guardWindowNavigation`). Keeping the store through `import.meta.hot.data` would not do:
// the kept store's closures read the old module's imports. Builds drop this line.
import.meta.hot?.accept(() => location.reload());
