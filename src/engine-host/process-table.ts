// The process table (charter §4.4; C3 execution document, Interfaces "Process table and status", M4), keyed by
// `appSessionId`. A row is a reservation: taken when a launch is accepted and released only when the OS reports the
// exit (the session reads `exited`), never at an error, so a retry after a failed handshake cannot start a second
// writer on one engine session while the first is still dying. The table forwards every session's status to its
// listeners, samples memory for all live processes every 10 s (one `ps` of every process's pid, parent and RSS, and one
// of the live engines' trees alone when they have processes under them; perf-under-load M10, which also publishes a
// sample only once it is news, Design §5 of docs/doperpowers/specs/2026-12-02-perf-under-load-design.md), and ends them
// all on shutdown. What would keep a process alive is each status's `keepAlive` (C12: the budget's hard reasons,
// budget.ts). An exited row stays (its status and events still answer) until the id is relaunched, which replaces it, or
// archived, which releases it.
//
// C12: the table holds the memory budget (charter §4.4 as amended). After each sample and at a policy change it asks
// the policy (budget.ts `evaluate`) and, when the sum of the live trees is over the budget, releases the least recently
// used idle, quiet session with nothing to lose: `stop('budget')` in the same synchronous step as the read of the
// statuses, so no event can land between the verdict and the stop; one at a time, the next only after that exit.
// Evaluation has no timer of its own (§4.4: never a fixed timer). The ids it released are kept until each id's next
// launch, whose reconnect rows then read `process_exit`. Exited rows beyond EXITED_ROWS_MAX leave the table, the oldest
// exit first, at each exit; the host then answers such a session from disk, as it does for any it never launched. A
// released row is exempt, so a released id never outlives its row and an archive (which main finds by the row) clears it.
//
// W7: the budget can be off (settings' `engine.memoryBudget.enabled`, in the policy). Off, sampling and evaluation go on,
// so the state keeps the totals Session info shows, but nothing is over, so nothing is released for memory and no banner
// flag rises. The idle release (E10, M14 below) does not read this switch (charter §4.4 as amended 2026-12-02). On again, a
// policy change evaluates at once.
// The exited-row cap is hygiene and holds either way.
//
// E10: the supervisor's idle-row release (E10 execution document, §Design 1 "Idle exit, and idle rows"; charter §4.4 as
// amended by A-29), re-keyed by P5 O2 M2 from "no client connected" to "no interest" (idle-release.ts, which holds the
// rule): a ready row nobody holds interest in, kept by nobody and holding no hard reason, is stopped with reason `idle`
// once its clock reaches the idle time Supervision sets (the machine role's): a release like the budget's (kept in the
// released set, resumed from disk at its next use), whether or not the budget is on, since its reason is that nobody
// is using the process, not memory.
//
// E10: the orphan ledger (§Design 1 "The orphan ledger and sweep"). Once the supervisor records (`recordLive`, after
// its predecessor's orphans are swept), every change of the live rows that have a process (a launch's pid known, an
// exit) is handed to the writer as `{appSessionId, pid, procStart, launchId}`, so a successor of a supervisor that died
// can stop the engines it left. Each process's start time is read once (`ps`), at its first entry.
//
// Ticket 851, M2 (docs/doperpowers/plans/2026-11-24-prestart-engine.md, R4-3): a prestart's row is hidden until its adopt
// reveals it. The table keeps two views: `get` and `list` (every per-row emitter, listing and count a client sees) leave
// a hidden row out, so a command naming its id answers as for an id with no row; `getAny` and `all` keep it, for the
// internal readers (the memory sample, the orphan ledger, the filesystem monitor's own pids). A hidden row is never
// released or frozen: the idle release, the budget (which takes a hidden row before any other) and the handover tell
// `onHiddenDue`, as does its own exit, and the prestart's owner ends it (`detachHidden`): the row leaves the table at
// once, its process kept among the ending until its exit, and nothing of it stays (no released id, no exited row).
//
// O16 M5 (docs/doperpowers/plans/2026-10-31-p5-o16-holder.md, M5 and Interfaces §F): both releases, the idle clock's and
// the budget's, end a process through its row's reap (holder/reap.ts), one per row from the reservation, over the row's
// channel on the engine host's gate (holder/gate.ts; none in a harness: every observer absent). The reap signals only once
// the row is verified empty, reading the process tree under the engine afresh (holder/descendants.ts) in the step that
// signals; a budget reap that ends without a signal clears `releasing`, so the next evaluation may pick another. The
// memory sample's `ps` reads that tree too, each live row's count of work under its engine kept in its status
// (`work.descendants`), and a child of the engine the row cannot yet name asks its `mcp_status` once.
import { countSpawn, probing } from '@shared/perf/load-probe'; // perf-under-load M0
import { totalmem } from 'node:os';
import type { AppSessionId } from '@shared/graph/ids';
import type { EngineSessionStatus } from '@shared/engine/status';
import type { BudgetState } from '@shared/ipc/schema/engine';
import type { ClientRef } from '@shared/ipc/client'; // P5 O2 M2
import { defaultBudgetKiB, evaluate, EXITED_ROWS_MAX, onlyWaits, type BudgetPolicy, type BudgetVerdict } from './budget';
import type { ReleaseCause, ReleaseTarget, ReleaseVerdict } from './release-gate'; // MAWS #974
import type { AdoptedEngine, AdoptedHome } from './adopted-home'; // MAWS #1131
import { IdleRelease, type IdleReleasePolicy, type InterestAttention } from './idle-release'; // P5 O2 M2; M14: InterestAttention
import type { LiveRow } from './live-ledger'; // E10
import type { EngineSession } from './session';
import { memoryMoved } from './session-status'; // perf-under-load M10
import { isAlive as pidAlive, procStartOf as psProcStart } from './supervisor-files'; // E10; P5 O16 panel fix wave 1 follow-up: isAlive
import { Infrastructure, parseTree, PS_SAMPLE_ARGS, readDetail, readTreeSync, runPs, type Registered } from './holder/descendants'; // O16 M5; perf-under-load M10: the census and the detail read
import type { Gate, GateChannel } from './holder/gate'; // O16 M5
import { Reap, type ReapReason } from './holder/reap'; // O16 M5
import { processState, stopUnresolved, type HeldStopOutcome, type ProcStartKey } from './holder/stop-held'; // P5 O16 panel fix wave 1; follow-up: ProcStartKey (pid and procStart); re-verification: processState

export const MEMORY_SAMPLE_MS = 10_000;

export type ReserveOutcome = { status: 'launching'; session: EngineSession } | { status: 'refused'; reason: 'already_live'; message: string };
// `ps -axo pid=,ppid=,rss=` output (the probe's processTree): own and whole-tree RSS in KiB under a root pid.
// perf-under-load M10: the census, read once for both: `pids`, the root's tree (the root and all its descendants; null
// for a root the output does not list), which the detail read asks for.
export function parsePsTree(output: string): { sample(pid: number): { rssKiB: number; treeRssKiB: number } | null; pids(pid: number): number[] | null } {
  const rss = new Map<number, number>();
  const children = new Map<number, number[]>();
  for (const line of output.split('\n')) {
    const [pid, ppid, kib] = line.trim().split(/\s+/).map(Number);
    if (!Number.isInteger(pid) || !Number.isInteger(ppid) || !Number.isInteger(kib)) continue;
    rss.set(pid!, kib!);
    children.set(ppid!, [...(children.get(ppid!) ?? []), pid!]);
  }
  const pids = (root: number): number[] | null => {
    if (!rss.has(root)) return null;
    const seen = new Set<number>();
    const stack = [root];
    while (stack.length > 0) {
      const pid = stack.pop()!;
      if (seen.has(pid)) continue;
      seen.add(pid);
      stack.push(...(children.get(pid) ?? []));
    }
    return [...seen];
  };
  return {
    sample(root) {
      const own = rss.get(root);
      const tree = pids(root);
      if (own === undefined || tree === null) return null;
      return { rssKiB: own, treeRssKiB: tree.reduce((sum, pid) => sum + (rss.get(pid) ?? 0), 0) };
    },
    pids,
  };
}

// C12: the budget state's identity for its event, without `sampledAt` (a sample that moved nothing else is not news)
const signatureOf = (state: BudgetState): string => JSON.stringify({ ...state, sampledAt: null });

// perf-under-load M10: the sample's census, every process's pid, parent and RSS (parsePsTree reads it); the state, start
// time and command line the descendant veto reads come from the detail read of the live engines' trees alone
// (holder/descendants.ts `readDetail`)
const census = (): Promise<string> => runPs(PS_SAMPLE_ARGS, 'all');
// perf-under-load M0: the table's synchronous reads of ps (the reap's tree, a process's start time), counted as spawns
const countedPs = <T>(read: () => T): T => {
  if (!probing()) return read();
  const started = performance.now();
  try {
    return read();
  } finally {
    countSpawn('ps', performance.now() - started);
  }
};

// O16 M5: a row's reap, its gate channel and its registered infrastructure (D69: and what its last `mcp_status` ask was about)
interface RowReap { reap: Reap; channel: GateChannel; infrastructure: Infrastructure; asked: string | null; pending: boolean; asking: boolean }
// D69: the children a row's read left unnamed, as the key of what its `mcp_status` ask was about
const keyOfUnnamed = (infrastructure: Infrastructure): string => infrastructure.unnamed.map((p) => `${p.pid}@${p.start}`).join(',');
// O16 M5: a row with no gate (a harness, the table before the engine host's gate is made) has no observer, ever.
const NO_OBSERVER: GateChannel = { observer: 'absent', childPid: null, arm: () => null, acknowledged: () => false, disarm() {}, listen() {}, close() {} };

