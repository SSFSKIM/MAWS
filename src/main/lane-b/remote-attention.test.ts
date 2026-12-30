// The machines' attention as main follows it (P5 O7 M6, "The feed"; Interfaces §K's `remote.attention`, §R's `attention`):
// one machine-wide feed per RL2 link while it is up, its snapshot said as `remote.attention`, each change as the session's
// `attention.changed` from the machine; a machine offline keeps its items greyed until its next snapshot; an endpoint
// older than M6 has no feed on that channel; a link replaced or dropped leaves no feed behind.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttentionItem } from '@shared/graph/attention';
import type { EventName } from '@shared/ipc/schema';
import { validateEventPayload } from '@shared/ipc/validate';
import { laneAEntryOf } from '@shared/lane-a/attention-entry';
import type { MachineRef } from '@shared/machine/ref';
import { REMOTE_ACT_PENDING_MS } from '@shared/machine/remote-pending';
import { FakeLink, MINI, type FakeSub } from '../../../test/lane-b/fake-link';
import { item } from '../../../test/support/builders';
import { ownerOf } from '../machines/remote/owner';
import { createRemoteAttention, rowOfItem, type RemoteAttentionChange } from './remote-attention';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const T = '2026-11-01T10:00:00.000Z';
const STUDIO = 'StudioMachineRef000000' as MachineRef;
const EPOCH = 'attention:boot-1';

function lab() {
  const links = new Map<MachineRef, FakeLink>();
  const add = (machine: MachineRef, peers = ['rl2.executor.machine', 'rl2.feeds']) => {
    const link = new FakeLink(machine);
    link.peers = peers;
    links.set(machine, link);
    return link;
  };
  const mini = add(MINI);
  const roster = new Set<(machines: readonly MachineRef[]) => void>();
  const emitted: Array<{ machine: MachineRef; name: EventName; payload: Record<string, unknown> }> = [];
  const logs: string[] = [];
  const changes: RemoteAttentionChange[] = [];
  const unfed: MachineRef[] = [];
  /** What the machine's sessions' streams hold (fix wave 3). */
  const streams = new Map<MachineRef, AttentionItem[]>();
  /** The question sheet's C6.2 (Z9): the org's listed rows' lanes, and the lanes this app holds, by `<machine>/<id>`; none by default. */
  const rows = new Map<string, 'A' | 'B'>();
  const held = new Set<string>();
  const attention = createRemoteAttention({
    unfed: (machine) => void unfed.push(machine),
    streamItems: (machine) => streams.get(machine) ?? [],
    laneOf: (machine, session) => rows.get(`${machine}/${session}`) ?? null,
    holds: (machine, app) => held.has(`${machine}/${app}`),
    remote: (machine) => links.get(machine) ?? null,
    onRemote: (listener) => (roster.add(listener), () => void roster.delete(listener)),
    emit: (machine, name, payload) => {
      const checked = validateEventPayload(name, payload);
      if (!checked.ok) throw new Error(`invalid ${name}: ${JSON.stringify(checked.issues)}`);
      emitted.push({ machine, name, payload: payload as Record<string, unknown> });
    },
    timing: { feedRetryMs: [1000, 30_000] },
    log: (line) => void logs.push(line),
  });
  attention.onChange((change) => void changes.push(change));
  const rosterIs = (...machines: MachineRef[]) => {
    for (const listener of [...roster]) listener(machines);
  };
  const feeds = (link: FakeLink = mini) => link.subs.filter((s) => s.request.feed === 'attention');
  const feed = (link: FakeLink = mini) => link.open().find((s) => s.request.feed === 'attention')!;
  /** An opening: the `subbed` and the snapshot's value, the filtered `attention.list`. */
  const snapshot = (items: AttentionItem[], sub: FakeSub = feed(), epoch = EPOCH) => {
    sub.sink.subbed('snapshot', { epoch, seq: 0 });
    sub.sink.snapshot({ epoch, seq: 0 }, items);
  };
  let seq = 0;
  const change = (app: string, items: AttentionItem[], sub: FakeSub = feed()) => sub.sink.event({ epoch: EPOCH, seq: ++seq }, { appSessionId: app, items });
  const said = (name: EventName, machine: MachineRef = MINI) => emitted.filter((e) => e.name === name && e.machine === machine).map((e) => e.payload);
  /** C6.2: an opening in the listed shape (`{items, silent}`), and a change in it (`{appSessionId, items, silent}`). */
  const listed = (items: AttentionItem[], silent: string[] = [], sub: FakeSub = feed()) => {
    sub.sink.subbed('snapshot', { epoch: EPOCH, seq: 0 });
    sub.sink.snapshot({ epoch: EPOCH, seq: 0 }, { items, silent });
  };
  const listedChange = (app: string, items: AttentionItem[], silent: string[] = [], sub: FakeSub = feed()) => sub.sink.event({ epoch: EPOCH, seq: ++seq }, { appSessionId: app, items, silent });
  return { links, add, mini, attention, emitted, logs, changes, unfed, streams, rows, held, rosterIs, feeds, feed, snapshot, change, listed, listedChange, said };
}

