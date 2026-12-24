import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import { MessageUuidSchema, type AppSessionId, type EventId, type MessageUuid, type SessionId } from '@shared/graph/ids';
import type { QueueEntry, QueueState, SendContent } from '@shared/engine/session-state-store';
import type { UserInputFrame } from '@shared/wire/frames';
import { MessageQueue, type Prepared } from './queue';
import { MemorySessionStateStore } from './store/memory-session-state-store';
import { SessionEventSchema } from '@shared/graph/events'; // P2-C
import { Normalizer } from './normalizer'; // P2-C
import { UnsettledFold } from './prompt-history'; // P2-C

const ID = 'app-q' as AppSessionId;
type TurnEnded = Extract<SessionEvent, { kind: 'turn.ended' }>;
type Lifecycle = Extract<SessionEvent, { kind: 'command.lifecycle' }>;

const base = { id: 'e' as EventId, sessionId: 's' as SessionId, at: '2026-09-28T10:00:00.000Z', seq: 1, agentId: null, parentToolUseId: null };
const turnEnded = (over: Partial<TurnEnded> = {}): TurnEnded => ({
  ...base, kind: 'turn.ended', result: 'success', isError: false, terminalReason: 'completed', resultText: 'OK', durationMs: 1, numTurns: 1, costUsd: 0,
  usage: { inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, thinkingTokens: null }, permissionDenials: [], errors: [],
  userMessageUuids: [], origin: 'human', resultIndex: null, isEchoReceipt: false, ...over,
});
const lifecycle = (commandUuid: MessageUuid | null, state: Lifecycle['state'] = 'queued'): Lifecycle => ({ ...base, kind: 'command.lifecycle', commandUuid: commandUuid!, state });
const flush = () => new Promise((r) => setImmediate(r));

// A queue over fake session deps: `writes` are the user frames that reached the pipe, `rows` the meta rows journaled,
// `turn` stands in for the normaliser's open turn (a write opens one, as the out row does). `onWrite` runs when a frame
// reached the pipe, before the write resolves (where the real writer's settle drains the inbound frames it held);
// `cancelAnswer`, when set, is what the engine's answer to a cancel waits on.
async function harness(opts: { store?: MemorySessionStateStore; failWrite?: (frame: UserInputFrame) => boolean; holdWrites?: boolean; recovered?: boolean; holdAllDeadlineMs?: number; unsettled?: () => Promise<MessageUuid[]> /* P2-C */; prepare?: (content: SendContent) => Promise<Prepared> /* P4-A3 */; holdsSequence?: () => boolean /* ticket 790 */; mainTurnOpen?: () => boolean /* ticket 790 */; sheet?: { registered?: (uuid: MessageUuid) => void; personWrote?: () => void; settled?: () => void } /* the question sheet's C5, M4 */ } = {}) {
  const store = opts.store ?? new MemorySessionStateStore();
  const writes: UserInputFrame[] = [];
  const rows: Record<string, unknown>[] = [];
  const changes: QueueState[] = [];
  const held: (() => void)[] = [];
  const cancels: MessageUuid[] = [];
  const prefaces: (Record<string, unknown>[] | undefined)[] = []; // E1: each write's preface rows, as the writer was handed them
  const timeline: ({ row: Record<string, unknown> } | { change: QueueState })[] = []; // P2-C: rows and published changes, in the order they happened
  const sendNows: MessageUuid[] = []; // UX wave U4a: each `interrupt { send_now }` the queue asked the engine for
  const h = { turn: false, ready: true, cancelled: true, store, writes, rows, changes, held, cancels, prefaces, timeline, sendNows, storeAtWrite: [] as QueueState[], onWrite: null as ((frame: UserInputFrame) => void) | null, cancelAnswer: null as Promise<void> | null, cancelFor: null as ((uuid: MessageUuid) => boolean | Promise<boolean>) | null, sendNowAnswer: 'delivering' as string | undefined, sendNowFor: null as ((uuid: MessageUuid) => Promise<string | undefined>) | null };
  const queue = new MessageQueue({
    appSessionId: ID,
    store,
    write: async (frame, writeOpts) => {
      prefaces.push(writeOpts?.preface);
      h.storeAtWrite.push(await store.loadQueue(ID)); // what a crash at this instant would leave behind
      if (opts.holdWrites) await new Promise<void>((r) => held.push(r));
      if (opts.failWrite?.(frame)) throw new Error('EPIPE');
      writes.push(frame);
      writeOpts?.flushed?.(); // the out row; the rows the writer then drains are `onWrite`'s
      if (frame.shouldQuery !== false) h.turn = true;
      h.onWrite?.(frame);
    },
    meta: (frame) => {
      rows.push(frame);
      timeline.push({ row: frame }); // P2-C
    },
    turnOpen: () => h.turn,
    canWrite: () => h.ready,
    cancel: async (uuid) => {
      cancels.push(uuid); // W1: `cancel_async_message`
      await h.cancelAnswer;
      return h.cancelFor ? h.cancelFor(uuid) : h.cancelled;
    },
    sendNow: async (uuid) => {
      sendNows.push(uuid); // UX wave U4a: the engine's answer's `send_now`, undefined where it has none
      return h.sendNowFor ? h.sendNowFor(uuid) : h.sendNowAnswer;
    },
    onChange: (q) => {
      changes.push(q);
      timeline.push({ change: q }); // P2-C
    },
    log: () => {},
    holdAllDeadlineMs: opts.holdAllDeadlineMs,
    unsettled: opts.unsettled, // P2-C
    prepare: opts.prepare, // P4-A3
    holdsSequence: opts.holdsSequence, // ticket 790
    mainTurnOpen: opts.mainTurnOpen, // ticket 790
    ...opts.sheet, // the question sheet's C5, M4
  });
  if (opts.recovered !== false) await queue.recover(); // what the session does before `ready`
  return { ...h, h, queue };
}

const RECOVERED = { event: 'queue', action: 'recovered' }; // P2-C fix wave 2: the row every recovery journals
const notices = (rows: Record<string, unknown>[]) => rows.filter((r) => r.event === 'notice').map((r) => r.key);
// The queue's rows from before P2-C (releases, holds, pauses, resumes); P2-C's prompt record is read through `transitions`.
const PRE_P2C_ROWS: ReadonlySet<unknown> = new Set(['release', 'hold', 'pause', 'resume']);
const queueRows = (rows: Record<string, unknown>[]) => rows.filter((r) => r.event === 'queue' && PRE_P2C_ROWS.has(r.action)).map((r) => `${String(r.action)}:${String(r.trigger ?? r.reason)}`);

afterEach(() => {
  vi.useRealTimers();
});

describe('queue release never follows an engine-initiated turn', () => {
  it('a send while a turn is open is queued and persisted; the human turn\'s end releases it as a plain human frame', async () => {
    const t = await harness();
    t.h.turn = true;
    const { entry, disposition } = await t.queue.send('second');
    expect(disposition).toBe('queued');
    expect(entry).toMatchObject({ state: 'queued', messageUuid: null, uncertain: false, content: 'second', appSessionId: ID });
    expect((await t.store.loadQueue(ID)).entries).toEqual([entry]);
    expect(t.writes).toEqual([]);

    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded({ origin: 'human' }));
    expect(t.writes).toHaveLength(1);
    const frame = t.writes[0]!;
    expect(frame).toEqual({ type: 'user', uuid: frame.uuid, message: { role: 'user', content: 'second' }, parent_tool_use_id: null, origin: { kind: 'human' } });
    expect(frame).not.toHaveProperty('priority');
    expect(t.queue.state.entries).toMatchObject([{ state: 'submitting', messageUuid: frame.uuid }]);
    expect(queueRows(t.rows)).toEqual(['release:turn_ended']);
  });

  it('two sends in the same tick at an idle session serialise: sent then queued, one frame, the first persisted as submitting before the write', async () => {
    const t = await harness();
    const [first, second] = await Promise.all([t.queue.send('one'), t.queue.send('two')]);
    expect([first.disposition, second.disposition]).toEqual(['sent', 'queued']);
    expect(t.writes).toHaveLength(1);
    expect(t.writes[0]!.message.content).toBe('one');
    expect(t.storeAtWrite[0]!.entries[0]).toMatchObject({ queueId: first.entry.queueId, state: 'submitting', messageUuid: t.writes[0]!.uuid });
    expect(first.entry.messageUuid).toBe(t.writes[0]!.uuid);
    expect(second.entry).toMatchObject({ state: 'queued', messageUuid: null });
  });

  it('the engine\'s command_lifecycle releases the submission; the turn.ended naming it removes it and releases the next', async () => {
    const t = await harness();
    const { entry } = await t.queue.send('one');
    await t.queue.send('two');
    const uuid = entry.messageUuid!;
    t.queue.onLifecycle(lifecycle(uuid, 'queued'));
    expect(t.queue.state.entries.map((e) => e.state)).toEqual(['released', 'queued']);
    expect(t.queue.busy).toBe(true);
    await flush();
    expect((await t.store.loadQueue(ID)).entries[0]!.state).toBe('released');

    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded({ userMessageUuids: [uuid] }));
    expect(t.writes.map((w) => w.message.content)).toEqual(['one', 'two']);
    expect(t.queue.state.entries).toMatchObject([{ content: 'two', state: 'submitting' }]);
  });

  it('a submission the engine cancels, discards or refuses before it started is retired at that lifecycle with its own notice, and the next queued message is released (whole-branch review; pass1/queue-and-interrupt seq 191)', async () => {
    for (const state of ['cancelled', 'discarded'] as const) {
      const t = await harness();
      const { entry } = await t.queue.send('one');
      await t.queue.send('two');
      t.queue.onLifecycle(lifecycle(entry.messageUuid!, 'queued'));
      t.queue.onLifecycle(lifecycle(entry.messageUuid!, state));
      t.h.turn = false; // the normaliser stopped waiting on the dropped prompt: no turn is open
      await flush();
      await flush();
      expect(t.queue.state.entries).toMatchObject([{ content: 'two', state: 'submitting' }]);
      expect(notices(t.rows)).toEqual([`queue:dropped:${entry.queueId}`]);
      expect(t.rows.find((r) => r.event === 'notice')!.text).toContain(`The engine ${state} a message before starting it`);
      expect((await t.store.loadQueue(ID)).entries.map((e) => [e.content, e.state])).toEqual([['two', 'submitting']]);
      expect(t.writes.map((w) => w.message.content)).toEqual(['one', 'two']); // the dropped one is not re-sent; the next goes
      expect(queueRows(t.rows)).toEqual(['release:send', 'release:dropped']);
    }
    // a refused drop retires the entry the same way but pauses the queue and releases nothing (coordinator ruling)
    const refused = await harness();
    const { entry: refusedEntry } = await refused.queue.send('one');
    await refused.queue.send('two');
    refused.queue.onLifecycle(lifecycle(refusedEntry.messageUuid!, 'queued'));
    refused.queue.onLifecycle(lifecycle(refusedEntry.messageUuid!, 'refused'));
    refused.h.turn = false;
    await flush();
    await flush();
    expect(refused.queue.state).toMatchObject({ paused: true, entries: [{ content: 'two', state: 'queued' }] });
    expect(notices(refused.rows)).toEqual([`queue:dropped:${refusedEntry.queueId}`]);
    expect(queueRows(refused.rows)).toEqual(['release:send', 'pause:refused']);
    expect(refused.writes.map((w) => w.message.content)).toEqual(['one']);
    expect(await refused.store.loadQueue(ID)).toMatchObject({ paused: true, entries: [{ content: 'two', state: 'queued' }] });
    await refused.queue.setPaused(false); // resume is one click
    expect(refused.writes.map((w) => w.message.content)).toEqual(['one', 'two']);
    expect(refused.rows.find((r) => r.event === 'notice')!.text).toContain('The queue is paused; resume it to send the next message.');
    // with nothing waiting, a refused drop does not pause: a paused empty queue would silently hold the next send
    const alone = await harness();
    const { entry: only } = await alone.queue.send('one');
    alone.queue.onLifecycle(lifecycle(only.messageUuid!, 'refused'));
    alone.h.turn = false;
    await flush();
    expect(alone.queue.state).toEqual({ entries: [], paused: false, pauseReason: null }); // C7: pauseReason
    expect(queueRows(alone.rows)).toEqual(['release:send']);
    expect(alone.rows.find((r) => r.event === 'notice')!.text).not.toContain('paused');
    // a paused queue (an interrupt pauses before it cancels) releases nothing at the drop
    const paused = await harness();
    const { entry: sent } = await paused.queue.send('one');
    await paused.queue.send('two');
    await paused.queue.pause('interrupt');
    paused.queue.onLifecycle(lifecycle(sent.messageUuid!, 'cancelled'));
    paused.h.turn = false;
    await flush();
    await flush();
    expect(paused.queue.state.entries).toMatchObject([{ content: 'two', state: 'queued' }]);
    expect(paused.writes.map((w) => w.message.content)).toEqual(['one']);
    // a drop while another turn is open releases nothing into it; that turn's end does
    const open = await harness();
    const { entry: dropped } = await open.queue.send('one');
    await open.queue.send('two');
    open.queue.onLifecycle(lifecycle(dropped.messageUuid!, 'cancelled'));
    await flush();
    await flush();
    expect(open.writes.map((w) => w.message.content)).toEqual(['one']);
    // dropped at its first lifecycle, still submitting: the same
    const first = await harness();
    const { entry } = await first.queue.send('one');
    first.queue.onLifecycle(lifecycle(entry.messageUuid!, 'cancelled'));
    first.h.turn = false;
    await flush();
    expect(first.queue.state.entries).toEqual([]);
    expect((await first.queue.send('again')).disposition).toBe('sent');
  });

  it('a cancelled lifecycle after the submission started retires nothing: its turn.ended does', async () => {
    const t = await harness();
    const { entry } = await t.queue.send('one');
    t.queue.onLifecycle(lifecycle(entry.messageUuid!, 'queued'));
    t.queue.onLifecycle(lifecycle(entry.messageUuid!, 'started'));
    t.queue.onLifecycle(lifecycle(entry.messageUuid!, 'cancelled'));
    await flush();
    expect(t.queue.state.entries).toMatchObject([{ state: 'released' }]);
    expect(notices(t.rows)).toEqual([]);
    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded({ userMessageUuids: [entry.messageUuid!], terminalReason: 'aborted_streaming' }));
    expect(t.queue.state.entries).toEqual([]);
  });

  it('a result naming a submission the engine never acknowledged still retires it', async () => {
    const t = await harness();
    const { entry } = await t.queue.send('one');
    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded({ userMessageUuids: [entry.messageUuid!] }));
    expect(t.queue.state.entries).toEqual([]);
    expect(t.queue.busy).toBe(false);
  });

  it('nothing is released into a running turn: an engine turn ending while another is open, an echo receipt and a child lane release nothing', async () => {
    const t = await harness();
    t.h.turn = true;
    await t.queue.send('waiting');
    await t.queue.onTurnEnded(turnEnded({ origin: 'task-notification', userMessageUuids: [] })); // another turn is still open
    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded({ origin: 'human', isEchoReceipt: true, numTurns: 0, terminalReason: null }));
    await t.queue.onTurnEnded(turnEnded({ origin: 'human', parentToolUseId: 'toolu_x' as TurnEnded['parentToolUseId'] }));
    expect(t.writes).toEqual([]);
    expect(t.queue.state).toMatchObject({ paused: false, entries: [{ state: 'queued' }] });
    expect(t.rows).toEqual([RECOVERED]); // P2-C: the recovery's own row only
  });

  // UX wave U3 (the U3a document, M4 decision 3): `turn.ended` carries the arrival's word for an engine-opened turn
  // (`engine`, `peer`) as well as the engine's own (`task-notification`); each takes the engine turn's release
  it.each(['engine', 'peer', 'task-notification'])('an engine turn (%s) that leaves the session idle releases the head exactly as a human turn does (concern 1, as ruled)', async (origin) => {
    const t = await harness();
    t.h.turn = true;
    await t.queue.send('typed during the engine turn');
    await t.queue.send('and another');
    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded({ origin }));
    expect(t.writes.map((w) => w.message.content)).toEqual(['typed during the engine turn']);
    expect(t.writes[0]).not.toHaveProperty('priority');
    expect(queueRows(t.rows)).toEqual(['release:turn_ended']);
    expect(t.queue.state.paused).toBe(false);
    expect(notices(t.rows)).toEqual([]);
  });

  it('after an engine turn a head that cannot go pauses the queue (engine_turn) with an info notice naming it: not ready, or the write failed', async () => {
    const notReady = await harness();
    notReady.h.turn = true;
    const { entry: head } = await notReady.queue.send('held');
    notReady.h.turn = false;
    notReady.h.ready = false;
    await notReady.queue.onTurnEnded(turnEnded({ origin: 'task-notification' }));
    expect(notReady.writes).toEqual([]);
    expect(notReady.queue.state).toMatchObject({ paused: true, entries: [{ state: 'queued' }] });
    expect(queueRows(notReady.rows)).toEqual(['pause:engine_turn']);
    expect(notReady.rows.filter((r) => r.event === 'notice')).toEqual([{ event: 'notice', level: 'info', key: `queue:held_after_engine_turn:${head.queueId}`, text: expect.any(String) }]);
    expect((await notReady.store.loadQueue(ID)).paused).toBe(true);

    const failing = await harness({ failWrite: () => true });
    failing.h.turn = true;
    const { entry: failed } = await failing.queue.send('doomed');
    failing.h.turn = false;
    await failing.queue.onTurnEnded(turnEnded({ origin: 'task-notification' }));
    expect(failing.queue.state).toMatchObject({ paused: true, entries: [{ state: 'queued', messageUuid: null }] });
    expect(queueRows(failing.rows)).toEqual(['release:turn_ended', 'pause:engine_turn']);
    expect(notices(failing.rows)).toEqual([`queue:held_after_engine_turn:${failed.queueId}`]);
  });

  it('an engine turn\'s end does nothing with an empty or paused queue', async () => {
    const empty = await harness();
    await empty.queue.onTurnEnded(turnEnded({ origin: 'task-notification' }));
    expect(empty.queue.state).toEqual({ entries: [], paused: false, pauseReason: null }); // C7: pauseReason
    expect(empty.rows).toEqual([RECOVERED]); // P2-C: the recovery's own row only

    const paused = await harness();
    paused.h.turn = true;
    await paused.queue.send('x');
    await paused.queue.pause('user');
    paused.h.turn = false;
    await paused.queue.onTurnEnded(turnEnded({ origin: 'task-notification' }));
    expect(paused.writes).toEqual([]);
    expect(queueRows(paused.rows)).toEqual(['pause:user']);
    expect(notices(paused.rows)).toEqual([]);
  });

  it('while paused a human turn\'s end releases nothing; setPaused(false) submits the head', async () => {
    const t = await harness();
    t.h.turn = true;
    await t.queue.send('held back');
    await t.queue.pause('interrupt');
    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded());
    expect(t.writes).toEqual([]);
    await t.queue.setPaused(false);
    expect(t.writes.map((w) => w.message.content)).toEqual(['held back']);
    expect(queueRows(t.rows)).toEqual(['pause:interrupt', 'resume:user', 'release:resume']);
  });

  it('a send at an idle session goes behind entries in a user-paused queue (FIFO), and setPaused(false) at idle releases the head', async () => {
    const t = await harness();
    t.h.turn = true;
    await t.queue.send('first');
    await t.queue.pause('user');
    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded());
    const { disposition } = await t.queue.send('second');
    expect(disposition).toBe('queued');
    expect(t.writes).toEqual([]);
    await t.queue.setPaused(false);
    expect(t.writes.map((w) => w.message.content)).toEqual(['first']);
  });

  it('steer writes priority now at once with an entry still queued; promote steers a queued entry out of the queue', async () => {
    const t = await harness();
    t.h.turn = true;
    await t.queue.send('queued one');
    await t.queue.send('queued two');
    const { messageUuid } = await t.queue.steer('Stop and reply STEERED');
    expect(t.writes).toEqual([{ type: 'user', uuid: messageUuid, message: { role: 'user', content: 'Stop and reply STEERED' }, parent_tool_use_id: null, origin: { kind: 'human' }, priority: 'now' }]);
    expect(t.queue.state.entries.map((e) => e.state)).toEqual(['queued', 'queued']);

    const target = t.queue.state.entries[1]!;
    const promoted = await t.queue.promote(target.queueId);
    expect(t.writes[1]).toMatchObject({ uuid: promoted.messageUuid, priority: 'now', message: { content: 'queued two' } });
    expect(t.queue.state.entries.map((e) => e.content)).toEqual(['queued one']);
    expect((await t.store.loadQueue(ID)).entries.map((e) => e.content)).toEqual(['queued one']);
  });

  it('edit and remove act on queued entries only', async () => {
    const t = await harness();
    t.h.turn = true;
    const { entry } = await t.queue.send('draft');
    const edited = await t.queue.edit(entry.queueId, 'final');
    expect(edited).toMatchObject({ queueId: entry.queueId, content: 'final' });
    await t.queue.remove(entry.queueId);
    expect(t.queue.state.entries).toEqual([]);
    await expect(t.queue.remove('nope')).rejects.toThrow(/no queued entry/);
    t.h.turn = false;
    const sent = await t.queue.send('now');
    await expect(t.queue.edit(sent.entry.queueId, 'x')).rejects.toThrow(/submitting/);
  });

  it('a submission not acknowledged within 5 s posts one warning notice and stays submitting', async () => {
    vi.useFakeTimers();
    const t = await harness();
    const { entry } = await t.queue.send('one');
    await vi.advanceTimersByTimeAsync(4_999);
    expect(notices(t.rows)).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(notices(t.rows)).toEqual([`queue:unacknowledged:${entry.queueId}`]);
    expect(t.queue.state.entries[0]!.state).toBe('submitting');
  });

  it('an acknowledged submission posts no notice', async () => {
    vi.useFakeTimers();
    const t = await harness();
    const { entry } = await t.queue.send('one');
    t.queue.onLifecycle(lifecycle(entry.messageUuid!, 'queued'));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(notices(t.rows)).toEqual([]);
  });

  it('refuses content over 1 MiB and sends nothing while the process is not ready', async () => {
    const t = await harness();
    await expect(t.queue.send('x'.repeat(1024 * 1024 + 1))).rejects.toThrow(/1 MiB/);
    t.h.ready = false;
    await expect(t.queue.send('hi')).rejects.toThrow(/not ready/);
    expect(t.writes).toEqual([]);
  });
});

