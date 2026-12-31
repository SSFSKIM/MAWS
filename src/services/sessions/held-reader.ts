// The held reader (MAWS #974; docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §3 and DL-19): the
// spine's part that brings up a session MAWS released when sminos holds a message for it. sminos holds what is said to a
// session `sminos release` marked and that no process runs (a peer's `say` or `send`), and lists it in
// `$SMINOS_HOME/released/held.json` (../sheet/held.ts); MAWS only starts the session, and sminos's own delivery pass then
// pushes each held event once. So the reader causes one thing and nothing else: a launch (`acquire`, nothing sent). It
// writes nothing into a session and tells nothing.
//
// It is the board waker's sibling (../task-board/waker.ts) and keeps its shape: one pass at a time; everything that
// needs no host before the statement of need (`want`), everything read again after it, the listing included; the
// record read in the same synchronous stretch as the acquisition, which is bound to the engine session sminos holds for
// (a record that moved on to another, a /clear or a continuation, is not started for it); a stop checked after every
// await. A pass is asked by a change of the listing (a directory watch, never a timer, so an absent listing costs
// nothing), by a change of the index for a session the last pass left listed (its process gone, a refusal the person
// acted on), by a message the person left waiting let go (the session service's clear signal), and by a failed start's
// retry.
//
// Which sessions it acts on. A listed session is one sminos marked at MAWS's own `release` on this machine and that no
// process runs, so the listing is the word that MAWS released it: MAWS's own memory of the release (the engine host's
// exited row) does not survive a host restart, and is not asked. It acquires a listed session the index holds under that
// engine session, not archived, launched by MAWS, with no process; a session already running gets nothing (sminos
// delivers to it, or holds until its inbox answers); a session the index does not hold (another machine's) or will not
// run launches nothing.
//
// How often. A held event (`heldKey`: its session, its project and its key there) brings one process, and one more if the
// process ended before sminos delivered it (a crash at start, the plugin gone) and the event is still listed; never a
// third, so a session that always crashes does not loop. MAWS's own idle release does not end a process sminos still
// lists an event for (engine-host/release-gate.ts), so it uses up none of the two; the memory budget's stop can. What is counted is the processes launched (`onLaunched`): a
// start that joined another or found the session up launched none, a start's own no-output retry is a second, and a
// start that failed after it launched one counts it. What it took is kept (`taken`, the profile's HELD_TAKEN_FILE: the
// processes per event, and the events judged nothing to start for), so a later load goes on from it and mawsd's watch
// (../../mawsd/held-watch.ts), which loads a released spine for a held event, stops asking for one only once the reader
// took it or passed it; an event sminos no longer lists is forgotten. A start that failed and launched nothing is tried
// again on START_RETRIES_MS and passed after the last; a retry is armed only for a session the reader still runs, and
// is cancelled once its session is one the reader will not run.
//
// A release of the spine is announced before the seam waits (`quiesce`): no trigger is admitted, every timer is
// cancelled, and a start that has not called `acquire` ends at once. Once `acquire` is called its answer is waited for.
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import { readRecordedRoute } from '@shared/engine/route';
import type { AcquireOutcome } from '@shared/sessions/setup';
import { heldKey, readHeld, watchHeld, type HeldEntry, type HeldTaken } from '../sheet/held';
import { START_RETRIES_MS } from '../sheet/owed';
import type { Work } from '../work';

export interface HeldReaderClock {
  after(ms: number, run: () => void): () => void;
}

export interface HeldReaderDeps {
  home: Promise<string | null>; // the sminos home MAWS's readers read (null: none, and nothing is watched)
  watch?: (home: string, onChange: () => void) => { close(): void }; // the tests' seam; defaults to watchHeld
  read?: (home: string) => Promise<HeldEntry[] | null>; // the tests' seam; defaults to readHeld
  sessions: {
    byEngineId(session: string): SessionRecord | null;
    onChange(listener: (appSessionId: AppSessionId) => void): () => void;
    acquire(appSessionId: AppSessionId, reason: 'resume', options: { requireEmptyMessage: true }, bound: { engineSessionId: string; heldMail: true; onLaunched: () => void }): Promise<AcquireOutcome>;
    // the session service's word that a message retained for a session was let go with no change to its record ("Back to
    // editing"): a start refused for it may be tried again (the board waker's seam, ../task-board/waker.ts)
    onMessageCleared?(listener: (appSessionId: AppSessionId) => void): () => void;
  };
  taken?: { read(): Promise<HeldTaken>; write(taken: HeldTaken): Promise<void> }; // what it took, kept for mawsd's watch and the next load
  host: { want?(): Promise<void> };
  work: Work; // the root's: every pass is tracked by it
  clock?: HeldReaderClock;
  log(line: string): void;
}

