// Following one transcript (C4 execution document, M3; residue *Tail strategy*): the `fs` `FileReader` the chain
// follower reads through, and `Follow`, which wires one `ChainFollower` to the host's events — its batches go out as
// `session.eventBatch` for the app session, its states as `fs.followState` — and keeps the delivery log the snapshot
// command answers from. A followed session is poked by the watcher and by the service's reconcile timer.
// The history is held, not broadcast (docs/doperpowers/plans/2026-10-30-long-transcript-window.md): what the backfill
// delivers stays in the log until the follow first reaches `following`, and then only its newest window goes out as
// batches; what is appended after goes out as it comes. Every answer is a window of the log (`page`), so no answer and
// no burst carries a long session's whole history over the host's one ordered socket. A quiet follow (a session a live
// process writes, read only for its older pages) emits nothing at all.
// Read-only: files are opened with flag 'r' only, one open per stat or read, and every size and inode comes from
// `fstat` on the opened handle; no descriptor is held between reads, so a rename-over or a relocation shows as an inode
// change at the next poke.
import { open, type FileHandle } from 'node:fs/promises';
import type { SessionEvent } from '@shared/graph/events';
import { boundedBudget, CRON_HISTORY_BYTES, cronHistoryOf, eventBytes, eventUtf8Bytes, HISTORY_WINDOW_BUDGET, historyWindowStart, ofMessage, soughtIn, utf8Length, type HistorySought, type WindowBudget } from '@shared/graph/history-window';
import type { AgentId, AppSessionId, EventId, MessageUuid, ParentToolUseId, SessionId } from '@shared/graph/ids';
import { HostCommandError, type HostEmit } from '@shared/host/runtime';
import { count } from '@shared/perf/counters';
import type { SubagentLookup } from './backfill';
import { ChainFollower, type ChainFollowerOptions, type DeliveryOrigin, type FileReader, type FollowState, type LastWord } from './chain-follower';
import { isMissing } from './sidecars';
import { TranscriptIndex, type IndexReport, type TranscriptIndexOptions } from './transcript-index';

// How long a read waits for a fresh follower's backfill before answering: long enough that a transcript of up to a few
// hundred MB answers its window at once (a 625 MB one reads through in 1.7 s on an M-series Mac), well inside the
// host protocol's 10 s deadline. A backfill still running answers an empty page; its window then arrives as
// `session.eventBatch`.
export const SNAPSHOT_WAIT_MS = 2_000;
const BATCH_EVENTS = 500; // session.eventBatch's bound (its schema's max)

export class FsFileReader implements FileReader {
  // The inode the follower last stat'ed: a read whose opened handle is another file answers no bytes, so the rename-over
  // race (stat of the old file, read of its replacement) becomes a reload at the next poke, never the new file's bytes
  // under the old file's cursor.
  private expectedIno: number | null = null;

  // `locate` answers the transcript's current path, or null while the service has not seen it (a session launched by
  // MAWS before its first record): the follower then waits in `following` with an empty chain.
  constructor(private readonly locate: () => string | null) {}

  get path(): string {
    return this.locate() ?? '';
  }

  async stat(): Promise<{ ino: number; size: number } | null> {
    const file = await this.open();
    if (file === null) return null;
    try {
      const info = await file.stat();
      this.expectedIno = info.ino;
      return { ino: info.ino, size: info.size };
    } finally {
      await file.close();
    }
  }

  async read(offset: number, length: number): Promise<Buffer> {
    const file = await this.open();
    if (file === null) return Buffer.alloc(0);
    try {
      const info = await file.stat();
      if (this.expectedIno !== null && info.ino !== this.expectedIno) return Buffer.alloc(0);
      const buffer = Buffer.alloc(length);
      let filled = 0;
      while (filled < length) {
        const { bytesRead } = await file.read(buffer, filled, length - filled, offset + filled);
        if (bytesRead === 0) break;
        filled += bytesRead;
      }
      return filled === length ? buffer : buffer.subarray(0, filled);
    } finally {
      await file.close();
    }
  }

