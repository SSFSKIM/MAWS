import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import type { SessionDigest } from '@shared/ipc/schema';
import { digest, humanTurn, record, status } from '../../../test/support/builders';
import { ev } from '../../../test/support/events';
import { SessionReadModel, type ReadModelWriter, type SessionSource } from './read-model';

const A = 'app-a' as AppSessionId;
const B = 'app-b' as AppSessionId;
const { revision, ...digestInput } = digest(A, { phase: 'working', cost: { totalUsd: 2, sinceSeenUsd: 0.5 } });
void revision;

function source(): SessionSource & { writer: ReadModelWriter } {
  const s = {
    writer: null as unknown as ReadModelWriter,
    start(writer: ReadModelWriter) {
      s.writer = writer;
      return () => {};
    },
  };
  return s;
}

describe('read model snapshot matches events', () => {
  let model: SessionReadModel;
  let src: ReturnType<typeof source>;
  let emitted: SessionDigest[];

  beforeEach(() => {
    vi.restoreAllMocks();
    model = new SessionReadModel('index');
    src = source();
    model.register(src);
    src.writer.observeRecord(record(A));
    src.writer.observeRecord(record(B));
    emitted = [];
    model.on('digest', (d) => emitted.push(d));
  });

  it('answers the snapshot with exactly the last digest each session emitted', () => {
    src.writer.setDigest(digestInput);
    src.writer.fold(B, [ev('turn.started', {}), ev('tool.use', { toolName: 'Grep', input: {} })]);
    src.writer.fold(A, [ev('turn.ended', { costUsd: 3 })]);
    const last = new Map(emitted.map((d) => [d.appSessionId, d]));
    expect(model.digests().sort((x, y) => x.appSessionId.localeCompare(y.appSessionId))).toEqual([last.get(A), last.get(B)]);
  });

  it('takes the cost a transcript recorded for a session no process here priced, as seen when first read, and never over a process’s own', () => {
    src.writer.setDigest({ ...digestInput, cost: null });
    model.recordedCost(A, 4);
    expect(model.digest(A)?.cost).toEqual({ totalUsd: 4, sinceSeenUsd: 0 });
    model.recordedCost(A, 5);
    expect(model.digest(A)?.cost).toEqual({ totalUsd: 5, sinceSeenUsd: 1 });
    src.writer.fold(A, [ev('turn.started', {}), ev('turn.ended', { costUsd: 6 })]);
    model.recordedCost(A, 5);
    expect(model.digest(A)?.cost?.totalUsd).toBe(6);
  });

  it('computes cost since seen from the cost at the moment the session became visible', () => {
    src.writer.setDigest(digestInput); // total 2, since seen 0.5 → seen at 1.5
    src.writer.fold(A, [ev('usage.sample', { costUsd: 2.5 })]);
    expect(model.digests()[0].cost).toEqual({ totalUsd: 2.5, sinceSeenUsd: 1 });
    model.setVisible(A, true);
    expect(model.digests()[0].cost).toEqual({ totalUsd: 2.5, sinceSeenUsd: 0 });
    src.writer.fold(A, [ev('usage.sample', { costUsd: 2.75 })]);
    expect(model.digests()[0].cost?.sinceSeenUsd).toBe(0.25);
  });
});

