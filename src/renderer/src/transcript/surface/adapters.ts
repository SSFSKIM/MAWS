// Desktop surface inputs over X3. Draw-time adapters do not mutate transcript history, folds, or classifications.
// The source turn retains the original X1 tool input and output; the compact cell detail alone is not that contract.
import { carriedOf, pluginPromptOf } from '@shared/engine/arrival-schema';
import { handbackReport, messageText, parsePeerMessage, peerLabel } from '@shared/engine/peer-envelope';
import { unescaped } from '@shared/engine/task-notification';
import { engineQuestionsOf, type TranscriptProps, type TranscriptSite, type TurnDurationProps } from '@shared/engine/surface-rows';
import type { ContentBlock, SessionEvent } from '@shared/graph/events';
import type { ToolUseId } from '@shared/graph/ids';
import { cellOf, turnContextOf, type ArtifactTitles, type ToolRecord, type TurnContext } from '../model/cells';
import { tableRowOf } from '../model/classify'; // UX wave U2b (M5's fix wave 2)
import { artifactTitlesIn, turnCommandLine, turnRows } from '../model/derive'; // UX wave U2; U3b; U2b
import { aloneInRun, runOfOneId } from '../model/groups'; // board ticket 852
import { rowId } from '../model/keys';
import type { TranscriptState, TurnState } from '../model/reduce';
import type { Cell, CellId, Row, RowId } from '../model/rows';
import { carriesReceipt } from '../../owner/view/mirror'; // UX wave U2b (R13)

export interface RowInput<C extends TranscriptSite> { instanceId: string; props: TranscriptProps[C] }
type RowOf<K extends Row['kind']> = Extract<Row, { kind: K }>;
const object = (v: unknown): Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : {};

// UX wave U3 (the U3a document, Interfaces F): every ask takes the tab's revealed jump target, which asks nothing and is
// drawn by MAWS, so the row the reader was sent to reads as MAWS draws it whatever a mod does to its neighbours.
export function userInput(row: RowOf<'user'>, turn: TurnState | undefined, revealed?: RowId | CellId): RowInput<'UserMessage'> | null {
  if (!turn || row.pending || row.dropped || !row.text.trim() || row.id === revealed) return null;
  const event = turn.events.find((e) => e.kind === 'user.message' && (row.messageUuid ? e.messageUuid === row.messageUuid : `user:${e.id}` === row.id));
  if (event?.kind !== 'user.message' || event.isSynthetic) return null;
  const origin = event.origin;
  if (origin !== null && !['human', 'composer', 'bridge', 'sdk', 'unclassified'].includes(origin)) return null;
  // MAWS's outgoing SDK prompt is normalized as human. Unstamped history is not evidence of a terminal gesture.
  const kind = origin === 'human' ? 'sdk' : origin === 'composer' || origin === 'bridge' || origin === 'sdk' ? origin : 'unclassified';
  return { instanceId: row.messageUuid ?? row.id, props: { text: row.text, origin: { kind }, isExpanded: true } };
}

// UX wave U2b (panel finding 4): what a text's ask reads of its turn's live text blocks, indexed in one pass for each live
// map (the reducer replaces it whenever the turn changes), so a turn's text rows do not each walk its blocks: by API
// message, its first text block's index; by API message and message uuid, its first block's; by API message and row,
// the first such block's delivered text.
interface TextBlocks { firstOfApi: Map<string, number>; firstOfMessage: Map<string, number>; sourceOf: Map<string, string | undefined> }
const textBlocksCache = new WeakMap<TurnState['live'], TextBlocks>();
const pairKey = (a: string, b: string) => `${a}\u0000${b}`;
function textBlocksOf(live: TurnState['live']): TextBlocks {
  const cached = textBlocksCache.get(live);
  if (cached) return cached;
  const index: TextBlocks = { firstOfApi: new Map(), firstOfMessage: new Map(), sourceOf: new Map() };
  const lower = (map: Map<string, number>, key: string, value: number) => {
    const known = map.get(key);
    if (known === undefined || value < known) map.set(key, value);
  };
  for (const b of live.values()) {
    if (b.blockType !== 'text' || b.apiMessageId === null) continue;
    lower(index.firstOfApi, b.apiMessageId, b.blockIndex);
    if (typeof b.messageUuid === 'string') lower(index.firstOfMessage, pairKey(b.apiMessageId, b.messageUuid), b.blockIndex);
    const rowKey = pairKey(b.apiMessageId, b.rowId);
    if (!index.sourceOf.has(rowKey)) index.sourceOf.set(rowKey, b.sourceText);
  }
  textBlocksCache.set(live, index);
  return index;
}

/**
 * perf-under-load M5a (board 951): a streaming text's delivered source, from its turn as it is now. A string, so a row
 * that selects it is drawn again only when its own text moves, not when a sibling block's does.
 */
export function deliveredSource(turn: TurnState | undefined, row: Pick<RowOf<'assistant_text'>, 'id'>): string | undefined {
  if (turn === undefined) return undefined;
  const identity = row.id.slice(row.id.indexOf(':') + 1);
  return textBlocksOf(turn.live).sourceOf.get(pairKey(identity.slice(0, identity.lastIndexOf(':')), row.id));
}

