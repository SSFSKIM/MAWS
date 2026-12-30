// rowsOf: TranscriptState → Row[] in virtualised order (C6 execution document, Derivation "Groups and rows",
// "Expansion state", "Revisable log", "Requests", "Receipts", "Bash rows", "Time separators"). Rows are derived per
// turn from its retained events and memoised on (version, ui version); the flat list is the concatenation, with
// loose rows placed after the turn they followed and time separators inserted by the thresholds in time.ts.
import { stripAnsi } from '@shared/wire/ansi';
import type { QueueEntry } from '@shared/engine/session-state-store';
import { ENGINE_COMPAT_NOTICE_KEY, ENGINE_MOD_FLOOR_NOTICE_KEY, ENGINE_SHEET_FLOOR_NOTICE_KEY } from '@shared/engine/compat-notice'; // W13; board tickets 1115 and 1114
import type { SessionEvent } from '@shared/graph/events';
import type { AgentId, AppSessionId, EventId, MessageUuid, RequestId, TaskId, ToolUseId } from '@shared/graph/ids';
import { askAnswersFromSteer /* board ticket 711 */, withQuestionIds, type AskCancelReason } from '@shared/maws/ask'; // E1
import { answerEnvelopeOf } from '@shared/engine/persons-message'; // ticket 704: a steer read as the split reads it
import { AskRecordedInputSchema, AskResultSchema, type AskAnswer, type AskRecordedInput } from '@shared/maws/tools'; // E1; board ticket 420: read as recorded
import { SendFileInputSchema, SendFileResultSchema, type DeliveredFile, type SendFileInput } from '@shared/maws/send-file'; // board ticket 848: retired, its records drawn as before
import { ArtifactDeleteResultSchema, ArtifactDeliverySchema } from '@shared/maws/tools'; // E2; P3-A; UX wave U10b: the delete's answer
import { MCP_TOOL, presentationOf, tableRowOf } from './classify';
import { HISTORICAL_BROWSER_TOOL_USE, MAWS_TOOL_USE } from './classify'; // E2, E4c
import { isAskModTool } from './classify'; // DC9
import { askModAnswers } from './ask-mod'; // DC9
import { showsAutoModeBlock } from './blocked'; // UX wave U1c (Decision Log 46)
import { cellOf, editCounts, engineRefusalOf, filePathOf, headCell, movedToBackground, resultJson, resultText, toolErrorText, turnContextOf, type ToolRecord, type TurnContext } from './cells';
import { firstJsonBlock, jsonObjectOf } from './cells'; // E2, E4c
import { artifactTitlesOf, type ArtifactTitles } from './cells'; // UX wave U2
import { hookNotice, type HookRecord } from './hooks';
import { agentMessageCopy, baseName, boundaryCopy, BRANCH_HISTORY_DETAIL, PLUGIN, processExitCopy, RAN_THEN, reconnectCopy, retryCopy, subagentSentence } from './copy';
import { HANDOVER_REINIT_COPY /* P5 O16 M3b */ } from './copy'; // C12
import { glyphFor } from './glyphs';
import { beforePlace } from '@shared/graph/event-id';
import { aloneInRun, collectCells, disclosureKeyOf, groupItems, partialRun, runOfOneId, type WorkItem } from './groups';
import { captionParts, finishedLines, stepsOfTurn, turnOrder, type SentOutcome } from './caption'; // UX wave U2
import { markRepaired } from './repair';
import { turnOutcome, type OtherFailure } from './run-line';
import { cellId, rowId, turnId as turnIdOf } from './keys';
import { isRanThen, isShort, type CutEvents } from './cut'; // RW5
import type { AgentWaits, LiveBlock, MemoEntry, TaskEnd, TranscriptState, TranscriptUi, TurnState, TurnWork } from './reduce';
import { reasonOf } from './outcome';
import { isEngineOrigin, originOf, runningTurn, taskEndArrived, type ReceiptUndo } from './reduce';
import { closedByUnseenExit } from './reduce'; // DC9
import { TOOL_CATEGORIES, type Cell, type ChangedFile, type MessageParty, type Row, type RowId, type SubagentRef, type SubagentStatus, type ToolCategory, type TurnId, type TurnSummary } from './rows';
import { firstLineOf, previewHidesBody, previewOf, spillKey } from './rows'; // E7; UX wave U3
import { needsSeparator, separatorLabel } from './time';
import { commandLineOf, confirmsSettingChange, isInterruptionMarker, isLocalCommand, localCommandOutput, slashCommandLine, userTextOf, type UserText } from './user-text';
import { handbackReport, messageText, parsePeerMessage, peerLabel, sendMessageOutcome, sminosFrameOwners, sminosParts } from '@shared/engine/peer-envelope'; // E7; P5 O15 M2b: sminosFrameOwners
import { carriedOf, commandOf, type Arrival, type CarriedArrival } from '@shared/engine/arrival-schema'; // UX wave U3
import { consentMessage, ownWordsOf, personsLines } from '@shared/engine/arrival'; // UX wave U1c, rule R; U3b, ownWordsOf
import { localCommandParts } from '@shared/engine/engine-markers'; // UX wave U3b
import { isWebFetch, webFetchUrl } from '@shared/engine/web-fetch'; // UX wave U3b
import { headRole, opensTurn } from './head'; // UX wave U3; U4a
import { NOTICE } from './copy'; // UX wave U3
import { SHEET_ROW, sheetDeliveryWords } from './copy'; // the question sheet's C3 M5; C5, the ring's words
import { isSheetUse, sheetRowOf } from './sheet'; // the question sheet's C3 M5
import { isSheetCall } from '@shared/sheet/call'; // the tool's two forms, and which of the two answered
import { askedOfSheetCall, maySheetAnswer } from '@shared/sheet/form';
import { isSheetRing, pluginPromptOf, sheetDeliveriesOf } from '@shared/engine/arrival-schema'; // the question sheet's C3 M5; C5, the ring
import { answeredWords } from './answered'; // UX wave U3
import { INTERRUPT_CUT, parseInterruptCut } from '@shared/lane-a/interrupt-cut'; // P5 O9
import { parseListing } from './agent-listing'; // E7
import { MESSAGE, peerMessageCopy } from './copy'; // E7
import { namedBy, nameOf, partiesOf, sameRecipient, reachOf, unwrapped, whoOf, whyOf } from './message';
import { fateWords, handedOver } from '@shared/sessions/fate'; // RW10 G7
import { fatesFor, refKey, type KnownFate } from './fates'; // RW10 G7
import { sameValue } from '../../stores/same';
import { laterSpawn, parseMessageAgent, parseSpawn, type Address, type RecordedRef } from './sminos';
import type { ToolText } from './sminos/text';
import { textOf } from './told';
// E4c start
import { BROWSER_TOOL_NAMES, browserCallOf, browserToolResultSchemaOf, type BrowserCallSummary, type BrowserToolName } from '@shared/maws/browser';
import type { ContentBlock } from '@shared/graph/events';
import { denialDisposition, stoppedMember } from './classify';
import { marksOfText } from './owner-marks'; // P2-C (2026-10-09)
import { relayedOf } from '@shared/owner/relayed';
import { messageOfCall } from '@shared/owner/to-human-items'; // P4-R7; P5 O8 M7b: the one extraction, the channel's too
import { gapReaders, isHistoryGap } from './gap'; // P5 O7 M2
// E4c end

type Event<K extends SessionEvent['kind']> = Extract<SessionEvent, { kind: K }>;
type RowOf<K extends Row['kind']> = Extract<Row, { kind: K }>;

const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});
const str = (value: unknown, fallback = ''): string => (typeof value === 'string' ? value : fallback);

// ---------------------------------------------------------------------------------------------------------------------
// Public surface

// The flat list is memoised on the identity of its parts (the per-turn row arrays, the order, the loose list, the
// hidden branch and the ui version), so a batch of deltas that changed no turn's version yields the same array.
const flatMemo = new WeakMap<TranscriptState['memo'], { keys: unknown[]; rows: Row[]; times: Map<RowId, Row> }>();

export function rowsOf(state: TranscriptState): Row[] {
  const edge = edgeOf(state); // RW5
  const drawn = [...drawnTurns(state), ...(edge === null ? (state.hidden?.turns ?? []) : edge.hidden)];
  const turnRows = drawn.map((id) => rowsOfTurn(state, state.turns.get(id)!));
  const keys = [state.order, state.loose, state.hidden, state.ui.version, edge?.loose ?? null, ...turnRows];
  const previous = flatMemo.get(state.memo);
  if (previous && previous.keys.length === keys.length && previous.keys.every((key, i) => key === keys[i])) return previous.rows;
  const times = new Map<RowId, Row>();
  const rows = flatten(state, previous?.times ?? new Map(), times, edge);
  flatMemo.set(state.memo, { keys, rows, times });
  return rows;
}

// RW5: where the rows begin while some of the history is unread (cut.ts): after the last event whose content has not
// come. `turn` is the place in the order of the turn that holds it, or that it follows, -1 before the first; `loose`, that
// event where it stands outside any turn, after that one's rows. Null for a history held whole. A prompt that waits for
// the running turn to end stands after it and does not hide it: it is not drawn until its own text is there. `hidden`, the
// turns of rewound branches that hold no such event.
interface Edge { turn: number; loose: EventId | null; hidden: readonly TurnId[] }
const waits = (turn: TurnState): boolean => turn.state === 'open' && !turn.accepted;
const holdsUnread = (state: TranscriptState, id: TurnId): boolean => {
  const turn = state.turns.get(id);
  return turn !== undefined && turn.events.some((event) => state.cut!.unread.has(event.id));
};
const edges = new WeakMap<CutEvents, { order: TurnId[]; loose: SessionEvent[]; hidden: TranscriptState['hidden']; waiting: readonly TurnId[]; edge: Edge | null }>(); // a streaming turn asks at every piece
function edgeOf(state: TranscriptState): Edge | null {
  if (state.cut === null || state.cut.unread.size === 0) return null;
  const known = edges.get(state.cut);
  if (known !== undefined && known.order === state.order && known.loose === state.loose && known.hidden === state.hidden && known.waiting.every((id) => waits(state.turns.get(id)!))) return known.edge;
  const { unread } = state.cut;
  const waiting: TurnId[] = [];
  const after = new Map<TurnId | null, EventId>(); // the last such event placed after each turn
  const unreadIn = (id: TurnId) => holdsUnread(state, id) || after.has(id);
  // a rewind whose hidden branch is not all read, with what stands after its turns, another rewind too: its row tells
  // what the branch opened with, and shows it
  const held = (event: SessionEvent) => unread.has(event.id) || (event.kind === 'boundary.rewind' && (state.hidden?.branches.get(rowId.boundary(event.id))?.turns ?? []).some(unreadIn));
  for (const event of state.loose) {
    const place = state.placement.get(event.id);
    if (place !== undefined && held(event)) after.set(place, event.id); // one placed nowhere draws nothing (`flatten`)
  }
  const find = (): Omit<Edge, 'hidden'> | null => {
    for (let turn = state.order.length - 1; turn >= -1; turn -= 1) {
      const id = turn < 0 ? null : state.order[turn]!;
      const loose = after.get(id);
      if (loose !== undefined) return { turn, loose };
      if (id === null || !holdsUnread(state, id)) continue;
      if (!waits(state.turns.get(id)!)) return { turn, loose: null };
      waiting.push(id);
    }
    return null;
  };
  const found = find();
  const edge = found === null ? null : { ...found, hidden: (state.hidden?.turns ?? []).filter((id) => !holdsUnread(state, id)) };
  edges.set(state.cut, { order: state.order, loose: state.loose, hidden: state.hidden, waiting, edge });
  return edge;
}
/**
 * RW5: the state's rows as its events tell them, whole or light, for what reads a fact of them (an id, a name, a time, who
 * asked, what was asked), which a light event never lacks. Its words, counts and outcomes can be cut: no view draws them.
 */
const facts = new WeakMap<TranscriptState['memo'], TranscriptState['memo']>();
export function factRows(state: TranscriptState): Row[] {
  return !state.from && (state.cut === null || state.cut.unread.size === 0) ? rowsOf(state) : rowsOf(factsOf(state));
}
export function factsOf(state: TranscriptState): TranscriptState {
  let memo = facts.get(state.memo);
  if (memo === undefined) facts.set(state.memo, (memo = new Map()));
  return { ...state, from: undefined, cut: null, memo };
}
// A row that a turn before the edge has too, and shows there (`flatten`): of a block cut off and finished late, or an
// agent started again. It is not drawn in its later place, which it would leave once the earlier one comes.
const above = new WeakMap<Edge, Map<RowId, Set<TurnId>>>();
function shownAbove(state: TranscriptState, edge: Edge, row: Row): boolean {
  let turns = above.get(edge);
  if (turns === undefined) {
    above.set(edge, (turns = new Map()));
    for (const id of state.order.slice(0, edge.turn + 1)) {
      for (const event of state.turns.get(id)!.events) {
        const ids = (event.kind === 'assistant.block.delta' || event.kind === 'assistant.block.complete') && event.apiMessageId !== null ? [rowId.text(event.apiMessageId, event.blockIndex), rowId.think(event.apiMessageId, event.blockIndex)] : event.kind === 'subagent.started' || event.kind === 'task.started' ? [rowId.subagent(event.taskId)] : [];
        for (const of of ids) turns.set(of, (turns.get(of) ?? new Set()).add(id));
      }
    }
  }
  return [...(turns.get(row.id) ?? [])].some((id) => id !== row.turnId && rowsOfTurn(factsOf(state), state.turns.get(id)!).some((each) => each.id === row.id));
}
/** RW5: the turns whose rows are drawn, all or their end: those from the one that holds the last unread event on. */
export function drawnTurns(state: TranscriptState): readonly TurnId[] {
  const edge = edgeOf(state);
  const order = edge === null ? state.order : state.order.slice(Math.max(edge.loose === null ? edge.turn : edge.turn + 1, 0));
  const { from } = state;
  return from === undefined ? order : order.filter((id) => state.turns.get(id)!.events.some((event) => !beforePlace(event, from)));
}

// RW10 G13: the last of the turn's events that is held as a witness only: from before what is loaded begins
const lastWitness = (state: TranscriptState | null, turn: TurnState): number =>
  state?.from ? turn.events.findLastIndex((event) => beforePlace(event, state.from!)) : -1;
/** A light opening holds facts from before the rows begin, a first answer its witnesses. Find and the rows share this cut. */
const lastUndrawn = (state: TranscriptState | null, turn: TurnState): number =>
  Math.max(lastWitness(state, turn), state?.cut ? turn.events.findLastIndex((event) => state.cut!.unread.has(event.id)) : -1);

export function drawnEvents(state: TranscriptState, id: TurnId): readonly SessionEvent[] {
  const turn = state.turns.get(id)!;
  const cut = lastUndrawn(state, turn);
  return cut < 0 ? turn.events : turn.events.slice(cut + 1);
}

/** RW5: the events the state holds light from the turn on, whose content brings its rows; the turn's own alone with `alone`, its heads and its child agents' among them. */
export function lightFrom(state: TranscriptState, id: TurnId, alone = false): EventId[] {
  const { cut } = state;
  const at = state.order.indexOf(id);
  if (cut === null) return [];
  const lightOf = (events: readonly SessionEvent[], heads: boolean) => events.filter((event) => cut.unread.has(event.id) || (heads && cut.heads.has(event.id))).map((event) => event.id);
  if (alone || at < 0) {
    const turn = state.turns.get(id);
    return turn === undefined ? [] : [turn.events, ...turn.children.values()].flatMap((events) => lightOf(events, alone));
  }
  const from = new Set<TurnId | null>(state.order.slice(at));
  return [...state.order.slice(at), ...(state.hidden?.turns ?? [])].flatMap((turn) => lightOf(state.turns.get(turn)!.events, false)).concat(lightOf(state.loose.filter((event) => from.has(state.placement.get(event.id) ?? null)), false));
}

// `before` holds the previous flatten's time separators: an unchanged one is reused, so a re-flatten keeps the
// reference of every row outside the turns that changed.
function flatten(state: TranscriptState, before: Map<RowId, Row>, times: Map<RowId, Row>, edge: Edge | null): Row[] {
  const out: Row[] = [];
  let previousAt: string | null = null;
  const looseAfter = new Map<TurnId | null, SessionEvent[]>();
  for (const event of state.loose) {
    if (state.from && beforePlace(event, state.from)) continue;
    const placement = state.placement.get(event.id);
    if (placement === undefined) continue; // unplaced: nothing to render
    looseAfter.set(placement, [...(looseAfter.get(placement) ?? []), event]);
  }
  // Row ids are unique in the flat list (the virtualiser keys by them). One session's history can reach the model in
  // both event forms (C4's disk follower and C3's live stream carry the same blocks under different event ids), and then
  // a block derives its row, with one id, under both copies of its turn: the first shown wins, and a turn whose rows
  // were all copies shows nothing, not even its divider (debt wave 4, the C8b live run's repeated rows).
  const shown = new Set<RowId>();
  const emit = (all: Row[], subject: 'human' | 'engine' | 'peer' | 'loose', separator: RowId) => {
    const repeated = (row: Row) => shown.has(row.id) || (edge !== null && shownAbove(state, edge, row));
    const rows = all.some(repeated) ? all.filter((row) => !repeated(row)) : all;
    if (rows !== all && rows.every((row) => row.kind === 'divider')) return;
    for (const row of rows) shown.add(row.id);
    if (rows.length === 0) return;
    if (needsSeparator(previousAt, rows[0].at, subject)) {
      const label = separatorLabel(rows[0].at);
      const turnId = subject === 'loose' ? null : rows[0].turnId;
      const kept = before.get(separator);
      const time: Row = kept?.kind === 'time' && kept.label === label && kept.at === rows[0].at && kept.turnId === turnId ? kept : { id: separator, turnId, at: rows[0].at, kind: 'time', label };
      times.set(separator, time);
      out.push(time);
    }
    out.push(...rows);
    // board ticket 789: a turn's line ends it but carries its prompt's time. The gap runs from a closed turn's recorded
    // end, whichever of its rows the fold draws, and from a running turn's last other row
    const line = rows.find((row) => row.kind === 'divider');
    previousAt = line?.kind === 'divider' && line.endedAt !== null ? line.endedAt : (rows.findLast((row) => row.kind !== 'divider') ?? rows.at(-1)!).at;
  };
  const emitLoose = (after: TurnId | null) => {
    for (const row of looseRows(state, looseAfter.get(after) ?? [], after)) {
      emit([row], 'loose', rowId.timeOfRow(row.id));
      if (row.kind === 'boundary' && row.boundaryKind === 'rewind' && row.revealed) {
        for (const id of state.hidden?.branches.get(row.id)?.turns ?? []) {
          const turn = state.turns.get(id)!;
          emit(rowsOfTurn(state, turn), turn.origin, rowId.time(turn.id));
          emitLoose(id);
        }
      }
    }
  };
  if (edge?.loose != null) { // RW5: what was placed after it alone
    const placed = edge.turn < 0 ? null : state.order[edge.turn]!;
    const events = looseAfter.get(placed) ?? [];
    looseAfter.set(placed, events.slice(events.findIndex((event) => event.id === edge.loose) + 1));
    emitLoose(placed);
  } else if (edge === null) emitLoose(null);
  for (const id of edge === null ? state.order : state.order.slice(edge.turn + (edge.loose === null ? 0 : 1))) {
    const turn = state.turns.get(id)!;
    emit(rowsOfTurn(state, turn), turn.origin, rowId.time(turn.id));
    emitLoose(id);
  }
  return out;
}

// The rows of a turn that stay in view when its work area folds, in event order among its work (W1): a prompt the
// engine took into the turn at its next tool boundary (a steer, at its delivery position, so it splits the work around
// it, Codex's persistent unit), a hook that got in the way, the answer, a boundary (compaction, reset, retraction:
// charter §5.3, the visible transcript stays true to the model's context), a slash command's output and an answered
// question's receipt (W4, the owner's ruling: what the human answered stays in view; T3's receipts outlive the fold
// too), what a plugin said in the transcript (R1: its log lines and load issues, as the terminal keeps them), fatal
// API diagnostics (transient retries remain work), and the `maws` server's capsule, delivery row and artifact row (E1,
// E2: what the agent asked, delivered and registered stays in view, as an answered question does), and a message tool's
// message (P4-R7: always addressed to the human, whatever the owner lane says, as a `<message>` span is, which the
// presenter draws and so keeps with the lane off), a task's end that reports an outcome and a scheduled fire (UX wave
// U3: one short fact each, which a failed task would otherwise show nowhere; every message between agents and sessions
// folds, O-12; UX wave U1b: an answer's notice folds too where its turn did other work, its question's row saying the
// answer), and a plan whose request
// waits (UX wave U1b: its form is in the row). The divider folds everything else, so a turn of a local command
// alone (`/compact`: its boundary and its output) has no work and no "0s" divider. A question still counts as
// work for where the answer starts (WORK_ROWS).
export const isPersistentRow = (row: Row): boolean =>
  (row.kind === 'assistant_text' && row.cut === true) /* P5 O9: a reply an interrupt cut off, no work of the turn */ || row.kind === 'to_human' /* P4-R7 */ || row.kind === 'relayed' || row.kind === 'ask' || row.kind === 'delivery' /* E1 */ || row.kind === 'side_thread' /* E3 */ || row.kind === 'artifact' /* E2 */ || row.kind === 'browser_action' /* E4c */ || row.kind === 'browser_activity' /* E13: never derived here; placed by the view */ || row.kind === 'user' || row.kind === 'boundary' || row.kind === 'local_command' || row.kind === 'question' || row.kind === 'sheet' /* the question sheet's C3 M5 */ || (row.kind === 'assistant_text' && (row.phase === 'answer' || row.forHuman === true)) || (row.kind === 'error' && (row.scope === 'hook' || row.scope === 'plugin' || (row.scope === 'api' && row.severity === 'error')))
  || isPersistentNotice(row) // UX wave U3 (O-12, O-28): a message folds with its turn; a task's end with an outcome and a scheduled fire stay
  || (row.kind === 'plan' && row.waiting === true) // UX wave U1b (Interfaces §B, rule 4): a form folded away could not be answered
  || row.kind === 'gap'; // P5 O7 M8: events here were not delivered; a closed turn's fold never hides that

