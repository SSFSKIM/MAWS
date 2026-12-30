// The filesystem state service (C4 execution document, M2 and M3; charter §4.3): one watcher over the engine's store,
// the discovery scan, the sidecar fold and the holder registry, wired together in the engine host. It knows which
// sessions exist, what their heads and tails say, and who else holds them, and tells main through validated `fs.*`
// events. A followed session (`eventsSnapshot`, `agentEvents`) is backfilled and tailed by a chain follower whose events
// leave as `session.eventBatch`; subagent, workflow and task sidecars are listed and read on change or on request.
// W7: it also watches a contested session (MAWS's own process and a foreign one both hold it) for the foreign process's
// first write, which it reports as `fs.foreignWrite` (main yields MAWS's process), and re-folds a follower that held a
// branch back once the foreign holder exits. X-168: the same exit, with no live process left, has the follower supply
// the `process.exited` the terminal's transcript never holds.
// Read-only: it never writes under the config home. Its one write path is the stored index's checkpoints, through the
// index store under userData (src/engine-host/store/index-store.ts; SB-11), never beside a transcript.
import { createHash } from 'node:crypto';
import { open, realpath, stat } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { performance } from 'node:perf_hooks';
import type { HistoryFindAnswer, HistoryAnswer, HistoryOf } from '@shared/graph/history-place';
import type { HistoryFindInput, HistoryWindowInput, ResultRead, ResultAnswer } from '@shared/ipc/schema/history';
import { Places } from './places';
import type { SessionEvent } from '@shared/graph/events';
import { FOLLOW_RECOVERED, FOLLOW_RELEASED, type WindowBudget } from '@shared/graph/history-window';
import type { AgentId, AppSessionId, EventId, MessageUuid, ParentToolUseId, SessionId } from '@shared/graph/ids';
import type { ForeignHolder } from '@shared/graph/session';
import type { HostEmit } from '@shared/host/runtime';
import type { ClientId, ClientRef } from '@shared/ipc/client'; // P5 O7 M8: an agent's follow held per client
import { TRANSCRIPT_MISSING } from '@shared/ipc/schema/fs'; // board 940
import { count, lineEntry, probing, sessionTag } from '@shared/perf/load-probe'; // perf-under-load M12's Mac diagnostic
import type {
  FsHoldersAnswer,
  FsHoldersQuery,
  FsReadSpillInput,
  FsReadSpillOutput,
  FsScanKnown,
  FsScanResult,
  FsState,
  SearchCheckpoint,
  SubagentEntry,
  WorkflowRun,
} from '@shared/ipc/schema/fs';
import type { PersistedTask, TranscriptSummary } from '@shared/wire/store';
import { SearchTextReader } from './search-text';
import { readSpill } from './artifacts';
import type { IndexStore } from '../store/index-store';
import type { FoldCheckpoint, LoadReport, StoreFailure } from './fold-checkpoint';
import { StoredIndex, type Producer } from './stored-index';
import { Bindings } from './bindings';
import { readContinuation, readConversationPast, storeTranscript } from './continuation';
import type { FileReader, FollowState, LastWord, ReloadReport, WakeReport } from './chain-follower';
import { Discovery, mapConcurrent, matchesKnown, SUMMARY_CONCURRENCY, type ListedTranscript, type StoreHooks } from './discovery';
import { errorClass } from './error-class';
import { PinBudget } from './follow-index';
import { Follow, FsFileReader, QuietFollow, SEAM_READING, SNAPSHOT_WAIT_MS, type AnswerInfo, type FollowOptions, type HistoryPage, type HistoryRequest, type ShadowMode } from './follow'; // perf-under-load M12: QuietFollow, SEAM_READING
import { PageCache } from './page-cache';
import { HolderRegistry, type HolderDeps } from './holders';
import { isMissing } from './sidecars';
import type { StorePaths } from './paths';
import { SubagentReader, subagentLookup } from './subagents';
import { readTail, type TailRead } from './tail-first';
import { sanitizeListId, TaskReader } from './tasks';
import type { IndexBytes, IndexReport } from './transcript-index';
import { classifyStoreEvent, StoreWatcher, type StoreChange, type WatchFn } from './watcher';
import { progressKey, WorkflowReader, workflowProgressEvent, workflowProgressId } from './workflows';

export const PROGRESS_EVERY = 100;
// The host's start-up pass lists and watches but summarises nothing until main's `fs.scan { known }` arrives, so an
// unchanged store costs main one readdir pass; a host that hears nothing from main (driven alone: tests, diagnostics)
// summarises on its own after this long (M4 fix wave). A slow start can take mawsd past it too, so the pass it starts
// gives way to main's scan the moment that arrives (`pass`).
const START_SCAN_FALLBACK_MS = 3_000;
// The floor under coalesced or dropped FSEvents for followed files (residue *Watcher mechanism*): each is poked.
export const RECONCILE_MS = 30_000;
// The floor under a followed file's lost or late FSEvent (an overloaded fseventsd drops some outright): each file a
// follow reads is stat'ed this often, and one that changed since the last look is handled as its event would have
// been. A stat per followed file, and no tick while nothing is followed; the unfollowed tree is not looked at.
export const FOLLOW_STAT_MS = 2_000;
// W7: the most a contest's check reads of what was appended since it last looked; the rest is skipped, not misread.
export const CONTEST_READ_BYTES = 16 * 1024 * 1024;
// The task lists a rescan of tasks/ announces again: the most recently read, so the set is bounded over the host's
// lifetime (debt wave 4). A list read longer ago than this misses only a rescan's announcement; reading it again
// re-admits it, and a watched change to it is announced either way.
const READ_LISTS_CAP = 256;
// How long a follow outlives its session's last interest (`host.interest`, the sessions some client holds open in a tab
// or on screen) before it is stopped and its history let go: a followed transcript holds 0.25 to 1 MB of heap per MB of
// JSONL (158 MB for 625 MB), and before this a follow lived as long as the host. Long enough that switching away and
// back keeps it; reopening after it costs one read-through again (about 3.5 s for 600 MB, never blocking the host).
// perf-under-load M12 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, DL-52): a quiet follow (the older
// pages of a session MAWS's own engine writes, which sends nothing) is held only while some client shows its session
// (`host.interest`'s `shown`), so a tab left in the strip lets its history go after the same time. A follow that sends
// events is held for the whole interest as before: the attention service's turn errors and the owner channel's marks
// of a session written elsewhere reach the app only through its batches.
export const FOLLOW_RELEASE_MS = 2 * 60_000;
// The transcript index (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, §8; IX-11): the most the history
// follows' indexes may hold together by their own reports (B-16) before the least recently used dormant one is dropped
// (B-11), and the page cache's cap in charged bytes (§5; at least twice the hard window, 32 MiB). Planning values: the
// spec's author sets them at the hold after M1c's measured reading, each one line here.
export const INDEX_BUDGET_BYTES = 256 * 1024 * 1024;
export const PAGE_CACHE_BYTES = 64 * 1024 * 1024;
// IX-30: the bytes the first windows' pins hold together, outside the page cache's cap (follow-index.ts `PinBudget`)
export const PIN_BUDGET_BYTES = 32 * 1024 * 1024;
// IX-35 (b), bounded: the restarts a transcript's follow takes in a row before its first window goes out; past them, a
// window that still cannot be sent takes IX-18's read again, whose own bound and fallback then hold
export const WINDOW_RESTARTS_MAX = 2;
// perf-under-load M12's Mac diagnostic: a test launch's shorter grace, MAWS_E2E_FOLLOW_RELEASE_MS, read under MAWS_E2E=1
// only, so the load diagnostics can watch a release without waiting two minutes each time. Never a setting: undefined
// (FOLLOW_RELEASE_MS) unless both are set and the value is a whole number of milliseconds.
export function followReleaseMsOf(env: Record<string, string | undefined>): number | undefined {
  const value = env.MAWS_E2E_FOLLOW_RELEASE_MS;
  return env.MAWS_E2E === '1' && value !== undefined && /^[1-9]\d*$/.test(value) ? Number(value) : undefined;
}
// The transcript index's shadow switch (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, B-15): a test
// launch's history follows answer every read from their index too and count each difference, MAWS_E2E_FOLLOW_SHADOW=1
// read under MAWS_E2E=1 only. Never a setting: it doubles a follow's memory and adds to its reads, so no measured run sets
// it and a person's app never does.
export function followShadowOf(env: Record<string, string | undefined>): boolean {
  return env.MAWS_E2E === '1' && env.MAWS_E2E_FOLLOW_SHADOW === '1';
}
// The transcript index's eviction seam (its spec, IX-24): a test launch's load diagnostic drops a session's dormant index
// as the budget drops one (`FsService.evictDormant`, through B-11's eviction), so the next switch back is the cold read a
// person meets over the budget. MAWS_E2E_INDEX_EVICT=1 read under MAWS_E2E=1 only, by B-15's rule; never a setting. The
// request itself is a file in the load probe's directory (`index-evict-request-engine-host`, holding the app session
// id), served by the probe (onProbeRequest), so it adds no IPC name.
export const INDEX_EVICT_REQUEST = 'index-evict';
// The stored index's runtime seam (its spec, Acceptance 5): `on` or `off` in `index-store-request-engine-host`, served under
// MAWS_E2E=1 and MAWS_E2E_INDEX_STORE=1 only (register.ts)
export const INDEX_STORE_REQUEST = 'index-store';
// The stored index's per-open CPU hook (its spec, Acceptance 5's CPU per open): a test launch's engine host lists, under
// `openCpu`, its own CPU (process.cpuUsage) from the request that opened a session's own event follow to that follow's
// first window commit, and whether the follow loaded a checkpoint. MAWS_E2E_OPEN_CPU=1 read under MAWS_E2E=1 only, by
// B-15's rule; never a setting. Only e2e:load-diag's follow-release launch sets it.
export function openCpuSeamOf(env: Record<string, string | undefined>): boolean {
  return env.MAWS_E2E === '1' && env.MAWS_E2E_OPEN_CPU === '1';
}
export function indexEvictSeamOf(env: Record<string, string | undefined>): boolean {
  return env.MAWS_E2E === '1' && env.MAWS_E2E_INDEX_EVICT === '1';
}
// The least time between two passes a session's agent-file changes drive: a change after a quiet spell is read at once
// (a followed transcript's next `Agent` tool result looks its child's meta up), and what changes while a pass runs or
// within this of its end gathers into one more. A workflow writing many agents at once costs a pass per window, and each
// pass reads only the files that changed, not the session's whole `subagents/` tree (thousands of files for a long one).
export const AGENT_SETTLE_MS = 100;
// After a pass that failed, how long the next one its changes drive waits: a tree that keeps failing to read is not
// walked again on every write.
export const AGENT_RETRY_MS = 5_000;

// The sessions some client holds open (process-table.ts `interest`), and a hook that fires when that may have changed.
// perf-under-load M12: `shown`, those some client draws now (process-table.ts `shown`); absent, the whole set is shown.
export interface InterestSource {
  set(): ReadonlySet<AppSessionId>;
  shown?(): ReadonlySet<AppSessionId>;
  onChange(listener: () => void): () => void;
}

/** One live index on the load probe's `indexes` line field (the transcript index's spec, §10). */
export interface IndexEntry extends IndexReport {
  session: string; // the session's probe tag (sessionTag)
  role: 'history' | 'events' | 'agent' | 'tail';
  state: FollowState | 'dormant' | 'waking';
}

export interface FsServiceOptions {
  paths: StorePaths;
  emit: HostEmit;
  watch?: WatchFn; // tests substitute fs.watch
  holders?: HolderDeps;
  openReader?: (locate: () => string | null) => FileReader; // tests record the reads; production is FsFileReader
  reconcileMs?: number;
  followStatMs?: number; // FOLLOW_STAT_MS
  window?: WindowBudget; // tests' smaller pages
  tailRungs?: readonly number[]; // tests' smaller tail-first rungs (TAIL_RUNGS)
  releaseMs?: number; // FOLLOW_RELEASE_MS
  // The transcript index (its spec, Interfaces): `oracle`, test support's whole-log follow (B-14), made in place of every
  // follow, which then builds no index (a test's, the bench's); `followShadow` compares every read and send of a follow
  // with its index's (B-15: `count` in a test launch, `throw` in a unit test)
  oracle?: (options: FollowOptions) => Follow;
  followShadow?: ShadowMode;
  indexStore?: IndexStore;
  storeMinBytes?: number; // small real files in the service's store tests
  openCpu?: boolean; // the per-open CPU hook (openCpuSeamOf), a test launch's
  indexBudgetBytes?: number; // tests' INDEX_BUDGET_BYTES
  pageCacheBytes?: number; // tests' PAGE_CACHE_BYTES (0: no entry is kept)
  pinBudgetBytes?: number; // tests' PIN_BUDGET_BYTES (0: every first read refused a pin)
  agentRetryMs?: number; // AGENT_RETRY_MS
  log?: (line: string) => void; // P5 O7 M8: the follows' holds and drops (stderr, the host's log, by default)
  activity?: () => void; // P5 Decision Log 273: each change the watcher hears, the reads it starts being the host's work
  hooks?: StoreHooks; // U8c-1: tests hold an interleaving open; undefined in the product
}

/**
 * P5 O7 M8: how the service's log names a client that holds an agent's follow: a short digest of its id, the same at
 * its hold and its release, so a diagnosis can pair them, but never the id itself, which names a remote device.
 */
export const followClientTag = (client: ClientId | string): string => createHash('sha256').update(client).digest('hex').slice(0, 8);

// The replay runs' side of the snapshot seam (ReplayHost): null for an app id no run has.
export interface ReplaySnapshots {
  snapshot(appSessionId: AppSessionId): { events: SessionEvent[]; complete: boolean } | null;
}

type ScanMode =
  | 'command' // fs.scan: every transcript not skipped by `known` is emitted, changed or not (main asked for it)
  | 'refresh'; // fallback and rescans: only what changed since the host or main last looked is emitted; before main's
// first fs.scan (and the fallback) a refresh only lists

type Recovery = 'store' | 'index-error' | 'restart';
// A provisional tail is already reading, or it starts only if a promising SI-2 hint misses before restore.
type TailStart = Promise<unknown> | (() => Promise<unknown>);

// One followed transcript: the session's own (`agentId` null) or one of its agents'.
interface FollowEntry {
  follow: Follow;
  producer?: Producer; // SB-17: a read-again keeps the original fence, never the original fold
  sessionId: SessionId;
  agentId: AgentId | null;
  location: { path: string | null }; // where the transcript is, as last seen; null until the service has seen it
  polled: string | null; // the path the follow stat looks at: the location, or the last one it had (a file gone may return)
  workflows: Map<string, string>; // per run: the progress key last delivered (session follows)
  workflowIds: Map<string, number>; // deliveries per workflow.progress id in this follow, for the occurrence suffix
  workflowWork: Promise<unknown>; // workflow deliveries run one at a time, in change order
  // #1132: whole reads of its runs' progress asked for (one at its start, one per reconcile pass that found a run moved)
  // and the count the last one that read them through covered: the reconcile asks again while one is owed
  workflowReads: { owed: number; done: number };
  usedAt: number; // its last read, or the last moment it was wanted (its session in interest; a quiet one's, shown)
  quiet: boolean; // perf-under-load M12: it sends nothing (a live session's older pages), so it is held while shown alone
  // P5 O7 M8: an agent's follow, by each client that started it (`fs.agentEvents`), with that client's end's unsubscribe;
  // stopped when the last of them unfollows or ends (`release`), never by a client that holds none of it
  holds: Map<ClientId, () => void>;
}

// A session's agent listing kept current, one pass at a time: a walk of the whole tree when a caller asks for the list
// (`listAgents`) or a change is one only a walk can settle, else a read of the agent files that changed alone
// (SubagentReader.update). Changes drive a pass only while something reads the list (`agentsRead`); until then they
// gather here, for a session whose list was read before.
interface AgentSync {
  dir: string | null; // the session directory its listing in `agents` was read from
  changed: Set<string>; // agent files changed since the last pass began (sidecar rels)
  stale: boolean; // a pass failed: the next one walks
  failedAt: number | null; // when the last pass failed, if the one after has not succeeded since
  endedAt: number; // when the last pass ended
  walk: Deferred<SubagentEntry[]> | null; // a walk asked for and not yet begun, which every caller since shares
  pass: Promise<unknown> | null; // the pass running now
  timer: ReturnType<typeof setTimeout> | null; // the wait before the next pass changes drive
  begun: number; // passes begun so far: the running one's number, while one runs
  waiters: { through: number; resolve: () => void }[]; // agentsCaughtUp's, each until pass `through` ends
}

// U8c-1 (M1 decision 4): a session whose transcript was missing where the listing held it, or that a scan's listing did
// not find, until a look decides for it: its generation and the path it was listed at when it was noted.
interface Leaving {
  generation: number;
  path: string | null;
}

// W7: one contested session, watched for the foreign process's first write since the contest began.
interface Contest {
  by: ForeignHolder;
  since: string; // when the foreign process started (ISO; when the contest began, if its record says nothing): a record written before it is history
  offset: number; // where the next check reads from: the file's start at first, then past the last whole line read
  reported: boolean;
  work: Promise<unknown>; // checks run one at a time, in change order
}

