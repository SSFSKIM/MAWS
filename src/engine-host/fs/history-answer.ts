// What a read of a followed transcript's history answers, placed over any list of events by position: the log a follow
// keeps (follow.ts), or the transcript index's occurrences (docs/doperpowers/specs/2026-12-12-transcript-index-design.md,
// Design §4). An answer is placed first, reading only placement fields (B-5) and sizes, and realised after: its events
// are then taken from wherever the list's events are (sliced from the log, or materialised from forms and rows). One
// placement serves both, so what an index answers is cut exactly as the log's answer is; what can differ is only what
// each holds (fields, sizes, events), which the shadow check compares (Design §9).
import type { OmittedItem } from '@shared/ipc/schema/session';
import type { SessionEvent } from '@shared/graph/events';
import { boundedBudget, CRON_HISTORY_BYTES, cronHistoryAt, eventBytes, eventUtf8Bytes, historyWindowStart, soughtAt, utf8Length, type HistorySought, type PlacedEvent, type PlacementList, type WindowBudget } from '@shared/graph/history-window';
import type { AgentId, EventId, MessageUuid, SessionId } from '@shared/graph/ids';
import { HostCommandError } from '@shared/host/runtime';

// What a read asks of the log: the page before `before` (an event id an earlier page started at), the first `limit`
// events, or the slice that concerns one agent; none of them, the newest window. `seek` names a message a jump looks for:
// the page then says where it stands to it (`sought`), so a jump walks back only to a message that is there.
// P5 O7 M4 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, acceptance 12): `maxBytes` bounds the answer's
// UTF-8 JSON (as `session.events` answers it, `lastSeq` included) for a reader behind a bounded channel: the window, or
// the first `limit` events, ends where the next event would pass it, and an event alone past it is left out (`omitted`)
// with `earlier` past it. An agent's slice keeps its own cap: it has no cursor to reach what a bound would leave out.
export interface HistoryRequest {
  results?: true; // X10: only a reader which knows these references receives them
  before?: EventId | null;
  limit?: number | null;
  agentId?: AgentId | null;
  seek?: MessageUuid | null;
  maxBytes?: number | null;
  // 2026-11-24, tail-first: a newest window read from the transcript's end will do while the read from its start runs
  // (the service's `eventsSnapshot`); its answer says so (`provisional`)
  provisional?: boolean | null;
}

export interface HistoryPage {
  events: SessionEvent[];
  complete: boolean; // the follow has read its transcript through (its backfill is done)
  earlier?: EventId; // older history remains: the cursor that asks for the page before this one
  sought?: HistorySought; // where the page stands to the message `seek` named
  cronHistory?: SessionEvent[]; // the newest window's: the cron calls before it a whole-history read counts (cronHistoryOf)
  omitted?: { events: number; bytes: number; seq: number | null; items?: OmittedItem[] }; // a bounded page's event alone past its budget, left out
  // 2026-11-24, tail-first: the newest window as a read of the transcript's end mapped it, while the read from its start
  // runs; that read's window replaces it once the follow reports `following` (complete is false, cronHistory absent)
  provisional?: true;
}

// A cursor the log does not hold: the follow was started again since the page that named it (a rebind, a release).
export const UNKNOWN_CURSOR = 'unknown history cursor';

// UX wave, ticket 777: a live launch's seam cursor (`placeSeam`) names the log's last event before the seam, so it holds
// in this log alone (a follow of another transcript, after a rebind, refuses it as unknown). Event ids derive from
// transcript uuids and never take this form.
export const SEAM = 'history-seam:';
// perf-under-load M12's review: what `historySeam` answers while the transcript is still being read, so the seam is not
// known yet. The engine host turns it into a cursor of its own (ipc.ts, `history-seam-reading:<n>`) tied to the launch
// and transcript that issued it. Not prefixed `history-seam:`, so no seam lookup ever reads it.
export const SEAM_READING = 'history-seam-reading' as EventId;

