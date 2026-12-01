// The waker (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md, "When MAWS starts a session" and §20; Q14 to
// Q19, Q22, Q23): the spine's part that brings up a MAWS-run session an act of the owner's asked to wake, and has the
// door tell it. It is the question sheet's teller's sibling (src/services/sheet/owed.ts), and keeps its shape: one pass at
// a time, everything that needs no host before the statement of need, everything read again after it, the holder read in
// the same synchronous stretch as the acquisition, a stop checked after every await.
//
// It causes two things and nothing else: a launch (`acquire`, nothing sent) and `tell` lines through the door. MAWS
// writes nothing into a session: the door reopens the sending of the outcomes a `tell` names, and sminos delivers the
// board's ordinary notice to the target as it stands. It marks nothing `shown`, claims no operation of the engine host
// and hears no event of a session.
//
// Two tests (Q14). An outcome is owed a telling while it asked for a wake, is a MAWS-run session's, was sent nothing,
// was not retold, and is less than WAKE.horizonMs old: a target found running is told with no launch. An owed outcome
// authorizes a launch only when its target is `gone`, its key has brought no session up in this load (`launched`, never
// cleared), and the session is not held by `preflight`, `waiting` or an attempt still on its ladder. The keys of a
// telling are taken at the read before the launch, never read again from `waiting` for the session just started: the
// launch's own start hook marks them shown meanwhile, which changes nothing of what is owed (the set's version 5).
//
// A telling's lines are prepared once, each under a key minted then, as `lineText` writes it. A line's result is its
// own: unknown, it is the same bytes again, kept across its session going away until delivery resumes; a refusal the
// door kept (`not-running`, `not-addressable`) is a fresh line under a new key for those of its keys still owed, on that
// line's own ladder.
//
// A release is announced before the seam waits (`quiesce`, through `SpineRoot.releasing`, HR4): no trigger is admitted,
// every timer is cancelled, and a start that has not called `acquire` ends at once without waiting for what it stood
// on. Once `acquire` is called its answer is waited for, and after a `ready` the telling's first call. Every pass runs
// in the root's `Work`, so the index is not closed under a start the seam waited for.
import { randomUUID } from 'node:crypto';
import { OWN_ENTRYPOINT } from '@shared/engine/entrypoint';
import { readRecordedRoute } from '@shared/engine/route';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { AcquireOutcome } from '@shared/sessions/setup';
import { BOARD_ACT_MAX, lineText, TELL_KEYS_MAX, tellLine } from '@shared/task-board/lines';
import type { BoardTellResult, BoardUnreadable, BoardWaiting } from '@shared/task-board/model';
import { PENDING_MESSAGE_REFUSAL } from '../sessions/start-guards';
import { lastEntrypoint } from '../sheet/last-writer';
import { START_RETRIES_MS } from '../sheet/owed';
import type { Work } from '../work';
import type { TaskBoardService } from './service';
import { BOARD_WATCH, type BoardWatch } from './watch';

export const WAKE = { horizonMs: 3 * 24 * 3_600_000, recheckMs: 600_000, tellAgainMs: [2_000, 5_000, 15_000], doorAgainMs: 2_000, setVersion: 5 } as const;
export const BOARD_WAKE_DEFAULT_ON = true; // on since M5's live run passed (Q18; 2026-12-01, a4a2a3676)

const said = (value: string | undefined): boolean | null => (value === '1' ? true : value === '0' ? false : null);

/** The wake switch (Q18): `MAWS_TASK_BOARD_WAKE` `1` or `0` in the daemon's own environment, else the login shell's, else the constant. */
export async function wakeOn(env: NodeJS.ProcessEnv, login: () => Promise<Record<string, string>>): Promise<boolean> {
  const own = said(env.MAWS_TASK_BOARD_WAKE);
  if (own !== null) return own;
  const shell = await login().then((captured) => said(captured.MAWS_TASK_BOARD_WAKE), () => null);
  return shell ?? BOARD_WAKE_DEFAULT_ON;
}

export interface BoardWakerClock {
  now(): number;
  after(ms: number, run: () => void): () => void;
}