export class FsService {
  private readonly paths: StorePaths;
  private readonly emit: HostEmit;
  private readonly log: (line: string) => void;
  private readonly bindings = new Bindings();
  private readonly places: Places;
  private readonly cleaned = new Set<SessionId>(); // known by a scan or seen here, then no longer in the store
  private readonly discovery: Discovery;
  private readonly watcher: StoreWatcher;
  private readonly holders: HolderRegistry;
  private readonly listed = new Map<SessionId, ListedTranscript>(); // the store's transcripts as last listed or seen
  private readonly summaries = new Map<SessionId, TranscriptSummary>();
  private readonly perPath = new Map<string, Promise<unknown>>(); // one summarisation at a time per file, in call order
  // Sessions whose transcript was read (found or found gone) since the running scan began listing. Such a read is
  // newer than the listing, so the scan neither forgets nor re-lists them from its snapshot.
  private readonly observedSinceListing = new Set<SessionId>();
  private scans: Promise<unknown> = Promise.resolve();
  // U8c-1 (M1 decisions 4 and 7): a session is told removed only once a look under every project folder found its
  // transcript nowhere. Its generation is raised at every transcript event naming it and at every summary that lists it,
  // so a look that something newer overtook commits nothing; the sessions noted leaving wait here for the next look,
  // and looks run one at a time.
  private readonly generations = new Map<SessionId, number>();
  private readonly leaving = new Map<SessionId, Leaving>();
  private looks: Promise<void> = Promise.resolve();
  private nextLook: Promise<void> | null = null;
  // Per session noted leaving, settled once a look has decided for it (not when a look only noted it again): what a
  // scan's answer waits for.
  private readonly settling = new Map<SessionId, Deferred<void>>();
  private registryRead: Promise<unknown> = Promise.resolve(); // the holder registry's first read, which a scan orders by
  private lastScanAt: string | null = null;
  private lastScan: FsScanResult | null = null;
  // Until main's first fs.scan (or the fallback), passes list and nothing is summarised.
  private summarising = false;
  private commandsQueued = 0; // main's fs.scan passes enqueued and not yet begun
  private fallback: ReturnType<typeof setTimeout> | null = null;
  // #913: whether main's first fs.scan has arrived, and the app ids a refusal was logged for (once each)
  private mainScanned = false;
  private readonly refusedLogged = new Set<AppSessionId>();
  private listedOnce = false; // #913: the host's first listing of the store has completed
  // The (size, mtime) main holds each transcript's summary for, from its fs.scan `known`: a refresh reads none of those
  // that still match.
  private readonly known = new Map<SessionId, { size: number; mtimeMs: number }>();
  private stopped = false;
  private readonly openReader: (locate: () => string | null) => FileReader;
  private readonly reconcileMs: number;
  private reconcile: ReturnType<typeof setInterval> | null = null;
  private readonly followStatMs: number;
  private followStat: ReturnType<typeof setInterval> | null = null; // armed while something is followed
  private followStatting = false;
  private readonly statted = new Map<string, string>(); // each followed file as the follow stat last saw it (stampOf)
  private readonly window: WindowBudget | undefined;
  private readonly tailRungs: readonly number[] | undefined;
  private readonly releaseMs: number;
  private readonly oracle: ((options: FollowOptions) => Follow) | undefined;
  private readonly stored?: StoredIndex;
  private readonly retiring = new Set<AppSessionId>(); // SB-17: an accepted forget, for good
  private readonly tailDecisions = new Set<{ owner: AppSessionId }>(); // SI-2: before a start owns the key
  private readonly proactive = new WeakSet<Follow>();
  private readonly usable = new WeakMap<Follow, () => void>(); // §8: quiet follows, first complete answer
  // openCpuSeamOf: each session's open under way, from its opening request, while the hook is armed
  private readonly opening: Map<AppSessionId, { at: number; started: number; cpu: NodeJS.CpuUsage }> | null;
  private readonly followShadow: ShadowMode | undefined;
  // The transcript index, M2: the service's page cache (§5) and the budget dormant indexes are dropped for (§8, B-11)
  private readonly pageCache: PageCache;
  private readonly pins: PinBudget; // IX-30
  private readonly indexBudget: number;
  private overBudget = false; // the last budget pass ended over it with nothing dormant left to drop (counted once)
  // IX-18: the follows read again because their index threw, until that read is through (its rebuild, §10)
  private readonly indexErrors = new Set<string>();
  // IX-18 as amended (2026-12-14): the follows whose index has thrown once (read again with an index), and those whose
  // read again threw too, followed from then on with no index (answering from a log, as before M2). Each of these is
  // kept by the transcript (`faultKey`, the panel's gap-sweep#3): a fault is the transcript's input, so another
  // transcript bound to the same app session starts with none, and (ticket 1176) the session's event follow and its
  // history follow, which read the one transcript, share it
  private readonly indexThrew = new Set<string>();
  private readonly indexless = new Set<string>();
  // IX-35 (b), bounded: the restarts in a row of a follow (by key and the engine transcript bound to it,
  // `transcriptKey`) whose first window could not be sent, until one is sent
  private readonly restarts = new Map<string, number>();
  private readonly tails = new Set<Follow>(); // M4: the tail-first reads' follows, each while its read lasts (`indexEntries`)
  private readonly agentRetryMs: number;
  private interest: InterestSource | null = null; // absent (tests, diagnostics), follows are never released for it
  private interested: ReadonlySet<AppSessionId> = new Set();
  private shown: ReadonlySet<AppSessionId> = new Set(); // perf-under-load M12: what some client draws now
  // perf-under-load M12 (its review): the sessions whose quiet follow was let go while they stayed in interest; shown
  // again, each is followed again at once, since a transcript that stayed mounted asks for no first page
  private readonly quietReleased = new Set<AppSessionId>();
  private offInterest: (() => void) | null = null;
  private readonly follows = new Map<string, FollowEntry>(); // by followKey(appSessionId, agentId)
  private readonly starting = new Map<string, Promise<FollowEntry>>();
  // P5 O7 M8: by follow key, the `fs.agentEvents` readers with a client that are waiting for the follow they will hold;
  // an unheld follow is stopped only once none waits (`unheld`)
  private readonly awaiting = new Map<string, number>();
  private readonly subagentReader = new SubagentReader();
  private readonly searchReader = new SearchTextReader();
  private readonly agents = new Map<SessionId, SubagentEntry[]>(); // each session's agents as last listed
  private readonly agentSyncs = new Map<SessionId, AgentSync>(); // every session whose agents were listed or asked for
  private readonly workflowReader = new WorkflowReader();
  // #1132: each session whose workflow runs were read (a client's `fs.workflows`, or its follow), with each run's change
  // key (WorkflowReader.stamps) as the reconcile last saw it: taken before the first read, then moved by the reconcile only
  // (a run a read returned that the baseline lacked is held at READ_UNSTAMPED until the next pass)
  private readonly workflowRuns = new Map<SessionId, Map<string, string>>();
  private sidecarReconcile: Promise<void> | null = null;
  private readonly taskReader: TaskReader;
  // C8b start (M4 task 6): the lists a reader asked for, by sanitised id, announced again after a rescan of tasks/;
  // insertion-ordered as least to most recently read, at most READ_LISTS_CAP (debt wave 4)
  private readonly readLists = new Set<string>();
  // C8b end
  private replays: ReplaySnapshots | null = null;
  private readonly contests = new Map<SessionId, Contest>(); // W7
  private readonly foreignLeftAt = new Map<SessionId, number>(); // W7: when each session's last foreign holder went
  private readonly activity: () => void; // P5 Decision Log 273
  private readonly hooks: StoreHooks | undefined; // U8c-1 (M1 decision 8)
  // Board 940 (§4): the successor each session continued in, as the registry told it (`fs.continued`), so a follower of
  // the old session hears of its successor's holder after the registry has let the pair go
  private readonly continuedIn = new Map<SessionId, SessionId>();

  constructor(options: FsServiceOptions) {
    this.paths = options.paths;
    this.emit = options.emit;
    this.log = options.log ?? ((line) => console.error(line));
    this.activity = options.activity ?? (() => {});
    this.hooks = options.hooks;
    if (options.indexStore) {
      this.stored = new StoredIndex(options.indexStore, this.log, options.storeMinBytes);
      // SB-17: the answer at commit, not what this producer saw at its start or how the binding got here.
      options.indexStore.checkOwnerWith((key, owner) => {
        if (this.retiring.has(owner as AppSessionId)) return false;
        const bound = this.bindings.appIdOf(key.sessionId as SessionId);
        return bound === null ? null : bound === owner; // before main's first scan: preserve, never load or write
      });
    }
    this.openReader = options.openReader ?? ((locate) => new FsFileReader(locate));
    this.reconcileMs = options.reconcileMs ?? RECONCILE_MS;
    this.followStatMs = options.followStatMs ?? FOLLOW_STAT_MS;
    this.window = options.window;
    this.tailRungs = options.tailRungs;
    this.releaseMs = options.releaseMs ?? FOLLOW_RELEASE_MS;
    this.places = new Places(this.releaseMs);
    this.oracle = options.oracle;
    this.followShadow = this.oracle === undefined ? options.followShadow : undefined;
    this.opening = options.openCpu === true ? new Map() : null;
    this.pageCache = new PageCache(options.pageCacheBytes ?? PAGE_CACHE_BYTES);
    this.pins = new PinBudget(options.pinBudgetBytes ?? PIN_BUDGET_BYTES);
    this.indexBudget = options.indexBudgetBytes ?? INDEX_BUDGET_BYTES;
    this.agentRetryMs = options.agentRetryMs ?? AGENT_RETRY_MS;
    this.taskReader = new TaskReader(options.paths);
    this.discovery = new Discovery(options.paths, options.hooks);
    this.watcher = new StoreWatcher(options.paths, (change) => this.onChange(change), { watch: options.watch });
    this.holders = new HolderRegistry(
      options.paths,
      (sessionId, holder, registry, job) => {
        this.send('fs.holderChanged', { sessionId, appSessionId: this.bindings.appIdOf(sessionId), holder, registry, job });
        if (holder.kind === 'none') this.foreignLeftAt.set(sessionId, Date.now()); // W7
        else this.foreignLeftAt.delete(sessionId);
        // The session's own followers hear of it in their own order. Its foreign holder exited: W7, a follower that kept
        // MAWS's branch in view meanwhile folds the other one in, and X-168, with no live process left, the follower
        // supplies the exit the transcript lacks (ChainFollower.refold). A holder came or changed: the follower reads it,
        // and a holder that returns arms the next exit. Board 940 (§4): so do the followers whose conversation runs on in
        // this session (`carriedBy`).
        // The transcript index (§6): a dormant follow owes the change, in order, to its wake (Follow.holderChanged).
        for (const entry of this.follows.values()) {
          if (entry.agentId !== null || !(entry.sessionId === sessionId || this.carriedBy(entry, sessionId))) continue;
          void entry.follow.holderChanged(holder.kind === 'none');
        }
      },
      {
        ...options.holders,
        contests: (sessionId, by, startedAt) => this.contestChanged(sessionId, by, startedAt),
        held: (sessionId, held) => this.send('fs.heldChanged', { sessionId, appSessionId: this.bindings.appIdOf(sessionId), held }),
        // board 940
        continued: (sessionId, successor, jobId) => {
          this.continuedIn.set(sessionId, successor);
          this.send('fs.continued', { sessionId, successor, jobId });
        },
      },
    );
  }

  // Watch first, so nothing written meanwhile is missed; then read the registry and list the store. Summarising waits
  // for main's fs.scan, which says what it already holds; without one the fallback summarises everything.
  async start(): Promise<void> {
    this.watcher.start();
    void this.stored?.store.open(); // catalog in parallel with the listing; a first load awaits it
    this.reconcile = setInterval(() => {
      this.pokeFollows(() => true);
      void this.reconcileSidecars();
      this.releaseUnwanted();
    }, this.reconcileMs);
    this.fallback = setTimeout(() => {
      this.fallback = null;
      if (this.summarising || this.stopped) return;
      this.summarising = true;
      void this.enqueueScan(null, 'refresh').catch(logScanFailure);
    }, START_SCAN_FALLBACK_MS);
    this.registryRead = this.holders.start();
    // #913: settled however the first listing ends, so a failed one leaves reads as they were before (locatedOrListed)
    await Promise.all([this.registryRead, this.enqueueScan(null, 'refresh').finally(() => this.firstListingEnded())]);
  }

  // SB-14a: even a failed first listing leaves a host serving and the daily erase deadline running.
  private firstListingEnded(): void {
    this.listedOnce = true;
    if (this.stored && !this.stopped) {
      const store = this.stored.store;
      const sweep = () => void store.sweep().catch(() => this.log('[fs] transcript index: sweep failed'));
      sweep(); // SB-14a: the first listing, then daily; never keep a host alive to sweep
      const timer = setInterval(sweep, 24 * 60 * 60 * 1000);
      timer.unref();
      this.onStop(() => clearInterval(timer));
    }
  }

  // What is undone when the service stops, beside its own timers (a test seam's registration, `onStop`)
  private readonly stopHooks: Array<() => void> = [];

  /** Runs `undo` when the service stops (registerFs: the eviction seam's probe request). */
  onStop(undo: () => void): void {
    this.stopHooks.push(undo);
  }

  stop(): void {
    this.stopped = true;
    for (const undo of this.stopHooks.splice(0)) undo();
    if (this.fallback) clearTimeout(this.fallback);
    this.watcher.stop();
    this.holders.stop();
    if (this.reconcile) clearInterval(this.reconcile);
    if (this.followStat) clearInterval(this.followStat);
    this.offInterest?.();
    for (const [key, entry] of [...this.follows]) this.drop(key, entry);
    for (const sync of this.agentSyncs.values()) if (sync.timer) clearTimeout(sync.timer);
    this.places.stop();
    this.searchReader.stop();
  }

  /**
   * The transcript index (its spec, §10): each live index, by its follow's role and state, with its report by the memory
   * model's five terms (B-16), for the load probe's `indexes` line field; sessions by their probe tag, never more (B-17).
   * A history follow is the quiet follow under `historyKey`; a tail-first read's follow is not in the map, and is listed
   * from `tails` while it lives.
   */
  /** IX-30: the bytes the first windows' pins hold now, for the load probe's `pinned` line field. */
  pinnedBytes(): number {
    return this.pins.bytes;
  }

  indexEntries(): IndexEntry[] {
    const entries: IndexEntry[] = [];
    for (const follow of this.tails) {
      const report = follow.indexReport();
      if (report === null) this.tails.delete(follow); // stopped: its read is over
      else entries.push({ session: sessionTag(follow.appSessionId), role: 'tail', state: follow.state, ...report });
    }
    for (const entry of this.follows.values()) {
      const report = entry.follow.indexReport();
      if (report === null) continue;
      const role = entry.agentId !== null ? 'agent' : entry.quiet ? 'history' : 'events';
      const rest = entry.follow.rest;
      entries.push({ session: sessionTag(entry.follow.appSessionId), role, state: rest === 'awake' ? entry.follow.state : rest, ...report });
    }
    return entries;
  }

  state(): FsState {
    const watches = this.watcher.status();
    return {
      configHome: this.paths.configHome,
      watching: watches.projects === 'open' && watches.sessions === 'open',
      projects: countSlugs(this.listed.values()),
      sessions: this.listed.size,
      bound: this.bindings.size,
      followed: [...this.follows.values()].map(({ follow }) => ({ appSessionId: follow.appSessionId, agentId: follow.agentId })),
      holders: this.holders.holders().map(({ sessionId, holder, held }) => ({ sessionId, appSessionId: this.bindings.appIdOf(sessionId), holder, held })),
      lastScanAt: this.lastScanAt,
      lastScan: this.lastScan,
    };
  }

  // SB-15: in addition to the header owner (even when unbound), every path the session currently names.
  async purgeAppSession(appSessionId: AppSessionId): Promise<void> {
    if (!this.stored) return;
    const chain = this.bindings.chainOf(appSessionId);
    const sessions = [this.bindings.sessionIdOf(appSessionId), ...chain.earlier, chain.runsAs].filter((id) => id !== null);
    const paths = sessions.flatMap((id) => this.listed.get(id)?.path ?? []);
    // Called only once IPC has accepted the forget. No await between retirement and enqueueing the purge:
    // even a new session.events falling through to disk during the erase can no longer commit (SB-17).
    this.retiring.add(appSessionId);
    return this.stored.forget(appSessionId, paths, sessions);
  }

  switchStore(enabled: boolean): void {
    void this.stored?.switch(enabled);
  }

  // Main's scan: binds every known pair, skips the transcripts whose size and mtime it already holds, and emits
  // `fs.sessionChanged` for every other one, plus `fs.sessionRemoved` for known sessions whose transcript is gone.
  // Scans run one at a time; `durationMs` is the time from this call to its answer, including any scan it waited behind
  // (at start-up, the host's own first pass), so it reads as what the caller waited for.
  scan(known: readonly FsScanKnown[]): Promise<FsScanResult> {
    this.summarising = true;
    if (this.fallback) clearTimeout(this.fallback);
    this.fallback = null;
    // A reconnect can displace a mapped sender or a start mid-read. The same synchronous handoff as fs.bind
    // must precede the scan, including stopping a load that has not published its first window yet (SB-18).
    const bound = this.bind(known);
    for (const { sessionId, size, mtimeMs } of known) this.known.set(sessionId, { size, mtimeMs });
    this.mainScanned = true; // #913
    this.commandsQueued += 1;
    const scan = this.enqueueScan(new Map(known.map((entry) => [entry.sessionId, entry])), 'command');
    return Promise.all([scan, bound]).then(([result]) => result);
  }

  // `fs.bind`: each pair replaces whatever pair either id held. The pairs are in place when this returns (a replay's
  // launch relies on that); an app id whose engine id changed (the engine's `/clear` starts a new transcript under the
  // same process) has its followers stopped, and a followed session is followed again on its new transcript, which
  // the returned promise waits for.
  // Board 940 (§4): each binding's chain (`runsAs`, `earlier`) is set beside its pair; an app id whose chain alone changed
  // has its agents told again, read across the folders its chain now names.
  bind(bindings: readonly Pick<FsScanKnown, 'sessionId' | 'appSessionId' | 'runsAs' | 'earlier'>[]): Promise<void> {
    const moved = new Set<AppSessionId>();
    const rechained = new Set<AppSessionId>();
    for (const { sessionId, appSessionId } of bindings) {
      const previous = this.bindings.sessionIdOf(appSessionId);
      if (previous !== null && previous !== sessionId) moved.add(appSessionId);
      const displaced = this.bindings.appIdOf(sessionId);
      if (displaced !== null && displaced !== appSessionId) moved.add(displaced);
      this.bindings.bind(sessionId, appSessionId);
    }
    // A /clear can already have displaced the previous pair. Every stated binding, not just a detected
    // displacement, invalidates the other owners' roles (SB-17).
    if (this.stored && bindings.length) this.stored.bound(new Map(bindings.map(({ sessionId, appSessionId }) => [sessionId, appSessionId])));
    for (const binding of bindings) if (this.bindings.setChain(binding.appSessionId, binding)) rechained.add(binding.appSessionId);
    for (const appSessionId of rechained) if (!moved.has(appSessionId)) this.agentsRechained(appSessionId);
    // The stale followers leave now, before anything awaits, so a snapshot asked the moment this returns follows the new
    // transcript rather than answering or joining the old one. A follower still starting was started under the old id:
    // its key is released at once, and when it resolves `ensureFollow` stops it instead of storing it.
    return Promise.all(
      [...moved].map((appSessionId) => {
        const deciding = this.invalidateTailDecisions(appSessionId);
        const starts = [...this.starting].filter(([key]) => key.startsWith(`${appSessionId}\0`));
        for (const [key] of starts) this.starting.delete(key);
        // A provisional reader waiting on SI-2 expects a window even if it had no start in the map yet.
        // Transfer that demand on rebind; the resume handoff below deliberately consumes it instead (IX-36).
        const followed = this.dropStaleFollows(appSessionId) || deciding || starts.some(([key]) => key === followKey(appSessionId, null));
        return this.refollow(appSessionId, followed, starts.map(([, starting]) => starting));
      }),
    ).then(() => undefined);
  }