// What a bounded answer's envelope (its cursor, flags and `lastSeq`) is first allowed before it is measured exactly.
const ENVELOPE_RESERVE = 512;

// The message uuid an event belongs to (`ofMessage`'s two fields), or null.
export const messageOf = (event: PlacedEvent): MessageUuid | null => (event.kind === 'turn.started' ? (event.userMessageUuid ?? null) : (event.messageUuid ?? null));

/** The message of the session's own an event belongs to, to place a page's seam by; a waiting prompt's too. */
export const messageHeld = (event: SessionEvent): MessageUuid | null => (event.agentId !== null ? null : event.kind === 'command.lifecycle' ? event.commandUuid : messageOf(event));

/** The events an answer is placed over, as of the moment its request was taken. */
export interface HistoryView {
  readonly events: PlacementList;
  position(id: EventId): number | undefined; // a cursor's place: its id's last position, as the log's map answers
  firstMessage(uuid: MessageUuid): number; // the first position whose event is of the message (ofMessage), or -1
  firstOfAny(uuids: ReadonlySet<MessageUuid>): number; // the first position whose message (messageOf) is one of them, or -1
  sizeOf(index: number): number; // eventBytes of the event at a position
  utf8SizeOf(index: number): number; // eventUtf8Bytes of the event at a position
  // The two whole-history reads, when the list keeps lookups that answer them without walking it (the transcript index,
  // history-lookups.ts): each answers what cronHistoryAt and agentSliceAt answer over `events`
  cronHistory?(start: number, sizeOf: (index: number) => number, bytes?: number): number[];
  agentSlice?(agentId: AgentId, hard: number | null, sizeOf: (index: number) => number): number[];
}

// The newest window's cron history and an agent's slice over a view: from its lookups when it keeps them, else walked
const cronsOf = (view: HistoryView, start: number, bytes?: number): number[] => (view.cronHistory ? view.cronHistory(start, (i) => view.sizeOf(i), bytes) : cronHistoryAt(view.events, start, (i) => view.sizeOf(i), bytes));
const sliceOf = (view: HistoryView, agentId: AgentId, hard: number): number[] => (view.agentSlice ? view.agentSlice(agentId, hard, (i) => view.sizeOf(i)) : agentSliceAt(view.events, agentId, hard, (i) => view.sizeOf(i)));

/** An answer placed and not yet realised: its envelope, the positions of its events and cron history, and its seam exit. */
export interface PlacedAnswer {
  complete: boolean;
  earlier?: EventId;
  sought?: HistorySought;
  omitted?: HistoryPage['omitted'];
  shown: number[]; // the positions of its events, in order
  exit: SessionEvent | null; // the seam's closing exit, after them (`seamExit`)
  crons: number[]; // the positions of its cron history, in order
}

// The answer of a follow that has not read its transcript through: no history yet, an empty page, never a partial one
// (the oldest records, which a later window would land after), and a page asked before a cursor names the same cursor.
export const notThrough = (before: EventId | null): HistoryPage => ({ events: [], complete: false, ...(before !== null && { earlier: before }) });

const range = (from: number, to: number): number[] => Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i);

/**
 * Places an answer to `request` over `view` (the follow has read its transcript through). A cursor the view does not
 * hold throws UNKNOWN_CURSOR.
 */
