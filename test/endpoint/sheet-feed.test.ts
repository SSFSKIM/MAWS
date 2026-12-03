// The machine's `sheet` feed's own transitions (the question sheet's C6.1, docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md
// §P6, M3's Decisions), on a channel stand-in with the machine (`sheet.list`, `sheet.session`), the index's bindings,
// sminos's records, the member's ranks, the device's credit and the channel's stream window in the suite's hands: what
// the snapshot holds, what each announcement tells, and above all that what leaves is judged as it is taken, not as it
// was queued. test/endpoint/feeds.test.ts proves the feed over a real sealed channel.
import type { ChannelMessage, EndpointMessage, MachineFeedSubMessage } from 'org-protocol';
import { describe, expect, it } from 'vitest';
import { endableClientRef } from '@shared/ipc/client';
import type { HostResponse } from '@shared/ipc/host-protocol';
import type { SessionRanks } from '../../src/endpoint/authorize';
import type { RemoteChannel } from '../../src/endpoint/channels';
import { Interest } from '../../src/endpoint/interest';
import { SheetFeeds } from '../../src/endpoint/sheet-feed';
import { NO_RECORDS, type SessionRecord, type SessionTarget } from '../../src/endpoint/sources';
import { Subscriptions, type Plane } from '../../src/endpoint/subscriptions';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
type Msg = EndpointMessage & Record<string, unknown>;

const S1 = '5eed0000-0000-4000-8000-000000000101';
const S2 = '5eed0000-0000-4000-8000-000000000102';
const S3 = '5eed0000-0000-4000-8000-000000000103';

/** A summary of `session`'s sheet as the machine's `sheet.list` and `sheet.changed` carry it. */
function summary(session: string, counts: Partial<Record<'open' | 'queued' | 'pending' | 'hidden', number>> = { open: 1 }, fields: Record<string, unknown> = {}) {
  return { session, appSessionId: null, title: null, live: null, seq: 1, open: 0, queued: 0, pending: 0, hidden: 0, oldestAskedAt: null, unreadable: false, ...counts, ...fields };
}

/** A channel stand-in whose carrier takes each stream message when the suite lets it (`holdTransmit`). */
function channel(capabilities: string[]): RemoteChannel & { sent: Msg[]; holdTransmit(): () => void } {
  const sent: Msg[] = [];
  let gate: Promise<void> | null = null;
  return {
    key: 'direct:1',
    carrier: 'direct',
    id: 'ch-1',
    member: 'm-1',
    device: 'd-1',
    clientClass: 'native-mac',
    capabilities,
    client: endableClientRef('d-1/ch-1'),
    closed: false,
    sent,
    send: (message: EndpointMessage) => (sent.push(message as Msg), true),
    transmit: async (message: EndpointMessage) => {
      sent.push(message as Msg);
      await gate;
      return true;
    },
    holdTransmit() {
      let release: () => void = () => {};
      gate = new Promise<void>((resolve) => (release = resolve));
      return () => {
        gate = null;
        release();
      };
    },
    close: () => {},
    terminate: () => {},
    onClose: () => () => {},
  } as unknown as RemoteChannel & { sent: Msg[]; holdTransmit(): () => void };
}

/**
 * The machine's sheets (`sheet.list`), the index's bindings (engine session → app session), sminos's records, and the
 * member's ranks by `<lane>:<engine session>` they view; one `sheet` feed on a channel stand-in that listed `rl2.sheet`.
 */