  // The located file opened for reading, or null when there is none (not located, or not there).
  private async open(): Promise<FileHandle | null> {
    const path = this.locate();
    if (path === null) return null;
    try {
      return await open(path, 'r');
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
  }
}

export interface FollowOptions {
  appSessionId: AppSessionId;
  sessionId: SessionId;
  agent: { agentId: AgentId; parentToolUseId: ParentToolUseId | null } | null;
  reader: FileReader;
  isOwnRecord?: ChainFollowerOptions['isOwnRecord'];
  subagents?: SubagentLookup;
  holders?: () => number; // the session's live holders now, for the terminal-rewind rule
  pinned?: () => boolean; // W7: a foreign process holds the session now (MAWS's branch stays in view)
  runs?: ChainFollowerOptions['runs']; // board 940 (§4): the conversation is run now, in this session or its successor
  emit: HostEmit;
  quiet?: boolean; // emits neither batches nor states: a live session's history, read for its older pages
  window?: WindowBudget; // tests' smaller pages; absent, HISTORY_WINDOW_BUDGET
  startAt?: number; // a tail-first read's first line (tail-first.ts): the follow reads from there, not the file's start
  // The transcript index (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, M1a): an occurrence table filled
  // as events are delivered, beside the log; nothing reads it yet, and every answer is still the log's
  index?: boolean | TranscriptIndexOptions;
}

// What a read asks of the log: the page before `before` (an event id an earlier page started at), the first `limit`
// events, or the slice that concerns one agent; none of them, the newest window. `seek` names a message a jump looks for:
// the page then says where it stands to it (`sought`), so a jump walks back only to a message that is there.
// P5 O7 M4 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, acceptance 12): `maxBytes` bounds the answer's
// UTF-8 JSON (as `session.events` answers it, `lastSeq` included) for a reader behind a bounded channel: the window, or
// the first `limit` events, ends where the next event would pass it, and an event alone past it is left out (`omitted`)
// with `earlier` past it. An agent's slice keeps its own cap: it has no cursor to reach what a bound would leave out.
export interface HistoryRequest {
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
  omitted?: { events: number; bytes: number; seq: number | null }; // a bounded page's event alone past its budget, left out
  // 2026-11-24, tail-first: the newest window as a read of the transcript's end mapped it, while the read from its start
  // runs; that read's window replaces it once the follow reports `following` (complete is false, cronHistory absent)
  provisional?: true;
}

// What a bounded answer's envelope (its cursor, flags and `lastSeq`) is first allowed before it is measured exactly.
const ENVELOPE_RESERVE = 512;
// The bytes of a page's answer, `lastSeq` included, given the bytes its events take (`eventUtf8Bytes` each, summed).
const answerBytes = (page: HistoryPage, events: number): number => utf8Length(JSON.stringify({ ...page, events: [], lastSeq: 0 })) + Math.max(0, events - 1);

// A cursor the log does not hold: the follow was started again since the page that named it (a rebind, a release).
export const UNKNOWN_CURSOR = 'unknown history cursor';

// UX wave, ticket 777: a live launch's seam cursor (`seamCursor`) names the log's last event before the seam, so it holds
// in this log alone (a follow of another transcript, after a rebind, refuses it as unknown). Event ids derive from
// transcript uuids and never take this form.
const SEAM = 'history-seam:';
// perf-under-load M12's review: what `historySeam` answers while the transcript is still being read, so the seam is not
// known yet. The engine host turns it into a cursor of its own (ipc.ts, `history-seam-reading:<n>`) tied to the launch
// and transcript that issued it. Not prefixed `history-seam:`, so no seam lookup ever reads it.
export const SEAM_READING = 'history-seam-reading' as EventId;

// The message uuid an event belongs to (`ofMessage`'s two fields), or null.
export const messageOf = (event: SessionEvent): MessageUuid | null => (event.kind === 'turn.started' ? event.userMessageUuid : 'messageUuid' in event ? (event.messageUuid as MessageUuid | null) : null);

// The events of one agent and its parent's reports on it (its start, finish and notifications, by task id) with the
// parent's own exits: what a child's view reads of its parent, whatever the parent's history holds besides. The
// reports and the exits are the child's lifecycle, from which its view decides whether it runs, so they are never cut:
// a cap that dropped the start would make a running child read as disk-backed. Only the agent's own other events are
// capped, the newest within `hard` (null: none, for a live stream's page, which its ring and journal already bound).
export function agentSlice(events: readonly SessionEvent[], agentId: AgentId, hard: number | null = HISTORY_WINDOW_BUDGET.hard): SessionEvent[] {
  const slice: SessionEvent[] = [];
  let bytes = 0;
  let full = false;
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]!;
    const lifecycle = ('taskId' in event && (event.taskId as string | null) === (agentId as string)) || (event.kind === 'process.exited' && event.agentId === null);
    if (!lifecycle) {
      if (full || event.agentId !== agentId) continue;
      bytes += eventBytes(event);
      full = hard !== null && bytes > hard;
      if (full) continue;
    }
    slice.push(event);
  }
  return slice.reverse();
}