// `live`: a streaming text's delivered source as it is now (`deliveredSource`), read apart from `turn`, which may be the
// turn of the state's shape (perf-under-load M5a), whose blocks are current but whose streaming text is not.
export function assistantInput(row: RowOf<'assistant_text'>, turn: TurnState | undefined, revealed?: RowId | CellId, live?: { source: string | undefined }): RowInput<'AssistantMessage'> | null {
  if (!row.markdown.trim() || row.id === revealed) return null;
  const identity = row.id.slice(row.id.indexOf(':') + 1);
  const api = identity.slice(0, identity.lastIndexOf(':'));
  const blocks = turn === undefined ? undefined : textBlocksOf(turn.live);
  const firstIndex = blocks?.firstOfApi.get(api) ?? row.blockIndex;
  const firstMessageBlock = (row.messageUuid === null ? undefined : blocks?.firstOfMessage.get(pairKey(api, row.messageUuid))) ?? row.blockIndex;
  // The terminal passes messageUuid unqualified (chunk-5s6b4r7q, af -> Qs). MAWS can mount multiple blocks of that
  // UUID together: keep its first identity and qualify later ones so one instance never races another's props.
  const instanceId = row.messageUuid === null ? row.id : row.blockIndex === firstMessageBlock ? row.messageUuid : `${row.messageUuid}:text:${row.blockIndex}`;
  // MessageDisplay may replace tags with ANSI headers that another mod understands. Native markdown is stripped;
  // the hook contract is the engine's delivered block, not MAWS's plain drawing of it.
  const text = (live ? live.source : blocks?.sourceOf.get(pairKey(api, row.id))) ?? row.markdown;
  return { instanceId, props: { text, isFirstOfReply: row.blockIndex === firstIndex } };
}

const toolCache = new WeakMap<SessionEvent[], Map<ToolUseId, ToolRecord>>();
function toolRecords(turn: TurnState): Map<ToolUseId, ToolRecord> {
  const cached = toolCache.get(turn.events);
  if (cached) return cached;
  const records = new Map<ToolUseId, ToolRecord>();
  const removed = new Set<string>();
  for (const e of turn.events) {
    if (e.kind === 'boundary.retraction') for (const uuid of e.retractedMessageUuids) removed.add(uuid);
    if (e.kind === 'assistant.block.complete') for (const uuid of e.supersedes) removed.add(uuid);
  }
  for (const e of turn.events) {
    if (e.kind === 'tool.use' && e.messageUuid !== null && removed.has(e.messageUuid)) continue;
    if (e.kind === 'tool.use') records.set(e.toolUseId, { use: e, result: null, safeguard: 'not_evaluated', elapsedSeconds: 0, humanDecision: false, backgroundTaskId: null, backgroundDone: false });
    else if (e.kind === 'tool.result') { const rec = records.get(e.toolUseId); if (rec) rec.result = e; }
    else if (e.kind === 'tool.progress') { const rec = records.get(e.toolUseId); if (rec) rec.elapsedSeconds = Math.max(rec.elapsedSeconds, e.elapsedSeconds); }
  }
  toolCache.set(turn.events, records);
  return records;
}

// UX wave U2 (decision 21, Interfaces §C): every tool use of a turn, a cell or not, by the records above, so the run's
// line can tell a waiting permission that names a call of the turn from one that names none
const callsCache = new WeakMap<Map<ToolUseId, ToolRecord>, ReadonlySet<ToolUseId>>();
export function callsOfTurn(turn: TurnState): ReadonlySet<ToolUseId> {
  const records = toolRecords(turn);
  let calls = callsCache.get(records);
  if (!calls) callsCache.set(records, (calls = new Set(records.keys())));
  return calls;
}

// UX wave U2: `titles` names an artifact as the derivation does, from the session's loaded turns (`state`), so a
// rewritten call keeps the title its row read
export interface ToolInput extends RowInput<'ToolUse'> { cell: Cell; record: ToolRecord; context: TurnContext; titles: ArtifactTitles }
export function toolInputs(cell: Cell, turn: TurnState | undefined, revealed?: RowId | CellId, state?: TranscriptState): ToolInput[] {
  if (!turn || cell.toolUseId === null || cell.id === revealed) return [];
  const records = toolRecords(turn);
  const all = [...records.values()];
  const at = all.findIndex((r) => r.use.toolUseId === cell.toolUseId);
  if (at < 0) return [];
  // X3 mergeReads merges consecutive Read/NotebookRead/LS calls, one file per call, under the first tool id.
  const count = cell.id.startsWith('cell:reads:') && cell.detail.kind === 'read' ? cell.detail.files.length : 1;
  const context = turnContextOf(turn); // UX wave U2: the turn's derivation's own context
  const titles = artifactTitlesIn(state ?? null, turn); // UX wave U2
  return all.slice(at, at + count).map((rec) => {
    const native = count === 1 ? cell : cellOf(rec, context, cell.expanded, undefined, titles);
    // a call of its own line says whether it is open, so a mod's short row may give way to MAWS's whole one; the calls of
    // a merged read, and the lines that are no call's (`callInput`, `sentInput`), have no open state of theirs to give
    return { instanceId: rec.use.toolUseId, cell: native, record: rec, context, titles, props: { ...callProps(rec, native), ...(count === 1 && { isExpanded: cell.expanded }) } };
  });
}

