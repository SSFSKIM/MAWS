// applyEvents: X1 events → TranscriptState, incrementally (C6 execution document, Derivation; residue *Derivation
// architecture*). One TurnState per turn, copy-on-write per batch so untouched turns are shared between states; a
// turn's `version` bumps on every structural change and derive.ts memoises rows on it. Only events that change what
// the transcript shows are retained on a turn (the journal keeps the rest, reachable by `seq`); every applied event
// id lands in `seen`, which is the hydration deduplication and the retraction index.
import type { TaskEnd } from '@shared/transcript/cells';
import type { SessionEvent } from '@shared/graph/events';
import type { AgentId, ApiMessageId, EventId, MessageUuid, RequestId, SessionId, TaskId, ToolUseId } from '@shared/graph/ids';
import type { AppSessionId } from '@shared/graph/ids'; // E3
import { toolUseOf } from '@shared/graph/ids';
import { rowId, turnId as turnIdOf } from './keys';
import type { CellDetail, CellId, Row, RowId, Spill, SubagentRef, SubagentStatus, ToolCategory, TurnId } from './rows';
import { appendStripped, stripAnsi } from '@shared/wire/ansi';
import type { AskAnswer } from '@shared/maws/tools'; // E1
import { isInterruptionMarker, isLocalCommand } from './user-text';
import { INTERRUPT_CUT } from '@shared/lane-a/interrupt-cut'; // P5 O9
import { continuedAfter, presentationOf } from './classify'; // P5 O9; UX wave U2: continuedAfter
import { isUnseenTurnEnd } from './gap'; // P5 O7 M8
import { carriedOf, isSheetRing, pluginPromptOf, sheetDeliveriesOf } from '@shared/engine/arrival-schema'; // UX wave U3; the question sheet's C3 M5; C5, the ring
import { emptySheetIndex, noteSheetCall, noteSheetDeliveries, noteSheetResult, type SheetIndex } from './sheet'; // the question sheet's C3 M5
import { handbackReport } from '@shared/engine/peer-envelope';
import { answerEnvelopeOf, splitPersonsMessage } from '@shared/engine/persons-message'; // UX wave, ticket 704; E1's steer read as the split reads it
import { headRole } from './head'; // UX wave U3
import { beforePlace } from '@shared/graph/event-id';
import { isLight } from '@shared/graph/light-event'; // RW5
import type { FateLookup } from './fates'; // RW10 G7
import { isHead, isUnread, withCut, type CutEvents } from './cut'; // RW5

type Event<K extends SessionEvent['kind']> = Extract<SessionEvent, { kind: K }>;

export interface LiveBlock {
  apiMessageId: ApiMessageId | null;
  blockIndex: number;
  blockType: 'text' | 'thinking' | 'tool_use';
  buffer: string;
  isApiErrorMessage?: boolean;
  sourceText?: string; // assistant text as delivered, before native ANSI stripping; mod render input
  rowId: RowId;
  completed: boolean;
  // Additive to the X3 definition: how derive.ts places the row and fills its static fields once the block completes.
  witness?: true; // the marker stands before the contiguous events; never append across that gap
  markerEventId: EventId | null; // the first delta's event, kept in `events` as the row's position; null when the block never streamed
  completeEventId: EventId | null;
  completedAt: string | null;
  messageUuid: MessageUuid | null;
  model: string | null;
  recordedMs?: number; // UX wave U2 (X1): a thinking block's duration as the engine recorded it, when its completion carried one
}

export type TurnOrigin = 'human' | 'engine' | 'peer';

export interface TurnState {
  id: TurnId;
  origin: TurnOrigin; // peer (C3, 2026-09-28): a turn a peer session's message started, its own value
  state: 'open' | 'closed';
  startedAt: string;
  endedAt: string | null;
  events: SessionEvent[]; // top-level events of this turn in arrival order (child events are indexed, not listed)
  children: Map<ToolUseId, SessionEvent[]>; // child-agent events by parent tool use, for subagent row updates and drill-in seeding
  live: Map<string, LiveBlock>; // keyed by block identity `<apiMessageId>:<blockIndex>`
  ended: Event<'turn.ended'> | null;
  version: number; // bumps on every structural change; derive.ts memoises rows per (id, version, uiVersion)
  lastApiMessageId: ApiMessageId | null; // additive: the identity a delta with a null api message id takes
  // Additive (M5): how a child transcript's turn ended. A child's own slice carries no turn.ended; the parent's
  // `subagent.finished` or `task.notification` naming the child, which the child source delivers into the slice, closes
  // its open turn with that outcome, and the parent's `process.exited` closes it as stopped.
  closedBy: 'completed' | 'failed' | 'stopped' | null;
  // Additive (E11, W-C): why `closedBy` closed it, when the engine rather than the reader ended the turn: `crash`, its
  // process exited unasked (C3's crash exit, E10's exit synthesised after a supervisor's death), so its divider reads in
  // the engine's words; null otherwise (a stop, a quit, a finish, a turn the reader had interrupted).
  closedCause: 'crash' | null;
  // Additive (UX wave U2, the branch review): the agent whose loop this turn is, the transcript's (`agentId`; null for the
  // session's main loop). A child's own events keep their parent attribution, so which events are the turn's own loop
  // (`continuedAfter`) is relative to it.
  agentId: AgentId | null;
  // Additive (M6, *Turn boundaries on this engine*): the engine accepted the turn (its `turn.started` arrived, or it
  // was opened by the engine's own output). A prompt's `user.message` arrives at the write and opens its turn pending
  // (`false`): its bubble shows, it has no divider, and it never receives another turn's events until it starts.
  accepted: boolean;
  // Additive (E1, residue 13): the answers an async ask's steer carried, by askId, on the turn that holds the ask's call
  // (the steer usually runs as a turn of its own). Replaced, never mutated, so an earlier snapshot keeps its own map.
  askSteers?: ReadonlyMap<string, AskAnswer[]>;
  // Additive (P5 O9): how many of `events` the turn held when its session's process exited. The agents of an agents row
  // made from the events before it ended with the process, though no finish of theirs came (derive.ts); ordered by
  // arrival, never by time, since a synthesised exit and the engine's events carry different clocks.
  agentsEndedAt?: number;
  // UX wave U4a (decision 12): its prompt was written while another turn ran or an earlier prompt had not started;
  // derive.ts marks the prompt's row unread while the turn is open, not accepted and not dropped.
  waited?: true;
}

export interface TranscriptUi {
  assistantInk: Set<RowId>; // accepted mod drawings addressed to the human; session-local, never persisted
  expandedTurns: Set<TurnId>;
  collapsedTurns: Set<TurnId>;
  expandedGroups: Set<RowId>;
  expandedCells: Set<string>;
  revealedBoundaries: Set<RowId>;
  // Additive (M5): what the reader did that X3 rows report, so consumers of `rowsOf` read the truth. By receipt row id,
  // the undo state (the receipt's `state`, `canUndo`, `canReapply`); by result reference, the loaded spill (`Spill.state`,
  // `content`).
  receipts: Map<RowId, ReceiptUndo>;
  spills: Map<string, SpillLoad>;
  // Every ui change bumps `version` (the flat list's memo and `withUi`'s order read it). What a turn's rows depend on is
  // narrower (whole-branch review: one click re-derived all 500 turns): `global` bumps for whole-transcript changes
  // (expand all, the snapshot view, a boundary's reveal), and `stamps` holds a per-turn stamp bumped by the toggles,
  // jumps and completions that name that turn. derive.ts memoises a turn's rows on (version, global, its stamp).
  global: number;
  stamps: Map<TurnId, number>;
  version: number;
  // P2-C start (2026-10-09; the P2-C document, Design §7): the owner channel's lane for the session (absent: off, P1's
  // drawing), under which a commentary block with a mark stays in view when its turn folds, as an inked one does; and
  // the view the reader chose (absent: the report while the lane is on).
  ownerLane?: boolean;
  view?: 'report' | 'transcript';
  // P2-C end
  // UX wave U2b (the execution document, Interfaces §C): the to-human view where MAWS draws it. `openStretches`, the
  // stretches the reader opened, by key (`owner/view/mirror.ts`); `tailMessage`, whether the rows the transcript was
  // handed from outside the store hold a message, as `Transcript` reports it; `noTurnFold`, set by the store while the
  // lane is on and the session holds a message (its events, a streaming block, or those outside rows): no turn folds,
  // in either view, and the mirror applies; `modDraws` (the second pull request), the mod draws the view here.
  // `noTurnFold` reaches every turn's rows; the others are read by the mirror's callers. `heldMessage`: a message stood
  // among the loaded events while the view was in force, which keeps it so while older history waits unloaded.
  openStretches?: Set<string>;
  tailMessage?: boolean;
  noTurnFold?: boolean;
  modDraws?: boolean;
  heldMessage?: true;
  // UX wave U3 (UC-3; the U3a document, Interfaces F): the target of the tab's last jump (`jumpTo`, the cell jump,
  // `jumpToMessage`), each replacing the last; absent before the first. Where a mod draws a fold MAWS cannot open, the
  // row or cell it names asks no mod's site and MAWS draws it; U2 reads it for its own asks and may clear it by its rule.
  revealed?: RowId | CellId;
  // UX wave U1b (the U1b document, Interfaces §B; decision 2): the calls whose row holds a waiting form, as the session's
  // list says them (`setWaitingForms`); absent: none. A `question`, `ask` or `plan` row carries `waiting` exactly while its
  // call is here, so every fold decides from the row alone.
  waitingForms?: ReadonlySet<ToolUseId>;
}

// A receipt's undo state, driven by the view through the RewindInterface: the dry run's answer (asked once per
// receipt), whether the interface offers Reapply, and the last failure.
export interface ReceiptUndo {
  state: 'applied' | 'undoing' | 'undone' | 'reapplying';
  check: { ok: boolean; reason: string | null } | 'pending' | null; // null: not asked yet
  reapply: boolean;
  error: string | null;
}
export const RECEIPT_APPLIED: ReceiptUndo = { state: 'applied', check: null, reapply: false, error: null };

// A spilled result the reader asked for: its load state, the content once loaded, and why a load failed.
export interface SpillLoad {
  state: Spill['state'];
  content: string | null;
  error: string | null;
  resume?: false | ((spill: Spill) => Promise<string>) | null; // X10: refused, interrupted, or an ordinary local load
}

