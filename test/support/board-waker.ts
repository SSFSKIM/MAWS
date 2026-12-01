// What the Task Board's waker is given, for its tests (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §20):
// the tests' clock, a session service and index over MAWS-run sessions with no process, the engine host's welcome and
// `want`, and a scripted door for what no step of the pin describes (a lost answer, the door's limits, many tasks). The
// scripted door decides as the set's README reads `tell` ("Telling again"), over rows a test writes: it reopens each
// named key of the line's task whose `wake` is true and whose sending is null or `none`, marks it retold, and answers
// the keys it reopened; a test scripts any other answer. Every id, key and path is invented.
import { OWN_ENTRYPOINT } from '@shared/engine/entrypoint';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { AcquireOutcome } from '@shared/sessions/setup';
import { readTellLine } from '@shared/task-board/lines';
import type { BoardTellResult, BoardVerdict, BoardWaiting, WaitingRead } from '@shared/task-board/model';
import { Work } from '../../src/services/work';
import type { BoardWakerClock, BoardWakerDeps } from '../../src/services/task-board/waker';

export type WaitingRow = BoardWaiting['waiting'][number];

export const T0 = Date.parse('2026-11-27T16:06:00.000Z'); // a minute after the pin's acts
export const iso = (ms: number) => new Date(ms).toISOString();

// The tests' clock: every timer of the waker is one of its timers
export function fakeClock(start = T0) {
  let now = start;
  let next = 0;
  const timers = new Map<number, { at: number; run: () => void }>();
  const clock: BoardWakerClock & { advance(ms: number): void; armed(): number[] } = {
    now: () => now,
    after(ms, run) {
      const id = next++;
      timers.set(id, { at: now + ms, run });
      return () => void timers.delete(id);
    },
    advance(ms) {
      now += ms;
      for (const [id, timer] of [...timers].sort(([, a], [, b]) => a.at - b.at)) {
        if (timer.at > now) continue;
        timers.delete(id);
        timer.run();
      }
    },
    armed: () => [...timers.values()].map((timer) => timer.at - now).sort((a, b) => a - b),
  };
  return clock;
}

/** One row of `waiting --json`: an outcome owed a telling unless `over` says otherwise. */
export function waitingRow(over: Partial<Omit<WaitingRow, 'target'>> & { session: string; targetState?: WaitingRow['target']['state']; runner?: WaitingRow['target']['runner'] }): WaitingRow {
  const { session, targetState = 'gone', runner = 'maws', ...rest } = over;
  const key = rest.key ?? 't1.1';
  return {
    key,
    task: key.split('.')[0]!,
    state: 'done',
    kind: 'done',
    seq: 3,
    at: '2026-11-27T16:05:00.000Z',
    wake: true,
    shown: null,
    send: null,
    retold: null,
    ...rest,
    target: { session, thread: null, project: '1c0de000-0000-5000-8000-0000000000aa', project_name: null, state: targetState, runner, wake: null, why: '', via: 'self' },
  };
}

