// The spine seam (P5 O3-D M2; docs/doperpowers/plans/2026-10-29-p5-o3-d-cutover.md, Interfaces §A; D5, D6, D8, D9, D26,
// D27): how `mawsd` composes the spine from the services chunk, loaded on demand and never at start, and lets it go.
//
// States: `cold` → `loading` at a trigger (a spine command from a client, an endpoint's, or a `session.eventBatch` from
// the engine host); `loading` → `loaded` once the lock is held (taken the first time, the one the seam holds
// afterwards), the load's data opened under it and its root started and past its barrier (spine-hosts.ts), or →
// `refused` while a live process holds `spine.lock` (a trigger tries again once a minute has passed); `loaded` →
// `releasing` once the daemon's quiet and no working session have held for the quiet period: no new work is admitted
// (a request waits for `cold` and loads again), the engine host's events keep folding, and the parts stop only once the
// root settled, with no deadline that hands anything over (a release never closes the index under a writer); → `cold`.
// A unit daemon re-executes after a release: the link's terminal draining close first, its last batches folded into
// the still-loaded spine, then the parts stop and the daemon exits 75 (its unit restarts it cold); the daemon's exit
// drains the link into a loaded spine the same way before its parts stop. Any state →
// `yielded` while an older app's pid lives (§L): a loaded spine settles, stops and gives the lock up, or, when its
// writers have not settled within a minute, the process ends instead, which ends every writer and frees the lock by the
// exit path (D27); → `cold` once the pid is gone. A load that only the engine host's events caused wakes no engine host
// until a need reaches it (`wanted`, below).
//
// P5 O3-D M5 (Interfaces §L, D21): `yieldCandidate`, read at each load attempt, names a pid to yield to before the load
// (the second signal, the profile's `SingletonLock`, daemon.ts); `yieldedTo` says whom the spine yields to now.
// The cross-build flake's ruling (B): that second signal can name the app being launched before its hello has come, so
// a yield on it is provisional: what arrives is held as a load's hold is and nothing is delivered. The app's hello
// listing machine.spine lifts it and resumes the load, which replays the coalesced parts, resyncs and drains the hold;
// a hello without machine.spine, the app gone or no hello within the relay's hello hold (`provisionalYieldMs`) confirms
// it, and the hold is discarded as any yield's.
import { randomUUID } from 'node:crypto';
import type { SpineData, SpineDeps, SpineRoot } from '../services/spine-root';
import type { SpineLock } from '../services/settings/spine-lock';
import type { EngineSessionStatus } from '@shared/engine/status';
import { isAlive, procStartOf } from '../engine-host/supervisor-files';
import { HELLO_HOLD_MS } from './relay';
import { NEED_EVENTS, SpineEvents, SpineHostsAdapter, type EngineIntercept, type EngineLink } from './spine-hosts';

export type SpineState = 'cold' | 'loading' | 'loaded' | 'refused' | 'releasing' | 'yielded';
export type SpineTrigger = 'command' | 'event' | 'endpoint';

// What the seam takes of the services chunk (../services/entry; a test brings a stand-in).
export interface SpineEntry {
  takeSpineLock(profile: string, options: { build: string; waitMs?: number; log?: (line: string) => void }): Promise<SpineLock>;
  openSpineData(profile: string, options: { build: string; lock?: SpineLock }): Promise<SpineData>;
  startSpine(deps: SpineDeps): SpineRoot;
}

// The deferred load of the services chunk (`out/main/services.js`'s code, emitted beside mawsd.js): nothing of the
// library is on mawsd's run path until the first trigger (the bundle guard's case).
export const loadServicesEntry = (): Promise<SpineEntry> => import('../services/entry');