// What a turn did whatever the reader disclosed (the activity projection's per-turn part, model/activity.ts), computed
// by the same per-turn derivation as its rows and memoised beside them.
export interface TurnWork {
  files: { path: string; use: 'read' | 'edited'; at: string; edit: Extract<CellDetail, { kind: 'edit' }> | null }[]; // one entry per completed use, first-seen order: Read and NotebookRead calls read (a search scope is no file), files calls edited (with the edit cell's own detail)
  tools: { name: string; category: ToolCategory; at: string; url: string | null; mcp: { server: string; tool: string } | null }[]; // one entry per tool use, each under its own name
  subagents: (SubagentRef & { status: SubagentStatus })[]; // one per child, with its own status
}

export interface MemoEntry {
  version: number;
  uiVersion: number; // the ui's `global` when derived
  uiStamp: number; // the turn's own ui stamp when derived
  rows: Row[];
  messages: Row[]; // its message rows, those a fold leaves out of `rows` included
  work: TurnWork;
  overlay?: { receipts: TranscriptUi['receipts']; spills: TranscriptUi['spills']; rows: Row[] }; // the reader state laid over `rows` (derive.ts)
  agents?: { read: AgentLookup | undefined }; // present when `rows` read the host's agent lookup: the one they read
  waits?: { read: AgentWaits | undefined; of: readonly string[] }; // present when `rows` name agents: the waits they read, and whose
  fates?: { read: FateLookup | undefined; of: readonly string[] }; // RW10 G7: present when `rows` sent messages: the lookup they read, and its keys for them
}

// The agents the host knows beyond the loaded turns, by every task id, agent id and real name a message may address one
// with (MAWS: the session's task graph, transcript/view/agent-lookup.ts; the desk: its own tree). A message row names an
// agent from it only when no loaded turn launched one by that key. Replaced, never mutated: a turn whose rows read it
// re-derives when it changes (derive.ts, rowsOfTurn).
export type AgentLookup = ReadonlyMap<string, SubagentRef>;
/** The agents at work though their own turn is over, each waiting on work it started, by task id, with the words for it:
 *  the host's fact, since the events say that such an agent finished. */
export type AgentWaits = ReadonlyMap<string, string>;

export interface HiddenBranch {
  fromTurn: TurnId;
  rows: number;
  turns: TurnId[];
}

export interface TranscriptState {
  /** RW10 G13: this launch's earlier events are witnesses only. A page starts a new fold with its own from. */
  from?: { seq: number; idx: number; launchId?: string };
  sessionId: SessionId | null;
  agentId: AgentId | null; // set for a child transcript
  turns: Map<TurnId, TurnState>;
  order: TurnId[];
  loose: SessionEvent[]; // events outside any turn (boundaries between turns, process exit, reconnects)
  hidden: (HiddenBranch & { branches: Map<RowId, HiddenBranch> }) | null; // all hidden turns (for row muting), with each rewind boundary’s own branch; fromTurn is the latest target
  pending: Map<RequestId, SessionEvent>; // unresolved requests (U2's groupInput reads them; UX wave U1b: no row is made from them)
  seen: Set<EventId>; // every applied event id
  echoUuids: Set<MessageUuid>; // uuids of bash_echo messages, so a turn.started naming one is dropped
  ui: TranscriptUi;
  // Additive internals. `current` is the open turn receiving unrouted events. `placement` puts each loose event after
  // a turn. The registries below are append-only and shared along the lineage, like `seen`: states form one lineage
  // (every returned state stays a valid, readable snapshot; applying events to a state that is not the lineage's
  // latest throws, since a fork would read registries its predecessor never filled; M2 review ruling).
  current: TurnId | null;
  cwd: string | null; // additive (debt wave 4): the session's working directory, from its latest session.started or session.init
  // Additive (R1): each plugin's pinned status line (`plugin.status`), the most recently set last; '' removes a plugin's
  // line, and the session's process exiting removes them all (the plugins ran in it). A new map on every change.
  pluginStatus: ReadonlyMap<string, PluginStatus>;
  placement: Map<EventId, TurnId | null>;
  // `pluginIssues` (R1): the load issues already retained, by plugin, level and message, so an issue every init repeats
  // makes one notice per session.
  // `arrivals` (UX wave U3, decision 8): the arrival-bearing synthetic message placed under each uuid (the one whose
  // line is drawn) and the turn holding it, or null when it is kept loose (no turn was open for it), so a later one under
  // the same uuid takes that one out (one arrival per uuid). `endArrivals` (the whole-branch review's finding 3, its
  // handover round): the uuids of the arrivals placed that tell a task's end (taskEndArrived). `answers` (UX wave U1b,
  // Interfaces §B): the delivered answer of each asynchronous question the sminos ask asked, by its call, the latest
  // delivery standing, whatever turn it reached the agent in and whether or not the call is loaded yet. `sheet` (the
  // question sheet's C3 M5, §I): which sheet call holds each question's line now, and each question's outcome. `given`
  // (RW6): every row of the transcript's own that an event named, kept or not, with its newest event's time
  index: { given: Map<MessageUuid, string>; toolUses: Map<ToolUseId, TurnId>; tasks: Map<TaskId, TurnId>; requests: Map<RequestId, TurnId>; hooks: Map<string, TurnId>; messages: Map<MessageUuid, TurnId>; pluginIssues: Set<string>; arrivals: Map<MessageUuid, { turn: TurnId | null; event: EventId }>; endArrivals: Map<TaskId, Set<MessageUuid>>; answers: Map<ToolUseId, { summary: string; dismissed: boolean }>; ends: Map<string, TaskEnd>; reports: Map<string, AgentReport>; sheet: SheetIndex };
  memo: Map<TurnId, MemoEntry>;
  lineage: { latest: TranscriptState | null };
  // E3 start: where each side thread's row lives (Design §5): the turn its first event landed in, or, for one that
  // landed outside any turn, that event (whose placement says where). Created on the first side-thread event and shared
  // along the lineage, append-only, like `index`.
  sideThreads?: Map<AppSessionId, SideThreadOwner>;
  // E3 end
  cut: CutEvents | null; // RW5: the events held light, as an opening carried them; null for a history that came whole
  agents?: AgentLookup; // the host's agent lookup (withAgents); absent: none supplied
  waits?: AgentWaits; // the host's too (withAgents); absent: no agent waits
  fates?: FateLookup; // RW10 G7: what the session's machine knows since of its messages (withFates); absent: nothing
}

// Tool rows (spec 2026-12-23): how a background task ended, by its task's id and by the call that started it, from the
// arrival that told the agent, whatever turn it reached it in; a call not loaded yet finds it when its page comes
export type { TaskEnd } from '@shared/transcript/cells';
// What an agent of this session reported when it handed its work back, by its id: the latest stands
export interface AgentReport { text: string; at: string }

// E3
export type SideThreadOwner = { turn: TurnId } | { loose: EventId };

// R1: a plugin's pinned line and when it was set.
export interface PluginStatus {
  text: string;
  at: string;
}

export function createState(sessionId: SessionId | null, agentId: AgentId | null, from?: TranscriptState['from']): TranscriptState {
  return {
    ...(from && { from }),
    sessionId, agentId, turns: new Map(), order: [], loose: [], hidden: null, pending: new Map(), seen: new Set(), echoUuids: new Set(),
    ui: { assistantInk: new Set(), expandedTurns: new Set(), collapsedTurns: new Set(), expandedGroups: new Set(), expandedCells: new Set(), revealedBoundaries: new Set(), receipts: new Map(), spills: new Map(), global: 0, stamps: new Map(), version: 0 },
    current: null, cwd: null, pluginStatus: new Map(), placement: new Map(),
    index: { given: new Map(), toolUses: new Map(), tasks: new Map(), requests: new Map(), hooks: new Map(), messages: new Map(), pluginIssues: new Set(), arrivals: new Map(), endArrivals: new Map(), answers: new Map(), ends: new Map(), reports: new Map(), sheet: emptySheetIndex() },
    memo: new Map(),
    lineage: { latest: null },
    cut: null,
  };
}

// A new state with the reader's expansion state replaced (the store's toggles). It joins the lineage as its latest, so
// later batches apply to it; `ui.version` must only grow, since derive.ts memoises rows on it.
export function withUi(state: TranscriptState, ui: TranscriptUi): TranscriptState {
  if (state.lineage.latest !== null && state.lineage.latest !== state) throw new Error('withUi: this state is not its lineage’s latest');
  if (ui.version <= state.ui.version) throw new Error('withUi: ui.version must grow');
  const next = { ...state, ui };
  state.lineage.latest = next;
  return next;
}

// A new state with the reader's receipt undo state or spill loads replaced. They are laid over the derived rows rather
// than derived with them, so the ui version stays and only the turn they touch is rebuilt (derive.ts, rowsOfTurn); the
// maps must be new objects, since the overlay memo compares them by reference. Joins the lineage like `withUi`.
export function withReaderState(state: TranscriptState, patch: Partial<Pick<TranscriptUi, 'receipts' | 'spills'>>): TranscriptState {
  if (state.lineage.latest !== null && state.lineage.latest !== state) throw new Error('withReaderState: this state is not its lineage’s latest');
  const next = { ...state, ui: { ...state.ui, ...patch } };
  state.lineage.latest = next;
  return next;
}

// A new state with the host's agent lookup and waits replaced (the same ones return the state itself). Only the turns
// whose rows read the lookup, or name an agent whose wait changed, re-derive (derive.ts, rowsOfTurn). Joins the lineage like `withUi`.
export function withAgents(state: TranscriptState, agents: AgentLookup | undefined, waits?: AgentWaits): TranscriptState {
  if (state.agents === agents && state.waits === waits) return state;
  if (state.lineage.latest !== null && state.lineage.latest !== state) throw new Error('withAgents: this state is not its lineage’s latest');
  const next = { ...state, agents, waits };
  state.lineage.latest = next;
  return next;
}