// P5 O9 (the M10 sitting): the rows the fold leaves in view, the persistent ones and, while any agent it names still
// works, an `Agent` call's row. A turn can end while the agents it started work in the background (a terminal session's
// engine runs them so, and its turn ends at once): their row stays in view, as a turn still running shows it, until
// every one of them has ended, then folds with the turn's other work. It stays the turn's work, so the divider is as
// before.
const AGENTS_ENDED: ReadonlySet<SubagentStatus> = new Set(['finished', 'finished_with_errors', 'stopped', 'unknown']);
export const staysInView = (row: Row): boolean => isPersistentRow(row) || (row.kind === 'subagent' && !AGENTS_ENDED.has(row.status));

// W1: a message held in MAWS's queue until the running turn ends, as the dimmed bubble the transcript's tail shows
// for it (Claude Desktop's pattern); it becomes its own turn when the queue releases it.
export function heldRow(entry: Pick<QueueEntry, 'queueId' | 'content' | 'createdAt'>): RowOf<'user'> {
  const text = userTextOf(entry.content);
  return { id: rowId.held(entry.queueId), turnId: null, at: entry.createdAt, kind: 'user', messageUuid: null, text: text.text, attachments: text.attachments, placeholders: text.placeholders, lines: text.lines, editable: false, steer: false, dropped: false, pending: 'held', ...anchorOf(text) /* E3 */ };
}

// An async ask's answers reach the engine as a steer of their envelope (`[MAWS ask <id>]` and the answered result's
// JSON, shared/maws/ask.ts): the ask a message's content answers that way, null for any other message. Read as the split
// reads it (ticket 704): a content that is one envelope alone, so a message with an attachment is never hidden whole.
export const askSteerOf = (content: string | ContentBlock[]): string | null => answerEnvelopeOf(content)?.call ?? null;

// Whether such a steer answered a capsule this state holds (the reducer's recordAskSteer): the capsule then reads
// Answered with the answers, and the envelope is no bubble, neither the steer's own nor (L276) the held one a Stop
// leaves in MAWS's queue with the same content while the steer waited for the running turn: drawn, it read "Your
// message" holding raw JSON. A steer that answered nothing here keeps its bubble.
export function askAnsweredHere(state: TranscriptState, askId: string): boolean {
  const owner = state.index.toolUses.get(askId as ToolUseId);
  return owner !== undefined && state.turns.get(owner)?.askSteers?.has(askId) === true;
}

// W1: a prompt held back into MAWS's queue (the engine reports it cancelled, and it is not lost: it waits in the queue).
// UX wave U4a (decision 12): on a mount with a stack (`'stacked'`), a message the stack draws while it is unread. The
// transcript draws neither (`withQueueTail`), and find counts neither (UX wave U3b, landing 2's panel, sweep#3).
export function queueOnly(row: Row, withdrawn: ReadonlySet<string>, waiting?: 'stacked'): boolean {
  if (row.kind !== 'user') return false;
  const message = row.messageUuid ?? row.beside ?? null; // UX wave U1c: an approval row drawn beside a message goes with it
  return (message !== null && withdrawn.has(message) && (row.dropped || row.pending !== undefined)) || (waiting === 'stacked' && row.unread === true);
}

// W1: what the session's transcript shows around its derived rows: none that is the queue's (`queueOnly`), and the held
// messages at the tail.
export function withQueueTail(rows: Row[], withdrawn: ReadonlySet<string>, tail: readonly Row[], waiting?: 'stacked'): Row[] {
  const read = rows.some((row) => queueOnly(row, withdrawn, waiting)) ? rows.filter((row) => !queueOnly(row, withdrawn, waiting)) : rows;
  const composed = tail.length === 0 ? read : [...read, ...tail];
  // board ticket 789: the running turn's line is the last row, below a prompt waiting for the engine and the messages
  // held for the next turn; it is the last line of the list read from its end
  let at = composed.length - 1;
  while (at >= 0 && composed[at]!.kind !== 'divider') at -= 1;
  const line = composed[at];
  if (line?.kind !== 'divider' || line.state !== 'working' || at === composed.length - 1) return composed;
  return [...composed.slice(0, at), ...composed.slice(at + 1), line];
}

// P5 O9: rows a mount keeps outside the store (a terminal session's reply its interrupt cut before the engine wrote it,
// `lane-a/stream/overlay.ts`), each after the last row of its turn, in their order, the turn's line aside (it ends the
// turn: board ticket 789); one whose turn is not drawn, last.
export function withPlacedRows(rows: Row[], placed: readonly Row[]): Row[] {
  if (placed.length === 0) return rows;
  const after = new Map<TurnId, Row[]>();
  const loose: Row[] = [];
  const last = new Map<TurnId, number>(); // a turn's last row but its line
  const lines = new Set<TurnId>(); // the turns that draw a line
  rows.forEach((row, i) => {
    if (row.turnId === null) return;
    if (row.kind === 'divider') lines.add(row.turnId);
    else last.set(row.turnId, i);
  });
  for (const row of placed) {
    if (row.turnId === null || (!last.has(row.turnId) && !lines.has(row.turnId))) loose.push(row);
    else after.set(row.turnId, [...(after.get(row.turnId) ?? []), row]);
  }
  const out: Row[] = [];
  rows.forEach((row, i) => {
    // a turn whose line is all it draws takes them before its line
    if (row.turnId !== null && row.kind === 'divider' && !last.has(row.turnId)) out.push(...(after.get(row.turnId) ?? []));
    out.push(row);
    if (row.turnId !== null && last.get(row.turnId) === i) out.push(...(after.get(row.turnId) ?? []));
  });
  return [...out, ...loose];
}

// The desk (DC9): the flat rows with each turn the engine was running drawn as an exit nobody saw closes it, at the
// turn's last event (`closedByUnseenExit`: what MAWS's disk follower writes for a transcript nobody is writing whose last
// turn never ended), the state untouched. For a host that knows the session runs no turn though no row ended one: the
// store keeps the turn open, so the drawing follows the host's word both ways. The turn's work area stays as the reader
// has it, which is what the store's toggle reads; a row an earlier turn shows is not drawn twice (flatten's rule).
// `asOf`: the rows of a saved copy (../../lane-b/saved-copy.ts), whose turn may run on: it draws no end.
export function restingRows(state: TranscriptState, rows: Row[], asOf = false): Row[] {
  let out = rows;
  for (const id of state.order) {
    const turn = state.turns.get(id)!;
    if (turn.state !== 'open' || !turn.accepted) continue;
    const first = out.findIndex((row) => row.turnId === id && row.kind !== 'time');
    if (first < 0) continue;
    let end = first + 1;
    while (end < out.length && out[end].turnId === id) end += 1;
    const ui = state.ui.expandedTurns.has(id) || state.ui.collapsedTurns.has(id) ? state.ui : { ...state.ui, expandedTurns: new Set([...state.ui.expandedTurns, id]) };
    const shown = new Set(out.slice(0, first).map((row) => row.id));
    const closed = deriveTurn(closedByUnseenExit(turn, turn.events.at(-1)?.at ?? turn.startedAt), { ...state, ui }).rows;
    out = [...out.slice(0, first), ...overlay(state.ui, closed).filter((row) => !shown.has(row.id) && !(asOf && row.kind === 'divider')), ...out.slice(end)];
  }
  return out;
}

export function turnSummary(turn: TurnState): TurnSummary {
  return deriveTurn(turn, null).summary;
}

// Stable per-turn selector for consumers that must not follow unrelated streaming batches.
export function turnRows(state: TranscriptState, id: TurnId): Row[] | undefined {
  const turn = state.turns.get(id);
  return turn ? rowsOfTurn(state, turn) : undefined;
}

// One turn's rows with its work area expanded (groups and cells as the reader left them), derived outside the memo:
// what a jump into a collapsed turn looks for, at the cost of that turn alone.
export function expandedTurnRows(state: TranscriptState, id: TurnId): Row[] {
  const turn = state.turns.get(id);
  if (!turn) return [];
  const ui: TranscriptUi = { ...state.ui, expandedTurns: new Set([...state.ui.expandedTurns, id]), collapsedTurns: new Set() };
  return deriveTurn(turn, { ...state, ui }).rows;
}

// A state whose every turn, group and cell is expanded and every rewound branch revealed: what tests read a whole session through.
export function withAllExpanded(state: TranscriptState): TranscriptState {
  const turns = [...state.order, ...(state.hidden?.turns ?? [])];
  const ui: TranscriptUi = { ...state.ui, expandedTurns: new Set(turns), collapsedTurns: new Set(), expandedGroups: new Set(), expandedCells: new Set(), revealedBoundaries: new Set(state.hidden?.branches.keys()), global: state.ui.global + 1, version: state.ui.version + 1 };
  const first = rowsOf({ ...state, ui });
  for (const row of first) {
    if (row.kind === 'group') {
      ui.expandedGroups.add(disclosureKeyOf(row) ?? row.id); // board ticket 852: the run's disclosure key
      for (const cell of row.cells) ui.expandedCells.add(cell.id);
    } else if (row.kind === 'cell') {
      ui.expandedCells.add(row.id);
      if (aloneInRun(row)) ui.expandedGroups.add(runOfOneId(row)); // board ticket 852: a call alone in its run opens as a run does
    } else if (row.kind === 'boundary' && row.boundaryKind === 'rewind') ui.revealedBoundaries.add(row.id);
  }
  ui.version += 1;
  ui.global += 1;
  return { ...state, ui };
}

// ---------------------------------------------------------------------------------------------------------------------
// Per-turn derivation

const waitsChanged = ({ waits }: MemoEntry, state: TranscriptState): boolean => waits !== undefined && waits.read !== state.waits && waits.of.some((id) => waits.read?.get(id) !== state.waits?.get(id));
const fatesChanged = ({ fates }: MemoEntry, state: TranscriptState): boolean => fates !== undefined && fates.read !== state.fates && fates.of.some((key) => fates.read?.get(key) !== state.fates?.get(key)); // RW10 G7
/** RW10 G7: a turn read again for a message's later step alone: every row that says what it said is the row it was. */
const keptRows = (rows: Row[], before: readonly Row[]): Row[] => {
  const held = new Map(before.map((row) => [row.id, row]));
  return rows.map((row) => (sameValue(held.get(row.id), row) ? held.get(row.id)! : row));
};

function rowsOfTurn(state: TranscriptState, turn: TurnState): Row[] {
  let memo = state.memo.get(turn.id);
  const stamp = state.ui.stamps.get(turn.id) ?? 0;
  const stale = !memo || memo.version !== turn.version || memo.uiVersion !== state.ui.global || memo.uiStamp !== stamp || (memo.agents !== undefined && memo.agents.read !== state.agents) || waitsChanged(memo, state);
  if (!memo || stale || fatesChanged(memo, state)) {
    const derived = deriveTurn(turn, state);
    if (memo && !stale) derived.rows = keptRows(derived.rows, memo.rows);
    memo = { version: turn.version, uiVersion: state.ui.global, uiStamp: stamp, rows: derived.rows, messages: derived.messages, work: derived.work, ...(derived.readAgents && { agents: { read: state.agents } }), ...(derived.agentIds.length > 0 && { waits: { read: state.waits, of: derived.agentIds } }), ...(derived.sent.length > 0 && { fates: { read: state.fates, of: derived.sent } }) };
    state.memo.set(turn.id, memo);
  }
  const { receipts, spills } = state.ui;
  if (receipts.size === 0 && spills.size === 0) return memo.rows;
  if (memo.overlay?.receipts !== receipts || memo.overlay.spills !== spills) memo.overlay = { receipts, spills, rows: overlay(state.ui, memo.rows) };
  return memo.overlay.rows;
}

// What the walk over a turn's events produces before grouping: cells and rows in event order.
type Item =
  | WorkItem
  // Placeholders the walk leaves and the resolution pass fills, once every event of the turn has been seen.
  | { kind: 'tool'; toolUseId: ToolUseId }
  | { kind: 'hook'; hookId: string }
  | { kind: 'request'; toolUseId: ToolUseId }
  | { kind: 'subagents'; group: SubagentGroup }
  | { kind: 'steer'; row: RowOf<'user'> } // a prompt folded into this turn: a persistent row at its delivery position (W1)
  | { kind: 'ask' | 'delivery'; toolUseId: ToolUseId } // E1: a `maws` call's row, filled once its result and events are seen
  | { kind: 'later'; row: () => Row } // E7: a message or listing row, filled once the turn's results and agents are known
  | { kind: 'artifact'; toolUseId: ToolUseId } // E2: as E1's, for an artifact call
  | { kind: 'browser_action'; toolUseId: ToolUseId } // E4c: as E2's, for a browser tool call
  | { kind: 'message'; toolUseId: ToolUseId } // P4-R7: a message tool's call, a message or (refused) a cell
  | { kind: 'advisory'; toolUseId: ToolUseId; row: RowOf<'error'> }; // UX wave U1c: the engine's advisory for a refused call, drawn unless that call's own row says it

// UX wave U3: the questions of an ask call, by its tool-use id, for the words of an answer's line
type CallQuestions = (call: string) => ReadonlyArray<{ question: string; header?: string }> | null;

interface SubagentGroup { id: RowId; at: string; calls: Set<ToolUseId> /* the calls that started one, whose results are the agents' own */; ends: Map<TaskId, Event<'subagent.finished'>> /* each one's end, heard in this turn */; again: Map<TaskId, string> /* when the engine last started one again: a wait of its own ended */; refs: SubagentRef[]; statuses: Map<TaskId, SubagentStatus>; lastTool: Map<TaskId, string | null>; phases: Map<TaskId, string> /* a workflow's phase, by its own task */; ended: boolean /* P5 O9: made before the session's process exited (TurnState.agentsEndedAt) */ }
interface Pending { kind: 'question' | 'plan'; use: Event<'tool.use'>; result?: Event<'tool.result'> /* a question's: what today's tool asked of a call in the sheet's form (questionsOfCall) */; answers: Record<string, string> | null; outcome: RowOf<'plan'>['outcome']; feedback: string | null; requestId: RequestId | null; error: string | null /* E1: the engine's refusal */ }

// E1 start: what a turn's events say about one `ask` call (its capsule) and one `send_file` call (its delivery row). The
// call opens the record; its tool result and the `maws.*` events the host's journal adds refine it; the disk path, which
// has neither events nor meta rows, still has the call, its result and the steer (residue 13).
interface AskRecord {
  use: Event<'tool.use'>;
  input: AskRecordedInput | null; // null: arguments the host refused (its result is the error); `blocking` absent: it waited
  opened: Event<'maws.ask.opened'> | null;
  askId: string | null; // the result's, when it named one
  answers: AskAnswer[] | null; // from `maws.ask.answered`, else an answered result
  asked: boolean; // acknowledged without answers: an async ask
  cancelled: AskCancelReason | null; // from `maws.ask.cancelled`: why
  stopped: boolean; // UX wave U2: its result is a refusal that reads stopped (the person's Stop), on every route
  resulted: boolean;
  error: string | null;
}
interface DeliveryRecord {
  use: Event<'tool.use'>;
  input: SendFileInput | null;
  delivered: DeliveredFile[] | null;
  caption: string | null | undefined; // undefined: no `maws.delivery.file` said
  urgency: 'normal' | 'high' | null;
  error: string | null;
  resulted: boolean; // E11: the call's result is in
}
// E1 end
// E2 start: what a turn's events say about one `artifact_create` or `artifact_update` call (its artifact row): the call
// opens it, its result fills the version (the first JSON text block, Decision Log 23), `maws.delivery.artifact` refines
// it; the disk path has the call and its result alone.
interface ArtifactRecord {
  use: Event<'tool.use'>;
  action: 'create' | 'update' | 'delete'; // UX wave U10b (M5, §C.4): an agent's delete
  artifactId: string;
  htmlPath: string;
  title: string | null; // the call's (an update may carry none), replaced by the result's or the event's
  deliverableId: string | null;
  version: number | null;
  announced: boolean; // `maws.delivery.artifact` said: the result no longer refines
  error: string | null;
  answered: boolean; // the call's result is in
  ownerAppSessionId: AppSessionId | null; // P2-E1: the ancestor whose record the version belongs to, as the result or the event names it
  revision: number | null; // P3-L (M6b fix wave 2): the revision written, as the result or the event names it
  why: string | null; // UX wave U10b: a refused delete's reason key (`why` in the refusal's JSON)
}
// E2 end
// E4c start: what a turn's events say about one browser tool call (its row): the call opens it, its result fills it,
// `maws.browser.action` refines what it carries. The sources are kept as they arrived and read once at resolution, so
// the order the result and the event came in does not matter; the disk path has the call and its result alone.
interface BrowserActionRecord {
  use: Event<'tool.use'>;
  tool: BrowserToolName;
  call: BrowserCallSummary;
  result: Event<'tool.result'> | null;
  event: Event<'maws.browser.action'> | null;
}
// E4c end

const isAborted = (reason: string | null) => reason !== null && reason.startsWith('aborted');

interface TurnDerivation {
  rows: Row[]; // as disclosed by the reader's expansion state
  messages: Row[]; // the message rows, disclosed or not
  summary: TurnSummary;
  cells: Cell[]; // every cell of the work area, disclosed or not
  work: TurnWork; // what the turn did, disclosed or not
  agentIds: readonly string[]; // the agents its rows name
  readAgents: boolean; // the rows read the host's agent lookup (L197): they re-derive when it changes
  sent: readonly string[]; // RW10 G7: where the messages it sent stand (`refKey`)
}

// How many per-turn derivations ran (instrumentation: the memo tests pin that readers of the memo derive nothing).
export const turnDerivations = { count: 0 };