export interface SpineTiming {
  refusalRetryMs: number; // a refused load is tried again at the first trigger after this
  yieldCheckMs: number; // the yielded-to pid's liveness, by pid and start time
  yieldSettleMs: number; // a yield whose writers have not settled by then ends the process
  settleLogMs: number; // a release still waiting for the root's work logs again after this
  stopSettleMs: number; // the daemon's exit waits this long in all for a load, a release or the root's work, then leaves them to the exit
  provisionalYieldMs: number; // a yield on D21's second signal is confirmed when the named app's hello has not come by then
}
const SPINE_TIMING: SpineTiming = { refusalRetryMs: 60_000, yieldCheckMs: 5_000, yieldSettleMs: 60_000, settleLogMs: 30_000, stopSettleMs: 5_000, provisionalYieldMs: HELLO_HOLD_MS };

export interface LazySpineOptions {
  profileDir: string;
  build: string; // `${version}+${commit}`, the lock's buildId
  hosts: EngineLink; // the daemon's supervisor, for the engine host's link
  intercept: EngineIntercept; // the daemon's engine-host intercepts (daemon.ts's interceptEngine)
  load(): Promise<SpineEntry>; // the deferred chunk
  deps(): Omit<SpineDeps, 'data' | 'hosts'>; // mawsd's bindings, built at each load (the login shell asked again)
  quietMs(): number; // the daemon's idle time, or MAWS_SPINE_QUIET_MS under a measured scene (D6)
  reexecute: boolean; // exit 75 after a release: a unit daemon with the switch on (D38, daemon.ts); otherwise the link stays open and the hold starts
  wakeOnEvents: boolean; // a session.eventBatch while cold loads the spine (M2: off in the product until main stops composing its own; daemon.ts)
  needEngine?(): void; // a command of a wanted load waits on the engine host (the session service's boot): the daemon wakes it
  endLink(): Promise<void>; // re-execution's and the exit's first step: the engine host's link ended by its terminal draining close
  restart(reason: string): void; // re-execution's last: the daemon's exit order with EXIT_RESTART
  exitForYield(): void; // a yield whose writers did not settle: the daemon's exit order (75 for a unit, 0 for a private one)
  collected(): void; // a release dropped the root: the idle collector's dropped()
  yieldCandidate?(): number | null; // P5 O3-D M5: at each load attempt, a live app's pid to yield to instead of loading (D21's second signal)
  onState(state: SpineState, detail: string | null): void;
  settled?(root: SpineRoot): void; // a release's work is done and its parts still stand: the last look at them
  // The question sheet's C6.4: a yield began (a pid named: every command refused from here, whatever the release's state,
  // a release waiting on its writers included) or lifted. Told once at each change, before the state that follows it.
  onYield?(yielding: boolean): void;
  log(line: string): void;
  // test seams
  lockWaitMs?: number;
  timing?: Partial<SpineTiming>;
  now?(): number;
  processes?: { isAlive(pid: number): boolean; procStartOf(pid: number): string | null };
}

export interface SpineStatus {
  state: SpineState;
  refused: string | null;
  loadedAt: string | null;
  heldDropped: number;
}

export interface LazySpine {
  state(): SpineState;
  status(): SpineStatus; // daemon.status.spine
  // Loads if cold (or refused, once the minute passed), then answers the root; rejects with the refusal while a live
  // process holds the lock, or while yielded. A request while releasing waits for the release and loads again.
  ensure(reason: SpineTrigger): Promise<SpineRoot>;
  root(): SpineRoot | null; // loaded only
  quiet(quiet: boolean): void; // told at each evaluation of the daemon's facts (clocks.ts)
  yield(pid: number | null): void; // an older app's pid (§L): release and give the lock up while it lives; null lifts it
  yieldedTo(): number | null; // P5 O3-D M5: the pid the spine yields to now
  stop(): Promise<void>; // the daemon's exit order: release without re-execution, bounded
}

// Not loadable now: the refusal (the lock's holder named), the yield, or the daemon's exit. A request the spine intercepts
// goes on without it for the first two only (front.ts): the note is then the lock holder's or the yielded-to app's.
export class SpineUnavailable extends Error {
  constructor(
    message: string,
    readonly why: 'refused' | 'yielded' | 'exiting',
  ) {
    super(message);
  }
}

