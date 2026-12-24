// The waker (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md, "When MAWS starts a session" and §20; M4's
// Proves), on a fake session service and index, the engine host's `want` and welcome, and the tests' clock, with two
// doors: a scripted one (test/support/board-waker.ts), and B2's stand-in through the real service for the pin's own
// `tell-sends-now` step. The release through the seam is spine-seam.test.ts's.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { AcquireOutcome } from '@shared/sessions/setup';
import { lineText, readTellLine } from '@shared/task-board/lines';
import type { BoardTellResult, BoardVerdict, WaitingRead } from '@shared/task-board/model';
import { fakeClock, fakeSessions, fakeWatch, held, iso, ready, refusedAll, scriptedBoard, T0, unanswered, waitingRow, type WaitingRow } from '../../../test/support/board-waker';
import { boardStep, heardCalls, installedStandIn, seedStore, stageStep } from '../../../test/support/task-board-records';
import { PENDING_MESSAGE_REFUSAL } from '../sessions/start-guards';
import { START_RETRIES_MS } from '../sheet/owed';
import { Work } from '../work';
import { createTaskBoardService } from './service';
import { BOARD_WAKE_DEFAULT_ON, owedRow, startBoardWaker, WAKE, wakeOn, type BoardWaker, type BoardWakerDeps } from './waker';
import { knownShell } from '../../../test/support/known-shell';

const S1 = '5eed0000-0000-4000-8000-0000000000b1';
const S2 = '5eed0000-0000-4000-8000-0000000000b2';
const A = 'app-board-a' as AppSessionId;
const B = 'app-board-b' as AppSessionId;
const RECHECK = WAKE.recheckMs;

const scratch: string[] = [];
afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'maws-board-waker-'));
  scratch.push(dir);
  return dir;
};

async function settle(waker: BoardWaker): Promise<void> {
  for (let i = 0; i < 8; i += 1) {
    await waker.idle();
    await new Promise((resolve) => setImmediate(resolve));
  }
}
const until = async (check: () => boolean, what: string) => {
  for (let i = 0; i < 500 && !check(); i += 1) await new Promise((resolve) => setTimeout(resolve, 2));
  if (!check()) throw new Error(`no ${what}`);
};

// The waker over the scripted door and the fake sessions; `calls` is one ordered log of the door's calls, `want` and
// `acquire`
function harness(rows: WaitingRow[] = []) {
  const clock = fakeClock();
  const door = scriptedBoard(rows);
  door.board.now = clock.now;
  const { fake, sessions, host, lastWriter } = fakeSessions(door.board.calls);
  const watch = fakeWatch();
  const logs: string[] = [];
  const work = new Work();
  let runningChanged = 0;
  const deps = (): BoardWakerDeps => ({ board: door.deps, watch: watch.deps, sessions, host, lastWriter, work, clock, onRunning: () => void (runningChanged += 1), log: (line) => void logs.push(line) });
  return {
    clock, door: door.board, decide: door.decide, fake, watch, logs, work,
    start: () => startBoardWaker(deps()),
    runningChanged: () => runningChanged,
    tellsOf: () => door.board.tells.map((call) => call.map((text) => readTellLine(text)!)),
    count: (call: string) => door.board.calls.filter((name) => name === call).length,
  };
}

describe('the wake switch (Q18)', () => {
  it('MAWS_TASK_BOARD_WAKE decides, else the login shell’s, else the constant, which is on since M5’s live run', async () => {
    expect(BOARD_WAKE_DEFAULT_ON).toBe(true);
    expect(await wakeOn({ MAWS_TASK_BOARD_WAKE: '1' }, async () => ({ MAWS_TASK_BOARD_WAKE: '0' }))).toBe(true);
    expect(await wakeOn({ MAWS_TASK_BOARD_WAKE: '0' }, async () => ({ MAWS_TASK_BOARD_WAKE: '1' }))).toBe(false);
    expect(await wakeOn({}, async () => ({ MAWS_TASK_BOARD_WAKE: '1' }))).toBe(true);
    expect(await wakeOn({ MAWS_TASK_BOARD_WAKE: 'yes' }, async () => ({}))).toBe(true); // a word neither 1 nor 0: the constant
    expect(await wakeOn({}, () => Promise.reject(new Error('the capture failed')))).toBe(true);
    expect(await wakeOn({}, async () => ({ MAWS_TASK_BOARD_WAKE: '0' }))).toBe(false); // the login shell turns it off
  });
});

describe('owed: the first predicate, row by row', () => {
  const owed = (over: Parameters<typeof waitingRow>[0]) => owedRow(waitingRow(over), T0);
  const sent = { state: 'sent', how: 'notice', at: '2026-11-27T16:05:01.000Z', session: S1, agent: null, liveOnly: false, project: null, answer: 'sent' } as const;

  it('owes a row that asked for a wake, of a MAWS-run session, sent nothing and not retold: a target with a thread and with none, in a project and in none, an open task and a closed one', () => {
    expect(owed({ session: S1 })).toBe(true);
    expect(owed({ session: S1, send: { state: 'none', at: '2026-11-27T16:05:01.000Z', why: 'not-addressable' } })).toBe(true);
    const row = waitingRow({ session: S1 });
    expect(owedRow({ ...row, target: { ...row.target, thread: '7d000000-0000-4000-8000-0000000000b1' } }, T0)).toBe(true);
    expect(owedRow({ ...row, target: { ...row.target, project: null } }, T0)).toBe(true);
    expect(owed({ session: S1, targetState: 'running' })).toBe(true); // the duty asks nothing of the target's state
    expect(owed({ session: S1, kind: 'comment', targetState: 'gone' })).toBe(true);
    expect(owed({ session: S1, key: 't2.1', kind: 'declined' })).toBe(true);
    expect(owedRow({ ...row, state: 'open', kind: 'comment' }, T0)).toBe(true);
    expect(owed({ session: S1, shown: { at: '2026-11-27T16:05:30.000Z', session: S1 } })).toBe(true); // shown, still owed (version 5)
  });

  it('owes nothing for wake false, a sending sent or due, a retold one whatever its sending became, a terminal’s session, or an act older than the horizon', () => {
    expect(owed({ session: S1, wake: false })).toBe(false);
    expect(owed({ session: S1, send: sent })).toBe(false);
    expect(owed({ session: S1, send: { state: 'due', since: '2026-11-27T16:05:01.000Z', seq: 4 } })).toBe(false);
    expect(owed({ session: S1, retold: '2026-11-27T16:05:30.000Z' })).toBe(false);
    expect(owed({ session: S1, retold: '2026-11-27T16:05:30.000Z', send: { state: 'none', at: '2026-11-27T16:05:31.000Z', why: 'no-writer' } })).toBe(false);
    expect(owed({ session: S1, retold: '2026-11-27T16:05:30.000Z', send: sent })).toBe(false);
    expect(owed({ session: S1, runner: 'terminal' })).toBe(false);
    expect(owedRow(waitingRow({ session: S1, at: iso(T0 - WAKE.horizonMs) }), T0)).toBe(true); // exactly the horizon
    expect(owedRow(waitingRow({ session: S1, at: iso(T0 - WAKE.horizonMs - 1) }), T0)).toBe(false);
  });
});