// RW10 G13: a state nothing is folded into yet, for the events of a launch held from this place on. Joins the lineage like `withUi`.
export function withFrom(state: TranscriptState, from: TranscriptState['from']): TranscriptState {
  if (state.from === from) return state;
  if (state.lineage.latest !== null && state.lineage.latest !== state) throw new Error('withFrom: this state is not its lineage’s latest');
  const next = { ...state, from };
  state.lineage.latest = next;
  return next;
}
// RW10 G7: the same for what became of the messages sent; only the turns that sent one whose entry changed re-derive.
export function withFates(state: TranscriptState, fates: FateLookup | undefined): TranscriptState {
  if (state.fates === fates) return state;
  if (state.lineage.latest !== null && state.lineage.latest !== state) throw new Error('withFates: this state is not its lineage’s latest');
  const next = { ...state, fates };
  state.lineage.latest = next;
  return next;
}

export const blockIdentityOf = (apiMessageId: ApiMessageId, blockIndex: number) => `${apiMessageId}:${blockIndex}`;
export const isEngineOrigin = (origin: string | null) => origin !== null && origin !== 'human';
// *Turn origin*: positive evidence only; `peer` is its own value, any other non-human origin is the engine's.
export const originOf = (origin: string | null): TurnOrigin => (origin === 'peer' ? 'peer' : isEngineOrigin(origin) ? 'engine' : 'human');

const BLOCK_TYPES = new Set(['text', 'thinking', 'tool_use']);
const blockTypeOf = (type: string): LiveBlock['blockType'] | null => (BLOCK_TYPES.has(type) ? (type as LiveBlock['blockType']) : null);
const blockContent = (block: { type: string; text?: unknown; thinking?: unknown }) => stripAnsi(String(block.type === 'text' ? (block.text ?? '') : (block.thinking ?? '')));
const liveRowId = (type: LiveBlock['blockType'], api: ApiMessageId, index: number): RowId =>
  type === 'text' ? rowId.text(api, index) : type === 'thinking' ? rowId.think(api, index) : (`tooluse:${blockIdentityOf(api, index)}` as RowId);

// The reduction over one batch: a shallow copy of the state whose turns are cloned on first touch and whose order,
// loose list and pending map are copied on first write, so a batch of deltas leaves every other reference intact and
// derive.ts can hand back the same flat row array.
class Batch {
  readonly state: TranscriptState;
  private touched = new Set<TurnId>();
  private childLists = new Set<SessionEvent[]>();
  private owned = { order: false, loose: false, pending: false };

  textAppends = 0; // perf-under-load M5a: the events that only added text to a block already streaming

  constructor(previous: TranscriptState) {
    if (previous.lineage.latest !== null && previous.lineage.latest !== previous) {
      throw new Error('applyEvents: this state is not its lineage’s latest; states form one lineage and forking is unsupported');
    }
    this.state = { ...previous, turns: new Map(previous.turns) };
    previous.lineage.latest = this.state;
  }

  order(): TurnId[] {
    if (!this.owned.order) {
      this.state.order = [...this.state.order];
      this.owned.order = true;
    }
    return this.state.order;
  }

  pending(): Map<RequestId, SessionEvent> {
    if (!this.owned.pending) {
      this.state.pending = new Map(this.state.pending);
      this.owned.pending = true;
    }
    return this.state.pending;
  }

  touch(id: TurnId): TurnState {
    const turn = this.state.turns.get(id)!;
    if (this.touched.has(id)) return turn;
    const clone: TurnState = { ...turn, events: [...turn.events], children: new Map(turn.children), live: new Map(turn.live) };
    this.state.turns.set(id, clone);
    this.touched.add(id);
    return clone;
  }

  // Clone a child's list on its first append in this batch, then append behind that immutable boundary.
  pushChild(turn: TurnState, parent: ToolUseId, event: SessionEvent): void {
    let list = turn.children.get(parent);
    if (!list || !this.childLists.has(list)) {
      list = list ? [...list] : [];
      turn.children.set(parent, list);
      this.childLists.add(list);
    }
    list.push(event);
    turn.version += 1;
  }

  current(): TurnState | null {
    return this.state.current === null ? null : this.touch(this.state.current);
  }

  open(id: TurnId, origin: TurnOrigin, at: string, accepted = true): TurnState {
    const turn: TurnState = { id, origin, state: 'open', startedAt: at, endedAt: null, events: [], children: new Map(), live: new Map(), ended: null, version: 0, lastApiMessageId: null, closedBy: null, closedCause: null, agentId: this.state.agentId, accepted };
    this.state.turns.set(id, turn);
    this.order().push(id);
    this.touched.add(id);
    if (this.state.current === null) this.state.current = id;
    return turn;
  }

  // Append a retained event to a turn and mark the turn structurally changed.
  push(turn: TurnState, event: SessionEvent, bump = true): void {
    turn.events.push(event);
    if (bump) turn.version += 1;
  }

  loose(event: SessionEvent, placed = true): void {
    this.looseList().push(event);
    if (placed) this.state.placement.set(event.id, this.state.order.at(-1) ?? null);
  }

  private looseList(): SessionEvent[] {
    if (!this.owned.loose) {
      this.state.loose = [...this.state.loose];
      this.owned.loose = true;
    }
    return this.state.loose;
  }

  // The turn receiving an event that names nothing routable: the current turn, else a turn opened for it.
  currentOrOpen(event: SessionEvent): TurnState {
    return this.current() ?? this.open(turnIdOf.ofEvent(event.id), 'human', event.at);
  }

  close(turn: TurnState, ended: Event<'turn.ended'>): void {
    turn.state = 'closed';
    turn.ended = ended;
    turn.endedAt = ended.at;
    this.closeBlocks(turn, ended.at);
    if (originOf(ended.origin) !== 'human') turn.origin = originOf(ended.origin);
    this.push(turn, ended);
    this.advance(turn.id);
  }

  // A pending prompt the engine took into the running turn (`priority: 'next'`): the pending turn leaves `order` and
  // `turns`, its retained events (the prompt's message) join the running turn at this point, so its bubble renders
  // there in event order as a steer, and its uuid names the running turn, so the result naming both closes it.
  fold(pending: TurnState, into: TurnId): void {
    if (!this.state.order.includes(pending.id)) return; // hidden by a rewind: it stays in its hidden branch, unfolded
    const target = this.touch(into);
    for (const event of pending.events) {
      this.push(target, event);
      if (event.kind === 'user.message' && event.messageUuid !== null) this.state.index.messages.set(event.messageUuid, into);
    }
    const order = this.order();
    order.splice(order.indexOf(pending.id), 1);
    this.state.turns.delete(pending.id);
    for (const [eventId, placed] of this.state.placement) if (placed === pending.id) this.state.placement.set(eventId, into);
  }

  // *Local-command and interrupt-marker messages*, on disk: C4's backfill gives the marker (an ordinary user record) a
  // turn.started of its own before its message, which closed the interrupted turn as completed and opened a turn for
  // the marker. When the marker's message arrives and that turn holds nothing but its start, the marker turn goes (out
  // of `order` and `turns`, loose placements re-pointed), the marker is retained on the turn before it, and that turn,
  // closed without a turn.ended of its own, reads stopped. Returns whether it folded.
  foldMarkerBack(marker: Event<'user.message'>): boolean {
    if (marker.messageUuid === null) return false;
    const id = turnIdOf.ofMessage(marker.messageUuid);
    const own = this.state.turns.get(id);
    const at = this.state.order.indexOf(id);
    if (!own || own.state !== 'open' || at < 1 || own.events.some((event) => event.kind !== 'turn.started')) return false;
    const before = this.state.order[at - 1];
    if (this.state.turns.get(before)!.state !== 'closed') return false;
    this.order().splice(at, 1);
    this.state.turns.delete(id);
    for (const [eventId, placed] of this.state.placement) if (placed === id) this.state.placement.set(eventId, before);
    if (this.state.current === id) this.state.current = null;
    const interrupted = this.touch(before);
    this.push(interrupted, marker);
    if (interrupted.ended === null) interrupted.closedBy = 'stopped';
    return true;
  }

  // A pending prompt the engine dropped before it started: its turn closes without work, the lifecycle event retained
  // (derive.ts reads it to mark the bubble dropped).
  drop(turn: TurnState, lifecycle: Event<'command.lifecycle'>): void {
    turn.state = 'closed';
    turn.endedAt = lifecycle.at;
    this.push(turn, lifecycle);
    this.advance(turn.id);
  }

  // A turn closed without a turn.ended of its own (not retained: no row of its own): a child transcript's turn at the
  // parent's report that the child ended, and a session's turn the engine never ended (its process exited, or C4's
  // backfill shows the next prompt starting with no turn_duration for this one).
  closeUnended(turn: TurnState, outcome: 'completed' | 'failed' | 'stopped', at: string, cause: 'crash' | null = null): void {
    turn.state = 'closed';
    turn.closedBy = outcome;
    turn.closedCause = cause;
    turn.endedAt = at;
    this.closeBlocks(turn, at);
    turn.version += 1;
    this.advance(turn.id);
  }

  // UX wave U3 (decision 6): a turn the engine opened that held nothing leaves `order` and `turns`, as a marker's own turn
  // does (foldMarkerBack): loose events placed after it follow the turn before it, and the next accepted open turn
  // becomes current.
  discard(id: TurnId): void {
    const at = this.state.order.indexOf(id);
    if (at >= 0) this.order().splice(at, 1);
    this.state.turns.delete(id);
    const before = at > 0 ? this.state.order[at - 1]! : null;
    for (const [eventId, placed] of this.state.placement) if (placed === id) this.state.placement.set(eventId, before);
    if (this.state.current === id) this.state.current = this.state.order.slice(Math.max(at, 0)).find((next) => this.state.turns.get(next)!.state === 'open' && this.state.turns.get(next)!.accepted) ?? null;
  }

  // UX wave U4a (decision 32 c): the one message the engine wrote from several waiting prompts (`joined`, the first of
  // them first) takes the first one's place, the opening row of its turn, under its own uuid; the others' bubbles leave
  // their turns, and a pending turn of their own left empty goes. False when the first is not placed here.
  join(message: Event<'user.message'>, joined: readonly MessageUuid[]): boolean {
    const { messages } = this.state.index;
    const into = messages.get(joined[0]!);
    const promptAt = (turn: TurnState, uuid: MessageUuid) => turn.events.findIndex((event) => event.kind === 'user.message' && event.messageUuid === uuid && !event.isSynthetic && event.id !== message.id);
    if (into === undefined || !this.state.turns.has(into)) return false;
    const first = promptAt(this.state.turns.get(into)!, joined[0]!);
    if (first < 0) return false;
    const target = this.touch(into);
    target.events[first] = message;
    target.version += 1;
    for (const uuid of [...joined.slice(1), message.messageUuid!]) {
      const where = messages.get(uuid);
      messages.set(uuid, into);
      if (where === undefined || !this.state.turns.has(where)) continue;
      const at = promptAt(this.state.turns.get(where)!, uuid);
      if (at < 0) continue;
      const turn = this.touch(where);
      turn.events.splice(at, 1);
      if (turn.agentsEndedAt !== undefined && at < turn.agentsEndedAt) turn.agentsEndedAt -= 1;
      turn.version += 1;
      if (where !== into && turn.events.length === 0 && !turn.accepted) this.discard(where);
    }
    return true;
  }

