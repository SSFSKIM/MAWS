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
// A telling's lines are prepared once, each under a key minted then, as `lineText` writes it: an unknown result is the
// same bytes again; a refusal the door kept (`not-running`, `not-addressable`) a fresh line under a new key.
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
import type { BoardActResult, BoardUnreadable, BoardWaiting } from '@shared/task-board/model';
import { PENDING_MESSAGE_REFUSAL } from '../sessions/start-guards';
import { lastEntrypoint } from '../sheet/last-writer';
import { START_RETRIES_MS } from '../sheet/owed';
import type { Work } from '../work';
import type { TaskBoardService } from './service';
import { BOARD_WATCH, type BoardWatch } from './watch';

export const WAKE = { horizonMs: 3 * 24 * 3_600_000, recheckMs: 600_000, tellAgainMs: [2_000, 5_000, 15_000], doorAgainMs: 2_000, setVersion: 5 } as const;
export const BOARD_WAKE_DEFAULT_ON = false; // true from M5, once its live steps pass (Q18)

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

// One line of a telling: its keys, of one task, and the text it is sent as under the key minted for it
interface Line {
  task: string;
  keys: string[];
  text: string;
}
// One call of the door: its lines, sent as the same bytes for as long as its result is unknown
type Call = Line[];
// Keys to be cut into lines under new keys: owed keys not yet asked for, or a line's after a refusal the door kept
interface Fresh {
  task: string;
  keys: string[];
  why: 'new' | 'not-running' | 'not-addressable';
}
interface Telling {
  name: string; // the session's app id, or its engine id where the index holds none: what a log line names
  held: Set<string>; // every key it holds and has not finished with
  sent: Call[]; // sent, or about to be, with no verdict heard
  fresh: Fresh[];
  step: number; // its place on WAKE.tellAgainMs
  timer: (() => void) | null;
  due: boolean; // its timer fired, or the recheck reopened it
  ranOut: boolean; // past the last of WAKE.tellAgainMs: the recheck reopens it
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

  let version: number | null = null; // the published set's version the installed command ships (the probe)
  let quiesced = false;
  let stopped = false;
  let running: Promise<void> | null = null;
  let owed = false;
  let lastPassAt = -Infinity;
  let recheck: (() => void) | null = null;
  const idleWaiters: (() => void)[] = [];
  let quiet!: () => void;
  const quieted = new Promise<typeof QUIET>((resolve) => (quiet = () => resolve(QUIET)));

  const active = () => !quiesced && !stopped && (version ?? 0) >= WAKE.setVersion;
  const spent = (session: string, key: string) => asked.has(`${session}\n${key}`);
  const nameOf = (session: string) => deps.sessions.byEngineId(session)?.appId ?? session;

  // An await of the start before `acquire`, and of a telling's call but the first after a launch: the release's notice
  // ends it at once. The promise raced keeps its handlers, so a rejection that comes later is no unhandled one.
  const race = <T>(promise: Promise<T>): Promise<T | typeof QUIET> => (quiesced ? Promise.resolve(QUIET) : Promise.race([promise, quieted]));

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