function scene(options: { listed?: boolean; backlogBytes?: number } = {}) {
  const machine = new Map<string, ReturnType<typeof summary>>();
  const index = new Map<string, { appSessionId: string }>();
  const sminos = new Map<string, SessionRecord>();
  // `refused`: the spine cannot load (another holds its lock, or it yielded); `loadsOnAsk`: it can, and the next
  // `sheet.session` loads it, the bindings ready from then (their own read loads nothing, as src/mawsd/sheet-seam.ts)
  // C8 (M4's fix round 2): `stale`, the records the disk moved past the service's read of; `onVerify`, what the machine's
  // read of them again announces; (fix round 3) `verifyFails`, that read failing (the record unreadable or busy), and
  // `verifies`, how many times it was asked
  const state = { head: 1, views: new Set<string>(), ready: true, refused: false, loadsOnAsk: false, listFails: false, asked: [] as string[], stale: new Set<string>(), onVerify: (() => {}) as (session: string) => void, verifyFails: false, verifies: 0 };
  const ok = (value: unknown): HostResponse => ({ t: 'res', id: '0', ok: true, value });
  const feeds = new SheetFeeds({
    dispatch: async (owner, name, input) => {
      state.asked.push(name);
      if (name === 'sheet.list') return state.listFails ? { t: 'res', id: '0', ok: false, error: { code: 'host_unavailable', message: 'away' } } : ok({ sessions: [...machine.values()], door: { known: false } });
      if (name === 'sheet.session') {
        if (state.refused) return { t: 'res', id: '0', ok: false, error: { code: 'host_unavailable', message: 'the spine is refused' } };
        if (state.loadsOnAsk) state.ready = true;
        if (!state.ready) return { t: 'res', id: '0', ok: false, error: { code: 'internal', message: 'the index is unavailable' } };
        const { session, verify } = input as { session?: string; verify?: boolean };
        if (verify === true && session !== undefined) {
          state.verifies += 1;
          if (state.verifyFails) {
            await wait(1); // a read of the disk, which takes its time
            return { t: 'res', id: '0', ok: false, error: { code: 'internal', message: 'the record could not be verified now' } };
          }
          state.stale.delete(session);
          state.onVerify(session);
          return ok({ placement: index.get(session) ?? null, verified: { keeper: session, keeperGen: 0 } });
        }
        return ok({ placement: (session === undefined ? undefined : index.get(session)) ?? null });
      }
      throw new Error(`unexpected ${owner} ${name}`);
    },
    ranks: async (): Promise<SessionRanks> => {
      const head = state.head;
      const current = () => state.head === head;
      return { current, holds: (placement) => current() && placement !== null && state.views.has(`${placement.target.lane}:${placement.target.session}`), ownsMachine: () => false, holdsRight: () => false };
    },
    bindings: { ready: () => state.ready, of: (session) => index.get(session) ?? null, stale: (session) => state.stale.has(session) },
    records: { record: (target: SessionTarget) => sminos.get(`${target.lane}:${target.session}`) ?? null },
    sheetListed: (ch) => ch.capabilities.includes('rl2.sheet'),
    recheckRetryMs: [20, 20],
    backlogBytes: options.backlogBytes,
    log: () => {},
  });
  const plane: Plane = { open: (s) => feeds.open(s), close: (s) => feeds.close(s), stop: () => feeds.stop(), accessChanged: () => feeds.accessChanged() };
  const subs = new Subscriptions({
    authorize: () => Promise.resolve({ ok: true }) as never,
    planes: { A: plane, B: plane, feeds: plane },
    interest: new Interest({ interest: () => null, log: () => {} }),
    records: NO_RECORDS,
    now: () => Date.now(),
    log: () => {},
  });
  const ch = channel(options.listed === false ? [] : ['rl2.sheet']);
  return {
    machine,
    index,
    sminos,
    state,
    feeds,
    subs,
    ch,
    /** A MAWS-run session `session`: sminos's lane B record, the index binding it to `app-<session's last digits>`. */
    run(session: string, owners: string[] = ['m-1']) {
      sminos.set(`B:${session}`, { lane: 'B', session, owners });
      index.set(session, { appSessionId: `app-${session.slice(-3)}` });
    },
    /** A terminal session: sminos's lane A record. */
    terminal(session: string, owners: string[] = ['m-1']) {
      sminos.set(`A:${session}`, { lane: 'A', session, owners });
    },
    /** The machine's announcement of a sheet (`sheet.changed`); null: its record went. */
    announce(session: string, next: ReturnType<typeof summary> | null) {
      if (next === null) machine.delete(session);
      else machine.set(session, next);
      feeds.event('machine', { name: 'sheet.changed', payload: { session, summary: next } });
    },
    open(credit = 1 << 22, sub = 'sheet') {
      const m: MachineFeedSubMessage = { t: 'sub', sub, feed: 'sheet', cursor: null, credit };
      subs.receive(ch, m, (c, message) => subs.start(c, message, {}));
    },
    credit(bytes: number, sub = 'sheet') {
      subs.credit(ch, { t: 'credit', sub, bytes });
    },
    of: (sub = 'sheet') => ch.sent.filter((m) => m.sub === sub),
    snaps(sub = 'sheet') {
      const out: unknown[] = [];
      let text = '';
      for (const m of ch.sent.filter((x) => x.sub === sub && x.t === 'snap')) {
        if (m.page === 0) text = '';
        text += m.body as string;
        if (m.last === true) out.push(JSON.parse(text));
      }
      return out;
    },
    bodies: (sub = 'sheet') => ch.sent.filter((m) => m.sub === sub && m.t === 'ev').map((m) => m.body),
    seqs: (sub = 'sheet') => ch.sent.filter((m) => m.sub === sub && m.t === 'ev').map((m) => m.seq),
    ended: (sub = 'sheet') => ch.sent.filter((m) => m.sub === sub && m.t === 'ended') as ChannelMessage[],
  };
}