// A call's ToolUse props, read from its record and the status of its drawn cell.
function callProps(rec: ToolRecord, native: Cell): TranscriptProps['ToolUse'] {
  const output = rec.result ? (rec.result.isError ? rec.result.content : rec.result.structured ?? rec.result.content) : undefined;
  return { tool_use_id: rec.use.toolUseId, tool: rec.use.toolName, input: rec.use.input,
    isRunning: native.status === 'running', isErrored: native.status === 'error' || native.status === 'denied',
    isInterrupted: native.status === 'stopped' || object(output).interrupted === true, ...(output !== undefined && { output }) };
}

// Render output is unknown JSON, not necessarily X1's content-block list.
function outputContent(output: unknown): string | ContentBlock[] {
  if (output === undefined || output === null) return '';
  if (typeof output === 'string') return output;
  if (Array.isArray(output) && output.every((block) => typeof object(block).type === 'string')) return output as ContentBlock[];
  return JSON.stringify(output, null, 2) ?? '';
}

// Answers cross JSON transport; reference and key order do not identify a presentation change.
function sameValue(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object' || Array.isArray(left) !== Array.isArray(right)) return false;
  const a = left as Record<string, unknown>; const b = right as Record<string, unknown>;
  return Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((key) => Object.hasOwn(b, key) && sameValue(a[key], b[key]));
}

export function withToolProps(input: ToolInput, props: TranscriptProps['ToolUse']): Cell {
  if (sameValue({ ...props, isExpanded: undefined }, { ...input.props, isExpanded: undefined })) return input.cell;
  const { record, cell, context, titles } = input;
  const output = props.output;
  const replacedOutput = !sameValue(output, input.props.output);
  // This record exists only for drawing, including output supplied for a still-unresolved call. Never attach it
  // to the turn. Unchanged output retains X1's text/structured pair; replaced output must not retain old spills.
  const result = {
    ...(record.result ?? { ...record.use, kind: 'tool.result' as const, at: context.lastAt, denial: null, safeguard: record.safeguard, spillPath: null }),
    isError: props.isErrored,
    content: !replacedOutput && record.result ? record.result.content : outputContent(output),
    structured: !replacedOutput && record.result ? record.result.structured : typeof output === 'object' && output !== null && !Array.isArray(output) ? output : null,
    ...(replacedOutput && { spillPath: null }),
  };
  const status = props.isInterrupted ? 'stopped' : props.isErrored ? cell.status === 'denied' ? 'denied' : 'error' : props.isRunning ? 'running' : 'done';
  const drawn = cellOf({ ...record, use: { ...record.use, toolName: props.tool, input: props.input }, result }, context, cell.expanded, status, titles);
  // Reader state lives on the native cell, not the historical event. It remains applicable only to the same output/spill.
  if (!replacedOutput && 'spill' in drawn.detail && 'spill' in cell.detail && cell.detail.spill !== null && drawn.detail.spill?.path === cell.detail.spill.path) {
    drawn.detail = { ...drawn.detail, spill: cell.detail.spill };
  }
  const summary = props.tool === input.props.tool && sameValue(props.input, input.props.input) ? cell.summary : undefined;
  return { ...drawn, ...(summary ? { summary } : {}), ...(cell.repaired && { repaired: true as const }), id: cell.id, classification: cell.classification, agent: cell.agent, startedAt: cell.startedAt, endedAt: cell.endedAt };
}

interface Sized { value: unknown; nodes: number; chars: number }
// Desktop bounds each string before measuring calls (Sn then Nt, :1132 and :361). Measure while walking, so a
// pathological tool input cannot exhaust the JS stack before the group's depth/node budget rejects it.
function bounded(value: unknown, depth = 1): Sized | null {
  if (depth + 2 >= 32) return null;
  if (typeof value === 'string') {
    const text = value.length <= 65_536 ? value : `${value.slice(0, 65_472)}\n[…truncated ${value.length - 65_472} of ${value.length} characters]`;
    return { value: text, nodes: 1, chars: text.length };
  }
  if (typeof value !== 'object' || value === null) return { value, nodes: 1, chars: 0 };
  let nodes = 1; let chars = 0;
  const entries: [string, unknown][] = [];
  for (const [key, item] of Object.entries(value)) {
    const next = bounded(item, depth + 1);
    if (!next) return null;
    nodes += next.nodes; chars += key.length + next.chars;
    if (nodes > 1500 || chars > 196_608) return null;
    entries.push([key, next.value]);
  }
  return { value: Array.isArray(value) ? entries.map(([, item]) => item) : Object.fromEntries(entries), nodes, chars };
}