export interface HeldReader {
  quiesce(): void;
  stop(): void;
  idle(): Promise<void>; // the tests' wait: no pass running
}

const QUIET = Symbol('quiet');

const realClock: HeldReaderClock = {
  after: (ms, run) => {
    const timer = setTimeout(run, ms);
    timer.unref?.();
    return () => clearTimeout(timer);
  },
};

export const STARTS_PER_EVENT = 2; // the processes launched per event: one, and one more for one that ended before sminos delivered

// A failed start: how many failed, the retry armed (null once it came, or after the last rung)
interface Attempt {
  failures: number;
  cancel: (() => void) | null;
}

export function startHeldReader(deps: HeldReaderDeps): HeldReader {
  const clock = deps.clock ?? realClock;
  const read = deps.read ?? readHeld;
  const log = (line: string) => deps.log(`[held reader] ${line}`);

  const started = new Map<string, number>(); // the processes each held event launched (heldKey), from earlier loads too
  const passed = new Set<string>(); // the held events judged nothing to start for, as the last pass judged them
  const refused = new Set<AppSessionId>(); // refused until the person acts (its record changes)
  const attempts = new Map<string, Attempt>(); // by engine session
  const watched = new Set<AppSessionId>(); // the sessions the last pass left listed: a change of their record asks a pass
  let listedKeys = new Set<string>(); // the events the last read listed: what is kept is pruned to them
  let writing: Promise<void> = Promise.resolve();
  let kept: string | null = null; // what the load read, or was last handed to the write, serialized: an unchanged record is not written again
  const quietWaiters = new Set<() => void>();
  let home: string | null = null;
  let watcher: { close(): void } | null = null;
  let quiesced = false;
  let stopped = false;
  let running: Promise<void> | null = null;
  let owed = false;

  const active = () => !quiesced && !stopped;

  // An await raced against the release's notice
  function race<T>(promise: Promise<T>): Promise<T | typeof QUIET> {
    if (!active()) {
      promise.catch(() => {});
      return Promise.resolve(QUIET);
    }
    return new Promise<T | typeof QUIET>((resolve, reject) => {
      const quiet = () => resolve(QUIET);
      quietWaiters.add(quiet);
      promise.then(
        (value) => (quietWaiters.delete(quiet), resolve(value)),
        (error: unknown) => (quietWaiters.delete(quiet), reject(error)),
      );
    });
  }

  function request(): void {
    if (!active() || home === null) return;
    if (running) {
      owed = true;
      return;
    }
    running = deps.work
      .track(
        (async () => {
          do {
            owed = false;
            try {
              await pass();
            } catch (error) {
              log(`a pass failed: ${messageOf(error)}`);
            }
          } while (owed && active());
        })(),
      )
      .finally(() => {
        running = null;
      });
  }

  // Each listed session's events (by heldKey), in the listing's order (by when each was owed)
  async function listing(): Promise<Map<string, string[]> | typeof QUIET | null> {
    const entries = await race(read(home!));
    if (entries === QUIET || !active()) return QUIET;
    if (entries === null) {
      log('the listing cannot be read; nothing is started from it');
      return null;
    }
    const bySession = new Map<string, string[]>();
    for (const entry of entries) bySession.set(entry.session, [...(bySession.get(entry.session) ?? []), heldKey(entry)]);
    return bySession;
  }

  // The record, read now: one MAWS runs under that very engine session (in the index under it, not archived, launched by
  // MAWS), or null. The index resolves a superseded id to the session that went on; that one is not the one held for.
  function runnable(session: string): SessionRecord | null {
    const record = deps.sessions.byEngineId(session);
    if (record === null || record.engineSessionId !== session || record.archived || readRecordedRoute(record.gateway) === null) return null;
    return record;
  }

  // Whether `keys` of a session authorize a start now (everything that needs no host)
  function due(session: string, keys: readonly string[]): AppSessionId | null {
    const record = runnable(session);
    if (record === null || record.holder.kind !== 'none' || refused.has(record.appId)) return null;
    if (attempts.get(session)?.cancel != null) return null; // a retry is armed
    return keys.some((key) => (started.get(key) ?? 0) < STARTS_PER_EVENT) ? record.appId : null;
  }

  // What the pass makes of a session's events no start took, for the record kept: passed where it starts nothing for
  // them now (not a session it runs, running already, refused, its failed starts' ladder run out), a retry armed is not
  function judged(session: string, keys: readonly string[]): void {
    const record = runnable(session);
    const attempt = attempts.get(session);
    const exhausted = attempt !== undefined && attempt.cancel === null && attempt.failures >= START_RETRIES_MS.length;
    const nothing = attempt?.cancel == null && (record === null || record.holder.kind !== 'none' || refused.has(record.appId) || exhausted);
    for (const key of keys) {
      if (nothing && !started.has(key)) passed.add(key);
      else passed.delete(key);
    }
  }

  // The record kept, pruned to the events listed, written after every change, one write after another
  function keep(): void {
    if (deps.taken === undefined) return;
    const taken: HeldTaken = { started: Object.fromEntries([...started].filter(([key]) => listedKeys.has(key))), passed: [...passed].filter((key) => listedKeys.has(key)) };
    const serialized = JSON.stringify(taken);
    if (serialized === kept) return;
    kept = serialized;
    const write = deps.taken.write.bind(deps.taken);
    writing = writing.then(() => write(taken)).catch((error: unknown) => {
      kept = null; // written again at the next change
      log(`what it took was not kept: ${messageOf(error)}`);
    });
  }

  async function pass(): Promise<void> {
    const listed = await listing();
    if (listed === QUIET || listed === null) return;
    listedKeys = new Set([...listed.values()].flat());
    for (const key of [...started.keys()]) if (!listedKeys.has(key)) started.delete(key); // delivered, or no longer held
    for (const key of [...passed]) if (!listedKeys.has(key)) passed.delete(key);
    watched.clear();
    for (const session of listed.keys()) {
      const record = runnable(session);
      if (record !== null) watched.add(record.appId);
    }
    for (const [session, attempt] of [...attempts]) {
      if (listed.has(session)) continue;
      attempt.cancel?.();
      attempts.delete(session);
    }
    for (const [session, keys] of listed) judged(session, keys);
    keep();
    for (const [session, keys] of listed) {
      if (!active()) return;
      if (due(session, keys) !== null) await start(session);
    }
  }

  async function start(session: string): Promise<void> {
    // the host, then everything again: the listing, the record and the keys, with the call
    if (deps.host.want !== undefined) {
      try {
        if ((await race(deps.host.want())) === QUIET) return;
      } catch (error) {
        return failed(session, `no engine host came: ${messageOf(error)}`);
      }
    }
    if (!active()) return;
    const again = await listing();
    if (again === QUIET || again === null || !active()) return;
    const keys = again.get(session) ?? [];
    const appSessionId = due(session, keys);
    if (appSessionId === null) return;
    let launches = 0; // the processes this start launched, counted against each of its events however it ends
    const counted = () => {
      if (launches > 0) for (const key of keys) started.set(key, (started.get(key) ?? 0) + launches);
    };
    let outcome: AcquireOutcome;
    try {
      outcome = await deps.sessions.acquire(appSessionId, 'resume', { requireEmptyMessage: true }, { engineSessionId: session, heldMail: true, onLaunched: () => void (launches += 1) });
    } catch (error) {
      counted();
      return launches > 0 ? launchedAndFailed(session, `the acquisition failed: ${messageOf(error)}`, keys) : failed(session, `the acquisition failed: ${messageOf(error)}`, keys);
    }
    if (stopped) return;
    counted();
    switch (outcome.status) {
      case 'ready':
        attempts.get(session)?.cancel?.();
        attempts.delete(session);
        judged(session, keys);
        keep();
        log(`${appSessionId}: ${launches > 0 ? 'started' : 'up already'} for what sminos holds for it (${keys.length} held)`);
        return;
      case 'relay_unreachable':
      case 'failed': {
        const why = outcome.status === 'failed' ? outcome.message : 'the relay is unreachable';
        return launches > 0 ? launchedAndFailed(session, why, keys) : failed(session, why, keys);
      }
      default:
        // refused (a message the person left waiting, a busy session, another engine session now), needs_trust,
        // missing_directory, archived, invalid, held: judged again once its record changes
        refused.add(appSessionId);
        judged(session, keys);
        keep();
        log(`${appSessionId}: not started (${outcome.status}${'message' in outcome ? `: ${String(outcome.message)}` : ''}); judged again when it changes`);
    }
  }

  // A start that failed after it launched a process (counted already): no rung of the ladder, which is for a start that
  // launched nothing; the process's end is a change of its record, and the next pass judges the event again
  function launchedAndFailed(session: string, why: string, keys: readonly string[]): void {
    attempts.get(session)?.cancel?.();
    attempts.delete(session);
    judged(session, keys);
    keep();
    log(`${session}: its process failed (${why}); judged again when it changes`);
  }

  // A failed start that launched nothing: a pass after the next of START_RETRIES_MS; after the last, passed, and tried at
  // the next change. A session the reader no longer runs (archived, moved on, up, refused meanwhile) gets no retry.
  function failed(session: string, why: string, keys: readonly string[] = []): void {
    const attempt = attempts.get(session) ?? { failures: 0, cancel: null };
    attempts.set(session, attempt);
    attempt.cancel?.();
    attempt.cancel = null;
    if (!active()) return;
    const record = runnable(session);
    if (record === null || record.holder.kind !== 'none' || refused.has(record.appId)) {
      attempts.delete(session);
      judged(session, keys);
      keep();
      return log(`${session}: not started (${why}); no longer one to start, judged again when it changes`);
    }
    if (attempt.failures >= START_RETRIES_MS.length) {
      judged(session, keys);
      keep();
      return log(`${session}: not started (${why}); tried again at the next change`);
    }
    const wait = START_RETRIES_MS[attempt.failures]!;
    attempt.failures += 1;
    log(`${session}: not started (${why}); tried again in ${wait / 1000} s`);
    attempt.cancel = clock.after(wait, () => {
      attempt.cancel = null;
      request();
    });
  }

  // A change of a record: a refusal the person may have acted on, a session the last pass left listed; and a retry armed
  // for a session the reader will no longer run (archived, moved on) is cancelled, its events passed
  const offChange = deps.sessions.onChange((appSessionId) => {
    const cleared = refused.delete(appSessionId);
    let dropped = false;
    for (const [session, attempt] of [...attempts]) {
      if (attempt.cancel === null || runnable(session) !== null) continue;
      attempt.cancel();
      attempts.delete(session);
      dropped = true;
    }
    if (cleared || dropped || watched.has(appSessionId)) request();
  });
  // a message the person left waiting let go (the L4 panel's scalpel-1#3): its refusal is judged again, as at a change
  const offCleared =
    deps.sessions.onMessageCleared?.((appSessionId) => {
      if (refused.delete(appSessionId)) request();
    }) ?? (() => {});

  // the home's wait is no work of the root's (the engine's environment can be read long after the load): a release
  // meanwhile leaves it to find the reader stopped
  let starting: Promise<void> | null = Promise.all([deps.home, (deps.taken?.read() ?? Promise.resolve({ started: {}, passed: [] })).catch(() => ({ started: {}, passed: [] }))])
    .then(([found, taken]) => {
      for (const [key, count] of Object.entries(taken.started)) started.set(key, count);
      kept = JSON.stringify({ started: taken.started, passed: taken.passed }); // as read: a pass that changes nothing writes nothing (the L4 panel's scalpel-2#10)
      if (found === null || !active()) return;
      home = found;
      watcher = (deps.watch ?? watchHeld)(found, () => request());
      request(); // what was held before the spine loaded
    })
    .catch((error: unknown) => log(`the listing is not watched: ${messageOf(error)}`))
    .finally(() => (starting = null));

  function quiesce(): void {
    if (quiesced) return;
    quiesced = true;
    for (const quiet of [...quietWaiters]) quiet();
    quietWaiters.clear();
    for (const attempt of attempts.values()) attempt.cancel?.();
    attempts.clear();
  }

  return {
    quiesce,
    stop() {
      quiesce();
      stopped = true;
      offChange();
      offCleared();
      watcher?.close();
      watcher = null;
    },
    async idle() {
      for (;;) {
        const now = starting ?? running;
        if (now === null) break;
        await now.catch(() => {});
      }
      await writing;
    },
  };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