  // Stops the followers of an app id that follow a transcript other than the one it is bound to now; answers whether
  // the session's own follower was among them. Ticket 1176: its history follow is not that one: it sends nothing, so a
  // live session rebound (a `/clear`) is not followed again with events beside its process; its history is read anew
  // when it is asked for
  private dropStaleFollows(appSessionId: AppSessionId): boolean {
    const current = this.bindings.sessionIdOf(appSessionId);
    let followed = false;
    for (const [key, entry] of this.follows) {
      if (!key.startsWith(`${appSessionId}\0`) || entry.sessionId === current) continue;
      followed ||= entry.agentId === null && !entry.quiet;
      this.drop(key, entry);
    }
    return followed;
  }

  // Followers of an app id whose engine id changed describe a transcript that is no longer the app session's: they stop,
  // and the session's own is started again on the transcript the app id is bound to now, if any.
  private async refollow(appSessionId: AppSessionId, followed: boolean, staleStarts: Promise<FollowEntry>[]): Promise<void> {
    const current = this.bindings.sessionIdOf(appSessionId);
    if (followed && current !== null) await this.ensureFollow(appSessionId, null, () => this.followSession(appSessionId, current));
    await Promise.allSettled(staleStarts); // each stops itself on resolving (ensureFollow)
  }

  // Replay runs (M5) bind their ids here and answer the snapshot for them from the runner's materialised events.
  serveReplays(replays: ReplaySnapshots): void {
    this.replays = replays;
  }

  // `fs.unbind` (C10's ask, M4): main cleared the record's engine id, so the pair goes and whatever followed the session
  // under that app id stops; later events for the engine id carry no app id until main binds it again. An app id main
  // never bound (or already unbound) is a no-op, not an error.
  async unbind(appSessionId: AppSessionId): Promise<void> {
    if (this.bindings.sessionIdOf(appSessionId) === null) return;
    await this.unfollow(appSessionId, null);
    this.bindings.unbind(appSessionId);
  }

  // perf-under-load M12's confirming review: the transcript the app session is bound to now (null: none), which a
  // still-reading cursor names, so a rebind (a /clear's new transcript) loses the cursor
  transcriptOf(appSessionId: AppSessionId): SessionId | null {
    return this.bindings.sessionIdOf(appSessionId);
  }

  // W7: whether a foreign process holds the app session's engine session now or held it at or after `since` (a MAWS
  // process's exit): from then on the transcript, as that process wrote it, is the session's history (C3's
  // `session.events` reads disk), also once the foreign process has gone.
  heldElsewhere(appSessionId: AppSessionId, since: string | null = null): boolean {
    const sessionId = this.bindings.sessionIdOf(appSessionId);
    if (sessionId === null) return false;
    if (this.holders.holderOf(sessionId).kind !== 'none') return true;
    const left = this.foreignLeftAt.get(sessionId);
    return since !== null && left !== undefined && left >= Date.parse(since);
  }

  // `fs.holders`: the registry read now, filtered by session id or directory (HolderRegistry.liveNow).
  async holdersNow(query: FsHoldersQuery): Promise<FsHoldersAnswer> {
    const live = await this.holders.liveNow(query);
    return {
      refreshedAt: new Date().toISOString(),
      holders: live.map(({ sessionId, holder, cwd, entrypoint }) => ({ sessionId, appSessionId: this.bindings.appIdOf(sessionId), holder, cwd, ...(entrypoint === undefined ? {} : { entrypoint }) })),
    };
  }

  // The seam C3's `session.events` calls for an app session with no live process (and the temporary handler until C3
  // lands): starts following the session's transcript if nothing follows it yet and answers a window of its history
  // (follow.ts `snapshot`: the newest by default, the page before `before`, the first `limit` events, or one agent's
  // slice). A fresh follow is given up to SNAPSHOT_WAIT_MS to finish its backfill; one still reading answers an empty
  // page and sends its newest window as `session.eventBatch` when done, and the deterministic ids make any overlap
  // harmless. `complete` is true once backfilled. `quiet`: the session's live process writes the transcript, and only
  // its older pages are asked of it, from a follow that emits nothing (`historyKey`) unless one already follows it.
  // 2026-11-24, tail-first (tail-first.ts): a read that takes a `provisional` newest window, of a session whose follow has
  // not read its transcript through, is answered from the transcript's end while the follow reads it from the start,
  // when the tail answers first; the follow's `following` then says its own window is there to be read.
  async eventsSnapshot(appSessionId: AppSessionId, agentId: AgentId | null, request: HistoryRequest = {}, quiet = false): Promise<HistoryPage> {
    if (agentId !== null) return this.agentEvents(appSessionId, agentId, request);
    if (!probing()) return this.historyPage(appSessionId, request, quiet);
    const info: AnswerInfo = { bytesRead: 0, from: 'log', waited: false };
    return this.probedRead('eventsSnapshot', request.before == null ? 'first' : 'older', appSessionId, () => this.historyPage(appSessionId, request, quiet, info), (page) => (page.complete ? 'complete' : 'reading'), info);
  }

  // perf-under-load M12's Mac diagnostic: with the load probe on, a read of a session's history is counted by name
  // (`fs.<read>`, and its wall milliseconds in `fs.<read>.ms`) and listed on the next line under `reads` with its
  // session's tag, the page it served (a first page, as a switch asks, or an older one, as a scroll does), its start and
  // its outcome, so a tab switch is paired with the read that served it. The callers ask `probing()` first: off, each is
  // its one plain call.
  // The transcript index (§10): an eventsSnapshot's entry also says what it read of the file to answer (`bytesRead`),
  // whence (`from`: the log, the index's rows, or the page cache alone) and whether it waited for a wake (`waited`); under
  // the shadow switch, what its comparison found (`shadow`: match, mismatch or skip; the panel's gap-sweep#5).
  private async probedRead<T>(read: 'eventsSnapshot' | 'historySeam', page: 'first' | 'older', appSessionId: AppSessionId, run: () => Promise<T>, outcome: (value: T) => string, info?: AnswerInfo): Promise<T> {
    const at = Date.now();
    const started = performance.now();
    const value = await run();
    const ms = performance.now() - started;
    count(`fs.${read}`);
    count(`fs.${read}.ms`, ms);
    lineEntry('reads', { read, page, session: sessionTag(appSessionId), at, ms: Math.round(ms * 10) / 10, outcome: outcome(value), ...(info && { bytesRead: info.bytesRead, from: info.from, waited: info.waited }), ...(info?.shadow !== undefined && { shadow: info.shadow }) });
    return value;
  }

  private async historyPage(appSessionId: AppSessionId, request: HistoryRequest, quiet: boolean, info?: AnswerInfo): Promise<HistoryPage> {
    const replay = this.replays?.snapshot(appSessionId);
    if (replay) return replay;
    this.locatedOrListed(appSessionId); // #913
    // openCpuSeamOf: a request for a session nothing follows opens it; the first such request is the open's start
    if (this.opening && !quiet && !this.opening.has(appSessionId) && this.takesTail(appSessionId)) this.opening.set(appSessionId, { at: Date.now(), started: performance.now(), cpu: process.cpuUsage() });
    if (quiet || !takesProvisional(request) || !this.takesTail(appSessionId)) {
      const follow = await this.historyFollow(appSessionId, quiet);
      const page = await snapshotOf(follow, request, info);
      if (page.complete) this.usable.get(follow)?.();
      return page;
    }
    const sessionId = this.sessionOf(appSessionId);
    const path = this.listed.get(sessionId)?.path;
    let producer: Producer | undefined;
    let fast: boolean | undefined;
    if (path && this.stored && this.storeRefusal(appSessionId, sessionId) === null) {
      // IX-36: a resume keeps the same binding. Its unfollow must cancel even a decision waiting on the
      // header or a stat, before ensureFollow has a start of its own to stop.
      const decision = { owner: appSessionId };
      this.tailDecisions.add(decision);
      try {
        producer = await this.stored.begin(path, sessionId, appSessionId, 'events');
        fast = producer && await this.stored.fast(producer, this.openReader(() => path));
        if (this.stopped || !this.tailDecisions.has(decision)) return { complete: false, events: [] };
      } finally {
        this.tailDecisions.delete(decision);
      }
      // SI-2 is only a hint. Recheck admission after the stat: another request may have started the follow.
      if (this.bindings.sessionIdOf(appSessionId) !== sessionId || !this.takesTail(appSessionId)) return snapshotOf(await this.historyFollow(appSessionId, false), request, info);
    }

    // SI-2: a fast hint skips the head start, but only a verified snapshot skips the tail itself. Start
    // the fallback inside the one reserved follow, never a second snapshot read or a tail on SB-18 recovery.
    let wanted = true;
    let cancel: (() => void) | undefined;
    const tail = deferred<{ value: HistoryPage } | null>();
    const startTail = () => {
      if (!wanted || this.stopped || this.bindings.sessionIdOf(appSessionId) !== sessionId || this.holders.contestedBy(sessionId) !== null) return Promise.resolve(null);
      count('fs.store.tail');
      const reading = this.readTail(appSessionId, () => wanted, async (follow) => {
        const page = await follow.tailWindow();
        return page === null ? null : { value: page };
      });
      cancel = reading.cancel;
      void reading.read.then((taken) => tail.resolve(this.bindings.sessionIdOf(appSessionId) === sessionId ? taken : null), tail.reject);
      return tail.promise;
    };
    const pending = this.historyFollow(appSessionId, false, fast ? startTail : startTail(), producer);
    try {
      return await tailOrFull(pending, tail.promise, (follow) => follow.snapshot(request, info), (failure) => {
        // the follow failed to start after the tail answered: the provisional reader is told, as a follow that failed
        // reading is (`fs.followState` `error`), so it reads again rather than wait for a `following` that never comes
        this.send('fs.followState', { appSessionId, agentId: null, state: 'error', chainLength: 0, leafUuid: null, gap: null, skippedLines: 0, message: failure instanceof Error ? failure.message : String(failure) });
      });
    } finally {
      // answered: the tail is let go now, its follow stopped (its pin given back) though a read or a lookup of it is still
      // out (the panel's scalpel-4#4)
      wanted = false;
      cancel?.();
    }
  }

  private invalidateTailDecisions(owner: AppSessionId): boolean {
    const before = this.tailDecisions.size;
    for (const decision of this.tailDecisions) if (decision.owner === owner) this.tailDecisions.delete(decision);
    return this.tailDecisions.size !== before;
  }

  // 2026-11-24, tail-first: whether a newest window may be read from the transcript's end: only for a session nothing
  // follows yet (a follow already reading has its own cut of a file still being written, which the tail's would not
  // match), and not while MAWS's own process and a foreign one contest it (W7: which branch stays in view depends on
  // records the tail may not hold).
  private takesTail(appSessionId: AppSessionId): boolean {
    const sessionId = this.bindings.sessionIdOf(appSessionId);
    const key = followKey(appSessionId, null);
    return sessionId !== null && !this.follows.has(key) && !this.starting.has(key) && this.holders.contestedBy(sessionId) === null;
  }

  // UX wave, ticket 777: the cursor before a live launch's seam in its session's transcript (Follow.seamCursor), read
  // through the quiet follow its older pages come from, given the backfill the same SNAPSHOT_WAIT_MS a window is; null
  // when the transcript holds nothing before the seam or was not read through in that time, and for a replay.
  // `journal`, the launch's message uuids, is read once the transcript has been: a message of the launch it already
  // holds has reached the stream by then, so the seam is never past it; null when they cannot place it.
  // perf-under-load M12's Mac diagnostic: `page`, which page the seam is read for (a live session's first page, or the
  // page before a still-reading cursor), named on the probe; and RW5's (Follow.seamCursor): what a follow's look at a file
  // it had read none of found answers the cursor's asks, never a first page's.
  async historySeam(appSessionId: AppSessionId, journal: () => Promise<readonly MessageUuid[] | null>, page: 'first' | 'older' = 'first'): Promise<EventId | null> {
    if (this.replays?.snapshot(appSessionId)) return null;
    if (!probing()) return this.seamOf(appSessionId, journal, page);
    const info: AnswerInfo = { bytesRead: 0, from: 'log', waited: false };
    return this.probedRead('historySeam', page, appSessionId, () => this.seamOf(appSessionId, journal, page, info), (seam) => (seam === SEAM_READING ? 'reading' : seam === null ? 'none' : 'cursor'), info);
  }

  /** Whether the session's history before `cursor`, which an answer of its history follow named, holds a message to the person (Follow.messageBefore). */
  messageBefore(appSessionId: AppSessionId, cursor: EventId): boolean {
    const held = this.follows.get(followKey(appSessionId, null)) ?? this.follows.get(historyKey(appSessionId));
    return held?.follow.messageBefore(cursor) ?? false;
  }

  private async seamOf(appSessionId: AppSessionId, journal: () => Promise<readonly MessageUuid[] | null>, page: 'first' | 'older', info?: AnswerInfo): Promise<EventId | null> {
    const follow = await this.historyFollow(appSessionId, true);
    await backfilled(follow);
    // perf-under-load M12's review: still reading (a long transcript, read again after its follow was let go) is not "no
    // history before the seam": the caller gets SEAM_READING and asks again. A read that failed has none.
    if (!follow.backfillDone) return follow.state === 'error' ? null : SEAM_READING;
    const launched = await journal();
    const seam = launched === null ? null : await follow.seamCursor(launched, info, journal, page);
    if (seam !== SEAM_READING) this.usable.get(follow)?.();
    return seam;
  }

  // The session's own follow, started if none follows it (quiet: a live process writes the transcript, and only its
  // older pages are read). `tail`: a tail-first read running or deferred until a miss, given a head start before the agent
  // listing and its read begin (TAIL_HEAD_START_MS), so neither takes the host's one thread from the tail.
  private async historyFollow(appSessionId: AppSessionId, quiet: boolean, tail?: TailStart, producer?: Producer, recovery?: Recovery): Promise<Follow> {
    const sessionId = this.sessionOf(appSessionId);
    const followed = this.follows.get(followKey(appSessionId, null));
    // The transcript index (§6, B-11): a dormant history follow is marked waking when a request it answers is taken,
    // before any await, so no budget pass can drop it between the request and its wake. A request the session's own
    // event follow answers (one that sends events, or any request while that follow exists) wakes nothing.
    if (quiet && followed === undefined) void this.follows.get(historyKey(appSessionId))?.follow.wake();
    const after = tail === undefined ? null : typeof tail === 'function' ? tail : headStart(tail);
    const entry = followed ?? (quiet
      ? await this.ensureFollow(appSessionId, null, () => this.quietFollow(appSessionId, sessionId, after, producer, recovery), historyKey(appSessionId))
      : await this.ensureFollow(appSessionId, null, () => this.followSession(appSessionId, sessionId, after, producer, recovery)));
    entry.usedAt = Date.now();
    return entry.follow;
  }

  // 2026-11-24, tail-first: a tail of the session's transcript read until `accept` takes it (tail-first.ts), its follows
  // mapped as the session's own is, quiet. Null when the transcript is not known yet, or the read fails. `cancel`: the
  // read is over for its reader: every follow it made is stopped now, and it makes none after.
  private readTail<T>(appSessionId: AppSessionId, wanted: () => boolean, accept: TailRead<T>['accept']): { read: Promise<{ value: T } | null>; cancel(): void } {
    const sessionId = this.sessionOf(appSessionId);
    const path = this.listed.get(sessionId)?.path ?? null;
    if (path === null) return { read: Promise.resolve(null), cancel: () => undefined };
    const dir = this.sessionDir(sessionId);
    const made: Follow[] = []; // this read's follows: each let go when the read is over, its mapping's failures included
    let cancelled = false;
    const read = readTail({
      reader: this.openReader(() => path),
      follow: (reader, startAt, subagents) => {
        const options: FollowOptions = {
          ...(this.window && { window: this.window }),
          appSessionId,
          sessionId,
          agent: null,
          reader,
          startAt,
          subagents,
          holders: () => this.holders.liveCount(sessionId),
          pinned: () => this.holders.holderOf(sessionId).kind !== 'none',
          runs: (word) => this.conversationRun(appSessionId, sessionId, word), // board 940
          isOwnRecord: (record) => this.holders.ownsTranscriptRecord(sessionId, record),
          emit: this.send,
          quiet: true,
        };
        // the transcript index, M4: a tail's follow holds an index and no log for its one read, listed among the live
        // indexes while the read lasts; its window placed from the suffix it pins under the first windows' shared budget
        // (IX-30; 2026-12-15), or read back from the tail's rows when the budget refused it
        const follow = this.oracle !== undefined ? this.oracle(options) : new QuietFollow({ ...options, pins: this.pins, index: this.followShadow === undefined ? true : { check: true }, ...(this.followShadow && { shadow: this.followShadow }) });
        count('fs.store.refused.tail');
        made.push(follow);
        this.tails.add(follow);
        return follow;
      },
      // board 940: across the folders the session's chain names
      agents: dir === null ? null : { listed: () => this.agentsOf(sessionId), recent: (since) => this.recentAgents(sessionId, since), lookup: (agents) => subagentLookup(() => agents, this.subagentReader) },
      accept,
      live: () => !this.stopped && !cancelled && wanted() && this.bindings.sessionIdOf(appSessionId) === sessionId,
      ...(this.tailRungs && { rungs: this.tailRungs }),
    });
    const letGo = () => {
      for (const follow of made) {
        follow.stop();
        this.tails.delete(follow);
      }
    };
    return {
      read: read
        .catch((error: unknown) => {
          console.error(`[fs] cannot read the tail of ${sessionId}:`, error instanceof Error ? error.message : error);
          return null;
        })
        .finally(letGo),
      cancel: () => {
        cancelled = true;
        letGo();
      },
    };
  }

