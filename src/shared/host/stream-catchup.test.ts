// P5 O7 M8 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, M8 *Operations and panel events*): a `panels`
// stream's notices at their two boundaries, against a scripted engine host: they never grow the reader's unsent stream
// past the backlog bound (the stream ends `behind`, and the device asks `session.operations` for what it missed), and a
// side log read for one launch is never published under another. The parts themselves are proved end to end at the
// endpoint (test/endpoint/subscriptions-b.test.ts).
import { describe, expect, it, vi } from 'vitest';
import type { SessionEvent } from '../graph/events';
import { FakeEngineHost } from '../../../test/mawsd/fake-engine-host';
import { BACKLOG_BYTES, SessionStreams, type StreamRead, type StreamSink } from './stream-catchup';

const APP = 'app-1';
const operation = (opId: string, command = 'session.reloadPlugins') => ({ appSessionId: APP, opId, command, late: false, outcome: { ok: true, value: null } });

function scripted(options: { side?: 'held'; light?: true } = {}) {
  let launch = 'launch-1';
  const snaps: Array<{ epoch: string; values: Record<string, unknown>; kind: string }> = [];
  const ends: string[] = [];
  /** RW4: what the sink was told in order, each snapshot by its kind. */
  const told: string[] = [];
  const failing = new Set<string>();
  let backlog = 0;
  const sides: Array<(answer: { ok: true; value: unknown }) => void> = [];
  const held: Array<() => void> = [];
  let holdQueue = false;
  const sink: StreamSink = {
    get ended() {
      return ends.length > 0;
    },
    get backlog() {
      return backlog;
    },
    subbed() {},
    snap(at, values, kind) {
      snaps.push({ epoch: at.epoch, values, kind });
      told.push(kind);
    },
    ev() {},
    paused() {},
    resumed() {},
    ready: (_at, unknown) => void told.push(['ready', ...unknown.map((part) => `-${part}`)].join(' ')),
    stalled: () => void told.push('stalled'),
    end(reason) {
      ends.push(reason);
    },
  };
  const read: StreamRead = async (name) => {
    if (failing.has(name)) return { ok: false };
    if (name === 'session.status') return { ok: true, value: { appSessionId: APP, launchId: launch, engineSessionId: 'eng-1', taskListId: 'eng-1' } };
    if (name === 'session.events') return { ok: true, value: { events: [], lastSeq: 0, complete: true } };
    if (name === 'side.question.list' && options.side === 'held') return new Promise((resolve) => sides.push(resolve));
    if (name === 'session.queue.list' && holdQueue) await new Promise<void>((resolve) => held.push(resolve));
    return { ok: true, value: name === 'session.pendingItems' ? { items: [] } : {} };
  };
  const streams = new SessionStreams({ available: true, panels: true, log() {}, read, opens: () => true });
  return {
    streams,
    snaps,
    ends,
    told,
    failing,
    sides,
    open: () => streams.openStream({ app: APP, cursor: null, view: 'full', from: 'start', light: options.light }, sink),
    backlog: (bytes: number) => void (backlog = bytes),
    launch: (id: string) => void (launch = id),
    holdQueue: () => void (holdQueue = true),
    holding: () => held.length,
    releaseQueue: () => {
      holdQueue = false;
      for (const go of held.splice(0)) go();
    },
  };
}

describe('a panels stream’s notices and the backlog bound', () => {
  it('ends `behind` rather than queue a notice past the bound, and queues nothing more', async () => {
    const s = scripted();
    s.open();
    await vi.waitFor(() => expect(s.snaps).toHaveLength(1));
    s.backlog(BACKLOG_BYTES + 1);
    s.streams.liveEvent('session.operation', operation('op-1'));
    s.streams.liveEvent('fs.workflowChanged', { appSessionId: APP, runId: 'run-1' });
    expect(s.ends).toEqual(['behind']);
    expect(s.snaps).toHaveLength(1);
  });

  it('ends `behind` when the notices held through an opening pass the bound, and sends none of them', async () => {
    const s = scripted();
    s.holdQueue();
    s.open();
    const big = 'x'.repeat(64 * 1024);
    for (let i = 0; i < Math.ceil(BACKLOG_BYTES / (64 * 1024)) + 1; i++) s.streams.liveEvent('session.operation', { ...operation(`op-${i}`), outcome: { ok: true, value: { title: big } } });
    expect(s.ends).toEqual(['behind']);
    s.releaseQueue();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(s.snaps).toEqual([]);
  });
});

describe('a panels stream’s side log read', () => {
  it('never publishes a read made for one launch under the next', async () => {
    const s = scripted({ side: 'held' });
    s.open();
    await vi.waitFor(() => expect(s.snaps).toHaveLength(1));
    s.streams.liveEvent('session.operation', operation('op-side', 'session.sideQuestion'));
    await vi.waitFor(() => expect(s.sides).toHaveLength(1));
    s.launch('launch-2');
    s.streams.liveEvent('session.status', { appSessionId: APP, status: { appSessionId: APP, launchId: 'launch-2', engineSessionId: 'eng-1', taskListId: 'eng-1' } });
    await vi.waitFor(() => expect(s.snaps.some((x) => x.epoch === 'launch-2' && x.kind === 'state')).toBe(true));
    s.sides[0]({ ok: true, value: { exchanges: [{ id: 'old-exchange' }] } });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(s.snaps.filter((x) => 'side' in x.values)).toEqual([]);
  });
});

