// The group state machine (C6 execution document, X3 "classification": `startsGroup`, flush on a standalone row,
// thinking cells inside groups, single-cell unwrap, an active group never unwraps; Copy "group"): the work-area items
// of one turn, in event order, folded into group rows, standalone cell rows and the rows between them. derive.ts
// walks a turn's events into these items and hands them here. UX wave U2 (O-29; the U2a document, decision 18):
// a run's caption is caption.ts's, and a waiting request's slot is no boundary of a run. UX wave U2 (O-27, ticket 479;
// decisions 4 and 19, Interfaces §C): a run's row id is made from its first call, every thought enters the machine,
// and what an opened run draws (`runSegments`) and what its one line reads (`runLine`) are read from its cells here.
import type { AttentionItem } from '@shared/graph/attention';
import type { ToolUseId } from '@shared/graph/ids';
import { finishedLines } from './caption';
import { saysTime } from './copy';
import { runText, runWords } from './run-line';
import { thinkingCell } from './cells';
import { rowId } from './keys';
import type { TranscriptUi, TurnState } from './reduce';
import { TOOL_CATEGORIES, type Cell, type CellId, type Row, type RowId, type ToolCategory, type TurnId } from './rows';

type RowOf<K extends Row['kind']> = Extract<Row, { kind: K }>;

const earlier = (at: string, ms: number | null): string => (ms === null || ms === 0 ? at : new Date(Date.parse(at) - ms).toISOString());
const plus = (a: number | null, b: number | null): number | null => (a === null ? b : a + (b ?? 0));

/**
 * Thoughts that follow each other, each textless one that has finished given to the one after it: its time added there,
 * and no row of its own. With `thinkingDisplay: "updates"` (a terminal's default) the engine writes one thought as two
 * blocks, first its time with no text, then its summary, a block some 35 ms long that alone would read "Thought". The row
 * stays the later block's (its id and its message's uuid, which the mods and the live buffer know it by); while that one
 * streams, its start is moved back by the time before it, so its label counts on.
 */
export function withTimeBefore(thoughts: readonly RowOf<'thinking'>[]): RowOf<'thinking'>[] {
  const rows: RowOf<'thinking'>[] = [];
  let before: RowOf<'thinking'> | null = null;
  for (const [i, thought] of thoughts.entries()) {
    let row = thought;
    if (before !== null) {
      row = thought.live
        ? { ...thought, at: earlier(thought.at, before.durationMs) }
        : { ...thought, at: before.at, durationMs: plus(before.durationMs, thought.durationMs), recordedMs: plus(before.recordedMs, thought.recordedMs) };
    }
    before = !row.live && row.text.trim() === '' && i < thoughts.length - 1 ? row : null;
    if (before === null) rows.push(row);
  }
  return rows;
}

// A work-area item once the turn's placeholders are resolved: text and thinking rows, tool cells, and rows
// of other kinds (subagent, agent message, plan, question, slot, boundary, error, bash, local command).
export type WorkItem =
  | { kind: 'text'; row: RowOf<'assistant_text'> }
  | { kind: 'thinking'; row: RowOf<'thinking'> }
  | { kind: 'cell'; cell: Cell }
  | { kind: 'row'; row: Row };