describe('the sheet feed’s snapshot and changes', () => {
  it('opens as a snapshot of the sheets the member views with something on them, then tells a share as a change and an unshare as null', async () => {
    const s = scene();
    for (const session of [S1, S2, S3]) s.run(session);
    s.machine.set(S1, summary(S1));
    s.machine.set(S2, summary(S2, { pending: 1 }));
    s.machine.set(S3, summary(S3, {})); // drained: nothing on it
    s.state.views = new Set([`B:${S1}`, `B:${S3}`]);
    s.open();
    await settle();
    expect(s.of()[0]).toMatchObject({ t: 'subbed', mode: 'snapshot', seq: 0 });
    expect(String(s.of()[0].epoch)).toMatch(/^sheet:/);
    expect(s.snaps()).toEqual([{ sessions: [summary(S1)] }]);
    s.state.views.add(`B:${S2}`);
    s.feeds.accessChanged();
    await settle();
    expect(s.bodies()).toEqual([{ session: S2, summary: summary(S2, { pending: 1 }) }]);
    s.state.views.delete(`B:${S1}`);
    s.feeds.accessChanged();
    await settle();
    expect(s.bodies().at(-1)).toEqual({ session: S1, summary: null });
    // the record of a held sheet goes
    s.announce(S2, null);
    await settle();
    expect(s.bodies().at(-1)).toEqual({ session: S2, summary: null });
    expect(s.ended()).toEqual([]);
  });

  it('is an open, empty feed for a member who views nothing, and never names a sheet they do not view', async () => {
    const s = scene();
    s.run(S1);
    s.machine.set(S1, summary(S1));
    s.open();
    await settle();
    s.announce(S1, summary(S1, { open: 2 }));
    await settle();
    expect(s.snaps()).toEqual([{ sessions: [] }]);
    expect(s.bodies()).toEqual([]);
    expect(s.ended()).toEqual([]);
    expect(JSON.stringify(s.ch.sent)).not.toContain(S1);
  });

  it('tells two announcements of one summary once, and a repeat of the summary the device holds only for a sheet that can be answered (N23)', async () => {
    const s = scene();
    s.run(S1);
    s.run(S2);
    s.machine.set(S1, summary(S1));
    s.machine.set(S2, summary(S2, { pending: 1 }));
    s.state.views = new Set([`B:${S1}`, `B:${S2}`]);
    s.open(1); // the snapshot spends the credit
    await settle();
    s.announce(S1, summary(S1, { open: 2 }));
    s.announce(S1, summary(S1, { open: 2 }));
    s.credit(1 << 20);
    await settle();
    expect(s.bodies()).toEqual([{ session: S1, summary: summary(S1, { open: 2 }) }]);
    // the summary as the device holds it, announced again (the door moved): told for S1, which has an open question
    s.announce(S1, summary(S1, { open: 2 }));
    s.announce(S2, summary(S2, { pending: 1 }));
    await settle();
    expect(s.bodies()).toEqual([
      { session: S1, summary: summary(S1, { open: 2 }) },
      { session: S1, summary: summary(S1, { open: 2 }) },
    ]);
  });

  it('tells a sheet that drains, once, to a device that holds it, and a new sheet with nothing on it to nobody', async () => {
    const s = scene();
    s.run(S1);
    s.run(S2);
    s.machine.set(S1, summary(S1));
    s.state.views = new Set([`B:${S1}`, `B:${S2}`]);
    s.open();
    await settle();
    s.announce(S1, summary(S1, {}));
    s.announce(S2, summary(S2, {}));
    await settle();
    expect(s.bodies()).toEqual([{ session: S1, summary: summary(S1, {}) }]);
  });

  it('is ended `not-offered` on a channel whose device did not list `rl2.sheet`, with nothing read', async () => {
    const s = scene({ listed: false });
    s.open();
    await settle();
    expect(s.of()).toEqual([{ t: 'ended', sub: 'sheet', reason: 'not-offered' }]);
    expect(s.state.asked).toEqual([]);
  });

  it('ends `unavailable` when the machine cannot answer `sheet.list`', async () => {
    const s = scene();
    s.state.listFails = true;
    s.open();
    await settle();
    expect(s.of()).toEqual([{ t: 'ended', sub: 'sheet', reason: 'unavailable' }]);
  });
});