// UX wave U2 (the U2a document, M4 "The mods' site"; C13): the run's ask reads the tab's revealed jump target as every
// other ask does, for the run as a whole: a run that is the target or holds it asks nothing. `revealed` is not handed to
// `toolInputs`, since an ask that left the revealed call out would name another first call, and the instance id is
// made from the first call. The open state sent is the run's own.
export function groupInput(row: Pick<RowOf<'group'>, 'id' | 'cells' | 'expanded'>, turn: TurnState | undefined, pending: TranscriptState['pending'], revealed?: RowId | CellId): RowInput<'ToolGroup'> | null {
  if (revealed !== undefined && (row.id === revealed || row.cells.some((cell) => cell.id === revealed))) return null;
  const tools = row.cells.flatMap((cell) => toolInputs(cell, turn));
  if (!tools.length) return null;
  const ids = new Set(tools.map((t) => t.instanceId));
  if ([...pending.values()].some((e) => 'toolUseId' in e && e.toolUseId != null && ids.has(e.toolUseId))) return null;
  if (tools.some((t) => t.props.tool === 'AskUserQuestion' && t.record.result === null)) return null;
  const calls: TranscriptProps['ToolGroup']['calls'] = [];
  let nodes = 0; let chars = 0;
  for (const tool of tools.toReversed()) {
    const { output, ...rest } = callProps(tool.record, tool.cell); // a call in a run says nothing of being open
    const candidates = output !== undefined && !rest.isRunning && !rest.isErrored ? [{ ...rest, output }, rest] : [rest];
    for (const candidate of candidates) {
      const sized = bounded(candidate);
      if (!sized || nodes + sized.nodes > 1500 || chars + sized.chars > 196_608) continue;
      calls.unshift(sized.value as TranscriptProps['ToolUse']); nodes += sized.nodes; chars += sized.chars; break;
    }
  }
  return { instanceId: `group:${tools[0].instanceId}`, props: { calls, isActive: tools.some((tool) => tool.props.isRunning), isExpanded: row.expanded } };
}

// UX wave U2b, M5's fix waves 1 and 2 (the execution document, §E "A call's ask never changes kind over its row's
// life"): a call whose tool joins runs is drawn alone only once its run of one is no longer active (a turn's end,
// following text), or once a result has made it standalone (an image, a refusal that is not a stopped member), after it
// was asked as a run. Its kind is its tool's own row of the classification table (`tableRowOf`), which no result moves,
// not the cell's current `classification.groupable`, which a result does.
export const asksAsRun = (cell: Cell): boolean => tableRowOf(cell.toolName).groupable;

// Such a standalone row asks its run's site, as it did while its run stood: `ToolGroup` under its run's id with its
// calls, the run's open state its own (`expandedGroups`, under the run's row id). Read from the cell alone, so a window
// opened later, or the file's route, asks what the live window asked. Null for a call that never joins a run (it asks
// `ToolUse`), and where the run would ask nothing (a waiting request, the jump's target).
export function standaloneRunInput(cell: RowOf<'cell'>, turn: TurnState | undefined, state: TranscriptState, revealed?: RowId | CellId): RowInput<'ToolGroup'> | null {
  if (!asksAsRun(cell)) return null;
  const id = rowId.group(cell.id);
  // board ticket 852: the site's id is the run's; a call alone in its run keeps its open state under its turn's key
  return groupInput({ id, cells: [cell], expanded: state.ui.expandedGroups.has(aloneInRun(cell) ? runOfOneId(cell) : id) }, turn, state.pending, revealed);
}

// UX wave U3b (decision 5): the command is the run the output's event carries, else, for an output under its command's
// bubble, that command's line (`turnCommandLine`: the turn it is in, or on the file's routes the turn it is placed
// after), else none; `isErrored` is the row's error. Nothing but that one turn is read.
export function commandInput(row: RowOf<'local_command'>, state: TranscriptState | undefined, revealed?: RowId | CellId): RowInput<'CommandOutput'> | null {
  if (!row.text.trim() || row.id === revealed) return null;
  const { command, args } = row.run ?? commandTurnLine(row, state) ?? { command: '', args: '' };
  return { instanceId: row.messageUuid ?? row.id, props: { command, args, text: row.text, isErrored: row.error === true } };
}

function commandTurnLine(row: RowOf<'local_command'>, state: TranscriptState | undefined): { command: string; args: string } | null {
  if (row.lone || state === undefined) return null;
  const own = (event: SessionEvent) => event.kind === 'user.message' && (event.messageUuid !== null ? rowId.local(event.messageUuid) : rowId.localOfEvent(event.id)) === row.id;
  const placed = row.turnId === null ? state.loose.find(own) : undefined;
  const turnId = row.turnId ?? (placed === undefined ? null : (state.placement.get(placed.id) ?? null));
  const turn = turnId === null ? undefined : state.turns.get(turnId);
  return turn === undefined ? null : turnCommandLine(turn);
}

export function resultInput(input: ToolInput): RowInput<'ToolResult'> | null {
  if (input.props.isRunning || input.record.result === null || input.props.output === undefined) return null;
  return { instanceId: input.instanceId, props: { tool_use_id: input.props.tool_use_id, tool: input.props.tool, output: input.props.output, isErrored: input.props.isErrored } };
}

export function questionInput(row: RowOf<'question'>, turn: TurnState | undefined, revealed?: RowId | CellId): RowInput<'AskUserQuestion'> | null {
  if (row.id === revealed) return null;
  const use = turn?.events.find((e) => e.kind === 'tool.use' && e.toolUseId === row.toolUseId);
  const metadata = object(object(use?.kind === 'tool.use' ? use.input : null).metadata);
  return { instanceId: row.toolUseId, props: { tool: 'AskUserQuestion', tool_use_id: row.toolUseId, questions: engineQuestionsOf(row.questions), ...(typeof metadata.source === 'string' && { metadataSource: metadata.source }) } };
}