// Liveness (Interfaces, digest fold): the parent's phase, activity and turn times move only while the session has a live
// process — an engine status in starting, initializing or ready, or a C4 replay run the host is playing.
// Tracker 2026-09-29: a resume the ledger cannot place alone (digest.ts, `restoring`) takes its restored part from the
// transcript, read as the batch's fold returns and landing as a correction of the session's cost. The figures are pass
// 3's (digest.test.ts): 0.0031984 at the first process's exit, 0.00593705 for the resume a SIGKILL ended before it
// recorded its total, so the next resume restores the older figure.
describe('a resume’s restored part, read from the transcript', () => {
  const FIRST = 0.0031983999999999997;
  const SECOND = 0.005937049999999999;
  const THIRD = FIRST + 0.001; // the next resume's first total: the older figure restored, plus a cheaper turn
  let src: ReturnType<typeof source>;
  let model: SessionReadModel;
  let reads: { appId: AppSessionId; answer(usd: number | null | Error): void }[];

  beforeEach(() => {
    reads = [];
    model = new SessionReadModel('index', (r) =>
      new Promise<number | null>((resolve, reject) => reads.push({ appId: r.appId, answer: (usd) => (usd instanceof Error ? reject(usd) : resolve(usd)) })),
    );
    src = source();
    model.register(src);
    src.writer.observeRecord(record(A));
  });
  const cost = () => model.digests().find((d) => d.appSessionId === A)?.cost?.totalUsd;
  const killedThenResumed = () => {
    src.writer.fold(A, [ev('turn.ended', { costUsd: FIRST }), ev('process.exited', {})]);
    src.writer.fold(A, [ev('turn.ended', { costUsd: SECOND }), ev('process.exited', { signal: 'SIGKILL', code: null, reason: 'crash' })]);
    src.writer.fold(A, [ev('turn.ended', { costUsd: THIRD })]);
  };

  it('reads once for the process, then corrects the cost: the older figure it restored is not counted twice', async () => {
    killedThenResumed();
    expect(reads.map((read) => read.appId)).toEqual([A]);
    expect(cost()).toBeCloseTo(SECOND + THIRD, 12); // the ledger's own rule until the transcript answers
    src.writer.fold(A, [ev('usage.sample', { costUsd: THIRD + 0.002 })]); // the same process: no second read
    expect(reads).toHaveLength(1);
    reads[0]!.answer(FIRST);
    await vi.waitFor(() => expect(cost()).toBeCloseTo(SECOND + 0.001 + 0.002, 12));
    src.writer.fold(A, [ev('usage.sample', { costUsd: THIRD + 0.003 })]); // later samples keep the corrected part
    expect(cost()).toBeCloseTo(SECOND + 0.001 + 0.003, 12);
  });

  it('a read that fails, or lands after the process it was for has exited, changes nothing', async () => {
    killedThenResumed();
    reads[0]!.answer(new Error('EACCES'));
    await Promise.resolve();
    expect(cost()).toBeCloseTo(SECOND + THIRD, 12);
    src.writer.fold(A, [ev('process.exited', { signal: 'SIGKILL', code: null, reason: 'crash' }), ev('turn.ended', { costUsd: THIRD })]);
    const before = cost();
    expect(reads).toHaveLength(2);
    src.writer.fold(A, [ev('process.exited', {})]);
    reads[1]!.answer(FIRST);
    await new Promise((resolve) => setImmediate(resolve));
    expect(cost()).toBe(before);
  });
});

