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
import { EVENT_KINDS, type SessionEvent } from '@shared/graph/events';
import { eventBytes, eventUtf8Bytes, HISTORY_WINDOW_BUDGET, historyWindowStart, ofMessage, type PlacementList, type WindowBudget } from '@shared/graph/history-window';
import type { AgentId, AppSessionId, EventId, MessageUuid, ParentToolUseId, SessionId } from '@shared/graph/ids';
import { HostCommandError, type HostEmit } from '@shared/host/runtime';
import { count } from '@shared/perf/counters';
import type { SubagentLookup } from './backfill';
import { ChainFollower, type ChainFollowerOptions, type DeliveryOrigin, type FileReader, type FollowState, type LastWord, type OwedCall, type ReloadReport, type WakeReport } from './chain-follower';
import { agentSliceOf, messageOf, notThrough, pageOf, pastLost, pastLostAnswer, placeAnswer, placeSeam, SEAM, SEAM_READING, type HistoryPage, type HistoryRequest, type HistoryView } from './history-answer';
import { IndexPages, NOT_READY, RowReadError, type ReadStats } from './index-pages';
import type { PageCache } from './page-cache';
import { errorClass } from './error-class';
import { UuidKeys } from './row-columns';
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
  // as events are delivered, beside the log. Every answer is still the log's; under `shadow` each is also read from the
  // index and compared (M1b)
  index?: boolean | TranscriptIndexOptions;
  shadow?: ShadowMode;
  // M2: the service's page cache (page-cache.ts), which a follow with an index reads first and fills (Design §5)
  cache?: PageCache;
  // M2, a released history follow's wake (Design §6): what each wake did, and the wait its catch-up makes on the agent
  // listing when it has appended bytes to map (null: none to wait for)
  onWake?: (report: WakeReport & { ms: number }) => void;
  prepareWake?: () => Promise<void> | null;
  // M2 (§10): a reload outside a wake, with its cause, so the diagnostics name it a rebuild
  onRebuild?: (report: ReloadReport) => void;
  // IX-18 from M2: the index of a follow that holds no log threw and was let go; the follow can answer nothing more, so
  // its owner stops it and reads it again
  onIndexLost?: () => void;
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

/** One read's shadow comparison (§10's `reads[].shadow`; the panel's gap-sweep#5). */
export type ShadowOutcome = 'match' | 'mismatch' | 'skip';

/**
 * A follow with an index at rest (the transcript index's spec, Design §6): `awake` (reading, following or reloading as its
 * state says), `dormant` (released, its index kept, poked by nothing, its holder changes owed), `waking` (a request or
 * a show took it; its wake's work runs on the follower's queue).
 */
export type FollowRest = 'awake' | 'dormant' | 'waking';

export { messageOf, SEAM_READING, UNKNOWN_CURSOR, type HistoryPage, type HistoryRequest } from './history-answer';

// The events of one agent and its parent's reports on it, with the parent's own exits (history-answer.ts
// `agentSliceAt`): the newest of the agent's own within `hard` (null: none, for a live stream's page).
export function agentSlice(events: readonly SessionEvent[], agentId: AgentId, hard: number | null = HISTORY_WINDOW_BUDGET.hard): SessionEvent[] {
  return agentSliceOf(events, agentId, hard);
}

/**
 * The shadow check (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, Design §9 and B-15): a follow with an
 * index answers every read both ways and compares the two as JSON text, serving the log's. `throw`: a difference throws
 * (unit tests); `count`: it is counted and logged by kind and id only (B-17), as in a test launch.
 */
export type ShadowMode = 'throw' | 'count';

/** The shadow check found the index's answer other than the log's: what was read and where they part, never text (B-17). */
export class IndexShadowError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IndexShadowError';
  }
}