function deriveTurn(turn: TurnState, state: TranscriptState | null): TurnDerivation {
  turnDerivations.count += 1;
  const ui = state?.ui;
  // UX wave U2b (decision 8): while the to-human view is in force no turn folds, in either view (`noTurnFold`)
  const expanded = ui ? ui.noTurnFold === true || ui.expandedTurns.has(turn.id) || (turn.state === 'open' && !ui.collapsedTurns.has(turn.id)) : false;
  const context: TurnContext = turnContextOf(turn); // UX wave U2: shared with the mods' asks
  const items: Item[] = [];
  const tools = new Map<ToolUseId, ToolRecord>();
  const hooks = new Map<string, HookRecord>();
  const subagents: SubagentGroup[] = [];
  const byTask = new Map<TaskId, SubagentGroup>();
  const byToolUse = new Map<ToolUseId, SubagentGroup>();
  const pendingRows = new Map<ToolUseId, Pending>();
  const asks = new Map<ToolUseId, AskRecord>(); // E1
  const deliveries = new Map<ToolUseId, DeliveryRecord>(); // E1
  const sideThreads = new Map<AppSessionId, RowOf<'side_thread'>>(); // E3
  const results = new Map<ToolUseId, Event<'tool.result'>>(); // E7: a SendMessage's or ListAgents' result, for its row
  const sentCalls = new Map<RowId, Event<'tool.use'>>(); // UX wave U2: a SendMessage's call, by the row it draws
  const peerFrames = new Map<MessageUuid, PeerFrame>(); // owners and spawn answers from the envelope, for its peer.message's row
  const artifacts = new Map<ToolUseId, ArtifactRecord>(); // E2
  const browserActions = new Map<ToolUseId, BrowserActionRecord>(); // E4c
  // P4-R7: a message tool's calls, apart from the turn's tool records: an accepted one is a message, not work the turn
  // did; one that is refused becomes the cell its record makes
  const messageCalls = new Map<ToolUseId, ToolRecord>();
  const sheetCalls = new Map<ToolUseId, { use: Event<'tool.use'>; result: Event<'tool.result'> | null }>(); // the question sheet's C3 M5
  const toolRecord = (toolUseId: ToolUseId): ToolRecord | undefined => tools.get(toolUseId) ?? messageCalls.get(toolUseId);
  const retracted = new Set<string>();
  const superseded = new Set<string>();
  const byMarker = new Map<string, LiveBlock>();
  const byComplete = new Map<string, LiveBlock>();
  for (const block of turn.live.values()) {
    if (block.markerEventId) byMarker.set(block.markerEventId, block);
    if (block.completeEventId) byComplete.set(block.completeEventId, block);
  }
  let user: RowOf<'user'> | null = null;
  let userBeside: RowOf<'user'>[] = []; // UX wave U1c: the approval rows beside the opening message, after it
  let model: string | null = null;
  let retry: RowOf<'error'> | null = null;
  let retryAt: string | null = null; // the first api.retry's time: the in-place row keeps its position
  const agentIds = new Map<ToolUseId, AgentId>();
  // E7: what this transcript knows of agents and peers, for a message row (this turn's own, then the turns before it),
  // read once the turn's events are all seen
  let knownAgents: KnownAgents[] | null = null;
  const known = (): KnownAgents[] => (knownAgents ??= [
    { refs: subagents.flatMap((group) => group.refs.map((ref) => ({ ...ref, agentId: ref.agentId ?? (ref.toolUseId ? (agentIds.get(ref.toolUseId) ?? null) : null) }))), ...namesOf(turn.events) },
    ...(state === null ? [] : earlierTurns(state, turn).map((earlier) => knownOfTurn(state, earlier))),
  ]);
  // L197: an agent no loaded turn launched, from the host's lookup (an older page's, a nested agent's); reading it is
  // recorded, so these rows re-derive when the lookup changes
  let readAgents = false;
  const agentOf = (key: string): SubagentRef | null => {
    const ref = agentNamed(known(), key);
    if (ref !== null || state === null) return ref;
    readAgents = true;
    const looked = state.agents?.get(key);
    return looked?.kind === 'agent' ? looked : null;
  };
  const sentRefs: string[] = []; // RW10 G7
  const fatesOf: FatesOf = (to, refs) => {
    sentRefs.push(...refs.map(refKey));
    return fatesFor(to, refs, state?.fates);
  };
  const titleOf = artifactTitlesIn(state, turn); // UX wave U2 (l6-artifacts-12)

  // *Turn boundaries on this engine*: the reducer retains a `command.lifecycle` on a turn only when it dropped that
  // turn's pending prompt, so its presence is the dropped mark. A prompt the engine folded into this turn
  // (`priority: 'next'`) is the turn's only other prompt message: a steer bubble, which is never dropped.
  let openerDropped = false;
  const companions = new Set<MessageUuid>(); // UX wave U3: the messages a peer.message of this turn draws (their user.message draws no bubble)
  for (const event of turn.events) {
    if (event.kind === 'peer.message' && event.messageUuid !== null) companions.add(event.messageUuid);
    if (event.kind === 'boundary.retraction') for (const uuid of event.retractedMessageUuids) retracted.add(uuid);
    if (event.kind === 'assistant.block.complete') for (const uuid of event.supersedes) superseded.add(uuid);
    if (event.kind === 'command.lifecycle') openerDropped = true;
  }
  const dropped = (messageUuid: string | null) => messageUuid !== null && (retracted.has(messageUuid) || superseded.has(messageUuid));
  // an async ask's answer steer whose capsule this state answered is no bubble (askAnsweredHere; the reducer recorded
  // it when the steer arrived, so before this turn derives)
  const answersHeldAsk = (event: Event<'user.message'>): boolean => {
    const askId = state === null ? null : askSteerOf(event.content);
    return askId !== null && askAnsweredHere(state!, askId);
  };
  // W1: a prompt waiting for the engine while another turn runs is a `next` steer (Enter while a turn runs); a `now`
  // one waits only until the engine has stopped that turn. Its bubble sits at the tail, dimmed, until the engine takes
  // it (the reducer re-derives every waiting turn when the running turn changes).
  const waiting = state !== null && turn.state === 'open' && !turn.accepted && runningTurn(state) !== null && !openerDropped;
  // U1c: a row drawn from given content (the words beside a message's grants, an approval's sentence) draws that content
  const userRow = (event: Event<'user.message'>, id: RowId, editable: boolean, steer = false, content?: Event<'user.message'>['content']): RowOf<'user'> => {
    const text = userTextOf(content ?? event.content);
    return {
      id, turnId: turn.id, at: event.at, kind: 'user', messageUuid: event.messageUuid, text: text.text, attachments: text.attachments, placeholders: text.placeholders, lines: text.lines, editable: editable && !isShort(event) /* RW5 */ && text.comments === null /* UX wave U5a: one text cannot hold several comments' framing */, steer, dropped: !steer && openerDropped,
      ...(answerEnvelopeOf(content ?? event.content) !== null && { answer: true as const }), // board ticket 715: by content, as the split reads it
      ...(waiting && !steer && { pending: 'next' as const }),
      ...(turn.waited && turn.state === 'open' && !turn.accepted && !openerDropped && !steer && { unread: true as const }), // UX wave U4a (decision 12)
      ...anchorOf(text), // E3
    };
  };
  // UX wave U3 (decision 10); U1c (the U1c document, Design 2 and Interfaces §C, 5): the rows of a person's message. A
  // message that carries consent marks is drawn by its lines: the bubble for its other words, the grant lines taken out,
  // and one approval row per mark after it, in order (an approval row beside its message is no point to rewind to and no
  // prompt to edit); with no other words the first mark takes the message's own row. When the lines do not give exactly
  // the marks, the bubble keeps the whole text and every mark still gets its row, so no approval is lost to a text this
  // rule did not foresee. One mark on a text that is its sentence is the one row it always was.
  // U1c (Decision Log 45): an approval row says the engine started its message only when its turn is accepted (the
  // message's `turn.started`, or its `started` folding it into the running turn); in every other state it waits
  const started = turn.accepted ? { started: true as const } : {};
  const messageRows = (event: Event<'user.message'>, id: RowId, editable: boolean, steer = false): RowOf<'user'>[] => {
    const marks = consentMarks(event);
    if (marks.length === 0) return [userRow(event, id, editable, steer)];
    const beside = (from: number) => marks.slice(from).map((mark, n): RowOf<'user'> => ({
      ...userRow(event, rowId.grant(event.messageUuid ?? event.id, from + n), false, steer, consentMessage(mark.kind, mark.subject)), messageUuid: null, consent: mark, ...started,
      ...(event.messageUuid !== null && { beside: event.messageUuid }),
    }));
    const words = wordsBesideGrants(event.content, marks);
    if (words === undefined) return [userRow(event, id, editable, steer), ...beside(0)];
    if (words === null) return [{ ...userRow(event, id, editable, steer), consent: marks[0]!, ...started }, ...beside(1)];
    return [userRow(event, id, editable, steer, words), ...beside(0)];
  };
  const openingRows = ([first, ...beside]: RowOf<'user'>[]): [RowOf<'user'>, RowOf<'user'>[]] => [first!, beside];
  // UX wave U3 (UC-2, "Where a row sits"; the U3a document, decision 5): the items an arrival made, by its class, and
  // those that came before any of the turn's work (head.ts, the reducer's reading too), so the resolution pass can place
  // them
  const arrivals = new Map<Item, Arrival['class']>();
  const atHead = new Set<Item>();
  let headOpen = true;
  const arrive = (item: Item, of: Arrival['class']) => {
    arrivals.set(item, of);
    if (headOpen) atHead.add(item);
    items.push(item);
  };
  const questionsOf: CallQuestions = (call) => callQuestions(turn, state, call as ToolUseId);
  // The whole-branch review's finding 3: what this turn knows of each task's ground (its start's `isBackground`, as a
  // later update sets it), for the ends an older engine host tells only as `task.notification` (one without the
  // `arrivals` mark, while the window holds no end arrival of the task: reduce.ts, taskEndArrived). A task not known as a
  // foreground one gets its line: an older host's transcript backfill tells a background end with no start (the delta
  // review's finding). The lines drawn are no work of the turn's: the wire said the task ended, mostly after the turn's
  // answer, which stays its answer
  const inBackground = new Map<TaskId, boolean>();
  const olderHostEnds = new Set<RowId>();

  const blockRow = (block: LiveBlock, at: string): Item | null => {
    const live = !block.completed;
    if (dropped(block.messageUuid)) return null;
    if (block.isApiErrorMessage) return { kind: 'row', row: { id: block.rowId, turnId: turn.id, at, kind: 'error', severity: 'error', text: block.buffer, attempt: null, scope: 'api', lostAttentionCount: null } };
    // The mod adapter already rejects empty source text. Rewritten text is presentation-only and never reaches this guard.
    if (block.blockType === 'text' && !live && block.buffer.trim() === '') return null;
    if (block.blockType === 'text') return { kind: 'text', row: { id: block.rowId, turnId: turn.id, at, kind: 'assistant_text', messageUuid: block.messageUuid, blockIndex: block.blockIndex, markdown: block.buffer, live, phase: 'answer', model: block.model } };
    if (block.blockType === 'thinking') {
      // UX wave U2 (X1, decision 2): the engine's recorded duration when one came; else, for a block that streamed, the
      // time MAWS measured from its first delta to its completion
      const recordedMs = block.recordedMs ?? null;
      // A completed thinking block with no text (a signature-only block) has nothing to disclose (W1). UX wave U2 (ticket 479):
      // one with a recorded duration has its time to say, so it travels: inside an opened run it is a `Thought for Ns` line
      // at ten seconds or more, and outside a run it is a row at one second or more (groups.ts).
      if (!live && block.buffer.trim() === '' && recordedMs === null) return null;
      const durationMs = recordedMs ?? (block.completedAt !== null && block.markerEventId !== null ? Date.parse(block.completedAt) - Date.parse(at) : null);
      return { kind: 'thinking', row: { id: block.rowId, turnId: turn.id, at, kind: 'thinking', messageUuid: block.messageUuid, text: block.buffer, live, durationMs, recordedMs } };
    }
    return null;
  };
  // Agents started one after another share one row (spec 2026-12-23), whichever messages started them, with nothing but
  // thoughts between them; those a process's end took and those started after it are apart.
  const subagentGroupFor = (at: string, key: RowId): SubagentGroup => {
    const previous = items.findLast((item) => item.kind !== 'thinking');
    const last = previous?.kind === 'subagents' ? previous.group : null;
    const ended = turn.agentsEndedAt !== undefined && position < turn.agentsEndedAt;
    if (last !== null && last.ended === ended) return last;
    const group: SubagentGroup = { id: key, at, refs: [], statuses: new Map(), lastTool: new Map(), phases: new Map(), calls: new Set(), ends: new Map(), again: new Map(), ended };
    subagents.push(group);
    items.push({ kind: 'subagents', group });
    return group;
  };
  const addRef = (group: SubagentGroup, ref: SubagentRef) => {
    if (group.refs.some((existing) => existing.taskId === ref.taskId)) return;
    group.refs.push(ref);
    byTask.set(ref.taskId, group);
    if (ref.toolUseId) byToolUse.set(ref.toolUseId, group);
    if (group.refs.length === 1) group.id = rowId.subagent(ref.taskId);
  };

  // RW5: the last event of the turn whose content has not come; of what the walk made up to it nothing is drawn
  const witnessAt = lastWitness(state, turn);
  const cutAt = lastUndrawn(state, turn);
  let witnessItems = 0;
  let unread: { items: number; opening: boolean } | null = null;
  const passed = () => (unread = { items: items.length, opening: user !== null });

  let position = 0; // the event's place in `turn.events`, for `agentsEndedAt`
  for (const [at, event] of turn.events.entries()) {
    position = at;
    if (witnessAt >= 0 && at === witnessAt + 1) witnessItems = items.length;
    if (cutAt >= 0 && at === cutAt + 1) passed();
    if (headOpen && headRole(event, turn.id) === 'work') headOpen = false;
    switch (event.kind) {
      case 'user.message': {
        if (event.isSynthetic && event.arrival !== undefined) { // UX wave U3: what the engine told the agent, one notice per arrival
          event.arrival.forEach((entry, n) => {
            const known = carriedOf([entry])[0];
            const sheet = known === undefined ? sheetDeliveriesOf([entry]) : [];
            if (sheet.length > 0 || (known === undefined && isSheetRing([entry]))) return arrive({ kind: 'later', row: () => sheetNotice(event, sheet, n, turn.id) }, 'answer'); // the question sheet's C3 M5: as today's answer draws; C5, MAWS's ring too
            const prompt = known === undefined ? pluginPromptOf([entry]) : null;
            if (prompt !== null) return arrive({ kind: 'later', row: () => pluginNotice(event, prompt, n, turn.id) }, 'plugin');
            if (known === undefined || known.class === 'consent') return; // a class this build does not know; consent is the person's prompt
            arrive({ kind: 'later', row: () => noticeOf(event, known, n, turn.id, questionsOf) }, known.class);
          });
        } else if (event.origin === INTERRUPT_CUT) { // P5 O9: the reply an interrupt cut off, as the sminos bridge records it
          const row = cutRowOf(event, turn.id);
          if (row) items.push({ kind: 'row', row });
        } else if (event.bash?.part === 'input') {
          items.push({ kind: 'row', row: bashRowOf(event, turn.id) });
        } else if (event.bash?.part === 'output') {
          const at = items.findIndex((item) => item.kind === 'row' && item.row.kind === 'bash' && item.row.exitCode === null);
          if (at >= 0) items[at] = { kind: 'row', row: withBashOutput((items[at] as { row: RowOf<'bash'> }).row, event) };
        } else if (isLocalCommand(event.origin, event.content) && !event.isSynthetic) { // a synthetic one is the engine's caveat for the model (W1)
          const row = localCommandRow(event, turn.id); // UX wave U3b: whether it stands alone is read on the drawn rows, below
          if (row) items.push({ kind: 'row', row });
        } else if (isInterruptionMarker(event.origin, event.content)) {
          // The engine's interrupt marker is never a bubble, whatever turn it landed in: the stopped divider says it.
        } else if (originOf(event.origin) === 'engine') {
          // The engine's own trigger (C4's disk `<task-notification>` record, origin 'task-notification'): an engine turn
          // has no user row; its divider reads Continued and the subagent row says what finished.
        } else if (originOf(event.origin) === 'peer' && hasCompanion(event, companions, peerFrames)) {
          // E7: a message from another session or an in-process agent: its companion event (peer.message,
          // subagent.message) draws it; a peer text no reader claims keeps its bubble below, so nothing is lost
        } else if (answersHeldAsk(event)) {
          // an async ask's answer: its capsule draws it (above)
        } else if (event.messageUuid !== null && opensTurn(event, turn.id) && user === null && !dropped(event.messageUuid)) {
          [user, userBeside] = openingRows(messageRows(event, rowId.user(event.messageUuid), true));
        } else if (turn.id === turnIdOf.ofEvent(event.id) && user === null && !event.isSynthetic) {
          [user, userBeside] = openingRows(messageRows(event, rowId.userOfEvent(event.id), false));
        } else if (!event.isSynthetic && !isInterruptionMarker(event.origin, event.content) && !dropped(event.messageUuid)) {
          for (const row of messageRows(event, event.messageUuid === null ? rowId.userOfEvent(event.id) : rowId.user(event.messageUuid), true, true)) items.push({ kind: 'steer', row });
        }
        break;
      }
      case 'assistant.block.delta': {
        const block = byMarker.get(event.id);
        if (!block) break;
        const item = blockRow(block, event.at);
        if (item) items.push(item);
        break;
      }
      case 'assistant.block.complete': {
        model = event.model;
        const paired = byComplete.get(event.id);
        if (event.block.type === 'tool_use') break;
        if (paired?.markerEventId) break; // emitted at its first delta's position
        if (paired) {
          const item = blockRow(paired, event.at);
          if (item) items.push(item);
        }
        break;
      }
      case 'tool.use': {
        if (dropped(event.messageUuid)) break;
        const presentation = presentationOf(event.toolName);
        if (presentation === 'cell') {
          tools.set(event.toolUseId, { use: event, result: null, safeguard: 'not_evaluated', elapsedSeconds: 0, humanDecision: false, backgroundTaskId: null, backgroundDone: false, exited: turn.agentsEndedAt !== undefined && position < turn.agentsEndedAt /* UX wave U4a */ });
          items.push({ kind: 'tool', toolUseId: event.toolUseId });
        } else if (presentation === 'subagent') {
          const input = record(event.input);
          const group = subagentGroupFor(event.at, rowId.subagent(event.toolUseId as string as TaskId));
          group.calls.add(event.toolUseId);
          addRef(group, {
            taskId: event.toolUseId as string as TaskId, agentId: null, toolUseId: event.toolUseId, name: str(input.description, event.toolName), glyph: glyphFor(event.toolUseId),
            kind: event.toolName === 'Workflow' ? 'workflow' : 'agent', subagentType: typeof input.subagent_type === 'string' ? input.subagent_type : null,
          });
        } else if (presentation === 'agent_message') {
          sentCalls.set(rowId.agentMessage(event.id), event); // UX wave U2: the call its caption step reads
          items.push({ kind: 'later', row: () => sendMessageRow(event, results.get(event.toolUseId), turn.id, known(), agentOf, context) }); // E7: `to` classified against what the transcript knows; the result refines it
        } else if (presentation === 'ask') { // E1
          const input = AskRecordedInputSchema.safeParse(event.input);
          asks.set(event.toolUseId, { use: event, input: input.success ? input.data : null, opened: null, askId: null, answers: null, asked: false, cancelled: null, stopped: false, resulted: false, error: null });
          items.push({ kind: 'ask', toolUseId: event.toolUseId });
        } else if (presentation === 'delivery') { // E1
          const input = SendFileInputSchema.safeParse(event.input);
          deliveries.set(event.toolUseId, { use: event, input: input.success ? input.data : null, delivered: null, caption: undefined, urgency: null, error: null, resulted: false });
          items.push({ kind: 'delivery', toolUseId: event.toolUseId });
        } else if (presentation === 'agent_list') { // E7
          items.push({ kind: 'later', row: () => agentListRow(event, results.get(event.toolUseId), turn.id, context) });
        } else if (presentation === 'artifact') { // E2
          artifacts.set(event.toolUseId, artifactOfCall(event));
          items.push({ kind: 'artifact', toolUseId: event.toolUseId });
        } else if (presentation === 'browser_action') { // E4c
          browserActions.set(event.toolUseId, browserActionOfCall(event));
          items.push({ kind: 'browser_action', toolUseId: event.toolUseId });
        } else if (presentation === 'message') { // P4-R7: a cell's record too, for the call that turns out refused
          messageCalls.set(event.toolUseId, { use: event, result: null, safeguard: 'not_evaluated', elapsedSeconds: 0, humanDecision: false, backgroundTaskId: null, backgroundDone: false });
          items.push({ kind: 'message', toolUseId: event.toolUseId });
        } else if (presentation === 'sent') { // tool rows
          messageCalls.set(event.toolUseId, { use: event, result: null, safeguard: 'not_evaluated', elapsedSeconds: 0, humanDecision: false, backgroundTaskId: null, backgroundDone: false });
          sentCalls.set(rowId.agentMessage(event.id), event);
          items.push({ kind: 'message', toolUseId: event.toolUseId });
        } else {
          // the question sheet's C3 M5 (§I, S9): a call the sheet answers is no question row; its result settles which it is
          if (isSheetUse(event, null)) sheetCalls.set(event.toolUseId, { use: event, result: null });
          else pendingRows.set(event.toolUseId, pendingOf(presentation, event));
          items.push({ kind: 'request', toolUseId: event.toolUseId });
        }
        break;
      }
      case 'tool.result': {
        const rec = toolRecord(event.toolUseId);
        if (rec) rec.result = event;
        if (rec && movedToBackground(rec, event)) rec.moved = true; // UX wave U4a (decision 33)
        const group = byToolUse.get(event.toolUseId);
        const ref = group?.refs.find((ref) => ref.toolUseId === event.toolUseId);
        if (group && ref && event.isError) group.statuses.set(ref.taskId, stoppedCall(event, context) ? 'stopped' : 'finished_with_errors'); // tool rows: stopped by the person, it did not fail
        const agentId = record(event.structured).agentId;
        if (typeof agentId === 'string') agentIds.set(event.toolUseId, agentId as AgentId);
        // the question sheet's C3 M5: either form of the tool may have been answered by the other's (`isSheetAnswered`), so the
        // result says whether the call is the sheet's, whatever its input's form said before
        const question = sheetCalls.get(event.toolUseId)?.use ?? pendingRows.get(event.toolUseId)?.use;
        if (question !== undefined && isSheetUse(question, event)) {
          pendingRows.delete(event.toolUseId);
          sheetCalls.set(event.toolUseId, { use: question, result: event });
        } else if (sheetCalls.delete(event.toolUseId)) pendingRows.set(event.toolUseId, pendingOf('question', question!));
        const pending = pendingRows.get(event.toolUseId);
        if (pending?.kind === 'question') pending.result = event;
        // DC9 start: the ask mod's tool keeps no structured answers, so they are read from its result's text, where the
        // human's decline is the engine's refusal inside `<tool_use_error>`: an empty answer map (Skipped), not an error
        const askMod = pending !== undefined && isAskModTool(pending.use.toolName);
        if (askMod && pending.answers === null) {
          pending.answers = askModAnswers(questionsOfCall(pending.use, event), event);
        }
        // DC9 end
        if (pending?.kind === 'question' && pending.answers === null && !askMod /* DC9 */) {
          const answers = record(event.structured).answers;
          if (typeof answers === 'object' && answers !== null) pending.answers = answers as Record<string, string>;
        }
        // E1 (A-17): the engine refused the call before any request reached the human (its own validation error, such as
        // a preview that is not HTML), so there was no card to show it on: the question row says so. A decline is a
        // denial or a plain error text, never wrapped in `<tool_use_error>` (DC9: but the ask mod's is, and answered above).
        if (pending?.kind === 'question' && event.isError && event.denial === null && !(askMod && pending.answers !== null)) pending.error = engineRefusalOf(resultText(event.content));
        const ask = asks.get(event.toolUseId); // E1
        // UX wave U2 (the architect's ruling on the stopped ask): a refusal that reads stopped withdraws the ask, as the
        // host's own cancellation does live, so a file and another machine's rows read it the same
        if (ask) resultOfAsk(ask, event, event.denial !== null && denialDisposition(event.denial, context, context.continued.has(event.toolUseId)).disposition === 'stopped');
        const delivery = deliveries.get(event.toolUseId); // E1
        if (delivery) resultOfDelivery(delivery, event);
        if (group && ref?.kind === 'workflow') nameWorkflowRun(group, ref, event.structured, byTask); // E7
        results.set(event.toolUseId, event); // E7
        const artifact = artifacts.get(event.toolUseId); // E2
        if (artifact) resultOfArtifact(artifact, event);
        const browserAction = browserActions.get(event.toolUseId); // E4c
        if (browserAction) browserAction.result = event;
        break;
      }
      case 'tool.safeguard': {
        const rec = toolRecord(event.toolUseId);
        if (rec) rec.safeguard = event.verdict;
        break;
      }
      case 'tool.summary': break; // Code-mode rows retain their own facts, never a paid batch caption.
      case 'tool.progress': {
        const rec = toolRecord(event.toolUseId);
        if (rec) rec.elapsedSeconds = Math.max(rec.elapsedSeconds, event.elapsedSeconds);
        break;
      }
      case 'subagent.started':
      case 'task.started': {
        const kind = event.kind === 'task.started' ? event.taskType : 'local_agent';
        if (kind !== 'local_agent' && kind !== 'local_workflow') {
          const rec = event.toolUseId ? tools.get(event.toolUseId) : undefined;
          if (rec) rec.backgroundTaskId = event.taskId;
          if (event.kind === 'task.started') inBackground.set(event.taskId, event.isBackground);
          break;
        }
        const existing = event.toolUseId ? byToolUse.get(event.toolUseId) : undefined;
        const group = existing ?? subagentGroupFor(event.at, rowId.subagent(event.taskId));
        if (existing && event.toolUseId) {
          // The tool use's placeholder ref (keyed on the tool use id) becomes the task's ref.
          const at = group.refs.findIndex((ref) => ref.toolUseId === event.toolUseId);
          const ref = group.refs[at];
          group.refs[at] = { ...ref, taskId: event.taskId, name: event.description, glyph: glyphFor(event.taskId), subagentType: event.kind === 'subagent.started' ? event.subagentType : ref.subagentType, kind: kind === 'local_workflow' ? 'workflow' : 'agent' };
          byTask.set(event.taskId, group);
          if (at === 0) group.id = rowId.subagent(event.taskId);
        } else {
          addRef(group, { taskId: event.taskId, agentId: null, toolUseId: event.toolUseId, name: event.description, glyph: glyphFor(event.taskId), kind: kind === 'local_workflow' ? 'workflow' : 'agent', subagentType: event.kind === 'subagent.started' ? event.subagentType : null });
        }
        if (group.statuses.has(event.taskId)) {
          group.again.set(event.taskId, event.at);
          group.ends.delete(event.taskId);
        }
        group.statuses.set(event.taskId, 'started');
        break;
      }
      case 'subagent.progress': {
        const group = byTask.get(event.taskId);
        if (!group) break;
        group.statuses.set(event.taskId, 'working');
        group.lastTool.set(event.taskId, event.lastToolName);
        break;
      }
      case 'workflow.progress': {
        const group = byTask.get(event.taskId);
        if (!group) break;
        const phases = Array.isArray(event.progress) ? event.progress.map(record).filter((entry) => entry.type === 'workflow_phase') : [];
        const title = phases.at(-1)?.title;
        if (typeof title === 'string' && title.length > 0) group.phases.set(event.taskId, title);
        group.statuses.set(event.taskId, 'working');
        break;
      }
      case 'subagent.finished':
      case 'task.notification': {
        const group = byTask.get(event.taskId) ?? (event.kind === 'task.notification' && event.toolUseId !== null ? byToolUse.get(event.toolUseId) : undefined);
        if (group) {
          const taskId = event.kind === 'task.notification' ? group.refs.find((ref) => ref.toolUseId === event.toolUseId)?.taskId ?? event.taskId : event.taskId;
          group.statuses.set(taskId, AGENT_ENDED_AS[event.status]);
          if (event.kind === 'subagent.finished') group.ends.set(taskId, event);
          break;
        }
        for (const rec of tools.values()) {
          if (rec.backgroundTaskId !== event.taskId && (event.kind !== 'task.notification' || rec.use.toolUseId !== event.toolUseId)) continue;
          rec.backgroundDone = true;
          rec.ended = { outcome: event.status, summary: event.summary ?? '', detail: event.reason, durationMs: null, at: event.at };
        }
        // an older host's end yields to the same task's end arrival in the window (the handover round)
        if (event.kind === 'task.notification' && event.arrivals !== true && inBackground.get(event.taskId) !== false && !(state !== null && taskEndArrived(state, event.taskId))) {
          const row = olderHostNotice(event, turn.id);
          olderHostEnds.add(row.id);
          items.push({ kind: 'row', row });
        }
        break;
      }
      case 'task.updated':
        if (event.patch.isBackground !== undefined) inBackground.set(event.taskId, event.patch.isBackground);
        break;
      case 'subagent.message': {
        const relayed = relayedRow(event, turn.id);
        if (relayed !== null) {
          items.push({ kind: 'row', row: relayed });
          break;
        }
        if (event.direction === 'from_child') { // E7: the agent by its title, a hand-back as its report
          arrive({ kind: 'later', row: () => agentMessageRow(event, turn.id, agentOf) }, 'subagent');
          break;
        }
        const name = event.direction === 'to_child' ? event.toAgentId : event.fromAgentId;
        const preview = previewOf(event.text); // UX wave U3 (O-12): one line, the whole message opened under it
        items.push({ kind: 'row', row: { id: rowId.agentMessage(event.id), turnId: turn.id, at: event.at, kind: 'agent_message', direction: event.direction, flow: event.direction === 'to_child' ? 'out' : 'in', from: null, to: null, ...(name !== null && { who: name }), text: agentMessageCopy(event.direction, name, preview), body: unwrapped(event.text) } });
        break;
      }
      case 'permission.requested':
      case 'question.requested':
      case 'plan.requested':
      case 'dialog.requested':
      case 'elicitation.requested': {
        const toolUseId = 'toolUseId' in event ? event.toolUseId : null;
        const pending = toolUseId ? pendingRows.get(toolUseId) : undefined;
        if (pending) pending.requestId = event.requestId;
        break; // UX wave U1b (§B, rule 3): no row for a request; it is drawn in its call's row or at the transcript's end
      }
      case 'permission.resolved': {
        const rec = toolRecord(event.toolUseId);
        if (rec && event.resolvedBy === 'user') rec.humanDecision = true;
        break;
      }
      case 'question.answered': {
        const pending = pendingRows.get(event.toolUseId);
        if (pending) pending.answers = event.answers;
        break;
      }
      case 'plan.resolved': {
        const pending = pendingRows.get(event.toolUseId);
        if (pending) {
          pending.outcome = event.outcome;
          pending.feedback = event.feedback;
        }
        break;
      }
      case 'hook.started':
      case 'hook.finished': {
        const existing = hooks.get(event.hookId);
        if (existing) {
          if (event.kind === 'hook.started') existing.started = event;
          else existing.finished = event;
        } else {
          hooks.set(event.hookId, { started: event.kind === 'hook.started' ? event : null, finished: event.kind === 'hook.finished' ? event : null });
          items.push({ kind: 'hook', hookId: event.hookId });
        }
        break;
      }
      case 'boundary.compaction':
      case 'boundary.reset':
      case 'boundary.retraction':
        items.push({ kind: 'row', row: boundaryRow(event, turn.id) });
        break;
      case 'api.retry': {
        const first = retryAt === null;
        retryAt ??= event.at;
        retry = { id: rowId.retry(turn.id), turnId: turn.id, at: retryAt, kind: 'error', severity: 'transient', text: retryCopy(event.attempt, event.maxRetries, event.errorStatus, event.error), attempt: { n: event.attempt, max: event.maxRetries }, scope: 'api', lostAttentionCount: null };
        if (first) items.push({ kind: 'row', row: retry }); // later retries replace this row in place (resolution pass)
        break;
      }
      case 'error.raised':
        items.push({ kind: 'row', row: { id: rowId.error(event.id), turnId: turn.id, at: event.at, kind: 'error', severity: 'error', text: event.message, attempt: null, scope: event.scope, lostAttentionCount: null } });
        break;
      case 'notice.posted':
        if (isHistoryGap(event)) items.push({ kind: 'row', row: gapRow(event, turn.id) }); // P5 O7 M2
        else if (!supersededByHookRow(event)) {
          const advised = advisedCall(event); // UX wave U1c (Design 1, ruling F6)
          items.push(advised === null ? { kind: 'row', row: noticeRow(event, event.text, turn.id) } : { kind: 'advisory', toolUseId: advised, row: noticeRow(event, event.text, turn.id) });
        }
        break;
      case 'plugin.log':
      case 'plugin.load_issue':
        items.push({ kind: 'row', row: pluginRow(event, turn.id) });
        break;
      // E1 start: the host's account of a `maws` call, routed here by its tool use (reduce.ts)
      case 'maws.ask.opened':
      case 'maws.ask.answered':
      case 'maws.ask.cancelled': {
        const ask = event.toolUseId === null ? undefined : asks.get(event.toolUseId);
        if (!ask) break;
        if (event.kind === 'maws.ask.opened') ask.opened = event;
        else if (event.kind === 'maws.ask.answered') ask.answers = event.answers;
        else ask.cancelled = event.reason;
        break;
      }
      case 'maws.delivery.file': {
        const delivery = event.toolUseId === null ? undefined : deliveries.get(event.toolUseId);
        if (!delivery) break;
        delivery.delivered = event.deliverables;
        delivery.caption = event.caption;
        delivery.urgency = event.urgency;
        break;
      }
      // E1 end
      // E3 start: a side thread's row, one per child (reduce.ts routes every later event of the thread to this turn)
      case 'side.thread.opened':
      case 'side.thread.summarised': {
        const row = sideThreadRow(sideThreads, event, turn.id);
        if (row) items.push({ kind: 'row', row });
        break;
      }
      // E3 end
      // E7 start: a message from another session, at its arrival position (its user.message draws no bubble)
      case 'peer.message':
        arrive({ kind: 'row', row: inboundRow(event, turn.id, event.messageUuid === null ? undefined : peerFrames.get(event.messageUuid)) }, 'peer');
        break;
      // E7 end
      // E2 start: the host's account of an artifact call, routed here by its tool use (reduce.ts)
      case 'maws.delivery.artifact': {
        const artifact = event.toolUseId === null ? undefined : artifacts.get(event.toolUseId);
        if (!artifact) break;
        Object.assign(artifact, { deliverableId: event.deliverableId, version: event.version, title: event.title, announced: true, ownerAppSessionId: event.ownerAppSessionId ?? null /* P2-E1 */, revision: event.revision ?? artifact.revision /* P3-L */ });
        break;
      }
      // E2 end
      // E4c start: the host's account of a browser tool call, routed here by its tool use (reduce.ts)
      case 'maws.browser.action': {
        const browserAction = event.toolUseId === null ? undefined : browserActions.get(event.toolUseId);
        if (browserAction) browserAction.event = event;
        break;
      }
      // E4c end
      default:
        break;
    }
  }

  if (cutAt >= 0 && cutAt === turn.events.length - 1) passed();
  const { items: unreadItems, opening: unreadOpening } = (unread as { items: number; opening: boolean } | null) ?? { items: 0, opening: false };
  const witnessRows = new Set<string>();
  const unreadRows = new Set<string>(); // by row and by cell

  // Resolve the placeholders now that every event of the turn has been seen: tool and hook cells, question and plan
  // rows, subagent rows. The retry row updates in place: the last api.retry event's text at the first one's position.
  const retryRow = retry;
  const resolved: (WorkItem | Extract<Item, { kind: 'steer' }> | { kind: 'notice'; row: RowOf<'error'> })[] = [];
  // UX wave U3 (decision 5): the rows of the arrivals that came before any of the turn's work, by class
  const heads = new Map<(typeof resolved)[number], Arrival['class']>();
  const advisories = new Map<(typeof resolved)[number], ToolUseId>(); // UX wave U1c: each advisory's entry, by the call it names
  for (const [n, item] of items.entries()) {
    const from = resolved.length;
    const arrivalClass = arrivals.get(item);
    switch (item.kind) {
      case 'tool': {
        const rec = tools.get(item.toolUseId)!;
        const end = state?.index.ends.get(item.toolUseId) ?? (rec.backgroundTaskId === null ? undefined : state?.index.ends.get(rec.backgroundTaskId)); // tool rows: heard in a later turn
        if (end !== undefined) Object.assign(rec, { ended: end, backgroundDone: true });
        resolved.push({ kind: 'cell', cell: headCell(cellOf(rec, context, ui?.expandedCells.has(cellId.tool(rec.use.toolUseId)) ?? false, undefined, titleOf), rec, state?.cut?.heads) });
        break;
      }
      case 'hook': {
        // A hook that ran and let things go on, or is still running, shows nothing; one that got in the way is a notice
        // outside the work area, so it stays in view when the turn folds (model/hooks.ts; W1). One read from disk is
        // named after its record (C4's backfill), and goes when a retraction removes that record (a sibling branch, a
        // rewritten file).
        if (retracted.has(item.hookId)) break;
        const rec = hooks.get(item.hookId)!;
        const notice = hookNotice(rec);
        const at = (rec.started ?? rec.finished)!;
        if (notice) resolved.push({ kind: 'notice', row: { id: rowId.hook(item.hookId), turnId: turn.id, at: at.at, kind: 'error', attempt: null, scope: 'hook', lostAttentionCount: null, ...notice } });
        break;
      }
      case 'request': {
        const sheetCall = sheetCalls.get(item.toolUseId); // the question sheet's C3 M5
        const pending = pendingRows.get(item.toolUseId);
        const row = sheetCall !== undefined ? sheetRowOf(sheetCall.use, sheetCall.result, turn.id, state?.index.sheet ?? null) : pending === undefined || isUnsettled(pending, turn, state) ? null : requestOrHistoricalRow(pending, turn.id, state);
        if (row) resolved.push({ kind: 'row', row });
        break;
      }
      // E1 start
      case 'ask':
        resolved.push({ kind: 'row', row: askRow(asks.get(item.toolUseId)!, turn.id, context, turn.askSteers, ui?.waitingForms) });
        break;
      case 'delivery':
        resolved.push({ kind: 'row', row: deliveryRow(deliveries.get(item.toolUseId)!, turn.id, context) });
        break;
      // E1 end
      case 'later': // E7
        resolved.push({ kind: 'row', row: item.row() });
        break;
      case 'advisory': // UX wave U1c (Design 1, ruling F6; Decision Log 46): left out below where its call's drawn row shows the block
        resolved.push({ kind: 'row', row: item.row });
        advisories.set(resolved[resolved.length - 1]!, item.toolUseId);
        break;
      case 'artifact': // E2
        resolved.push({ kind: 'row', row: artifactRow(artifacts.get(item.toolUseId)!, turn.id, context) });
        break;
      case 'browser_action': // E4c
        resolved.push({ kind: 'row', row: browserActionRow(browserActions.get(item.toolUseId)!, turn.id, context) });
        break;
      case 'message': { // P4-R7
        const rec = messageCalls.get(item.toolUseId)!;
        const row = presentationOf(rec.use.toolName) === 'sent' ? sentRow(rec, turn.id, agentOf, fatesOf, context) : toHumanRow(rec, turn.id, context);
        resolved.push(row !== null ? { kind: 'row', row } : { kind: 'cell', cell: headCell(cellOf(rec, context, ui?.expandedCells.has(cellId.tool(rec.use.toolUseId)) ?? false, undefined, titleOf), rec, state?.cut?.heads) });
        break;
      }
      case 'subagents': {
        if (item.group.refs.length === 0) break;
        for (const ref of item.group.refs) if (ref.toolUseId && agentIds.has(ref.toolUseId)) ref.agentId = agentIds.get(ref.toolUseId)!;
        const told = agentsTold(item.group, results, state?.index, context);
        const exited = item.group.ended && endedByExit(item.group);
        const waits = exited ? {} : stillWaiting(item.group, state?.waits, told);
        resolved.push({ kind: 'row', row: subagentRow(item.group, turn.id, exited, told, waits) });
        break;
      }
      case 'row':
        resolved.push(retryRow && item.row.kind === 'error' && item.row.id === retryRow.id ? { kind: 'row', row: retryRow } : item);
        break;
      default:
        resolved.push(item);
    }
    if (n < witnessItems) for (const entry of resolved.slice(from)) witnessRows.add(entry.kind === 'cell' ? entry.cell.id : entry.row.id);
    if (n < unreadItems) for (const entry of resolved.slice(from)) for (const id of entry.kind === 'cell' ? [entry.cell.id] : [entry.row.id, `cell:${entry.row.id}`]) unreadRows.add(id);
    if (arrivalClass !== undefined && atHead.has(item)) for (const entry of resolved.slice(from)) heads.set(entry, arrivalClass);
  }
  // tool rows (spec 2026-12-23, binding 3): over the turn's calls whole, whatever runs they fall in
  markRepaired(resolved.flatMap((entry) => (entry.kind === 'cell' ? [entry.cell] : [])));
  // UX wave U1c (Decision Log 46): an advisory is left out only where the row drawn for its call shows the block; one
  // predicate over that row (showsAutoModeBlock) decides, so a row kind that does not carry the block keeps its advisory
  if (advisories.size > 0) {
    const showsBlock = new Set(resolved.flatMap((entry) => (entry.kind === 'cell' && entry.cell.toolUseId !== null && showsAutoModeBlock(entry.cell) ? [entry.cell.toolUseId] : [])));
    for (let i = resolved.length - 1; i >= 0; i -= 1) {
      const call = advisories.get(resolved[i]!);
      if (call !== undefined && showsBlock.has(call)) resolved.splice(i, 1);
    }
  }
  // A task's end with an outcome, a scheduled fire and a plugin's prompt that came before the turn's work stand above its divider, where a
  // prompt stands (above the prompt, in a turn the person's prompt opened); every other arrival there is the first row
  // under it. A turn the person did not start names on its divider what opened it (`opener`).
  const standsAbove = (entry: (typeof resolved)[number]): entry is { kind: 'row'; row: RowOf<'notice'> } =>
    heads.has(entry) && entry.kind === 'row' && entry.row.kind === 'notice' && (entry.row.class === 'schedule' || entry.row.class === 'plugin' || (entry.row.class === 'task' && entry.row.outcome !== null));
  const above = resolved.filter(standsAbove).map((entry) => entry.row);
  const stream = above.length === 0 ? resolved : resolved.filter((entry) => !standsAbove(entry));
  const head = resolved.find((entry) => heads.has(entry));
  const opener: RowOf<'divider'>['opener'] = turn.origin !== 'human' && head?.kind === 'row' && (head.row.kind === 'agent_message' || head.row.kind === 'notice') ? { class: heads.get(head)!, line: head.row.text } : undefined;
  // Text blocks after the last piece of work are the answer, outside the work area; earlier ones are commentary. A hook,
  // a notice and what a plugin said (R1) are not the model's work: under MessageDisplay and Stop hooks every final text
  // is followed by hook events (pass3/steer-next seq 230-237), and counting them would class the answer as commentary (W1).
  // P4-R7: a message tool's call is a call too, so a text before it is the turn's commentary, as before any call
  // UX wave U3: a notice that arrived among the work counts as an inbound message does
  const WORK_ROWS = new Set<Row['kind']>(['subagent', 'agent_message', 'notice', 'question', 'sheet' /* the question sheet's C3 M5 */, 'plan', 'request_slot', 'error', 'ask', 'delivery' /* E1: calls, as a question is */, 'agent_list' /* E7 */, 'artifact' /* E2 */, 'browser_action' /* E4c */, 'to_human' /* P4-R7 */]);
  const isWork = (item: (typeof resolved)[number]) => item.kind === 'cell' || (item.kind === 'row' && WORK_ROWS.has(item.row.kind) && !(item.row.kind === 'error' && (item.row.severity === 'notice' || item.row.scope === 'plugin')) && !olderHostEnds.has(item.row.id));
  const lastWork = stream.map(isWork).lastIndexOf(true);
  // W1: one stream in event order. The rows that stay in view when the work area folds (isPersistentRow: a prompt the
  // engine took into this turn, at its delivery position; a hook that got in the way; the answer; a boundary; a slash
  // command's output) go through the group machine as rows, so a steer splits the work around it; everything else is
  // the work area. UX wave U2 (decision 19): a thought is always handed to the machine, the one after the last work
  // included, so a thought that follows a run's last call is that run's; the machine gives it back as a row where no run
  // holds it.
  const ordered: WorkItem[] = [];
  stream.forEach((item, i) => {
    if (item.kind === 'steer' || item.kind === 'notice') ordered.push({ kind: 'row', row: item.row });
    else if (item.kind === 'text' && i > lastWork) ordered.push({ kind: 'row', row: { ...item.row, phase: 'answer' } });
    else if (item.kind === 'text') ordered.push({ kind: 'text', row: { ...item.row, phase: 'commentary' } });
    else ordered.push(item);
  });

  // P2-C (2026-10-09): while the owner channel's lane is on, a text with a mark is addressed to the human as an inked
  // drawing is, so it stays in view when the work folds (the report module draws it; Rows.tsx)
  const forHuman = (row: Extract<Row, { kind: 'assistant_text' }>) => ui?.assistantInk.has(row.id) || (ui?.ownerLane === true && marksOfText(row.markdown, row.live).marked);
  // P4-R7: a message tool's message needs no such flag: it is addressed to the human whatever the lane, as a span the
  // presenter draws with the lane off is (inked, so kept), and `isPersistentRow` keeps every one
  // A witness is not a neighbour. In particular it cannot make a lone
  // call into a group, give a run its id or absorb a read into an older one.
  const split = witnessRows.size ? ordered.findIndex((item) => !witnessRows.has(item.kind === 'cell' ? item.cell.id : item.row.id)) : -1;
  const grouped = split > 0 ? [...groupItems(ordered.slice(0, split), turn, ui), ...groupItems(ordered.slice(split), turn, ui)] : groupItems(ordered, turn, ui);
  const allRows = grouped.map((row): Row => (row.kind === 'assistant_text' && forHuman(row) ? { ...row, forHuman: true } : row));
  // UX wave U1b (the architect's ruling of 2026-11-15 on M1's D-7): an answer's line that is the turn's only work is no
  // work: it stays in view and the turn has no line (U2a's O-15), where with other work it folds with it (decision 9)
  const folding = allRows.filter((row) => !isPersistentRow(row));
  // Nor is a finished thought that says its time and nothing else: were it work, the turn would fold it out of sight
  // behind a line of its own (the owner's note of 2026-12-22: the time stays)
  const quiet = folding.length > 0 && folding.every((row) => isAnswerNotice(row) || (row.kind === 'thinking' && !row.live && row.text.trim() === ''));
  const workRows = quiet ? [] : folding;
  const cells = collectCells(workRows);
  // The architect's ruling (2026-11-13, "A refused sent message and the turn's denied count"): a fold never hides a
  // denial. A refused send is drawn as its message row, no cell, and that row folds with its turn (O-12, `staysInView`),
  // so its refusal is one of the turn's denials, in row order with the calls'
  const sentRefusal = (row: Row): TurnSummary['denials'] => {
    const use = row.kind === 'agent_message' && !staysInView(row) ? sentCalls.get(row.id) : undefined;
    const kind = use === undefined ? null : (results.get(use.toolUseId)?.denial ?? null);
    if (use === undefined || kind === null) return [];
    return [{ kind, cellId: row.id, ...denialDisposition(kind, context, context.continued.has(use.toolUseId)) }];
  };
  const denialsInOrder = workRows.flatMap((row): TurnSummary['denials'] =>
    row.kind === 'group' || row.kind === 'cell' ? collectCells([row]).flatMap((cell) => denialOfCell(cell)) : sentRefusal(row));
  const summary = summaryOf(turn, cells, subagents, model, denialsInOrder);
  const denials = summary.denials;
  // The owner's ruling (2026-10-30): a turn that ended on an API error (its last assistant message the engine's API error
  // envelope, what the engine's own `api_error` reason means) shows that error as its row, where it happened; its divider
  // reads the work it did rather than Failed, as Claude Desktop drops its turn-error card when the turn has that row.
  const lastReply = turn.events.findLast((event) => event.kind === 'assistant.block.complete');
  const endedOnApiError = lastReply?.kind === 'assistant.block.complete' && lastReply.isApiErrorMessage === true;
  const dividerState: RowOf<'divider'>['state'] = turn.state === 'open' ? 'working' : turn.closedBy !== null ? turn.closedBy : isAborted(turn.ended?.terminalReason ?? null) ? 'stopped' : turn.ended?.isError && !endedOnApiError ? 'failed' : turn.ended ? 'completed' : 'stopped';
  // E11: the engine's process ended it; UX wave U4a (Interfaces B): a message sent now ended it
  const cause = turn.closedCause ?? (turn.ended?.endedForMessage === true ? 'message' : null);
  const rows: Row[] = [...above];
  if (user) rows.push(user, ...userBeside);
  // The divider summarises a work area. UX wave U2 (O-15, l2-transcript-04): a turn in which nothing was done has no
  // line, whoever started it (an arrival's line already names a turn the person did not start); a turn the engine
  // accepted keeps one while it runs and when stopped, even with only partial text or no output. A pending prompt has
  // none until it starts. Board ticket 789 (the owner, 2026-11-20): the line ends its turn, after the turn's last row, as
  // the engine's terminal draws its spinner and its duration: while the turn runs it is the turn's last row, and when the
  // turn ends its closing line stays there.
  let line: RowOf<'divider'> | null = null;
  if (workRows.length > 0 || (turn.accepted && (witnessAt >= 0 || turn.state === 'open' || dividerState === 'stopped'))) {
    const denied = denials.filter((d) => d.disposition === 'denied');
    const firstDenied = denials.find((d) => d.disposition !== 'stopped')?.cellId ?? null;
    // UX wave U2 (O-15; decision 9): what the turn did, once, here: the caption of every step of the turn for a turn
    // that is not running, and the lines its finished edits changed for every turn
    // a sent message's step reads its call's own result: none yet is running, or stopped once the turn closed; a refusal
    // that stands alone is no step, a stopped one a stopped step; a failed send failed
    const sent: SentOutcome = (row) => {
      const use = sentCalls.get(row.id);
      if (use === undefined) return 'succeeded';
      const result = results.get(use.toolUseId);
      if (result === undefined) return context.closed ? 'stopped' : 'running';
      if (row.peer?.parties !== undefined) return row.peer.result === 'failed' ? 'failed' : 'succeeded'; // tool rows
      if (result.denial !== null) return stoppedMember({ kind: result.denial, ...denialDisposition(result.denial, context, context.continued.has(use.toolUseId)) }) ? 'stopped' : null;
      return sendMessageOutcome(result).ok ? 'succeeded' : 'failed';
    };
    // the turn's own calls that launch nothing: an agent started again under one of them is no step (the architect's
    // ruling on M5, (G) narrowed)
    const restarts = new Set(turn.events.flatMap((event) => (event.kind === 'tool.use' && presentationOf(event.toolName) !== 'subagent' ? [event.toolUseId as string] : [])));
    const parts = dividerState === 'working' ? [] : turnOrder(captionParts(stepsOfTurn(workRows, restarts, (ref) => byTask.get(ref.taskId)?.statuses.get(ref.taskId) ?? 'started', sent)));
    const answered = laterAnswered(workRows, sent);
    const otherFailures = workRows.flatMap((row): OtherFailure[] => {
      if (row.kind === 'subagent') {
        const refused = (ref: SubagentRef) => ref.toolUseId !== null && (results.get(ref.toolUseId)?.denial ?? null) !== null;
        const failed = row.agents.filter((ref) => row.statuses[ref.taskId] === 'finished_with_errors' && !refused(ref) && !answered.has(ref));
        return failed.length === 0 ? [] : [{ cell: row.id, words: failed.length === 1 ? `${failed[0]!.name} failed` : `${failed.length} agents failed`, reason: null }];
      }
      if (row.kind !== 'agent_message' || row.flow !== 'out' || sent(row) !== 'failed' || answered.has(row)) return [];
      return [{ cell: row.id, words: failedMessage(row), reason: row.peer?.resultText ?? null }];
    });
    line = {
      id: rowId.divider(turn.id), turnId: turn.id, at: user?.at ?? turn.startedAt, kind: 'divider', state: dividerState, ...(dividerState === 'stopped' && cause !== null && { cause }), origin: turn.origin, startedAt: turn.startedAt, endedAt: turn.endedAt,
      toolCalls: summary.toolCalls, denied: denied.length, autoDenied: summary.autoDenied, firstDeniedCell: firstDenied, expanded, summary: witnessAt >= 0 ? summaryOf(turn, [], [], model, []) : summary, files: changedFiles(cells, turn),
      ...(opener !== undefined && { opener }), // UX wave U3
      parts: parts.map((part) => part.text), counts: finishedLines(cells), outcome: turnOutcome(cells, otherFailures),
    };
  }
  // RW5: a file change or a command too large to have come whole says neither its lines nor what it made
  const children = state?.cut == null ? [] : childEdits(turn);
  const partial = witnessAt >= 0 || state?.cut != null && (cutIn(turn, state.cut) || cells.some((cell) => cell.large !== undefined && (cell.detail.kind === 'edit' || cell.detail.kind === 'shell')) || children.some(({ use, result }) => state.cut!.heads.has(use.id) || state.cut!.heads.has(result.id)));
  if (line !== null && partial) line = withoutTotals(line, children.length > 0 || cells.some((cell) => cell.detail.kind === 'edit' && cell.status === 'done'));
  const messages = [...rows, ...allRows].filter((row) => row.kind === 'agent_message' && !unreadRows.has(row.id));
  rows.push(...(expanded ? allRows : allRows.filter((row) => staysInView(row) || quiet))); // with no divider there is no work: every row is persistent
  if (line !== null) rows.push(line);
  markLoneOutputs(rows, user !== null && turnCommandLine(turn) !== null ? user : null);
  const visible = witnessAt >= 0 && witnessAt === turn.events.length - 1 ? []
    : cutAt >= 0 ? afterUnread(rows, unreadRows, unreadOpening ? new Set([user, ...userBeside].map((row) => row?.id)) : new Set())
    : rows;
  return { rows: visible, messages, summary, cells, work: workOf(turn, tools, cells, subagents, state?.cwd ?? null), agentIds: agentIdsOf(subagents), readAgents, sent: sentRefs };
}

