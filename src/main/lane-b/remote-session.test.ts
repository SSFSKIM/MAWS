// One remote lane B session's fold (P5 O7 M2, "One subscription per session", "The record", "An idle session's stream",
// "The capability list"): its record read and retried, its `full` subscription's parts and events turned into the events
// the renderer already consumes, its gaps, its idle retries, and its `remote.session` at each change.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { CommandName, CommandResult, EventName } from '@shared/ipc/schema';
import { validateEventPayload } from '@shared/ipc/validate';
import type { MachineRef } from '@shared/machine/ref';
import { humanTurn, item, record, status } from '../../../test/support/builders';
import { deliver, FakeLink, MINI } from '../../../test/lane-b/fake-link';
import { READ_REFUSED } from '@shared/org/reader';
import type { CallResult } from '../machines/remote/link';
import { RemoteSession, type KeptApp, type ReadHistory } from './remote-session';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const APP = 'app-1';
const notice = (launch: string, seq: number, idx: number): SessionEvent =>
  ({ id: `${APP}:${launch}:${seq}:${idx}`, sessionId: 'eng-1', at: '2026-10-31T00:00:00.000Z', seq, agentId: null, parentToolUseId: null, kind: 'notice.posted', level: 'info', text: `${seq}.${idx}`, key: null }) as unknown as SessionEvent;
const statusOf = (launch: string) => ({ ...status(APP), launchId: launch, engineSessionId: 'eng-1' });
const queue = { entries: [], paused: false, pauseReason: null };
const catalog = { commands: [], agents: [], skills: [], terminalSlashCommands: [], revision: 1 };
/** An operation's completion as the engine host says it (`session.operation`); the two MCP commands carry no value. */
const operation = (opId: string, command: 'session.mcpReconnect' | 'session.generateTitle' = 'session.mcpReconnect', value: { title: string } | null = null) => ({
  appSessionId: APP,
  opId,
  command,
  late: false,
  outcome: { ok: true as const, value },
});

type Emitted = { machine: MachineRef; name: EventName; payload: Record<string, unknown> };

function lab(options: { followed?: () => boolean; others?: boolean; subscribed?: () => void; recentContent?: () => () => Promise<CommandResult<CommandName>>; kept?: KeptApp } = {}) {
  const link = new FakeLink();
  const emitted: Emitted[] = [];
  const logs: string[] = [];
  link.answers.set('session.get', () => ({ ok: true, output: record(APP) }));
  let revision = 100;
  const session = new RemoteSession({
    machine: MINI,
    app: APP,
    link,
    emit: (machine, name, payload) => {
      const checked = validateEventPayload(name, payload); // what emitFrom refuses, the suite refuses
      if (!checked.ok) throw new Error(`invalid ${name}: ${JSON.stringify(checked.issues)}`);
      emitted.push({ machine, name, payload: payload as Record<string, unknown> });
    },
    timing: { recordRetryMs: [500, 1000, 2000, 4000], idleRetryMs: [1000, 30_000], idleProbeMaxMs: 30 * 60_000, batchMax: 500 },
    revision: () => ++revision,
    ...(options.followed && { followed: options.followed }),
    ...(options.subscribed && { subscribed: options.subscribed }),
    ...(options.recentContent && { recentContent: options.recentContent }),
    ...(options.kept && { kept: options.kept, seen: true }),
    ...(options.others !== undefined && { othersSession: () => options.others! }),
    log: (line) => void logs.push(line),
  });
  const names = () => emitted.map((e) => e.name);
  const of = (name: EventName) => emitted.filter((e) => e.name === name).map((e) => e.payload);
  const lastState = () => of('remote.session').at(-1);
  return { link, session, emitted, logs, names, of, lastState };
}

/** Starts the session, its record answered, and opens its subscription with a snapshot of `launch`. */
async function opened(l: ReturnType<typeof lab>, launch = 'L1') {
  l.session.start();
  await vi.advanceTimersByTimeAsync(0);
  const sub = l.link.open()[0];
  sub.sink.subbed('snapshot', { epoch: launch, seq: 0 });
  sub.sink.snapshot({ epoch: launch, seq: 0 }, { status: statusOf(launch), queue, pendingItems: [], catalog });
  return sub;
}

