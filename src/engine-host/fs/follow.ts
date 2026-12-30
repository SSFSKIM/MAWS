// Following one transcript (C4 execution document, M3; residue *Tail strategy*): the `fs` `FileReader` the chain
// follower reads through, and `Follow`, which wires one `ChainFollower` to the host's events — its batches go out as
// `session.eventBatch` for the app session, its states as `fs.followState` — and answers the snapshot command. A followed
// session is poked by the watcher and by the service's reconcile timer.
// The history is held, not broadcast (docs/doperpowers/plans/2026-10-30-long-transcript-window.md): what the backfill
// delivers is not sent until the follow first reaches `following`, and then only its newest window goes out as batches;
// what is appended after goes out as it comes. Every answer is a window of the history, so no answer and no burst
// carries a long session's whole history over the host's one ordered socket. A quiet follow (a session a live process
// writes, read only for its older pages) emits nothing at all.
// The transcript index (docs/doperpowers/specs/2026-12-12-transcript-index-design.md): a follow holds an index of what
// it delivered (follow-index.ts) and no log (M2 for history follows, M4 for every other); each answer and its first
// window are placed over the index and read from their rows' bytes. A log (follow-log.ts) is kept only where no index is
// (test support's oracle, IX-18's fallback) and beside it under the shadow check (follow-shadow.ts).
// Read-only: files are opened with flag 'r' only, one open per stat or read, and every size and inode comes from
// `fstat` on the opened handle; no descriptor is held between reads, so a rename-over or a relocation shows as an inode
// change at the next poke.
import { open, type FileHandle } from 'node:fs/promises';
import type { SessionEvent } from '@shared/graph/events';
import { HISTORY_WINDOW_BUDGET, ofMessage, type PlacementList, type WindowBudget } from '@shared/graph/history-window';
import type { AgentId, AppSessionId, EventId, MessageUuid, ParentToolUseId, SessionId } from '@shared/graph/ids';
import { HostCommandError, type HostEmit } from '@shared/host/runtime';
import { isMessageTool } from '@shared/owner/message-call';
import { count } from '@shared/perf/counters';
import type { SubagentLookup } from './backfill';
import type { CheckpointOptions } from './fold-checkpoint';
import { ChainFollower, type ChainFollowerOptions, type FileReader, type FileStat, type FollowerEvent, type FollowRest, type FollowState, type LastWord, type ReloadReport, type WakeReport } from './chain-follower';
import { errorClass } from './error-class';
import { FollowIndex, jsonFloor, type IndexedFollow, type PinBudget } from './follow-index';
import { FollowLog } from './follow-log';
import { outcomeOf, readKind, Shadow, type Outcome, type Sent, type ShadowMode, type ShadowOutcome } from './follow-shadow';
import { agentSliceOf, messageOf, notThrough, SEAM, SEAM_READING, type HistoryPage, type HistoryRequest } from './history-answer';
import { NOT_READY, RowReadError, type AnswerReading, type ReadStats } from './index-pages';
import type { PageCache } from './page-cache';
import { UuidKeys } from './row-columns';
import { isMissing } from './sidecars';
import { TranscriptIndex, type IndexReport, type TranscriptIndexOptions } from './transcript-index';