type Outcome<T> = { value: T } | { refused: unknown };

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
  private pages: { index: TranscriptIndex; pages: IndexPages } | null = null; // `pagesOf`'s
  private phase: FollowState = 'backfilling';
  // the newest window entering the cache at the first read's end (§5), with the cut and epoch it was placed at; the same
  // newest window asked meanwhile waits for it (`indexAnswer`)
  private priming: Promise<void> | null = null;
  private primedAt: { count: number; epoch: number } | null = null;
  private primingOverdue: Promise<void> | null = null; // that priming, once one read's wait for it ran out
  private heldReport: { index: TranscriptIndex; revision: number; follower: number; report: IndexReport } | null = null; // `indexReport`'s, while it stands
  private backfilled = false; // first reached `following`: the log is history, and the follow emits from now on
  private stopped = false;
  // M2 (IX-5): whether this follow keeps the log. A quiet follow with an index holds the index and no log, unless the
  // shadow check keeps both; every other follow keeps the log, as before the index
  private readonly logged: boolean;
  private readonly cache: PageCache | null;
  private readonly cacheId: number;
  private restState: FollowRest = 'awake';
  private dormantEnd = 0; // the occurrence count when it went dormant: positions below it are final (K-7)
  private readonly owed: OwedCall[] = []; // holder changes told while dormant, in order, never merged (IX-14)
  private waking: Promise<void> | null = null;
  private sleepAsked = false; // a sleep waits on the follower's queue (`sleep`)
  private owedInvalidate: number | null = null; // a page's failed check while dormant: the epoch it saw (`invalidated`)

  constructor(private readonly options: FollowOptions) {
    this.appSessionId = options.appSessionId;
    this.agentId = options.agent?.agentId ?? null;
    this.budget = options.window ?? HISTORY_WINDOW_BUDGET;
    // M2b: the index numbers its source rows by the follower's own keys for their uuids, so each uuid is held once
    const keys = options.index ? new UuidKeys() : undefined;
    this.index = options.index ? new TranscriptIndex({ ...(options.index === true ? {} : options.index), keys }) : null;
    this.logged = this.index === null || options.shadow !== undefined || !options.quiet;
    this.cache = this.index === null ? null : (options.cache ?? null);
    this.cacheId = this.cache?.newFollow() ?? 0;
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
              this.primeCache();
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
      {
        subagents: options.subagents,
        holders: options.holders,
        pinned: options.pinned,
        runs: options.runs,
        isOwnRecord: options.isOwnRecord,
        ...(options.startAt !== undefined && { startAt: options.startAt }),
        // through this follow, so a stop lets the index go
        ...(this.index && { index: { add: (event, origin) => this.record(event, origin), endBatch: () => this.guarded((index) => index.endBatch()), reloaded: (same) => this.repointed(same) } }),
        ...(!this.logged && { keepDelivered: false }), // M2: no second list of every event (K-2) beside an index
        ...(keys && { keys }),
        reloaded: (reload) => {
          if (this.restState !== 'waking') this.options.onRebuild?.(reload); // a wake's own reload is named by the wake
        },
      },
    );
    this.started = this.follower.start();
  }

  // A dormant follow is poked by nothing (B-10): what a watcher or a timer asks of it is let go, and its wake reads it. A
  // poke queued before the follow went dormant (a sleep behind queued work) is let go when its turn comes.
  poke(): Promise<void> {
    if (this.restState === 'dormant') return Promise.resolve();
    return this.follower.poke(() => this.restState !== 'dormant');
  }

  // W7: the contest ended; a branch held back while it lasted is folded in (ChainFollower.refold). Owed while dormant.
  refold(): Promise<void> {
    return this.holderChanged(true);
  }

  // K-10: the session's holder changed, told once: `gone`, its holder went (a refold), else a poke. While dormant it is
  // owed, kept in order and replayed at the wake as the call it was (IX-14); so is one queued before the follow went
  // dormant whose turn comes after (a sleep behind queued work).
  holderChanged(gone: boolean): Promise<void> {
    const call: OwedCall = gone ? 'refold' : 'poke';
    if (this.restState === 'dormant') {
      this.owed.push(call);
      return Promise.resolve();
    }
    const admit = () => {
      if (this.restState !== 'dormant') return true;
      this.owed.push(call);
      return false;
    };
    return gone ? this.follower.refold(admit) : this.follower.poke(admit);
  }

  /**
   * M2, release (Design §6): a follow with an index goes dormant, keeping its index and its resolver's state. Its cache
   * entries go, its index gives back the slack its growth left, and nothing is sent. The panel's sweep#2: the change is
   * serialized with the follower's queue (§6's one writer), so a read or a holder change already queued (a reconcile's
   * poke, a reload under way) runs first with the follow awake, and nothing reads while it is dormant. Then `confirm`,
   * the owner's word that it still wants the follow asleep (asked at that moment: its session may have been shown or left
   * interest meanwhile); `slept`, once it is. Its pages read off the queue finish as they are.
   * True when it is dormant now or will be once the queued work is through, unless `confirm` says otherwise then; false
   * when it cannot (no index, stopped, not awake, not through its first read).
   */
  sleep(confirm: () => boolean = () => true, slept?: () => void): boolean {
    const index = this.index;
    if (index === null || this.stopped || this.restState !== 'awake' || !this.backfilled) return false;
    if (this.sleepAsked) return true;
    this.sleepAsked = true;
    let now = true;
    const commit = () => {
      this.sleepAsked = false;
      if (this.index !== index || this.stopped || this.restState !== 'awake' || !confirm()) {
        now = false;
        return;
      }
      this.restState = 'dormant';
      this.dormantEnd = index.occurrences;
      index.compact();
      this.follower.compact(); // the rows' columns too (M2b): a dormant index holds what it reports and no more
      this.cache?.dropFollow(this.cacheId);
      slept?.();
    };
    return this.follower.serialized(commit) ? now : true;
  }

  // A page read whose rows failed B-8 with the epoch unmoved asks the follower to sync (a reload). A dormant follow reads
  // nothing (B-10): one asked while it is dormant, or whose turn on the queue comes once it is (a read begun while awake),
  // is owed to the wake, which makes it after its own sync, the agent listing caught up (the confirming review's R4)
  private invalidated(epoch: number): void {
    const owe = () => {
      this.owedInvalidate = epoch;
      return false;
    };
    if (this.restState === 'dormant') owe();
    else void this.follower.invalidate(epoch, () => this.restState !== 'dormant' || owe());
  }

  // A sleep asked and waiting on the follower's queue (`sleep`)
  get sleeping(): boolean {
    return this.sleepAsked;
  }

  /**
   * M2, a wake (Design §6): marked waking at the call, before any await, so the budget never drops a follow a request is
   * waiting on; then one poke and each owed holder change on the follower's queue (ChainFollower.wake). Answers once
   * the wake's work is done (at once for a follow that is not dormant or waking).
   */
  wake(): Promise<void> {
    if (this.restState === 'waking') return this.waking!;
    if (this.restState !== 'dormant') return Promise.resolve();
    this.restState = 'waking';
    const started = performance.now();
    const owed = this.owed.splice(0);
    const invalidated = this.owedInvalidate ?? undefined;
    this.owedInvalidate = null;
    const done = this.follower.wake(owed, this.options.prepareWake, invalidated).then(
      (report) => {
        if (this.stopped || report === null) return;
        this.restState = 'awake';
        this.waking = null;
        this.options.onWake?.({ ...report, ms: Math.round(performance.now() - started) });
      },
      () => {
        // a wake that failed leaves the follow awake, its next poke reading on: never waking for good, which the budget
        // and the release both skip
        if (this.stopped) return;
        this.restState = 'awake';
        this.waking = null;
      },
    );
    this.waking = done;
    return done;
  }

  // Every byte the follower has read of the file so far (a read again's `bytesRead`, §10)
  get bytesRead(): number {
    return this.follower.readSoFar;
  }

  get rest(): FollowRest {
    return this.restState;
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
    this.guarded((index) => index.endBatch());
    this.send(events);
  }

  // One delivered event into the index. Nothing answers from the index yet (its spec, M1a and M1b), so an index that
  // cannot take an event is let go, said once and counted (IX-18), and the follow goes on from its log as before; under a
  // check it throws to the test instead, unless a test launch's shadow counts it (a shadow whose index was let go has
  // differed, and each answer after says so: `shadowLost`)
  private record(event: SessionEvent, origin: DeliveryOrigin | null): void {
    this.guarded((index) => {
      index.add(event, origin);
      // M2 (§5): what a follow that is not dormant delivers goes into the cache as it passes, once its first read is
      // through; a first read puts nothing (on a long transcript nearly all of it would be pushed out again), and its
      // newest window enters at its end (`primeCache`)
      if (this.cache !== null && this.restState === 'awake' && this.backfilled) this.cache.put(this.cacheId, index.occurrences - 1, event, this.chargeOf(index, index.occurrences - 1));
    });
  }

  // §5, at the first read's end: the newest window's events enter the cache, materialised as a first page's answer
  // materialises them (their rows read by range and checked); the answer itself goes nowhere. The cache is never the
  // truth, so one that cannot be read now simply leaves the window out. The same newest window asked meanwhile waits for
  // it (`priming`), so it takes the window from the cache rather than reading its rows a second time
  private primeCache(): void {
    const index = this.index;
    if (this.cache === null || index === null || this.restState !== 'awake') return;
    this.primedAt = { count: index.occurrences, epoch: this.follower.epoch };
    const priming = this.answering(index, () => this.pagesOf(index).answer({}, index.occurrences, { budget: this.budget, sessionId: this.options.sessionId, complete: true, backfilled: true }, { bytesRead: 0 })).then(
      () => undefined,
      () => undefined,
    );
    this.priming = priming;
    void priming.then(() => {
      if (this.priming === priming) this.priming = null;
      if (this.primingOverdue === priming) this.primingOverdue = null;
    });
  }

  // §5's charge: twice the source row's line, or twice the form's bytes for an event with no row
  private chargeOf(index: TranscriptIndex, p: number): number {
    const uuid = index.sourceOf(p);
    const row = uuid === null ? undefined : this.follower.rowOf(uuid);
    return 2 * (row?.length ?? index.formBytes(p));
  }

  // B-9 at a reload: the index points its occurrences at the fresh rows, counting what it lost, and the follow's cache
  // entries go (the rows' ranges are another reading's now)
  private repointed(same: (uuid: MessageUuid) => boolean): void {
    this.guarded((index) => {
      const before = index.lost;
      index.reloaded(same);
      if (index.lost > before) count('fs.index.lost', index.lost - before);
    });
    this.cache?.dropFollow(this.cacheId);
  }

  // A call into the index from delivery (an occurrence, a batch's end, B-9's re-pointing at a reload): one that throws
  // lets the index go (IX-18) unless the check is on outside a test launch's counted shadow
  private guarded(call: (index: TranscriptIndex) => void): void {
    const index = this.index;
    if (index === null) return;
    try {
      call(index);
    } catch (error) {
      this.letGo(index, error, 'delivery');
    }
  }

  // IX-18 while answering: a follow that holds no log answers from its index, and an index that throws there (anything
  // but a host command's own refusal, an unknown cursor, or the file refusing a read) is let go as one that throws in
  // delivery is; the request is then not ready (B-12)
  private async answering<T>(index: TranscriptIndex, call: () => T | Promise<T>): Promise<T | typeof NOT_READY> {
    try {
      return await call();
    } catch (error) {
      if (error instanceof HostCommandError) throw error;
      if (error instanceof RowReadError) {
        count('fs.index.unreadable'); // the file refused the read: not ready, and nothing let go
        return NOT_READY;
      }
      this.letGo(index, error, 'answer');
      return NOT_READY;
    }
  }

  // An index that threw is let go (IX-18), unless the check is on outside a test launch's counted shadow, which throws to
  // the test
  // the line says where and the error's class, never its text (B-17; the panel's scalpel-5#1): an error's message may carry
  // what it was given, a transcript's text among it
  private letGo(index: TranscriptIndex, error: unknown, where: 'delivery' | 'answer'): void {
    if (index.checking && this.options.shadow !== 'count') throw error;
    if (this.index !== index) return; // already let go
    this.index = null;
    this.pages = null;
    this.cache?.dropFollow(this.cacheId);
    count('fs.index.dropped');
    console.error(`[fs] transcript index let go ${where === 'delivery' ? 'taking an event' : 'answering'}: ${errorClass(error)}`);
    if (this.options.shadow) count('fs.index.shadowDiff');
    // IX-18 from M2: with no log to answer from, the follow is stopped and read again by its owner (out of the delivery
    // or the answer this call is inside)
    if (!this.logged) queueMicrotask(() => this.options.onIndexLost?.());
  }

  // The transcript index (its spec, M1a), or null when this follow builds none or was stopped
  get transcriptIndex(): TranscriptIndex | null {
    return this.index;
  }

  // The index's report (B-16), with the rows and state of the follower it reads through; null without an index
  indexReport(): IndexReport | null {
    const index = this.index;
    if (index === null) return null;
    // a report is taken once and again only when the index's revision or its follower's moves, so the budget's every pass,
    // and every probe line's `indexes`, costs nothing for an index that did not change: a dormant one (the branch's xhigh
    // review), and an awake one that read nothing since (the panel's sweep#6)
    const held = this.heldReport;
    if (held !== null && held.index === index && held.revision === index.revision && held.follower === this.follower.revision) return held.report;
    const report = index.report(this.follower.footprint());
    this.heldReport = { index, revision: index.revision, follower: this.follower.revision, report };
    return report;
  }

  // A read of the log: placed over it and cut from it (history-answer.ts). Until the backfill is done it holds no history
  // yet: an empty page (`notThrough`). Under the shadow check the same read is answered from the index too and the two
  // are compared before the log's is served (`shadowPage`).
  // M2 (IX-5): a follow that holds no log answers from its index (`indexAnswer`). A dormant follow is woken by the read;
  // what it can answer from the index as it stood it answers at once (`early`), and the rest waits for the wake as a
  // read waits for a first read, then is not ready (B-12).
  async snapshot(request: HistoryRequest = {}, info?: AnswerInfo): Promise<HistoryPage> {
    const early = this.early(request);
    if (!early) {
      if (info) info.waited = true;
      if (!(await this.awake())) return notThrough(request.before ?? null);
    }
    if (!this.logged) return this.indexAnswer(request, info);
    const cut = this.delivered.length;
    const complete = this.phase === 'following';
    const backfilled = this.backfilled;
    const served = outcomeOf(() => this.logAnswer(request, cut, complete, null));
    if (info) info.from = 'log';
    if (this.options.shadow && this.options.index) {
      const outcome = await this.shadowPage(request, cut, complete, backfilled);
      if (info) info.shadow = outcome;
    }
    if ('refused' in served) throw served.refused;
    return served.value;
  }

  // The answer of a follow that holds no log (its spec, §4 and §5), in B-12's shapes when it cannot answer yet: the empty
  // incomplete page naming the same cursor (a first read not through, a reload running, rows moved twice under the read,
  // an index let go)
  private async indexAnswer(request: HistoryRequest, info: AnswerInfo | undefined): Promise<HistoryPage> {
    const index = this.index;
    if (index === null || !this.backfilled) return notThrough(request.before ?? null);
    // §6's Order: the answer is cut when it is asked, its end and occurrence count fixed before any wait. A reload during
    // the wait keeps the table and re-points it (IX-8), and a let go drops it; either way the cut was taken against a table
    // that has moved since, so the answer is not ready, the difference IX-17 allows
    const count = index.occurrences;
    const complete = this.phase === 'following';
    const epoch = this.follower.epoch;
    // only the priming's own answer waits for it: the newest window, unbounded and with no seek, at the cut and epoch the
    // priming was placed at. Any other read names other rows and does not wait on these (the panel's scalpel-3#5, the
    // confirming review's R6)
    const primedAt = this.primedAt;
    const same = (request.before ?? null) === null && !request.agentId && request.limit == null && request.maxBytes == null && !request.seek && primedAt !== null && primedAt.count === count && primedAt.epoch === epoch;
    if (same && this.priming !== null && this.priming !== this.primingOverdue) {
      await this.primed(this.priming);
      if (this.index !== index || this.follower.epoch !== epoch) return notThrough(request.before ?? null);
    }
    const stats: ReadStats = { bytesRead: 0 };
    const page = await this.answering(index, () => this.pagesOf(index).answer(request, count, { budget: this.budget, sessionId: this.options.sessionId, complete, backfilled: true }, stats));
    // a follow stopped meanwhile (a rebind, a release, an unfollow), or whose index was let go, holds none of what was
    // read: the page is another follow's history now, and answered as a stopped follow answers (the panel's gap-sweep#1)
    if (this.stopped || this.index !== index) return notThrough(request.before ?? null);
    if (info) {
      info.bytesRead = stats.bytesRead;
      info.from = stats.bytesRead === 0 && (stats.cacheHits ?? 0) > 0 ? 'cache' : 'index'; // `cache` only when the cache answered
    }
    return page === NOT_READY ? notThrough(request.before ?? null) : page;
  }

  // Whether `request` can be answered now (Design §6's order): always when awake; while dormant or waking, only what lies
  // below the dormant end, which is final: a page before a cursor below it, whose sought message, if any, is found below
  // it. A dormant follow is woken here, at the request, before any await.
  private early(request: HistoryRequest): boolean {
    if (this.restState === 'awake') return true;
    void this.wake();
    const index = this.index;
    const before = request.before ?? null;
    if (index === null || before === null || request.agentId) return false;
    const p = index.position(before.startsWith(SEAM) ? before.slice(SEAM.length) : before);
    if (p === undefined || p >= this.dormantEnd) return false;
    if (request.seek) {
      const sought = index.firstMessage(request.seek);
      if (sought === -1 || sought >= this.dormantEnd) return false;
    }
    return true;
  }

  // Waits for the newest window's priming (§5), as long as a read waits for a first read (SNAPSHOT_WAIT_MS): a priming
  // whose rows do not come back in that time (a read the file holds up) leaves the answer to read them itself, uncached,
  // and every read after it while it stays held, which waits no more for it
  private async primed(priming: Promise<void>): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = await Promise.race([priming.then(() => false), new Promise<boolean>((resolve) => (timer = setTimeout(() => resolve(true), SNAPSHOT_WAIT_MS)))]);
    clearTimeout(timer);
    if (late && this.priming === priming) this.primingOverdue = priming;
  }

  // Waits for a wake under way, as long as a read waits for a first read (SNAPSHOT_WAIT_MS); whether it is done
  private async awake(): Promise<boolean> {
    if (this.restState !== 'waking') return true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([this.waking, new Promise((resolve) => (timer = setTimeout(resolve, SNAPSHOT_WAIT_MS)))]);
    clearTimeout(timer);
    return this.rest === 'awake'; // read again: the wake may have ended in the wait
  }

  // UX wave, ticket 777: where a live launch's history meets this transcript's (history-answer.ts `placeSeam`); null when
  // no message is before the seam, or the backfill is not done (the log is no history yet).
  // M2: while dormant or waking it is answered at once when a message of the launch is found below the dormant end, and
  // otherwise waits for the wake, then is SEAM_READING (B-12); one that holds no log answers from its index.
  // `again`, the journal read anew: a seam that waited places itself by the journal as it stands after the wait (the
  // panel's scalpel-2#1), since a message the launch wrote meanwhile may be in both the stream and what the wake read;
  // null from it, which cannot place the seam, answers null
  async seamCursor(journal: readonly MessageUuid[], info?: AnswerInfo, again?: () => Promise<readonly MessageUuid[] | null>): Promise<EventId | null> {
    if (!this.backfilled) return null;
    if (info) info.from = this.logged ? 'log' : 'index'; // a seam reads no row: placed over the log, or the index alone
    if (!this.seamEarly(journal)) {
      if (info) info.waited = true;
      if (!(await this.awake())) return SEAM_READING;
      if (again !== undefined) {
        const now = await again();
        if (now === null) return null;
        // both samples: a journal is the launch's first page and its rolling ring, so a message the first held may have
        // rolled out of the second (the confirming review's R5)
        journal = [...new Set([...journal, ...now])];
      }
    }
    if (!this.logged) {
      const index = this.index;
      if (index === null) return SEAM_READING;
      const seam = await this.answering(index, () => this.pagesOf(index).seam(journal, index.occurrences));
      return seam === NOT_READY ? SEAM_READING : seam;
    }
    const cut = this.delivered.length;
    const served = placeSeam(this.logView(cut, null), journal);
    if (this.options.shadow && this.options.index) {
      const index = this.index;
      let outcome: ShadowOutcome;
      if (index === null) outcome = this.shadowLost('the seam');
      else {
        const indexed = outcomeOf(() => this.pagesOf(index).seam(journal, cut));
        if ('value' in indexed && indexed.value === NOT_READY) {
          count('fs.index.shadowNotReady');
          outcome = 'skip';
        } else outcome = this.judge('the seam', { value: served }, indexed);
      }
      if (info) info.shadow = outcome;
    }
    return served;
  }

  private seamEarly(journal: readonly MessageUuid[]): boolean {
    if (this.restState === 'awake') return true;
    void this.wake();
    const index = this.index;
    if (index === null) return false;
    for (const uuid of journal) {
      const p = index.firstMessage(uuid);
      if (p !== -1 && p < this.dormantEnd) return true;
    }
    return false;
  }

  // The answer from the index alone (its spec, §4 and §5): what M2 serves, and what a test reads directly. Null when the
  // index cannot answer yet (B-12: a reload runs, or moved the rows twice under the read) or this follow has none.
  async indexSnapshot(request: HistoryRequest = {}): Promise<HistoryPage | null> {
    const index = this.index;
    if (index === null) return null;
    const page = await this.pagesOf(index).answer(request, index.occurrences, { budget: this.budget, sessionId: this.options.sessionId, complete: this.phase === 'following', backfilled: this.backfilled });
    return page === NOT_READY ? null : page;
  }

  // The answer from the log as it stood at `cut` events; with `lost`, under the rule for an index's lost occurrences
  // (B-9: cut over all of them with the index's kept sizes for the lost, which are then left out, and a page before a
  // cursor that would keep none of its events is the window before it, `pastLost`), the answer the index's is compared with
  private logAnswer(request: HistoryRequest, cut: number, complete: boolean, lost: TranscriptIndex | null): HistoryPage {
    if (!this.backfilled) return notThrough(request.before ?? null);
    const view = this.logView(cut, lost);
    const context = { budget: this.budget, sessionId: this.options.sessionId, complete };
    let placed = placeAnswer(view, request, context);
    let passedSought = false;
    if (lost !== null) {
      for (let next = pastLost(request, placed, (p) => lost.lostAt(p)); next !== null; next = pastLost(next.request, placed, (p) => lost.lostAt(p))) {
        passedSought ||= placed.sought?.at === 'page';
        placed = placeAnswer(view, next.request, context, next.at);
      }
    }
    placed = pastLostAnswer(placed, passedSought);
    const take = (positions: number[]) => (lost === null ? positions : positions.filter((p) => !lost.lostAt(p))).map((p) => this.delivered[p]!);
    return pageOf(placed, take(placed.shown), take(placed.crons));
  }

  // The log as a placement view of its first `cut` events
  private logView(cut: number, lost: TranscriptIndex | null): HistoryView {
    const delivered = this.delivered;
    const events: PlacementList = cut === delivered.length ? delivered : { length: cut, at: (i) => (i >= 0 && i < cut ? delivered[i] : undefined) };
    const firstWhere = (match: (event: SessionEvent) => boolean): number => {
      for (let i = 0; i < cut; i++) if (match(delivered[i]!)) return i;
      return -1;
    };
    const size = (i: number, utf8: boolean): number => {
      if (lost !== null && lost.lostAt(i)) {
        const kept = lost.sizesAt(i);
        return kept === undefined ? 0 : utf8 ? kept.utf8 : kept.json; // B-6
      }
      return utf8 ? this.utf8SizeOf(i) : this.sizeOf(i);
    };
    return {
      events,
      position: (id) => {
        const at = this.positions.get(id);
        if (at === undefined || at < cut) return at;
        for (let i = cut - 1; i >= 0; i--) if (delivered[i]!.id === id) return i; // delivered again since the cut
        return undefined;
      },
      firstMessage: (uuid) => firstWhere((event) => ofMessage(event, uuid)),
      firstOfAny: (uuids) => firstWhere((event) => {
        const uuid = messageOf(event);
        return uuid !== null && uuids.has(uuid);
      }),
      sizeOf: (i) => size(i, false),
      utf8SizeOf: (i) => size(i, true),
    };
  }

  // The index's reads, through this follow's reader and its follower's rows: one for the index's life, which learns how
  // far events pass their rows (its sizing steps)
  private pagesOf(index: TranscriptIndex): IndexPages {
    if (this.pages?.index !== index) {
      const pages = new IndexPages({
        index,
        reader: this.options.reader,
        rowOf: (uuid) => this.follower.rowOf(uuid),
        epoch: () => this.follower.epoch,
        reloading: () => this.follower.reloading,
        invalidate: (epoch) => this.invalidated(epoch),
        ...(this.cache !== null && { cache: this.cacheView(this.cache, index) }),
      });
      this.pages = { index, pages };
    }
    return this.pages.pages;
  }

  // The page cache as this follow's index reads it: what it materialises is kept only while it is awake and its rows are
  // the reading it was read from (a reload since lets the follow's entries go)
  private cacheView(cache: PageCache, index: TranscriptIndex): NonNullable<ConstructorParameters<typeof IndexPages>[0]['cache']> {
    return {
      get: (p) => cache.get(this.cacheId, p),
      put: (p, event, epoch) => {
        if (this.stopped || this.restState !== 'awake' || this.index !== index || epoch !== this.follower.epoch) return;
        cache.put(this.cacheId, p, event, this.chargeOf(index, p));
      },
    };
  }

  // The shadow check of one read (Design §9): the index's answer, taken at the same cut, against the log's under the
  // rule for the lost. One the index cannot give because a reload runs is counted apart and not compared (IX-17).
  private async shadowPage(request: HistoryRequest, cut: number, complete: boolean, backfilled: boolean): Promise<ShadowOutcome> {
    const what = readKind(request);
    const index = this.index;
    if (index === null) return this.shadowLost(what);
    let indexed: Outcome<HistoryPage | typeof NOT_READY>;
    try {
      indexed = { value: await this.pagesOf(index).answer(request, cut, { budget: this.budget, sessionId: this.options.sessionId, complete, backfilled }) };
    } catch (error) {
      indexed = error instanceof RowReadError ? { value: NOT_READY } : { refused: error }; // the file refused the read: not ready, as an answer would be
    }
    if (this.stopped) return 'skip'; // the log is let go: nothing to compare with
    if ('value' in indexed && indexed.value === NOT_READY) {
      count('fs.index.shadowNotReady');
      return 'skip';
    }
    return this.judge(what, outcomeOf(() => (backfilled ? this.logAnswer(request, cut, complete, index) : notThrough(request.before ?? null))), indexed);
  }

  // A shadow read of a follow whose index was let go: counted as checked and as differing
  private shadowLost(what: string): ShadowOutcome {
    count('fs.index.shadowChecks');
    this.differs(`${what}: the index was let go`);
    return 'mismatch';
  }

  // The two answers compared as JSON text, a refusal by its whole text (here only: it is never said)
  private judge(what: string, expected: Outcome<unknown>, indexed: Outcome<unknown>): ShadowOutcome {
    count('fs.index.shadowChecks');
    if (textOf(expected) === textOf(indexed)) return 'match';
    this.differs(`${what} ${whereApart(expected, indexed)}`);
    return 'mismatch';
  }

  private differs(detail: string): void {
    count('fs.index.shadowDiff');
    const line = `[fs] transcript index shadow: ${detail}`; // fixed labels only (B-17)
    if (this.options.shadow === 'throw') throw new IndexShadowError(line);
    console.error(line);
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
    this.pages = null;
    this.cache?.dropFollow(this.cacheId);
    this.owed.length = 0;
    this.owedInvalidate = null;
    this.delivered.length = 0;
    this.positions.clear();
    this.sizes.length = 0;
    this.utf8Sizes.length = 0;
  }

  private send(events: SessionEvent[]): void {
    if (this.logged) {
      for (const event of events) {
        this.positions.set(event.id, this.delivered.length);
        this.delivered.push(event);
      }
    }
    if (this.backfilled && !this.options.quiet) this.emitBatches(events);
  }

  private emitBatches(events: SessionEvent[]): void {
    for (let i = 0; i < events.length; i += BATCH_EVENTS) this.options.emit('session.eventBatch', { appSessionId: this.appSessionId, events: events.slice(i, i + BATCH_EVENTS) });
  }

  private sizeOf = (index: number): number => (this.sizes[index] ??= eventBytes(this.delivered[index]!));
  private utf8SizeOf = (index: number): number => (this.utf8Sizes[index] ??= eventUtf8Bytes(this.delivered[index]!));

  private windowStart(end: number): number {
    return historyWindowStart(this.delivered, end, this.sizeOf, this.budget);
  }
}