// A door scripted over rows a test holds; `answers` script the next calls, each from the lines' texts. As the door does,
// it keeps the first verdict it gave under each line's key and answers that key again with it.
export function scriptedBoard(rows: WaitingRow[] = []) {
  const kept = new Map<string, BoardVerdict>();
  const board = {
    rows,
    version: 5 as number | null,
    calls: [] as string[], // 'waiting', 'tell', 'setVersion', in order (the sessions' fake writes 'acquire' here too)
    tells: [] as string[][], // each call of `tell`, its lines' texts
    answers: [] as ((texts: string[]) => BoardTellResult | Promise<BoardTellResult>)[],
    waitingAnswers: [] as (() => WaitingRead | Promise<WaitingRead>)[],
    seq: 10,
    now: () => T0,
  };
  // The door's own decision for one line, as the README reads it
  const decide = (text: string): BoardVerdict => {
    const line = readTellLine(text)!;
    const first = kept.get(line.key);
    if (first !== undefined) return first;
    const reopened: string[] = [];
    for (const row of board.rows) {
      if (row.task !== line.task || !line.keys.includes(row.key)) continue;
      if (!row.wake || (row.send !== null && row.send.state !== 'none')) continue;
      row.send = { state: 'due', since: iso(board.now()), seq: (board.seq += 1) };
      row.retold = iso(board.now());
      reopened.push(row.key);
    }
    const verdict: BoardVerdict = { v: 1, key: line.key, act: 'tell', verdict: 'applied', task: line.task, revision: 1, state: 'done', told: 'now', keys: reopened };
    kept.set(line.key, verdict);
    return verdict;
  };
  const deps: BoardWakerDeps['board'] = {
    async waiting() {
      board.calls.push('waiting');
      const scripted = board.waitingAnswers.shift();
      if (scripted !== undefined) return scripted();
      return { ok: true, waiting: { v: 1, seq: board.seq, waiting: structuredClone(board.rows) } };
    },
    async tell(lines) {
      board.calls.push('tell');
      board.tells.push([...lines]);
      const scripted = board.answers.shift();
      if (scripted === undefined) return { ok: true, verdicts: lines.map(decide) };
      const answer = await scripted([...lines]);
      if (answer.ok) for (const verdict of answer.verdicts) if (verdict !== null && !kept.has(verdict.key)) kept.set(verdict.key, verdict);
      return answer;
    },
    async setVersion() {
      board.calls.push('setVersion');
      return board.version;
    },
  };
  return { board, deps, decide };
}

// The verdicts for every line of a call: each refused for `reason`
export const refusedAll = (reason: 'not-running' | 'not-addressable' | 'not-target') => (texts: string[]): BoardTellResult => ({
  ok: true,
  verdicts: texts.map((text): BoardVerdict => ({ v: 1, key: readTellLine(text)!.key, act: 'tell', verdict: 'refused', reason })),
});
export const unanswered = (): BoardTellResult => ({ ok: false, why: 'failed', message: 'sminos did not answer in time; send again.' });

/** A record of a session MAWS launched and ran last, with no process. */
export function sessionRecord(appId: AppSessionId, engineSessionId: string, over: { holder?: SessionRecord['holder']; archived?: boolean; launched?: boolean } = {}): SessionRecord {
  return {
    appId,
    engineSessionId,
    directory: '/tmp/maws-board-waker-work',
    archived: over.archived ?? false,
    holder: over.holder ?? { kind: 'none' },
    gateway: { routed: over.launched === false ? null : false, baseUrl: null, autoModeServer: 'unknown' },
  } as unknown as SessionRecord;
}

export const ready = (appSessionId: AppSessionId, over: { launched?: boolean; joined?: boolean } = {}): AcquireOutcome => ({ status: 'ready', appSessionId, launched: over.launched ?? true, joined: over.joined ?? false });