  // 1. `waiting()`; 2. the tellings; 3. the starts, oldest first
  async function pass(): Promise<void> {
    const read = await race(deps.board.waiting());
    if (read === QUIET || !active()) return;
    if (!read.ok) {
      if (CANNOT_START.has(read.why)) await probe();
      return;
    }
    const now = clock.now();
    const rows = read.waiting.waiting;
    const stateOf = new Map(rows.map((row) => [row.target.session, row.target.state]));
    const owedBy = new Map<string, Row[]>();
    for (const row of rows) {
      if (!owedRow(row, now) || spent(row.target.session, row.key)) continue;
      owedBy.set(row.target.session, [...(owedBy.get(row.target.session) ?? []), row]);
    }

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

    // A telling whose session the read shows gone, and that no process of MAWS's holds, is over: what it still owes is
    // in `waiting`, where `launched` keeps a session it started from launching again in this load
    for (const [session, telling] of [...tellings]) {
      const record = deps.sessions.byEngineId(session);
      if (stateOf.get(session) === 'gone' && (record === null || record.holder.kind === 'none')) end(session, telling);
    }

    // 2. a telling whose timer fired, and each session owed a telling whose target runs: told, with no launch
    const told = new Set<string>([...tellings].filter(([, telling]) => telling.due).map(([session]) => session));
    for (const [session, owedRows] of owedBy) if (owedRows.some((row) => row.target.state === 'running')) told.add(session);
    for (const session of told) {
      if (!active()) return;
      await tell(session, owedBy.get(session)?.filter((row) => row.target.state === 'running') ?? [], false);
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
  // them begins the sequence again at once.
  function heldByAttempt(session: string, owedRows: Row[]): boolean {
    const attempt = attempts.get(session);
    if (attempt === undefined || attempt.fired) return false;
    if (owedRows.every((row) => attempt.keys.has(row.key))) return true;
    attempt.cancel?.();
    attempts.delete(session);
    return false;
  }

  // --- the start ----------------------------------------------------------------------------------------------------
  function refuse(session: string, appSessionId: AppSessionId | null, why: string): void {
    preflight.set(session, appSessionId);
    log(`${appSessionId ?? session}: not started (${why})`);
  }

  // What needs no host, and again after `want`: the record (held, not archived, launched by MAWS, with no process) and
  // MAWS the transcript's last writer. Answers the app session, null where the start stops, or QUIET.
  async function startable(session: string, appSessionId: AppSessionId | null): Promise<AppSessionId | null | typeof QUIET> {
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
    const transcript = await race(deps.sessions.transcriptOf(record.appId));
    if (transcript === QUIET || !active()) return QUIET;
    const writer = transcript === null ? null : await race(lastWriter(transcript));
    if (writer === QUIET || !active()) return QUIET;
    if (writer !== OWN_ENTRYPOINT) {
      refuse(session, record.appId, transcript === null ? 'it has no transcript' : 'MAWS did not run it last');
      return null;
    }
    return record.appId;
  }

  // `owedKeys`: the session's owed keys at the pass's read, which a failure before step c's read is for
  async function start(session: string, owedKeys: Set<string>): Promise<void> {
    // a. what needs no host
    const appSessionId = await startable(session, null);
    if (appSessionId === null || appSessionId === QUIET) return;
    // b. the host
    try {
      if (deps.host.want !== undefined && (await race(deps.host.want('board'))) === QUIET) return;
    } catch (error) {
      return failed(session, owedKeys, `no engine host came: ${messageOf(error)}`);
    }
    if (!active()) return;
    // c. everything again, after the wait: the record, the transcript's last writer, and the owed keys
    const again = await startable(session, appSessionId);
    if (again === null || again === QUIET) return;
    const reread = await race(deps.board.waiting());
    if (reread === QUIET || !active()) return;
    if (!reread.ok) return failed(session, owedKeys, `the board could not be read again: ${reread.detail}`);
    const now = clock.now();
    const k = reread.waiting.waiting.filter((row) => row.target.session === session && owedRow(row, now) && !spent(session, row.key));
    if (!k.some((row) => row.target.state === 'gone' && !launched.has(row.key))) return; // nothing authorizes a launch now
    // the holder once more, in the same synchronous stretch as the call
    const last = deps.sessions.byEngineId(session);
    if (last === null || last.appId !== appSessionId || last.archived || last.holder.kind !== 'none') return;
    const keys = new Set(k.map((row) => row.key));
    // d. the launch: from here its answer is waited for, and after `ready` the telling's first call
    let outcome: AcquireOutcome;
    try {
      outcome = await deps.sessions.acquire(appSessionId, 'resume', { requireEmptyMessage: true });
    } catch (error) {
      return failed(session, keys, `the acquisition failed: ${messageOf(error)}`);
    }
    if (stopped) return;
    switch (outcome.status) {
      case 'ready':
        for (const key of keys) launched.add(key);
        attempts.get(session)?.cancel?.();
        attempts.delete(session);
        log(`${appSessionId}: started for ${[...keys].join(', ')}`);
        // e. the telling, with the keys taken at the read before the launch
        return tell(session, k, true);
      case 'refused':
        if (outcome.reason === 'busy' && outcome.message === PENDING_MESSAGE_REFUSAL) {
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
        return refuse(session, appSessionId, `${outcome.status}, until the person acts`);
      case 'held':
        return refuse(session, appSessionId, 'another process holds it');
      case 'relay_unreachable':
        return failed(session, keys, 'the relay is unreachable');
      case 'failed':
        return failed(session, keys, outcome.message);
    }
  }

  // A failed attempt for `keys`: a pass after the next of START_RETRIES_MS; after the third, at each recheck
  function failed(session: string, keys: Set<string>, why: string): void {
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
  // `rows`: owed rows of the session to add to its telling. `afterLaunch`: its first call is sent and waited for
  // whatever the release's notice says.
  async function tell(session: string, rows: Row[], afterLaunch: boolean): Promise<void> {
    let telling = tellings.get(session);
    if (telling === undefined) {
      telling = { name: nameOf(session), held: new Set(), sent: [], fresh: [], step: 0, timer: null, due: false, ranOut: false };
      tellings.set(session, telling);
    }
    const byTask = new Map<string, string[]>();
    for (const row of rows) {
      if (telling.held.has(row.key) || spent(session, row.key)) continue;
      telling.held.add(row.key);
      byTask.set(row.task, [...(byTask.get(row.task) ?? []), row.key]);
    }
    for (const [task, keys] of byTask) telling.fresh.push({ task, keys, why: 'new' });
    await round(session, telling, afterLaunch);
  }

  // Lines of one task a line, at most TELL_KEYS_MAX keys a line, each under a key minted now; calls of at most
  // BOARD_ACT_MAX lines
  function cut(session: string, fresh: Fresh[]): Call[] {
    const lines: Line[] = [];
    for (const { task, keys } of fresh) {
      for (let at = 0; at < keys.length; at += TELL_KEYS_MAX) {
        const part = keys.slice(at, at + TELL_KEYS_MAX);
        lines.push({ task, keys: part, text: lineText(tellLine(randomUUID(), task, session, part)) });
      }
    }
    const calls: Call[] = [];
    for (let at = 0; at < lines.length; at += BOARD_ACT_MAX) calls.push(lines.slice(at, at + BOARD_ACT_MAX));
    return calls;
  }

  // One round of a telling: when it is due, every call whose result is unknown, as the same bytes, and the keys a kept
  // refusal sent back, under new keys; at any time, keys new to it
  async function round(session: string, telling: Telling, afterLaunch: boolean): Promise<void> {
    const due = telling.due;
    telling.due = false;
    const fresh = due ? telling.fresh : telling.fresh.filter((entry) => entry.why === 'new');
    telling.fresh = due ? [] : telling.fresh.filter((entry) => entry.why !== 'new');
    const prepared = cut(session, fresh);
    const calls = [...prepared, ...(due ? telling.sent : [])]; // the new lines first: after a launch, its first call tells it
    telling.sent.push(...prepared);
    let first = afterLaunch;
    for (const call of calls) {
      if (stopped || (quiesced && !first)) break;
      const sending = deps.board.tell(call.map((line) => line.text));
      const answer = first ? await sending : await race(sending);
      first = false;
      if (answer === QUIET || stopped) break;
      await heard(session, telling, call, answer);
    }
    if (telling.sent.length === 0 && telling.fresh.length === 0) return end(session, telling);
    if (!active() || telling.timer !== null || telling.ranOut) return;
    if (telling.step < WAKE.tellAgainMs.length) {
      const wait = WAKE.tellAgainMs[telling.step]!;
      telling.step += 1;
      telling.timer = clock.after(wait, () => {
        telling.timer = null;
        telling.due = true;
        request();
      });
    } else telling.ranOut = true;
  }

  function giveUp(session: string, telling: Telling, line: Line, why: string): void {
    for (const key of line.keys) {
      telling.held.delete(key);
      asked.add(`${session}\n${key}`);
    }
    log(`${telling.name}: ${line.keys.join(', ')} not told (${why}); given up in this load`);
  }

  // A call's answer, line by line
  async function heard(session: string, telling: Telling, call: Call, answer: BoardActResult): Promise<void> {
    if (!answer.ok) {
      if (answer.why === 'refused') {
        // the whole call refused, which a resend would be again
        telling.sent = telling.sent.filter((sent) => sent !== call);
        for (const line of call) giveUp(session, telling, line, `the door refused the call: ${answer.message}`);
      } else if (CANNOT_START.has(answer.why)) await probe(); // unknown: the same bytes again
      return;
    }
    telling.sent = telling.sent.filter((sent) => sent !== call);
    for (const [i, verdict] of answer.verdicts.entries()) {
      const line = call[i]!;
      if (verdict.act === 'tell' && verdict.verdict === 'applied') {
        for (const key of line.keys) {
          telling.held.delete(key);
          asked.add(`${session}\n${key}`);
        }
        continue;
      }
      const reason = verdict.verdict === 'refused' ? verdict.reason : null;
      if (reason === 'not-running') {
        telling.fresh.push({ task: line.task, keys: line.keys, why: 'not-running' });
      } else if (reason === 'not-addressable') {
        if (telling.step >= WAKE.tellAgainMs.length) giveUp(session, telling, line, 'it is a member of no project');
        else telling.fresh.push({ task: line.task, keys: line.keys, why: 'not-addressable' });
      } else if (reason === 'not-target') {
        // the task's target is another session now: done here; the new target's rows are judged afresh
        for (const key of line.keys) {
          telling.held.delete(key);
          asked.add(`${session}\n${key}`);
        }
      } else giveUp(session, telling, line, `the door answered ${verdict.verdict}${reason === null ? '' : ` ${reason}`}`);
    }
  }

  function end(session: string, telling: Telling): void {
    telling.timer?.();
    tellings.delete(session);
  }

  // --- the recheck --------------------------------------------------------------------------------------------------
  // Every WAKE.recheckMs while anything is held back: the waiting messages cleared, every attempt whose ladder ran out
  // fired, every telling whose ladder ran out reopened
  function armRecheck(): void {
    if (recheck !== null || !active()) return;
    const holds = waitingMessage.size > 0 || [...attempts.values()].some((attempt) => attempt.cancel === null && !attempt.fired) || [...tellings.values()].some((telling) => telling.ranOut);
    if (!holds) return;
    recheck = clock.after(WAKE.recheckMs, () => {
      recheck = null;
      waitingMessage.clear();
      for (const attempt of attempts.values()) if (attempt.cancel === null) attempt.fired = true;
      for (const telling of tellings.values()) if (telling.ranOut) telling.due = true;
      request();
    });
  }

  // --- triggers -----------------------------------------------------------------------------------------------------
  // A change of a session's index row: what a refusal before the launch or a waiting message was read from
  function changed(appSessionId: AppSessionId): void {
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
    // the watch's reads: its 30 s read among them, and a window's; a pass at most once an interval for them
    deps.watch.onRead(() => {
      if (clock.now() - lastPassAt >= BOARD_WATCH.idleMs) request();
    }),
    deps.sessions.onChange((appSessionId) => changed(appSessionId)),
    deps.sessions.onMessageCleared?.((appSessionId) => {
      for (const [session, id] of [...waitingMessage]) if (id === appSessionId) waitingMessage.delete(session);
      request();
    }) ?? (() => {}),
    deps.host.onWelcome(() => {
      // a host that comes back: every failed attempt begins again without waiting
      for (const attempt of attempts.values()) {
        attempt.cancel?.();
        attempt.cancel = null;
        attempt.fired = true;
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
    quiet();
    recheck?.();
    recheck = null;
    for (const attempt of attempts.values()) {
      attempt.cancel?.();
      attempt.cancel = null;
    }
    for (const telling of tellings.values()) {
      telling.timer?.();
      telling.timer = null;
    }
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