describe('the probe (§20)', () => {
  it('under a sminos of version 4, or none it can read: not running, nothing read or started, with owed rows on the board', async () => {
    for (const version of [4, null]) {
      const t = harness([waitingRow({ session: S1 })]);
      t.door.version = version;
      t.fake.add(A, S1);
      const waker = t.start();
      await settle(waker);
      t.watch.stamp();
      t.fake.welcome();
      await settle(waker);
      expect(waker.running(), String(version)).toBe(false);
      expect(t.door.calls, String(version)).toEqual(['setVersion']);
      expect(t.runningChanged()).toBe(0);
      waker.stop();
    }
  });

  it('is asked again when a command could not be started, and a sminos found older then stops the waker', async () => {
    const t = harness([waitingRow({ session: S1, targetState: 'running' })]);
    t.fake.add(A, S1, { holder: { kind: 'self' } as SessionRecord['holder'] });
    t.door.waitingAnswers.push(() => ({ ok: false, why: 'not-runnable', detail: 'The sminos command could not be started.' }));
    const waker = t.start();
    t.door.version = 4; // a plugin update moved the command to an older one
    await settle(waker);
    expect(t.count('setVersion')).toBe(2);
    expect(waker.running()).toBe(false);
    expect(t.runningChanged()).toBe(2); // on, then off
    expect(t.count('tell')).toBe(0);
    waker.stop();
  });
});

describe('a launch (C.d: the second predicate)', () => {
  it('an owed row whose target is gone: the statement of need, everything again, the acquisition, then one `tell`, in that order', async () => {
    const t = harness([waitingRow({ session: S1 })]);
    t.fake.add(A, S1);
    const waker = t.start();
    await settle(waker);
    expect(t.door.calls.slice(0, 6)).toEqual(['setVersion', 'waiting', 'want', 'waiting', 'acquire', 'tell']);
    expect(t.fake.acquired).toEqual([{ appSessionId: A, reason: 'resume', options: { requireEmptyMessage: true } }]);
    expect(t.tellsOf()).toEqual([[{ v: 1, key: expect.stringMatching(/^[0-9a-f-]{36}$/), act: 'tell', task: 't1', session: S1, keys: ['t1.1'] }]]);
    expect(t.logs).toContain(`[board waker] ${A}: started for t1.1`);
    // retold: another pass asks and starts nothing
    t.watch.stamp();
    t.clock.advance(RECHECK);
    await settle(waker);
    expect([t.count('acquire'), t.count('tell')]).toEqual([1, 1]);
    waker.stop();
  });

  it('a session the index does not hold, an archived one, one MAWS never launched, one with no transcript and one a terminal ran last: no host is reached, each joins preflight with one log line', async () => {
    const sessions = ['5eed0000-0000-4000-8000-0000000000c1', '5eed0000-0000-4000-8000-0000000000c2', '5eed0000-0000-4000-8000-0000000000c3', '5eed0000-0000-4000-8000-0000000000c4', '5eed0000-0000-4000-8000-0000000000c5'];
    const t = harness(sessions.map((session, i) => waitingRow({ session, key: `t${i + 1}.1`, seq: i + 3 })));
    t.fake.add('app-c2' as AppSessionId, sessions[1]!, { archived: true });
    t.fake.add('app-c3' as AppSessionId, sessions[2]!, { launched: false });
    t.fake.add('app-c4' as AppSessionId, sessions[3]!);
    t.fake.writers.delete('app-c4' as AppSessionId);
    t.fake.add('app-c5' as AppSessionId, sessions[4]!, { writer: 'cli' });
    const waker = t.start();
    await settle(waker);
    t.watch.stamp();
    await settle(waker);
    expect([t.fake.wants, t.count('acquire'), t.count('tell')]).toEqual([0, 0, 0]);
    expect(t.logs).toEqual([
      `[board waker] ${sessions[0]}: not started (the index holds no such session)`,
      '[board waker] app-c2: not started (archived)',
      '[board waker] app-c3: not started (MAWS never launched it)',
      '[board waker] app-c4: not started (it has no transcript)',
      '[board waker] app-c5: not started (MAWS did not run it last)',
    ]);
    waker.stop();
  });

  it('a session the index did not hold yet is started once the index lists it', async () => {
    const t = harness([waitingRow({ session: S1 })]);
    const waker = t.start();
    await settle(waker);
    expect(t.count('acquire')).toBe(0);
    t.fake.add(A, S1);
    t.fake.change(A);
    await settle(waker);
    expect(t.fake.acquired.map((call) => call.appSessionId)).toEqual([A]);
    waker.stop();
  });

  it('a record whose holder is not none starts nothing, and joins no preflight: its process leaving starts it', async () => {
    const t = harness([waitingRow({ session: S1 })]);
    t.fake.add(A, S1, { holder: { kind: 'self' } as SessionRecord['holder'] });
    const waker = t.start();
    await settle(waker);
    expect([t.fake.wants, t.count('acquire')]).toEqual([0, 0]);
    t.fake.set(S1, { holder: { kind: 'none' } as SessionRecord['holder'] });
    await settle(waker);
    expect(t.count('acquire')).toBe(1);
    waker.stop();
  });
});