  // Main's interest (process-table.ts): a follow whose session no client has held open for FOLLOW_RELEASE_MS is stopped
  // at the next reconcile tick, its history let go; the next read follows it again from the start. perf-under-load M12:
  // a quiet follow, whose session no client has shown for that long.
  watchInterest(interest: InterestSource): void {
    this.offInterest?.();
    this.interest = interest;
    this.offInterest = interest.onChange(() => this.noteInterest());
    this.noteInterest();
  }

  private noteInterest(): void {
    if (this.interest === null) return;
    const now = Date.now();
    const next = new Set(this.interest.set());
    const shown = new Set(this.interest.shown?.() ?? next);
    // A follow wanted now, or wanted until now, was wanted until this moment; a superseded history follow is wanted by
    // nothing, as the release pass reads it (`releaseUnwanted`), so no notification keeps it past its grace
    for (const entry of this.follows.values()) if ((this.wanted(entry, next, shown) || this.wanted(entry)) && !this.superseded(entry)) entry.usedAt = now;
    this.interested = next;
    this.shown = shown;
    // M12's review: a session whose quiet follow was let go is followed again the moment it is shown, before its reader
    // asks for an older page (a transcript that stayed mounted, under the board or in a minimised window, asks for no
    // first page when it shows again). One that left interest is forgotten: its next mount asks a first page.
    // The transcript index (§6): a dormant history follow wakes the moment its session is shown again
    // (not one the session's event follow supersedes: that one answers every request, so this would answer none)
    for (const entry of this.follows.values()) if (entry.follow.rest === 'dormant' && entry.quiet && shown.has(entry.follow.appSessionId) && !this.superseded(entry)) void entry.follow.wake();
    for (const id of [...this.quietReleased]) {
      if (!next.has(id)) this.quietReleased.delete(id);
      else if (shown.has(id)) {
        this.quietReleased.delete(id);
        this.historyFollow(id, true).then((follow) => {
          if (this.stored) this.proactive.add(follow); // no page may be asked: count its first successful prime
        }, (error: unknown) => this.log(`[fs] cannot follow again: ${errorClass(error)}`));
      }
    }
    // A session some client holds open again has its list read from now on: the changes gathered meanwhile are read.
    for (const [sessionId, sync] of this.agentSyncs) if ((sync.changed.size > 0 || sync.stale) && this.agentsRead(sessionId)) this.scheduleAgentPass(sessionId, sync);
  }

  // A session's history follow (`historyKey`) beside its event follow: `historyFollow` answers every request of the
  // session from the event follow then, so the history follow answers nothing (the branch's xhigh review)
  private superseded(entry: FollowEntry): boolean {
    if (!entry.quiet || entry.agentId !== null) return false;
    const own = this.follows.get(followKey(entry.follow.appSessionId, null));
    return own !== undefined && own !== entry;
  }

  // perf-under-load M12 (DL-52): a follow that sends events is wanted while its session is in interest; a quiet one, while
  // some client shows it
  private wanted(entry: FollowEntry, interested = this.interested, shown = this.shown): boolean {
    return (entry.quiet ? shown : interested).has(entry.follow.appSessionId);
  }

  // The transcript index, M2 (Design §6): a history follow released while its session stays in interest goes dormant,
  // keeping its index, rather than stopping; one already dormant is stopped once its session leaves interest. Then the
  // budget (`keepBudget`).
  private releaseUnwanted(now = Date.now()): void {
    if (this.interest === null) return;
    for (const [key, entry] of this.follows) {
      // a superseded history follow is wanted by nothing, shown or not: it leaves after the grace by the drop below
      if (this.wanted(entry) && !this.superseded(entry)) {
        entry.usedAt = now;
        continue;
      }
      const history = entry.quiet && entry.agentId === null;
      const inInterest = this.interested.has(entry.follow.appSessionId);
      const rest = entry.follow.rest;
      // a history follow the session's event follow supersedes is kept for nothing: dropped at its release, dormant or not
      const superseded = this.superseded(entry);
      if (rest === 'waking' || (rest === 'dormant' && inInterest && !superseded)) continue;
      if (rest === 'awake' && now - entry.usedAt < this.releaseMs) continue;
      const sleeps = history && inInterest && rest === 'awake' && !superseded;
      if (sleeps && entry.follow.sleeping) continue; // its sleep, asked already, waits on the follower's queued work
      // the transcript index (its spec, §10): the report of the index this release keeps, taken once it is dormant and
      // compacted (what it holds from then on, which IX-22's tripwire reads; the panel's scalpel-4#7), or lets go, taken
      // before the stop drops it; `dormant`, whether the index stayed
      const probed = probing() && entry.agentId === null;
      // perf-under-load M12's Mac diagnostic: the release itself, so a run confirms one happened rather than assume it.
      // `cause`: `unshown`, the release after the grace (the follow put to sleep, or stopped); `left-interest`, a dormant
      // follow stopped because its session left interest, which no switch back reads as its release
      const said = (report: IndexReport | null, dormant: boolean, at: number) => {
        if (!probed) return;
        count(entry.quiet ? 'fs.release.quiet' : 'fs.release.follow');
        lineEntry('releases', { session: sessionTag(entry.follow.appSessionId), quiet: entry.quiet, at, cause: rest === 'dormant' ? 'left-interest' : 'unshown', kept: report === null ? null : { ...report, dormant } });
      };
      if (sleeps) {
        // the panel's sweep#2: the sleep waits on the work already told the follower (Follow.sleep), so it may come after this
        // pass; then it is asked again whether the follow is still this entry's, neither read nor wanted since the pass,
        // its session in interest and not superseded. If not, it stays awake, and a later pass decides again
        const stamp = entry.usedAt;
        let later = false;
        const confirm = () => !(this.stopped || this.follows.get(key) !== entry || entry.usedAt !== stamp || !this.interested.has(entry.follow.appSessionId) || this.wanted(entry) || this.superseded(entry));
        const slept = () => {
          said(probed ? entry.follow.indexReport() : null, true, later ? Date.now() : now);
          if (later) this.keepBudget(); // weighed now that it is dormant
        };
        const kept = entry.follow.sleep(confirm, slept);
        later = true;
        if (kept) continue;
      }
      const report = probed ? entry.follow.indexReport() : null;
      this.drop(key, entry, FOLLOW_RELEASED); // a source still attached knows to read the history again
      if (history && inInterest && !superseded) this.quietReleased.add(entry.follow.appSessionId); // M12's review
      said(report, false, now);
    }
    this.keepBudget();
  }

  /**
   * The transcript index's budget (§8, B-11): with the dormant history indexes together over INDEX_BUDGET_BYTES by their
   * own reports (B-16), they are dropped, least recently used first, until they are not; each drop counted, logged with
   * its session's tag and the bytes it freed, and stopped as a release stops a follow, so the next show reads the
   * transcript again. A follow that is reading, following, reloading or waking is never dropped. With every live history
   * index together over the budget and nothing dormant left, nothing is dropped and the excess is counted, once until
   * they are back under it (a diagnostic: what shown sessions hold is not the budget's to drop).
   */
  private keepBudget(): void {
    const history = (entry: FollowEntry) => entry.quiet && entry.agentId === null;
    // the dormant indexes alone decide the drops (IX-21), each by its report (B-16), which a dormant follow holds until its
    // index changes (Follow.indexReport): a pass over nothing changed computes no report
    let dormantTotal = 0;
    const dormant: { key: string; entry: FollowEntry; bytes: number }[] = [];
    for (const [key, entry] of this.follows) {
      if (!history(entry) || entry.follow.rest !== 'dormant') continue;
      const report = entry.follow.indexReport();
      if (report === null) continue;
      const bytes = bytesOf(report.bytes);
      dormant.push({ key, entry, bytes });
      dormantTotal += bytes;
    }
    dormant.sort((a, b) => a.entry.usedAt - b.entry.usedAt);
    let left = dormant.length;
    for (const { key, entry, bytes } of dormant) {
      if (dormantTotal <= this.indexBudget) break;
      dormantTotal -= bytes;
      left -= 1;
      this.evict(key, entry, bytes, 'for the budget');
    }
    // the diagnostic (every live history index together over the budget, none dormant left) is read only when no dormant
    // index is left, the only case it can be true in: the awake indexes' reports are taken then and not otherwise
    let total = 0;
    if (left === 0) {
      for (const entry of this.follows.values()) {
        const report = history(entry) ? entry.follow.indexReport() : null;
        if (report !== null) total += bytesOf(report.bytes);
      }
    }
    const over = total > this.indexBudget && left === 0;
    if (over && !this.overBudget) {
      count('fs.index.overBudget');
      this.log(`[fs] transcript indexes over the budget with none dormant: ${total - this.indexBudget} bytes past it`);
    }
    this.overBudget = over;
  }

  // B-11: a dormant index dropped for the budget, its follow stopped as a release stops one
  private evict(key: string, entry: FollowEntry, bytes: number, why: 'for the budget' | 'by the test seam'): void {
    const session = sessionTag(entry.follow.appSessionId);
    this.drop(key, entry, FOLLOW_RELEASED);
    if (this.interested.has(entry.follow.appSessionId)) this.quietReleased.add(entry.follow.appSessionId);
    count('fs.index.evicted');
    lineEntry('evictions', { session, at: Date.now(), bytes });
    this.log(`[fs] transcript index of ${session} dropped ${why}: ${bytes} bytes freed`);
  }

  /**
   * The eviction seam (IX-24, `indexEvictSeamOf`): the dormant history index of `appSessionId` dropped through the
   * budget's own eviction, as if the budget had passed: counted, logged in `evictions`, its
   * follow stopped as a release stops one, so the next show reads the transcript again and the diagnostics call that a
   * rebuild caused by eviction. A follow that is not dormant is never dropped, as the budget never drops one. Answers
   * how many it dropped.
   */
  evictDormant(appSessionId: string): number {
    let dropped = 0;
    for (const [key, entry] of [...this.follows]) {
      if (!entry.quiet || entry.agentId !== null || entry.follow.rest !== 'dormant') continue;
      if (entry.follow.appSessionId !== appSessionId) continue;
      const report = entry.follow.indexReport();
      if (report === null) continue;
      this.evict(key, entry, bytesOf(report.bytes), 'by the test seam');
      dropped += 1;
    }
    return dropped;
  }

  // `fs.agentEvents`: the child's transcript as X1 events, following it from now on. The agent must be listed under the
  // session's `subagents/` (its transcript exists). An `Agent` tool call's child is attributed to the tool use its meta
  // names, so until a meta naming it has been read the call is refused rather than following with a parent it cannot know for
  // the rest of the follow; the consumer retries on the `fs.subagentsChanged` the meta's arrival emits. A workflow
  // agent's meta names no tool use (nor does the wire), so it follows at once with `parentToolUseId: null`.
  // P5 O7 M8: `client`, who asked, holds the follow from here until it unfollows it or ends (`hold`). While it waits
  // for the follow (its start, or its turn after an existing one), it counts in `awaiting`, so another client's end
  // that leaves the follow unheld meanwhile does not stop the follow this one is about to hold.
  async agentEvents(appSessionId: AppSessionId, agentId: AgentId, request: Pick<HistoryRequest, 'before' | 'seek'> = {}, client?: ClientRef): Promise<HistoryPage> {
    const sessionId = this.sessionOf(appSessionId);
    const key = followKey(appSessionId, agentId);
    if (client !== undefined) this.awaiting.set(key, (this.awaiting.get(key) ?? 0) + 1);
    let entry: FollowEntry;
    try {
      entry = await this.ensureFollow(appSessionId, agentId, async () => {
        const agent = (await this.listAgents(sessionId)).find((candidate) => candidate.agentId === agentId);
        if (agent === undefined) throw new Error(`unknown agent: ${agentId}`);
        // A meta without `toolUseId` (the schema requires only `agentType`) attributes nothing either.
        if (agent.runId === null && typeof agent.meta?.toolUseId !== 'string') throw new Error(`agent meta not yet available: ${agentId}`);
        const parentToolUseId = (agent.meta?.toolUseId ?? null) as ParentToolUseId | null;
        // the listing read may predate a move its session's transcript made meanwhile (U8c-1)
        const path = this.rebased(agent.transcriptPath, sessionId, this.listed.get(sessionId)?.path ?? null);
        return this.newFollow(appSessionId, sessionId, path, { agentId, parentToolUseId });
      });
    } finally {
      if (client !== undefined) this.stopAwaiting(key);
    }
    entry.usedAt = Date.now();
    if (client !== undefined) this.hold(key, entry, client);
    return snapshotOf(entry.follow, { before: request.before ?? null, seek: request.seek ?? null });
  }

  private stopAwaiting(key: string): void {
    const left = (this.awaiting.get(key) ?? 1) - 1;
    if (left === 0) this.awaiting.delete(key);
    else this.awaiting.set(key, left);
  }

  // P5 O7 M8: the follow at `key` stopped when nobody holds it and no reader waits to hold it.
  private unheld(key: string, entry: FollowEntry): void {
    if (entry.holds.size === 0 && !this.awaiting.has(key) && this.follows.get(key) === entry) this.drop(key, entry);
  }

  // P5 O7 M8: `client` holds the agent's follow at `key` while the follow is the one stored there; its end lets go.
  // A client that had ended already holds nothing, and a follow nobody holds stops.
  private hold(key: string, entry: FollowEntry, client: ClientRef): void {
    if (this.follows.get(key) !== entry || entry.holds.has(client.id)) return;
    let kept = false;
    let endedAlready = false;
    const off = client.onGone(() => {
      if (kept) this.release(key, entry, client.id);
      else endedAlready = true; // `onGone` runs at once for a client that has ended
    });
    if (endedAlready) {
      this.unheld(key, entry);
      return;
    }
    kept = true;
    entry.holds.set(client.id, off);
    this.log(`[fs] follow ${followName(entry)}: held by client ${followClientTag(client.id)} (${entry.holds.size} holding)`);
  }

  // P5 O7 M8: `client`'s hold on the follow at `key` let go; the follow stopped once nobody holds it.
  private release(key: string, entry: FollowEntry, client: ClientId): void {
    const off = entry.holds.get(client);
    if (off === undefined) return;
    entry.holds.delete(client);
    off();
    this.log(`[fs] follow ${followName(entry)}: released by client ${followClientTag(client)} (${entry.holds.size} holding)`);
    this.unheld(key, entry);
  }

  // A follow stopped and forgotten, its holders' subscriptions with it.
  private drop(key: string, entry: FollowEntry, reason?: typeof FOLLOW_RELEASED | typeof FOLLOW_RECOVERED, storeRecovery = false): void {
    this.follows.delete(key);
    for (const off of entry.holds.values()) off();
    entry.holds.clear();
    if (reason === undefined) entry.follow.stop();
    else entry.follow.stop(reason);
    // the host's own stop drops every follow at once: only a drop while it runs is told
    // B-17: a store recovery names only the role, even when the store no longer has a producer.
    const role = entry.agentId !== null ? 'agent' : entry.quiet ? 'history' : 'events';
    if (!this.stopped) this.log(`[fs] follow ${storeRecovery || entry.producer ? role : followName(entry)}: dropped${reason === undefined ? '' : reason === FOLLOW_RELEASED ? ' (its session no longer open anywhere)' : ' (read again)'}`);
  }

  // `fs.unfollow`: stops the follower, and with agentId null every follower of the session (the session's own lifecycle:
  // its record's engine id cleared, the transcript handed to a live process). Following no one is a no-op. P5 O7 M8: an
  // agent's follow that `client` asks to stop is only let go by it: stopped when nobody holds it then (`release`), never
  // by a client that holds none of it.
  // Ticket 1176 (S-21, IX-36): `keep: 'history'` keeps the session's history follow (`historyKey`). Only the index's
  // unfollow at a launch's first status sends it: a history follow there was started after the resume's own handoff
  // (which stops every follow, a read from before the launch with it), so it read the transcript its earlier writer had
  // left, and the seam's ask may have started it. Not one whose index ends in the exit its follower supplied for a
  // process gone (`suppliedExit`): a seam would be placed on that synthesised event, which no read made with the process
  // live holds.
  async unfollow(appSessionId: AppSessionId, agentId: AgentId | null, client?: ClientRef, keep?: 'history'): Promise<void> {
    this.sessionOf(appSessionId);
    if (agentId === null) this.invalidateTailDecisions(appSessionId);
    const matches = (key: string) => (agentId === null ? key.startsWith(`${appSessionId}\0`) : key === followKey(appSessionId, agentId));
    await Promise.allSettled([...this.starting].filter(([key]) => matches(key)).map(([, starting]) => starting));
    const kept = agentId === null && keep === 'history' ? historyKey(appSessionId) : null;
    for (const [key, entry] of [...this.follows]) {
      if (!matches(key) || this.follows.get(key) !== entry) continue;
      if (agentId !== null && client !== undefined) this.release(key, entry, client.id);
      else if (key === kept && !suppliedExit(entry.follow)) continue;
      else this.drop(key, entry);
    }
  }

  async subagents(appSessionId: AppSessionId): Promise<{ agents: SubagentEntry[] }> {
    return { agents: await this.listAgents(this.sessionOf(appSessionId)) };
  }

  async workflows(appSessionId: AppSessionId): Promise<{ runs: WorkflowRun[] }> {
    const sessionId = this.sessionOf(appSessionId);
    await this.baseWorkflows(sessionId);
    const runs = await this.workflowList(sessionId);
    this.noteShown(sessionId, runs);
    return { runs };
  }

  // #1132: a run that appeared since the last pass and is now shown (to a client's read, or delivered by a follow) is held
  // in the baseline, so the next pass tells it gone should it be by then, though neither that pass's stamps nor the
  // baseline named it
  private noteShown(sessionId: SessionId, runs: readonly WorkflowRun[]): void {
    const baseline = this.workflowRuns.get(sessionId);
    if (baseline === undefined) return;
    for (const { runId } of runs) if (!baseline.has(runId)) baseline.set(runId, READ_UNSTAMPED);
  }

  // #1132: the reconcile's baseline of a session's runs, taken before their first read, so a write during that read is
  // told again by the next pass rather than missed. A later read leaves it: another client may hold an older read.
  private async baseWorkflows(sessionId: SessionId): Promise<void> {
    if (this.workflowRuns.has(sessionId)) return;
    const stamps = await this.workflowStamps(sessionId);
    if (!this.workflowRuns.has(sessionId)) this.workflowRuns.set(sessionId, stamps);
  }