const agentIdsOf = (subagents: readonly SubagentGroup[]): string[] => subagents.flatMap((group) => group.refs.flatMap((ref) => (ref.agentId === null || (ref.agentId as string) === ref.taskId ? [ref.taskId] : [ref.taskId, ref.agentId])));

// RW5 start: a turn part of which is held light (cut.ts)
/** Whether the content of any event of the turn, a child agent's among them, is still to come: nothing it adds up is known. */
const cutIn = (turn: TurnState, { unread }: CutEvents): boolean => unread.size > 0 && [turn.events, ...turn.children.values()].some((events) => events.some((event) => unread.has(event.id)));

// The turn's line without what is added up over its events: its words, its time and what the engine measured stand
const withoutTotals = (line: RowOf<'divider'>, edits: boolean): RowOf<'divider'> => ({
  ...line, partial: { edits }, toolCalls: 0, denied: 0, autoDenied: 0, firstDeniedCell: null, files: [], parts: [], counts: finishedLines([]), outcome: { pulls: [], failed: [] },
});

// The turn's rows from the first one made of whole events alone. A run whose first calls are unread keeps its place and
// its id with the calls that are read; its line says the last of those and counts nothing.
function afterUnread(rows: Row[], unread: ReadonlySet<string>, opening: ReadonlySet<string | undefined>): Row[] {
  const readCells = (row: RowOf<'group'>) => row.cells.filter((cell) => !unread.has(cell.id));
  const isUnreadRow = (row: Row) => (row.kind === 'group' ? !readCells(row).some((cell) => cell.toolName !== 'thinking') : unread.has(row.id) || opening.has(row.id));
  return rows.slice(rows.findLastIndex(isUnreadRow) + 1).map((row) => (row.kind === 'group' && row.cells.some((cell) => unread.has(cell.id)) ? partialRun(row, readCells(row)) : row));
}
// RW5 end