export class Follow {
  readonly appSessionId: AppSessionId;
  readonly agentId: AgentId | null;
  readonly started: Promise<void>; // the backfill: resolves once the follower first reports following (or an error)
  private readonly follower: ChainFollower;
  private readonly delivered: SessionEvent[] = []; // every event delivered for this follow, in order: every page's source
  private readonly positions = new Map<EventId, number>(); // each delivered event's index (a cursor's place)
  private readonly sizes: number[] = []; // each delivered event's bytes, measured when a window first reads it
  private readonly utf8Sizes: number[] = []; // P5 O7 M4: each one's UTF-8 bytes and comma, when a bounded read first reads it
  private readonly budget: WindowBudget;
  private index: TranscriptIndex | null;
  private phase: FollowState = 'backfilling';
  private backfilled = false; // first reached `following`: the log is history, and the follow emits from now on
  private stopped = false;

  constructor(private readonly options: FollowOptions) {
    this.appSessionId = options.appSessionId;
    this.agentId = options.agent?.agentId ?? null;
    this.budget = options.window ?? HISTORY_WINDOW_BUDGET;
    this.index = options.index ? new TranscriptIndex(options.index === true ? {} : options.index) : null;
    this.follower = new ChainFollower(
      options.reader,
      options.sessionId,
      options.agent,
      (event) => {
        if (this.stopped) return;
        switch (event.t) {
          case 'events':
            this.send(event.events);
            return;
          case 'state':
            this.phase = event.state;
            // The backfill is done: its newest window goes out, once, before the state that says so.
            if (event.state === 'following' && !this.backfilled) {
              this.backfilled = true;
              if (!options.quiet) this.emitBatches(this.delivered.slice(this.windowStart(this.delivered.length)));
            }
            if (options.quiet) return;
            options.emit('fs.followState', {
              appSessionId: this.appSessionId,
              agentId: this.agentId,
              state: event.state,
              chainLength: event.chainLength,
              leafUuid: event.leafUuid,
              gap: event.gap,
              skippedLines: event.skippedLines,
              message: event.message,
            });
            return;
          case 'facts':
            return; // the watcher's re-summary carries head and tail facts to main
        }
      },
      { subagents: options.subagents, holders: options.holders, pinned: options.pinned, runs: options.runs, isOwnRecord: options.isOwnRecord, ...(options.startAt !== undefined && { startAt: options.startAt }), ...(this.index && { index: { add: (event, origin) => this.record(event, origin), endBatch: () => this.index?.endBatch() } }) }, // through this follow, so a stop lets the index go
    );
    this.started = this.follower.start();
  }

  poke(): Promise<void> {
    return this.follower.poke();
  }

  // W7: the contest ended; a branch held back while it lasted is folded in (ChainFollower.refold).
  refold(): Promise<void> {
    return this.follower.refold();
  }

  // Board 940 (§4): the session the transcript's last word says its conversation continues in, or null.
  successor(): SessionId | null {
    return this.follower.successor();
  }

  lastWord(): LastWord {
    return this.follower.lastWord();
  }

  // Events the follow carries beside the transcript's own (a workflow run's progress snapshot), delivered and logged
  // like the follower's.
  deliver(events: SessionEvent[]): void {
    if (this.stopped || events.length === 0) return;
    for (const event of events) this.record(event, null); // the service's own events have no row (K-4, K-17)
    this.index?.endBatch();
    this.send(events);
  }