describe('what the sheet feed hands over is judged as it is taken (A6)', () => {
  it('takes back a change queued for credit once the member’s share goes: null for a sheet the device held, nothing for one it did not', async () => {
    const s = scene();
    s.run(S1);
    s.run(S2);
    s.machine.set(S1, summary(S1));
    s.state.views = new Set([`B:${S1}`, `B:${S2}`]);
    s.open(1);
    await settle();
    s.announce(S1, summary(S1, { open: 2 }));
    s.announce(S2, summary(S2));
    await settle();
    expect(s.bodies()).toEqual([]);
    s.state.views.clear(); // the shares removed: the endpoint hears a change of access
    s.feeds.accessChanged();
    s.credit(1 << 20);
    await settle();
    expect(s.bodies()).toEqual([{ session: S1, summary: null }]);
    expect(JSON.stringify(s.ch.sent)).not.toContain(S2);
  });

  // The question sheet's C8 (M4's fix round 2): a change queued for credit is taken only while its record has not moved on
  // the disk since the service read it; else the stream is held while it is read again, whose announcement goes instead
  it('holds a change queued for credit whose record moved on the disk at its take, and tells what the record says then', async () => {
    const s = scene();
    s.run(S1);
    s.machine.set(S1, summary(S1));
    s.state.views = new Set([`B:${S1}`]);
    s.open(1);
    await settle();
    s.announce(S1, summary(S1, { open: 2 }));
    await settle();
    expect(s.bodies()).toEqual([]);
    s.state.stale.add(S1); // the record moved past what the service read, the watch not yet heard
    s.state.onVerify = (session) => s.announce(session, summary(session, { open: 0, pending: 1 }));
    s.credit(1 << 20);
    await wait(20);
    expect(s.bodies()).toEqual([{ session: S1, summary: summary(S1, { open: 0, pending: 1 }) }]);
    expect(s.ended()).toEqual([]);
  });

  // M4's fix round 3: a snapshot is worked out again from what the record says then, never sent in its obsolete form
  it('works a snapshot waiting for credit out again when its record moved on the disk at its take, and sends it as the record says then', async () => {
    const s = scene();
    s.run(S1);
    s.machine.set(S1, summary(S1));
    s.state.views = new Set([`B:${S1}`]);
    s.open(0); // the snapshot waits for credit
    await settle();
    expect(s.snaps()).toEqual([]);
    s.state.stale.add(S1);
    s.state.onVerify = (session) => s.announce(session, summary(session, { open: 0, pending: 1 }));
    s.credit(1 << 20);
    await wait(20);
    expect(s.snaps()).toEqual([{ sessions: [summary(S1, { open: 0, pending: 1 })] }]);
    expect(s.bodies()).toEqual([]);
    expect(s.ended()).toEqual([]);
  });

  // The branch review: a summary that names a successor whose record cannot be read waits for the retry too
  it('withholds a change naming a successor whose record cannot be read at its take, and tells it once the successor reads', async () => {
    const s = scene();
    s.run(S1);
    s.run(S2);
    s.machine.set(S1, summary(S1));
    s.state.views = new Set([`B:${S1}`, `B:${S2}`]);
    s.open(1);
    await settle();
    s.announce(S1, summary(S1, { open: 2 }, { movedTo: S2 }));
    await settle();
    s.state.stale.add(S2); // the successor's record moved on the disk, and reads busy
    s.state.verifyFails = true;
    s.credit(1 << 20);
    await wait(10);
    expect(s.state.verifies).toBe(1); // not read again at once
    expect(s.bodies()).toEqual([]);
    s.state.verifyFails = false;
    await wait(80);
    expect(s.bodies()).toEqual([{ session: S1, summary: summary(S1, { open: 2 }, { movedTo: S2 }) }]);
    expect(s.state.verifies).toBeLessThanOrEqual(3);
    expect(s.ended()).toEqual([]);
  });

  // M4's fix round 3: a record that stays unreadable is read again on the backoff, not at once, and holds up nothing else
  it('takes back a change whose record cannot be read at its take, reads it again on the backoff, and tells it once it can', async () => {
    const s = scene();
    s.run(S1);
    s.run(S2);
    s.machine.set(S1, summary(S1));
    s.state.views = new Set([`B:${S1}`, `B:${S2}`]);
    s.open(1);
    await settle();
    s.announce(S1, summary(S1, { open: 2 }));
    await settle();
    s.state.stale.add(S1);
    s.state.verifyFails = true;
    s.state.onVerify = (session) => s.announce(session, summary(session, { open: 3 }));
    s.credit(1 << 20);
    await wait(10);
    expect(s.state.verifies).toBe(1); // not asked again at once
    expect(s.bodies()).toEqual([]);
    s.announce(S2, summary(S2)); // another sheet's change is not held behind it
    await wait(5);
    expect(s.bodies()).toEqual([{ session: S2, summary: summary(S2) }]);
    s.state.verifyFails = false;
    await wait(80);
    expect(s.bodies()).toEqual([
      { session: S2, summary: summary(S2) },
      { session: S1, summary: summary(S1, { open: 3 }) },
    ]);
    expect(s.state.verifies).toBeLessThanOrEqual(4);
    expect(s.ended()).toEqual([]);
  });

  // The question sheet's C8 (M4's fix round): a summary names the session the conversation moved to only while the member
  // views that session's sheet; one queued while it did is judged on it again before it is taken
  it('takes back a change queued for credit that names a successor the member no longer views, and tells it moved, naming nobody', async () => {
    const s = scene();
    s.run(S1);
    s.run(S2);
    s.machine.set(S1, summary(S1));
    s.state.views = new Set([`B:${S1}`, `B:${S2}`]);
    s.open(1);
    await settle();
    s.announce(S1, summary(S1, { open: 0 }, { movedTo: S2 }));
    await settle();
    expect(s.bodies()).toEqual([]);
    s.state.views.delete(`B:${S2}`); // the successor's share removed: the endpoint hears a change of access
    s.feeds.accessChanged();
    s.credit(1 << 20);
    await settle();
    expect(s.bodies()).toEqual([{ session: S1, summary: summary(S1, { open: 0 }, { moved: true }) }]);
    expect(JSON.stringify(s.ch.sent)).not.toContain(S2);
  });

  it('ends `behind` when a waiting change’s binding moved with no event said, and the feed opened again leaves the sheet out', async () => {
    const s = scene();
    s.run(S1);
    s.machine.set(S1, summary(S1));
    s.state.views.add(`B:${S1}`);
    s.open(1);
    await settle();
    s.announce(S1, summary(S1, { open: 2 }));
    await settle();
    s.index.delete(S1); // the app session rebound; nothing said
    s.credit(1 << 20);
    await settle();
    expect(s.bodies()).toEqual([]);
    expect(s.ended()).toEqual([{ t: 'ended', sub: 'sheet', reason: 'behind' }]);
    s.open();
    await settle();
    expect(s.snaps().at(-1)).toEqual({ sessions: [] });
  });

  it('ends `behind` when a terminal session’s record of another member arrives for a waiting change placed as MAWS-run', async () => {
    const s = scene();
    s.run(S1);
    s.machine.set(S1, summary(S1));
    s.state.views.add(`B:${S1}`);
    s.open(1);
    await settle();
    s.announce(S1, summary(S1, { open: 2 }));
    await settle();
    s.terminal(S1, ['m-2']);
    s.credit(1 << 20);
    await settle();
    expect(s.bodies()).toEqual([]);
    expect(s.ended()).toEqual([{ t: 'ended', sub: 'sheet', reason: 'behind' }]);
  });

  it('asks at the take, not before the wait: a change waiting on a full stream window is not sent once its binding moved, and is when nothing moved', async () => {
    for (const moved of [true, false]) {
      const s = scene();
      s.run(S1);
      s.machine.set(S1, summary(S1));
      s.state.views.add(`B:${S1}`);
      s.open();
      await settle();
      expect(s.snaps()).toHaveLength(1);
      // another feed on the channel fills its stream window, its carrier not taking it
      const release = s.ch.holdTransmit();
      s.open(1 << 22, 'filler');
      await settle();
      s.subs.get(s.ch, 'filler')!.ev({ epoch: 'f', seq: 1 }, { pad: 'p'.repeat(300 * 1024) });
      s.announce(S1, summary(S1, { open: 2 }));
      await settle();
      expect(s.bodies(), `moved: ${moved}`).toEqual([]); // credit in hand, the window full
      if (moved) s.index.delete(S1);
      release();
      await settle();
      await settle();
      if (moved) {
        expect(s.bodies()).toEqual([]);
        expect(s.ended()).toEqual([{ t: 'ended', sub: 'sheet', reason: 'behind' }]);
      } else expect(s.bodies()).toEqual([{ session: S1, summary: summary(S1, { open: 2 }) }]);
    }
  });

  it('ends `behind` when the bindings cannot be read as a waiting change is taken, and the feed opened again is served', async () => {
    const s = scene();
    s.run(S1);
    s.machine.set(S1, summary(S1));
    s.state.views.add(`B:${S1}`);
    s.open(1);
    await settle();
    s.announce(S1, summary(S1, { open: 2 }));
    await settle();
    s.state.ready = false; // the spine released while it waited
    s.credit(1 << 20);
    await settle();
    expect(s.ended()).toEqual([{ t: 'ended', sub: 'sheet', reason: 'behind' }]);
    s.state.ready = true;
    s.open();
    await settle();
    expect(s.snaps().at(-1)).toEqual({ sessions: [summary(S1, { open: 2 })] });
  });

  it('carries the check on every page of a snapshot: a second page waiting for credit whose session’s binding moved is not sent', async () => {
    const s = scene();
    s.run(S1);
    s.machine.set(S1, summary(S1, { open: 1 }, { title: 't'.repeat(300 * 1024) })); // a summary past one page
    s.state.views.add(`B:${S1}`);
    s.open(1);
    await settle();
    expect(s.of().filter((m) => m.t === 'snap')).toHaveLength(1);
    s.index.delete(S1);
    s.credit(1 << 20);
    await settle();
    expect(s.of().filter((m) => m.t === 'snap')).toHaveLength(1);
    expect(s.ended()).toEqual([{ t: 'ended', sub: 'sheet', reason: 'behind' }]);
  });

  it('ends `behind` when the rights move under a snapshot of which a page already left', async () => {
    const s = scene();
    s.run(S1);
    s.machine.set(S1, summary(S1, { open: 1 }, { title: 't'.repeat(300 * 1024) }));
    s.state.views.add(`B:${S1}`);
    s.open(1);
    await settle();
    s.state.views.clear();
    s.feeds.accessChanged();
    await settle();
    expect(s.ended()).toEqual([{ t: 'ended', sub: 'sheet', reason: 'behind' }]);
  });

  it('holds what waits while the ranks are read again at a new head, and lets it go once they still allow it', async () => {
    const s = scene();
    s.run(S1);
    s.machine.set(S1, summary(S1));
    s.state.views.add(`B:${S1}`);
    s.open(1);
    await settle();
    s.announce(S1, summary(S1, { open: 2 }));
    await settle();
    s.state.head = 2; // the step answers `moved`: prepared again, the subscription held meanwhile
    s.feeds.accessChanged();
    s.credit(1 << 20);
    await settle();
    expect(s.bodies()).toEqual([{ session: S1, summary: summary(S1, { open: 2 }) }]);
    expect(s.ended()).toEqual([]);
  });
});