describe('opening', () => {
  // Board #525: `grade` is also a member below View there, so on another member's session its first one is said at once,
  // in the words the renderer knows; the ladder asks on, so a just-started session the machine places within it still
  // opens. On an owner's (one this app spawned included) it is the machine not placing it yet, as before.
  it('keeps READ_REFUSED through a transient answer and past the ladder, with no poll after it; a later start that reads the record clears it', async () => {
    let answer: CallResult = { ok: false, error: { code: 'grade' } };
    const l = lab({ others: true });
    l.link.answers.set('session.get', () => answer);
    l.session.start();
    await vi.advanceTimersByTimeAsync(0);
    answer = { ok: false, error: { code: 'offline' } }; // the link's, not the session's: it says nothing of the member's grade
    await vi.advanceTimersByTimeAsync(500);
    expect(l.lastState()).toMatchObject({ reason: READ_REFUSED });
    answer = { ok: false, error: { code: 'grade' } };
    await vi.advanceTimersByTimeAsync(120_000);
    expect(l.lastState()).toMatchObject({ stream: 'ended', reason: READ_REFUSED });
    const asked = l.link.calls.length;
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(l.link.calls).toHaveLength(asked);
    answer = { ok: true, output: record(APP) };
    l.session.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(l.lastState()).toMatchObject({ reason: null });
  });

  // The machine's endpoint holds a session closed while it can't yet decide on sminos's first record of it, which a
  // session just started there meets: a run's subscription refused `grade` with the record had, before any was granted,
  // is subscribed again, with nothing said meanwhile.
  it('subscribes again on the record read’s steps when its first subscription is refused `grade` with the record had, then ends as any', async () => {
    const l = lab();
    l.session.start();
    await vi.advanceTimersByTimeAsync(0);
    l.link.open()[0].sink.ended('grade');
    expect(l.of('remote.session').some((p) => p.stream === 'ended')).toBe(false); // nothing said of the refusal
    await vi.advanceTimersByTimeAsync(499);
    expect(l.link.open()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    const sub = l.link.open()[0];
    sub.sink.subbed('snapshot', { epoch: 'L1', seq: 0 });
    sub.sink.snapshot({ epoch: 'L1', seq: 0 }, { status: statusOf('L1'), queue, pendingItems: [], catalog });
    expect(l.lastState()).toMatchObject({ stream: 'live', reason: null });
    // once one was granted, a `grade` is the person's access taken away: it ends with nothing kept, and asks no more
    sub.sink.ended('grade');
    expect(l.lastState()).toMatchObject({ stream: 'ended' });
    expect(l.of('remote.view').at(-1)).toMatchObject({ view: { state: 'unknown', reason: 'removed' } });
    expect([l.session.state.status, l.session.state.record]).toEqual([null, null]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(l.link.subs).toHaveLength(2);

    // refused at every step: it ends with the machine's reason once they are spent, and asks nothing more
    const m = lab();
    m.session.start();
    await vi.advanceTimersByTimeAsync(0);
    for (const step of [500, 1000, 2000, 4000]) {
      m.link.open()[0].sink.ended('grade');
      await vi.advanceTimersByTimeAsync(step);
    }
    m.link.open()[0].sink.ended('grade');
    expect(m.lastState()).toMatchObject({ stream: 'ended', reason: 'mini can’t open this session' });
    expect(m.of('remote.view').at(-1)).toMatchObject({ view: { state: 'unknown', reason: 'access' } });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(m.link.subs).toHaveLength(5);
  });
});

describe('the stream', () => {
  it('turns the opening’s parts into the events the renderer reads, the status first: broker items as attention items still waiting', async () => {
    const l = lab();
    l.session.start();
    await vi.advanceTimersByTimeAsync(0);
    const sub = l.link.open()[0];
    sub.sink.subbed('snapshot', { epoch: 'L1', seq: 0 });
    const waiting = item(APP, 'permission', '2026-10-31T00:00:00.000Z');
    const answered = item(APP, 'question', '2026-10-31T00:00:01.000Z', { state: 'confirmed' });
    const before = l.emitted.length;
    sub.sink.snapshot({ epoch: 'L1', seq: 0 }, { status: statusOf('L1'), queue, pendingItems: [waiting, answered], catalog });
    expect(l.emitted.slice(before).map((e) => e.name).filter((n) => n !== 'remote.session')).toEqual(['session.status', 'session.queue', 'session.catalogChanged', 'attention.changed']);
    expect(l.of('session.status')).toEqual([{ appSessionId: APP, status: statusOf('L1') }]);
    expect(l.of('session.queue')).toEqual([{ ...queue, appSessionId: APP }]);
    expect(l.of('session.catalogChanged')).toEqual([{ appSessionId: APP, launchId: 'L1', catalog }]);
    expect(l.of('attention.changed')).toEqual([{ appSessionId: APP, items: [waiting] }]);
    expect(l.session.state).toMatchObject({ stream: 'live', launch: 'L1' });
    expect(l.session.context()).toEqual({ launchId: 'L1', engineSessionId: 'eng-1' });
    // A later part alone replaces its own.
    sub.sink.snapshot({ epoch: 'L1', seq: 3 }, { pendingItems: [] });
    expect(l.of('attention.changed').at(-1)).toEqual({ appSessionId: APP, items: [] });
  });

  it('batches events per macrotask, at most 500 to a batch, before any part that follows', async () => {
    const l = lab();
    const sub = await opened(l);
    const events = Array.from({ length: 501 }, (_, i) => notice('L1', 1 + Math.floor(i / 2), i % 2));
    for (const e of events) deliver(sub, { epoch: 'L1', seq: e.seq!, idx: Number(e.id.split(':').at(-1)) }, e);
    expect(l.of('session.eventBatch')).toHaveLength(1); // the 500th flushed at once
    await vi.advanceTimersByTimeAsync(0);
    const batches = l.of('session.eventBatch');
    expect(batches.map((b) => (b.events as unknown[]).length)).toEqual([500, 1]);
    expect(batches.flatMap((b) => b.events as SessionEvent[]).map((e) => e.id)).toEqual(events.map((e) => e.id));
    deliver(sub, { epoch: 'L1', seq: 300, idx: 0 }, notice('L1', 300, 0));
    sub.sink.snapshot({ epoch: 'L1', seq: 300, idx: 0 }, { queue: { ...queue, paused: true } });
    expect(l.names().filter((n) => n === 'session.eventBatch' || n === 'session.queue').slice(-2)).toEqual(['session.eventBatch', 'session.queue']);
  });

  it('tells a gap once each for a later snapshot (a relaunch), a missing range and an event too large to carry, before what follows; the first subbed and a replay tell none', async () => {
    const l = lab();
    const sub = await opened(l);
    expect(l.of('remote.gap')).toEqual([]);
    sub.sink.subbed('replay', { epoch: 'L1', seq: 0 });
    expect(l.of('remote.gap')).toEqual([]);
    sub.sink.subbed('snapshot', { epoch: 'L2', seq: 0 });
    const gapAt = l.names().lastIndexOf('remote.gap');
    expect(l.of('remote.gap')).toEqual([{ appSessionId: APP, launchId: 'L2' }]);
    expect(l.lastState()).toMatchObject({ stream: 'gap' });
    sub.sink.snapshot({ epoch: 'L2', seq: 0 }, { status: statusOf('L2'), queue, pendingItems: [], catalog });
    expect(l.names().indexOf('session.status', gapAt)).toBeGreaterThan(gapAt);
    expect(l.lastState()).toMatchObject({ stream: 'live' });
    expect(l.session.context()).toEqual({ launchId: 'L2', engineSessionId: 'eng-1' });
    // A `missing` stream goes on from what the machine still has (lane B's from the launch's start): the hole ends at the
    // first event it delivers, which the gap names (`at`), told just before it; an omitted event names its own place
    sub.sink.subbed('missing', { epoch: 'L2', seq: 0, idx: -1 });
    expect(l.lastState()).toMatchObject({ stream: 'gap' });
    expect(l.of('remote.gap')).toHaveLength(1);
    deliver(sub, { epoch: 'L2', seq: 8, idx: 0 }, notice('L2', 8, 0));
    expect(l.of('remote.gap')).toHaveLength(2);
    deliver(sub, { epoch: 'L2', seq: 9, idx: 0 }, { omitted: 'too-large', bytes: 5_000_000 });
    expect(l.of('session.eventBatch')).toHaveLength(1); // flushed before the gap
    expect(l.of('remote.gap')).toEqual([
      { appSessionId: APP, launchId: 'L2' },
      { appSessionId: APP, launchId: 'L2', at: { seq: 8, idx: 0 } },
      { appSessionId: APP, launchId: 'L2', at: { seq: 9, idx: 0 } },
    ]);
    expect((l.of('session.eventBatch')[0].events as SessionEvent[]).map((e) => e.id)).toEqual([notice('L2', 8, 0).id]);
    expect(l.names().filter((n) => n === 'remote.gap' || n === 'session.eventBatch').slice(-3)).toEqual(['remote.gap', 'session.eventBatch', 'remote.gap']); // each gap before what follows it
  });

  // P5 O7 M8 (m8-1, red first; "What draws Working…"): an event this build can't read is left out with a log line and
  // nothing else, so a dropped `turn.ended` leaves its turn open and the pane drawing "Working…" until a relaunch. The
  // rule M8 binds: it is a gap at its place, and the session's status and record are read again, the re-read folded in,
  // so the turn the stream left open closes by the machine's word. The renderer's gap bar is a notice and closes no turn
  // (transcript/source/ipc.ts), so the healing is the re-read status (`turn: null`) emitted after the gap. Flipped by m8-3.
  it('marks an unreadable `turn.ended` as a gap at its place, reads the status and the record again, and the re-read status closes the open turn', async () => {
    const l = lab();
    l.session.start();
    await vi.advanceTimersByTimeAsync(0);
    const sub = l.link.open()[0];
    const running = { ...status(APP, { engineState: 'running', turn: humanTurn }), launchId: 'L1', engineSessionId: 'eng-1' };
    sub.sink.subbed('snapshot', { epoch: 'L1', seq: 0 });
    sub.sink.snapshot({ epoch: 'L1', seq: 0 }, { status: running, queue, pendingItems: [], catalog });
    const started = { id: `${APP}:L1:4:0`, sessionId: 'eng-1', at: '2026-10-31T00:00:00.000Z', seq: 4, agentId: null, parentToolUseId: null, kind: 'turn.started', userMessageUuid: null, origin: 'human' };
    deliver(sub, { epoch: 'L1', seq: 4, idx: 0 }, started);
    await vi.advanceTimersByTimeAsync(0);
    expect(l.of('session.eventBatch').flatMap((b) => b.events as SessionEvent[]).map((e) => e.kind)).toEqual(['turn.started']); // the turn is open
    const rested = statusOf('L1'); // the machine's word after the turn: idle, `turn: null`
    l.link.answers.set('session.status', () => ({ ok: true, output: rested }));
    const asked = l.link.calls.length;
    const from = l.emitted.length;
    deliver(sub, { epoch: 'L1', seq: 5, idx: 0 }, { ...started, id: `${APP}:L1:5:0`, seq: 5, kind: 'turn.ended', costUsd: 'not a number' });
    await vi.advanceTimersByTimeAsync(0);
    expect(l.of('remote.gap')).toEqual([{ appSessionId: APP, launchId: 'L1', at: { seq: 5, idx: 0 } }]);
    expect(l.link.calls.slice(asked)).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'session.status', input: { appSessionId: APP } }), expect.objectContaining({ name: 'session.get', input: { appSessionId: APP } })]));
    const after = l.emitted.slice(from);
    const gapAt = after.findIndex((e) => e.name === 'remote.gap');
    const healed = after.findIndex((e, i) => i > gapAt && e.name === 'session.status');
    expect([gapAt >= 0, healed > gapAt]).toEqual([true, true]);
    expect(after[healed].payload).toEqual({ appSessionId: APP, status: rested });
    expect(after.slice(gapAt).some((e) => e.name === 'session.changed')).toBe(true);
    expect(l.session.state.status).toMatchObject({ engineState: 'idle', turn: null });
  });

  it('keeps a status the stream delivered after the gap over the re-read that answers later', async () => {
    const l = lab();
    const sub = await opened(l);
    let answer!: (value: unknown) => void;
    l.link.answers.set('session.status', () => new Promise((resolve) => (answer = resolve)) as never);
    deliver(sub, { epoch: 'L1', seq: 5, idx: 0 }, { kind: 'turn.ended', costUsd: 'not a number' });
    await vi.advanceTimersByTimeAsync(0);
    const newer = { ...status(APP, { engineState: 'running', turn: humanTurn }), launchId: 'L1', engineSessionId: 'eng-1' };
    sub.sink.snapshot({ epoch: 'L1', seq: 6 }, { status: newer });
    answer({ ok: true, output: statusOf('L1') });
    await vi.advanceTimersByTimeAsync(0);
    expect(l.of('session.status').at(-1)).toEqual({ appSessionId: APP, status: newer });
    expect(l.session.state.status).toEqual(newer);
  });

  // P5 O7 M8 ("Operations and panel events"; Interfaces §U): the machine's notices beside the stream's state, each its
  // local event under the machine's address. The `side` part says nothing of its own: the side question's completion is
  // its `operation` part, which the side store already patches its log from or lists it again on (side/store.ts,
  // `onSideOperation`).
  it('emits each panel part as its local event, two completions in a row both, a completion in the opening too; the side part adds none', async () => {
    const l = lab();
    l.session.start();
    await vi.advanceTimersByTimeAsync(0);
    const sub = l.link.open()[0];
    sub.sink.subbed('snapshot', { epoch: 'L1', seq: 0 });
    sub.sink.snapshot({ epoch: 'L1', seq: 0 }, { operation: operation('op-0') }); // ahead of the opening's state
    sub.sink.snapshot({ epoch: 'L1', seq: 0 }, { status: statusOf('L1'), queue, pendingItems: [], catalog });
    sub.sink.snapshot({ epoch: 'L1', seq: 1 }, { operation: operation('op-1') });
    sub.sink.snapshot({ epoch: 'L1', seq: 1 }, { operation: operation('op-2', 'session.generateTitle', { title: 'Named' }) });
    sub.sink.snapshot({ epoch: 'L1', seq: 1 }, { subagents: { agents: [] } });
    sub.sink.snapshot({ epoch: 'L1', seq: 1 }, { workflow: { runId: 'run-1' } });
    sub.sink.snapshot({ epoch: 'L1', seq: 1 }, { tasks: { listId: 'eng-1' } });
    const said = l.emitted.length;
    sub.sink.snapshot({ epoch: 'L1', seq: 1 }, { side: { exchanges: [] } });
    expect(l.emitted.slice(said).filter((e) => e.name !== 'remote.session')).toEqual([]);
    expect(l.of('session.operation')).toEqual([operation('op-0'), operation('op-1'), operation('op-2', 'session.generateTitle', { title: 'Named' })]);
    expect(l.of('fs.subagentsChanged')).toEqual([{ appSessionId: APP, agents: [] }]);
    expect(l.of('fs.workflowChanged')).toEqual([{ appSessionId: APP, runId: 'run-1' }]);
    expect(l.of('fs.tasksChanged')).toEqual([{ listId: 'eng-1' }]);
    expect(l.emitted.every((e) => e.machine === MINI)).toBe(true);
  });

  it('opens again from its cursor at once when the machine ends the stream `behind`, with the status kept', async () => {
    const l = lab();
    const sub = await opened(l);
    deliver(sub, { epoch: 'L1', seq: 4, idx: 0 }, notice('L1', 4, 0));
    sub.sink.ended('behind');
    expect(l.link.open().map((s) => s.request.cursor)).toEqual([{ epoch: 'L1', seq: 4, idx: 0 }]);
    expect(l.session.state).toMatchObject({ ended: null, status: statusOf('L1') });
    expect(l.lastState()).not.toMatchObject({ stream: 'ended' });
    l.link.open()[0].sink.subbed('replay', { epoch: 'L1', seq: 4, idx: 0 });
    expect(l.lastState()).toMatchObject({ stream: 'live' });
    expect(l.of('remote.gap')).toEqual([]);
  });
});