// What the turn did whatever was disclosed, one entry per tool use from the turn's tool records (so the calls a merged
// read cell folds together keep their own names; thinking and hooks are no tool uses; child agents' calls live in
// `children` and are not tool uses of the turn, though their completed edits are its edited files, as on the
// receipt). A file counts as read or edited once its call completed without an error or a denial: a refused or failed
// call touched nothing. An edit carries its cell's own detail (hunks, counts, change). Only calls that read a file
// count as reads: Glob's and LS's `path` are search scopes (directories), so they are no files of the turn; Grep's is
// one too unless its result shows it named a single file (grepFileScope).
const READS = new Set(['Read', 'NotebookRead']);
const EDITS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit']);

// Whether a Grep's `path` was a file, read from the engine's structured result (2.1.283's Grep: `{ mode, filenames,
// content, … }`): in `files_with_matches` mode the one filename is the scope itself; in `count` mode the one `path:N`
// line names it. Only a path the result names proves anything: `content` mode's lines (`12:text` for a file,
// `dir/a.ts:12:text` for a directory, and a directory's own path may start with digits) and a search with no match
// prove nothing, so the scope stays out (a directory must never count as a file read).
function grepFileScope(input: Record<string, unknown>, structured: unknown, cwd: string | null): string | null {
  const scope = str(input.path).replace(/\/+$/, '');
  if (!scope) return null;
  const s = record(structured);
  const names = (filename: string) => samePath(scope, filename, cwd);
  const filenames = Array.isArray(s.filenames) ? s.filenames.filter((name): name is string => typeof name === 'string') : [];
  const lines = str(s.content).split('\n').filter((line) => line !== '');
  const mode = str(s.mode, 'files_with_matches');
  if (mode === 'files_with_matches') return filenames.length === 1 && names(filenames[0]) ? scope : null;
  if (mode === 'count') return lines.length === 1 && /:\d+$/.test(lines[0]) && names(lines[0].slice(0, lines[0].lastIndexOf(':'))) ? scope : null;
  return null;
}

// Whether the engine's filename is the scope itself. Grep prints a path relative to the session's cwd (absolute outside
// it), so both are resolved against the cwd (the session's latest `session.started`/`session.init`); without one, only
// two spellings of the same form compare, and an absolute and a relative path prove nothing.
function samePath(scope: string, filename: string, cwd: string | null): boolean {
  const absolute = (path: string) => path.startsWith('/');
  if (absolute(scope) !== absolute(filename) && cwd === null) return false;
  const resolve = (path: string) => normalise(absolute(path) || cwd === null ? path : `${cwd}/${path}`);
  return resolve(scope) === resolve(filename);
}

function normalise(path: string): string {
  const parts: string[] = [];
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return `${path.startsWith('/') ? '/' : ''}${parts.join('/')}`;
}

function workOf(turn: TurnState, tools: Map<ToolUseId, ToolRecord>, cells: Cell[], subagents: SubagentGroup[], cwd: string | null): TurnWork {
  const edits = new Map(cells.flatMap((cell) => (cell.detail.kind === 'edit' && cell.toolUseId !== null ? [[cell.toolUseId, cell.detail] as const] : [])));
  const files: TurnWork['files'] = [];
  const used: TurnWork['tools'] = [];
  for (const { use, result } of tools.values()) {
    const input = record(use.input);
    const { category } = tableRowOf(use.toolName);
    // UX wave U3b (M5): a web fetch is a page fetched, the web plugin's as WebFetch, and no MCP tool of its own
    const webFetch = isWebFetch(use.toolName);
    const mcp = webFetch ? null : MCP_TOOL.exec(use.toolName);
    used.push({ name: use.toolName, category, at: use.at, url: webFetch ? webFetchUrl(input) : null, mcp: mcp ? { server: mcp[1], tool: mcp[2] } : null });
    const completed = result !== null && !result.isError && result.denial === null;
    const grepFile = use.toolName === 'Grep' && completed ? grepFileScope(input, result.structured, cwd) : null;
    const path = grepFile ?? filePathOf(input);
    const kind = READS.has(use.toolName) || grepFile !== null ? 'read' : EDITS.has(use.toolName) ? 'edited' : null;
    if (path && completed && kind) files.push({ path, use: kind, at: use.at, edit: kind === 'edited' ? (edits.get(use.toolUseId) ?? null) : null });
  }
  // The child agents' completed edits the receipt attributes to the turn are edited files of the turn too (C8c), merged
  // in time order; they are not tool uses of the turn (a child's calls live in its own transcript).
  const children = childEdits(turn).map(({ use, edit }) => ({ path: filePathOf(record(use.input)) || edit.filePath, use: 'edited' as const, at: use.at, edit }));
  if (children.length > 0) files.splice(0, files.length, ...[...files, ...children].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)));
  const agents = subagents.flatMap((group) => group.refs.map((ref) => ({ ...ref, status: group.statuses.get(ref.taskId) ?? ('started' as const) })));
  return { files, tools: used, subagents: agents };
}

// A turn's work, read from the per-turn memo (derived with its rows if the memo is stale).
export function turnWork(state: TranscriptState, turn: TurnState): TurnWork {
  rowsOfTurn(state, turn);
  return state.memo.get(turn.id)!.work;
}

// ---------------------------------------------------------------------------------------------------------------------
// Receipts, summary, rows of other kinds

const receiptFields = (undo: ReceiptUndo) => ({
  state: undo.state,
  canUndo: undo.state === 'applied' && typeof undo.check === 'object' && undo.check?.ok === true,
  canReapply: undo.state === 'undone' && undo.reapply,
});

// A spill the reader loaded (or is loading) reads so in the cell's detail; the same cell when nothing applies.
function withSpillLoad(cell: Cell, spills: TranscriptUi['spills']): Cell {
  const { detail } = cell;
  if (!('spill' in detail) || detail.spill === null) return cell;
  const load = spills.get(spillKey(detail.spill)) ?? spills.get(detail.spill.path); // older path-keyed reader state
  if (!load) return cell;
  return { ...cell, detail: { ...detail, spill: { ...detail.spill, state: load.state, content: load.content } } };
}

// The reader's receipt undo state and loaded spills laid over a turn's derived rows (M5: X3 consumers read the truth).
// They change without a ui version bump (the store's `withReaderState`), so only the turn they touch is rebuilt, and
// only its receipt row and the rows holding a spilled cell; every other row keeps its reference.
function overlay(ui: TranscriptUi, rows: Row[]): Row[] {
  let out: Row[] | null = null;
  const replace = (i: number, row: Row) => {
    if (row === rows[i]) return;
    out ??= rows.slice();
    out[i] = row;
  };
  rows.forEach((row, i) => {
    if (row.kind === 'receipt') {
      const undo = ui.receipts.get(row.id);
      if (undo) replace(i, { ...row, ...receiptFields(undo) });
    } else if (ui.spills.size > 0 && row.kind === 'cell') {
      replace(i, withSpillLoad(row, ui.spills) as Row); // a standalone cell's row is the cell with `kind: 'cell'`
    } else if (ui.spills.size > 0 && row.kind === 'group') {
      const cells = row.cells.map((cell) => withSpillLoad(cell, ui.spills));
      if (cells.some((cell, n) => cell !== row.cells[n])) replace(i, { ...row, cells });
    }
  });
  return out ?? rows;
}

function changedFiles(cells: Cell[], turn: TurnState): ChangedFile[] {
  const files: ChangedFile[] = [];
  // Successful `files` results only: a failed, denied, stopped or still-running edit changed nothing to receipt.
  for (const cell of cells) if (cell.detail.kind === 'edit' && cell.status === 'done') files.push({ path: cell.detail.filePath, change: cell.detail.change, added: cell.detail.added, removed: cell.detail.removed, cellId: cell.id });
  // Child-agent edits are attributed to the turn (the receipt names them; no cell is rendered for them).
  for (const { use, edit } of childEdits(turn)) files.push({ path: edit.filePath, change: edit.change, added: edit.added, removed: edit.removed, cellId: cellId.tool(use.toolUseId) });
  return byPath(files);
}

// The completed `files` calls of the turn's child agents, each with the edit detail its cell would carry (the
// receipt's child entries and the activity projection's, so the two name the same files).
function childEdits(turn: TurnState): { use: Event<'tool.use'>; result: Event<'tool.result'>; edit: Extract<Cell['detail'], { kind: 'edit' }> }[] {
  const out: ReturnType<typeof childEdits> = [];
  for (const events of turn.children.values()) {
    const uses = new Map(events.filter((e): e is Event<'tool.use'> => e.kind === 'tool.use' && tableRowOf(e.toolName).category === 'files').map((e) => [e.toolUseId, e]));
    for (const event of events) {
      if (event.kind !== 'tool.result' || event.isError || event.denial) continue;
      const use = uses.get(event.toolUseId);
      if (!use) continue;
      const input = record(use.input);
      const { hunks, added, removed, change } = editCounts(use.toolName, input, event.structured);
      out.push({ use, result: event, edit: { kind: 'edit', filePath: str(record(event.structured).filePath, filePathOf(input)), change, hunks, added, removed } });
    }
  }
  return out;
}

// A receipt names each file once: later edits of a path add their counts to its first entry, which keeps its cell;
// a file created in the turn stays a create, and one deleted last reads as deleted.
function byPath(files: ChangedFile[]): ChangedFile[] {
  const merged = new Map<string, ChangedFile>();
  for (const file of files) {
    const first = merged.get(file.path);
    if (!first) merged.set(file.path, { ...file });
    else {
      first.added += file.added;
      first.removed += file.removed;
      if (file.change === 'delete') first.change = 'delete';
    }
  }
  return [...merged.values()];
}

const denialOfCell = (cell: Cell): TurnSummary['denials'] =>
  cell.classification.denial ? [{ kind: cell.classification.denial.kind, cellId: cell.id, disposition: cell.classification.denial.disposition, interruption: cell.classification.denial.interruption }] : [];

// `denials` are the turn's refusals in row order: its calls' and its refused sent messages' (the architect's ruling of
// 2026-11-13)
function summaryOf(turn: TurnState, cells: Cell[], subagents: SubagentGroup[], model: string | null, denials: TurnSummary['denials']): TurnSummary {
  const byCategory = Object.fromEntries(TOOL_CATEGORIES.map((category) => [category, 0])) as Record<ToolCategory, number>;
  const safeguard = { reviewed: 0, flagged: 0, notEvaluated: 0 };
  let toolCalls = 0;
  for (const cell of cells) {
    if (cell.toolName === 'thinking') continue;
    const count = cell.id.startsWith('cell:reads:') && cell.detail.kind === 'read' ? cell.detail.files.length : 1;
    toolCalls += count;
    byCategory[cell.category] += count;
    if (cell.classification.safeguard === 'not_evaluated' || cell.classification.safeguard === 'skipped') safeguard.notEvaluated += 1;
    else {
      safeguard.reviewed += 1;
      if (cell.classification.safeguard === 'flagged') safeguard.flagged += 1;
    }
  }
  const ended = turn.ended;
  return {
    durationMs: ended?.durationMs ?? null, toolCalls, byCategory, denials, autoDenied: denials.filter((d) => d.disposition === 'auto_denied').length, safeguard,
    costUsd: ended?.costUsd ?? null, usage: ended?.usage ?? null, model, childAgents: subagents.reduce((n, group) => n + group.refs.length, 0), terminalReason: ended?.terminalReason ?? null,
  };
}

// P5 O9 (the M10 fixes' review): a session's process exiting ends the agents it ran, though no finish of theirs will
// come (a crash, a kill, E10's idle stop, C4's exit synthesised for a transcript nobody holds): an agents row made
// before the exit (`ended`, by arrival order) reads its agents still running stopped, so it folds with its turn rather
// than staying in view (`staysInView`). An ordinary end of the turn that made the call is no exit: background agents
// outlive it. UX wave U3b (M5, decision 19): whether every agent the row names ended so, none having finished or been
// stopped before the exit.
// Tool rows: an agent that finished while work it started goes on is at work still, as the agents' card has it, by the
// host's word; one that failed or was stopped waits on nothing. Its report so far is not its last: it leaves `told`.
function stillWaiting(group: SubagentGroup, waits: AgentWaits | undefined, told: Record<string, unknown>): Record<string, string> {
  const found: Record<string, string> = {};
  if (waits === undefined) return found;
  for (const { taskId, agentId } of group.refs) {
    const words = waits.get(taskId) ?? (agentId === null ? undefined : waits.get(agentId));
    const status = group.statuses.get(taskId);
    if (words === undefined || status === 'finished_with_errors' || status === 'stopped') continue;
    group.statuses.set(taskId, 'working');
    found[taskId] = words;
    delete told[taskId];
  }
  return found;
}
function endedByExit(group: SubagentGroup): boolean {
  let every = true;
  for (const ref of group.refs) {
    const status = group.statuses.get(ref.taskId) ?? 'started';
    if (AGENTS_ENDED.has(status)) every = false;
    else group.statuses.set(ref.taskId, 'stopped');
  }
  return every;
}

const stoppedCall = (result: Event<'tool.result'>, context: TurnContext): boolean => result.denial !== null && denialDisposition(result.denial, context, context.continued.has(result.toolUseId)).disposition === 'stopped';
const AGENT_ENDED_AS = { completed: 'finished', failed: 'finished_with_errors', stopped: 'stopped' } as const satisfies Record<TaskEnd['outcome'], SubagentStatus>;