  // #1132: each run `workflowList` names, with the change key of the copy it reads (board 940: the newest folder's).
  private async workflowStamps(sessionId: SessionId): Promise<Map<string, string>> {
    const dirs = this.folderChain(sessionId).flatMap((id) => this.sessionDir(id) ?? []);
    const stamps = new Map<string, string>();
    for (const list of await Promise.all(dirs.map((dir) => this.workflowReader.stamps(dir)))) {
      for (const [runId, stamp] of list) if (!stamps.has(runId)) stamps.set(runId, stamp);
    }
    return stamps;
  }

  // Board 940: the folder of `sessionId`'s chain a run is read from: the newest that holds it (by `WorkflowReader.list`'s
  // rule, `has`), as `workflowList` takes it; null when none does.
  private async runFolder(sessionId: SessionId, runId: string): Promise<string | null> {
    for (const id of this.folderChain(sessionId)) {
      const dir = this.sessionDir(id);
      if (dir === null) continue;
      if (await this.workflowReader.has(dir, runId)) return dir;
    }
    return null;
  }

  // A session's workflow runs, by run id: board 940, from each folder its chain names, a run in a newer folder first.
  private async workflowList(sessionId: SessionId): Promise<WorkflowRun[]> {
    const lists = await Promise.all(this.folderChain(sessionId).map((id) => this.sessionDir(id)).map((dir) => (dir === null ? [] : this.workflowReader.list(dir))));
    const runs = new Map<string, WorkflowRun>();
    for (const run of lists.flat()) if (!runs.has(run.runId)) runs.set(run.runId, run);
    return [...runs.values()].sort((a, b) => (a.runId < b.runId ? -1 : a.runId > b.runId ? 1 : 0));
  }

  async tasks(listId: string): Promise<{ tasks: PersistedTask[] }> {
    // C8b (M4 task 6), bounded in debt wave 4: re-inserted as the most recent, the least recent dropped past the cap
    const id = sanitizeListId(listId);
    this.readLists.delete(id);
    this.readLists.add(id);
    if (this.readLists.size > READ_LISTS_CAP) this.readLists.delete(this.readLists.values().next().value!);
    return { tasks: await this.taskReader.list(listId) };
  }

  readSpill(input: FsReadSpillInput): Promise<FsReadSpillOutput> {
    return readSpill(this.paths, input);
  }

  // The binding names the transcript the record describes. Its 'earlier' ids are joined
  // continuations only, never forks or guesses from a continued-in line. Until the successor
  // has written its own copy, keep an exact ask on the earlier transcript. A machine's endpoint asks for the one it has
  // authorized (`exact`), and is given no other.
  private conversationOf(of: HistoryOf): SessionId | null {
    if ('appSessionId' in of) return this.bindings.chainOf(of.appSessionId).runsAs ?? this.bindings.sessionIdOf(of.appSessionId);
    const id = of.conversation;
    if (of.exact === true || this.bindings.appIdOf(id) !== null) return id;
    const later = this.bindings.laterOf(id);
    return later.length === 1 ? later[0]! : id;
  }

  historyWindow(ask: HistoryWindowInput, client?: ClientRef): Promise<HistoryAnswer> {
    return this.history(ask, (file) => this.places.window(ask, file, client));
  }

  historyFind(ask: HistoryFindInput, client?: ClientRef): Promise<HistoryFindAnswer> {
    const deadline = performance.now() + 150;
    return this.history(ask, (file) => this.places.find(ask, file, deadline, client));
  }

  historyResult(read: ResultRead, client?: ClientRef): Promise<ResultAnswer> {
    const ask = { of: { ...read.of, exact: true }, agent: read.agent, from: { end: true }, maxBytes: read.length } as const;
    return this.history(ask, (file, transcript) => this.places.result(ask, file, read, this.paths, transcript, client));
  }

  // A finished child can live only in a predecessor's folder. Use the listing's verified order and
  // keep the physical transcript for its results, but stamp events with the admitted conversation.
  private async historyChild(conversation: SessionId, transcript: string, agentId: AgentId) {
    for (const source of this.folderChain(conversation)) {
      const parent = source === conversation ? transcript : await storeTranscript(this.paths, source, this.listed.get(source)?.path);
      if (!parent) continue;
      const dir = join(dirname(parent), source);
      const child = (await this.subagentReader.list(dir)).find(entry => entry.agentId === agentId);
      if (!child) continue;
      // A running child may have been linked into the successor. Never take a link as evidence:
      // find the same id independently in the folder holding the actual file.
      const path = await realpath(child.transcriptPath);
      if (path !== join(await realpath(dirname(parent)), source, relative(dir, child.transcriptPath))) continue;
      const agent = { agentId, parentToolUseId: (child.meta?.toolUseId ?? null) as ParentToolUseId | null };
      return { source, parent, path, agent };
    }
    return null;
  }

  private async history<T extends HistoryAnswer | HistoryFindAnswer | ResultAnswer>(
    ask: HistoryWindowInput | HistoryFindInput, read: (file: Parameters<Places['window']>[1], transcript: string) => Promise<T>,
  ): Promise<T | Extract<HistoryAnswer, { is: 'gone' | 'unavailable' | 'unread' }>> {
    const conversation = this.conversationOf(ask.of);
    if (!conversation || this.stopped || this.holders.contestedBy(conversation) !== null) return { is: 'unavailable' };
    const appSessionId = this.bindings.appIdOf(conversation);
    try {
      const listed = this.listed.get(conversation);
      const transcript = await storeTranscript(this.paths, conversation, listed?.path);
      if (!transcript) return listed || this.known.has(conversation) || this.cleaned.has(conversation) ? { is: 'gone', why: 'cleaned' } : { is: 'unread' };
      const child = ask.agent === undefined ? null : await this.historyChild(conversation, transcript, ask.agent);
      if (ask.agent !== undefined && !child) return { is: 'gone', why: 'absent' };
      const path = child?.path ?? transcript;
      const agent = child?.agent ?? null;
      // A predecessor that split off or now runs in its own right is not this session's to read.
      const joined = () => !child || child.source === conversation || (
        this.bindings.appIdOf(conversation) === appSessionId && this.bindings.appIdOf(child.source) === null &&
        this.folderChain(conversation).includes(child.source) && !this.holders.runs(child.source)
      );
      if (!joined()) return { is: 'unavailable' };
      const existing = appSessionId === null ? undefined : this.follows.get(followKey(appSessionId, ask.agent ?? null)) ?? (agent === null ? this.follows.get(historyKey(appSessionId)) : undefined);
      // Unbound: an internal key for the quiet Follow constructor only. Never registered, sent or used to place a session.
      const owner = appSessionId ?? (conversation as string as AppSessionId);
      const answer = await read({
        conversation, appSessionId, path, open: () => this.openReader(() => path),
        live: existing?.location.path === path ? existing.follow : undefined,
        options: {
          sessionId: conversation, appSessionId: owner, agent, cache: this.pageCache,
          holders: () => this.holders.liveCount(conversation),
          runs: word => this.conversationRun(owner, conversation, word),
          subagents: subagentLookup(() => this.agents.get(conversation) ?? [], this.subagentReader),
        },
      }, child?.parent ?? transcript);
      if (!joined() || this.conversationOf(ask.of) !== conversation || this.holders.contestedBy(conversation) !== null) return { is: 'unavailable' };
      return answer;
    } catch {
      return { is: 'unavailable' };
    }
  }

  async searchText(sessionId: SessionId, cursor?: string, resume?: SearchCheckpoint) {
    const path = this.listed.get(sessionId)?.path;
    if (!path) throw new Error(`Unknown transcript: ${sessionId}`);
    return this.searchReader.read(path, cursor, resume);
  }

  // Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §1): the index's two exact reads of a
  // transcript, which reject when it cannot be found or read.
  async continuation(sessionId: SessionId): Promise<{ successor: SessionId; at: number } | null> {
    return this.readStored(sessionId, readContinuation);
  }

  async conversationPast(sessionId: SessionId, offset: number): Promise<{ rows: boolean; size: number }> {
    return this.readStored(sessionId, (path) => readConversationPast(path, offset));
  }

  private async readStored<T>(sessionId: SessionId, read: (path: string) => Promise<T>): Promise<T> {
    const path = await this.storeTranscript(sessionId);
    try {
      return await read(path);
    } catch (error) {
      if (isMissing(error)) throw new Error(`${TRANSCRIPT_MISSING} ${sessionId}`, { cause: error }); // gone since it was listed
      throw error;
    }
  }

  // A session's transcript where the listing holds it, else under projects/ (`storeTranscript`, which the registry's
  // `/background` rule shares); refused outside the store.
  // Board 940: a transcript the store holds no file for, or one gone since it was listed, is refused as missing
  // (TRANSCRIPT_MISSING), which its caller reads as absence rather than a failed read (M2's review).
  private async storeTranscript(sessionId: SessionId): Promise<string> {
    let path: string | null;
    try {
      path = await storeTranscript(this.paths, sessionId, this.listed.get(sessionId)?.path);
    } catch (error) {
      if (isMissing(error)) throw new Error(`${TRANSCRIPT_MISSING} ${sessionId}`, { cause: error });
      throw error;
    }
    if (path === null) throw new Error(`${TRANSCRIPT_MISSING} ${sessionId}`);
    return path;
  }

  private sessionOf(appSessionId: AppSessionId): SessionId {
    const sessionId = this.bindings.sessionIdOf(appSessionId);
    if (sessionId === null) {
      this.logRefusal(appSessionId, `${this.bindings.size} bound; main's first scan ${this.mainScanned ? 'arrived' : 'not yet arrived'}`);
      throw new Error(`unknown app session: ${appSessionId}`);
    }
    return sessionId;
  }

  // #913: a session's own read on a fresh host, bound by main's scan before the host's first listing has located its
  // transcript, would follow no file and answer a complete empty page its reader takes as final; it is refused as an
  // unbound id is (the reader asks again), until that listing completes. A located transcript, or any once the store
  // has been listed, reads as before (a transcript not written yet is followed until it appears).
  private locatedOrListed(appSessionId: AppSessionId): void {
    const sessionId = this.sessionOf(appSessionId);
    if (this.listedOnce || this.listed.has(sessionId)) return;
    this.logRefusal(appSessionId, 'bound, its transcript not located before the first listing completed');
    throw new Error(`unknown app session: ${appSessionId} (its transcript is not located yet)`);
  }

  // #913: once per app id, so a refusal a reader may wait out (a fresh host asked before main's first scan or its first
  // listing) shows in the host's log
  private logRefusal(appSessionId: AppSessionId, why: string): void {
    if (this.refusedLogged.size >= 1_000 || this.refusedLogged.has(appSessionId)) return;
    this.refusedLogged.add(appSessionId);
    this.log(`[fs] refused ${appSessionId} as an unknown app session (${why})`);
  }

  private sessionDir(sessionId: SessionId): string | null {
    const listed = this.listed.get(sessionId);
    return listed === undefined ? null : join(this.paths.projects, listed.slug, sessionId);
  }

  // Board 940 start (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §4)

  // Whether the conversation a follower of `sessionId` reads, bound under `appSessionId`, is run now (ChainFollower's
  // `runs`): a process of the session itself (a live record, a holder, custody on it); else a successor's running, lent
  // by a pair the registry holds, by the binding's `runsAs` (between a continuation and the successor's first write), or
  // by the successor the transcript's last word names; never by a successor the transcript was written past
  // (`diverged`: the session ran again on its own after that move, §4), while a later move's successor still lends.
  private conversationRun(appSessionId: AppSessionId, sessionId: SessionId, word: LastWord): boolean {
    if (this.holders.runs(sessionId)) return true;
    const runsAs = this.bindings.sessionIdOf(appSessionId) === sessionId ? this.bindings.chainOf(appSessionId).runsAs : null;
    const carries = (id: SessionId) => this.holders.runs(id) || this.holders.successorsOf(id).length > 0; // a second move held too
    return [...this.holders.successorsOf(sessionId), runsAs, word.successor].some((id) => id !== null && id !== sessionId && !word.diverged.has(id) && carries(id));
  }

  // Whether a change of `sessionId`'s holder concerns a session follower of another transcript: one bound to run as it,
  // one whose transcript names it as its successor, or one whose session the registry said continued in it.
  private carriedBy(entry: FollowEntry, sessionId: SessionId): boolean {
    const appSessionId = entry.follow.appSessionId;
    const runsAs = this.bindings.sessionIdOf(appSessionId) === entry.sessionId ? this.bindings.chainOf(appSessionId).runsAs : null;
    return runsAs === sessionId || entry.follow.successor() === sessionId || this.continuedIn.get(entry.sessionId) === sessionId;
  }

  // The folders a bound session's sidecars are read from: its own, then each earlier session's of its chain, newest
  // first. The fork leaves the old session's finished agents, spills and workflow files in its folder alone (M0's
  // answer 6).
  private folderChain(sessionId: SessionId): SessionId[] {
    const appSessionId = this.bindings.appIdOf(sessionId);
    const earlier = appSessionId === null ? [] : this.bindings.chainOf(appSessionId).earlier;
    return [sessionId, ...[...earlier].reverse()];
  }

  // The sessions whose sidecars a change in `sessionId`'s folder concerns: its own, and each bound one whose chain names it.
  private folderReaders(sessionId: SessionId): SessionId[] {
    return [sessionId, ...this.bindings.laterOf(sessionId)];
  }

  // A session's agents across its folder chain, each listed once: from the newest folder that lists it (an agent running
  // at the move is linked into the successor's folder, its file still the old one's).
  private agentsOf(sessionId: SessionId): SubagentEntry[] {
    const chain = this.folderChain(sessionId);
    if (chain.length === 1) return this.agents.get(sessionId) ?? [];
    return uniqueAgents(chain.map((id) => this.agents.get(id) ?? []));
  }

  // 2026-11-24, tail-first: the agents written since `sinceMs`, across the folder chain.
  private async recentAgents(sessionId: SessionId, sinceMs: number): Promise<SubagentEntry[]> {
    const dirs = this.folderChain(sessionId).map((id) => this.sessionDir(id)).filter((dir) => dir !== null);
    return uniqueAgents(await Promise.all(dirs.map((dir) => this.subagentReader.recent(dir, sinceMs))));
  }

  // An app id's chain changed with its pair: its agent list, when something reads it, is read across the folders the
  // chain names now and told.
  private agentsRechained(appSessionId: AppSessionId): void {
    const sessionId = this.bindings.sessionIdOf(appSessionId);
    if (sessionId === null || !this.agentsRead(sessionId)) return;
    this.listAgents(sessionId).then(
      (agents) => {
        if (this.bindings.sessionIdOf(appSessionId) === sessionId) this.send('fs.subagentsChanged', { appSessionId, agents });
      },
      logAgentListFailure,
    );
  }
  // Board 940 end

  // One follower per (app session, agent): a request while one is starting waits for it.
  private ensureFollow(appSessionId: AppSessionId, agentId: AgentId | null, create: () => Promise<FollowEntry>, key = followKey(appSessionId, agentId)): Promise<FollowEntry> {
    const existing = this.follows.get(key);
    if (existing) return Promise.resolve(existing);
    const pending = this.starting.get(key);
    if (pending) return pending;
    // A start stores its follower only while it still owns its key: a rebind (fs.bind) releases the key, so a start
    // it displaced is stopped, not stored — even when a later rebind names the same transcript again (A → B → A), whose
    // own start holds the key now and stores its follower.
    const started: Promise<FollowEntry> = create().then((entry) => {
      if (this.stopped || this.starting.get(key) !== started || entry.sessionId !== this.bindings.sessionIdOf(appSessionId)) entry.follow.stop();
      else {
        this.follows.set(key, entry);
        this.armFollowStat();
      }
      return entry;
    });
    this.starting.set(key, started);
    const release = () => {
      if (this.starting.get(key) === started) this.starting.delete(key); // a start after a rebind holds the key now
    };
    void started.then(release, release);
    return started;
  }

  // SB-2: a follow that can neither load nor write must not wait for a store key. Use this same decision
  // at admission and construction: the other role can exhaust IX-18's bound in between.
  private storeRefusal(owner: AppSessionId, session: SessionId, agent = false): 'agent' | 'off' | 'oracle' | 'shadow' | 'indexless' | null {
    if (agent) return 'agent';
    if (!this.stored?.active) return 'off';
    if (this.oracle) return 'oracle';
    if (this.followShadow) return 'shadow';
    return this.indexless.has(faultKey(owner, null, session)) ? 'indexless' : null;
  }

  private followSession(appSessionId: AppSessionId, sessionId: SessionId, after: TailStart | null = null, producer?: Producer, recovery?: Recovery): Promise<FollowEntry> {
    return this.startFollow(appSessionId, sessionId, false, after, producer, recovery);
  }

  private quietFollow(appSessionId: AppSessionId, sessionId: SessionId, after: TailStart | null = null, producer?: Producer, recovery?: Recovery): Promise<FollowEntry> {
    return this.startFollow(appSessionId, sessionId, true, after, producer, recovery);
  }

  // SB-17, SB-18: both roles start under the same producer fence, before the tail wait and the listing.
  // A replaced follow is cold even if a checkpoint appeared while it was starting (SB-10).
  private async startFollow(owner: AppSessionId, session: SessionId, quiet: boolean, after: TailStart | null, producer?: Producer, recovery?: Recovery): Promise<FollowEntry> {
    const path = this.listed.get(session)?.path;
    // A provisional open (after !== null) already decided its store key in historyPage. A timeout
    // there is final, not an invitation to wait on the same name again behind the tail.
    if (after === null && !producer && !recovery && path && this.stored && this.storeRefusal(owner, session) === null) {
      producer = await this.stored.begin(path, session, owner, quiet ? 'history' : 'events');
    }
    if (typeof after !== 'function') await after;
    const resume = producer && !recovery && this.storeRefusal(owner, session) === null ? await this.stored?.load(producer) : undefined;
    if (!resume && typeof after === 'function') await headStart(after());
    // Agents caught up before the first row maps. A quiet follow can use the listing it already has.
    await (quiet && this.folderChain(session).every((id) => this.agents.has(id)) ? this.agentsCaughtUp(session) : this.listAgents(session));
    const current = this.listed.get(session)?.path ?? null;
    const entry = this.newFollow(owner, session, current, null, quiet, path === current ? producer : undefined, path === current ? resume : undefined, recovery);
    if (!quiet) void entry.follow.started.then(() => this.syncWorkflows(entry, null));
    return entry;
  }