describe('digest liveness', () => {
  let model: SessionReadModel;
  let src: ReturnType<typeof source>;
  const replayedTurn = () => [
    ev('turn.started', { seq: null, at: '2026-09-20T08:00:00Z' }),
    ev('tool.use', { seq: null, toolName: 'Bash', input: { command: 'ls' } }),
    ev('context.sample', { seq: null, totalTokens: 1000, maxTokens: 200000, percentage: 0.5, autoCompactThreshold: null }),
    ev('assistant.block.complete', { seq: null, block: { type: 'text', text: 'Replayed answer' } }),
    ev('turn.ended', { seq: null, at: '2026-09-20T08:01:00Z' }),
  ];
  const seed = (phase: 'exited' | 'foreign') => {
    const { revision: _r, ...d } = digest(A, { phase, lastAssistantLine: 'Seeded', lastTurnEndedAt: '2026-09-20T07:00:00Z' });
    void _r;
    src.writer.setDigest(d);
  };
  const current = () => model.digests().find((d) => d.appSessionId === A)!;

  beforeEach(() => {
    model = new SessionReadModel('index');
    src = source();
    model.register(src);
    src.writer.observeRecord(record(A));
  });

  it('a seeded exited session receiving a replayed turn stays exited, with its last line and context updated', () => {
    seed('exited');
    src.writer.fold(A, replayedTurn());
    expect(current()).toMatchObject({ phase: 'exited', activity: null, turnStartedAt: null, lastTurnEndedAt: '2026-09-20T07:00:00Z', lastAssistantLine: 'Replayed answer', context: { percent: 0.5 } });
  });

  // RW10 G3: the record has moved on to another engine session, and its line is still the last one's
  it('says whose its line, activity and context are, and keeps saying so while a later session has said nothing in their place', () => {
    const [last, next] = ['e1', 'e2'] as SessionId[];
    seed('exited');
    src.writer.setDigest({ ...current(), lastAssistantLine: 'Before' }, { line: last });
    expect(current().from).toEqual([last]);
    src.writer.setDigest({ ...current(), phase: 'foreign', activity: 'Working', lastAssistantLine: null }, { line: next, activity: next });
    expect(current()).toMatchObject({ lastAssistantLine: 'Before', from: [last, next] });
    src.writer.fold(A, replayedTurn().map((event) => ({ ...event, sessionId: next })));
    expect(current()).toMatchObject({ lastAssistantLine: 'Replayed answer', from: [next] });
    // the same words again are whose they are now
    src.writer.fold(A, [ev('assistant.block.complete', { seq: null, block: { type: 'text', text: 'Replayed answer' } }), ev('context.sample', { seq: null, totalTokens: 1, maxTokens: 2, percentage: 0.5, autoCompactThreshold: null })].map((event) => ({ ...event, sessionId: last })));
    expect(current().from, 'the line’s, then the activity’s').toEqual([last, next]);
  });

  it('a crash through C3’s stop ladder reads failed with the final turn’s end: exiting is still live for the fold', () => {
    src.writer.applyEngineStatus(status(A, { process: 'ready', engineState: 'running', turn: humanTurn }));
    src.writer.fold(A, [ev('turn.started', { at: '2026-09-28T10:00:00Z' })]);
    expect(model.midTurnCount()).toBe(1);
    src.writer.applyEngineStatus(status(A, { process: 'exiting', engineState: 'running', turn: humanTurn }));
    // The two sets part here: the quit guard's excludes exiting although the status still holds a turn...
    expect(model.midTurnCount()).toBe(0);
    src.writer.fold(A, [ev('turn.ended', { at: '2026-09-28T10:01:00Z', isError: true, terminalReason: 'max_turns' }), ev('process.exited', { reason: 'crash' })]);
    // ...while the fold's includes it, so the final turn's end still lands before the exit status arrives.
    expect(current().lastTurnEndedAt).toBe('2026-09-28T10:01:00Z');
    expect(model.midTurnCount()).toBe(0);
    src.writer.applyEngineStatus(status(A, { process: 'exited', exit: { reason: 'crash' } }));
    expect(current()).toMatchObject({ phase: 'failed', lastTurnEndedAt: '2026-09-28T10:01:00Z' });
  });
});