  // UX wave U3 (decision 8): the arrival-bearing synthetic message placed under `uuid` leaves the turn holding it, which
  // derives again, or the loose events; one kept under the same uuid that drew nothing (decision 20) stays. A count of
  // the turn's events taken at the process's exit keeps its meaning.
  takeOutArrival(uuid: MessageUuid): void {
    const placed = this.state.index.arrivals.get(uuid);
    this.state.index.arrivals.delete(uuid);
    if (placed === undefined) return;
    if (placed.turn === null) {
      const loose = this.state.loose.findIndex((event) => event.id === placed.event);
      if (loose < 0) return;
      const [event] = this.looseList().splice(loose, 1);
      if (event?.kind === 'user.message') this.endsChanged(event);
      return;
    }
    if (!this.state.turns.has(placed.turn)) return;
    const at = this.state.turns.get(placed.turn)!.events.findIndex((event) => event.id === placed.event);
    if (at < 0) return;
    const turn = this.touch(placed.turn);
    const [event] = turn.events.splice(at, 1);
    if (turn.agentsEndedAt !== undefined && at < turn.agentsEndedAt) turn.agentsEndedAt -= 1;
    turn.version += 1;
    if (event?.kind === 'user.message') this.endsChanged(event);
  }

  // The whole-branch review's finding 3 (handover round): a task end arrival placed or taken out changes whether its
  // task's older-host line is drawn (taskEndArrived), so the turn holding that task derives again.
  endsChanged(event: Event<'user.message'>): void {
    for (const taskId of endedTasks(event)) {
      const owner = this.state.index.tasks.get(taskId);
      if (owner !== undefined && this.state.turns.has(owner)) this.touch(owner).version += 1;
    }
  }

  // UX wave U3 (decision 21): a turn closed without a turn.ended of its own (by the process's exit or a later turn's
  // start) loses the task lines the host placed at its head: placed when the turn opened, they were provisional until its
  // result, which will not come. A line a frame or a row made stays. The head ends where the derivation's does (head.ts).
  dropProvisional(turn: TurnState): void {
    const drop: number[] = [];
    for (const [at, event] of turn.events.entries()) {
      const role = headRole(event, turn.id);
      if (role === 'work') break;
      if (role === 'arrival' && event.kind === 'user.message' && isHostMade(event) && carriedOf(event.arrival).some((entry) => entry.class === 'task')) drop.push(at);
    }
    if (drop.length === 0) return;
    for (const at of drop.reverse()) {
      const [event] = turn.events.splice(at, 1);
      if (event?.kind === 'user.message' && event.messageUuid !== null && this.state.index.arrivals.get(event.messageUuid)?.event === event.id) this.state.index.arrivals.delete(event.messageUuid);
      if (turn.agentsEndedAt !== undefined && at < turn.agentsEndedAt) turn.agentsEndedAt -= 1;
      if (event?.kind === 'user.message') this.endsChanged(event);
    }
    turn.version += 1;
  }

  private closeBlocks(turn: TurnState, at: string): void {
    for (const [id, block] of turn.live) {
      if (!block.completed) turn.live.set(id, { ...block, completed: true, completedAt: at });
    }
  }

  // After a turn closes, the next accepted open turn in order becomes current; a pending prompt waits for its own
  // `turn.started`, so the events in between (an engine-initiated turn among them) never land in it.
  advance(closed: TurnId): void {
    if (this.state.current !== closed) return;
    const from = this.state.order.indexOf(closed) + 1;
    const next = this.state.order.slice(from).find((id) => this.state.turns.get(id)!.state === 'open' && this.state.turns.get(id)!.accepted);
    this.state.current = next ?? null;
  }

  // W1: every prompt waiting for its turn (open and not accepted, a hidden one too: rowsOf derives it) is derived again.
  rederiveWaiting(): void {
    for (const [id, turn] of [...this.state.turns]) if (turn.state === 'open' && !turn.accepted) this.touch(id).version += 1;
  }
}

// W1: the turn the engine is running: the current turn while it is open and accepted. A prompt waiting for its turn
// reads as waiting at the next step only while one runs (derive.ts), so a batch that changes it (a turn starting or
// closing) re-derives every waiting turn.
export function runningTurn(state: TranscriptState): TurnId | null {
  const turn = state.current === null ? undefined : state.turns.get(state.current);
  return turn !== undefined && turn.state === 'open' && turn.accepted ? turn.id : null;
}

// RW10 G13: of a launch held from a place on
const witnessIn = ({ from }: TranscriptState) => (event: SessionEvent): boolean => from !== undefined && beforePlace(event, from);

export function applyEvents(previous: TranscriptState, events: SessionEvent[]): TranscriptState {
  const batch = new Batch(previous);
  const { state } = batch;
  const running = runningTurn(state);
  let structural = false; // perf-under-load M5a: anything but text added to a block already streaming
  const light: SessionEvent[] = []; // RW5
  for (const event of events) {
    if (state.seen.has(event.id)) continue;
    state.seen.add(event.id);
    if ('messageUuid' in event && event.messageUuid !== null && (event.parentToolUseId === null || state.agentId !== null)) state.index.given.set(event.messageUuid, event.at);
    if (isUnread(event) || isHead(event)) light.push(event);
    const appends = batch.textAppends;
    if (event.parentToolUseId !== null && state.agentId === null) applyChild(batch, event);
    else apply(batch, event);
    if (batch.textAppends === appends) structural = true;
  }
  if (runningTurn(state) !== running) {
    batch.rederiveWaiting();
    structural = true;
  }
  state.cut = withCut(state.cut, light, witnessIn(state));
  if (!structural) shapes.set(state, shapeOf(previous));
  return state;
}

/**
 * RW5: a new state with each light event it holds that `events` names replaced by the one given, by id: its whole form,
 * or its head. A light event and its whole make the same state but for the texts cut (src/shared/host/light-launch.test.ts),
 * so what changes is the event where it stands, and the words the reducer keeps of one: a block's text, how a task ended,
 * an agent's report. Joins the lineage like `applyEvents`; an event the state does not hold light is passed by.
 */
export function replaceEvents(previous: TranscriptState, events: readonly SessionEvent[]): TranscriptState {
  if (previous.cut === null) return previous;
  const given = new Map(events.map((event) => [event.id, event]));
  const batch = new Batch(previous);
  const { state } = batch;
  const replaced: { was: SessionEvent; now: SessionEvent }[] = [];
  // the list with its light events replaced, or null when it holds none of them
  const within = (list: readonly SessionEvent[]): SessionEvent[] | null => {
    let out: SessionEvent[] | null = null;
    list.forEach((was, at) => {
      const now = isLight(was) ? given.get(was.id) : undefined;
      if (now === undefined) return;
      (out ??= [...list])[at] = now;
      replaced.push({ was, now });
    });
    return out;
  };
  for (const { id } of [...state.turns.values()]) {
    const { events: own, children, ended } = state.turns.get(id)!;
    const from = replaced.length;
    const list = within(own);
    const lists = [...children].map(([call, held]) => [call, within(held)] as const).filter(([, held]) => held !== null);
    if (replaced.length === from) continue;
    const turn = batch.touch(id);
    if (list !== null) turn.events = list;
    for (const [call, held] of lists) turn.children.set(call, held!);
    if (ended !== null) turn.ended = (given.get(ended.id) as typeof ended | undefined) ?? ended;
    for (const [key, block] of turn.live) {
      const whole = block.completeEventId === null ? undefined : given.get(block.completeEventId);
      if (whole?.kind !== 'assistant.block.complete' || block.blockType === 'tool_use') continue;
      turn.live.set(key, { ...block, buffer: blockContent(whole.block), ...(block.blockType === 'text' && { sourceText: String(whole.block.text ?? '') }) });
    }
    turn.version += 1;
  }
  const loose = within(state.loose);
  if (loose !== null) state.loose = loose;
  for (const [request, event] of state.pending) if (isLight(event) && given.has(event.id)) batch.pending().set(request, given.get(event.id)!);
  for (const { was, now } of replaced) {
    if (was.kind === 'user.message' && now.kind === 'user.message') rejoinEnds(batch, was, now);
    if (was.kind === 'subagent.message' && now.kind === 'subagent.message' && now.fromAgentId !== null && state.index.reports.get(now.fromAgentId)?.at === now.at) noteReport(batch, now);
  }
  const { unread, heads, witnesses } = previous.cut;
  const read = (ids: ReadonlySet<EventId>) => new Set([...ids].filter((id) => !given.has(id)));
  state.cut = withCut({ unread: read(unread), heads: read(heads), witnesses: read(witnesses) }, [...given.values()].filter((event) => unread.has(event.id) || heads.has(event.id) || witnesses.has(event.id)), witnessIn(state));
  return state;
}

// perf-under-load M5a (board 951): the open turn's re-render scope. A batch that only adds text to blocks already
// streaming changes no row's structure: no row appears or goes, no event is retained, the reader's state is the same.
// `shapeOf` answers, for such a state, the earliest state of the run of batches like it, and for any other state the
// state itself. Every field of the shape equals the state's except three things a text-only batch moves: the streaming
// blocks' text (their `live` buffers and `sourceText`), the `seen` ids, and the turn's `lastApiMessageId` (a delta to an
// existing block writes its message id there before it counts as text; only the reducer reads it, from the latest
// state, to fill a later delta's missing id). So a row
// that reads the state's structure can read its shape and is not drawn again by each delta; the streaming row reads
// its text itself (`liveBuffer`, `deliveredSource`). A state made by `withUi`, `withReaderState` or `withAgents` is
// its own shape.
const shapes = new WeakMap<TranscriptState, TranscriptState>();
export function shapeOf(state: TranscriptState): TranscriptState {
  return shapes.get(state) ?? state;
}

