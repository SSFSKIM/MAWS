// RW10 G3 (docs/protocol/session-summaries.md): what main holds and says of the summaries another machine's feed carries.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EventPayload } from '@shared/ipc/schema';
import { validateEventPayload } from '@shared/ipc/validate';
import type { MachineRef } from '@shared/machine/ref';
import { UNSAID, type SummaryRow } from '@shared/sessions/summary';
import { FakeLink, MINI } from '../../../test/lane-b/fake-link';
import { ownerOf } from '../machines/remote/owner';
import { createRemoteSummaries, type SummariesChange } from './remote-summaries';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const AT = '2026-12-30T10:00:00.000Z';
const LATER = '2026-12-30T10:01:00.000Z';
const says = (line: string) => ({ says: { activity: null, line } });

function lab(peers = ['rl2.feeds', 'rl2.summaries']) {
  const links = new Map<MachineRef, FakeLink>();
  const add = () => {
    const link = new FakeLink(MINI);
    link.peers = peers;
    links.set(MINI, link);
    return link;
  };
  add();
  const roster = new Set<(machines: readonly MachineRef[]) => void>();
  const said: EventPayload<'remote.summaries'>[] = [];
  const changes: SummariesChange[] = [];
  const summaries = createRemoteSummaries({
    remote: (machine) => links.get(machine) ?? null,
    onRemote: (listener) => (roster.add(listener), () => void roster.delete(listener)),
    emit: (_machine, name, payload) => {
      const checked = validateEventPayload(name, payload);
      if (!checked.ok) throw new Error(`invalid ${name}: ${JSON.stringify(checked.issues)}`);
      said.push(payload as never);
    },
    timing: { feedRetryMs: [1000, 30_000] },
    log: () => {},
  });
  summaries.onChange((change) => void changes.push(change));
  const link = () => links.get(MINI)!;
  const feed = () => link().open().find((s) => s.request.feed === 'summaries');
  let seq = 0;
  return {
    link, add, said, changes, summaries, feed,
    rosterIs: (...machines: MachineRef[]) => roster.forEach((listener) => listener(machines)),
    snapshot(sessions: SummaryRow[], at = AT) {
      seq = 0;
      feed()!.sink.subbed('snapshot', { epoch: 'e', seq: 0 });
      feed()!.sink.snapshot({ epoch: 'e', seq: 0 }, { at, sessions });
    },
    change: (body: unknown) => feed()!.sink.event({ epoch: 'e', seq: (seq += 1) }, body),
  };
}