describe('a running target is told with no launch (the first predicate without the second)', () => {
  it('an owed row whose target a pass finds running: one `tell`, no want, no acquire', async () => {
    const t = harness([waitingRow({ session: S1, targetState: 'running' })]);
    t.fake.add(A, S1, { holder: { kind: 'self' } as SessionRecord['holder'] });
    const waker = t.start();
    await settle(waker);
    expect([t.fake.wants, t.count('acquire'), t.count('tell')]).toEqual([0, 0, 1]);
    expect(t.tellsOf()[0]!.map((line) => [line.task, line.session, line.keys])).toEqual([['t1', S1, ['t1.1']]]);
    waker.stop();
  });
});

describe('the telling (C.g, C.h)', () => {
  it('one line a task, naming the target’s session and that task’s owed keys alone: two keys of one task one line, two tasks two lines in one call, one start', async () => {
    const t = harness([
      waitingRow({ session: S1, key: 't1.1' }),
      waitingRow({ session: S1, key: 't1.2', seq: 4 }),
      waitingRow({ session: S1, key: 't1.3', seq: 5, wake: false }),
      waitingRow({ session: S1, key: 't1.4', seq: 6, send: { state: 'sent', how: 'notice', at: '2026-11-27T16:05:01.000Z', session: S1, agent: null, liveOnly: false, project: null, answer: 'sent' } }),
      waitingRow({ session: S1, key: 't2.1', seq: 7 }),
    ]);
    t.fake.add(A, S1);
    const waker = t.start();
    await settle(waker);
    expect(t.count('acquire')).toBe(1);
    expect(t.tellsOf().map((call) => call.map((line) => [line.task, line.session, line.keys]))).toEqual([[['t1', S1, ['t1.1', 't1.2']], ['t2', S1, ['t2.1']]]]);
    for (const text of t.door.tells.flat()) expect(lineText(readTellLine(text)!)).toBe(text); // lineText's output, each
    waker.stop();
  });

  it('a launch is spent by the key: a session started and given up on (`not-addressable`) whose process goes is not started again in this load, at the index’s notice, a stamp, a recheck or a welcome; a new waker starts it once', async () => {
    const t = harness([waitingRow({ session: S1 })]);
    t.fake.add(A, S1);
    for (let i = 0; i < 4; i += 1) t.door.answers.push(refusedAll('not-addressable'));
    const waker = t.start();
    await settle(waker);
    for (const wait of WAKE.tellAgainMs) {
      t.clock.advance(wait);
      await settle(waker);
    }
    expect([t.count('acquire'), t.count('tell')]).toEqual([1, 4]);
    expect(new Set(t.tellsOf().flat().map((line) => line.key)).size).toBe(4); // a new key each time
    expect(t.logs.filter((line) => line.includes('given up'))).toEqual([`[board waker] ${A}: t1.1 not told (it is a member of no project); given up in this load`]);
    t.fake.set(S1, { holder: { kind: 'none' } as SessionRecord['holder'] }); // self, then none: the index's own notice
    await settle(waker);
    t.watch.stamp();
    await settle(waker);
    t.clock.advance(RECHECK);
    await settle(waker);
    t.fake.welcome();
    await settle(waker);
    expect([t.count('acquire'), t.count('tell')]).toEqual([1, 4]);
    waker.stop();
    const again = t.start();
    await settle(again);
    expect([t.count('acquire'), t.count('tell')]).toEqual([2, 5]);
    again.stop();
  });

  it('a launch is spent by the key: a session that exits untold after `not-running` is not started again in this load', async () => {
    const t = harness([waitingRow({ session: S1 })]);
    t.fake.add(A, S1);
    t.door.answers.push(refusedAll('not-running'));
    const waker = t.start();
    await settle(waker);
    t.fake.set(S1, { holder: { kind: 'none' } as SessionRecord['holder'] }); // it exits; the read shows it gone
    await settle(waker);
    for (const wait of [...WAKE.tellAgainMs, RECHECK]) {
      t.clock.advance(wait);
      await settle(waker);
    }
    t.fake.welcome();
    await settle(waker);
    expect([t.count('acquire'), t.count('tell')]).toEqual([1, 1]);
    waker.stop();
  });

  it('`not-running` through the last of tellAgainMs: asked again at each recheck while the target runs, under a new key each time, with no acquire', async () => {
    const t = harness([waitingRow({ session: S1, targetState: 'running' })]);
    t.fake.add(A, S1, { holder: { kind: 'self' } as SessionRecord['holder'] });
    for (let i = 0; i < 5; i += 1) t.door.answers.push(refusedAll('not-running'));
    const waker = t.start();
    await settle(waker);
    for (const wait of WAKE.tellAgainMs) {
      t.clock.advance(wait);
      await settle(waker);
    }
    expect(t.count('tell')).toBe(4);
    expect(t.clock.armed()).toEqual([RECHECK]);
    t.clock.advance(RECHECK);
    await settle(waker);
    expect(t.count('tell')).toBe(5);
    t.clock.advance(RECHECK);
    await settle(waker);
    expect(t.count('tell')).toBe(6); // applied at last
    expect(t.door.rows[0]!.retold).not.toBeNull();
    expect(new Set(t.tellsOf().flat().map((line) => line.key)).size).toBe(6);
    expect(t.count('acquire')).toBe(0);
    waker.stop();
  });

  it('`not-target`: nothing more is sent for that line; the next pass judges the new target by the predicates', async () => {
    const t = harness([waitingRow({ session: S1, targetState: 'running' })]);
    t.fake.add(A, S1, { holder: { kind: 'self' } as SessionRecord['holder'] });
    t.fake.add(B, S2, { holder: { kind: 'self' } as SessionRecord['holder'] });
    const pinned = JSON.parse(boardStep('tell-not-the-target').stdout) as BoardVerdict; // the pin's own answer, under this line's key
    t.door.answers.push((texts) => ({ ok: true, verdicts: [{ ...pinned, key: readTellLine(texts[0]!)!.key }] }));
    const waker = t.start();
    await settle(waker);
    t.watch.stamp();
    t.clock.advance(RECHECK);
    await settle(waker);
    expect(t.tellsOf().flat().map((line) => line.session)).toEqual([S1]);
    t.door.rows[0]!.target.session = S2; // the conversation was cleared: its successor is the target
    t.watch.stamp();
    await settle(waker);
    expect(t.tellsOf().flat().map((line) => [line.session, line.keys])).toEqual([[S1, ['t1.1']], [S2, ['t1.1']]]);
    waker.stop();
  });

  it('an unknown result is the same bytes: a call applied whose answer was lost is sent again as it was, and the door’s first verdict ends it with one retold', async () => {
    const t = harness([waitingRow({ session: S1 })]);
    t.fake.add(A, S1);
    t.door.answers.push((texts) => (texts.forEach((text) => t.decide(text)), unanswered()));
    const waker = t.start();
    await settle(waker);
    const retold = t.door.rows[0]!.retold;
    expect(retold).not.toBeNull();
    t.clock.advance(WAKE.tellAgainMs[0]);
    await settle(waker);
    expect(t.door.tells).toHaveLength(2);
    expect(t.door.tells[1]).toEqual(t.door.tells[0]); // not a rebuilt line
    expect(t.door.rows[0]!.retold).toBe(retold);
    t.clock.advance(RECHECK);
    await settle(waker);
    expect(t.door.tells).toHaveLength(2);
    waker.stop();
  });

  it('the door’s limits: fifty-one tasks of one session make one acquire and two calls of fifty lines and one; the first unanswered is sent again as its own fifty lines, while the one refused is rebuilt under a new key', async () => {
    const t = harness(Array.from({ length: 51 }, (_, i) => waitingRow({ session: S1, key: `t${i + 1}.1`, seq: i + 3 })));
    t.fake.add(A, S1);
    t.door.answers.push(unanswered, refusedAll('not-running'));
    const waker = t.start();
    await settle(waker);
    expect(t.count('acquire')).toBe(1);
    expect(t.door.tells.map((call) => call.length)).toEqual([50, 1]);
    expect(new Set(t.tellsOf().flat().map((line) => line.key)).size).toBe(51);
    t.clock.advance(WAKE.tellAgainMs[0]);
    await settle(waker);
    expect(t.door.tells).toHaveLength(4);
    const [rebuilt, resent] = t.door.tells.slice(2);
    expect(resent).toEqual(t.door.tells[0]);
    expect(readTellLine(rebuilt![0]!)).toMatchObject({ task: 't51', keys: ['t51.1'] });
    expect(rebuilt).not.toEqual(t.door.tells[1]);
    expect(t.door.rows.every((row) => row.retold !== null)).toBe(true);
    waker.stop();
  });
});

