// Whether a transcript holds a match the host found, and where it is drawn (RW10 P7). The host searches the words as they
// are written; what a row draws of them is Find's own reading, the same as its count's.
import type { SessionEvent } from '@shared/graph/events';
import type { EventId, MessageUuid } from '@shared/graph/ids';
import { pieceText, type HistoryPiece } from '@shared/graph/history-place';
import { useAttention } from '../../../stores/attention';
import type { TranscriptEntry } from '../../../stores/transcript';
import { isShort } from '../../model/cut';
import { findPartsOf, fold, matchesIn } from '../../model/find';
import { drawnBy, eventsOf, rowsHolding } from '../../model/said';
import { sessionOfStoreKey } from '../context';
import type { DrawnMatch } from '../find-beyond';
import { callLineOf, drawnWordsOf } from './words';

export interface Sought { message: MessageUuid; block?: number; start: number; end: number }
type Pieces = ReadonlyMap<EventId, HistoryPiece>;

/** Which part of its text is held; null: all of it. A message too large for any read says in its place where it was cut. */
function partOf(event: SessionEvent, pieces?: Pieces): { from: number; to: number } | null {
  const piece = pieces?.get(event.id);
  if (piece !== undefined || !isShort(event)) return piece ?? null;
  return { from: 0, to: Math.max(0, pieceText(event)?.lastIndexOf('\n\n… ') ?? 0) };
}

/** Whether the match's own words are loaded and on the branch drawn: its block of the message, and that stretch of its text. */
export function holds(entry: TranscriptEntry, { message, block, start, end }: Sought, pieces?: Pieces): boolean {
  const events = eventsOf(entry.state, message, block);
  const parts = events.map(({ event }) => partOf(event, pieces)).filter((part) => part !== null);
  return events.length > 0 && (parts.length === 0 || parts.some(({ from, to }) => from <= start && end <= to));
}

/** Where the match is drawn; of several in its message, the last when it was come upon from after. */
export function shownAt(storeKey: string, entry: TranscriptEntry, { message, block, start: at }: Sought, words: string, fromAfter: boolean, pieces?: Pieces): DrawnMatch | null {
  const events = eventsOf(entry.state, message, block);
  const isOf = drawnBy(events);
  const { folded } = fold(words);
  const lineOf = callLineOf({ entry, attention: useAttention.getState(), session: sessionOfStoreKey(storeKey), variant: 'session' });
  const found = rowsHolding(entry.state, entry.rows, events).flatMap((row) => {
    const cells = row.kind === 'group' ? row.cells : row.kind === 'cell' ? [row] : [];
    const parts = findPartsOf(row, lineOf).filter((part) => isOf(part.target, cells.find((cell) => cell.id === part.target)?.reads));
    const drawn = parts.some((part) => part.words === null) ? drawnWordsOf(row, null) : null;
    return parts.flatMap((part) => matchesIn(part.words ?? drawn?.get(part.scope) ?? '', folded).map(({ start }, nth) => ({ at: { row: row.id, scope: part.scope, nth, target: part.target, turnId: row.turnId }, start })));
  });
  // of a text too long to be here whole, the one nearest to where the host saw it
  const piece = events.map(({ event }) => pieces?.get(event.id)).find((each) => each !== undefined);
  if (piece !== undefined) found.sort((a, b) => Math.abs(a.start - (at - piece.from)) - Math.abs(b.start - (at - piece.from)));
  return (piece === undefined && fromAfter ? found.at(-1) : found[0])?.at ?? null;
}
