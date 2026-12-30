// Main's read model (C5 execution document, Terms and Interfaces "Main modules"; residue *Read model and stub source*).
// It folds the digest of every live session from the event stream, keeps C3's engine statuses, and observes records,
// projects and attention items on their way to the renderer, so the notifier, the dock badge and the quit guard have
// a view without a renderer. It stores nothing durable: the store of record is C4's index.
//
// Sources write into it through `ReadModelWriter`, obtained only by registering: C4's `IndexSessionSource` in launch
// mode `index`, the stub source in launch mode `scenario`, where every other source is refused unstarted so C4's
// index never scans and discovery never runs.
import type { AttentionItem } from '@shared/graph/attention';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { EngineSessionStatus } from '@shared/engine/status';
import { midTurnCountOf } from '@shared/engine/mid-turn';
import type { ProjectRecord, SessionDigest } from '@shared/ipc/schema';
import { applyStatusToDigest, costLedger, costOf, emptyDigest, foldEvents, restoreCost, withoutReleased, withSources, type CostLedger, type DigestSources, type MessageCalls } from './digest'; // C12: withoutReleased
import type { LaunchMode } from '@shared/sessions/select-source';
import { availabilityOf, type AcquisitionMemory } from './availability'; // P2-A

export interface SessionSource {
  start(writer: ReadModelWriter): () => void;
  onSetVisible?(appSessionId: AppSessionId, visible: boolean): void; // C4's IndexSessionSource applies the unread rule here; the stub source does too
}

export interface ReadModelWriter {
  observeRecord(r: SessionRecord): void;
  observeRemoved(appSessionId: AppSessionId): void;
  observeProject(p: ProjectRecord): void;
  observeProjectRemoved(id: ProjectId): void;
  setDigest(d: Omit<SessionDigest, 'revision' | 'availability'>, of?: DigestSources): void; // stub and tests; C4's seed for sessions with no live fold; production digests come from fold(). P2-A: availability is the read model's own
  // the digest reducer over a `session.eventBatch`; P5 O3-D M2: `asLive`, a batch of the launch's own stream replayed at
  // a load's barrier before its exited status applies, which is not history (its phase moves as live delivery's would)
  fold(appSessionId: AppSessionId, events: SessionEvent[], options?: { asLive?: boolean }): void;
  applyEngineStatus(s: EngineSessionStatus): void; // C3's session.status: phase facts, and the process and turn state the quit guard reads
  forgetEngineStatus(appSessionId: AppSessionId): void; // no process is owned any more (the scenario's `engine: null`)
  observeReplay(appSessionId: AppSessionId): void; // C4's `session.replay.progress`: the host plays this session's events live
  observeAttention(appSessionId: AppSessionId, items: AttentionItem[]): void; // attention.changed
  observeAppEvents(appSessionId: AppSessionId, events: SessionEvent[]): void; // debt wave 5: events main synthesised for the session
}

interface ReadModelEvents {
  record: (appSessionId: AppSessionId, record: SessionRecord | null) => void;
  digest: (digest: SessionDigest) => void;
  engine: (appSessionId: AppSessionId, status: EngineSessionStatus | null) => void;
  attention: (appSessionId: AppSessionId, items: AttentionItem[]) => void;
  visible: (appSessionId: AppSessionId, visible: boolean) => void; // P5 O2 M2: main's interest report follows it
}

const APP_EVENTS_KEPT = 20; // debt wave 5: per session
const LIVE = new Set<EngineSessionStatus['process']>(['starting', 'initializing', 'ready']);
const FOLD_LIVE = new Set<EngineSessionStatus['process']>([...LIVE, 'exiting']);

// What a session's resumed process restored, by its transcript's last `cost-state` (restored-cost.ts): 0 for none, null
// when it cannot be read. Absent, the cost ledger's own rule stands (digest.ts).
export type RestoredCostReader = (record: SessionRecord) => Promise<number | null>;