export function groupItems(items: WorkItem[], turn: TurnState, ui: TranscriptUi | undefined): Row[] {
  const rows: Row[] = [];
  let open: Cell[] | null = null;
  let hasTool = false;
  // UX wave U2 (decision 18): the slots of waiting requests that arrived while a run was open, emitted directly after
  // that run's row in arrival order, whenever the row is made
  let carried: Row[] = [];
  // Thinking blocks travel through the machine as cells (`cell:think:…`) and come back out as rows when their group
  // never gets a tool cell or unwraps.
  const thinkingRows = new Map<string, RowOf<'thinking'>>();
  // A thought that leaves the machine as a row (a group with no call; the single-call unwrap) is dropped there when it
  // finished with nothing to say: no text to disclose and no recorded time of a second or more. A thought with the time
  // alone keeps it (the owner's note of 2026-12-22; a terminal's thoughts carry no text by default)
  const thoughtRows = (thoughts: readonly Cell[]): Row[] =>
    withTimeBefore(thoughts.map((cell) => thinkingRows.get(cell.id)!)).filter((row) => row.live || row.text.trim() !== '' || saysTime(row.durationMs));
  const flush = (active: boolean) => {
    if (!open) return;
    const cells = open;
    open = null;
    const wasTool = hasTool;
    hasTool = false;
    const slots = carried;
    carried = [];
    if (!wasTool) {
      rows.push(...thoughtRows(cells));
      return;
    }
    const calls = cells.filter((cell) => cell.toolName !== 'thinking');
    if (!active && calls.length === 1) {
      // decision 19: the call and its thoughts in event order
      const at = cells.indexOf(calls[0]);
      rows.push(...thoughtRows(cells.slice(0, at)), runOfOneRow(standaloneRow(calls[0], turn.id), ui), ...thoughtRows(cells.slice(at + 1)));
    } else {
      // decision 4: the run's id is its first call's, whatever thoughts lead it (a textless one travels on one host only)
      rows.push(runRow(calls[0].id, turn.id, cells, active, ui?.expandedGroups.has(runKey(calls[0].id, turn.id)) ?? false));
    }
    rows.push(...slots);
  };
  for (const item of items) {
    if (item.kind === 'cell') {
      const cell = item.cell;
      if (cell.toolName === 'thinking') {
        if (!open) open = [];
        open.push(cell);
        continue;
      }
      if (!cell.classification.groupable) {
        flush(false);
        rows.push(standaloneRow(cell, turn.id));
        continue;
      }
      if (!open) open = [];
      if (!hasTool) cell.classification = { ...cell.classification, startsGroup: true };
      hasTool = true;
      open.push(cell); // each call keeps its own input/output disclosure and stable tool-use identity
      continue;
    }
    if (item.kind === 'thinking') {
      const id = `cell:${item.row.id}`;
      thinkingRows.set(id, item.row);
      if (!open) open = [];
      open.push(thinkingCell(id, item.row.text, item.row.live, item.row.at, item.row.durationMs, item.row.recordedMs, ui?.expandedCells.has(id) ?? false));
      continue;
    }
    if (item.kind === 'row' && item.row.kind === 'request_slot' && open !== null && hasTool) {
      carried.push(item.row);
      continue;
    }
    flush(false);
    if (item.kind === 'text' || item.kind === 'row') rows.push(item.row);
  }
  flush(turn.state === 'open');
  return withFilms(rows, turn.id, ui);
}

// Calls that followed each other and each gave back pictures share one row (spec 2026-12-23), a thought between two of
// them being the row's, as a run's is. A picture on its own stays the call's line.
function withFilms(rows: Row[], turnId: TurnId, ui: TranscriptUi | undefined): Row[] {
  const isPicture = (row: Row | undefined): row is RowOf<'cell'> => row?.kind === 'cell' && row.detail.kind === 'image' && row.classification.denial === null && row.large === undefined /* RW5: its picture is not here */;
  if (rows.filter(isPicture).length < 2) return rows;
  const out: Row[] = [];
  for (let at = 0; at < rows.length; at += 1) {
    const cells: Cell[] = [];
    let end = at;
    for (let i = at; i < rows.length; i += 1) {
      const row = rows[i]!;
      if (!isPicture(row) && !(row.kind === 'thinking' && !row.live && i > at)) break;
      if (!isPicture(row)) continue;
      for (const between of rows.slice(end, i)) if (between.kind === 'thinking') cells.push(thinkingCell(`cell:${between.id}`, between.text, false, between.at, between.durationMs, between.recordedMs, ui?.expandedCells.has(`cell:${between.id}`) ?? false));
      cells.push(cellOfRow(row));
      end = i + 1;
    }
    const first = cells[0];
    if (first === undefined || cells.filter((cell) => cell.toolName !== 'thinking').length < 2) {
      out.push(rows[at]!);
      continue;
    }
    out.push(runRow(first.id, turnId, cells, false, ui?.expandedGroups.has(runKey(first.id, turnId)) ?? false));
    at = end - 1;
  }
  return out;
}

/** The pictures of a run whose every call gave some back; null for any other run. */
export function filmOf(cells: readonly Cell[]): { dataUrl: string; alt: string | null }[] | null {
  const calls = cells.filter((cell) => cell.toolName !== 'thinking');
  if (calls.length < 2 || !calls.every((cell) => cell.detail.kind === 'image')) return null;
  return calls.flatMap((cell) => (cell.detail.kind === 'image' ? cell.detail.images : []));
}

// A standalone cell is a flat `cell` row keyed by its CellId (X3).
const standaloneRow = (cell: Cell, turnId: TurnId): RowOf<'cell'> => ({ ...cell, id: rowId.cell(cell.id), turnId, at: cell.startedAt, kind: 'cell', classification: { ...cell.classification, startsGroup: false } });

// The call of a row again, for a run made of rows
const OF_A_ROW = new Set(['turnId', 'at', 'kind', 'runExpanded']);
const cellOfRow = (row: RowOf<'cell'>): Cell => Object.fromEntries(Object.entries(row).filter(([key]) => !OF_A_ROW.has(key))) as unknown as Cell;

// Board ticket 852: a call alone in its run carries its one line's open state, as a run's row does
function runOfOneRow(row: RowOf<'cell'>, ui: TranscriptUi | undefined): RowOf<'cell'> {
  return aloneInRun(row) ? { ...row, runExpanded: ui?.expandedGroups.has(runOfOneId(row)) ?? false } : row;
}

