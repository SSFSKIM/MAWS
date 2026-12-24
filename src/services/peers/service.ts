// The machine's listing (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §5, §11; Interfaces): the one part of
// this machine that runs `sminos list` for rows. It keeps what it read and serves main's projection across the process
// boundary (`peers.*`, ./register.ts) and, once Fleet View's FV2 is built, the endpoint's sync in process.
//
// - What it reads: the live listing, `sminos list --org --json`; and, when asked, the history, `--state retired`, at most
//   once in `historyEveryMs`. Under `--org` an S1 sminos gives each row's spawner as its `joined` would publish it now, so
//   a sminos below S1's version (`PEERS_SMINOS_FLOOR`, read from the installed plugin's manifest beside the command, never
//   by running it) is not read at all: an older one hands out unredacted local edges. Nor is a listing any of whose rows
//   lacks the `by_machine` key S1 prints on every row: another build can carry S1's number without its audience check.
// - How it runs: the command `locateCommand` finds (MAWS_SMINOS_CLI or the enabled user plugin, never the PATH), with
//   no shell, the parent session's variables removed and SMINOS_HOME set, its output bound at 32 MiB and the whole call,
//   finding the command included, at `readMs` (../task-board/cli.ts). The five failures are `not-installed`, `too-old`,
//   `failed` (a non-zero exit, a command that would not start), `timeout` and `unreadable` (not a JSON array, or past the
//   output bound). Each failure's `detail` is a fixed sentence, since it reaches a window before anything is projected;
//   the daemon's log, whose tail the repair window shows, gets only the exit code, the failure's kind and byte counts,
//   never what sminos said or an error's text. A row is read as it arrives: one with no session (a vacant seat), or a field Peers reads not of its
//   type, is skipped; every field of the rest is kept for an in-process reader (`RawRow`).
// - When it reads (§5's table, and nothing else): an ask answers from the kept listing while it is younger than
//   `freshMs` and not dirty, else reads; a dirty signal (an arrival, the stamp, a turn's end) reads whatever the kept
//   listing's age; a signal during a read queues exactly one more; a read the stamp or an arrival started is followed by
//   one more `trailingMs` after it ends (one already due for an earlier read is put back to then), unless one is already
//   queued; an arrival whose session is still in no row after that trailing read, or a read starting after it was due,
//   is read once more `arrivalMs` later; a seat of another machine whose spawner is published as null keeps a read
//   due every `withheldEveryMs` until it is published or `withheldForMs` from when it was first seen so; and a hold that
//   asks for it reads `timeMs` after the last read ended. A fresh read starts after it is asked, at once or behind the
//   one running, needs no hold and leaves nothing running.
// - Holding: nothing runs while nobody holds it (no stamp, no timer, no command but an ask's own). A read nobody awaits
//   (a signal's, a timer's) looks at the hold again just before its command starts, and starts none once it is let go;
//   one already running is ended at the last release; either way the listing stays dirty for the next ask. A hold that
//   ends a spell with none compares the stamp with the last one seen held, the next ask waiting for that, and a move
//   marks the listing dirty; an arrival heard in the spell, recent and in no kept row, is signalled then. Reads are
//   serialised, so a later read never lands before an earlier one, and each is numbered.
// - Telling: a read whose rows or outcome differ from the kept one's (a change, a failure, a recovery) is said to the
//   `onChanged` listeners.
import type { ShellSource } from '@shared/host/shell-env';
import { readFile, realpath, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { cutRow } from '@shared/peers/model';
import { locateCommand, type LocateDeps } from '../sheet/locate';
import { boardEnvironment, runBoard } from '../task-board/cli';
import { PEERS_TIMING, type PeersTiming } from './timing';
import { atLeast, PEERS_SMINOS_FLOOR } from './version';

export type ListingRead =
  | { ok: true; readAt: string; sminos: string; rows: readonly RawRow[] }
  | { ok: false; why: 'not-installed' | 'too-old' | 'failed' | 'timeout' | 'unreadable'; detail: string };
/** A row as sminos printed it, every field kept. */
export type RawRow = Readonly<Record<string, unknown>> & { session: string; local: boolean };

export interface PeersListingService {
  /** The kept listing; read first when none is kept, when it is marked dirty, or when it is over 10 seconds old. */
  listing(): Promise<ListingRead>;
  /** A read that starts after this call, at once or behind the one running; needs no hold and leaves none. */
  fresh(): Promise<ListingRead>;
  /** This machine's ended sessions the live listing leaves out; at most one read in ten minutes. */
  history(): Promise<ListingRead>;
  /** Marks the listing dirty: the next read starts now, or when the running one ends. `arrival`: §5's two follow-up reads. */
  dirty(why: 'turn-ended' | 'arrival' | 'asked', session?: string): void;
  /** Keeps the stamp check and its reads running until the returned release. `interval`: also the time signal. */
  hold(holder: string, options?: { interval?: boolean }): () => void;
  onChanged(listener: () => void): () => void;
  stop(): void;
}

/** The tests' clock: the time, and a one-shot timer whose cancel the caller keeps. */
export interface PeersClock {
  now(): number;
  after(ms: number, run: () => void): () => void;
}

export interface PeersListingDeps {
  home: Promise<string>; // the sminos home, as the board's service gets it
  shell: ShellSource; // the login shell's environment, read at each run
  env: Record<string, string | undefined>; // MAWS's own (MAWS_SMINOS_CLI is read from it)
  configHome: Promise<string>; // the engine's config home, where the plugin's installation is read
  locate?: Pick<LocateDeps, 'underTest' | 'systemRoot'>; // the tests' seam: the locator's own
  timing?: Partial<PeersTiming>;
  clock?: PeersClock;
  /** The daemon's log: what a failed run said, which no window is told. */
  log?: (line: string) => void;
  // the tests' seams: one run of the command for `args` (its outcome as the service reads it; null for one `abort`
  // ended), and the stamp
  read?: (args: readonly string[], abort: AbortSignal) => Promise<ListingRead | null>;
  stamp?: (home: string) => Promise<string>;
}

const LIVE = ['list', '--org', '--json'] as const;
const HISTORY = ['list', '--org', '--state', 'retired', '--json'] as const;

// Each a sentence the tool can show under "Peers could not be read", holding no path.
const DETAIL = {
  notInstalled: 'No sminos is installed and enabled for this user, and MAWS_SMINOS_CLI names none.',
  notStarted: 'The sminos command could not be started.',
  tooOld: `Peers needs sminos ${PEERS_SMINOS_FLOOR} or newer.`,
  notS1: `This sminos does not print the listing Peers reads; Peers needs sminos ${PEERS_SMINOS_FLOOR} or newer as released.`,
  noVersion: 'MAWS could not read the installed sminos’s version.',
  noHome: 'MAWS could not find the sminos home or the login shell’s environment.',
  timeout: 'sminos did not answer in time.',
  notArray: 'sminos answered the listing in a form MAWS does not read.',
  tooLarge: 'The listing is too large to read here.',
  failed: (code: number | null) => `sminos could not list the sessions${code === null ? '' : ` (exit ${code})`}.`,
  threw: 'MAWS could not run sminos.',
  stopped: 'The listing is not served now.',
} as const;

const REAL_CLOCK: PeersClock = {
  now: () => Date.now(),
  after(ms, run) {
    const timer = setTimeout(run, ms);
    timer.unref();
    return () => clearTimeout(timer);
  },
};

/** The `stat` identity of `<home>/session-records`; `-` where there is none, so a missing directory never moves. */
export async function recordsStamp(home: string): Promise<string> {
  const st = await stat(join(home, 'session-records'), { bigint: true }).catch(() => null);
  return st === null ? '-' : `${st.ino}:${st.mtimeNs}:${st.ctimeNs}`;
}

/** The version the installed plugin's manifest states, beside the launcher (`<plugin>/bin/sminos`); null where none reads. */
export async function pluginVersion(command: string): Promise<string | null> {
  try {
    const launcher = await realpath(command);
    const manifest = JSON.parse(await readFile(join(dirname(dirname(launcher)), '.claude-plugin', 'plugin.json'), 'utf8')) as { version?: unknown };
    return typeof manifest.version === 'string' ? manifest.version : null;
  } catch {
    return null;
  }
}

type Cause = 'ask' | 'fresh' | 'signal' | 'stamp' | 'arrival' | 'turn' | 'time' | 'trailing' | 'follow' | 'withheld';
type Queued = { promise: Promise<ListingRead>; settle(read: ListingRead): void; causes: Set<Cause>; awaited: boolean };

const signatureOf = (read: ListingRead): string => (read.ok ? `ok\0${read.sminos}\0${JSON.stringify(read.rows)}` : `no\0${read.why}\0${read.detail}`);

export function createPeersListingService(deps: PeersListingDeps): PeersListingService {
  const timing: PeersTiming = { ...PEERS_TIMING, ...deps.timing };
  const clock = deps.clock ?? REAL_CLOCK;
  const stampOf = deps.stamp ?? recordsStamp;
  const log = deps.log ?? (() => {});
  for (const input of [deps.home, deps.configHome]) input.catch(() => {}); // each awaited only when a read runs
  let stopped = false;

  // ---- one run of the command ----

  /** One run; null where `mayRun` said no just before the command would have started, or `abort` ended it. */
  async function runCommand(args: readonly string[], mayRun: () => boolean, abort: AbortSignal): Promise<ListingRead | null> {
    const deadline = Date.now() + timing.readMs;
    const inputs = await Promise.all([deps.shell.read(), deps.configHome, deps.home]).catch(() => null);
    if (inputs === null) return { ok: false, why: 'failed', detail: DETAIL.noHome };
    const [shell, configHome, home] = inputs;
    const env = boardEnvironment(shell);
    const found = await locateCommand({ env: deps.env, shell: env, configHome, ...deps.locate });
    if ('reason' in found || (await stat(found.path).catch(() => null)) === null) return { ok: false, why: 'not-installed', detail: DETAIL.notInstalled };
    const version = await pluginVersion(found.path);
    if (version === null) return { ok: false, why: 'too-old', detail: DETAIL.noVersion };
    if (!atLeast(version, PEERS_SMINOS_FLOOR)) return { ok: false, why: 'too-old', detail: DETAIL.tooOld };
    const left = deadline - Date.now();
    if (left <= 0) return { ok: false, why: 'timeout', detail: DETAIL.timeout };
    if (!mayRun()) return null;
    const ran = await runBoard({ path: found.path, env: { ...env, SMINOS_HOME: home } }, args, '', left, undefined, abort);
    if (ran.started && ran.aborted === true) return null;
    if (!ran.started) return { ok: false, why: 'failed', detail: DETAIL.notStarted };
    if (ran.timedOut) return { ok: false, why: 'timeout', detail: DETAIL.timeout };
    if (ran.overflowed) return { ok: false, why: 'unreadable', detail: DETAIL.tooLarge };
    if (ran.code !== 0) {
      log(`peers: \`sminos ${args.join(' ')}\` failed: ${ran.code === null ? 'no exit code' : `exit ${ran.code}`}, ${Buffer.byteLength(ran.stderr)} bytes on stderr`);
      return { ok: false, why: 'failed', detail: DETAIL.failed(ran.code) };
    }
    let printed: unknown;
    try {
      printed = JSON.parse(ran.stdout) as unknown;
    } catch {
      printed = undefined;
    }
    if (!Array.isArray(printed)) return { ok: false, why: 'unreadable', detail: DETAIL.notArray };
    const rows = printed.filter((row): row is RawRow => cutRow(row) !== null);
    if (rows.some((row) => !('by_machine' in row))) return { ok: false, why: 'too-old', detail: DETAIL.notS1 };
    return { ok: true, readAt: new Date().toISOString(), sminos: version, rows };
  }

  const read = async (args: readonly string[], mayRun: () => boolean, abort: AbortSignal = new AbortController().signal): Promise<ListingRead | null> => {
    if (stopped) return { ok: false, why: 'failed', detail: DETAIL.stopped };
    try {
      if (deps.read === undefined) return await runCommand(args, mayRun, abort);
      return mayRun() ? await deps.read(args, abort) : null;
    } catch (error) {
      log(`peers: \`sminos ${args.join(' ')}\` could not be run (${error instanceof Error ? error.name : typeof error})`);
      return { ok: false, why: 'failed', detail: DETAIL.threw };
    }
  };

  // ---- the live listing's state ----

  let kept: { read: ListingRead; at: number; signature: string } | null = null;
  let dirtyMark = false;
  let nextId = 0;
  let running: { id: number; startedAt: number; promise: Promise<ListingRead>; causes: Set<Cause>; abort: AbortController } | null = null;
  let queued: Queued | null = null;
  const holds = new Map<string, { interval: boolean }>();
  const changedListeners = new Set<() => void>();
  const held = () => holds.size > 0 && !stopped;

  // timers, each cancelled at the last release
  let stampTimer: (() => void) | null = null;
  let lastStamp: string | null = null;
  let stamping = false;
  let timeTimer: (() => void) | null = null;
  let trailingTimer: (() => void) | null = null;
  let withheldTimer: (() => void) | null = null;
  const followTimers = new Set<() => void>();
  // an arrival's follow-ups: stage 1 waits for the read the arrival started, 2 for the trailing one, 3 for the one
  // `arrivalMs` later; `after` is the first read id that answers the stage, and `notBefore` the earliest start time of
  // a read that answers stage 2 (when the trailing read is due), so a read that happens to run sooner stands in for none
  const arrivals = new Map<string, { stage: 1 | 2 | 3; after: number; notBefore: number }>();
  // an arrival heard while nobody held the service, by when: the next hold replays it (a `mawsd` that streams again
  // can be handed main's held signals before main's hold), within the span an arrival's follow-ups last
  const unheldArrivals = new Map<string, number>();
  const arrivalSpan = () => timing.trailingMs + timing.arrivalMs;
  const withheldSince = new Map<string, number>(); // a seat of another machine with a null spawner, by when first seen so

  /** An ask or a fresh read runs for whoever awaits it; any other only while the service is held. */
  const awaited = (causes: Set<Cause>) => causes.has('ask') || causes.has('fresh');

  function start(causes: Set<Cause>): Promise<ListingRead> {
    const id = ++nextId;
    dirtyMark = false;
    const abort = new AbortController(); // the last release ends a read nobody awaits (`quiet`)
    const startedAt = clock.now();
    const mayRun = () => !abort.signal.aborted && (held() || awaited(causes));
    const promise = read(LIVE, mayRun, abort.signal).then((answer): ListingRead => {
      if (answer === null) {
        dropped();
        return kept?.read ?? { ok: false, why: 'failed', detail: DETAIL.stopped }; // nobody awaits it
      }
      finished(id, startedAt, causes, answer);
      return answer;
    });
    running = { id, startedAt, promise, causes, abort };
    return promise;
  }

  function enqueue(cause: Cause, awaited: boolean): Promise<ListingRead> {
    if (queued === null) {
      let settle!: (read: ListingRead) => void;
      const promise = new Promise<ListingRead>((resolve) => (settle = resolve));
      queued = { promise, settle, causes: new Set(), awaited: false };
    }
    queued.causes.add(cause);
    queued.awaited ||= awaited;
    return queued.promise;
  }

  /** A read now, or one more behind the one running. */
  function request(cause: Cause, awaited = false): Promise<ListingRead> {
    return running === null ? start(new Set([cause])) : enqueue(cause, awaited);
  }

  /** A dirty signal: always a read while held (§5); unheld, the next ask reads. */
  function signal(cause: Cause): void {
    dirtyMark = true;
    if (held()) void request(cause);
  }

  function finished(id: number, startedAt: number, causes: Set<Cause>, answer: ListingRead): void {
    running = null;
    const signature = signatureOf(answer);
    const changed = kept === null || kept.signature !== signature;
    kept = { read: answer, at: clock.now(), signature };
    if (held()) followUps(id, startedAt, causes, answer);
    next();
    if (changed && !stopped) for (const listener of [...changedListeners]) listener();
  }

  /** A read whose command was not started: the kept listing stays, and is dirty for the next ask. */
  function dropped(): void {
    running = null;
    dirtyMark = true;
    next();
  }

  function next(): void {
    const waiting = queued;
    queued = null;
    if (waiting === null) return;
    if (held() || waiting.awaited) void start(waiting.causes).then(waiting.settle);
    else dirtyMark = true; // nobody holds it and nobody waits: the next ask reads
  }

  function followUps(id: number, startedAt: number, causes: Set<Cause>, answer: ListingRead): void {
    // the trailing read is due `trailingMs` after the last such read: one still pending for an earlier read is put back
    // to then, not left to stand in early for this one
    let trailingDue = 0; // where a queued read stands in, it answers stage 2 whenever it starts
    if ((causes.has('stamp') || causes.has('arrival')) && queued === null) {
      trailingTimer?.();
      trailingDue = clock.now() + timing.trailingMs;
      trailingTimer = clock.after(timing.trailingMs, () => {
        trailingTimer = null;
        if (held()) void request('trailing');
      });
    }
    const sessions = answer.ok ? new Set(answer.rows.map((row) => row.session)) : new Set<string>();
    for (const [session, arrival] of [...arrivals]) {
      if (id < arrival.after || startedAt < arrival.notBefore) continue;
      if (arrival.stage === 1) arrivals.set(session, { stage: 2, after: id + 1, notBefore: trailingDue });
      else if (arrival.stage === 3 || sessions.has(session)) arrivals.delete(session);
      else {
        arrivals.set(session, { stage: 3, after: id + 1, notBefore: 0 });
        const cancel = clock.after(timing.arrivalMs, () => {
          followTimers.delete(cancel);
          if (held()) void request('follow');
        });
        followTimers.add(cancel);
      }
    }
    if (answer.ok) {
      const now = clock.now();
      const nulled = new Set<string>();
      for (const row of answer.rows) {
        const origin = row.origin as { spawnerSession?: unknown } | null | undefined;
        if (row.local || row.kind !== 'seat' || origin === null || typeof origin !== 'object' || !('spawnerSession' in origin) || origin.spawnerSession !== null) continue;
        nulled.add(row.session);
        if (!withheldSince.has(row.session)) withheldSince.set(row.session, now);
      }
      for (const session of [...withheldSince.keys()]) if (!nulled.has(session)) withheldSince.delete(session);
    }
    const watching = [...withheldSince.values()].some((since) => clock.now() - since < timing.withheldForMs);
    if (watching && withheldTimer === null) {
      withheldTimer = clock.after(timing.withheldEveryMs, () => {
        withheldTimer = null;
        if (held()) void request('withheld');
      });
    }
    if ([...holds.values()].some((hold) => hold.interval)) {
      timeTimer?.();
      timeTimer = clock.after(timing.timeMs, () => {
        timeTimer = null;
        if (held()) void request('time');
      });
    }
  }

  /**
   * `reheld`: the check at a hold that ends a spell with none, whose stamp is compared with the last one seen held. A move
   * there was made while nobody looked, so the kept listing is marked dirty for the next ask, unless a read has started
   * since the hold (`readsAtHold`), which saw it.
   */
  async function checkStamp(reheld?: { readsAtHold: number }): Promise<void> {
    if (!held() || stamping) return;
    stamping = true;
    try {
      const home = await deps.home.catch(() => null);
      const now = home === null ? '?' : await stampOf(home);
      if (!held()) return;
      if (lastStamp !== null && now !== lastStamp) {
        if (reheld === undefined) signal('stamp');
        else if (nextId === reheld.readsAtHold) dirtyMark = true;
      }
      lastStamp = now;
    } finally {
      stamping = false;
    }
  }

  function tick(): void {
    stampTimer = clock.after(timing.stampMs, () => {
      void checkStamp();
      if (held()) tick();
    });
  }

  /**
   * The last release: every timer cancelled, and a running read nobody awaits ended, its listing left dirty for the next
   * ask; an ask's or a fresh read's runs to its end. The last stamp seen is kept for the next hold to compare with.
   */
  function quiet(): void {
    for (const cancel of [stampTimer, timeTimer, trailingTimer, withheldTimer, ...followTimers]) cancel?.();
    stampTimer = timeTimer = trailingTimer = withheldTimer = null;
    followTimers.clear();
    arrivals.clear();
    withheldSince.clear();
    if (running !== null && !awaited(running.causes)) {
      dirtyMark = true; // and so no ask joins the read being ended
      running.abort.abort();
    }
  }

  /** The kept listing waits for the stamp check a hold that ends a spell with none makes (`checkStamp`'s `reheld`). */
  let rechecking: Promise<void> | null = null;

  /** At a hold that ends a spell with none: an arrival heard meanwhile, recent and in no kept row, is signalled now. */
  function replayArrivals(): void {
    const now = clock.now();
    const listed = kept?.read.ok === true ? new Set(kept.read.rows.map((row) => row.session)) : new Set<string>();
    const replayed = [...unheldArrivals].filter(([session, at]) => now - at < arrivalSpan() && !listed.has(session)).map(([session]) => session);
    unheldArrivals.clear();
    if (replayed.length === 0) return;
    for (const session of replayed) arrivals.set(session, { stage: 1, after: nextId + 1, notBefore: 0 });
    signal('arrival');
  }

  // ---- the history ----

  let history: { read: ListingRead; at: number } | null = null;
  let historyRunning: Promise<ListingRead> | null = null;
  let historyEpoch = 0; // moves as the login shell answers: a failure of a read begun before it is not kept

  function listing(): Promise<ListingRead> {
    if (rechecking !== null) return rechecking.then(listing);
    if (kept !== null && !dirtyMark && clock.now() - kept.at < timing.freshMs) return Promise.resolve(kept.read);
    if (queued !== null) return enqueue('ask', true);
    if (running !== null && !dirtyMark) {
      running.causes.add('ask'); // it runs now whatever becomes of the hold
      return running.promise;
    }
    return request('ask', true);
  }

  // what failed without the shell's own PATH is read again, the history kept for ten minutes included
  const offShell = deps.shell.onAnswer(() => {
    historyEpoch += 1;
    if (history?.read.ok === false) history = null;
    if (kept === null || !kept.read.ok) signal('signal');
  });

  return {
    listing,

    fresh() {
      return request('fresh', true);
    },

    history() {
      if (history !== null && clock.now() - history.at < timing.historyEveryMs) return Promise.resolve(history.read);
      if (historyRunning !== null) return historyRunning;
      const epoch = historyEpoch;
      const current = read(HISTORY, () => true).then((answer) => {
        historyRunning = null;
        const settled = answer ?? { ok: false as const, why: 'failed' as const, detail: DETAIL.stopped }; // an ask's own read always runs
        if (settled.ok || epoch === historyEpoch) history = { read: settled, at: clock.now() }; // a failure too: a failing history read is not run again per ask
        return settled;
      });
      historyRunning = current;
      return current;
    },

    dirty(why, session) {
      if (why === 'arrival' && session !== undefined) {
        if (held()) arrivals.set(session, { stage: 1, after: nextId + 1, notBefore: 0 }); // the read it starts, or the one queued behind the running one
        else {
          const now = clock.now();
          for (const [other, at] of [...unheldArrivals]) if (now - at >= arrivalSpan()) unheldArrivals.delete(other);
          unheldArrivals.set(session, now);
        }
      }
      signal(why === 'arrival' ? 'arrival' : why === 'turn-ended' ? 'turn' : 'signal');
    },

    hold(holder, options = {}) {
      if (stopped) return () => {};
      const first = holds.size === 0;
      const hold = { interval: options.interval === true };
      holds.set(holder, hold);
      if (first) {
        // the stamp's baseline, compared with the last seen held: a move from here is a signal
        const check = checkStamp({ readsAtHold: nextId }).catch(() => {});
        rechecking = check;
        void check.then(() => {
          if (rechecking === check) rechecking = null;
        });
        tick();
        replayArrivals();
      }
      if (hold.interval && timeTimer === null) {
        timeTimer = clock.after(timing.timeMs, () => {
          timeTimer = null;
          if (held()) void request('time');
        });
      }
      return () => {
        if (holds.get(holder) !== hold) return;
        holds.delete(holder);
        if (holds.size === 0) quiet();
        else if (![...holds.values()].some((other) => other.interval)) {
          timeTimer?.();
          timeTimer = null;
        }
      };
    },

    onChanged(listener) {
      changedListeners.add(listener);
      return () => void changedListeners.delete(listener);
    },

    stop() {
      stopped = true;
      offShell();
      holds.clear();
      quiet();
      changedListeners.clear();
    },
  };
}