describe('after `want` (the start’s step c)', () => {
  const cases: [string, (t: ReturnType<typeof harness>) => void][] = [
    ['the record was archived', (t) => t.fake.set(S1, { archived: true })],
    ['the row was retold', (t) => void (t.door.rows[0]!.retold = iso(T0))],
  ];
  it.each(cases)('%s while `want` was held: `want` resolves and nothing is acquired', async (_name, meanwhile) => {
    const t = harness([waitingRow({ session: S1 })]);
    t.fake.add(A, S1);
    t.fake.want = async () => meanwhile(t);
    const waker = t.start();
    await settle(waker);
    expect([t.fake.wants, t.count('acquire'), t.count('tell')]).toEqual([1, 0, 0]);
    waker.stop();
  });
});

describe('quieting and recovery (Q22)', () => {
  const failed = (): AcquireOutcome => ({ status: 'failed', appSessionId: A, message: 'the session is still stopping', resources: {} as never });
  async function threeRetriesSpent(t: ReturnType<typeof harness>, waker: BoardWaker) {
    await settle(waker);
    for (const wait of START_RETRIES_MS) {
      t.clock.advance(wait);
      await settle(waker);
    }
  }

  it('the ladder: three retries, then nothing armed but the recheck; the recheck starts it again once the failure is lifted', async () => {
    const t = harness([waitingRow({ session: S1 })]);
    t.fake.add(A, S1);
    t.fake.outcomes.push(failed(), failed(), failed(), failed());
    const waker = t.start();
    await threeRetriesSpent(t, waker);
    expect(t.count('acquire')).toBe(4);
    expect(t.clock.armed()).toEqual([RECHECK]); // no fourth retry
    t.watch.stamp(); // nothing new
    await settle(waker);
    expect(t.count('acquire')).toBe(4);
    t.clock.advance(RECHECK);
    await settle(waker);
    expect([t.count('acquire'), t.count('tell')]).toEqual([5, 1]);
    waker.stop();
  });
});