function outcomeOf<T>(run: () => T): Outcome<T> {
  try {
    return { value: run() };
  } catch (error) {
    return { refused: error };
  }
}

const textOf = (outcome: Outcome<unknown>): string => ('value' in outcome ? JSON.stringify(outcome.value) ?? 'undefined' : `refused: ${outcome.refused instanceof Error ? outcome.refused.message : String(outcome.refused)}`);

// What a read is, as the shadow's line names it: a fixed label, never its cursor, which may carry an id made from a
// transcript's row or anything its caller sent (B-17; the confirming review's R8)
function readKind(request: HistoryRequest): string {
  if (request.agentId) return 'agent slice';
  const before = request.before ?? null;
  if (before === null && request.limit != null) return 'first events';
  const bounded = request.maxBytes != null ? 'bounded ' : '';
  if (before === null) return `${bounded}newest window`;
  return `${bounded}page before a cursor${request.seek ? ', with a seek' : ''}`;
}

const KINDS: ReadonlySet<string> = new Set(EVENT_KINDS);
const PAGE_FIELDS: ReadonlySet<string> = new Set(['events', 'complete', 'earlier', 'cronHistory', 'omitted', 'sought', 'provisional']);
const kindOf = (event: SessionEvent | undefined): string => (event === undefined ? 'none' : KINDS.has(event.kind) ? event.kind : 'an unknown kind');