function applyChild(batch: Batch, event: SessionEvent): void {
  const parent = toolUseOf(event.parentToolUseId!);
  const owner = batch.state.index.toolUses.get(parent) ?? batch.state.current;
  if (owner === null || owner === undefined) return batch.loose(event, false);
  const turn = batch.touch(owner);
  batch.pushChild(turn, parent, event);
}

function apply(batch: Batch, event: SessionEvent): void {
  const { state } = batch;
  const { index } = state;
  const routed = (id: TurnId | undefined | null): TurnState | null => (id === undefined || id === null ? batch.current() : batch.touch(id));
  const pushRouted = (id: TurnId | undefined | null, bump = true): boolean => {
    const turn = routed(id);
    if (!turn) return false;
    batch.push(turn, event, bump);
    return true;
  };

  switch (event.kind) {
    case 'turn.started': {
      if (event.userMessageUuid !== null && state.echoUuids.has(event.userMessageUuid)) return;
      const id = event.userMessageUuid === null ? turnIdOf.ofEvent(event.id) : turnIdOf.ofMessage(event.userMessageUuid);
      const existing = state.turns.get(id);
      if (existing) {
        // *Turn boundaries on this engine*: the started of a pending prompt opens its turn in place when no turn is
        // open (no second turn, no second user row; it gains its divider and receives the engine's output), and folds
        // the prompt into the open turn when one is (`priority: 'next'`: taken at the next tool boundary).
        if (existing.accepted || existing.state !== 'open') return;
        let running = state.current === null ? null : state.turns.get(state.current)!;
        if (running !== null && running.id !== id && heldNothing(running)) { // UX wave U3 (decision 6): no turn, so nothing to fold into
          batch.discard(running.id);
          running = null;
        }
        if (running !== null && running.id !== id && running.state === 'open' && running.accepted) return batch.fold(existing, running.id);
        // Run order over write position: if a turn opened after this prompt was written and has run since, the
        // prompt's turn moves to the end of `order` as it starts (with nothing in between it stays where written).
        const order = state.order.indexOf(id);
        if (order >= 0 && state.order.slice(order + 1).some((later) => state.turns.get(later)!.accepted)) {
          const moved = batch.order();
          moved.splice(order, 1);
          moved.push(id);
        }
        const turn = batch.touch(id);
        turn.accepted = true;
        turn.startedAt = event.at;
        if (originOf(event.origin) !== 'human') turn.origin = originOf(event.origin);
        batch.push(turn, event);
        const current = state.current === null ? null : state.turns.get(state.current)!;
        if (current === null || !current.accepted) state.current = id;
        return;
      }
      // A turn.started for a prompt with no pending turn: the engine runs this turn now, so a turn it left open ends
      // here (C4's backfill writes turn.ended only from system/turn_duration, which SDK-entrypoint sessions never
      // write and an interrupted turn lacks). It reads stopped only on interrupt evidence the turn retains, else
      // completed; a waiting prompt stays pending.
      // UX wave U3: an engine turn that held nothing is no turn (decision 6), and is replaced; one that held something
      // loses the task lines the host placed at its head, which its own result would have settled (decision 21)
      const previous = state.current === null ? null : state.turns.get(state.current)!;
      if (previous !== null && previous.state === 'open' && previous.accepted) {
        const closing = batch.touch(previous.id);
        batch.dropProvisional(closing);
        if (heldNothing(closing)) batch.discard(closing.id);
        else batch.closeUnended(closing, wasInterrupted(previous) ? 'stopped' : 'completed', event.at);
      }
      const turn = batch.open(id, originOf(event.origin), event.at);
      const current = state.current === null ? null : state.turns.get(state.current)!;
      if (current === null || !current.accepted) state.current = id;
      batch.push(turn, event);
      return;
    }
    case 'turn.ended': {
      if (event.isEchoReceipt) return batch.loose(event, false);
      const turnOf = (uuid: MessageUuid) => state.turns.get(turnIdOf.ofMessage(uuid)) ?? (index.messages.has(uuid) ? state.turns.get(index.messages.get(uuid)!) : undefined);
      // The interrupt marker can close the turn before its result arrives. Keep that result (and its accounting)
      // on the turn it names, even if another prompt has started meanwhile.
      const named = event.userMessageUuids.map(turnOf).find((turn) => turn?.state === 'open' || (turn?.closedBy === 'stopped' && turn.ended === null));
      // A named end older than a sparse window isn't the running turn's.
      if (state.from && !named && event.userMessageUuids.length > 0) return batch.loose(event, false);
      // Engine-initiated results have no user UUIDs (pass3/p2-c3-subagent-ask seq 214). With no current turn,
      // the latest marker-stopped turn still awaits that result; do not discard its accounting as a loose event.
      const interrupted = state.current === null && event.userMessageUuids.length === 0 ? state.order.findLast((id) => {
        const candidate = state.turns.get(id)!;
        return candidate.closedBy === 'stopped' && candidate.ended === null && wasInterrupted(candidate);
      }) : undefined;
      const turn = named ? batch.touch(named.id) : interrupted !== undefined ? batch.touch(interrupted) : batch.current();
      if (!turn) return batch.loose(event, false);
      // UX wave U3 (decision 6): an engine turn whose end says it ran nothing and that held nothing is no turn (the empty
      // turn the engine reports after an idle hand-back); its end is kept loose, as an echo's receipt is
      if (event.numTurns === 0 && heldNothing(turn)) {
        batch.discard(turn.id);
        return batch.loose(event, false);
      }
      batch.close(turn, event);
      return;
    }
    case 'command.lifecycle': {
      // *Turn boundaries on this engine*: a cancel naming a pending prompt drops it (its bubble reads Not sent) and
      // closes its turn without work. Naming a turn the engine accepted, or one already closed, it changes nothing.
      // A `started` naming a pending prompt while an accepted turn runs folds it into that turn (`priority: 'next'`):
      // C3 adds the uuid to the open turn and emits no turn.started for it. With no turn running, the turn.started
      // that follows opens it.
      const pending = state.turns.get(turnIdOf.ofMessage(event.commandUuid));
      if (!pending || pending.accepted || pending.state !== 'open') return;
      if (event.state === 'started') {
        const running = state.current === null ? null : state.turns.get(state.current)!;
        if (running !== null && running.id !== pending.id && running.state === 'open' && running.accepted) batch.fold(pending, running.id);
        return;
      }
      if (event.state !== 'cancelled' && event.state !== 'discarded' && event.state !== 'refused') return;
      batch.drop(batch.touch(pending.id), event);
      return;
    }
    case 'user.message': {
      if (event.origin === 'bash_echo') {
        if (event.messageUuid !== null) state.echoUuids.add(event.messageUuid);
        return;
      }
      // W1 (A5): a synthetic one is the engine's `<local-command-caveat>` for the model (a meta record on disk, never on
      // the wire), which falls through to the synthetic rule below: retained, no row
      if (event.bash !== null || (isLocalCommand(event.origin, event.content) && !event.isSynthetic)) {
        if (!pushRouted(null)) batch.loose(event); // a bash or local_command row; never a turn
        return;
      }
      // P5 O9: the reply an interrupt cut off, as the sminos bridge records it after the marker closed its turn: that
      // turn's, the latest, so derive draws it there marked cut off (a row: the turn's rows derive again)
      if (event.origin === INTERRUPT_CUT) {
        const cut = state.order.at(-1);
        if (cut === undefined || !pushRouted(cut)) batch.loose(event);
        return;
      }
      if (isInterruptionMarker(event.origin, event.content) && !event.isSynthetic) {
        if (batch.foldMarkerBack(event)) return;
        const turn = batch.current();
        if (turn) {
          batch.push(turn, event, false); // retained evidence, never a prompt bubble
          batch.closeUnended(turn, 'stopped', event.at);
        }
        return;
      }
      if (event.isSynthetic) {
        if (event.arrival !== undefined) return placeArrival(batch, event); // UX wave U3: a notice's line, or its withdrawal
        pushRouted(null, false); // retained on the turn, no row of its own
        return;
      }
      // UX wave, ticket 704 (the architect's ruling B): a person's message is read apart once, here, before anything else
      // reads it. A host of an older build sends a message the engine joined from the person's words and MAWS's answer
      // envelopes whole; it is reduced as this build's producers will send it, the person's message and then each
      // envelope as a message of its own under the same uuid (which records its answers and places nothing). No part is
      // asked about again: the split returns none it would split.
      const parts = splitPersonsMessage(event);
      if (parts.length === 1 && parts[0] === event) return placePrompt(batch, event);
      const { id, sessionId, at, seq, agentId, parentToolUseId } = event;
      parts.forEach((part, n) => placePrompt(batch, { ...part, id: n === 0 ? id : (`${id}${SPLIT_PART}${n}` as EventId), sessionId, at, seq, agentId, parentToolUseId }));
      return;
    }
    case 'assistant.block.delta': {
      const type = blockTypeOf(event.blockType);
      const turn = batch.currentOrOpen(event);
      const apiMessageId = event.apiMessageId ?? turn.lastApiMessageId;
      if (type === null || apiMessageId === null) return;
      turn.lastApiMessageId = apiMessageId;
      const piece = event.textDelta ?? event.thinkingDelta ?? event.inputJsonDelta ?? '';
      const identity = blockIdentityOf(apiMessageId, event.blockIndex);
      const entry = turn.live.get(identity);
      const witness = state.from && beforePlace(event, state.from);
      // The first piece on this side is structural too: give it a marker
      // of its own and start its buffer afresh, without the witness prefix.
      if (entry && (entry.completed || !entry.witness || witness)) {
        batch.textAppends += 1; // perf-under-load M5a: the state keeps its shape (`shapeOf`)
        if (!entry.completed) turn.live.set(identity, { ...entry, buffer: type === 'tool_use' ? entry.buffer + piece : appendStripped(entry.buffer, piece), ...(type === 'text' && { sourceText: (entry.sourceText ?? '') + piece }) });
        return;
      }
      turn.live.set(identity, {
        apiMessageId, blockIndex: event.blockIndex, blockType: type, buffer: type === 'tool_use' ? piece : appendStripped('', piece), ...(type === 'text' && { sourceText: piece }), rowId: liveRowId(type, apiMessageId, event.blockIndex), completed: false,
        ...(witness && { witness: true }), markerEventId: type === 'tool_use' ? null : event.id, completeEventId: null, completedAt: null, messageUuid: null, model: null,
      });
      // the row appears now: a structural change. A call's block has no row until it completes, but its first delta is
      // kept too (UX wave U2, decision 23): the model's next message opening with a call is work after a rejected call,
      // from that delta on (`continuedAfter`); the call's later input deltas are not kept
      batch.push(turn, event);
      return;
    }
    case 'assistant.block.complete': {
      const turn = batch.currentOrOpen(event);
      turn.lastApiMessageId = event.apiMessageId;
      index.messages.set(event.messageUuid, turn.id);
      const type = blockTypeOf(event.block.type);
      if (type !== null) completeBlock(turn, event, type, state.from);
      batch.push(turn, event);
      return;
    }
    case 'tool.use': {
      const turn = batch.currentOrOpen(event);
      index.toolUses.set(event.toolUseId, turn.id);
      noteSheetCall(index.sheet, event); // the question sheet's C3 M5
      batch.push(turn, event);
      return;
    }
    case 'tool.summary': {
      const last = event.toolUseIds.at(-1);
      if (!pushRouted(last ? index.toolUses.get(last) : undefined)) batch.loose(event, false);
      return;
    }
    case 'tool.result':
    case 'tool.safeguard':
    case 'tool.progress': {
      if (event.kind === 'tool.result' && event.messageUuid !== null) {
        const owner = index.toolUses.get(event.toolUseId) ?? state.current;
        if (owner) index.messages.set(event.messageUuid, owner);
      }
      if (!pushRouted(index.toolUses.get(event.toolUseId))) batch.loose(event, false);
      if (event.kind === 'tool.result') touchCalls(batch, noteSheetResult(index.sheet, event)); // the question sheet's C3 M5: a moved line, a withdrawal
      return;
    }
    case 'subagent.started':
    case 'task.started': {
      const owner = (event.toolUseId === null ? undefined : index.toolUses.get(event.toolUseId)) ?? state.current;
      if (!owner) return batch.loose(event, false);
      index.tasks.set(event.taskId, owner);
      pushRouted(owner);
      return;
    }
    case 'subagent.finished':
    case 'task.notification': {
      // In a child transcript, the parent's report that this child ended closes its open turn. For local agents the
      // task id and the agent id carry the same string (C1 Interfaces).
      if (state.agentId !== null && (event.taskId as string) === (state.agentId as string)) {
        const turn = batch.current();
        if (turn) batch.closeUnended(turn, event.status, event.at);
        return;
      }
      const owner = index.tasks.get(event.taskId) ?? (event.kind === 'task.notification' && event.toolUseId !== null ? index.toolUses.get(event.toolUseId) : undefined);
      if (!pushRouted(owner)) batch.loose(event, false);
      return;
    }
    case 'subagent.progress':
    case 'task.updated':
    case 'workflow.progress': {
      if (!pushRouted(index.tasks.get(event.taskId))) batch.loose(event, false);
      return;
    }
    case 'subagent.message':
      noteReport(batch, event); // tool rows
      if (!pushRouted(null)) batch.loose(event);
      return;
    case 'api.retry':
    case 'boundary.compaction':
    case 'boundary.reset': {
      if (!pushRouted(null)) batch.loose(event);
      return;
    }
    case 'hook.started': {
      const turn = batch.current();
      if (!turn) return; // hooks outside any turn are not rendered
      index.hooks.set(event.hookId, turn.id);
      batch.push(turn, event);
      return;
    }
    case 'hook.finished': {
      pushRouted(index.hooks.get(event.hookId));
      return;
    }
    case 'permission.requested':
    case 'question.requested':
    case 'plan.requested':
    case 'dialog.requested':
    case 'elicitation.requested': {
      const toolUseId = 'toolUseId' in event ? event.toolUseId : null;
      const turn = routed(toolUseId === null ? undefined : index.toolUses.get(toolUseId));
      if (!turn) return batch.loose(event);
      batch.pending().set(event.requestId, event);
      index.requests.set(event.requestId, turn.id);
      batch.push(turn, event);
      return;
    }
    case 'permission.resolved':
    case 'question.answered':
    case 'plan.resolved':
    case 'dialog.resolved':
    case 'elicitation.resolved': {
      if (state.pending.has(event.requestId)) batch.pending().delete(event.requestId);
      if (!pushRouted(index.requests.get(event.requestId))) batch.loose(event, false);
      return;
    }
    case 'hook.callback_requested':
    case 'hook.callback_resolved':
      return; // requests to the host, C7's; nothing in the transcript
    case 'boundary.retraction': {
      // a disk hook is named after its record's uuid (C4's backfill), so a retraction may name a hook's turn
      const owners = new Set(event.retractedMessageUuids.map((uuid) => index.messages.get(uuid) ?? index.hooks.get(uuid)).filter((id): id is TurnId => id !== undefined));
      if (owners.size === 0) {
        if (!pushRouted(null)) batch.loose(event);
      } else {
        // Retain the revision on every affected turn; flatten deduplicates its one boundary row by event id.
        for (const owner of owners) pushRouted(owner);
      }
      return;
    }
    case 'boundary.rewind':
      return rewind(batch, event);
    case 'error.raised': {
      const owner = (event.toolUseId && index.toolUses.get(event.toolUseId)) || (event.taskId && index.tasks.get(event.taskId)) || (event.requestId && index.requests.get(event.requestId)) || undefined;
      if (!pushRouted(owner)) batch.loose(event);
      return;
    }
    case 'notice.posted':
    case 'plugin.log': { // R1: a plugin's log line, a notice at its arrival position
      if (isUnseenTurnEnd(event)) return closeUnseen(batch, event.at); // P5 O7 M8: never retained, no row
      if (!pushRouted(null)) batch.loose(event);
      return;
    }
    case 'plugin.load_issue': { // R1: every init repeats its plugins' issues; one notice each per session
      const key = `${event.plugin}\u0000${event.level}\u0000${event.message}`;
      if (index.pluginIssues.has(key)) return;
      index.pluginIssues.add(key);
      if (!pushRouted(null)) batch.loose(event);
      return;
    }
    case 'plugin.status': { // R1: the plugin's one pinned line, moved to the end as the most recent; '' removes it
      const next = new Map(state.pluginStatus);
      next.delete(event.plugin);
      if (event.text !== '') next.set(event.plugin, { text: event.text, at: event.at });
      state.pluginStatus = next;
      return;
    }
    case 'session.reconnect':
    case 'process.exited': {
      // P5 O9: the process's exit ends the agents every agents row names, each turn's own up to now, a turn a rewind hid
      // among them (its branch draws when revealed), a child's nested agents too; the rows derive again. UX wave U4a
      // (decision 33): and the calls it had moved to the background, whose task's end will not be heard
      const endAgents = () => {
        if (event.kind !== 'process.exited') return;
        for (const id of [...state.order, ...(state.hidden?.turns ?? [])]) {
          if (!state.turns.get(id)?.events.some((held) => makesAgentsRow(held) || mayBeMovedCall(held))) continue;
          const turn = batch.touch(id);
          turn.agentsEndedAt = turn.events.length;
          turn.version += 1;
        }
      };
      // In a child transcript, the parent's process exiting ends the child with no finish to come: its open turn closes
      // as stopped, and the exit is the parent's row, not the child's.
      if (state.agentId !== null) {
        const turn = batch.current();
        if (turn) batch.closeUnended(turn, 'stopped', event.at, event.kind === 'process.exited' && event.reason === 'crash' ? 'crash' : null);
        endAgents();
        return;
      }
      // A session's process exiting ends every turn the engine was running (no turn.ended will come for them); a
      // prompt still waiting for its turn.started stays pending, and the exit is a loose row. An exit whose reason is
      // unknown (C4's synthesised end of a holder-less transcript whose last turn never ended on disk: the process was
      // not seen to go) is no evidence of a stop, so such a turn closes by the superseding start's rule.
      if (event.kind === 'process.exited') {
        if (state.pluginStatus.size > 0) state.pluginStatus = new Map(); // R1: the plugins' lines went with the process
        for (const id of state.order) {
          const turn = state.turns.get(id)!;
          if (turn.state !== 'open' || !turn.accepted) continue;
          const { outcome, cause } = exitClosing(turn, event.reason);
          const closing = batch.touch(id);
          batch.dropProvisional(closing); // UX wave U3 (decision 21)
          batch.closeUnended(closing, outcome, event.at, cause);
        }
        endAgents();
      }
      return batch.loose(event);
    }
    case 'session.started':
    case 'session.init':
      state.cwd = event.cwd; // what the engine's cwd-relative tool output is relative to (derive.ts, grepFileScope)
      return;
    // E1 start: the `maws` server's events go to the turn of the call they name (as its tool result does), else the
    // current turn, and bump it, so an async ask's answer or a cancellation that arrives after the capsule's turn closed
    // and others ran still re-derives the capsule (E1 execution document, M3's first decision)
    case 'maws.ask.opened':
    case 'maws.ask.answered':
    case 'maws.ask.cancelled':
    case 'maws.delivery.file':
    case 'maws.pane.shown': {
      if (!pushRouted(event.toolUseId === null ? undefined : index.toolUses.get(event.toolUseId))) batch.loose(event, false);
      return;
    }
    // E1 end
    // E3 start
    case 'side.thread.opened':
    case 'side.thread.summarised':
      return applySideThread(batch, event);
    // E3 end
    // E7 start: a message from another session, parsed beside the user.message that carried it, at its arrival position
    // in the turn it arrived in, as subagent.message is (E7 execution document, Design §4)
    case 'peer.message': {
      if (!pushRouted(null)) batch.loose(event);
      return;
    }
    // E7 end
    // E2 start: an artifact version the host registered goes to the turn of its call, as E1's events do
    case 'maws.delivery.artifact': {
      if (!pushRouted(event.toolUseId === null ? undefined : index.toolUses.get(event.toolUseId))) batch.loose(event, false);
      return;
    }
    // E2 end
    // E4c start: what the host said of a browser tool call goes to the turn of its call, as E2's events do
    case 'maws.browser.action': {
      if (!pushRouted(event.toolUseId === null ? undefined : index.toolUses.get(event.toolUseId))) batch.loose(event, false);
      return;
    }
    // E4c end
    default:
      return; // session lifecycle, accounting, snapshots and unknown frames: nothing the transcript shows
  }
}