describe('queue submission survives a crash around delivery', () => {
  const entry = (over: Partial<QueueEntry>): QueueEntry => ({
    queueId: 'q-x', appSessionId: ID, content: 'lost?', createdAt: '2026-09-28T10:00:00.000Z', state: 'queued', messageUuid: null, submittedAt: null, uncertain: false, steer: false, ...over,
  });
  const SUBMITTED = '55555555-5555-4555-8555-555555555555' as MessageUuid;

  it('a store holding a submitting entry recovers it as the uncertain head of a paused queue; setPaused(false) writes it exactly once and clears uncertain', async () => {
    const store = new MemorySessionStateStore();
    await store.saveQueue(ID, { entries: [entry({ queueId: 'q-later', content: 'later' }), entry({ queueId: 'q-sub', state: 'submitting', messageUuid: SUBMITTED, submittedAt: '2026-09-28T10:00:01.000Z' })], paused: false });
    const t = await harness({ store, recovered: false });
    await t.queue.recover();
    expect(t.queue.state).toEqual({ paused: true, pauseReason: 'uncertain', entries: [entry({ queueId: 'q-sub', content: 'lost?', uncertain: true }), entry({ queueId: 'q-later', content: 'later' })] }); // C7: pauseReason
    expect(notices(t.rows)).toEqual(['queue:uncertain:q-sub']);
    expect(queueRows(t.rows)).toEqual(['pause:uncertain']);
    expect(await store.loadQueue(ID)).toEqual({ ...t.queue.state, corrupt: null });

    await t.queue.setPaused(false);
    expect(t.writes).toHaveLength(1);
    expect(t.writes[0]).toMatchObject({ message: { content: 'lost?' } });
    expect(t.writes[0]!.uuid).not.toBe(SUBMITTED); // a fresh submission, never a replay of the old uuid
    expect(t.queue.state.entries[0]).toMatchObject({ queueId: 'q-sub', state: 'submitting', uncertain: false });
    await t.queue.setPaused(false);
    expect(t.writes).toHaveLength(1);
  });

  it('a process that exits before recovery leaves the stored queue exactly as it was', async () => {
    const store = new MemorySessionStateStore();
    const stored = { entries: [entry({ state: 'submitting', messageUuid: SUBMITTED, submittedAt: '2026-09-28T10:00:01.000Z' })], paused: false };
    await store.saveQueue(ID, stored);
    const t = await harness({ store, recovered: false });
    await t.queue.onProcessExited('crash');
    expect(await store.loadQueue(ID)).toEqual({ ...stored, corrupt: null });
    expect(t.rows).toEqual([]);
  });

  // P5 O16 M3 (Interfaces §D): an adopted process lives on, so nothing of its queue settles as an exit would
  it('adopted: a released entry stays released and its turn.ended retires it and releases the head; a submitting entry the journal shows written stays, one it never shows is the uncertain head', async () => {
    const WRITTEN = '66666666-6666-4666-8666-666666666666' as MessageUuid;
    const store = new MemorySessionStateStore();
    await store.saveQueue(ID, { entries: [
      entry({ queueId: 'q-rel', state: 'released', messageUuid: SUBMITTED, submittedAt: '2026-09-28T10:00:01.000Z' }),
      entry({ queueId: 'q-wr', state: 'submitting', messageUuid: WRITTEN, submittedAt: '2026-09-28T10:00:02.000Z' }),
      entry({ queueId: 'q-next', content: 'next' }),
    ], paused: false });
    const t = await harness({ store, recovered: false });
    t.h.turn = true;
    await t.queue.adopt({ written: new Set([SUBMITTED, WRITTEN]), unended: [], ended: new Set() });
    expect(t.queue.state.entries.map((e) => [e.queueId, e.state])).toEqual([['q-rel', 'released'], ['q-wr', 'submitting'], ['q-next', 'queued']]);
    expect(t.rows.filter((r) => r.event === 'queue' && r.action === 'recovered')).toEqual([]); // the launch's own recovery wrote it
    expect(notices(t.rows)).toEqual([]);
    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded({ userMessageUuids: [SUBMITTED, WRITTEN] }));
    expect(t.writes).toHaveLength(1);
    expect(t.writes[0]).toMatchObject({ message: { content: 'next' } });

    const lost = new MemorySessionStateStore();
    await lost.saveQueue(ID, { entries: [entry({ queueId: 'q-lost', state: 'submitting', messageUuid: SUBMITTED, submittedAt: '2026-09-28T10:00:01.000Z' })], paused: false });
    const u = await harness({ store: lost, recovered: false });
    await u.queue.adopt({ written: new Set(), unended: [], ended: new Set() });
    expect(u.queue.state).toMatchObject({ paused: true, pauseReason: 'uncertain', entries: [{ queueId: 'q-lost', state: 'queued', uncertain: true }] });
    expect(notices(u.rows)).toEqual(['queue:uncertain:q-lost']);
  });

  it('remove drops an uncertain entry and writes nothing', async () => {
    const store = new MemorySessionStateStore();
    await store.saveQueue(ID, { entries: [entry({ state: 'submitting', messageUuid: SUBMITTED, submittedAt: '2026-09-28T10:00:01.000Z' })], paused: false });
    const t = await harness({ store, recovered: false });
    await t.queue.recover();
    await t.queue.remove('q-x');
    expect(t.queue.state.entries).toEqual([]);
    expect(t.writes).toEqual([]);
  });

  it('a released entry the process leaves without its turn.ended retires interrupted at the exit: gone from the store, a notice, nothing written, not busy', async () => {
    const t = await harness();
    const { entry: sent } = await t.queue.send('accepted then lost');
    t.queue.onLifecycle(lifecycle(sent.messageUuid!, 'queued'));
    t.h.turn = false; // the dead process's normaliser no longer holds the turn open for the resumed one
    t.h.ready = false;
    const writesBefore = t.writes.length;
    await t.queue.onProcessExited('crash');
    expect(t.queue.state.entries).toEqual([]);
    expect(t.queue.busy).toBe(false);
    expect((await t.store.loadQueue(ID)).entries).toEqual([]);
    expect(notices(t.rows)).toEqual([`queue:interrupted:${sent.queueId}`]);
    expect(t.writes).toHaveLength(writesBefore);

    // the resumed process's queue, over the same store
    const resumed = await harness({ store: t.store, recovered: false });
    await resumed.queue.recover();
    expect((await resumed.queue.send('next')).disposition).toBe('sent');
  });

  it('a store holding a released entry retires it at recovery with the same notice, never re-submitting it', async () => {
    const store = new MemorySessionStateStore();
    await store.saveQueue(ID, { entries: [entry({ state: 'released', messageUuid: SUBMITTED, submittedAt: '2026-09-28T10:00:01.000Z' })], paused: false });
    const t = await harness({ store, recovered: false });
    await t.queue.recover();
    expect(t.queue.state).toEqual({ entries: [], paused: false, pauseReason: null }); // C7: pauseReason
    expect(notices(t.rows)).toEqual(['queue:interrupted:q-x']);
    expect(t.writes).toEqual([]);
    expect(t.queue.busy).toBe(false);
  });

  it('a released entry its turn.ended named before the exit leaves nothing behind and no notice', async () => {
    const t = await harness();
    const { entry: sent } = await t.queue.send('answered');
    t.queue.onLifecycle(lifecycle(sent.messageUuid!, 'queued'));
    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded({ userMessageUuids: [sent.messageUuid!] }));
    await t.queue.onProcessExited('stop');
    expect(t.queue.state).toEqual({ entries: [], paused: false, pauseReason: null }); // C7: pauseReason
    expect(notices(t.rows)).toEqual([]);
  });

  it('a submitting entry at the exit takes the recovery path: queued at the head, uncertain, paused', async () => {
    const t = await harness();
    t.h.turn = true;
    await t.queue.send('queued first');
    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded());
    const submitting = t.queue.state.entries[0]!;
    expect(submitting.state).toBe('submitting');
    await t.queue.onProcessExited('crash');
    expect(t.queue.state).toEqual({ paused: true, pauseReason: 'uncertain', entries: [{ ...submitting, state: 'queued', messageUuid: null, submittedAt: null, uncertain: true }] }); // C7: pauseReason
    expect(notices(t.rows)).toEqual([`queue:uncertain:${submitting.queueId}`]);
  });

  it('an exit nobody asked for pauses the queue; a requested stop leaves queued entries as they were', async () => {
    const crashed = await harness();
    crashed.h.turn = true;
    await crashed.queue.send('waiting');
    await crashed.queue.onProcessExited('crash');
    expect(crashed.queue.state).toMatchObject({ paused: true, entries: [{ state: 'queued', uncertain: false }] });

    const stopped = await harness();
    stopped.h.turn = true;
    await stopped.queue.send('waiting');
    await stopped.queue.onProcessExited('stop');
    expect(stopped.queue.state).toMatchObject({ paused: false, entries: [{ state: 'queued' }] });
  });

  it('a write that fails reverts the entry to queued and pauses the queue', async () => {
    const t = await harness({ failWrite: () => true });
    const { disposition, entry: sent } = await t.queue.send('doomed');
    expect(disposition).toBe('queued');
    expect(sent).toMatchObject({ state: 'queued', messageUuid: null, submittedAt: null });
    expect(t.queue.state.paused).toBe(true);
    expect(queueRows(t.rows)).toEqual(['release:send', 'pause:write_failed']);
    expect(await t.store.loadQueue(ID)).toEqual({ ...t.queue.state, corrupt: null });
  });

  it('an exit while a submission\'s write is in flight wins: the late failure does not undo the recovery', async () => {
    const t = await harness({ holdWrites: true, failWrite: () => true });
    const sending = t.queue.send('in flight');
    await flush();
    await t.queue.onProcessExited('crash');
    t.held.shift()!();
    await sending;
    expect(t.queue.state.entries).toMatchObject([{ state: 'queued', uncertain: true }]);
    expect(queueRows(t.rows).filter((r) => r === 'pause:write_failed')).toEqual([]);
  });
});

describe('queue persistence is never assumed (M4 review)', () => {
  const failSaves = (store: MemorySessionStateStore) => {
    store.saveQueue = async () => {
      throw new Error('EIO: i/o error');
    };
  };

  it('an idle send whose save fails writes no frame, answers queued, pauses (store_failed) with a warning notice, and announces nothing as durable', async () => {
    const t = await harness();
    const announced = t.changes.length;
    failSaves(t.store);
    const { disposition, entry } = await t.queue.send('not durable');
    expect(disposition).toBe('queued');
    expect(entry).toMatchObject({ state: 'queued', messageUuid: null, submittedAt: null });
    expect(t.writes).toEqual([]);
    expect(t.storeAtWrite).toEqual([]);
    expect(t.queue.state.paused).toBe(true);
    expect(queueRows(t.rows)).toEqual(['pause:store_failed']);
    expect(t.rows.filter((r) => r.event === 'notice')).toEqual([{ event: 'notice', level: 'warning', key: `queue:store_failed:${entry.queueId}`, text: expect.stringContaining('EIO') }]);
    expect(t.changes.length).toBe(announced); // no onChange for a save that did not land
  });

  it('a send queued behind a turn whose save fails is kept in memory, paused with the same notice', async () => {
    const t = await harness();
    t.h.turn = true;
    failSaves(t.store);
    const { disposition, entry } = await t.queue.send('behind');
    expect(disposition).toBe('queued');
    expect(t.queue.state).toMatchObject({ paused: true, entries: [{ queueId: entry.queueId, state: 'queued' }] });
    expect(notices(t.rows)).toEqual([`queue:store_failed:${entry.queueId}`]);
  });

  it('a release at a turn\'s end whose save fails writes nothing and pauses', async () => {
    const t = await harness();
    t.h.turn = true;
    await t.queue.send('waiting');
    failSaves(t.store);
    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded());
    expect(t.writes).toEqual([]);
    expect(t.queue.state).toMatchObject({ paused: true, entries: [{ state: 'queued', messageUuid: null }] });
    expect(queueRows(t.rows)).toEqual(['pause:store_failed']);
  });

  it('edit and remove whose save fails reject and leave the queue as it was', async () => {
    const t = await harness();
    t.h.turn = true;
    const { entry } = await t.queue.send('draft');
    failSaves(t.store);
    await expect(t.queue.edit(entry.queueId, 'final')).rejects.toThrow('EIO');
    await expect(t.queue.remove(entry.queueId)).rejects.toThrow('EIO');
    expect(t.queue.state.entries).toMatchObject([{ queueId: entry.queueId, content: 'draft', state: 'queued' }]);
  });

  it('a recovery whose load reports a corrupt state file starts paused with a warning notice naming the kept file', async () => {
    const store = new MemorySessionStateStore();
    store.loadQueue = async () => ({ entries: [], paused: false, corrupt: '/u/engine-host/state/app-q.json.corrupt-1' });
    const t = await harness({ store });
    expect(t.queue.state.paused).toBe(true);
    expect(queueRows(t.rows)).toEqual(['pause:state_corrupt']);
    expect(t.rows.filter((r) => r.event === 'notice')).toEqual([{ event: 'notice', level: 'warning', key: `state:corrupt:${ID}`, text: expect.stringContaining('/u/engine-host/state/app-q.json.corrupt-1') }]);
  });

  it('a recovery whose save fails rejects (the session treats it as an initialization failure)', async () => {
    const store = new MemorySessionStateStore();
    failSaves(store);
    await expect(harness({ store })).rejects.toThrow('EIO');
  });
});