// How long a read waits for a fresh follower's backfill before answering: long enough that a transcript of up to a few
// hundred MB answers its window at once (a 625 MB one reads through in 1.7 s on an M-series Mac), well inside the
// host protocol's 10 s deadline. A backfill still running answers an empty page; its window then arrives as
// `session.eventBatch`.
export const SNAPSHOT_WAIT_MS = 2_000;
const READ = Symbol('the follow has read its file (RW5, `unreadSeam`)');
// RW5: how often a cursor's look that settled nothing (it failed, or the file ended inside a line) is made again before the
// cursor is answered from what is read (`unreadSeam`). The pager asks once a second, and gives up after 30 (older.ts)
const LOOK_RETRIES = 5;
const BATCH_EVENTS = 500; // session.eventBatch's bound (its schema's max)
// A first window that could not be read is read again after this, doubling up to the most (`readWindow`)
const WINDOW_RETRY_MS = 100;
const WINDOW_RETRY_MAX_MS = 5_000;
// §5's retry bounded (2026-12-15): a first window not read within this is let go and read again (`abandonWindow`)
const WINDOW_WAIT_MAX_MS = 60_000;
// An answer the file refused (IX-26) is tried again after this, doubling up to the most, for as long as a reader waits
// on a page not ready (the renderer's BACKFILL_WAIT_MS), and its state said again once it is given (`refusedAnswer`)
const REFUSED_RETRY_MS = 250;
const REFUSED_RETRY_MAX_MS = 5_000;
const REFUSED_RETRY_FOR_MS = 60_000;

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

  async stat(): Promise<FileStat | null> {
    const file = await this.open();
    if (file === null) return null;
    try {
      const info = await file.stat({ bigint: true });
      this.expectedIno = Number(info.ino);
      return {
        dev: Number(info.dev), ino: this.expectedIno, size: Number(info.size),
        birthtimeNs: String(info.birthtimeNs), mtimeNs: String(info.mtimeNs), ctimeNs: String(info.ctimeNs),
      };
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
  checkpoint?: CheckpointOptions;
  resume?: ChainFollowerOptions['resume'];
  storeFailed?: ChainFollowerOptions['storeFailed'];
  onLoad?: ChainFollowerOptions['onLoad'];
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
  placesOnly?: { message?: MessageUuid }; // no live window to prime
  quiet?: boolean; // emits neither batches nor states: a live session's history, read for its older pages
  window?: WindowBudget; // tests' smaller pages; absent, HISTORY_WINDOW_BUDGET
  startAt?: number; // a tail-first read's first line (tail-first.ts): the follow reads from there, not the file's start
  // The transcript index (docs/doperpowers/specs/2026-12-12-transcript-index-design.md): an occurrence table filled as
  // events are delivered, which answers every read and holds no log (M2, M4). Absent or false, no index and a log, which
  // answers every read as before the index: test support's oracle (B-14), and IX-18's follow for a session whose index
  // threw twice. Under `shadow` the follow keeps both, answers and sends from its log, and compares the index's (§9)
  index?: boolean | TranscriptIndexOptions;
  shadow?: ShadowMode;
  // M2: the service's page cache (page-cache.ts), which a follow with an index reads first and fills (Design §5)
  cache?: PageCache;
  // IX-30: the budget the first windows' pins share (follow-index.ts); absent, one of its own with no bound
  pins?: PinBudget;
  // M2, a released history follow's wake (Design §6): what each wake did; and the agent listing caught up, which a drain
  // waits on before it maps a row while the follow has slept since the listing was last caught up (IX-29), or for a reload
  // a page's failed check asked for (the panel's sweep#5), and before a load folds its suffix (SB-4; null: nothing to wait for)
  onWake?: (report: WakeReport & { ms: number }) => void;
  prepareWake?: () => Promise<void> | null;
  // M2 (§10): a reload outside a wake, with its cause, so the diagnostics name it a rebuild (a wake's names its own)
  onRebuild?: (report: ReloadReport) => void;
  // IX-18 from M2: the index of a follow that holds no log threw and was let go; the follow can answer nothing more, so
  // its owner stops it and reads it again
  onIndexLost?: () => void;
  // IX-35 (b): a first window that cannot be sent as the oracle would send it (its file gone, or an occurrence it needs
  // lost to a replacement with no payload left to send it from): the follow sends nothing of it and its owner stops it and
  // starts a fresh one, which reads the file anew; no index fault, so no IX-18 fallback is owed for it
  onRestart?: () => void;
  // IX-35 (b), bounded: this follow is one its owner started afresh, its first window not yet sent since. A file found gone
  // at its first window's commit does not restart it again: the window is committed as read, the oracle's end for a file
  // that went (its log's window sent, then `following`, a missing file waiting, following)
  afresh?: boolean;
  // IX-35: the first window went out (from the pin, or read and committed): the owner's count of restarts starts over
  onWindowSent?: () => void;
  onPrimed?: () => void; // stored index §8: a proactive show can have no client read to time
  // RW5: the owner's poke of this follow, for a seam that must look at the file (`unreadSeam`): the service's, its agent
  // listing caught up first (FsService.pokeFollows), so a child's lifecycle is not folded before its meta is listed.
  // Absent, the follower is poked directly
  look?: () => void;
}

/** What one read of a follow did (§10's `reads`): the bytes read from the file to answer, whence, and whether it waited for a wake. */
export interface AnswerInfo {
  bytesRead: number;
  from: 'log' | 'index' | 'cache';
  waited: boolean;
  // under the shadow check (Design §9): whether the index's answer to this read was compared and matched the log's,
  // differed, or was not compared (not ready, a reload running; or the follow stopped meanwhile). Absent outside it
  shadow?: ShadowOutcome;
}

export { messageOf, SEAM_READING, UNKNOWN_CURSOR, type HistoryPage, type HistoryRequest } from './history-answer';
export type { FollowRest } from './chain-follower';
export { IndexShadowError, type ShadowMode, type ShadowOutcome } from './follow-shadow';

// The events of one agent and its parent's reports on it, with the parent's own exits (history-answer.ts
// `agentSliceAt`): the newest of the agent's own within `hard` (null: none, for a live stream's page).
export function agentSlice(events: readonly SessionEvent[], agentId: AgentId, hard: number | null = HISTORY_WINDOW_BUDGET.hard): SessionEvent[] {
  return agentSliceOf(events, agentId, hard);
}

export class Follow {
  private readonly options: FollowOptions;
  private loading = false;
  private prefix?: ReadStats['prefix'];
  private serviceAppended = false;
  readonly appSessionId: AppSessionId;
  readonly agentId: AgentId | null;
  readonly started: Promise<void>; // the backfill: resolves once the follower first reports following (or an error)
  private readonly follower: ChainFollower;
  private readonly budget: WindowBudget;
  // The index path (follow-index.ts), while the follow's index stands; null without one, once stopped, or let go (IX-18)
  private indexed: FollowIndex | null;
  // The log (follow-log.ts): kept by a follow with no index, and beside the index under the shadow check (Design §1)
  private readonly logged: FollowLog | null;
  private readonly shadow: Shadow | null;
  // Stage 2 (B-13): what a follow that sends events sends is placed and materialised from its index, not cut from a log:
  // a follow with an index that is not quiet, its sends compared with the log's under the shadow check
  private indexSends: boolean;
  // The index's sends held while its first window is placed (§5's pin): the window goes out first, then these in order
  private held: Sent[] | null = null;
  private lastState: object | null = null; // the state last said (`refusedAnswer` says it again)
  private refusedRetry: ReturnType<typeof setTimeout> | null = null;
  // the first window out (`held` let go: sent, or nothing to hold it for) or the follow stopped: what `answerable` waits on
  private windowOut!: () => void;
  private readonly windowSent = new Promise<void>((resolve) => (this.windowOut = resolve));
  private heldBytes = 0; // what `held` holds, by jsonFloor: at most the hard window budget (§5's retry, 2026-12-15)
  private windowAbandoned = false; // past a bound: nothing more is held, and nothing held goes out (`abandonWindow`)
  private windowTimer: ReturnType<typeof setTimeout> | null = null; // IX-35: the first window's deadline, while it is read
  private shadowFailure: unknown = null; // a send that differed under the `throw` check, thrown by the next answer
  private phase: FollowState = 'backfilling';
  private backfilled = false; // first reached `following`: the log is history, and the follow emits from now on
  // RW5: the one look at the file a seam asked for while the follower's reading held no record of it (`unreadSeam`), until
  // it ends with records read or a new page's ask replaces it: the number of syncs begun when it was asked, so any numbered
  // past it stat'ed the file after the ask; and how many looks before it settled nothing
  private look: { after: number; retries: number } | null = null;
  private stopped = false;

  constructor({ resume, ...options }: FollowOptions) {
    this.options = options;
    this.loading = resume !== undefined;
    if (resume && (!options.index || options.shadow !== undefined || options.agent !== null || options.startAt !== undefined)) {
      throw new Error('only an indexed session follow can load a checkpoint');
    }
    this.appSessionId = options.appSessionId;
    this.agentId = options.agent?.agentId ?? null;
    this.budget = options.window ?? HISTORY_WINDOW_BUDGET;
    // M2b: the index numbers its source rows by the follower's own keys for their uuids, so each uuid is held once
    // The prepared index accepts K-17 deliveries at the call, but stays behind the first-read gate
    // until the resolver has checked the file. No prefix event enters the pin (SB-4).
    const keys = resume?.keys ?? (options.index ? new UuidKeys() : undefined);
    const index = resume?.index ?? (options.index ? new TranscriptIndex({ ...(options.index === true ? {} : options.index), keys }) : null);
    const prefixEnd = resume?.end;
    const host: IndexedFollow = {
      place: options.placesOnly?.message,
      follower: () => this.follower,
      reader: options.reader,
      budget: this.budget,
      sessionId: options.sessionId,
      stopped: () => this.stopped,
      backfilled: () => this.backfilled,
      // a page whose rows failed B-8 with the epoch unmoved owes the follower a reload of that reading, made by the next
      // sync of an awake follow, a pending sleep's drain included; one told once it is dormant is owed to the wake, whose
      // own sync is that reload, the agent listing caught up first (the confirming review's R4; IX-29)
      invalidated: (epoch) => void this.follower.invalidate(epoch),
    };
    // §5's pin: a follow that sends events, for its first window; and a tail-first read's (`startAt`), for its tail window
    // (2026-12-15), given back once that is answered
    this.indexed = index === null ? null : new FollowIndex(host, index, options.cache ?? null, !options.quiet || options.startAt !== undefined, options.pins);
    this.logged = index === null || options.shadow !== undefined ? new FollowLog(this.budget, options.sessionId) : null;
    this.shadow = index !== null && options.shadow !== undefined ? new Shadow(options.shadow) : null;
    this.indexSends = index !== null && !options.quiet;
    this.follower = new ChainFollower(
      options.reader,
      options.sessionId,
      options.agent,
      (event) => {
        if (this.stopped) return;
        switch (event.t) {
          case 'events':
            this.delivered(event.events);
            return;
          case 'state':
            this.stateChanged(event);
            return;
          case 'facts':
            return; // the watcher's re-summary carries head and tail facts to main
        }
      },
      {
        subagents: options.subagents,
        holders: options.holders,
        pinned: options.pinned,
        runs: options.runs,
        isOwnRecord: options.isOwnRecord,
        ...(options.startAt !== undefined && { startAt: options.startAt }),
        resume,
        storeFailed: options.storeFailed,
        onLoad: (report) => {
          this.loading = false;
          this.prefix = { end: prefixEnd!, report };
          options.onLoad?.(report);
        },
        ...(options.checkpoint && { checkpoint: {
          ...options.checkpoint, index: () => this.transcriptIndex, shadow: options.shadow !== undefined, service: () => this.serviceAppended,
        } }),
        // through this follow, so a stop lets the index go
        ...(index !== null && { index: { add: (event, origin) => this.guarded((indexed) => indexed.record(event, origin)), endBatch: () => this.guarded((indexed) => indexed.index.endBatch()), reloaded: (same) => this.guarded((indexed) => indexed.repointed(same)) } }),
        ...(this.logged === null && { keepDelivered: false }), // M2: no second list of every event (K-2) beside an index
        ...(keys && { keys }),
        reloaded: (reload) => this.options.onRebuild?.(reload),
        woke: (report) => {
          if (!this.stopped) this.options.onWake?.(report);
        },
        ...(options.prepareWake && { listing: options.prepareWake }),
      },
    );
    this.started = this.follower.start();
    // a first read that ended without its `following` (every read interrupted, or failed) gives its pin back now: the
    // window is read from its rows when a later read reaches `following` (IX-30)
    void this.started.then(() => {
      if (!this.backfilled) this.indexed?.unpin();
    });
  }

  // Events the follower delivered: into the log a follow keeps, and out as batches once the backfill is done
  private delivered(events: SessionEvent[]): void {
    this.logged?.push(events);
    if (!this.backfilled || this.options.quiet) return;
    for (let i = 0; i < events.length; i += BATCH_EVENTS) this.send({ name: 'session.eventBatch', payload: { appSessionId: this.appSessionId, events: events.slice(i, i + BATCH_EVENTS) } });
  }

  private stateChanged(event: Extract<FollowerEvent, { t: 'state' }>): void {
    // IX-18: losing the only index on the supplied exit queues recovery, but the first
    // 'following' arrives synchronously. Keep deliveries behind the backfill gate and
    // announce no chain without its window. Only the owner's stop may still go out.
    if (!this.backfilled && this.indexed === null && this.logged === null && event.state !== 'stopped') return;
    this.phase = event.state;
    // The backfill is done: its newest window goes out, once, before the state that says so (K-19)
    if (event.state === 'following' && !this.backfilled) {
      this.backfilled = true;
      const logged = this.logged;
      if (logged !== null && !this.options.quiet) for (const events of batches(logged.events.slice(logged.windowStart()))) this.logSend(this.batch(events));
      const indexed = this.indexed;
      if (indexed !== null) this.firstFollowing(indexed);
    }
    if (this.options.quiet) return;
    this.lastState = {
      appSessionId: this.appSessionId,
      agentId: this.agentId,
      state: event.state,
      chainLength: event.chainLength,
      leafUuid: event.leafUuid,
      gap: event.gap,
      skippedLines: event.skippedLines,
      message: event.message,
    };
    this.send({ name: 'fs.followState', payload: this.lastState });
  }

  // The panel's scalpel-3#2: an answer not ready because the file refused its rows' read (IX-26) changes nothing this
  // follow reports, so a reader waiting on a page not ready has no sign to ask again at. The answer is tried again here,
  // backing off, while a reader may still wait; once it is given, the follow's state is said again (the sign; a reload or
  // a stop under it says its own). A follow that reports no state (quiet) has no reader waiting on one.
  private refusedAnswer(indexed: FollowIndex, request: HistoryRequest, count: number, complete: boolean): void {
    if (this.options.quiet || this.refusedRetry !== null || this.stopped) return;
    const until = performance.now() + REFUSED_RETRY_FOR_MS;
    let wait = REFUSED_RETRY_MS;
    const attempt = () => {
      this.refusedRetry = setTimeout(() => {
        void (async () => {
          let given: boolean;
          try {
            given = (await indexed.answer(request, count, complete)) !== NOT_READY;
          } catch (error) {
            given = false;
            if (error instanceof RowReadError && !this.stopped && this.indexed === indexed && performance.now() + wait < until) {
              wait = Math.min(wait * 2, REFUSED_RETRY_MAX_MS);
              attempt();
              return;
            }
          }
          this.refusedRetry = null;
          // not ready for another cause (a reload, which says its own state) or refused past the wait: nothing said
          if (given && !this.stopped && this.indexed === indexed && this.lastState !== null) this.send({ name: 'fs.followState', payload: this.lastState });
        })();
      }, wait);
    };
    attempt();
  }

  // B-13 and §5 at the first `following`, from the index. A follow that sends events places its first window over the
  // occurrences delivered by then and sends it now, from its pin, before the `following` (and the pin is given back); one
  // the pin cannot give (refused a pin, IX-30, or its first read ended without `following`) is read from its rows, and
  // every send waits behind it until it is out (`readWindow`). Then the newest window enters the cache (`prime`).
  private firstFollowing(indexed: FollowIndex): void {
    if (this.options.placesOnly) return;
    if (!this.indexSends) {
      indexed.prime((run) => {
        const answer = this.answering(indexed, run);
        if (this.options.onPrimed) void answer.then((page) => {
          if (!this.stopped && page !== NOT_READY && page.complete) this.options.onPrimed?.();
        }, () => {});
        return answer;
      }, this.prefix);
      return;
    }
    const cut = indexed.index.occurrences;
    this.held = []; // until the window is out: a window that cannot be placed (the index let go) holds them for the stop
    this.heldBytes = 0;
    let window: SessionEvent[] | null;
    try {
      window = indexed.firstWindow(cut);
    } catch (error) {
      this.letGo(indexed, error, 'answer');
      return;
    }
    indexed.unpin();
    if (window === null) {
      // an occurrence lost to a replacement before this first `following` has no row to read it back from, and the pin
      // did not keep it: the window the oracle sends cannot be sent, so the follow starts afresh before announcing it
      // (IX-35 (b); the panel's gap-sweep#1)
      if (indexed.index.lost > 0) {
        this.restartWindow(indexed, 'lost');
        return;
      }
      void this.readWindow(indexed, cut);
      return;
    }
    this.held = null;
    this.windowOut();
    this.prefix = undefined;
    for (const events of batches(window)) this.indexSend(this.batch(events));
    indexed.prime((run) => this.answering(indexed, run));
    this.options.onWindowSent?.();
  }

  // The first window read from its rows, at the count its `following` came at, and sent with what waited behind it (§5 as
  // amended). IX-35 (a): each attempt runs on the follower's queue, its read and its commit one step, so no delivery,
  // sync or reload falls between the window read and the sends that go out behind it; until the commit the follow's index
  // answers nothing (`indexAnswer`: not ready), so no answer is served ahead of the window. A read that fails (the file
  // refused it, or the rows failed their check, B-8, which has the follower reload) is read again once the follower's
  // queued work is through and after a wait from WINDOW_RETRY_MS doubling to WINDOW_RETRY_MAX_MS, logged once and counted
  // (`fs.index.window.retry`). Its exits:
  // - the rows failing their check on a second reading of the file (an epoch other than the first failure's) is the same
  //   window failing on two readings, an index fault, which takes IX-18's path (`fs.index.window.fault`). Only a read of
  //   the rows that failed counts: an attempt a reload under way left unread is no reading;
  // - its file gone, found by a sync or by the stat each commit is preceded by (bytes read through a handle still open
  //   after the file went are no window to send): IX-35 (b), the follow starts afresh (`restartWindow`); once only: a
  //   follow already started afresh (`afresh`) commits what it read, the oracle's end for a file that went, and a window
  //   it cannot read keeps the deadline's bound;
  // - IX-35's deadline, WINDOW_WAIT_MAX_MS from the first attempt, armed now and cleared at the commit or the stop, and what
  //   waits behind it past the hard window budget (`send`): §5's bounds (2026-12-15), IX-18's path (`abandonWindow`). An
  //   attempt that ends after the deadline commits nothing.
  // A follow stopped first sends its `stopped` and none of what waited, as one stopped during its first read. A reload
  // since keeps the positions below the count (B-9), what it lost left out.
  private async readWindow(indexed: FollowIndex, cut: number): Promise<void> {
    this.windowTimer = setTimeout(() => this.abandonWindow(indexed, 'expired'), WINDOW_WAIT_MAX_MS);
    const waiting = () => !this.stopped && this.held !== null && !this.windowAbandoned && this.indexed === indexed;
    let wait = WINDOW_RETRY_MS;
    let failedAt: number | null = null; // the epoch of the reading whose rows first failed their check
    let told = false;
    for (;;) {
      const stats: ReadStats = { bytesRead: 0, prefix: this.prefix };
      const outcome = await this.follower.onQueue(async (): Promise<'gone' | 'retry' | 'absent' | 'lost' | 'sent'> => {
        if (!waiting()) return 'gone';
        // asked on every attempt: a reload since the last (a row rewritten under its uuid while the window was read back)
        // may have lost an occurrence below the cut, which the pin no longer holds and no row reads back; the window read
        // now would leave it out, so the follow starts afresh rather than send a partial window (the high-rung review)
        if (lostBelow(indexed, cut)) return 'lost';
        const page = await this.answering(indexed, () => indexed.window(cut, stats));
        if (!waiting()) return 'gone';
        if (page === NOT_READY) return 'retry';
        const there = await this.follower.present().catch(() => null); // a stat refused: read again, as a row refused
        if (there === null) return 'retry';
        if (!there && this.options.afresh !== true) return 'absent';
        if (!waiting()) return 'gone';
        this.clearWindowTimer();
        this.prefix = undefined;
        this.flushHeld(page.events);
        indexed.prime((run) => this.answering(indexed, run));
        this.options.onWindowSent?.();
        return 'sent';
      });
      if (outcome === 'gone' || outcome === 'sent') return;
      if (outcome === 'absent' || outcome === 'lost') {
        this.restartWindow(indexed, outcome);
        return;
      }
      const failed = stats.failedAt;
      if (failed !== undefined && failedAt !== null && failed !== failedAt) {
        this.clearWindowTimer();
        count('fs.index.window.fault');
        try {
          this.letGo(indexed, new Error('the first window failed on two readings of the file'), 'answer');
        } catch (error) {
          this.shadowFailure ??= error; // the check on in a test: thrown by the next answer
        }
        return;
      }
      failedAt ??= failed ?? null;
      if (!told) console.error('[fs] transcript index: a first window could not be read; its sends wait until it is');
      told = true;
      count('fs.index.window.retry');
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.all([this.follower.settled(), new Promise((resolve) => (timer = setTimeout(resolve, wait)))]);
      clearTimeout(timer);
      wait = Math.min(wait * 2, WINDOW_RETRY_MAX_MS);
      if (!waiting()) return;
      if (this.follower.absent && this.options.afresh !== true) {
        this.restartWindow(indexed, 'absent');
        return;
      }
    }
  }

  private clearWindowTimer(): void {
    if (this.windowTimer === null) return;
    clearTimeout(this.windowTimer);
    this.windowTimer = null;
  }

  // §5's retry past a bound (2026-12-15; IX-35's deadline): what waited behind the window is let go unsent and nothing
  // more is held, the index is let go (its pin and cache entries with it) and the follow is read again by its owner as
  // IX-18 reads one (`letGo`: a history follow's re-read, FOLLOW_RELEASED for one that sends events), which sends afresh;
  // counted (`fs.index.window.overflow`, `fs.index.window.expired`) and logged once.
  private abandonWindow(indexed: FollowIndex, bound: 'overflow' | 'expired'): void {
    if (this.windowAbandoned || this.stopped || this.indexed !== indexed) return;
    this.windowAbandoned = true;
    this.clearWindowTimer();
    this.held = []; // not null: until the stop, a send is dropped rather than sent ahead of the window
    this.heldBytes = 0;
    this.shadow?.sendsAbandoned();
    count(`fs.index.window.${bound}`);
    console.error(`[fs] transcript index: a first window not sent: ${bound === 'overflow' ? 'what waited behind it passed the hard window budget' : `not read within ${WINDOW_WAIT_MAX_MS / 1_000} s`}; read again`);
    try {
      this.letGo(indexed, new Error(`the first window ${bound === 'overflow' ? 'held past the hard budget' : 'not read in time'}`), 'answer');
    } catch (error) {
      this.shadowFailure ??= error; // the check on in a test: thrown by the next answer
    }
  }

  // IX-35 (b): a first window that cannot be sent as the oracle sends it (its file gone, `absent`; or an occurrence it needs
  // lost with no payload left, `lost`) is not sent and not repaired in place: nothing of it goes out, nothing more is held,
  // the index is let go, and the owner stops the follow and starts a fresh one (`onRestart`), which reads the file anew and
  // resets what the service keeps per follow (its workflow deliveries among it). Counted (`fs.index.window.absent`,
  // `fs.index.window.lost`) and logged once. Under the shadow the log answers and sends as before; the index's sends are
  // no longer compared.
  private restartWindow(indexed: FollowIndex, cause: 'absent' | 'lost'): void {
    if (this.windowAbandoned || this.stopped || this.indexed !== indexed) return;
    this.windowAbandoned = true;
    this.clearWindowTimer();
    count(`fs.index.window.${cause}`);
    console.error(`[fs] transcript index: a first window not sent: ${cause === 'absent' ? 'its file is gone' : 'an occurrence it needs was lost'}; followed afresh`);
    this.indexed = null;
    indexed.close();
    this.shadow?.sendsAbandoned();
    if (this.logged !== null) {
      this.indexSends = false;
      this.held = null;
      this.windowOut();
      return;
    }
    this.held = []; // not null: until the stop, a send is dropped rather than sent ahead of the window
    this.heldBytes = 0;
    queueMicrotask(() => this.options.onRestart?.());
  }

  // The first window's batches, then every send that waited behind it, in order
  private flushHeld(window: readonly SessionEvent[]): void {
    const held = this.held ?? [];
    this.held = null;
    this.windowOut();
    this.heldBytes = 0;
    for (const events of batches(window)) this.indexSend(this.batch(events));
    for (const sent of held) this.indexSend(sent);
  }

  private batch(events: SessionEvent[]): Sent {
    return { name: 'session.eventBatch', payload: { appSessionId: this.appSessionId, events } };
  }

  // One send: the log's (a follow with no index, and the shadow's, served), and the index's (held while its first window is
  // placed; compared with the log's under the shadow check)
  private send(sent: Sent): void {
    if (this.logged !== null) this.logSend(sent);
    if (!this.indexSends) return;
    if (this.held === null) this.indexSend(sent);
    else if (sent.name === 'fs.followState' && (sent.payload as { state: FollowState }).state === 'stopped') {
      // stopped while its first window is placed: nothing held goes out (the window never will), the stop does
      this.held = null;
      this.windowOut();
      this.shadow?.sendsAbandoned();
      this.indexSend(sent);
    } else if (!this.windowAbandoned) {
      this.held.push(sent);
      this.heldBytes += jsonFloor(sent.payload);
      const indexed = this.indexed;
      if (this.heldBytes > this.budget.hard && indexed !== null) this.abandonWindow(indexed, 'overflow');
    }
  }

  private logSend(sent: Sent): void {
    this.options.emit(sent.name, sent.payload as never);
    this.shadow?.logSent(sent);
  }

  private indexSend(sent: Sent): void {
    if (this.shadow === null) {
      this.options.emit(sent.name, sent.payload as never);
      return;
    }
    try {
      this.shadow.indexSent(sent);
    } catch (error) {
      this.shadowFailure ??= error; // a difference the `throw` check found in a send: the next answer throws it
    }
  }

  // A dormant follow is poked by nothing (B-10): what a watcher or a timer asks of it is let go, and its wake reads it. A
  // poke told before the follow went dormant (a sleep behind queued work) is let go once it is.
  poke(): Promise<void> {
    return this.follower.poke();
  }

  // W7: the contest ended; a branch held back while it lasted is folded in (ChainFollower.refold). Owed while dormant.
  refold(): Promise<void> {
    return this.holderChanged(true);
  }

  // K-10: the session's holder changed, told once: `gone`, its holder went (a refold), else a poke. While dormant it is
  // owed, kept in order and made at the wake as the call it was (IX-14); so is one told after a sleep was asked.
  holderChanged(gone: boolean): Promise<void> {
    return this.follower.holderChanged(gone ? 'refold' : 'poke');
  }

  /**
   * M2, release (Design §6): a follow with an index goes dormant, keeping its index and its resolver's state. Its cache
   * entries go, its index gives back the slack its growth left, and nothing is sent. The panel's sweep#2: the follower
   * sleeps once the work already told it is through (ChainFollower.sleep, §6's one writer), so a read or a holder change
   * already asked for (a reconcile's poke, a reload under way) runs first with the follow awake, and nothing reads while it
   * is dormant. Then `confirm`, the owner's word that it still wants the follow asleep (asked at that moment: its session
   * may have been shown or left interest meanwhile); `slept`, once it is. Its pages read off the queue finish as they are.
   * True when it is dormant now or will be once the queued work is through, unless `confirm` says otherwise then; false
   * when it cannot (no index, stopped, not awake, not through its first read).
   */
  sleep(confirm: () => boolean = () => true, slept?: () => void): boolean {
    const indexed = this.indexed;
    if (indexed === null || this.stopped || !this.backfilled) return false;
    return this.follower.sleep(
      () => this.indexed === indexed && !this.stopped && confirm(),
      () => {
        indexed.slept();
        slept?.();
      },
    );
  }

  // A sleep asked and waiting on the follower's queued work (`sleep`)
  get sleeping(): boolean {
    return this.follower.sleeping;
  }

  /**
   * M2, a wake (Design §6): marked waking at the call, before any await, so the budget never drops a follow a request is
   * waiting on; then the follower's drain, one sync and each owed holder change (ChainFollower.wake), which tells what it
   * did (`onWake`). Answers once the wake's work is done (at once for a follow that is not dormant or waking).
   */
  async wake(): Promise<void> {
    await this.follower.wake();
  }

  // Every byte the follower has read of the file so far (a read again's `bytesRead`, §10)
  get bytesRead(): number {
    return this.follower.readSoFar;
  }

  get rest(): FollowRest {
    return this.follower.rest;
  }

  // Board 940 (§4): the session the transcript's last word says its conversation continues in, or null.
  successor(): SessionId | null {
    return this.follower.successor();
  }

  lastWord(): LastWord {
    return this.follower.lastWord();
  }

  // Events the follow carries beside the transcript's own (a workflow run's progress snapshot), delivered and sent like
  // the follower's, at the call (K-17): into the index with no row (K-4), and behind anything the index holds back
  deliver(events: SessionEvent[]): void {
    if (this.stopped || events.length === 0) return;
    this.serviceAppended = true; // SB-2: what the service delivered cannot be folded from the file
    for (const event of events) this.guarded((indexed) => indexed.record(event, null));
    this.guarded((indexed) => indexed.index.endBatch());
    this.delivered(events);
  }

  // A call into the index from delivery (an occurrence, a batch's end, B-9's re-pointing at a reload): one that throws
  // lets the index go (IX-18) unless the check is on outside a test launch's counted shadow
  private guarded(call: (indexed: FollowIndex) => void): void {
    const indexed = this.indexed;
    if (indexed === null) return;
    try {
      call(indexed);
    } catch (error) {
      this.letGo(indexed, error, 'delivery');
    }
  }

  // IX-18 while answering: a follow that holds no log answers from its index, and an index that throws there (anything
  // but a host command's own refusal, an unknown cursor, or the file refusing a read) is let go as one that throws in
  // delivery is; the request is then not ready (B-12)
  private async answering<T>(indexed: FollowIndex, call: () => T | Promise<T>, refused?: () => void): Promise<T | typeof NOT_READY> {
    try {
      return await call();
    } catch (error) {
      if (error instanceof HostCommandError) throw error;
      if (error instanceof RowReadError) {
        count('fs.index.unreadable'); // the file refused the read: not ready, and nothing let go
        refused?.();
        return NOT_READY;
      }
      this.letGo(indexed, error, 'answer');
      return NOT_READY;
    }
  }

  // An index that threw is let go (IX-18), unless the check is on outside a test launch's counted shadow, which throws to
  // the test
  // the line says where and the error's class, never its text (B-17; the panel's scalpel-5#1): an error's message may carry
  // what it was given, a transcript's text among it
  private letGo(indexed: FollowIndex, error: unknown, where: 'delivery' | 'answer'): void {
    if (indexed.index.checking && this.options.shadow !== 'count') throw error;
    if (this.indexed !== indexed) return; // already let go
    this.indexed = null;
    indexed.close();
    count('fs.index.dropped');
    console.error(`[fs] transcript index let go ${where === 'delivery' ? 'taking an event' : 'answering'}: ${errorClass(error)}`);
    this.shadow?.dropped();
    // under the shadow the log's sends are what went out: with no index, nothing more is compared or held for it
    if (this.logged !== null) {
      this.indexSends = false;
      this.held = null;
      this.windowOut();
    }
    // IX-18 from M2: with no log to answer from, the follow is stopped and read again by its owner (out of the delivery
    // or the answer this call is inside); a first window still waiting never goes out, so what waited behind it is let go
    // and nothing more is held until the stop (§5's retry bounded, 2026-12-15: a delivery that let the index go and goes
    // on sending holds nothing, never past the budget)
    if (this.logged === null && this.held !== null) {
      this.windowAbandoned = true;
      this.held = [];
      this.heldBytes = 0;
    }
    if (this.logged === null) queueMicrotask(() => this.options.onIndexLost?.());
  }

  // X9: a reconciled delivery list may be missing rows even after the reload has ended.
  get forPlaces() {
    if (this.stopped || this.loading || !this.backfilled || !this.indexed || this.follower.epoch > 0 || this.follower.reloading) return null;
    return { follower: this.follower, index: this.indexed.index, pages: this.indexed.pagesOf() };
  }

  // The transcript index (its spec, M1a), or null when this follow builds none or was stopped
  get transcriptIndex(): TranscriptIndex | null {
    return this.loading ? null : this.indexed?.index ?? null;
  }

  // The index's report (B-16), with the rows and state of the follower it reads through; null without an index
  indexReport(): IndexReport | null {
    return this.loading ? null : this.indexed?.report() ?? null;
  }

  // A read: from the index (M2, M4), or from the log a follow with no index keeps (history-answer.ts). Until the backfill
  // is done it holds no history yet: an empty page (`notThrough`). Under the shadow check the same read is answered from
  // the index too and the two are compared before the log's is served (`shadowPage`).
  // M2 (IX-5): a dormant follow is woken by the read; what it can answer from the index as it stood it answers at once
  // (`early`), and the rest waits for the wake as a read waits for a first read, then is not ready (B-12).
  async snapshot(request: HistoryRequest = {}, info?: AnswerInfo): Promise<HistoryPage> {
    this.shadowThrows();
    const early = this.early(request);
    if (!early) {
      if (info) info.waited = true;
      if (!(await this.awake())) return notThrough(request.before ?? null);
    }
    const logged = this.logged;
    if (logged === null) return this.indexAnswer(request, info);
    if (info) info.from = 'log';
    // IX-27: the shadow waits out a reload running at the call as its index does, and compares the two at the cut taken
    // after the wait; with none running, both are cut at the call (§6's Order)
    const until = performance.now() + SNAPSHOT_WAIT_MS;
    if (this.shadow !== null && this.follower.reloading) await this.reloadEnded(until);
    const cut = logged.length;
    const complete = this.phase === 'following';
    const backfilled = this.backfilled;
    const served = outcomeOf(() => (backfilled ? logged.answer(request, cut, complete, null) : notThrough(request.before ?? null)));
    if (this.shadow !== null) {
      const outcome = await this.shadowPage(this.shadow, logged, request, cut, complete, backfilled, until);
      if (info) info.shadow = outcome;
    }
    if ('refused' in served) throw served.refused;
    return served.value;
  }

  // The answer of a follow that holds no log (its spec, §4 and §5), in B-12's shapes when it cannot answer yet: the empty
  // incomplete page naming the same cursor (a first read not through, a reload running past the wait, rows moved twice
  // under the read, an index let go).
  // §6's Order: the answer is cut at the call, its occurrence count and `complete` fixed before any await, so what is
  // delivered after the call (the service's own events, K-17) is not in it. IX-27: one asked while a reload runs waits for
  // it to end, as long as a read waits for a first read (SNAPSHOT_WAIT_MS), and is cut then; one a reload began under
  // waits for that reload the same way and is answered at its own cut, against the rows the reload left (the positions
  // below the cut stand; what it lost is left out, B-9). Past the wait it is not ready, and the reload's `following`
  // brings its reader back.
  private async indexAnswer(request: HistoryRequest, info: AnswerInfo | undefined): Promise<HistoryPage> {
    // IX-35 (a): a follow that sends events answers nothing ahead of its first window: until its sends are committed (or
    // the follow is replaced) its index is not ready, as a first read not through is not
    if (this.held !== null) return notThrough(request.before ?? null);
    const until = performance.now() + SNAPSHOT_WAIT_MS;
    const stats: ReadStats = { bytesRead: 0, prefix: this.prefix };
    if (this.follower.reloading) await this.reloadEnded(until);
    const indexed = this.indexed;
    // and again after the wait: the reload waited out may have been the first read's, its window held since (the
    // high-rung review)
    if (indexed === null || !this.backfilled || this.follower.reloading || this.held !== null) return notThrough(request.before ?? null);
    const count = indexed.index.occurrences;
    const complete = this.phase === 'following';
    // the reading the cut is placed against, and its one retry (§6), shared by every ask of this answer below
    const reading: AnswerReading = { epoch: this.follower.epoch, moved: false };
    const priming = indexed.primingFor(request, count, reading.epoch);
    if (priming !== null) await this.primed(indexed, priming);
    for (;;) {
      if (this.stopped || this.indexed !== indexed || this.held !== null) return notThrough(request.before ?? null);
      let refused = false;
      const page = await this.answering(indexed, () => indexed.answer(request, count, complete, stats, reading), () => (refused = true));
      // a follow stopped meanwhile (a rebind, a release, an unfollow), or whose index was let go, holds none of what was
      // read: the page is another follow's history now, and answered as a stopped follow answers (the panel's gap-sweep#1)
      if (this.stopped || this.indexed !== indexed) return notThrough(request.before ?? null);
      if (page === NOT_READY && !reading.moved && this.reloadUnder(until)) {
        await this.reloadEnded(until);
        // the reload is through: the same cut, against its rows, as the answer's one retry; a second move is not ready
        if (!this.follower.reloading && this.follower.epoch !== reading.epoch) continue;
      }
      if (info) {
        info.bytesRead = stats.bytesRead;
        info.from = stats.bytesRead === 0 && (stats.cacheHits ?? 0) > 0 ? 'cache' : 'index'; // `cache` only when the cache answered
      }
      if (page === NOT_READY && refused) this.refusedAnswer(indexed, request, count, complete);
      if (page !== NOT_READY) this.prefix = undefined;
      return page === NOT_READY ? notThrough(request.before ?? null) : page;
    }
  }

  // A reload began under a read that is not ready, with time left to wait for it (one that swaps the rows is asked again
  // at the same cut; one abandoned leaves it not ready)
  private reloadUnder(until: number): boolean {
    return (this.follower.reloading || this.phase === 'reloading') && performance.now() < until;
  }

  // IX-27: while a reload runs, until it ends or `until` passes. A reload abandoned (its read cut short on every attempt)
  // leaves the state `reloading` with nothing running until the next sync, and is answered as it stands
  private async reloadEnded(until: number): Promise<void> {
    while (this.phase === 'reloading' && !this.stopped) {
      const left = until - performance.now();
      if (left <= 0) return;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = await Promise.race([this.follower.settled().then(() => false), new Promise<boolean>((resolve) => (timer = setTimeout(() => resolve(true), left)))]);
      clearTimeout(timer);
      if (late || (this.phase === 'reloading' && !this.follower.reloading)) return;
    }
  }

  // Whether `request` can be answered now (Design §6's order): always when awake; while dormant or waking, only what lies
  // below the dormant end (FollowIndex.early). A dormant follow is woken here, at the request, before any await.
  private early(request: HistoryRequest): boolean {
    if (this.follower.rest === 'awake') return true;
    void this.wake();
    return this.indexed?.early(request) ?? false;
  }

  // Waits for the newest window's priming (§5), as long as a read waits for a first read (SNAPSHOT_WAIT_MS): a priming
  // whose rows do not come back in that time (a read the file holds up) leaves the answer to read them itself, uncached,
  // and every read after it while it stays held, which waits no more for it
  private async primed(indexed: FollowIndex, priming: Promise<unknown>): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = await Promise.race([priming.then(() => false), new Promise<boolean>((resolve) => (timer = setTimeout(() => resolve(true), SNAPSHOT_WAIT_MS)))]);
    clearTimeout(timer);
    if (late) indexed.overdue(priming);
  }

  // Waits for a wake under way, as long as a read waits for a first read (SNAPSHOT_WAIT_MS); whether it is done
  private async awake(): Promise<boolean> {
    if (this.follower.rest !== 'waking') return true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([this.follower.wake(), new Promise((resolve) => (timer = setTimeout(resolve, SNAPSHOT_WAIT_MS)))]);
    clearTimeout(timer);
    return this.rest === 'awake'; // read again: the wake may have ended in the wait
  }

  // UX wave, ticket 777: where a live launch's history meets this transcript's (history-answer.ts `placeSeam`); null when
  // no message is before the seam, or the backfill is not done (the log is no history yet).
  // M2: while dormant or waking it is answered at once when a message of the launch is found below the dormant end, and
  // otherwise waits for the wake, then is SEAM_READING (B-12); one that holds no log answers from its index, waiting out a
  // reload as a read does (IX-27).
  // `again`, the journal read anew: a seam that waited places itself by the journal as it stands after the wait (the
  // panel's scalpel-2#1), since a message the launch wrote meanwhile may be in both the stream and what the wake read;
  // null from it, which cannot place the seam, answers null.
  // RW5: `page`, the ask a live page's own (`first`), or the host's ask again for a cursor it issued on SEAM_READING
  // (`older`, ipc.ts `beforeReading`): what a look found is the answer of the asks after it, never of a new page's
  async seamCursor(journal: readonly MessageUuid[], info?: AnswerInfo, again?: () => Promise<readonly MessageUuid[] | null>, page: 'first' | 'older' = 'first'): Promise<EventId | null> {
    this.shadowThrows();
    if (!this.backfilled) return null;
    const logged = this.logged;
    if (info) info.from = logged !== null ? 'log' : 'index'; // a seam reads no row: placed over the log, or the index alone
    // the launch journal sampled again after any wait, the seam placed over both samples: a journal is the launch's first
    // page and its rolling ring, so a message the first held may have rolled out of the second (the confirming review's
    // R5), and a message the launch streamed while the wait brought it onto disk is in the second only
    const sampleAgain = async (): Promise<boolean> => {
      if (again === undefined) return true;
      const now = await again();
      if (now === null) return false;
      journal = [...new Set([...journal, ...now])];
      return true;
    };
    if (!this.seamEarly(journal)) {
      if (info) info.waited = true;
      if (!(await this.awake())) return SEAM_READING;
      if (!(await sampleAgain())) return null;
    }
    if (this.look !== null || this.follower.synced.records === 0) {
      const unread = this.unreadSeam(page);
      if (unread !== READ) return unread;
    }
    // a reload under way: waited out, and the journal sampled after it (the panel's scalpel-3#1); the index places the
    // seam only once the reload is through (`seam`: not ready while one runs)
    if ((logged === null || this.shadow !== null) && this.follower.reloading) {
      await this.reloadEnded(performance.now() + SNAPSHOT_WAIT_MS);
      if (!(await sampleAgain())) return null;
    }
    if (logged === null) {
      const indexed = this.indexed;
      // an event follow the history reuses places no seam ahead of its first window (IX-35 (a); the high-rung review)
      if (indexed === null || this.held !== null) return SEAM_READING;
      const seam = await this.answering(indexed, () => indexed.seam(journal, indexed.index.occurrences));
      return seam === NOT_READY ? SEAM_READING : seam;
    }
    const cut = logged.length;
    const served = logged.seam(journal, cut);
    const shadow = this.shadow;
    if (shadow !== null) {
      const indexed = this.indexed;
      let outcome: ShadowOutcome;
      if (this.stopped) outcome = 'skip'; // as `shadowPage`
      else if (indexed === null) outcome = shadow.lost('the seam');
      else {
        const seam = outcomeOf(() => indexed.seam(journal, cut));
        outcome = 'value' in seam && seam.value === NOT_READY ? shadow.notReady() : shadow.judge('the seam', { value: served }, seam);
      }
      if (info) info.shadow = outcome;
    }
    return served;
  }

  // RW5, discovery is not a continuation: a follow whose reading holds no record of its file (its first read found no file,
  // or no record written whole in it) holds no history, but that is "nothing before the seam" only while the file still holds nothing. One
  // written since may be under a read now that began before it was (the service's poke on its listing, stat'ed before
  // the rest was written), or not looked at yet; a seam placed over what is read so far would tell the window no earlier
  // messages exist, or place the seam for good (the host keeps a placed seam for its cursor) before what was written
  // after it. So a page's seam asks for one look at the file and is SEAM_READING, at once, until a sync the follower began
  // after the ask has ended: the live page is never held for a read, and the host's cursor asks again (ipc.ts
  // `beforeReading`). Only the follower stats and reads the file, on its queue, so no ask waits on the disk and none moves
  // the reader's picture of which file it reads (FsFileReader's replacement check). The look is the owner's poke (`look`:
  // behind the agent listing), and any sync begun after the ask serves it, whatever asked for it.
  // - A new page's ask (`first`) shares a look whose sync has not begun, and replaces any other: that one's stat may be
  //   older than what was written before this page's seam. The cursors of the pages before wait for the later look too.
  // A cursor's ask again (`older`), once a sync begun after the look has ended:
  // - with records in the reading: the follow is read (READ), and the seam is placed as any;
  // - with none: there is none before the seam, for every cursor of the look, which stays theirs;
  // - failed, or ended inside a line still being written: it says nothing of what the file holds, so the file is looked at
  //   again, LOOK_RETRIES times (a file that stays unreadable is then answered from what was read, as a first read that
  //   failed is: none before the seam);
  // - cut short on every attempt (or the follow stopped): not read through, so reading still, and looked at again.
  private unreadSeam(page: 'first' | 'older'): typeof SEAM_READING | typeof READ | null {
    const { begun, last, records, open } = this.follower.synced;
    const look = this.look;
    if (look === null) return records > 0 ? READ : this.lookAgain();
    if (page === 'first' && begun > look.after) return this.lookAgain();
    if (last === null || last.seq <= look.after) return SEAM_READING; // its sync is not through yet
    if (last.outcome === 'interrupted' || last.outcome === 'stopped') return this.lookAgain(look.retries);
    const unsettled = last.outcome === 'failed' || (last.outcome === 'complete' && open);
    if (unsettled && look.retries < LOOK_RETRIES) return this.lookAgain(look.retries + 1);
    if (records === 0) return null;
    this.look = null;
    return READ;
  }

  private lookAgain(retries = 0): typeof SEAM_READING {
    this.look = { after: this.follower.synced.begun, retries };
    if (this.options.look !== undefined) this.options.look();
    else void this.follower.poke();
    return SEAM_READING;
  }

  /**
   * Whether the history before `cursor` (an answer's `earlier`) holds a message the agent sent the person with a message
   * tool, which the window whose cursor it is does not show. A call a rewind abandoned or the tool refused counts too: the
   * index holds neither beside the call. False for a cursor this follow does not hold.
   */
  messageBefore(cursor: EventId): boolean {
    if (this.stopped || this.loading) return false;
    const [id, past] = cursor.startsWith(SEAM) ? [cursor.slice(SEAM.length) as EventId, 1] : [cursor, 0];
    const logged = this.logged;
    if (logged !== null) {
      const end = logged.events.findLastIndex((event) => event.id === id);
      return end >= 0 && logged.events.slice(0, end + past).some((event) => (event.kind === 'tool.use' || event.kind === 'subagent.message') && event.agentId === null && event.parentToolUseId === null && isMessageTool(event.toolName));
    }
    const end = this.indexed?.index.position(id);
    return end !== undefined && this.indexed!.index.messageBefore(end + past);
  }

  private seamEarly(journal: readonly MessageUuid[]): boolean {
    if (this.follower.rest === 'awake') return true;
    void this.wake();
    return this.indexed?.seamEarly(journal) ?? false;
  }

  // The answer from the index alone (its spec, §4 and §5): what M2 serves, and what a test reads directly. Null when the
  // index cannot answer yet (B-12: a reload runs, or moved the rows twice under the read) or this follow has none.
  async indexSnapshot(request: HistoryRequest = {}): Promise<HistoryPage | null> {
    const indexed = this.indexed;
    if (indexed === null) return null;
    if (!this.backfilled) return notThrough(request.before ?? null);
    const page = await indexed.answer(request, indexed.index.occurrences, this.phase === 'following');
    return page === NOT_READY ? null : page;
  }

  // The shadow check of one read (Design §9): the index's answer, taken at the same cut, against the log's under the
  // rule for the lost. One the index cannot give because a reload runs is counted apart and not compared (IX-17).
  // A reload begun under the index's read is waited for as `indexAnswer` waits, and the index asked again at the same cut.
  private async shadowPage(shadow: Shadow, logged: FollowLog, request: HistoryRequest, cut: number, complete: boolean, backfilled: boolean, until: number): Promise<ShadowOutcome> {
    const what = readKind(request);
    if (this.stopped) return 'skip'; // stopped (a release, a rebind, an unfollow): its log and index let go, nothing to compare
    const indexed = this.indexed;
    if (indexed === null) return shadow.lost(what); // let go by IX-18
    let answered: Outcome<HistoryPage | typeof NOT_READY>;
    const reading: AnswerReading = { epoch: this.follower.epoch, moved: false }; // one retry, as `indexAnswer`'s
    for (;;) {
      try {
        answered = { value: backfilled ? await indexed.answer(request, cut, complete, undefined, reading) : notThrough(request.before ?? null) };
      } catch (error) {
        answered = error instanceof RowReadError ? { value: NOT_READY } : { refused: error }; // the file refused the read: not ready, as an answer would be
      }
      if (this.stopped || !('value' in answered) || answered.value !== NOT_READY || reading.moved || !this.reloadUnder(until)) break;
      await this.reloadEnded(until);
      if (this.stopped || this.follower.reloading || this.follower.epoch === reading.epoch) break;
    }
    if (this.stopped) return 'skip'; // the log is let go: nothing to compare with
    if ('value' in answered && answered.value === NOT_READY) return shadow.notReady();
    return shadow.judge(what, outcomeOf(() => (backfilled ? logged.answer(request, cut, complete, indexed.index) : notThrough(request.before ?? null))), answered);
  }

  // A send that differed under the `throw` check, thrown to the test by the next answer asked (a send is made inside the
  // follower's delivery, which a throw there would turn into the follow's `error`)
  private shadowThrows(): void {
    const failure = this.shadowFailure;
    if (failure === null) return;
    this.shadowFailure = null;
    throw failure;
  }

  get backfillDone(): boolean {
    return this.backfilled;
  }

  /**
   * Settles once a read can be answered from this follow: its first read over and, for one that sends events, its first
   * window out (IX-35 (a): until then its answers are not ready), or the follow stopped. What a tail-first read races
   * (the panel's scalpel-4#3); rejects as `started` does.
   */
  get answerable(): Promise<void> {
    return this.started.then(() => (this.held === null || this.stopped ? undefined : this.windowSent));
  }

  // Every event delivered so far, in order, for a follow that keeps its log (the oracle's, the shadow's; a test's checks).
  // None for a follow that holds an index and no log
  get log(): readonly SessionEvent[] {
    return this.logged?.events ?? [];
  }

  /** Every occurrence's placement fields, in order: from the log a follow keeps, or its index's (`mapTail`'s scan). */
  placed(): PlacementList {
    if (this.loading) return { length: 0, at: () => undefined };
    return this.logged?.events ?? this.indexed?.fields() ?? { length: 0, at: () => undefined };
  }

  // 2026-11-24, tail-first (tail-first.ts): the newest window of a follow that read the transcript from `startAt`, when
  // it is the window the read from the file's start answers, else null (the next rung, or that read). It is when the
  // tail holds what the window's mapping reads before it: whole turns, a whole turn before the first of them (the
  // mapping's context, warmed), every record in the window rooted in what was read (none branched from, or rewound to,
  // before the tail, whatever restarted the chain since), the message each of its rewinds names, the tool use of each
  // result and the start of each task it reports, and a chain that says whether the transcript's end gets the
  // synthesised exit. Cron history needs the whole log, so the page carries none.
  // Stage 2: placed and materialised from the index, as any newest window is (a tail's reader is frozen at its stat, so
  // nothing reloads under it and nothing is lost)
  async tailWindow(): Promise<HistoryPage | null> {
    if (!this.backfilled || this.phase !== 'following') return null;
    const logged = this.logged;
    if (logged === null) return this.indexTailWindow();
    const events = logged.events;
    const start = logged.windowStart();
    const served = this.tailHolds(events, start) ? { events: events.slice(start), complete: false, ...(start > 0 && { earlier: events[start]!.id }), provisional: true as const } : null;
    // the shadow (Design §9): the index's tail window, from the same reading, compared with the log's (not once stopped)
    if (this.shadow !== null && !this.stopped) {
      let indexed: Outcome<HistoryPage | null>;
      try {
        indexed = { value: await this.indexTailWindow() };
      } catch (error) {
        indexed = { refused: error };
      }
      if (!this.stopped) this.shadow.judge('the tail window', { value: served }, indexed);
    }
    return served;
  }

  // From the pin the read kept (2026-12-15), with no read of its rows; from its rows when the pin was refused or does not
  // hold the window
  private async indexTailWindow(): Promise<HistoryPage | null> {
    const indexed = this.indexed;
    if (indexed === null || indexed.index.lost > 0) {
      indexed?.unpin();
      return null;
    }
    const count = indexed.index.occurrences;
    const pinned = indexed.tailWindow(count);
    if (pinned !== null) {
      if (!this.tailHolds(indexed.fields(), pinned.start)) return null;
      return { events: pinned.events, complete: false, ...(pinned.start > 0 && pinned.events.length > 0 && { earlier: pinned.events[0]!.id }), provisional: true };
    }
    // read back from its rows: the window's alone, as the pin's is placed; no cron history, which the tail does not send
    // and whose older rows would only be one more read to fail (the panel's scalpel-4#2)
    const page = await this.answering(indexed, () => indexed.window(count, undefined, false));
    if (page === NOT_READY || this.stopped || this.indexed !== indexed) return null;
    if (!this.tailHolds(indexed.fields(), count - page.events.length)) return null;
    return { events: page.events, complete: false, ...(page.earlier !== undefined && { earlier: page.earlier }), provisional: true };
  }

  // `tailWindow`'s test over the placement fields of the window starting at `start`
  private tailHolds(events: PlacementList, start: number): boolean {
    const end = events.length;
    if (start >= end || events.at(start)!.kind !== 'turn.started') return false; // no turn, or one cut at the hard cap: longer than the tail
    // the tail's first turn may begin before it: a whole one before the window is two starts
    let starts = 0;
    for (let i = 0; i < start && starts < 2; i++) if (events.at(i)!.kind === 'turn.started') starts += 1;
    if (starts < 2) return false;
    const first = messageOf(events.at(start)!);
    const firstAt = first === null ? null : this.follower.offsetOf(first);
    if (firstAt === null || this.follower.unrootedAt() >= firstAt) return false;
    if (!this.follower.chainOpensTurn()) return false;
    const tools = new Set<string>();
    for (let i = 0; i < end; i++) {
      const event = events.at(i)!;
      if (event.kind === 'tool.use' && event.toolUseId != null) tools.add(event.toolUseId);
    }
    for (let i = start; i < end; i++) {
      const event = events.at(i)!;
      if (event.kind === 'boundary.rewind') {
        const target = event.targetMessageUuid as MessageUuid;
        let held = false;
        for (let j = 0; j < end && !held; j++) held = ofMessage(events.at(j)!, target);
        if (!held) return false;
      }
      if ((event.kind === 'task.notification' || event.kind === 'tool.result') && event.toolUseId != null && !tools.has(event.toolUseId)) return false;
    }
    return true;
  }

  get state(): FollowState {
    return this.phase;
  }

  // `message` goes out with the `stopped` state (FOLLOW_RELEASED for a release).
  stop(message: string | null = null): void {
    if (this.stopped) return;
    this.follower.stop(message); // reports `stopped` through the sink before the gate closes
    this.stopped = true;
    this.clearWindowTimer();
    if (this.refusedRetry !== null) clearTimeout(this.refusedRetry);
    this.refusedRetry = null;
    const indexed = this.indexed;
    this.indexed = null; // a stopped follow holds nothing (the index's spec, Design §6)
    indexed?.close();
    this.held = null;
    this.windowOut();
    this.logged?.clear();
  }
}

// Whether an occurrence below `count` is lost (a first window placed over them cannot be read back whole)
const lostBelow = (indexed: FollowIndex, count: number): boolean => {
  const index = indexed.index;
  if (index.lost === 0) return false;
  for (let p = 0; p < count; p++) if (index.lostAt(p)) return true;
  return false;
};

// A delivery's events in `session.eventBatch`'s bounds
function batches(events: readonly SessionEvent[]): SessionEvent[][] {
  const out: SessionEvent[][] = [];
  for (let i = 0; i < events.length; i += BATCH_EVENTS) out.push(events.slice(i, i + BATCH_EVENTS));
  return out;
}

// perf-under-load M12 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, DL-52): a quiet follow under its own
// class name, so a heap snapshot's owners (M1's *owners* diagnostic, scripts/heap-owners.mjs) count the quiet follows,
// which the engine host lets go once their session is unshown, apart from the ones that send events. Nothing else.
export class QuietFollow extends Follow {
  constructor(options: Omit<FollowOptions, 'quiet'>) {
    super({ ...options, quiet: true });
  }
}