describe('the sheet feed below the floor (N23)', () => {
  it('ends the snapshot `unavailable` alike, the bindings unreadable, whether the machine holds no sheet or one the member cannot view', async () => {
    const sent: unknown[] = [];
    for (const withSheet of [true, false]) {
      const s = scene();
      if (withSheet) {
        s.run(S1, ['m-2']);
        s.machine.set(S1, summary(S1));
      }
      s.state.ready = false;
      s.open();
      await settle();
      sent.push(s.of());
    }
    expect(sent[0]).toEqual([{ t: 'ended', sub: 'sheet', reason: 'unavailable' }]);
    expect(sent[1]).toEqual(sent[0]);
  });

  it('tells a member who views nothing the same, the bindings unreadable, whether a sheet they cannot view changes or none exists; then tells a sheet shared to them', async () => {
    const sent: unknown[] = [];
    for (const withSheet of [true, false]) {
      const s = scene();
      s.run(S1, ['m-2']);
      if (withSheet) s.machine.set(S1, summary(S1));
      s.open();
      await settle();
      s.state.ready = false;
      if (withSheet) s.announce(S1, summary(S1, { open: 2 }));
      s.feeds.accessChanged();
      await wait(60);
      sent.push(s.of().map((m) => ({ ...m, ...(m.t === 'subbed' || m.t === 'snap' ? { epoch: 'e' } : {}) })));
      if (!withSheet) continue;
      s.state.ready = true;
      s.state.views.add(`B:${S1}`);
      s.feeds.accessChanged();
      await settle();
      expect(s.bodies()).toEqual([{ session: S1, summary: summary(S1, { open: 2 }) }]);
    }
    expect(sent[0]).toEqual(sent[1]);
  });
});