// P5 O16 M3b (D9): the launch refusal while the engine host hands its sessions over
export const HANDING_OVER = 'the engine host is handing over; try again in a moment';

// P5 O16 panel fix wave 1 follow-up (the architect's ruling): a session host the start left running with its engine and
// no row: its adoption failed (D59(6)), or a newer host of its session was adopted (D59(10)). Its host, by pid and start
// time, its engine as the roster names it now (null: none known), and how to stop it (holder/stop-held.ts).
export interface UnattachedHost {
  holderId: string;
  host: ProcStartKey;
  child(): ProcStartKey | null;
  stop(): Promise<HeldStopOutcome>;
}

// Ticket 851, M2: why a hidden row is due to end
export type HiddenDue = 'idle' | 'budget' | 'handover' | 'exited';

export class ProcessTable {
  private readonly rows = new Map<AppSessionId, EngineSession>();
  private readonly listeners = new Set<(status: EngineSessionStatus) => void>();
  private readonly ps: () => Promise<string>; // perf-under-load M10: the census (pid, ppid, rss of every process)
  private readonly psDetail: ((pids: readonly number[]) => Promise<string>) | null; // perf-under-load M10: the trees' six columns (null: the census serves)
  private readonly sampleMs: number;
  private sampler: ReturnType<typeof setInterval> | null = null;
  private sampling = false;
  private shuttingDown = false;
  private handingOver = false; // P5 O16 M3b: the handover froze the hosted rows; admission is closed for good
  // C12 start: the budget's policy (on at 25% of physical memory until main's first engine.policy.set) and its state
  private policy: BudgetPolicy;
  private stateful: ReadonlySet<string> = new Set();
  private readonly sampledSeqs = new WeakMap<EngineSession, number>(); // each process's lastEventSeq at the previous sample
  private readonly sampledQuiet = new WeakSet<EngineSession>(); // the processes the latest sample found quiet
  private previousOverWithoutCandidate = false; // the previous sample's `over && candidates === 0`
  private releasing: EngineSession | null = null; // a release whose ladder has not ended
  private readonly released = new Set<AppSessionId>(); // ids whose last exit was a release, until their next launch or archive; each keeps its row
  private lastRelease: BudgetState['lastRelease'] = null;
  private sampledAt: string | null = null;
  private budget: BudgetState;
  private budgetSignature = '';
  private readonly budgetListeners = new Set<(state: BudgetState) => void>();
  private readonly exitedRowsMax: number;
  private readonly dropListeners = new Set<(appSessionId: AppSessionId) => void>();
  private readonly exitsSeen = new WeakSet<EngineSession>();
  private readonly settlingExits = new Set<EngineSession['exited']>();
  // C12 end
  // E10 start: the idle-row release (P5 O2 M2: its rule in idle-release.ts) and the row set's listeners
  private readonly idle: IdleRelease;
  private readonly rowsListeners = new Set<() => void>();
  private readonly deliveryListeners = new Set<() => void>(); // P5 O16 M3c fix wave 2
  private readonly holdListeners = new Set<() => void>(); // P5 Decision Log 124
  private launches = 0; // P5 Decision Log 124: launches from their entry until they have reserved their row or refused
  private readonly adopting = new Set<AppSessionId>(); // P5 O16 M3: rows held for an adoption under way
  private readonly adoptionReads = new Map<AppSessionId, Set<() => void>>(); // P5 O16 M4: the reads waiting on each hold
  private readonly adoptionsFailed = new Set<AppSessionId>(); // P5 O16 M4: held still, their adoption given up
  private stopHeld: ((appSessionId: AppSessionId) => Promise<HeldStopOutcome>) | null = null; // P5 O16 panel fix wave 1
  private readonly heldStops = new Map<AppSessionId, { outcome: Promise<HeldStopOutcome>; ended: boolean }>(); // and each one asked
  // P5 O16 panel fix wave 1 follow-up: the unattached session hosts by session, each with its stop once asked
  private readonly unattached = new Map<AppSessionId, { host: UnattachedHost; stopping: Promise<HeldStopOutcome> | null }[]>();
  private readonly isAlive: (pid: number) => boolean;
  private readonly procStartOf: (pid: number) => string | null;
  private liveLedger: ((rows: LiveRow[]) => void) | null = null; // the orphan ledger's writer, once recording
  private readonly ledgerKeys = new WeakMap<EngineSession, string>(); // each row's part of the ledger: exited, pid
  private readonly procStarts = new WeakMap<EngineSession, string>();
  private ledgerWritten: string | null = null; // the rows last written, so an unchanged set is not rewritten
  // E10 end
  // O16 M5 start: each row's reap and gate channel, the gate, the synchronous tree read, a budget release's numbers
  // D69: each row's infrastructure keeps the unbound children it last asked `mcp_status` about (`asked`), whether that
  // answer named a server still pending, and whether an ask is under way
  private readonly reaps = new WeakMap<EngineSession, RowReap>();
  private readonly gate: Gate | null;
  // MAWS #974 (release-gate.ts): sminos asked before a release stops a row (`releaseAsk`), each row's ask in flight
  // (`asking`), and the end of a mark an archive met in flight (`releaseEnd`)
  private readonly releaseAsk: ((target: ReleaseTarget, cause: ReleaseCause) => Promise<ReleaseVerdict>) | null;
  private readonly releaseEnd: ((target: ReleaseTarget) => void) | null;
  private readonly asking = new WeakMap<EngineSession, { target: ReleaseTarget; verdict: Promise<ReleaseVerdict> }>();
  // MAWS #1131 (adopted-home.ts): the proof of the sminos home of an adopted row whose launch names none, its engine's
  // bridge record in the home MAWS uses, and each such row's proof, made once for each engine session it runs (a new one
  // has a bridge record of its own)
  private readonly adoptedHome: ((engine: AdoptedEngine) => Promise<AdoptedHome>) | null;
  private readonly homeProofs = new WeakMap<EngineSession, { engineSessionId: string | null; proof: Promise<AdoptedHome>; settled: AdoptedHome | null }>();
  private readonly psSync: () => string;
  private lastPs = '';
  private reads = 0; // each tree read numbered at its start, so a late one cannot undo a newer one's bindings (D52)
  private readonly budgetReleases = new WeakMap<EngineSession, { limitKiB: number; totalKiB: number }>();
  // O16 M5 end
  // Ticket 851, M2: the hidden rows' ids, the processes of hidden rows ended and not yet exited, and who is told when one
  // is due to end (its owner, the prestarts)
  private readonly hiddenIds = new Set<AppSessionId>();
  private readonly endingHidden = new Set<EngineSession>();
  private readonly hiddenDueListeners = new Set<(session: EngineSession, why: HiddenDue) => void>();

  // O16 M5: `gate`, the engine host's (absent: no observer, ever); `psSync`, the reap's step's tree read (by default `ps`
  // itself, or, when a test injects the sampler's `ps`, that sampler's last output: the test's process world)
  constructor(opts: { ps?: () => Promise<string>; psDetail?: (pids: readonly number[]) => Promise<string> /* perf-under-load M10 */; sampleMs?: number; log?: (message: string) => void; totalMemBytes?: number; exitedRowsMax?: number /* C12 */; procStartOf?: (pid: number) => string | null /* E10 */; gate?: Gate; psSync?: () => string /* O16 M5 */; isAlive?: (pid: number) => boolean /* P5 O16 panel fix wave 1 follow-up */; attentionGraceMs?: number /* perf-under-load M14: a test's grace */; releaseAsk?: (target: ReleaseTarget, cause: ReleaseCause) => Promise<ReleaseVerdict> /* MAWS #974 */; releaseEnd?: (target: ReleaseTarget) => void /* MAWS #974 */; adoptedHome?: (engine: AdoptedEngine) => Promise<AdoptedHome> /* MAWS #1131 */ } = {}) {
    this.ps = opts.ps ?? census;
    // perf-under-load M10: a test's injected `ps` is its whole process world, census and detail alike
    this.psDetail = opts.psDetail ?? (opts.ps ? null : readDetail);
    this.gate = opts.gate ?? null; // O16 M5
    this.releaseAsk = opts.releaseAsk ?? null; // MAWS #974
    this.releaseEnd = opts.releaseEnd ?? null; // MAWS #974
    this.adoptedHome = opts.adoptedHome ?? null; // MAWS #1131
    this.psSync = opts.psSync ?? (opts.ps ? () => this.lastPs : () => countedPs(readTreeSync)); // O16 M5; perf-under-load M0: counted
    this.procStartOf = opts.procStartOf ?? ((pid) => countedPs(() => psProcStart(pid))); // E10; perf-under-load M0: counted
    this.isAlive = opts.isAlive ?? pidAlive; // P5 O16 panel fix wave 1 follow-up
    this.sampleMs = opts.sampleMs ?? MEMORY_SAMPLE_MS;
    this.log = opts.log ?? ((message) => console.warn(`[engine-host process table] ${message}`));
    // C12 start
    this.policy = { enabled: true /* W7 */, limitKiB: defaultBudgetKiB(opts.totalMemBytes ?? totalmem()), statefulMcpServers: [] };
    this.budget = { enabled: this.policy.enabled /* W7 */, limitKiB: this.policy.limitKiB, totalKiB: 0, sampledAt: null, over: false, overWithoutCandidate: false, candidates: 0, settling: 0, releasing: null, blocked: [], lastRelease: null };
    this.budgetSignature = signatureOf(this.budget);
    this.exitedRowsMax = opts.exitedRowsMax ?? EXITED_ROWS_MAX;
    // C12 end
    this.idle = new IdleRelease({
      current: (session) => this.currentStatus(session), stateful: () => this.stateful, log: (line) => this.log(line), interestChanged: () => this.holdChanged(),
      ...(opts.attentionGraceMs !== undefined && { graceMs: opts.attentionGraceMs }), // perf-under-load M14
      release: (session) => (this.isHiddenRow(session) ? (this.hiddenDue(session, 'idle'), false) : this.idleDue(session)) /* O16 M5; ticket 851: a hidden row is ended, not released; MAWS #974: sminos asked first */,
      browserIdleDue: (appSessionId) => {
        if (this.hiddenIds.has(appSessionId)) return; // M2's review, finding 10: never a hidden id
        for (const listener of this.browserIdleListeners) this.safely('browser idle', () => listener(appSessionId));
      }, // P5 O17 M7
      browserCheck: () => this.browserCheck(), // P5 O17 M7 landing fix wave
      prestart: (appSessionId) => this.hiddenIds.has(appSessionId), // perf-under-load M14 (the panel's F1): by the id on the clock
    }); // P5 O2 M2
  }