export interface BoardWakerDeps {
  board: Pick<TaskBoardService, 'waiting' | 'tell' | 'setVersion'>;
  watch: Pick<BoardWatch, 'onStamp' | 'onRead'>;
  sessions: {
    byEngineId(session: string): SessionRecord | null;
    onChange(listener: (appSessionId: AppSessionId) => void): () => void;
    transcriptOf(appSessionId: AppSessionId): Promise<string | null>; // as the teller is given it
    acquire(appSessionId: AppSessionId, reason: 'resume', options: { requireEmptyMessage: true }): Promise<AcquireOutcome>;
    // the session service's word that a message retained for a session was let go with no change to its record (as the
    // teller takes it): a start refused for it may be tried again
    onMessageCleared?(listener: (appSessionId: AppSessionId) => void): () => void;
  };
  host: {
    onWelcome(listener: () => void): () => void;
    want?(reason: 'board'): Promise<void>;
  };
  lastWriter?: (transcript: string) => Promise<string | null>; // the tests' seam; defaults to the teller's lastEntrypoint
  work: Work; // the root's: every pass is tracked by it (Q23)
  clock?: BoardWakerClock; // the tests' clock: the horizon, every retry, the recheck
  onRunning?(): void; // `running()` changed other than by quiesce or stop (the probe's answer): a read of the board carries it
  log(line: string): void;
}

export interface BoardWaker {
  running(): boolean;
  quiesce(): void;
  stop(): void;
  idle(): Promise<void>; // the tests' wait: no probe and no pass running
}

type Row = BoardWaiting['waiting'][number];

// A place on WAKE.tellAgainMs: the waits spent, the one armed, whether it came, whether the ladder ran out (the recheck
// reopens it then)
interface Ladder {
  step: number;
  timer: (() => void) | null;
  due: boolean;
  ranOut: boolean;
}
// One line of a telling: its keys, of one task, the text it is sent as under the key minted for it, and the waits its
// keys have spent on refusals the door kept (each line its own ladder)
interface Line {
  task: string;
  keys: string[];
  text: string;
  step: number;
}
// One call of the door: its lines whose result is unknown, sent again as the same bytes for as long as it is
type Call = Ladder & { lines: Line[] };
// Keys to be cut into lines under new keys: owed keys not yet asked for (`new`, sent at once), or a line's after a
// refusal the door kept, asked again on that line's ladder
type Fresh = Ladder & { task: string; keys: string[]; why: 'new' | 'not-running' | 'not-addressable' };
interface Telling {
  name: string; // the session's app id, or its engine id where the index holds none: what a log line names
  held: Set<string>; // every key it holds and has not finished with
  calls: Call[];
  fresh: Fresh[];
  // its session gone with no process of MAWS's: its unanswered lines are kept, their keys and bytes, and sent again as
  // they were once delivery resumes (a launch, or the target found running); nothing else is kept or armed meanwhile
  dormant: boolean;
}
// A failed acquisition for a session: the keys it was for, how many failed, the retry armed
interface Attempt {
  keys: Set<string>;
  failures: number;
  cancel: (() => void) | null;
  fired: boolean; // its retry came, the recheck fired it, or a welcome did: it holds nothing back
}

const QUIET = Symbol('quiet'); // what an await raced against the release's notice answers once it came
const CANNOT_START = new Set<BoardUnreadable | string>(['not-installed', 'not-runnable', 'old-sminos']); // the probe is asked again

const realClock: BoardWakerClock = {
  now: () => Date.now(),
  after: (ms, run) => {
    const timer = setTimeout(run, ms);
    timer.unref?.();
    return () => clearTimeout(timer);
  },
};

const ladder = (): Ladder => ({ step: 0, timer: null, due: false, ranOut: false });

/** Whether a row of `waiting --json` is owed a telling at `now` (the first predicate, rows 1 to 5). */
export function owedRow(row: Row, now: number): boolean {
  return row.wake && row.target.runner === 'maws' && (row.send === null || row.send.state === 'none') && (row.retold ?? null) === null && now - Date.parse(row.at) <= WAKE.horizonMs;
}

