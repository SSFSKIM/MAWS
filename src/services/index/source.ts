// The production session source (C4 execution document, Interfaces "Index", `IndexSessionSource`; wave-2 ledger d.5,
// d.7, d.14): folds the engine host's `fs.*` events and C3's `session.status` into the index, feeds C5's read model
// through its writer, tells the renderer (`session.changed`, `session.removed`, `session.projects.changed`, coalesced per
// tick with the index's revision), and keeps the host's `appSessionId ↔ sessionId` bindings in step with the index
// (`fs.bind` for every id it allocates or binds, `fs.unbind` for every id it clears, `fs.unfollow` for an id that goes
// live). Whenever the engine host starts streaming (at start, and after a restart that lost its bindings) it re-sends
// every binding, scans with what the index already holds, and folds the registry's holders once, since the host's
// start-up holder events predate the subscription. E10: streaming, not the `ready` state: the host emits nothing before
// main's `ready` line (X13), which follows the `ready` transition and main's resync, and a scan's discoveries come back
// only as `fs.sessionChanged` events. It also runs the unread rule, from the visible set C5 reports through `onSetVisible`.
// E11 (tracker row E3 · C4 "first launch after migration 4 re-summarises for ~10 s"): a scan's discoveries arrive as a
// burst of `fs.sessionChanged` events, one per transcript. Measured on a copy of the owner's store (5,108 summaries),
// nearly all of the ~8.5 s the burst cost main was `locate`'s linked-worktree question asked of git synchronously, once
// per directory the cache had not seen; the transactions were the rest. So the summaries are queued, the directories
// they name are answered off main's thread first (`warmLinkedWorktrees`, child processes), and they are then applied
// up to DISCOVERY_BATCH to a transaction instead of one each: under 1 s of main's time for the same burst. Anything
// else that touches the index from here (another host event, a visibility report, the holder fold, the refold) applies
// first what of the queue is already warm, and every queued summary of a session it is about, so each session's changes
// reach the index in the order the host sent them; the cold rest waits for the warm-up (P4 W2-B, `applyBefore`). The
// stop drops the queue instead (W-B review M3): applying a first launch's burst there would run that git inside the
// quit, and the next launch's `fs.scan` re-reports every dropped transcript, since the index never recorded its size
// and mtime. A batch that fails is applied again one summary to a transaction, so one bad summary costs only itself, as
// before.
// Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §3, "When a fact is applied"): the source
// decides when a fact "X continues in Y" is applied, since only it remembers each id's holder. A fact comes from X's
// summary (its `continued-in` row), from a new transcript's look for its predecessor, from a fact followed forward on
// disk, or from the registry (`fs.continued`); each passes one rule, and waits in memory while the rule says no, with a
// summary of its successor kept beside it for at most SUCCESSOR_HOLD_MS. The exact reads (`fs.continuation`,
// `fs.conversationPast`) are asked in the drain's waiting step before the batch they belong to; a registry edge whose
// evidence the index lacks is decided after its reads, with events about its two ids held until then.
import type { AppSessionId, ProjectId, SessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { CommandInput, CommandName, CommandOutput, EventName, EventPayload } from '@shared/ipc/schema';
import { SESSION_FACTS_CAPABILITY } from '@shared/host/socket-protocol';
import { isTranscriptMissing, UNFOLLOW_KEEP_MINOR } from '@shared/ipc/schema/fs';
import type { HeldState } from '@shared/triage/facts';
import type { Holder, TranscriptAttention, TranscriptSummary } from '@shared/wire/store';
import type { HostSupervisor } from '@shared/host/host-supervisor';
import type { ReadModelWriter as ShellReadModelWriter, SessionSource } from '../sessions/read-model';
import { toSessionRecordPatch } from '@shared/engine/status';
import { bridgedDigest, type BridgedPhase } from '../sessions/digest'; // P5 O9 M6
import { previewLine } from '@shared/owner/preview';
import type { Index } from './index';
import { locatesWithoutGit, warmLinkedWorktrees } from './projects';
import { contested, type BindingChange, type ChangeCause, type Continuation, type ContinuationSource, type Upserted } from './sessions';

// C5's read-model port (C5 execution document, "Main modules"), as far as this source writes through it: records,
// projects and the seed digest of a session with no live fold. The shell's writer also folds event batches, statuses
// and attention, which main feeds it from the host directly (src/services/sessions/index.ts).
export type ReadModelWriter = Pick<ShellReadModelWriter, 'observeRecord' | 'observeRemoved' | 'observeProject' | 'observeProjectRemoved' | 'setDigest'>;

// E10: onStreaming; ticket 1176: peer, whether the engine host reads `fs.unfollow`'s keep (absent: this build's)
export type SourceHost = Pick<HostSupervisor, 'dispatch' | 'onEvent' | 'onState' | 'onStreaming' | 'snapshot'> & Partial<Pick<HostSupervisor, 'peer'>>;

export interface SourceOptions {
  emit: <N extends EventName>(name: N, payload: EventPayload<N>) => boolean; // to every client: the services bus's emit (P5 O3-C)
  tickMs?: number; // session.changed coalescing and fs.bind batching; 16 ms
  searchDebounceMs?: number; // SEARCH_REINDEX_DEBOUNCE_MS
  now?: () => string;
  warmLinkedWorktrees?: (directories: string[]) => Promise<void>; // projects.ts's; a test holds the warm-up open
  scanRetryMs?: readonly number[]; // SCAN_RETRY_MS
  successorHoldMs?: number; // board 940: SUCCESSOR_HOLD_MS
  // MAWS #1047: the sessions some client holds in a tab, shown or not (the machine's interest union, host.interest's
  // `sessions`), read when what a summary says needs the person is told; absent, no session is in one, so none is told
  interest?: () => ReadonlySet<AppSessionId>;
}

// Board 940: how long a successor's summary waits with its fact, past the later of its arrival and the registry's fold,
// before it is applied as any summary is (§3, "A successor's summary waits with its fact").
export const SUCCESSOR_HOLD_MS = 10_000;
const HOP_LIMIT = 16; // the most transcripts a walk follows on disk
const READ_ROUNDS = 8; // the most rounds of exact reads one drain round asks before it applies what it has
const NO_HOLDER: Holder = { kind: 'none' };

// Board 940: a fact "`from` continues in `to`", with the evidence it came with.
interface Fact {
  from: SessionId;
  to: SessionId;
  source: ContinuationSource;
  seamAt: number | null;
  clearTo: number | null;
  summary: TranscriptSummary | null;
}
// What a transcript's last qualifying `continued-in` row says (§1): its successor, its seam, how far past it the file is
// known clear, and whether a conversation row follows it (then the row is no fact). Null: the file has no such row.
type Hop = { successor: SessionId; at: number; clearTo: number; diverged: boolean } | null;
// The divergence read of a superseded transcript (§3, "A superseded session that runs again").
type Past = { at: number | null; rows: boolean; size: number } | 'failed';
const heldWithPid = (holder: Holder) => holder.kind === 'terminal' || (holder.kind === 'background_job' && holder.pid !== null);

const TICK_MS = 16;
export const DISCOVERY_BATCH = 200; // E11: summaries per transaction
const LAST_LINE_CHARS = 160; // C5's digest `lastAssistantLine`
// The folders `upsertFromSummary` locates: the home, and (UX wave U8c-2, §B) the first row's folder too when the home
// moved from it, which the record's launch folder is located from.
const locatedDirectories = (s: TranscriptSummary): string[] => {
  const home = s.relocatedCwd ?? s.directory;
  return [home, ...(s.relocatedCwd !== null && s.relocatedCwd !== s.directory ? [s.directory] : [])].filter((d): d is string => d !== null && d !== '');
};

// A record's change waiting for the tick: its latest committed state and that change's revision.
type Pending = { t: 'changed'; record: SessionRecord; cause: Exclude<ChangeCause, 'removed'>; revision: number } | { t: 'removed'; revision: number };
type SearchJob = { summary: TranscriptSummary; failures: number; retryAt: number };
// A transcript that was indexed in this run and has changed since is indexed again no sooner than this after its last
// pass finished, so a session still writing costs one incremental pass per window, however often it appends.
export const SEARCH_REINDEX_DEBOUNCE_MS = 30_000;
const SEARCH_RETRY_MS = [250, 1000]; // three attempts per transcript stamp, then an explicit incomplete state
// The waits before a failed scan's sync runs again (retrySync). A retry after a timeout queues behind the scan the host
// is still running (it runs one at a time), and reads only what the index does not hold by then.
const SCAN_RETRY_MS = [2_000, 10_000, 30_000];

export class IndexSessionSource implements SessionSource {
  private readonly tickMs: number;
  private readonly searchDebounceMs: number;
  private readonly now: () => string;
  private readonly visible = new Set<AppSessionId>();
  private readonly holders = new Map<SessionId, Holder>(); // the registry's live holders by engine id, as last reported
  private readonly pending = new Map<AppSessionId, Pending>();
  private projectsRevision: number | null = null; // the latest project change waiting for the tick
  private shownProjects = new Set<ProjectId>();
  private bindingQueue: BindingChange[] = [];
  private readonly live = new Set<AppSessionId>(); // app ids with a process in the engine host, from session.status
  private unfollows: AppSessionId[] = []; // disk follows to stop at the tick (liveStatus)
  private hostWork: Promise<unknown> = Promise.resolve(); // bindings go to the host in the order the index made them
  private syncs: Promise<unknown> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private writer: ReadModelWriter | null = null;
  private offs: (() => void)[] = [];
  private unavailableLogged = false;
  private discoveries: TranscriptSummary[] = []; // E11: fs.sessionChanged summaries not yet applied
  private draining = false; // E11: a warm-up for the queue is out
  private searchQueue = new Map<AppSessionId, SearchJob>();
  private searchedAt = new Map<AppSessionId, number>(); // when each transcript's last text pass completed, this run
  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  private searchGeneration = 0;
  private indexingGeneration: number | null = null;
  private stopped = false; // E11: a drain that resumes after the stop applies nothing
  // l1-sessions-13: whether a scan has answered since the engine host's latest transition (a scan's discoveries all
  // precede its answer), the generation that transition started, and who waits to hear of the next answered scan
  private scanned = false;
  private scannedWithFacts = false;
  private generation = 0;
  private scanRetry: ReturnType<typeof setTimeout> | null = null; // SCAN_RETRY_MS: the failed sync's next run
  private readonly scanListeners = new Set<() => void>();
  private readonly appliedListeners = new Set<() => void>(); // P5 O3-D M6: who waits for a scan's discoveries applied
  private readonly attentionListeners = new Set<(record: SessionRecord, said: TranscriptAttention) => void>(); // MAWS #1047
  // C4 M3 (T29): whether a sync has read the registry and folded its holders since the latest transition, and who waits
  // to hear of it (or of a read that failed before one did)
  private folded = false;
  private readonly foldedListeners = new Set<(ok: boolean) => void>();
  private readonly bridged = new Map<AppSessionId, BridgedPhase>(); // P5 O9 M6: what the bridges MAWS drives say
  // Board 940: the facts that wait, by successor then old id; the successors' summaries kept with them; the transcripts
  // an exact read found on disk; this round's exact reads; the ids a decision is out for, and what waits on them
  private readonly waiting = new Map<SessionId, Map<SessionId, Fact>>();
  private readonly held = new Map<SessionId, { summary: TranscriptSummary; at: number; timer: ReturnType<typeof setTimeout> | null }>();
  private readonly onDisk = new Set<SessionId>();
  // the exact reads' answers, for the summaries of the drain round that asked them (`batch`) while it applies them, and
  // the summary being decided now: no other summary reads them (the panel's review, scalpel-5#2: an answer read for one
  // round is stale by the next, and a summary that arrived since may be newer than the file it was read from)
  private answers: { batch: ReadonlySet<TranscriptSummary>; hops: Map<SessionId, Hop | 'failed'>; pasts: Map<SessionId, Past> } | null = null;
  private asking: TranscriptSummary | null = null;
  private readonly gate = new Map<SessionId, number>();
  private gated: { ids: readonly SessionId[]; run: () => void }[] = [];
  private foldedAt: number | null = null;
  private readonly keptTwo = new Set<string>(); // the pairs logged as kept two this run
  private readonly doubted = new Map<string, object>(); // waiting facts whose X grew past where they know it clear, by pair, with their read

  constructor(
    private readonly index: Index,
    private readonly host: SourceHost,
    private readonly options: SourceOptions,
  ) {
    this.tickMs = options.tickMs ?? TICK_MS;
    this.searchDebounceMs = options.searchDebounceMs ?? SEARCH_REINDEX_DEBOUNCE_MS;
    this.now = options.now ?? (() => new Date().toISOString());
  }

  start(writer: ReadModelWriter): () => void {
    // A newer app's index: this source neither reads nor writes a schema it does not know, and the app runs on without
    // session records (session.* answers `index unavailable`).
    if (this.index.unavailable !== null) {
      this.logUnavailable();
      return () => {};
    }
    this.stopped = false;
    this.searchGeneration += 1;
    this.writer = writer;
    const projects = this.index.projects.list();
    for (const project of projects) writer.observeProject(project);
    this.shownProjects = new Set(projects.map((p) => p.id));
    for (const record of this.index.sessions.list({ includeArchived: true })) {
      writer.observeRecord(record);
      this.digest(record);
    }
    for (const fact of this.index.sessions.pendingFacts()) this.wait({ ...fact, source: 'transcript' }); // board 940

    this.offs = [
      this.index.sessions.onChange((record, cause, revision) => this.recordChanged(record, cause, revision)),
      this.index.sessions.onBinding((change) => this.bindingChanged(change)),
      this.index.projects.onChange((revision) => this.projectsChangedNow(revision)),
      this.host.onEvent('fs.sessionChanged', ({ summary }) => this.queueDiscovery(summary)), // E11: warmed, then batched
      this.host.onEvent('fs.sessionRemoved', ({ sessionId }) => this.removed(sessionId)),
      this.host.onEvent('fs.holderChanged', ({ sessionId, holder }) => this.holderChanged(sessionId, holder)),
      this.host.onEvent('fs.heldChanged', ({ sessionId, held }) => this.write('fs.heldChanged', () => this.index.sessions.setHeld(sessionId, held), [sessionId])),
      this.host.onEvent('fs.continued', ({ sessionId, successor }) => this.continued(sessionId, successor)), // board 940
      this.host.onEvent('session.status', ({ appSessionId, status }) => {
        // P4 W2-B: no queued summary makes this record (discovery allocates fresh app ids); those of the transcripts
        // the status binds or leaves go first, in the write
        const record = this.index.sessions.get(appSessionId);
        if (record === null) return; // not a record the index holds (yet)
        // C3's patch leaves the holder out once the process has exited, the index's call. W7: the registry's foreign
        // holder of the session, remembered from fs.holderChanged, holds it then (the registry tells only changes, and
        // MAWS's own record is never one); none otherwise. While the process runs it is self, contested when a foreign
        // process holds the session too.
        const patch = toSessionRecordPatch(status);
        const engineId = status.engineSessionId ?? record.engineSessionId;
        const foreign = (engineId === null ? undefined : this.holders.get(engineId)) ?? { kind: 'none' as const };
        if (status.process === 'exited') patch.holder = foreign;
        else patch.holder = contested(foreign);
        // board 940: a status of an engine session the record has continued past (an exited process's, which the host
        // replays at a reconnect) says nothing of the record now: bound, it would make the continued session a `/clear`'s
        // history row (the panel's scalpel-1#2). Read after the write's drain, which may be what continues it.
        let applied = true;
        this.write('session.status', () => {
          const now = this.index.sessions.get(appSessionId);
          const superseded = status.engineSessionId !== null && now !== null && status.engineSessionId !== now.engineSessionId && this.index.sessions.continuationFrom(status.engineSessionId) !== null;
          if (superseded) applied = false;
          else this.index.sessions.applyEngineStatus(appSessionId, patch);
          // whichever transcript the process is on, what it created is this session's
          if (status.created !== undefined) this.index.sessions.addPullRequests(appSessionId, status.created);
        }, [status.engineSessionId, record.engineSessionId]);
        if (applied) this.liveStatus(appSessionId, status.process === 'exited', record.engineSessionId !== null);
      }),
      // E10: the reset at every transition, `ready` included; a kept session's burst status re-marks it self after it
      this.host.onState('engine-host', () => {
        this.generation += 1; // l1-sessions-13: what the store holds is unknown again until the next scan answers
        this.scanned = false;
        this.folded = false;
        this.dropScanRetry(); // the next host's streaming syncs afresh
        this.applyBefore([...this.holders.keys()]); // E11: what the host sent before it went (P4 W2-B: a record made later would miss the holder forgotten here)
        this.resetSearch(); // the new host's scan requeues every unfinished stamp
        this.live.clear(); // a host that went away took its processes with it
        this.holders.clear();
        this.write('engine-host generation', () => this.index.sessions.resetSelfHolders());
      }),
      this.host.onStreaming('engine-host', () => void this.sync()), // E10
    ];
    // A source started after the host became ready: it may be streaming already (no streaming call is coming) or still
    // in its resync (one is, and a second sync then is harmless).
    if (this.host.snapshot('engine-host').state === 'ready') void this.sync();

    // Sessions an earlier membership rule left in a linked worktree's own project move under its main checkout. Telling
    // linked worktrees apart takes git, a few hundred calls on a large store, so they run off main's thread first (the
    // visible projects' directories warm `locate`'s cache), and the refold then reads the cache, its moves going out as
    // ordinary changes: the sidebar regroups live. A source stopped before the warm-up ends refolds nothing.
    let stopped = false;
    const warm = this.options.warmLinkedWorktrees ?? warmLinkedWorktrees;
    warm(projects.map((p) => p.directory))
      .then(() => {
        if (stopped) return;
        this.write('linked-worktree refold', () => this.index.sessions.refoldLinkedWorktrees());
        this.write('gone folders', () => this.index.sessions.refreshGoneFolders());
      })
      .catch((error: unknown) => console.error('[index] linked-worktree warm-up failed:', error instanceof Error ? error.message : error));

    return () => {
      stopped = true;
      this.stopped = true;
      this.scanned = false;
      this.folded = false;
      this.dropScanRetry();
      this.resetSearch();
      this.discoveries = []; // W-B review M3: the next launch's fs.scan reports them again
      for (const off of this.offs) off();
      this.offs = [];
      if (this.timer) clearTimeout(this.timer);
      this.timer = null;
      this.pending.clear();
      this.bindingQueue = [];
      this.unfollows = [];
      this.writer = null;
      // board 940: what waits is read back from the stored summaries at the next start
      this.waiting.clear();
      for (const kept of this.held.values()) if (kept.timer) clearTimeout(kept.timer);
      this.held.clear();
      this.onDisk.clear();
      this.answers = null;
      this.gate.clear();
      this.gated = [];
      this.doubted.clear();
    };
  }

  // l1-sessions-13: whether the index holds what the store said of a session as of a scan answered since the engine
  // host's latest transition: false before that scan's answer (or when it failed, or the source is inert or stopped),
  // and while a summary of the session's transcript (`engineSessionId`; null asks only about the scan) still waits in
  // the queue. A decision that reads a session's last activity (the inactivity archive) waits for this, since the index
  // otherwise still holds what an earlier run saw.
  discoveryCurrent(engineSessionId: SessionId | null): boolean {
    if (!this.scanned || this.stopped) return false;
    return engineSessionId === null || !this.discoveries.some((s) => s.sessionId === engineSessionId);
  }

  // MAWS #1047 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §9): what a summary says needs the
  // person (`TranscriptSummary.attention`), told for each summary that moved an unarchived record's own transcript on
  // (its last record advanced), once the write that applied it is done, while the record is in interest then (a tab
  // holds it, shown or not: `SourceOptions.interest`); this is how a session in a tab that no follow delivers reaches
  // attention and the owner channel. A session in no tab is told nothing, as before (whether Needs-you covers those is
  // the owner's call, not this ticket's); one a tab opens on is told from its next advance. Never for the summary that
  // makes a record: a cold index reads every transcript's history at once, and none of it happened while MAWS listened.
  // A listener's failure is logged, never the write's.
  onTranscriptAttention(listener: (record: SessionRecord, said: TranscriptAttention) => void): () => void {
    this.attentionListeners.add(listener);
    return () => void this.attentionListeners.delete(listener);
  }

  // Called after each scan that answers (every host start's sync), once its discoveries are queued.
  onScanned(listener: () => void): () => void {
    this.scanListeners.add(listener);
    return () => void this.scanListeners.delete(listener);
  }

  // P5 O3-D M6 (fix round 1; mawsd's discovery wake): whether the index holds what the store said as of a scan answered
  // since the engine host's latest transition, every summary that scan queued applied. False while the host is away (a
  // transition resets it) and until its next scan's discoveries are in the index.
  discoveryApplied(): boolean {
    return this.scanned && !this.stopped && this.discoveries.length === 0 && !this.draining;
  }

  // Called each time discoveryApplied() becomes true: at a scan's answer with nothing queued, or when the drain empties
  // the queue after it.
  onDiscoveryApplied(listener: () => void): () => void {
    this.appliedListeners.add(listener);
    return () => void this.appliedListeners.delete(listener);
  }

  private tellApplied(): void {
    if (!this.discoveryApplied()) return;
    for (const listener of [...this.appliedListeners]) listener();
  }

  // C4 M3 (T29; mawsd's discovery wake, besides `applied`): whether the registry's holders are folded into the index since
  // the engine host's latest transition. Told once each generation when they come to be (`true`), and at each read that
  // fails before then (`false`), so a waiter waits for no fold that will not come and tells the two apart. `applied`
  // keeps its moment, the scan's answer: this comes after it, at the end of the sync's registry read, so a read that
  // waits for both, in one generation, sees a session a terminal holds as held.
  holdersFolded(): boolean {
    return this.folded && !this.stopped;
  }

  onHoldersFolded(listener: (ok: boolean) => void): () => void {
    this.foldedListeners.add(listener);
    return () => void this.foldedListeners.delete(listener);
  }

  // The generation both signals are told in: each engine-host transition moves it.
  discoveryGeneration(): number {
    return this.generation;
  }

  // A scan answered by an earlier engine host does not carry the facts needed to put a session away.
  triageCapable(): boolean {
    return this.readsFacts() && (!this.scanned || this.scannedWithFacts);
  }

  // Whether a client shows the session, so what reaches it now is seen (the attention service's unseen rule, the owner's
  // ruling of 2026-10-30). The look is recorded as the record's last-seen mark, as a session becoming visible is: a
  // reader who leaves before the transcript's next advance has still seen it, for a replay after they left.
  seenNow(appSessionId: AppSessionId): boolean {
    if (!this.visible.has(appSessionId)) return false;
    if (this.index.unavailable !== null) return true;
    const record = this.index.sessions.get(appSessionId);
    if (record !== null) this.write('attention.seenNow', () => this.markSeen(record));
    return true;
  }

  // C5's visibility report. A session becoming visible is seen at once; the unread rule reads the set on every advance.
  onSetVisible(appSessionId: AppSessionId, visible: boolean): void {
    // E11: what the host sent before the report, read under the visibility it had
    if (this.index.unavailable === null && this.discoveries.length > 0) this.applyBefore([this.index.sessions.get(appSessionId)?.engineSessionId ?? null]);
    if (!visible) {
      this.visible.delete(appSessionId);
      return;
    }
    this.visible.add(appSessionId);
    if (this.index.unavailable !== null) return;
    const record = this.index.sessions.get(appSessionId);
    if (record === null) return; // an unstarted tab: nothing to mark until its record exists
    this.write('session.setVisible', () => this.markSeen(record));
  }

  // E11: a summary joins the queue; one drain at a time, started at the end of this turn of the event loop (so the
  // rest of the burst that turn delivers joins it), warms the queue's directories and then applies what it warmed,
  // until the queue is empty. Summaries that arrive during a warm-up wait for the next round.
  private queueDiscovery(summary: TranscriptSummary): void {
    this.discoveries.push(summary);
    if (this.draining) return;
    this.draining = true;
    setImmediate(() => void this.drainDiscoveries());
  }

  private async drainDiscoveries(): Promise<void> {
    const warm = this.options.warmLinkedWorktrees ?? warmLinkedWorktrees;
    let stuck: TranscriptSummary | null = null; // board 940: a head the last round's reads did not settle is applied as it stands
    try {
      while (this.discoveries.length > 0 && !this.stopped) {
        if (this.gate.has(this.discoveries[0].sessionId)) break; // board 940: a decision is out for it; its end drains again
        const warming = new Set(this.discoveries);
        const directories = new Set(this.discoveries.flatMap(locatedDirectories));
        await warm([...directories]).catch((error: unknown) => console.error('[index] the discoveries\' warm-up failed:', error instanceof Error ? error.message : error));
        // board 940: the exact reads the warmed summaries owe, before they are applied, and answering only them
        const answers = { batch: warming, hops: new Map<SessionId, Hop | 'failed'>(), pasts: new Map<SessionId, Past>() };
        this.answers = answers;
        try {
          await this.readOwed([...warming], answers);
          // what was warmed and is still queued (another write may have applied some or all of it meanwhile): a prefix of
          // the queue, since arrivals join its end and a write only takes summaries out (board 940: and puts back, at its
          // head, what it could not apply yet), up to a summary a decision is out for
          let count = 0;
          while (count < this.discoveries.length && warming.has(this.discoveries[count]) && !this.gate.has(this.discoveries[count].sessionId)) count += 1;
          if (this.stopped) break;
          const taken = this.discoveries.splice(0, count);
          const left = this.applyDiscoveries(taken, taken[0] === stuck);
          stuck = left[0] ?? null;
          this.discoveries.unshift(...left);
        } finally {
          if (this.answers === answers) this.answers = null;
        }
      }
    } finally {
      this.draining = false;
    }
    this.tellApplied(); // P5 O3-D M6: a scan's discoveries drained into the index
  }

  // P4 W2-B (tracker 2026-10-07 "The index sync's warm-up queue…"): what a write from elsewhere applies before itself.
  // The queue's warm prefix (summaries whose directory `locate` answers without git) and every queued summary of a
  // session in `about`, so that session's changes reach the index in the host's order; the rest waits for the drain,
  // whose warm-up answers its directories off main's thread. A summary of `about` in a cold directory is located here,
  // git and all: the least bad of the choices, since it costs that one directory once (the cache keeps the answer) and
  // only when a write concerns a session whose discovery is still queued, where applying the write first loses
  // ordering (a removal before its record exists, an advance read under a later visibility) and holding the write
  // for the warm-up would delay a live status by the burst's whole warm-up.
  // Board 940: a summary whose exact reads are owed and not yet answered, or whose session a decision is out for, is not
  // applied here (it waits for the drain), and a session's queued summaries are applied together or not at all, so an
  // older one never lands after a newer.
  private applyBefore(about: readonly (SessionId | null)[] = []): void {
    if (this.discoveries.length === 0) return;
    const ready = (s: TranscriptSummary) => !this.gate.has(s.sessionId) && this.ready(s);
    let warm = 0;
    while (warm < this.discoveries.length && locatedDirectories(this.discoveries[warm]).every(locatesWithoutGit) && ready(this.discoveries[warm])) warm += 1;
    const named = new Set(about);
    const blocked = new Set(this.discoveries.filter((s, at) => at >= warm && named.has(s.sessionId) && !ready(s)).map((s) => s.sessionId));
    const taken = (s: TranscriptSummary, at: number) => at < warm || (named.has(s.sessionId) && !blocked.has(s.sessionId));
    const now = this.discoveries.filter(taken);
    if (now.length === 0) return;
    this.discoveries = this.discoveries.filter((s, at) => !taken(s, at));
    this.discoveries.unshift(...this.applyDiscoveries(now));
  }

  // E11: summaries taken from the queue, DISCOVERY_BATCH to a transaction; a batch that throws (rolled back whole) is
  // applied again one summary to a transaction, each failure logged as a single one always was. Board 940: answers what
  // it could not apply yet (from the first summary whose exact reads are owed), to go back at the queue's head; with
  // `force`, the first is applied with what is known.
  private applyDiscoveries(queued: TranscriptSummary[], force = false): TranscriptSummary[] {
    for (let at = 0; at < queued.length; at += DISCOVERY_BATCH) {
      const batch = queued.slice(at, at + DISCOVERY_BATCH);
      let left: TranscriptSummary[] = [];
      const apply = (i: number) => this.discovered(batch[i], { force: force && at === 0 && i === 0 }) === 'unknown';
      try {
        if (this.index.unavailable !== null) {
          this.logUnavailable();
          return [];
        }
        this.index.transaction(() => {
          for (let i = 0; i < batch.length; i += 1) {
            if (apply(i)) {
              left = batch.slice(i);
              return;
            }
          }
        });
      } catch {
        left = [];
        for (let i = 0; i < batch.length; i += 1) {
          let unknown = false;
          this.write('fs.sessionChanged', () => (unknown = apply(i)));
          if (unknown) {
            left = batch.slice(i);
            break;
          }
        }
      }
      if (left.length > 0) return [...left, ...queued.slice(at + DISCOVERY_BATCH)];
    }
    return [];
  }

  // One transcript's summary. Board 940 first (§3, "When a fact is applied"): a superseded transcript's summary is
  // checked for divergence (apart from its successor when it diverged), then lands on a row that describes it or is
  // ignored; a new transcript looks for its predecessor, and waits with a fact that names it as successor; its own fact
  // is followed forward, and joins a row the chain reaches before a row is made for it. Answers `unknown` when an exact
  // read it needs has not been asked (nothing applied); `hold: false` applies a successor's summary that waited out its
  // hold; `force` takes what is not known as nothing.
  private discovered(summary: TranscriptSummary, opts: { hold?: boolean; force?: boolean } = {}): 'done' | 'unknown' {
    return this.askingFor(summary, () => this.discoveredNow(summary, opts));
  }

  private discoveredNow(summary: TranscriptSummary, opts: { hold?: boolean; force?: boolean }): 'done' | 'unknown' {
    const sessions = this.index.sessions;
    const id = summary.sessionId;
    const hold = opts.hold ?? true;
    const force = opts.force ?? false;
    this.supersede(summary);
    const superseded = sessions.continuationFrom(id);
    if (superseded !== null) {
      const verdict = this.divergence(summary, superseded);
      if (verdict === 'unknown' && !force) return 'unknown';
      this.index.transaction(() => {
        if (verdict === 'diverged') this.setApart(id, superseded.to);
        else if (verdict !== 'unknown' && verdict.clearTo !== undefined) sessions.noteClear(id, superseded.to, verdict as { seamAt?: number; clearTo: number });
        this.apply(summary);
      });
      return 'done';
    }
    const ready = this.prepare(summary, hold, force);
    if ('unknown' in ready) return 'unknown';
    if ('unsettled' in ready) {
      // a predecessor read not answered (§1: a read that fails settles nothing): no row yet, for at most the hold
      this.keep(summary);
      return 'done';
    }
    this.index.transaction(() => {
      for (const fact of ready.predecessors) this.tryFact(fact, summary); // in chain order: each hop re-points the row on
      if (hold && this.waiting.has(id) && sessions.describing(id) === null) {
        this.retry(id, summary); // the facts that name it, with its summary in hand
        if (sessions.describing(id) === null && this.waiting.has(id)) return this.keep(summary);
      }
      const own = ownFact(summary);
      if (own !== null && ready.ahead !== null) {
        if (ready.joins && sessions.describing(id) === null) {
          // X's transcript joins the row the chain reaches, by the same rule as any fact; until the rule says so, X's
          // summary is kept (no row is made for it), and after the hold it is applied as any summary is
          for (const edge of [...ready.ahead].reverse()) this.tryFact(edge);
          this.tryFact(own, summary);
          if (sessions.continuation(own.from, own.to)?.appId != null) return;
          if (hold && this.waiting.get(own.to)?.has(own.from)) return this.keep(summary);
        } else for (const edge of ready.ahead) this.wait(edge);
      }
      this.apply(summary);
    });
    return 'done';
  }

  // The summary written (board 940: unless the store ignored it as a superseded transcript's), then what follows it.
  // Board 940: a summary of the id kept earlier is older than one that applied, and is retired with it (M2's review).
  private apply(summary: TranscriptSummary): void {
    const result = this.index.sessions.applySummary(summary);
    if ('ignored' in result) return;
    if (this.held.has(summary.sessionId) && this.held.get(summary.sessionId)!.summary !== summary) {
      const older = this.take(summary.sessionId)!;
      this.index.onRollback(() => this.restore(summary.sessionId, older));
    }
    this.applied(summary, result);
  }

  // A summary's record created or refreshed: a registry holder that arrived before the record is applied to it; an
  // advance of its last record is read or unread by the visible set (in the same transaction, so a visible record never
  // goes out unread). Board 940: then its continuation fact is handed to the rule, and the facts waiting on it are tried.
  private applied(summary: TranscriptSummary, { record, created, advanced }: Upserted): void {
    if (!this.index.sessionSearch.current(record.appId, summary.sessionId, summary.size, summary.mtimeMs)
      && !this.index.sessionSearch.failed(record.appId, summary.sessionId, summary.size, summary.mtimeMs)) {
      const queued = this.searchQueue.get(record.appId)?.summary;
      if (!queued || queued.sessionId !== summary.sessionId || queued.size !== summary.size || queued.mtimeMs !== summary.mtimeMs) {
        const last = this.searchedAt.get(record.appId);
        this.searchQueue.set(record.appId, { summary, failures: 0, retryAt: last === undefined ? 0 : last + this.searchDebounceMs });
      }
      // Leave the discovery transaction before IPC or a text-index transaction.
      queueMicrotask(() => void this.indexText());
    }
    const holder = this.holders.get(summary.sessionId);
    if (created && holder !== undefined) this.index.sessions.setHolder(summary.sessionId, holder);
    if (advanced) {
      if (this.visible.has(record.appId)) this.markSeen(record, summary);
      else this.index.sessions.setUnread(record.appId, true);
    }
    const own = ownFact(summary);
    if (own !== null) this.tryFact(own, summary);
    if (this.waiting.has(summary.sessionId)) this.retry(summary.sessionId, summary);
    if (advanced) this.tellAttention(record, summary);
  }

  // MAWS #1047 (onTranscriptAttention): after the discovery transaction, as the text index's pass is started
  private tellAttention(record: SessionRecord, summary: TranscriptSummary): void {
    const said = summary.attention;
    if (said === undefined || this.attentionListeners.size === 0 || record.archived || record.engineSessionId !== summary.sessionId) return;
    queueMicrotask(() => {
      if (this.options.interest?.().has(record.appId) !== true) return; // in no tab: as before
      for (const listener of [...this.attentionListeners]) {
        try {
          listener(record, said);
        } catch (error) {
          console.error(`[index] what the transcript of ${record.appId} says needs the person was not told:`, error instanceof Error ? error.message : error);
        }
      }
    });
  }

  // A process this app runs is the session's live source from its first status to its exit: a disk follow of the same
  // app id (a `session.events` read before the launch, then a resume of that id) stops then, once per run, so disk and
  // live events never both flow for one id. Only an id bound before the status can have been followed (the host follows
  // bound ids only); the unfollow goes out at the tick, in order after the bindings. Ticket 1176: it keeps the session's
  // history follow (`keep`), which the resume's own unfollow before the launch does not.
  private liveStatus(appSessionId: AppSessionId, exited: boolean, wasBound: boolean): void {
    if (exited) {
      this.live.delete(appSessionId);
      return;
    }
    if (this.live.has(appSessionId)) return;
    this.live.add(appSessionId);
    if (!wasBound || this.index.unavailable !== null) return;
    this.unfollows.push(appSessionId);
    this.schedule();
  }

  private markSeen(record: SessionRecord, summary = this.index.sessions.summaryOf(record.appId)): void {
    this.index.sessions.markSeen(record.appId, { messageUuid: summary?.leafUuid ?? record.lastSeen.messageUuid, at: this.now() });
  }

  private remember(sessionId: SessionId, holder: Holder): void {
    if (holder.kind === 'none') this.holders.delete(sessionId);
    else this.holders.set(sessionId, holder);
  }

  // The registry as the host sees it now, folded once per sync: live holders applied, and a foreign holder the index
  // kept from an earlier run whose process is gone cleared (W7: a contest whose foreign process is gone, too). P4 W2-B:
  // it is about the sessions it remembers holders for, whose records a queued summary would make with a holder this
  // fold may clear; a live holder needs no record yet (it is remembered for the record's making).
  // Board 940: each live holder and each end goes through `holderNow`, as an event's does, and the fold waits, as an
  // event does, while a decision is out for a session it is about; `then` runs once it is folded.
  private foldHolders(live: { sessionId: SessionId; holder: Holder; held?: HeldState }[], then: () => void): void {
    const now = new Map(live.map(({ sessionId, holder }) => [sessionId, holder]));
    const ended = () =>
      this.index.sessions.list({ includeArchived: true }).flatMap((record) => {
        const { holder } = record;
        const foreign = holder.kind === 'terminal' || holder.kind === 'background_job' || (holder.kind === 'self' && holder.contestedBy !== undefined); // W7: a contest too
        return foreign && record.engineSessionId !== null && !now.has(record.engineSessionId) ? [record.engineSessionId] : [];
      });
    const about = [...now.keys(), ...this.holders.keys(), ...(this.index.unavailable === null && this.gate.size > 0 ? ended() : [])];
    if (this.heldBack(about, () => this.foldHolders(live, then))) return;
    this.write('fs.state', () =>
      this.index.transaction(() => {
        for (const [sessionId, holder] of now) this.holderNow(sessionId, holder);
        for (const { sessionId, held } of live) if (held !== undefined) this.index.sessions.setHeld(sessionId, held);
        for (const sessionId of ended()) this.holderNow(sessionId, NO_HOLDER);
      }),
      [...this.holders.keys()],
    );
    then();
  }

  // Board 940 start (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §3)

  // A registry holder event, after the queued summaries of its session; held while a decision is out for the session.
  private holderChanged(sessionId: SessionId, holder: Holder): void {
    this.applyBefore([sessionId]); // E11: in the order the host sent them
    if (this.heldBack([sessionId], () => this.holderChanged(sessionId, holder))) return;
    this.write('fs.holderChanged', () => this.index.transaction(() => this.holderNow(sessionId, holder)));
  }

  // A holder of `sessionId`, remembered and put on the row with that engine id. A live process on a superseded id is
  // that session again (§3, "A superseded session that runs again"): its edge goes apart first. An end undoes a phase-1
  // continuation whose successor it was, and tries the facts from the id; a first holder tries the facts naming it.
  private holderNow(sessionId: SessionId, holder: Holder): void {
    const sessions = this.index.sessions;
    const wasHeld = this.holders.has(sessionId);
    this.remember(sessionId, holder);
    const superseded = heldWithPid(holder) ? sessions.continuationFrom(sessionId) : null;
    if (superseded !== null) this.setApart(sessionId, superseded.to);
    sessions.setHolder(sessionId, holder);
    if (holder.kind === 'none') {
      sessions.setHeld(sessionId, null);
      this.withdraw(sessionId);
      this.retryFrom(sessionId);
    } else if (!wasHeld) this.retry(sessionId);
  }

  // Board 940: in the session's own order. The queued summaries older than the removal are applied first where they
  // can be, as before; one that still owes an exact read, and a kept one, is dropped with the file (applied later it
  // would make a row for a removed file, or lift the archive the removal made). A summary queued after it stays.
  private removed(sessionId: SessionId, older = new Set(this.discoveries.filter((s) => s.sessionId === sessionId))): void {
    if (this.heldBack([sessionId], () => this.removed(sessionId, older))) return;
    this.onDisk.delete(sessionId);
    this.take(sessionId);
    const later = this.discoveries.filter((s) => s.sessionId === sessionId && !older.has(s));
    this.discoveries = this.discoveries.filter((s) => !later.includes(s));
    this.write('fs.sessionRemoved', () => {
      this.discoveries = this.discoveries.filter((s) => !older.has(s));
      this.index.sessions.markTranscriptRemoved(sessionId);
    }, [sessionId]);
    for (const summary of later) this.queueDiscovery(summary);
  }

  // `fs.continued`, after the queued summaries of both ids. Decided at once when the index holds X's evidence (its stored
  // or kept summary shows the row naming Y); otherwise after the exact reads, with events about X and Y held until then.
  private continued(from: SessionId, to: SessionId): void {
    this.applyBefore([from, to]);
    if (this.heldBack([from, to], () => this.continued(from, to))) return;
    this.write('fs.continued', () =>
      this.index.transaction(() => {
        const sessions = this.index.sessions;
        if (from === to || sessions.continuation(from, to) !== null || sessions.getExact(from)?.holder.kind === 'self') return;
        const fact: Fact = { from, to, source: 'registry', seamAt: null, clearTo: null, summary: null };
        const elsewhere = sessions.continuationFrom(from);
        const stored = sessions.summaryOfTranscript(from) ?? elsewhere?.summary ?? null;
        if (elsewhere === null && stored?.continuedIn === to && stored.continuedAt !== undefined) {
          if (stored.continuedThenWrote === true) this.setApart(from, to);
          else this.tryFact({ ...fact, seamAt: stored.continuedAt, clearTo: stored.size });
          return;
        }
        void this.decide(fact);
      }),
    );
  }

  // A fact whose old session's evidence the index lacks, or which is joined to another successor: X's last
  // `continued-in` row and what follows it are read, and, against the old edge, what follows the seam it knows. Events
  // about both ids wait for the decision.
  private async decide(fact: Fact): Promise<void> {
    const ids = [fact.from, fact.to];
    this.gateOn(ids);
    try {
      const elsewhere = this.index.sessions.continuationFrom(fact.from);
      const hop = await this.readHopOnce(fact.from);
      let pastOld: { rows: boolean; size: number } | undefined;
      const oldFrom = elsewhere === null ? null : elsewhere.clearTo; // an estimated seam is known clear nowhere (sweep#1)
      if (elsewhere !== null && hop !== undefined && hop?.successor !== elsewhere.to && oldFrom !== null) {
        const read = await this.read('fs.conversationPast', { sessionId: fact.from, offset: oldFrom });
        pastOld = read === 'missing' ? undefined : read;
      }
      if (!this.stopped) this.write('fs.continued', () => this.index.transaction(() => this.decided(fact, hop, pastOld)));
    } finally {
      this.gateOff(ids);
    }
  }

  private decided(fact: Fact, hop: Hop | undefined, pastOld: { rows: boolean; size: number } | undefined): void {
    const sessions = this.index.sessions;
    if (hop === undefined || sessions.continuation(fact.from, fact.to) !== null) return; // a read that failed decides nothing
    const old = sessions.continuationFrom(fact.from);
    if (old !== null) {
      // X continued again: it must have diverged from the old edge, which then goes apart
      const diverged = hop !== null && hop.successor === old.to ? hop.diverged : pastOld?.rows === true;
      if (!diverged) return;
      this.setApart(fact.from, old.to);
    }
    if (hop !== null && hop.successor === fact.to) {
      if (hop.diverged) this.setApart(fact.from, fact.to);
      else this.tryFact({ ...fact, seamAt: hop.at, clearTo: hop.clearTo });
      return;
    }
    // X's last word names another successor: the registry's pair is older than X's file (a terminal still parked on an
    // earlier move), refused, and nothing recorded, so X's own fact is the one followed (scalpel-1#1)
    if (hop !== null && !hop.diverged) return;
    // no row naming Y in force in X yet (the registry is faster than the row): the seam is X's size as the index knows it,
    // an estimate, so X is known clear past it nowhere until the row is read (sweep#1)
    const size = sessions.summaryOfTranscript(fact.from)?.size ?? null;
    this.tryFact({ ...fact, seamAt: size, clearTo: null });
  }

  // §3, "When a fact is applied". Answers whether anything changed: the fact applied, recorded, refused or handed on.
  private tryFact(fact: Fact, inHand: TranscriptSummary | null = null): boolean {
    const sessions = this.index.sessions;
    if (fact.from === fact.to || sessions.continuation(fact.from, fact.to) !== null) return this.unwait(fact);
    if (sessions.continuationFrom(fact.from) !== null) {
      this.unwait(fact);
      void this.decide(fact);
      return true;
    }
    const rx = sessions.getExact(fact.from);
    if (rx?.holder.kind === 'self') return this.unwait(fact); // met again in its stored summary at the next start
    if (this.doubted.has(`${fact.from} ${fact.to}`)) return this.wait(fact); // X grew past what is known clear: read first
    const ty = sessions.getByEngineId(fact.to);
    if (rx === null && ty === null) return this.wait(fact);
    if (rx !== null && ty !== null) {
      // both rows stay
      this.unwait(fact);
      if (sessions.continueSession(fact.from, fact.to, fact.source).outcome === 'kept-two') this.keptTwoOnce(fact);
      return true;
    }
    // (a) the registry holds Y; (b) Y has a transcript, the registry has spoken since the host started, and X is not held
    const written = ty !== null || inHand?.sessionId === fact.to || this.held.has(fact.to) || this.onDisk.has(fact.to);
    if (!this.holders.has(fact.to) && !(written && this.folded && !this.holders.has(fact.from))) return this.wait(fact);
    // The fact and the summaries it consumes leave memory with the transaction, and come back should it roll back
    this.unwait(fact);
    this.index.transaction(() => {
      this.index.onRollback(() => this.wait(fact));
      if (rx === null) {
        // nothing is re-pointed: X's transcript joins T(Y), with X's own summary when one was kept for it
        const own = this.take(fact.from);
        if (own !== null) this.index.onRollback(() => this.restore(fact.from, own));
        const { outcome } = sessions.continueSession(fact.from, fact.to, fact.source, { seamAt: fact.seamAt, clearTo: fact.clearTo, summary: own?.summary ?? fact.summary });
        if (own !== null && outcome !== 'recorded') this.discovered(own.summary, { hold: false, force: true });
        return;
      }
      const kept = this.take(fact.to);
      if (kept !== null) this.index.onRollback(() => this.restore(fact.to, kept));
      sessions.continueSession(fact.from, fact.to, fact.source, { holder: this.holders.get(fact.to) ?? NO_HOLDER, seamAt: fact.seamAt, clearTo: fact.clearTo, summary: fact.summary });
      if (kept !== null) {
        this.discovered(kept.summary, { hold: false, force: true }); // lands on the row: phase 2
      }
      this.retryFrom(fact.to);
    });
    return true;
  }

  // Board 940 (§1: a fact holds only while X has not diverged): a summary of X that shows its last `continued-in` row
  // brings the facts that wait from X up to date: the same successor takes its evidence; a row X wrote past, or one
  // naming another successor, ends a fact read from the transcript. A registry fact can be ahead of X's row (the
  // registry is faster than the row), so it ends only when X wrote past a row naming its successor. A summary whose
  // window does not show the row, of a file grown past where a fact knows it clear, is read from there (§3's check, on
  // a waiting edge): the fact waits for that read, ends when it finds a conversation row, and is tried again when not.
  private supersede(summary: TranscriptSummary): void {
    if (summary.continuedIn === undefined || summary.continuedAt === undefined) {
      for (const facts of [...this.waiting.values()]) {
        for (const fact of [...facts.values()]) {
          const clear = fact.clearTo; // an estimated seam is known clear nowhere (sweep#1)
          if (fact.from === summary.sessionId && clear !== null && summary.size > clear) this.check(fact, clear);
        }
      }
      return;
    }
    const own = ownFact(summary);
    for (const facts of [...this.waiting.values()]) {
      for (const fact of [...facts.values()]) {
        if (fact.from !== summary.sessionId) continue;
        this.doubted.delete(`${fact.from} ${fact.to}`); // the row in the window settles what a read from the seam was asked (its answer is dropped)
        if (own !== null && own.to === fact.to) this.wait({ ...own, source: fact.source });
        else if (fact.source === 'transcript' || summary.continuedIn === fact.to) this.unwait(fact);
      }
    }
  }

  private check(fact: Fact, from: number): void {
    const key = `${fact.from} ${fact.to}`;
    const asked = {};
    this.doubted.set(key, asked);
    void this.read('fs.conversationPast', { sessionId: fact.from, offset: from }).then((past) => {
      if (this.stopped || this.doubted.get(key) !== asked || past === undefined || past === 'missing') return; // a failed read: X's next summary asks again
      this.doubted.delete(key);
      const now = this.waiting.get(fact.to)?.get(fact.from);
      if (now === undefined) return;
      if (past.rows) return void this.unwait(now); // X went its own way
      const cleared = { ...now, clearTo: past.size };
      this.wait(cleared);
      this.write('continuations', () => this.index.transaction(() => this.tryFact(cleared)), [fact.from, fact.to]);
    });
  }

  private wait(fact: Fact): boolean {
    const facts = this.waiting.get(fact.to) ?? new Map<SessionId, Fact>();
    const known = facts.has(fact.from);
    facts.set(fact.from, fact);
    this.waiting.set(fact.to, facts);
    return !known;
  }

  private unwait(fact: Fact): true {
    this.doubted.delete(`${fact.from} ${fact.to}`); // a read still out about it answers nothing now
    const facts = this.waiting.get(fact.to);
    facts?.delete(fact.from);
    if (facts?.size === 0) this.waiting.delete(fact.to);
    return true;
  }

  private retry(to: SessionId, inHand: TranscriptSummary | null = null): void {
    for (const fact of [...(this.waiting.get(to)?.values() ?? [])]) this.tryFact(fact, inHand);
  }

  private retryFrom(from: SessionId): void {
    for (const facts of [...this.waiting.values()]) for (const fact of [...facts.values()]) if (fact.from === from) this.tryFact(fact);
  }

  private retryAll(): void {
    for (let pass = 0; pass < HOP_LIMIT; pass += 1) {
      let changed = false;
      for (const facts of [...this.waiting.values()]) for (const fact of [...facts.values()]) changed = this.tryFact(fact) || changed;
      if (!changed) return;
    }
  }

  // The edge apart, and `from` its own session again with its remembered holder.
  private setApart(from: SessionId, to: SessionId): void {
    const own = this.index.sessions.setApart(from, to, null);
    const holder = this.holders.get(from);
    if (own !== null && holder !== undefined) this.index.sessions.setHolder(from, holder);
  }

  // §3, "A phase-1 continuation whose successor stops being held is undone": the row names the described transcript's
  // session again with its remembered holder, and the facts go back to waiting.
  private withdraw(sessionId: SessionId): void {
    const sessions = this.index.sessions;
    const row = sessions.getExact(sessionId);
    if (row === null) return;
    const path = sessions.pathOf(row.appId);
    if (path.length === 0) return;
    sessions.withdrawContinuation(row.appId, this.holders.get(path[0].from) ?? NO_HOLDER);
    for (const edge of path) this.wait(factOf(edge));
  }

  // A successor's summary kept with its fact (§3, "A successor's summary waits with its fact"): for SUCCESSOR_HOLD_MS
  // past the later of its first arrival and the registry's fold, then applied as any summary is.
  private keep(summary: TranscriptSummary): void {
    const previous = this.held.get(summary.sessionId);
    if (previous?.timer) clearTimeout(previous.timer);
    this.held.set(summary.sessionId, { summary, at: previous?.at ?? Date.now(), timer: null });
    this.armHold(summary.sessionId);
  }

  private armHold(sessionId: SessionId): void {
    const kept = this.held.get(sessionId);
    if (kept === undefined || kept.timer !== null || !this.folded || this.foldedAt === null) return;
    const due = Math.max(kept.at, this.foldedAt) + (this.options.successorHoldMs ?? SUCCESSOR_HOLD_MS);
    kept.timer = setTimeout(() => {
      if (this.held.get(sessionId) !== kept) return;
      this.held.delete(sessionId);
      this.write('successor hold', () => this.discovered(kept.summary, { hold: false, force: true }));
    }, Math.max(0, due - Date.now()));
  }

  // A kept summary taken out of the hold (its timer stopped), and put back as it was.
  private take(sessionId: SessionId): { summary: TranscriptSummary; at: number } | null {
    const kept = this.held.get(sessionId);
    if (kept === undefined) return null;
    if (kept.timer) clearTimeout(kept.timer);
    this.held.delete(sessionId);
    return { summary: kept.summary, at: kept.at };
  }

  private restore(sessionId: SessionId, kept: { summary: TranscriptSummary; at: number }): void {
    if (this.stopped) return;
    const now = this.held.get(sessionId);
    if (now?.timer) clearTimeout(now.timer);
    this.held.set(sessionId, { summary: now?.summary ?? kept.summary, at: Math.min(now?.at ?? kept.at, kept.at), timer: null });
    this.armHold(sessionId);
  }

  private keptTwoOnce(fact: Fact): void {
    const key = `${fact.from} ${fact.to}`;
    if (this.keptTwo.has(key)) return;
    this.keptTwo.add(key);
    console.warn(`[index] ${fact.from} continues in ${fact.to}, and both have rows: kept as two`);
  }

  // What a summary needs before it is applied, without applying it: its predecessor found, and its own fact followed
  // forward through the files that have no row, when that can change where it lands. `unknown`: the exact reads still
  // owed; `unsettled`: with `force`, a predecessor read that was not answered, which settles nothing.
  private prepare(summary: TranscriptSummary, hold: boolean, force: boolean): { unknown: SessionId[] } | { unsettled: true } | { predecessors: Fact[]; ahead: Fact[] | null; joins: boolean } {
    const sessions = this.index.sessions;
    const id = summary.sessionId;
    const described = sessions.describing(id) !== null;
    let predecessors: Fact[] = [];
    if (!described && hold && !this.waiting.has(id)) {
      const found = this.predecessorsOf(summary);
      if ('unknown' in found) return force ? { unsettled: true } : found;
      predecessors = found.facts;
    }
    const own = ownFact(summary);
    if (own === null) return { predecessors, ahead: null, joins: false };
    if (sessions.getByEngineId(own.to) !== null) return { predecessors, ahead: [], joins: true };
    // a row of X is re-pointed by (a) with nothing read, and not by (b) while X is held (Y's summary brings its file then);
    // otherwise the walk finds Y's file for (b) and the edges past it
    if (described && (this.holders.has(id) || this.holders.has(own.to))) return { predecessors, ahead: null, joins: false };
    const walk = this.forward(own.to, force);
    return 'unknown' in walk ? walk : { predecessors, ahead: walk.edges, joins: walk.row };
  }

  // §3, "A fact is followed forward on disk": from a successor with no row, each file's continuation, until a row or the
  // end. A successor with no file yet is the common case (the host answers it missing); a read that failed ends the walk
  // too, and the fact then waits by the rule's own terms.
  private forward(first: SessionId, force: boolean): { unknown: SessionId[] } | { edges: Fact[]; row: boolean } {
    const edges: Fact[] = [];
    for (let at = first, hops = 0; hops < HOP_LIMIT; hops += 1) {
      if (this.index.sessions.getByEngineId(at) !== null) return { edges, row: true };
      const hop = this.hopOf(at);
      if (hop === 'unknown' && !force) return { unknown: [at] };
      if (hop === 'unknown' || hop === 'failed' || hop === null || hop.diverged) return { edges, row: false };
      edges.push(hopFact(at, hop));
      at = hop.successor;
    }
    return { edges, row: false };
  }

  // §3, "A new transcript looks for its predecessor before its row is published": among the rows with its root uuid and
  // the successors the waiting facts name, each continuation followed forward from file to file; the edges passed are
  // facts when that reaches the new transcript. Every candidate is followed, so one round's reads answer each of them
  // and the next round's the files they name. `unknown`: the reads still owed or not answered (§1: a read that fails
  // settles nothing); only the host's answer that a file is missing says it is absent.
  private predecessorsOf(summary: TranscriptSummary): { unknown: SessionId[] } | { facts: Fact[] } {
    const sessions = this.index.sessions;
    const target = summary.sessionId;
    const starts: { path: Fact[]; at: SessionId }[] = [];
    if (summary.rootUuid !== null) for (const at of sessions.withRoot(summary.rootUuid, summary.birthtimeMs ?? null)) if (at !== target) starts.push({ path: [], at });
    for (const facts of this.waiting.values()) for (const fact of facts.values()) if (fact.to !== target) starts.push({ path: [fact], at: fact.to });
    const unknown = new Set<SessionId>();
    for (const start of starts) {
      const path = [...start.path];
      for (let at = start.at, hops = 0; hops < HOP_LIMIT; hops += 1) {
        const hop = this.hopOf(at);
        if (hop === 'unknown' || hop === 'failed') {
          unknown.add(at);
          break;
        }
        if (hop === null || hop.diverged) break;
        path.push(hopFact(at, hop));
        if (hop.successor === target) return { facts: path.slice(start.path.length) };
        if (sessions.getByEngineId(hop.successor) !== null) break;
        at = hop.successor;
      }
    }
    return unknown.size > 0 ? { unknown: [...unknown] } : { facts: [] };
  }

  // A transcript's continuation: what a summary of it shows when it shows the row (the row is on disk for good), else
  // this round's exact read (`failed` when it was not answered); `unknown` when neither has it. A summary without the
  // row says nothing: it may be older than the file (the successor's summary can arrive before the old session's, §3).
  private hopOf(sessionId: SessionId): Hop | 'failed' | 'unknown' {
    const summary = this.held.get(sessionId)?.summary ?? this.index.sessions.summaryOfTranscript(sessionId);
    if (summary?.continuedIn !== undefined && summary.continuedAt !== undefined) return { successor: summary.continuedIn, at: summary.continuedAt, clearTo: summary.size, diverged: summary.continuedThenWrote === true };
    const read = this.answered()?.hops.get(sessionId);
    return read === undefined ? 'unknown' : read;
  }

  // This round's exact reads, when the summary being decided is one of the round's own.
  private answered(): { hops: Map<SessionId, Hop | 'failed'>; pasts: Map<SessionId, Past> } | null {
    return this.answers !== null && this.asking !== null && this.answers.batch.has(this.asking) ? this.answers : null;
  }

  private askingFor<T>(summary: TranscriptSummary, run: () => T): T {
    const before = this.asking;
    this.asking = summary;
    try {
      return run();
    } finally {
      this.asking = before;
    }
  }

  // §3, "A superseded session that runs again", the file: nothing appended past `clear_to`; else the summary's own
  // `continued-in` row naming the edge's successor answers; else this round's exact read. `{}` decides nothing.
  private divergence(summary: TranscriptSummary, edge: Continuation): 'diverged' | 'unknown' | { seamAt?: number; clearTo?: number } {
    if (edge.clearTo !== null && summary.size <= edge.clearTo) return {};
    if (summary.continuedIn === edge.to && summary.continuedAt !== undefined) return summary.continuedThenWrote === true ? 'diverged' : { seamAt: summary.continuedAt, clearTo: summary.size };
    const past = this.answered()?.pasts.get(summary.sessionId);
    if (past === undefined) return 'unknown';
    if (past === 'failed') return {}; // asked again at the transcript's next summary
    return past.rows ? 'diverged' : { ...(past.at !== null && { seamAt: past.at }), clearTo: past.size };
  }

  // Whether a queued summary can be applied with what is known.
  private ready(summary: TranscriptSummary): boolean {
    const owed = { hops: new Set<SessionId>(), pasts: new Set<SessionId>() };
    this.owed(summary, owed);
    return owed.hops.size === 0 && owed.pasts.size === 0;
  }

  private owed(summary: TranscriptSummary, owed: { hops: Set<SessionId>; pasts: Set<SessionId> }): void {
    this.askingFor(summary, () => {
      const edge = this.index.sessions.continuationFrom(summary.sessionId);
      if (edge !== null) {
        if (this.divergence(summary, edge) === 'unknown') owed.pasts.add(summary.sessionId);
        return;
      }
      const ready = this.prepare(summary, true, false);
      if ('unknown' in ready) for (const id of ready.unknown) owed.hops.add(id);
    });
  }

  // The drain's waiting step: the exact reads the summaries owe, asked round by round (each answer can show the next
  // file to read) until none is owed.
  private async readOwed(summaries: TranscriptSummary[], answers: { hops: Map<SessionId, Hop | 'failed'>; pasts: Map<SessionId, Past> }): Promise<void> {
    for (let round = 0; round < READ_ROUNDS && !this.stopped && this.index.unavailable === null; round += 1) {
      const owed = { hops: new Set<SessionId>(), pasts: new Set<SessionId>() };
      try {
        for (const summary of summaries) this.owed(summary, owed);
      } catch {
        return; // a store that cannot be read: the apply logs it
      }
      for (const id of owed.hops) if (answers.hops.has(id)) owed.hops.delete(id);
      for (const id of owed.pasts) if (answers.pasts.has(id)) owed.pasts.delete(id);
      if (owed.hops.size === 0 && owed.pasts.size === 0) return;
      await Promise.all([...[...owed.hops].map(async (id) => answers.hops.set(id, failedIfUndefined(await this.readHopOnce(id)))), ...[...owed.pasts].map((id) => this.readPast(id, answers.pasts))]);
    }
  }

  // X's last qualifying `continued-in` row and whether a conversation row follows it; null too when the store holds no
  // file for X (absence); undefined when a read failed, which settles nothing.
  private async readHopOnce(sessionId: SessionId): Promise<Hop | undefined> {
    const found = await this.read('fs.continuation', { sessionId });
    if (found === undefined) return undefined;
    if (found === 'missing') return null;
    this.onDisk.add(sessionId);
    if (found === null) return null;
    const past = await this.read('fs.conversationPast', { sessionId, offset: found.at });
    return past === undefined || past === 'missing' ? undefined : { successor: found.successor, at: found.at, clearTo: past.size, diverged: past.rows };
  }

  // A superseded transcript's divergence read: from how far it is known clear (or its row naming the successor, when
  // that lies further on), whether a conversation row follows. An edge whose seam was only estimated (no row named the
  // successor when it was made) is known clear nowhere: with no row naming its successor found, nothing is read, and
  // nothing decided, until that row is (sweep#1: rows of the old turn the estimate falls short of are no divergence).
  private async readPast(sessionId: SessionId, pasts: Map<SessionId, Past>): Promise<void> {
    const edge = this.index.sessions.continuationFrom(sessionId);
    if (edge === null) return;
    const found = await this.read('fs.continuation', { sessionId });
    if (found === undefined || found === 'missing') return void pasts.set(sessionId, 'failed');
    const named = found !== null && found.successor === edge.to;
    const from = named ? Math.max(edge.clearTo ?? 0, found.at) : edge.clearTo;
    if (from === null) return void pasts.set(sessionId, 'failed');
    const past = await this.read('fs.conversationPast', { sessionId, offset: from });
    pasts.set(sessionId, past === undefined || past === 'missing' ? 'failed' : { at: named ? found.at : null, rows: past.rows, size: past.size });
  }

  // An exact read: `missing` when the store holds no file for the session (absence), undefined when it failed, quietly
  // (a successor with no file yet is the common case).
  private async read<N extends 'fs.continuation' | 'fs.conversationPast'>(name: N, input: CommandInput<N>): Promise<CommandOutput<N> | 'missing' | undefined> {
    try {
      const result = await this.host.dispatch('engine-host', name, input);
      if (result.ok) return result.value as CommandOutput<N>;
      // an engine host too old to know the reads (§8) answers as one with no file would: the index does as it did before them
      return result.error.code === 'unknown_command' || isTranscriptMissing(result.error.message) ? 'missing' : undefined;
    } catch {
      return undefined;
    }
  }

  // Events about ids a decision is out for wait for it, in their order.
  private heldBack(ids: readonly SessionId[], run: () => void): boolean {
    if (!ids.some((id) => this.gate.has(id))) return false;
    this.gated.push({ ids, run });
    return true;
  }

  private gateOn(ids: readonly SessionId[]): void {
    for (const id of ids) this.gate.set(id, (this.gate.get(id) ?? 0) + 1);
  }

  private gateOff(ids: readonly SessionId[]): void {
    for (const id of ids) {
      const left = (this.gate.get(id) ?? 1) - 1;
      if (left > 0) this.gate.set(id, left);
      else this.gate.delete(id);
    }
    const queued = this.gated;
    this.gated = [];
    const blocked = new Set<SessionId>();
    for (const item of queued) {
      if (item.ids.some((id) => this.gate.has(id) || blocked.has(id))) {
        this.gated.push(item);
        for (const id of item.ids) blocked.add(id);
      } else item.run();
    }
    if (this.discoveries.length > 0 && !this.draining && !this.stopped) {
      this.draining = true;
      setImmediate(() => void this.drainDiscoveries());
    }
  }
  // Board 940 end

  private resetSearch(): void {
    this.searchGeneration += 1;
    this.searchQueue.clear();
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = null;
  }

  private async indexText(): Promise<void> {
    const generation = this.searchGeneration;
    if (this.indexingGeneration === generation || this.stopped) return;
    this.indexingGeneration = generation;
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = null;
    const running = () => !this.stopped && generation === this.searchGeneration;
    try {
      while (this.searchQueue.size > 0 && running()) {
        let next: [AppSessionId, SearchJob] | undefined;
        for (const entry of this.searchQueue) if (entry[1].retryAt <= Date.now()) { next = entry; break; }
        if (!next) break;
        const [appId, job] = next;
        const { summary } = job;
        const current = () => running() && this.searchQueue.get(appId) === job;
        try {
          let cursor: string | undefined;
          do {
            // A pass starts from the stored checkpoint when there is one; the host says whether it could use it (`from`).
            const resume = cursor ? null : this.index.sessionSearch.resume(appId, summary.sessionId);
            const result = await this.command('fs.sessionText', { sessionId: summary.sessionId, ...(cursor ? { cursor } : resume ? { resume } : {}) });
            if (!current()) break;
            if (!result) throw new Error('Conversation text read failed');
            if (result.size !== summary.size || result.mtimeMs !== summary.mtimeMs) throw new Error('Transcript changed while indexing');
            this.applyBefore([summary.sessionId]);
            if (!current()) break;
            // Do not swallow a failed DB write and call the job successful.
            const complete = result.cursor === null;
            const checkpoint = complete ? result.checkpoint ?? null : null;
            if (cursor) this.index.sessionSearch.append(appId, summary.sessionId, result.text, complete, checkpoint, result.spans);
            else if (result.from) {
              if (!this.index.sessionSearch.extend(appId, summary.sessionId, result.size, result.mtimeMs, result.from, result.text, complete, checkpoint, result.spans)) throw new Error('Stored conversation text moved on while indexing');
            } else this.index.sessionSearch.replace(appId, summary.sessionId, result.size, result.mtimeMs, result.text, complete, checkpoint, result.spans);
            cursor = result.cursor ?? undefined;
          } while (cursor && current());
          if (current()) this.searchedAt.set(appId, Date.now());
          if (current()) this.searchQueue.delete(appId);
        } catch (error) {
          if (!current()) continue;
          const delay = SEARCH_RETRY_MS[job.failures++];
          if (delay !== undefined) {
            job.retryAt = Date.now() + delay;
            this.searchQueue.delete(appId);
            this.searchQueue.set(appId, job); // ready jobs do not wait behind a failed one
          } else {
            this.searchQueue.delete(appId);
            try { this.index.sessionSearch.fail(appId, summary.sessionId, summary.size, summary.mtimeMs); }
            catch (failure) { console.error('[index] could not persist conversation search failure:', failure); }
            console.error('[index] conversation search incomplete:', error instanceof Error ? error.message : error);
          }
        }
      }
    } finally {
      if (this.indexingGeneration === generation) this.indexingGeneration = null;
      if (running() && this.searchQueue.size > 0) {
        const delay = Math.max(0, Math.min(...[...this.searchQueue.values()].map((job) => job.retryAt)) - Date.now());
        this.searchTimer = setTimeout(() => { this.searchTimer = null; void this.indexText(); }, delay);
      }
    }
  }

  // `attempt`: 0 for a sync a host start asked for, n for the nth run again of one whose scan failed (SCAN_RETRY_MS)
  private sync(attempt = 0): Promise<unknown> {
    this.syncs = this.syncs.then(async () => {
      if (this.stopped) return;
      // once a host start: a retry gives the text reads that failed since then no second round
      if (attempt === 0) this.index.sessionSearch.retryFailures();
      // board 940 (§4): a binding's chain goes with its pair, on fs.bind and on a known entry alike. Each list is read from
      // the index as it is sent, so neither carries a binding older than one `flushBindings` sent before it: a change
      // committed meanwhile is sent after it (the review of M3: the bare bind's wait had let an older scan clear a chain)
      const bare = this.index.sessions.bindings().filter((b) => b.size === null || b.mtimeMs === null).map((binding) => ({ sessionId: binding.sessionId, appSessionId: binding.appSessionId, ...chainOf(binding) }));
      const generation = this.generation;
      if (bare.length > 0) await this.command('fs.bind', { bindings: bare });
      const known = this.index.sessions.bindings().flatMap((binding) => (binding.size === null || binding.mtimeMs === null ? [] : [{ sessionId: binding.sessionId, appSessionId: binding.appSessionId, size: binding.size, mtimeMs: binding.mtimeMs, facts: binding.facts, ...chainOf(binding) }]));
      // Keep missing transcripts in known so scan still reports removals; a stale text
      // stamp forces a summary without losing the app/engine binding.
      // So does a row without the current rule's facts of the person (one an earlier build wrote, or the rule moved),
      // where the engine host reads them.
      const reads = this.readsFacts();
      const scan = await this.command('fs.scan', {
        known: known.map(({ facts, ...entry }) => (facts || !reads) && this.index.sessionSearch.current(entry.appSessionId, entry.sessionId, entry.size, entry.mtimeMs) ? entry : { ...entry, size: -1, mtimeMs: -1 }),
      });
      if (scan !== null && generation === this.generation && !this.stopped) {
        this.scannedWithFacts = reads;
        this.scanned = true;
        for (const listener of [...this.scanListeners]) listener();
        this.tellApplied(); // P5 O3-D M6: nothing queued, or the drain tells it when the queue empties
      }
      const state = await this.command('fs.state', undefined);
      const folded = (ok: boolean) => {
        if (!this.folded && generation === this.generation && !this.stopped) {
          this.folded = ok;
          for (const listener of [...this.foldedListeners]) listener(ok);
        }
        // board 940: the registry has spoken; the facts that wait are tried, and the successors' holds start to run
        if (ok && this.folded && generation === this.generation && !this.stopped) {
          this.foldedAt = Date.now();
          this.write('continuations', () => this.index.transaction(() => this.retryAll()));
          for (const id of this.held.keys()) this.armHold(id);
        }
      };
      if (state !== null) this.foldHolders(state.holders, () => folded(true));
      else folded(false);
      if (scan === null) this.retrySync(generation, attempt);
    });
    return this.syncs;
  }

  // A failed scan leaves discovery unknown (`scanned`), which holds the inactivity archive and mawsd's discovery wake,
  // and leaves undiscovered what the CLI wrote while the app was closed (seen 2026-11-03: a 7,750-session store's scan
  // outran its deadline, and nothing asked again until the host's next transition). So the sync runs again on
  // SCAN_RETRY_MS while its generation lasts and no other sync's scan has answered in it; past the schedule, discovery
  // waits for the next transition. One retry waits at most, and `syncs` runs one sync at a time.
  private retrySync(generation: number, attempt: number): void {
    if (this.stopped || generation !== this.generation || this.scanned) return;
    const delay = (this.options.scanRetryMs ?? SCAN_RETRY_MS)[attempt];
    if (delay === undefined) {
      console.error(`[index] fs.scan failed ${attempt + 1} times; discovery waits for the engine host's next start`);
      return;
    }
    this.dropScanRetry();
    this.scanRetry = setTimeout(() => {
      this.scanRetry = null;
      if (!this.stopped && generation === this.generation && !this.scanned) void this.sync(attempt + 1);
    }, delay);
  }

  private dropScanRetry(): void {
    if (this.scanRetry) clearTimeout(this.scanRetry);
    this.scanRetry = null;
  }

  private recordChanged(record: SessionRecord, cause: ChangeCause, revision: number): void {
    const appId = record.appId;
    // Within a tick a record goes out once, in its final state, under the first cause the tick saw (a row discovered
    // and then refreshed is still news of a discovery); re-inserted last, so it follows whatever preceded it.
    const previous = this.pending.get(appId);
    this.pending.delete(appId);
    if (cause === 'removed') {
      this.writer?.observeRemoved(appId);
      this.pending.set(appId, { t: 'removed', revision });
    } else {
      this.writer?.observeRecord(record);
      if (cause === 'discovered' || cause === 'facts' || cause === 'holder') this.digest(record);
      // l1-sessions-13: except an archive, which goes out under its own cause, since the renderer closes the session's
      // tabs on the owner's (`update`) and not on a transcript gone from disk (`facts`, perhaps a move): an earlier
      // change in the tick lends it neither. A record discovered this tick stays news of its discovery.
      const archives = record.archived && previous?.t === 'changed' && !previous.record.archived && previous.cause !== 'discovered';
      this.pending.set(appId, { t: 'changed', record, cause: previous?.t === 'changed' && !archives ? previous.cause : cause, revision });
    }
    this.schedule();
  }

  private projectsChangedNow(revision: number): void {
    const projects = this.index.projects.list();
    const shown = new Set(projects.map((p) => p.id));
    for (const project of projects) this.writer?.observeProject(project);
    for (const id of this.shownProjects) if (!shown.has(id)) this.writer?.observeProjectRemoved(id);
    this.shownProjects = shown;
    this.projectsRevision = revision;
    this.schedule();
  }

  private bindingChanged(change: BindingChange): void {
    this.bindingQueue.push(change);
    this.schedule();
  }

  // P5 O9 M6: a foreign session's live phase from its sminos bridge while MAWS drives it (the spine's lane A driver); null
  // when it has no live bridge, which leaves today's `foreign` seed.
  setBridged(appId: AppSessionId, phase: BridgedPhase | null): void {
    if (phase === null) {
      if (!this.bridged.delete(appId)) return;
    } else this.bridged.set(appId, phase);
    const record = this.index.unavailable === null ? this.index.sessions.get(appId) : null;
    if (record) this.digest(record);
  }

  // Sessions nobody runs in MAWS get a digest from what their transcript's tail says, so the sidebar can describe them;
  // a session MAWS runs (`self`) is C5's live fold. P5 O9 M6: one a terminal holds whose bridge MAWS drives reads its
  // phase, activity and pending requests from the bridge.
  // C12: the seed leaves the memory budget's released mark out; main's read model keeps it against a seed with phase
  // `exited` and drops it against a `foreign` one (a terminal or background job took the session after its release).
  private digest(record: SessionRecord): void {
    if (!this.writer || record.holder.kind === 'self') return;
    const summary = this.index.sessions.summaryOf(record.appId);
    const text = summary?.lastAssistantText ?? null;
    const foreign = record.holder.kind === 'terminal' || record.holder.kind === 'background_job';
    const bridged = foreign ? this.bridged.get(record.appId) : undefined;
    this.writer.setDigest({
      appSessionId: record.appId,
      phase: foreign ? 'foreign' : 'exited',
      activity: null,
      lastAssistantLine: text === null ? null : previewLine(text, LAST_LINE_CHARS), // E11 F2b: a summary cached raw reads clean too
      turnStartedAt: null,
      lastTurnEndedAt: summary?.lastRecordAt ?? null, // C5's rebase: the session's last activity (age, recency order)
      context: null,
      cost: null,
      childAgents: { active: 0, done: 0 },
      pendingRequests: 0,
      ...(bridged && bridgedDigest(bridged, record.held)), // P5 O9 M6
    }, { line: record.describes ?? record.engineSessionId ?? undefined, activity: record.engineSessionId ?? undefined }); // RW10 G3
  }

  private schedule(): void {
    this.timer ??= setTimeout(() => this.flush(), this.tickMs);
  }

  // Every change waiting for the tick goes out once, carrying its own revision, in revision order (a project a new
  // record joins was committed, and stamped, before the record).
  private flush(): void {
    this.timer = null;
    const out: { revision: number; send: () => void }[] = [];
    for (const [appSessionId, change] of this.pending) {
      const { revision } = change;
      out.push({
        revision,
        send: () =>
          change.t === 'removed'
            ? this.options.emit('session.removed', { appSessionId, revision })
            : this.options.emit('session.changed', { record: change.record, cause: change.cause, revision }),
      });
    }
    this.pending.clear();
    if (this.projectsRevision !== null) {
      const revision = this.projectsRevision;
      this.projectsRevision = null;
      const projects = this.index.projects.listWithRemoved(); // W11 (I5): as `session.projects.list` answers
      const rows = this.index.projects.list({ includeHidden: true }); // P5 O3-D (D13): every row, for the spine's view
      out.push({ revision, send: () => this.options.emit('session.projects.changed', { projects, revision, rows }) });
    }
    out.sort((a, b) => a.revision - b.revision);
    for (const { send } of out) send();
    this.flushBindings();
  }

  // Consecutive binds become one `fs.bind`; an unbind (cleared engine id, removed record) is its own `fs.unbind`, which
  // also stops whatever followed it.
  private flushBindings(): void {
    const queue = this.bindingQueue;
    this.bindingQueue = [];
    const batches: ({ t: 'bind'; bindings: CommandInput<'fs.bind'>['bindings'] } | { t: 'unbind'; appSessionId: AppSessionId })[] = [];
    for (const change of queue) {
      const { appSessionId, sessionId } = change;
      const last = batches.at(-1);
      const binding = sessionId === null ? null : { sessionId, appSessionId, ...chainOf(change) }; // board 940: with its chain
      if (binding === null) batches.push({ t: 'unbind', appSessionId });
      else if (last?.t === 'bind') last.bindings.push(binding);
      else batches.push({ t: 'bind', bindings: [binding] });
    }
    for (const batch of batches) {
      this.hostWork = this.hostWork.then(() =>
        batch.t === 'bind' ? this.command('fs.bind', { bindings: batch.bindings }) : this.command('fs.unbind', { appSessionId: batch.appSessionId }),
      );
    }
    const unfollows = this.unfollows;
    this.unfollows = [];
    // ticket 1176 (IX-36): the session's history follow is kept, started after the resume's own handoff (which stopped
    // every follow) and the live session's seam and older pages; an engine host of an earlier wire is sent none
    for (const appSessionId of unfollows) {
      this.hostWork = this.hostWork.then(() => this.command('fs.unfollow', { appSessionId, agentId: null, ...(this.reads(UNFOLLOW_KEEP_MINOR) && { keep: 'history' as const }) }));
    }
  }

  private reads(minor: number): boolean {
    const peer = this.host.peer?.('engine-host') ?? null; // null: none served, or a utility host of this build
    return peer === null || peer.minor >= minor;
  }

  private readsFacts(): boolean {
    const peer = this.host.peer?.('engine-host') ?? null; // null: as above
    return peer === null || peer.capabilities.includes(SESSION_FACTS_CAPABILITY);
  }

  private async command<N extends CommandName>(name: N, input: CommandInput<N>): Promise<CommandOutput<N> | null> {
    const result = await this.host.dispatch('engine-host', name, input);
    if (!result.ok) {
      console.error(`[index] ${name} failed:`, result.error.message);
      return null;
    }
    return result.value as CommandOutput<N>;
  }

  // Index writes from host events: a failed write is logged, never thrown into the supervisor's relay. E11: the queued
  // discoveries go first, so every write lands in the order the host sent it; P4 W2-B: those already warm, and those
  // of the sessions the write is `about`.
  private write(what: string, fn: () => unknown, about: readonly (SessionId | null)[] = []): void {
    if (this.index.unavailable !== null) {
      this.logUnavailable();
      return;
    }
    if (what !== 'fs.sessionChanged') this.applyBefore(about);
    try {
      fn();
    } catch (error) {
      console.error(`[index] ${what} could not be applied:`, error instanceof Error ? error.message : error);
    }
  }

  private logUnavailable(): void {
    if (!this.unavailableLogged) console.error(`[index] index unavailable: ${this.index.unavailable}; session records will not follow the store this run`);
    this.unavailableLogged = true;
  }
}

// Board 940: the fact a summary states (its `continued-in` row naming another session, nothing written after it).
function ownFact(summary: TranscriptSummary): Fact | null {
  if (summary.continuedIn === undefined || summary.continuedAt === undefined || summary.continuedThenWrote !== false) return null;
  return { from: summary.sessionId, to: summary.continuedIn, source: 'transcript', seamAt: summary.continuedAt, clearTo: summary.size, summary };
}

const failedIfUndefined = (hop: Hop | undefined): Hop | 'failed' => (hop === undefined ? 'failed' : hop);

function hopFact(from: SessionId, hop: NonNullable<Hop>): Fact {
  return { from, to: hop.successor, source: 'transcript', seamAt: hop.at, clearTo: hop.clearTo, summary: null };
}

function factOf(edge: Continuation): Fact {
  return { from: edge.from, to: edge.to, source: edge.source, seamAt: edge.seamAt, clearTo: edge.clearTo, summary: edge.summary };
}

// Board 940 (§4): what a binding carries beyond its pair, for fs.bind and fs.scan's known alike: `runsAs` while the
// record runs as another session than the transcript it describes, `earlier` while its chain has older folders. Each is
// left out when it has nothing to say; a binding without them says the chain is empty.
function chainOf(binding: { runsAs: SessionId | null; earlier: readonly SessionId[] }): { runsAs?: SessionId; earlier?: SessionId[] } {
  return { ...(binding.runsAs !== null && { runsAs: binding.runsAs }), ...(binding.earlier.length > 0 && { earlier: [...binding.earlier] }) };
}