export function placeAnswer(view: HistoryView, request: HistoryRequest, context: { budget: WindowBudget; sessionId: SessionId; complete: boolean }, at?: number): PlacedAnswer {
  const { budget, complete } = context;
  const before = request.before ?? null;
  const maxBytes = request.maxBytes ?? null;
  if (request.agentId) return { complete, shown: sliceOf(view, request.agentId, budget.hard), exit: null, crons: [] };
  if (before === null && request.limit != null) return { complete, shown: range(0, firstEventsEnd(view, request.limit, maxBytes === null ? null : maxBytes - ENVELOPE_RESERVE, budget.hard)), exit: null, crons: [] };
  const seam = before !== null && at === undefined && before.startsWith(SEAM);
  // `at`, a walk past lost windows' own end (`pastLost`): a position, not the cursor's lookup, which may name another
  const end = at !== undefined ? at : before === null ? view.events.length : seam ? seamEnd(view, before) : view.position(before);
  if (end === undefined) throw new HostCommandError({ code: 'invalid_input', message: `${UNKNOWN_CURSOR}: ${before}` });
  const exit = seam ? seamExit(view, end, context.sessionId) : null;
  if (maxBytes !== null) {
    const placed = boundedPage(view, before, end, request.seek ?? null, complete, exit === null ? maxBytes : maxBytes - eventUtf8Bytes(exit), budget, request.results ? context.sessionId : null);
    if (exit === null) return placed;
    // the seam's last row alone past the budget, left out: the page stays empty, so a reader reads on past it, and its
    // cursor is the seam's again, now before that row, whose page then ends with the exit
    if (placed.shown.length === 0 && placed.earlier !== undefined) return { ...placed, earlier: `${SEAM}${view.events.at(view.position(placed.earlier)! - 1)!.id}` as EventId };
    return { ...placed, exit };
  }
  const start = historyWindowStart(view.events, end, (i) => view.sizeOf(i), budget);
  const sought = request.seek ? soughtAt(view.firstMessage(request.seek), start, end) : null;
  // The newest window carries what its older history holds of the session's crons, which the Scheduled section lists
  // whatever is loaded; a page before a cursor needs none (the window it extends carried them).
  const crons = before === null ? cronsOf(view, start) : [];
  return { complete, ...(start > 0 && { earlier: view.events.at(start)!.id }), ...(sought && { sought }), shown: range(start, end), exit, crons };
}

/**
 * The rule for an index's lost occurrences (the transcript index's spec, B-9), for a page before a cursor: a window whose
 * every event a reload lost, with older history before it, would be a complete page holding nothing and naming a cursor,
 * which a reader takes for a page still being read. Its answer is the window before it instead, placed as a page that
 * ends at its first position (exclusive, whole turns, within the budgets, with its own `earlier`), and so on back to a
 * window that keeps an event or ends the history. The walk goes by position, strictly back, so it ends: `earlier`'s own
 * lookup could name a later position, the log holding an id twice (S-16). The request and end for that window, to place
 * with `placeAnswer`'s `at`, or null when `placed` stands. The index and the oracle cut under the rule both walk it, so
 * their answers compare as before.
 */
export function pastLost(request: HistoryRequest, placed: PlacedAnswer, lostAt: (index: number) => boolean): { request: HistoryRequest; at: number } | null {
  if ((request.before ?? null) === null || request.agentId || placed.earlier === undefined || placed.exit !== null || placed.omitted !== undefined) return null;
  if (placed.shown.length === 0 || placed.crons.length > 0 || !placed.shown.every(lostAt)) return null;
  return { request: { ...request, before: placed.earlier }, at: placed.shown[0]! };
}

/**
 * The answer a walk past lost windows (`pastLost`) ends at. A jump whose message stood in a window passed over finds it
 * nowhere now: its page says so (`absent`) rather than where the message's lost events stand.
 */
export function pastLostAnswer(placed: PlacedAnswer, passedSought: boolean): PlacedAnswer {
  return passedSought && placed.sought !== undefined ? { ...placed, sought: { at: 'absent', behind: 0 } } : placed;
}

/**
 * The page a placed answer comes to, given its events (`placed.shown`'s, less those an index lost) and its cron
 * history's: the envelope's keys in one order, so two answers that hold the same compare as the same JSON text.
 */