describe('promote is a durable submission (M4 review)', () => {
  it('the entry is persisted as a submitting steer before the write and removed only after the flush', async () => {
    const t = await harness();
    t.h.turn = true;
    await t.queue.send('first');
    const { entry } = await t.queue.send('promote me');
    const { messageUuid } = await t.queue.promote(entry.queueId);
    expect(t.writes.at(-1)).toMatchObject({ uuid: messageUuid, priority: 'now', message: { content: 'promote me' } });
    expect(t.storeAtWrite.at(-1)!.entries.find((e) => e.queueId === entry.queueId)).toMatchObject({ state: 'submitting', steer: true, messageUuid });
    expect(t.queue.state.entries.map((e) => e.content)).toEqual(['first']);
    expect((await t.store.loadQueue(ID)).entries.map((e) => e.content)).toEqual(['first']);
  });

  it("writes the priority it is given, 'now' by default and 'next' on request (C7's composer)", async () => {
    const t = await harness();
    t.h.turn = true;
    const { entry: a } = await t.queue.send('default');
    const { entry: b } = await t.queue.send('fold in');
    const byDefault = await t.queue.promote(a.queueId);
    const next = await t.queue.promote(b.queueId, { priority: 'next' });
    expect(t.writes.map((w) => [w.uuid, w.message.content, w.priority])).toEqual([[byDefault.messageUuid, 'default', 'now'], [next.messageUuid, 'fold in', 'next']]);
    expect(t.queue.state.entries).toEqual([]);
  });

  it('a crash before the flush recovers the promoted entry through the uncertain path', async () => {
    const t = await harness({ holdWrites: true, failWrite: () => true });
    t.h.turn = true;
    const { entry } = await t.queue.send('promote me');
    const promoting = t.queue.promote(entry.queueId);
    await flush();
    await t.queue.onProcessExited('crash');
    t.held.shift()!();
    await expect(promoting).rejects.toThrow('EPIPE');
    expect(t.queue.state).toMatchObject({ paused: true, entries: [{ queueId: entry.queueId, state: 'queued', uncertain: true, steer: false, messageUuid: null }] });
    expect(notices(t.rows)).toEqual([`queue:uncertain:${entry.queueId}`]);
  });

  it('a crash after the flush, before the removal is saved, leaves a submitting steer the next process recovers as uncertain', async () => {
    const t = await harness();
    t.h.turn = true;
    const { entry } = await t.queue.send('promote me');
    const realSave = t.store.saveQueue.bind(t.store);
    let saves = 0;
    t.store.saveQueue = (id, q) => (++saves === 1 ? realSave(id, q) : new Promise<void>(() => {})); // the host dies during the removal save
    void t.queue.promote(entry.queueId);
    await flush();
    expect(t.writes.at(-1)).toMatchObject({ priority: 'now' });
    expect((await t.store.loadQueue(ID)).entries).toMatchObject([{ queueId: entry.queueId, state: 'submitting', steer: true }]);

    const next = await harness({ store: t.store, recovered: false });
    next.store.saveQueue = realSave;
    await next.queue.recover();
    expect(next.queue.state).toMatchObject({ paused: true, entries: [{ queueId: entry.queueId, state: 'queued', uncertain: true, steer: false }] });
  });

  it('a failed steer write puts the entry back as queued in its place and rejects', async () => {
    const t = await harness({ failWrite: (f) => f.priority === 'now' });
    t.h.turn = true;
    await t.queue.send('a');
    const { entry } = await t.queue.send('b');
    await t.queue.send('c');
    await expect(t.queue.promote(entry.queueId)).rejects.toThrow('EPIPE');
    expect(t.queue.state.entries.map((e) => [e.content, e.state, e.steer, e.messageUuid])).toEqual([['a', 'queued', false, null], ['b', 'queued', false, null], ['c', 'queued', false, null]]);
    expect(await t.store.loadQueue(ID)).toMatchObject({ entries: [{ content: 'a' }, { content: 'b', state: 'queued', steer: false }, { content: 'c' }] });
    expect(t.queue.state.paused).toBe(false);
  });
});

// C7 start: why the queue is paused (C7 execution document, Decision Log "execution start 2026-09-29" item 2 and the
// architect's ruling on it): every pause carries its reason in the state, the change, the store and a reload; resume clears it.
describe('queue pause reasons (C7)', () => {
  const lastPauseRow = (rows: Record<string, unknown>[]) => rows.filter((r) => r.event === 'queue' && r.action === 'pause').at(-1)?.reason ?? null;
  // The reason the queue holds is the one it journaled, everywhere it is published.
  async function expectReason(t: Awaited<ReturnType<typeof harness>>, reason: string) {
    await t.queue.settled();
    expect(lastPauseRow(t.rows)).toBe(reason);
    expect(t.queue.state).toMatchObject({ paused: true, pauseReason: reason });
    expect(t.changes.at(-1)).toMatchObject({ paused: true, pauseReason: reason });
    expect(await t.store.loadQueue(ID)).toMatchObject({ paused: true, pauseReason: reason });
  }

  it('an unpaused queue has a null reason; interrupt and user pauses carry theirs; resume clears it everywhere', async () => {
    const t = await harness();
    expect(t.queue.state).toEqual({ entries: [], paused: false, pauseReason: null });
    t.h.turn = true;
    await t.queue.send('waiting');
    await t.queue.pause('interrupt');
    await expectReason(t, 'interrupt');
    await t.queue.setPaused(false);
    expect(t.queue.state).toMatchObject({ paused: false, pauseReason: null });
    expect(t.changes.at(-1)).toMatchObject({ paused: false, pauseReason: null });
    expect(await t.store.loadQueue(ID)).toMatchObject({ paused: false, pauseReason: null });
    await t.queue.setPaused(true);
    await expectReason(t, 'user');
    await t.queue.pause('interrupt'); // already paused: the first reason stands, as the journal says
    await expectReason(t, 'user');
  });

  it('every host pause path records the reason it journals', async () => {
    const failing = await harness({ failWrite: () => true });
    await failing.queue.send('doomed');
    await expectReason(failing, 'write_failed');

    const refused = await harness();
    const { entry: sent } = await refused.queue.send('one');
    await refused.queue.send('two');
    refused.queue.onLifecycle(lifecycle(sent.messageUuid!, 'refused'));
    await expectReason(refused, 'refused');

    const crashed = await harness();
    crashed.h.turn = true;
    await crashed.queue.send('waiting');
    await crashed.queue.onProcessExited('crash');
    await expectReason(crashed, 'exit');

    const engine = await harness();
    engine.h.turn = true;
    await engine.queue.send('held');
    engine.h.turn = false;
    engine.h.ready = false;
    await engine.queue.onTurnEnded(turnEnded({ origin: 'task-notification' }));
    await expectReason(engine, 'engine_turn');

    const stored = new MemorySessionStateStore();
    const unsaved = await harness({ store: stored });
    unsaved.h.turn = true;
    const realSave = stored.saveQueue.bind(stored);
    stored.saveQueue = async () => Promise.reject(new Error('ENOSPC'));
    const { entry: kept } = await unsaved.queue.send('unsaved');
    stored.saveQueue = realSave;
    await unsaved.queue.edit(kept.queueId, 'unsaved'); // the next save lands, reason and all
    await expectReason(unsaved, 'store_failed');

    const corrupt = new MemorySessionStateStore();
    const realLoad = corrupt.loadQueue.bind(corrupt);
    corrupt.loadQueue = async () => {
      corrupt.loadQueue = realLoad; // corrupt once, at the recovery's load
      return { entries: [], paused: false, corrupt: '/u/engine-host/state/app-q.json.corrupt-1' };
    };
    await expectReason(await harness({ store: corrupt }), 'state_corrupt');

    const uncertainStore = new MemorySessionStateStore();
    await uncertainStore.saveQueue(ID, { entries: [{ queueId: 'q-sub', appSessionId: ID, content: 'lost?', createdAt: '2026-09-28T10:00:00.000Z', state: 'submitting', messageUuid: '55555555-5555-4555-8555-555555555555' as MessageUuid, submittedAt: '2026-09-28T10:00:01.000Z', uncertain: false, steer: false }], paused: false, pauseReason: null });
    await expectReason(await harness({ store: uncertainStore }), 'uncertain');
  });

  it('the reason survives a reload through the store; a state saved before the field existed loads paused with a null reason', async () => {
    const t = await harness();
    t.h.turn = true;
    await t.queue.send('waiting');
    await t.queue.pause('interrupt');
    const next = await harness({ store: t.store });
    expect(next.queue.state).toMatchObject({ paused: true, pauseReason: 'interrupt' });

    const legacy = new MemorySessionStateStore();
    await legacy.saveQueue(ID, { entries: [], paused: true });
    const old = await harness({ store: legacy });
    expect(old.queue.state).toEqual({ entries: [], paused: true, pauseReason: null });
    await old.queue.setPaused(false);
    expect(old.queue.state).toEqual({ entries: [], paused: false, pauseReason: null });
  });
});
// C7 end

// W1: the Enter scheme. A `next` steer is a pending steer until the engine starts or drops it; "Hold until the turn
// ends" withdraws it from the engine (`cancel_async_message`, pass3/steer-next-cancelled) into the app queue's end.
describe('pending steers and hold (W1)', () => {
  it('a next steer is published as pending, and leaves at its started (folded into the turn) or its drop', async () => {
    const t = await harness();
    t.h.turn = true;
    const { messageUuid } = await t.queue.steer('look at b too', { priority: 'next' });
    expect(t.writes.at(-1)).toMatchObject({ uuid: messageUuid, priority: 'next' });
    expect(t.queue.state.steers).toEqual([{ messageUuid, content: 'look at b too', createdAt: expect.any(String) }]);
    expect(t.changes.at(-1)?.steers?.map((s) => s.messageUuid)).toEqual([messageUuid]);
    t.queue.onLifecycle(lifecycle(messageUuid, 'queued'));
    expect(t.queue.state.steers).toHaveLength(1); // queued is still waiting
    t.queue.onLifecycle(lifecycle(messageUuid, 'started'));
    await flush();
    expect(t.queue.state.steers).toBeUndefined();
    const now = await t.queue.steer('stop', { priority: 'now' });
    expect(t.queue.state.steers).toBeUndefined(); // a now steer preempts at once: nothing to hold
    expect(now.messageUuid).toBeTruthy();
  });

  // E1 M2 fix wave: an async ask's `maws_ask_answered` row rides its steer's write, journaled only with a successful one
  it('a steer hands its preface rows to the write, and a plain steer hands none', async () => {
    const t = await harness();
    const preface = [{ event: 'maws_ask_answered', askId: 'toolu_1' }];
    await t.queue.steer('the answers', { priority: 'next', preface });
    await t.queue.steer('plain', { priority: 'next' });
    expect(t.prefaces.slice(-2)).toEqual([preface, undefined]);
  });

  it('hold withdraws the pending steer and appends it to the app queue, remembering its uuid; the turn end releases it', async () => {
    const t = await harness();
    t.h.turn = true;
    await t.queue.send('held first');
    const { messageUuid } = await t.queue.steer('then this', { priority: 'next' });
    const entry = await t.queue.hold(messageUuid);
    expect(t.cancels).toEqual([messageUuid]);
    expect(entry).toMatchObject({ state: 'queued', content: 'then this', messageUuid: null });
    expect(t.queue.state.entries.map((e) => e.content)).toEqual(['held first', 'then this']);
    expect(t.queue.state).toMatchObject({ withdrawn: [messageUuid] });
    expect(t.queue.state.steers).toBeUndefined();
    expect(queueRows(t.rows)).toContain('hold:undefined');
    expect((await t.store.loadQueue(ID)).withdrawn).toEqual([messageUuid]); // a restart still knows it was held, not lost
    t.queue.onLifecycle(lifecycle(messageUuid, 'cancelled')); // the engine's own report of the withdrawal changes nothing more
    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded({ origin: 'human' }));
    expect(t.writes.at(-1)).toMatchObject({ message: { content: 'held first' } });
  });

  it('hold is refused once the engine has taken the steer, and leaves nothing behind', async () => {
    const t = await harness();
    t.h.turn = true;
    const { messageUuid } = await t.queue.steer('late', { priority: 'next' });
    t.h.cancelled = false; // folded into the turn at that very moment: the engine had nothing to withdraw
    await expect(t.queue.hold(messageUuid)).rejects.toThrow('already reached the running turn');
    expect(t.queue.state.entries).toEqual([]);
    expect(t.queue.state.withdrawn).toBeUndefined();
    t.queue.onLifecycle(lifecycle(messageUuid, 'started'));
    await expect(t.queue.hold(messageUuid)).rejects.toThrow('already reached the running turn');
    expect(t.cancels).toEqual([messageUuid]); // the second refusal never asked the engine
  });

  it('a hold whose running turn ends during the withdrawal releases the held message at once: that turn end had nothing to release (W1 review)', async () => {
    const t = await harness();
    t.h.turn = true;
    const { messageUuid } = await t.queue.steer('then this', { priority: 'next' });
    let answer!: () => void;
    t.h.cancelAnswer = new Promise<void>((resolve) => (answer = resolve));
    const holding = t.queue.hold(messageUuid);
    await flush();
    expect(t.cancels).toEqual([messageUuid]);
    t.queue.onLifecycle(lifecycle(messageUuid, 'cancelled')); // withdrawn; the running turn then ends before the answer arrives
    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded({ origin: 'human' }));
    expect(t.writes).toHaveLength(1); // the steer only: nothing was queued yet
    answer();
    const entry = await holding;
    expect(t.writes.at(-1)).toEqual({ type: 'user', uuid: entry.messageUuid, message: { role: 'user', content: 'then this' }, parent_tool_use_id: null, origin: { kind: 'human' } });
    expect(t.queue.state.entries).toMatchObject([{ queueId: entry.queueId, state: 'submitting' }]);
    expect(queueRows(t.rows)).toEqual(['hold:undefined', 'release:hold']);
  });

  it('a next steer is pending from before its write, so a lifecycle the writer\'s settle drains before the write resolves ends it (steer and promote; W1 review)', async () => {
    for (const state of ['started', 'completed', 'cancelled', 'refused'] as const) {
      const t = await harness();
      t.h.turn = true;
      const { entry } = await t.queue.send('queued');
      const atWrite: (MessageUuid[] | undefined)[] = [];
      t.h.onWrite = (frame) => {
        atWrite.push(t.queue.state.steers?.map((s) => s.messageUuid));
        t.queue.onLifecycle(lifecycle(frame.uuid as MessageUuid, state));
      };
      const steered = await t.queue.steer('look at b too', { priority: 'next' });
      const promoted = await t.queue.promote(entry.queueId, { priority: 'next' });
      await flush();
      expect(atWrite).toEqual([[steered.messageUuid], [promoted.messageUuid]]);
      expect(t.queue.state.steers).toBeUndefined();
      expect(t.changes.at(-1)?.steers).toBeUndefined();
    }
  });

  it('a next steer whose write fails is taken back (steer and promote; W1 review)', async () => {
    const t = await harness({ holdWrites: true, failWrite: () => true });
    t.h.turn = true;
    const { entry } = await t.queue.send('queued');
    const steering = t.queue.steer('look at b too', { priority: 'next' });
    await flush();
    expect(t.queue.state.steers).toHaveLength(1); // registered while the write is in flight
    t.held.shift()!();
    await expect(steering).rejects.toThrow('EPIPE');
    expect(t.queue.state.steers).toBeUndefined();
    const promoting = t.queue.promote(entry.queueId, { priority: 'next' });
    await flush();
    expect(t.queue.state.steers).toHaveLength(1);
    t.held.shift()!();
    await expect(promoting).rejects.toThrow('EPIPE');
    expect(t.queue.state).toMatchObject({ entries: [{ queueId: entry.queueId, state: 'queued' }] });
    expect(t.queue.state.steers).toBeUndefined();
    expect(t.changes.at(-1)?.steers).toBeUndefined();
  });

  it('pending steers go with the process; a promoted entry steered next is pending too', async () => {
    const t = await harness();
    t.h.turn = true;
    const { entry } = await t.queue.send('queued');
    const { messageUuid } = await t.queue.promote(entry.queueId, { priority: 'next' });
    expect(t.queue.state.steers?.map((s) => [s.messageUuid, s.content])).toEqual([[messageUuid, 'queued']]);
    await t.queue.onProcessExited('quit');
    expect(t.queue.state.steers).toBeUndefined();
  });
});

// W1: the plain stop (⌘., the Stop button, a route switch) holds every waiting `next` steer before the interrupt, so
// nothing runs after it; the session pauses the queue first (conformance/queue.test.ts pins the order on the wire).
describe('holdAll, the plain stop’s hold (W1)', () => {
  it('withdraws every waiting steer in write order into the paused queue’s end; the interrupted turn’s end releases nothing', async () => {
    const t = await harness();
    t.h.turn = true;
    await t.queue.send('held first');
    const a = (await t.queue.steer('steer a', { priority: 'next' })).messageUuid;
    const b = (await t.queue.steer('steer b', { priority: 'next' })).messageUuid;
    await t.queue.pause('interrupt');
    const held = await t.queue.holdAll();
    expect(t.cancels).toEqual([a, b]);
    expect(held.map((e) => e.content)).toEqual(['steer a', 'steer b']);
    expect(t.queue.state).toMatchObject({ paused: true, pauseReason: 'interrupt', withdrawn: [a, b] });
    expect(t.queue.state.entries.map((e) => [e.content, e.state])).toEqual([['held first', 'queued'], ['steer a', 'queued'], ['steer b', 'queued']]);
    expect(t.queue.state.steers).toBeUndefined();
    expect((await t.store.loadQueue(ID)).entries.map((e) => e.content)).toEqual(['held first', 'steer a', 'steer b']);
    const written = t.writes.length;
    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded({ origin: 'human' }));
    expect(t.writes).toHaveLength(written); // paused: nothing runs until Resume or Send now
    await t.queue.setPaused(false);
    expect(t.writes.at(-1)).toMatchObject({ message: { content: 'held first' } });
  });

  it('a steer the engine starts between the list and its cancel stays the engine’s, never duplicated; a failed cancel leaves its steer too', async () => {
    const t = await harness();
    t.h.turn = true;
    const a = (await t.queue.steer('steer a', { priority: 'next' })).messageUuid;
    const b = (await t.queue.steer('steer b', { priority: 'next' })).messageUuid;
    const c = (await t.queue.steer('steer c', { priority: 'next' })).messageUuid;
    t.h.cancelFor = (uuid) => {
      if (uuid === a) {
        t.queue.onLifecycle(lifecycle(a, 'started')); // folded into the turn at that very moment
        return false;
      }
      if (uuid === c) throw new Error('control timeout');
      return true;
    };
    await t.queue.pause('interrupt');
    const held = await t.queue.holdAll();
    expect(t.cancels).toEqual([a, b, c]);
    expect(held.map((e) => e.content)).toEqual(['steer b']);
    expect(t.queue.state.entries.map((e) => e.content)).toEqual(['steer b']);
    expect(t.queue.state.withdrawn).toEqual([b]);
    expect(t.queue.state.steers?.map((s) => s.messageUuid)).toEqual([c]); // still the engine's
  });

  it('with nothing waiting it asks the engine nothing and saves nothing', async () => {
    const t = await harness();
    const saves = t.changes.length;
    expect(await t.queue.holdAll()).toEqual([]);
    expect(t.cancels).toEqual([]);
    expect(t.changes).toHaveLength(saves);
  });

  it('the withdrawals share one deadline: an unanswered cancel lets the stop go on at it, no further cancel starts, and the late answer is still held and saved (W1 review)', async () => {
    vi.useFakeTimers();
    const t = await harness({ holdAllDeadlineMs: 2_000 });
    t.h.turn = true;
    const a = (await t.queue.steer('steer a', { priority: 'next' })).messageUuid;
    const b = (await t.queue.steer('steer b', { priority: 'next' })).messageUuid;
    let answer!: () => void;
    t.h.cancelAnswer = new Promise<void>((resolve) => (answer = resolve));
    await t.queue.pause('interrupt');
    let held: QueueEntry[] | null = null;
    const holding = t.queue.holdAll().then((entries) => (held = entries));
    await vi.advanceTimersByTimeAsync(1_999);
    expect(held).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    await holding;
    expect(held).toEqual([]);
    expect(t.cancels).toEqual([a]); // b's cancel never started: b stays the engine's
    expect(t.queue.state.steers?.map((s) => s.messageUuid)).toEqual([a, b]);
    expect(t.queue.state.withdrawn).toEqual([a]); // a's withdrawal is still in flight
    expect((await t.store.loadQueue(ID)).withdrawn).toEqual([a]);
    const written = t.writes.length;
    t.queue.onLifecycle(lifecycle(a, 'cancelled')); // the engine withdraws it, then answers
    answer();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.queue.state.entries.map((e) => [e.content, e.state])).toEqual([['steer a', 'queued']]);
    expect(t.queue.state.steers?.map((s) => s.messageUuid)).toEqual([b]);
    expect(t.queue.state.withdrawn).toEqual([a]);
    expect((await t.store.loadQueue(ID)).entries.map((e) => e.content)).toEqual(['steer a']);
    expect(queueRows(t.rows)).toContain('hold:undefined');
    expect(t.writes).toHaveLength(written); // paused: nothing released
  });

  it('each withdrawn steer is saved as a held entry before the next cancel goes out (W1 review)', async () => {
    const t = await harness();
    t.h.turn = true;
    await t.queue.steer('steer a', { priority: 'next' });
    await t.queue.steer('steer b', { priority: 'next' });
    const onDisk: unknown[][] = [];
    t.h.cancelFor = async () => {
      onDisk.push((await t.store.loadQueue(ID)).entries.map((e) => e.content)); // what a crash during this cancel would leave
      return true;
    };
    await t.queue.pause('interrupt');
    await t.queue.holdAll();
    expect(onDisk).toEqual([[], ['steer a']]);
  });

  it('a second stop while the first withdraws a steer leaves it to the first: one cancel, one held entry, its marker kept (W1 review)', async () => {
    const t = await harness();
    t.h.turn = true;
    const a = (await t.queue.steer('steer a', { priority: 'next' })).messageUuid;
    let answer!: () => void;
    t.h.cancelAnswer = new Promise<void>((resolve) => (answer = resolve));
    let given = 0;
    t.h.cancelFor = () => given++ === 0; // the engine gives a message back once
    await t.queue.pause('interrupt');
    const first = t.queue.holdAll();
    await flush();
    expect(await t.queue.holdAll()).toEqual([]);
    answer();
    expect((await first).map((e) => e.content)).toEqual(['steer a']);
    expect(t.cancels).toEqual([a]);
    expect(t.queue.state.entries.map((e) => e.content)).toEqual(['steer a']);
    expect(t.queue.state.withdrawn).toEqual([a]);
    expect((await t.store.loadQueue(ID)).withdrawn).toEqual([a]);
  });

  it('a hold and a stop on the same steer: the stop leaves a held one to the hold, and a hold is refused while the stop withdraws it (W1 review)', async () => {
    for (const holdFirst of [true, false]) {
      const t = await harness();
      t.h.turn = true;
      const a = (await t.queue.steer('steer a', { priority: 'next' })).messageUuid;
      let answer!: () => void;
      t.h.cancelAnswer = new Promise<void>((resolve) => (answer = resolve));
      let given = 0;
      t.h.cancelFor = () => given++ === 0;
      if (holdFirst) {
        const holding = t.queue.hold(a);
        await flush();
        await t.queue.pause('interrupt');
        expect(await t.queue.holdAll()).toEqual([]);
        answer();
        expect((await holding).content).toBe('steer a');
      } else {
        await t.queue.pause('interrupt');
        const stopping = t.queue.holdAll();
        await flush();
        await expect(t.queue.hold(a)).rejects.toThrow('already being held');
        answer();
        expect((await stopping).map((e) => e.content)).toEqual(['steer a']);
      }
      expect(t.cancels).toEqual([a]);
      expect(t.queue.state.entries.map((e) => e.content)).toEqual(['steer a']);
      expect(t.queue.state.withdrawn).toEqual([a]);
      expect((await t.store.loadQueue(ID)).withdrawn).toEqual([a]);
    }
  });
});