const permission = (app: string, at = T) => item(app, 'permission', at);
const question = (app: string, at = T) => item(app, 'question', at);

describe('the attention feed', () => {
  it('opens one machine-wide feed per up link at the roster, says its snapshot as `remote.attention` and each change as the session’s `attention.changed`', () => {
    const l = lab();
    l.rosterIs(MINI);
    l.rosterIs(MINI);
    expect(l.feeds().map((s) => s.request)).toEqual([{ feed: 'attention' }]);
    const a = permission('app-1');
    const b = question('app-2');
    l.snapshot([a, b]);
    expect(l.said('remote.attention')).toEqual([{ machine: MINI, items: [a, b], greyed: false, reported: true }]);
    expect(l.attention.machine(MINI)).toMatchObject({ machine: MINI, name: 'mini', greyed: false });
    expect([...l.attention.machine(MINI)!.sessions]).toEqual([['app-1', [a]], ['app-2', [b]]]);

    l.change('app-1', []);
    const c = question('app-3');
    l.change('app-3', [c]);
    expect(l.said('attention.changed')).toEqual([{ appSessionId: 'app-1', items: [] }, { appSessionId: 'app-3', items: [c] }]);
    expect([...l.attention.machine(MINI)!.sessions]).toEqual([['app-2', [b]], ['app-3', [c]]]);
    expect(l.changes).toEqual([
      { machine: MINI, kind: 'snapshot' },
      { machine: MINI, kind: 'session', app: 'app-1' },
      { machine: MINI, kind: 'session', app: 'app-3' },
    ]);
  });

  // RW4: the machine's feed may go on naming a session closed to this person
  it('says nothing of a session closed to this person, whatever the feed says of it, until it is open again', async () => {
    for (const shape of ['today’s', 'listed'] as const) {
      const l = lab();
      l.rosterIs(MINI);
      const [a, b, later] = [permission('app-1'), question('app-2'), question('app-1')];
      const [snapshot, change] = shape === 'listed' ? [l.listed, l.listedChange] : [l.snapshot, l.change];
      snapshot([a, b]);
      const view = ownerOf(l.mini).view({ session: 'app-1', first: () => true, changed: () => {} });
      const sub = view.subscribe({ session: { lane: 'B', id: 'app-1' }, view: 'full', cursor: null }, { subbed() {}, snapshot() {}, event() {}, paused() {}, resumed() {}, ended() {} });
      l.mini.open().at(-1)!.sink.subbed('snapshot', { epoch: 'L1', seq: 0 });
      l.mini.open().at(-1)!.sink.snapshot({ epoch: 'L1', seq: 0 }, {});
      l.mini.open().at(-1)!.sink.ended('grade');
      await Promise.resolve();
      expect(l.said('attention.changed'), shape).toEqual([{ appSessionId: 'app-1', items: [] }]);
      change('app-1', [later]);
      l.attention.replay(MINI, 'app-1');
      snapshot([later, b]);
      expect(l.said('attention.changed').slice(1).flatMap((said) => said.items as unknown[])).toEqual([]);
      expect(l.said('remote.attention').at(-1)).toMatchObject({ items: [b] });
      expect([...l.attention.machine(MINI)!.sessions.keys()]).toEqual(['app-2']);
      ownerOf(l.mini).unbar('app-1');
      await Promise.resolve();
      expect(l.said('attention.changed').at(-1)).toEqual({ appSessionId: 'app-1', items: [later] });
      sub.close();
    }
  });

  it('opens the feed when a link that was not up at the roster comes up, and asks none of a peer without `rl2.feeds`', () => {
    const l = lab();
    const studio = l.add(STUDIO, ['rl2.executor.machine']);
    l.mini.set('connecting', null);
    l.rosterIs(MINI, STUDIO);
    expect(l.feeds()).toEqual([]);
    l.mini.set('up');
    expect(l.feeds()).toHaveLength(1);
    studio.set('down', null);
    studio.set('up');
    expect(l.feeds(studio)).toEqual([]);
    expect(l.attention.machine(STUDIO)).toMatchObject({ greyed: false, sessions: new Map() });
  });

  it('greys a machine’s items once its link has been down a minute, says them greyed, and restores them only at the next snapshot', () => {
    const l = lab();
    l.rosterIs(MINI);
    const a = permission('app-1');
    l.snapshot([a]);
    l.mini.set('down', null);
    vi.advanceTimersByTime(REMOTE_ACT_PENDING_MS);
    expect(l.said('remote.attention').at(-1)).toEqual({ machine: MINI, items: [a], greyed: true });
    expect(l.attention.machine(MINI)!.greyed).toBe(true);
    expect(l.changes.at(-1)).toEqual({ machine: MINI, kind: 'greyed' });
    // the link's subscription is kept across its channels (the link sends it again): no second feed
    l.mini.set('up');
    expect(l.feeds()).toHaveLength(1);
    expect(l.attention.machine(MINI)!.greyed).toBe(true);
    const b = question('app-2');
    l.snapshot([a, b]);
    expect(l.said('remote.attention').at(-1)).toEqual({ machine: MINI, items: [a, b], greyed: false, reported: true });
    expect(l.attention.machine(MINI)!.greyed).toBe(false);
  });

  it('opens a feed the endpoint ended `behind` again at once, from a snapshot, and one ended `unavailable` on a doubling backoff', () => {
    const l = lab();
    l.rosterIs(MINI);
    l.snapshot([permission('app-1')]);
    l.feed().sink.ended('behind');
    expect(l.feeds()).toHaveLength(1);
    vi.advanceTimersByTime(0);
    expect(l.feeds()).toHaveLength(2);
    l.snapshot([]);
    expect(l.said('remote.attention').at(-1)).toEqual({ machine: MINI, items: [], greyed: false, reported: true });

    l.feed().sink.ended('unavailable');
    vi.advanceTimersByTime(999);
    expect(l.feeds()).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(l.feeds()).toHaveLength(3);
    expect(l.said('remote.attention').at(-1)).toEqual({ machine: MINI, items: [], greyed: false }); // RW10 G1: what it said last is no word of now, from the end on
    l.feed().sink.ended('unavailable');
    expect(l.said('remote.attention').at(-1)).toEqual({ machine: MINI, items: [], greyed: false });
    vi.advanceTimersByTime(1999);
    expect(l.feeds()).toHaveLength(3);
    vi.advanceTimersByTime(1);
    expect(l.feeds()).toHaveLength(4);
    l.snapshot([]);
    expect(l.said('remote.attention').at(-1)).toEqual({ machine: MINI, items: [], greyed: false, reported: true });
  });

  it('opens a feed that waits out its backoff at once on the next channel, also one within the grace that the link’s state never said', () => {
    const l = lab();
    l.rosterIs(MINI);
    l.feed().sink.ended('unavailable');
    l.mini.lose();
    l.mini.relink();
    expect(l.feeds()).toHaveLength(2);
    expect(l.attention.follows(MINI)).toBe(true);
  });

  // The UX wave, U9 (the architect's ruling of 2026-11-13): a link made again greys nothing by itself; its machine's items
  // grey by the phase, as any link's, and once greyed stay so until the new feed's snapshot
  it('closes the old link’s feed when the roster makes the machine’s link again, ignoring what it still says; the items grey by the new link’s phase until its snapshot', () => {
    const l = lab();
    l.rosterIs(MINI);
    const a = permission('app-1');
    l.snapshot([a]);
    const old = l.feed();
    const next = new FakeLink(MINI);
    next.peers = ['rl2.feeds'];
    l.links.set(MINI, next);
    l.rosterIs(MINI);
    expect(old.closed).toBe(true);
    expect(l.feeds(next)).toHaveLength(1);
    expect(l.said('remote.attention').at(-1)).toEqual({ machine: MINI, items: [a], greyed: false }); // the new link is up, and has said nothing yet
    expect(l.attention.machine(MINI)!.greyed).toBe(false);
    next.set('down', null);
    vi.advanceTimersByTime(REMOTE_ACT_PENDING_MS);
    expect(l.said('remote.attention').at(-1)).toEqual({ machine: MINI, items: [a], greyed: true });
    next.set('up');
    old.sink.event({ epoch: EPOCH, seq: 99 }, { appSessionId: 'app-9', items: [question('app-9')] });
    old.sink.ended('behind');
    vi.advanceTimersByTime(0);
    l.mini.set('down', null);
    expect(l.said('attention.changed')).toEqual([]);
    expect(l.feeds(l.mini)).toHaveLength(1);
    expect(l.attention.machine(MINI)!.greyed).toBe(true);
    l.snapshot([], l.feed(next));
    expect(l.said('remote.attention').at(-1)).toEqual({ machine: MINI, items: [], greyed: false, reported: true });
  });

  it('closes the feed of a machine the roster dropped and says its items gone', () => {
    const l = lab();
    l.rosterIs(MINI);
    l.snapshot([permission('app-1')]);
    l.links.delete(MINI);
    l.rosterIs();
    expect(l.mini.open()).toEqual([]);
    expect(l.said('remote.attention').at(-1)).toEqual({ machine: MINI, items: [], greyed: false });
    expect(l.attention.machine(MINI)).toBeNull();
    expect(l.changes.at(-1)).toEqual({ machine: MINI, kind: 'gone' });
  });

  it('leaves out a change or a session’s snapshot items that don’t read, logging them, and the rest goes on', () => {
    const l = lab();
    l.rosterIs(MINI);
    const a = permission('app-1');
    l.snapshot([a, { ...question('app-2'), kind: 'unknown-kind' } as unknown as AttentionItem]);
    expect(l.said('remote.attention')).toEqual([{ machine: MINI, items: [a], greyed: false, reported: true }]);
    l.change('app-1', [{ nope: true } as unknown as AttentionItem]);
    l.feed().sink.event({ epoch: EPOCH, seq: 50 }, 'not an object');
    expect(l.said('attention.changed')).toEqual([]);
    expect(l.logs.filter((line) => line.includes('doesn’t read'))).toHaveLength(3);
  });

  // fix wave 3 (the milestone review): an ended feed's machine greys and restores the streams' items, never its own empty cache
  it('greys the streams’ items when the link of a machine whose feed ended goes down, and lifts them at `up` with no feed', () => {
    const l = lab();
    l.rosterIs(MINI);
    l.snapshot([permission('app-1')]);
    const fallback = permission('app-1');
    l.streams.set(MINI, [fallback]);
    l.feed().sink.ended('not-offered');
    expect(l.said('remote.attention').at(-1)).toEqual({ machine: MINI, items: [fallback], greyed: false });
    l.mini.set('down', null);
    vi.advanceTimersByTime(REMOTE_ACT_PENDING_MS);
    expect(l.said('remote.attention').at(-1)).toEqual({ machine: MINI, items: [fallback], greyed: true });
    expect(l.attention.machine(MINI)!.greyed).toBe(true);
    l.mini.peers = ['rl2.executor.machine']; // the next channel's peer reads no feeds either
    l.mini.set('up');
    expect(l.said('remote.attention').at(-1)).toEqual({ machine: MINI, items: [fallback], greyed: false });
    expect(l.feeds()).toHaveLength(1);
  });

  it('lets the feed go for its channel when a change or a snapshot couldn’t be carried (`omitted`), giving the machine back to its streams, once', () => {
    const l = lab();
    l.rosterIs(MINI);
    l.snapshot([permission('app-1')]);
    const fallback = permission('app-1');
    l.streams.set(MINI, [fallback]);
    const sub = l.feed();
    sub.sink.event({ epoch: EPOCH, seq: 7 }, { omitted: 'too-large', bytes: 5 * 1024 * 1024 });
    expect(sub.closed).toBe(true);
    expect(l.attention.follows(MINI)).toBe(false);
    expect(l.unfed).toEqual([MINI]);
    expect(l.said('remote.attention').at(-1)).toEqual({ machine: MINI, items: [fallback], greyed: false });
    expect(l.logs.filter((line) => line.includes('too large'))).toHaveLength(1);
    l.mini.setCaps({ ...l.mini.caps()!, stateVersion: 9 }); // the same channel: no reopening
    vi.advanceTimersByTime(60_000);
    expect(l.feeds()).toHaveLength(1);
    // the next channel asks again, from a snapshot; one that is itself omitted ends it the same way
    l.mini.set('down', null);
    l.mini.set('up');
    expect(l.feeds()).toHaveLength(2);
    l.feed().sink.subbed('snapshot', { epoch: EPOCH, seq: 0 });
    l.feed().sink.snapshot({ epoch: EPOCH, seq: 0 }, { omitted: 'too-large', bytes: 5 * 1024 * 1024 });
    expect(l.attention.follows(MINI)).toBe(false);
    expect(l.unfed).toEqual([MINI, MINI]);
  });

  // fix wave 4: the machine's effective items, which the badge and the notifier read
  it('exposes the streams’ items as the machine’s once its feed no longer speaks, and says when they change; the feed’s again at its snapshot', () => {
    const l = lab();
    l.rosterIs(MINI);
    const a = permission('app-1');
    l.snapshot([a]);
    l.streams.set(MINI, [a]);
    l.attention.streamsChanged(MINI, 'app-1');
    expect(l.changes.filter((c) => c.kind === 'session')).toEqual([]); // fed: the feed speaks
    l.feed().sink.ended('not-offered');
    expect([...l.attention.machine(MINI)!.sessions]).toEqual([['app-1', [a]]]);
    l.streams.set(MINI, []);
    l.attention.streamsChanged(MINI, 'app-1');
    expect(l.changes.at(-1)).toEqual({ machine: MINI, kind: 'session', app: 'app-1' });
    expect(l.attention.machine(MINI)!.sessions.size).toBe(0);
    // a feed back on the next channel speaks once its snapshot came
    l.streams.set(MINI, [a]);
    l.mini.set('down', null);
    l.mini.set('up');
    expect(l.attention.follows(MINI)).toBe(true);
    expect([...l.attention.machine(MINI)!.sessions]).toEqual([['app-1', [a]]]);
    const b = question('app-2');
    l.snapshot([b]);
    expect([...l.attention.machine(MINI)!.sessions]).toEqual([['app-2', [b]]]);
  });
});

