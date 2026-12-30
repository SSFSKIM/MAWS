// Whether a transcript's drawing shows the words of a match the host found (RW10 P7), and where. The host searches the
// words as they are written; what a row draws of them is Find's own reading, the same as its count's.
import type { EventId, MessageUuid } from '@shared/graph/ids';
import type { HistoryPiece } from '@shared/graph/history-place';
import { useAttention } from '../../../stores/attention';
import type { TranscriptEntry } from '../../../stores/transcript';
import { drawnTurns, expandedTurnRows } from '../../model/derive';
import { findPartsOf, fold, matchesIn } from '../../model/find';
import type { TurnId } from '../../model/rows';
import { sessionOfStoreKey } from '../context';
import type { DrawnMatch } from '../find-beyond';
import { callLineOf, drawnWordsOf } from './words';

export interface Sought { message: MessageUuid; block?: number; start: number }

/** The turn that draws a message on the branch shown; null where none does. */
export function turnDrawing({ state }: TranscriptEntry, message: MessageUuid): TurnId | null {
  const turn = state.index.messages.get(message);
  return turn === undefined || !drawnTurns(state).includes(turn) || state.hidden?.turns.includes(turn) === true ? null : turn;
}

const kindless = (id: string) => id.replace(/^(?:group:)?[a-z-]+:(?:think:|reads:)?/, '');

/** Where the match is drawn; of several in its message, the last when it was come upon from after. */
export function shownAt(storeKey: string, entry: TranscriptEntry, sought: Sought, words: string, fromAfter: boolean, pieces?: ReadonlyMap<EventId, HistoryPiece>): DrawnMatch | null {
  const turnId = turnDrawing(entry, sought.message);
  if (turnId === null) return null;
  const events = entry.state.turns.get(turnId)!.events.filter((event) => 'messageUuid' in event && event.messageUuid === sought.message);
  const named = events.filter((event) => event.kind !== 'assistant.block.complete' || sought.block === undefined || event.blockIndex === sought.block);
  const names = new Set(named.flatMap((event): string[] => [
    event.id, sought.message,
    ...('toolUseId' in event && typeof event.toolUseId === 'string' ? [event.toolUseId] : []),
    ...(event.kind === 'assistant.block.complete' ? [`${event.apiMessageId}:${event.blockIndex}`, ...(event.block.type === 'tool_use' ? [String(event.block.id)] : [])] : []),
  ]));
  const isOf = (id: string) => {
    const rest = kindless(id);
    return names.has(rest) || [...names].some((name) => rest.startsWith(`${name}:`));
  };
  const { folded } = fold(words);
  const lineOf = callLineOf({ entry, attention: useAttention.getState(), session: sessionOfStoreKey(storeKey), variant: 'session' });
  const found = expandedTurnRows(entry.state, turnId).flatMap((row) => {
    const parts = findPartsOf(row, lineOf).filter((part) => isOf(part.target) || row.kind === 'notice'); // a notice is named by the run it tells of
    const drawn = parts.some((part) => part.words === null) ? drawnWordsOf(row, null) : null;
    return parts.flatMap((part) => matchesIn(part.words ?? drawn?.get(part.scope) ?? '', folded).map(({ start }, nth) => ({ at: { row: row.id, scope: part.scope, nth, target: part.target, turnId }, start })));
  });
  // of a text too long to be here whole, the one nearest to where the host saw it
  const piece = named.map((event) => pieces?.get(event.id)).find((each) => each !== undefined);
  if (piece !== undefined) found.sort((a, b) => Math.abs(a.start - (sought.start - piece.from)) - Math.abs(b.start - (sought.start - piece.from)));
  return (piece === undefined && fromAfter ? found.at(-1) : found[0])?.at ?? null;
}