export function startBoardWaker(deps: BoardWakerDeps): BoardWaker {
  const clock = deps.clock ?? realClock;
  const lastWriter = deps.lastWriter ?? lastEntrypoint;
  const log = (line: string) => deps.log(`[board waker] ${line}`);

  const launched = new Set<string>(); // the keys an acquisition answered `ready` for: never cleared in this load (row 7)
  const asked = new Set<string>(); // `${session}\n${key}`: applied, given up, or not this session's target: asked no more in this load
  const preflight = new Map<string, AppSessionId | null>(); // by engine session: refused before any launch, or final until the person acts
  const attempts = new Map<string, Attempt>();
  const waitingMessage = new Map<string, AppSessionId>(); // refused for a message the person left waiting
  const tellings = new Map<string, Telling>();
  const watched = new Set<AppSessionId>(); // the sessions an index change can matter for: owed at the last read, or held here
  // Each session's changes heard (its index row's, a retained message let go): a refusal read under an older count is
  // not latched, since the change that would have cleared it came first
  const changes = new Map<AppSessionId, number>();
  const changesOf = (appSessionId: AppSessionId) => changes.get(appSessionId) ?? 0;

  let version: number | null = null; // the published set's version the installed command ships (the probe)
  let quiesced = false;
  let stopped = false;
  let running: Promise<void> | null = null;
  let owed = false;
  let lastPassAt = -Infinity;
  let recheck: (() => void) | null = null;
  let readPass: (() => void) | null = null; // a pass the watch's reads asked for, deferred to an interval after the last
  const idleWaiters: (() => void)[] = [];
  const quietWaiters = new Set<() => void>();

  const active = () => !quiesced && !stopped && (version ?? 0) >= WAKE.setVersion;
  const spent = (session: string, key: string) => asked.has(`${session}\n${key}`);
  const nameOf = (session: string) => deps.sessions.byEngineId(session)?.appId ?? session;

  // An await of the start before `acquire`, and of a telling's call but the first after a launch: the release's notice
  // ends it at once. Its waiter is let go when the operation settles, so nothing accumulates; the promise keeps a
  // handler either way, so a rejection that comes later is no unhandled one.
  function race<T>(promise: Promise<T>): Promise<T | typeof QUIET> {
    if (quiesced) {
      promise.catch(() => {});
      return Promise.resolve(QUIET);
    }
    return new Promise<T | typeof QUIET>((resolve, reject) => {
      const quiet = () => resolve(QUIET);
      quietWaiters.add(quiet);
      promise.then(
        (value) => {
          quietWaiters.delete(quiet);
          resolve(value);
        },
        (error: unknown) => {
          quietWaiters.delete(quiet);
          reject(error);
        },
      );
    });
  }

  // --- passes -------------------------------------------------------------------------------------------------------
  function request(): void {
    if (!active()) return;
    if (running) {
      owed = true;
      return;
    }
    running = deps.work
      .track(
        (async () => {
          do {
            owed = false;
            lastPassAt = clock.now();
            readPass?.();
            readPass = null;
            try {
              await pass();
            } catch (error) {
              log(`a pass failed: ${messageOf(error)}`);
            }
            armRecheck();
          } while (owed && active());
        })(),
      )
      .finally(() => {
        running = null;
        for (const resolve of idleWaiters.splice(0)) resolve();
      });
  }

  async function probe(): Promise<void> {
    const was = active();
    const answered = await race(deps.board.setVersion());
    if (answered === QUIET || stopped) return;
    version = answered;
    if (!active()) log(`the installed sminos ships the board's set at version ${version ?? 'unknown'}; nothing is started or told, which needs version ${WAKE.setVersion}`);
    if (active() !== was) deps.onRunning?.();
  }

  // Each session's rows owed a telling, its keys not spent, in the read's order
  function owedBySession(rows: readonly Row[], now: number): Map<string, Row[]> {
    const bySession = new Map<string, Row[]>();
    for (const row of rows) {
      if (!owedRow(row, now) || spent(row.target.session, row.key)) continue;
      const bucket = bySession.get(row.target.session);
      if (bucket === undefined) bySession.set(row.target.session, [row]);
      else bucket.push(row);
    }
    return bySession;
  }

  // 1. `waiting()`; 2. the tellings; 3. the starts, oldest first
  async function pass(): Promise<void> {
    const read = await race(deps.board.waiting());
    if (read === QUIET || !active()) return;
    if (!read.ok) {
      if (CANNOT_START.has(read.why)) await probe();
      return;
    }
    const rows = read.waiting.waiting;
    const targetOf = new Map(rows.map((row) => [row.target.session, row.target]));
    const stateOf = (session: string) => targetOf.get(session)?.state;
    // delivery can reach a session now: its target runs, a process MAWS runs (a terminal's run is not told)
    const deliverable = (session: string) => targetOf.get(session)?.state === 'running' && targetOf.get(session)?.runner === 'maws';
    const owedBy = owedBySession(rows, clock.now());

    watched.clear();
    for (const session of [...owedBy.keys(), ...tellings.keys(), ...attempts.keys(), ...waitingMessage.keys()]) {
      const appId = deps.sessions.byEngineId(session)?.appId;
      if (appId !== undefined) watched.add(appId);
    }
    // a failed attempt or a waiting message for a session that owes nothing now holds nothing back
    for (const session of [...attempts.keys()]) {
      if (owedBy.has(session)) continue;
      attempts.get(session)!.cancel?.();
      attempts.delete(session);
    }
    for (const session of [...waitingMessage.keys()]) if (!owedBy.has(session)) waitingMessage.delete(session);

    // A telling whose session the read shows gone, and that no process of MAWS's holds, or whose session a terminal
    // runs, sleeps: its unanswered lines are kept as they are, and what else it owes is in `waiting`, where `launched`
    // keeps a session it started from launching again in this load
    for (const [session, telling] of tellings) {
      if (telling.dormant) continue;
      const record = deps.sessions.byEngineId(session);
      if (targetOf.get(session)?.runner === 'terminal' || (stateOf(session) === 'gone' && (record === null || record.holder.kind === 'none'))) sleep(session, telling);
    }

    // 2. a telling with something due, and each session owed a telling or holding a sleeping one whose target runs: told,
    // with no launch
    const told = new Set<string>();
    for (const [session, telling] of tellings) if (!telling.dormant && dueIn(telling)) told.add(session);
    for (const [session, owedRows] of owedBy) if (owedRows[0]!.target.state === 'running') told.add(session);
    for (const [session, telling] of tellings) if (telling.dormant && deliverable(session)) told.add(session);
    for (const session of told) {
      if (!active()) return;
      const owedRows = owedBy.get(session) ?? [];
      await tell(session, stateOf(session) === 'running' ? owedRows : [], { afterLaunch: false, resume: deliverable(session), owed: new Set(owedRows.map((row) => row.key)) });
    }

    // 3. each session whose rows authorize a launch, ordered by its oldest such row's `seq`
    const starts: [string, number][] = [];
    for (const [session, owedRows] of owedBy) {
      const authorizing = owedRows.filter((row) => row.target.state === 'gone' && !launched.has(row.key));
      if (authorizing.length === 0 || preflight.has(session) || waitingMessage.has(session) || heldByAttempt(session, owedRows)) continue;
      starts.push([session, Math.min(...authorizing.map((row) => row.seq))]);
    }
    starts.sort((a, b) => a[1] - b[1]);
    for (const [session] of starts) {
      if (!active()) return;
      await start(session, new Set(owedBy.get(session)!.map((row) => row.key)));
    }
  }

  // Row 8's attempt: one whose retry has not come and whose keys hold every owed key of the session. A key not among
  // them begins the sequence again at once, its count afresh.
  function heldByAttempt(session: string, owedRows: Row[]): boolean {
    const attempt = attempts.get(session);
    if (attempt === undefined) return false;
    if (!owedRows.every((row) => attempt.keys.has(row.key))) {
      attempt.cancel?.();
      attempts.delete(session);
      return false;
    }
    return !attempt.fired;
  }

  // --- the start ----------------------------------------------------------------------------------------------------
  function refuse(session: string, appSessionId: AppSessionId | null, why: string): void {
    preflight.set(session, appSessionId);
    log(`${appSessionId ?? session}: not started (${why})`);
  }

  // The record, read now: there, not archived, launched by MAWS, the same app session where one is given, with no
  // process. Answers its app session, or null where the start stops (in `preflight` for a reason the person must act on).
  function recordFor(session: string, appSessionId: AppSessionId | null): AppSessionId | null {
    const record = deps.sessions.byEngineId(session);
    if (record === null) {
      refuse(session, null, 'the index holds no such session');
      return null;
    }
    if (appSessionId !== null && record.appId !== appSessionId) return null; // another record names it now
    const not = record.archived ? 'archived' : readRecordedRoute(record.gateway) === null ? 'MAWS never launched it' : null;
    if (not !== null) {
      refuse(session, record.appId, not);
      return null;
    }
    if (record.holder.kind !== 'none') return null; // a process holds it that the reader did not see yet
    return record.appId;
  }

  // MAWS the transcript's last writer, read now. Either answer stands only where no change of the session was heard
  // during the read (a terminal can write and exit before it returns): otherwise it is no answer, and the session is
  // judged again by a pass. A refusal is latched in `preflight`. Answers true, false, or QUIET.
  async function writtenByMaws(session: string, appSessionId: AppSessionId): Promise<boolean | typeof QUIET> {
    const before = changesOf(appSessionId);
    const transcript = await race(deps.sessions.transcriptOf(appSessionId));
    if (transcript === QUIET || !active()) return QUIET;
    const writer = transcript === null ? null : await race(lastWriter(transcript));
    if (writer === QUIET || !active()) return QUIET;
    if (changesOf(appSessionId) !== before) {
      request();
      return false;
    }
    if (writer === OWN_ENTRYPOINT) return true;
    refuse(session, appSessionId, transcript === null ? 'it has no transcript' : 'MAWS did not run it last');
    return false;
  }

  // `owedKeys`: the session's owed keys at the pass's read, which a failure before step c's read is for
  async function start(session: string, owedKeys: Set<string>): Promise<void> {
    // a. what needs no host
    const appSessionId = recordFor(session, null);
    if (appSessionId === null) return;
    const written = await writtenByMaws(session, appSessionId);
    if (written !== true || !active()) return; // a release's notice can land between the read's answer and this
    // b. the host
    try {
      if (deps.host.want !== undefined && (await race(deps.host.want('board'))) === QUIET) return;
    } catch (error) {
      return failed(session, owedKeys, `no engine host came: ${messageOf(error)}`);
    }
    if (!active()) return;
    // c. everything again, after the wait: the record; the owed keys, a target found running told with no launch; then,
    // after that last command's wait, the transcript's last writer; the holder once more with the call
    if (recordFor(session, appSessionId) === null) return;
    const reread = await race(deps.board.waiting());
    if (reread === QUIET || !active()) return;
    if (!reread.ok) {
      if (CANNOT_START.has(reread.why)) await probe();
      return failed(session, owedKeys, `the board could not be read again: ${reread.detail}`);
    }
    const k = owedBySession(reread.waiting.waiting, clock.now()).get(session) ?? [];
    if (k.length === 0) return;
    const keys = new Set(k.map((row) => row.key));
    if (k[0]!.target.state === 'running') return tell(session, k, { afterLaunch: false, resume: true, owed: keys });
    if (!k.some((row) => row.target.state === 'gone' && !launched.has(row.key))) return; // nothing authorizes a launch now
    if ((await writtenByMaws(session, appSessionId)) !== true) return;
    // the release's notice, and the holder once more, in the same synchronous stretch as the call
    if (!active()) return;
    const last = deps.sessions.byEngineId(session);
    if (last === null || last.appId !== appSessionId || last.archived || last.holder.kind !== 'none') return;
    // d. the launch: from here its answer is waited for, and after `ready` the telling's first call
    const before = changesOf(appSessionId);
    let outcome: AcquireOutcome;
    try {
      outcome = await deps.sessions.acquire(appSessionId, 'resume', { requireEmptyMessage: true });
    } catch (error) {
      return failed(session, keys, `the acquisition failed: ${messageOf(error)}`);
    }
    if (stopped) return;
    // a refusal to be latched, read under a change of the session heard since the call: tried again on the ladder
    const stale = changesOf(appSessionId) !== before;
    switch (outcome.status) {
      case 'ready':
        for (const key of keys) launched.add(key);
        attempts.get(session)?.cancel?.();
        attempts.delete(session);
        log(`${appSessionId}: started for ${[...keys].join(', ')}`);
        // e. the telling, with the keys taken at the read before the launch
        return tell(session, k, { afterLaunch: true, resume: true, owed: keys });
      case 'refused':
        if (outcome.reason === 'busy' && outcome.message === PENDING_MESSAGE_REFUSAL) {
          if (stale) return failed(session, keys, 'a message the person left was waiting, and was let go meanwhile');
          attempts.get(session)?.cancel?.();
          attempts.delete(session);
          waitingMessage.set(session, appSessionId);
          log(`${appSessionId}: a message the person left waits; not started`);
          return;
        }
        return failed(session, keys, `refused: ${outcome.message}`);
      case 'needs_trust':
      case 'missing_directory':
      case 'archived':
      case 'invalid':
        if (stale) return failed(session, keys, `${outcome.status}, though the session changed meanwhile`);
        return refuse(session, appSessionId, `${outcome.status}, until the person acts`);
      case 'held':
        if (stale) return failed(session, keys, 'another process held it, though the session changed meanwhile');
        return refuse(session, appSessionId, 'another process holds it');
      case 'relay_unreachable':
        return failed(session, keys, 'the relay is unreachable');
      case 'failed':
        return failed(session, keys, outcome.message);
    }
  }

  // A failed attempt for `keys`: a pass after the next of START_RETRIES_MS; after the third, at each recheck
  function failed(session: string, keys: Set<string>, why: string): void {
    // a key not among the last attempt's (an act that landed during the start) begins the count afresh
    const prior = attempts.get(session);
    if (prior !== undefined && [...keys].some((key) => !prior.keys.has(key))) {
      prior.cancel?.();
      attempts.delete(session);
    }
    const attempt = attempts.get(session) ?? { keys, failures: 0, cancel: null, fired: false };
    attempt.keys = keys;
    attempt.fired = false;
    attempt.cancel?.();
    attempt.cancel = null;
    attempts.set(session, attempt);
    const name = nameOf(session);
    if (!active()) return;
    if (attempt.failures >= START_RETRIES_MS.length) {
      log(`${name}: not started (${why}); tried again at the next recheck`);
      return;
    }
    const wait = START_RETRIES_MS[attempt.failures]!;
    attempt.failures += 1;
    log(`${name}: not started (${why}); tried again in ${wait / 1000} s`);
    attempt.cancel = clock.after(wait, () => {
      attempt.cancel = null;
      attempt.fired = true;
      request();
    });
  }

  // --- the telling --------------------------------------------------------------------------------------------------
  const dueIn = (telling: Telling) => telling.calls.some((call) => call.due) || telling.fresh.some((entry) => entry.due);

  // `rows`: owed rows of the session to add to its telling. `afterLaunch`: its first call is sent and waited for
  // whatever the release's notice says. `resume`: delivery can reach the session now (a launch, or its target running),
  // so a sleeping telling's unanswered lines are sent again. `owed`: the session's owed keys at the read this comes from,
  // which a refused line's keys are held to before they are asked again under a new key.
  async function tell(session: string, rows: Row[], how: { afterLaunch: boolean; resume: boolean; owed: Set<string> }): Promise<void> {
    let telling = tellings.get(session);
    if (telling === undefined) {
      telling = { name: nameOf(session), held: new Set(), calls: [], fresh: [], dormant: false };
      tellings.set(session, telling);
    }
    if (telling.dormant) {
      if (!how.resume) return;
      telling.dormant = false;
      for (const call of telling.calls) call.due = true;
    }
    if (how.afterLaunch) {
      // a launch answered: every line already holding a key of K goes at once, the same bytes where its result is
      // unknown, under a new key where a refusal was kept, whatever its wait
      // a wait cut short this way is not spent: the sending is one more, its ladder where it was
      const holds = (keys: string[]) => keys.some((key) => how.owed.has(key));
      const now = (wait: Ladder) => {
        if (wait.timer !== null) wait.step -= 1;
        disarm(wait);
        wait.due = true;
      };
      for (const call of telling.calls) if (call.lines.some((line) => holds(line.keys))) now(call);
      for (const entry of telling.fresh) if (holds(entry.keys)) now(entry);
    }
    const byTask = new Map<string, string[]>();
    for (const row of rows) {
      if (telling.held.has(row.key) || spent(session, row.key)) continue;
      telling.held.add(row.key);
      const bucket = byTask.get(row.task);
      if (bucket === undefined) byTask.set(row.task, [row.key]);
      else bucket.push(row.key);
    }
    for (const [task, keys] of byTask) telling.fresh.push({ ...ladder(), task, keys, why: 'new' });
    await round(session, telling, how);
  }

  // Lines of one task a line, at most TELL_KEYS_MAX keys a line, each under a key minted now; calls of at most
  // BOARD_ACT_MAX lines
  function cut(session: string, fresh: Fresh[]): Call[] {
    const lines: Line[] = [];
    for (const { task, keys, step } of fresh) {
      for (let at = 0; at < keys.length; at += TELL_KEYS_MAX) {
        const part = keys.slice(at, at + TELL_KEYS_MAX);
        lines.push({ task, keys: part, text: lineText(tellLine(randomUUID(), task, session, part)), step });
      }
    }
    const calls: Call[] = [];
    for (let at = 0; at < lines.length; at += BOARD_ACT_MAX) calls.push({ ...ladder(), lines: lines.slice(at, at + BOARD_ACT_MAX) });
    return calls;
  }

  // One round of a telling: the keys new to it, under new keys; each call whose result is unknown and whose wait came,
  // as the same bytes; and the keys a kept refusal sent back whose wait came, those still owed at this read, under new
  // keys. The new lines go first: after a launch, its first call tells it.
  async function round(session: string, telling: Telling, how: { afterLaunch: boolean; owed: Set<string> }): Promise<void> {
    const taken: Fresh[] = [];
    const left: Fresh[] = [];
    for (const entry of telling.fresh) {
      if (entry.why === 'new') taken.push(entry);
      else if (!entry.due) left.push(entry);
      else {
        // owed still, by both of the first predicate's tests (a key retold, sent or due, a terminal's or past the
        // horizon meanwhile is asked no more)
        const keys = entry.keys.filter((key) => how.owed.has(key));
        for (const key of entry.keys) if (!how.owed.has(key)) telling.held.delete(key);
        if (keys.length > 0) taken.push({ ...entry, keys });
      }
    }
    telling.fresh = left;
    const resent = telling.calls.filter((call) => call.due);
    const prepared = cut(session, taken);
    telling.calls.push(...prepared);
    let first = how.afterLaunch;
    for (const call of [...prepared, ...resent]) {
      call.due = false;
      if (stopped || (!active() && !first)) break;
      const lines = [...call.lines];
      const sending = deps.board.tell(lines.map((line) => line.text));
      const answer = first ? await sending : await race(sending);
      first = false;
      if (answer === QUIET || stopped) break;
      await heard(session, telling, call, lines, answer);
    }
    if (telling.calls.length === 0 && telling.fresh.length === 0) return end(session, telling);
    if (!active() || telling.dormant) return;
    for (const call of telling.calls) arm(call);
    for (const entry of telling.fresh) arm(entry);
  }

  function arm(wait: Ladder): void {
    if (wait.timer !== null || wait.due || wait.ranOut) return;
    if (wait.step >= WAKE.tellAgainMs.length) {
      wait.ranOut = true;
      return;
    }
    const ms = WAKE.tellAgainMs[wait.step]!;
    wait.step += 1;
    wait.timer = clock.after(ms, () => {
      wait.timer = null;
      wait.due = true;
      request();
    });
  }
  const disarm = (wait: Ladder) => {
    wait.timer?.();
    wait.timer = null;
  };

  function giveUp(session: string, telling: Telling, line: Line, why: string): void {
    for (const key of line.keys) {
      telling.held.delete(key);
      asked.add(`${session}\n${key}`);
    }
    log(`${telling.name}: ${line.keys.join(', ')} not told (${why}); given up in this load`);
  }

  // A call's answer, line by line: a line with a verdict is done with that verdict; a line with none stays in its call,
  // unknown, to be sent again as it was
  async function heard(session: string, telling: Telling, call: Call, lines: Line[], answer: BoardTellResult): Promise<void> {
    const settle = (line: Line) => (call.lines = call.lines.filter((held) => held !== line));
    if (!answer.ok) {
      if (answer.why === 'refused') {
        // the whole call refused, which a sending again would be
        for (const line of lines) {
          settle(line);
          giveUp(session, telling, line, `the door refused the call: ${answer.message}`);
        }
      } else if (CANNOT_START.has(answer.why)) await probe(); // unknown: the same bytes again
    } else {
      if (answer.failure !== undefined && CANNOT_START.has(answer.failure.why)) await probe(); // the lines left unknown by it
      for (const [i, line] of lines.entries()) {
        const verdict = answer.verdicts[i] ?? null;
        if (verdict === null) continue; // unknown
        settle(line);
        if (verdict.act === 'tell' && verdict.verdict === 'applied') {
          for (const key of line.keys) {
            telling.held.delete(key);
            asked.add(`${session}\n${key}`);
          }
          continue;
        }
        const reason = verdict.verdict === 'refused' ? verdict.reason : null;
        if (reason === 'not-running' || (reason === 'not-addressable' && line.step < WAKE.tellAgainMs.length)) {
          telling.fresh.push({ ...ladder(), step: line.step, task: line.task, keys: line.keys, why: reason });
        } else if (reason === 'not-addressable') {
          giveUp(session, telling, line, 'it is a member of no project');
        } else if (reason === 'not-target') {
          // the task's target is another session now: done here; the new target's rows are judged afresh
          for (const key of line.keys) {
            telling.held.delete(key);
            asked.add(`${session}\n${key}`);
          }
        } else giveUp(session, telling, line, `the door answered ${verdict.verdict}${reason === null ? '' : ` ${reason}`}`);
      }
    }
    if (call.lines.length === 0) {
      disarm(call);
      telling.calls = telling.calls.filter((held) => held !== call);
    }
  }

  // Its session gone with no process: the unanswered lines kept, nothing armed, the refused keys let go (they are in
  // `waiting` still, for a launch or a running target to take again)
  function sleep(session: string, telling: Telling): void {
    for (const entry of telling.fresh) {
      disarm(entry);
      for (const key of entry.keys) telling.held.delete(key);
    }
    telling.fresh = [];
    if (telling.calls.length === 0) return end(session, telling);
    for (const call of telling.calls) {
      disarm(call);
      call.due = false;
    }
    telling.dormant = true;
  }

  function end(session: string, telling: Telling): void {
    for (const wait of [...telling.calls, ...telling.fresh]) disarm(wait);
    tellings.delete(session);
  }

  // --- the recheck --------------------------------------------------------------------------------------------------
  // Every WAKE.recheckMs while anything is held back: the waiting messages cleared, every attempt whose ladder ran out
  // fired, every telling's wait whose ladder ran out reopened
  const ranOutIn = (telling: Telling) => !telling.dormant && [...telling.calls, ...telling.fresh].some((wait) => wait.ranOut);
  function armRecheck(): void {
    if (recheck !== null || !active()) return;
    const holds = waitingMessage.size > 0 || [...attempts.values()].some((attempt) => attempt.cancel === null && !attempt.fired) || [...tellings.values()].some(ranOutIn);
    if (!holds) return;
    recheck = clock.after(WAKE.recheckMs, () => {
      recheck = null;
      waitingMessage.clear();
      for (const attempt of attempts.values()) if (attempt.cancel === null) attempt.fired = true;
      for (const telling of tellings.values()) {
        if (telling.dormant) continue;
        for (const wait of [...telling.calls, ...telling.fresh]) if (wait.ranOut) wait.due = true;
      }
      request();
    });
  }

  // --- triggers -----------------------------------------------------------------------------------------------------
  // A change of a session's index row: what a refusal before the launch or a waiting message was read from
  function changed(appSessionId: AppSessionId): void {
    changes.set(appSessionId, changesOf(appSessionId) + 1);
    let matters = watched.has(appSessionId);
    for (const [session, id] of [...preflight]) {
      if (id === appSessionId || (id === null && deps.sessions.byEngineId(session) !== null)) {
        preflight.delete(session);
        matters = true;
      }
    }
    for (const [session, id] of [...waitingMessage]) {
      if (id !== appSessionId) continue;
      waitingMessage.delete(session);
      matters = true;
    }
    if (matters) request();
  }

  const offs = [
    deps.watch.onStamp(() => request()),
    // the watch's reads, its interval's and a window's alike: a pass at most once an interval for them, deferred to
    // the interval's end where one ran less than an interval ago
    deps.watch.onRead(() => {
      const since = clock.now() - lastPassAt;
      if (since >= BOARD_WATCH.idleMs) return request();
      if (readPass !== null || !active()) return;
      readPass = clock.after(BOARD_WATCH.idleMs - since, () => {
        readPass = null;
        request();
      });
    }),
    deps.sessions.onChange((appSessionId) => changed(appSessionId)),
    deps.sessions.onMessageCleared?.((appSessionId) => {
      changes.set(appSessionId, changesOf(appSessionId) + 1);
      for (const [session, id] of [...waitingMessage]) if (id === appSessionId) waitingMessage.delete(session);
      request();
    }) ?? (() => {}),
    deps.host.onWelcome(() => {
      // a host that comes back: every failed attempt begins again without waiting, its count afresh
      for (const attempt of attempts.values()) {
        attempt.cancel?.();
        attempt.cancel = null;
        attempt.fired = true;
        attempt.failures = 0;
      }
      request();
    }),
  ];

  let probing: Promise<void> | null = deps.work
    .track(probe().then(() => request()))
    .catch((error: unknown) => log(`the probe failed: ${messageOf(error)}`))
    .finally(() => {
      probing = null;
    });

  function quiesce(): void {
    if (quiesced) return;
    quiesced = true;
    for (const quiet of [...quietWaiters]) quiet();
    quietWaiters.clear();
    recheck?.();
    recheck = null;
    readPass?.();
    readPass = null;
    for (const attempt of attempts.values()) {
      attempt.cancel?.();
      attempt.cancel = null;
    }
    for (const telling of tellings.values()) for (const wait of [...telling.calls, ...telling.fresh]) disarm(wait);
  }

  return {
    running: active,
    quiesce,
    stop() {
      quiesce();
      stopped = true;
      for (const off of offs.splice(0)) off();
    },
    async idle() {
      for (;;) {
        const now = probing ?? running;
        if (now === null) return;
        await now.catch(() => {});
      }
    },
  };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