// P5 O7 M8 ("Operations and panel events"): a completion the channel lost on the way is asked of the machine at every
// opening of the stream, for the receipts this session's waiters hold (`session.operations`).
describe('operations across a reopening', () => {
  const LOST = 'the machine lost this operation’s result; check the transcript';
  function asked(l: ReturnType<typeof lab>) {
    return l.link.calls.filter((c) => c.name === 'session.operations').map((c) => c.input);
  }

  it('asks at the reopening for the waiters’ opIds: emits a completion it missed, keeps a pending one for its part, settles a forgotten one as failed; drops what follows a settled one', async () => {
    const l = lab();
    const sub = await opened(l);
    for (const opId of ['op-done', 'op-running', 'op-gone']) l.session.awaitOperation(opId, 'session.mcpReconnect');
    l.link.answers.set('session.operations', (input) => ({
      ok: true,
      output: { outcomes: (input.opIds as string[]).map((opId) => (opId === 'op-done' ? { opId, event: operation(opId) } : opId === 'op-running' ? { opId, pending: true } : { opId, unknown: true })) },
    }));
    sub.sink.ended('unavailable'); // the session was released between the receipts and their completions
    expect(asked(l)).toEqual([]);
    l.session.kick();
    l.link.open()[0].sink.subbed('snapshot', { epoch: 'L1', seq: 0 });
    await vi.advanceTimersByTimeAsync(0);
    expect(asked(l)).toEqual([{ appSessionId: APP, opIds: ['op-done', 'op-running', 'op-gone'] }]);
    expect(l.of('session.operation')).toEqual([
      operation('op-done'),
      { appSessionId: APP, opId: 'op-gone', command: 'session.mcpReconnect', late: false, outcome: { ok: false, error: { code: 'engine_error', message: LOST, engineCode: null } } },
    ]);
    const again = l.link.open()[0];
    again.sink.snapshot({ epoch: 'L1', seq: 1 }, { operation: operation('op-running') });
    again.sink.snapshot({ epoch: 'L1', seq: 1 }, { operation: operation('op-gone') }); // late, for one settled: dropped
    again.sink.snapshot({ epoch: 'L1', seq: 1 }, { operation: operation('op-done') }); // a repeat: dropped
    expect(l.of('session.operation').map((e) => e.opId)).toEqual(['op-done', 'op-gone', 'op-running']);
    // nothing left waiting: the next opening asks nothing
    again.sink.ended('behind');
    l.link.open()[0].sink.subbed('replay', { epoch: 'L1', seq: 1 });
    await vi.advanceTimersByTimeAsync(0);
    expect(asked(l)).toHaveLength(1);
  });

  it('gives a waiter whose first completion it never saw the late one the machine kept in its place as its first', async () => {
    const l = lab();
    const sub = await opened(l);
    l.session.awaitOperation('op-1', 'session.mcpReconnect');
    l.link.answers.set('session.operations', () => ({ ok: true, output: { outcomes: [{ opId: 'op-1', event: { ...operation('op-1'), late: true } }] } }));
    sub.sink.ended('behind');
    l.link.open()[0].sink.subbed('replay', { epoch: 'L1', seq: 0 });
    await vi.advanceTimersByTimeAsync(0);
    expect(l.of('session.operation')).toEqual([operation('op-1')]);
  });

  it('holds no waiter for a receipt whose completion came first, and asks again at the next opening after a read that failed', async () => {
    const l = lab();
    const sub = await opened(l);
    sub.sink.snapshot({ epoch: 'L1', seq: 1 }, { operation: operation('op-early') });
    l.session.awaitOperation('op-early', 'session.mcpReconnect'); // its receipt answered after its completion
    l.session.awaitOperation('op-1', 'session.mcpReconnect');
    l.link.answers.set('session.operations', () => ({ ok: false, error: { code: 'offline' } }));
    sub.sink.ended('behind');
    l.link.open()[0].sink.subbed('replay', { epoch: 'L1', seq: 1 });
    await vi.advanceTimersByTimeAsync(0);
    expect(asked(l)).toEqual([{ appSessionId: APP, opIds: ['op-1'] }]);
    l.link.answers.set('session.operations', () => ({ ok: true, output: { outcomes: [{ opId: 'op-1', event: operation('op-1') }] } }));
    l.link.open()[0].sink.ended('behind');
    await vi.advanceTimersByTimeAsync(250); // a second `behind` with the cursor standing backs off
    l.link.open()[0].sink.subbed('replay', { epoch: 'L1', seq: 1 });
    await vi.advanceTimersByTimeAsync(0);
    expect(asked(l)).toHaveLength(2);
    expect(l.of('session.operation').map((e) => e.opId)).toEqual(['op-early', 'op-1']);
  });
});

