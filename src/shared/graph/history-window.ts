// The window of a transcript's history that one answer carries (docs/doperpowers/plans/2026-10-30-long-transcript-window.md):
// whole turns ending just before a cursor (or at the newest event), as many as fit a soft budget of event JSON, at
// least the newest one when it fits the hard cap, and cut at the hard cap when one turn alone passes it. A window never
// starts inside a rewind it carries: a `boundary.rewind` in it pulls its start back to the rewound turn, which the
// reducer needs on the same page to hide the abandoned branch (it hides nothing when the target is not loaded). The
// engine host cuts disk-backed `session.events` and `fs.agentEvents` answers with it; the renderer's tests cut pages
// with it too, so both sides agree on what a page is.
import * as z from 'zod';
import type { SessionEvent } from './events';
import type { EventId, MessageUuid } from './ids';

/**
 * What placement reads of an event (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, B-5), and nothing
 * else: every function here that places a cut reads an event through this type, so a new read is a compile error until
 * the transcript index holds its field. A `SessionEvent` is one (the log's events); so is an index's occurrence, whose
 * fields are filled at delivery with the same accessors.
 */
export interface PlacedEvent {
  readonly kind: SessionEvent['kind'];
  readonly id: EventId;
  readonly seq: number | null;
  readonly at: string;
  readonly agentId: string | null;
  readonly parentToolUseId: string | null;
  readonly taskId?: string | null;
  readonly toolUseId?: string | null;
  readonly toolName?: string | null;
  readonly messageUuid?: MessageUuid | null;
  readonly userMessageUuid?: MessageUuid | null;
  readonly targetMessageUuid?: MessageUuid | null;
  readonly retractedMessageUuids?: readonly MessageUuid[];
  readonly supersedes?: readonly MessageUuid[];
}

/** The events a cut is placed over, by position: an array of events, or a transcript index's occurrences. */
export interface PlacementList<E extends PlacedEvent = PlacedEvent> {
  readonly length: number;
  at(index: number): E | undefined;
}

// Soft: the last 50 turns of the largest transcripts measured (600 MB of JSONL) come to about 2 MB of event JSON, so one
// window shows a long session's recent work at once; older pages are as big.
export const HISTORY_WINDOW_BYTES = 2 * 1024 * 1024;
// Hard: a quarter of the host socket's 64 MiB line cap (LINE_CAP, socket-protocol.ts), so one answer stays a line every
// reader takes even when non-ASCII text makes its UTF-8 up to three times its JSON's length; a turn bigger than this
// (an image-heavy one) is cut, not sent whole.
export const HISTORY_WINDOW_MAX_BYTES = 16 * 1024 * 1024;

export interface WindowBudget {
  soft: number;
  hard: number;
}

export const HISTORY_WINDOW_BUDGET: WindowBudget = { soft: HISTORY_WINDOW_BYTES, hard: HISTORY_WINDOW_MAX_BYTES };

// The message of the `fs.followState` `stopped` a follow reports when the engine host released it, its session having
// left every client's interest (FOLLOW_RELEASE_MS, src/engine-host/fs/service.ts). A source still attached then reads
// the history from the host again at the next sign of new history, which a released follow no longer sends; any other
// stop (a resume handing the session to its live stream, an unbind) carries no message.
export const FOLLOW_RELEASED = 'released: the session left every client\'s interest';

// The message of the `stopped` a follow reports when the engine host stopped it to read it again (its transcript index
// failed, IX-18, or its first window could not be sent, IX-35 (b)): unlike a release, the host follows again, so a source
// still attached reads its history again at once (the panel's gap-sweep#2: a child's next append may come with no sign
// on its session's record to wait for).
export const FOLLOW_RECOVERED = 'recovered: the follow is read again';

// Where a page stands to a message a jump looks for (`seek` on a `before` read; the long-transcript window's jumps into
// history): the message is on this page; on an earlier one, with `behind` events between it and this page's first; at or
// after the cursor (`newer`: in what the reader already holds, or arriving); or in none of the history (`absent`: a
// rewritten transcript, another session's message). `behind` is 0 unless `earlier`.
export const HistorySoughtSchema = z.strictObject({ at: z.enum(['page', 'earlier', 'newer', 'absent']), behind: z.number().int().nonnegative() });
export type HistorySought = z.infer<typeof HistorySoughtSchema>;

// Whether an event belongs to the message `target`: one of its blocks, or the turn its prompt started.
export const ofMessage = (event: PlacedEvent, target: MessageUuid): boolean =>
  (event.kind === 'turn.started' && event.userMessageUuid === target) || (event.kind !== 'turn.started' && event.messageUuid === target);

// Where the page `[start, end)` of `events` stands to the message `target` (its first event: the whole message lies at
// or after it).
export function soughtIn(events: readonly SessionEvent[], target: MessageUuid, start: number, end: number): HistorySought {
  return soughtAt(events.findIndex((event) => ofMessage(event, target)), start, end);
}