describe('the sheet feed’s numbering and its retry (the question sheet’s C6.1)', () => {
  it('gives a waiting change taken back before it left its `seq`: the next change the device sees is numbered as if it never was', async () => {
    const seqs: unknown[][] = [];
    for (const hidden of [true, false]) {
      const s = scene();
      s.run(S1);
      s.run(S2);
      s.machine.set(S1, summary(S1));
      s.state.views = new Set([`B:${S1}`, `B:${S2}`]);
      s.open(1);
      await settle();
      if (hidden) {
        s.announce(S2, summary(S2)); // queued for credit, then no longer the member's to see
        await settle();
        s.state.views.delete(`B:${S2}`);
        s.feeds.accessChanged();
      }
      s.credit(1 << 20);
      await settle();
      s.announce(S1, summary(S1, { open: 2 }));
      await settle();
      expect(JSON.stringify(s.ch.sent)).not.toContain(S2);
      seqs.push(s.seqs());
    }
    expect(seqs[1]).toEqual([1]);
    expect(seqs[0]).toEqual(seqs[1]);
  });

  it('keeps its retry through an outage that spans a new head, and tells the withheld sheet once the bindings can be read, with no new subscription', async () => {
    const s = scene();
    s.run(S1);
    s.state.views.add(`B:${S1}`);
    s.open();
    await settle();
    s.state.ready = false;
    s.announce(S1, summary(S1)); // withheld, worked out again on the backoff
    await settle();
    s.state.head = 2; // a new head while it waits: the check is prepared again, and cannot be, the bindings unreadable
    s.feeds.accessChanged();
    await wait(30);
    expect(s.bodies()).toEqual([]);
    s.state.ready = true; // nothing is said: only the retry can find it
    await wait(100);
    expect(s.bodies()).toEqual([{ session: S1, summary: summary(S1) }]);
    expect(s.ended()).toEqual([]);
  });

  it('asks `sheet.session` again on the backoff while the bindings cannot be read, so a spine that refused and then can load tells the withheld sheet with no other request', async () => {
    const s = scene();
    s.run(S1);
    s.state.views.add(`B:${S1}`);
    s.open();
    await settle();
    s.state.ready = false;
    s.state.refused = true;
    s.announce(S1, summary(S1));
    await wait(30);
    expect(s.bodies()).toEqual([]);
    // the lock is free: a request would load the spine; nothing else is asked or said
    s.state.refused = false;
    s.state.loadsOnAsk = true;
    await wait(100);
    expect(s.bodies()).toEqual([{ session: S1, summary: summary(S1) }]);
    expect(s.ended()).toEqual([]);
  });
});

