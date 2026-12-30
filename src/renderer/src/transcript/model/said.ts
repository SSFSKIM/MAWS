// What a transcript holds and draws of one message, by its id (RW10 P1, P7). Most are in the turn `index.messages` names. A
// message the engine made is in no index by that: one that carries arrivals is in `index.arrivals`, loose where no turn was
// open; one from another session is drawn by a companion event, in whichever turn it came to; and a subagent's words come
// in a companion that is no message itself, beside the prompt that carried them in the transcript's row.
import type { SessionEvent } from '@shared/graph/events';
import type { MessageUuid } from '@shared/graph/ids';
import { drawnTurns, expandedTurnRows } from './derive';
import { arrivalsOf } from './placed';
import type { TranscriptState } from './reduce';
import type { CellId, Row, RowId, TurnId } from './rows';

export interface HeldEvent { event: SessionEvent; turn: TurnId | null } // null: loose, between the turns

/** The message an event is of; of one that is none itself (a subagent's words, a notice), the transcript's row it came from. */
export function messageOf(event: SessionEvent): MessageUuid | null {
  if ('messageUuid' in event) return event.messageUuid;
  return 'sourceUuid' in event && typeof event.sourceUuid === 'string' ? (event.sourceUuid as MessageUuid) : null;
}
const rowUuidOf = (id: string) => id.replace(/(?:@\d+)?(?:#\d+)?$/, ''); // the events of one row of a transcript are its uuid, told apart

/** The message's events, on the branch drawn; `block`: that block of it alone, where it is a reply. */
export function eventsOf(state: TranscriptState, message: MessageUuid, block?: number): HeldEvent[] {
  const of = (events: readonly SessionEvent[], turn: TurnId | null): HeldEvent[] =>
    events.flatMap((event, i) => {
      const before = events[i - 1];
      const its = messageOf(event) === message || (event.kind === 'subagent.message' && !('sourceUuid' in event) && ((before !== undefined && messageOf(before) === message) || rowUuidOf(event.id) === message)); // from a machine that doesn't name the row
      return its && (block === undefined || (event.kind === 'assistant.block.complete' && event.blockIndex === block)) ? [{ event, turn }] : [];
    });
  const drawn = drawnTurns(state).filter((turn) => state.hidden?.turns.includes(turn) !== true);
  const at = state.index.messages.get(message);
  const there = at !== undefined && drawn.includes(at) ? of(state.turns.get(at)!.events, at) : [];
  if (there.some(({ event }) => event.kind === 'assistant.block.complete')) return there; // a reply is in one turn
  const between = of(state.loose, null).filter(({ event }) => {
    const after = state.placement.get(event.id);
    return after !== undefined && (after === null ? drawnTurns(state) === state.order : drawn.includes(after)); // not of what is unread yet, nor taken back
  });
  return [...drawn.flatMap((turn) => of(state.turns.get(turn)!.events, turn)), ...between];
}

const kindless = (id: string) => id.replace(/^(?:group:)?[a-z-]+:(?:think:|reads:)?/, '');

/** Tells the rows and cells that draw one of the events from the others; `reads`: the calls a cell of several stands for. */
export function drawnBy(events: readonly HeldEvent[]): (id: RowId | CellId, reads?: readonly string[]) => boolean {
  const notices = new Set<string>(events.flatMap(({ event }) => arrivalsOf(event)));
  const names = events.flatMap(({ event }): string[] => [
    event.id,
    ...(event.kind === 'user.message' && event.messageUuid !== null ? [event.messageUuid] : []),
    ...('toolUseId' in event && typeof event.toolUseId === 'string' ? [event.toolUseId] : []),
    ...(event.kind === 'assistant.block.complete' ? [`${event.apiMessageId}:${event.blockIndex}`, ...(event.block.type === 'tool_use' ? [String(event.block.id)] : [])] : []),
  ]);
  return (id, reads = []) => {
    if (id.startsWith('notice:')) return notices.has(id);
    const rest = kindless(id);
    return names.some((name) => rest === name || rest.startsWith(`${name}:`) || reads.includes(name));
  };
}

/** The rows of the turns, and between them, that the events are in, each turn with its work open. */
export function rowsHolding(state: TranscriptState, rows: readonly Row[], events: readonly HeldEvent[]): Row[] {
  return [...new Set(events.map(({ turn }) => turn))].flatMap((turn) => (turn === null ? rows.filter((row) => row.turnId === null) : expandedTurnRows(state, turn)));
}