export class SessionReadModel {
  private readonly records = new Map<AppSessionId, SessionRecord>();
  private readonly projects = new Map<ProjectId, ProjectRecord>();
  private readonly digestsById = new Map<AppSessionId, SessionDigest>();
  // The last digest revision each app id emitted, kept for the process lifetime: a removed and recreated session
  // continues from it, so a consumer that still holds the old digest takes the new ones (a revision never repeats).
  private readonly lastRevision = new Map<AppSessionId, number>();
  private readonly seen = new Map<AppSessionId, Set<string>>();
  private readonly ledgers = new Map<AppSessionId, CostLedger>(); // cost across the session's processes (digest.ts)
  private readonly messageCalls = new Map<AppSessionId, MessageCalls>(); // P4-R7: message calls awaiting results (digest.ts)
  private readonly restoreReads = new WeakSet<object>(); // the ledger's `restoring` marks a transcript read was made for
  // C4 replay runs seen this app run: the host plays their events as a live session's, with no engine status. A run
  // stays live once seen, so its last batch (which may trail its `done` progress) still ends its turn.
  private readonly replays = new Set<AppSessionId>();
  private readonly costAtSeen = new Map<AppSessionId, number>();
  private readonly digestSources = new Map<AppSessionId, DigestSources>(); // RW10 G3: whose each digest's words are
  private readonly statuses = new Map<AppSessionId, EngineSessionStatus>();
  private readonly attentionById = new Map<AppSessionId, AttentionItem[]>();
  // Debt wave 5: the events main synthesised for each session (`isAppSynthesised`), which nothing journals, kept for a
  // transcript snapshot taken after they were emitted (a page reload); a few per launch at most, the newest kept.
  private readonly appEventsById = new Map<AppSessionId, SessionEvent[]>();
  private readonly visible = new Set<AppSessionId>();
  private readonly sources = new Set<SessionSource>();
  // C12: the launch whose released mark a terminal or background job holder, or an archive, cleared (null when no status
  // named one); the mark applies once per release, so nothing of that launch restores it, and the next launch forgets it
  private readonly clearedRelease = new Map<AppSessionId, string | null>();
  private readonly acquisitions = new Map<AppSessionId, AcquisitionMemory>(); // P2-A: the session service's, this app run
  private readonly listeners: { [K in keyof ReadModelEvents]: Set<ReadModelEvents[K]> } = {
    record: new Set(), digest: new Set(), engine: new Set(), attention: new Set(), visible: new Set(),
  };

  constructor(
    private readonly mode: LaunchMode,
    private readonly restoredCost?: RestoredCostReader,
  ) {}

  register(source: SessionSource): () => void {
    if (this.mode === 'scenario') {
      console.log('read-model: scenario mode, source ignored');
      return () => {};
    }
    return this.attach(source);
  }

  registerScenario(source: SessionSource): () => void {
    if (this.mode !== 'scenario') throw new Error('read-model: a scenario source needs launch mode scenario');
    return this.attach(source);
  }

  private attach(source: SessionSource): () => void {
    this.sources.add(source);
    const stop = source.start(this.writer);
    return () => {
      this.sources.delete(source);
      stop();
    };
  }

  digests(): SessionDigest[] {
    return [...this.digestsById.values()];
  }

  digest(appSessionId: AppSessionId): SessionDigest | null {
    return this.digestsById.get(appSessionId) ?? null;
  }

  engineStatus(appSessionId: AppSessionId): EngineSessionStatus | null {
    return this.statuses.get(appSessionId) ?? null;
  }

  // C12 start: every engine status held (the quit question's background work reads them)
  engineStatuses(): EngineSessionStatus[] {
    return [...this.statuses.values()];
  }
  // C12 end

  // Sessions whose process C3's host owns and that hold a turn, or are still launching (@shared/engine/mid-turn).
  midTurnCount(): number {
    return midTurnCountOf(this.statuses.values());
  }

  record(appSessionId: AppSessionId): SessionRecord | null {
    return this.records.get(appSessionId) ?? null;
  }

  project(id: ProjectId): ProjectRecord | null {
    return this.projects.get(id) ?? null;
  }

  // P5 O3-C: every project held (in launch mode scenario, the scenario's: the spine's view answers them there)
  allProjects(): ProjectRecord[] {
    return [...this.projects.values()];
  }

  // C7 start: every record held, whichever source observed it (C7's git.lsFiles roots in main, scenario sessions included)
  allRecords(): SessionRecord[] {
    return [...this.records.values()];
  }
  // C7 end

  appEvents(appSessionId: AppSessionId): SessionEvent[] {
    return this.appEventsById.get(appSessionId) ?? [];
  }