describe('what another sheet’s announcement can move (the question sheet’s C6.1, the branch review)', () => {
  it('keeps a feed that holds a sheet as it was, the bindings unreadable, whether or not a sheet the member cannot view is announced; a change of access still ends it (N23)', async () => {
    const seen: unknown[][] = [];
    for (const announced of [true, false]) {
      const s = scene();
      s.run(S1);
      s.run(S2, ['m-2']); // another member's private sheet
      s.machine.set(S1, summary(S1));
      s.machine.set(S2, summary(S2));
      s.state.views.add(`B:${S1}`);
      s.open();
      await settle();
      expect(s.snaps()).toEqual([{ sessions: [summary(S1)] }]);
      s.state.ready = false; // the bindings cannot be read; the device holds S1, which nothing changes
      if (announced) s.announce(S2, summary(S2, { open: 2 }));
      await wait(60); // past the backoff's retries
      seen.push(s.of().map((m) => ({ ...m, ...(m.t === 'subbed' || m.t === 'snap' ? { epoch: 'e' } : {}) })));
      expect(s.ended(), String(announced)).toEqual([]);
      // a change of access is no sheet's: it works out every session, and the one the device holds cannot be judged
      s.feeds.accessChanged();
      await settle();
      expect(s.ended(), String(announced)).toEqual([{ t: 'ended', sub: 'sheet', reason: 'unavailable' }]);
    }
    expect(seen[0]).toEqual(seen[1]);
  });

  it('replaces a change still waiting for credit with the latest summary, under its `seq`: one, then two, then three tells three once (§P6)', async () => {
    const s = scene();
    s.run(S1);
    s.machine.set(S1, summary(S1));
    s.state.views.add(`B:${S1}`);
    s.open(1); // the snapshot spends the credit
    await settle();
    s.announce(S1, summary(S1, { open: 2 }));
    await settle();
    s.announce(S1, summary(S1, { open: 3 }));
    await settle();
    s.credit(1 << 20);
    await settle();
    expect(s.bodies()).toEqual([{ session: S1, summary: summary(S1, { open: 3 }) }]);
    expect(s.seqs()).toEqual([1]);
    // and the next one is numbered after it
    s.announce(S1, summary(S1, { open: 4 }));
    await settle();
    expect(s.seqs()).toEqual([1, 2]);
  });

  it('tells sessions out of credit in the order of their ids, whatever order the machine first heard of them in (N23)', async () => {
    const orders: unknown[][] = [];
    for (const hiddenFirst of [true, false]) {
      const s = scene();
      for (const session of [S1, S2, S3]) s.run(session);
      // S3's record existed, another member's, before it was shared: the machine heard of it first
      if (hiddenFirst) s.machine.set(S3, summary(S3));
      s.machine.set(S1, summary(S1));
      s.state.views = new Set([`B:${S1}`]);
      s.open(1);
      await settle();
      s.announce(S1, summary(S1, { open: 2 })); // waiting for credit
      await settle();
      s.announce(S2, summary(S2));
      s.announce(S3, summary(S3, { open: 2 }));
      s.state.views = new Set([`B:${S1}`, `B:${S2}`, `B:${S3}`]);
      s.feeds.accessChanged();
      s.credit(1 << 20);
      await settle();
      orders.push(s.bodies().map((body) => (body as { session: string }).session));
    }
    expect(orders[1]).toEqual([S1, S2, S3]);
    expect(orders[0]).toEqual(orders[1]);
  });
});