describe('the summaries of another machine', () => {
  it('are asked for once of a machine that has them, said whole, and then a part at a time', () => {
    const l = lab();
    l.rosterIs(MINI);
    l.rosterIs(MINI);
    expect(l.link().subs.map((s) => s.request)).toEqual([{ feed: 'summaries' }]);
    l.snapshot([{ session: 'app-1', ...says('one') }, { session: 'eng-2', lane: 'A', context: 40 }]);
    expect(l.said).toEqual([{ machine: MINI, current: true, at: AT, whole: true, sessions: [{ appSessionId: 'app-1', ...UNSAID, ...says('one') }, { appSessionId: 'eng-2', ...UNSAID, context: 40 }], gone: [] }]);
    l.change({ at: LATER, sessions: [{ session: 'app-1', context: 12 }], gone: ['eng-2'] });
    expect(l.said.at(-1)).toEqual({ machine: MINI, current: true, at: LATER, sessions: [{ appSessionId: 'app-1', context: 12 }], gone: ['eng-2'] });
    expect(l.summaries.of(MINI, 'app-1')).toEqual({ ...UNSAID, ...says('one'), context: 12 });
    expect(l.summaries.of(MINI, 'eng-2')).toBeNull();
    expect(l.changes).toEqual([
      { machine: MINI, opening: true, moved: [{ app: 'app-1', was: null, is: { ...UNSAID, ...says('one') } }, { app: 'eng-2', was: null, is: { ...UNSAID, context: 40 } }] },
      { machine: MINI, opening: false, moved: [{ app: 'app-1', was: { ...UNSAID, ...says('one') }, is: { ...UNSAID, ...says('one'), context: 12 } }] },
    ]);
  });

  it('stand as of when the machine was last heard, which said nothing because nothing changed', () => {
    const l = lab();
    l.rosterIs(MINI);
    l.snapshot([{ session: 'app-1', ...says('one') }]);
    vi.advanceTimersByTime(600_000);
    Object.assign(l.link(), { heardAt: () => Date.now() - 15_000 });
    l.link().set('down');
    expect(l.said.at(-1)).toMatchObject({ current: false, at: new Date(Date.parse(AT) + 585_000).toISOString() });
  });

  it('a part that doesn’t read is not known, and nothing else of the row is lost for it', () => {
    const l = lab();
    l.rosterIs(MINI);
    l.snapshot([{ session: 'app-1', ...says('one'), turn: { phase: 'dreaming', startedAt: null, endedAt: null } as never, more: 'of a newer machine' } as SummaryRow]);
    expect(l.summaries.of(MINI, 'app-1')).toEqual({ ...UNSAID, ...says('one') });
  });

  it('stand as of their time when the link goes, and a return says how each moved meanwhile', () => {
    const l = lab();
    l.rosterIs(MINI);
    l.snapshot([{ session: 'app-1', ...says('one') }]);
    l.link().set('down');
    expect(l.said.at(-1)).toEqual({ machine: MINI, current: false, at: AT, sessions: [], gone: [] });
    expect(l.summaries.of(MINI, 'app-1')).toMatchObject(says('one'));
    const before = l.said.length;
    l.summaries.sayAgain();
    expect(l.said.slice(before)).toMatchObject([{ whole: true, current: false, at: AT, sessions: [{ appSessionId: 'app-1' }] }]);
    l.link().set('up');
    l.snapshot([{ session: 'app-1', ...says('two') }], LATER);
    expect(l.said.at(-1)).toMatchObject({ whole: true, current: true, at: LATER });
    expect(l.changes.at(-1)).toMatchObject({ opening: true, moved: [{ was: says('one'), is: says('two') }] });
  });

  it('of a machine without them none is asked for; one that can’t give them now is asked again, and one left behind at once', () => {
    const older = lab(['rl2.feeds']);
    older.rosterIs(MINI);
    expect(older.link().subs).toEqual([]);
    expect(older.said).toEqual([]);

    const l = lab();
    l.rosterIs(MINI);
    l.snapshot([{ session: 'app-1' }]);
    l.feed()!.sink.ended('unavailable');
    expect(l.feed()).toBeUndefined();
    expect(l.said.at(-1)).toMatchObject({ current: false });
    vi.advanceTimersByTime(1000);
    expect(l.feed()).toBeDefined();
    l.snapshot([]);
    l.feed()!.sink.ended('behind');
    vi.advanceTimersByTime(0);
    expect(l.feed()).toBeDefined();
    l.change({ omitted: 'too-large', bytes: 1 }); // what they are now isn't known
    expect(l.said.at(-1)).toMatchObject({ current: false });
  });

  it('go with the machine, and with the right to it', () => {
    const l = lab();
    l.rosterIs(MINI);
    l.snapshot([{ session: 'app-1' }]);
    l.rosterIs();
    expect(l.said.at(-1)).toEqual({ machine: MINI, current: false, at: null, whole: true, sessions: [], gone: [] });
    expect(l.summaries.of(MINI, 'app-1')).toBeNull();
    l.summaries.stop();
  });

  it('say nothing of a session closed to this person while it is', async () => {
    const l = lab();
    l.rosterIs(MINI);
    l.snapshot([{ session: 'app-1', ...says('one') }, { session: 'app-2' }]);
    const view = ownerOf(l.link()).view({ session: 'app-1', first: () => true, changed: () => {} });
    view.subscribe({ session: { lane: 'B', id: 'app-1' }, view: 'full', cursor: null }, { subbed() {}, snapshot() {}, event() {}, paused() {}, resumed() {}, ended() {} });
    const stream = l.link().open().at(-1)!;
    stream.sink.subbed('snapshot', { epoch: 'L1', seq: 0 });
    stream.sink.snapshot({ epoch: 'L1', seq: 0 }, {});
    stream.sink.ended('grade');
    await Promise.resolve();
    expect(l.said.at(-1)!.sessions.map((s) => s.appSessionId)).toEqual(['app-2']);
    const told = l.changes.length;
    l.change({ at: LATER, sessions: [{ session: 'app-1', ...says('its secret') }] });
    expect(l.said.at(-1)!.sessions).toEqual([]);
    expect(l.changes).toHaveLength(told);
    expect(l.summaries.of(MINI, 'app-1')).toBeNull();
    ownerOf(l.link()).unbar('app-1');
    await Promise.resolve();
    expect(l.said.at(-1)!.sessions.map((s) => s.appSessionId)).toEqual(['app-1', 'app-2']);
  });
});