describe('the acquisition’s table, with the session service’s shapes', () => {
  it('a message the person left waiting: refused, not retried until its index row changes, the message is let go, or the recheck', async () => {
    const t = harness([waitingRow({ session: S1 })]);
    t.fake.add(A, S1);
    const pending = (): AcquireOutcome => ({ status: 'refused', appSessionId: A, reason: 'busy', message: PENDING_MESSAGE_REFUSAL });
    t.fake.outcomes.push(pending(), pending(), pending());
    const waker = t.start();
    await settle(waker);
    expect(t.clock.armed()).toEqual([RECHECK]);
    t.watch.stamp();
    await settle(waker);
    expect(t.count('acquire')).toBe(1);
    t.fake.change(A);
    await settle(waker);
    expect(t.count('acquire')).toBe(2);
    t.fake.messageCleared(A);
    await settle(waker);
    expect(t.count('acquire')).toBe(3);
    t.clock.advance(RECHECK);
    await settle(waker);
    expect([t.count('acquire'), t.count('tell')]).toEqual([4, 1]);
    waker.stop();
  });

  it('needs_trust, missing_directory, archived, invalid and held: preflight, one log line, nothing armed; the session’s change tries it again', async () => {
    for (const outcome of [
      { status: 'needs_trust', appSessionId: A, trust: {} as never },
      { status: 'missing_directory', appSessionId: A, directory: '/tmp/maws-board-waker-gone' },
      { status: 'archived', appSessionId: A },
      { status: 'invalid', appSessionId: A, field: 'model', message: 'no such model' },
      { status: 'held', appSessionId: A, holder: { kind: 'terminal', pid: 4242 }, attach: {} as never },
    ] as AcquireOutcome[]) {
      const t = harness([waitingRow({ session: S1 })]);
      t.fake.add(A, S1);
      t.fake.outcomes.push(outcome);
      const waker = t.start();
      await settle(waker);
      t.watch.stamp();
      t.clock.advance(RECHECK);
      await settle(waker);
      expect(t.count('acquire'), outcome.status).toBe(1);
      expect(t.clock.armed(), outcome.status).toEqual([]);
      expect(t.logs, outcome.status).toHaveLength(1);
      t.fake.change(A);
      await settle(waker);
      expect(t.count('acquire'), outcome.status).toBe(2);
      waker.stop();
    }
  });

  it('failed, relay_unreachable, a refusal for another reason, a thrown acquisition and `want` rejecting may pass: the ladder, then recovery', async () => {
    const t = harness([waitingRow({ session: S1 })]);
    t.fake.add(A, S1);
    t.fake.outcomes.push(
      { status: 'failed', appSessionId: A, message: 'the session is still stopping', resources: {} as never },
      { status: 'relay_unreachable', appSessionId: A, health: {} as never },
      { status: 'refused', appSessionId: A, reason: 'unknown_session', message: 'not known yet' },
    );
    const waker = t.start();
    await settle(waker);
    expect(t.clock.armed()).toEqual([START_RETRIES_MS[0]]);
    t.clock.advance(START_RETRIES_MS[0]);
    await settle(waker);
    expect(t.clock.armed()).toEqual([START_RETRIES_MS[1]]);
    t.clock.advance(START_RETRIES_MS[1]);
    await settle(waker);
    expect(t.clock.armed()).toEqual([START_RETRIES_MS[2]]);
    t.fake.outcomes.push(new Error('the transport closed'));
    t.fake.welcome(); // begins again at once: the thrown one
    await settle(waker);
    expect(t.count('acquire')).toBe(4);
    t.fake.want = () => Promise.reject(new Error('no engine host was welcomed within 60 s'));
    t.fake.welcome();
    await settle(waker);
    expect(t.count('acquire')).toBe(4); // `want` rejected: no acquisition
    t.fake.want = null;
    t.fake.welcome();
    await settle(waker);
    expect([t.count('acquire'), t.count('tell')]).toEqual([5, 1]);
    waker.stop();
  });
});

describe('the release’s notice (Q23), on the waker', () => {
  it('a start held in `want`: the pass ends at once, nothing is acquired, no timer stays armed, and no trigger begins a pass', async () => {
    const t = harness([waitingRow({ session: S1 })]);
    t.fake.add(A, S1);
    const want = held();
    t.fake.want = () => want.promise;
    const waker = t.start();
    await until(() => t.fake.wants === 1, 'want');
    waker.quiesce();
    await settle(waker);
    expect(t.work.busy()).toBe(false);
    expect(waker.running()).toBe(false);
    expect(t.clock.armed()).toEqual([]);
    const calls = t.door.calls.length;
    t.watch.stamp();
    t.fake.welcome();
    t.fake.change(A);
    want.resolve();
    await settle(waker);
    expect(t.door.calls.length).toBe(calls);
    expect(t.count('acquire')).toBe(0);
    waker.stop();
  });

  it('a start at `acquire`: its answer is waited for, the telling’s first call is sent and waited for, and a `not-running` then arms nothing', async () => {
    const t = harness([waitingRow({ session: S1 })]);
    t.fake.add(A, S1);
    const acquisition = held<AcquireOutcome>();
    t.fake.outcomes.push(acquisition.promise);
    const told = held<BoardTellResult>();
    t.door.answers.push(() => told.promise);
    const waker = t.start();
    await until(() => t.count('acquire') === 1, 'the acquisition');
    waker.quiesce();
    let idle = false;
    void waker.idle().then(() => (idle = true));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect([idle, t.work.busy()]).toEqual([false, true]);
    acquisition.resolve(ready(A));
    await until(() => t.count('tell') === 1, 'the telling’s first call');
    expect(idle).toBe(false);
    told.resolve(refusedAll('not-running')(t.door.tells[0]!));
    await settle(waker);
    expect([idle, t.work.busy()]).toEqual([true, false]);
    expect(t.clock.armed()).toEqual([]);
    expect(t.count('tell')).toBe(1);
    waker.stop();
  });
});