  attention(appSessionId: AppSessionId): AttentionItem[] {
    return this.attentionById.get(appSessionId) ?? [];
  }

  // Every session's list, for the consumers that read across sessions (the notifier's start, the dock badge).
  allAttention(): ReadonlyMap<AppSessionId, AttentionItem[]> {
    return this.attentionById;
  }

  isVisible(appSessionId: AppSessionId): boolean {
    return this.visible.has(appSessionId);
  }

  visibleSessions(): AppSessionId[] {
    return [...this.visible];
  }

  setVisible(appSessionId: AppSessionId, visible: boolean): void {
    if (this.visible.has(appSessionId) === visible) return;
    if (visible) {
      this.visible.add(appSessionId);
      const current = this.digestsById.get(appSessionId);
      this.costAtSeen.set(appSessionId, current?.cost?.totalUsd ?? 0);
      if (current) this.commit(current);
    } else {
      this.visible.delete(appSessionId);
    }
    for (const source of this.sources) source.onSetVisible?.(appSessionId, visible);
    this.fire('visible', appSessionId, visible);
  }

  // The last total a session's transcript recorded (transcript-facts.ts), for one whose cost no process here reported: a
  // terminal's, or one MAWS ran before this start. Seen as it is first read: only a session on screen is read.
  recordedCost(appSessionId: AppSessionId, totalUsd: number): void {
    const current = this.digestsById.get(appSessionId);
    if (current === undefined || this.ledgers.has(appSessionId) || this.live(appSessionId)) return;
    if (current.cost === null) this.costAtSeen.set(appSessionId, totalUsd);
    this.commit({ ...current, cost: { totalUsd, sinceSeenUsd: 0 } });
  }

  on<K extends keyof ReadModelEvents>(event: K, listener: ReadModelEvents[K]): () => void {
    this.listeners[event].add(listener);
    return () => this.listeners[event].delete(listener);
  }

  private fire<K extends keyof ReadModelEvents>(event: K, ...args: Parameters<ReadModelEvents[K]>): void {
    for (const listener of this.listeners[event]) (listener as (...a: Parameters<ReadModelEvents[K]>) => void)(...args);
  }

  // P2-A start (2026-10-09; X16): the session service publishes each session's acquisition memory here (its writer is the
  // sources'); a session with a digest recommits, so the change rides the digest's revision order. Main's memory only.
  observeAcquisition(appSessionId: AppSessionId, memory: AcquisitionMemory): void {
    this.acquisitions.set(appSessionId, memory);
    this.recommit(appSessionId);
  }

  private availability(appSessionId: AppSessionId): SessionDigest['availability'] {
    const record = this.records.get(appSessionId);
    const status = this.statuses.get(appSessionId) ?? null;
    if (record === undefined) return status?.process === 'ready' ? 'usable' : 'resumable'; // a digest a source set before its record
    return availabilityOf(record, status, this.acquisitions.get(appSessionId) ?? null);
  }

  private recommit(appSessionId: AppSessionId): void {
    const current = this.digestsById.get(appSessionId);
    if (current) this.commit(current);
  }
  // P2-A end

  // Recomputes cost since seen and (P2-A) availability, bumps the session's revision and emits, unless nothing changed.
  private commit(next: Omit<SessionDigest, 'availability'>): void {
    const prev = this.digestsById.get(next.appSessionId);
    const cost = next.cost && { totalUsd: next.cost.totalUsd, sinceSeenUsd: next.cost.totalUsd - (this.costAtSeen.get(next.appSessionId) ?? 0) };
    const candidate: SessionDigest = withSources({ ...next, cost, availability: this.availability(next.appSessionId), revision: prev?.revision ?? 0 }, this.sourcesOf(next.appSessionId));
    if (prev && JSON.stringify(prev) === JSON.stringify(candidate)) return;
    const revision = (this.lastRevision.get(next.appSessionId) ?? 0) + 1;
    const committed = { ...candidate, revision };
    this.lastRevision.set(next.appSessionId, revision);
    this.digestsById.set(next.appSessionId, committed);
    this.fire('digest', committed);
  }

  private sourcesOf(appSessionId: AppSessionId): DigestSources {
    let sources = this.digestSources.get(appSessionId);
    if (sources === undefined) this.digestSources.set(appSessionId, (sources = {}));
    return sources;
  }