  // One delivered event into the index. Nothing answers from the index yet (its spec, M1a), so outside a check an index
  // that cannot take an event is let go, said once and counted (IX-18), and the follow goes on from its log as before
  private record(event: SessionEvent, origin: DeliveryOrigin | null): void {
    if (this.index === null) return;
    try {
      this.index.add(event, origin);
    } catch (error) {
      if (this.index.checking) throw error;
      this.index = null;
      count('fs.index.dropped');
      console.error(`[fs] transcript index let go: ${error instanceof Error ? error.message : String(error)}`); // a kind, an id or a depth, never text (B-17)
    }
  }

  // The transcript index (its spec, M1a), or null when this follow builds none or was stopped
  get transcriptIndex(): TranscriptIndex | null {
    return this.index;
  }

  // The index's report (B-16), with the rows and state of the follower it reads through; null without an index
  indexReport(): IndexReport | null {
    return this.index?.report(this.follower.footprint()) ?? null;
  }

  // A read of the log. Until the backfill is done it holds no history yet: an empty page, never a partial one (the
  // oldest records, which a later window would land after), and a page asked before a cursor names the same cursor.
  snapshot(request: HistoryRequest = {}): HistoryPage {
    const complete = this.phase === 'following';
    const before = request.before ?? null;
    if (!this.backfilled) return { events: [], complete: false, ...(before !== null && { earlier: before }) };
    const maxBytes = request.maxBytes ?? null;
    if (request.agentId) return { events: agentSlice(this.delivered, request.agentId, this.budget.hard), complete };
    if (before === null && request.limit != null) return { events: this.firstEvents(request.limit, maxBytes === null ? null : maxBytes - ENVELOPE_RESERVE), complete };
    const seam = before !== null && before.startsWith(SEAM);
    const end = before === null ? this.delivered.length : seam ? this.seamEnd(before) : this.positions.get(before);
    if (end === undefined) throw new HostCommandError({ code: 'invalid_input', message: `${UNKNOWN_CURSOR}: ${before}` });
    const exit = seam ? this.seamExit(end) : null;
    if (maxBytes !== null) {
      const page = this.boundedPage(before, end, request.seek ?? null, complete, exit === null ? maxBytes : maxBytes - eventUtf8Bytes(exit));
      if (exit === null) return page;
      // the seam's last row alone past the budget, left out: the page stays empty, so a reader reads on past it, and its
      // cursor is the seam's again, now before that row, whose page then ends with the exit
      if (page.events.length === 0 && page.earlier !== undefined) return { ...page, earlier: `${SEAM}${this.delivered[this.positions.get(page.earlier)! - 1]!.id}` as EventId };
      return { ...page, events: [...page.events, exit] };
    }
    const start = this.windowStart(end);
    const sought = request.seek ? soughtIn(this.delivered, request.seek, start, end) : null;
    // The newest window carries what its older history holds of the session's crons, which the Scheduled section lists
    // whatever is loaded; a page before a cursor needs none (the window it extends carried them).
    const crons = before === null ? cronHistoryOf(this.delivered, start) : [];
    const events = this.delivered.slice(start, end);
    if (exit !== null) events.push(exit);
    return { events, complete, ...(start > 0 && { earlier: this.delivered[start]!.id }), ...(sought && { sought }), ...(crons.length > 0 && { cronHistory: crons }) };
  }

  // UX wave, ticket 777: where a live launch's history meets this transcript's. The seam is the first event of the
  // earliest message of `journal` (the launch's message uuids) the log holds, else the log's end (a launch that has
  // written none of its messages yet). The cursor whose page ends just before the seam, so the pages before it are the
  // transcript's history from before the launch and none of what the launch's stream carries; null when no message is
  // before the seam, or the backfill is not done (the log is no history yet). The page before it ends with the earlier
  // process's exit (`seamExit`).
  seamCursor(journal: readonly MessageUuid[]): EventId | null {
    if (!this.backfilled) return null;
    const wanted = new Set(journal);
    const found = this.delivered.findIndex((event) => {
      const uuid = messageOf(event);
      return uuid !== null && wanted.has(uuid);
    });
    const seam = found === -1 ? this.delivered.length : found;
    // the session's start, which the log opens with, is no history of its own
    if (!this.delivered.slice(0, seam).some((event) => messageOf(event) !== null)) return null;
    return `${SEAM}${this.delivered[seam - 1]!.id}` as EventId;
  }