function runRow(first: CellId, turnId: TurnId | null, cells: Cell[], active: boolean, expanded: boolean): RowOf<'group'> {
  const words = runWords(cells);
  return {
    id: rowId.group(first), turnId, at: cells[0].startedAt, kind: 'group', state: active ? 'active' : 'completed', cells, summary: runText(words), ...words,
    counts: finishedLines(cells), icon: iconOf(cells), expanded,
  };
}

/** RW5: a run whose first calls are not read yet, with those that are (`cells`): its line is the last one's own. */
export function partialRun(row: RowOf<'group'>, cells: Cell[]): RowOf<'group'> {
  const last = cells.findLast((cell) => cell.toolName !== 'thinking')!;
  const words = runWords([last]);
  const partial: RowOf<'group'> = { ...row, cells, partial: true, summary: runText(words), counts: finishedLines([last]), icon: iconOf(cells) };
  delete partial.failure;
  return { ...partial, ...words };
}

// Board ticket 852: a standalone row whose classification still joins runs is the one call of its run (decision 19, or
// a call left alone while it runs): one line, whatever its result, whose open state is kept under `runOfOneId`, a key of
// its turn's (the same call's id can recur in a later turn's run); the run's site keeps the run's own id. Its line is its
// call's own (told.ts), as its line in an opened run is.
export const aloneInRun = (row: RowOf<'cell'>): boolean => row.classification.groupable;
// The one disclosure key of a run, kept in `expandedGroups`: its first call's run id in its turn, the same while the run
// stands and once its one call stands alone (following text or the turn's end unwraps it), and apart from the row's id
// and the engine site's (a later turn's run of the same call is another key)
export const runKey = (first: CellId, turnId: TurnId | null): RowId => `${rowId.group(first)}@${turnId ?? ''}` as RowId;
export const runOfOneId = (row: RowOf<'cell'>): RowId => runKey(row.id, row.turnId);
/** RW10 G13: a page of older calls can lengthen a run at its start, which names it: the run that holds the call `id` named a row by, its first or its only one. */
export function runHolding(rows: readonly Row[], id: string, turnId?: TurnId | null): RowOf<'group'> | null {
  const first = id.startsWith('group:') ? id.slice('group:'.length) : id;
  if (!first.startsWith('cell:')) return null;
  return rows.find((row): row is RowOf<'group'> => row.kind === 'group' && row.id !== id && (turnId === undefined || row.turnId === turnId) && row.cells.some((cell) => cell.id === first)) ?? null;
}
/** The keys under which the runs that `open` names stand open, where such a page renamed them. */
export function renamedRuns(open: ReadonlySet<RowId>, rows: readonly Row[]): RowId[] {
  if (open.size === 0) return [];
  const known = new Set(rows.map(disclosureKeyOf));
  return [...open].flatMap((key) => {
    const at = key.lastIndexOf('@');
    const run = known.has(key) || at < 0 ? null : runHolding(rows, key.slice(0, at), (key.slice(at + 1) || null) as TurnId | null);
    return run === null ? [] : [disclosureKeyOf(run)!];
  });
}
// The disclosure key of a row that has one: a run's, or a call alone in its run's; null for any other row
export const disclosureKeyOf = (row: Row): RowId | null =>
  row.kind === 'group' && row.partial === true ? (`${row.id}@${row.turnId ?? ''}` as RowId) /* RW5: its first call is not read yet; its id names it */ : row.kind === 'group' ? runKey(row.cells.find((cell) => cell.toolName !== 'thinking')?.id ?? row.cells[0].id, row.turnId) : row.kind === 'cell' && aloneInRun(row) ? runOfOneId(row) : null;
// A run of one as a run's row: its call read where its own line is drawn, in its run opened (the tests' view of a call)
export function runOfOne(row: RowOf<'cell'>): RowOf<'group'> {
  return runRow(row.id, row.turnId, [row], false, row.runExpanded === true);
}

export const iconOf = (cells: Cell[]): ToolCategory => {
  const present = new Set(cells.filter((cell) => cell.toolName !== 'thinking').map((cell) => cell.category));
  return TOOL_CATEGORIES.find((category) => present.has(category)) ?? 'other';
};

export const collectCells = (rows: Row[]): Cell[] => rows.flatMap((row) => (row.kind === 'group' ? row.cells : row.kind === 'cell' ? [row] : []));

// UX wave U2 start (O-27, ticket 479, O-29; the U2a document, Interfaces §C)
// What an opened run draws: blocks of calls, and between them, or under the last, a thought of ten seconds or more by
// the engine's recorded duration (the owner's rule; a measured duration is never read here) or the thought streaming now.
export const THOUGHT_LINE_MS = 10_000;
export type RunSegment =
  | { kind: 'calls'; cells: Cell[] }
  | { kind: 'thought'; id: CellId; at: string; text: string; recordedMs: number | null; live: { block: string; at: string } | null };

