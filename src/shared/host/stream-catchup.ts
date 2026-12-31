// A session's stream from a cursor (P5 O3-D M4; docs/doperpowers/plans/2026-10-29-p5-o3-d-cutover.md, Interfaces §C;
// lifted from O10 M8's lane B plane, src/endpoint/plane-b.ts, which owns its rules' history): one module for every reader
// of the engine host's session events that keeps its own cursor, the endpoint's lane B subscriptions (plane-b.ts, each
// stream `from: 'start'`) and the clients of `mawsd`'s services front (src/mawsd/front-streams.ts, `from: 'now'`).
//
// The cursor is the engine host's, and names an event, not a row (RL3). Its epoch is the launch (`launchId`), its `seq`
// the journal row and its `idx` the event's index within the row (its id's last component,
// `<appSessionId>:<launchId>:<seq>:<i>`). One row yields several events under one `seq`, and live batches are cut by
// time, count and bytes rather than at rows, so a reader can drop between two events of one row; the stream therefore
// goes event by event, each at its own `(epoch, seq, idx)`, strictly rising.
//
// An opening is answered from the engine host's journal (`session.events`, which returns whole rows after `afterSeq`,
// from its ring or, for a range the ring dropped, its journal; when the journal can't be read back, from the ring alone,
// marked `historyUnavailable`, which may begin inside a row, since the ring drops events, not rows). A cursor on the
// current launch reads from its own row (`afterSeq: seq - 1`); it is a `replay` only when what comes back goes on from
// the cursor without a gap (its first event in the cursor's row, no later than the one after the cursor), else
// `missing`; one at the launch's start (`seq` 0: a snapshot and no event since) replays from the launch's first event
// when it is all there. A cursor on another launch, or none, is a `snapshot`, or `missing` when what the stream needs is
// gone (`historyUnavailable`); a later read, a page after a whole row or a re-open's read from the start, is `missing` on
// the same mark unless the reader was already told so.
//
// Where a `snapshot` or a `missing` stream goes on is the stream's `from`: `start`, from the launch's first event (lane B
// has no other copy of the transcript a remote viewer could start from); `now`, from the launch's last journaled row
// (the status's `lastEventSeq`, that row's events included, since its live batch may still be on its way), for a reader
// that reads the journal itself on demand (the app). A launch that begins while the stream runs (a relaunch, or a
// session not live at the opening) always goes on from its first event, whatever `from` says: the reader holds nothing
// of it. Every opening carries the session's replace-whole state, which changes outside the journal's sequence: `status,
// queue, pendingItems, catalog`, the status first, read under a hold of the session's live events, and a live
// replace-whole event that came while those reads were in flight is read once more after them, so an older read never
// overwrites a newer change; when it keeps changing through every re-read, the last value it published stands. Later
// replace-whole events go on as parts of their own.
//
// The events reach the reader through one rule: what the journal holds is read in pages while the reader's unsent
// backlog stays under the bound ("catching up"), and once a read reaches the end the live events take over, each after
// the last one sent. A page ends on a whole row, so the next goes on after its last row (`afterSeq`: that row), as the
// engine host pages its journal; only a stream standing inside a row (a live batch cut it) reads that row again, and
// checks it goes on without a gap. Live events that come while a read is in flight are held, up to the backlog, and kept
// only if the read reached the end; past the backlog they are dropped and read from the journal. So a reader that stops
// taking just stops taking live events, and reads them from the journal when it has room again: nothing lost, nothing
// twice.
//
// Live events come from the owner's feed (`liveEvent`). Whether they are available at all is the owner's to say
// (`available`): while they are not (O2's recycle per app attachment, with no app), each stream is told `paused`, and
// once they are, each catches up from its cursor and its state is read again, then `resumed`. Under `mawsd`'s permanent
// link they stay available, but the link itself can drop and come back with both processes alive, and what the engine
// host wrote to the socket that closed counts as delivered on its side (D41): so at each streaming of the engine-host
// link (`relinked`) every open stream catches up from its cursor the same way, quietly. A read that fails ends the stream
// for its reader (`end('unavailable')`); a reader that keeps it (the front) has it catch up at the next relink, or at a
// live status of the launch it stands in (CATCHUP_RESTARTS of them in a row until it is live again), and a live status
// or event of a new launch opens that launch. A live event or status of another launch (the session launched again),
// during an opening too, moves the stream to a snapshot of the new launch, announced by a new `subbed`.
//
// A `cards` stream (lane B's phone view) carries only the session's pending requests: each broker item that stands for a
// pending request, hydrated with its originating request (`session.pendingRequest`: the tool and input, or the question
// and its choices) and what an answer needs, its context (`launchId`, `engineSessionId`, null until the engine said it)
// and its request digest (`requestDigestOf`, the one lane B rule), as `{pendingItems: [{item, request, context,
// requestDigest}]}`. It never carries an event, the queue, the catalog or the status; every opening of it is a snapshot.
//
// P5 O7 M8 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, M8 *Operations and panel events*; Interfaces §U):
// a stream with `panels` (lane B's plane) also carries what the session's operations and panels publish, which is not
// replace-whole state and never in the journal, each as a part of its own, at the stream's position: an operation's
// completion (`session.operation`) as `{operation}` keyed `operation:<opId>`, so no completion replaces another's (a late
// one replaces its own unsent one); the subagents' list as `{subagents: {agents}}`; a workflow run's change as
// `{workflow: {runId}}`, keyed by its run; a change of the session's own task list (`fs.tasksChanged` names its list,
// not its session: the list its status names, `taskListId`, sanitised) as `{tasks: {listId}}`; and the side question's
// log (`side.question.list`), read again at each of its completions, as `{side: {exchanges}}`. One that comes during an
// opening goes once the opening's state went. They are change notices: the opening reads none of them (a panel lists
// its own on mount, as a local one does), and a completion a reader missed is the engine host's `session.operations`
// to answer. None is ever dropped: one that would pass the backlog bound ends the stream `behind`, and the reader opens it
// again and asks. The mawsd front's streams carry none (its app hears these events itself).
//
// RW5 (docs/doperpowers/specs/2026-12-24-rw5-current-view-design.md, "One opening instead of three reads"): the launch as
// one opening. A `light` stream, while the engine host answers `session.opening` (`opens`), opens with no journal read and
// no replay of a launch: `subbed {snapshot}` stands at the launch's end, and the state that follows carries every event up
// to there (`opening`, light, the newest whole) and the app's own rows (`rows`, replace-whole like the rest, read again
// when the spine says one more). Live events go on after it, so nothing is told twice and nothing before the launch ends.
// A cursor on the launch, or a reader that fell behind, is answered with what came since: event by event where that is
// short, else by the same rule as an opening of its own, `after` the cursor. A light stream is never `missing`. Where the
// engine host has no opening to give, or no longer says it has, all of this is as it is above, and stays so until the
// stream opens again: a reader told its launch from the journal holds no opening for a later one to go on from (`basis`).
//
// `ask` tells a stream that is already open the same opening at its place in it (`StreamSink.tell`): every event it
// holds went before, every later one goes after. That is how a reader of `from: 'now'` reads its launch (the front). All
// that comes live while the opening is read waits, and goes on in the order it came.
//
// RW10 G13 (docs/doperpowers/specs/2026-12-30-rw10-g13-first-answer-design.md): a `first` stream's openings are bounded,
// where the engine host lists that it answers so (`firsts`): the newest of the launch with the witnesses of what is older,
// the app's rows of that time (first-rows.ts), and the launch's tally as one more replace-whole part. What such an answer
// replaces it replaces whole, on a return too. Its places are good for the build that gave them, which goes with every ask
// (`build`); an engine host that knows nothing of it can't go on from them, so the stream starts over.
import type { SessionEvent } from '../graph/events';
import { basisOf, type OpeningBasis } from '../graph/opening-basis';
import type { OpeningAnswer } from '../ipc/schema/session';
import { sanitiseListId } from '../engine/task-list';
import { beginsAt, firstRows } from './first-rows';
import { requestDigestOf } from './request-digest';