// The index, the session service and the engine host as the waker is given them. `acquire` answers the next scripted
// outcome (an Error is thrown; a promise is waited for), else `ready`; a `ready` gives the record a process (`self`) and
// announces the change, as the index does, and runs `onLaunch` first (a launch's start hook, which marks shown).
export function fakeSessions(calls: string[] = []) {
  const records = new Map<string, SessionRecord>(); // by engine session
  const writers = new Map<AppSessionId, string | null>(); // the transcript's last writer; absent: no transcript
  const changeListeners = new Set<(appSessionId: AppSessionId) => void>();
  const clearedListeners = new Set<(appSessionId: AppSessionId) => void>();
  const welcomeListeners = new Set<() => void>();
  const outcomes: (AcquireOutcome | Error | Promise<AcquireOutcome>)[] = [];
  const acquired: { appSessionId: AppSessionId; reason: string; options: unknown }[] = [];
  const fake = {
    records,
    writers,
    outcomes,
    acquired,
    wants: 0,
    want: null as null | (() => Promise<void>), // a test's own `want`; null resolves at once
    onLaunch: null as null | ((appSessionId: AppSessionId) => void),
    writerHold: null as null | Promise<void>,
    writerReads: 0,
    sends: 0, // a send, a steer or an operation of the engine host: none of these is the waker's, so nothing counts them up
    /** A session MAWS launched and ran last, with no process. */
    add(appId: AppSessionId, engineSessionId: string, over: Parameters<typeof sessionRecord>[2] & { writer?: string | null } = {}) {
      records.set(engineSessionId, sessionRecord(appId, engineSessionId, over));
      writers.set(appId, over.writer === undefined ? OWN_ENTRYPOINT : over.writer);
    },
    set(engineSessionId: string, over: Partial<Pick<SessionRecord, 'holder' | 'archived'>>) {
      const record = records.get(engineSessionId)!;
      records.set(engineSessionId, { ...record, ...over });
      for (const listener of [...changeListeners]) listener(record.appId);
    },
    change(appSessionId: AppSessionId) {
      for (const listener of [...changeListeners]) listener(appSessionId);
    },
    messageCleared(appSessionId: AppSessionId) {
      for (const listener of [...clearedListeners]) listener(appSessionId);
    },
    welcome() {
      for (const listener of [...welcomeListeners]) listener();
    },
  };
  const engineOf = (appSessionId: AppSessionId) => [...records.values()].find((record) => record.appId === appSessionId)?.engineSessionId as string;
  const sessions: BoardWakerDeps['sessions'] = {
    byEngineId: (session) => records.get(session) ?? null,
    onChange: (listener) => (changeListeners.add(listener), () => void changeListeners.delete(listener)),
    onMessageCleared: (listener) => (clearedListeners.add(listener), () => void clearedListeners.delete(listener)),
    transcriptOf: async (appSessionId) => (writers.has(appSessionId) ? `/tmp/maws-board-waker-projects/${appSessionId}.jsonl` : null),
    async acquire(appSessionId, reason, options) {
      calls.push('acquire');
      acquired.push({ appSessionId, reason, options });
      const next = outcomes.shift() ?? ready(appSessionId);
      if (next instanceof Error) throw next;
      const outcome = await next;
      if (outcome.status === 'ready') {
        fake.onLaunch?.(appSessionId);
        fake.set(engineOf(appSessionId), { holder: { kind: 'self' } as SessionRecord['holder'] });
      }
      return outcome;
    },
  };
  const host: BoardWakerDeps['host'] = {
    onWelcome: (listener) => (welcomeListeners.add(listener), () => void welcomeListeners.delete(listener)),
    want: async () => {
      calls.push('want');
      fake.wants += 1;
      if (fake.want !== null) await fake.want();
    },
  };
  // the writer as it is read, then `writerHold` waited for before it is answered (a read a change overtakes)
  const lastWriter = async (transcript: string) => {
    const appId = /([^/]+)\.jsonl$/.exec(transcript)?.[1] as AppSessionId;
    const writer = writers.get(appId) ?? null;
    fake.writerReads += 1;
    if (fake.writerHold !== null) await fake.writerHold;
    return writer;
  };
  return { fake, sessions, host, lastWriter };
}

// The watch's two notices, which a test gives by hand
export function fakeWatch() {
  const stamps = new Set<() => void>();
  const reads = new Set<(snapshot: null) => void>();
  return {
    deps: {
      onStamp: (listener: () => void) => (stamps.add(listener), () => void stamps.delete(listener)),
      onRead: (listener: (snapshot: null) => void) => (reads.add(listener), () => void reads.delete(listener)),
    } as unknown as BoardWakerDeps['watch'],
    stamp: () => [...stamps].forEach((listener) => listener()),
    read: () => [...reads].forEach((listener) => listener(null)),
  };
}

export const newWork = () => new Work();

/** A promise a test resolves or rejects by hand */
export function held<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => ((resolve = yes), (reject = no)));
  return { promise, resolve, reject };
}