describe('F2 paused queue admission', () => {
  it('turn completion and another Resume cannot release an ordinary head before Resume is durable', async () => {
    const t = await harness();
    t.h.turn = true;
    await t.queue.send('ordinary prompt');
    await t.queue.pause('interrupt');
    t.h.turn = false;
    let failResume!: () => void;
    const held = new Promise<void>((resolve) => { failResume = resolve; });
    vi.spyOn(t.store, 'saveQueue').mockImplementationOnce(async () => {
      await held;
      throw new Error('EIO');
    });
    const resuming = t.queue.setPaused(false).catch((error: unknown) => error);
    await t.queue.onTurnEnded(turnEnded());
    await t.queue.setPaused(false);
    expect(t.writes).toEqual([]);
    failResume();
    expect(await resuming).toMatchObject({ message: 'EIO' });
    expect(t.queue.isPaused).toBe(true);
    await t.queue.setPaused(false);
    expect(t.writes.map((w) => w.message.content)).toEqual(['ordinary prompt']);
  });

  it('l2-transcript-15: a new send after Stop goes immediately, even when the interrupted queue is empty', async () => {
    const t = await harness();
    await t.queue.pause('interrupt');
    const sent = await t.queue.send('after Stop');
    expect(sent.disposition).toBe('sent');
    expect(t.writes.map((w) => w.message.content)).toEqual(['after Stop']);
    expect(await t.store.loadQueue(ID)).toMatchObject({ paused: false, entries: [{ content: 'after Stop', state: 'submitting' }] }); // ticket 790: the empty pause ended with it
  });

  it('l2-transcript-15: new text bypasses the interrupted queue without resuming the pre-existing held items', async () => {
    const t = await harness();
    const running = await t.queue.send('running');
    t.queue.onLifecycle(lifecycle(running.entry.messageUuid, 'started'));
    const held = await t.queue.send('held before Stop');
    await t.queue.pause('interrupt');
    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded({ userMessageUuids: [running.entry.messageUuid!], terminalReason: 'aborted_streaming', isError: true }));
    expect(t.writes.map((w) => w.message.content)).toEqual(['running']);
    const fresh = await t.queue.send('fresh after Stop');
    expect(fresh.disposition).toBe('sent');
    expect(t.writes.map((w) => w.message.content)).toEqual(['running', 'fresh after Stop']);
    expect(t.storeAtWrite.at(-1)!.entries).toMatchObject([{ queueId: held.entry.queueId, state: 'queued' }, { queueId: fresh.entry.queueId, state: 'submitting' }]);
    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded({ userMessageUuids: [fresh.entry.messageUuid!] }));
    expect(t.queue.state).toMatchObject({ paused: true, pauseReason: 'interrupt', entries: [{ content: 'held before Stop', state: 'queued' }] });
    await t.queue.setPaused(false);
    expect(t.writes.map((w) => w.message.content)).toEqual(['running', 'fresh after Stop', 'held before Stop']);
  });

  it.each(['user', 'uncertain', 'store_failed'] as const)('l2-transcript-15: a %s pause still holds a new send', async (reason) => {
    const t = await harness();
    await t.queue.pause(reason);
    expect((await t.queue.send('held')).disposition).toBe('queued');
    expect(t.writes).toEqual([]);
  });
});

// Ticket 790: an interrupt pause holds what waited at the Stop. Once the Stop is over and it holds nothing, it ends, so
// a message queued later behind a turn goes at that turn's end rather than waiting for a Resume nobody needs.
describe('an interrupt pause that holds nothing ends (ticket 790)', () => {
  it('a Stop with nothing queued, then a message queued behind the next turn: the turn\'s end sends it', async () => {
    const t = await harness();
    t.h.turn = true;
    await t.queue.pause('interrupt'); // the Stop's pause, as a state left latched by a build before this fix
    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded({ terminalReason: 'aborted_streaming', isError: true }));
    t.h.turn = true; // the person's next turn runs
    expect((await t.queue.send('after the turn')).disposition).toBe('queued');
    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded());
    expect(t.writes.map((w) => w.message.content)).toEqual(['after the turn']);
    expect(t.queue.state).toMatchObject({ paused: false, pauseReason: null });
    expect(queueRows(t.rows)).toEqual(['pause:interrupt', 'resume:empty', 'release:turn_ended']);
  });

  it('stop() with nothing waiting ends its pause once its interrupt is answered and no turn runs, saved and announced; with a held steer it stays paused', async () => {
    const t = await harness();
    t.h.turn = true;
    await t.queue.stop({ hold: true }, async () => {
      t.h.turn = false; // the interrupted turn ended before the interrupt's answer
    });
    expect(t.queue.state).toMatchObject({ paused: false, pauseReason: null });
    expect(await t.store.loadQueue(ID)).toMatchObject({ paused: false, pauseReason: null });
    expect(t.changes.at(-1)).toMatchObject({ paused: false });
    expect(queueRows(t.rows)).toEqual(['pause:interrupt', 'resume:empty']);

    const held = await harness();
    held.h.turn = true;
    await held.queue.steer('steer a', { priority: 'next' });
    await held.queue.stop({ hold: true }, async () => {});
    expect(held.queue.state).toMatchObject({ paused: true, pauseReason: 'interrupt', entries: [{ content: 'steer a', state: 'queued' }] });
    held.h.turn = false;
    await held.queue.onTurnEnded(turnEnded());
    expect(held.writes.map((w) => w.message.content)).toEqual(['steer a']); // the steer's own write, nothing released
  });

  it('a message being prepared, or saved as submitting but not yet written, when a Stop arrives is still held', async () => {
    let finish!: () => void;
    const prepared = new Promise<void>((resolve) => (finish = resolve));
    const t = await harness({ prepare: async (content) => { await prepared; return { content, settle: () => {} }; } });
    const sending = t.queue.send('racing');
    await flush();
    await t.queue.stop({ hold: true }, async () => {});
    finish();
    expect((await sending).disposition).toBe('queued');
    expect(t.writes).toEqual([]);
    expect(t.queue.state).toMatchObject({ paused: true, pauseReason: 'interrupt', entries: [{ content: 'racing', state: 'queued' }] });

    const s = await harness();
    let land!: () => void;
    const landed = new Promise<void>((resolve) => (land = resolve));
    const save = s.store.saveQueue.bind(s.store);
    vi.spyOn(s.store, 'saveQueue').mockImplementationOnce(async (id, queue) => {
      await landed;
      await save(id, queue);
    });
    const submitting = s.queue.send('racing');
    await flush();
    const stopping = s.queue.stop({ hold: true }, async () => {});
    land();
    await stopping;
    expect((await submitting).disposition).toBe('queued');
    expect(s.writes).toEqual([]);
    expect(s.queue.state).toMatchObject({ paused: true, pauseReason: 'interrupt', entries: [{ content: 'racing', state: 'queued' }] });
  });

  it('a send while the Stop withdraws a steer does not end the pause under it; the steer stays held', async () => {
    const t = await harness();
    t.h.turn = true;
    await t.queue.steer('steer a', { priority: 'next' });
    let answer!: () => void;
    t.h.cancelAnswer = new Promise<void>((resolve) => (answer = resolve));
    const stopping = t.queue.stop({ hold: true }, async () => {});
    await flush();
    await t.queue.send('typed during the Stop');
    answer();
    await stopping;
    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded());
    expect(t.writes.map((w) => w.message.content)).toEqual(['steer a']);
    expect(t.queue.state).toMatchObject({ paused: true, pauseReason: 'interrupt' });
    expect(t.queue.state.entries.map((e) => e.content)).toEqual(['typed during the Stop', 'steer a']);
  });

  it('removing or sending now the last held row ends the pause; one row left keeps it', async () => {
    const t = await harness();
    t.h.turn = true;
    const a = (await t.queue.send('a')).entry;
    const b = (await t.queue.send('b')).entry;
    await t.queue.stop({ hold: true }, async () => {
      t.h.turn = false;
    });
    await t.queue.remove(a.queueId);
    expect(t.queue.isPaused).toBe(true);
    await t.queue.promote(b.queueId);
    expect(t.queue.state).toMatchObject({ paused: false, pauseReason: null, entries: [] });
    expect(await t.store.loadQueue(ID)).toMatchObject({ paused: false, pauseReason: null });

    const r = await harness();
    r.h.turn = true;
    const only = (await r.queue.send('only')).entry;
    await r.queue.stop({ hold: false }, async () => {
      r.h.turn = false;
    });
    await r.queue.remove(only.queueId);
    expect(r.queue.state).toMatchObject({ paused: false, pauseReason: null, entries: [] });
    expect(await r.store.loadQueue(ID)).toMatchObject({ paused: false, pauseReason: null });
  });

  // RW1's delayed controls (experimental turn-bound Stop): a Stop whose binding no longer stands, found at a check after
  // one of the Stop's own awaits, takes nothing further, writes no interrupt and leaves no pause on the turn now running
  it('a Stop refused by its binding after its pause holds and withdraws nothing, writes nothing, and ends its pause', async () => {
    const t = await harness();
    t.h.turn = true;
    await t.queue.steer('steer a', { priority: 'next' });
    let interrupted = false;
    let checks = 0;
    const stands = () => {
      checks += 1;
      throw new Error('the turn you stopped had already ended');
    };
    await expect(t.queue.stop({ hold: true, stands }, async () => void (interrupted = true))).rejects.toThrow('already ended');
    expect(checks).toBe(1); // after the pause, before the hold
    expect(interrupted).toBe(false);
    expect(t.queue.state).toMatchObject({ paused: false, pauseReason: null, entries: [] }); // the steer not taken back
    expect(t.queue.stopOwns()).toBe(false);
  });

  it('a Stop refused by its binding just before its write leaves no pause on the turn now running', async () => {
    const t = await harness();
    t.h.turn = true;
    let checks = 0;
    const stands = () => {
      if (++checks === 3) throw new Error('the turn you stopped had already ended'); // the last, before the write
    };
    await expect(t.queue.stop({ hold: true, stands }, async () => {})).rejects.toThrow('already ended');
    expect(t.queue.state).toMatchObject({ paused: false, pauseReason: null });
    expect(t.queue.stopOwns()).toBe(false);
  });

  it('a host sequence the pause holds keeps it; other pauses that hold nothing stay as they are', async () => {
    let staged = true;
    const t = await harness({ holdsSequence: () => staged });
    await t.queue.stop({ hold: true }, async () => {});
    expect(t.queue.isPaused).toBe(true);
    staged = false;
    await t.queue.send('after the sequence');
    expect(t.queue.isPaused).toBe(false);

    const user = await harness();
    await user.queue.pause('user');
    await user.queue.send('held');
    expect(user.queue.state).toMatchObject({ paused: true, pauseReason: 'user' });
  });

  // The branch review (second round): the phase waits for the interrupted main-lane turn alone. Work that holds the queue
  // like a turn without being one (a staged clear and implement, an unstarted prompt) may end with no turn end at all.
  it('a Stop answered while only a host sequence holds the queue does not wait for a turn end that never comes', async () => {
    let staged = true;
    const t = await harness({ holdsSequence: () => staged, mainTurnOpen: () => false });
    t.h.turn = true; // the sequence holds the queue like an open turn; no main-lane turn is open
    await t.queue.stop({ hold: true }, async () => {});
    expect(t.queue.isPaused).toBe(true); // the sequence is held
    staged = false; // its mode restore failed: it drops, with no turn end
    t.h.turn = false;
    await t.queue.send('fresh'); // sent at once
    t.h.turn = true;
    expect((await t.queue.send('follow-up')).disposition).toBe('queued');
    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded({ userMessageUuids: [t.writes[0]!.uuid as MessageUuid] }));
    expect(t.writes.map((w) => w.message.content)).toEqual(['fresh', 'follow-up']);
  });

  it('a host sequence that drops without releasing ends the empty pause it held, and releases nothing', async () => {
    let staged = true;
    const t = await harness({ holdsSequence: () => staged, mainTurnOpen: () => false });
    await t.queue.stop({ hold: true }, async () => {});
    expect(t.queue.isPaused).toBe(true);
    staged = false;
    await t.queue.onSequenceDropped();
    expect(t.queue.state).toMatchObject({ paused: false, pauseReason: null });
    expect(await t.store.loadQueue(ID)).toMatchObject({ paused: false, pauseReason: null });
    expect(t.writes).toEqual([]);
  });

  // The branch review: the Stop's phase lasts through the engine's interrupt and the interrupted turn's end, which the
  // interrupt's answer can precede, so a message sent in between is held as a message sent before the Stop was.
  it('a send while the interrupt is answered, or after its answer before the interrupted turn ends, is held', async () => {
    const t = await harness();
    t.h.turn = true;
    let answer!: () => void;
    const answered = new Promise<void>((resolve) => (answer = resolve));
    const stopping = t.queue.stop({ hold: true }, () => answered);
    await flush();
    expect((await t.queue.send('during the interrupt')).disposition).toBe('queued');
    answer();
    await stopping;
    expect((await t.queue.send('after its answer')).disposition).toBe('queued');
    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded({ terminalReason: 'aborted_streaming', isError: true }));
    expect(t.writes).toEqual([]);
    expect(t.queue.state).toMatchObject({ paused: true, pauseReason: 'interrupt', entries: [{ content: 'during the interrupt' }, { content: 'after its answer' }] });

    const empty = await harness();
    empty.h.turn = true;
    await empty.queue.stop({ hold: true }, async () => {});
    expect(empty.queue.isPaused).toBe(true); // the interrupted turn has not ended yet
    empty.h.turn = false;
    await empty.queue.onTurnEnded(turnEnded({ terminalReason: 'aborted_streaming', isError: true }));
    expect(empty.queue.state).toMatchObject({ paused: false, pauseReason: null });
    expect(await empty.store.loadQueue(ID)).toMatchObject({ paused: false, pauseReason: null });
  });

  it('a removal whose save has not committed still holds: a send meanwhile leaves the pause, and a failed removal restores its row held', async () => {
    const t = await harness();
    t.h.turn = true;
    const held = (await t.queue.send('held')).entry;
    await t.queue.pause('interrupt');
    let fail!: () => void;
    const failing = new Promise<void>((resolve) => (fail = resolve));
    vi.spyOn(t.store, 'saveQueue').mockImplementationOnce(async () => {
      await failing;
      throw new Error('EIO');
    });
    const removing = t.queue.remove(held.queueId).catch((error: unknown) => error);
    await flush();
    expect((await t.queue.send('sent meanwhile')).disposition).toBe('queued');
    fail();
    expect(await removing).toMatchObject({ message: 'EIO' });
    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded());
    expect(t.writes).toEqual([]);
    expect(t.queue.state).toMatchObject({ paused: true, pauseReason: 'interrupt', entries: [{ content: 'held' }, { content: 'sent meanwhile' }] });
  });

  it('the pause ends when what held it settles: the interrupt drops the only submission, or a late withdrawal gives its steer back', async () => {
    const t = await harness();
    const { entry } = await t.queue.send('one'); // written, not yet acknowledged
    await t.queue.stop({ hold: true }, async () => {
      t.h.turn = false; // the interrupt drops the unstarted prompt: no turn runs
    });
    expect(t.queue.isPaused).toBe(true); // a submission not yet acknowledged may still be held back
    t.queue.onLifecycle(lifecycle(entry.messageUuid!, 'cancelled'));
    await flush();
    await flush();
    expect(t.queue.state).toMatchObject({ entries: [], paused: false, pauseReason: null });
    expect(await t.store.loadQueue(ID)).toMatchObject({ entries: [], paused: false, pauseReason: null });

    const late = await harness({ holdAllDeadlineMs: 1 });
    late.h.turn = true;
    await late.queue.steer('steer a', { priority: 'next' });
    let answer!: () => void;
    late.h.cancelAnswer = new Promise<void>((resolve) => (answer = resolve));
    late.h.cancelled = false; // the engine had already taken it
    await late.queue.stop({ hold: true }, async () => {
      late.h.turn = false;
    });
    expect(late.queue.isPaused).toBe(true); // the withdrawal is still out
    answer();
    await flush();
    await flush();
    expect(late.queue.state).toMatchObject({ entries: [], paused: false, pauseReason: null });
  });

  it('a state file another build left with an interrupt pause and no rows loads unpaused, by recovery and by adoption', async () => {
    const store = new MemorySessionStateStore();
    await store.saveQueue(ID, { entries: [], paused: true, pauseReason: 'interrupt' });
    const recovered = await harness({ store });
    expect(recovered.queue.state).toMatchObject({ paused: false, pauseReason: null });
    expect(await store.loadQueue(ID)).toMatchObject({ paused: false, pauseReason: null });

    const adoptedStore = new MemorySessionStateStore();
    await adoptedStore.saveQueue(ID, { entries: [], paused: true, pauseReason: 'interrupt' });
    const adopted = await harness({ store: adoptedStore, recovered: false });
    await adopted.queue.adopt({ written: new Set(), unended: [], ended: new Set() });
    expect(adopted.queue.state).toMatchObject({ paused: false, pauseReason: null });

    const kept = new MemorySessionStateStore();
    await kept.saveQueue(ID, { entries: [{ queueId: 'q1', appSessionId: ID, content: 'held', createdAt: '2026-09-28T10:00:00.000Z', state: 'queued', messageUuid: null, submittedAt: null, uncertain: false, steer: false }], paused: true, pauseReason: 'interrupt' });
    expect((await harness({ store: kept })).queue.state).toMatchObject({ paused: true, pauseReason: 'interrupt' });
  });

  // The branch's third review: an adopted live process may still run the turn its old manager's Stop interrupted (the
  // fold restored it open), so its empty pause lasts until that turn ends, as the live Stop's phase would have.
  it('an adopted process whose restored turn is still open keeps the empty interrupt pause until that turn ends', async () => {
    const store = new MemorySessionStateStore();
    await store.saveQueue(ID, { entries: [], paused: true, pauseReason: 'interrupt' });
    const t = await harness({ store, recovered: false });
    t.h.turn = true; // the fold left the interrupted turn open, a plain interrupt written while it ran
    await t.queue.adopt({ written: new Set(), unended: [], ended: new Set(), interrupted: true });
    expect(t.queue.state).toMatchObject({ paused: true, pauseReason: 'interrupt' });
    expect((await t.queue.send('follow-up during the interrupted turn')).disposition).toBe('queued');
    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded({ terminalReason: 'aborted_streaming', isError: true }));
    expect(t.writes).toEqual([]); // held: it was sent while the Stop's phase lasted
    expect(t.queue.state).toMatchObject({ paused: true, pauseReason: 'interrupt' });
  });

  // The fix wave's review: a saved interrupt pause can outlive its turn (it holds a row), and a fresh instruction can then
  // start an unrelated turn. Adopted during that turn, the pause has no Stop's phase to restore: the journal shows no
  // interrupt written while the open turn ran, so removing the last held row ends it.
  it('an adopted interrupt pause whose open turn was not the one interrupted restores no Stop phase', async () => {
    const store = new MemorySessionStateStore();
    await store.saveQueue(ID, { entries: [{ queueId: 'q1', appSessionId: ID, content: 'held', createdAt: '2026-09-28T10:00:00.000Z', state: 'queued', messageUuid: null, submittedAt: null, uncertain: false, steer: false }], paused: true, pauseReason: 'interrupt' });
    const t = await harness({ store, recovered: false });
    t.h.turn = true; // an unrelated turn, started after the interrupted one ended
    await t.queue.adopt({ written: new Set(), unended: [], ended: new Set(), interrupted: false });
    expect(t.queue.state).toMatchObject({ paused: true, pauseReason: 'interrupt' });
    await t.queue.remove('q1');
    expect(t.queue.state).toMatchObject({ paused: false, pauseReason: null, entries: [] });
  });

  // The fix wave's review: the Stop's turn is the one its interrupt request reaches. A turn that ends while the Stop saves
  // its pause or withdraws steers, and a successor that starts before the interrupt goes out, make the successor the
  // interrupted turn: the phase waits for its end, and a follow-up sent meanwhile is held.
  it('a Stop takes its turn at the interrupt request: a successor started while it withdrew steers is the one it waits on', async () => {
    const t = await harness();
    t.h.turn = true;
    await t.queue.steer('steer a', { priority: 'next' });
    let answer!: () => void;
    t.h.cancelAnswer = new Promise<void>((resolve) => (answer = resolve));
    t.h.cancelled = false; // the engine had already taken it
    const stopping = t.queue.stop({ hold: true }, async () => {}); // answered while the successor runs
    await flush();
    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded()); // the turn ends while the Stop withdraws
    t.h.turn = true; // the steer's own turn starts before the interrupt is written
    answer();
    await stopping;
    expect(t.queue.state).toMatchObject({ paused: true, pauseReason: 'interrupt' });
    expect((await t.queue.send('follow-up')).disposition).toBe('queued');
    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded({ terminalReason: 'aborted_streaming', isError: true }));
    expect(t.writes.map((w) => w.message.content)).toEqual(['steer a']);
  });

  // The branch's third review: the Stop's phase follows the turn it interrupted. When the inbound drain carries that
  // turn's end and a successor's start (a steer the hold's deadline left with the engine) before the interrupt's answer
  // resumes the Stop, the successor is not the interrupted turn: a message queued behind it goes at its end.
  it('a Stop whose interrupted turn ended and a successor started before its answer was read does not wait on the successor', async () => {
    const t = await harness();
    t.h.turn = true;
    await t.queue.stop({ hold: true }, async () => {
      t.h.turn = false;
      await t.queue.onTurnEnded(turnEnded({ terminalReason: 'aborted_streaming', isError: true }));
      t.h.turn = true; // the successor's `started`, drained before the continuation
    });
    expect(t.queue.state).toMatchObject({ paused: false, pauseReason: null });
    expect((await t.queue.send('follow-up')).disposition).toBe('queued');
    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded());
    expect(t.writes.map((w) => w.message.content)).toEqual(['follow-up']);
  });
});