export const BACKLOG_BYTES = 2 * 1024 * 1024;
/** Events per journal read. */
export const PAGE_EVENTS = 500;
/** Rounds of reading again a replace-whole part that changed during the read before it. */
const SETTLE_ROUNDS = 5;
/**
 * Restarts in a row of a failed stream's catch-up, each at a status of the launch it stands in, before it waits for the
 * link's next streaming or a new launch: reads that fail this often fail for a reason a status does not change.
 */
export const CATCHUP_RESTARTS = 3;
// A successor can already answer status but not yet give a first answer. Keep
// these retries short: the requesting window also has a deadline.
const OPEN_RETRY_MS = [40, 120, 320] as const;
/** RW4: a part of the state that couldn't be read is read again after each of these; then its next change repairs it. */
const REPAIR_MS: readonly number[] = [1000, 4000, 15000];

/** The replace-whole parts of a session, in the order an opening sends them (the status first). */
export type StatePart = 'status' | 'queue' | 'pendingItems' | 'catalog';
export const STREAM_PARTS: readonly StatePart[] = ['status', 'queue', 'pendingItems', 'catalog'];
/** RW5: and, on a light stream, the rows the app adds of its own (`session.appEvents`, the spine's to answer). */
export type StreamPart = StatePart | 'rows' | 'tally'; // RW10 G13: `tally`, of a `first` stream
const PARTS: readonly StreamPart[] = [...STREAM_PARTS, 'rows', 'tally'];
export const ROWS_READ = 'session.appEvents';
const READS: Record<StreamPart, string> = { status: 'session.status', queue: 'session.queue.list', pendingItems: 'session.pendingItems', catalog: 'session.catalog', rows: ROWS_READ, tally: 'session.tally' };

/** P5 O7 M8: the notices a `panels` stream carries beside its state, and the key each one's snapshot replaces an unsent one of. */
export type PanelPart = 'operation' | 'subagents' | 'workflow' | 'tasks' | 'side';
export type PanelKey = `operation:${string}` | 'subagents' | `workflow:${string}` | 'tasks' | 'side';

export type StreamMode = 'replay' | 'snapshot' | 'missing';
/** Where a stream stands: `(launchId, seq, idx)`, `idx` absent before the row's first event. */
export type StreamPosition = { epoch: string; seq: number; idx?: number };
export type StreamFrom = 'start' | 'now';

/** What a stream sends to its reader, in order. */
export interface StreamSink {
  /** Over for its reader: nothing more is sent, and no read is made for it. */
  readonly ended: boolean;
  /** The bytes sent and not yet taken by the reader; past the bound the stream reads the journal instead. */
  readonly backlog: number;
  /** An opening answered: the mode, and the position the stream goes on after. */
  subbed(mode: StreamMode, at: StreamPosition): void;
  /**
   * Replace-whole state at `at`: the opening's parts together (`state`), a live part alone, or a cards set (`cards`);
   * P5 O7 M8: or, on a `panels` stream, a notice under its key.
   */
  snap(at: StreamPosition, values: Partial<Record<StreamPart | PanelPart, unknown>>, kind: StreamPart | 'state' | 'cards' | PanelKey): void;
  /** One event, at its own position. */
  ev(at: StreamPosition, event: SessionEvent): void;
  /**
   * RW5, to a `light` stream: `state` (as the opening's `snap`, without a status where only the events were owed) and the
   * launch's events up to `at`, or those since where the stream stood (`opening.after`). None replaces another. A whole
   * launch goes on as the text the engine host made (`opening.text`), unread here and in every sink: its reader checks it.
   */
  opening?(at: StreamPosition, state: Partial<Record<StreamPart, unknown>>, opening: OpeningAnswer): void;
  /** RW5: what `ask` asked for, at its place in the stream. */
  tell?(opening: OpeningAnswer): void;
  /** A local reader must ask again: its last opening can't be continued. */
  reset?(): void;
  /** Live events stopped being available; `resumed` once they are again and the stream caught up. */
  paused(): void;
  resumed(): void;
  /**
   * RW4's ready mark: everything up to `at` went, the state that changed meanwhile and the requests waiting included. Sent
   * once at the end of each opening and each catch-up (`resume`, `relink`, a relaunch), also when it had nothing to send.
   * `unknown`: the parts of the state that couldn't be read, of which it says nothing; it is sent again once one is.
   */
  ready?(at: StreamPosition, unknown: readonly StreamPart[]): void;
  /** RW4: the stream opens again or catches up: a mark of before that hasn't gone yet goes no more. */
  unready?(): void;
  /** RW4: the engine-host link dropped: nothing vouches for the stream until its next `ready`. */
  stalled?(): void;
  /**
   * A read the stream needs failed (`unavailable`); P5 O7 M8: or the reader fell so far behind that a notice would pass
   * the backlog bound (`behind`), so it opens again and asks for what it missed.
   */
  end(reason: 'unavailable' | 'behind'): void;
}

/** A read of the engine host: its answer, or a refusal; a throw is a read that could not be made. */
export type StreamRead = (name: string, input: Record<string, unknown>) => Promise<{ ok: true; value: unknown } | { ok: false }>;

export interface SessionStreamsOptions {
  read: StreamRead;
  log(line: string): void;
  backlogBytes?: number;
  /** Whether live events are available when the streams start (`available` says each change). */
  available: boolean;
  /** P5 O7 M8: the streams carry the session's operations and panels' changes too (lane B's plane). */
  panels?: boolean;
  /** RW5: whether the engine host answers `session.opening` now (`engine.opening`); absent, never. */
  opens?(): boolean;
  /** RW10 G13: whether it bounds an opening asked `first` now (`engine.first-answer`); absent, never. */
  firsts?(): boolean;
  /** RW5: above how many bytes what came since a reader's place goes in one, which its sink packs, not event by event; absent, by its number alone. */
  inOneBytes?: number;
}

export interface OpenStream {
  /** The session's appSessionId. */
  app: string;
  /** The reader's cursor, null for none. */
  cursor: StreamPosition | null;
  view: 'full' | 'cards';
  from: StreamFrom;
  /** RW5: its reader takes the launch as an opening (`StreamSink.opening`). */
  light?: boolean;
  /** RW10 G13: and a bounded one, with its witnesses; `build`, the engine host's that gave the cursor's place, where the reader knows it. */
  first?: boolean;
  build?: string | null;
}

/** An open stream, as its owner holds it. */
export interface StreamHandle {
  readonly app: string;
}

/** A position within a launch: a row, and an event's index within it (`idx` -1: before the row's first). */
type At = { seq: number; idx: number };
const after = (a: At, b: At): boolean => a.seq > b.seq || (a.seq === b.seq && a.idx > b.idx);
const START: At = { seq: 0, idx: -1 };

/** A `session.events` answer: whole rows; `historyUnavailable` when part of the range asked for is gone. */
type Page = { events: SessionEvent[]; complete: boolean; historyUnavailable?: true };
const endOf = (opening: OpeningAnswer): At => ({ seq: opening.lastSeq, idx: opening.lastIdx ?? -1 });

type Card = { item: unknown; request: SessionEvent; context: { launchId: string; engineSessionId: string | null }; requestDigest: unknown };

/** Why an opening runs: the reader's opening, availability back, the link back, a new launch, or a gap found. */
type How = 'open' | 'resume' | 'relink' | 'relaunch' | 'missing';