export function pageOf(placed: PlacedAnswer, events: SessionEvent[], crons: SessionEvent[]): HistoryPage {
  if (placed.exit !== null) events.push(placed.exit);
  return {
    events,
    complete: placed.complete,
    ...(placed.earlier !== undefined && { earlier: placed.earlier }),
    ...(placed.sought !== undefined && { sought: placed.sought }),
    ...(placed.omitted !== undefined && { omitted: placed.omitted }),
    ...(crons.length > 0 && { cronHistory: crons }),
  };
}

// UX wave, ticket 777: where a live launch's history meets this transcript's. The seam is the first event of the
// earliest message of `journal` (the launch's message uuids) the view holds, else its end (a launch that has written
// none of its messages yet). The cursor whose page ends just before the seam, so the pages before it are the
// transcript's history from before the launch and none of what the launch's stream carries; null when no message is
// before the seam. The page before it ends with the earlier process's exit (`seamExit`).
export function placeSeam(view: HistoryView, journal: readonly MessageUuid[]): EventId | null {
  const found = view.firstOfAny(new Set(journal));
  const seam = found === -1 ? view.events.length : found;
  // the session's start, which the log opens with, is no history of its own
  let message = false;
  for (let i = 0; i < seam && !message; i++) message = messageOf(view.events.at(i)!) !== null;
  if (!message) return null;
  return `${SEAM}${view.events.at(seam - 1)!.id}` as EventId;
}

// Where a seam cursor's page ends: just after the event it names, when the view holds it.
function seamEnd(view: HistoryView, cursor: EventId): number | undefined {
  const at = view.position(cursor.slice(SEAM.length) as EventId);
  return at === undefined ? undefined : at + 1;
}

// The process that wrote the history before the seam ended before the launch: a page ending at the seam closes what
// it left open as a holder-less read does (the chain follower's `process.exited { reason: unknown }`), which a quiet
// follow, the launch its live holder, never states. None after an exit the log already holds.
function seamExit(view: HistoryView, end: number, sessionId: SessionId): SessionEvent | null {
  const last = view.events.at(end - 1)!;
  if (last.kind === 'process.exited') return null;
  return { id: `${last.id}:seam-exit` as EventId, sessionId, at: last.at, seq: null, agentId: null, parentToolUseId: null, kind: 'process.exited', code: null, signal: null, reason: 'unknown', lostAttentionCount: 0, budget: null };
}

// The bytes of a page's answer, `lastSeq` included, given its envelope and how many events it holds (their bytes,
// `eventUtf8Bytes` each, are added by the caller).
const answerBytes = (placed: PlacedAnswer, events: number): number =>
  utf8Length(JSON.stringify({ events: [], complete: placed.complete, ...(placed.earlier !== undefined && { earlier: placed.earlier }), ...(placed.sought !== undefined && { sought: placed.sought }), ...(placed.omitted !== undefined && { omitted: placed.omitted }), lastSeq: 0 })) + Math.max(0, events - 1);

