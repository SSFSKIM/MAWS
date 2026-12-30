// RW10 G13 (docs/doperpowers/specs/2026-12-30-rw10-g13-first-answer-design.md): a stream whose reader takes bounded
// openings, against a scripted engine host: what is asked, what an answer replaces, the rows and the tally beside it, and
// an engine host of a build that knows none of it. What the answers hold is the engine host's (light-launch.test.ts).
import { describe, expect, it, vi } from 'vitest';
import type { SessionEvent } from '../graph/events';
import type { OpeningAnswer } from '../ipc/schema/session';
import { SessionStreams, type OpenStream, type StreamMode, type StreamPosition, type StreamSink } from './stream-catchup';

const APP = 'app-1';
const T0 = Date.parse('2026-12-30T00:00:00.000Z');
const at = (n: number) => new Date(T0 + n * 1000).toISOString();
const event = (seq: number, launch = 'launch-1') => ({ id: `${APP}:${launch}:${seq}:0`, seq, at: at(seq), kind: 'session.state' }) as unknown as SessionEvent;
const row = (n: number, bytes = 10) => ({ id: `${APP}:side:${n}`, seq: null, at: at(n), kind: 'x', text: 'r'.repeat(bytes) }) as unknown as SessionEvent;
const tally = (prompts: number, launchId = 'launch-1') => ({ launchId, prompts });

function script() {
  const host = { launch: 'launch-1', first: true, opening: true, rows: [] as SessionEvent[], tally: tally(1) as unknown, answer: null as Partial<OpeningAnswer> | null };
  const asked: Record<string, unknown>[] = [];
  const told: [string, unknown?][] = [];
  const subs: [StreamMode, StreamPosition][] = [];
  const sink: StreamSink = {
    ended: false,
    backlog: 0,
    subbed: (mode, place) => void (subs.push([mode, place]), told.push(['subbed', mode])),
    snap: (_at, values, kind) => void told.push([kind, values]),
    ev: (_at, one) => void told.push(['ev', one.seq]),
    opening: (_at, state, opening) => void told.push(['opening', { state, opening }]),
    tell: (opening) => void told.push(['tell', opening]),
    paused() {},
    resumed() {},
    ready: (_at, unknown) => void told.push(['ready', unknown]),
    end: (reason) => void told.push(['end', reason]),
  };
  const streams = new SessionStreams({
    available: true,
    log() {},
    opens: () => host.opening,
    firsts: () => host.first,
    async read(name, input) {
      const ok = (value: unknown) => ({ ok: true as const, value });
      if (name === 'session.status') return ok({ appSessionId: APP, launchId: host.launch });
      if (name === 'session.events') return ok({ events: [event(1), event(2)], lastSeq: 2, complete: true });
      if (name === 'session.appEvents') return ok({ events: host.rows });
      if (name === 'session.tally') return host.tally === undefined ? { ok: false } : ok({ tally: host.tally });
      if (name === 'session.pendingItems') return ok({ items: [] });
      if (name !== 'session.opening') return ok({});
      asked.push(input);
      return ok({ opening: { launchId: host.launch, events: [event(5), event(90), event(100)], light: [], lastSeq: 100, lastIdx: 0, lightThrough: null, ...(input.first === true && { kind: 'first', build: 'b1', from: { seq: 90, idx: 0 }, short: {} }), ...host.answer } });
    },
  });
  const open = (more: Partial<OpenStream> = {}) => streams.openStream({ app: APP, cursor: null, view: 'full', from: 'start', light: true, first: true, ...more }, sink);
  const opened = () => told.flatMap(([name, value]) => (name === 'opening' ? [value as { state: Record<string, unknown>; opening: OpeningAnswer }] : []));
  const ready = async (n = 1) => vi.waitFor(() => expect(told.filter(([name]) => name === 'ready')).toHaveLength(n));
  return { host, asked, told, subs, streams, open, opened, ready };
}