// ---------------------------------------------------------------------------------------------------------------------
// UX wave U3, first landing (UC-3; docs/doperpowers/plans/2026-11-12-ux-wave-U3a-arrivals.md, M5, decisions 14 and 15):
// the rows of what entered the session ask the engine's UserMessage site, and a message the agent sent asks ToolUse, as
// the engine's own transcript does, so a mod folds or draws them as it does in the terminal. Read in the engine's bundle
// (`cli.pretty.js` of 2.1.322: `useUserMessageSite` near line 93253 and its callers), its message renderer passes a
// `user` message or a queued command through the site by the carrier's own text: `<cross-session-message>` (the inbox's
// delivery, a peer's or the bridge's wake after an Esc: `UserCrossSessionMessage`, near line 291587), `<agent-message>`
// under a subagent's origin (a subagent's message or hand-back: near line 929249), `<task-notification>` with a
// `<summary>` (near lines 925119 and 925137), and any other text as a plain prompt under the message's own origin (near
// line 925773). A meta row it never draws (the bridge's append, a scheduled fire's prompt: the fire is drawn from its
// `system` row), nor a hook's added context (an attachment it draws as nothing, near line 926265). So a row asks where
// its carrier event holds one of those three envelopes, with the props the engine gives there; a carrier with none asks
// nothing: the host made it (a task's end told while idle; there is no text to give the site), or the engine draws it
// as a plain prompt under an origin X1's event does not keep (the bridge's submitted row, a background session's prompt,
// the bridge's wake and a plugin's answer as its prompt), which a session MAWS runs never receives (probe 3,
// spikes/protocol-probe/findings-uxwave-u3-sminos.txt) and is the only kind of session whose surface is attached.

type ArrivalRow = RowOf<'agent_message'> | RowOf<'notice'>;
type UserMessageEvent = Extract<SessionEvent, { kind: 'user.message' }>;

/**
 * What the row's ask depends on beyond the turn: the tab's revealed jump target (which asks no site), whether its line is
 * open, and the turn's rows as drawn (`turnRows`: after its fold), among whose notices a carrier's drawing owner is
 * elected; absent, every notice of the carrier is drawn (an opened turn). UX wave U2b: `state`, where an answer's notice
 * reads whether its question's row carries the receipt (R13); absent, it does not.
 */
export interface ArrivalAsk { revealed: RowId | CellId | undefined; expanded: boolean; drawn?: readonly Row[]; state?: TranscriptState }

/**
 * The UserMessage ask of a message line or a notice; null where it asks none. UX wave U2b (the execution document, §E;
 * R3 and R13): a row the engine's props are not given for asks with its own line as text and the engine's origin for its
 * class, under an anchored id (`ownLineInput`), so that where the mod draws it folds or stays by its own ask; an
 * answer's notice asks so only where its question's row carries the receipt, and asks nothing and stays where it does
 * not.
 */
export function arrivalInput(row: ArrivalRow, turn: TurnState | undefined, { revealed, expanded, drawn, state }: ArrivalAsk): RowInput<'UserMessage'> | null {
  if (!turn || row.id === revealed) return null;
  const carried = row.kind === 'notice' ? noticeCarrier(row, turn) : null;
  if (carried !== null && drawingOwner(carried, revealed, drawn) !== row.id) return null; // another notice asks for the carrier
  if (row.kind === 'notice' && row.class === 'answer') return row.toolUseId !== null && receiptCarried(state, row.toolUseId) ? ownLineInput(row, turn, expanded, carried?.carrier ?? null) : null;
  if (row.kind === 'notice' && row.class === 'plugin') return ownLineInput(row, turn, expanded, carried?.carrier ?? null); // whatever markup the plugin's words hold
  // the session's own sending (to a subagent, or a message tool's send to another session), which no arrival carries
  if (row.kind === 'agent_message' && (row.direction === 'to_child' || row.peer?.sender === null)) return null;
  const carrier = row.kind === 'notice' ? carried?.carrier ?? null : messageCarrier(row, turn);
  const props = carrier === null ? null : engineUserProps(messageText(carrier.content), expanded, row.kind === 'agent_message' ? row : null);
  return props !== null ? { instanceId: carrier!.messageUuid ?? row.id, props } : ownLineInput(row, turn, expanded, carrier);
}

// UX wave U2b (the execution document, §E, "An ask's id where the transcript holds no record of the row"; check 1's C3 and
// C5): the row's own line under `<anchor>~<the row's id>`, its anchor the id the transcript file holds of the nearest
// event before the row's own that a row asks under (a message's uuid, a call's id), which the mod places it after; the
// origin the engine gives its class: a task's end `task-notification` with its task, a scheduled trigger
// `scheduled-trigger`, the bridge's wake and an answer's delivery `plugin` (named `sminos`, the bridge), a message
// between sessions or from a subagent `peer` with `from`. Null where no such event stands before it.
function ownLineInput(row: ArrivalRow, turn: TurnState, expanded: boolean, carrier: UserMessageEvent | null): RowInput<'UserMessage'> | null {
  const anchor = anchorBefore(turn, carrier ?? sourceOf(row, turn));
  if (anchor === null) return null;
  return { instanceId: `${anchor}~${row.id}`, props: { text: row.text, isExpanded: expanded, ...originOf(row) } };
}