class Stream implements StreamHandle {
  epoch: string | null = null;
  engine: string | null = null;
  /** The last event put in the stream. */
  queued: At = START;
  /** Reading the journal from `queued` (no live event is taken meanwhile). */
  catching = false;
  reading = false;
  /** The next read starts after `queued`'s row (it was a whole page, all of it sent). */
  pastRow = false;
  /** Live events held while a read is in flight (past the backlog: none, `overflow`), and replace-whole parts that changed meanwhile, with the last value each published. */
  holdEvents = false;
  holdState = false;
  held: SessionEvent[] = [];
  heldBytes = 0;
  overflow = false;
  readonly dirty = new Set<StreamPart>();
  readonly latest = new Map<StreamPart, unknown>();
  /** P5 O7 M8: notices that came during an opening, the latest of each key with its size, sent once its state went. */
  readonly notices = new Map<PanelKey, { values: Partial<Record<PanelPart, unknown>>; bytes: number }>();
  noticeBytes = 0;
  /** P5 O7 M8: the session's task list as its status names it, sanitised (null: none yet). */
  taskList: string | null = null;
  /** P5 O7 M8: side log reads started, so an older answer never replaces a newer one. */
  sideReads = 0;
  /** `subbed` went: a later opening is quiet unless it starts the stream over. */
  answered = false;
  /** The reader was told `missing` for this stream: what the launch's start lacks is announced, so a read of it stands. */
  lost = false;
  /** `paused` went and no `resumed` since. */
  paused = false;
  /** Its first opening failed: whatever launch it opens later is new to its reader, from the launch's first event. */
  unanswered = false;
  /** A read failed and no opening or journal read started since: a status of its own launch restarts its catch-up. */
  failed = false;
  /** Catch-ups restarted that way since it was last live, up to CATCHUP_RESTARTS. */
  restarts = 0;
  /** Bumped by each (re)open: a flow that finds it moved stops. */
  gen = 0;
  hydration = 0;
  /** RW4: the hydration whose cards went (`hydration` when none is on its way). */
  hydrated = 0;
  /** RW4: a ready mark is owed since the last (re)open. */
  owes = true;
  /** RW4: parts of the state that couldn't be read since it opened, nor were published after. */
  readonly unread = new Set<StreamPart>();
  /** RW4: the next read of them, and the reads made. */
  repair: ReturnType<typeof setTimeout> | null = null;
  repairs = 0;
  /** RW5: who asked for the launch as it stands, answered whether it was told; and while it is read, what came live. */
  asks: Array<(told: boolean) => void> = [];
  asking: { held: Array<[name: string, payload: Record<string, unknown>]>; bytes: number } | null = null;
  /** The opening the reader can go on from. A cursor carries the build but not the time of the original cut:
   * on a fresh channel we send at most the newest share, and main still knows the exact cutoff. */
  basis: OpeningBasis | null;
  rowsSince: number | null = null;
  /** RW5: reads of the app's rows started outside an opening, so an older answer never replaces a newer one, and the latest answered. */
  rowReads = 0;
  rowsRead = 0;
  /** RW5: openings in a row whose launch was not the status's. */
  moved = 0;
  closed = false;
  constructor(
    readonly sink: StreamSink,
    readonly app: string,
    readonly view: 'full' | 'cards',
    public cursor: StreamPosition | null,
    readonly from: StreamFrom,
    readonly light: boolean,
    public first: boolean,
    build: string | null,
  ) {
    this.basis = cursor !== null && (light || first) ? basisOf(app, { launchId: cursor.epoch, build }) : null;
  }

  /** Adopt the same facts whether an opening came at subscription, on request or during catch-up. */
  adopt(opening: OpeningAnswer): void {
    if (!opening.after) {
      this.basis = basisOf(this.app, opening);
      this.rowsSince = beginsAt(opening);
    }
    this.epoch = opening.launchId;
  }
}

export class SessionStreams {
  readonly #options: SessionStreamsOptions;
  readonly #streams = new Set<Stream>();
  #available: boolean;
  /** RW4: the engine-host link streams, as far as its owner said (`unlinked`, `relinked`). */
  #linked = true;

  constructor(options: SessionStreamsOptions) {
    this.#options = options;
    this.#available = options.available;
  }