describe('a stream whose reader takes first answers', () => {
  it('asks for one, and gives the tally and the app’s rows from its first whole event on', async () => {
    const s = script();
    s.host.rows = [row(10), row(89), row(90), row(95)];
    s.open();
    await s.ready();
    expect(s.asked).toEqual([{ appSessionId: APP, first: true }]);
    const { state, opening } = s.opened()[0]!;
    expect(opening.kind).toBe('first');
    expect((state.rows as SessionEvent[]).map((one) => one.at)).toEqual([at(90), at(95)]);
    expect(state.tally).toEqual(tally(1));
  });

  it('gives no more of the rows than its share, the newest', async () => {
    const s = script();
    s.host.rows = Array.from({ length: 10 }, (_, n) => row(90 + n, 10_000));
    s.open();
    await s.ready();
    const rows = s.opened()[0]!.state.rows as SessionEvent[];
    expect(rows.map((one) => one.at)).toEqual([94, 95, 96, 97, 98, 99].map(at));
    s.host.rows.push(row(100, 10));
    s.streams.rowsChanged(APP);
    await vi.waitFor(() => expect(s.told.at(-1)![0]).toBe('rows'));
    expect((s.told.at(-1)![1] as { rows: SessionEvent[] }).rows.map((one) => one.at)).toEqual([94, 95, 96, 97, 98, 99, 100].map(at));
  });

  it('gives a reader that asks for none all of the rows, and no tally, ever', async () => {
    const s = script();
    s.host.rows = [row(10), row(95)];
    s.open({ first: false });
    await s.ready();
    expect(s.asked).toEqual([{ appSessionId: APP }]);
    expect(s.opened()[0]!.state.rows).toHaveLength(2);
    s.streams.liveEvent('session.tally', { appSessionId: APP, tally: tally(2) });
    expect(JSON.stringify(s.told)).not.toContain('tally');
  });

  it('follows the tally of its launch, and says it as unknown to nobody', async () => {
    const s = script();
    s.host.tally = undefined;
    s.open();
    await s.ready();
    expect(s.told.at(-1)).toEqual(['ready', []]);
    s.streams.liveEvent('session.tally', { appSessionId: APP, tally: tally(2, 'launch-0') });
    s.streams.liveEvent('session.tally', { appSessionId: APP, tally: tally(3) });
    expect(s.told.filter(([name]) => name === 'tally')).toEqual([['tally', { tally: tally(3) }]]);
  });

  it('says the build that gave the reader its place, and starts it over where the answer replaces what it holds', async () => {
    const s = script();
    s.open({ cursor: { epoch: 'launch-1', seq: 7, idx: 0 }, build: 'b0' });
    await s.ready();
    expect(s.asked).toEqual([{ appSessionId: APP, first: true, build: 'b0', after: { launchId: 'launch-1', seq: 7, idx: 0 } }]);
    expect(s.subs).toEqual([['snapshot', { epoch: 'launch-1', seq: 100, idx: 0 }]]);
    // the next ask names the build that answered
    s.host.answer = { kind: 'after', from: undefined, short: undefined, after: { seq: 100, idx: 0 }, events: [event(101)], lastSeq: 101 };
    s.streams.relinked();
    await s.ready(2);
    expect(s.asked[1]).toEqual({ appSessionId: APP, first: true, build: 'b1', after: { launchId: 'launch-1', seq: 100, idx: 0 } });
    expect(s.told.filter(([name]) => name === 'ev')).toEqual([['ev', 101]]);
    expect(s.subs).toHaveLength(1);
  });

  it('bounds the rows as before where it only goes on', async () => {
    const s = script();
    s.host.rows = [row(10), row(95)];
    s.open();
    await s.ready();
    s.host.answer = { kind: 'after', from: undefined, short: undefined, after: { seq: 100, idx: 0 }, events: [], lastSeq: 100 };
    s.streams.relinked();
    await s.ready(2);
    const state = s.told.filter(([name]) => name === 'state').at(-1)![1] as { rows: SessionEvent[] };
    expect(state.rows.map((one) => one.at)).toEqual([at(95)]);
  });

  for (const older of ['light', 'none'] as const) {
    it(`starts over on an engine host that knows nothing of it (${older}), at a return and at an opening with a place`, async () => {
      const back = (s: ReturnType<typeof script>) => Object.assign(s.host, { first: false, opening: older === 'light' });
      const s = script();
      s.open();
      await s.ready();
      back(s);
      s.streams.relinked();
      await s.ready(2);
      expect(s.subs.at(-1)![0]).toBe('snapshot');
      if (older === 'light') expect(s.asked.at(-1)).toEqual({ appSessionId: APP });
      else expect(s.told.filter(([name]) => name === 'ev')).toEqual([['ev', 1], ['ev', 2]]);

      const again = script();
      back(again);
      again.open({ cursor: { epoch: 'launch-1', seq: 2, idx: 0 }, build: 'b1' });
      await again.ready();
      expect(again.subs[0]![0]).toBe('snapshot');
      if (older === 'light') expect(again.asked).toEqual([{ appSessionId: APP }]);
      else expect(again.told.filter(([name]) => name === 'ev')).toHaveLength(2);
    });
  }

  it('goes on from a place no build is named for, as an older reader’s', async () => {
    const s = script();
    s.host.first = false;
    s.open({ first: false, cursor: { epoch: 'launch-1', seq: 7, idx: 0 } });
    await s.ready();
    expect(s.asked).toEqual([{ appSessionId: APP, after: { launchId: 'launch-1', seq: 7, idx: 0 } }]);
  });
});

describe('a launch asked for at its place in the stream', () => {
  it('is bounded where that is asked, with the tally after it and its changes from then on', async () => {
    const s = script();
    const handle = s.open({ light: false, first: false, from: 'now' });
    await s.ready();
    s.told.length = 0;
    expect(await s.streams.ask(handle, true)).toBe(true);
    s.streams.liveEvent('session.tally', { appSessionId: APP, tally: tally(2) });
    expect(s.asked).toEqual([{ appSessionId: APP, first: true }]);
    expect(s.told.map(([name]) => name)).toEqual(['tell', 'tally', 'tally']);
    expect(await s.streams.ask(handle)).toBe(true);
    expect(s.asked.at(-1)).toEqual({ appSessionId: APP });
  });
});