function originOf(row: ArrivalRow): Pick<TranscriptProps['UserMessage'], 'origin' | 'task' | 'from'> {
  if (row.kind === 'agent_message') return { origin: { kind: 'peer' }, from: { name: speakerName(row.peer?.sender?.name ?? row.from?.subagentType ?? row.from?.name ?? '', 'peer') } };
  switch (row.class) {
    case 'task': return { origin: { kind: 'task-notification' }, task: { ...(row.taskId !== null && { id: row.taskId }), ...(row.outcome !== null && { status: row.outcome }), ...(row.toolUseId !== null && { toolUseId: row.toolUseId }) } };
    case 'schedule': return { origin: { kind: 'scheduled-trigger' } };
    case 'plugin': return { origin: { kind: 'plugin', name: row.plugin ?? '' } };
    case 'wake': case 'answer': return { origin: { kind: 'plugin', name: 'sminos' } };
  }
}

// The event a row with no carrier was derived from: an older host's task end, a subagent's message.
function sourceOf(row: ArrivalRow, turn: TurnState): SessionEvent | null {
  return turn.events.find((e) => (e.kind === 'task.notification' && rowId.notice(null, e.id, 0) === row.id) || (e.kind === 'subagent.message' && rowId.agentMessage(e.id) === row.id)) ?? null;
}

// The id the transcript file holds of the nearest event before `at` that a row asks under, scanning back from it: a
// prompt's or an arrival's uuid, a text's or a thought's uuid, a call's id. The turn's last such id where `at` is none.
function anchorBefore(turn: TurnState, at: SessionEvent | null): string | null {
  const end = at === null ? -1 : turn.events.indexOf(at);
  for (let i = (end < 0 ? turn.events.length : end) - 1; i >= 0; i -= 1) {
    const e = turn.events[i]!;
    if (e.kind === 'tool.use') return e.toolUseId;
    if (e.kind === 'user.message' && e.messageUuid !== null) return e.messageUuid;
    if (e.kind === 'assistant.block.complete' && e.messageUuid !== null && (e.block.type === 'text' || e.block.type === 'thinking')) return e.messageUuid;
  }
  return null;
}

// R13: whether the question's or the ask's row for the call carries the answer's receipt, read from the rows its turn
// draws (the mirror's rule, `carriesReceipt`).
function receiptCarried(state: TranscriptState | undefined, call: string): boolean {
  const turn = state?.index.toolUses.get(call as never);
  const rows = state === undefined || turn === undefined ? undefined : turnRows(state, turn);
  return rows?.some((row) => (row.kind === 'question' || row.kind === 'ask') && row.toolUseId === call && carriesReceipt(row)) ?? false;
}

// ---------------------------------------------------------------------------------------------------------------------
// UX wave U2b (the execution document, §E; R3): the asks of the rows the to-human view can fold that asked no site
// before, each made whenever a surface is attached, whoever draws the view; the tab's revealed jump target asks nothing.

/** A thought outside a run: `AssistantMessage` with the engine's props for one, under the thought row's own uuid, bare (check 1's C2); none before it has text. */
export function thinkingInput(row: RowOf<'thinking'>, revealed?: RowId | CellId): RowInput<'AssistantMessage'> | null {
  if (row.messageUuid === null || !row.text.trim() || row.id === revealed) return null;
  return { instanceId: row.messageUuid, props: { text: row.text, isFirstOfReply: false, isSummary: true } };
}

/** A call a row of its own draws (a message tool's message, an agent listing, a browser action): `ToolUse` with the call's props, as a sent message's are built; no `ToolResult` is asked. */
export function callInput(row: RowOf<'to_human'> | RowOf<'agent_list'> | RowOf<'browser_action'>, turn: TurnState | undefined, revealed?: RowId | CellId): RowInput<'ToolUse'> | null {
  if (!turn || row.id === revealed) return null;
  const rec = toolRecords(turn).get(row.toolUseId);
  return rec === undefined ? null : { instanceId: rec.use.toolUseId, props: callProps(rec, cellOf(rec, turnContextOf(turn), false)) };
}

// The word the engine's closing line carries for a finished turn (check 1 asked it so).
const TURN_WORD = 'Worked';
/** A finished turn's duration, as its line reads it. */
export const turnDurationMs = (row: RowOf<'divider'>): number => row.summary.durationMs ?? (row.endedAt === null ? 0 : Date.parse(row.endedAt) - Date.parse(row.startedAt));

/**
 * A closed turn's line: `TurnDuration` (asked through `session.ui.renderSite`) under `<anchor>~turn`, its anchor the uuid
 * of the message that opens the turn, since MAWS draws the line at the head of the turn's work and the mod reads the turn
 * forward from it (§E; §I, item 5; check 1's C1); the engine's props for its closing line, expanded. The running turn's
 * line asks nothing new: it is what shows that the session works.
 */
export function turnLineInput(row: RowOf<'divider'>, turn: TurnState | undefined, revealed?: RowId | CellId): { instanceId: string; props: TurnDurationProps } | null {
  if (!turn || row.state === 'working' || row.id === revealed) return null;
  const opener = turn.events.find((e): e is UserMessageEvent => e.kind === 'user.message' && e.messageUuid !== null);
  return opener === undefined ? null : { instanceId: `${opener.messageUuid}~turn`, props: { word: TURN_WORD, durationMs: turnDurationMs(row), isExpanded: true } };
}