// B2's stand-in through the real service: the pin's own steps, in order
describe('the telling through the door: the pin’s `tell` steps, replayed', { timeout: 30_000 }, () => {
  const A3 = '5eed0000-0000-4000-8000-0000000000a3'; // the pin's asker
  const APP = 'app-board-a3' as AppSessionId;

  function door(fixture: string) {
    const dir = tempDir();
    const home = join(dir, 'home');
    mkdirSync(home);
    seedStore(home, fixture, 'before');
    const targets = join(dir, 'targets.json');
    writeFileSync(targets, JSON.stringify({ [A3]: { state: 'gone', runner: 'maws' } }));
    const heard = join(dir, 'heard.jsonl');
    const service = createTaskBoardService({
      home: Promise.resolve(home),
      shell: knownShell({ PATH: process.env.PATH ?? '', MAWS_SMINOS_CLI: installedStandIn(join(dir, 'plugin'), 5), FAKE_SMINOS_TARGETS: targets, FAKE_SMINOS_BOARD_HEARD: heard }),
      env: {},
      configHome: Promise.resolve(join(dir, 'no-config')),
      copies: join(dir, 'copies'),
      locate: { underTest: true },
      timing: { doorAgainMs: 20 },
    });
    const { fake, sessions, host, lastWriter } = fakeSessions();
    fake.add(APP, A3);
    const logs: string[] = [];
    const start = () => startBoardWaker({ board: service, watch: fakeWatch().deps, sessions, host, lastWriter, work: new Work(), clock: fakeClock(), log: (line) => void logs.push(line) });
    const store = () => JSON.parse(readFileSync(join(home, 'tasks', 'state.json'), 'utf8')) as { tasks: Record<string, { outcomes: { key: string; shown: unknown; retold?: string | null; send: { state: string } | null }[] }> };
    const acts = () => heardCalls(heard).filter((call) => call.argv.join(' ') === 'task act');
    return { fake, logs, start, store, acts, stage: (name: string) => stageStep(home, name) };
  }
  const outcome = (d: ReturnType<typeof door>) => d.store().tasks.t1!.outcomes[0]!;
  const fixtureLine = (name: string) => boardStep(name).stdin!.trimEnd();
  // the line the waker sent, and the pin's, alike but for the key
  const keyless = (text: string) => text.replace(/"key":"[0-9a-f-]{36}"/, '"key":"-"');

  it('C.g: after `ready`, one `tell` line, the pin’s `tell-sends-now` but for its key; the store reads it retold and sent; another pass, and a new waker, ask and start nothing; no `shown`, no title in a log', async () => {
    const d = door('tell-sends-now');
    d.stage('tell-sends-now');
    const waker = d.start();
    await settle(waker);
    expect(d.fake.acquired.map((call) => call.appSessionId)).toEqual([APP]);
    const [act] = d.acts();
    expect(d.acts()).toHaveLength(1);
    const line = act!.stdin.trimEnd();
    expect(keyless(line)).toBe(keyless(fixtureLine('tell-sends-now')));
    expect(lineText(readTellLine(line)!)).toBe(line);
    expect(outcome(d)).toMatchObject({ retold: expect.any(String), send: { state: 'sent' } });
    waker.stop();
    const again = d.start();
    await settle(again);
    expect([d.fake.acquired.length, d.acts().length]).toEqual([1, 1]);
    expect(d.acts().some((call) => call.stdin.includes('"act":"shown"'))).toBe(false);
    expect(d.logs.join('\n')).not.toMatch(/Log in to the console|alpha/);
    again.stop();
  });
});

// The review's round on M4: the start's step c in its order, each line's own result and ladder, a refusal read under a
// change that came first, the counts a host's return or a new key begins afresh, and the triggers
describe('step c in its order (the record, `waiting()`, then the writer, then the holder with the call)', () => {
  const plain = (t: ReturnType<typeof harness>) => (): WaitingRead => ({ ok: true, waiting: { v: 1, seq: t.door.seq, waiting: structuredClone(t.door.rows) } });

  it('reads the transcript’s last writer after its second `waiting()`: a terminal writing during that read is seen, and nothing is acquired', async () => {
    const t = harness([waitingRow({ session: S1 })]);
    t.fake.add(A, S1);
    t.door.waitingAnswers.push(plain(t), () => (t.fake.writers.set(A, 'cli'), plain(t)()));
    const waker = t.start();
    await settle(waker);
    expect([t.fake.wants, t.count('waiting'), t.count('acquire')]).toEqual([1, 2, 0]);
    expect(t.logs).toContain(`[board waker] ${A}: not started (MAWS did not run it last)`);
    waker.stop();
  });

  it('reads the holder with the call: a process taking the session during the second `waiting()` is seen, and nothing is acquired', async () => {
    const t = harness([waitingRow({ session: S1 })]);
    t.fake.add(A, S1);
    t.door.waitingAnswers.push(plain(t), () => (t.fake.set(S1, { holder: { kind: 'terminal', pid: 4242 } as SessionRecord['holder'] }), plain(t)()));
    const waker = t.start();
    await settle(waker);
    expect([t.fake.wants, t.count('acquire')]).toEqual([1, 0]); // the change's own pass finds it held, too
    waker.stop();
  });

  it('hands rows whose target the second read finds running to the telling, with no launch and no other trigger', async () => {
    const t = harness([waitingRow({ session: S1 })]);
    t.fake.add(A, S1);
    t.door.waitingAnswers.push(plain(t), () => {
      t.door.rows.forEach((row) => (row.target.state = 'running'));
      return plain(t)();
    });
    const waker = t.start();
    await settle(waker);
    expect([t.fake.wants, t.count('acquire'), t.count('tell')]).toEqual([1, 0, 1]);
    expect(t.tellsOf()[0]!.map((line) => [line.session, line.keys])).toEqual([[S1, ['t1.1']]]);
    waker.stop();
  });
});