// P5 O7 M4: the window ending before `end` whose answer stays within `maxBytes`: whole turns while they fit, a turn
// alone past it cut at it, an event alone past it left out (`omitted`, the cursor past it). The envelope is allowed
// ENVELOPE_RESERVE first and then measured: a page still over (a cursor of an unusual length) gives up its oldest
// events until it fits. The newest window's cron calls go in what room is left, if they fit whole.
function boundedPage(view: HistoryView, before: EventId | null, end: number, seek: MessageUuid | null, complete: boolean, maxBytes: number, budget: WindowBudget, conversation: SessionId | null): PlacedAnswer {
  const bound = maxBytes - ENVELOPE_RESERVE;
  const utf8 = (i: number) => view.utf8SizeOf(i);
  let start = historyWindowStart(view.events, end, utf8, boundedBudget(budget, bound));
  const pageFrom = (from: number, omitted: PlacedAnswer['omitted'] | null): PlacedAnswer => {
    const shown = omitted === null ? from : end;
    const sought = seek !== null ? soughtAt(view.firstMessage(seek), from, end) : null;
    return { complete, ...(from > 0 && { earlier: view.events.at(from)!.id }), ...(sought && { sought }), ...(omitted !== null && { omitted }), shown: range(shown, end), exit: null, crons: [] };
  };
  const left = end - start === 1 && utf8(start) > bound;
  const omitted = left ? { events: 1, bytes: utf8(start) - 1, seq: view.events.at(start)!.seq } : null;
  let eventBytes = 0;
  if (!left) for (let i = start; i < end; i++) eventBytes += utf8(i);
  let page = pageFrom(start, omitted);
  if (omitted && conversation) {
    const { id: event, kind, at, agentId } = view.events.at(start)!;
    if (agentId === null && (kind === 'user.message' || kind === 'assistant.block.complete' || kind === 'tool.use' || kind === 'tool.result' || kind === 'subagent.started')) {
      const named = pageFrom(start, { ...omitted, items: [{ conversation, event, kind, at }] });
      if (answerBytes(named, 0) <= maxBytes) page = named;
    }
  }
  while (answerBytes(page, page.shown.length) + eventBytes > maxBytes && page.shown.length > 0) {
    eventBytes -= utf8(start);
    start += 1;
    page = pageFrom(start, null);
  }
  if (before !== null) return page;
  // The newest window's crons, in the room left, whole or not at all (their bytes are JSON lengths: a third of the room
  // is sure to fit, whatever the text)
  const room = maxBytes - answerBytes(page, page.shown.length) - eventBytes - utf8Length(',"cronHistory":[]');
  for (const share of [Math.min(CRON_HISTORY_BYTES, room), Math.floor(room / 3)]) {
    if (share <= 0) break;
    const crons = cronsOf(view, start, share);
    if (crons.length === 0) break;
    if (crons.reduce((bytes, i) => bytes + utf8(i), 0) - 1 <= room) return { ...page, crons };
  }
  return page;
}

// The end of the first `limit` events, as a live stream's first page is, within the hard cap, and within `bound` (UTF-8,
// P5 O7 M4) for a bounded read.
function firstEventsEnd(view: HistoryView, limit: number, bound: number | null, hard: number): number {
  let bytes = 0;
  let utf8 = 0;
  let end = 0;
  while (end < view.events.length && end < limit) {
    bytes += view.sizeOf(end);
    if (bytes > hard) break;
    if (bound !== null && (utf8 += view.utf8SizeOf(end)) > bound) break;
    end += 1;
  }
  return end;
}

/**
 * The events of one agent and its parent's reports on it (its start, finish and notifications, by task id) with the
 * parent's own exits, by position: what a child's view reads of its parent, whatever the parent's history holds besides.
 * The reports and the exits are the child's lifecycle, from which its view decides whether it runs, so they are never
 * cut: a cap that dropped the start would make a running child read as disk-backed. Only the agent's own other events
 * are capped, the newest within `hard` (null: none, for a live stream's page, which its ring and journal already bound).
 */
export function agentSliceAt(events: PlacementList, agentId: AgentId, hard: number | null, sizeOf: (index: number) => number): number[] {
  const slice: number[] = [];
  let bytes = 0;
  let full = false;
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events.at(i)!;
    const lifecycle = event.taskId === agentId || (event.kind === 'process.exited' && event.agentId === null);
    if (!lifecycle) {
      if (full || event.agentId !== agentId) continue;
      bytes += sizeOf(i);
      full = hard !== null && bytes > hard;
      if (full) continue;
    }
    slice.push(i);
  }
  return slice.reverse();
}

// The same over an array of events, as events (a live stream's page, ipc.ts).
export function agentSliceOf(events: readonly SessionEvent[], agentId: AgentId, hard: number | null): SessionEvent[] {
  return agentSliceAt(events, agentId, hard, (i) => eventBytes(events[i]!)).map((i) => events[i]!);
}