// Where two answers part, by fixed labels only (B-17): a refusal by its error's class from a fixed list, the first event
// whose text differs by its position and kind (never its id, which a row's uuid makes), a field of the page by its name,
// and two seams by nothing but that they differ
function whereApart(expected: Outcome<unknown>, indexed: Outcome<unknown>): string {
  if ('refused' in indexed) return `(the index refused: ${errorClass(indexed.refused)})`;
  if ('refused' in expected) return '(the log refused, the index answered)';
  const a = expected.value;
  const b = indexed.value;
  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) return '(the two answers differ)';
  const left = a as unknown as HistoryPage;
  const right = b as unknown as HistoryPage;
  for (const key of ['events', 'cronHistory'] as const) {
    const x = left[key] ?? [];
    const y = right[key] ?? [];
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
      if (JSON.stringify(x[i]) !== JSON.stringify(y[i])) return `(${key} ${i}: ${kindOf(x[i])} against ${kindOf(y[i])})`;
    }
  }
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  for (const key of keys) if (JSON.stringify((left as unknown as Record<string, unknown>)[key]) !== JSON.stringify((right as unknown as Record<string, unknown>)[key])) return `(in ${PAGE_FIELDS.has(key) ? key : 'another field'})`;
  return '(in key order)';
}

// perf-under-load M12 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, DL-52): a quiet follow under its own
// class name, so a heap snapshot's owners (M1's *owners* diagnostic, scripts/heap-owners.mjs) count the quiet follows,
// which the engine host lets go once their session is unshown, apart from the ones that send events. Nothing else.
export class QuietFollow extends Follow {
  constructor(options: Omit<FollowOptions, 'quiet'>) {
    super({ ...options, quiet: true });
  }
}