// P2-C start (2026-10-09; the P2-C document, Design §6's row table and M3): the host states each transition of a prompt
// through its queue as one `meta queue` row, at the transition, before the change is published; the normaliser reads
// each as a `queue.transition`. Rows are read here through a real Normalizer, as the session's record path reads them.
type Transition = { action: string; queueId: string | null; messageUuid: string | null; reason: string | null };
type Timeline = Awaited<ReturnType<typeof harness>>['timeline'];
const transitions = (rows: Record<string, unknown>[]): Transition[] => {
  const normalizer = new Normalizer({ appSessionId: ID, launchId: 'L1', sessionId: null });
  return rows
    .flatMap((frame, i) => normalizer.push({ seq: i + 1, direction: 'meta', at: base.at, frame }))
    .map((event) => SessionEventSchema.parse(event))
    .flatMap((event) => (event.kind === 'queue.transition' ? [{ action: event.action, queueId: event.queueId, messageUuid: event.messageUuid, reason: event.reason }] : []));
};
const tr = (action: string, queueId: string | null, messageUuid: unknown, reason: string | null = null) => ({ action, queueId, messageUuid, reason });
// the index of the first row of `action` naming `id` (as its uuid or its entry), and of the first published change `shows` matches
const rowAt = (timeline: Timeline, action: string, id: string) => timeline.findIndex((e) => 'row' in e && e.row.action === action && (e.row.messageUuid === id || e.row.queueId === id));
const changeAt = (timeline: Timeline, shows: (q: QueueState) => boolean, from = 0) => timeline.findIndex((e, i) => i >= from && 'change' in e && shows(e.change));
// the first published change without entry `queueId` once a change had shown it
const goneAt = (timeline: Timeline, queueId: string) => changeAt(timeline, (q) => !q.entries.some((e) => e.queueId === queueId), changeAt(timeline, (q) => q.entries.some((e) => e.queueId === queueId)));
const failingSaves = (store: MemorySessionStateStore) => {
  store.saveQueue = async () => {
    throw new Error('EIO: i/o error');
  };
};

describe('the prompt record: each transition one row and one queue.transition (P2-C)', () => {
  it('release: an idle send is submitted as one row naming its entry and uuid', async () => {
    const t = await harness();
    const { entry } = await t.queue.send('one');
    expect(transitions(t.rows)).toEqual([tr('release', entry.queueId, entry.messageUuid)]);
  });

  it('revert: a submission whose persist fails, or whose write fails, names the uuid that never reached the engine', async () => {
    const persisted = await harness();
    failingSaves(persisted.store);
    const { entry: notSaved } = await persisted.queue.send('not durable');
    expect(transitions(persisted.rows)).toEqual([tr('revert', notSaved.queueId, expect.any(String))]);
    expect(persisted.writes).toEqual([]);

    const written = await harness({ failWrite: () => true });
    const { entry: doomed } = await written.queue.send('doomed');
    const uuid = transitions(written.rows)[0]!.messageUuid;
    expect(transitions(written.rows)).toEqual([tr('release', doomed.queueId, uuid), tr('revert', doomed.queueId, uuid)]);
    expect(rowAt(written.timeline, 'revert', doomed.queueId)).toBeLessThan(changeAt(written.timeline, (q) => q.paused && q.entries.some((e) => e.queueId === doomed.queueId && e.state === 'queued')));
  });

  it('uncertain at an exit for a submission it cut; a late write failure states nothing more', async () => {
    const t = await harness({ holdWrites: true, failWrite: () => true });
    const sending = t.queue.send('in flight');
    await flush();
    const submitting = t.queue.state.entries[0]!;
    const before = t.rows.length;
    await t.queue.onProcessExited('crash');
    t.held.shift()!();
    await sending;
    expect(transitions(t.rows.slice(before))).toEqual([tr('uncertain', submitting.queueId, submitting.messageUuid)]);
  });

  it('abandon and retire at an exit: each pending steer first, then each released entry', async () => {
    const t = await harness();
    const { entry } = await t.queue.send('accepted');
    t.queue.onLifecycle(lifecycle(entry.messageUuid!, 'queued'));
    t.h.turn = true;
    const { messageUuid: steer } = await t.queue.steer('fold this in', { priority: 'next' });
    const before = t.rows.length;
    await t.queue.onProcessExited('crash');
    expect(transitions(t.rows.slice(before))).toEqual([tr('abandon', null, steer), tr('retire', entry.queueId, entry.messageUuid)]);
    expect(t.queue.state.steers).toBeUndefined();
  });

  it("abandon at a recovery holding a dead process's pending steers, before the uncertain row of its stored submission", async () => {
    const store = new MemorySessionStateStore();
    const STEER = '66666666-6666-4666-8666-666666666666' as MessageUuid;
    const SUBMITTED = '55555555-5555-4555-8555-555555555555' as MessageUuid;
    await store.saveQueue(ID, {
      entries: [{ queueId: 'q-sub', appSessionId: ID, content: 'lost?', createdAt: base.at, state: 'submitting', messageUuid: SUBMITTED, submittedAt: base.at, uncertain: false, steer: false }],
      paused: false, steers: [{ messageUuid: STEER, content: 'fold this in', createdAt: base.at }],
    });
    const t = await harness({ store, recovered: false });
    await t.queue.recover();
    expect(transitions(t.rows)).toEqual([tr('abandon', null, STEER), tr('uncertain', 'q-sub', SUBMITTED)]);
    expect(t.queue.state.steers).toBeUndefined();
    expect((await store.loadQueue(ID)).steers).toBeUndefined();
  });

  it('drop: a submission the engine cancels, discards or refuses before it started, with its reason, before the change without it', async () => {
    for (const state of ['cancelled', 'discarded', 'refused'] as const) {
      const t = await harness();
      const { entry } = await t.queue.send('one');
      t.queue.onLifecycle(lifecycle(entry.messageUuid!, 'queued'));
      t.queue.onLifecycle(lifecycle(entry.messageUuid!, state));
      await flush();
      expect(transitions(t.rows)).toEqual([tr('release', entry.queueId, entry.messageUuid), tr('drop', entry.queueId, entry.messageUuid, state)]);
      expect(rowAt(t.timeline, 'drop', entry.queueId)).toBeLessThan(goneAt(t.timeline, entry.queueId));
    }
  });

  it('withdraw then hold: the claim is stated before it is published, the held entry before it is', async () => {
    const t = await harness();
    t.h.turn = true;
    const { messageUuid } = await t.queue.steer('then this', { priority: 'next' });
    const entry = await t.queue.hold(messageUuid);
    expect(transitions(t.rows)).toEqual([tr('withdraw', null, messageUuid), tr('hold', entry.queueId, messageUuid)]);
    expect(rowAt(t.timeline, 'withdraw', messageUuid)).toBeLessThan(changeAt(t.timeline, (q) => q.withdrawn?.includes(messageUuid) === true));
    expect(rowAt(t.timeline, 'hold', entry.queueId)).toBeLessThan(changeAt(t.timeline, (q) => q.entries.some((e) => e.queueId === entry.queueId)));
  });

  it('withdraw then giveback: a cancel that fails, or that the engine answers it had nothing to withdraw, gives the claim back as a row', async () => {
    const failed = await harness();
    failed.h.turn = true;
    const { messageUuid: lost } = await failed.queue.steer('then this', { priority: 'next' });
    failed.h.cancelFor = () => Promise.reject(new Error('cancel_async_message unanswered'));
    await expect(failed.queue.hold(lost)).rejects.toThrow('unanswered');
    expect(transitions(failed.rows)).toEqual([tr('withdraw', null, lost), tr('giveback', null, lost)]);
    expect(rowAt(failed.timeline, 'giveback', lost)).toBeLessThan(changeAt(failed.timeline, (q) => q.withdrawn === undefined, rowAt(failed.timeline, 'withdraw', lost)));

    const refused = await harness();
    refused.h.turn = true;
    const { messageUuid: taken } = await refused.queue.steer('then this', { priority: 'next' });
    refused.h.cancelled = false;
    await expect(refused.queue.cancelSteer(taken)).resolves.toEqual({ outcome: 'already_started' });
    expect(transitions(refused.rows)).toEqual([tr('withdraw', null, taken), tr('giveback', null, taken)]);
  });

  it('promote: journaled before its write, so a start the write drains follows it; a failed write reverts it', async () => {
    const t = await harness();
    t.h.turn = true;
    const { entry } = await t.queue.send('queued');
    let atWrite: Transition[] = [];
    t.h.onWrite = (frame) => {
      atWrite = transitions(t.rows);
      t.queue.onLifecycle(lifecycle(frame.uuid as MessageUuid, 'started')); // the writer's settle drains the engine's start
    };
    const { messageUuid } = await t.queue.promote(entry.queueId, { priority: 'next' });
    expect(atWrite).toEqual([tr('promote', entry.queueId, messageUuid)]);
    expect(transitions(t.rows)).toEqual([tr('promote', entry.queueId, messageUuid)]);
    expect(rowAt(t.timeline, 'promote', entry.queueId)).toBeLessThan(goneAt(t.timeline, entry.queueId));

    const failing = await harness({ failWrite: () => true });
    failing.h.turn = true;
    const { entry: queued } = await failing.queue.send('queued');
    await expect(failing.queue.promote(queued.queueId)).rejects.toThrow('EPIPE');
    const uuid = transitions(failing.rows)[0]!.messageUuid;
    expect(transitions(failing.rows)).toEqual([tr('promote', queued.queueId, uuid), tr('revert', queued.queueId, uuid)]);
  });

  it('remove: one row once the removal is saved and before it is published; a removal that cannot be saved states nothing', async () => {
    const t = await harness();
    t.h.turn = true;
    const { entry } = await t.queue.send('changed my mind');
    await t.queue.remove(entry.queueId);
    expect(transitions(t.rows)).toEqual([tr('remove', entry.queueId, null)]);
    expect(rowAt(t.timeline, 'remove', entry.queueId)).toBeLessThan(goneAt(t.timeline, entry.queueId));

    const failing = await harness();
    failing.h.turn = true;
    const { entry: kept } = await failing.queue.send('kept');
    failingSaves(failing.store);
    await expect(failing.queue.remove(kept.queueId)).rejects.toThrow('EIO');
    expect(transitions(failing.rows)).toEqual([]);
    expect(failing.queue.state.entries.map((e) => e.queueId)).toEqual([kept.queueId]);
  });
});

