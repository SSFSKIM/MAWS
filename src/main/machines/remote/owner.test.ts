// The owner above a link (RW4): what a view's state says at each thing that can happen to it, and when what waits to be
// asked again goes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeLink } from '../../../../test/lane-b/fake-link';
import { GRADE_TRIES, ownerOf } from './owner';
import type { SubscriptionSink } from './subs';

const AT = { epoch: 'L1', seq: 1, idx: 0 };
const silent: SubscriptionSink = { subbed() {}, snapshot() {}, event() {}, paused() {}, resumed() {}, ended() {} };

function open(peers: string[] = ['rl2.ready-mark']) {
  const link = new FakeLink();
  link.peers = peers;
  const changed = vi.fn();
  const view = ownerOf(link).view({ session: 'app-1', first: () => true, changed });
  const subscribe = () => {
    view.subscribe({ session: { lane: 'B', id: 'app-1' } }, silent);
    return link.subs.at(-1)!.sink;
  };
  return { link, view, changed, subscribe };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('a view', () => {
  it('is current only on its mark, and last known the moment its channel, its service or its subscription goes', () => {
    const { link, view, changed, subscribe } = open();
    expect(view.state()).toMatchObject({ state: 'unknown', reason: null });
    const sink = subscribe();
    sink.subbed('snapshot', AT);
    sink.snapshot(AT, {});
    sink.event(AT, {});
    expect(view.state()).toMatchObject({ state: 'catching-up' });
    sink.ready!(AT, ['catalog']);
    expect(view.state()).toEqual({ state: 'current', reason: null, missing: ['catalog'], verifies: true });
    changed.mockClear();
    link.lose(); // within the grace: the link still reads up
    expect(link.state()).toBe('up');
    expect(view.state()).toMatchObject({ state: 'last-known', reason: 'route' });
    expect(changed).toHaveBeenCalledTimes(1);
    link.relink();
    sink.subbed('replay', AT);
    expect(view.state()).toMatchObject({ state: 'catching-up' });
    sink.ready!(AT, []);
    sink.paused('service');
    expect(view.state()).toMatchObject({ state: 'last-known', reason: 'service' });
    sink.ready!(AT, []); // the service is back: its mark says so
    expect(view.state()).toMatchObject({ state: 'current', missing: [] });
    sink.ended('unavailable', 'not-running');
    expect(view.state()).toMatchObject({ state: 'last-known', reason: 'not-running' });
    // the next subscription: what the last one still says moves nothing
    subscribe();
    sink.ready!(AT, []);
    expect(view.state()).toMatchObject({ state: 'last-known', reason: 'not-running' });
  });

  it('holds nothing once access is taken away, and gives out no read of the session until it is granted again', () => {
    const drawn = () => {
      const o = open();
      const sink = o.subscribe();
      sink.subbed('snapshot', AT);
      sink.snapshot(AT, {});
      sink.ready!(AT, []);
      return { ...o, sink, barred: () => ownerOf(o.link).barred('app-1') };
    };
    for (const reason of ['removed', 'grade', 'closed']) {
      const { view, sink, barred, subscribe, link } = drawn();
      sink.ended(reason);
      expect([reason, view.state().state, view.state().reason, barred(), ownerOf(link).barred('app-2')]).toEqual([reason, 'unknown', 'removed', true, false]);
      subscribe().subbed('snapshot', AT);
      expect(barred()).toBe(false);
    }
    // refused before it is granted, the machine may only not place the session yet: what is drawn stands until it says so again and again
    const { view, sink, barred, subscribe } = drawn();
    sink.ended('unavailable');
    for (let n = 1; n < GRADE_TRIES; n += 1) subscribe().ended('grade');
    expect([view.state().state, barred()]).toEqual(['last-known', false]);
    subscribe().ended('grade');
    expect([view.state().state, view.state().reason, barred()]).toEqual(['unknown', 'removed', true]);
    // never let in: there is nothing to take away
    const other = open();
    other.subscribe().ended('grade');
    expect(other.view.state()).toMatchObject({ state: 'unknown', reason: 'access' });
    // the link itself ended: every session of the machine, asked for or not
    const lost = drawn();
    lost.link.end('removed');
    expect(ownerOf(lost.link).barred('app-2')).toBe(true);
  });

  it('stops being current when this app lets its subscription go or opens another, until that one’s mark', () => {
    const { link, view, changed, subscribe } = open();
    const sink = subscribe();
    sink.subbed('snapshot', AT);
    sink.snapshot(AT, {});
    sink.ready!(AT, []);
    changed.mockClear();
    const next = view.subscribe({ session: { lane: 'B', id: 'app-1' } }, silent);
    expect(view.state()).toMatchObject({ state: 'last-known', reason: null });
    expect(changed).toHaveBeenCalledTimes(1);
    link.subs.at(-1)!.sink.subbed('snapshot', AT);
    link.subs.at(-1)!.sink.ready!(AT, []);
    next.close();
    expect(view.state()).toMatchObject({ state: 'last-known', reason: null });
  });

  it('stands stopped, on any machine, until the state that starts it again comes, not at the answer to its next subscription', () => {
    for (const peers of [['rl2.ready-mark'], []]) {
      const { view, subscribe } = open(peers);
      const sink = subscribe();
      sink.subbed('snapshot', AT);
      sink.snapshot(AT, {});
      sink.ended('unavailable');
      const next = subscribe();
      next.subbed('snapshot', AT);
      expect(view.state()).toMatchObject({ state: 'last-known', reason: 'ended' });
      next.snapshot(AT, {});
      expect(view.state().state).toBe(peers.length > 0 ? 'catching-up' : 'unverified');
    }
  });

  it('is on its way while a machine that just came back can’t say yet whose the session is, and stopped once it goes on so', () => {
    const { view, subscribe } = open();
    const sink = subscribe();
    sink.subbed('snapshot', AT);
    sink.snapshot(AT, {});
    sink.ready!(AT, []);
    for (let n = 1; n < GRADE_TRIES; n += 1) {
      subscribe().ended('unavailable');
      expect(view.state()).toMatchObject({ state: 'last-known', reason: null });
    }
    subscribe().ended('unavailable');
    expect(view.state()).toMatchObject({ state: 'last-known', reason: 'ended' });
    subscribe().subbed('snapshot', AT);
    expect(view.state()).toMatchObject({ reason: 'ended' });
  });

  it('is unverified, never current, on a machine that sends no mark, and unknown while nothing of it came', () => {
    const { link, view, subscribe } = open([]);
    const sink = subscribe();
    link.lose();
    expect(view.state()).toMatchObject({ state: 'unknown', reason: null });
    link.relink();
    sink.subbed('snapshot', AT);
    link.lose();
    expect(view.state()).toMatchObject({ state: 'unknown', reason: 'route' });
    link.relink();
    sink.subbed('snapshot', AT);
    sink.snapshot(AT, {});
    expect(view.state()).toMatchObject({ state: 'unverified', verifies: false });
    sink.ended('unavailable');
    expect(view.state()).toMatchObject({ state: 'last-known', reason: 'ended' });
  });
});

describe('a retry', () => {
  it('backs off while the link carries, polls nothing while it does not, and goes at once on the next channel, its backoff over', () => {
    const link = new FakeLink();
    const ran: string[] = [];
    const retry = (name: string, first: boolean) => {
      const mine = ownerOf(link).retry({ backoffMs: [1000, 30_000], first: () => first });
      const again = () => mine.later(() => (ran.push(name), again()));
      again();
      return mine;
    };
    retry('behind', false);
    const shown = retry('shown', true);
    vi.advanceTimersByTime(1000);
    vi.advanceTimersByTime(1999);
    expect(ran.splice(0)).toEqual(['behind', 'shown']);
    vi.advanceTimersByTime(1);
    expect(ran.splice(0)).toEqual(['behind', 'shown']);
    link.set('down');
    vi.advanceTimersByTime(4000); // what was waiting already asks once more
    ran.length = 0;
    vi.advanceTimersByTime(600_000);
    expect(ran).toEqual([]);
    link.set('up');
    expect(ran.splice(0)).toEqual(['shown', 'behind']);
    vi.advanceTimersByTime(1000);
    expect(ran.splice(0).sort()).toEqual(['behind', 'shown']);
    shown.stop();
    link.relink();
    expect(ran).toEqual(['behind']);
  });
});

describe('the machine', () => {
  it('reconnects for a minute after it was up, then is offline, told once each', () => {
    const link = new FakeLink();
    const owner = ownerOf(link);
    const phases: string[] = [];
    owner.onPhase((phase) => phases.push(phase));
    link.set('down');
    vi.advanceTimersByTime(60_000);
    link.set('up');
    expect([phases, owner.ups()]).toEqual([['reconnecting', 'offline', 'up'], 2]);
  });
});