it('streams the launch from its first row even before a disk transcript is bound', async () => {
  const host = new FakeEngineHost();
  host.add(APP);
  const first = host.row(APP, 2, { live: false });
  // session.events with no cursor asks for history before the launch too. The host cannot place that seam yet.
  const read: StreamRead = async (name, input) => name === 'session.events' && input.afterSeq === null ? { ok: false } : host.answer(name, input);
  const sent: string[] = [];
  const sink: StreamSink = { ended: false, backlog: 0, subbed() {}, snap() {}, ev: (_at, event) => void sent.push(event.id), paused() {}, resumed() {}, end() {} };
  const streams = new SessionStreams({ available: true, log() {}, read });
  streams.openStream({ app: APP, cursor: null, view: 'full', from: 'start' }, sink);
  await vi.waitFor(() => expect(sent).toEqual(first.map((event) => event.id)));
  const more = host.row(APP, 1);
  streams.liveEvent('session.eventBatch', { appSessionId: APP, events: more });
  expect(sent).toEqual([...first, ...more].map((event) => event.id));
});

// One journal row yields several events, and a live batch may cut it.
describe('a stream whose link drops between two events of one row', () => {
  it('sends the row’s other events once the link is back, each event once', async () => {
    const host = new FakeEngineHost();
    host.add(APP);
    const first = host.row(APP, 1); // read from the journal at the opening
    const sent: string[] = [];
    const sink: StreamSink = { ended: false, backlog: 0, subbed() {}, snap() {}, ev: (_at, event) => void sent.push(event.id), paused() {}, resumed() {}, end() {} };
    const streams = new SessionStreams({ available: true, log() {}, read: async (name, input) => host.answer(name, input) });
    streams.openStream({ app: APP, cursor: null, view: 'full', from: 'start' }, sink);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    const cut = host.row(APP, 3, { live: false });
    streams.liveEvent('session.eventBatch', { appSessionId: APP, events: cut.slice(0, 1) }); // the rest went with the link
    streams.relinked();
    const all = [...first, ...cut].map((event) => event.id);
    await vi.waitFor(() => expect(sent).toHaveLength(all.length));
    expect(sent).toEqual(all);
  });
});

describe('a launch told as one opening (RW5)', () => {
  it('goes on event by event where its start was told so, however much is left of it', async () => {
    const host = new FakeEngineHost();
    host.add(APP);
    const all = Array.from({ length: 1100 }, () => host.row(APP, 1, { live: false })).flat();
    const sent: string[] = [];
    const openings: unknown[] = [];
    const sink: StreamSink = { ended: false, backlog: 0, subbed() {}, snap() {}, opening: (_at, _state, opening) => void openings.push(opening), ev: (_at, event) => void sent.push(event.id), paused() {}, resumed() {}, end() {} };
    // The launch is past what one opening carries; what is left of it after a page is not
    const read: StreamRead = async (name, input) => (name === 'session.opening' && !('after' in input) ? { ok: true, value: { opening: null } } : host.answer(name, input));
    new SessionStreams({ available: true, log() {}, read, opens: () => true }).openStream({ app: APP, cursor: null, view: 'full', from: 'start', light: true }, sink);
    await vi.waitFor(() => expect(sent).toHaveLength(all.length));
    expect(sent).toEqual(all.map((event) => event.id));
    expect(openings).toEqual([]);
  });

  // Alone here: a return from a cursor went event by event however large, a round trip for each window of a paced channel
  it('goes on from a cursor event by event while that is little, in one once it is much', async () => {
    const host = new FakeEngineHost();
    host.add(APP);
    const row = (text: string) => {
      const s = host.session(APP);
      const event = { ...host.event(s, s.rows.length + 1, 0), kind: 'notice.posted', level: 'info', key: 'k', text } as unknown as SessionEvent;
      s.rows.push([event]);
      return event.id;
    };
    row('before');
    const { launchId } = host.status(host.session(APP)) as { launchId: string };
    const back = async () => {
      const told: string[] = [];
      const sink: StreamSink = { ended: false, backlog: 0, subbed: (mode) => void told.push(mode), snap() {}, opening: (_at, _state, { events }) => void told.push(`in one: ${events.map(({ id }) => id).join()}`), ev: (_at, event) => void told.push(event.id), ready: () => void told.push('ready'), paused() {}, resumed() {}, end() {} };
      new SessionStreams({ available: true, log() {}, read: async (name, input) => host.answer(name, input), opens: () => true, inOneBytes: 2_000 }).openStream({ app: APP, cursor: { epoch: launchId, seq: 1, idx: 0 }, view: 'full', from: 'start', light: true }, sink);
      await vi.waitFor(() => expect(told).toContain('ready'));
      return told;
    };
    const first = row('a little');
    expect(await back()).toEqual(['replay', first, 'ready']);
    const more = row('x'.repeat(2_000));
    expect(await back()).toEqual(['snapshot', `in one: ${first},${more}`, 'ready']);
  });

  it('lets what came while it was read for a window go in its order, the last of the old launch before a new one', async () => {
    const host = new FakeEngineHost();
    host.add(APP);
    const row = () => { // a kind the light form knows
      const s = host.session(APP);
      const event = { ...host.event(s, s.rows.length + 1, 0), kind: 'notice.posted', level: 'info', key: 'k', text: 'a row' } as unknown as SessionEvent;
      s.rows.push([event]);
      return event;
    };
    row();
    const told: string[] = [];
    const sink: StreamSink = { ended: false, backlog: 0, subbed() {}, snap: (_at, _values, kind) => void told.push(kind), tell: (opening) => void told.push(`to ${opening.lastSeq}`), ev: (_at, event) => void told.push(event.id), paused() {}, resumed() {}, end() {} };
    let answer = () => {};
    const read: StreamRead = async (name, input) => {
      const value = host.answer(name, input);
      if (name === 'session.opening') await new Promise<void>((resolve) => (answer = resolve));
      return value;
    };
    const streams = new SessionStreams({ available: true, log() {}, read, opens: () => true });
    const stream = streams.openStream({ app: APP, cursor: null, view: 'full', from: 'now' }, sink);
    await vi.waitFor(() => expect(told).toEqual(['state']));
    await new Promise((resolve) => setTimeout(resolve, 0)); // its opening is over
    const asked = streams.ask(stream);
    const last = row();
    streams.liveEvent('session.eventBatch', { appSessionId: APP, events: [last] });
    streams.liveEvent('session.queue', { appSessionId: APP, entries: [] });
    host.relaunch(APP);
    streams.liveEvent('session.status', { appSessionId: APP, status: host.status(host.session(APP)) });
    answer();
    expect(await asked).toBe(true);
    await vi.waitFor(() => expect(told).toEqual(['state', 'to 1', last.id, 'queue', 'state']));
  });
});

