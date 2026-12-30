// The rows a mod placed in the conversation (`$.ui.place`; mod client repair, U4) among the rows a transcript draws.
// Each names the message it follows by the message's uuid, which can be any the engine writes: a prompt, a text, a call,
// a call's result, an echoed command. MAWS draws some of those inside another row (a run), folds some out of sight (a
// closed turn's work, a closed stretch of the to-human view) and gives some no row (a result), so a row goes after the
// nearest drawn row at or before its message. It is a row of the list alone, of no turn and no fold: a mod's row stays in
// sight when the work around it folds. A command's output names no message of the engine's (it is a `system` record, which
// the engine's own count skips), so a row that names a command stands after what the command put out. One whose message is not loaded, or was rewound away, is not in the list.
import { carriedOf } from '@shared/engine/arrival-schema';
import type { SessionEvent } from '@shared/graph/events';
import type { MessageUuid } from '@shared/graph/ids';
import type { PlacedRow } from '@shared/engine/surface';
import { cellId, rowId } from './keys';
import type { TranscriptState, TurnState } from './reduce';
import type { Row, TurnId } from './rows';
import { commandLineOf, isLocalCommand, userTextOf } from './user-text';

type ModRow = Extract<Row, { kind: 'mod_row' }>;
const rowsMade = new WeakMap<PlacedRow, ModRow>();
export function modRow(placed: PlacedRow): ModRow {
  const made = rowsMade.get(placed);
  if (made !== undefined) return made;
  const row: ModRow = { id: rowId.modRow(placed.requestId), turnId: null, at: '', kind: 'mod_row', plugin: placed.plugin, name: placed.id, requestId: placed.requestId };
  rowsMade.set(placed, row);
  return row;
}

const uuidOf = (event: SessionEvent): MessageUuid | null => ('messageUuid' in event ? (event.messageUuid ?? null) : null);

// The last event of each message in a turn, read once for each turn object (a changed turn is a new one)
const lastEvents = new WeakMap<TurnState, ReadonlyMap<MessageUuid, number>>();
function lastEventsOf(turn: TurnState): ReadonlyMap<MessageUuid, number> {
  const read = lastEvents.get(turn);
  if (read !== undefined) return read;
  const map = new Map<MessageUuid, number>();
  turn.events.forEach((event, i) => {
    const uuid = uuidOf(event);
    if (uuid !== null) map.set(uuid, i);
  });
  lastEvents.set(turn, map);
  return map;
}

// A message that carries arrivals draws a notice for each: a task's end under its run, any other under its place in the message
export const arrivalsOf = (event: SessionEvent): string[] => {
  if (event.kind !== 'user.message') return [];
  const ends = event.arrival?.map((entry) => carriedOf([entry])[0]) ?? [undefined];
  return ends.map((end, i) => rowId.notice(end?.class === 'task' ? end.runId : null, event.messageUuid ?? event.id, i));
};

const isOutput = (event: SessionEvent) => event.kind === 'user.message' && !event.isSynthetic && isLocalCommand(event.origin, event.content);
const isCommand = (event: SessionEvent) => event.kind === 'user.message' && !event.isSynthetic && !isOutput(event) && commandLineOf(userTextOf(event.content).text) !== null;
// What the engine would have named in the command's place, had a row been put after it
const isNamed = (event: SessionEvent) => (event.kind === 'user.message' && !event.isSynthetic && !isOutput(event)) || /^(assistant|tool)\./.test(event.kind);

/** The last output of the command at `at` among a turn's events and those that came after the turn; the event itself for any other. */
function lastOutputOf(turn: TurnState, at: number, state: TranscriptState): SessionEvent[] {
  if (!isCommand(turn.events[at]!)) return turn.events.slice(0, at + 1);
  const events = [...turn.events, ...state.loose.filter((event) => state.placement.get(event.id) === turn.id)];
  const next = events.findIndex((event, i) => i > at && isNamed(event));
  const last = events.slice(0, next === -1 ? undefined : next).findLastIndex(isOutput);
  return events.slice(0, Math.max(at, last) + 1);
}

// What the rows an event draws can be known by, here and in `placesOf`
function keysOf(event: SessionEvent): string[] {
  if (event.kind === 'tool.use' || event.kind === 'tool.result') return [event.toolUseId, rowId.agentMessage(event.id)];
  if (event.kind === 'assistant.block.complete') return [rowId.text(event.apiMessageId, event.blockIndex), rowId.think(event.apiMessageId, event.blockIndex), cellId.thinking(event.apiMessageId, event.blockIndex)];
  const uuid = uuidOf(event);
  return [rowId.agentMessage(event.id), rowId.error(event.id), rowId.boundary(event.id), rowId.bashOfEvent(event.id), rowId.localOfEvent(event.id), rowId.userOfEvent(event.id), ...arrivalsOf(event), ...(uuid === null ? [] : [uuid, rowId.bash(uuid)])];
}