// A seed (C4's digest for a session with no live process) knows no cost, context or, sometimes, last line: its nulls
// keep what the fold holds, and its cost never lowers the session's total below what finished processes cost.
describe('seeds over a folded session', () => {
  let model: SessionReadModel;
  let src: ReturnType<typeof source>;
  const seedExited = (over: Partial<SessionDigest> = {}) => {
    const { revision: _r, ...d } = digest(A, { phase: 'exited', ...over });
    void _r;
    src.writer.setDigest(d);
  };
  const current = () => model.digests().find((d) => d.appSessionId === A)!;

  beforeEach(() => {
    model = new SessionReadModel('index');
    src = source();
    model.register(src);
    src.writer.observeRecord(record(A));
    src.writer.applyEngineStatus(status(A, { process: 'ready' }));
  });

  it('a seed after a process exit keeps the finished process’s cost: 0.3, exit, seed, resume at 0.05 → 0.35', () => {
    src.writer.fold(A, [ev('turn.started', {}), ev('turn.ended', { costUsd: 0.3 }), ev('process.exited', { reason: 'quit' })]);
    seedExited(); // C4's seed: cost null
    expect(current().cost?.totalUsd).toBe(0.3);
    src.writer.fold(A, [ev('turn.started', {}), ev('turn.ended', { costUsd: 0.05 })]);
    expect(current().cost?.totalUsd).toBe(0.35);
  });

  it('a seed’s null context and last line keep the folded ones', () => {
    src.writer.fold(A, [
      ev('context.sample', { totalTokens: 1000, maxTokens: 200000, percentage: 0.5, autoCompactThreshold: null }),
      ev('assistant.block.complete', { block: { type: 'text', text: 'Folded line' } }),
    ]);
    seedExited({ context: null, lastAssistantLine: null });
    expect(current()).toMatchObject({ phase: 'exited', lastAssistantLine: 'Folded line', context: { percent: 0.5 } });
  });
});

describe('quit decision', () => {
  it('mid-turn count follows the engine statuses', () => {
    const model = new SessionReadModel('index');
    const src = source();
    model.register(src);
    const w = src.writer;
    for (const id of ['s1', 's2', 's3', 's4', 's5', 's6', 's7']) w.observeRecord(record(id));
    w.applyEngineStatus(status('s1', { process: 'ready', engineState: 'running', turn: humanTurn }));
    w.applyEngineStatus(status('s2', { process: 'ready', engineState: 'requires_action', turn: humanTurn, pendingRequests: 1 }));
    w.applyEngineStatus(status('s3', { process: 'starting' }));
    w.applyEngineStatus(status('s4', { process: 'initializing' }));
    w.applyEngineStatus(status('s5', { process: 'ready', engineState: 'idle', turn: null }));
    w.applyEngineStatus(status('s6', { process: 'exited', exit: { reason: 'crash' } }));
    w.applyEngineStatus(status('s7', { process: 'exiting', turn: humanTurn }));
    expect(model.midTurnCount()).toBe(4);

    // A digest that says idle (a child backfill, a stale batch) does not change the count: the engine status decides.
    w.fold('s1' as AppSessionId, [ev('turn.started', {})]);
    w.fold('s1' as AppSessionId, [
      ev('turn.started', { id: 'u1', seq: null, agentId: 'agent-b' }),
      ev('turn.ended', { id: 'u1#1', seq: null, agentId: 'agent-b' }),
    ]);
    expect(model.digests().find((d) => d.appSessionId === 's1')?.phase).toBe('working');
    w.setDigest({ ...digestInput, appSessionId: 's1' as AppSessionId, phase: 'idle' });
    expect(model.midTurnCount()).toBe(4);

    w.forgetEngineStatus('s1' as AppSessionId);
    expect(model.midTurnCount()).toBe(3);
  });
});

// C10's trust bootstrap launches under the session's id before its record exists (C10 ask 5): the read model keeps no
// digest and no engine status for a session it has not observed, so nothing it says is about a session nobody lists.
describe('read model drops input for a session with no observed record', () => {
  let model: SessionReadModel;
  let src: ReturnType<typeof source>;

  beforeEach(() => {
    model = new SessionReadModel('index');
    src = source();
    model.register(src);
  });

  it('drops an engine status: no digest, no status, no mid-turn count, no events', () => {
    const onEngine = vi.fn();
    const onDigest = vi.fn();
    model.on('engine', onEngine);
    model.on('digest', onDigest);
    src.writer.applyEngineStatus(status(A, { process: 'ready', engineState: 'running', turn: humanTurn }));
    expect(model.digests()).toEqual([]);
    expect(model.engineStatus(A)).toBeNull();
    expect(model.midTurnCount()).toBe(0);
    expect(onEngine).not.toHaveBeenCalled();
    expect(onDigest).not.toHaveBeenCalled();
  });

  it('a recreated session continues its digest revision where the removed one stopped', () => {
    const emitted: SessionDigest[] = [];
    model.on('digest', (d) => emitted.push(d));
    const live = () => src.writer.applyEngineStatus(status(A, { process: 'ready' })); // the phase moves only for a live process
    src.writer.observeRecord(record(A));
    live();
    src.writer.fold(A, [ev('turn.started', {})]);
    src.writer.fold(A, [ev('turn.ended', { costUsd: 0.2 })]);
    src.writer.observeRemoved(A);
    src.writer.observeRecord(record(A));
    live();
    src.writer.fold(A, [ev('turn.started', {})]);
    expect(emitted.map((d) => d.revision)).toEqual([1, 2, 3, 4, 5]);
    expect(model.digests()).toMatchObject([{ appSessionId: A, phase: 'working', revision: 5 }]);
  });
});