// The UX wave, U9 (docs/doperpowers/plans/2026-11-12-ux-wave-U9-other-machines.md, the Decision Log's ruling of
// 2026-11-13 that a Needs you item greys by the machine's phase): a machine's items are greyed, and leave the count and
// the dock badge, exactly when O-39's phase (src/shared/machine/link-phase.ts) says offline or removed. While the link
// reconnects, within the minute an act is held, they stay counted.
describe('greyed by the machine’s phase', () => {
  const greyedSaid = (l: ReturnType<typeof lab>) => l.said('remote.attention').filter((p) => p.greyed === true);

  it('a link back up before the minute never greys, and a later loss has its own minute', () => {
    const l = lab();
    l.rosterIs(MINI);
    l.snapshot([permission('app-1')]);
    l.mini.set('down', null);
    vi.advanceTimersByTime(REMOTE_ACT_PENDING_MS - 1_000);
    l.mini.set('up');
    vi.advanceTimersByTime(REMOTE_ACT_PENDING_MS * 2);
    expect(greyedSaid(l)).toEqual([]);
    expect(l.changes.filter((c) => c.kind === 'greyed')).toEqual([]);
    l.mini.set('down', null);
    vi.advanceTimersByTime(REMOTE_ACT_PENDING_MS - 1);
    expect(l.attention.machine(MINI)!.greyed).toBe(false);
    vi.advanceTimersByTime(1);
    expect(l.attention.machine(MINI)!.greyed).toBe(true);
  });
});