  get #backlog(): number {
    return this.#options.backlogBytes ?? BACKLOG_BYTES;
  }

  /** A stream of `request.app` for `sink`: answered (`subbed`, or `end`), then streamed. */
  openStream(request: OpenStream, sink: StreamSink): StreamHandle {
    const light = request.light === true && request.view === 'full';
    const stream = new Stream(sink, request.app, request.view, request.cursor, request.from, light, request.first === true, request.build ?? null);
    this.#streams.add(stream);
    void this.#open(stream, 'open');
    return stream;
  }

  /** The stream is over: nothing more is read or sent for it. */
  closeStream(handle: StreamHandle): void {
    const stream = handle as Stream;
    if (!this.#streams.delete(stream)) return;
    stream.gen++;
    stream.closed = true;
    stream.asking = null;
    if (stream.repair !== null) clearTimeout(stream.repair);
    this.#answerAsks(stream, false);
  }

  /**
   * RW5: the launch the stream stands in, told at its place in it (`StreamSink.tell`), once whatever the stream reads
   * now is over. False where there is none to tell: the session runs none, or the engine host has no opening to give.
   * RW10 G13: `first`, bounded, with the launch's tally after it; its changes follow in the stream from then on.
   */
  ask(handle: StreamHandle, first = false): Promise<boolean> {
    const stream = handle as Stream;
    if (stream.closed || stream.sink.ended || stream.failed || this.#options.opens?.() !== true) return Promise.resolve(false);
    stream.first = first;
    return new Promise((resolve) => {
      stream.asks.push(resolve);
      this.#tellAsked(stream);
    });
  }

  /** RW5: the spine added a row of the app's own to `app`: the light streams that carry it read them again. */
  rowsChanged(app: string): void {
    for (const stream of this.#streams) {
      if (stream.app !== app || !stream.light || !this.#lit(stream) || stream.sink.ended || stream.failed) continue;
      if (stream.holdState) stream.dirty.add('rows');
      else void this.#readRows(stream);
    }
  }

  /** Room to send more (the reader took some of its backlog): the journal reads on. */
  room(handle: StreamHandle): void {
    const stream = handle as Stream;
    if (!stream.closed) void this.#pump(stream);
  }

  stop(): void {
    for (const stream of [...this.#streams]) this.closeStream(stream);
  }

  /** Whether live events are available: while not, every stream is paused; once they are, each catches up and resumes. */
  available(available: boolean): void {
    if (available === this.#available) return;
    this.#available = available;
    for (const stream of this.#streams) {
      if (available) void this.#open(stream, 'resume');
      else {
        stream.paused = true;
        stream.sink.paused();
      }
    }
  }

  /** RW4: the engine-host link dropped: each stream's reader is told, and is owed a mark at its return (`relinked`). */
  unlinked(): void {
    this.#linked = false;
    for (const stream of this.#streams) {
      if (stream.sink.ended) continue;
      stream.owes = true;
      stream.sink.stalled?.();
    }
  }

  /** The engine-host link streams again (D41): every open stream catches up from its cursor, quietly. */
  relinked(): void {
    this.#linked = true;
    if (!this.#available) return; // availability's own return catches them up
    for (const stream of this.#streams) void this.#open(stream, 'relink');
  }

  /** A live engine-host event: to every stream of the session it names. */
  liveEvent(name: string, payload: unknown): void {
    if (typeof payload !== 'object' || payload === null) return;
    const record = payload as Record<string, unknown>;
    // P5 O7 M8: a task list's change names its list: to each stream whose session reads that list.
    if (name === 'fs.tasksChanged') {
      if (this.#options.panels !== true || typeof record.listId !== 'string') return;
      for (const stream of this.#streams) if (stream.taskList === record.listId) this.#notice(stream, 'tasks', { tasks: { listId: record.listId } });
      return;
    }
    if (typeof record.appSessionId !== 'string') return;
    for (const stream of this.#streams) if (stream.app === record.appSessionId) this.#live(stream, name, record);
  }

  // ---- Opening ------------------------------------------------------------------------------------------------------

  /**
   * Answers the reader's opening (its cursor), catches up after events came back or the link did (`resume`, `relink`),
   * or starts over on the launch the session runs now (`relaunch`; `missing` when the journal lost rows the stream
   * needed).
   */
  async #open(stream: Stream, how: How): Promise<void> {
    // A catch-up before the opening was answered: it is answered as asked.
    if ((how === 'resume' || how === 'relink') && !stream.answered) how = 'open';
    const gen = ++stream.gen;
    stream.failed = false;
    stream.asking = null; // asked again once this is over
    stream.rowsRead = ++stream.rowReads;
    const { sink } = stream;
    const pastRow = stream.pastRow;
    stream.holdEvents = true;
    stream.holdState = true;
    this.#unhold(stream);
    stream.dirty.clear();
    stream.latest.clear();
    stream.catching = false;
    stream.reading = false;
    stream.pastRow = false;
    stream.owes = true;
    sink.unready?.();
    stream.unread.clear();
    stream.repairs = 0;
    if (stream.repair !== null) clearTimeout(stream.repair);
    stream.repair = null;
    stream.hydrated = ++stream.hydration;
    const read = await this.#retryFirst(stream, stream.basis?.build != null, () => this.#read(stream, 'status'));
    if (gen !== stream.gen) return;
    if (read === undefined || Array.isArray(read)) {
      if (stream.basis?.build != null) this.#options.log(`session ${stream.app}: status still unavailable at a first answer; leaving it to the next link`);
      return this.#fail(stream);
    }
    const status = read;
    const launch = String(status.launchId);
    const relaunched = stream.epoch !== null && stream.epoch !== launch;
    const placeless = this.#placeless(stream);
    if (placeless) stream.cursor = null;
    let catchUp = (how === 'resume' || how === 'relink') && !relaunched && !placeless;
    // A launch begun while the stream ran, or first seen after its opening failed, goes on from its first event,
    // whatever `from` says.
    const from: StreamFrom = how === 'relaunch' || relaunched || stream.unanswered ? 'start' : stream.from;
    stream.engine = engineOf(status);
    stream.taskList = taskListOf(status);
    if (stream.view === 'cards') {
      stream.epoch = launch;
      return this.#openCards(stream, gen, catchUp);
    }
    // Beside the events, not after them: each read is a round trip, and what changes meanwhile is read again.
    const lit = this.#lit(stream);
    const asked = (lit ? PARTS : STREAM_PARTS).filter((part) => part !== 'status' && (part !== 'rows' || stream.light) && (part !== 'tally' || this.#first(stream)));
    const parts = this.#readParts(stream, asked);
    if (lit) {
      const cursor = how === 'open' && stream.cursor !== null && stream.cursor.epoch === launch ? { seq: stream.cursor.seq, idx: stream.cursor.idx ?? -1 } : null;
      const since = !catchUp ? cursor : stream.basis ? stream.queued : null;
      const opening = await this.#opening(stream, launch, since);
      if (gen !== stream.gen) return;
      // Launched again since its status was read: read once more, and past that its new status starts it over
      if (opening !== null && opening.launchId !== launch) {
        if (++stream.moved <= CATCHUP_RESTARTS) return this.#open(stream, how);
      } else if (opening !== null) return this.#openLight(stream, gen, { status, parts, asked, opening, quiet: catchUp });
    }

    if (lit && this.#first(stream)) this.#journalFallback(stream);
    // No opening validated these places. Never replay the journal from an unverified build's cursor.
    // Two consecutive fallbacks can't validate each other either: the engine
    // behind this link may have changed even where no opening was held.
    const reset = stream.basis?.build != null || (catchUp && stream.first);
    if (reset) {
      catchUp = false;
      stream.cursor = null;
    }
    let mode: StreamMode = how === 'missing' ? 'missing' : 'snapshot';
    let first: Page | null = null;
    let at: At = START;
    let fromStart = false;
    let now = false;
    if (catchUp) {
      mode = 'replay';
      at = stream.queued;
      stream.pastRow = pastRow;
    } else if (how === 'open' && stream.cursor !== null && stream.cursor.epoch === launch) {
      const cursor: At = { seq: stream.cursor.seq, idx: stream.cursor.idx ?? -1 };
      // A cursor at the launch's start (a snapshot with no event since) replays from it if the start is all there.
      if (cursor.seq === 0) fromStart = true;
      else {
        const page = await this.#events(stream, cursor.seq - 1);
        if (gen !== stream.gen) return;
        if (page === undefined) return this.#fail(stream);
        if (this.#continues(stream, page, cursor, launch)) {
          mode = 'replay';
          at = cursor;
          first = page;
        } else mode = 'missing';
      }
    }
    if (mode !== 'replay') {
      if (from === 'now' && !fromStart) {
        // From the launch's last journaled row, with no read: the reader reads what is before it on demand.
        const last = typeof status.lastEventSeq === 'number' && Number.isSafeInteger(status.lastEventSeq) ? status.lastEventSeq : 0;
        at = { seq: Math.max(0, last), idx: -1 };
        now = true;
      } else {
        // From the launch's first event; one whose start is gone from the journal is `missing`, not a snapshot.
        const page = await this.#events(stream, 0);
        if (gen !== stream.gen) return;
        if (page === undefined) return this.#fail(stream);
        if (!this.#gapless(page)) mode = 'missing';
        else if (fromStart) mode = 'replay';
        first = page;
      }
    }
    // The launch and the position in it are adopted together, once its reads answered: a stream whose read failed keeps
    // the launch it stood in, so its next opening still sees this one as new (from its first event).
    const state = await parts;
    if (gen !== stream.gen) return;
    stream.epoch = launch;
    stream.queued = at;
    if (!catchUp) {
      sink.subbed(mode, this.#at(stream));
      stream.answered = true;
      stream.lost = mode === 'missing';
      if (mode !== 'replay') {
        stream.basis = null;
        stream.rowsSince = null;
      }
      if (reset) sink.reset?.();
    }
    sink.snap(this.#at(stream), this.#forReader(stream, { status, ...state }), 'state');
    for (const part of asked) if (state[part] === undefined) this.#unread(stream, part);
    stream.catching = true;
    if (first !== null) {
      for (const event of first.events) this.#send(stream, event);
      if (first.events.length > 0) stream.pastRow = true;
      stream.catching = !first.complete;
    } else if (now) stream.catching = false; // live from here; a later catch-up reads on from `queued`
    if (!(await this.#settle(stream, gen))) return;
    this.#release(stream);
    this.#announce(stream);
    this.#ready(stream);
    this.#tellAsked(stream);
    void this.#pump(stream);
  }

  // ---- RW5: the launch as one opening -------------------------------------------------------------------------------

  /** Whether the stream opens its launch light now. */
  #lit(stream: Stream): boolean {
    // The local front starts from now, but after a window asked for a first answer its cursor is build-scoped too.
    return (stream.light || this.#first(stream)) && this.#options.opens?.() === true;
  }

  #first(stream: Stream): boolean {
    return stream.first && this.#options.firsts?.() === true;
  }

  /** Every first-protocol state is bounded, including whole and after, journal fallback, updates and repairs. */
  #forReader(stream: Stream, values: Partial<Record<StreamPart, unknown>>): Partial<Record<StreamPart, unknown>> {
    if (Array.isArray(values.rows) && (stream.basis?.build != null || this.#first(stream))) return { ...values, rows: firstRows(values.rows as SessionEvent[], stream.rowsSince) };
    return values;
  }

  /** RW10 G13: whether the engine host can't say where the places the reader holds are: it says nothing of builds. */
  #placeless(stream: Stream): boolean {
    return stream.basis?.build != null && (!this.#first(stream) || !this.#lit(stream));
  }

  /** Keep the same request and hold across a short outage. Another opening,
   * an overflow while a local ask waits, or closing retires that request. */
  async #retryFirst<T>(stream: Stream, retry: boolean, read: () => Promise<T | undefined>): Promise<T | undefined> {
    const { gen, asking } = stream;
    const current = () => stream.gen === gen && stream.asking === asking && !stream.sink.ended;
    let answer = await read();
    if (retry) {
      for (const delay of OPEN_RETRY_MS) {
        if (answer !== undefined || !current()) break;
        await new Promise((resolve) => setTimeout(resolve, delay));
        if (!current()) break;
        answer = await read();
      }
    }
    return answer;
  }

  /** The events of `launch` after `since` (null, or its start: all of them), all of another's where that one runs now, or null where the engine host has none to give. */
  async #opening(stream: Stream, launch: string | null, since: At | null): Promise<OpeningAnswer | null> {
    const after = since === null || since.seq === 0 || launch === null ? {} : { after: { launchId: launch, seq: since.seq, idx: since.idx } };
    const first = this.#first(stream);
    const input = { appSessionId: stream.app, ...after, ...(first && { first, ...('after' in after && stream.basis?.build != null && { build: stream.basis.build }) }) };
    const opening = await this.#retryFirst(stream, first, async () => {
      try {
        const response = await this.#options.read('session.opening', input);
        if (response.ok) return (response.value as { opening?: OpeningAnswer | null }).opening ?? undefined;
      } catch {
        // A disconnected host is no more evidence of a missing opening than a refusal.
      }
      return undefined;
    });
    return opening ?? null;
  }

  // Last resort only. session.events reads forward, with no way to name a
  // suffix or supply its witnesses. Each page is bounded but a correct legacy
  // fold must read all of them; skipping to the end would lose open work.
  #journalFallback(stream: Stream): void {
    this.#options.log(`session ${stream.app}: first answer still unavailable after retries; falling back to the journal`);
  }

  /** Whether what came since the reader's place goes event by event, as live ones do. */
  #isShort({ after, light, events }: OpeningAnswer): boolean {
    if (after === undefined || light.length > 0 || events.length > PAGE_EVENTS) return false;
    const most = this.#options.inOneBytes;
    return most === undefined || Buffer.byteLength(JSON.stringify(events)) <= most;
  }

  async #openLight(stream: Stream, gen: number, { status, parts, asked, opening, quiet }: { status: Record<string, unknown>; parts: Promise<Partial<Record<StreamPart, unknown>>>; asked: readonly StreamPart[]; opening: OpeningAnswer; quiet: boolean }): Promise<void> {
    const read = await parts;
    if (gen !== stream.gen) return;
    stream.adopt(opening);
    const state = this.#forReader(stream, { status, ...read });
    stream.moved = 0;
    const short = this.#isShort(opening);
    if (short) {
      stream.queued = opening.after!;
      if (!quiet) {
        stream.sink.subbed('replay', this.#at(stream));
        stream.answered = true;
      }
      stream.sink.snap(this.#at(stream), state, 'state');
    }
    this.#told(stream, opening, state, short);
    stream.lost = false;
    for (const part of asked) if (state[part] === undefined) this.#unread(stream, part);
    if (!(await this.#settle(stream, gen))) return;
    this.#release(stream);
    this.#announce(stream);
    this.#ready(stream);
    this.#tellAsked(stream);
    void this.#pump(stream);
  }

  /** The events of an opening go, and the stream stands at its end: one by one from its place, or in one with `state`. */
  #told(stream: Stream, opening: OpeningAnswer, state: Partial<Record<StreamPart, unknown>>, short: boolean): void {
    if (short) for (const event of opening.events) this.#send(stream, event);
    const end = endOf(opening);
    // The last events may be such as an opening leaves out
    if (!short || after(end, stream.queued)) stream.queued = end;
    if (!short) {
      stream.sink.subbed('snapshot', this.#at(stream));
      stream.answered = true;
      stream.owes = true;
      if (stream.light) stream.sink.opening?.(this.#at(stream), state, opening);
      else {
        stream.sink.snap(this.#at(stream), state, 'state');
        if (opening.after) stream.sink.tell?.(opening);
        else stream.sink.reset?.(); // only a fresh ask, with fresh app rows, tells a local window its replacement
      }
    }
    stream.catching = false;
    stream.pastRow = false; // a row it stands in may have more to come
  }

  async #readRows(stream: Stream): Promise<void> {
    const n = ++stream.rowReads;
    const gen = stream.gen;
    const rows = await this.#read(stream, 'rows');
    if (n !== stream.rowReads || gen !== stream.gen || stream.sink.ended) return;
    stream.rowsRead = n;
    if (rows !== undefined) return this.#state(stream, { rows });
    stream.unread.add('rows');
    stream.owes = true;
    this.#ready(stream);
  }

  /** What was asked for (`ask`), once nothing is being read: the events it holds go first, and those after it, after it. */
  #tellAsked(stream: Stream): void {
    if (stream.asks.length === 0 || stream.asking !== null || stream.closed || stream.holdEvents || stream.holdState || stream.catching) return;
    if (stream.sink.ended || stream.epoch === null) return this.#answerAsks(stream, false);
    void this.#tellOpening(stream);
  }

  async #tellOpening(stream: Stream): Promise<void> {
    const asking = { held: [], bytes: 0 } as NonNullable<Stream['asking']>;
    stream.asking = asking;
    const [opening, tally] = await Promise.all([this.#opening(stream, stream.epoch, null), this.#first(stream) ? this.#read(stream, 'tally') : undefined]);
    if (stream.asking !== asking) return; // asked again since, or answered: opened again, failed, closed, or more came than is held
    stream.asking = null;
    if (opening === null || opening.launchId !== stream.epoch) {
      const gen = stream.gen;
      for (const [name, payload] of asking.held) this.#live(stream, name, payload);
      if (opening === null) {
        if (this.#first(stream)) this.#journalFallback(stream);
        this.#answerAsks(stream, false);
      } else if (gen === stream.gen) void this.#open(stream, 'relaunch'); // the new launch is told, then asked for
    } else {
      // What the opening tells goes before it, the rest after: a batch can hold both
      const end = endOf(opening);
      const passes = (name: string, payload: Record<string, unknown>): number => {
        if (name === 'session.status') return (payload.status as { launchId?: unknown } | null)?.launchId === stream.epoch ? -1 : 0;
        if (name !== 'session.eventBatch' || !Array.isArray(payload.events)) return -1;
        return (payload.events as SessionEvent[]).findIndex((event) => this.#otherLaunch(stream, event) || after(this.#cursor(stream, event) ?? START, end));
      };
      const { held } = asking;
      let split = held.findIndex(([name, payload]) => passes(name, payload) >= 0);
      if (split < 0) split = held.length;
      else {
        const [name, payload] = held[split];
        const from = passes(name, payload);
        if (from > 0) {
          const events = payload.events as SessionEvent[];
          held.splice(split, 1, [name, { ...payload, events: events.slice(0, from) }], [name, { ...payload, events: events.slice(from) }]);
          split += 1;
        }
      }
      for (const [name, payload] of held.slice(0, split)) this.#live(stream, name, payload);
      if (after(end, stream.queued)) stream.queued = end; // its last events may be such as an opening leaves out
      stream.adopt(opening);
      stream.sink.tell?.(opening);
      if (tally !== undefined) stream.sink.snap(this.#at(stream), { tally }, 'tally');
      this.#answerAsks(stream, true);
      for (const [name, payload] of held.slice(split)) this.#live(stream, name, payload);
    }
    this.#ready(stream);
    void this.#pump(stream);
  }

  /** What comes live while an opening is read for `ask`, in its order; past the backlog it goes, and the opening is read again. */
  #holdLive(stream: Stream, asking: NonNullable<Stream['asking']>, name: string, payload: Record<string, unknown>): void {
    asking.held.push([name, payload]);
    asking.bytes += Buffer.byteLength(JSON.stringify(payload));
    if (asking.bytes <= this.#backlog) return;
    stream.asking = null;
    for (const [held, value] of asking.held) this.#live(stream, held, value);
    this.#tellAsked(stream);
  }

  #answerAsks(stream: Stream, told: boolean): void {
    for (const answer of stream.asks.splice(0)) answer(told);
  }

  /** A `cards` stream's snapshot: the pending requests, hydrated. */
  async #openCards(stream: Stream, gen: number, catchUp: boolean): Promise<void> {
    const { sink } = stream;
    const items = await this.#read(stream, 'pendingItems');
    if (gen !== stream.gen) return;
    const { cards, whole } = await this.#hydrate(stream, items);
    if (gen !== stream.gen) return;
    if (!catchUp) {
      sink.subbed('snapshot', this.#at(stream));
      stream.answered = true;
    }
    sink.snap(this.#at(stream), { pendingItems: cards }, 'cards');
    if (!whole) this.#unread(stream, 'pendingItems');
    if (!(await this.#settle(stream, gen))) return;
    this.#release(stream);
    this.#announce(stream);
    this.#ready(stream);
  }

  /** A part of the state couldn't be read: read once more as the opening settles, then the mark names it (`#repair`). */
  #unread(stream: Stream, part: StreamPart): void {
    stream.unread.add(part);
    stream.dirty.add(part);
  }

  /** A part's value goes to the reader: one the last mark named unknown is owed a mark again. */
  #known(stream: Stream, part: StreamPart): void {
    if (stream.unread.delete(part)) stream.owes = true;
  }

  /** RW4: the mark, once what the opening owed all went and nothing it stands on is being read again. */
  #ready(stream: Stream): void {
    if (!stream.owes || stream.failed || stream.closed || stream.sink.ended || !this.#available || !this.#linked) return;
    if (stream.holdState || stream.holdEvents || stream.catching || stream.asking !== null || stream.hydration !== stream.hydrated || stream.rowReads !== stream.rowsRead) return;
    stream.owes = false;
    stream.sink.ready?.(this.#at(stream), PARTS.filter((part) => part !== 'tally' /* no act rests on it */ && stream.unread.has(part)));
    this.#repair(stream);
  }

  /** RW4: the parts the mark named unknown, read again after a while: one that answers goes, and the mark after it. */
  #repair(stream: Stream): void {
    if (stream.unread.size === 0 || stream.repair !== null || stream.repairs >= REPAIR_MS.length) return;
    const gen = stream.gen;
    stream.repair = setTimeout(() => {
      stream.repair = null;
      void this.#readParts(stream, [...stream.unread]).then((values) => {
        if (gen !== stream.gen || stream.sink.ended) return;
        // One published while this was read is known already, and newer than what was read.
        for (const part of PARTS) if (!stream.unread.has(part)) delete values[part];
        this.#state(stream, values);
        this.#repair(stream);
      });
    }, REPAIR_MS[stream.repairs++]);
    stream.repair.unref?.();
  }

  /** After an opening: `resumed` once events are back after a `paused`, or `paused` for an opening while they are not. */
  #announce(stream: Stream): void {
    if (this.#available) {
      if (!stream.paused) return;
      stream.paused = false;
      stream.sink.resumed();
    } else if (!stream.paused) {
      stream.paused = true;
      stream.sink.paused();
    }
  }

  /**
   * Reads again what changed while the state was read (a live replace-whole event came), until a round sees no change;
   * a part still changing after SETTLE_ROUNDS stands at the last value it published. False when the flow was taken over
   * or the session launched again (which starts over).
   */
  async #settle(stream: Stream, gen: number): Promise<boolean> {
    for (let round = 0; round < SETTLE_ROUNDS && stream.dirty.size > 0; round++) {
      const parts = PARTS.filter((p) => stream.dirty.has(p));
      const published = new Map(stream.latest);
      stream.dirty.clear();
      stream.latest.clear();
      const values = await this.#readParts(stream, parts);
      if (gen !== stream.gen) return false;
      // One that can't be read again stands at what it last published, if it did.
      for (const part of parts) {
        if (values[part] === undefined && published.has(part)) values[part] = published.get(part);
        if (values[part] === undefined) stream.unread.add(part);
      }
      if (!this.#apply(stream, values)) return false;
    }
    if (stream.dirty.size === 0) return true;
    this.#options.log(`a session stream's state kept changing while it was read; it stands at the last change published`);
    const values: Partial<Record<StreamPart, unknown>> = {};
    for (const part of PARTS) if (stream.dirty.has(part) && stream.latest.has(part)) values[part] = stream.latest.get(part);
    // A part marked with no value (the cards' context moved) is read again, once the hold is over.
    const reread = stream.dirty.has('pendingItems') && !stream.latest.has('pendingItems') && stream.view === 'cards';
    const rereadRows = stream.dirty.has('rows'); // RW5: what changed them says no value
    stream.dirty.clear();
    stream.latest.clear();
    if (!this.#apply(stream, values)) return false;
    if (reread) void this.#rehydrate(stream);
    if (rereadRows) void this.#readRows(stream);
    return true;
  }

  /** Parts read or published during an opening, applied: false when the status says the session launched again. */
  #apply(stream: Stream, values: Partial<Record<StreamPart, unknown>>): boolean {
    const status = values.status as { launchId?: unknown; engineSessionId?: unknown; taskListId?: unknown } | undefined;
    if (status !== undefined) {
      if (status.launchId !== stream.epoch) {
        void this.#open(stream, 'relaunch');
        return false;
      }
      stream.engine = engineOf(status);
      stream.taskList = taskListOf(status);
    }
    this.#state(stream, values);
    return true;
  }

  /** The hold ends: what came live meanwhile goes on (events only if no catch-up is due), the launch checked. */
  #release(stream: Stream): void {
    const held = stream.held;
    const overflow = stream.overflow;
    this.#unhold(stream);
    const hadState = stream.holdState;
    stream.holdEvents = false;
    stream.holdState = false;
    // P5 O7 M8: the notices that came while the state was read go after it.
    if (hadState) this.#flushNotices(stream);
    if (stream.sink.ended) return; // one of them ended it `behind`
    // What it dropped past the backlog is the journal's to give: it catches up from the last event sent.
    if (overflow) stream.catching = true;
    for (const event of held) {
      if (this.#otherLaunch(stream, event)) return void this.#open(stream, 'relaunch');
      if (!stream.catching) this.#take(stream, event);
    }
    // Live again, nothing left to read: a later failure's restarts count from none
    if (!stream.catching) stream.restarts = 0;
  }

  /** A live event held while a read is in flight; past the backlog, none is held and the journal gives them after. */
  #hold(stream: Stream, event: SessionEvent): void {
    if (stream.overflow) return;
    stream.held.push(event);
    stream.heldBytes += Buffer.byteLength(JSON.stringify(event));
    if (stream.heldBytes <= this.#backlog) return;
    stream.overflow = true;
    stream.held = [];
    stream.heldBytes = 0;
  }

  #unhold(stream: Stream): void {
    stream.held = [];
    stream.heldBytes = 0;
    stream.overflow = false;
  }

  /**
   * A read failed: the reader is told, and a stream it keeps takes no live event until it caught up from its cursor (a
   * relink, or a status of its own launch), and opens a new launch as soon as one shows.
   */
  #fail(stream: Stream, reason: 'unavailable' | 'behind' = 'unavailable'): void {
    stream.gen++;
    stream.failed = true;
    this.#unhold(stream);
    stream.holdEvents = false;
    stream.holdState = false;
    stream.dirty.clear();
    stream.latest.clear();
    stream.notices.clear();
    stream.noticeBytes = 0;
    stream.reading = false;
    stream.catching = true;
    stream.asking = null;
    if (!stream.answered) stream.unanswered = true;
    this.#answerAsks(stream, false);
    stream.sink.end(reason);
  }

  // ---- Live ---------------------------------------------------------------------------------------------------------

  #live(stream: Stream, name: string, payload: Record<string, unknown>): void {
    if (stream.sink.ended) return;
    if (stream.asking !== null) return this.#holdLive(stream, stream.asking, name, payload);
    if (name === 'session.eventBatch') {
      if (stream.view === 'cards' || !Array.isArray(payload.events)) return;
      for (const event of payload.events as SessionEvent[]) {
        if (stream.holdEvents) this.#hold(stream, event);
        else if (this.#otherLaunch(stream, event)) return void this.#open(stream, 'relaunch');
        else if (!stream.catching) this.#take(stream, event);
      }
      return;
    }
    const part = partOf(name, payload);
    if (part === null) {
      const panel = this.#options.panels === true ? panelOf(name, payload) : null;
      if (panel !== null) this.#notice(stream, panel.key, panel.values);
      return;
    }
    // A cards view carries none of the queue or the catalog.
    if (stream.view === 'cards' && (part.part === 'queue' || part.part === 'catalog')) return;
    if (part.part === 'tally' && (!stream.first || (!stream.holdState && (part.value as { launchId?: unknown } | null)?.launchId !== stream.epoch))) return;
    if (stream.holdState) {
      // An opening: it is read again after (a launch moved included, which starts it over), or stands as published.
      stream.dirty.add(part.part);
      stream.latest.set(part.part, part.value);
      // The cards' context may have moved with a status (the engine said its id, a `/clear`): hydrated again too.
      if (part.part === 'status' && stream.view === 'cards') stream.dirty.add('pendingItems');
      return;
    }
    if (part.part === 'status') {
      const status = part.value as { launchId?: unknown; engineSessionId?: unknown; taskListId?: unknown };
      if (status.launchId !== stream.epoch) return void this.#open(stream, 'relaunch');
      stream.taskList = taskListOf(status);
      // A status of the launch it stands in: the catch-up a failed read left undone restarts from the cursor, as at the
      // link's next streaming (the opening reads this status again). Each restart waits on a status of its own.
      if (stream.failed && stream.restarts < CATCHUP_RESTARTS) {
        stream.restarts++;
        return void this.#open(stream, 'relink');
      }
      if (stream.view === 'cards') {
        // The context an answer needs moved: the cards are hydrated again.
        const engine = engineOf(status);
        if (engine === stream.engine) return;
        stream.engine = engine;
        return void this.#rehydrate(stream);
      }
    }
    this.#state(stream, { [part.part]: part.value });
  }

  /** Replace-whole parts at the stream's position (`cards`: its pending items, hydrated). */
  #state(stream: Stream, values: Partial<Record<StreamPart, unknown>>): void {
    if (stream.view === 'cards') {
      if (values.pendingItems !== undefined) void this.#rehydrate(stream, values.pendingItems);
      return;
    }
    values = this.#forReader(stream, values);
    // Each part its own snapshot, replacing one of its part not yet sent.
    for (const part of PARTS) {
      if (values[part] === undefined) continue;
      this.#known(stream, part);
      stream.sink.snap(this.#at(stream), { [part]: values[part] }, part);
    }
    this.#ready(stream);
  }

  /**
   * P5 O7 M8: a notice of the session's operations or panels, at the stream's position, or held while an opening reads
   * its state (the latest of each key). A side question's completion has the side log read again after it.
   *
   * Notices are not in the journal, so none is ever dropped: one that would put the reader's unsent stream, or what an
   * opening holds, past the backlog bound ends the stream `behind` instead (distinct opIds and runs each take a key of
   * their own, so nothing else bounds them), and the reader opens it again and asks `session.operations` for its waiters.
   */
  #notice(stream: Stream, key: PanelKey, values: Partial<Record<PanelPart, unknown>>): void {
    if (stream.view === 'cards' || stream.closed || stream.sink.ended) return;
    if (stream.holdState) {
      const bytes = Buffer.byteLength(JSON.stringify(values));
      stream.noticeBytes += bytes - (stream.notices.get(key)?.bytes ?? 0);
      stream.notices.delete(key);
      stream.notices.set(key, { values, bytes });
      if (stream.noticeBytes > this.#backlog) this.#fail(stream, 'behind');
      return;
    }
    if (stream.sink.backlog > this.#backlog) return this.#fail(stream, 'behind');
    stream.sink.snap(this.#at(stream), values, key);
    if ((values.operation as { command?: unknown } | undefined)?.command === 'session.sideQuestion') void this.#readSide(stream);
  }

  #flushNotices(stream: Stream): void {
    const notices = [...stream.notices];
    stream.notices.clear();
    stream.noticeBytes = 0;
    for (const [key, { values }] of notices) this.#notice(stream, key, values);
  }

  /**
   * P5 O7 M8: the side question's log as the engine host holds it now; a read that fails leaves the device's own. Its
   * answer stands only for the flow that asked: a newer read, any (re)opening since (a relaunch's above all) or a failure
   * drops it, so one launch's log is never published under another's.
   */
  async #readSide(stream: Stream): Promise<void> {
    const n = ++stream.sideReads;
    const gen = stream.gen;
    let response;
    try {
      response = await this.#options.read('side.question.list', { appSessionId: stream.app });
    } catch {
      return;
    }
    if (n !== stream.sideReads || gen !== stream.gen || !response.ok) return;
    const exchanges = (response.value as { exchanges?: unknown } | null)?.exchanges;
    if (Array.isArray(exchanges)) this.#notice(stream, 'side', { side: { exchanges } });
  }

  async #rehydrate(stream: Stream, items?: unknown): Promise<void> {
    const n = ++stream.hydration;
    const gen = stream.gen;
    const list = items ?? (await this.#read(stream, 'pendingItems'));
    if (n !== stream.hydration || gen !== stream.gen) return;
    const { cards, whole } = await this.#hydrate(stream, list);
    if (n !== stream.hydration || gen !== stream.gen || stream.sink.ended) return;
    stream.hydrated = n;
    if (whole) this.#known(stream, 'pendingItems');
    else if (!stream.unread.has('pendingItems')) {
      stream.unread.add('pendingItems');
      stream.owes = true;
    }
    stream.sink.snap(this.#at(stream), { pendingItems: cards }, 'cards');
    this.#ready(stream);
  }

  /**
   * Each broker item that stands for a pending request, with the request, its context and its digest. Not `whole` when
   * the items or a request of theirs couldn't be read: one may be waiting that the reader isn't shown.
   */
  async #hydrate(stream: Stream, items: unknown): Promise<{ cards: Card[]; whole: boolean }> {
    if (!Array.isArray(items)) return { cards: [], whole: false };
    const answers = await Promise.all(
      (items as unknown[]).map(async (item): Promise<Card | 'none' | 'unread'> => {
        const requestId = (item as { request?: { requestId?: unknown } } | null)?.request?.requestId;
        if (typeof requestId !== 'string') return 'none';
        let response;
        try {
          response = await this.#options.read('session.pendingRequest', { appSessionId: stream.app, requestId });
        } catch {
          return 'unread';
        }
        if (!response.ok) return 'unread';
        const { event } = response.value as { event?: SessionEvent | null };
        if (event === null || event === undefined) return 'none';
        return { item, request: event, context: { launchId: stream.epoch ?? '', engineSessionId: stream.engine }, requestDigest: requestDigestOf(stream.app, event) };
      }),
    );
    return { cards: answers.filter((a): a is Card => typeof a === 'object'), whole: !answers.includes('unread') };
  }

  // ---- Events -------------------------------------------------------------------------------------------------------

  /** A live event after the last one sent: sent, unless the unsent stream is full, which starts a catch-up. */
  #take(stream: Stream, event: SessionEvent): void {
    const at = this.#cursor(stream, event);
    if (at === null || !after(at, stream.queued)) return;
    if (stream.sink.backlog > this.#backlog) {
      stream.catching = true;
      return;
    }
    this.#send(stream, event);
    // A live batch may have cut its row: a catch-up reads this row again.
    stream.pastRow = false;
  }

  #send(stream: Stream, event: SessionEvent): void {
    const at = this.#cursor(stream, event);
    if (at === null || !after(at, stream.queued)) return;
    stream.sink.ev({ epoch: stream.epoch!, seq: at.seq, idx: at.idx }, event);
    stream.queued = at;
  }

  /**
   * Reads the journal on from the last event sent, a page at a time while the unsent stream is under half the backlog:
   * after the last row read when it stands at a row's end (`pastRow`), else from its own row, which must come back
   * first and go on without a gap.
   */
  async #pump(stream: Stream): Promise<void> {
    if (!stream.catching || stream.reading || stream.holdEvents || stream.sink.ended || stream.closed || stream.sink.backlog > this.#backlog / 2) return;
    const gen = stream.gen;
    stream.reading = true;
    stream.failed = false;
    stream.holdEvents = true;
    this.#unhold(stream);
    const from = stream.queued;
    const pastRow = stream.pastRow;
    if (this.#placeless(stream)) return void this.#open(stream, 'missing');
    const start = from.seq === 0 && from.idx < 0;
    if (this.#lit(stream) && stream.basis && !start) {
      const opening = await this.#opening(stream, stream.epoch, from);
      if (gen !== stream.gen) return;
      if (opening !== null && opening.launchId !== stream.epoch) {
        stream.holdEvents = false;
        return void this.#open(stream, 'relaunch');
      }
      if (opening !== null) {
        stream.reading = false;
        stream.adopt(opening);
        this.#told(stream, opening, {}, this.#isShort(opening));
        this.#release(stream);
        this.#ready(stream);
        this.#tellAsked(stream);
        return void this.#pump(stream);
      }
      if (stream.basis.build !== null) return void this.#open(stream, 'missing');
    }
    const page = await this.#events(stream, start ? 0 : pastRow ? from.seq : from.seq - 1);
    if (gen !== stream.gen) return;
    stream.reading = false;
    if (page === undefined) return this.#fail(stream);
    if (page.events.length > 0 && this.#otherLaunch(stream, page.events[0])) {
      stream.holdEvents = false;
      return void this.#open(stream, 'relaunch');
    }
    // The read must go on from where the stream stands, or what it needs is gone: from the launch's start, unless the
    // reader was already told `missing` (a re-open included, which reads from the start too).
    if (!(start ? stream.lost || this.#gapless(page) : pastRow ? this.#gapless(page) : this.#continues(stream, page, from))) {
      stream.holdEvents = false;
      return void this.#open(stream, 'missing');
    }
    for (const event of page.events) {
      if (this.#otherLaunch(stream, event)) {
        stream.holdEvents = false;
        return void this.#open(stream, 'relaunch');
      }
      this.#send(stream, event);
    }
    // A page ends on a whole row: the next goes on after it.
    if (page.events.length > 0) stream.pastRow = true;
    if (page.complete || page.events.length === 0) stream.catching = false;
    this.#release(stream);
    this.#ready(stream);
    this.#tellAsked(stream);
    void this.#pump(stream);
  }

  /**
   * A page read from a cursor's own row goes on from it: its first event in that row, no later than the one after it.
   * What a lost journal took is before the page's first event, so this holds whatever `historyUnavailable` says.
   */
  #continues(stream: Stream, page: Page, from: At, epoch = stream.epoch): boolean {
    const first = page.events.length > 0 ? this.#cursor(stream, page.events[0], epoch) : null;
    return first !== null && first.seq === from.seq && first.idx <= from.idx + 1;
  }

  /**
   * A page read after a whole row (or from the launch's start) holds every event after it unless the engine host says
   * part of the range is gone (`historyUnavailable`: the ring dropped it and the journal can't give it back). Rows may
   * skip seqs, so the events alone can't prove it; nor can `complete`, which a page's limit sets false too.
   */
  #gapless(page: Page): boolean {
    return page.historyUnavailable !== true;
  }

  // ---- Reads --------------------------------------------------------------------------------------------------------

  async #read(stream: Stream, part: StreamPart): Promise<Record<string, unknown> | unknown[] | undefined> {
    let response;
    try {
      response = await this.#options.read(READS[part], { appSessionId: stream.app });
    } catch (error) {
      this.#options.log(`a session stream's ${READS[part]} could not be read: ${(error as Error).message}`);
      return undefined;
    }
    if (!response.ok) return undefined;
    const value = response.value as Record<string, unknown>;
    if (part === 'rows') return Array.isArray(value?.events) ? value.events : [];
    if (part === 'tally') return (value?.tally ?? null) as Record<string, unknown>; // null: said too, there is none
    return part === 'pendingItems' ? (Array.isArray(value?.items) ? value.items : []) : value;
  }

  async #readParts(stream: Stream, parts: readonly StreamPart[]): Promise<Partial<Record<StreamPart, unknown>>> {
    const values = await Promise.all(parts.map((part) => this.#read(stream, part)));
    const out: Partial<Record<StreamPart, unknown>> = {};
    parts.forEach((part, i) => {
      if (values[i] !== undefined) out[part] = values[i];
    });
    return out;
  }

  // Journal rows start at one. Null would also ask for the disk history before this launch, which need not be bound yet.
  async #events(stream: Stream, afterSeq: number): Promise<Page | undefined> {
    let response;
    try {
      response = await this.#options.read('session.events', { appSessionId: stream.app, afterSeq, limit: PAGE_EVENTS });
    } catch {
      return undefined;
    }
    if (!response.ok) return undefined;
    const value = response.value as { events?: unknown; complete?: unknown; historyUnavailable?: unknown };
    // Events with no `seq` are the transcript's from disk (no launch here): none of them is the stream's.
    const events = Array.isArray(value.events) ? (value.events as SessionEvent[]).filter((e) => typeof e?.seq === 'number') : [];
    return { events, complete: value.complete === true, ...(value.historyUnavailable === true ? { historyUnavailable: true } : {}) };
  }

  // ---- Cursors ------------------------------------------------------------------------------------------------------

  #at(stream: Stream): StreamPosition {
    return { epoch: stream.epoch ?? '', seq: stream.queued.seq, ...(stream.queued.idx >= 0 ? { idx: stream.queued.idx } : {}) };
  }

  /** An event's place in its launch, from its id (`<appSessionId>:<launchId>:<seq>:<i>`); null for one not of a launch. */
  #cursor(stream: Stream, event: SessionEvent, epoch = stream.epoch): At | null {
    const parsed = eventPosition(stream.app, event);
    return parsed === null || parsed.launch !== epoch ? null : { seq: parsed.seq, idx: parsed.idx };
  }

  /** An event of a launch other than the stream's: the session was launched again. */
  #otherLaunch(stream: Stream, event: SessionEvent): boolean {
    const launch = eventPosition(stream.app, event)?.launch;
    return launch !== undefined && launch !== stream.epoch;
  }
}

const engineOf = (status: { engineSessionId?: unknown }): string | null => (typeof status.engineSessionId === 'string' ? status.engineSessionId : null);
/** P5 O7 M8: the task list a status names, as `fs.tasksChanged` names it (sanitised); null before the engine said one. */
const taskListOf = (status: { taskListId?: unknown }): string | null => (typeof status.taskListId === 'string' ? sanitiseListId(status.taskListId) : null);

/** P5 O7 M8: a live event of the session's operations or panels as the notice it is (`fs.tasksChanged`: liveEvent's). */
function panelOf(name: string, payload: Record<string, unknown>): { key: PanelKey; values: Partial<Record<PanelPart, unknown>> } | null {
  switch (name) {
    case 'session.operation':
      return typeof payload.opId === 'string' ? { key: `operation:${payload.opId}`, values: { operation: payload } } : null;
    case 'fs.subagentsChanged':
      return Array.isArray(payload.agents) ? { key: 'subagents', values: { subagents: { agents: payload.agents } } } : null;
    case 'fs.workflowChanged':
      return typeof payload.runId === 'string' ? { key: `workflow:${payload.runId}`, values: { workflow: { runId: payload.runId } } } : null;
    default:
      return null;
  }
}

/** An event's launch, row and index within the row, read from its id; null for an event of no launch. P5 O3-D M5b:
 * main's mirror keeps its cursors by it too (src/main/sessions/spine-mirror.ts). */
export function eventPosition(app: string, event: SessionEvent): { launch: string; seq: number; idx: number } | null {
  const prefix = `${app}:`;
  if (typeof event?.id !== 'string' || typeof event.seq !== 'number' || !event.id.startsWith(prefix)) return null;
  const rest = event.id.slice(prefix.length);
  const i = rest.lastIndexOf(':');
  const s = i > 0 ? rest.lastIndexOf(':', i - 1) : -1;
  if (s <= 0) return null;
  const seq = Number(rest.slice(s + 1, i));
  const idx = Number(rest.slice(i + 1));
  if (seq !== event.seq || !Number.isSafeInteger(idx) || idx < 0) return null;
  return { launch: rest.slice(0, s), seq, idx };
}

/** A live replace-whole event as the part it replaces. */
function partOf(name: string, payload: Record<string, unknown>): { part: StreamPart; value: unknown } | null {
  switch (name) {
    case 'session.status':
      return { part: 'status', value: payload.status };
    case 'session.queue': {
      const queue = { ...payload };
      delete queue.appSessionId;
      return { part: 'queue', value: queue };
    }
    case 'session.tally':
      return { part: 'tally', value: payload.tally };
    case 'session.brokerItems':
      return Array.isArray(payload.items) ? { part: 'pendingItems', value: payload.items } : null;
    case 'session.catalogChanged':
      return { part: 'catalog', value: payload.catalog };
    default:
      return null;
  }
}