  // Where a seam cursor's page ends: just after the event it names, when this log holds it.
  private seamEnd(cursor: EventId): number | undefined {
    const at = this.positions.get(cursor.slice(SEAM.length) as EventId);
    return at === undefined ? undefined : at + 1;
  }

  // The process that wrote the history before the seam ended before the launch: a page ending at the seam closes what
  // it left open as a holder-less read does (the chain follower's `process.exited { reason: unknown }`), which a quiet
  // follow, the launch its live holder, never states. None after an exit the log already holds.
  private seamExit(end: number): SessionEvent | null {
    const last = this.delivered[end - 1]!;
    if (last.kind === 'process.exited') return null;
    return { id: `${last.id}:seam-exit` as EventId, sessionId: this.options.sessionId, at: last.at, seq: null, agentId: null, parentToolUseId: null, kind: 'process.exited', code: null, signal: null, reason: 'unknown', lostAttentionCount: 0, budget: null };
  }

  get backfillDone(): boolean {
    return this.backfilled;
  }

  // Every event delivered so far, in order (a tail-first read's checks).
  get log(): readonly SessionEvent[] {
    return this.delivered;
  }

  // 2026-11-24, tail-first (tail-first.ts): the newest window of a follow that read the transcript from `startAt`, when
  // it is the window the read from the file's start answers, else null (the next rung, or that read). It is when the
  // tail holds what the window's mapping reads before it: whole turns, a whole turn before the first of them (the
  // mapping's context, warmed), every record in the window rooted in what was read (none branched from, or rewound to,
  // before the tail, whatever restarted the chain since), the message each of its rewinds names, the tool use of each
  // result and the start of each task it reports, and a chain that says whether the transcript's end gets the
  // synthesised exit. Cron history needs the whole log, so the page carries none.
  tailWindow(): HistoryPage | null {
    if (!this.backfilled || this.phase !== 'following') return null;
    const events = this.delivered;
    const start = this.windowStart(events.length);
    if (events[start]?.kind !== 'turn.started') return null; // no turn, or one cut at the hard cap: longer than the tail
    // the tail's first turn may begin before it: a whole one before the window is two starts
    if (events.slice(0, start).filter((event) => event.kind === 'turn.started').length < 2) return null;
    const first = messageOf(events[start]!);
    const firstAt = first === null ? null : this.follower.offsetOf(first);
    if (firstAt === null || this.follower.unrootedAt() >= firstAt) return null;
    if (!this.follower.chainOpensTurn()) return null;
    const tools = new Set<string>();
    for (const event of events) if (event.kind === 'tool.use') tools.add(event.toolUseId);
    for (const event of events.slice(start)) {
      if (event.kind === 'boundary.rewind' && !events.some((held) => ofMessage(held, event.targetMessageUuid))) return null;
      if ((event.kind === 'task.notification' || event.kind === 'tool.result') && event.toolUseId !== null && !tools.has(event.toolUseId)) return null;
    }
    return { events: events.slice(start), complete: false, ...(start > 0 && { earlier: events[start]!.id }), provisional: true };
  }

  get state(): FollowState {
    return this.phase;
  }

  // `message` goes out with the `stopped` state (FOLLOW_RELEASED for a release).
  stop(message: string | null = null): void {
    if (this.stopped) return;
    this.follower.stop(message); // reports `stopped` through the sink before the gate closes
    this.stopped = true;
    this.index = null; // a stopped follow holds nothing (the index's spec, Design §6)
    this.delivered.length = 0;
    this.positions.clear();
    this.sizes.length = 0;
    this.utf8Sizes.length = 0;
  }

  private send(events: SessionEvent[]): void {
    for (const event of events) {
      this.positions.set(event.id, this.delivered.length);
      this.delivered.push(event);
    }
    if (this.backfilled && !this.options.quiet) this.emitBatches(events);
  }