// The question sheet's C6.2 M1 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-2-app-remote.md, §Q1, Z7 and Z9): the
// feed's bodies where both sides listed `rl2.sheet`, read by their own shape, and each sheet item said under the row the
// org's listings give its session, or held back until they give one.
describe('the listed shape', () => {
  const TERMINAL = '5eed0000-0000-4000-8000-0000000000a1'; // a terminal session's engine session id: its row
  const RUN = '5eed0000-0000-4000-8000-0000000000b1'; // a MAWS-run session's current engine session
  /** A sheet question of `engine`'s record, listed under the wire group `app` (the app session the machine's index joins it to). */
  const sheet = (app: string, engine: string, question: string, at = T, call = `toolu_${question}`) =>
    item(app, 'async_input', at, { id: `sheet:${engine}:${question}` as AttentionItem['id'], sessionId: engine as never, request: { requestId: question as never, toolUseId: call as never, taskId: null, agentId: null } });
  const rewritten = (one: AttentionItem, row: string) => ({ ...one, appSessionId: row });
  const sessions = (l: ReturnType<typeof lab>) => [...l.attention.machine(MINI)!.sessions];

  it('holds a listed snapshot’s items and silent ids; a change’s silent ids replace its wire group’s and no other’s', () => {
    const l = lab();
    l.rows.set(`${MINI}/app-1`, 'B').set(`${MINI}/app-2`, 'B');
    l.rosterIs(MINI);
    const q1 = sheet('app-1', RUN, 'q1');
    const q2 = sheet('app-2', TERMINAL.replace('a1', 'c1'), 'q1');
    const a = permission('app-1');
    l.listed([a, q1, q2], [q1.id, q2.id]);
    expect(l.said('remote.attention')).toEqual([{ machine: MINI, items: [a, q1, q2], greyed: false, reported: true }]);
    expect([...l.attention.machine(MINI)!.silent]).toEqual([q1.id, q2.id]);
    const q3 = sheet('app-1', RUN, 'q2');
    l.listedChange('app-1', [a, q1, q3], [q1.id]);
    expect([...l.attention.machine(MINI)!.silent].sort()).toEqual([q1.id, q2.id].sort());
    l.listedChange('app-2', [q2], []);
    expect([...l.attention.machine(MINI)!.silent]).toEqual([q1.id]);
    expect(l.said('attention.changed')).toEqual([{ appSessionId: 'app-1', items: [a, q1, q3] }]); // app-2's list did not move
  });

  it('places each sheet item by Z9’s table: a listed terminal session’s engine session, a listed MAWS-run session’s app session, one this app holds, and none', () => {
    const placed = (lanes: Record<string, 'A' | 'B'>, held: string[] = []) => ({ laneOf: (session: string) => lanes[session] ?? null, holds: (app: string) => held.includes(app) });
    const q = sheet('app-t', TERMINAL, 'q1');
    expect(rowOfItem(q, 'app-t', placed({ [TERMINAL]: 'A' }))).toBe(TERMINAL);
    expect(rowOfItem(q, 'app-t', placed({ 'app-t': 'B' }))).toBe('app-t');
    expect(rowOfItem(q, 'app-t', placed({}, ['app-t']))).toBe('app-t');
    expect(rowOfItem(q, 'app-t', placed({}))).toBeNull();
    expect(rowOfItem(permission('app-t'), 'app-t', placed({}))).toBe('app-t'); // not a sheet item: its wire group
    // H8: a blocking task's mark by the same table, on the session its task asks from, as the copy's is placed offline
    const mark = { ...item('app-t', 'async_input', T), id: 'board:t7', sessionId: TERMINAL } as unknown as AttentionItem;
    expect(rowOfItem(mark, 'app-t', placed({ [TERMINAL]: 'A' }))).toBe(TERMINAL);
    expect(rowOfItem(mark, 'app-t', placed({ 'app-t': 'B' }))).toBe('app-t');
    expect(rowOfItem(mark, 'app-t', placed({}, ['app-t']))).toBe('app-t');
    expect(rowOfItem(mark, 'app-t', placed({}))).toBeNull();

    const l = lab();
    l.rosterIs(MINI);
    const terminal = sheet('app-t', TERMINAL, 'q1');
    const run = sheet('app-r', RUN, 'q1');
    const spawned = sheet('app-s', '5eed0000-0000-4000-8000-0000000000d1', 'q1');
    const unknown = sheet('app-u', '5eed0000-0000-4000-8000-0000000000e1', 'q1');
    l.rows.set(`${MINI}/${TERMINAL}`, 'A').set(`${MINI}/app-r`, 'B');
    l.held.add(`${MINI}/app-s`);
    l.listed([terminal, run, spawned, unknown], [unknown.id]);
    expect(sessions(l)).toEqual([[TERMINAL, [rewritten(terminal, TERMINAL)]], ['app-r', [run]], ['app-s', [spawned]]]);
    expect(l.attention.machine(MINI)!.unplaced).toEqual([unknown]);
    expect(l.said('remote.attention')).toEqual([{ machine: MINI, items: [rewritten(terminal, TERMINAL), run, spawned], greyed: false, reported: true }]); // a held item is said nowhere

    // the rows change: the held item is said once, under its row, with its silence
    l.rows.set(`${MINI}/app-u`, 'B');
    l.attention.rowsChanged();
    l.attention.rowsChanged();
    expect(l.said('attention.changed')).toEqual([{ appSessionId: 'app-u', items: [unknown] }]);
    expect(l.attention.machine(MINI)!.unplaced).toEqual([]);
    expect(l.attention.machine(MINI)!.silent.has(unknown.id)).toBe(true);
    expect(l.changes.slice(-2)).toEqual([{ machine: MINI, kind: 'session', app: 'app-u' }, { machine: MINI, kind: 'held' }]); // the held items moved too
  });

  it('says every row’s removals before any row’s additions, so no item is under two rows at once, also when a row gives one and takes another', () => {
    const l = lab();
    l.rosterIs(MINI);
    const OTHER = '5eed0000-0000-4000-8000-0000000000a2';
    l.rows.set(`${MINI}/app-x`, 'B').set(`${MINI}/${OTHER}`, 'A');
    // the machine lists both records' items under one app session (its index's join): q1 of TERMINAL, q2 of OTHER
    const q1 = sheet('app-x', TERMINAL, 'q1');
    const q2 = sheet('app-x', OTHER, 'q1');
    l.listed([q1, q2]);
    expect(sessions(l)).toEqual([['app-x', [q1]], [OTHER, [rewritten(q2, OTHER)]]]);
    // TERMINAL is listed as a terminal session and OTHER no longer is: app-x gives q1 to TERMINAL and takes q2 back
    l.rows.set(`${MINI}/${TERMINAL}`, 'A').delete(`${MINI}/${OTHER}`);
    const heard = l.changes.length;
    l.attention.rowsChanged();
    // the notifier hears each row once, at its final list: app-x not at its removal
    expect(l.changes.slice(heard)).toEqual([OTHER, 'app-x', TERMINAL].map((app) => ({ machine: MINI, kind: 'session', app })));
    const said = l.said('attention.changed') as Array<{ appSessionId: string; items: AttentionItem[] }>;
    expect(said.map((c) => [c.appSessionId, c.items.map((i) => i.id)])).toEqual([
      ['app-x', []],
      [OTHER, []],
      ['app-x', [q2.id]],
      [TERMINAL, [q1.id]],
    ]);
    // as a window applies them: at no step is an item under two rows
    const window = new Map<string, string[]>([['app-x', [q1.id]], [OTHER, [q2.id]]]);
    for (const c of said) {
      window.set(c.appSessionId, c.items.map((i) => i.id));
      const all = [...window.values()].flat();
      expect(new Set(all).size, JSON.stringify([...window])).toBe(all.length);
    }
    expect(sessions(l)).toEqual([[TERMINAL, [rewritten(q1, TERMINAL)]], ['app-x', [q2]]]);
  });

  // the question sheet's C8 (M4, N21): a moved conversation's item keeps its storage session's id and names its keeper
  it('draws an item of a record another session keeps on the keeper’s row where it is listed, and never on its id’s session’s (the question sheet’s C8, M4)', () => {
    const placed = (lanes: Record<string, 'A' | 'B'>, held: string[] = []) => ({ laneOf: (session: string) => lanes[session] ?? null, holds: (app: string) => held.includes(app) });
    const KEEPER = '5eed0000-0000-4000-8000-0000000000c8';
    const moved: AttentionItem = { ...sheet('app-t', TERMINAL, 'q1'), sessionId: KEEPER as never };
    expect(moved.id).toBe(`sheet:${TERMINAL}:q1`);
    expect(rowOfItem(moved, 'app-t', placed({ [TERMINAL]: 'A', [KEEPER]: 'A' }))).toBe(KEEPER);
    expect(rowOfItem(moved, 'app-t', placed({ [KEEPER]: 'A' }))).toBe(KEEPER);
    expect(rowOfItem(moved, 'app-t', placed({ 'app-t': 'B' }))).toBe('app-t'); // a MAWS-run keeper: the machine groups it under its app session
    expect(rowOfItem(moved, 'app-t', placed({}, ['app-t']))).toBe('app-t');
    // the keeper's row missing, the storage session's listed: held back, not drawn on the session that no longer keeps it
    expect(rowOfItem(moved, 'app-t', placed({ [TERMINAL]: 'A' }))).toBeNull();
    // and its own session's item, as before
    expect(rowOfItem(sheet('app-t', TERMINAL, 'q2'), 'app-t', placed({ [TERMINAL]: 'A' }))).toBe(TERMINAL);
  });
});