// P2-C fix wave 1: every steer the engine was handed ends on record, also when the host dies with the process (the
// queue object replaced without its exit: the next launch's recovery reads what the dead one left unstated from its
// journal) and whatever the steer's priority.
describe('no steer outlives its process unrecorded (P2-C)', () => {
  // the dead launch's journal as the session would have written it: each write an `out` row, each meta row, each lifecycle an `in` row
  const journalOf = (entries: ({ out: UserInputFrame } | { meta: Record<string, unknown> } | { lifecycle: [MessageUuid, string] })[]) =>
    entries.map((e, i) => ({
      seq: i + 1, at: base.at,
      ...('out' in e ? { direction: 'out' as const, frame: e.out } : 'meta' in e ? { direction: 'meta' as const, frame: e.meta } : { direction: 'in' as const, frame: { type: 'command_lifecycle', command_uuid: e.lifecycle[0], state: e.lifecycle[1], uuid: `l-${i}`, session_id: 's' } }),
    }));
  const unsettledOf = (rows: ReturnType<typeof journalOf>) => async () => {
    const fold = new UnsettledFold();
    for (const row of rows) fold.push(row);
    return fold.unsettled();
  };

  for (const outcome of ['cancel', 'hold'] as const) {
    it(`a host that dies after the engine's cancelled is saved and before the ${outcome}'s outcome: the next recovery abandons the steer`, async () => {
      const store = new MemorySessionStateStore();
      const dead = await harness({ store });
      dead.h.turn = true;
      const { messageUuid } = await dead.queue.steer('the answer', { priority: 'next' });
      dead.h.cancelAnswer = new Promise<void>(() => {}); // never answered: the host dies first
      void (outcome === 'cancel' ? dead.queue.cancelSteer(messageUuid) : dead.queue.hold(messageUuid)).catch(() => {});
      await flush();
      dead.queue.onLifecycle(lifecycle(messageUuid, 'cancelled'));
      await flush();
      expect(await store.loadQueue(ID)).toMatchObject({ withdrawn: [messageUuid] }); // the window: withdrawn, no pending steer, no outcome
      expect((await store.loadQueue(ID)).steers).toBeUndefined();
      const rows = journalOf([{ out: dead.writes[0]! }, ...dead.rows.map((meta) => ({ meta })), { lifecycle: [messageUuid, 'cancelled'] }]);
      // the old object is dropped without its onProcessExited; a new launch recovers the same store
      const next = await harness({ store, recovered: false, unsettled: unsettledOf(rows) });
      await next.queue.recover();
      expect(transitions(next.rows)).toEqual([tr('abandon', null, messageUuid)]);
    });
  }

  it('a default-priority promotion flushed and removed, then the exit before any lifecycle: abandoned at the exit', async () => {
    const t = await harness();
    t.h.turn = true;
    const { entry } = await t.queue.send('the answer');
    const { messageUuid } = await t.queue.promote(entry.queueId);
    expect(t.queue.state.entries).toEqual([]);
    expect(t.queue.state.steers).toBeUndefined(); // the composer sees no pending steer for a `now` promotion, as before
    const before = t.rows.length;
    await t.queue.onProcessExited('crash');
    expect(transitions(t.rows.slice(before))).toEqual([tr('abandon', null, messageUuid)]);
  });

  it('…and when the host dies with it instead: the next recovery abandons it from the journal', async () => {
    const store = new MemorySessionStateStore();
    const dead = await harness({ store });
    dead.h.turn = true;
    const { entry } = await dead.queue.send('the answer');
    const { messageUuid } = await dead.queue.promote(entry.queueId);
    expect((await store.loadQueue(ID)).entries).toEqual([]); // the removal is saved: the state file names it nowhere
    const rows = journalOf([...dead.rows.map((meta) => ({ meta })), { out: dead.writes[0]! }]);
    const next = await harness({ store, recovered: false, unsettled: unsettledOf(rows) });
    await next.queue.recover();
    expect(transitions(next.rows)).toEqual([tr('abandon', null, messageUuid)]);
  });

  it('a process that exits while recovery reads the journals leaves the stored queue for the next launch to recover', async () => {
    const store = new MemorySessionStateStore();
    const dead = await harness({ store });
    dead.h.turn = true;
    const { messageUuid: steer } = await dead.queue.steer('pending', { priority: 'next' });
    dead.h.turn = false;
    await dead.queue.send('in flight'); // written, never acknowledged: the host dies here
    const stored = await store.loadQueue(ID);
    expect(stored.entries.map((e) => e.state)).toEqual(['submitting']);
    expect(stored.steers?.map((s) => s.messageUuid)).toEqual([steer]);

    let answer!: (uuids: MessageUuid[]) => void;
    const exiting = await harness({ store, recovered: false, unsettled: () => new Promise((resolve) => { answer = resolve; }) });
    const recovering = exiting.queue.recover();
    await flush();
    await exiting.queue.onProcessExited('crash'); // the exit lands during the journal read
    answer([]);
    await recovering;
    expect(exiting.queue.recovered).toBe(false);
    expect(transitions(exiting.rows)).toEqual([]);
    expect(exiting.rows).not.toContainEqual(RECOVERED);
    expect(await store.loadQueue(ID)).toEqual(stored);

    const next = await harness({ store, recovered: false });
    await next.queue.recover();
    expect(transitions(next.rows).map((t) => t.action)).toEqual(['abandon', 'uncertain']);
  });

  it('a steer the engine started, or dropped while nothing withdrew it, is not abandoned; nor is one never written', async () => {
    const t = await harness({ failWrite: (frame) => frame.message.content === 'never' });
    t.h.turn = true;
    const started = await t.queue.steer('started', { priority: 'now' });
    const dropped = await t.queue.steer('dropped', { priority: 'next' });
    await expect(t.queue.steer('never', { priority: 'now' })).rejects.toThrow('EPIPE');
    const left = await t.queue.steer('left', { priority: 'now' });
    t.queue.onLifecycle(lifecycle(started.messageUuid, 'started'));
    t.queue.onLifecycle(lifecycle(dropped.messageUuid, 'discarded'));
    const before = t.rows.length;
    await t.queue.onProcessExited('crash');
    expect(transitions(t.rows.slice(before))).toEqual([tr('abandon', null, left.messageUuid)]);
  });
});

// P2-C (the P2-C document, Design §6 "Cancel" and Interfaces `session.steer.cancel`): a pending steer withdrawn and
// dropped, never re-queued, so a cancelled answer is never sent by its own cancellation.
describe('cancelSteer (P2-C)', () => {
  const steps = (rows: Record<string, unknown>[]) => transitions(rows).map((t) => [t.action, t.messageUuid]);

  it('withdraws the pending steer and drops it: no held entry, no release, its uuid kept withdrawn, the cancel row before the published change', async () => {
    const t = await harness();
    t.h.turn = true;
    const { messageUuid } = await t.queue.steer('the answer', { priority: 'next' });
    await expect(t.queue.cancelSteer(messageUuid)).resolves.toEqual({ outcome: 'cancelled' });
    expect(t.cancels).toEqual([messageUuid]);
    expect(steps(t.rows)).toEqual([['withdraw', messageUuid], ['cancel', messageUuid]]);
    expect(t.queue.state).toMatchObject({ entries: [], withdrawn: [messageUuid] });
    expect(t.queue.state.steers).toBeUndefined();
    expect(await t.store.loadQueue(ID)).toMatchObject({ entries: [], withdrawn: [messageUuid] });
    const cancelRow = rowAt(t.timeline, 'cancel', messageUuid);
    expect(t.timeline.slice(cancelRow + 1).some((e) => 'change' in e)).toBe(true); // published after its row
    expect(t.writes).toHaveLength(1); // the steer's own write only
  });

  it('with the turn ending mid-cancel: drops the steer, releases nothing and writes nothing (where hold would send it)', async () => {
    const t = await harness();
    t.h.turn = true;
    const { messageUuid } = await t.queue.steer('the answer', { priority: 'next' });
    let answer!: () => void;
    t.h.cancelAnswer = new Promise<void>((resolve) => (answer = resolve));
    const cancelling = t.queue.cancelSteer(messageUuid);
    await flush();
    t.queue.onLifecycle(lifecycle(messageUuid, 'cancelled')); // the engine's withdrawal, then the running turn ends
    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded({ origin: 'human' }));
    answer();
    await expect(cancelling).resolves.toEqual({ outcome: 'cancelled' });
    await flush();
    expect(t.writes).toHaveLength(1);
    expect(t.queue.state.entries).toEqual([]);
    expect(queueRows(t.rows)).toEqual([]);
  });

  it("an entry the unstarted steer held back at the turn's end goes once the steer is cancelled, under the usual gates", async () => {
    const t = await harness();
    t.h.turn = true;
    const { entry: waiting } = await t.queue.send('queued behind');
    const { messageUuid } = await t.queue.steer('the answer', { priority: 'next' });
    let answer!: () => void;
    t.h.cancelAnswer = new Promise<void>((resolve) => (answer = resolve));
    const cancelling = t.queue.cancelSteer(messageUuid);
    await flush();
    await t.queue.onTurnEnded(turnEnded({ origin: 'human' })); // the turn ends while the steer is still unstarted (busy): nothing goes
    expect(t.writes).toHaveLength(1);
    t.queue.onLifecycle(lifecycle(messageUuid, 'cancelled'));
    t.h.turn = false; // withdrawn: nothing waits to start any more
    answer();
    await cancelling;
    expect(t.writes.map((w) => w.message.content)).toEqual(['the answer', 'queued behind']);
    expect(t.queue.state.entries).toMatchObject([{ queueId: waiting.queueId, state: 'submitting' }]);
    expect(queueRows(t.rows)).toEqual(['release:hold']);
  });

  it('answers already_started for a uuid that is not a pending steer, without asking the engine, and after the engine took it', async () => {
    const t = await harness();
    t.h.turn = true;
    await expect(t.queue.cancelSteer('77777777-7777-4777-8777-777777777777' as MessageUuid)).resolves.toEqual({ outcome: 'already_started' });
    const { messageUuid } = await t.queue.steer('the answer', { priority: 'next' });
    t.queue.onLifecycle(lifecycle(messageUuid, 'started'));
    await expect(t.queue.cancelSteer(messageUuid)).resolves.toEqual({ outcome: 'already_started' });
    expect(t.cancels).toEqual([]);
    expect(t.rows.filter((r) => r.event === 'queue')).toEqual([RECOVERED]); // the recovery's own row only
  });

  it('is refused while a hold withdraws the steer', async () => {
    const t = await harness();
    t.h.turn = true;
    const { messageUuid } = await t.queue.steer('the answer', { priority: 'next' });
    let answer!: () => void;
    t.h.cancelAnswer = new Promise<void>((resolve) => (answer = resolve));
    const holding = t.queue.hold(messageUuid);
    await flush();
    await expect(t.queue.cancelSteer(messageUuid)).rejects.toThrow('already being withdrawn');
    answer();
    await holding;
    expect(t.cancels).toEqual([messageUuid]);
  });

  it('a failed cancel gives the claim back and rejects; the steer stays pending and can be cancelled again', async () => {
    const t = await harness();
    t.h.turn = true;
    const { messageUuid } = await t.queue.steer('the answer', { priority: 'next' });
    t.h.cancelFor = () => Promise.reject(new Error('cancel_async_message unanswered'));
    await expect(t.queue.cancelSteer(messageUuid)).rejects.toThrow('unanswered');
    expect(t.queue.state.steers?.map((s) => s.messageUuid)).toEqual([messageUuid]);
    expect(t.queue.state.withdrawn).toBeUndefined();
    t.h.cancelFor = null;
    await expect(t.queue.cancelSteer(messageUuid)).resolves.toEqual({ outcome: 'cancelled' });
    expect(steps(t.rows)).toEqual([['withdraw', messageUuid], ['giveback', messageUuid], ['withdraw', messageUuid], ['cancel', messageUuid]]);
  });

  it('an exit while the cancel is unanswered abandons the steer; the cancel failing after it gives nothing back', async () => {
    const t = await harness();
    t.h.turn = true;
    const { messageUuid } = await t.queue.steer('the answer', { priority: 'next' });
    let fail!: (error: Error) => void;
    t.h.cancelFor = () => new Promise<boolean>((_, reject) => (fail = reject));
    const cancelling = t.queue.cancelSteer(messageUuid);
    await flush();
    t.queue.onLifecycle(lifecycle(messageUuid, 'cancelled')); // the engine withdrew it; the process dies before answering
    await t.queue.onProcessExited('crash');
    fail(new Error('no engine process'));
    await expect(cancelling).rejects.toThrow('no engine process');
    expect(steps(t.rows)).toEqual([['withdraw', messageUuid], ['abandon', messageUuid]]);
  });
});
// P2-C end

// P4-A3 (lever 2): a submission's frame is prepared first (the linked reads), the entry keeping the human's content. The
// preparation runs while the entry is still queued and the queue busy, so a stop or pause meanwhile keeps the entry
// queued and writes nothing; its effects are kept only when its content reached the pipe; a steer is written as it is,
// never prepared, so its write stays ordered with a stop's hold.
describe('a prepared submission', () => {
  const READ = { type: 'text', text: '<the linked read>' };
  const gate = () => {
    let open!: () => void;
    const opened = new Promise<void>((r) => (open = r));
    return { opened, open };
  };
  // A preparation that appends the read, waiting on `gates[content]` when there is one; each settle is recorded.
  const preparer = (gates: Record<string, Promise<void>> = {}) => {
    const settled: [string, boolean][] = [];
    const prepare = async (content: SendContent): Promise<Prepared> => {
      await gates[content as string];
      return { content: [{ type: 'text', text: content as string }, READ], settle: (written) => settled.push([content as string, written]) };
    };
    return { prepare, settled };
  };

  it('writes the prepared content, keeps the human’s in the entry and keeps the preparation', async () => {
    const p = preparer();
    const { queue, writes } = await harness({ prepare: p.prepare });
    const { entry, disposition } = await queue.send('fix it');
    expect(disposition).toBe('sent');
    expect(writes.map((w) => w.message.content)).toEqual([[{ type: 'text', text: 'fix it' }, READ]]);
    expect(entry.content).toBe('fix it');
    expect(queue.state.entries.map((e) => e.content)).toEqual(['fix it']);
    expect(p.settled).toEqual([['fix it', true]]);
  });

  it('holds the entry, unwritten, when the queue is paused while it is prepared, undoes the preparation and sends it on resume', async () => {
    const g = gate();
    const p = preparer({ 'fix it': g.opened });
    const { queue, writes } = await harness({ prepare: p.prepare });
    const sending = queue.send('fix it');
    await flush();
    await queue.pause('interrupt');
    g.open();
    expect((await sending).disposition).toBe('queued');
    expect(writes).toEqual([]);
    expect(queue.state.entries.map((e) => [e.content, e.state])).toEqual([['fix it', 'queued']]);
    expect(p.settled).toEqual([['fix it', false]]);
    await queue.setPaused(false);
    await queue.settled();
    expect(writes.map((w) => w.message.content)).toEqual([[{ type: 'text', text: 'fix it' }, READ]]);
    expect(p.settled).toEqual([['fix it', false], ['fix it', true]]);
  });

  it('l2-transcript-15: prepares a fresh post-stop send, but a second Stop during preparation holds it', async () => {
    const g = gate();
    const p = preparer({ fresh: g.opened });
    const { queue, writes } = await harness({ prepare: p.prepare });
    await queue.pause('interrupt');
    const sending = queue.send('fresh');
    await flush();
    expect(queue.busy).toBe(true);
    await queue.pause('interrupt');
    g.open();
    expect((await sending).disposition).toBe('queued');
    expect(writes).toEqual([]);
    expect(p.settled).toEqual([['fresh', false]]);
    await queue.setPaused(false);
    expect(writes.map((w) => w.message.content)).toEqual([[{ type: 'text', text: 'fresh' }, READ]]);
  });

  it('a second Stop holds the send being prepared though the first one’s pause still stands over a waiting message', async () => {
    const g = gate();
    const { queue, writes, h } = await harness({ prepare: preparer({ fresh: g.opened }).prepare });
    h.turn = true;
    await queue.send('held'); // it keeps the first Stop's pause standing, so the second finds the queue paused
    await queue.pause('interrupt');
    h.turn = false;
    const sending = queue.send('fresh');
    await flush();
    await queue.pause('interrupt');
    g.open();
    expect((await sending).disposition).toBe('queued');
    expect(writes).toEqual([]);
  });

  it('l2-transcript-15: a prepared fresh send bypasses only the interrupt pause and leaves it paused', async () => {
    const p = preparer();
    const { queue, writes, h } = await harness({ prepare: p.prepare });
    h.turn = true;
    await queue.send('held'); // ticket 790: a pause that holds nothing ends at the send; this one holds a row
    await queue.pause('interrupt');
    h.turn = false;
    expect((await queue.send('fresh')).disposition).toBe('sent');
    expect(writes.map((w) => w.message.content)).toEqual([[{ type: 'text', text: 'fresh' }, READ]]);
    expect(p.settled).toEqual([['fresh', true]]);
    expect(queue.state).toMatchObject({ paused: true, entries: [{ content: 'held', state: 'queued' }, { content: 'fresh', state: 'submitting' }] });
  });

  it('is busy while it prepares: a send meanwhile waits behind it, in order', async () => {
    const g = gate();
    const p = preparer({ first: g.opened });
    const { queue, writes, h } = await harness({ prepare: p.prepare });
    const first = queue.send('first');
    await flush();
    expect(queue.busy).toBe(true);
    expect((await queue.send('second')).disposition).toBe('queued');
    g.open();
    await first;
    expect(writes.map((w) => (w.message.content as unknown as { text: string }[])[0]!.text)).toEqual(['first']);
    h.turn = false;
    await queue.onTurnEnded(turnEnded({ userMessageUuids: [writes[0]!.uuid as MessageUuid] }));
    await queue.settled();
    expect(writes.map((w) => (w.message.content as unknown as { text: string }[])[0]!.text)).toEqual(['first', 'second']);
  });

  it('lets the next head go when the one being prepared is removed meanwhile', async () => {
    const g = gate();
    const p = preparer({ first: g.opened });
    const { queue, writes } = await harness({ prepare: p.prepare });
    const first = queue.send('first');
    await flush();
    await queue.send('second');
    await queue.remove(queue.state.entries[0]!.queueId);
    g.open();
    await first;
    await queue.settled();
    expect(writes.map((w) => (w.message.content as unknown as { text: string }[])[0]!.text)).toEqual(['second']);
    expect(p.settled).toEqual([['second', true], ['first', false]]);
  });

  it('sends an entry edited meanwhile with its new content, unprepared, and undoes the preparation', async () => {
    const g = gate();
    const p = preparer({ first: g.opened });
    const { queue, writes } = await harness({ prepare: p.prepare });
    const first = queue.send('first');
    await flush();
    await queue.edit(queue.state.entries[0]!.queueId, 'edited');
    g.open();
    await first;
    expect(writes.map((w) => w.message.content)).toEqual(['edited']);
    expect(p.settled).toEqual([['first', false]]);
  });

  it('settles by the content it chose: an edit whose save fails while the edited content goes still undoes the preparation', async () => {
    const g = gate();
    const p = preparer({ first: g.opened });
    let failing: { held: Promise<void> } | null = null;
    const store = new (class extends MemorySessionStateStore {
      override async saveQueue(id: AppSessionId, queue: QueueState): Promise<void> {
        const f = failing;
        if (f) {
          failing = null;
          await f.held;
          throw new Error('disk full');
        }
        return super.saveQueue(id, queue);
      }
    })();
    const { queue, writes, held } = await harness({ store, prepare: p.prepare, holdWrites: true });
    const first = queue.send('first');
    await flush();
    const hold = gate();
    failing = { held: hold.opened };
    const editing = queue.edit(queue.state.entries[0]!.queueId, 'edited').catch((e: unknown) => e);
    await flush();
    g.open(); // the preparation ends while the edit's save is still out: the edited content is chosen
    for (let i = 0; i < 20 && held.length === 0; i++) await flush();
    hold.open(); // the edit's save fails during the write: the entry reads 'first' again
    expect(await editing).toBeInstanceOf(Error);
    held.splice(0).forEach((release) => release());
    await first;
    expect(writes.map((w) => w.message.content)).toEqual(['edited']);
    expect(p.settled).toEqual([['first', false]]); // the read never went, whatever the entry reads now
  });

  it('saves nothing when the process exits while it prepares: what the exit saved stays', async () => {
    const g = gate();
    const p = preparer({ first: g.opened });
    const { queue, writes, store, h } = await harness({ prepare: p.prepare });
    const first = queue.send('first');
    await flush();
    h.ready = false;
    await queue.onProcessExited('crash');
    await queue.settled();
    const saved = await store.loadQueue(ID);
    await store.saveQueue(ID, { entries: [], paused: false, pauseReason: null }); // a relaunch's own queue since
    g.open();
    expect((await first).disposition).toBe('queued');
    await queue.settled();
    expect(writes).toEqual([]);
    expect((await store.loadQueue(ID)).entries).toEqual([]); // the late preparation wrote no stale snapshot over it
    expect(saved.entries.map((e) => e.content)).toEqual(['first']);
    expect(p.settled).toEqual([['first', false]]);
  });

  it('never prepares a steer', async () => {
    const p = preparer();
    const { queue, writes } = await harness({ prepare: p.prepare });
    await queue.steer('now this', { priority: 'next' });
    expect(p.settled).toEqual([]);
    expect(writes.map((w) => w.message.content)).toEqual(['now this']);
  });
});