  private emitBatches(events: SessionEvent[]): void {
    for (let i = 0; i < events.length; i += BATCH_EVENTS) this.options.emit('session.eventBatch', { appSessionId: this.appSessionId, events: events.slice(i, i + BATCH_EVENTS) });
  }

  private sizeOf = (index: number): number => (this.sizes[index] ??= eventBytes(this.delivered[index]!));
  private utf8SizeOf = (index: number): number => (this.utf8Sizes[index] ??= eventUtf8Bytes(this.delivered[index]!));

  // P5 O7 M4: the window ending before `end` whose answer stays within `maxBytes`: whole turns while they fit, a turn
  // alone past it cut at it, an event alone past it left out (`omitted`, the cursor past it). The envelope is allowed
  // ENVELOPE_RESERVE first and then measured: a page still over (a cursor of an unusual length) gives up its oldest
  // events until it fits. The newest window's cron calls go in what room is left, if they fit whole.
  private boundedPage(before: EventId | null, end: number, seek: MessageUuid | null, complete: boolean, maxBytes: number): HistoryPage {
    const bound = maxBytes - ENVELOPE_RESERVE;
    let start = historyWindowStart(this.delivered, end, this.utf8SizeOf, boundedBudget(this.budget, bound));
    const pageFrom = (from: number, omitted: HistoryPage['omitted'] | null): HistoryPage => {
      const shown = omitted === null ? from : end;
      const sought = seek !== null ? soughtIn(this.delivered, seek, from, end) : null;
      return { events: this.delivered.slice(shown, end), complete, ...(from > 0 && { earlier: this.delivered[from]!.id }), ...(sought && { sought }), ...(omitted !== null && { omitted }) };
    };
    const left = end - start === 1 && this.utf8SizeOf(start) > bound;
    const omitted = left ? { events: 1, bytes: this.utf8SizeOf(start) - 1, seq: this.delivered[start]!.seq } : null;
    let eventBytes = left ? 0 : this.bytesBetween(start, end);
    let page = pageFrom(start, omitted);
    while (answerBytes(page, page.events.length) + eventBytes > maxBytes && page.events.length > 0) {
      eventBytes -= this.utf8SizeOf(start);
      start += 1;
      page = pageFrom(start, null);
    }
    if (before !== null) return page;
    // The newest window's crons, in the room left, whole or not at all (their bytes are JSON lengths: a third of the room
    // is sure to fit, whatever the text)
    const room = maxBytes - answerBytes(page, page.events.length) - eventBytes - utf8Length(',"cronHistory":[]');
    for (const share of [Math.min(CRON_HISTORY_BYTES, room), Math.floor(room / 3)]) {
      if (share <= 0) break;
      const crons = cronHistoryOf(this.delivered, start, share);
      if (crons.length === 0) break;
      if (crons.reduce((bytes, event) => bytes + eventUtf8Bytes(event), 0) - 1 <= room) return { ...page, cronHistory: crons };
    }
    return page;
  }

  private bytesBetween(from: number, to: number): number {
    let bytes = 0;
    for (let i = from; i < to; i++) bytes += this.utf8SizeOf(i);
    return bytes;
  }

  private windowStart(end: number): number {
    return historyWindowStart(this.delivered, end, this.sizeOf, this.budget);
  }

  // The first `limit` events, as a live stream's first page is, within the hard cap, and within `bound` (UTF-8, P5 O7 M4)
  // for a bounded read.
  private firstEvents(limit: number, bound: number | null): SessionEvent[] {
    let bytes = 0;
    let utf8 = 0;
    let end = 0;
    while (end < this.delivered.length && end < limit) {
      bytes += this.sizeOf(end);
      if (bytes > this.budget.hard) break;
      if (bound !== null && (utf8 += this.utf8SizeOf(end)) > bound) break;
      end += 1;
    }
    return this.delivered.slice(0, end);
  }
}

// perf-under-load M12 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, DL-52): a quiet follow under its own
// class name, so a heap snapshot's owners (M1's *owners* diagnostic, scripts/heap-owners.mjs) count the quiet follows,
// which the engine host lets go once their session is unshown, apart from the ones that send events. Nothing else.
export class QuietFollow extends Follow {
  constructor(options: Omit<FollowOptions, 'quiet'>) {
    super({ ...options, quiet: true });
  }
}