describe('stub source plays a timeline', () => {
  it('scenario mode refuses the index source', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const model = new SessionReadModel('scenario');
    const index = { start: vi.fn(() => { throw new Error('the index must never start in scenario mode'); }) };
    model.register(index);
    expect(index.start).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledExactlyOnceWith('read-model: scenario mode, source ignored');
    const stub = source();
    model.registerScenario(stub);
    expect(stub.writer).not.toBeNull();
  });
});

// C12 start: the released mark lives on main's digest (C12 execution document, Interfaces "X2 additions"). C4's
// holder-change seed after a release (phase `exited`) keeps it; a seed with phase `foreign` (a terminal or background
// job took the session) drops it; a launch clears it; an archive clears it and reads `exited`.
describe('the released mark against seeds, launches and archive', () => {
  const RELEASE = { limitKiB: 8_388_608, totalKiB: 9_100_000 };
  let model: SessionReadModel;
  let src: ReturnType<typeof source>;
  const current = () => model.digests().find((d) => d.appSessionId === A)!;
  const seed = (phase: 'exited' | 'foreign') => {
    const { revision: _r, ...d } = digest(A, { phase });
    void _r;
    src.writer.setDigest(d);
  };
  const release = () => {
    src.writer.applyEngineStatus(status(A, { process: 'exited', exit: { reason: 'budget', release: RELEASE } }));
    src.writer.fold(A, [ev('process.exited', { reason: 'budget', budget: RELEASE })]);
  };

  beforeEach(() => {
    model = new SessionReadModel('index');
    src = source();
    model.register(src);
    src.writer.observeRecord(record(A));
    src.writer.applyEngineStatus(status(A, { process: 'ready' }));
  });

  it('a holder-change seed with phase exited and further exited statuses keep the row idle and marked', () => {
    release();
    const mark = current().released;
    seed('exited');
    expect(current()).toMatchObject({ phase: 'idle', released: mark });
    src.writer.applyEngineStatus(status(A, { process: 'exited', exit: { reason: 'budget', release: RELEASE } }));
    seed('exited');
    expect(current()).toMatchObject({ phase: 'idle', released: mark });
  });

  it('a seed with phase foreign (a terminal took it after the release) reads foreign with no mark', () => {
    release();
    seed('foreign');
    expect(current().phase).toBe('foreign');
    expect(current().released).toBeUndefined();
    seed('exited'); // the terminal let go: an ordinary exited session, never released again
    expect(current().phase).toBe('exited');
    expect(current().released).toBeUndefined();
  });

  // M2 review: the mark applies once per release. A repeated status (or a late event) of the release whose mark a
  // terminal or an archive cleared never restores it; the next launch's own release marks again.
  it('a repeated exited status of a release whose mark a terminal cleared restores nothing, before or after the terminal lets go', () => {
    release();
    seed('foreign');
    const exited = status(A, { process: 'exited', exit: { reason: 'budget', release: RELEASE } });
    src.writer.applyEngineStatus(exited);
    expect(current().phase).toBe('foreign');
    expect(current().released).toBeUndefined();
    src.writer.fold(A, [ev('process.exited', { reason: 'budget', budget: RELEASE })]); // a late event of the same exit
    expect(current().released).toBeUndefined();
    seed('exited'); // the terminal let go
    src.writer.applyEngineStatus(exited);
    expect(current().phase).toBe('exited');
    expect(current().released).toBeUndefined();
  });

  it('an archive clears the mark and reads exited; an unarchive leaves it exited', () => {
    release();
    src.writer.observeRecord(record(A, { archived: true }));
    expect(current().phase).toBe('exited');
    expect(current().released).toBeUndefined();
    src.writer.observeRecord(record(A, { archived: false }));
    expect(current().phase).toBe('exited');
    expect(current().released).toBeUndefined();
  });
});
// C12 end