// UX wave U4a (docs/doperpowers/plans/2026-11-12-ux-wave-U4a-composer.md, M1; Interfaces A): Send now on a message that
// waits at the next step is the engine's own request for it. The queue writes it only for one of its own pending steers,
// pauses nothing, holds nothing and removes nothing: the engine's `started` for the message retires it, as today.
describe('sendNow (UX wave U4a)', () => {
  const pending = async () => {
    const t = await harness();
    t.h.turn = true;
    const { messageUuid } = await t.queue.steer('the answer', { priority: 'next' });
    return { ...t, messageUuid };
  };

  it('a pending steer: the engine is asked, and its word answers; an answer with no `send_now` reads stopped, any other word delivering', async () => {
    const t = await pending();
    for (const [word, outcome] of [['delivering', 'delivering'], ['stopped', 'stopped'], ['nothing_waiting', 'nothing_waiting'], [undefined, 'stopped'], ['delivered_later', 'delivering']] as const) {
      t.h.sendNowAnswer = word;
      await expect(t.queue.sendNow(t.messageUuid)).resolves.toEqual({ outcome });
    }
    expect(t.sendNows).toEqual(Array(5).fill(t.messageUuid));
  });

  it('not a pending steer (never one, or the engine started it): nothing_waiting, and nothing is asked', async () => {
    const t = await pending();
    await expect(t.queue.sendNow('77777777-7777-4777-8777-777777777777' as MessageUuid)).resolves.toEqual({ outcome: 'nothing_waiting' });
    t.queue.onLifecycle(lifecycle(t.messageUuid, 'started'));
    await expect(t.queue.sendNow(t.messageUuid)).resolves.toEqual({ outcome: 'nothing_waiting' });
    const queued = await t.queue.send('after the turn'); // an entry that waits after the turn is no pending steer either
    expect(queued.disposition).toBe('queued');
    expect(t.sendNows).toEqual([]);
  });

  it('is refused while a hold or a cancel withdraws the message, and while the process is not ready; nothing is asked', async () => {
    const t = await pending();
    let answer!: () => void;
    t.h.cancelAnswer = new Promise<void>((resolve) => (answer = resolve));
    const holding = t.queue.hold(t.messageUuid);
    await flush();
    await expect(t.queue.sendNow(t.messageUuid)).rejects.toThrow('This message is already being withdrawn');
    answer();
    await holding;
    const u = await pending();
    u.h.cancelAnswer = new Promise<void>((resolve) => (answer = resolve));
    const cancelling = u.queue.cancelSteer(u.messageUuid);
    await flush();
    await expect(u.queue.sendNow(u.messageUuid)).rejects.toThrow('This message is already being withdrawn');
    answer();
    await cancelling;
    const v = await pending();
    v.h.ready = false;
    await expect(v.queue.sendNow(v.messageUuid)).rejects.toThrow('the session is not ready');
    expect([...t.sendNows, ...u.sendNows, ...v.sendNows]).toEqual([]);
  });

  it('pauses nothing, holds nothing and removes nothing: the steer stays pending until the engine starts it; a second send-now is asked again', async () => {
    const t = await pending();
    await t.queue.send('after the turn');
    const before = t.queue.state;
    const rowsBefore = t.rows.length;
    await expect(t.queue.sendNow(t.messageUuid)).resolves.toEqual({ outcome: 'delivering' });
    await expect(t.queue.sendNow(t.messageUuid)).resolves.toEqual({ outcome: 'delivering' });
    expect(t.sendNows).toEqual([t.messageUuid, t.messageUuid]);
    expect(t.queue.state).toEqual(before);
    expect(t.queue.isPaused).toBe(false);
    expect(t.rows.slice(rowsBefore)).toEqual([]); // no row: the journal's `out` row of the request is the record (decision 2)
    t.queue.onLifecycle(lifecycle(t.messageUuid, 'started'));
    expect(t.queue.state.steers).toBeUndefined();
  });

  it('a send-now that fails (a timeout) rejects and leaves everything as it was', async () => {
    const t = await pending();
    const before = t.queue.state;
    t.h.sendNowFor = () => Promise.reject(new Error('interrupt unanswered after 8 s'));
    await expect(t.queue.sendNow(t.messageUuid)).rejects.toThrow('unanswered');
    expect(t.queue.state).toEqual(before);
    t.h.sendNowFor = null;
    await expect(t.queue.sendNow(t.messageUuid)).resolves.toEqual({ outcome: 'delivering' });
  });
});

// The question sheet's C5, M4 (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md, §V): the host's own
// steer (the ring), the Stop's withdrawal of it, its settling, and a person's text, under the regression table's rows.
// The question sheet's C5, the branch review's finding 1: the one question the ringer asks of the queue holds from the
// host's acceptance of a person's message until that message is the engine's turn and the turn has ended
describe('ringWaits, the ringer’s one question of the queue (question sheet C5, the branch review)', () => {
  it('reads true before recovery, for a queued entry, and false only for an empty, idle, recovered queue', async () => {
    const before = await harness({ recovered: false });
    expect(before.queue.ringWaits()).toBe(true);
    await before.queue.recover();
    expect(before.queue.ringWaits()).toBe(false);
    before.h.turn = true;
    await before.queue.send('behind the turn');
    before.h.turn = false;
    expect(before.queue.busy).toBe(false);
    expect(before.queue.ringWaits()).toBe(true); // a queued entry waits, the queue idle
  });

  it('holds while a turn’s end saves the queue before releasing the next entry: the ring never goes ahead of it', async () => {
    const store = new MemorySessionStateStore();
    const t = await harness({ store });
    t.h.turn = true;
    await t.queue.send('first'); // held behind the open turn
    await t.queue.send('second');
    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded()); // `first` written
    expect(t.writes.map((frame) => frame.message.content)).toEqual(['first']);
    let land!: () => void;
    const saved = new Promise<void>((resolve) => (land = resolve));
    const save = store.saveQueue.bind(store);
    store.saveQueue = async (id, state) => {
      await saved;
      await save(id, state);
    };
    t.h.turn = false; // `first`'s turn ends; its entry goes and the queue saves before releasing `second`
    const ending = t.queue.onTurnEnded(turnEnded({ userMessageUuids: [t.writes[0]!.uuid as MessageUuid] }));
    await new Promise((resolve) => setImmediate(resolve));
    expect(t.queue.busy).toBe(false); // the window the review found: the turn closed, `second` still queued
    expect(t.queue.ringWaits()).toBe(true);
    land();
    await ending;
    expect(t.writes.map((frame) => frame.message.content)).toEqual(['first', 'second']);
  });

  it('holds from a person’s steer’s registration until its flush, before the normaliser has it', async () => {
    const t = await harness({ holdWrites: true });
    const steering = t.queue.steer('a steer', { priority: 'next', person: true });
    expect(t.queue.busy).toBe(false); // the window the review found: registered, unflushed, no turn open
    expect(t.queue.ringWaits()).toBe(true);
    for (let i = 0; i < 10 && t.held.length === 0; i += 1) await new Promise((resolve) => setImmediate(resolve));
    expect(t.queue.ringWaits()).toBe(true);
    t.held.shift()!();
    await steering;
    t.h.turn = false;
    expect(t.queue.ringWaits()).toBe(false);
  });

  // The narrow confirmation, item 1: the engine's `cancelled` for a steer being held ends its unstarted count before the
  // cancel's reply (pass3/steer-next-cancelled), and the app entry comes only after that reply
  it('holds while a person’s steer is being withdrawn into the app queue, between the engine’s cancelled and the entry', async () => {
    const t = await harness();
    t.h.turn = true;
    const { messageUuid } = await t.queue.steer('then this', { priority: 'next', person: true });
    let answer!: () => void;
    t.h.cancelAnswer = new Promise<void>((resolve) => (answer = resolve));
    const holding = t.queue.hold(messageUuid);
    await flush();
    t.queue.onLifecycle(lifecycle(messageUuid, 'cancelled'));
    t.h.turn = false; // the running turn ended too; the steer is no longer among the unstarted prompts
    expect(t.queue.busy).toBe(false);
    expect(t.queue.state.entries).toEqual([]);
    expect(t.queue.ringWaits()).toBe(true);
    answer();
    await holding;
    expect(t.queue.ringWaits()).toBe(true); // the entry, released or queued, replaces the claim
  });

  // The narrow confirmation, item 2: a removal deletes the entry before its save, and puts it back if the save fails
  it('holds while the removal of the only queued message is being saved', async () => {
    const store = new MemorySessionStateStore();
    const t = await harness({ store });
    t.h.turn = true;
    const { entry } = await t.queue.send('only one');
    t.h.turn = false;
    let fail!: (error: Error) => void;
    const saving = new Promise<void>((_resolve, reject) => (fail = reject));
    store.saveQueue = async () => saving;
    const removing = t.queue.remove(entry.queueId);
    await flush();
    expect(t.queue.state.entries).toEqual([]);
    expect(t.queue.ringWaits()).toBe(true); // the outcome is unknown: the entry may come back
    fail(new Error('disk full'));
    await expect(removing).rejects.toThrow('disk full');
    expect(t.queue.state.entries.map((e) => e.content)).toEqual(['only one']);
    expect(t.queue.ringWaits()).toBe(true);
  });
});

describe('the host’s own steer, the sheet’s ring (question sheet C5)', () => {
  const RING = 'The human answered questions on your sheet.\u2060';
  type Harness = Awaited<ReturnType<typeof harness>>;
  const ring = async (t: Harness) => (await t.queue.steer(RING, { priority: 'next', host: true, preface: (uuid) => [{ event: 'sheet_ring', messageUuid: uuid }] })).messageUuid;

  it('tells its uuid before the write, journals its preface made from that uuid, and is in no published state', async () => {
    const seen: { uuid: MessageUuid; written: number }[] = [];
    const t: Harness = await harness({ sheet: { registered: (uuid) => void seen.push({ uuid, written: t.writes.length }) } });
    const uuid = await ring(t);
    expect(seen).toEqual([{ uuid, written: 0 }]);
    expect(t.writes).toEqual([{ type: 'user', uuid, message: { role: 'user', content: RING }, parent_tool_use_id: null, origin: { kind: 'human' }, priority: 'next' }]);
    expect(t.prefaces.at(-1)).toEqual([{ event: 'sheet_ring', messageUuid: uuid }]);
    expect(t.queue.state.steers).toBeUndefined();
    expect(t.changes.every((change) => change.steers === undefined)).toBe(true);
  });

  it('is never held, cancelled or sent now by the person’s commands', async () => {
    const t = await harness();
    const uuid = await ring(t);
    await expect(t.queue.hold(uuid)).rejects.toThrow('already reached the running turn');
    await expect(t.queue.cancelSteer(uuid)).resolves.toEqual({ outcome: 'already_started' });
    await expect(t.queue.sendNow(uuid)).resolves.toEqual({ outcome: 'nothing_waiting' });
    expect(t.cancels).toEqual([]);
  });

  it('is refused while a Stop is in progress', async () => {
    const t = await harness();
    let during: Promise<unknown> = Promise.resolve();
    await t.queue.stop({ hold: false }, async () => {
      during = ring(t).catch((error: unknown) => error);
    });
    expect(String(await during)).toContain('a Stop is in progress');
    expect(t.writes).toEqual([]);
  });

  it('A2: every Stop withdraws an unstarted ring, whatever its options: `cancel` journaled, never appended to the queue', async () => {
    for (const hold of [true, false]) {
      const t = await harness();
      const uuid = await ring(t);
      await t.queue.stop({ hold }, async () => {});
      expect(t.cancels, `hold ${hold}`).toEqual([uuid]);
      expect(t.rows.filter((row) => row.event === 'queue' && row.action === 'cancel')).toEqual([{ event: 'queue', action: 'cancel', messageUuid: uuid }]);
      expect(t.queue.state.entries).toEqual([]);
      expect(t.queue.state.withdrawn).toBeUndefined();
    }
  });

  it('a Stop leaves a started ring alone: nothing is cancelled', async () => {
    const t = await harness();
    const uuid = await ring(t);
    t.queue.onLifecycle(lifecycle(uuid, 'started'));
    await t.queue.stop({ hold: true }, async () => {});
    expect(t.cancels).toEqual([]);
  });

  it('A10: a ring unstarted, a person’s message waiting; the tool drops the ring: the message goes out once with no further gesture', async () => {
    const settled: number[] = [];
    const t: Harness = await harness({ sheet: { settled: () => void settled.push(t.writes.length) } });
    const uuid = await ring(t); // the harness's write opens a turn: the ring is unstarted and the queue busy
    const { disposition } = await t.queue.send('from the person');
    expect(disposition).toBe('queued');
    t.queue.ringSettled(uuid); // the drop's warning: the ring's turn is still open
    await flush();
    expect(t.writes).toHaveLength(1);
    t.h.turn = false; // the zero-turn result closes the ring's turn and publishes nothing
    t.queue.onLifecycle(lifecycle(uuid, 'completed'));
    await flush();
    expect(t.writes.map((frame) => frame.message.content)).toEqual([RING, 'from the person']);
    expect(settled).toEqual([1, 2]); // considered at the drop and again at the ring's end
  });

  it('D3: W12’s order, the warning, the zero-turn result, the ring’s completed: the message is written at the third and not before', async () => {
    const t = await harness();
    const uuid = await ring(t);
    await t.queue.send('waits behind the ring');
    t.queue.ringSettled(uuid); // 1: the warning, the ring's turn open
    await flush();
    expect(t.writes).toHaveLength(1);
    t.h.turn = true; // 2: the result names only the ring; the normaliser closes the turn (§Y) but the engine has not completed it
    await flush();
    expect(t.writes).toHaveLength(1);
    t.h.turn = false;
    t.queue.onLifecycle(lifecycle(uuid, 'completed')); // 3
    await flush();
    expect(t.writes.map((frame) => frame.message.content)).toEqual([RING, 'waits behind the ring']);
  });

  it('B3a: the engine discards, refuses or cancels a ring before start: the queue forgets it and considers its head, posting no notice', async () => {
    for (const state of ['discarded', 'refused', 'cancelled'] as const) {
      const t = await harness();
      const uuid = await ring(t);
      await t.queue.send('next');
      t.h.turn = false;
      t.queue.onLifecycle(lifecycle(uuid, state));
      await flush();
      expect(t.writes.map((frame) => frame.message.content), state).toEqual([RING, 'next']);
      expect(notices(t.rows), state).toEqual([]);
      expect(t.queue.isPaused, state).toBe(false);
    }
  });

  it('releases nothing at its end while a Stop’s pause holds the queue', async () => {
    const t = await harness();
    const uuid = await ring(t);
    await t.queue.send('held by the stop');
    await t.queue.pause('interrupt');
    t.h.turn = false;
    t.queue.onLifecycle(lifecycle(uuid, 'cancelled'));
    await flush();
    expect(t.writes).toHaveLength(1);
  });

  it('is abandoned as a row at the process’s exit', async () => {
    const t = await harness();
    const uuid = await ring(t);
    await t.queue.onProcessExited('crash');
    expect(t.rows).toContainEqual({ event: 'queue', action: 'abandon', messageUuid: uuid });
  });

  it('is restored as the host’s own by an adoption, and a Stop after it withdraws it', async () => {
    const t = await harness({ recovered: false });
    const uuid = 'ring-adopted-1' as MessageUuid;
    await t.queue.adopt({ written: new Set([uuid]), unended: [uuid], ended: new Set(), hostSteers: [uuid] });
    await t.queue.stop({ hold: false }, async () => {});
    expect(t.cancels).toEqual([uuid]);
  });

  it('stopOwns: from the Stop’s start until the interrupted turn ends, past the interrupt’s answer', async () => {
    const t: Harness = await harness({ mainTurnOpen: () => t.h.turn });
    t.h.turn = true;
    let during = false;
    await t.queue.stop({ hold: false }, async () => void (during = t.queue.stopOwns()));
    expect(during).toBe(true);
    expect(t.queue.stopOwns()).toBe(true); // answered, the turn not ended: `stoppedTurn`
    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded({ terminalReason: 'aborted_streaming' }));
    expect(t.queue.stopOwns()).toBe(false);
  });
});

describe('a person’s text is never the ring (question sheet C5, C2)', () => {
  const MARK = '\u2060';
  const SENTENCE = 'The human answered questions on your sheet.';
  const IMAGE = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } };

  it('C2: a submission’s text that holds the sentence with the mark has every mark taken out; the entry keeps what was typed', async () => {
    const cases: { typed: SendContent; written: SendContent }[] = [
      { typed: SENTENCE + MARK, written: SENTENCE },
      { typed: [{ type: 'text', text: `  ${SENTENCE}${MARK}\n` }, IMAGE], written: [{ type: 'text', text: `  ${SENTENCE}\n` }, IMAGE] },
      { typed: `${MARK}x ${SENTENCE}${MARK}${MARK} y${MARK}`, written: `x ${SENTENCE} y` },
      { typed: [{ type: 'text', text: SENTENCE }, { type: 'text', text: MARK }], written: [{ type: 'text', text: SENTENCE }, { type: 'text', text: MARK }] }, // the two-block form: no ring to the tool (P9)
      { typed: `a mark${MARK} and no sentence`, written: `a mark${MARK} and no sentence` },
    ];
    for (const { typed, written } of cases) {
      const t = await harness();
      const { entry } = await t.queue.send(typed);
      expect(t.writes[0]!.message.content, JSON.stringify(typed)).toEqual(written);
      expect(entry.content).toEqual(typed);
    }
  });

  it('C2: a released entry and a promoted one are written so too; each write ends the hold, a host steer does not', async () => {
    let wrote = 0;
    const t = await harness({ sheet: { personWrote: () => void (wrote += 1) } });
    t.h.turn = true;
    await t.queue.send(SENTENCE + MARK);
    await t.queue.send(`and ${SENTENCE}${MARK}`);
    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded());
    expect(t.writes.map((frame) => frame.message.content)).toEqual([SENTENCE]);
    expect(wrote).toBe(1);
    const second = t.queue.state.entries.find((entry) => entry.state === 'queued')!;
    await t.queue.promote(second.queueId);
    expect(t.writes.map((frame) => frame.message.content)).toEqual([SENTENCE, `and ${SENTENCE}`]);
    expect(wrote).toBe(2);
    await t.queue.steer(SENTENCE + MARK, { priority: 'next', host: true });
    await t.queue.steer('an ask’s answer', { priority: 'next' });
    expect(wrote).toBe(2);
  });

  it('a write that fails ends no hold', async () => {
    let wrote = 0;
    const t = await harness({ failWrite: () => true, sheet: { personWrote: () => void (wrote += 1) } });
    await t.queue.send('lost');
    expect(wrote).toBe(0);
  });

  // M4 fix wave 1: the writer drains the engine's rows after the out row and before the write resolves; an aborted end
  // read there takes a hold, which this write must not clear, so the hold ends at the flush, before that drain
  it('ends the hold at the flush, before the rows the writer drains: a release, a promotion, a person’s steer', async () => {
    const order: string[] = [];
    const t = await harness({ sheet: { personWrote: () => void order.push('hold ended') } });
    t.h.onWrite = (frame) => void order.push(`drained after ${String(frame.message.content)}`);
    t.h.turn = true;
    await t.queue.send('two');
    await t.queue.send('three');
    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded());
    await t.queue.promote(t.queue.state.entries.find((entry) => entry.state === 'queued')!.queueId);
    await t.queue.steer('four', { priority: 'next', person: true });
    await t.queue.steer('an ask’s answer', { priority: 'next' });
    expect(order).toEqual(['hold ended', 'drained after two', 'hold ended', 'drained after three', 'hold ended', 'drained after four', 'drained after an ask’s answer']);
  });
});