describe('a stream’s ready mark (RW4)', () => {
  it('names the app’s own rows of a light stream while they can’t be read, when they change too (RW5)', async () => {
    const s = scripted({ light: true });
    s.failing.add('session.appEvents');
    s.open();
    await vi.waitFor(() => expect(s.told).toEqual(['state', 'ready -rows']));
    s.failing.clear();
    s.streams.rowsChanged(APP);
    await vi.waitFor(() => expect(s.told.slice(2)).toEqual(['rows', 'ready']));
    s.failing.add('session.appEvents');
    s.streams.rowsChanged(APP);
    await vi.waitFor(() => expect(s.told.slice(4)).toEqual(['ready -rows']));
  });

  it('comes once at the end of an opening, after a part that changed during it, and once at the end of a catch-up that found nothing', async () => {
    const s = scripted();
    s.holdQueue();
    s.open();
    await new Promise((resolve) => setTimeout(resolve, 10));
    s.streams.liveEvent('session.brokerItems', { appSessionId: APP, items: [{ id: 'waiting' }] });
    expect(s.told).toEqual([]);
    s.releaseQueue();
    await vi.waitFor(() => expect(s.told).toEqual(['state', 'pendingItems', 'ready']));
    // The link drops and streams again with nothing new: what vouched for the view is gone at once, and comes back.
    s.streams.unlinked();
    s.streams.liveEvent('session.queue', { appSessionId: APP, entries: [] });
    expect(s.told.slice(3)).toEqual(['stalled', 'queue']);
    s.streams.relinked();
    await vi.waitFor(() => expect(s.told.slice(5)).toEqual(['state', 'ready']));
  });

  it('names a part of the state that can’t be read, and comes again without it once that part is known', async () => {
    const s = scripted();
    s.failing.add('session.queue.list');
    s.open();
    await vi.waitFor(() => expect(s.told).toEqual(['state', 'ready -queue']));
    s.streams.liveEvent('session.queue', { appSessionId: APP, entries: [] });
    expect(s.told.slice(2)).toEqual(['queue', 'ready']);
  });

  it('drops what a later read of such a part brings when the session has said it meanwhile', async () => {
    const s = scripted();
    s.failing.add('session.queue.list');
    s.open();
    await vi.waitFor(() => expect(s.told).toEqual(['state', 'ready -queue']));
    s.failing.clear();
    s.holdQueue();
    await vi.waitFor(() => expect(s.holding()).toBe(1), { timeout: 3000 });
    s.streams.liveEvent('session.queue', { appSessionId: APP, entries: [] });
    s.releaseQueue();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(s.told.slice(2)).toEqual(['queue', 'ready']);
  });
});