/** The ToolUse ask of a message the agent sent: its call's props, as a cell's call asks; null for any other message line. */
export function sentInput(row: RowOf<'agent_message'>, turn: TurnState | undefined, revealed: RowId | CellId | undefined): RowInput<'ToolUse'> | null {
  if (!turn || row.id === revealed || (row.peer !== undefined && row.peer.sender !== null)) return null;
  const toolUseId = row.peer?.toolUseId ?? turn.events.find((e): e is Extract<SessionEvent, { kind: 'tool.use' }> => e.kind === 'tool.use' && rowId.agentMessage(e.id) === row.id)?.toolUseId;
  const rec = toolUseId == null ? undefined : toolRecords(turn).get(toolUseId);
  return rec === undefined ? null : { instanceId: rec.use.toolUseId, props: callProps(rec, cellOf(rec, turnContextOf(turn), false)) };
}

/**
 * The ask a notice follows: the engine mounts one UserMessage site per carrier (its task renderer near line 925119), so of
 * a carrier's notices the first drawn and not revealed asks, with its own line's open state, and draws the answer; each
 * other one asks nothing and follows that ask's outcome by its instance id. Null for the notice that asks, for the
 * revealed one, and for a notice whose carrier is its only notice. `drawn` and `state` as in ArrivalAsk. UX wave U2b
 * (panel finding 6): the id is the asking notice's own ask's (`arrivalInput` on its row, which `drawn` holds), so a
 * carrier the engine draws through no site, which its first notice asks as its own line under an anchored id, is followed
 * under that id; an asking notice that asks nothing (no anchor, an answer whose receipt no row carries) is followed by
 * none, and without `drawn` its row is not in hand, so none either.
 */
export function noticeFollows(row: RowOf<'notice'>, turn: TurnState | undefined, revealed: RowId | CellId | undefined, drawn?: readonly Row[], state?: TranscriptState): string | null {
  const carried = turn === undefined || row.id === revealed ? null : noticeCarrier(row, turn);
  const asking = carried === null ? undefined : drawingOwner(carried, revealed, drawn);
  if (carried === null || asking === undefined || asking === row.id) return null;
  const owner = drawn?.find((r): r is RowOf<'notice'> => r.kind === 'notice' && r.id === asking);
  return owner === undefined ? null : (arrivalInput(owner, turn, { revealed, expanded: false, drawn, state })?.instanceId ?? null);
}

// The carrier's drawing owner (the whole-branch review's finding 5): its first notice that the turn draws after its fold
// and a jump did not reveal, so a drawn notice never follows an owner that is not mounted.
function drawingOwner(carried: { ids: readonly RowId[] }, revealed: RowId | CellId | undefined, drawn: readonly Row[] | undefined): RowId | undefined {
  const shown = drawn === undefined ? null : drawnIds(drawn);
  return carried.ids.find((id) => id !== revealed && (shown === null || shown.has(id)));
}
const drawnIdsMemo = new WeakMap<readonly Row[], ReadonlySet<RowId>>();
function drawnIds(rows: readonly Row[]): ReadonlySet<RowId> {
  let ids = drawnIdsMemo.get(rows);
  if (ids === undefined) drawnIdsMemo.set(rows, (ids = new Set(rows.flatMap((row) => (row.kind === 'notice' ? [row.id] : [])))));
  return ids;
}

// The message a line stands for: a peer's by its companion's uuid, a subagent's the envelope its `subagent.message` was read from.
// Exported for the record line's label (M7; §M), which places a row under the id its ask names.
export function messageCarrier(row: RowOf<'agent_message'>, turn: TurnState): UserMessageEvent | null {
  const messages = turn.events.filter((e): e is UserMessageEvent => e.kind === 'user.message');
  if (row.peer !== undefined) return row.peer.sender === null || row.peer.messageUuid === null ? null : (messages.find((e) => e.messageUuid === row.peer!.messageUuid) ?? null);
  const at = turn.events.findIndex((e) => e.kind === 'subagent.message' && e.direction === 'from_child' && rowId.agentMessage(e.id) === row.id);
  const source = turn.events[at];
  if (source?.kind !== 'subagent.message') return null;
  for (const e of turn.events.slice(0, at).toReversed()) {
    if (e.kind !== 'user.message') continue;
    const envelope = parsePeerMessage(messageText(e.content));
    if (envelope?.kind === 'agent' && envelope.fromAgentId === source.fromAgentId && envelope.body === source.text) return e;
  }
  return null;
}

// The synthetic message whose arrival the notice draws, the first that gives its id, as the derivation keeps the first;
// with the notices it draws, in its order (the ids it gives that no earlier message gave). Exported as `messageCarrier` is.
export function noticeCarrier(row: RowOf<'notice'>, turn: TurnState): NoticeCarrier | null {
  return noticeIndex(turn.events).get(row.id) ?? null;
}

// The whole-branch review's finding 6: every notice's carrier in a turn, built once per turn's event list (a turn's list
// is a new array whenever the reducer changes it) and read by every row of the turn, so a streaming update that leaves
// the list untouched builds nothing for it.
export interface NoticeCarrier { carrier: UserMessageEvent; ids: RowId[] }
const noticeIndexMemo = new WeakMap<readonly SessionEvent[], ReadonlyMap<RowId, NoticeCarrier>>();
let indexBuilds = 0;
/** How many times a turn's notice-to-carrier index was built: for tests, which count builds rather than time them. */
export const noticeIndexBuilds = (): number => indexBuilds;