// RW1's delayed controls (experimental turn-bound Stop): a Stop its binding refuses part-way wrote no interrupt. Its own
// pause is lifted when nothing later owns it and the Stop held nothing back (then the turn end it hid is honoured); what
// it cancelled before the refusal is not undone or re-sent: steers it held keep the pause, as a plain Stop's hold does.
// Nothing past the refusal is taken: no further cancel, no claim kept, no turn the queue waits on.
describe('a turn-bound Stop refused part-way (RW1 delayed controls)', () => {
  type Phase = 'paused' | 'held' | 'write';
  const STALE = 'the turn you stopped had already ended';
  // the binding: stands until `ended()`, recording each phase it was asked at
  const binding = () => {
    const b = {
      open: true,
      phases: [] as Phase[],
      ended: () => void (b.open = false),
      stands: (phase: Phase) => {
        b.phases.push(phase);
        if (!b.open) throw new Error(STALE);
      },
    };
    return b;
  };
  // the store's next save waits for the returned `land()`
  const gateNextSave = (store: MemorySessionStateStore) => {
    let land!: () => void;
    const landed = new Promise<void>((resolve) => (land = resolve));
    const save = store.saveQueue.bind(store);
    vi.spyOn(store, 'saveQueue').mockImplementationOnce(async (id, queue) => {
      await landed;
      await save(id, queue);
    });
    return land;
  };
  const rowsOf = (rows: Record<string, unknown>[], action: string) => transitions(rows).filter((r) => r.action === action).map((r) => r.messageUuid);

  it('its turn ended while its pause was saved: the pause is lifted and the message that turn end would have sent goes, once', async () => {
    const t = await harness();
    t.h.turn = true;
    await t.queue.send('waiting'); // queued behind turn A
    const b = binding();
    const land = gateNextSave(t.store);
    let interrupted = false;
    const stopping = t.queue.stop({ hold: true, stands: b.stands }, async () => void (interrupted = true));
    await flush();
    b.ended();
    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded()); // turn A's end, under the Stop's pause: releases nothing
    expect(t.writes).toEqual([]);
    land();
    await expect(stopping).rejects.toThrow(STALE);
    expect(b.phases).toEqual(['paused']);
    expect(interrupted).toBe(false);
    expect(t.writes.map((w) => w.message.content)).toEqual(['waiting']);
    expect(t.queue.state).toMatchObject({ paused: false, pauseReason: null, entries: [{ content: 'waiting', state: 'submitting' }] });
    expect(await t.store.loadQueue(ID)).toMatchObject({ paused: false, pauseReason: null });
    expect(queueRows(t.rows)).toEqual(['pause:interrupt', 'resume:stop-refused', 'release:hold']);
    expect(t.queue.stopOwns()).toBe(false);
  });

  it('a successor turn already runs: nothing goes into it, and its end sends the old message, then one queued meanwhile', async () => {
    const t = await harness();
    t.h.turn = true;
    await t.queue.send('waiting');
    const b = binding();
    const land = gateNextSave(t.store);
    const stopping = t.queue.stop({ hold: false, stands: b.stands }, async () => {});
    await flush();
    b.ended();
    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded());
    t.h.turn = true; // turn B (an engine turn) starts
    expect((await t.queue.send('typed during the Stop')).disposition).toBe('queued');
    land();
    await expect(stopping).rejects.toThrow(STALE);
    expect(t.writes).toEqual([]);
    expect(t.queue.state).toMatchObject({ paused: false, pauseReason: null });
    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded({ origin: 'task-notification' }));
    expect(t.writes.map((w) => w.message.content)).toEqual(['waiting']);
    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded({ userMessageUuids: [MessageUuidSchema.parse(t.writes[0]!.uuid)] }));
    expect(t.writes.map((w) => w.message.content)).toEqual(['waiting', 'typed during the Stop']);
  });

  it('a person’s pause, from before the Stop or taken during it, stays; nothing is sent', async () => {
    const before = await harness();
    before.h.turn = true;
    await before.queue.send('waiting');
    await before.queue.setPaused(true);
    const b = binding();
    b.ended(); // an already-paused queue takes the Stop's pause with no save: its first check is the refusal
    await expect(before.queue.stop({ hold: true, stands: b.stands }, async () => {})).rejects.toThrow(STALE);
    before.h.turn = false;
    await before.queue.onTurnEnded(turnEnded());
    expect(before.writes).toEqual([]);
    expect(before.queue.state).toMatchObject({ paused: true, pauseReason: 'user', entries: [{ content: 'waiting', state: 'queued' }] });

    const during = await harness();
    during.h.turn = true;
    await during.queue.send('waiting');
    const d = binding();
    const landed = gateNextSave(during.store);
    const stopped = during.queue.stop({ hold: true, stands: d.stands }, async () => {});
    await flush();
    await during.queue.setPaused(true); // the person's Pause while the Stop's pause is saved
    d.ended();
    during.h.turn = false;
    await during.queue.onTurnEnded(turnEnded());
    landed();
    await expect(stopped).rejects.toThrow(STALE);
    expect(during.writes).toEqual([]);
    expect(during.queue.state).toMatchObject({ paused: true, entries: [{ content: 'waiting', state: 'queued' }] });
  });

  it('work an earlier plain Stop held stays held', async () => {
    const t = await harness();
    t.h.turn = true;
    await t.queue.send('held by the first Stop');
    await t.queue.stop({ hold: true }, async () => {
      t.h.turn = false;
    });
    t.h.turn = true; // a later turn, which the bound Stop was pressed on
    const b = binding();
    b.ended();
    await expect(t.queue.stop({ hold: true, stands: b.stands }, async () => {})).rejects.toThrow(STALE);
    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded());
    expect(t.writes).toEqual([]);
    expect(t.queue.state).toMatchObject({ paused: true, pauseReason: 'interrupt', entries: [{ content: 'held by the first Stop', state: 'queued' }] });
  });

  it('a plain Stop pressed while it saves its pause owns the pause: its interrupt is written and the waiting message stays held', async () => {
    const t = await harness();
    t.h.turn = true;
    await t.queue.send('waiting');
    const b = binding();
    const land = gateNextSave(t.store);
    const bound = t.queue.stop({ hold: true, stands: b.stands }, async () => {});
    await flush();
    let interrupted = false;
    const plain = t.queue.stop({ hold: true }, async () => void (interrupted = true)); // a second Stop, unbound
    await flush();
    b.ended();
    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded());
    land();
    await expect(bound).rejects.toThrow(STALE);
    await plain;
    expect(interrupted).toBe(true);
    expect(t.writes).toEqual([]);
    expect(t.queue.state).toMatchObject({ paused: true, pauseReason: 'interrupt', entries: [{ content: 'waiting', state: 'queued' }] });
  });

  it('its turn ends during the hold: no further steer is cancelled, the unstarted claims go back, the one held stays held', async () => {
    const t = await harness();
    t.h.turn = true;
    const a = (await t.queue.steer('steer a', { priority: 'next' })).messageUuid;
    const s = (await t.queue.steer('steer b', { priority: 'next' })).messageUuid;
    const c = (await t.queue.steer('steer c', { priority: 'next' })).messageUuid;
    const b = binding();
    t.h.cancelFor = (uuid) => {
      if (uuid === a) b.ended(); // turn A ends while a's cancel is answered
      return true;
    };
    let interrupted = false;
    await expect(t.queue.stop({ hold: true, stands: b.stands }, async () => void (interrupted = true))).rejects.toThrow(STALE);
    expect(interrupted).toBe(false);
    expect(b.phases).toEqual(['paused', 'held', 'held']);
    expect(t.cancels).toEqual([a]);
    expect(t.queue.state.steers?.map((p) => p.messageUuid)).toEqual([s, c]); // still the engine's
    expect(t.queue.state.withdrawn).toEqual([a]);
    expect(rowsOf(t.rows, 'giveback')).toEqual([s, c]);
    // a's cancel was not undone: it is a held row of the interrupt pause, which a turn's end does not release
    expect(t.queue.state).toMatchObject({ paused: true, pauseReason: 'interrupt', entries: [{ content: 'steer a', state: 'queued' }] });
    const written = t.writes.length;
    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded());
    expect(t.writes).toHaveLength(written);
    expect(t.queue.stopOwns()).toBe(false);
  });

  it('its turn ends while the hold’s claims are saved: nothing is cancelled, every claim goes back, the pause is lifted', async () => {
    const t = await harness();
    t.h.turn = true;
    const a = (await t.queue.steer('steer a', { priority: 'next' })).messageUuid;
    const s = (await t.queue.steer('steer b', { priority: 'next' })).messageUuid;
    const b = binding();
    const save = t.store.saveQueue.bind(t.store);
    let saves = 0;
    vi.spyOn(t.store, 'saveQueue').mockImplementation(async (id, queue) => {
      if (++saves === 2) b.ended(); // the pause's save, then the claims'
      await save(id, queue);
    });
    await expect(t.queue.stop({ hold: true, stands: b.stands }, async () => {})).rejects.toThrow(STALE);
    expect(t.cancels).toEqual([]);
    expect(b.phases).toEqual(['paused', 'held']);
    expect(t.queue.state.steers?.map((p) => p.messageUuid)).toEqual([a, s]);
    expect(t.queue.state.withdrawn).toBeUndefined();
    expect(rowsOf(t.rows, 'giveback')).toEqual([a, s]);
    expect(t.queue.state).toMatchObject({ paused: false, entries: [] });
  });

  it('its turn ends as the host’s steers are withdrawn: no further one is cancelled, and the rest stay the host’s', async () => {
    const t = await harness();
    const r1 = (await t.queue.steer('ring 1', { priority: 'next', host: true })).messageUuid;
    const r2 = (await t.queue.steer('ring 2', { priority: 'next', host: true })).messageUuid;
    t.h.turn = true;
    const b = binding();
    const stands = (phase: Phase) => {
      if (t.cancels.length > 0) b.ended(); // the target changes once the first cancel is out
      b.stands(phase);
    };
    await expect(t.queue.stop({ hold: false, stands }, async () => {})).rejects.toThrow(STALE);
    expect(t.cancels).toEqual([r1]);
    expect(rowsOf(t.rows, 'cancel')).toEqual([r1]);
    await t.queue.stop({ hold: false }, async () => {}); // r2 is still the host's: a later plain Stop withdraws it
    expect(t.cancels).toEqual([r1, r2]);
  });

  // Two bound Stops on one turn (the button pressed twice as it ends): the pause is theirs together, so it goes when the
  // last of them is refused, whichever took it, and stays when either did something that keeps it
  const twice = async (between: (t: Awaited<ReturnType<typeof harness>>) => Promise<unknown> = async () => {}, secondStands?: () => void) => {
    const t = await harness();
    t.h.turn = true;
    await t.queue.send('waiting');
    const b = binding();
    const land = gateNextSave(t.store);
    const written: string[] = [];
    const first = t.queue.stop({ hold: true, stands: b.stands }, async () => void written.push('first'));
    await flush();
    await between(t);
    let go!: () => void;
    const gate = new Promise<void>((resolve) => (go = resolve));
    t.h.cancelAnswer = gate; // the second waits at the withdrawal of a ring, past the first's end
    const second = t.queue.stop({ hold: true, stands: secondStands ?? b.stands }, async () => void written.push('second'));
    b.ended();
    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded());
    land();
    const firstEnd = await first.catch((error: Error) => error.message);
    go();
    const secondEnd = await second.catch((error: Error) => error.message);
    return { t, written, ends: [firstEnd, secondEnd] };
  };

  it('pressed twice as the turn ends, both refused: the pause goes with the last, and the waiting message is sent once', async () => {
    const { t, written, ends } = await twice();
    expect(ends).toEqual([STALE, STALE]);
    expect(written).toEqual([]);
    expect(t.queue.state).toMatchObject({ paused: false, pauseReason: null });
    expect(t.writes.map((w) => w.message.content)).toEqual(['waiting']);
    expect(await t.store.loadQueue(ID)).toMatchObject({ paused: false, pauseReason: null });
    expect(t.queue.stopOwns()).toBe(false);
  });

  it('pressed twice, with the person’s own pause between, or the second written: the pause stays and nothing is sent', async () => {
    const paused = await twice((t) => t.queue.setPaused(true));
    expect(paused.ends).toEqual([STALE, STALE]);
    expect(paused.t.writes).toEqual([]);
    expect(paused.t.queue.state).toMatchObject({ paused: true, entries: [{ content: 'waiting', state: 'queued' }] });

    const wrote = await twice(undefined, () => {}); // bound to what stands still
    expect(wrote.ends).toEqual([STALE, undefined]);
    expect(wrote.written).toEqual(['second']);
    expect(wrote.t.writes).toEqual([]);
    expect(wrote.t.queue.state).toMatchObject({ paused: true, pauseReason: 'interrupt', entries: [{ content: 'waiting', state: 'queued' }] });
  });

  it('its pause could not be saved: the pause stays, and nothing waiting is sent at the turn’s end', async () => {
    const t = await harness();
    t.h.turn = true;
    await t.queue.send('waiting');
    vi.spyOn(t.store, 'saveQueue').mockRejectedValueOnce(new Error('disk full'));
    await expect(t.queue.stop({ hold: true, stands: binding().stands }, async () => {})).rejects.toThrow('disk full');
    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded());
    await flush();
    expect(t.writes).toEqual([]);
    expect(t.queue.state).toMatchObject({ paused: true, entries: [{ content: 'waiting', state: 'queued' }] });
  });

  it('refused because the process crashed: the queue stays paused, as after any crash with messages waiting', async () => {
    const t = await harness();
    t.h.turn = true;
    await t.queue.send('waiting');
    const b = binding();
    const land = gateNextSave(t.store);
    const stopping = t.queue.stop({ hold: true, stands: b.stands }, async () => {});
    await flush();
    b.ended();
    t.h.turn = false;
    const exited = t.queue.onProcessExited('crash');
    land();
    await expect(stopping).rejects.toThrow(STALE);
    await exited;
    expect(t.writes).toEqual([]);
    expect(t.queue.state).toMatchObject({ paused: true, entries: [{ content: 'waiting', state: 'queued' }] });
  });

  // The hold's deadline can win against a cancel still out: whatever that cancel then answers settles the refused Stop
  const pastDeadline = async (cancelled: boolean) => {
    const t = await harness({ holdAllDeadlineMs: 1 });
    t.h.turn = true;
    await t.queue.send('waiting');
    const a = (await t.queue.steer('steer a', { priority: 'next' })).messageUuid;
    await t.queue.steer('steer b', { priority: 'next' });
    const b = binding();
    let answer!: () => void;
    t.h.cancelAnswer = new Promise<void>((resolve) => (answer = resolve));
    t.h.cancelFor = () => cancelled;
    const save = t.store.saveQueue.bind(t.store);
    let landGiveback!: () => void;
    const landed = new Promise<void>((resolve) => (landGiveback = resolve));
    let gaveBack = false;
    vi.spyOn(t.store, 'saveQueue').mockImplementation(async (id, queue) => {
      if (!gaveBack && rowsOf(t.rows, 'giveback').length > 0) {
        gaveBack = true; // steer b's giveback, saved once `landGiveback` is called
        await landed;
      }
      await save(id, queue);
    });
    const written = t.writes.length; // the two steers
    const stopping = t.queue.stop({ hold: true, stands: b.stands }, async () => {});
    for (let i = 0; i < 200 && !gaveBack; i += 1) await new Promise((r) => setTimeout(r, 1));
    expect(gaveBack).toBe(true);
    expect(t.cancels).toEqual([a]);
    b.ended();
    t.h.turn = false;
    await t.queue.onTurnEnded(turnEnded());
    return { t, stopping, answer, landGiveback, sent: () => t.writes.slice(written).map((w) => w.message.content) };
  };

  it('a steer withdrawn past the hold’s deadline, before the Stop is refused, stays held: nothing is sent', async () => {
    const { t, stopping, answer, landGiveback, sent } = await pastDeadline(true);
    answer(); // steer a's cancel succeeds while steer b's giveback is saved
    await flush();
    await flush();
    landGiveback();
    await expect(stopping).rejects.toThrow(STALE);
    await flush();
    expect(sent()).toEqual([]);
    expect(t.queue.state).toMatchObject({ paused: true, pauseReason: 'interrupt', entries: [{ content: 'waiting', state: 'queued' }, { content: 'steer a', state: 'queued' }] });
  });

  it('a steer withdrawn after the Stop was refused stays held; one the engine had taken holds nothing, and the pause goes', async () => {
    const held = await pastDeadline(true);
    held.landGiveback();
    await expect(held.stopping).rejects.toThrow(STALE);
    held.answer();
    await flush();
    await flush();
    expect(held.sent()).toEqual([]);
    expect(held.t.queue.state).toMatchObject({ paused: true, pauseReason: 'interrupt', entries: [{ content: 'waiting' }, { content: 'steer a' }] });

    const taken = await pastDeadline(false);
    taken.landGiveback();
    await expect(taken.stopping).rejects.toThrow(STALE);
    expect(taken.t.queue.isPaused).toBe(true); // the withdrawal is still out
    taken.answer();
    await flush();
    await flush();
    expect(taken.t.queue.state).toMatchObject({ paused: false, pauseReason: null });
    expect(taken.sent()).toEqual(['waiting']);
  });

  it('the last check is asked at the write', async () => {
    const t = await harness();
    t.h.turn = true;
    await t.queue.steer('steer a', { priority: 'next' });
    const b = binding();
    let atWrite: Phase | undefined;
    await t.queue.stop({ hold: true, stands: b.stands }, async () => void (atWrite = b.phases.at(-1)));
    expect(b.phases).toEqual(['paused', 'held', 'held', 'write']); // before the one cancel, after the hold, at the write
    expect(atWrite).toBe('write');
    expect(t.queue.state).toMatchObject({ paused: true, pauseReason: 'interrupt', entries: [{ content: 'steer a' }] });
  });
});