  private newFollow(
    appSessionId: AppSessionId,
    sessionId: SessionId,
    path: string | null,
    agent: { agentId: AgentId; parentToolUseId: ParentToolUseId | null } | null,
    quiet = false,
    producer?: Producer,
    candidate?: FoldCheckpoint,
    recovery?: Recovery,
  ): FollowEntry {
    const location = { path };
    const options: Omit<FollowOptions, 'quiet'> = {
      ...(this.window && { window: this.window }),
      appSessionId,
      sessionId,
      agent,
      reader: this.openReader(() => location.path),
      subagents: subagentLookup(() => this.agentsOf(sessionId), this.subagentReader), // board 940: the chain's folders
      holders: () => this.holders.liveCount(sessionId),
      pinned: () => this.holders.holderOf(sessionId).kind !== 'none', // W7
      runs: (word) => this.conversationRun(appSessionId, sessionId, word), // board 940
      isOwnRecord: (record) => this.holders.ownsTranscriptRecord(sessionId, record),
      emit: this.send,
      // RW5: a seam's look at a file its follow has read none of is this follow's poke as any other, behind the agent
      // listing (`pokeFollows`); a follow let go meanwhile is poked by none
      look: () => this.pokeFollows((entry) => entry.follow === follow),
    };
    // perf-under-load M12: named apart in a heap snapshot. The transcript index (its spec, M2 and M4): every follow holds
    // an index and no log, reads through the service's page cache, and an index that throws is read again (IX-18); under
    // the shadow switch it keeps its log beside the index, and every read and send is compared, with the index's check on
    // (B-18). The history follow goes dormant at its release and says what each wake and each reload did (§10)
    const key = agent !== null ? followKey(appSessionId, agent.agentId) : quiet ? historyKey(appSessionId) : followKey(appSessionId, null);
    const transcript = transcriptKey(key, sessionId);
    const index = !this.indexless.has(faultKey(appSessionId, agent?.agentId ?? null, sessionId)) && (this.followShadow === undefined ? true : { check: true });
    // IX-18's fault bound is shared by the two roles. It can be exhausted by the other follow while the
    // store or the agent listing was being read. Never pass the checkpoint to an indexless fallback.
    const refusal = this.storeRefusal(appSessionId, sessionId, agent !== null);
    const resume = refusal === null ? candidate : undefined;
    // Only whether it loaded outlives construction: no callback the follow keeps may close over the decoded checkpoint,
    // which would keep a restored reading's resolver state reachable after a reload replaced it
    const loaded = resume !== undefined;
    let load: LoadReport | undefined;
    const usable = (end: 'prime' | 'window' | 'answer' = 'answer') => {
      if (load && producer) this.stored?.usable(producer, load, follow.bytesRead, end);
      load = undefined;
      this.usable.delete(follow);
    };
    if (refusal !== null && refusal !== 'off') count('fs.store.refused.' + refusal);
    const indexed: Partial<FollowOptions> = {
      resume,
      ...(producer && refusal === null && {
        checkpoint: { minBytes: this.stored?.minBytes, report: (result) => this.stored?.checkpoint(producer, result) },
        storeFailed: (cause) => this.readAgain(key, follow, cause),
        onLoad: (report) => {
          load = report;
          if (quiet) this.usable.set(follow, usable);
        },
      }),
      index,
      ...(this.followShadow && { shadow: this.followShadow }),
      cache: this.pageCache,
      pins: this.pins,
      onIndexLost: () => this.readAgain(key, follow),
      onRestart: () => this.followAfresh(key, follow),
      ...(this.restarts.has(transcript) && { afresh: true }),
      ...(quiet && loaded && { onPrimed: () => {
        if (this.proactive.has(follow)) usable('prime');
      } }),
      onWindowSent: () => {
        this.restarts.delete(transcript);
        usable('window');
        if (agent === null && !quiet) this.opened(appSessionId, loaded);
      },
      // the agent listing a drain waits on before it maps rows after a sleep, or for a reload a page's failed check asked
      // for, awake or not (IX-29; the panel's sweep#5)
      prepareWake: () => this.agentsCaughtUp(sessionId),
    };
    const tag = sessionTag(appSessionId);
    const role = agent !== null ? 'agent' : quiet ? 'history' : 'events';
    const oracle = this.oracle;
    // §10: every follow's reload outside a wake is a rebuild, listed under `wakes` with its role
    const onRebuild = (reload: ReloadReport) => {
      if (producer) this.stored?.remove(producer, 'refusal'); // SB-10: the reconciled fold is not the stored reading
      this.noteWake(tag, role, Date.now() - reload.ms, reload.ms, 'rebuild', reload.cause, reload.bytesRead);
    };
    const follow: Follow = oracle !== undefined
      ? oracle({ ...options, quiet })
      : quiet
        ? new QuietFollow({
            ...options,
            ...indexed,
            onWake: (wake) => {
              this.armFollowStat();
              if (producer && wake.kind === 'rebuild') this.stored?.remove(producer, 'refusal');
              this.noteWake(tag, role, Date.now() - wake.ms, wake.ms, wake.kind, wake.cause, wake.bytesRead);
            },
            onRebuild,
          })
        : new Follow({ ...options, ...indexed, onRebuild });
    // perf-under-load M12's Mac diagnostic: how long a session's own follow took to read its transcript through, which is
    // the re-read a switch back to a released session waits on (a read answers once it is done or SNAPSHOT_WAIT_MS passes);
    // and IX-18's read again of a follow whose index threw, of any role, named the rebuild it was once it is through
    if (probing() && !resume) {
      const at = Date.now();
      const started = performance.now();
      void follow.started.then(() => {
        if (!follow.backfillDone) return;
        const ms = Math.round(performance.now() - started);
        if (agent === null) lineEntry('backfills', { session: tag, quiet, at, ms, bytesRead: follow.bytesRead });
        if (recovery === 'store') this.noteWake(tag, role, at, ms, 'rebuild', 'store', follow.bytesRead);
        if (this.indexErrors.delete(transcript)) this.noteWake(tag, role, at, ms, 'rebuild', 'index-error', follow.bytesRead);
      });
    }
    return { follow, producer, sessionId, agentId: agent?.agentId ?? null, location, polled: path, workflows: new Map(), workflowIds: new Map(), workflowWork: Promise.resolve(), workflowReads: { owed: 1, done: 0 }, usedAt: Date.now(), quiet, holds: new Map() };
  }

  // openCpuSeamOf: the open's CPU, listed once at its follow's first window commit
  private opened(appSessionId: AppSessionId, load: boolean): void {
    const open = this.opening?.get(appSessionId);
    if (open === undefined) return;
    this.opening!.delete(appSessionId);
    const cpu = process.cpuUsage(open.cpu);
    const ms = (us: number) => Math.round(us / 100) / 10;
    lineEntry('openCpu', { session: sessionTag(appSessionId), role: 'events', at: open.at, ms: Math.round((performance.now() - open.started) * 10) / 10, userMs: ms(cpu.user), systemMs: ms(cpu.system), load });
  }

  // The transcript index (§10): a wake, a reload or a read again, counted by kind and listed under `wakes` with the role
  // of the follow it was (a history follow's, the session's own event follow's, an agent's)
  private noteWake(session: string, role: 'history' | 'events' | 'agent', at: number, ms: number, kind: WakeReport['kind'], cause: string | null, bytesRead: number): void {
    count(`fs.index.wake.${kind === 'caught-up' ? 'caughtUp' : kind}`);
    lineEntry('wakes', { session, role, at, ms, kind, cause, bytesRead });
  }

  // IX-18 from M2: a follow whose index threw holds no log to answer from, so it is stopped and read again, a history
  // follow's read named a rebuild caused by `index-error` once it is through. Amended (2026-12-14): once a follow. A second
  // throw, from the follow that read again, is a fault its input brings every time: the next follow holds no index and
  // answers from its log, logged once and counted, so no page retry reads the transcript again for it.
  // M4: a follow that sends events is stopped with FOLLOW_RECOVERED (its readers read again at once), and the session's own is
  // followed again at once, so its first window and `following` go out; an agent's is followed again when its reader asks
  private readAgain(key: string, follow: Follow, storeFailure?: StoreFailure): void {
    const entry = this.follows.get(key);
    if (entry === undefined || entry.follow !== follow) return;
    const history = entry.quiet && entry.agentId === null;
    if (entry.producer) this.stored?.remove(entry.producer, storeFailure ? 'check' : 'refusal');
    this.drop(key, entry, history ? undefined : FOLLOW_RECOVERED, storeFailure !== undefined);
    if (this.stopped) return;
    const appSessionId = follow.appSessionId;
    if (storeFailure) {
      // SB-18: the file drifted, not an IX-18 fault or an IX-35 restart. No second tail. The new entry's
      // workflow maps start empty, so its first sync delivers progress even if the failed read already had it.
      count('fs.store.readAgain.' + storeFailure);
      this.log('[fs] transcript index: read again (store: ' + storeFailure + ')');
      this.recover(entry, 'store');
      return;
    }
    const fault = faultKey(appSessionId, entry.agentId, entry.sessionId);
    if (this.indexThrew.has(fault)) {
      this.indexless.add(fault);
      count('fs.index.fallback');
      this.log(`[fs] transcript index of ${sessionTag(appSessionId)} threw again on its read again: followed with no index, from its log`);
    }
    this.indexThrew.add(fault);
    if (probing()) this.indexErrors.add(transcriptKey(key, entry.sessionId));
    this.recover(entry, 'index-error');
  }

  // IX-35 (b): a follow whose first window could not be sent as the oracle sends it (its file gone, an occurrence it needs
  // lost) is stopped with FOLLOW_RECOVERED (its readers read again at once) and started afresh through the same path as any:
  // a fresh entry, so what is kept per follow (the workflow deliveries already made among it) starts over. The session's
  // own is followed again at once; an agent's when its reader asks. No index fault: IX-18's count and fallback are not
  // touched. Bounded: past WINDOW_RESTARTS_MAX restarts in a row of the same transcript (its file's rows replaced again
  // and again), the follow is read again as IX-18 reads one, its bound and its fallback with it; the count starts over
  // once a first window goes out (`onWindowSent`)
  private followAfresh(key: string, follow: Follow): void {
    const entry = this.follows.get(key);
    if (entry === undefined || entry.follow !== follow) return;
    const transcript = transcriptKey(key, entry.sessionId);
    const restarts = (this.restarts.get(transcript) ?? 0) + 1;
    this.restarts.set(transcript, restarts);
    if (restarts > WINDOW_RESTARTS_MAX) {
      this.log(`[fs] transcript index of ${sessionTag(follow.appSessionId)}: a first window not sent after ${WINDOW_RESTARTS_MAX} restarts; read again`);
      this.readAgain(key, follow);
      return;
    }
    const history = entry.quiet && entry.agentId === null;
    if (entry.producer) this.stored?.remove(entry.producer, 'refusal');
    this.drop(key, entry, history ? undefined : FOLLOW_RECOVERED);
    if (!this.stopped) this.recover(entry, 'restart');
  }

  private recover(entry: FollowEntry, cause: Recovery): void {
    if (entry.agentId !== null || this.bindings.sessionIdOf(entry.follow.appSessionId) !== entry.sessionId) return;
    void this.historyFollow(entry.follow.appSessionId, entry.quiet, undefined, entry.producer, cause)
      .catch((error: unknown) => this.log(`[fs] cannot follow again: ${errorClass(error)}`));
  }

  // The session's agents from a walk that begins after this call (one asked for and not yet begun is shared). Board 940:
  // a walk of each folder the session's chain names, the agents merged (`agentsOf`).
  private async listAgents(sessionId: SessionId): Promise<SubagentEntry[]> {
    const chain = this.folderChain(sessionId);
    if (chain.length === 1) return this.listFolder(sessionId);
    await Promise.all(chain.map((id) => this.listFolder(id)));
    return this.agentsOf(sessionId);
  }

  // One session folder's agents from a walk that begins after this call.
  private listFolder(sessionId: SessionId): Promise<SubagentEntry[]> {
    const sync = this.agentSyncOf(sessionId);
    sync.walk ??= deferred();
    const answer = sync.walk.promise;
    this.runAgentPass(sessionId, sync);
    return answer;
  }

  // An agent transcript or meta under the session's `subagents/` changed: read by the next pass, if something reads the
  // session's list; else it waits for a reader, kept only for a session whose list was read before (any other is walked
  // whole when first asked for).
  private agentFileChanged(sessionId: SessionId, rel: string): void {
    const read = this.agentsRead(sessionId);
    if (!read && !this.agentSyncs.has(sessionId)) return;
    const sync = this.agentSyncOf(sessionId);
    sync.changed.add(rel);
    if (read) this.scheduleAgentPass(sessionId, sync);
  }

  // Whether something reads the session's agent list now: a follow of it (the backfill finds an `Agent` tool use's child
  // in it), or a client holding it open (its task graph applies `fs.subagentsChanged`). With no interest source (tests,
  // diagnostics), any bound session. Board 940: or reads the list of a session whose chain names this one's folder.
  private agentsRead(sessionId: SessionId): boolean {
    return this.folderReaders(sessionId).some((id) => this.listRead(id));
  }

  private listRead(sessionId: SessionId): boolean {
    const appSessionId = this.bindings.appIdOf(sessionId);
    if (appSessionId !== null && (this.interest === null || this.interested.has(appSessionId))) return true;
    for (const entry of this.follows.values()) if (entry.sessionId === sessionId) return true;
    if (appSessionId !== null) for (const key of this.starting.keys()) if (key.startsWith(`${appSessionId}\0`)) return true;
    return false;
  }

  private agentSyncOf(sessionId: SessionId): AgentSync {
    let sync = this.agentSyncs.get(sessionId);
    if (sync === undefined) this.agentSyncs.set(sessionId, (sync = { dir: null, changed: new Set(), stale: false, failedAt: null, endedAt: -Infinity, walk: null, pass: null, timer: null, begun: 0, waiters: [] }));
    return sync;
  }

  // A pass driven by changes begins AGENT_SETTLE_MS after the last one ended, at once if that is past, and AGENT_RETRY_MS
  // after a failed one; while one runs, its end schedules the next.
  private scheduleAgentPass(sessionId: SessionId, sync: AgentSync): void {
    if (sync.pass !== null || sync.timer !== null || this.stopped) return;
    const now = Date.now();
    const wait = Math.max(sync.endedAt + AGENT_SETTLE_MS - now, sync.failedAt === null ? 0 : sync.failedAt + this.agentRetryMs - now);
    if (wait <= 0) {
      this.runAgentPass(sessionId, sync);
      return;
    }
    sync.timer = setTimeout(() => {
      sync.timer = null;
      if (this.agentsRead(sessionId)) this.runAgentPass(sessionId, sync);
    }, wait);
  }

  // Settles once every agent-file change gathered for the session so far is in its listing; null when none waits. A
  // follow folds a transcript record only after this (pokeFollows): the engine writes a child's meta before the parent's
  // `Agent` tool result, and the backfill looks the child up when it folds that result, once. The pass owed to the
  // changes (or to a listing that failed to read) begins now rather than after AGENT_SETTLE_MS; within a failed pass's
  // retry wait nothing is owed, and the fold does not wait.
  private agentsCaughtUp(sessionId: SessionId): Promise<void> | null {
    const chain = this.folderChain(sessionId);
    if (chain.length === 1) return this.folderCaughtUp(sessionId);
    const waits = chain.map((id) => this.folderCaughtUp(id)).filter((wait) => wait !== null);
    return waits.length === 0 ? null : Promise.all(waits).then(() => undefined); // board 940: each folder of the chain
  }

  private folderCaughtUp(sessionId: SessionId): Promise<void> | null {
    const sync = this.agentSyncs.get(sessionId);
    if (sync === undefined) return null;
    const owed = (sync.changed.size > 0 || sync.stale) && (sync.failedAt === null || Date.now() >= sync.failedAt + this.agentRetryMs);
    if (sync.pass === null && !owed) return null;
    const through = sync.begun + (owed ? 1 : 0);
    const done = new Promise<void>((resolve) => sync.waiters.push({ through, resolve }));
    if (owed) this.runAgentPass(sessionId, sync);
    return done;
  }

  // One pass over the session's agents, unless one is running (its end starts the next): a walk when one was asked for,
  // a pass failed, or there is no listing of this directory to bring up to date; else the changed files read alone,
  // which falls back to a walk when it cannot be sure. Tells main when a bound session's agent set or one of their metas
  // changed.
  private runAgentPass(sessionId: SessionId, sync: AgentSync): void {
    if (sync.pass !== null) return;
    if (sync.timer !== null) clearTimeout(sync.timer);
    sync.timer = null;
    const { walk, changed, stale } = sync;
    if (walk === null && changed.size === 0 && !stale) {
      settleWaiters(sync, Infinity); // nothing left to read
      return;
    }
    Object.assign(sync, { walk: null, changed: new Set<string>(), stale: false });
    const number = ++sync.begun;
    const dir = this.sessionDir(sessionId);
    const before = this.agents.get(sessionId);
    const pass = (async () => {
      const updated = walk === null && !stale && dir !== null && before !== undefined && sync.dir === dir ? await this.subagentReader.update(dir, before, changed) : null;
      const agents = updated ?? (dir === null ? [] : await this.subagentReader.list(dir));
      sync.dir = dir;
      // board 940: every bound session whose list holds this folder's agents (its own, and those whose chain names it)
      const views = this.folderReaders(sessionId).map((id) => [id, this.agentsOf(id)] as const);
      this.agents.set(sessionId, agents);
      for (const [id, seen] of views) {
        const appSessionId = this.bindings.appIdOf(id);
        const now = this.agentsOf(id);
        if (appSessionId !== null && !sameAgentSet(seen, now)) this.send('fs.subagentsChanged', { appSessionId, agents: now });
      }
      return agents;
    })();
    sync.pass = pass;
    void pass
      .then(
        (agents) => {
          sync.failedAt = null;
          walk?.resolve(agents);
        },
        (error: unknown) => {
          sync.stale = true;
          sync.failedAt = Date.now();
          if (walk) walk.reject(error);
          else logAgentListFailure(error);
        },
      )
      .finally(() => {
        sync.pass = null;
        sync.endedAt = Date.now();
        settleWaiters(sync, number);
        if (sync.walk !== null || sync.waiters.length > 0) this.runAgentPass(sessionId, sync);
        else if (sync.changed.size > 0 && this.agentsRead(sessionId)) this.scheduleAgentPass(sessionId, sync);
      });
  }