const THINK_CELL = 'cell:think:';
const textOf = (cell: Cell) => (cell.detail.kind === 'thinking' ? cell.detail.text : '');
const recordedOf = (cell: Cell) => (cell.detail.kind === 'thinking' ? cell.detail.recordedMs : null);

// A merged thought's text: its members' texts in order, a blank line between, a member with none adding nothing.
export const joinThoughts = (texts: readonly string[]): string => texts.filter((text) => text.trim() !== '').join('\n\n');

// (1) Thoughts with no call between them are one: their recorded durations summed (null when none has one), their
// texts joined, the first member's id and start. (2) One whose last member still streams in an active run is live and
// kept: `live` is that member's block identity (`<apiMessageId>:<blockIndex>`, the turn's live-block key) and its start,
// moved back by the finished members' time so the label counts on, and its `text` the finished members' (the view adds the streaming member's buffer after it). (3) Every other is kept only
// at ten seconds or more. (4) The calls between kept thoughts are one block each. No two thoughts are adjacent, by (1).
export function runSegments(cells: readonly Cell[], active: boolean): RunSegment[] {
  const segments: RunSegment[] = [];
  let calls: Cell[] = [];
  let thought: Cell[] = [];
  const endThought = () => {
    if (thought.length === 0) return;
    const members = thought;
    thought = [];
    const last = members.at(-1)!;
    const streaming = active && last.status === 'running';
    const times = members.map(recordedOf).filter((ms): ms is number => ms !== null);
    const recordedMs = times.length === 0 ? null : times.reduce((sum, ms) => sum + ms, 0);
    if (!streaming && (recordedMs === null || recordedMs < THOUGHT_LINE_MS)) return;
    if (calls.length > 0) segments.push({ kind: 'calls', cells: calls });
    calls = [];
    const settled = streaming ? members.slice(0, -1) : members;
    segments.push({
      kind: 'thought', id: members[0].id, at: members[0].startedAt, text: joinThoughts(settled.map(textOf)), recordedMs,
      live: streaming ? { block: last.id.startsWith(THINK_CELL) ? last.id.slice(THINK_CELL.length) : last.id, at: earlier(last.startedAt, recordedMs) } : null,
    });
  };
  for (const cell of cells) {
    if (cell.toolName === 'thinking') {
      thought.push(cell);
      continue;
    }
    endThought();
    calls.push(cell);
  }
  endThought();
  if (calls.length > 0) segments.push({ kind: 'calls', cells: calls });
  return segments;
}

// What a run's one line reads, in this order: the call that waits for the person's permission (the request created
// first when several wait; call order between equals); else, while a permission that names no call of the turn holds
// it (`held`), the caption, so a held call never reads as running; else the foreground call that started last of those
// still running; else the caption. A call in the background (`background`: it has its result and still runs) never
// takes the line.
export type RunLine = { kind: 'waiting'; cell: Cell; item: AttentionItem } | { kind: 'running'; cell: Cell } | { kind: 'caption' };
export function runLine(cells: readonly Cell[], waiting: ReadonlyMap<ToolUseId, AttentionItem>, held: boolean): RunLine {
  let wait: { cell: Cell; item: AttentionItem } | null = null;
  for (const cell of cells) {
    const item = cell.toolUseId === null ? undefined : waiting.get(cell.toolUseId);
    if (item?.kind !== 'permission') continue;
    if (wait === null || Date.parse(item.createdAt) < Date.parse(wait.item.createdAt)) wait = { cell, item };
  }
  if (wait !== null) return { kind: 'waiting', ...wait };
  const foreground = cells.filter((cell) => cell.toolUseId !== null && !cell.background && cell.status === 'running');
  if (held || foreground.length === 0) return { kind: 'caption' };
  let latest = foreground[0];
  for (const cell of foreground) if (Date.parse(cell.startedAt) >= Date.parse(latest.startedAt)) latest = cell;
  return { kind: 'running', cell: latest };
}

// Decision 21: a waiting permission that names no call of the turn (`turnCalls`: every tool use of the run's turn, a cell
// or not) and no agent (a subagent's own request is keyed by its own call and must not silence its parent's) holds the
// turn's running calls: they are not running, they wait on that request, whose card is its only sign.
export function heldByPermission(waiting: ReadonlyMap<ToolUseId, AttentionItem>, turnCalls: ReadonlySet<ToolUseId>): boolean {
  for (const [call, item] of waiting) if (item.kind === 'permission' && !turnCalls.has(call) && item.request.agentId === null) return true;
  return false;
}
// UX wave U2 end