// RW10 G1 (docs/protocol/whose-session.md): a machine that says its terminal sessions' items too, each under the id its
// session is listed by, in groups named by the machine's own app session.
describe('a machine that says what its terminal sessions ask', () => {
  const E = '5eed0000-0000-4000-8000-0000000000e1';
  const P = 'app-p';
  const BOTH = ['rl2.executor.machine', 'rl2.feeds', 'rl2.whose-session', 'rl2.terminal-requests'];
  const raised = (request = 'toolu_1', kind: 'permission' | 'question' = 'permission'): AttentionItem => item(E, kind, T, { id: `lane-a:${E}:${request}` as AttentionItem['id'], request: { requestId: request as never, toolUseId: request as never, taskId: null, agentId: null } });
  const asks = () => {
    const l = lab();
    l.mini.peers = BOTH;
    l.rosterIs(MINI);
    return l;
  };
  const body = (l: ReturnType<typeof lab>, items: AttentionItem[]) => {
    const to = l.feed();
    to.sink.subbed('snapshot', { epoch: EPOCH, seq: 0 });
    to.sink.snapshot({ epoch: EPOCH, seq: 0 }, { items, silent: [], terminal: true, launches: {}, groups: Object.fromEntries(items.map((one) => [one.id, P])) });
  };

  it('does not report an empty roster as an all-clear while sminos coverage is missing', () => {
    const l = asks();
    l.mini.peers = [...BOTH, 'rl2.ready-mark', 'rl2.terminal-coverage'];
    body(l, []);
    const report = () => l.said('remote.attention').at(-1)?.reported;
    expect(report()).toBeUndefined();
    const { sink } = l.feed();
    sink.ready!({ epoch: EPOCH, seq: 0 }, []);
    expect(report()).toBe(true);
    sink.paused('service');
    expect(report()).toBeUndefined();
    sink.ready!({ epoch: EPOCH, seq: 0 }, []);
    expect(report()).toBe(true);
  });

  it('puts each under its session, and takes it away by its group', () => {
    const l = asks();
    body(l, [raised()]);
    expect(l.said('remote.attention').at(-1)).toMatchObject({ items: [raised()], reported: true });
    expect([...l.attention.machine(MINI)!.sessions]).toEqual([[E, [raised()]]]);
    l.feed().sink.event({ epoch: EPOCH, seq: 1 }, { appSessionId: P, items: [raised('toolu_1'), raised('toolu_2', 'question')], silent: [], launches: {} });
    expect(l.said('attention.changed').at(-1)).toEqual({ appSessionId: E, items: [raised('toolu_1'), raised('toolu_2', 'question')] });
    l.feed().sink.event({ epoch: EPOCH, seq: 2 }, { appSessionId: P, items: [], silent: [], launches: {} });
    expect(l.said('attention.changed').at(-1)).toEqual({ appSessionId: E, items: [] });
  });

  // the group is what a change replaces; its app session may have been another terminal's before, closed to this person
  it('goes by the session each item names, not by its group, for what is closed to this person', async () => {
    const l = asks();
    const [other, gone] = ['5eed0000-0000-4000-8000-0000000000e2', '5eed0000-0000-4000-8000-0000000000e3'];
    const of = (session: string) => ({ ...raised(), id: `lane-a:${session}:toolu_1` as AttentionItem['id'], appSessionId: session as AttentionItem['appSessionId'], sessionId: session });
    body(l, []);
    for (const session of [P, gone]) {
      ownerOf(l.mini).view({ session, first: () => true, changed: () => {} }).subscribe({ session: { lane: 'B', id: session }, view: 'full', cursor: null }, { subbed() {}, snapshot() {}, event() {}, paused() {}, resumed() {}, ended() {} });
      const { sink } = l.mini.open().at(-1)!;
      sink.subbed('snapshot', { epoch: 'L1', seq: 0 });
      sink.snapshot({ epoch: 'L1', seq: 0 }, {});
      sink.ended('grade');
    }
    await Promise.resolve();
    l.feed().sink.event({ epoch: EPOCH, seq: 1 }, { appSessionId: P, items: [of(other), of(gone)], silent: [], launches: {} });
    expect([...l.attention.machine(MINI)!.sessions.keys()]).toEqual([other]);
    expect(l.attention.machine(MINI)!.unplaced).toEqual([]);
  });

  it('reads what one asks of the machine by its group, once for a press, and has no such request once it is answered', async () => {
    const l = asks();
    body(l, [raised()]);
    const event = laneAEntryOf(E as never, { session: E, mac: 'm', request: 'toolu_1', tool: 'Bash', input: { command: 'ls' } }, T).request;
    const said = { event, asked: { tool: 'Bash', launch: 'L1', inputSha256: 'a'.repeat(64) } };
    l.mini.answers.set('attention.request', () => ({ ok: true, output: said }));
    const read = (kept?: 'kept') => l.attention.terminalRequest(MINI, E, 'toolu_1', kept);
    expect(await read()).toMatchObject({ ok: true, value: said });
    expect(await read('kept')).toMatchObject({ ok: true, value: said });
    expect(l.mini.calls).toEqual([{ name: 'attention.request', input: { appSessionId: P, requestId: 'toolu_1' } }]);
    await read();
    expect(l.mini.calls).toHaveLength(2);
    expect(l.attention.terminalRequest(MINI, E, 'toolu_9')).toBeNull();
    l.feed().sink.event({ epoch: EPOCH, seq: 1 }, { appSessionId: P, items: [], silent: [], launches: {} });
    expect(read()).toBeNull();
  });

  it('has reported only while its feed speaks on the channel that is up: not from a drop, nor while the feed alone stalls', () => {
    const l = asks();
    expect(l.said('remote.attention').at(-1)?.reported).toBeUndefined();
    body(l, []);
    expect(l.said('remote.attention').at(-1)).toMatchObject({ reported: true });
    l.feed().sink.ended('unavailable');
    expect(l.said('remote.attention').at(-1)?.reported).toBeUndefined();
    vi.advanceTimersByTime(1000);
    body(l, []);
    expect(l.said('remote.attention').at(-1)).toMatchObject({ reported: true });
    l.mini.lose();
    expect(l.said('remote.attention').at(-1)?.reported).toBeUndefined();
    l.mini.relink();
    expect(l.said('remote.attention').at(-1)?.reported, 'the link alone says nothing of what waits').toBeUndefined();
    body(l, []);
    expect(l.said('remote.attention').at(-1)).toMatchObject({ reported: true });
  });
});