  // One `workflow.progress` per run whose progress changed since this follow last delivered it (every run when
  // `runId` is null), serialised per follow. Each progress is a whole snapshot of the run (pass-2 item 3). Board 940: a
  // run is read from the folder `workflowList` takes it from (`runFolder`), so a change to a copy a newer folder of the
  // chain shadows reads the newer copy, unchanged, and delivers nothing.
  private syncWorkflows(entry: FollowEntry, runId: string | null): Promise<unknown> {
    entry.workflowWork = entry.workflowWork
      .then(async () => {
        if (this.sessionDir(entry.sessionId) === null || this.follows.get(followKey(entry.follow.appSessionId, null)) !== entry) return;
        const owed = entry.workflowReads.owed; // what this read covers, once it has read through
        let runs: WorkflowRun[];
        if (runId === null) {
          await this.baseWorkflows(entry.sessionId);
          runs = await this.workflowList(entry.sessionId);
        } else {
          const dir = await this.runFolder(entry.sessionId, runId);
          if (dir === null) return; // gone from every folder: its snapshot delivers nothing, as a read of it would
          runs = [await this.workflowReader.read(dir, runId)];
        }
        this.noteShown(entry.sessionId, runs);
        const present = new Set(runs.map((run) => run.runId));
        if (runId === null) for (const id of entry.workflows.keys()) if (!present.has(id)) entry.workflows.delete(id);
        const events: SessionEvent[] = [];
        for (const run of runs) {
          if (run.snapshot === null) continue;
          const key = progressKey(run.snapshot);
          if (entry.workflows.get(run.runId) === key) continue;
          entry.workflows.set(run.runId, key);
          const id = workflowProgressId(run.snapshot);
          const occurrence = (entry.workflowIds.get(id) ?? 0) + 1;
          entry.workflowIds.set(id, occurrence);
          events.push(workflowProgressEvent(entry.sessionId, run.snapshot, occurrence));
        }
        entry.follow.deliver(events);
        if (runId === null) entry.workflowReads.done = Math.max(entry.workflowReads.done, owed);
      })
      .catch((error: unknown) => console.error(`[fs] cannot read the workflows of ${entry.sessionId}:`, error instanceof Error ? error.message : error));
    return entry.workflowWork;
  }

  private armFollowStat(): void {
    if (this.followStat !== null || this.stopped) return;
    this.followStat = setInterval(() => void this.statFollows(), this.followStatMs);
    this.followStat.unref();
  }

  // One FOLLOW_STAT_MS period: every file a follow reads is stat'ed, and one whose stamp differs from the last look, or
  // that is looked at for the first time (a write between the follow's first read and now), is handled as the
  // watcher's event for it: a session's transcript re-summarised and its follows poked, an agent's read into the
  // listing and its follow poked. A follow whose file went keeps its last path looked at, so its return is seen too. The stamp is taken before that handling reads, so a write made during it differs at
  // the next tick. A file being written whose events do arrive is handled once more per period: a re-summary (its head
  // and tail) and a poke that finds nothing new to read.
  private async statFollows(): Promise<void> {
    // B-10: a dormant follow keeps no timer armed and is stat'ed by none
    if (![...this.follows.values()].some((entry) => entry.follow.rest !== 'dormant')) {
      if (this.followStat) clearInterval(this.followStat);
      this.followStat = null;
      this.statted.clear();
      return;
    }
    if (this.followStatting) return;
    this.followStatting = true;
    try {
      const paths = new Set<string>();
      for (const entry of this.follows.values()) {
        entry.polled = entry.location.path ?? entry.polled;
        if (entry.polled !== null && entry.follow.rest !== 'dormant') paths.add(entry.polled);
      }
      for (const path of this.statted.keys()) if (!paths.has(path)) this.statted.delete(path);
      await Promise.all(
        [...paths].map(async (path) => {
          const stamp = await stampOf(path);
          if (this.stopped || this.statted.get(path) === stamp) return;
          this.statted.set(path, stamp);
          const change = classifyStoreEvent(this.paths, 'projects', relative(this.paths.projects, path));
          if (change !== null) this.onChange(change);
        }),
      );
    } finally {
      this.followStatting = false;
    }
  }


  // listing has caught up (agentsCaughtUp), at once when nothing waits. The follower reads what the transcript holds
  // when it is poked, which may be past what was written when the poke was asked for, so what was reported while it
  // waited is waited for too: once more, not for as long as writes keep coming.
  private pokeFollows(which: (entry: FollowEntry) => boolean): void {
    const picked = new Map<SessionId, FollowEntry[]>();
    // a dormant follow is still offered to `which` (where `relocate` runs, K-20) and then poked by nothing (B-10)
    for (const entry of this.follows.values()) if (which(entry) && entry.follow.rest !== 'dormant') picked.set(entry.sessionId, [...(picked.get(entry.sessionId) ?? []), entry]);
    for (const [sessionId, entries] of picked) {
      const poke = (waits: number) => {
        const caughtUp = waits > 0 ? this.agentsCaughtUp(sessionId) : null;
        if (caughtUp !== null) {
          void caughtUp.then(() => poke(waits - 1));
          return;
        }
        for (const entry of entries) void entry.follow.poke(); // a follow stopped meanwhile reads nothing
      };
      poke(2);
    }
  }

  // Under `<sessionId>/`: the title sidecar folds into the summary; an agent transcript or meta is read into the agent
  // listing (agentFileChanged) and pokes that agent's follower; a workflow snapshot or journal tells main, and a snapshot
  // advances a followed session's progress. Workflow scripts and task outputs are read on demand, never on change.
  private onSidecarChange(change: Extract<StoreChange, { kind: 'sidecar' }>): void {
    const { rel, sessionId } = change;
    if (rel === 'custom-title.json') {
      void this.summarizePath(join(this.paths.projects, change.slug, `${sessionId}.jsonl`), sessionId, 'changed');
      return;
    }
    const snapshotRun = WORKFLOW_SNAPSHOT.exec(rel)?.[1];
    const run = snapshotRun ?? WORKFLOW_JOURNAL.exec(rel)?.[1];
    if (run !== undefined) {
      // board 940: the folder's own bound session, and each whose chain names the folder
      for (const reader of this.folderReaders(sessionId)) {
        const appSessionId = this.bindings.appIdOf(reader);
        if (appSessionId === null) continue;
        this.send('fs.workflowChanged', { appSessionId, runId: run }); // the reconcile's baseline stays: its next pass tells the run once more
        const entry = this.follows.get(followKey(appSessionId, null));
        if (entry && snapshotRun !== undefined) void this.syncWorkflows(entry, run);
      }
      return;
    }
    if (!AGENT_SIDECAR.test(rel)) return;
    this.agentFileChanged(sessionId, rel);
    // The agent's follow, at this path; board 940: or at the same place in another folder of a chain that names this one
    // (a running agent the worker resumed is followed through the link in the successor's folder, written through it here)
    const paths = new Set([join(this.paths.projects, change.slug, sessionId, rel)]);
    for (const reader of this.bindings.laterOf(sessionId)) {
      for (const id of this.folderChain(reader)) {
        const dir = this.sessionDir(id);
        if (dir !== null) paths.add(join(dir, rel));
      }
    }
    this.pokeFollows((entry) => entry.agentId !== null && entry.location.path !== null && paths.has(entry.location.path));
  }

  private onChange(change: StoreChange): void {
    this.activity();
    switch (change.kind) {
      case 'transcript':
        // Poke at once (an append to the file being followed is the common case), then take the location from the
        // listing as the re-summary (or removal) left it: a relocation notified new-path-then-old-path-deleted, or the
        // other way round, must leave the follower on the surviving file, not on whichever path was notified last.
        this.pokeFollows((entry) => entry.sessionId === change.sessionId && entry.agentId === null);
        this.raise(change.sessionId); // U8c-1: a look begun before this event decides nothing for the session
        void this.summarizePath(change.path, change.sessionId, 'changed').then(() => this.locateFollows(change.sessionId));
        this.checkContest(change.sessionId, change.path); // W7
        return;
      case 'sidecar':
        this.onSidecarChange(change);
        return;
      case 'registry':
        void this.holders.refresh();
        return;
      case 'job':
        void this.holders.jobChanged(change.jobId);
        return;
      case 'taskList':
        this.send('fs.tasksChanged', { listId: change.listId });
        return;
      case 'rescan':
        if (change.root === 'projects') {
          void this.enqueueScan(null, 'refresh').then(() => this.relocateFollows(), logScanFailure);
        } else if (change.root === 'sessions') void this.holders.refresh();
        else if (change.root === 'jobs') void this.holders.jobChanged(null);
        // C8b start (M4 task 6): a rescan of tasks/ (the settle rescan after the root appears in a fresh config home, or
        // a dropped FSEvents name) says nothing of which list changed, so every list read so far is announced; a
        // checklist queried before its directory existed would otherwise keep its empty answer.
        else if (change.root === 'tasks') for (const listId of this.readLists) this.send('fs.tasksChanged', { listId });
        // C8b end
        return;
    }
  }

  // After a rescan: a session's transcript may have appeared or moved without a reported event; every follower is
  // pointed at what the listing found (an agent's beside it, `relocate`) and poked.
  private relocateFollows(): void {
    for (const entry of this.follows.values()) this.relocate(entry, this.listed.get(entry.sessionId)?.path ?? null);
    this.pokeFollows(() => true);
    void this.reconcileSidecars();
  }

  // A nameless/dropped watch event carries no sidecar paths. Re-list only previously read/followed sessions, tell the
  // workflow runs that changed, appeared or went (reconcileWorkflows), and advance followed progress. Coalesce
  // overlapping timer/rescan passes.
  private reconcileSidecars(): Promise<void> {
    if (this.sidecarReconcile !== null) return this.sidecarReconcile;
    // Binding the stored index is not a request to load every historical session's sidecars.
    const sessions = new Set([...this.agents.keys(), ...this.workflowRuns.keys(), ...[...this.follows.values()].map((entry) => entry.sessionId)]);
    const work = (async () => {
      for (const sessionId of sessions) {
        if (this.stopped) break;
        const appSessionId = this.bindings.appIdOf(sessionId);
        if (appSessionId === null) continue;
        try {
          if (this.agentsRead(sessionId)) await this.listAgents(sessionId); // one nothing reads is walked when it is next asked for
          await this.reconcileWorkflows(sessionId, appSessionId);
        } catch (error) {
          console.error(`[fs] cannot reconcile sidecars of ${sessionId}:`, error instanceof Error ? error.message : error);
        }
      }
    })();
    this.sidecarReconcile = work;
    void work.finally(() => { this.sidecarReconcile = null; });
    return work;
  }

  // #1132: a session's runs are stat'ed, not read, and only those whose change key moved since the baseline (appeared,
  // changed or went) are told, the baseline then moved to what this pass saw: a pass over unchanged runs tells nothing,
  // where telling every run each pass was two notices a second through every layer on a real day. Before any read took
  // the baseline nothing is told (no client read the runs). A follow's progress is owed a read when a run moved, apart
  // from what is told, and asked for on each pass until a read of it has gone through (one that failed, or found the
  // session's transcript not yet listed, is asked for again).
  private async reconcileWorkflows(sessionId: SessionId, appSessionId: AppSessionId): Promise<void> {
    const before = this.workflowRuns.get(sessionId);
    if (before !== undefined) {
      const now = await this.workflowStamps(sessionId);
      this.workflowRuns.set(sessionId, now);
      const changed = [...new Set([...before.keys(), ...now.keys()])].filter((runId) => before.get(runId) !== now.get(runId));
      for (const runId of changed) this.send('fs.workflowChanged', { appSessionId, runId });
      const moved = this.follows.get(followKey(appSessionId, null));
      if (moved && changed.length > 0) moved.workflowReads.owed += 1;
    }
    const entry = this.follows.get(followKey(appSessionId, null));
    if (entry && entry.workflowReads.owed > entry.workflowReads.done) await this.syncWorkflows(entry, null);
  }

  // A session's followers take their location from the discovery listing; one that moved is poked (a renamed file keeps
  // its inode and is read on; another inode is a reload). A session no longer listed has no location: its follower waits
  // for the file to reappear.
  private locateFollows(sessionId: SessionId): void {
    const path = this.listed.get(sessionId)?.path ?? null;
    this.pokeFollows((entry) => entry.sessionId === sessionId && this.relocate(entry, path));
  }

  // U8c-1 (M1 decision 3): points a follow at where the listing holds its session's transcript, `transcript`: the
  // session's own at the file; one of its agents' at the same place under the session's folder beside it, since the
  // engine moves that folder whole with the transcript (an agent's follow whose file is not there waits, as one of a
  // file not yet written does). An agent's follow keeps its path while its session is listed nowhere. Answers whether
  // the follow moved.
  private relocate(entry: FollowEntry, transcript: string | null): boolean {
    const path = entry.agentId === null ? transcript : this.rebased(entry.location.path, entry.sessionId, transcript);
    if (entry.location.path === path) return false;
    entry.location.path = path;
    if (path !== null) entry.polled = path; // the follow stat's, even if it goes before the next tick
    return true;
  }

  // `<projects>/<any slug>/<sessionId>/<rest>` as `<the transcript's folder>/<sessionId>/<rest>`; any other path as it is.
  private rebased(path: string | null, sessionId: SessionId, transcript: string | null): string | null {
    if (path === null || transcript === null) return path;
    const parts = relative(this.paths.projects, path).split(sep);
    if (parts.length < 3 || parts[1] !== sessionId) return path;
    return join(dirname(transcript), sessionId, ...parts.slice(2));
  }

  // U8c-1 (M1 decision 3): the listing holds a session at another path than it did (or at one for the first time): the
  // engine moved its transcript and its folder. Its follows are re-pointed and poked, and an agent listing that was read
  // or asked for (one in flight included) is walked again at the new folder, so main is told the agents' new paths.
  private listingMoved(sessionId: SessionId, previous: string | undefined): void {
    // The follow moves with the file, the SB-5 key does not. Fence any checkpoint still owed at the old path.
    if (previous) this.stored?.purge(previous);
    this.locateFollows(sessionId);
    if (this.agentSyncs.has(sessionId)) this.listAgents(sessionId).catch(logAgentListFailure);
  }

  // Lists a session at `file`; a session listed elsewhere before, or not at all, has moved.
  private setListed(file: ListedTranscript): void {
    const previous = this.listed.get(file.sessionId)?.path;
    this.listed.set(file.sessionId, file);
    if (previous !== file.path) this.listingMoved(file.sessionId, previous);
  }

  private enqueueScan(known: Map<SessionId, FsScanKnown> | null, mode: ScanMode): Promise<FsScanResult> {
    const issued = performance.now();
    const run = this.scans.then(() => this.pass(known, mode, issued));
    this.scans = run.catch(() => undefined);
    return run;
  }

  private async pass(known: Map<SessionId, FsScanKnown> | null, mode: ScanMode, started: number): Promise<FsScanResult> {
    if (mode === 'command') this.commandsQueued -= 1;
    this.observedSinceListing.clear();
    const files = await this.discovery.list();
    // Reconcile the snapshot against the live table as it is now: the watcher may have found a transcript the listing
    // missed, or seen one vanish that the listing still holds, while `list()` was in flight.
    const stale = (sessionId: SessionId) => this.observedSinceListing.has(sessionId);
    const present = new Map(files.map((file) => [file.sessionId, file]));

    const gone = new Set([...this.listed.keys()].filter((sessionId) => !present.has(sessionId)));
    for (const sessionId of known?.keys() ?? []) if (!present.has(sessionId)) gone.add(sessionId);
    // U8c-1: what the listing did not find is looked for before it is told removed (a rename during the listing can be
    // missed at both ends); the scan answers once that look has decided.
    const looked = [...gone].filter((sessionId) => !stale(sessionId)).map((sessionId) => this.noteLeaving(sessionId));
    const visited: SessionId[] = [];
    for (const file of files) if (!stale(file.sessionId)) this.setListed(file);
    this.listedOnce = true; // #913

    // Only list until main has spoken (or the fallback fired), and while main's fs.scan waits behind this pass: that
    // scan reads everything main does not hold itself, so a refresh ahead of it (at a cold start, the start-up pass)
    // that read too would emit each transcript twice (debt wave 6). A refresh skips what main holds unchanged.
    const summarising = mode === 'command' || (this.summarising && this.commandsQueued === 0);
    const baseline = mode === 'command' ? known : this.known;
    const todo = summarising ? files.filter((file) => !matchesKnown(file, baseline?.get(file.sessionId))).sort((a, b) => b.mtimeMs - a.mtimeMs) : [];
    // Debt wave 5 (the cold first paint): the pass says how much it has to read before its first read, and reads the
    // transcripts a live process holds (the registry's, read at start) before the rest, so a cold index shows the
    // sessions running now within the first reads rather than after the store's history.
    if (todo.length > 0) {
      await this.registryRead.catch(() => undefined); // a registry that failed to read orders nothing first
      this.send('fs.scanProgress', { scanned: 0, total: todo.length });
    }
    const held = new Set(this.holders.holders().map(({ sessionId }) => sessionId));
    const first = todo.filter((file) => held.has(file.sessionId));
    const rest = todo.filter((file) => !held.has(file.sessionId));
    let scanned = 0;
    let gaveWay = false;
    const visit = async (file: ListedTranscript) => {
      // main's fs.scan arrived while a refresh reads: it says what main already holds and reads the rest itself, so what
      // this pass has not begun is left to it. On a slow machine mawsd's first scan can come after the fallback has fired,
      // and a store of thousands was then read again whole, each transcript told to a mawsd that held it.
      if (mode === 'refresh' && this.commandsQueued > 0) {
        gaveWay = true;
        return;
      }
      visited.push(file.sessionId);
      const cached = this.summaries.get(file.sessionId);
      if (cached && cached.transcriptPath === file.path && matchesKnown(file, cached)) {
        if (mode === 'command') this.sendSummary(cached);
      } else {
        await this.summarizePath(file.path, file.sessionId, mode === 'command' ? 'always' : 'changed');
      }
      scanned += 1;
      if (scanned % PROGRESS_EVERY === 0 && scanned < todo.length) this.send('fs.scanProgress', { scanned, total: todo.length });
    };
    for (const batch of [first, rest]) {
      const visits = mapConcurrent(batch, SUMMARY_CONCURRENCY, visit)[Symbol.asyncIterator]();
      while (!(await visits.next()).done); // drain: every visit has run
    }
    // a transcript the listing held and its summary then found missing is decided by a look too, before the answer
    await Promise.all([...looked, ...visited.flatMap((sessionId) => this.settling.get(sessionId)?.promise ?? [])]);
    const result = { projects: countSlugs(this.listed.values()), sessions: this.listed.size, changed: todo.length, durationMs: Math.round(performance.now() - started) };
    if (!summarising || gaveWay) return result; // the scan behind it reports its own progress and end
    this.send('fs.scanProgress', { scanned, total: todo.length });
    this.lastScanAt = new Date().toISOString();
    this.lastScan = result;
    return result;
  }