  // Liveness (digest.ts `foldEvents`): the process table's truth. Unlike the quit guard's set it includes `exiting`: C3's
  // stop ladder sets it before the process dies, and the final turn end and the exit are journalled after it.
  private live(appSessionId: AppSessionId): boolean {
    const status = this.statuses.get(appSessionId);
    return (status !== undefined && FOLD_LIVE.has(status.process)) || this.replays.has(appSessionId);
  }

  private current(appSessionId: AppSessionId): SessionDigest {
    return this.digestsById.get(appSessionId) ?? emptyDigest(appSessionId);
  }

  // A resumed process whose restored part the ledger cannot place alone (digest.ts, `restoring`): its transcript is read
  // once, and the figure lands as a correction of the session's cost, only while the ledger still waits on that process.
  private settleRestored(appSessionId: AppSessionId, ledger: CostLedger): void {
    const restoring = ledger.restoring;
    const record = this.records.get(appSessionId);
    if (restoring === null || this.restoredCost === undefined || record === undefined || this.restoreReads.has(restoring)) return;
    this.restoreReads.add(restoring);
    void this.restoredCost(record)
      .catch((error: unknown) => {
        console.warn(`[sessions] ${appSessionId}: the transcript's cost-state could not be read: ${error instanceof Error ? error.message : String(error)}`);
        return null;
      })
      .then((restoredUsd) => {
        if (this.ledgers.get(appSessionId) !== ledger || ledger.restoring !== restoring) return;
        Object.assign(ledger, restoreCost(ledger, restoredUsd));
        const current = this.digestsById.get(appSessionId);
        if (current?.cost) this.commit({ ...current, cost: { ...current.cost, totalUsd: costOf(ledger) } });
      });
  }

  // C12 start: the released mark once per release. `clearRelease` remembers the launch whose mark goes; `onceReleased`
  // leaves the digest as it was (its phase, no mark) when a status or event of that launch would mark it again.
  private launchOf(appSessionId: AppSessionId): string | null {
    return this.statuses.get(appSessionId)?.launchId ?? null;
  }

  private clearRelease(appSessionId: AppSessionId): void {
    this.clearedRelease.set(appSessionId, this.launchOf(appSessionId));
  }

  private onceReleased(prev: SessionDigest, next: SessionDigest): SessionDigest {
    const cleared = this.clearedRelease.get(next.appSessionId);
    if (next.released === undefined || prev.released !== undefined || cleared === undefined || cleared !== this.launchOf(next.appSessionId)) return next;
    return { ...withoutReleased(next), phase: prev.phase, activity: prev.activity };
  }
  // C12 end