// A person's message, or a part of one (ticket 704): its envelope's answers recorded, then placed as a prompt.
function placePrompt(batch: Batch, event: Event<'user.message'>): void {
  const { state } = batch;
  const { index } = state;
  recordAskSteer(batch, event); // E1
  if (event.joined !== undefined && event.joined.length > 0 && event.messageUuid !== null && batch.join(event, event.joined)) return; // UX wave U4a
  // A prompt already placed (an inbound replay of it, or of one folded into another turn) adds nothing.
  if (event.messageUuid !== null && index.messages.has(event.messageUuid)) return;
  const own = event.messageUuid === null ? undefined : state.turns.get(turnIdOf.ofMessage(event.messageUuid));
  if (own) {
    const turn = batch.touch(own.id);
    if (event.messageUuid !== null) index.messages.set(event.messageUuid, turn.id);
    batch.push(turn, event);
    return;
  }
  // *Turn boundaries on this engine*: a prompt with no turn yet is a pending turn of its own, after the running one
  // (a `now` prompt never folds; a `next` prompt folds at its `started`); with no turn running it is current, so a
  // disk turn that never carries a `turn.started` still gathers its answer.
  const id = event.messageUuid === null ? turnIdOf.ofEvent(event.id) : turnIdOf.ofMessage(event.messageUuid);
  const waited = runningTurn(state) !== null || state.order.some((other) => state.turns.get(other)!.state === 'open' && !state.turns.get(other)!.accepted); // UX wave U4a
  const turn = batch.open(id, 'human', event.at, false);
  if (waited) turn.waited = true; // UX wave U4a
  if (event.messageUuid !== null) index.messages.set(event.messageUuid, id);
  batch.push(turn, event);
}