describe('each line’s own result and ladder', () => {
  const refused = (reason: 'not-running' | 'not-addressable', text: string): BoardVerdict => ({ v: 1, key: readTellLine(text)!.key, act: 'tell', verdict: 'refused', reason });

  it('a refused key that is retold by the next ask is not asked again under a new key', async () => {
    const t = harness([waitingRow({ session: S1, targetState: 'running' })]);
    t.fake.add(A, S1, { holder: { kind: 'self' } as SessionRecord['holder'] });
    t.door.answers.push(refusedAll('not-running'));
    const waker = t.start();
    await settle(waker);
    t.door.rows[0]!.retold = iso(T0);
    for (const wait of [...WAKE.tellAgainMs, RECHECK]) {
      t.clock.advance(wait);
      await settle(waker);
    }
    expect(t.count('tell')).toBe(1);
    waker.stop();
  });

  it('a kept refusal and an unanswered neighbour in one call: the refused line is asked under a new key, the other sent again as its own bytes', async () => {
    const t = harness([waitingRow({ session: S1 }), waitingRow({ session: S1, key: 't2.1', seq: 4 })]);
    t.fake.add(A, S1);
    t.door.answers.push((texts) => ({ ok: true, verdicts: [refused('not-running', texts[0]!), null] }));
    const waker = t.start();
    await settle(waker);
    const [first] = t.door.tells;
    t.clock.advance(WAKE.tellAgainMs[0]);
    await settle(waker);
    const [rebuilt, resent] = t.door.tells.slice(1);
    expect(readTellLine(rebuilt![0]!)).toMatchObject({ task: 't1', keys: ['t1.1'] });
    expect(rebuilt![0]).not.toBe(first![0]);
    expect(resent).toEqual([first![1]]);
    expect(t.door.rows.every((row) => row.retold !== null)).toBe(true);
    waker.stop();
  });

  it('a new task’s first `not-addressable`, in a session whose older line ran out its ladder, begins a ladder of its own, the older one’s left as it was', async () => {
    const t = harness([waitingRow({ session: S1, targetState: 'running' })]);
    t.fake.add(A, S1, { holder: { kind: 'self' } as SessionRecord['holder'] });
    for (let i = 0; i < 12; i += 1) t.door.answers.push((texts) => ({ ok: true, verdicts: texts.map((text) => refused(readTellLine(text)!.task === 't1' ? 'not-running' : 'not-addressable', text)) }));
    const waker = t.start();
    await settle(waker);
    for (const wait of WAKE.tellAgainMs) {
      t.clock.advance(wait);
      await settle(waker);
    }
    expect(t.count('tell')).toBe(4); // t1's ladder ran out: the recheck's now
    t.door.rows.push(waitingRow({ session: S1, key: 't2.1', targetState: 'running', seq: 6 }));
    t.watch.stamp();
    await settle(waker);
    expect(t.tellsOf()[4]!.map((line) => line.task)).toEqual(['t2']);
    expect(t.logs.filter((line) => line.includes('given up'))).toEqual([]);
    t.clock.advance(WAKE.tellAgainMs[0]);
    await settle(waker);
    expect(t.tellsOf().slice(5).map((call) => call.map((line) => line.task))).toEqual([['t2']]); // t2 again, not t1
    waker.stop();
  });

  it('an unanswered line keeps its key and bytes across its session going away: running, unanswered, gone, then started, it is sent again as it was', async () => {
    const t = harness([waitingRow({ session: S1, targetState: 'running' })]);
    t.fake.add(A, S1, { holder: { kind: 'self' } as SessionRecord['holder'] });
    t.door.answers.push(unanswered);
    const waker = t.start();
    await settle(waker);
    t.door.rows[0]!.target.state = 'gone';
    t.fake.set(S1, { holder: { kind: 'none' } as SessionRecord['holder'] });
    await settle(waker);
    expect(t.count('acquire')).toBe(1);
    expect(t.door.tells).toHaveLength(2);
    expect(t.door.tells[1]).toEqual(t.door.tells[0]);
    expect(t.door.rows[0]!.retold).not.toBeNull();
    waker.stop();
  });

  it('a terminal taking the session over, read with no `gone` between: the unanswered line waits, its bytes kept, for MAWS’s run', async () => {
    const t = harness([waitingRow({ session: S1, targetState: 'running' })]);
    t.fake.add(A, S1, { holder: { kind: 'self' } as SessionRecord['holder'] });
    t.door.answers.push(unanswered);
    const waker = t.start();
    await settle(waker);
    const row = t.door.rows[0]!;
    row.target.runner = 'terminal'; // running still, a terminal's now
    t.fake.set(S1, { holder: { kind: 'terminal', pid: 4242 } as SessionRecord['holder'] });
    await settle(waker);
    for (const wait of [...WAKE.tellAgainMs, RECHECK]) {
      t.clock.advance(wait);
      await settle(waker);
    }
    expect(t.door.tells).toHaveLength(1);
    row.target.runner = 'maws'; // MAWS runs it again
    t.fake.set(S1, { holder: { kind: 'self' } as SessionRecord['holder'] });
    t.watch.stamp();
    await settle(waker);
    expect(t.door.tells).toHaveLength(2);
    expect(t.door.tells[1]).toEqual(t.door.tells[0]);
    waker.stop();
  });

  it('a `ready` cuts a refused line’s wait short without spending it: a `not-addressable` after the launch is asked again, then applied', async () => {
    const t = harness([waitingRow({ session: S1, targetState: 'running' })]);
    t.fake.add(A, S1, { holder: { kind: 'self' } as SessionRecord['holder'] });
    t.fake.add(B, S2, { holder: { kind: 'self' } as SessionRecord['holder'] });
    for (let i = 0; i < 3; i += 1) t.door.answers.push(refusedAll('not-running'));
    const waker = t.start();
    await settle(waker);
    for (const wait of WAKE.tellAgainMs.slice(0, 2)) {
      t.clock.advance(wait);
      await settle(waker);
    }
    expect(t.count('tell')).toBe(3); // the third refused: its last wait armed
    // a pass reads A gone while MAWS still holds it, tells B (held), and A's process goes meanwhile; A is launched
    const bCall = held<BoardTellResult>();
    t.door.answers.push(() => bCall.promise, refusedAll('not-addressable'));
    t.door.rows[0]!.target.state = 'gone';
    t.door.rows.push(waitingRow({ session: S2, key: 't2.1', targetState: 'running', seq: 6 }));
    t.watch.stamp();
    await until(() => t.count('tell') === 4, 'B’s call');
    t.fake.set(S1, { holder: { kind: 'none' } as SessionRecord['holder'] });
    bCall.resolve({ ok: true, verdicts: [t.decide(t.door.tells[3]![0]!)] });
    await settle(waker);
    expect(t.count('acquire')).toBe(1);
    expect(t.count('tell')).toBe(5); // A's line at once after the launch: refused not-addressable
    expect(t.logs.filter((line) => line.includes('given up'))).toEqual([]);
    t.clock.advance(WAKE.tellAgainMs[2]);
    await settle(waker);
    expect(t.count('tell')).toBe(6);
    expect(t.door.rows[0]!.retold).not.toBeNull();
    waker.stop();
  });
});