  // Re-reads one transcript's head and tail (serialised per file, so results land in the order they were asked for)
  // and emits `fs.sessionChanged` when any summary field changed, or always when main asked. A transcript that no
  // longer exists where the listing holds it is looked for (`noteLeaving`); one that cannot be read keeps its previous
  // summary. Answers whether the file was listed, missing, or not read.
  private summarizePath(path: string, sessionId: SessionId, emit: 'always' | 'changed'): Promise<'listed' | 'missing' | 'unread'> {
    const previous = this.perPath.get(path) ?? Promise.resolve();
    const run = previous.then(async (): Promise<'listed' | 'missing' | 'unread'> => {
      if (this.stopped) return 'unread';
      if (this.hooks?.at) await this.hooks.at('summary', path);
      let summary: TranscriptSummary | null;
      try {
        summary = await this.discovery.summarizeOne(path);
      } catch (error) {
        console.error(`[fs] cannot summarise ${path}:`, error instanceof Error ? error.message : error);
        return 'unread';
      }
      this.observedSinceListing.add(sessionId);
      if (summary === null) {
        // U8c-1: missing where the listing holds it: moved or deleted, which a look under every project folder tells apart
        if (this.listed.get(sessionId)?.path === path) void this.noteLeaving(sessionId);
        return 'missing';
      }
      this.raise(sessionId);
      const before = this.summaries.get(sessionId);
      this.summaries.set(sessionId, summary);
      const listedAt = this.listed.get(sessionId)?.path;
      this.listed.set(sessionId, { sessionId, slug: summary.slug, path, size: summary.size, mtimeMs: summary.mtimeMs });
      if (emit === 'always' || before === undefined || !sameSummary(before, summary)) this.sendSummary(summary);
      if (listedAt !== path) this.listingMoved(sessionId, listedAt);
      return 'listed';
    });
    this.perPath.set(path, run);
    void run.finally(() => {
      if (this.perPath.get(path) === run) this.perPath.delete(path);
    });
    return run;
  }

  private raise(sessionId: SessionId): void {
    this.generations.set(sessionId, this.generationOf(sessionId) + 1);
  }

  private generationOf(sessionId: SessionId): number {
    return this.generations.get(sessionId) ?? 0;
  }

  // U8c-1 (M1 decision 4): the session is noted leaving, with its generation and the path it is listed at, and is
  // decided by the next look to begin. Answers when a look has decided for it, across the looks that only note it
  // again; it never rejects.
  private noteLeaving(sessionId: SessionId): Promise<void> {
    this.leaving.set(sessionId, { generation: this.generationOf(sessionId), path: this.listed.get(sessionId)?.path ?? null });
    let settled = this.settling.get(sessionId);
    if (settled === undefined) this.settling.set(sessionId, (settled = deferred<void>()));
    if (this.nextLook === null) {
      const look = this.looks
        .then(() => {
          this.nextLook = null; // what is noted from here on waits for the look after this one
          return this.look();
        })
        .catch((error: unknown) => console.error('[fs] cannot look for moved transcripts:', error instanceof Error ? error.message : error));
      this.nextLook = look;
      this.looks = look;
    }
    return settled.promise;
  }

  // A look is done with the session: what waits for its decision goes on, unless it was noted again meanwhile.
  private settle(sessionId: SessionId): void {
    if (this.leaving.has(sessionId)) return;
    this.settling.get(sessionId)?.resolve();
    this.settling.delete(sessionId);
  }

  // One look for every session noted leaving when it begins: the names in every project folder read once
  // (`Discovery.find`). A transcript found is summarised where it lies, which lists the session there and re-points its
  // follows; nothing is told. One found nowhere, or found and gone again by the time it is read, is forgotten and told
  // removed, once, only if nothing newer was heard of the session meanwhile (its generation is the one noted) and it is
  // still listed where it was noted; otherwise this look decides nothing for it, and a session still listed where it
  // left is looked for again. Two moves within one look (an enter and an exit within its milliseconds) can still read as
  // a removal and a return.
  private async look(): Promise<void> {
    const noted = [...this.leaving];
    this.leaving.clear();
    try {
      if (noted.length === 0 || this.stopped) return;
      const found = await this.discovery.find(new Set(noted.map(([sessionId]) => sessionId)));
      await Promise.all(noted.map(([sessionId, note]) => this.decide(sessionId, note, found.get(sessionId))));
    } finally {
      for (const [sessionId] of noted) this.settle(sessionId);
    }
  }

  private async decide(sessionId: SessionId, note: Leaving, found: string | undefined): Promise<void> {
    if (this.hooks?.at) await this.hooks.at('look', sessionId);
    if (this.stopped) return;
    if (found !== undefined && (await this.summarizePath(found, sessionId, 'changed')) !== 'missing') return;
    const listedAt = this.listed.get(sessionId)?.path ?? null;
    if (listedAt !== note.path) return; // a read listed it elsewhere meanwhile, or it was forgotten already
    if (this.generationOf(sessionId) !== note.generation) {
      void this.noteLeaving(sessionId);
      return;
    }
    if (this.leaving.get(sessionId)?.generation === note.generation) this.leaving.delete(sessionId); // noted again, by nothing newer
    this.forget(sessionId);
    this.locateFollows(sessionId);
  }

  private forget(sessionId: SessionId): void {
    const path = this.listed.get(sessionId)?.path;
    this.stored?.purge(path, sessionId);
    if (path || this.known.has(sessionId)) this.cleaned.add(sessionId);
    this.listed.delete(sessionId);
    this.known.delete(sessionId);
    this.summaries.delete(sessionId);
    this.send('fs.sessionRemoved', { sessionId, appSessionId: this.bindings.appIdOf(sessionId) });
  }

  private sendSummary(summary: TranscriptSummary): void {
    this.send('fs.sessionChanged', { summary, appSessionId: this.bindings.appIdOf(summary.sessionId) });
  }

  // W7: a contest began, changed holder or ended. What the foreign process wrote is told by time, not by position: any
  // record written since its registry record's `startedAt`, so a write that lands before the registry is read (or
  // before this check runs) still counts. The file is read from its start once, at the contest's start, then as it grows.
  private contestChanged(sessionId: SessionId, by: Contest['by'] | null, startedAt: number | null): void {
    if (by === null) {
      this.contests.delete(sessionId);
      return;
    }
    const existing = this.contests.get(sessionId);
    if (existing) {
      existing.by = by;
      return;
    }
    const since = new Date(startedAt ?? Date.now()).toISOString();
    this.contests.set(sessionId, { by, since, offset: 0, reported: false, work: Promise.resolve() });
    const path = this.listed.get(sessionId)?.path ?? null;
    if (path !== null) this.checkContest(sessionId, path);
  }

  // The first record a foreign process writes into a contested transcript (any record with a uuid whose entrypoint is
  // not MAWS's, written since that process started) is reported once; main decides what MAWS's process does about it.
  private checkContest(sessionId: SessionId, path: string): void {
    const contest = this.contests.get(sessionId);
    if (!contest || contest.reported) return;
    contest.work = contest.work
      .then(async () => {
        if (contest.reported || this.contests.get(sessionId) !== contest) return;
        const { records, next } = await readAppended(path, contest.offset);
        contest.offset = next;
        const foreign = records.some((r) => typeof r.uuid === 'string' && !this.holders.ownsTranscriptRecord(sessionId, r) && typeof r.timestamp === 'string' && r.timestamp >= contest.since);
        if (!foreign || this.contests.get(sessionId) !== contest) return;
        contest.reported = true;
        this.send('fs.foreignWrite', { sessionId, appSessionId: this.bindings.appIdOf(sessionId), holder: contest.by });
      })
      .catch((error: unknown) => console.error(`[fs] cannot check the contested transcript ${path}:`, error instanceof Error ? error.message : error));
  }

  private send: HostEmit = (name, payload) => !this.stopped && this.emit(name, payload);
}

// A file as its inode, size, mtime and ctime: an append, a rewrite in place (ctime too, which no writer can set back)
// and a replacement under the same name (another inode) each change it. A file that is not there is `missing`; one
// that cannot be stat'ed, its errno.
async function stampOf(path: string): Promise<string> {
  try {
    const { ino, size, mtimeMs, ctimeMs } = await stat(path);
    return `${ino}:${size}:${mtimeMs}:${ctimeMs}`;
  } catch (error) {
    return isMissing(error) ? 'missing' : `error:${(error as NodeJS.ErrnoException).code ?? String(error)}`;
  }
}

// The whole lines appended to `path` since `offset` (at most CONTEST_READ_BYTES of them), parsed where they parse, and
// the offset after the last whole line. A file that shrank was rewritten: nothing is read and the offset restarts at
// its size; a file that is gone reads nothing.
async function readAppended(path: string, offset: number): Promise<{ records: Record<string, unknown>[]; next: number }> {
  let file;
  try {
    file = await open(path, 'r');
  } catch (error) {
    if (isMissing(error)) return { records: [], next: offset };
    throw error;
  }
  try {
    const size = (await file.stat()).size;
    if (size < offset) return { records: [], next: size };
    const from = Math.max(offset, size - CONTEST_READ_BYTES);
    const buffer = Buffer.alloc(size - from);
    let filled = 0;
    while (filled < buffer.length) {
      const { bytesRead } = await file.read(buffer, filled, buffer.length - filled, from + filled);
      if (bytesRead === 0) break;
      filled += bytesRead;
    }
    const end = buffer.subarray(0, filled).lastIndexOf(0x0a);
    if (end < 0) return { records: [], next: from === offset ? offset : from };
    const records: Record<string, unknown>[] = [];
    for (const line of buffer.subarray(0, end).toString('utf8').split('\n')) {
      try {
        const parsed: unknown = JSON.parse(line.replace(/^\0+/, ''));
        if (parsed !== null && typeof parsed === 'object') records.push(parsed as Record<string, unknown>);
      } catch {
        // a torn or foreign line says nothing about who wrote it
      }
    }
    return { records, next: from + end + 1 };
  } finally {
    await file.close();
  }
}

// #1132: the baseline's key for a run a read returned before any pass stamped it; no stamp equals it
const READ_UNSTAMPED = 'read';
// Relative paths under `<sessionId>/` (the watcher's `sidecar` change).
const WORKFLOW_SNAPSHOT = /^workflows\/([^/]+)\.json$/;
const WORKFLOW_JOURNAL = /^subagents\/workflows\/([^/]+)\/journal\.jsonl$/;
const AGENT_SIDECAR = /^subagents\/(?:.+\/)?agent-[^/]+\.(?:jsonl|meta\.json)$/;

// What `fs.subagentsChanged` reports a change of: the agent set, in order, and their metas. An agent transcript's size
// and mtime change on every append and ride along in the payload without being a change themselves. An entry an
// incremental pass left alone is the same object in both lists, so only the entries it read again are compared.
function sameAgentSet(before: readonly SubagentEntry[], after: readonly SubagentEntry[]): boolean {
  return before.length === after.length && before.every((agent, i) => agent === after[i] || agentKey(agent) === agentKey(after[i]));
}

// Board 940: agent lists of a folder chain, newest folder first, as one list in which each agent appears once.
function uniqueAgents(lists: readonly (readonly SubagentEntry[])[]): SubagentEntry[] {
  const seen = new Set<string>();
  const agents: SubagentEntry[] = [];
  for (const agent of lists.flat()) {
    if (seen.has(agent.agentId)) continue;
    seen.add(agent.agentId);
    agents.push(agent);
  }
  return agents;
}

function settleWaiters(sync: AgentSync, through: number): void {
  const ready = sync.waiters.filter((waiter) => waiter.through <= through);
  sync.waiters = sync.waiters.filter((waiter) => waiter.through > through);
  for (const { resolve } of ready) resolve();
}

function agentKey({ agentId, transcriptPath, runId, meta }: SubagentEntry): string {
  return JSON.stringify([agentId, transcriptPath, runId, meta]);
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((onValue, onError) => {
    resolve = onValue;
    reject = onError;
  });
  return { promise, resolve, reject };
}

function followKey(appSessionId: AppSessionId, agentId: AgentId | null): string {
  return `${appSessionId}\0${agentId ?? ''}`;
}
// P5 O7 M8: a follow as the log names it: its app session and its agent, or `session` for the session's own.
// What IX-18 and IX-35 keep per transcript: a follow's key and the engine transcript bound to it, so a `/clear` that
// binds the same app session to another transcript starts that one with no fault, fallback or restart count
const transcriptKey = (key: string, sessionId: SessionId): string => `${key}\0${sessionId}`;
// IX-18's fault state (ticket 1176): the transcript's, so the session's event follow and its history follow share it, and an
// agent's transcript has its own
const faultKey = (appSessionId: AppSessionId, agentId: AgentId | null, sessionId: SessionId): string => transcriptKey(followKey(appSessionId, agentId), sessionId);
// Ticket 1176: whether the follow's index ends in the exit its follower supplied for a process gone (X-168), which no
// transcript holds
const suppliedExit = (follow: Follow): boolean => {
  const placed = follow.placed();
  return placed.length > 0 && placed.at(placed.length - 1)!.kind === 'process.exited';
};
const followName = (entry: FollowEntry): string => `${entry.follow.appSessionId}/${entry.agentId ?? 'session'}`;

// The quiet follow of a session a live process writes (eventsSnapshot), under the session's prefix so `fs.unfollow` of
// the session stops it too; an agent id is never empty, so no agent's key is this.
function historyKey(appSessionId: AppSessionId): string {
  return `${appSessionId}\0\0history`;
}

// 2026-11-24, tail-first: a read the follow and a tail of its transcript both answer: the follow's answer once it has read
// its transcript through within SNAPSHOT_WAIT_MS, the tail's when that comes first; with neither, the follow's answer as
// it stands at the wait's end (`answer`), as a read with no tail is answered.
// `lost`: the follow failed to start after the tail had answered (no answer is left to carry the failure).
async function tailOrFull<T>(pending: Promise<Follow>, tail: Promise<{ value: T } | null>, answer: (follow: Follow) => T | Promise<T>, lost: (failure: unknown) => void): Promise<T> {
  let answered = false;
  const read = pending.then((followed) => followed.started);
  read.catch((failure: unknown) => {
    if (answered) lost(failure); // else the race below has passed it on
  });
  // the full side wins with a page it can answer, not with its read's end: a follow that sends events answers nothing
  // until its first window is out, which a refused pin reads back after `following` (the panel's scalpel-4#3)
  const usable = pending.then((followed) => followed.answerable);
  usable.catch(() => undefined); // its failure is `read`'s
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'late'>((resolve) => (timer = setTimeout(() => resolve('late'), SNAPSHOT_WAIT_MS)));
  try {
    const first = await Promise.race([usable.then(() => 'read' as const), tail.then((taken) => taken ?? ('none' as const)), late]);
    if (typeof first === 'object') {
      answered = true;
      return first.value;
    }
    if (first === 'none') await Promise.race([usable, late]);
    return await answer(await pending);
  } finally {
    clearTimeout(timer);
  }
}

// How long a follow waits for a tail-first read of its transcript before it lists the session's agents and reads.
export const TAIL_HEAD_START_MS = 250;
const headStart = (tail: Promise<unknown>): Promise<unknown> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([tail, new Promise((resolve) => (timer = setTimeout(resolve, TAIL_HEAD_START_MS)))]).finally(() => clearTimeout(timer));
};

// A read that takes a provisional window: the newest one, unbounded, from the session's own transcript.
const takesProvisional = (request: HistoryRequest): boolean =>
  request.provisional === true && (request.before ?? null) === null && request.limit == null && !request.agentId && !request.seek && request.maxBytes == null;

// A fresh follow gets SNAPSHOT_WAIT_MS to finish its backfill before the read answers (an empty page while it reads).
async function snapshotOf(follow: Follow, request: HistoryRequest, info?: AnswerInfo): Promise<HistoryPage> {
  await backfilled(follow);
  return follow.snapshot(request, info);
}

// An index's report summed over its five terms (B-16), what the budget counts
const bytesOf = (bytes: IndexBytes): number => bytes.rows + bytes.occurrences + bytes.literal + bytes.dictionaries + bytes.resolver;

async function backfilled(follow: Follow): Promise<void> {
  if (follow.backfillDone) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([follow.started, new Promise((resolve) => (timer = setTimeout(resolve, SNAPSHOT_WAIT_MS)))]);
  clearTimeout(timer);
}

function countSlugs(files: Iterable<ListedTranscript>): number {
  const slugs = new Set<string>();
  for (const file of files) slugs.add(file.slug);
  return slugs.size;
}

// Every field either holds, an optional one present on one side only included; MAWS #1047: an object field (`attention`)
// by what it says, not by identity, which a summary read again never shares
function sameSummary(a: TranscriptSummary, b: TranscriptSummary): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)] as (keyof TranscriptSummary)[]);
  return [...keys].every((key) => a[key] === b[key] || (typeof a[key] === 'object' && a[key] !== null && JSON.stringify(a[key]) === JSON.stringify(b[key])));
}

function logScanFailure(error: unknown): void {
  console.error('[fs] store scan failed:', error instanceof Error ? error.message : error);
}

function logAgentListFailure(error: unknown): void {
  console.error('[fs] cannot list subagents:', error instanceof Error ? error.message : error);
}