  // P5 O17 M7 start (docs/doperpowers/plans/2026-11-01-p5-o17-browser.md, Interfaces §E; D20): the table's bridge to
  // browser work (browser-work.ts). Outward, a due row held by its headless tab alone, told once per wait by the idle
  // release (which becomes `host.browserIdle`), and each row at its reservation; inward, a fresh `mawsd` link applied its
  // first snapshot, so every row still waiting asks again. The landing fix wave: the table's own evaluations (the idle
  // release's due handling of a row held by its tab alone, the budget's) first let browser work settle what a dead
  // producer held (`onBrowserCheck`), and browser work reads whether a row still waits before a notice it kept is sent.
  private readonly browserIdleListeners = new Set<(appSessionId: AppSessionId) => void>();
  private readonly reservedListeners = new Set<(session: EngineSession) => void>();
  private readonly browserCheckListeners = new Set<() => void>();

  // Each row at its reservation (a launch's or an adoption's), before its start, so its first status carries what the
  // listener set on it: browser work gives it the link's verdict, keeping nothing per row
  onReserved(listener: (session: EngineSession) => void): () => void {
    this.reservedListeners.add(listener);
    return () => this.reservedListeners.delete(listener);
  }

  onBrowserIdleDue(listener: (appSessionId: AppSessionId) => void): () => void {
    this.browserIdleListeners.add(listener);
    return () => this.browserIdleListeners.delete(listener);
  }

  browserSnapshotApplied(): void {
    this.idle.browserSnapshotApplied();
  }

  onBrowserCheck(listener: () => void): () => void {
    this.browserCheckListeners.add(listener);
    return () => this.browserCheckListeners.delete(listener);
  }

  browserIdleWaiting(appSessionId: AppSessionId): boolean {
    return this.idle.browserWaiting(appSessionId);
  }

  private browserCheck(): void {
    for (const listener of this.browserCheckListeners) this.safely('browser check', listener);
  }