const WORKING_REASONS = new Set(['turn', 'busy', 'background_tasks']);

// A session the spine must stay loaded for (Interfaces §A): launching, or live with an open turn, host work or background
// tasks, or an engine-started turn (which runs with a null `turn` and an empty `keepAlive`). A kept session that is
// `ready`, `idle` and holds none of those is not working: it permits the release and is not ended by it.
export function workingSession(status: EngineSessionStatus): boolean {
  if (status.process === 'starting' || status.process === 'initializing') return true;
  if (status.process !== 'ready') return false;
  return status.keepAlive.some((reason) => WORKING_REASONS.has(reason)) || status.engineState === 'running' || status.engineState === 'requires_action';
}

interface Loaded {
  root: SpineRoot;
  adapter: SpineHostsAdapter;
  offs: (() => void)[];
  prestartOwner: string; // ticket 851 (R4-7): the root's owner of its prestarts, released with it
}

export function createLazySpine(options: LazySpineOptions): LazySpine {
  const timing = { ...SPINE_TIMING, ...options.timing };
  const now = options.now ?? (() => Date.now());
  const processes = options.processes ?? { isAlive, procStartOf };
  const { log } = options;

  let state: SpineState = 'cold';
  let refusal: { reason: string; at: number } | null = null;
  let loadedAt: string | null = null;
  let entry: SpineEntry | null = null;
  let lock: SpineLock | null = null;
  let releaseAtExit: (() => void) | null = null;
  let loaded: Loaded | null = null;
  let loading: Promise<SpineRoot> | null = null;
  let releasing: Promise<void> | null = null;
  // `provisional`: a yield on D21's second signal that no hello has confirmed yet (its confirmation deadline), else null
  let yieldTo: { pid: number; procStart: string | null; check: ReturnType<typeof setInterval>; provisional: ReturnType<typeof setTimeout> | null } | null = null;
  const yieldDeadlines = new Set<ReturnType<typeof setTimeout>>(); // the yields' settle deadlines; a lift cancels them
  let quietFact = false;
  let quietTimer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  // The invariant (P5 O16 M2b found its race with the exit when idle; a handover of the engine host keeps it): a load
  // that only the engine host's events caused never wakes or respawns an engine host nobody wants. Such a load is not
  // `wanted` until a need reaches it (`ensure` for a command or the endpoint); until then its adapter sends the engine
  // host nothing unless it is ready, so no request is held for a host that is exiting, nor launches a parked one. Nothing
  // is lost: every part that talks to the engine host at a load does so again at each welcome (its `ready`, then its
  // streaming), so the next host that is wanted is configured then. A command that waits on the engine host (the session
  // service's boot waits for its first streaming) is the need that wakes it: a wanted load's adapter tells the daemon
  // (`needEngine`); a command that never waits on it wakes nothing.
  //
  // P5 O4 D43: an agent's request announced through the engine host's events (NEED_EVENTS: its dataset refresh, which runs
  // through the asking session's engine) is a need, not an event: the load it wakes from cold is wanted, one it reaches
  // that an event started (loading, loaded or releasing) becomes wanted, and one a provisional yield holds makes the load
  // its lift resumes wanted.
  let wanted = false;
  let heldNeed = false; // a need a provisional yield's hold took: the load its lift resumes is wanted; its discard forgets it
  const provisionallyYielded = () => yieldTo?.provisional != null; // read through a call: `ensure` yields as it runs
  const wantsOf = (reason: SpineTrigger) => reason !== 'event';

  // A need reaching the seam (an agent's, NEED_EVENTS; the question sheet's C5: the sheet's statement of need, through
  // the adapter's `want`): the load it reaches is wanted
  const markNeed = () => {
    if (loading || loaded) wanted = true;
    else if (yieldTo?.provisional) heldNeed = true; // held with the announcement; a cold seam's is the wake's, below
  };
  const events = new SpineEvents(options.hosts, {
    log,
    wake: (name) => {
      if (!options.wakeOnEvents || stopped || !loadable()) return false;
      void ensure('event', NEED_EVENTS.has(name)).catch(() => {}); // a refusal is logged and kept by the load
      return true;
    },
    need: markNeed,
  });

  function set(next: SpineState, detail: string | null = null): void {
    state = next;
    options.onState(next, detail);
  }

  function loadable(): boolean {
    if (yieldTo) return false;
    if (state === 'cold') return true;
    return state === 'refused' && refusal !== null && now() - refusal.at >= timing.refusalRetryMs;
  }

  // `wants`: whether the load this trigger reaches may wake the engine host (`wanted`, above)
  async function ensure(reason: SpineTrigger, wants = wantsOf(reason)): Promise<SpineRoot> {
    for (;;) {
      if (stopped) throw new SpineUnavailable('the daemon is exiting', 'exiting');
      if (yieldTo) throw new SpineUnavailable(`the spine yielded to pid ${yieldTo.pid}, an app that runs its own`, 'yielded');
      if (loaded && state === 'loaded') return (wanted ||= wants), loaded.root;
      if (loading) return (wanted ||= wants), loading;
      if (releasing) {
        await releasing;
        continue;
      }
      if (state === 'refused' && !loadable()) throw new SpineUnavailable(refusal!.reason, 'refused');
      const candidate = options.yieldCandidate?.() ?? null; // P5 O3-D M5 (D21): read at each load attempt
      if (candidate !== null) {
        yieldSpine(candidate, true);
        if (reason === 'event' && provisionallyYielded()) heldNeed ||= wants; // an announced need that is the yield's trigger is held with it
        continue;
      }
      loading = load(reason, wants).finally(() => {
        loading = null;
      });
      return loading;
    }
  }

  async function load(reason: SpineTrigger, wants: boolean): Promise<SpineRoot> {
    const started = now();
    wanted = wants;
    events.beginHold();
    set('loading', reason);
    log(`[spine] loading (${reason})`);
    let adapter: SpineHostsAdapter | null = null;
    let root: SpineRoot | null = null;
    const prestartOwner = randomUUID(); // ticket 851 (R4-7): a fresh owner for each root, released as it is disposed of
    try {
      entry ??= await options.load();
      throwIfExiting();
      if (!lock) {
        const taken = await entry.takeSpineLock(options.profileDir, { build: options.build, log, ...(options.lockWaitMs !== undefined && { waitMs: options.lockWaitMs }) });
        if (taken.refused !== null) return refuse(taken.refused);
        lock = taken;
        const held = taken;
        releaseAtExit = () => held.release();
        process.once('exit', releaseAtExit); // a yield's or a fault's exit with a writer alive: the lock goes by the exit path
      }
      throwIfYielded();
      throwIfExiting();
      const data = await entry.openSpineData(options.profileDir, { build: options.build, lock });
      throwIfExiting(); // no composition once the exit began
      adapter = new SpineHostsAdapter({ link: options.hosts, events, intercept: options.intercept, wanted: () => wanted, markWanted: markNeed, need: () => options.needEngine?.(), log });
      root = entry.startSpine({ ...options.deps(), data, hosts: adapter, prestartOwner });
      await adapter.load();
      throwIfYielded();
    } catch (error) {
      if (root) {
        root.releasing?.(); // the Task Board's B3 M4 (HR4): a part that starts work of its own stops before the wait
        if (yieldTo) await settle(root, null); // the yield's deadline ends the process if it never does
        await stopRoot(root, adapter!, prestartOwner);
      } else adapter?.close();
      if (yieldTo) {
        events.discard('the spine yielded while it loaded', 'off');
        giveLockUp();
        set('yielded', `pid ${yieldTo.pid}`);
      } else if (state === 'loading') {
        events.discard('the load failed', 'cold');
        set('cold', `the load failed: ${messageOf(error)}`);
        log(`[spine] the load failed: ${messageOf(error)}`);
      }
      throw error;
    }
    refusal = null;
    loaded = { root, adapter, offs: [root.view.on('engine', () => evaluate())], prestartOwner };
    loadedAt = new Date().toISOString();
    const ms = now() - started;
    set('loaded', `in ${ms} ms`);
    log(`[spine] loaded in ${ms} ms`);
    evaluate();
    return root;
  }

  // read through a call: the exit begins while the load awaits
  function throwIfExiting(): void {
    if (stopped) throw new SpineUnavailable('the daemon is exiting', 'exiting');
  }

  // read through a call: a yield arrives while the load awaits
  function throwIfYielded(): void {
    if (yieldTo) throw new SpineUnavailable(`the spine yielded to pid ${yieldTo.pid} while it loaded`, 'yielded');
  }

  function refuse(reason: string): never {
    refusal = { reason, at: now() };
    events.discard('the spine is refused', 'cold');
    set('refused', reason);
    log(`[spine] refused: ${reason}`);
    throw new SpineUnavailable(reason, 'refused');
  }

  // --- the release ------------------------------------------------------------------------------------------------------
  function working(): boolean {
    return loaded !== null && loaded.root.view.engineStatuses().some(workingSession);
  }

  // At each evaluation (the daemon's quiet, an engine status): the quiet period runs while the daemon is quiet, no
  // session works and the root has nothing in flight as it begins; work that starts once it runs is waited for at the
  // release itself.
  function evaluate(): void {
    const permits = state === 'loaded' && quietFact && !working();
    if (!permits) {
      if (quietTimer) clearTimeout(quietTimer);
      quietTimer = null;
      return;
    }
    if (quietTimer) return;
    const root = loaded!.root;
    if (root.busy()) return void root.settled().then(() => evaluate());
    quietTimer = setTimeout(() => {
      quietTimer = null;
      if (state === 'loaded' && quietFact && !working()) void release('quiet');
    }, options.quietMs());
  }

  // `exitBy` (a stop's): when the exit's deadline passes, after which nothing is stopped under the root's work
  function release(why: 'quiet' | 'stop' | 'yield', exitBy: Promise<unknown> | null = null): Promise<void> {
    releasing ??= (async () => {
      const current = loaded!;
      set('releasing');
      current.root.releasing?.(); // the Task Board's B3 M4 (HR4): told before the wait, which its work would otherwise hold open
      log(`[spine] releasing (${why})`);
      const reexecute = why === 'quiet' && options.reexecute;
      await settle(current.root, exitBy);
      if (why === 'stop' && current.root.busy()) {
        log('[spine] the exit leaves the spine’s work in flight to the exit; nothing stopped under it');
        return;
      }
      // The engine host counts a batch delivered once written: one still on the link when the parts stop is in no
      // successor's connect burst. Re-execution and the exit end the link first (its work settled while the link was
      // up), so its drain folds into the loaded spine; the work the drain brings is settled under the same bound.
      if (reexecute || why === 'stop') {
        log(`[spine] ending the engine host’s link before ${reexecute ? 'the re-execution' : 'the exit'}`);
        await options.endLink(); // the drain's batches fold into the loaded spine
        await settle(current.root, exitBy);
        if (why === 'stop' && current.root.busy()) {
          log('[spine] the exit leaves the drained batches’ work in flight to the exit; nothing stopped under it');
          return;
        }
      }
      options.settled?.(current.root);
      await stopRoot(current.root, current.adapter, current.prestartOwner, current.offs);
      loaded = null;
      loadedAt = null;
      if (why === 'yield') {
        events.off();
        giveLockUp();
      } else {
        events.cold();
      }
      set(why === 'yield' ? 'yielded' : 'cold', why === 'yield' ? `pid ${yieldTo?.pid ?? 'gone'}` : 'released');
      log('[spine] released');
      if (why !== 'stop') options.collected();
      if (reexecute) options.restart('spine released');
      else if (why === 'yield' && !yieldTo) {
        events.cold(); // lifted while it released
        set('cold', 'the yield lifted');
      }
    })().finally(() => {
      releasing = null;
    });
    return releasing;
  }

  // root.settled(), logging the wait; `until` null waits as long as it takes.
  async function settle(root: SpineRoot, until: Promise<unknown> | null): Promise<void> {
    if (!root.busy()) return root.settled();
    log('[spine] the release waits for the spine’s work in flight');
    const started = now();
    const every = setInterval(() => log(`[spine] the release still waits for the spine’s work in flight (${Math.round((now() - started) / 1000)} s)`), timing.settleLogMs);
    try {
      await (until === null ? root.settled() : Promise.race([root.settled(), until]));
    } finally {
      clearInterval(every);
    }
  }

  // Ticket 851 (R4-7): once the parts stopped, the engine host ends the root's prestarts (`session.prestart.release`),
  // sent only to a host that is ready: one that is not has lost the connection that carried them, and ended them with it.
  async function stopRoot(root: SpineRoot, adapter: SpineHostsAdapter, prestartOwner: string, offs: (() => void)[] = []): Promise<void> {
    for (const off of offs.splice(0)) off();
    try {
      root.stop();
    } catch (error) {
      log(`[spine] a part's stop failed: ${messageOf(error)}`);
    }
    adapter.close();
    if (options.hosts.snapshot('engine-host').state !== 'ready') return;
    const released = await options.hosts.dispatch('engine-host', 'session.prestart.release', { owner: prestartOwner }).catch((error: unknown) => ({ ok: false as const, error: { message: messageOf(error) } }));
    if (!released.ok) log(`[spine] the root's prestarts were not released: ${released.error.message}`);
  }

  function giveLockUp(): void {
    if (!lock) return;
    lock.release();
    if (releaseAtExit) process.removeListener('exit', releaseAtExit);
    lock = null;
    releaseAtExit = null;
  }

  // --- the yield --------------------------------------------------------------------------------------------------------
  function lift(): void {
    if (!yieldTo) return;
    const provisional = yieldTo.provisional !== null;
    clearInterval(yieldTo.check);
    if (yieldTo.provisional) clearTimeout(yieldTo.provisional);
    for (const timer of yieldDeadlines) clearTimeout(timer); // nobody left to yield to: the writers settle in their own time
    yieldDeadlines.clear();
    log(`[spine] the yield to pid ${yieldTo.pid} lifted`);
    yieldTo = null;
    options.onYield?.(false);
    if (state === 'loading') events.beginHold(true); // the load goes on: its barrier drains what arrives from here
    if (state === 'yielded') {
      if (!provisional) events.cold();
      set('cold', 'the yield lifted');
      if (provisional) void ensure('event', heldNeed).catch(() => {}); // the hold resumes in a load: coalesced parts, resync, then the hold
    }
    heldNeed = false;
  }

  // A provisional yield confirmed (the app's hello lists no machine.spine, the app is gone, or no hello came in time):
  // a yield as any other from here, its hold discarded, counted and logged.
  function confirm(why: string): void {
    if (!yieldTo?.provisional) return;
    clearTimeout(yieldTo.provisional);
    yieldTo.provisional = null;
    log(`[spine] the yield to pid ${yieldTo.pid} confirmed: ${why}`);
    heldNeed = false;
    if (state === 'yielded') events.discard('the yield was confirmed', 'off');
  }

  // `provisional` (P5, the cross-build flake's ruling): a yield on D21's second signal, read at a load attempt, which names
  // an app whose hello may not have come yet. Until a hello or its deadline settles it, what arrives is held as a load's
  // hold is and nothing is delivered; a lift (the hello lists machine.spine) resumes the load and folds it.
  function yieldSpine(pid: number | null, provisional = false): void {
    if (pid === null) return lift();
    if (stopped) return;
    if (yieldTo?.pid === pid) {
      if (!provisional) confirm(`pid ${pid}'s hello lists no machine.spine`);
      return;
    }
    if (yieldTo) {
      confirm(`a yield to pid ${pid} follows it`);
      clearInterval(yieldTo.check);
    }
    const procStart = processes.procStartOf(pid);
    const check = setInterval(() => {
      if (processes.isAlive(pid) && processes.procStartOf(pid) === procStart) return;
      confirm(`pid ${pid} is gone`);
      lift();
    }, timing.yieldCheckMs);
    const confirmBy = provisional ? setTimeout(() => confirm(`no hello from pid ${pid} within ${timing.provisionalYieldMs / 1000} s`), timing.provisionalYieldMs) : null;
    const began = yieldTo === null;
    yieldTo = { pid, procStart, check, provisional: confirmBy };
    if (began) options.onYield?.(true);
    log(provisional ? `[spine] yielding to pid ${pid}, provisionally: what arrives is held until its hello` : `[spine] yielding to pid ${pid}, an app that runs its own spine`);
    if (quietTimer) clearTimeout(quietTimer);
    quietTimer = null;
    const deadline = () => {
      const timer = setTimeout(() => {
        log(`[spine] the spine’s writers did not settle within ${timing.yieldSettleMs / 1000} s of the yield; ending the process`);
        options.exitForYield();
      }, timing.yieldSettleMs);
      yieldDeadlines.add(timer);
      return () => {
        clearTimeout(timer);
        yieldDeadlines.delete(timer);
      };
    };
    if (state === 'loading') {
      events.discard('the spine yielded while it loaded', 'off');
      void loading!.catch(() => {}).finally(deadline()); // the load ends yielded at its next step
      return;
    }
    if (state === 'loaded' || state === 'releasing') {
      const yielding = state === 'releasing' ? releasing!.then(() => (loaded ? release('yield') : afterRelease())) : release('yield');
      void yielding.finally(deadline());
      return;
    }
    afterRelease();
  }

  // cold or refused, or a release that ended cold: nothing loaded; the lock goes, and every load is refused
  function afterRelease(): void {
    if (!yieldTo || loaded) return;
    if (yieldTo.provisional) events.beginHold(); // held as a load's hold is, its coalesced parts replayed at its barrier
    else events.off();
    giveLockUp();
    set('yielded', `pid ${yieldTo.pid}`);
  }

  return {
    state: () => state,
    status: () => ({ state, refused: state === 'refused' ? (refusal?.reason ?? null) : null, loadedAt, heldDropped: events.dropped }),
    ensure: (reason) => ensure(reason),
    root: () => (state === 'loaded' ? (loaded?.root ?? null) : null),
    quiet(quiet) {
      quietFact = quiet;
      evaluate();
    },
    yield: yieldSpine,
    yieldedTo: () => yieldTo?.pid ?? null,
    async stop() {
      if (stopped) return;
      stopped = true;
      if (quietTimer) clearTimeout(quietTimer);
      if (yieldTo) clearInterval(yieldTo.check);
      if (yieldTo?.provisional) clearTimeout(yieldTo.provisional);
      // one deadline for the whole exit (D34): a load, a release or the root's work still running when it passes is
      // left to the process's exit, which ends every writer and frees spine.lock; nothing is closed or handed over
      let expire!: () => void;
      const exitBy = new Promise<'expired'>((resolve) => (expire = () => resolve('expired')));
      const timer = setTimeout(expire, timing.stopSettleMs);
      try {
        const finished = (work: Promise<unknown>) => Promise.race([work.then(() => 'done', () => 'done'), exitBy]);
        if (loading && (await finished(loading)) === 'expired') return log('[spine] the exit leaves the load in flight to the exit; nothing closed or handed over under it');
        if (releasing && (await finished(releasing)) === 'expired') return log('[spine] the exit leaves the release in flight to the exit');
        if (loaded && !releasing) await release('stop', exitBy);
        if (!loaded && !releasing) giveLockUp(); // nothing writes: the exit follows
      } finally {
        clearTimeout(timer);
        events.close();
      }
    },
  };
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