// Where each row stands by what it draws, the last of several (an approval row stands beside its message)
function placesOf(rows: readonly Row[]): { byKey: Map<string, number>; lastOfTurn: Map<TurnId, number> } {
  const byKey = new Map<string, number>();
  const lastOfTurn = new Map<TurnId, number>();
  rows.forEach((row, i) => {
    byKey.set(row.id, i);
    if (row.turnId !== null && row.kind !== 'divider' && row.kind !== 'time') lastOfTurn.set(row.turnId, i);
    if ('messageUuid' in row && row.messageUuid !== null) byKey.set(row.messageUuid, i);
    if (row.kind === 'user' && row.beside !== undefined) byKey.set(row.beside, i);
    for (const cell of row.kind === 'group' ? row.cells : row.kind === 'cell' ? [row] : []) {
      byKey.set(cell.id, i);
      for (const call of cell.reads ?? (cell.toolUseId === null ? [] : [cell.toolUseId])) byKey.set(call, i);
    }
    if (row.kind === 'subagent') for (const agent of row.agents) if (agent.toolUseId !== null) byKey.set(agent.toolUseId, i);
    if (row.kind !== 'cell' && 'toolUseId' in row && row.toolUseId !== null) byKey.set(row.toolUseId, i); // a browser's activity under its call among them
  });
  return { byKey, lastOfTurn };
}

/**
 * The index in `rows` of the last row at or before the message `uuid`: -1 where none is, null where the message is not in
 * the transcript's live branch as it is loaded.
 */
function placeOf(uuid: string, state: TranscriptState, places: ReturnType<typeof placesOf>): number | null {
  const of = (events: readonly SessionEvent[], from: number): number | undefined => {
    for (let i = from; i >= 0; i -= 1) {
      const drawn = keysOf(events[i]!).flatMap((key) => places.byKey.get(key) ?? []);
      if (drawn.length > 0) return Math.max(...drawn);
    }
    return undefined;
  };
  // the turns before `turn`, nearest first: none of its own rows is there
  const before = (turn: number): number => {
    for (let i = turn; i >= 0; i -= 1) {
      const at = places.lastOfTurn.get(state.order[i]!);
      if (at !== undefined) return at;
    }
    return -1;
  };
  for (let i = state.order.length - 1; i >= 0; i -= 1) {
    const turn = state.turns.get(state.order[i]!)!;
    const at = lastEventsOf(turn).get(uuid as MessageUuid);
    if (at !== undefined) {
      const events = lastOutputOf(turn, at, state);
      return of(events, events.length - 1) ?? before(i - 1);
    }
  }
  const loose = state.loose.findLast((event) => uuidOf(event) === uuid);
  if (loose === undefined) return null;
  const turn = state.placement.get(loose.id) ?? null;
  if (turn !== null && !state.order.includes(turn)) return null; // it stands in a rewound branch
  return of([loose], 0) ?? (turn === null ? -1 : before(state.order.indexOf(turn)));
}

/**
 * The drawn rows with the mods' among them. `unfolded` are the rows before the to-human view's fold (the drawn rows
 * themselves where it has none): a row inside a closed stretch stands after the stretch's line. Rows that follow one
 * message keep their order. `whole`: the history is loaded from its first message, which is when a row that names no
 * message, and one before the first drawn row, have a place.
 */
export function withModRows(drawn: Row[], unfolded: readonly Row[], state: TranscriptState | undefined, placed: readonly PlacedRow[], whole: boolean): Row[] {
  if (placed.length === 0 || state === undefined) return drawn;
  const places = placesOf(unfolded);
  const drawnAt = drawn === unfolded ? null : new Map(drawn.map((row, i) => [row.id, i]));
  const inSight = (at: number): number => {
    if (drawnAt === null) return at;
    for (let i = at; i >= 0; i -= 1) {
      const here = drawnAt.get(unfolded[i]!.id);
      if (here === undefined) continue;
      const next = drawn[here + 1];
      return i < at && next?.kind === 'record_fold' && !next.open ? here + 1 : here;
    }
    return drawn[0]?.kind === 'record_fold' && !drawn[0].open && at >= 0 ? 0 : -1;
  };
  const after = new Map<number, Row[]>();
  for (const row of placed) {
    const at = row.afterUuid === null ? -1 : placeOf(row.afterUuid, state, places);
    if (at === null) continue;
    const here = inSight(at);
    if (here === -1 && !whole) continue;
    after.set(here, [...(after.get(here) ?? []), modRow(row)]);
  }
  if (after.size === 0) return drawn;
  return [...(after.get(-1) ?? []), ...drawn.flatMap((row, i) => [row, ...(after.get(i) ?? [])])];
}