describe('what the sheet feed keeps and bounds while an output waits (the question sheet’s C6.1, the branch review’s second round)', () => {
  it('tells an announcement heard while its snapshot waits for credit, once the snapshot is taken: a new summary, and a record gone (A3)', async () => {
    for (const next of [summary(S1, { open: 2 }), null]) {
      const s = scene();
      s.run(S1);
      s.machine.set(S1, summary(S1));
      s.state.views.add(`B:${S1}`);
      s.open(0); // the snapshot waits for credit
      await settle();
      expect(s.snaps()).toEqual([]);
      s.announce(S1, next); // after the snapshot was worked out, before it leaves
      await settle();
      s.credit(1 << 20);
      await settle();
      expect(s.snaps(), String(next)).toEqual([{ sessions: [summary(S1)] }]);
      expect(s.bodies(), String(next)).toEqual([{ session: S1, summary: next }]);
      expect(s.seqs()).toEqual([1]);
    }
  });

  it('ends `behind` when a change waiting for credit is replaced by a latest summary past the backlog bound', async () => {
    const s = scene({ backlogBytes: 2_000 });
    s.run(S1);
    s.machine.set(S1, summary(S1));
    s.state.views.add(`B:${S1}`);
    s.open(1); // the snapshot spends the credit
    await settle();
    s.announce(S1, summary(S1, { open: 2 })); // waiting for credit, well inside the bound
    await settle();
    expect(s.ended()).toEqual([]);
    s.announce(S1, summary(S1, { open: 3 }, { title: 't'.repeat(4_000) })); // replaces it, past the bound
    await settle();
    expect(s.ended()).toEqual([{ t: 'ended', sub: 'sheet', reason: 'behind' }]);
    expect(s.bodies()).toEqual([]);
  });
});