// The id of a part beyond the first of a message the window split (ticket 704): the message's id and this suffix, which
// no producer writes
const SPLIT_PART = '~part';

// E1 start (residue 13): a user message that is an async ask's steer (`[MAWS ask <askId>]` and the answered result's
// fenced block) carries that ask's answers. They go on the turn holding the ask's call (copy-on-write: that turn is
// cloned for this batch and given a new map, so a snapshot taken before the steer still reads `asked`), and that turn
// re-derives, since the steer usually runs as a turn of its own (pass3/p1-maws-ask-async) and on the disk path it is
// the only record of the answers. A steer naming no call this state holds answers nothing (the call always precedes
// its steer). The first steer naming an ask wins. The message itself is placed as any other prompt (its turn, its fold);
// derive draws no bubble for a steer that answered a capsule here, the capsule showing the answers. A message is a steer
// only as the split reads one (`answerEnvelopeOf`; ticket 704, the ruling of 2026-11-16): a lone envelope, or one the
// split read out of a message; never a text that only opens with the tag, an envelope spread over blocks, or a message
// with any other block.
function recordAskSteer(batch: Batch, event: Event<'user.message'>): void {
  const steer = answerEnvelopeOf(event.content);
  if (steer === null || steer.answers === null) return; // MAWS's own envelope always carries its answers
  const owner = batch.state.index.toolUses.get(steer.call as ToolUseId); // the askId is the call's tool use id (residue 2)
  if (owner === undefined || batch.state.turns.get(owner)?.askSteers?.has(steer.call)) return;
  const turn = batch.touch(owner);
  turn.askSteers = new Map(turn.askSteers).set(steer.call, steer.answers);
  turn.version += 1;
}
// E1 end

// UX wave U3 start (UC-2; the U3a document, Interfaces B and D). A synthetic message that carries `arrival` draws a row
// (derive.ts), so, unlike any other synthetic message, it bumps the turn it joins. Two under one `messageUuid` are one
// arrival (decision 8, as revised by the architect's ruling of 2026-11-13): the first carrier stands, and a later one
// with a list is another form of it (the file's and the live wire's, when a session is read in both), which changes
// nothing; one whose list is empty withdraws it, and the next carrier with a list then places it anew. A list that
// holds only entries of classes this build does not know does neither (decision 20): it is kept as any synthetic
// message is, drawing nothing and taking nothing out. One that comes with no turn open (a window of history that begins
// at it, the whole-branch review's finding 1) is kept loose where it stands, as other loose events are, never dropped: an
// older page rebuilds the view from the whole history, where it joins its turn.
function placeArrival(batch: Batch, event: Event<'user.message'>): void {
  const arrival = event.arrival ?? [];
  const known = carriedOf(arrival).length > 0 || sheetDeliveriesOf(arrival).length > 0 || isSheetRing(arrival) || pluginPromptOf(arrival) !== null; // the question sheet's C3 M5: a delivery is a notice's line too; C5, MAWS's ring
  if (!known && arrival.length > 0) {
    const turn = batch.current();
    if (turn) batch.push(turn, event, false);
    return;
  }
  if (known && event.messageUuid !== null && stands(batch.state, event.messageUuid)) return;
  if (event.messageUuid !== null) batch.takeOutArrival(event.messageUuid);
  if (!known) return; // an empty list: the withdrawal
  const turn = batch.current();
  if (turn) batch.push(turn, event);
  else batch.loose(event);
  joinAnswers(batch, event); // UX wave U1b
  joinEnds(batch, event); // tool rows
  touchCalls(batch, noteSheetDeliveries(batch.state.index.sheet, sheetDeliveriesOf(arrival))); // the question sheet's C3 M5
  if (event.messageUuid === null) return;
  batch.state.index.arrivals.set(event.messageUuid, { turn: turn?.id ?? null, event: event.id });
  for (const taskId of endedTasks(event)) {
    const uuids = batch.state.index.endArrivals.get(taskId) ?? new Set<MessageUuid>();
    batch.state.index.endArrivals.set(taskId, uuids.add(event.messageUuid));
  }
  batch.endsChanged(event);
}

// UX wave U1b (Interfaces §B, "The answer's join"): each answer the arrival delivers for a question the sminos ask asked
// without waiting is kept under the call it names, a later delivery replacing an earlier one, and the turn that holds the
// call derives again, which is rarely the turn the delivery landed in. MAWS's own envelope is not read here: its ask is
// filled from `maws.ask.answered`. A call not loaded yet finds the entry when its page comes.
function joinAnswers(batch: Batch, event: Event<'user.message'>): void {
  for (const entry of carriedOf(event.arrival)) {
    if (entry.class !== 'answer' || entry.tool !== 'sminos') continue;
    const call = entry.call as ToolUseId;
    batch.state.index.answers.set(call, { summary: entry.summary, dismissed: entry.dismissed });
    const owner = batch.state.index.toolUses.get(call);
    if (owner !== undefined && batch.state.turns.has(owner)) batch.touch(owner).version += 1;
  }
}

// Tool rows: the end of a task a call started belongs on that call's row, which is rarely in the turn the end arrived in.
function joinEnds(batch: Batch, event: Event<'user.message'>): void {
  const { ends, toolUses, tasks } = batch.state.index;
  for (const entry of carriedOf(event.arrival)) {
    if (entry.class !== 'task' || entry.outcome === null) continue;
    const end: TaskEnd = { outcome: entry.outcome, summary: entry.summary, detail: entry.detail, durationMs: entry.durationMs, at: event.at };
    for (const key of [entry.taskId, entry.toolUseId]) if (key !== null) ends.set(key, end);
    const owner = (entry.toolUseId === null ? undefined : toolUses.get(entry.toolUseId as ToolUseId)) ?? (entry.taskId === null ? undefined : tasks.get(entry.taskId as TaskId));
    if (owner !== undefined && batch.state.turns.has(owner)) batch.touch(owner).version += 1;
  }
}

// RW5: an arrival's whole words in the place of its cut ones, in each end that is still the one it told.
function rejoinEnds(batch: Batch, was: Event<'user.message'>, now: Event<'user.message'>): void {
  const { ends, toolUses, tasks } = batch.state.index;
  const whole = carriedOf(now.arrival);
  carriedOf(was.arrival).forEach((entry, n) => {
    const to = whole[n];
    if (entry.class !== 'task' || to?.class !== 'task' || entry.outcome === null) return;
    for (const key of [entry.taskId, entry.toolUseId]) {
      const end = key === null ? undefined : ends.get(key);
      if (key === null || end === undefined || end.at !== was.at || end.summary !== entry.summary || end.detail !== entry.detail) continue;
      ends.set(key, { ...end, detail: to.detail });
      const owner = toolUses.get(key as ToolUseId) ?? tasks.get(key as TaskId);
      if (owner !== undefined && batch.state.turns.has(owner)) batch.touch(owner).version += 1;
    }
  });
}

// Tool rows: an agent's report belongs on the row that started it, whose turn it may have outlived.
function noteReport(batch: Batch, event: Event<'subagent.message'>): void {
  const text = event.direction === 'from_child' && event.fromAgentId !== null ? handbackReport(event.text) : null;
  if (text === null) return;
  batch.state.index.reports.set(event.fromAgentId!, { text, at: event.at });
  const owner = batch.state.index.tasks.get(event.fromAgentId as string as TaskId);
  if (owner !== undefined && batch.state.turns.has(owner)) batch.touch(owner).version += 1;
}

// The question sheet's C3 M5 (§I): the turns that hold these calls derive again, which are rarely the turn of the event
// that moved their lines. A call not loaded yet derives with what the index holds when its page comes.
function touchCalls(batch: Batch, calls: readonly ToolUseId[]): void {
  for (const call of calls) {
    const owner = batch.state.index.toolUses.get(call);
    if (owner !== undefined && batch.state.turns.has(owner)) batch.touch(owner).version += 1;
  }
}

// The tasks whose end an arrival tells: its task entries that name a task and state an outcome. A monitor's event,
// told under its task's id with no outcome, ends nothing.
const endedTasks = (event: Event<'user.message'>): TaskId[] => carriedOf(event.arrival).flatMap((entry) => (entry.class === 'task' && entry.taskId !== null && entry.outcome !== null ? [entry.taskId as TaskId] : []));