// The same, given the message's first position (`at`, -1 when no event is of it).
export function soughtAt(at: number, start: number, end: number): HistorySought {
  if (at === -1) return { at: 'absent', behind: 0 };
  if (at >= end) return { at: 'newer', behind: 0 };
  return at >= start ? { at: 'page', behind: 0 } : { at: 'earlier', behind: start - at };
}

// One event's share of a window: its JSON's length.
export const eventBytes = (event: SessionEvent): number => JSON.stringify(event).length;

// P5 O7 M4 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, acceptance 12): a bounded read (`session.events`'
// `maxBytes`) counts what a channel counts, the UTF-8 bytes of the answer's JSON, so a window cut by it fits a message
// whatever its text. `utf8Length` measures a string without encoding it (JSON.stringify escapes a lone surrogate, so the
// surrogates it meets are pairs); an event's share is its JSON's bytes and the comma after it in the answer's array.
export function utf8Length(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      bytes += 4;
      i += 1;
    } else bytes += 3;
  }
  return bytes;
}
export const eventUtf8Bytes = (event: SessionEvent): number => utf8Length(JSON.stringify(event)) + 1;

// A window's budget under a bounded read's `bound` (the bytes its events may take): the soft and the hard budget both
// within it, so a turn past it is cut at it, never kept whole.
export function boundedBudget(budget: WindowBudget, bound: number): WindowBudget {
  return { soft: Math.min(budget.soft, bound), hard: Math.min(budget.hard, bound) };
}

/**
 * The first index of the window that ends just before `end` (exclusive): `events.slice(start, end)` is the page, and
 * `start > 0` says older history remains (its cursor is `events[start].id`). `sizeOf(i)` is event `i`'s bytes.
 */
export function historyWindowStart(events: PlacementList, end: number, sizeOf: (index: number) => number, budget: WindowBudget = HISTORY_WINDOW_BUDGET): number {
  let bytes = 0;
  let lowest = end; // the lowest index within the hard cap so far
  let start = -1; // the window's start at a turn's start, once one is found
  let whole = true; // the walk reached the first event within the cap
  for (let i = end - 1; i >= 0; i--) {
    const next = bytes + sizeOf(i);
    if (next > budget.hard) {
      whole = false;
      break;
    }
    if (events.at(i)!.kind === 'turn.started') {
      if (start !== -1 && next > budget.soft) {
        whole = false;
        break;
      }
      start = i;
    }
    bytes = next;
    lowest = i;
  }
  // The walk reached the first event: what lies before the window's first turn is the session's prelude (its start),
  // taken with it. No turn starts within the hard cap: the window is cut at the cap.
  if (whole || start === -1) start = lowest;
  // One event bigger than the hard cap still goes, alone: a page always moves the cursor back.
  if (start === end && end > 0) return end - 1;
  return pullBackToRewinds(events, start, end, bytes - sizeBetween(lowest, start, sizeOf), sizeOf, budget);
}

const sizeBetween = (from: number, to: number, sizeOf: (index: number) => number): number => {
  let bytes = 0;
  for (let i = from; i < to; i++) bytes += sizeOf(i);
  return bytes;
};

// The start moved back over every rewound turn a `boundary.rewind` in the window names, while the window stays within
// the hard cap; a target beyond it stays out (the reducer then shows that rewind as a plain boundary until the page
// that holds its target is loaded, when the rebuild applies them in order).
function pullBackToRewinds(events: PlacementList, start: number, end: number, bytes: number, sizeOf: (index: number) => number, budget: WindowBudget): number {
  for (let moved = true; moved; ) {
    moved = false;
    for (let i = start; i < end; i++) {
      const event = events.at(i)!;
      if (event.kind !== 'boundary.rewind' || event.targetMessageUuid == null) continue;
      const found = turnOf(events, event.targetMessageUuid, start, budget.hard - bytes, sizeOf);
      if (found === null) continue;
      start = found.start;
      bytes += found.bytes;
      moved = true;
      break;
    }
  }
  return start;
}

// The start of the turn holding the message `target`, searched before `before` within `room` bytes; null when it is not
// there (or is at or after `before`).
function turnOf(events: PlacementList, target: MessageUuid, before: number, room: number, sizeOf: (index: number) => number): { start: number; bytes: number } | null {
  let bytes = 0;
  let found = -1;
  for (let i = before - 1; i >= 0; i--) {
    bytes += sizeOf(i);
    if (bytes > room) return null;
    const event = events.at(i)!;
    if (found === -1 && ofMessage(event, target)) found = i;
    if (found !== -1 && event.kind === 'turn.started') return { start: i, bytes };
  }
  return found === -1 ? null : { start: 0, bytes };
}

