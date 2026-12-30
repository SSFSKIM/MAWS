// RW10 G13 (docs/doperpowers/specs/2026-12-30-rw10-g13-first-answer-design.md): of a launch held from a place on
// (`TranscriptState.from`), what the state holds only as witnesses, and which of a launch's events a row is drawn from.
import { beforePlace, liveEventIdOf } from '@shared/graph/event-id';
import type { SessionEvent } from '@shared/graph/events';
import type { TranscriptState } from './reduce';
import type { TurnId } from './rows';

/** Where a turn begins that is held only in part: the launch's pages have the rest of it. Null for one that is all here. */
export function beginsBefore(state: TranscriptState, id: TurnId): { seq: number; idx: number } | null {
  const first = state.turns.get(id)?.events.find((event) => event.seq !== null);
  if (state.from === undefined || first === undefined || !beforePlace(first, state.from)) return null;
  return { seq: first.seq!, idx: liveEventIdOf(first.id)?.n ?? 0 };
}

/** The names (`nameOfRow`) of the rows and cells that are drawn from the event. */
export function rowNamesOf(event: SessionEvent): string[] {
  if (event.kind === 'user.message') return [`user:${event.messageUuid}`];
  if (event.kind === 'tool.use' || event.kind === 'tool.result') return [`call:${event.toolUseId}`];
  if (event.kind !== 'assistant.block.complete') return [];
  const id = 'id' in event.block && typeof event.block.id === 'string' ? event.block.id : null;
  return [event.block.type === 'tool_use' ? `call:${id}` : `${event.block.type === 'text' ? 'text' : 'think'}:${event.apiMessageId}:${event.blockIndex}`];
}