describe('a refusal read under a change that came first is not latched', () => {
  it('`held`, answered after the index announced the holder gone: tried again on the ladder', async () => {
    const t = harness([waitingRow({ session: S1 })]);
    t.fake.add(A, S1);
    const answer = held<AcquireOutcome>();
    t.fake.outcomes.push(answer.promise);
    const waker = t.start();
    await until(() => t.count('acquire') === 1, 'the acquisition');
    t.fake.change(A); // the other holder's departure, heard before the answer
    answer.resolve({ status: 'held', appSessionId: A, holder: { kind: 'terminal', pid: 4242 }, attach: {} as never } as AcquireOutcome);
    await settle(waker);
    expect(t.clock.armed()).toContain(START_RETRIES_MS[0]);
    t.clock.advance(START_RETRIES_MS[0]);
    await settle(waker);
    expect([t.count('acquire'), t.count('tell')]).toEqual([2, 1]);
    waker.stop();
  });

  it('a waiting message, let go before its refusal came: tried again on the ladder', async () => {
    const t = harness([waitingRow({ session: S1 })]);
    t.fake.add(A, S1);
    const answer = held<AcquireOutcome>();
    t.fake.outcomes.push(answer.promise);
    const waker = t.start();
    await until(() => t.count('acquire') === 1, 'the acquisition');
    t.fake.messageCleared(A);
    answer.resolve({ status: 'refused', appSessionId: A, reason: 'busy', message: PENDING_MESSAGE_REFUSAL });
    await settle(waker);
    t.clock.advance(START_RETRIES_MS[0]);
    await settle(waker);
    expect([t.count('acquire'), t.count('tell')]).toEqual([2, 1]);
    waker.stop();
  });
});

describe('the writer’s answer, and the release’s notice, around the call', () => {
  it('MAWS read as the last writer, a terminal’s write and exit announced before that read answered: no answer, and nothing acquired', async () => {
    const t = harness([waitingRow({ session: S1 })]);
    t.fake.add(A, S1);
    const hold = held();
    t.fake.want = async () => {
      t.fake.writerHold = hold.promise; // step c's read of the writer is the one held
    };
    const waker = t.start();
    await until(() => t.fake.writerReads === 2, 'step c’s read of the writer');
    t.fake.writers.set(A, 'cli');
    t.fake.writerHold = null;
    t.fake.change(A); // the terminal wrote and exited: the holder is none again
    hold.resolve();
    await settle(waker);
    expect(t.count('acquire')).toBe(0);
    expect(t.logs).toContain(`[board waker] ${A}: not started (MAWS did not run it last)`);
    waker.stop();
  });

  it('a release’s notice landing as a writer’s read answers, at whatever turn after it, is followed by neither `want` nor `acquire`', async () => {
    for (const read of [1, 2]) {
      for (let turns = 0; turns < 16; turns += 1) {
        const t = harness([waitingRow({ session: S1 })]);
        t.fake.add(A, S1);
        const hold = held();
        if (read === 1) t.fake.writerHold = hold.promise;
        else {
          t.fake.want = async () => {
            t.fake.writerHold = hold.promise;
          };
        }
        const waker = t.start();
        await until(() => t.fake.writerReads === read, 'the writer’s read');
        t.fake.writerHold = null;
        hold.resolve();
        let turn = Promise.resolve();
        for (let i = 0; i < turns; i += 1) turn = turn.then(() => {});
        void turn.then(() => {
          t.door.calls.push('quiesce');
          waker.quiesce();
        });
        await settle(waker);
        const after = t.door.calls.slice(t.door.calls.indexOf('quiesce'));
        expect(after.filter((call) => call === 'want' || call === 'acquire'), `read ${read}, ${turns} turns`).toEqual([]);
        waker.stop();
      }
    }
  });
});

describe('the counts begun afresh, and the watch’s reads', () => {
  const failed = (): AcquireOutcome => ({ status: 'failed', appSessionId: A, message: 'the session is still stopping', resources: {} as never });

  it('a welcome of the host begins the ladder again from its first wait', async () => {
    const t = harness([waitingRow({ session: S1 })]);
    t.fake.add(A, S1);
    t.fake.outcomes.push(failed(), failed(), failed(), failed(), failed());
    const waker = t.start();
    await settle(waker);
    for (const wait of START_RETRIES_MS) {
      t.clock.advance(wait);
      await settle(waker);
    }
    expect(t.clock.armed()).toEqual([RECHECK]);
    t.fake.welcome();
    await settle(waker);
    expect(t.count('acquire')).toBe(5);
    expect(t.clock.armed()).toContain(START_RETRIES_MS[0]);
    waker.stop();
  });

  it('a key not among a failed attempt’s keys begins at once, its count afresh', async () => {
    const t = harness([waitingRow({ session: S1 })]);
    t.fake.add(A, S1);
    t.fake.outcomes.push(failed(), failed(), failed());
    const waker = t.start();
    await settle(waker);
    t.clock.advance(START_RETRIES_MS[0]);
    await settle(waker);
    expect(t.clock.armed()).toContain(START_RETRIES_MS[1]);
    t.door.rows.push(waitingRow({ session: S1, key: 't2.1', seq: 8 }));
    t.watch.stamp();
    await settle(waker);
    expect(t.count('acquire')).toBe(3);
    expect(t.clock.armed()).toContain(START_RETRIES_MS[0]);
    waker.stop();
  });

  it('a key first seen at step c, an act landing during `want` of a spent attempt’s retry, begins the count afresh', async () => {
    const t = harness([waitingRow({ session: S1 })]);
    t.fake.add(A, S1);
    t.fake.outcomes.push(failed(), failed(), failed(), failed(), failed());
    const waker = t.start();
    await settle(waker);
    for (const wait of START_RETRIES_MS) {
      t.clock.advance(wait);
      await settle(waker);
    }
    expect(t.clock.armed()).toEqual([RECHECK]);
    t.fake.want = async () => {
      t.fake.want = null;
      t.door.rows.push(waitingRow({ session: S1, key: 't2.1', seq: 8 })); // the second act lands while the host is asked for
    };
    t.clock.advance(RECHECK);
    await settle(waker);
    expect(t.count('acquire')).toBe(5);
    expect(t.clock.armed()).toContain(START_RETRIES_MS[0]);
    waker.stop();
  });

  it('a read of the watch within an interval of the last pass is not dropped: its pass comes at the interval’s end', async () => {
    const t = harness();
    const waker = t.start();
    await settle(waker);
    expect(t.count('waiting')).toBe(1);
    t.clock.advance(10_000);
    t.watch.read();
    await settle(waker);
    expect(t.count('waiting')).toBe(1);
    t.clock.advance(20_000);
    await settle(waker);
    expect(t.count('waiting')).toBe(2);
    waker.stop();
  });
});