  private safely(what: string, run: () => void): void {
    try {
      run();
    } catch (error) {
      this.log(`${what} listener failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  // P5 O17 M7 end

  private readonly log: (message: string) => void;

  // Creates and starts a session unless the id holds one that has not exited. `create` runs only when accepted.
  // P5 O16 M3: an id held for an adoption is live: only the adoption itself (`adoption`) reserves it.
  // Ticket 851, M2: `hidden`, a prestart's row (see the header).
  reserve(appSessionId: AppSessionId, create: () => EngineSession, opts: { adoption?: boolean; hidden?: boolean } = {}): ReserveOutcome {
    if (this.handingOver) throw new Error(HANDING_OVER); // P5 O16 M3b (D9): the existing `internal` refusal, its own words
    if (this.shuttingDown) throw new Error('engine host is shutting down');
    if (this.adopting.has(appSessionId) && opts.adoption !== true) return { status: 'refused', reason: 'already_live', message: 'process is being adopted' };
    const existing = this.rows.get(appSessionId);
    if (existing) {
      const state = existing.status().process;
      if (state !== 'exited') return { status: 'refused', reason: 'already_live', message: `process is ${state}` };
    }
    // P5 O16 panel fix wave 1 follow-up: a launch stops the session's unattached host first (the launcher's
    // stopUnattached); one still standing here would be a second engine on the session
    if (opts.adoption !== true && this.unattachedHosts(appSessionId).length > 0) return { status: 'refused', reason: 'already_live', message: 'process is unattached: its session host still runs it' };
    const session = create();
    this.rows.set(appSessionId, session);
    if (opts.hidden === true) this.hiddenIds.add(appSessionId); // ticket 851, M2
    this.adopting.delete(appSessionId); // P5 O16 M3: the hold becomes the row
    this.wakeAdoptionReads(appSessionId); // P5 O16 M4: its reads read the row
    this.attachReap(session); // O16 M5
    // P5 O17 M7: before its start; M2's review (finding 10): a hidden row is told at its reveal, so it never holds a browser
    if (opts.hidden !== true) for (const listener of this.reservedListeners) this.safely('reserved', () => listener(session));
    session.on('status', (status) => {
      // The exit row frees the id before its queue and state writes land. Keep their completion even if the row goes.
      if (status.process === 'exited' && !this.settlingExits.has(session.exited)) {
        this.settlingExits.add(session.exited);
        void session.exited.then(() => this.settlingExits.delete(session.exited));
      }
      if (status.process === 'exited' && this.endingHidden.delete(session)) this.writeLiveLedger(); // ticket 851, M2
      if (status.process === 'exited' && this.isHiddenRow(session)) this.hiddenDue(session, 'exited'); // ticket 851, M2: its owner ends it
      else if (status.process === 'exited') this.exitedRow(session, status); // C12
      if (status.process === 'exited') this.detachReap(session); // O16 M5
      this.idle.track(session, this.rows.get(status.appSessionId) === session ? status : null); // E10; P5 O2 M2
      this.trackLive(session, status); // E10
      for (const listener of this.listeners) listener(status);
    });
    session.on('delivery', () => this.tell(this.deliveryListeners, 'delivery')); // P5 O16 M3c fix wave 2
    this.rowsChanged(); // E10
    void session.start();
    return { status: 'launching', session };
  }

  // Drops an exited row (an archive: whole-branch review), so the host keeps nothing of a session no one will relaunch;
  // a row whose process has not exited stays, since it is still the reservation. True when a row was dropped.
  // C12: a dropped row takes its released id with it (an archived or forgotten session's next launch is a fresh one).
  release(appSessionId: AppSessionId): boolean {
    const row = this.get(appSessionId); // ticket 851: a hidden row is its owner's to end
    if (!row || row.status().process !== 'exited') return false;
    this.released.delete(appSessionId); // C12
    this.rows.delete(appSessionId);
    this.rowsChanged(); // E10
    return true;
  }

  // Ticket 851, M2 start -------------------------------------------------------------------------------------------
  isHidden(appSessionId: AppSessionId): boolean {
    return this.hiddenIds.has(appSessionId);
  }

  private isHiddenRow(session: EngineSession): boolean {
    const id = session.status().appSessionId;
    return this.hiddenIds.has(id) && this.rows.get(id) === session;
  }

  // The hidden row is revealed: every view has it from now on.
  reveal(appSessionId: AppSessionId): void {
    if (!this.hiddenIds.delete(appSessionId)) return;
    const session = this.rows.get(appSessionId);
    if (session) for (const listener of this.reservedListeners) this.safely('reserved', () => listener(session)); // M2's review, finding 10
    this.rowsChanged();
  }

  // The hidden row leaves the table now (its id free for a launch); its process, unless exited already, is kept among
  // the ending (the orphan ledger, the own-pid set, a stop-all) until its exit. Its owner stops it. Null when the id
  // holds no hidden row.
  detachHidden(appSessionId: AppSessionId): EngineSession | null {
    const session = this.rows.get(appSessionId);
    if (!session || !this.hiddenIds.delete(appSessionId)) return null;
    this.rows.delete(appSessionId);
    if (session.lifecycle !== 'exited') this.endingHidden.add(session);
    this.idle.track(session, null);
    if (this.releasing === session) this.releasing = null;
    this.rowsChanged();
    this.writeLiveLedger();
    return session;
  }

  onHiddenDue(listener: (session: EngineSession, why: HiddenDue) => void): () => void {
    this.hiddenDueListeners.add(listener);
    return () => this.hiddenDueListeners.delete(listener);
  }

  private hiddenDue(session: EngineSession, why: HiddenDue): void {
    for (const listener of this.hiddenDueListeners) this.safely(`hidden row due (${why})`, () => listener(session, why));
  }
  // Ticket 851, M2 end ---------------------------------------------------------------------------------------------

  // E10 start ---------------------------------------------------------------------------------------------------------
  // Told whenever a row enters or leaves the table (a launch, an archive's or a forget's release, the exited-row cap),
  // which no status announces: the supervisor's row count and its clocks follow it.
  onRowsChanged(listener: () => void): () => void {
    this.rowsListeners.add(listener);
    return () => this.rowsListeners.delete(listener);
  }

  private rowsChanged(): void {
    this.tell(this.rowsListeners, 'rows');
  }

  // P5 O16 M3c fix wave 2 (D63): told whenever a row's calls in flight through delivery (or the first one's tool)
  // change, which its status does not carry: the supervisor's status reports them, so an update waits for quiet
  onDeliveryChanged(listener: () => void): () => void {
    this.deliveryListeners.add(listener);
    return () => this.deliveryListeners.delete(listener);
  }

  private tell(listeners: ReadonlySet<() => void>, what: string): void {
    for (const listener of listeners) {
      try {
        listener();
      } catch (error) {
        this.log(`${what} listener failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  // The orphan ledger: from now on every change of the live rows goes to `write` (the supervisor's live.json), starting
  // with the rows live now. A write that fails is logged and the next change writes the whole set again.
  recordLive(write: (rows: LiveRow[]) => void): void {
    this.liveLedger = write;
    this.ledgerWritten = null;
    this.writeLiveLedger();
  }

  private trackLive(session: EngineSession, status: EngineSessionStatus): void {
    const key = `${status.process === 'exited'}:${status.pid}`;
    if (this.ledgerKeys.get(session) === key) return;
    this.ledgerKeys.set(session, key);
    this.writeLiveLedger();
  }

  private writeLiveLedger(): void {
    if (this.liveLedger === null) return;
    const rows: LiveRow[] = [];
    for (const session of this.all()) { // ticket 851: hidden rows and the ending ones too
      const status = session.status();
      if (status.process === 'exited' || status.pid === null) continue;
      let procStart = this.procStarts.get(session);
      if (procStart === undefined) {
        procStart = this.procStartOf(status.pid) ?? ''; // '' is never swept: a start time that cannot be compared
        if (procStart === '') this.log(`the orphan ledger records ${status.appSessionId} (pid ${status.pid}) with no start time (ps could not read it): a successor's sweep will not stop it`);
        this.procStarts.set(session, procStart);
      }
      rows.push({ appSessionId: status.appSessionId, pid: status.pid, procStart, launchId: status.launchId, holderId: status.holder?.holderId ?? null /* P5 O16 M2 */ });
    }
    const signature = JSON.stringify(rows);
    if (signature === this.ledgerWritten) return;
    try {
      this.liveLedger(rows);
      this.ledgerWritten = signature;
    } catch (error) {
      this.log(`the orphan ledger could not be written: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // The idle release's policy, set by the supervisor on every change (idle-release.ts): `idleMs` null is never.
  setIdleRelease(policy: IdleReleasePolicy): void {
    this.idle.setPolicy(policy);
  }

  // P5 O2 M2: `host.interest`, a client connection's full set of the sessions it holds interest in; perf-under-load M12
  // and M14: with what it shows and attends, where it says (Interfaces §G)
  setInterest(holder: ClientRef, sessions: readonly AppSessionId[], attention?: InterestAttention): void {
    this.idle.setInterest(holder, sessions, attention);
  }

  // P5 Decision Log 124 (the supervisor's quiet): what holds the host beside its rows' status. Whether any client holds
  // interest in any session; whether a launch is preparing (the launcher's binary probe, relay check and environment
  // capture run before its row exists); and each change of either: a holder's set, its end included, and a launch's
  // entry and its end.
  interested(): boolean {
    return this.idle.interested();
  }

  // The union of every client's interest now: the fs service's follows live while their session is in it (the
  // long-transcript window's release, fs/service.ts FOLLOW_RELEASE_MS); `onHoldChanged` tells its changes.
  interest(): ReadonlySet<AppSessionId> {
    return this.idle.interestUnion();
  }

  // perf-under-load M12 (DL-52): every session some client shows now (a client naming none shows all it holds): the fs
  // service's quiet follows live while their session is in it. Its changes come with the interest's (`onHoldChanged`).
  shown(): ReadonlySet<AppSessionId> {
    return this.idle.shownUnion();
  }

  launching(): boolean {
    return this.launches > 0 || this.adopting.size > 0; // P5 O16 M3: an adoption under way holds the host as a launch does
  }

  // P5 O16 M3 (D10): the rows of the session hosts an engine host found live at its start, held from before its first
  // client is answered until each adoption reserves its row or fails (`adoptionEnded`): each counts as a live session,
  // and a launch of its id is refused.
  // P5 O16 panel fix wave 1 (scalpel-1#1): `stop`, how a stop-all ends a held session's engine (holder/stop-held.ts);
  // none (a harness) leaves it to its adoption.
  holdForAdoption(appSessionIds: readonly AppSessionId[], stop?: (appSessionId: AppSessionId) => Promise<HeldStopOutcome>): void {
    if (stop) this.stopHeld = stop;
    for (const id of appSessionIds) this.adopting.add(id);
    this.rowsChanged();
    this.holdChanged();
  }

  adoptionEnded(appSessionId: AppSessionId): void {
    this.adoptionsFailed.delete(appSessionId);
    this.wakeAdoptionReads(appSessionId);
    if (!this.adopting.delete(appSessionId)) return;
    this.rowsChanged();
    this.holdChanged();
  }

  isAdopting(appSessionId: AppSessionId): boolean {
    return this.adopting.has(appSessionId);
  }

  // P5 O16 M4 (the VM run's stream redelivery and the kept stream's stall): a successor serves before its adoptions
  // reserve their rows, and a read of a held session would answer `unknown session` for a launch that is live, which a
  // stream reader takes for a session not running (its cursor then lost, or its catch-up failed). A read of a session
  // held for adoption waits until the hold becomes its row (`reserve`, which comes after the adopter's spec, environment
  // and host attach, never after the re-initialize) or its adoption ends, at most `ms`. Null when there is nothing to
  // wait for: no hold (every session not being adopted answers as before), an adoption already given up
  // (`adoptionFailed`: the read answers `unknown session` at once), or admission closed (a handover's freeze or the exit
  // order: no reservation can come).
  adoptionSettled(appSessionId: AppSessionId, ms: number): Promise<void> | null {
    if (!this.adopting.has(appSessionId) || this.adoptionsFailed.has(appSessionId) || this.handingOver || this.shuttingDown) return null;
    return new Promise<void>((resolve) => {
      let waiters = this.adoptionReads.get(appSessionId);
      if (waiters === undefined) this.adoptionReads.set(appSessionId, (waiters = new Set()));
      const done = () => {
        clearTimeout(timer);
        waiters.delete(done);
        if (waiters.size === 0 && this.adoptionReads.get(appSessionId) === waiters) this.adoptionReads.delete(appSessionId);
        resolve();
      };
      const timer = setTimeout(done, ms);
      waiters.add(done);
    });
  }

  // P5 O16 M4: the adoption gave up before its row was reserved. Its hold stays until every adoption has ended (a launch
  // of the id is refused meanwhile, as before); its reads answer now, and from here on at once.
  adoptionFailed(appSessionId: AppSessionId): void {
    if (!this.adopting.has(appSessionId)) return;
    this.adoptionsFailed.add(appSessionId);
    this.wakeAdoptionReads(appSessionId);
  }

  private wakeAdoptionReads(appSessionId?: AppSessionId): void {
    const ids = appSessionId === undefined ? [...this.adoptionReads.keys()] : [appSessionId];
    for (const id of ids) for (const done of [...(this.adoptionReads.get(id) ?? [])]) done();
  }

  get adoptingCount(): number {
    return this.adopting.size;
  }

  // P5 O16 panel fix wave 1 follow-up (the architect's ruling) -------------------------------------------------------------
  // An unattached session host is no row and no hold: nothing reads it as live (the supervisor's idle exit, the park and
  // `liveSessions` run past it, so the next start reads the roster and retries its adoption, D59(6)). It is consulted
  // where it would otherwise outlive a deliberate act: a launch or reservation of its session (stopped first, so no second
  // engine runs the session), a forget (stopped, then forgotten) and a stop-all (stopped and counted). Its liveness is
  // read at each consult (its pid and start time, no watcher): one whose host and engine are verified gone is dropped.
  unattach(appSessionId: AppSessionId, host: UnattachedHost): void {
    const entries = this.unattached.get(appSessionId) ?? [];
    if (entries.some((entry) => entry.host.holderId === host.holderId)) return; // recorded once (wave 1 verification)
    this.unattached.set(appSessionId, [...entries, { host, stopping: null }]);
  }

  // The session's unattached hosts that still guard a process; the ones verified gone dropped.
  unattachedHosts(appSessionId: AppSessionId): UnattachedHost[] {
    return this.liveUnattached(appSessionId).map((entry) => entry.host);
  }

  // Wave 1 re-verification: a record is dropped only when every process it guards is verified gone (stop-held.ts
  // `processState`): its host, and its engine when one is known. A host gone past its grace with its engine alive and
  // its start unreadable (`unverified`) stays, so the guard holds and each consult asks its stop again.
  private liveUnattached(appSessionId: AppSessionId): { host: UnattachedHost; stopping: Promise<HeldStopOutcome> | null }[] {
    const known = { isAlive: this.isAlive, procStartOf: this.procStartOf };
    const guards = (entry: { host: UnattachedHost }) => [entry.host.host, entry.host.child()].some((p) => processState(p, known) !== 'gone');
    const entries = (this.unattached.get(appSessionId) ?? []).filter((entry) => entry.stopping !== null || guards(entry));
    if (entries.length > 0) this.unattached.set(appSessionId, entries);
    else this.unattached.delete(appSessionId);
    return entries;
  }

  // Stops the session's unattached hosts, each once (a stop under way is awaited), and drops each once stopped. Wave 1
  // verification: a stop not done (`incomplete`, `unverified`) keeps its record, so the reserve guard stays and the next
  // consult asks again.
  async stopUnattached(appSessionId: AppSessionId): Promise<{ holderId: string; outcome: HeldStopOutcome }[]> {
    return Promise.all(this.liveUnattached(appSessionId).map(async (entry) => {
      entry.stopping ??= entry.host.stop().catch((error: unknown): HeldStopOutcome => {
        this.log(`${appSessionId}: its unattached session host ${entry.host.holderId} was not stopped: ${error instanceof Error ? error.message : String(error)}`);
        return 'gone';
      }).then((outcome) => {
        if (stopUnresolved(outcome)) {
          entry.stopping = null; // asked again at the next consult
          return outcome;
        }
        const left = (this.unattached.get(appSessionId) ?? []).filter((other) => other !== entry);
        if (left.length > 0) this.unattached.set(appSessionId, left);
        else this.unattached.delete(appSessionId);
        return outcome;
      });
      return { holderId: entry.host.holderId, outcome: await entry.stopping };
    }));
  }

  async preparing<T>(launch: () => Promise<T>): Promise<T> {
    this.launches += 1;
    this.holdChanged();
    try {
      return await launch();
    } finally {
      this.launches -= 1;
      this.holdChanged();
    }
  }

  onHoldChanged(listener: () => void): () => void {
    this.holdListeners.add(listener);
    return () => this.holdListeners.delete(listener);
  }

  private holdChanged(): void {
    for (const listener of this.holdListeners) {
      try {
        listener();
      } catch (error) {
        this.log(`hold listener failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  // O16 M5 start --------------------------------------------------------------------------------------------------------
  private reapOf(session: EngineSession): Reap | undefined {
    return this.reaps.get(session)?.reap;
  }

  // The row's gate channel (keyed by its lineage, its pid a cross-check) and its reap, from the reservation to the exit.
  private attachReap(session: EngineSession): void {
    const channel = this.gate?.channel({ lineage: () => session.engineSessionIds(), pid: () => session.pid, seen: () => session.observerSeen(), seenBefore: session.observerSeenBefore /* P5 O16 M3 */ }) ?? NO_OBSERVER;
    const id = session.status().appSessionId;
    const reap = new Reap(id, {
      gate: channel,
      current: () => this.currentStatus(session),
      stateful: () => this.stateful,
      interest: () => this.idle.held(id),
      descendants: () => this.descendantsNow(session),
      reap: (reason: ReapReason, mayTerm) => {
        if (reason === 'idle') return session.reap('idle', { mayTerm }); // D70: the SIGTERM's gate
        const release = this.budgetReleases.get(session) ?? { limitKiB: this.policy.limitKiB, totalKiB: this.budget.totalKiB };
        this.lastRelease = { appSessionId: id, at: new Date().toISOString(), totalKiB: release.totalKiB };
        this.budget = { ...this.budget, lastRelease: this.lastRelease }; // perf-under-load M10: the reap's total is the release's alone, never the snapshot's
        this.emitBudget(false);
        return session.reap('budget', { release });
      },
      now: () => Date.now(),
      log: (line) => this.log(line),
      cancelled: (reason, vetoedByInterest) => (reason === 'idle' ? this.idle.restart(session, vetoedByInterest ? 'interest' : 'other') /* M14: attention's veto keeps the clock */ : this.budgetReapEnded(session)),
      ignored: (reason) => {
        if (reason === 'budget') this.budgetReapEnded(session);
        this.idle.restart(session);
      },
      changed: (view) => session.noteReap(view),
    });
    this.reaps.set(session, { reap, channel, infrastructure: new Infrastructure(session.restoredInfrastructure), asked: null, pending: false, asking: false });
    session.noteReap({ state: reap.state, observer: reap.observer }, false);
  }

  // MAWS #974 (release-gate.ts): a row the idle release found due. Where sminos is to be asked first, the ask is a reap
  // under way to the idle release (true: it keeps the row's clock), and the row goes to its reap only on the answer that
  // it may stop, and only while that release is still the row's (no exit, no restart meanwhile) and the row still runs
  // the engine session sminos was told of (a /clear meanwhile leaves the new one unmarked); the reap then reads
  // everything again, as at any due, that engine session too, up to its step (the L4 panel's scalpel-1#1). An answer that keeps it running starts its clock again, so it is asked once more an
  // idle time later. A reap that does not take the row (another, the budget's, under way) leaves the clock started again
  // too, as the idle release's own `false` would.
  // MAWS #1131: an adopted row whose launch names no sminos home has that home proven first, by its engine's own bridge
  // record (adopted-home.ts, `proveHome`), and is asked there as any other row, except that it stops only on a command's
  // answer (exit 0 or 4): no command found proves nothing of a home it was never named. One whose home is not proven is
  // kept running and not asked, its clock started again: a mark at a home it did not register in proves nothing, and a
  // message to it would then wait where nothing reads.
  private idleDue(session: EngineSession): boolean {
    const reap = this.reapOf(session);
    if (reap === undefined) return false;
    if (this.releaseAsk === null) return reap.due('idle');
    if (this.releasing === session) return false; // the budget's ask is under way
    const adopted = session.sminosHome() === 'unknown';
    if (this.homeOf(session) !== 'unknown') return (this.idleAsk(session, reap, adopted), true);
    const id = session.status().appSessionId;
    void this.proveHome(session).then((proof) => {
      if (this.reapOf(session) !== reap || !this.idle.handing(session)) return;
      const proven = this.homeOf(session) !== 'unknown'; // for the engine session it runs now
      if ('kept' in proof) this.log(`idle release of ${id}: kept running: it was adopted, and its sminos home is not known: ${proof.kept}`);
      else if (!proven) this.log(`idle release of ${id}: kept running: it moved on to another engine session while its sminos home was proven`);
      if (!proven || this.releasing === session) return void this.idle.restart(session);
      this.idleAsk(session, reap, true);
    });
    return true;
  }

  // MAWS #974: the idle release's ask (idleDue), and the row handed to its reap on an answer that lets it stop; MAWS
  // #1131: for an adopted row whose home was proven (`adopted`), only a command's answer lets it stop
  private idleAsk(session: EngineSession, reap: Reap, adopted: boolean): void {
    const { target, verdict } = this.askRelease(session, 'idle');
    void verdict.then((answer) => {
      if (this.reapOf(session) !== reap || !this.idle.handing(session)) return;
      const moved = session.status().engineSessionId !== target.engineSessionId;
      const unanswered = adopted && answer.stop && !answer.answered;
      if (unanswered) this.log(`idle release of ${target.appSessionId}: kept running: it was adopted, and no sminos command answered \`release\` for it`);
      else if (!answer.stop) this.log(`idle release of ${target.appSessionId}: kept running: ${answer.why ?? 'sminos did not accept it'}`);
      else if (moved) this.log(`idle release of ${target.appSessionId}: kept running: it moved on from engine session ${target.engineSessionId} while sminos answered`);
      if (unanswered || !answer.stop || moved) return void this.idle.restart(session);
      // the due time read again: a turn during the call, or a raised idle time, puts it back on its clock
      if (!this.idle.stillDue(session)) return;
      if (!reap.due('idle', target.engineSessionId) && this.idle.handing(session)) this.idle.restart(session);
    });
  }

  // MAWS #1131: the sminos home a row's engine registered in: its launch's (EngineSession.sminosHome), else, for an
  // adopted row whose launch names none, the one proven for the engine session it runs now; 'unknown' until then
  private homeOf(session: EngineSession): string | null | 'unknown' {
    const home = session.sminosHome();
    if (home !== 'unknown') return home;
    const held = this.homeProofs.get(session);
    return held !== undefined && held.engineSessionId === session.status().engineSessionId && held.settled !== null && 'home' in held.settled ? held.settled.home : 'unknown';
  }

  // MAWS #1131: the proof of an adopted row's sminos home (adopted-home.ts), made once for the engine session it runs now;
  // never rejects. A table given no proof (a test's) proves none.
  private proveHome(session: EngineSession): Promise<AdoptedHome> {
    const engineSessionId = session.status().engineSessionId;
    const held = this.homeProofs.get(session);
    if (held !== undefined && held.engineSessionId === engineSessionId) return held.proof;
    const prove = this.adoptedHome;
    const pid = session.pid;
    const made: Promise<AdoptedHome> =
      prove === null ? Promise.resolve({ kept: 'nothing here proves it' })
      : engineSessionId === null ? Promise.resolve({ kept: 'it has no engine session id' })
      : pid === null ? Promise.resolve({ kept: 'its engine\'s pid is not known' })
      : Promise.resolve({ engineSessionId, pid }).then(prove);
    const entry = {
      engineSessionId,
      settled: null as AdoptedHome | null,
      proof: made.catch((error: unknown): AdoptedHome => ({ kept: `it could not be proven (${error instanceof Error ? error.message : String(error)})` })).then((proof) => {
        entry.settled = proof;
        if ('home' in proof) this.log(`${session.status().appSessionId}: adopted with no sminos home in its launch; its engine's sminos bridge is in ${proof.home}`);
        return proof;
      }),
    };
    this.homeProofs.set(session, entry);
    return entry.proof;
  }

  // MAWS #974 (DL-57): the budget's pick is marked with sminos before its reap, so what is said to it while it is stopped
  // is held for MAWS to run it again; its bound is hard, so it stops whatever the answer (a failed mark is logged). The
  // row is the budget's while sminos answers (`releasing`), so no other is picked meanwhile; then its reap reads
  // everything again. A row that exited, or moved on to another engine session meanwhile (a /clear: the new one is
  // unmarked), is left to the next evaluation, which picks again and asks again. So is one the budget no longer calls
  // for (the L4 panel's scalpel-1#2): its latest verdict, read again once sminos answers, is no longer over (a
  // `configure` turned it off or lifted it, or a sample came in under it), and nothing is stopped.
  private budgetDue(session: EngineSession): void {
    const reap = this.reapOf(session);
    if (reap === undefined || reap.state !== 'idle') return; // a reap of its own under way: the next sample may pick it
    this.releasing = session; // published with the verdict that picked it (evaluateBudget)
    this.budgetAsk(session, reap, this.asking.get(session) ?? this.askRelease(session, 'budget')); // one ask per row: an idle one in flight is the budget's too
  }

  // MAWS #974: the budget's stop on the answer to its ask (budgetDue)
  private budgetAsk(session: EngineSession, reap: Reap, { target, verdict }: { target: ReleaseTarget; verdict: Promise<ReleaseVerdict> }): void {
    void verdict.then((answer) => {
      if (this.releasing !== session || this.reapOf(session) !== reap) return;
      if (session.status().engineSessionId !== target.engineSessionId) {
        this.log(`budget release of ${target.appSessionId}: it moved on from engine session ${target.engineSessionId} while sminos answered; picked again at the next evaluation`);
        return this.budgetReapEnded(session);
      }
      if (!this.budget.over) {
        this.log(`budget release of ${target.appSessionId}: not stopped: the budget no longer calls for it (off, lifted, or the total under it since sminos was asked)`);
        return this.budgetReapEnded(session);
      }
      // an idle ask it shared kept the session for a message sminos holds, and marked nothing: the budget stops it all the
      // same, so it asks for the mark itself; not for a row the person has archived or stopped since, whose end `retired`
      // already told sminos of: a mark made after it would have nothing to end it
      if (answer.awaiting && session.lifecycle !== 'ready') return this.budgetReapEnded(session);
      if (answer.awaiting) return this.budgetAsk(session, reap, this.askRelease(session, 'budget'));
      if (!answer.marked && answer.why !== null) this.log(`budget release of ${target.appSessionId}: not marked with sminos (${answer.why}); stopped anyway, the bound being hard`);
      if (!reap.due('budget', target.engineSessionId)) this.budgetReapEnded(session);
    });
  }

  // MAWS #974: sminos asked about the row now (its ask kept while in flight, for `retired`); never rejects
  private askRelease(session: EngineSession, cause: ReleaseCause): { target: ReleaseTarget; verdict: Promise<ReleaseVerdict> } {
    const status = session.status();
    const home = this.homeOf(session); // MAWS #1131
    const target: ReleaseTarget = { appSessionId: status.appSessionId, engineSessionId: status.engineSessionId, sminosRoots: session.sminosRoots(), cwd: status.cwd, home: home === 'unknown' ? null : home }; // the budget's best-known home where it is not known
    const verdict = this.releaseAsk!(target, cause).catch((error: unknown): ReleaseVerdict => ({ stop: false, marked: false, answered: false, why: `the ask failed: ${error instanceof Error ? error.message : String(error)}` }));
    const asked = { target, verdict };
    this.asking.set(session, asked);
    void verdict.then(() => {
      if (this.asking.get(session) === asked) this.asking.delete(session);
    });
    return asked;
  }

  // Whether archiving the session now would end nothing but its process: read at once with the process tree afresh, so the
  // caller stops it in the same step (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "Stored state").
  onlyWaits(session: EngineSession): boolean {
    if (session.lifecycle === 'exited') return true;
    this.descendantsNow(session);
    return !session.queue.ringWaits() && onlyWaits(session.status()); // the queue: a message accepted that no status tells of yet
  }

  // MAWS #974: the person archived or deleted the session (`session.stop`, archive). A mark sminos may still be making
  // for its row would land after the spine's `release --end` (sessions/release-end.ts), so the end is asked again once
  // that mark lands: retirement wins over a late mark.
  retired(appSessionId: AppSessionId): void {
    const session = this.rows.get(appSessionId);
    const asked = session === undefined ? undefined : this.asking.get(session);
    if (asked === undefined || this.releaseEnd === null) return;
    void asked.verdict.then((answer) => {
      if (answer.marked) this.releaseEnd?.(asked.target);
    });
  }

  // A budget reap ended without the exit: the marker clears, so the next evaluation may pick another.
  private budgetReapEnded(session: EngineSession): void {
    if (this.releasing !== session) return;
    this.releasing = null;
    this.budget = { ...this.budget, releasing: null };
    this.emitBudget(false);
  }

  private detachReap(session: EngineSession, flush = false): void {
    const held = this.reaps.get(session);
    if (!held) return;
    held.reap.dispose();
    held.channel.close(flush);
  }

  // The work under the session's engine now (the reap's step): a fresh synchronous read of the tree, kept in the status.
  private descendantsNow(session: EngineSession): number | 'unreadable' {
    const pid = session.pid;
    if (pid === null) return 0;
    let count: number | 'unreadable';
    try {
      const read = ++this.reads;
      count = this.countUnder(session, pid, parseTree(this.psSync()), read) ?? 0; // synchronous: never older than another
    } catch (error) {
      this.log(`the process tree under ${session.status().appSessionId} could not be read: ${error instanceof Error ? error.message : String(error)}`);
      count = 'unreadable';
    }
    session.noteDescendants(count);
    return count;
  }

  // Registered infrastructure, bound by identity across the row's reads (D52, D69): the bridge child the row's observer
  // named (or, until it names one, the bridge by its argv), and the launch's stdio MCP servers, by their command lines and
  // by count, asked of the engine when the tree shows it children the row cannot name. Null for a read that began before
  // the newest the row applied: the caller keeps the newer count.
  private countUnder(session: EngineSession, pid: number, tree: ReturnType<typeof parseTree>, read: number): number | null {
    const held = this.reaps.get(session);
    const infrastructure = held?.infrastructure ?? new Infrastructure();
    const count = infrastructure.count(tree, pid, this.registeredOf(session), read);
    if (count !== null && held) this.infrastructureRead(session, pid, held);
    return count;
  }

  private registeredOf(session: EngineSession): Registered {
    const childPid = this.reaps.get(session)?.channel.childPid ?? null;
    return { pids: new Set(childPid === null ? [] : [childPid]), mcpCommands: session.mcpCommands() ?? [], sessionIds: session.engineSessionIds(), sminosRoots: session.sminosRoots(), firstTurnAt: session.firstTurnAt };
  }

  // After a read: the bindings saved when they changed (an adopter restores them), and `mcp_status` asked when the read
  // left children unnamed that a count could bind (a set not asked about yet, or asked while a server was pending), or
  // before the launch's command lines are known at all. One ask at a time per row; its answer is counted against a tree
  // read at once, synchronously, as the reap's step reads it.
  private infrastructureRead(session: EngineSession, pid: number, held: RowReap): void {
    const bindings = held.infrastructure.changed();
    if (bindings !== null) session.saveInfrastructure(bindings);
    const unnamed = held.infrastructure.unnamed;
    const key = keyOfUnnamed(held.infrastructure);
    const want = session.mcpCommands() === null ? unnamed.length > 0 : held.infrastructure.countable && (key !== held.asked || held.pending);
    if (!want || held.asking) return;
    held.asking = true;
    held.asked = key;
    void session.stdioServers().then((stdio) => {
      held.asking = false;
      if (stdio === null) {
        held.asked = null; // asked again at the next read
        return;
      }
      held.pending = stdio.pending > 0;
      if (session.pid !== pid || session.lifecycle === 'exited' || this.reaps.get(session) !== held) return;
      let tree: ReturnType<typeof parseTree>;
      try {
        tree = parseTree(this.psSync());
      } catch {
        held.asked = null; // the next read asks again
        return;
      }
      const count = held.infrastructure.settle(tree, pid, this.registeredOf(session), stdio, ++this.reads);
      if (count === null) {
        held.asked = null; // a newer read overtook this one: the next read asks again
        return;
      }
      held.asked = keyOfUnnamed(held.infrastructure); // what was left unnamed in the tree this answer was counted on
      const saved = held.infrastructure.changed();
      if (saved !== null) session.saveInfrastructure(saved);
      session.noteDescendants(count);
    });
  }

  // The gate's counts over the live rows (the supervisor's status, `release.gate`): rows whose reap holds a fence, and
  // rows by their observer's state.
  gateCounts(): { armed: number; observed: number; unhealthy: number; absent: number } {
    const counts = { armed: 0, observed: 0, unhealthy: 0, absent: 0 };
    for (const session of this.list()) { // ticket 851: what a client sees
      const reap = this.reapOf(session);
      if (!reap || session.lifecycle === 'exited') continue;
      if (reap.state === 'arming' || reap.state === 'armed' || reap.state === 'signalled') counts.armed += reap.observer === 'absent' ? 0 : 1;
      counts[reap.observer === 'healthy' ? 'observed' : reap.observer] += 1;
    }
    return counts;
  }
  // O16 M5 end --------------------------------------------------------------------------------------------------------

  private currentStatus(session: EngineSession): EngineSessionStatus | null {
    const status = session.status();
    return this.rows.get(status.appSessionId) === session ? status : null;
  }
  // E10 end -----------------------------------------------------------------------------------------------------------

  // Ticket 851, M2: the public view, with no hidden row (the header)
  get(appSessionId: AppSessionId): EngineSession | undefined {
    return this.hiddenIds.has(appSessionId) ? undefined : this.rows.get(appSessionId);
  }

  list(): EngineSession[] {
    return this.hiddenIds.size === 0 ? [...this.rows.values()] : [...this.rows.values()].filter((session) => !this.isHiddenRow(session));
  }

  // Ticket 851, M2: the internal view: every row, hidden ones included, and the hidden rows ended and not yet exited
  getAny(appSessionId: AppSessionId): EngineSession | undefined {
    return this.rows.get(appSessionId);
  }

  all(): EngineSession[] {
    return [...this.rows.values(), ...this.endingHidden];
  }

  onChange(listener: (status: EngineSessionStatus) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  startSampling(): void {
    if (this.sampler) return;
    this.sampler = setInterval(() => void this.sampleMemory(), this.sampleMs);
    (this.sampler as { unref?: () => void }).unref?.();
  }

  stopSampling(): void {
    if (this.sampler) clearInterval(this.sampler);
    this.sampler = null;
  }

  // One read for every live process (never one per process); a sample never overlaps the previous one. perf-under-load
  // M10: the census (every process's pid, parent and RSS) is the sample: what each row records and the budget reads. The
  // detail read of the live engines' trees (state, start time, command line) feeds the descendant veto alone, and is
  // skipped when no live engine has a process under it, since the census already shows no work; a failed detail read
  // leaves the rows with processes under them unreadable (never zero) and the sample stands. C12: the budget is
  // evaluated right after the sample is recorded, in the same synchronous step (a sample with no process to measure
  // still evaluates, so the state follows the last exit); a failed census evaluates nothing.
  async sampleMemory(): Promise<void> {
    if (this.sampling) return;
    const live = [...this.rows.values()].filter((s) => s.pid !== null && s.status().process !== 'exited'); // ticket 851: hidden rows too
    this.sampling = true;
    try {
      const read = ++this.reads; // O16 M5: numbered before its ps, which a step's read may overtake
      const output = live.length > 0 ? await this.ps() : null;
      const tree = output === null ? null : parsePsTree(output);
      const trees = new Map(live.map((session) => [session.pid!, tree?.pids(session.pid!) ?? []]));
      // the census's RSS recorded now, before any wait for the detail read: an engine that exits during that wait keeps
      // this sample as its exit row's peak
      const sampledAt = new Date().toISOString();
      for (const session of live) {
        const sample = tree!.sample(session.pid!);
        session.recordMemory({ rssKiB: sample?.rssKiB ?? null, treeRssKiB: sample?.treeRssKiB ?? null, sampledAt });
      }
      const under = [...trees.values()].filter((pids) => pids.length > 1);
      let processes = output === null ? null : parseTree(output); // with no process under any engine, the census serves the veto
      let unreadable = false;
      if (under.length > 0) {
        try {
          const detail = this.psDetail === null ? output! : await this.psDetail(under.flat());
          processes = parseTree(detail);
          this.lastPs = detail; // O16 M5
        } catch (error) {
          this.log(`the process trees could not be read: ${error instanceof Error ? error.message : String(error)}`);
          unreadable = true;
        }
      } else if (output !== null) this.lastPs = output; // O16 M5
      for (const session of live) {
        if (session.pid !== null && session.status().process !== 'exited') { // O16 M5: a read a newer one overtook changes nothing
          if (unreadable && (trees.get(session.pid)?.length ?? 0) > 1) {
            session.noteDescendants('unreadable'); // never zero
            continue;
          }
          const count = this.countUnder(session, session.pid, processes!, read);
          if (count !== null) session.noteDescendants(count);
        }
      }
      this.sampledAt = sampledAt; // C12
      this.evaluateBudget(true); // C12
    } catch (error) {
      this.log(`memory sample failed: ${error instanceof Error ? error.message : String(error)}`);
      for (const session of live) if (session.status().process !== 'exited') session.noteDescendants('unreadable'); // O16 M5: never zero
    } finally {
      this.sampling = false;
    }
  }

  // C12 start ---------------------------------------------------------------------------------------------------------
  // The budget's policy (engine.policy.set): every live status is re-read (keepAlive names the stateful servers), and
  // the policy is evaluated at once against the previous sample.
  configure(policy: BudgetPolicy): BudgetState {
    this.policy = { enabled: policy.enabled /* W7 */, limitKiB: policy.limitKiB, statefulMcpServers: [...policy.statefulMcpServers] };
    this.stateful = new Set(policy.statefulMcpServers);
    for (const session of this.rows.values()) session.policyChanged(); // ticket 851: hidden rows too
    this.evaluateBudget(false);
    return this.budgetState();
  }

  get statefulMcpServers(): ReadonlySet<string> {
    return this.stateful;
  }

  budgetState(): BudgetState {
    return structuredClone(this.budget);
  }

  onBudget(listener: (state: BudgetState) => void): () => void {
    this.budgetListeners.add(listener);
    return () => this.budgetListeners.delete(listener);
  }

  // True once for an id whose last exit was a release: its next launch (the launcher asks as it creates the session)
  // reconnects with trigger `process_exit`.
  takeReleased(appSessionId: AppSessionId): boolean {
    return this.released.delete(appSessionId);
  }

  // Reads every status, asks the policy, and releases in the same synchronous step: nothing here awaits, so no frame is
  // processed between the verdict and the stop. `sample` is true after a memory sample, whose lastEventSeq per process
  // is what the next sample's `quiet` compares against, and whose flag the next sample's debounce reads. A policy
  // change between samples takes a row as quiet only when the latest sample found it quiet and its lastEventSeq has not
  // moved since: the sample's baseline alone would call quiet a row that spoke just before that sample (a turn's
  // `result`, say, with the engine's own follow-up `init` still to come), which has not been quiet for a period.
  private evaluateBudget(sample: boolean): void {
    this.browserCheck(); // P5 O17 M7 landing fix wave: a dead producer's holds settled before the rows are read
    const sessions = [...this.rows.values()]; // ticket 851: hidden rows too (their memory counts; the verdict takes one first)
    // perf-under-load M10: each row's latest sample, which its status publishes only once it is news
    const statuses = sessions.map((session) => ({ ...session.status(), memory: session.memorySample() }));
    const quiet = new Set<AppSessionId>();
    sessions.forEach((session, i) => {
      const status = statuses[i]!;
      const unmoved = this.sampledSeqs.get(session) === status.lastEventSeq;
      if (sample ? unmoved : unmoved && this.sampledQuiet.has(session)) quiet.add(status.appSessionId);
      if (sample) {
        this.sampledSeqs.set(session, status.lastEventSeq);
        if (unmoved) this.sampledQuiet.add(session);
        else this.sampledQuiet.delete(session);
      }
    });
    const verdict = evaluate({ rows: statuses, policy: this.policy, quiet, releasing: this.releasing?.status().appSessionId ?? null, previousOverWithoutCandidate: this.previousOverWithoutCandidate, hidden: this.hiddenIds });
    if (sample) this.previousOverWithoutCandidate = verdict.over && verdict.candidates === 0;
    const hidden = verdict.release === null ? undefined : sessions.find((session) => session.status().appSessionId === verdict.release && this.isHiddenRow(session));
    if (hidden !== undefined) this.hiddenDue(hidden, 'budget'); // ticket 851: ended by its owner, before any other
    else if (verdict.release !== null) {
      const session = sessions[statuses.findIndex((s) => s.appSessionId === verdict.release)]!;
      // O16 M5: through the row's reap, which signals (and records `lastRelease`) only once verified empty and armed. The
      // row is marked releasing only when the reap took this request: one held at once, or a reap of its own under way
      // (an idle one), leaves the evaluation free to pick it, or another, at the next sample.
      this.budgetReleases.set(session, { limitKiB: verdict.limitKiB, totalKiB: verdict.totalKiB });
      if (this.releaseAsk !== null) this.budgetDue(session); // MAWS #974: marked with sminos first
      else if (this.reapOf(session)?.due('budget') === true) this.releasing = session;
    }
    this.publishBudget(verdict, verdict.release !== null);
  }

  // perf-under-load M10: the total, like a row's memory, is published once it moved by 2% or more of the last published
  // one (session-status.ts `memoryMoved`), and fresh with any verdict it would not match: the verdict crossing (over, or
  // over with no candidate, turning either way, or a release), or a limit that puts the total kept on the other side of
  // it from the verdict; any other change publishes it with the total it had
  private publishBudget(verdict: BudgetVerdict, force: boolean): void {
    const kept = this.budget.totalKiB;
    const crossed = force || verdict.over !== this.budget.over || verdict.overWithoutCandidate !== this.budget.overWithoutCandidate;
    const wrongSide = this.policy.enabled && kept > verdict.limitKiB !== verdict.over;
    const totalKiB = crossed || wrongSide || memoryMoved(kept, verdict.totalKiB) ? verdict.totalKiB : kept;
    this.budget = {
      enabled: this.policy.enabled, // W7
      limitKiB: verdict.limitKiB, totalKiB, sampledAt: this.sampledAt, over: verdict.over, overWithoutCandidate: verdict.overWithoutCandidate,
      candidates: verdict.candidates, settling: verdict.settling, releasing: this.releasing?.status().appSessionId ?? null, blocked: verdict.blocked, lastRelease: this.lastRelease,
    };
    this.emitBudget(force);
  }

  private emitBudget(force: boolean): void {
    const signature = signatureOf(this.budget);
    if (!force && signature === this.budgetSignature) return;
    this.budgetSignature = signature;
    for (const listener of this.budgetListeners) {
      try {
        listener(this.budgetState());
      } catch (error) {
        this.log(`budget listener failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  // Told of each exited row the table drops beyond the cap (the host drops its stream and spec with it).
  onDropped(listener: (appSessionId: AppSessionId) => void): () => void {
    this.dropListeners.add(listener);
    return () => this.dropListeners.delete(listener);
  }

  // A row's process exited: a release's ends the one in flight, and its id is kept for its next launch; then the
  // exited rows beyond the cap go, the oldest exit first (ties in the table's order), each with no word to main: its
  // state file stays, and a later read of it answers from disk.
  private exitedRow(session: EngineSession, status: EngineSessionStatus): void {
    // once per process, and only while it is the id's row (a status an exited process emits later, or after a
    // relaunch replaced it, must not mark the new launch released)
    if (this.exitsSeen.has(session) || this.rows.get(status.appSessionId) !== session) return;
    this.exitsSeen.add(session);
    if (status.exit?.reason === 'budget' || status.exit?.reason === 'idle' /* E10 */) this.released.add(status.appSessionId);
    if (this.releasing === session) {
      this.releasing = null;
      this.budget = { ...this.budget, releasing: null };
      this.emitBudget(false);
    }
    // an exited row that still holds a queue neither counts nor goes (whole-branch review): session.queue.edit and remove
    // need it for what the list shows from disk; once its queue is empty the next exit's cap picks it up. Nor does a
    // released row: main archives a released session only through its row (record-actions `releasedByHost`), and the
    // archive's release is what clears the released id. Released rows are bounded by the sessions the budget (E10: or
    // the idle clock) released in this host's run, each with a stream capped at EXITED_RING, and leave at the id's next
    // launch or archive.
    const exited = [...this.rows].filter(([id, row]) => row.lifecycle === 'exited' && row.status().queue.length === 0 && !this.released.has(id));
    if (exited.length <= this.exitedRowsMax) return;
    // the row whose exit is being delivered is never dropped, so the excess comes from the others (a tied or earlier
    // exit time for it, a clock gone back, still leaves the table at the cap)
    const others = exited.filter(([, row]) => row !== session).map(([id, row], order) => ({ id, at: row.status().exit?.at ?? '', order }));
    const oldest = others.sort((x, y) => x.at.localeCompare(y.at) || x.order - y.order).slice(0, exited.length - this.exitedRowsMax);
    for (const { id } of oldest) {
      this.rows.delete(id);
      for (const listener of this.dropListeners) {
        try {
          listener(id);
        } catch (error) {
          this.log(`drop listener failed: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    }
    if (oldest.length > 0) this.rowsChanged(); // E10
  }
  // C12 end -----------------------------------------------------------------------------------------------------------

  // P5 O16 M3b (docs/doperpowers/plans/2026-10-31-p5-o16-holder.md, M3; D9, D34): the handover's one synchronous step.
  // Admission closes (a launch, an adoption's reservation included, is refused with HANDING_OVER), the idle release
  // stops, and every live row under a session host is frozen: it consumes nothing more of its transport, so what the
  // engine says from here on stays in the host's ring for the successor. Answers the frozen rows, for the drain. A live
  // row with no session host (a direct launch, or one not yet spawned) is left to the exit order's ladder.
  // Fix wave 1: a row whose stop or release is under way is not frozen (it is ending; the exit order awaits it), and each
  // frozen row's reap is cancelled and its gate channel closed, so no fence armed here can answer the engine's `turn`
  // with `stop` once the successor carries the session (its observer says hello to the successor's gate).
  freezeForHandover(): EngineSession[] {
    this.handingOver = true;
    this.wakeAdoptionReads(); // P5 O16 M4: no reservation comes now
    this.idle.close();
    // ticket 851, M2: a hidden row is ended, never handed over (its successor would discard it)
    for (const session of [...this.rows.values()].filter((row) => this.isHiddenRow(row))) this.hiddenDue(session, 'handover');
    const hosted = this.list().filter((session) => session.lifecycle !== 'exited' && session.hosted && !session.ending);
    for (const session of hosted) {
      session.freeze();
      this.reapOf(session)?.cancel('the row is handed over');
      this.detachReap(session, true); // its disarm delivered before the channel closes
    }
    return hosted;
  }

  // engine.shutdown: every live process through the ladder in parallel with reason `quit` (the end_session wait capped
  // at 3 s); `stopped` counts the exits before SIGKILL, `forced` the SIGKILLs. Idempotent: a process already exited
  // counts in neither, one already in its ladder is awaited on that ladder.
  // P5 O16 M3b: `detach` (a detached host's exit order for every reason but a stop-all) detaches each live row under a
  // session host instead, leaving it and its engine running for the successor to adopt; it counts in neither. Fix wave 1:
  // `stop` stops every row, one frozen for a handover included (its stop takes it back from the handover: Interfaces §D,
  // a stop-all stays deliberate).
  // P5 O16 panel fix wave 1 (scalpel-1#1): `stop` stops every session held for adoption too, whose reservation the closed
  // admission now refuses, through the hold's stop, and counts it as a row's (`gone`, in neither): one under way is
  // awaited, never asked twice. `detach` leaves the holds, as it leaves the hosted rows, for the successor. Follow-up: so
  // are the unattached hosts, stopped and counted the same way, left the same way.
  async shutdown(opts: { graceMs: number; mode?: 'stop' | 'detach' }): Promise<{ stopped: number; forced: number }> {
    this.shuttingDown = true; // close admission synchronously, before any stop yields
    this.wakeAdoptionReads(); // P5 O16 M4: no reservation comes now
    this.idle.close(); // E10: clears the idle clock; the ladder below stops every row as `quit`
    const live = this.all().filter((s) => s.status().process !== 'exited'); // ticket 851: hidden and ending ones too
    // fix wave 1: a row ending (a stop or release in its ladder, one taken back from the handover included) is stopped
    // ticket 851, M2: a hidden row (or one ending) is stopped, never detached
    const detaching = opts.mode === 'detach' ? live.filter((session) => session.hosted && !session.ending && !session.prestartHidden) : [];
    const stopping = live.filter((session) => !detaching.includes(session));
    // P5 O16 panel fix wave 1: the holds' stops; follow-up: the unattached hosts' too
    const held: Promise<HeldStopOutcome[]>[] = opts.mode === 'detach' ? [] : [
      ...this.stopHolds().map(async (outcome) => [await outcome]),
      ...[...this.unattached.keys()].map(async (id) => (await this.stopUnattached(id)).map((stop) => stop.outcome)),
    ];
    const [results, heldOutcomes] = await Promise.all([
      Promise.all(stopping.map(async (session) => ({ session, result: await session.stop('quit', { graceMs: opts.graceMs }) }))),
      Promise.all(held),
      Promise.all(detaching.map((session) => session.detach('exit'))),
    ]);
    await Promise.all(this.settlingExits);
    let stopped = 0;
    let forced = 0;
    for (const { session } of results) {
      if (session.prestartHidden) continue; // M2's review, finding 12: a prestart is stopped and counted in neither
      if (session.forcedKill) forced += 1;
      else stopped += 1;
    }
    for (const outcome of heldOutcomes.flat()) {
      if (outcome === 'stopped') stopped += 1;
      if (outcome === 'forced') forced += 1;
    }
    return { stopped, forced };
  }

  // P5 O16 panel fix wave 1 (scalpel-1#1): each held session's stop, started once; one that ended is not asked again.
  private stopHolds(): Promise<HeldStopOutcome>[] {
    const stop = this.stopHeld;
    if (stop === null) return [];
    return [...this.adopting].flatMap((id) => {
      let held = this.heldStops.get(id);
      if (held?.ended) return [];
      if (held === undefined) {
        const outcome = stop(id).catch((error: unknown): HeldStopOutcome => {
          this.log(`${id}: held for adoption, not stopped: ${error instanceof Error ? error.message : String(error)}`);
          return 'gone';
        });
        this.heldStops.set(id, (held = { outcome, ended: false }));
        const entry = held;
        // wave 1 verification: a stop not done is asked again by the next stop-all
        void outcome.then((answer) => (stopUnresolved(answer) ? void this.heldStops.delete(id) : void (entry.ended = true)));
      }
      return [held.outcome];
    });
  }
}
