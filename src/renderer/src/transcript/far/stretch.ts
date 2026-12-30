// The consecutive history a far window holds (RW10 X9; docs/doperpowers/specs/2026-12-30-rw10-g4-long-conversations-design.md,
// P3), grown at either edge by the answers of `history.window`. An answer is taken only where it was asked for: at the
// edge the stretch still ends with, of the conversation and the branch it holds. So one that comes twice, or late, adds
// nothing, and nothing is ever put beside what it doesn't follow.
import type { SessionEvent } from '@shared/graph/events';
import { pieceText, withPieceText, type HistoryEdge, type HistoryPiece, type HistoryStretch } from '@shared/graph/history-place';
import type { EventId, MessageUuid, SessionId } from '@shared/graph/ids';

export interface Stretch {
  conversation: SessionId;
  branch: string;
  events: readonly SessionEvent[];
  /** The events whose text is held in part, and which part. */
  pieces: ReadonlyMap<EventId, HistoryPiece>;
  omitted: ReadonlyMap<EventId, number>;
  pictures: ReadonlyMap<EventId, number>;
  digests: ReadonlyMap<EventId, string>;
  before: HistoryEdge | null;
  after: HistoryEdge | null;
  end: boolean;
  session: HistoryStretch['session'];
}
export type Side = 'before' | 'after';
/**
 * What an answer did to the stretch. `text`: a message held in part grew, so the events are to be read anew; else the
 * answer's own are `added` at that side. `late`: it is of an edge that has moved on. `other`: of another reading of the
 * conversation, from which nothing may be joined.
 */
export type Joined = { is: 'joined'; stretch: Stretch; added: readonly SessionEvent[]; text: boolean } | { is: 'late' } | { is: 'other' };

/** Two parts of one text as one, where they meet or overlap; else the one held. */
function pieced(held: { event: SessionEvent; piece: HistoryPiece }, given: { event: SessionEvent; piece: HistoryPiece }): { event: SessionEvent; piece: HistoryPiece } {
  const [first, second] = held.piece.from <= given.piece.from ? [held, given] : [given, held];
  const [a, b] = [first.piece, second.piece];
  if (b.from > a.to || b.of !== a.of || b.to <= a.to) return b.to <= a.to && b.of === a.of ? first : held;
  const text = (pieceText(first.event) ?? '') + (pieceText(second.event) ?? '').slice(a.to - b.from);
  return { event: withPieceText(held.event, text), piece: { ...a, to: b.to } };
}

const isWhole = (piece: HistoryPiece) => piece.from === 0 && piece.to === piece.of;
const once = (events: readonly SessionEvent[]): SessionEvent[] => {
  const seen = new Set<EventId>();
  return events.filter((event) => !seen.has(event.id) && seen.add(event.id) !== undefined);
};

export function stretchOf(answer: HistoryStretch): Stretch {
  const { conversation, branch, before, after, end, session } = answer;
  return {
    conversation, branch, before, after, end, session,
    events: once(answer.events),
    pieces: new Map((answer.pieces ?? []).filter((piece) => !isWhole(piece)).map((piece) => [piece.event, piece])),
    digests: new Map((answer.omitted ?? []).flatMap(({ event, digest }) => digest === undefined ? [] : [[event, digest] as const])),
    pictures: new Map((answer.omitted ?? []).flatMap(({ event, picture }) => picture === undefined ? [] : [[event, picture] as const])),
    omitted: new Map((answer.omitted ?? []).map(({ event, bytes }) => [event, bytes])),
  };
}

export function join(held: Stretch, side: Side, asked: HistoryEdge, answer: HistoryStretch): Joined {
  if (answer.conversation !== held.conversation || answer.branch !== held.branch) return { is: 'other' };
  if (held[side] !== asked) return { is: 'late' };
  const given = stretchOf(answer);
  const has = new Map(held.events.map((event) => [event.id, event]));
  const pieces = new Map(held.pieces);
  const changed = new Map<EventId, SessionEvent>();
  for (const event of given.events) {
    const piece = held.pieces.get(event.id);
    if (piece === undefined) continue; // new, or held whole already
    const other = given.pieces.get(event.id);
    const now = other === undefined ? { event, piece: { ...piece, from: 0, to: piece.of } } : pieced({ event: has.get(event.id)!, piece }, { event, piece: other });
    if (now.event === has.get(event.id)) continue;
    changed.set(event.id, now.event);
    if (isWhole(now.piece)) pieces.delete(event.id);
    else pieces.set(event.id, now.piece);
  }
  const added = given.events.filter((event) => !has.has(event.id));
  for (const event of added) if (given.pieces.has(event.id)) pieces.set(event.id, given.pieces.get(event.id)!);
  const own = changed.size === 0 ? held.events : held.events.map((event) => changed.get(event.id) ?? event);
  const events = added.length === 0 ? own : side === 'before' ? [...added, ...own] : [...own, ...added];
  return {
    is: 'joined', added, text: changed.size > 0,
    stretch: {
      ...held, events, pieces, session: given.session,
      digests: given.digests.size === 0 ? held.digests : new Map([...given.digests, ...held.digests]),
      pictures: given.pictures.size === 0 ? held.pictures : new Map([...held.pictures, ...given.pictures]),
      omitted: given.omitted.size === 0 ? held.omitted : new Map([...held.omitted, ...[...given.omitted].filter(([id]) => !has.has(id))]),
      // nothing past it yet: the edge stays good for what is written next
      ...(side === 'before' ? { before: given.before } : { after: given.after ?? held.after, end: given.end || given.after === null }),
    },
  };
}

/** What an answer around the stretch's last message says is written past it, for a stretch whose end has no edge. */
export function joinPast(held: Stretch, answer: HistoryStretch): Joined {
  if (answer.conversation !== held.conversation || answer.branch !== held.branch) return { is: 'other' };
  const last = held.events.at(-1);
  const at = last === undefined ? -1 : answer.events.findIndex((event) => event.id === last.id);
  if (at < 0) return { is: 'late' };
  const edge = '' as HistoryEdge;
  return join({ ...held, after: edge }, 'after', edge, { ...answer, events: answer.events.slice(at) });
}

/** The message an event is of. */
export const messageOf = (event: SessionEvent): MessageUuid | null => ('messageUuid' in event ? event.messageUuid : null);