  private readonly writer: ReadModelWriter = {
    observeRecord: (r) => {
      this.records.set(r.appId, r);
      this.fire('record', r.appId, r);
      // C12 start: an archive is not a cause C4 re-seeds the digest on, so an archived released session reads exited here
      // (an unarchived one then starts fresh)
      const digest = this.digestsById.get(r.appId);
      if (r.archived && digest?.released !== undefined) {
        this.clearRelease(r.appId);
        this.commit({ ...withoutReleased(digest), phase: 'exited', activity: null });
      }
      // C12 end
      this.recommit(r.appId); // P2-A: an archive or a holder change moves availability
    },
    observeRemoved: (appSessionId) => {
      this.records.delete(appSessionId);
      this.digestsById.delete(appSessionId);
      this.seen.delete(appSessionId);
      this.ledgers.delete(appSessionId);
      this.messageCalls.delete(appSessionId); // P4-R7
      this.replays.delete(appSessionId);
      this.costAtSeen.delete(appSessionId);
      this.digestSources.delete(appSessionId);
      this.statuses.delete(appSessionId);
      this.attentionById.delete(appSessionId);
      this.appEventsById.delete(appSessionId); // debt wave 5
      this.visible.delete(appSessionId);
      this.clearedRelease.delete(appSessionId); // C12
      this.acquisitions.delete(appSessionId); // P2-A
      this.fire('record', appSessionId, null);
    },
    observeProject: (p) => {
      this.projects.set(p.id, p);
    },
    observeProjectRemoved: (id) => {
      this.projects.delete(id);
    },
    setDigest: (d, of) => {
      // A null cost, context or last line means the writer does not know it (C4's seed for a session with no live
      // process knows neither cost nor context), so the folded value stands. A given cost becomes the live process's
      // running total, unless it is below what the session's processes already cost (a seed after an exit).
      const prev = this.digestsById.get(d.appSessionId);
      const ledger = this.ledgers.get(d.appSessionId);
      const keepCost = d.cost === null || (ledger !== undefined && d.cost.totalUsd < costOf(ledger));
      if (!keepCost && d.cost) {
        // A given `sinceSeenUsd` fixes the cost at which the session was last seen, so later samples stay consistent.
        this.costAtSeen.set(d.appSessionId, d.cost.totalUsd - d.cost.sinceSeenUsd);
        this.ledgers.delete(d.appSessionId);
      }
      // C12: C4's holder-change seed after a release (phase `exited`) keeps the released mark and its idle phase; any
      // other phase (a terminal or background job holding it: `foreign`) drops the mark and takes the incoming phase.
      const keepReleased = prev?.released !== undefined && d.released === undefined && d.phase === 'exited';
      if (prev?.released !== undefined && d.released === undefined && !keepReleased) this.clearRelease(d.appSessionId); // C12
      // RW10 G3: whose what is given is; what stands keeps whose it was
      const sources = this.sourcesOf(d.appSessionId);
      if (d.lastAssistantLine !== null) sources.line = of?.line;
      if (d.activity !== null) sources.activity = of?.activity;
      if (d.context !== null) sources.context = of?.context;
      this.commit({
        ...d,
        cost: keepCost ? (prev?.cost ?? null) : d.cost,
        context: d.context ?? prev?.context ?? null,
        lastAssistantLine: d.lastAssistantLine ?? prev?.lastAssistantLine ?? null,
        ...(keepReleased && { phase: prev.phase, released: prev.released }), // C12
        revision: 0,
      });
    },
    // A status or batch for a session with no observed record is dropped (C10's trust bootstrap launches under the
    // session's id before the record exists): the model describes only sessions a source has listed.
    fold: (appSessionId, events, options) => {
      if (!this.records.has(appSessionId)) return;
      let seen = this.seen.get(appSessionId);
      if (!seen) this.seen.set(appSessionId, (seen = new Set()));
      let ledger = this.ledgers.get(appSessionId);
      if (!ledger) this.ledgers.set(appSessionId, (ledger = costLedger(this.current(appSessionId))));
      let messages = this.messageCalls.get(appSessionId); // P4-R7
      if (!messages) this.messageCalls.set(appSessionId, (messages = new Map()));
      const current = this.current(appSessionId);
      const live = this.live(appSessionId) || options?.asLive === true; // P5 O3-D M2
      this.commit(this.onceReleased(current, foldEvents(current, seen, events, ledger, live, messages, this.sourcesOf(appSessionId)))); // C12: onceReleased
      this.settleRestored(appSessionId, ledger);
    },
    applyEngineStatus: (s) => {
      if (!this.records.has(s.appSessionId)) return;
      this.statuses.set(s.appSessionId, s);
      this.fire('engine', s.appSessionId, s);
      const current = this.current(s.appSessionId);
      this.commit(this.onceReleased(current, applyStatusToDigest(current, s))); // C12: onceReleased
    },
    observeReplay: (appSessionId) => {
      if (this.records.has(appSessionId)) this.replays.add(appSessionId);
    },
    forgetEngineStatus: (appSessionId) => {
      if (!this.statuses.delete(appSessionId)) return;
      this.fire('engine', appSessionId, null);
      this.recommit(appSessionId); // P2-A: no process is resumable
    },
    observeAttention: (appSessionId, items) => {
      this.attentionById.set(appSessionId, items);
      this.fire('attention', appSessionId, items);
    },
    // Debt wave 5. A session with no observed record is dropped, as `fold` drops its batches.
    observeAppEvents: (appSessionId, events) => {
      if (!this.records.has(appSessionId)) return;
      const kept = this.appEventsById.get(appSessionId) ?? [];
      const added = events.filter((event) => !kept.some((k) => k.id === event.id));
      if (added.length > 0) this.appEventsById.set(appSessionId, [...kept, ...added].slice(-APP_EVENTS_KEPT));
    },
  };
}