// P2-A start (2026-10-09; X16, the execution document §5.2): the digest carries the session's availability, derived
// at every commit from the record, the engine status and main's acquisition memory, so every change rides the digest's
// own revision order.
describe('the digest’s availability', () => {
  let model: SessionReadModel;
  let src: ReturnType<typeof source>;
  let emitted: SessionDigest[];
  const seedExited = () => {
    const { revision: _r, availability: _a, ...d } = digest(A, { phase: 'exited' });
    void _r;
    void _a;
    src.writer.setDigest(d);
  };
  const latest = () => emitted.filter((d) => d.appSessionId === A).at(-1)?.availability;

  beforeEach(() => {
    model = new SessionReadModel('index');
    src = source();
    model.register(src);
    src.writer.observeRecord(record(A, { holder: { kind: 'none' } }));
    emitted = [];
    model.on('digest', (d) => emitted.push(d));
  });

  it('reads a seeded session with no process as resumable, and follows its process through launch and exit', () => {
    seedExited();
    expect(latest()).toBe('resumable');
    src.writer.applyEngineStatus(status(A, { process: 'starting' }));
    expect(latest()).toBe('starting');
    src.writer.applyEngineStatus(status(A, { process: 'ready' }));
    expect(latest()).toBe('usable');
    src.writer.applyEngineStatus(status(A, { process: 'exited', exit: { reason: 'crash' } }));
    expect(latest()).toBe('resumable');
  });

  it('recommits when an acquisition starts and ends, and keeps the last attempt’s answer until the next one', () => {
    seedExited();
    const before = emitted.length;
    model.observeAcquisition(A, { inFlight: true, last: null });
    expect(emitted).toHaveLength(before + 1);
    expect(latest()).toBe('starting');
    model.observeAcquisition(A, { inFlight: false, last: { kind: 'needs_trust', at: '2026-10-09T00:00:00.000Z', message: null } });
    expect(latest()).toBe('needs_trust');
    model.observeAcquisition(A, { inFlight: false, last: { kind: 'needs_trust', at: '2026-10-09T00:00:00.000Z', message: null } });
    expect(emitted, 'the same memory again changes nothing').toHaveLength(before + 2);
    model.observeAcquisition(A, { inFlight: true, last: null });
    expect(latest()).toBe('starting');
    expect(model.digests().find((d) => d.appSessionId === A)!.availability).toBe('starting');
  });

  it('recommits when a record is archived or a terminal takes it, and when its status is forgotten', () => {
    seedExited();
    src.writer.observeRecord(record(A, { holder: { kind: 'terminal', pid: 42 } }));
    expect(latest()).toBe('foreign_held');
    src.writer.observeRecord(record(A, { holder: { kind: 'none' }, archived: true }));
    expect(latest()).toBe('archived');
    src.writer.observeRecord(record(A, { holder: { kind: 'none' } }));
    src.writer.applyEngineStatus(status(A, { process: 'ready' }));
    expect(latest()).toBe('usable');
    src.writer.forgetEngineStatus(A);
    expect(latest()).toBe('resumable');
  });
});
// P2-A end