// The cron calls a whole-history read would count that a newest window leaves out (`cronHistory` on a disk-backed
// newest-window answer; the Scheduled section, docs/doperpowers/plans/2026-10-30-long-transcript-window.md): every
// `CronCreate` and `CronDelete` of the session's own lane before the window, as C6's activity reads them
// (transcript/model/orchestration.ts): top-level calls, in a turn no rewind anywhere in the history abandoned, whose
// message no retraction or supersession dropped. Each with its result (wherever it sits) and, before the first call of
// its turn, the turn's `turn.started`, so the renderer folds them under their turns and before the window's own. Newest
// first within `bytes` of event JSON: a session with more cron traffic than that loses its oldest calls until their page
// is loaded.
export const CRON_HISTORY_TOOLS: ReadonlySet<string> = new Set(['CronCreate', 'CronDelete']);
export const CRON_HISTORY_BYTES = 256 * 1024;

export function cronHistoryOf(events: readonly SessionEvent[], start: number, bytes = CRON_HISTORY_BYTES): SessionEvent[] {
  return cronHistoryAt(events, start, (i) => eventBytes(events[i]!), bytes).map((i) => events[i]!);
}

// The same, as positions of `events`, each sized by `sizeOf` (an event's JSON length).
export function cronHistoryAt(events: PlacementList, start: number, sizeOf: (index: number) => number, bytes = CRON_HISTORY_BYTES): number[] {
  if (start <= 0) return [];
  const topLevel = (event: PlacedEvent) => event.agentId === null && event.parentToolUseId === null;
  const turnAt: number[] = []; // each event's turn: the index of its turn's `turn.started` (-1 before the first)
  const turnOfMessage = new Map<MessageUuid, number>(); // a message's turn, as the reducer indexes messages
  const turnByKey = new Map<string, number>(); // a turn's first `turn.started` by the reducer's key, which a later start reuses
  const order: number[] = []; // the visible turns in order
  const hidden = new Set<number>();
  const dropped = new Set<string>();
  const results = new Map<string, number>();
  let turn = -1;
  for (let i = 0; i < events.length; i++) {
    const event = events.at(i)!;
    if (event.kind === 'turn.started' && topLevel(event)) {
      const userMessageUuid = event.userMessageUuid ?? null;
      const key = userMessageUuid ?? `e${event.id}`;
      const known = turnByKey.get(key);
      if (known === undefined) {
        turnByKey.set(key, i);
        order.push(i);
        if (userMessageUuid !== null) turnOfMessage.set(userMessageUuid, i);
      }
      turn = known ?? i;
    }
    turnAt.push(turn);
    if (event.kind !== 'turn.started' && event.messageUuid != null && turn >= 0 && !turnOfMessage.has(event.messageUuid)) turnOfMessage.set(event.messageUuid, turn);
    if (event.kind === 'boundary.retraction') for (const uuid of event.retractedMessageUuids ?? []) dropped.add(uuid);
    else if (event.kind === 'assistant.block.complete') for (const uuid of event.supersedes ?? []) dropped.add(uuid);
    else if (event.kind === 'tool.result' && topLevel(event) && event.toolUseId != null) results.set(event.toolUseId, i);
    else if (event.kind === 'boundary.rewind' && event.targetMessageUuid != null) {
      // every turn from the target's onward leaves the visible order (reduce.ts `rewind`)
      const target = turnOfMessage.get(event.targetMessageUuid) ?? turnByKey.get(event.targetMessageUuid);
      const at = target === undefined ? -1 : order.indexOf(target);
      if (at >= 0) for (const index of order.splice(at)) hidden.add(index);
    }
  }
  // The calls, newest first within the budget, then put back in order with their turns' starts.
  const calls: number[] = [];
  let used = 0;
  for (let i = start - 1; i >= 0; i--) {
    const event = events.at(i)!;
    if (event.kind !== 'tool.use' || !topLevel(event) || event.toolName == null || !CRON_HISTORY_TOOLS.has(event.toolName)) continue;
    if (turnAt[i]! < 0 || hidden.has(turnAt[i]!) || (event.messageUuid != null && dropped.has(event.messageUuid))) continue;
    const result = event.toolUseId == null ? undefined : results.get(event.toolUseId);
    const size = sizeOf(i) + (result !== undefined ? sizeOf(result) : 0) + sizeOf(turnAt[i]!);
    if (used + size > bytes) break;
    used += size;
    calls.push(i);
  }
  const out: number[] = [];
  let lastTurn = -1;
  for (const i of calls.reverse()) {
    const event = events.at(i)!;
    if (turnAt[i] !== lastTurn) out.push((lastTurn = turnAt[i]!));
    out.push(i);
    const result = event.toolUseId == null ? undefined : results.get(event.toolUseId);
    if (result !== undefined) out.push(result);
  }
  return out;
}