// Tool rows (spec 2026-12-23, binding 6): how each agent of the row ended and the first line of its report, from its
// call's own result where the call waited for it, else from the end a later message told, in whatever turn; its status
// is settled by the same word where nothing in this turn said it. An agent still at work has no entry.
function agentsTold(group: SubagentGroup, results: ReadonlyMap<ToolUseId, Event<'tool.result'>>, heardOf: Pick<TranscriptState['index'], 'ends' | 'reports'> | undefined, context: TurnContext): NonNullable<RowOf<'subagent'>['told']> {
  const told: NonNullable<RowOf<'subagent'>['told']> = {};
  for (const ref of group.refs) {
    // a message that started an agent again has a result of its own, which is not the agent's
    const result = ref.toolUseId === null || !group.calls.has(ref.toolUseId) ? undefined : results.get(ref.toolUseId);
    const answer = record(result?.structured);
    const text = result === undefined ? '' : resultText(result.content);
    const runsOn = result !== undefined && isRanThen(result); // RW5: nobody knows its end
    const launched = runsOn || answer.isAsync === true || answer.status === 'async_launched' || /^(?:Async agent|Workflow) launched/i.test(text.trimStart());
    const heard = group.ends.get(ref.taskId);
    const since = group.again.get(ref.taskId) ?? group.at; // what was told of an agent before it was started again is not its end
    const later = [ref.toolUseId, ref.agentId, ref.taskId].map((key) => (key === null ? undefined : heardOf?.ends.get(key as string))).find((end) => end !== undefined && end.at >= since);
    const reported = [ref.agentId, ref.taskId].map((key) => (key === null ? undefined : heardOf?.reports.get(key as string))).find((report) => report !== undefined && report.at >= since);
    const waited = result !== undefined && !launched && !(group.again.has(ref.taskId) && result.at < since) ? { outcome: !result.isError ? ('completed' as const) : stoppedCall(result, context) ? ('stopped' as const) : ('failed' as const), at: result.at } : undefined;
    const status = group.statuses.get(ref.taskId) ?? 'started';
    const own = AGENTS_ENDED.has(status) ? status : null;
    const outcome = own ?? (waited === undefined ? (later !== undefined ? AGENT_ENDED_AS[later.outcome] : reported !== undefined ? 'finished' : null) : AGENT_ENDED_AS[waited.outcome]);
    if (outcome === null) {
      if (runsOn) {
        group.statuses.set(ref.taskId, 'unknown');
        told[ref.taskId] = { said: RAN_THEN, ms: null };
      }
      continue;
    }
    group.statuses.set(ref.taskId, outcome);
    const report = waited !== undefined && !result!.isError ? text : (reported?.text ?? [later?.detail, heard?.summary].find((words) => words && !REPORTED_APART.test(words)) ?? '');
    const said = outcome === 'finished' ? saidFirst(report) : ((waited !== undefined && result!.isError ? reasonOf(toolErrorText(text)) : null) ?? saidFirst(heard?.reason ?? later?.detail ?? ''));
    const usage = heard?.usage;
    const ms = typeof answer.totalDurationMs === 'number' ? answer.totalDurationMs : (usage?.durationMs ?? later?.durationMs ?? (reported === undefined ? null : Date.parse(reported.at) - Date.parse(group.at)));
    told[ref.taskId] = { said, ms };
  }
  return told;
}
// The engine's words for an end whose report came as a message of its own
const REPORTED_APART = /^This agent's report was delivered to you as a message/;
// A report's first line of words, without its markdown's marks
function saidFirst(report: string): string | null {
  for (const line of report.split('\n')) {
    const words = line.replace(/^[\s#>*\-–•\d.)]+(?=\S)/, '').replace(/[*_`]{1,3}/g, '').trim();
    if (/\p{L}/u.test(words) && !/^<\/?[a-z]/i.test(words) && !/:$/.test(words)) return firstLineOf(words);
  }
  return null;
}

// `exited`: every agent the row names ended with the session's process (endedByExit); the row is stopped, and its
// sentence says how
function subagentRow(group: SubagentGroup, turnId: TurnId, exited: boolean, told: NonNullable<RowOf<'subagent'>['told']>, waits: Record<string, string>): RowOf<'subagent'> {
  // Each child's own state; the row is terminal only when every child is (with errors when any failed, stopped when
  // any was stopped), and working while any child has progressed or ended and another still runs.
  const statuses = group.refs.map((ref) => group.statuses.get(ref.taskId) ?? 'started');
  const terminal = (s: SubagentStatus) => AGENTS_ENDED.has(s);
  const done = statuses.every(terminal);
  const status: SubagentStatus = done
    ? statuses.includes('finished_with_errors') ? 'finished_with_errors' : statuses.includes('stopped') ? 'stopped' : statuses.includes('unknown') ? 'unknown' : 'finished'
    : statuses.every((s) => s === 'started') ? 'started' : 'working';
  const sentence = subagentSentence(group.refs.map((ref) => ref.name), exited ? 'exited' : status);
  // the word cut (T86, T87): a working workflow's phase is what it is doing now, which waits on its line; each its own
  // call's (fix wave, scalpel-1#1), and gone with that call's end while another agent of the row still runs
  const working = Object.fromEntries(group.refs.flatMap((ref, i) => {
    const phase = group.phases.get(ref.taskId);
    return phase !== undefined && !terminal(statuses[i]!) ? [[ref.taskId, phase]] : [];
  }));
  const phases = Object.keys(working).length > 0 ? { phases: working } : {};
  return { id: group.id, turnId, at: group.at, kind: 'subagent', agents: group.refs, sentence, status, statuses: Object.fromEntries(group.refs.map((ref, i) => [ref.taskId, statuses[i]!])), ...(Object.keys(told).length > 0 && { told }), ...(Object.keys(waits).length > 0 && { waits }), ...phases, ...(exited && { exited: true as const }) };
}

const pendingOf = (kind: Pending['kind'], use: Event<'tool.use'>): Pending => ({ kind, use, answers: null, outcome: null, feedback: null, requestId: null, error: null });

/**
 * A call in today's form whose tool is not known yet: running, asking without waiting (the default, answered at once),
 * with no form for the person. The sheet may answer it, a different row, so none is drawn until its result says which.
 */
function isUnsettled(pending: Pending, turn: TurnState, state: TranscriptState | null): boolean {
  const { use, result } = pending;
  return turn.state === 'open' && result === undefined && !isSheetCall(use.input) && maySheetAnswer(use.toolName, use.input) && record(use.input).async !== false && state?.ui.waitingForms?.has(use.toolUseId) !== true;
}

/** The questions a question call asked: its input's, or, where today's tool answered a call in the sheet's form, those it made of it. */
function questionsOfCall(use: Event<'tool.use'>, result: Event<'tool.result'> | undefined): RowOf<'question'>['questions'] {
  if (isSheetCall(use.input)) return result === undefined ? [] : askedOfSheetCall(use.input, resultText(result.content));
  const { questions } = record(use.input);
  return Array.isArray(questions) ? questions.map(record).map((q) => ({
    question: str(q.question), header: str(q.header), multiSelect: q.multiSelect === true,
    options: Array.isArray(q.options) ? q.options.map(record).map((o) => ({ label: str(o.label), description: typeof o.description === 'string' ? o.description : null, preview: typeof o.preview === 'string' ? o.preview : null })) : [],
  })) : [];
}

function requestOrHistoricalRow(pending: Pending, turnId: TurnId, state: TranscriptState | null): Row | null {
  const { use } = pending;
  const input = record(use.input);
  const waiting = state?.ui.waitingForms?.has(use.toolUseId) === true ? { waiting: true as const } : {}; // UX wave U1b (§B, rule 2)
  if (pending.kind === 'question') {
    const questions = questionsOfCall(use, pending.result);
    // UX wave U1b (§B, the answer's join): an asynchronous question's own result answers nothing; its delivery, joined
    // by the call wherever it landed, reads as the blocking call's result would (a refusal: a decline, an empty map)
    const delivered = pending.answers === null ? state?.index.answers.get(use.toolUseId) : undefined;
    const answers = delivered === undefined || delivered.dismissed ? pending.answers : askModAnswers(questions, { content: delivered.summary, isError: false });
    return { id: rowId.question(use.toolUseId), turnId, at: use.at, kind: 'question', toolUseId: use.toolUseId, questions, answers, error: pending.error, ...waiting, ...(delivered?.dismissed === true && { dismissed: true as const }) };
  }
  return { id: rowId.plan(use.toolUseId), turnId, at: use.at, kind: 'plan', toolUseId: use.toolUseId, plan: str(input.plan), outcome: pending.outcome, feedback: pending.feedback, ...waiting };
}

// E1 start: the capsule and the delivery row from their records.
function resultOfAsk(ask: AskRecord, result: Event<'tool.result'>, stopped: boolean): void {
  ask.resulted = true;
  if (stopped) {
    ask.stopped = true;
    return;
  }
  if (result.isError) {
    ask.error = toolErrorText(resultText(result.content));
    return;
  }
  const parsed = AskResultSchema.safeParse(resultJson(result.content));
  if (!parsed.success) return;
  ask.askId = parsed.data.askId;
  if (parsed.data.status === 'answered') ask.answers ??= parsed.data.answers;
  else ask.asked = true;
}

function resultOfDelivery(delivery: DeliveryRecord, result: Event<'tool.result'>): void {
  delivery.resulted = true;
  if (result.isError) {
    delivery.error = toolErrorText(resultText(result.content));
    return;
  }
  const parsed = SendFileResultSchema.safeParse(resultJson(result.content));
  if (parsed.success) delivery.delivered ??= parsed.data.deliverables;
}

// The capsule's state, whatever order its sources arrived in: answers from any source (the event, the result, the steer)
// win; then a cancellation; then the result's error; then an acknowledged async ask. A blocking ask whose turn closed
// with no result and no cancellation (a session that ended mid-ask, read from disk, where no meta row says so) can no
// longer be answered, so it reads cancelled rather than waiting forever; no event says why, so it carries no reason
// (`cancelReason` is the event's, for a cancelled row only).
function askRow(ask: AskRecord, turnId: TurnId, context: TurnContext, steers: ReadonlyMap<string, AskAnswer[]> | undefined, waitingForms: ReadonlySet<ToolUseId> | undefined): RowOf<'ask'> {
  const { use, input, opened } = ask;
  const askId = opened?.askId ?? ask.askId ?? use.toolUseId;
  const blocking = opened?.blocking ?? input?.blocking ?? true;
  const questions = opened?.questions ?? (input ? withQuestionIds(input.questions) : []);
  // board ticket 711: a steer of this build names a pick by its place; the call's questions read it back to the label
  const steered = steers?.get(askId);
  const answers = ask.answers ?? (steered === undefined ? null : askAnswersFromSteer(questions, steered));
  const asked = ask.asked || opened?.blocking === false;
  const state: RowOf<'ask'>['state'] = answers !== null ? 'answered' : ask.cancelled !== null || ask.stopped ? 'cancelled' : ask.error !== null ? 'error' : asked ? 'asked' : !ask.resulted && context.closed ? 'cancelled' : 'pending';
  return {
    id: rowId.ask(use.toolUseId), turnId, at: use.at, kind: 'ask', toolUseId: use.toolUseId, askId,
    title: opened ? opened.title : (input?.title ?? null), context: opened ? opened.context : (input?.context ?? null), blocking,
    questions, state, answers, error: ask.error,
    cancelReason: state === 'cancelled' ? (ask.cancelled ?? (ask.stopped ? 'withdrawn' : null)) : null, // the host's own reason first
    ...(waitingForms?.has(use.toolUseId) === true && { waiting: true as const }), // UX wave U1b (§B, rule 2)
  };
}

// A call whose turn closed with no result and no event was never answered (E11): the turn's closed state is the only
// sign of it (a session that ended between the call and its result).
function deliveryRow(delivery: DeliveryRecord, turnId: TurnId, context: TurnContext): RowOf<'delivery'> {
  const { use, input } = delivery;
  const files = delivery.delivered?.map(({ path, name, id }) => ({ path, name, id })) ?? input?.files.map((path) => ({ path, name: baseName(path), id: null })) ?? [];
  return {
    id: rowId.delivery(use.toolUseId), turnId, at: use.at, kind: 'delivery', toolUseId: use.toolUseId, files,
    caption: delivery.caption !== undefined ? delivery.caption : (input?.caption ?? null), urgency: delivery.urgency ?? input?.urgency ?? 'normal', error: delivery.error,
    ...(context.closed && !delivery.resulted && delivery.delivered === null && { neverAnswered: true as const }),
  };
}
// E1 end

// P4-R7: a message tool's call as the message it sends (`@shared/owner/to-human-items`' `messageOfCall`, which the
// project channel's journal reads too): drawn while its result is still due in an open turn, and once its result says it
// was sent; null for a call that sent nothing (no text in its input, a refused or failed result, a turn that closed
// before the result), which the engine's cell shows instead.
function toHumanRow(rec: ToolRecord, turnId: TurnId, context: TurnContext): RowOf<'to_human'> | null {
  const message = messageOfCall(rec.use, rec.result);
  if (message === null || message.state === 'refused' || (message.state === 'pending' && context.closed)) return null;
  return { id: rowId.toHuman(rec.use.toolUseId), turnId, at: rec.use.at, kind: 'to_human', toolUseId: rec.use.toolUseId, text: message.text, pending: message.state === 'pending' };
}

// E7 start: a Workflow call's launch result names its task and run (`{ status: 'async_launched', taskId, runId, … }`,
// pass2/workflow seq 80; X1's `tool.result.structured`, live and from disk). The ref takes the task's id, as a
// `task.started` renames it live (the disk backfill emits none for a Workflow), with that id's glyph, and gains the run
// id; the row keeps the id it was created with (E7 execution document, Design §2, Decision Log 18).
function nameWorkflowRun(group: SubagentGroup, ref: SubagentRef, structured: unknown, byTask: Map<TaskId, SubagentGroup>): void {
  const launch = record(structured);
  if (launch.status !== 'async_launched' || typeof launch.taskId !== 'string' || typeof launch.runId !== 'string') return;
  const taskId = launch.taskId as TaskId;
  group.refs[group.refs.indexOf(ref)] = { ...ref, taskId, runId: launch.runId, glyph: glyphFor(taskId) };
  byTask.set(taskId, group);
  const status = group.statuses.get(ref.taskId);
  if (ref.taskId !== taskId && status !== undefined) {
    group.statuses.delete(ref.taskId);
    group.statuses.set(taskId, status);
  }
}

// The messages between sessions and agents, and the listing (E7 execution document, Design §4; Decision Log 17, 29).
// A message row names an agent the transcript has seen in any turn up to its own: what one turn knows is its subagent
// refs as its own rows name them, the real names its Agent calls gave (`name`, what SendMessage may address), and the
// names its inbound messages gave their senders' addresses. Kept per turn object (a turn is cloned when it changes),
// read from the per-turn memo when it is current, else derived without the reader's state (which looks no further).
interface KnownAgents {
  refs: SubagentRef[];
  names: Map<string, ToolUseId>; // an Agent call's real `name` → its tool use
  peers: Map<string, string>; // a sender's address → the name its envelope gave
}
const knownByTurn = new WeakMap<TurnState, { version: number; known: KnownAgents }>();

function namesOf(events: SessionEvent[]): Pick<KnownAgents, 'names' | 'peers'> {
  const names = new Map<string, ToolUseId>();
  const peers = new Map<string, string>();
  for (const event of events) {
    if (event.kind === 'tool.use' && presentationOf(event.toolName) === 'subagent') {
      const name = record(event.input).name;
      if (typeof name === 'string' && name.length > 0) names.set(name, event.toolUseId);
    } else if (event.kind === 'peer.message' && event.fromName) peers.set(event.from, event.fromName);
  }
  return { names, peers };
}

function knownOfTurn(state: TranscriptState, turn: TurnState): KnownAgents {
  const kept = knownByTurn.get(turn);
  if (kept && kept.version === turn.version) return kept.known;
  const memo = state.memo.get(turn.id);
  const work = memo && memo.version === turn.version ? memo.work : deriveTurn(turn, null).work;
  const known = { refs: work.subagents.map(refOf), ...namesOf(turn.events) };
  knownByTurn.set(turn, { version: turn.version, known });
  return known;
}

// A turn's child as a ref, without the status its work entry adds.
const refOf = ({ taskId, agentId, toolUseId, name, glyph, kind, subagentType, runId }: TurnWork['subagents'][number]): SubagentRef => ({
  taskId, agentId, toolUseId, name, glyph, kind, subagentType, ...(runId !== undefined && { runId }),
});

// The turns before this one, latest first (a turn of a rewound branch, outside the order, looks at none).
function earlierTurns(state: TranscriptState, turn: TurnState): TurnState[] {
  const at = state.order.indexOf(turn.id);
  return at <= 0 ? [] : state.order.slice(0, at).reverse().map((id) => state.turns.get(id)!);
}

// An agent (never a workflow) by the task id, agent id or real name a message names it with.
function agentNamed(known: KnownAgents[], key: string): SubagentRef | null {
  for (const { refs, names } of known) {
    const byName = names.get(key);
    const ref = refs.find((r) => r.kind === 'agent' && (r.taskId === key || r.agentId === key || (byName !== undefined && r.toolUseId === byName)));
    if (ref) return ref;
  }
  return null;
}

const peerNamed = (known: KnownAgents[], address: string): string | null => known.find(({ peers }) => peers.has(address))?.peers.get(address) ?? null;

// UX wave U2 (l6-artifacts-12): the titles one turn's results gave its artifacts, kept per turn object as its agents are
// (`knownOfTurn`), and made again when the turn has changed
const titlesByTurn = new WeakMap<TurnState, { version: number; events: number; titles: ReadonlyMap<string, string> }>();
function titlesOfTurn(turn: TurnState): ReadonlyMap<string, string> {
  const kept = titlesByTurn.get(turn);
  if (kept && kept.version === turn.version && kept.events === turn.events.length) return kept.titles;
  const titles = artifactTitlesOf(turn.events);
  titlesByTurn.set(turn, { version: turn.version, events: turn.events.length, titles });
  return titles;
}
// An artifact by the title the transcript's results gave it, this turn's then the earlier turns' (latest first), the
// earlier turns read once a call asks; the derivation's lookup, and the mods' asks' (surface/adapters.ts)
export function artifactTitlesIn(state: TranscriptState | null, turn: TurnState): ArtifactTitles {
  let earlier: ReadonlyMap<string, string>[] | null = null;
  return (ref) =>
    titlesOfTurn(turn).get(ref) ?? (earlier ??= state === null ? [] : earlierTurns(state, turn).map(titlesOfTurn)).find((titles) => titles.has(ref))?.get(ref) ?? null;
}


// UX wave U3 (O-28, the fold table of the U3a document's Interfaces D): a task's end that reports an outcome, a scheduled
// fire and a plugin's prompt, which starts a turn as a fire does, stay in view when their turn folds; a notice with no outcome and the wake's fold with it. UX wave U1b
// (decision 9, U3a's hand-over): an answer's notice folds with the turn it reached the agent in, now that its question's
// row carries the answer; it is still derived there, the head row a turn's `opener` is read from. As the turn's only
// work it stays in view (deriveTurn, `quiet`).
const isAnswerNotice = (row: Row): boolean => row.kind === 'notice' && row.class === 'answer';

function isPersistentNotice(row: Row): boolean {
  return row.kind === 'notice' && (row.class === 'schedule' || row.class === 'plugin' || (row.class === 'task' && row.outcome !== null));
}

// Whether a peer user.message is drawn by its companion event (E7): an envelope (peer.message, subagent.message), or, UX
// wave U3, a message whose peer.message this turn holds (a delivery the sminos bridge made, a background session's
// prompt: their text is the carrier's, with no envelope). P5 O15 M2b: the owners sminos's frame line names for the
// sender, wherever it stands (the envelope's body, or the text's own first line), are kept by its messageUuid for the
// companion's row (§J).
type PeerFrame = { owners: string[] | null; words: string };
function hasCompanion(event: Event<'user.message'>, companions: ReadonlySet<MessageUuid>, frames: Map<MessageUuid, PeerFrame>): boolean {
  const text = messageText(event.content);
  const envelope = parsePeerMessage(text);
  if (envelope === null && (event.messageUuid === null || !companions.has(event.messageUuid))) return false;
  const parts = envelope === null ? sminosParts(text.trimStart()) : envelope.kind === 'cross-session' ? envelope : null;
  if (parts?.frame != null && event.messageUuid !== null) {
    frames.set(event.messageUuid, { owners: sminosFrameOwners(parts.frame)?.owners ?? null, words: parts.body });
  }
  return true;
}

function inboundRow(event: Event<'peer.message'>, turnId: TurnId, frame: PeerFrame | undefined): RowOf<'agent_message'> {
  const owners = frame?.owners ?? null;
  const spawn = frame?.words === event.text && !event.from && !event.fromSession ? laterSpawn(frame.words) : null;
  const body = unwrapped(spawn?.body ?? event.text);
  const preview = previewOf(body);
  return {
    id: rowId.agentMessage(event.id), turnId, at: event.at, kind: 'agent_message', direction: 'between', flow: 'in', from: null, to: null, text: peerMessageCopy.inbound(peerLabel(event.from, event.fromName), preview),
    peer: {
      ...(spawn && { spawnHint: { ...spawn.hint, at: event.at } }),
      sender: { name: event.fromName, address: event.from, session: event.fromSession, owners }, recipient: null, body, preview, replyTo: event.replyable ? event.from : null,
      toolUseId: null, messageUuid: event.messageUuid, result: null, resultText: null, summary: null,
    },
  };
}

// A SendMessage call, which goes out to whom it names: to `main` or `parent` a child's report up (`from_child`), to an
// agent this transcript knows the parent's message down (`to_child`, the agent named by its ref, P3-F L260; one no
// loaded turn launched by the host's lookup, L197), to anything else a message to another session (`between`:
// a peer's name or address, a teammate), refined by its result; one whose turn closed with none was never answered (E11).
function sendMessageRow(use: Event<'tool.use'>, result: Event<'tool.result'> | undefined, turnId: TurnId, known: KnownAgents[], agentOf: (key: string) => SubagentRef | null, context: TurnContext): RowOf<'agent_message'> {
  const input = record(use.input);
  const to = str(input.to);
  const message = str(input.message, str(input.content));
  const base = { id: rowId.agentMessage(use.id), turnId, at: use.at, kind: 'agent_message' as const, flow: 'out' as const, from: null };
  const preview = previewOf(message); // UX wave U3 (O-12): every send is one line, the whole message opened under it
  const body = { body: message }; // the whole message, which the line opens to
  if (to === 'parent' || to === 'main') return { ...base, direction: 'from_child', to: null, text: agentMessageCopy('from_child', to, preview), ...body };
  const agent = to === '' ? null : agentOf(to);
  if (agent !== null || to === '') return { ...base, direction: 'to_child', to: agent, text: agentMessageCopy('to_child', agent?.name ?? (to || null), preview), ...body };
  const outcome = result === undefined ? null : sendMessageOutcome(result);
  const name = peerNamed(known, to);
  return {
    ...base, direction: 'between', to: null, text: peerMessageCopy.outbound(peerLabel(to, name), preview), // the label the view shows
    peer: {
      sender: null, recipient: { name, address: to }, body: message, preview, replyTo: null, toolUseId: use.toolUseId, messageUuid: null,
      result: outcome === null ? (context.closed ? 'unanswered' : 'pending') : outcome.ok ? 'sent' : 'failed', resultText: outcome !== null && !outcome.ok ? outcome.message : null,
      summary: typeof input.summary === 'string' && input.summary.length > 0 ? input.summary : null,
    },
  };
}

// Tool rows (spec 2026-12-23, binding 4): what the sminos plugin's MessageAgent sent and its SpawnThread started, read
// leniently from the call and its result's text (./sminos). Null for a call the engine or the person refused and for one
// that is no message, which are the cell their record makes.
function sentRow(rec: ToolRecord, turnId: TurnId, agentOf: (key: string) => SubagentRef | null, fatesOf: FatesOf, context: TurnContext): RowOf<'agent_message'> | null {
  if (rec.result !== null && rec.result.denial !== null) return null;
  const said = rec.result === null ? null : { text: resultText(rec.result.content), isError: rec.result.isError };
  const unsaid = said !== null ? fateWords({ step: 'unknown' }, null).why : context.closed ? MESSAGE.unanswered : null;
  const read = rec.use.toolName === 'SpawnThread' ? spawnedBy(rec.use.input, said, unsaid) : messagedBy(rec.use.input, said, unsaid, agentOf, fatesOf);
  if (read === null) return null;
  const { parties, body, started, refs } = read;
  const failed = parties.filter((party) => reachOf(party) === 'undelivered');
  const preview = previewOf(body);
  const row: RowOf<'agent_message'> = {
    id: rowId.agentMessage(rec.use.id), turnId, at: rec.use.at, kind: 'agent_message', flow: 'out', direction: 'between', from: null, to: null, text: '',
    peer: {
      ...('hint' in read && read.hint && rec.result && { spawnHint: { ...read.hint, at: rec.result.at } }),
      sender: null, recipient: { name: parties[0]!.name, address: parties[0]!.address ?? parties[0]!.name }, body, preview, replyTo: null, toolUseId: rec.use.toolUseId, messageUuid: null,
      result: said === null ? (context.closed ? 'unanswered' : 'pending') : failed.length > 0 ? 'failed' : 'sent', resultText: failed[0] === undefined ? null : whyOf(failed[0]), summary: null, parties, ...(started !== undefined && { started }), ...(refs !== undefined && refs.length > 0 && { refs }),
    },
  };
  return { ...row, text: `${textOf(whoOf(row))}: ${preview}` };
}
// Tool rows (spec 2026-12-23, binding 3): the messages, session starts and agents of a turn that failed and that a later
// one of the turn made good: every party it did not reach was reached, the session was started, the agent of that name
// finished. A message's row says so itself; its red would claim what no longer stands. RW10 G7: only what is known to have
// been handed to the same session does so for a message (`sameRecipient`): one that is only written here may never arrive,
// and one name can be two sessions.
function laterAnswered(rows: readonly Row[], sent: SentOutcome): Set<unknown> {
  const made = new Set<string>();
  const reachedLater: ReturnType<typeof namedBy>[] = [];
  const answered = new Set<unknown>();
  const known = (name: string) => name.replace(/^@/, '').toLowerCase();
  for (const row of rows.toReversed()) {
    if (row.kind === 'subagent') {
      for (const ref of row.agents.toReversed()) {
        if (row.statuses[ref.taskId] === 'finished') made.add(`agent ${ref.name}`);
        else if (made.has(`agent ${ref.name}`)) answered.add(ref);
      }
    } else if (row.kind === 'agent_message' && row.flow === 'out') {
      const { started, body = '' } = row.peer ?? {};
      const lost = sent(row) === 'failed';
      const parties = partiesOf(row);
      const failed = row.peer == null ? parties : parties.filter((party) => reachOf(party) === 'undelivered');
      const reached = lost && row.peer == null ? [] : parties.filter((party) => handedOver(reachOf(party)));
      if (lost) {
        const good = failed.length > 0 && (started === undefined ? failed.every((party) => reachedLater.some((later) => sameRecipient(later, namedBy(row, party)))) : made.has(`start ${known(failed[0]!.name)}`) || made.has(`brief ${body}`));
        if (good) {
          answered.add(row);
          if (row.peer != null) row.peer = { ...row.peer, repaired: true };
        }
      }
      if (started === undefined) reachedLater.push(...reached.map((party) => namedBy(row, party)));
      else for (const party of reached) made.add(`start ${known(party.name)}`);
      if (started !== undefined && reached.length > 0) made.add(`brief ${body}`);
    }
  }
  return answered;
}
// "message to planner not delivered", "2 messages not delivered", "planner not started"
function failedMessage(row: RowOf<'agent_message'>): string {
  const failed = partiesOf(row).filter((party) => reachOf(party) === 'undelivered');
  if (row.peer?.started !== undefined) return `${failed[0]?.name ?? 'a session'} ${MESSAGE.notStarted}`;
  if (failed.length > 1) return `${failed.length} messages ${MESSAGE.failed}`;
  return `message to ${(failed[0] ?? partiesOf(row)[0]!).name} ${MESSAGE.failed}`;
}
// RW10 G7: what became since of a call's message at each of its recipients, before its row is made: the turn's last line and the
// mending of an earlier failure read the row
type FatesOf = (to: readonly Address[], refs: readonly RecordedRef[]) => (KnownFate | null)[];
// `unsaid`: why nothing is known of one the call's result says nothing of; null while the call still runs, which is no doubt
function messagedBy(input: unknown, said: ToolText | null, unsaid: string | null, agentOf: (key: string) => SubagentRef | null, fatesOf: FatesOf): { parties: MessageParty[]; body: string; started?: undefined; refs: RecordedRef[] } | null {
  const sent = parseMessageAgent(input, said);
  if (sent === null) return null;
  const known = fatesOf(sent.to.map(({ address }) => address), sent.refs);
  const parties = sent.to.map(({ address, name, delivery, why: given, machine: named }, i): MessageParty => {
    // a broadcast that was recorded and names no one reached no one
    const why = given ?? (delivery === 'unknown' && !(address.kind === 'broadcast' && sent.refs.length > 0) ? unsaid : null);
    const machine = known[i]?.machine ?? named;
    const agent = address.kind === 'agent' && address.id === null ? agentOf(address.agent ?? address.name ?? '') : null;
    return { name: agent?.name ?? nameOf(address, name), address: address.kind === 'session' ? address.written : null, ...(agent !== null && { agent }), delivery, why, ...(machine !== null && { machine }), ...(known[i] != null && { fate: known[i].fate }) };
  });
  return { parties, body: unwrapped(sent.message), refs: sent.refs };
}
function spawnedBy(input: unknown, said: ToolText | null, unsaid: string | null) {
  const spawned = parseSpawn(input, said);
  if (spawned === null) return null;
  const { outcome, name, id, address, machine, why, request, target } = spawned;
  // A remote start's short id (and certainly its alias) can belong to a session here, too.
  const party: MessageParty = { name: name ?? id?.slice(0, 8) ?? 'a session', address: machine !== null ? null : id === null ? address : `@${id}`, delivery: outcome === 'failed' ? 'failed' : outcome === 'unknown' ? 'unknown' : 'sent', why: why ?? (outcome === 'unknown' ? unsaid : null) };
  return { parties: [party], body: unwrapped(spawned.prompt), started: { machine, outcome, ...(request && { request }) }, hint: target && machine ? { target, machine } : null, refs: undefined };
}

// A subagent's message to the person, or their reply to it, where it reached the main conversation: headed by the task the
// row names, which opens the agent it names.
function relayedRow(event: Event<'subagent.message'>, turnId: TurnId | null): RowOf<'relayed'> | null {
  const relayed = relayedOf(event);
  if (relayed === null) return null;
  const { agentId, task, text } = relayed;
  const agent: SubagentRef | null = agentId === null ? null : { taskId: agentId as TaskId, agentId: agentId as AgentId, toolUseId: null, name: task, glyph: glyphFor(agentId), kind: 'agent', subagentType: null };
  return { id: rowId.relayed(event.id), turnId, at: event.at, kind: 'relayed', direction: relayed.direction === 'from_child' ? 'from' : 'to', task, agent, text };
}

// An in-process agent's message to the main conversation (`<agent-message>`), the agent by its title and the message
// by its first line, the whole of it kept as `body`, which the line opens to; its hand-back reads as its report
// (Decision Log 28's interim row replaced).
function agentMessageRow(event: Event<'subagent.message'>, turnId: TurnId, agentOf: (key: string) => SubagentRef | null): RowOf<'agent_message'> {
  const agent = event.fromAgentId === null ? null : agentOf(event.fromAgentId);
  const title = agent?.name ?? event.fromAgentId;
  const report = handbackReport(event.text);
  const base = { id: rowId.agentMessage(event.id), turnId, at: event.at, kind: 'agent_message' as const, direction: 'from_child' as const, flow: 'in' as const, from: agent, to: null, ...(agent === null && event.fromAgentId !== null && { who: event.fromAgentId }) };
  if (report !== null) return { ...base, text: peerMessageCopy.report(title, previewOf(report)), report }; // UX wave U3: the report's first line on the line
  const body = unwrapped(event.text);
  return { ...base, text: agentMessageCopy('from_child', title, previewOf(body)), body };
}

// UX wave U3 (UC-2, "The rows"; the U3a document, Interfaces D): one arrival a synthetic message carries, as its notice. A
// task's line is the engine's sentence; a scheduled fire's names the prompt's first line where the carrier holds it; an
// answer's is worded from its summary and the questions of the call that asked (decision 9); the wake's is today's.
function noticeOf(event: Event<'user.message'>, arrival: Exclude<CarriedArrival, { class: 'consent' }>, index: number, turnId: TurnId | null, questionsOf: CallQuestions): RowOf<'notice'> {
  const id = rowId.notice(arrival.class === 'task' ? arrival.runId : null, event.messageUuid ?? event.id, index);
  const base = { id, turnId, at: event.at, kind: 'notice' as const, class: arrival.class, outcome: null, durationMs: null, detail: null, taskId: null, toolUseId: null, outputFile: null };
  switch (arrival.class) {
    case 'task':
      return {
        ...base, outcome: arrival.outcome, text: arrival.summary, durationMs: arrival.durationMs, detail: arrival.detail,
        taskId: arrival.taskId as TaskId | null, toolUseId: arrival.toolUseId as ToolUseId | null, outputFile: arrival.outputFile,
        ...(arrival.outputFile && { conversation: event.sessionId, ...(event.agentId && { outputAgent: event.agentId }) }),
      };
    case 'schedule': {
      const first = arrival.prompt === null ? null : firstLineOf(arrival.prompt);
      return { ...base, text: NOTICE.schedule(first), detail: arrival.prompt !== null && first !== null && previewHidesBody(arrival.prompt, first) ? arrival.prompt : null };
    }
    case 'answer': {
      // UX wave U2b (R13): the notice names the call that asked, when the session holds it (the sminos bridge names the
      // question's tool-use id; MAWS's ask its askId, which is its call's tool-use id), so the mirror folds it where that
      // call's row carries the receipt
      const questions = questionsOf(arrival.call);
      return { ...base, toolUseId: questions === null ? null : (arrival.call as ToolUseId), text: NOTICE.answered(arrival.dismissed ? NOTICE.dismissed : answeredWords(arrival.summary, questions)) };
    }
    case 'wake':
      return { ...base, text: NOTICE.wake };
  }
}

// The question sheet's C3 M5 (§I): a delivery of the sheet, as today's answer is drawn: a notice of the turn it reached,
// worded from its blocks' ids, naming no call (one delivery answers questions of several); the carrier is no bubble.
// C5 (F39): MAWS's ring where the history holds no block of it (the live route) is the same line, in its own words.
function sheetNotice(event: Event<'user.message'>, deliveries: readonly SheetDeliveryBlock[], index: number, turnId: TurnId | null): RowOf<'notice'> {
  const answered = deliveries.flatMap((delivery) => delivery.answered.map((answer) => answer.id));
  const dismissed = deliveries.flatMap((delivery) => delivery.dismissed);
  return {
    id: rowId.notice(null, event.messageUuid ?? event.id, index), turnId, at: event.at, kind: 'notice', class: 'answer', outcome: null,
    text: deliveries.length === 0 ? SHEET_ROW.ring : sheetDeliveryWords(answered, dismissed), durationMs: null, detail: null, taskId: null, toolUseId: null, outputFile: null,
  };
}

// A prompt a plugin submitted as itself: the plugin's name and its words' first line, the rest under the line.
function pluginNotice(event: Event<'user.message'>, { name, text }: { name: string; text: string }, index: number, turnId: TurnId | null): RowOf<'notice'> {
  const first = firstLineOf(text);
  return {
    id: rowId.notice(null, event.messageUuid ?? event.id, index), turnId, at: event.at, kind: 'notice', class: 'plugin', outcome: null,
    text: NOTICE.plugin(name, first), durationMs: null, detail: previewHidesBody(text, first) ? text : null, taskId: null, toolUseId: null, outputFile: null, plugin: name,
  };
}
type SheetDeliveryBlock = ReturnType<typeof sheetDeliveriesOf>[number];

// UX wave U3 (the whole-branch review's finding 3): a background task's end as an older engine host tells it, which sends
// no arrival (its `task.notification` has no `arrivals` mark): its one line from the `task.notification`, its dot the event's outcome, its words the event's summary (the
// engine's sentence, or the task's description where the engine gives none, as for a stopped task), its detail the
// event's reason; the task, its call and its output file as the event names them. Drawn where the event stands, in the
// turn of its task; it raises nothing else (attention derives no item from a task's end).
function olderHostNotice(event: Event<'task.notification'>, turnId: TurnId): RowOf<'notice'> {
  return {
    id: rowId.notice(null, event.id, 0), turnId, at: event.at, kind: 'notice', class: 'task', outcome: event.status, text: event.summary, durationMs: null,
    detail: event.reason, taskId: event.taskId, toolUseId: event.toolUseId, outputFile: event.outputFile,
    ...(event.outputFile && { conversation: event.sessionId, ...(event.agentId && { outputAgent: event.agentId }) }),
  };
}

// The questions an ask call put, read from the call itself: in this turn, else in the turn the state files it under.
function callQuestions(turn: TurnState | null, state: TranscriptState | null, call: ToolUseId): { question: string; header: string }[] | null {
  const owner = turn?.events.some((event) => event.kind === 'tool.use' && event.toolUseId === call) ? turn : state?.turns.get(state.index.toolUses.get(call) ?? ('' as TurnId));
  const use = owner?.events.find((event): event is Event<'tool.use'> => event.kind === 'tool.use' && event.toolUseId === call);
  if (use === undefined) return null;
  const result = owner?.events.find((event): event is Event<'tool.result'> => event.kind === 'tool.result' && event.toolUseId === call);
  return questionsOfCall(use, result).filter((q) => q.question !== '');
}

// UX wave U3 (decision 10); U1c: the consents an "Approve and retry" message carries, in order, for its rows.
function consentMarks(event: Event<'user.message'>): NonNullable<RowOf<'user'>['consent']>[] {
  if (event.isSynthetic) return [];
  return carriedOf(event.arrival).flatMap((entry) => (entry.class === 'consent' ? [{ kind: entry.kind, subject: entry.subject }] : []));
}

// UX wave U1c (Interfaces §C, 5): the person's words beside the grants a message's lines hold, when those grants are
// exactly its marks, matched by the reader and nothing looser: null when no other line holds a character; undefined
// when the lines do not give the marks, when the content holds anything but text (an image, a document: the whole
// bubble keeps it), or when the words cannot be told apart from content that is not one string. The lines read are the
// person's as the reader gives them (`personsLines`, rule R): MAWS's answer envelopes the engine joined in are no words
// of theirs, so an envelope joined with grants and nothing else leaves no bubble, and a pasted segment's lines are
// words, never grants. A message rule R reads no grant in (the host marked a grant it wrote, which the engine joined with
// an earlier build's envelope) keeps its whole bubble, beside its approval rows.
function wordsBesideGrants(content: string | ContentBlock[], marks: readonly NonNullable<RowOf<'user'>['consent']>[]): string | null | undefined {
  if (typeof content !== 'string' && content.some((block) => block.type !== 'text')) return undefined;
  const lines = personsLines(messageText(content));
  if (lines === null) return undefined;
  const grants = lines.flatMap((line) => line.grants);
  if (grants.length !== marks.length || grants.some((grant, i) => grant.kind !== marks[i]!.kind || grant.subject !== marks[i]!.subject)) return undefined;
  const others = lines.filter((line) => line.grants.length === 0).map((line) => line.line);
  if (others.every((line) => line.trim() === '')) return null;
  return typeof content === 'string' ? others.join('\n') : undefined;
}

function agentListRow(use: Event<'tool.use'>, result: Event<'tool.result'> | undefined, turnId: TurnId, context: TurnContext): RowOf<'agent_list'> {
  const text = result === undefined ? '' : result.isError ? toolErrorText(resultText(result.content)) : resultText(result.content);
  const listing = result === undefined ? { self: null, sections: [], notes: [] } : parseListing(text);
  return {
    id: rowId.agentList(use.toolUseId), turnId, at: use.at, kind: 'agent_list', toolUseId: use.toolUseId, self: listing.self, sections: listing.sections, notes: listing.notes, raw: text,
    pending: result === undefined && !context.closed,
    ...(result === undefined && context.closed && { neverAnswered: true as const }), // E11: as the delivery row's
  };
}
// E7 end

// E2 start: the artifact row from its record. The call's arguments are read as recorded, so a call whose arguments the
// host refused still names what it tried (its result carries the refusal); the event, when the journal has one,
// overrides what the result said. P3-A: a create names its artifact by `handle` (E2's `id`) and its page by `path` (E2's
// `html_path`); a publish, which replaced E2's update, by `artifact`.
function artifactOfCall(use: Event<'tool.use'>): ArtifactRecord {
  const input = record(use.input);
  return {
    use, action: use.toolName === MAWS_TOOL_USE.artifact_create ? 'create' : use.toolName === MAWS_TOOL_USE.artifact_delete ? 'delete' : 'update', artifactId: str(input.id ?? input.handle ?? input.artifact), htmlPath: str(input.html_path ?? input.path),
    title: typeof input.title === 'string' ? input.title : null, deliverableId: null, version: null, announced: false, error: null, answered: false, ownerAppSessionId: null,
    revision: null, why: null,
  };
}

function resultOfArtifact(artifact: ArtifactRecord, result: Event<'tool.result'>): void {
  artifact.answered = true;
  if (result.isError) {
    artifact.error = toolErrorText(resultText(result.content));
    if (artifact.action === 'delete') artifact.why = refusalWhyOf(artifact.error);
    return;
  }
  // UX wave U10b (M5, §C.4): a delete's answer names the artifact by its id and title; it registers no version
  if (artifact.action === 'delete') {
    const deleted = ArtifactDeleteResultSchema.safeParse(firstJsonBlock(result.content));
    if (deleted.success) Object.assign(artifact, { artifactId: deleted.data.artifactId, title: deleted.data.title });
    return;
  }
  if (artifact.announced) return;
  const parsed = ArtifactDeliverySchema.safeParse(firstJsonBlock(result.content)); // P3-A: any answer that registered an X12 version
  if (!parsed.success) return;
  // P2-E1: the result names the owner too, since a session read from disk has no host event to say it
  const owner = parsed.data.ownerAppSessionId ?? null;
  Object.assign(artifact, { deliverableId: parsed.data.deliverableId, version: parsed.data.version, title: parsed.data.title, ownerAppSessionId: owner, revision: parsed.data.revision ?? null });
}

function artifactRow(artifact: ArtifactRecord, turnId: TurnId, context: TurnContext): RowOf<'artifact'> {
  const { use } = artifact;
  return {
    id: rowId.artifact(use.toolUseId), turnId, at: use.at, kind: 'artifact', toolUseId: use.toolUseId, action: artifact.action, artifactId: artifact.artifactId,
    title: artifact.title, htmlPath: artifact.htmlPath, deliverableId: artifact.deliverableId, version: artifact.version, error: artifact.error,
    answered: artifact.answered,
    ...(context.closed && !artifact.answered && !artifact.announced && { neverAnswered: true as const }), // E11: as the delivery row's
    ...(artifact.ownerAppSessionId !== null && { ownerAppSessionId: artifact.ownerAppSessionId }), // P2-E1
    ...(artifact.revision !== null && { revision: artifact.revision }), // P3-L (M6b fix wave 2)
    ...(artifact.why !== null && { why: artifact.why }), // UX wave U10b
  };
}

// UX wave U10b (M5, §C.4): the `why` of an artifact refusal's JSON, which every artifact refusal carries last; null when
// the refusal has none (a newer machine's, or one that is not the store's).
function refusalWhyOf(error: string): string | null {
  const at = error.lastIndexOf(' {"reason":');
  if (at < 0) return null;
  try {
    const why = (JSON.parse(error.slice(at + 1)) as { why?: unknown }).why;
    return typeof why === 'string' ? why : null;
  } catch {
    return null;
  }
}
// E2 end

// E4c start: the browser action row from its record (Design §10). The call names the action, tab and target (as the
// normaliser's event does, from the same `browserCallOf`); the result's first JSON block, parsed with the tool's result
// schema, fills the page, the time, the waits and what only the result carries (the element's role and name, a
// snapshot's size and text, an eval's value, a listing's count); the event, when the journal has one, overrides the
// fields it carries. A result the engine stopped (an interruption, a denial inside an aborted turn) reads cancelled, as
// does a call whose turn closed with none; a refusal is an error with its text.
const BROWSER_TOOL_OF_USE = new Map<string, BrowserToolName>(BROWSER_TOOL_NAMES.map((name) => [HISTORICAL_BROWSER_TOOL_USE[name], name]));
const ACT_VALUES = new Set(['select', 'press', 'check', 'scroll']); // a fill's value is what was typed: never kept

function browserActionOfCall(use: Event<'tool.use'>): BrowserActionRecord {
  const tool = BROWSER_TOOL_OF_USE.get(use.toolName)!; // presentationOf named it a browser tool
  return { use, tool, call: browserCallOf(tool, use.input), result: null, event: null };
}

// The fields of the six results the row reads (each result has some of them).
interface BrowserResultFields {
  tabId?: string | null;
  url?: string | null;
  title?: string | null;
  ms?: number;
  deliverableId?: string;
  waitedFor?: RowOf<'browser_action'>['waitedFor'];
  waitedMs?: number | null;
  target?: { role?: string; name?: string } | null;
  chars?: number;
  truncated?: boolean;
  tabs?: unknown[];
  value?: unknown;
}

// The text blocks after the first one that parses as a JSON object (a snapshot's text), null when there are none.
function textAfterJson(content: string | ContentBlock[]): string | null {
  if (typeof content === 'string') return null;
  const texts = content.filter((block) => block.type === 'text').map((block) => str(block.text));
  const first = texts.findIndex((text) => jsonObjectOf(text) !== null);
  const after = first < 0 ? [] : texts.slice(first + 1);
  return after.length === 0 ? null : after.join('\n');
}

function browserActionRow(rec: BrowserActionRecord, turnId: TurnId, context: TurnContext): RowOf<'browser_action'> {
  const { use, tool, call, result, event } = rec;
  const input = record(use.input);
  const locator = record(input.target);
  let parsed: BrowserResultFields | null = null;
  let stopped = false;
  let error: string | null = null;
  if (result) {
    if (result.denial !== null && denialDisposition(result.denial, context, context.continued.has(use.toolUseId)).disposition === 'stopped') stopped = true;
    else if (result.isError) error = toolErrorText(resultText(result.content));
    else {
      const read = browserToolResultSchemaOf(tool).safeParse(firstJsonBlock(result.content));
      if (read.success) parsed = read.data as BrowserResultFields;
    }
  }
  if (event?.error) error = event.error;
  const value = parsed && tool === 'browser_eval' ? (typeof parsed.value === 'string' ? parsed.value : JSON.stringify(parsed.value ?? null, null, 2)) : null;
  const state: RowOf<'browser_action'>['state'] = stopped ? 'cancelled' : error !== null ? 'error' : result ? 'done' : context.closed ? 'cancelled' : 'running';
  return {
    id: rowId.browserAction(use.toolUseId), turnId, at: use.at, kind: 'browser_action', toolUseId: use.toolUseId, tool, action: call.action,
    tabId: event ? event.tabId : (parsed?.tabId ?? call.tabId), target: call.target,
    targetRole: parsed?.target?.role ?? (typeof locator.role === 'string' ? locator.role : null),
    targetName: parsed?.target?.name ?? (typeof locator.name === 'string' ? locator.name : null),
    value: tool === 'browser_act' && ACT_VALUES.has(call.action) && typeof input.value === 'string' ? input.value : null,
    url: event ? event.url : (parsed?.url ?? null), title: event ? event.title : (parsed?.title ?? null), ms: event ? event.ms : (parsed?.ms ?? null),
    deliverableId: event ? event.deliverableId : (parsed?.deliverableId ?? null), error: stopped ? null : error,
    waitedFor: event ? event.waitedFor : (parsed?.waitedFor ?? null), waitedMs: event ? event.waitedMs : (parsed?.waitedMs ?? null),
    chars: parsed?.chars ?? null, truncated: parsed?.truncated ?? false, tabCount: parsed?.tabs?.length ?? null,
    state, detail: tool === 'browser_snapshot' && parsed && result ? textAfterJson(result.content) : value, answered: result !== null,
  };
}
// E4c end

function boundaryRow(event: Event<'boundary.compaction' | 'boundary.reset' | 'boundary.retraction'>, turnId: TurnId | null): RowOf<'boundary'> {
  const base = { id: rowId.boundary(event.id), turnId, at: event.at, kind: 'boundary' as const, hiddenRows: 0, revealed: false };
  switch (event.kind) {
    case 'boundary.compaction':
      return { ...base, boundaryKind: 'compaction', text: boundaryCopy({ kind: 'compaction', preTokens: event.preTokens, postTokens: event.postTokens, trigger: event.trigger, historical: event.historical }), detail: event.logicalParentUuid };
    case 'boundary.reset':
      return { ...base, boundaryKind: 'reset', text: boundaryCopy({ kind: 'reset', trigger: event.trigger }), detail: event.newConversationId };
    case 'boundary.retraction':
      // the word cut (T50): a continued branch's second sentence is `secondary`, which waits on its line (Boundary.tsx)
      return { ...base, boundaryKind: 'retraction', text: boundaryCopy({ kind: 'retraction', reason: event.reason, fallbackModel: event.fallbackModel }), ...(event.reason === 'transcript_branch' ? { secondary: BRANCH_HISTORY_DETAIL, detail: [event.reason, ...event.retractedMessageUuids].join(' · ') } : { detail: event.retractedMessageUuids.join(', ') || null }) };
  }
}

// The engine's local-command echo, tags stripped; the raw text stands when the wrapper is absent (C3 tagged it). An
// echo that only confirms a setting change draws nothing (E11 §2.3).
// P5 O9 (the M10 sitting): the sminos bridge's row of a reply an interrupt cut off (`@shared/lane-a/interrupt-cut`), as
// the cut-off text a live view kept from the stream draws (`lane-a/view/streaming-rows.ts`): settled, marked cut off,
// never the turn's answer, and saying when it starts partway through.
function cutRowOf(event: Event<'user.message'>, turnId: TurnId | null): RowOf<'assistant_text'> | null {
  const cut = parseInterruptCut(messageText(event.content));
  if (cut === null || cut.text.trim() === '') return null;
  return { id: rowId.cut(event.id), turnId, at: event.at, kind: 'assistant_text', messageUuid: null, blockIndex: 0, markdown: cut.text, live: false, phase: 'commentary', model: null, cut: true, ...(cut.partway && { partway: true as const }) };
}

/**
 * UX wave U3b (Interfaces B, §N): the command line a turn opens with: its opening message read through `commandLineOf`,
 * the one reader of "this drawn text is a slash command line"; null for a turn a prompt, an arrival or nothing opened.
 * What says a command's output has its command's bubble directly above it (`lone`), and names the command for the mod's
 * site where the output's event names no run (`commandInput`).
 */
export function turnCommandLine(turn: TurnState): { command: string; args: string } | null {
  const opener = turn.events.find((event): event is Event<'user.message'> => event.kind === 'user.message' && !event.isSynthetic && event.origin !== 'local-command' && event.bash === null);
  return opener === undefined ? null : commandLineOf(userTextOf(opener.content).text);
}

// UX wave U3b (Interfaces B; the branch panel's finding 2): a command's output stands alone unless the row drawn directly
// before it is its command's bubble (`bubble`, null where the turn's opening message is no command), read on the turn's
// drawn rows: a typed /compact draws its bubble, the compaction's boundary, then its output, which stands alone. The
// turn's own line ends the turn (board ticket 789), so it never stands between them.
function markLoneOutputs(rows: Row[], bubble: RowOf<'user'> | null): void {
  rows.forEach((row, i) => {
    if (row.kind !== 'local_command') return;
    if (bubble === null || rows[i - 1] !== bubble) rows[i] = { ...row, lone: true };
  });
}

// The last row a turn draws (time separators aside) is its bubble: nothing of the turn stands between it and what follows.
function lastDrawnIsBubble(state: TranscriptState, turn: TurnState): boolean {
  return rowsOfTurn(state, turn).findLast((row) => row.kind !== 'time')?.kind === 'user';
}

// UX wave U3b (decision 3, Interfaces B): the row says all of the output was an error where only the error tag held
// text (an output that mixes the two is drawn muted), and carries the run and the plain mark of its event's entry.
function localCommandRow(event: Event<'user.message'>, turnId: TurnId | null): RowOf<'local_command'> | null {
  const content = typeof event.content === 'string' ? event.content : event.content.filter((block) => block.type === 'text').map((block) => str(block.text)).join('\n');
  if (slashCommandLine(content) !== null) return null; // the system echo, not the human's command
  const text = stripAnsi(localCommandOutput(content) ?? content).trim();
  if (!text || confirmsSettingChange(text)) return null;
  const parts = localCommandParts(content);
  const error = parts !== null && parts.stdout.trim() === '' && parts.stderr.trim() !== '';
  const { run, plain } = commandOf(event.arrival);
  return {
    id: event.messageUuid === null ? rowId.localOfEvent(event.id) : rowId.local(event.messageUuid), turnId, at: event.at, kind: 'local_command', messageUuid: event.messageUuid, text,
    ...(error && { error: true as const }), ...(run !== null && { run }), ...(plain && { plain: true as const }),
  };
}

// The engine's own words for a hook that got in the way, written for the terminal, which the hook's notice row says
// instead (model/hooks.ts; pass3/hooks-blocking seq 32 and 59): the `stop-hook-error` notification ("Stop hook error
// occurred · ctrl+o to see", also sent when a Stop hook re-prompts) and the informational "UserPromptSubmit operation
// blocked by hook: …" (2.1.283 cli.pretty.js 807758, 919121).
const supersededByHookRow = (event: Event<'notice.posted'>) => event.key === 'stop-hook-error' || event.text.startsWith('UserPromptSubmit operation blocked by hook:');
// UX wave U1c (Design 1, ruling F6): the call the engine's advisory for a refusal names (`permission_denied:<tool use id>`,
// normalizer-system.ts); the turn draws it unless the turn's results say auto mode blocked that call, whose row then
// says it on every route (a transcript file has no advisory)
const ADVISORY_KEY = 'permission_denied:';
const advisedCall = (event: Event<'notice.posted'>): ToolUseId | null => (event.key?.startsWith(ADVISORY_KEY) ? (event.key.slice(ADVISORY_KEY.length) as ToolUseId) : null);

// P5 O7 M2: the gap bar, where the transcript's source put its event (model/gap.ts).
function gapRow(event: Event<'notice.posted'>, turnId: TurnId | null): RowOf<'gap'> {
  const open = gapReaders.get(event);
  return { id: rowId.error(event.id), turnId, at: event.at, kind: 'gap', text: event.text, ...(open && { open }) };
}

// The engine host's notices about the session's Claude Code: newer than tested (W13), too old for the built-in mod
// (board ticket 1115) or for the question sheet (board ticket 1114); Settings › Engine is where it is updated
const ENGINE_NOTICE_KEYS = new Set<string | null>([ENGINE_COMPAT_NOTICE_KEY, ENGINE_MOD_FLOOR_NOTICE_KEY, ENGINE_SHEET_FLOOR_NOTICE_KEY]);

function noticeRow(event: SessionEvent, text: string, turnId: TurnId | null): RowOf<'error'> {
  const row: RowOf<'error'> = { id: rowId.error(event.id), turnId, at: event.at, kind: 'error', severity: 'notice', text, attempt: null, scope: 'notice', lostAttentionCount: null };
  if (event.kind === 'notice.posted' && ENGINE_NOTICE_KEYS.has(event.key)) row.action = 'engine_settings'; // W13: Settings › Engine, beside the notice
  return row;
}

// R1: a plugin's log line (a dim notice under its name) or a load issue from init (an error, or a notice for a warning),
// at its arrival position.
function pluginRow(event: Event<'plugin.log'> | Event<'plugin.load_issue'>, turnId: TurnId | null): RowOf<'error'> {
  const base = { id: rowId.error(event.id), turnId, at: event.at, kind: 'error' as const, attempt: null, scope: 'plugin' as const, lostAttentionCount: null };
  if (event.kind === 'plugin.log') return { ...base, severity: 'notice', text: PLUGIN.log(event.plugin, event.text) };
  if (event.level === 'error') return { ...base, severity: 'error', text: PLUGIN.loadError(event.plugin, event.message) };
  return { ...base, severity: 'notice', text: PLUGIN.loadWarning(event.plugin, event.message) };
}

// A `!` command's replayed rows: the input message opens the row, the next output message completes it.
function bashRowOf(input: Event<'user.message'>, turnId: TurnId | null): RowOf<'bash'> {
  const command = input.bash?.part === 'input' ? input.bash.command : '';
  const id = input.messageUuid === null ? rowId.bashOfEvent(input.id) : rowId.bash(input.messageUuid);
  return { id, turnId, at: input.at, kind: 'bash', command, stdout: '', stderr: '', exitCode: null, cwd: null };
}

function withBashOutput(row: RowOf<'bash'>, output: Event<'user.message'>): RowOf<'bash'> {
  if (output.bash?.part !== 'output') return row;
  return { ...row, stdout: output.bash.stdout, stderr: output.bash.stderr, exitCode: output.bash.exitCode };
}

// Rows for the events outside any turn, placed after the turn they followed.
// `after` is the turn the events are placed after (state.placement): what is drawn directly above the first of them.
function looseRows(state: TranscriptState, events: SessionEvent[], after: TurnId | null): Row[] {
  const rows: Row[] = [];
  // UX wave U3b (Interfaces B): the file's routes place a command's output as a loose event after its command's turn; it
  // stands under the bubble when it is the first row drawn there and that turn's last drawn row is a command's bubble.
  // Asked only for such an output, so a re-flatten reads no turn's events for the turns with no loose output after them.
  const underCommand = (): boolean => {
    const placedAfter = after === null ? undefined : state.turns.get(after);
    return placedAfter !== undefined && turnCommandLine(placedAfter) !== null && lastDrawnIsBubble(state, placedAfter);
  };
  let episode: { index: number | null; id: RowId } | null = null; // the open reconnect episode: its row (none while a resume runs) updates in place until it ends
  const sideThreads = new Map<AppSessionId, RowOf<'side_thread'>>(); // E3
  for (const event of events) {
    switch (event.kind) {
      case 'user.message': {
        if (event.isSynthetic && event.arrival !== undefined) { // UX wave U3: an arrival no turn was open for (reduce.ts, placeArrival)
          for (const [n, entry] of event.arrival.entries()) {
            const known = carriedOf([entry])[0];
            const sheet = known === undefined ? sheetDeliveriesOf([entry]) : [];
            if (sheet.length > 0 || (known === undefined && isSheetRing([entry]))) rows.push(sheetNotice(event, sheet, n, null)); // the question sheet's C3 M5; C5, MAWS's ring
            const prompt = known === undefined ? pluginPromptOf([entry]) : null;
            if (prompt !== null) rows.push(pluginNotice(event, prompt, n, null));
            if (known !== undefined && known.class !== 'consent') rows.push(noticeOf(event, known, n, null, (call) => callQuestions(null, state, call as ToolUseId)));
          }
        } else if (event.origin === INTERRUPT_CUT) { // P5 O9: a recorded cut whose turn is not loaded (a page starting at its marker)
          const row = cutRowOf(event, null);
          if (row) rows.push(row);
        } else if (event.bash?.part === 'input') rows.push(bashRowOf(event, null));
        else if (event.bash?.part === 'output') {
          const at = rows.findIndex((row) => row.kind === 'bash' && row.exitCode === null);
          if (at >= 0) rows[at] = withBashOutput(rows[at] as RowOf<'bash'>, event);
        } else if (isLocalCommand(event.origin, event.content) && !event.isSynthetic) {
          const row = localCommandRow(event, null);
          if (row) rows.push(rows.length === 0 && underCommand() ? row : { ...row, lone: true }); // UX wave U3b: on the drawn order
        }
        break;
      }
      case 'subagent.message': { // a subagent's message that came while no turn ran, or their reply to it
        const relayed = relayedRow(event, null);
        if (relayed !== null) rows.push(relayed);
        break;
      }
      case 'boundary.compaction':
      case 'boundary.reset':
      case 'boundary.retraction':
        rows.push(boundaryRow(event, null));
        break;
      case 'boundary.rewind': {
        const id = rowId.boundary(event.id);
        const revealed = state.ui.revealedBoundaries.has(id);
        const hiddenRows = state.hidden?.branches.get(id)?.rows ?? 0;
        // UX wave U3b (Probes, 5): the one place the rewind's text reaches a fork's window, as the person's own words (a
        // prompt sminos delivered opens with its frame line). Board ticket 740: the rewound message's own row, from the
        // first turn of the branch the rewind hid; where the state holds none (a fork's window), the event's text, which
        // only the engine's answer carries (the row's copy): the chain follower passes none, since the file's `last-prompt`
        // anchor holds the session's latest prompt, not the rewound one
        const branch = state.hidden?.branches.get(id);
        const rewound = branch === undefined ? undefined : state.turns.get(branch.fromTurn)?.events.find((e) => e.kind === 'user.message' && e.messageUuid === event.targetMessageUuid); // the branch opens with the rewound message's turn
        const detail = rewound?.kind === 'user.message' ? ownWordsOf(messageText(rewound.content)) : event.prefillText === null ? null : ownWordsOf(event.prefillText);
        rows.push({ id, turnId: null, at: event.at, kind: 'boundary', boundaryKind: 'rewind', text: boundaryCopy({ kind: 'rewind', hiddenRows, revealed }), detail, hiddenRows, revealed });
        break;
      }
      case 'api.retry':
        rows.push({ id: rowId.error(event.id), turnId: null, at: event.at, kind: 'error', severity: 'transient', text: retryCopy(event.attempt, event.maxRetries, event.errorStatus, event.error), attempt: { n: event.attempt, max: event.maxRetries }, scope: 'api', lostAttentionCount: null });
        break;
      case 'error.raised':
        rows.push({ id: rowId.error(event.id), turnId: null, at: event.at, kind: 'error', severity: 'error', text: event.message, attempt: null, scope: event.scope, lostAttentionCount: null });
        break;
      case 'notice.posted':
        if (isHistoryGap(event)) rows.push(gapRow(event, null)); // P5 O7 M2
        else if (!supersededByHookRow(event)) rows.push(noticeRow(event, event.text, null));
        break;
      case 'plugin.log':
      case 'plugin.load_issue':
        rows.push(pluginRow(event, null));
        break;
      case 'session.reconnect': {
        const id: RowId = episode?.id ?? rowId.reconnect(event.id);
        const row: RowOf<'error'> = { id, turnId: null, at: event.at, kind: 'error', severity: event.phase === 'failed' ? 'error' : 'transient', text: reconnectCopy(event.phase, event.attempt, event.maxAttempts, event.reason), attempt: { n: event.attempt, max: event.maxAttempts }, scope: 'reconnect', lostAttentionCount: null };
        // C12 start: the resume of a session released under the memory budget draws no row while it runs nor once it
        // succeeded (the word cut, T56 and T58): the session's own running mark says it; one that failed says why, under
        // the episode's id
        const resuming = event.trigger === 'process_exit' && event.phase === 'attempting';
        // C12 end
        if (event.phase === 'reconnected') {
          if (episode?.index != null) rows.splice(episode.index, 1); // a reconnect or a resume that succeeded leaves no row
        } else if (resuming) episode ??= { index: null, id };
        else if (episode?.index != null) rows[episode.index] = row;
        else {
          rows.push(row);
          episode = { index: rows.length - 1, id };
        }
        if (event.phase !== 'attempting') episode = null; // reconnected or failed: the episode is over
        break;
      }
      case 'process.exited':
        // C4's synthesised end of a holder-less transcript whose last turn never ended (disk-derived, reason unknown)
        // closed that turn in the reducer; nobody witnessed an exit, so it is no notice. C3's exits carry a seq.
        if (event.reason === 'unknown' && event.seq === null) break;
        // P5 O16 M3b (D58a): an adopted engine whose re-initialize after the handover failed, resumed at once: one notice,
        // keyed on the cause alone, in place of the adoption's reconnect still open, never a red end
        if (event.cause !== undefined) {
          const notice: RowOf<'error'> = { id: rowId.error(event.id), turnId: null, at: event.at, kind: 'error', severity: 'notice', text: HANDOVER_REINIT_COPY, attempt: null, scope: 'exit', lostAttentionCount: null };
          if (episode?.index != null) rows[episode.index] = notice;
          else rows.push(notice);
          episode = null;
          break;
        }
        rows.push({ id: rowId.error(event.id), turnId: null, at: event.at, kind: 'error', severity: event.reason === 'crash' ? 'error' : 'notice', text: processExitCopy(event.reason, event.lostAttentionCount, event.lostAskCount /* E1 */), attempt: null, scope: 'exit', lostAttentionCount: event.lostAttentionCount });
        break;
      case 'permission.requested':
      case 'question.requested':
      case 'plan.requested':
      case 'dialog.requested':
      case 'elicitation.requested':
        break; // UX wave U1b (§B, rule 3): no row for a request
      // E3 start
      case 'side.thread.opened':
      case 'side.thread.summarised': {
        const row = sideThreadRow(sideThreads, event, null);
        if (row) rows.push(row);
        break;
      }
      // E3 end
      default:
        break;
    }
  }
  return rows;
}

export { isEngineOrigin };

// E3 start: the anchored prompt's anchor, carried only when the prompt has one (the user row's field is optional, so
// every other row reads as before); UX wave U5a (§H): a message of several comments carries them instead
// Ticket 733a: and where a form's segments were drawn in place (`composed`), carried only when one was.
function anchorOf(text: UserText): { anchor?: NonNullable<UserText['anchor']>; anchorFrame?: NonNullable<UserText['frame']>; comments?: NonNullable<UserText['comments']>; commentsTo?: 'thread'; composed?: UserText['composed'] } {
  const composed = text.composed.length > 0 ? { composed: text.composed } : {};
  if (text.comments !== null) return { comments: text.comments, ...(text.commentsTo !== null && { commentsTo: text.commentsTo }), ...composed };
  return text.anchor === null || text.frame === null ? composed : { anchor: text.anchor, anchorFrame: text.frame, ...composed };
}

// A side thread's events within one block (a turn's, or the loose events after one turn): the first creates the
// child's row, at that event's position, and is returned to be placed; a later one updates that row in place and
// returns null. The `opened` names the thread (a summary may come first); a summary with more turns than the row's is
// the thread's latest, and a summary with no text keeps the text the row has.
function sideThreadRow(rows: Map<AppSessionId, RowOf<'side_thread'>>, event: Event<'side.thread.opened'> | Event<'side.thread.summarised'>, turnId: TurnId | null): RowOf<'side_thread'> | null {
  const existing = rows.get(event.childAppSessionId);
  const row: RowOf<'side_thread'> = existing ?? {
    id: rowId.sideThread(event.childAppSessionId), turnId, at: event.at, kind: 'side_thread', childAppSessionId: event.childAppSessionId,
    label: null, anchorKind: null, openedBy: null, state: 'opened', text: null, turns: 0,
  };
  if (event.kind === 'side.thread.opened') {
    row.label = event.anchor?.label ?? null;
    row.anchorKind = event.anchor?.kind ?? null;
    row.openedBy = event.openedBy;
  } else if (event.turns >= row.turns) {
    row.turns = event.turns;
    row.state = event.isError ? 'failed' : 'finished';
    row.text = event.text ?? row.text;
  }
  if (existing) return null;
  rows.set(event.childAppSessionId, row);
  return row;
}
// E3 end