function noticeIndex(events: readonly SessionEvent[]): ReadonlyMap<RowId, NoticeCarrier> {
  const memo = noticeIndexMemo.get(events);
  if (memo !== undefined) return memo;
  indexBuilds += 1;
  const index = new Map<RowId, NoticeCarrier>();
  for (const e of events) {
    if (e.kind !== 'user.message' || !e.isSynthetic || e.arrival === undefined) continue;
    const ids: RowId[] = [];
    e.arrival.forEach((entry, n) => {
      const known = carriedOf([entry])[0];
      const drawn = known === undefined ? pluginPromptOf([entry]) !== null : known.class !== 'consent';
      const id = !drawn ? null : rowId.notice(known?.class === 'task' ? known.runId : null, e.messageUuid ?? e.id, n);
      if (id !== null && !index.has(id) && !ids.includes(id)) ids.push(id);
    });
    const carried = { carrier: e, ids };
    for (const id of ids) index.set(id, carried);
  }
  noticeIndexMemo.set(events, index);
  return index;
}

// The engine's props for a carrier's text; null where its transcript passes the text through no UserMessage site that
// MAWS can give the props of. `isExpanded` is the line's open state, as the engine's is its expanded view (ctrl+o).
function engineUserProps(text: string, isExpanded: boolean, line: RowOf<'agent_message'> | null): TranscriptProps['UserMessage'] | null {
  const envelope = parsePeerMessage(text);
  const inner = envelope === null ? null : envelopeText(text, envelope.kind === 'agent' ? 'agent-message' : 'cross-session-message');
  if (envelope?.kind === 'cross-session' && inner !== null) {
    return { text: inner, origin: { kind: 'peer' }, isExpanded, from: { name: speakerName(peerLabel(envelope.from, envelope.fromName), 'peer') } };
  }
  if (envelope?.kind === 'agent' && inner !== null) {
    // A subagent by the name its origin gives (the agent's type), else its id; a hand-back by its report alone.
    return { text: envelope.handback ? (handbackReport(inner) ?? inner) : inner, origin: { kind: 'peer' }, isExpanded, from: { name: speakerName(line?.from?.subagentType ?? envelope.fromAgentId, 'agent') } };
  }
  if (envelope === null && text.includes('<task-notification')) {
    // Two forms the engine draws otherwise (near line 926168): an artifact room's view (nothing) and a call's late result.
    if (text.startsWith('<task-notification>\n<task-type>artifact-room-view</task-type>\n') || LATE_RESULT.test(text)) return null;
    // The carrier's first <summary> and the task's fields beside it: the engine draws a carrier of several blocks once.
    const summary = tagText(text, 'summary');
    if (summary === null) return null; // the engine draws nothing for it
    const duration = Number(tagText(text, 'duration_ms'));
    const field = (name: string) => tagText(text, name) || undefined;
    const task = { id: field('task-id'), status: field('status'), type: field('task-type'), toolUseId: field('tool-use-id'), durationMs: Number.isFinite(duration) && duration > 0 ? duration : undefined };
    return { text: unescaped(summary), origin: { kind: 'task-notification' }, isExpanded, task: Object.fromEntries(Object.entries(task).filter(([, value]) => value !== undefined)) };
  }
  return null;
}

// The engine's headers before an envelope (2.1.322's `Tme`), cut as its renderers cut them.
const ENVELOPE_HEADERS = ['Another Claude session sent a message while you were working:\n', 'Another Claude session sent a message:\n', 'A peer session sent a message while you were working:\n'];
// What lies inside an envelope, as the engine's renderers give it to the site: its header and its trailer cut, then its
// tags (`G` near line 291571 for a peer's, `pT` near line 929220 for an agent's). Null for a text that does not open
// with the envelope after a header (the `<system-reminder>` form the model read is not the one the engine draws).
function envelopeText(text: string, tag: string): string | null {
  const header = ENVELOPE_HEADERS.find((h) => text.startsWith(h));
  let body = header === undefined ? text : text.slice(header.length);
  if (!body.startsWith(`<${tag}`)) return null;
  const close = `</${tag}>`;
  const end = body.lastIndexOf(close);
  if (end >= 0) body = body.slice(0, end + close.length);
  return body.replace(new RegExp(`^<${tag}[^>]*>\\n`), '').replace(new RegExp(`\\n</${tag}>$`), '');
}

const LATE_RESULT = /^<task-notification>\n<tool-use-id>[^\n]*<\/tool-use-id>\n<task-type>tool_call<\/task-type>\n/; // `fMt`, near line 433387
// The text of a carrier's first element of the name, as the engine's task renderer reads it; null when it has none.
const tagText = (text: string, name: string): string | null => new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(text)?.[1] ?? null;
// A speaker's name as the engine draws it (`sw`, near line 648548): format and control characters dropped, trimmed, cut to 64.
function speakerName(name: string, fallback: string): string {
  const clean = [...name.replace(/[\p{Cf}\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/gu, '').trim()];
  return clean.length === 0 ? fallback : clean.length > 64 ? `${clean.slice(0, 64).join('')}…` : clean.join('');
}