describe('an idle session', () => {
  it('reads an `ended unavailable` as not live: idle, no status, subscribed again from its cursor on a doubling backoff; `kick` subscribes at once', async () => {
    const l = lab();
    const sub = await opened(l);
    deliver(sub, { epoch: 'L1', seq: 4, idx: 1 }, notice('L1', 4, 1));
    sub.sink.ended('unavailable');
    expect(l.session.state).toMatchObject({ stream: 'idle', status: null });
    expect(l.session.context()).toBeNull();
    expect(l.lastState()).toMatchObject({ stream: 'idle', reason: null, controls: { send: { available: true } } });
    await vi.advanceTimersByTimeAsync(999);
    expect(l.link.open()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(l.link.open().map((s) => s.request.cursor)).toEqual([{ epoch: 'L1', seq: 4, idx: 1 }]);
    l.link.open()[0].sink.ended('unavailable');
    await vi.advanceTimersByTimeAsync(1999);
    expect(l.link.open()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    l.link.open()[0].sink.ended('unavailable');
    l.session.kick();
    expect(l.link.open()).toHaveLength(1);
    // A fresh subscription's first subbed tells no gap, its launch another or not.
    const again = l.link.open()[0];
    again.sink.subbed('snapshot', { epoch: 'L2', seq: 0 });
    expect(l.of('remote.gap')).toEqual([]);
  });

  // O5's landing audit: each try places the session on the machine's engine host (waking a parked one) and reports
  // interest, which restarts the machine's park clock; so an open tab on a session that isn't live tries again only when
  // its record says it runs, carried by the checkout feed.
  it('without a feed carrying its record, tries again on a backoff that grows past the machine’s park window (10 min) and stays there', async () => {
    const l = lab();
    const sub = await opened(l);
    sub.sink.ended('unavailable');
    const tries: number[] = [];
    const start = Date.now();
    for (let waited = 0; waited < 2 * 60 * 60_000; waited += 1000) {
      await vi.advanceTimersByTimeAsync(1000);
      const open = l.link.open();
      if (open.length === 0) continue;
      tries.push(Date.now() - start);
      open[0].sink.ended('unavailable');
    }
    const gaps = tries.map((at, i) => at - (tries[i - 1] ?? 0));
    expect(gaps.slice(0, 4)).toEqual([1000, 2000, 4000, 8000]);
    expect(gaps.filter((gap) => gap < 10 * 60_000).length).toBe(10); // 1 s to 512 s, then each well past the window
    expect(gaps.slice(10).every((gap) => gap >= 17 * 60_000 && gap <= 30 * 60_000)).toBe(true);
    expect(tries.length).toBeLessThan(15);
  });
});

// RW4: what the window is told of the view, and the controls that go with it, on a machine that says when a view is
// current (`rl2.ready-mark`) and on an older one.
describe('the view', () => {
  const marking = () => {
    const l = lab();
    l.link.peers = ['rl2.executor.machine', 'rl2.ready-mark'];
    return l;
  };
  const view = (l: ReturnType<typeof lab>) => l.of('remote.view').at(-1)!.view;
  const open = (l: ReturnType<typeof lab>, key: 'send' | 'interrupt' | 'answer' | 'decide') => (l.lastState() as { controls: Record<string, { available: boolean }> }).controls[key].available;

  it('is current only at the stream’s mark; a lost channel makes it last known at once, though the link still reads up, and its waiting requests are answered only once it is current again', async () => {
    const l = marking();
    l.session.start();
    expect(view(l)).toMatchObject({ state: 'unknown' });
    const sub = await opened(l);
    expect(view(l)).toMatchObject({ state: 'catching-up' });
    expect([open(l, 'send'), open(l, 'answer')]).toEqual([true, false]);
    sub.sink.ready!({ epoch: 'L1', seq: 0 }, []);
    expect(view(l)).toEqual({ state: 'current', reason: null, missing: [], verifies: true });
    expect(open(l, 'answer')).toBe(true);
    l.link.lose();
    expect(l.link.state()).toBe('up');
    expect(view(l)).toMatchObject({ state: 'last-known', reason: 'route' });
    expect([open(l, 'send'), open(l, 'decide')], 'an act waits for the next channel; an answer to a request seen before may be to nothing').toEqual([true, false]);
    l.link.relink();
    sub.sink.subbed('replay', { epoch: 'L1', seq: 0 });
    expect(view(l)).toMatchObject({ state: 'catching-up' });
    // the machine couldn't read what waits: the rest is current, the answers stay closed until it could
    sub.sink.ready!({ epoch: 'L1', seq: 0 }, ['pendingItems']);
    expect(view(l)).toMatchObject({ state: 'current', missing: ['pendingItems'] });
    expect(open(l, 'answer')).toBe(false);
    sub.sink.ready!({ epoch: 'L1', seq: 0 }, []);
    expect(open(l, 'answer')).toBe(true);
  });

  it('is last known at once when the machine’s service goes, every control closed with the words and the status kept, and is asked again every 5 s at the least; one not running stays the idle stream', async () => {
    const l = marking();
    const sub = await opened(l);
    sub.sink.ready!({ epoch: 'L1', seq: 0 }, []);
    sub.sink.paused('service');
    expect(view(l)).toMatchObject({ state: 'last-known', reason: 'service' });
    expect(l.lastState()).toMatchObject({ reason: 'mini answers, but the service that runs its sessions doesn’t', controls: { send: { available: false }, interrupt: { available: false } } });
    sub.sink.ended('unavailable', 'service');
    expect(l.session.state.status).not.toBeNull();
    for (let i = 0; i < 6; i++) {
      await vi.advanceTimersByTimeAsync(5_000);
      l.link.open()[0]?.sink.ended('unavailable', 'service');
    }
    await vi.advanceTimersByTimeAsync(5_000);
    expect(l.link.open()).toHaveLength(1);
    l.link.open()[0].sink.ended('unavailable', 'not-running');
    expect(view(l)).toMatchObject({ reason: 'not-running' });
    expect(l.lastState()).toMatchObject({ stream: 'idle', reason: null, controls: { send: { available: true } } });
  });

  it('is unverified on an older machine, and closes nothing there', async () => {
    const l = lab();
    await opened(l);
    expect(view(l)).toMatchObject({ state: 'unverified', verifies: false });
    expect(open(l, 'answer')).toBe(true);
    l.link.lose();
    expect(open(l, 'answer')).toBe(true);
  });

  it('is asked again at once on the next channel, whatever its backoff had grown to', async () => {
    const l = lab();
    (await opened(l)).sink.ended('unavailable');
    for (const wait of [1_000, 2_000, 4_000, 8_000]) {
      await vi.advanceTimersByTimeAsync(wait);
      l.link.open()[0].sink.ended('unavailable');
    }
    l.link.lose();
    l.link.relink();
    expect(l.link.open()).toHaveLength(1);
  });
});

describe('remote.session', () => {
  it('closes every control on a session-only `removed` (the right on it withdrawn, the link still up), in the session’s words', async () => {
    const l = lab();
    const sub = await opened(l);
    sub.sink.ended('removed');
    const ended = l.lastState()!;
    expect(ended).toMatchObject({ stream: 'ended', reason: 'mini no longer lets you open this session', link: { state: 'up', refusal: null } });
    expect(Object.values(ended.controls as Record<string, { available: boolean }>).every((c) => !c.available)).toBe(true);
  });

  it('follows the link’s state and caps, said once per change', async () => {
    const l = lab();
    await opened(l);
    const count = () => l.of('remote.session').length;
    const before = count();
    l.link.set('up', 'direct');
    expect(count()).toBe(before); // nothing changed
    l.link.set('up', 'relay');
    expect(l.lastState()).toMatchObject({ link: { state: 'up', carrier: 'relay', member: 'member-a', rights: ['spawn'] } });
    l.link.setCaps({ member: 'member-a', device: 'mac1', clientClass: 'native-mac', machine: { grades: ['spawn', 'shell'] }, stateVersion: 3 });
    expect(l.lastState()).toMatchObject({ link: { rights: ['spawn', 'shell'] } });
    l.link.set('down');
    // media too since M4c lifted its gap (uploads cross in parts), as a send does while the link is down
    expect(l.lastState()).toMatchObject({ link: { state: 'down', carrier: null }, reason: null, controls: { send: { available: true }, media: { available: true } } });
  });
});

// m8-3's task review: the races a reopening leaves open (the reviewer's reproductions, ported).
describe('a reopening’s races', () => {
  it('reconciles a receipt that comes after the opening it was made before has reconciled (RL4 recovered it late)', async () => {
    const l = lab();
    const sub = await opened(l);
    l.link.answers.set('session.operations', () => ({ ok: true, output: { outcomes: [{ opId: 'op-1', event: operation('op-1') }] } }));
    const made = l.session.openings(); // the act went out on this opening
    sub.sink.subbed('replay', { epoch: 'L1', seq: 0 }); // the channel lost the receipt and the completion; the link resubscribed
    await vi.advanceTimersByTimeAsync(0);
    expect(l.link.calls.filter((c) => c.name === 'session.operations')).toEqual([]); // nothing was waiting then
    l.session.awaitOperation('op-1', 'session.mcpReconnect', made);
    await vi.advanceTimersByTimeAsync(0);
    expect(l.of('session.operation')).toEqual([operation('op-1')]);
    // a receipt made and heard within one opening asks nothing: its part comes on the stream
    l.session.awaitOperation('op-2', 'session.mcpReconnect', l.session.openings());
    await vi.advanceTimersByTimeAsync(0);
    expect(l.link.calls.filter((c) => c.name === 'session.operations')).toHaveLength(1);
  });

  it('never brings a released launch’s context back from a re-read that answers after the stream ended', async () => {
    const l = lab();
    const sub = await opened(l);
    let answer!: (value: unknown) => void;
    l.link.answers.set('session.status', () => ({ ok: true, output: statusOf('L1') }));
    l.link.answers.set('session.get', () => new Promise((resolve) => (answer = resolve)) as never);
    deliver(sub, { epoch: 'L1', seq: 1, idx: 0 }, { kind: 'turn.ended', costUsd: 'bad' });
    await vi.advanceTimersByTimeAsync(0); // the status answered; the record is still out
    sub.sink.ended('unavailable');
    expect(l.session.context()).toBeNull();
    answer({ ok: true, output: record(APP) });
    await vi.advanceTimersByTimeAsync(0);
    expect(l.session.context()).toBeNull();
    expect(l.session.state.stream).toBe('idle');
  });
});

// m8-3's task review, the architect's A: what a panel lists is never left silently stale across a reopening.
describe('the panels across a reopening', () => {
  it('makes every panel list again at each opening after the first: the task list, the subagents, the workflow runs, and the side questions’ word', async () => {
    const l = lab();
    const sub = await opened(l);
    sub.sink.snapshot({ epoch: 'L1', seq: 0 }, { status: { ...statusOf('L1'), taskListId: 'team/list' } });
    l.link.answers.set('fs.subagents', () => ({ ok: true, output: { agents: [] } }));
    l.link.answers.set('fs.workflows', () => ({ ok: true, output: { runs: [{ runId: 'run-9', snapshot: null, journal: [] }] } }));
    const panelEvents = () => l.names().filter((n) => ['fs.tasksChanged', 'fs.subagentsChanged', 'fs.workflowChanged', 'remote.reopened'].includes(n));
    expect(panelEvents()).toEqual([]); // the first opening: each panel lists on its mount
    sub.sink.subbed('replay', { epoch: 'L1', seq: 0 }); // the link resubscribed
    await vi.advanceTimersByTimeAsync(0);
    expect(l.of('fs.tasksChanged')).toEqual([{ listId: 'team-list' }]);
    expect(l.of('fs.subagentsChanged')).toEqual([{ appSessionId: APP, agents: [] }]);
    expect(l.of('fs.workflowChanged')).toEqual([{ appSessionId: APP, runId: '' }]); // no run in particular: the list as a whole
    expect(l.of('remote.reopened')).toEqual([{ appSessionId: APP }]);
    expect(l.link.calls.filter((c) => c.name === 'fs.workflows')).toEqual([]); // the panels read their own
  });
});

// m8-3's task review, the architect's B: a stream that keeps ending `behind` with no progress backs off, then falls back.
describe('`behind` bounded by progress', () => {
  it('reopens at once, then backs off from 250 ms while the cursor stands, and after three reopens with no progress shows the gap and retries on the idle backoff; progress resets it', async () => {
    const l = lab();
    const sub = await opened(l);
    deliver(sub, { epoch: 'L1', seq: 4, idx: 0 }, notice('L1', 4, 0));
    const opens = () => l.link.open().length;
    sub.sink.ended('behind');
    expect(opens()).toBe(1); // the first reopen: at once
    for (const wait of [250, 500]) {
      l.link.open()[0].sink.ended('behind'); // no event since: the cursor stands
      expect(opens()).toBe(0);
      await vi.advanceTimersByTimeAsync(wait - 1);
      expect(opens()).toBe(0);
      await vi.advanceTimersByTimeAsync(1);
      expect(opens()).toBe(1);
    }
    l.link.open()[0].sink.ended('behind'); // the third reopen with no progress
    expect(l.lastState()).toMatchObject({ stream: 'gap' });
    await vi.advanceTimersByTimeAsync(999);
    expect(opens()).toBe(0);
    await vi.advanceTimersByTimeAsync(1); // the idle backoff's first step
    expect(opens()).toBe(1);
    // progress: the next `behind` reopens at once again
    const moving = l.link.open()[0];
    moving.sink.subbed('replay', { epoch: 'L1', seq: 4, idx: 0 });
    deliver(moving, { epoch: 'L1', seq: 5, idx: 0 }, notice('L1', 5, 0));
    moving.sink.ended('behind');
    expect(opens()).toBe(1);
  });
});

// m8-3's task review, round 2 (the reviewer's probes, ported).
describe('a reopening’s races, round 2', () => {
  it('never replaces a newer subagents part with the reopening’s older read', async () => {
    const l = lab();
    const sub = await opened(l);
    let answer!: (value: unknown) => void;
    l.link.answers.set('fs.subagents', () => new Promise((resolve) => (answer = resolve)) as never);
    sub.sink.subbed('replay', { epoch: 'L1', seq: 0 });
    const agents = [{ agentId: 'agent-1', meta: null, transcriptPath: '/scratch/agent-1.jsonl', size: 0, mtimeMs: 1, runId: null }];
    sub.sink.snapshot({ epoch: 'L1', seq: 1 }, { subagents: { agents } });
    answer({ ok: true, output: { agents: [] } });
    await vi.advanceTimersByTimeAsync(0);
    expect(l.of('fs.subagentsChanged').at(-1)?.agents).toEqual(agents);
  });
});

// M8's reviewer-high review: a gap's re-read never rolls a newer record back.
describe('a gap’s re-read and the record feed', () => {
  it('drops the re-read record when the checkout feed changed the record while the reads were out', async () => {
    const l = lab({ followed: () => true });
    const sub = await opened(l);
    let status!: (value: unknown) => void;
    l.link.answers.set('session.status', () => new Promise((resolve) => (status = resolve)) as never);
    l.link.answers.set('session.get', () => ({ ok: true, output: record(APP) })); // R1, answered at once
    deliver(sub, { epoch: 'L1', seq: 5, idx: 0 }, { kind: 'turn.ended', costUsd: 'not a number' });
    await vi.advanceTimersByTimeAsync(0);
    const renamed = { ...record(APP), title: { text: 'renamed', source: 'user' as const } }; // R2, from the feed
    l.session.recordChanged(renamed);
    status({ ok: true, output: statusOf('L1') });
    await vi.advanceTimersByTimeAsync(0);
    expect(l.session.state.record).toEqual(renamed);
    expect(l.of('session.changed').at(-1)).toMatchObject({ record: renamed });
  });
});

// P5 O15 M2b (Decision Log 39, the architect's ruling on the re-review's P2s): `remote.session` says the stream's latest
// answer itself, so a page that held a session's transcript through a loss reads its return from what the machine
// answered, never from a published state a link change says again. `n` rises at each `subbed` (whatever sink, a fresh
// one after `behind` included) and at each end that leaves the stream `idle` (`unavailable`) or `ended`.
describe('the stream’s answer', () => {
  const answer = (l: ReturnType<typeof lab>) => l.lastState()?.answer;

  it('is none before the first answer, then each `subbed` with its mode, a fresh sink’s after `behind` included', async () => {
    const l = lab();
    l.session.start();
    expect(answer(l)).toBeNull();
    const sub = await opened(l);
    expect(answer(l)).toEqual({ n: 1, mode: 'snapshot' });
    sub.sink.subbed('replay', { epoch: 'L1', seq: 3 });
    expect(answer(l)).toEqual({ n: 2, mode: 'replay' });
    sub.sink.subbed('missing', { epoch: 'L1', seq: 3 });
    expect(answer(l)).toEqual({ n: 3, mode: 'missing' });
    sub.sink.ended('behind');
    const fresh = l.link.open()[0]!;
    expect(fresh).not.toBe(sub);
    expect(answer(l), 'a reopening is no answer').toEqual({ n: 3, mode: 'missing' });
    fresh.sink.subbed('snapshot', { epoch: 'L2', seq: 0 });
    expect(answer(l), 'the fresh sink’s, though it tells no gap').toEqual({ n: 4, mode: 'snapshot' });
    l.session.stop();
  });

  it('is `unavailable` at an end that leaves the stream idle, `ended` at one that ends it', async () => {
    const idle = lab();
    (await opened(idle)).sink.ended('unavailable');
    expect(idle.lastState()).toMatchObject({ stream: 'idle', answer: { n: 2, mode: 'unavailable' } });
    idle.session.stop();
    const gone = lab();
    (await opened(gone)).sink.ended('gone');
    expect(gone.lastState()).toMatchObject({ stream: 'ended', answer: { n: 2, mode: 'ended' } });
  });

  // the architect's condition (b): nothing main does while the link is down reads as the return's answer
  it('is left as it was by an end the link itself makes (its loss, its refusal, its close), or one heard while it is down', async () => {
    const refused = lab();
    const sub = await opened(refused);
    refused.link.set('down');
    sub.sink.ended('removed'); // the link refused for good: its table ends every subscription
    expect(refused.lastState()).toMatchObject({ stream: 'ended', answer: { n: 1, mode: 'snapshot' } });
    const down = lab();
    const held = await opened(down);
    down.link.set('down');
    held.sink.ended('unavailable'); // a refusal made with no channel current (`busy`), not B's answer
    expect(down.lastState()).toMatchObject({ stream: 'idle', answer: { n: 1, mode: 'snapshot' } });
    down.session.stop();
    const stopped = lab();
    await opened(stopped);
    stopped.session.stop('closed'); // a new link for the machine ends what the old one carried
    expect(stopped.lastState()).toMatchObject({ stream: 'ended', answer: { n: 1, mode: 'snapshot' } });
  });
});

// RW5 (docs/doperpowers/specs/2026-12-24-rw5-current-view-design.md, "One opening instead of three reads"): what the made-up
// launches over a real link (test/lane-b/remote.test.ts) do not meet.
describe('the launch held here', () => {
  const at = (seconds: number) => `2026-10-31T00:00:0${seconds}.000Z`;
  const batches = (l: ReturnType<typeof lab>) => l.of('session.eventBatch').flatMap((b) => b.events as SessionEvent[]).map((e) => e.id);
  const said = (seq: number): SessionEvent => ({ ...notice('L1', seq, 0), at: at(seq) });
  const exited = (seq: number) => ({ ...said(seq), kind: 'process.exited', code: 0, signal: null, reason: 'stop', lostAttentionCount: 0, budget: null }) as unknown as SessionEvent;
  const state = (events: unknown[], more: Record<string, unknown> = {}) => ({ status: statusOf('L1'), queue, pendingItems: [], catalog, rows: [], opening: { launchId: 'L1', events, light: [], lastSeq: events.length, lastIdx: 0, lightThrough: null }, ...more });
  function light(options: Parameters<typeof lab>[0] = {}) {
    const l = lab(options);
    l.link.peers = [...l.link.peers, 'rl2.ready-mark', 'rl2.light-opening'];
    return l;
  }
  /** Opened by a window, which is told `events`. */
  async function told(l: ReturnType<typeof lab>, events: unknown[]) {
    l.session.start();
    const asked = l.session.open();
    const sub = l.link.open()[0];
    sub.sink.subbed('snapshot', { epoch: 'L1', seq: events.length, idx: 0 });
    sub.sink.snapshot({ epoch: 'L1', seq: events.length, idx: 0 }, state(events));
    sub.sink.ready?.({ epoch: 'L1', seq: events.length, idx: 0 }, []);
    expect(await asked).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    return sub;
  }

  it('refreshes the journal fallback again when two successive snapshots have no opening', async () => {
    const l = light();
    const sub = await told(l, [said(1)]);
    const at = { epoch: 'L1', seq: 1, idx: 0 };
    for (let i = 0; i < 2; i++) {
      sub.sink.subbed('snapshot', at);
      sub.sink.snapshot(at, state([], { opening: undefined }));
      sub.sink.ready?.(at, []);
      expect(await l.session.open()).toBe(false);
    }
    expect(l.of('session.opened').slice(1)).toMatchObject([{ opening: null }, { opening: null }]);
  });

  it('asks for the newest content with the subscription that brings an opening, and gives it to the first window that wants it', async () => {
    const answer = { ok: true, value: { recent: null } } as const;
    const recentContent = vi.fn(() => async () => answer);
    const l = light({ recentContent });
    l.session.start();
    expect([recentContent.mock.calls.length, l.link.open().length], 'in one exchange').toEqual([1, 1]);
    const sub = await told(l, [said(1)]);
    expect(await l.session.recent()).toBe(answer);
    expect(l.session.recent(), 'the next window asks the machine').toBeNull();
    sub.sink.ended('unavailable');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(recentContent, 'a stream that goes on from what is held asks nothing').toHaveBeenCalledTimes(1);
  });

  it('asks for the newest content anew with the next launch, whether or not a window took the last one’s', async () => {
    const answers = [1, 2].map(() => ({ ok: true, value: { recent: null } }) as const);
    const recentContent = vi.fn(() => {
      const answer = answers[recentContent.mock.calls.length - 1]!;
      return async () => answer;
    });
    const l = light({ recentContent });
    const sub = await told(l, [said(1)]);
    sub.sink.ended('unavailable', 'not-running');
    expect(l.session.recent(), 'of a launch that is over').toBeNull();
    l.session.kick();
    expect(await l.session.recent()).toBe(answers[1]);
  });

  it('tells a side thread’s row that came during an outage among the events missed, by its time', async () => {
    const l = light();
    const sub = await told(l, [said(1)]);
    sub.sink.paused('offline');
    sub.sink.subbed('replay', { epoch: 'L1', seq: 1, idx: 0 });
    const row = { ...said(1), id: `${APP}:side:1`, seq: null, at: at(3), kind: 'side.thread.summarised', childAppSessionId: 'app-2', text: 'Done', isError: false, turns: 1 };
    const later = { ...row, id: `${APP}:side:2`, at: at(6) };
    sub.sink.snapshot({ epoch: 'L1', seq: 1, idx: 0 }, { ...state([]), opening: undefined, rows: [later, row] });
    for (const seq of [2, 4]) deliver(sub, { epoch: 'L1', seq, idx: 0 }, said(seq));
    await vi.advanceTimersByTimeAsync(0);
    sub.sink.ready?.({ epoch: 'L1', seq: 4, idx: 0 }, []);
    expect(l.of('session.eventBatch').flatMap((b) => b.events as SessionEvent[]).map((e) => e.id)).toEqual([said(2).id, row.id, said(4).id, later.id]);
  });

  it.each(['the exit first', 'the other process first'])('gives no launch that is over once another process holds the session: %s', async (order) => {
    const l = light();
    const sub = await told(l, [said(1)]);
    const taken = () => l.session.recordChanged(record(APP, { holder: { kind: 'terminal', pid: 7 } } as never));
    const over = async () => {
      deliver(sub, { epoch: 'L1', seq: 2, idx: 0 }, exited(2));
      await vi.advanceTimersByTimeAsync(0);
    };
    if (order === 'the exit first') await over();
    taken();
    if (order !== 'the exit first') await over();
    expect(l.of('session.eventBatch').flatMap((b) => b.events as SessionEvent[]).map((e) => e.kind)).toEqual(['process.exited']);
    if (order !== 'the exit first') expect(l.of('session.opened').at(-1)).toMatchObject({ opening: null }); // who asked in between asks again
    expect(await l.session.open()).toBe(false);
  });

  it('lets go of what its stream gave when the record is refused for good', async () => {
    const l = light();
    l.link.answers.set('session.get', () => ({ ok: false, error: { code: 'grade' } }));
    await told(l, [said(1)]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(l.link.open()).toHaveLength(0);
    expect(l.of('remote.view').at(-1)).toMatchObject({ view: { state: 'unknown', reason: 'removed' } });
    expect(await l.session.open()).toBe(false);
  });

  it('tells an event it can’t read as a gap with every opening of the launch, and what runs after it', async () => {
    const l = light();
    l.link.answers.set('session.status', () => ({ ok: true, output: statusOf('L1') }));
    await told(l, [said(1), { ...said(2), kind: 'turn.ended', costUsd: 'not a number' }]);
    for (let opened = 1; opened <= 2; opened += 1) {
      const names = l.names().slice(l.names().lastIndexOf('remote.gap'));
      expect(l.of('remote.gap')).toEqual(Array(opened).fill({ appSessionId: APP, launchId: 'L1', at: { seq: 2 } }));
      expect(names.slice(0, 3)).toEqual(['remote.gap', 'session.opened', 'session.status']);
      if (opened === 1) expect(await l.session.open()).toBe(true);
    }
  });

  it('follows the record’s changes when the stream ended before the record came', async () => {
    const subscribed = vi.fn();
    const l = light({ subscribed });
    l.session.start();
    l.link.open()[0].sink.ended('unavailable', 'not-running');
    expect(subscribed).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(0);
    expect(l.lastState()).toMatchObject({ stream: 'idle' });
    expect(subscribed).toHaveBeenCalled();
  });

  // RW10 G13
  describe('from a place on', () => {
    const from = { seq: 5, idx: 0 };
    const begun = (seq: number) => ({ ...said(seq), kind: 'turn.started', userMessageUuid: 'm-1', origin: 'human' }) as unknown as SessionEvent; // the turn that runs: a witness
    const bounded = (seqs: number[], more: Record<string, unknown> = {}) => ({ launchId: 'L1', kind: 'first', build: 'B1', from, short: {}, olderMessageKnown: false, events: [begun(seqs[0]!), ...seqs.slice(1).map(said)], light: [], lastSeq: seqs.at(-1), lastIdx: 0, lightThrough: null, ...more });
    const rewind = (seq: number) => ({ ...said(seq), kind: 'boundary.rewind', targetMessageUuid: 'm-1', precedingAssistantUuid: null, prefillText: null }) as unknown as SessionEvent;
    const openings = (l: ReturnType<typeof lab>) => l.of('session.opened').map(({ opening }) => opening as { kind?: string; from?: unknown; build?: string; events: SessionEvent[] } | null);
    const seqs = (opening: { events: SessionEvent[] } | null) => opening?.events.map(({ seq }) => seq);
    async function first(l: ReturnType<typeof lab>, opening = bounded([1, 5, 6]), more: Record<string, unknown> = {}) {
      l.link.peers = [...l.link.peers, 'rl2.first-answer'];
      l.session.start();
      const asked = l.session.open();
      const sub = l.link.open()[0];
      const end = { epoch: 'L1', seq: opening.lastSeq as number, idx: 0 };
      sub.sink.subbed('snapshot', end);
      sub.sink.snapshot(end, state([], { opening, ...more }));
      sub.sink.ready?.(end, []);
      expect(await asked).toBe(true);
      await vi.advanceTimersByTimeAsync(0);
      return sub;
    }

    it.each(['replay', 'empty'] as const)('rechecks a missing opening on a successor before accepting its journal: %s', async (answer) => {
      const l = light();
      const sub = await first(l);
      const none = { epoch: 'L1', seq: 0 };
      sub.sink.paused('offline');
      sub.sink.subbed('snapshot', none);
      sub.sink.snapshot(none, state([], { opening: undefined }));
      deliver(sub, { epoch: 'L1', seq: 1, idx: 0 }, said(1)); // the fallback's replay cannot mix into the copy
      await vi.advanceTimersByTimeAsync(0);
      expect(openings(l)).toHaveLength(1);
      expect(batches(l)).toEqual([]);
      expect(await l.session.open()).toBe(true);
      expect(seqs(openings(l).at(-1)!)).toEqual([1, 5, 6]);
      await vi.advanceTimersByTimeAsync(1500);
      const next = l.link.open()[0]!;
      const held = { epoch: 'L1', seq: 6, idx: 0 };
      expect(next).not.toBe(sub);
      expect(next.request).toMatchObject({ cursor: held, build: 'B1', first: true });
      if (answer === 'replay') {
        next.sink.subbed('replay', held);
        next.sink.snapshot(held, state([], { opening: undefined }));
        deliver(next, { epoch: 'L1', seq: 7, idx: 0 }, said(7));
        await vi.advanceTimersByTimeAsync(0);
        expect(openings(l)).not.toContain(null);
        expect(batches(l)).toEqual([said(7).id]);
      } else {
        next.sink.subbed('snapshot', none);
        next.sink.snapshot(none, state([], { opening: undefined }));
        expect(openings(l).at(-1)).toBeNull();
        expect(await l.session.open()).toBe(false);
        expect(l.logs.some((line) => line.includes('journal'))).toBe(true);
      }
    });

    it('asks for the first answer, and for no content with it', async () => {
      const recentContent = vi.fn(() => async () => ({ ok: true, value: { recent: null } }) as const);
      const l = light({ recentContent });
      const sub = await first(l);
      expect(sub.request).toMatchObject({ light: true, first: true });
      expect(recentContent).not.toHaveBeenCalled();
      expect(l.session.recent()).toBeNull();
    });

    it('tells it as it came, with what came since, never as the whole launch', async () => {
      const l = light();
      const sub = await first(l);
      deliver(sub, { epoch: 'L1', seq: 7, idx: 0 }, said(7));
      await vi.advanceTimersByTimeAsync(0);
      expect(await l.session.open()).toBe(true);
      expect(openings(l).map((opening) => [opening?.kind, opening?.from, opening?.build, seqs(opening)])).toEqual([['first', from, 'B1', [1, 5, 6]], ['first', from, 'B1', [1, 5, 6, 7]]]);
    });

    it('has the windows ask again when a first answer comes in the place of what it holds', async () => {
      const l = light();
      const sub = await first(l);
      sub.sink.paused('offline');
      sub.sink.subbed('snapshot', { epoch: 'L1', seq: 9, idx: 0 });
      sub.sink.snapshot({ epoch: 'L1', seq: 9, idx: 0 }, state([], { opening: bounded([1, 8, 9], { from: { seq: 8, idx: 0 } }) }));
      await vi.advanceTimersByTimeAsync(0);
      expect(openings(l).at(-1)).toBeNull();
      expect(await l.session.open()).toBe(true);
      expect(seqs(openings(l).at(-1)!)).toEqual([1, 8, 9]);
    });

    it('opens its stream anew once something is taken back, and tells no window what it held', async () => {
      const l = light();
      const sub = await first(l);
      deliver(sub, { epoch: 'L1', seq: 7, idx: 0 }, rewind(7));
      await vi.advanceTimersByTimeAsync(0);
      expect(l.of('session.eventBatch').flatMap((b) => b.events as SessionEvent[]).map(({ kind }) => kind), 'heard as it came').toEqual(['boundary.rewind']);
      const asked = l.session.open();
      const next = l.link.open().at(-1)!;
      expect(next).not.toBe(sub);
      expect(next.request.cursor).toBeNull();
      next.sink.subbed('snapshot', { epoch: 'L1', seq: 7, idx: 0 });
      next.sink.snapshot({ epoch: 'L1', seq: 7, idx: 0 }, state([], { opening: { ...bounded([2, 5, 6]), events: [begun(2), said(5), said(6), rewind(7)], lastSeq: 7 } }));
      expect(await asked).toBe(true);
      expect(seqs(openings(l).at(-1)!)).toEqual([2, 5, 6, 7]);
    });

    it('replaces a sparse copy before answering either window on a packed take-back', async () => {
      const l = light();
      const sub = await first(l);
      const end = { epoch: 'L1', seq: 8, idx: 0 };
      sub.sink.paused('offline');
      sub.sink.subbed('snapshot', end);
      sub.sink.snapshot(end, state([], { opening: { launchId: 'L1', kind: 'after', build: 'B1', after: { seq: 6, idx: 0 }, events: [said(7), rewind(8)], light: [{ at: 0, cuts: [['text', 50_000]] }], lastSeq: 8, lastIdx: 0, lightThrough: 7 } }));
      expect(openings(l).at(-1), 'readers hear the missed events once, like a live batch').toMatchObject({ after: { seq: 6, idx: 0 }, build: 'B1', events: [{ seq: 7 }, { seq: 8 }] });
      const asks = [l.session.open(), l.session.open()];
      await vi.advanceTimersByTimeAsync(0);
      expect(openings(l).filter((answer) => answer?.kind === 'first')).toHaveLength(1);
      const next = l.link.open().at(-1)!;
      expect(next).not.toBe(sub);
      expect(next.request.cursor).toBeNull();
      next.sink.subbed('snapshot', end);
      next.sink.snapshot(end, state([], { opening: { ...bounded([2, 5, 6]), events: [begun(2), said(5), said(6), said(7), rewind(8)], lastSeq: 8 } }));
      expect(await Promise.all(asks)).toEqual([true, true]);
      expect(seqs(openings(l).at(-1)!)).toEqual([2, 5, 6, 7, 8]);
    });

    it('retains the row cutoff across a new channel carrying only a cursor', async () => {
      const l = light();
      const row = (n: number) => ({ ...said(n), id: `${APP}:side:${n}`, seq: null });
      const sub = await first(l, bounded([1, 5, 6]), { rows: [row(5)] });
      const end = { epoch: 'L1', seq: 6, idx: 0 };
      sub.sink.subbed('replay', end);
      sub.sink.snapshot(end, { rows: [row(2), row(5), row(7)] });
      sub.sink.ready?.(end, []);
      expect(l.of('session.eventBatch').flatMap((value) => value.events as SessionEvent[]).map((event) => event.id)).toEqual([row(7).id]);
    });

    it('goes on with what came since a short outage, as from any place', async () => {
      const l = light();
      const sub = await first(l);
      sub.sink.paused('offline');
      sub.sink.subbed('snapshot', { epoch: 'L1', seq: 7, idx: 0 });
      sub.sink.snapshot({ epoch: 'L1', seq: 7, idx: 0 }, state([], { opening: { launchId: 'L1', kind: 'after', build: 'B1', after: { seq: 6, idx: 0 }, events: [said(7)], light: [], lastSeq: 7, lastIdx: 0, lightThrough: null } }));
      await vi.advanceTimersByTimeAsync(0);
      expect(openings(l).includes(null)).toBe(false);
      expect(await l.session.open()).toBe(true);
      expect(seqs(openings(l).at(-1)!)).toEqual([1, 5, 6, 7]);
    });

    it('tells the tally as it stands, and again to a page that comes later', async () => {
      const none = { running: 0, completed: 0, failed: 0, stopped: 0, exited: 0, unknown: 0 };
      const tally = { launchId: 'L1', agents: { ...none, failed: 2 }, tasks: none, reviews: { evaluated: 1, flagged: 0 }, blocked: 0, prompts: 40 };
      const l = light();
      const sub = await first(l, bounded([1, 5, 6]), { tally });
      sub.sink.snapshot({ epoch: 'L1', seq: 6, idx: 0 }, { tally: { ...tally, prompts: 41 } });
      l.session.replay();
      expect(l.of('session.tally').map(({ tally: said }) => (said as { prompts: number }).prompts)).toEqual([40, 41, 41]);
    });

    it('does not mistake an older opening’s app rows for all the rows before a new cut', async () => {
      const l = light();
      const sub = await first(l);
      expect(await l.session.olderRows(async () => [])).toEqual([]);
      // Side threads were written off line; none fits beside the new suffix.
      const row = { ...said(2), id: `${APP}:side:2`, seq: null } as SessionEvent;
      const at = { epoch: 'L1', seq: 9, idx: 0 };
      sub.sink.subbed('snapshot', at);
      sub.sink.snapshot(at, state([], { opening: bounded([1, 8, 9], { from: { seq: 8, idx: 0 } }), rows: [] }));
      expect(await l.session.olderRows(async () => [row])).toEqual([row]);
    });

    it('reads the app’s older rows once for its pages', async () => {
      const l = light();
      await first(l);
      const row = { ...said(1), id: `${APP}:side:1`, seq: null, kind: 'side.thread.summarised', childAppSessionId: 'app-2', text: 'Done', isError: false, turns: 1 } as unknown as SessionEvent;
      await l.session.olderRows(async () => { throw new Error('connection gone'); }).catch(() => null);
      const read = vi.fn(async () => [row]);
      expect(await l.session.olderRows(read)).toEqual([row]);
      expect(await l.session.olderRows(read)).toEqual([row]);
      expect(read).toHaveBeenCalledTimes(1);
    });
  });

  // "Coming back to a session": its last tab let it go, and one opens it again
  describe('come back to', () => {
    const sendOf = (l: ReturnType<typeof lab>) => (l.lastState() as { controls: Record<string, unknown> }).controls.send;
    async function back(before: ReturnType<typeof lab>) {
      const { value } = before.session.kept()!;
      before.session.release();
      const l = light({ kept: value });
      l.session.start();
      return l;
    }

    it('tells what was kept at once, as last known, with nothing that acts on it; then what came since, once; and it is current at the mark', async () => {
      const first = light();
      deliver(await told(first, [said(1)]), { epoch: 'L1', seq: 2, idx: 0 }, said(2));
      const l = await back(first);
      expect(await l.session.open(), 'before the machine said anything').toBe(true);
      expect(l.of('session.opened')).toMatchObject([{ lastKnown: true, opening: { launchId: 'L1' } }]);
      const { text } = (l.of('session.opened')[0] as { opening: { text: string } }).opening;
      expect((JSON.parse(text) as SessionEvent[]).map((e) => e.id)).toEqual([said(1).id, said(2).id]);
      expect(l.of('session.changed')).toHaveLength(1);
      expect(l.of('session.status'), 'what it was doing then says nothing of now').toEqual([]);
      expect(l.of('remote.view').at(-1)).toMatchObject({ view: { state: 'last-known', kept: true } });
      expect(sendOf(l)).toMatchObject({ available: false });

      const sub = l.link.open()[0]!;
      expect(sub.request.cursor).toEqual({ epoch: 'L1', seq: 2, idx: 0 });
      sub.sink.subbed('replay', { epoch: 'L1', seq: 2, idx: 0 });
      sub.sink.snapshot({ epoch: 'L1', seq: 2, idx: 0 }, { ...state([]), opening: undefined });
      deliver(sub, { epoch: 'L1', seq: 3, idx: 0 }, said(3));
      await vi.advanceTimersByTimeAsync(0);
      expect(batches(l)).toEqual([said(3).id]);
      expect(sendOf(l), 'its status is here, and more may still come').toMatchObject({ available: false });
      sub.sink.ready?.({ epoch: 'L1', seq: 3, idx: 0 }, []);
      expect(l.of('remote.view').at(-1)).toEqual({ appSessionId: APP, view: { state: 'current', reason: null, missing: [], verifies: true } });
      expect(sendOf(l)).toEqual({ available: true });
    });

    it('has its windows ask again where it can’t go on: another launch, also after one that had ended; one that runs no more', async () => {
      for (const over of [false, true]) {
        const first = light();
        await told(first, over ? [said(1), exited(2)] : [said(1)]);
        const l = await back(first);
        await l.session.open();
        const sub = l.link.open()[0]!;
        const L2 = { ...said(1), id: `${APP}:L2:1:0` };
        sub.sink.subbed('snapshot', { epoch: 'L2', seq: 1, idx: 0 });
        sub.sink.snapshot({ epoch: 'L2', seq: 1, idx: 0 }, { ...state([]), status: statusOf('L2'), opening: { launchId: 'L2', events: [L2], light: [], lastSeq: 1, lastIdx: 0, lightThrough: null } });
        await vi.advanceTimersByTimeAsync(0);
        expect(batches(l), 'none of it beside the launch drawn').toEqual([]);
        expect(l.of('session.opened').at(-1)).toMatchObject({ opening: null });
        expect(await l.session.open()).toBe(true);
        expect(l.of('session.opened').at(-1)).toMatchObject({ opening: { launchId: 'L2' } });
      }
      const first = light();
      await told(first, [said(1)]);
      const l = await back(first);
      await l.session.open();
      l.link.open()[0]!.sink.ended('unavailable', 'not-running');
      expect(l.of('session.opened').at(-1)).toMatchObject({ opening: null });
      expect(l.of('remote.view').at(-1)).toMatchObject({ view: { reason: 'not-running' } });
      expect((l.of('remote.view').at(-1) as { view: object }).view).not.toHaveProperty('kept');
      expect(await l.session.open(), 'its transcript is read').toBe(false);
    });

    it('has its windows read a transcript again that they drew as it was kept, once a run of it began, whether its stream brings the launch or not', async () => {
      for (const [opening, asks] of [[{ launchId: 'L2', events: [], light: [], lastSeq: 1, lastIdx: 0, lightThrough: null }, true], [undefined, true], [undefined, false]] as const) {
        const first = light();
        first.session.start();
        first.link.open()[0]!.sink.ended('unavailable', 'not-running');
        await vi.advanceTimersByTimeAsync(0);
        first.session.read({ events: { events: [said(1)], lastSeq: 0, complete: true } as unknown as ReadHistory['events'], bytes: 100 });
        const l = await back(first);
        if (asks) expect(await l.session.open()).toBe(false);
        else l.session.readElsewhere(); // the transcript is read before the ask, which comes after the run began
        expect(l.session.keptHistory?.events?.events).toHaveLength(1);
        const sub = l.link.open()[0]!;
        sub.sink.subbed('snapshot', { epoch: 'L2', seq: 1, idx: 0 });
        sub.sink.snapshot({ epoch: 'L2', seq: 1, idx: 0 }, { ...state([]), status: statusOf('L2'), opening });
        expect(l.of('session.opened')).toMatchObject([{ opening: null }]);
        expect(l.session.keptHistory).toBeNull();
      }
    });

    it('opens as one never seen where a send kept it followed and nothing of it may be drawn any more', async () => {
      const l = light();
      await told(l, [said(1)]);
      l.session.stop();
      l.session.comeBack(null);
      const before = l.of('session.changed').length;
      l.session.start();
      expect(l.of('session.changed'), 'its old record').toHaveLength(before);
      expect(l.link.open()[0]!.request.cursor).toBeNull();
    });

    it('keeps nothing of a session the person may not open any more, nor of one it never read', async () => {
      const l = light();
      const sub = await told(l, [said(1)]);
      sub.sink.ended('removed');
      expect(l.session.kept()).toBeNull();
      const unread = light();
      unread.session.start();
      expect(unread.session.kept()).toBeNull();
    });
  });
});