// The whole-branch review's finding 3, its handover round (the architect's ruling of 2026-11-13): whether the window
// holds the task's own end arrival, standing; an older host's line for that end (derive.ts) then yields to it. Matched by
// the task's id and an outcome, never by words.
export function taskEndArrived(state: TranscriptState, taskId: TaskId): boolean {
  const uuids = state.index.endArrivals.get(taskId);
  if (uuids === undefined) return false;
  for (const uuid of uuids) {
    const placed = standing(state, uuid);
    if (placed !== undefined && endedTasks(placed).includes(taskId)) return true;
  }
  return false;
}

// The arrival placed under the uuid, while it stands (stands).
function standing(state: TranscriptState, messageUuid: MessageUuid): Event<'user.message'> | undefined {
  const placed = state.index.arrivals.get(messageUuid);
  if (placed === undefined) return undefined;
  const events = placed.turn === null ? state.loose : state.turns.get(placed.turn)?.events;
  const event = events?.find((e) => e.id === placed.event);
  return event?.kind === 'user.message' ? event : undefined;
}

// Whether an arrival placed under the uuid still stands: its turn kept (a turn removed for holding nothing takes it
// along), or, kept loose, among the loose events.
const stands = (state: TranscriptState, messageUuid: MessageUuid): boolean => standing(state, messageUuid) !== undefined;

// A message the engine host made itself (a task's end it kept until the model was told, a scheduled fire): no frame or
// row carried it, so it has no text (Interfaces C).
const isHostMade = (event: Event<'user.message'>) => (typeof event.content === 'string' ? event.content === '' : event.content.length === 0);

// Decision 6: a turn the engine opened that holds no event that draws a row and no model output (in the recorded cases,
// its own turn.started alone, or with hooks that ran and let things go on): every event of it draws nothing (head.ts).
function heldNothing(turn: TurnState): boolean {
  return turn.origin === 'engine' && turn.state === 'open' && turn.accepted && turn.live.size === 0 && turn.children.size === 0 &&
    turn.events.every((event) => headRole(event, turn.id) === 'silent');
}
// UX wave U3 end

// E3 start: a side thread's events (app-synthesised by main, `seq: null`) keep to the block where the thread's first
// event landed, so its one row is updated in place (derive.ts, sideThreadRow) rather than drawn again wherever a later
// summary arrives: a summary for a thread opened in an earlier turn goes to that turn and bumps it, so it re-derives; one
// for a thread opened between turns goes loose beside that first event. The first event lands like a notice: in the
// current turn, else loose after the last.
function applySideThread(batch: Batch, event: Event<'side.thread.opened'> | Event<'side.thread.summarised'>): void {
  const { state } = batch;
  const owners = (state.sideThreads ??= new Map());
  const owner = owners.get(event.childAppSessionId);
  if (owner !== undefined && 'turn' in owner && state.turns.has(owner.turn)) return batch.push(batch.touch(owner.turn), event);
  if (owner !== undefined && 'loose' in owner && state.placement.has(owner.loose)) {
    batch.loose(event, false);
    state.placement.set(event.id, state.placement.get(owner.loose)!);
    return;
  }
  const current = batch.current();
  if (current) {
    owners.set(event.childAppSessionId, { turn: current.id });
    return batch.push(current, event);
  }
  owners.set(event.childAppSessionId, { loose: event.id });
  batch.loose(event);
}
// E3 end

// An event derive draws an agents row from (derive.ts): an Agent call, or an agent's start with no call of its own (a child
// resumed through SendMessage names that call's tool use).
const makesAgentsRow = (event: SessionEvent) =>
  (event.kind === 'tool.use' && presentationOf(event.toolName) === 'subagent') ||
  event.kind === 'subagent.started' ||
  (event.kind === 'task.started' && (event.taskType === 'local_agent' || event.taskType === 'local_workflow'));

// UX wave U4a (decision 33): what can make a call the engine moved (cells.ts, movedToBackground): a shell call's flag,
// or a task that names a call and runs no agent.
const mayBeMovedCall = (event: SessionEvent) =>
  (event.kind === 'tool.result' && typeof event.structured === 'object' && event.structured !== null && (event.structured as Record<string, unknown>).backgroundedToDeliverMessage === true) ||
  (event.kind === 'task.started' && event.toolUseId !== null && event.taskType !== 'local_agent' && event.taskType !== 'local_workflow');

// Interrupt evidence a turn retains: the engine's interrupt marker, or a call the human rejected that the model did not go
// on after (UX wave U2, decision 23: a rejected call the turn went on from reads denied, so it is no Stop).
const wasInterrupted = (turn: TurnState) => {
  if (turn.events.some((event) => event.kind === 'user.message' && isInterruptionMarker(event.origin, event.content))) return true;
  const rejected = turn.events.filter((event) => event.kind === 'tool.result' && event.denial === 'user-rejected');
  if (rejected.length === 0) return false;
  const continued = continuedAfter(turn.events, turn.agentId);
  return rejected.some((event) => event.kind === 'tool.result' && !continued.has(event.toolUseId));
};

// P5 O7 M8: the source's unseen turn end (model/gap.ts): every turn still open and accepted closes as a turn whose end
// nobody saw (stopped on interrupt evidence, else completed); a prompt waiting for its turn stays pending.
function closeUnseen(batch: Batch, at: string): void {
  for (const id of batch.state.order) {
    const turn = batch.state.turns.get(id)!;
    if (turn.state !== 'open' || !turn.accepted) continue;
    batch.closeUnended(batch.touch(id), wasInterrupted(turn) ? 'stopped' : 'completed', at);
  }
}

// How a session's process exiting closes a turn it was running: stopped, unless the exit is no evidence of a stop
// (reason unknown) and the turn retains none of its own; in the engine's words when the process crashed unasked.
function exitClosing(turn: TurnState, reason: Event<'process.exited'>['reason']): { outcome: 'completed' | 'stopped'; cause: 'crash' | null } {
  const interrupted = wasInterrupted(turn);
  return { outcome: reason !== 'unknown' || interrupted ? 'stopped' : 'completed', cause: reason === 'crash' && !interrupted ? 'crash' : null };
}

// The desk (DC9): a running turn as an exit of its process nobody saw would close it (`process.exited` of reason
// unknown at `at`), on a copy, the state untouched: for a host that knows the session runs no turn though no row ended
// this one (the desk's presence).
export function closedByUnseenExit(turn: TurnState, at: string): TurnState {
  const { outcome, cause } = exitClosing(turn, 'unknown');
  const live = new Map([...turn.live].map(([id, block]) => [id, block.completed ? block : { ...block, completed: true, completedAt: at }]));
  return { ...turn, state: 'closed', closedBy: outcome, closedCause: cause, endedAt: at, live };
}

// *Streaming*: a complete pairs with the live entry of its identity when that entry is compatible and uncompleted,
// else with the earliest uncompleted entry of the same message and block type (the split-envelope case, where each
// assistant envelope carries a single locally indexed block); the entry's identity stays the row's. A block that never
// streamed registers a completed entry under its own identity, taking the next free index if that one is used.
function completeBlock(turn: TurnState, event: Event<'assistant.block.complete'>, type: LiveBlock['blockType'], from: TranscriptState['from']): void {
  const identity = blockIdentityOf(event.apiMessageId, event.blockIndex);
  let entry = turn.live.get(identity);
  if (!entry || entry.blockType !== type || entry.completed) {
    entry = [...turn.live.values()]
      .filter((candidate) => candidate.apiMessageId === event.apiMessageId && candidate.blockType === type && !candidate.completed)
      .sort((a, b) => a.blockIndex - b.blockIndex)[0];
  }
  if (entry) {
    const key = blockIdentityOf(entry.apiMessageId!, entry.blockIndex);
    // A finished block may have no intervening deltas left on the host.
    // Place it at the completion, rather than at a hidden witness.
    const markerEventId = entry.witness && from && !beforePlace(event, from) ? null : entry.markerEventId;
    turn.live.set(key, { ...entry, markerEventId, buffer: type === 'tool_use' ? entry.buffer : blockContent(event.block), ...(type === 'text' && { sourceText: String(event.block.text ?? '') }), completed: true, isApiErrorMessage: event.isApiErrorMessage, completeEventId: event.id, completedAt: event.at, messageUuid: event.messageUuid, model: event.model, ...(event.thinkingDurationMs !== undefined && { recordedMs: event.thinkingDurationMs }) });
    return;
  }
  if (type === 'tool_use') return;
  let blockIndex = event.blockIndex;
  while (turn.live.has(blockIdentityOf(event.apiMessageId, blockIndex))) blockIndex += 1;
  turn.live.set(blockIdentityOf(event.apiMessageId, blockIndex), {
    apiMessageId: event.apiMessageId, blockIndex, blockType: type, buffer: blockContent(event.block), ...(type === 'text' && { sourceText: String(event.block.text ?? '') }), rowId: liveRowId(type, event.apiMessageId, blockIndex),
    completed: true, isApiErrorMessage: event.isApiErrorMessage, markerEventId: null, completeEventId: event.id, completedAt: event.at, messageUuid: event.messageUuid, model: event.model,
    ...(event.thinkingDurationMs !== undefined && { recordedMs: event.thinkingDurationMs }),
  });
}

// *Revisable log*, rewind: every turn from the target's onward leaves `order` (kept in `turns`), the boundary row sits
// after the last visible turn, and `hidden.rows` counts the messages the reader can reveal.
function rewind(batch: Batch, event: Event<'boundary.rewind'>): void {
  const { state } = batch;
  const target = state.index.messages.get(event.targetMessageUuid) ?? turnIdOf.ofMessage(event.targetMessageUuid);
  const at = state.order.indexOf(target);
  if (at < 0) return batch.loose(event);
  const hiddenTurns = batch.order().splice(at);
  const rows = hiddenTurns.reduce((n, id) => {
    const turn = state.turns.get(id)!;
    return n + turn.events.filter((e) => (e.kind === 'user.message' && e.bash === null) || (e.kind === 'assistant.block.complete' && e.block.type === 'text')).length;
  }, 0);
  const branch = { fromTurn: target, rows, turns: hiddenTurns };
  const branches = new Map(state.hidden?.branches);
  branches.set(rowId.boundary(event.id), branch);
  state.hidden = { fromTurn: target, rows: (state.hidden?.rows ?? 0) + rows, turns: [...(state.hidden?.turns ?? []), ...hiddenTurns], branches };
  if (state.current !== null && hiddenTurns.includes(state.current)) state.current = null;
  batch.loose(event);
}
