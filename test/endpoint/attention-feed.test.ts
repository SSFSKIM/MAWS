// The machine's `attention` feed's own transitions (P5 O7 M6, §R), on a channel stand-in with the machine and the
// member's ranks in the suite's hands: what a new head moves (the ranks read again, nothing sent on the old ones
// meanwhile), a placement read overtaken by the session's record, the changes heard while the snapshot's read is out,
// and a machine that can't answer the read. test/endpoint/feeds.test.ts proves the feed end to end over a real channel.
import type { ChannelMessage, EndpointMessage, MachineFeedSubMessage } from 'org-protocol';
import { describe, expect, it } from 'vitest';
import { endableClientRef } from '@shared/ipc/client';
import type { HostResponse } from '@shared/ipc/host-protocol';
import type { SessionRanks } from '../../src/endpoint/authorize';
import { AttentionFeeds } from '../../src/endpoint/attention-feed';
import type { RemoteChannel } from '../../src/endpoint/channels';
import { Interest } from '../../src/endpoint/interest';
import { NO_RECORDS, type SessionRecord, type SessionTarget } from '../../src/endpoint/sources';
import { Subscriptions, type Plane } from '../../src/endpoint/subscriptions';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
type Msg = EndpointMessage & Record<string, unknown>;

function channel(capabilities: string[] = []): RemoteChannel & { sent: Msg[] } {
  const sent: Msg[] = [];
  return {
    key: 'direct:1',
    carrier: 'direct',
    id: 'ch-1',
    member: 'm-1',
    device: 'd-1',
    clientClass: 'native-mac',
    capabilities, // what the device listed in its h1, as a real channel holds it
    client: endableClientRef('d-1/ch-1'),
    closed: false,
    sent,
    send: (message: EndpointMessage) => (sent.push(message as Msg), true),
    transmit: (message: EndpointMessage) => (sent.push(message as Msg), Promise.resolve(true)),
    close: () => {},
    terminate: () => {},
    onClose: () => () => {},
  } as unknown as RemoteChannel & { sent: Msg[] };
}

/** A gate a test opens: what waits on it goes once `open` is called. */
function gate(): { wait: Promise<void>; open(): void } {
  let open: () => void = () => {};
  const wait = new Promise<void>((resolve) => (open = resolve));
  return { wait, open };
}

const item = (appSessionId: string, requestId: string) => ({ id: `att-${requestId}`, appSessionId, request: { requestId } });

/**
 * The machine (`attention.list`, `session.get`), the member's ranks (the engine sessions it views, under a head numbered
 * `head`), and one attention feed on a channel stand-in.
 */
function scene(options: { backlogBytes?: number; getFails?: (id: string) => boolean } = {}) {
  const machine = new Map<string, unknown[]>();
  const records = new Map<string, { appId: string; engineSessionId: string | null }>();
  const holds = { list: null as Promise<void> | null, get: new Map<string, Promise<void>>(), ranks: null as Promise<void> | null };
  const state = { head: 1, views: new Set<string>(), listFails: false, ranksRead: 0 };
  const ok = (value: unknown): HostResponse => ({ t: 'res', id: '0', ok: true, value });
  const feeds = new AttentionFeeds({
    dispatch: async (owner, name, input) => {
      if (name === 'attention.list') {
        const answer = [...machine.values()].flat();
        await holds.list;
        return state.listFails ? { t: 'res', id: '0', ok: false, error: { code: 'host_unavailable', message: 'away' } } : ok(answer);
      }
      if (name === 'session.get') {
        const id = (input as { appSessionId: string }).appSessionId;
        await holds.get.get(id);
        const record = records.get(id) ?? null; // the index as it stands when the read is answered
        if (options.getFails?.(id) === true) return { t: 'res', id: '0', ok: false, error: { code: 'timeout', message: 'slow' } };
        return ok(record);
      }
      // the question sheet's C6.1: the machine's index binds none of the sessions the sheet's standing check asks of
      if (name === 'sheet.session') return ok({ placement: null });
      throw new Error(`unexpected ${owner} ${name}`);
    },
    ranks: async (): Promise<SessionRanks> => {
      state.ranksRead += 1;
      const head = state.head;
      await holds.ranks;
      const current = () => state.head === head;
      return { current, holds: (placement) => current() && placement !== null && state.views.has(placement.target.session), ownsMachine: () => false, holdsRight: () => false };
    },
    log: () => {},
    backlogBytes: options.backlogBytes,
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
  const ch = channel();
  return {
    machine,
    records,
    holds,
    state,
    feeds,
    subs,
    ch,
    /** A session in the machine's index under engine session `eng-<id>`. */
    record(id: string, engine: string | null = `eng-${id}`) {
      records.set(id, { appId: id, engineSessionId: engine });
    },
    /** The session's items change on the machine. */
    change(id: string, items: unknown[]) {
      if (items.length === 0) machine.delete(id);
      else machine.set(id, items);
      feeds.event('machine', { name: 'attention.changed', payload: { appSessionId: id, items } });
    },
    open(credit = 1 << 22) {
      const m: MachineFeedSubMessage = { t: 'sub', sub: 'att', feed: 'attention', cursor: null, credit };
      subs.receive(ch, m, (c, message) => subs.start(c, message, {}));
    },
    credit(bytes: number) {
      subs.credit(ch, { t: 'credit', sub: 'att', bytes });
    },
    /** The member stops viewing the engine session `engine`: a record change (the table's re-check). */
    revoke(engine: string) {
      state.views.delete(engine);
      subs.recheck({ lane: 'B', session: engine, appSessionId: '' });
    },
    snaps: () => ch.sent.filter((m) => m.t === 'snap').map((m) => JSON.parse(m.body as string) as unknown[]),
    bodies: () => ch.sent.filter((m) => m.t === 'ev').map((m) => m.body),
    ended: () => ch.sent.filter((m) => m.t === 'ended') as ChannelMessage[],
  };
}

/** The subscription's credit spent before the feed queues anything (a stand-in message on the stream), so what it queues waits. */
function spend(s: ReturnType<typeof scene>): void {
  s.subs.get(s.ch, 'att')!.ev({ epoch: 'spent', seq: 0 }, { spent: true });
}

describe('the attention feed’s transitions', () => {
  it('reads the ranks again at a new head, sends nothing on the old ones meanwhile, and then the difference', async () => {
    const s = scene();
    s.record('app-1');
    s.record('app-2');
    s.machine.set('app-1', [item('app-1', 'r1')]);
    s.machine.set('app-2', [item('app-2', 'r2')]);
    s.state.views.add('eng-app-1');
    s.open();
    await settle();
    expect(s.snaps()).toEqual([[item('app-1', 'r1')]]);

    // A new head: the member owns app-2's machine now and no longer views app-1. Its ranks' read is held.
    const ranks = gate();
    s.holds.ranks = ranks.wait;
    s.state.head = 2;
    s.state.views = new Set(['eng-app-2']);
    s.subs.recheck();
    s.change('app-1', [item('app-1', 'r1'), item('app-1', 'r3')]);
    s.change('app-2', [item('app-2', 'r2'), item('app-2', 'r4')]);
    await settle();
    expect(s.bodies()).toEqual([]);
    ranks.open();
    await settle();
    expect(s.bodies()).toEqual([
      { appSessionId: 'app-1', items: [] },
      { appSessionId: 'app-2', items: [item('app-2', 'r2'), item('app-2', 'r4')] },
    ]);
    expect(s.ended()).toEqual([]);
  });

  it('weighs a session’s record heard while its placement is read with the read’s answer: each must allow the member', async () => {
    const s = scene();
    s.record('app-1');
    s.state.views.add('eng-app-1');
    s.open();
    await settle();
    expect(s.snaps()).toEqual([[]]);
    const read = gate();
    s.holds.get.set('app-1', read.wait);
    s.change('app-1', [item('app-1', 'r1')]);
    await settle();
    // The session moves to an engine session the member can't view, before the read (of the viewed one) lands.
    s.feeds.event('machine', { name: 'session.changed', payload: { record: { appId: 'app-1', engineSessionId: 'eng-other' }, cause: 'update', revision: 2 } });
    read.open();
    await settle();
    expect(s.bodies()).toEqual([]);
    s.feeds.event('machine', { name: 'session.changed', payload: { record: { appId: 'app-1', engineSessionId: 'eng-app-1' }, cause: 'update', revision: 3 } });
    expect(s.bodies()).toEqual([{ appSessionId: 'app-1', items: [item('app-1', 'r1')] }]);
  });

  // Fix wave 2: the index's live read can be ahead of the record changes it has published (they wait for its tick).
  it('shows nothing of a session whose read places it where the member can’t see, though a record heard meanwhile could', async () => {
    const s = scene();
    s.record('app-1');
    s.state.views = new Set(['eng-app-1', 'eng-2']);
    s.open();
    await settle();
    const read = gate();
    s.holds.get.set('app-1', read.wait);
    s.change('app-1', [item('app-1', 'r1')]);
    await settle();
    // Two moves: to eng-2 (viewed), heard; then to the private eng-3, whose notification waits for the index's tick.
    s.feeds.event('machine', { name: 'session.changed', payload: { record: { appId: 'app-1', engineSessionId: 'eng-2' }, cause: 'update', revision: 2 } });
    s.record('app-1', 'eng-3');
    read.open();
    await settle();
    expect(s.bodies()).toEqual([]);
    // The notification of eng-3 comes: still nothing; a move back to a viewed engine session shows it.
    s.feeds.event('machine', { name: 'session.changed', payload: { record: { appId: 'app-1', engineSessionId: 'eng-3' }, cause: 'update', revision: 3 } });
    expect(s.bodies()).toEqual([]);
    s.feeds.event('machine', { name: 'session.changed', payload: { record: { appId: 'app-1', engineSessionId: 'eng-2' }, cause: 'update', revision: 4 } });
    expect(s.bodies()).toEqual([{ appSessionId: 'app-1', items: [item('app-1', 'r1')] }]);
  });

  it('shows a session that moved twice while its placement was read, between engine sessions the member views', async () => {
    const s = scene();
    s.record('app-1');
    s.state.views = new Set(['eng-app-1', 'eng-2', 'eng-3']);
    s.open();
    await settle();
    const read = gate();
    s.holds.get.set('app-1', read.wait);
    s.change('app-1', [item('app-1', 'r1')]);
    await settle();
    s.feeds.event('machine', { name: 'session.changed', payload: { record: { appId: 'app-1', engineSessionId: 'eng-2' }, cause: 'update', revision: 2 } });
    s.record('app-1', 'eng-3');
    read.open();
    await settle();
    expect(s.bodies()).toEqual([{ appSessionId: 'app-1', items: [item('app-1', 'r1')] }]);
  });

  it('lays the changes heard while its snapshot’s read is out over the read’s answer, and places a session that names its engine session late', async () => {
    const s = scene();
    s.record('app-1');
    s.record('app-2', null); // its engine hasn't said its id: nobody's to rank
    s.state.views = new Set(['eng-app-1', 'eng-app-2']);
    s.machine.set('app-1', [item('app-1', 'r1')]);
    s.machine.set('app-2', [item('app-2', 'r2')]);
    const list = gate();
    s.holds.list = list.wait;
    s.open();
    await settle();
    s.change('app-1', [item('app-1', 'r1'), item('app-1', 'r3')]);
    list.open();
    await settle();
    expect(s.snaps()).toEqual([[item('app-1', 'r1'), item('app-1', 'r3')]]);
    // Its next change places it again, its record naming its engine session now.
    s.record('app-2');
    s.change('app-2', [item('app-2', 'r2'), item('app-2', 'r5')]);
    await settle();
    expect(s.bodies()).toEqual([{ appSessionId: 'app-2', items: [item('app-2', 'r2'), item('app-2', 'r5')] }]);
  });

  // Fix wave 1: a decision made when an output was queued is not one about when it leaves.
  it('takes back a snapshot still queued when a share is withdrawn, and queues it again cut to the rights now', async () => {
    const s = scene();
    s.record('app-1');
    s.record('app-2');
    s.machine.set('app-1', [item('app-1', 'r1')]);
    s.machine.set('app-2', [item('app-2', 'r2')]);
    s.state.views = new Set(['eng-app-1', 'eng-app-2']);
    s.open(1);
    spend(s);
    await settle();
    expect(s.snaps()).toEqual([]); // queued, waiting for credit
    s.revoke('eng-app-1');
    s.credit(1 << 20);
    await settle();
    expect(s.snaps()).toEqual([[item('app-2', 'r2')]]);
    expect(JSON.stringify(s.ch.sent)).not.toContain('att-r1');
  });

  it('takes back a change still queued when a share is withdrawn: the device gets the session emptied, never the item', async () => {
    const s = scene();
    s.record('app-1');
    s.machine.set('app-1', [item('app-1', 'r1')]);
    s.state.views.add('eng-app-1');
    s.open(1); // the snapshot spends it
    await settle();
    expect(s.snaps()).toEqual([[item('app-1', 'r1')]]);
    s.change('app-1', [item('app-1', 'r1'), item('app-1', 'private')]);
    await settle();
    expect(s.bodies()).toEqual([]);
    s.revoke('eng-app-1');
    s.credit(1 << 20);
    await settle();
    expect(s.bodies()).toEqual([{ appSessionId: 'app-1', items: [] }]);
    expect(JSON.stringify(s.ch.sent)).not.toContain('att-private');
  });

  it('holds what is queued while the ranks are read again at a new head, and lets it go once they still allow it', async () => {
    const s = scene();
    s.record('app-1');
    s.machine.set('app-1', [item('app-1', 'r1')]);
    s.state.views.add('eng-app-1');
    s.open(1);
    await settle();
    s.change('app-1', [item('app-1', 'r1'), item('app-1', 'r2')]);
    const ranks = gate();
    s.holds.ranks = ranks.wait;
    s.state.head = 2;
    s.subs.recheck();
    s.credit(1 << 20);
    await settle();
    expect(s.bodies()).toEqual([]);
    ranks.open();
    await settle();
    expect(s.bodies()).toEqual([{ appSessionId: 'app-1', items: [item('app-1', 'r1'), item('app-1', 'r2')] }]);
  });

  it('ends `behind` when a part-sent snapshot no longer stands', async () => {
    const s = scene();
    s.record('app-1');
    const big = Array.from({ length: 6 }, (_, i) => ({ ...item('app-1', `r${i}`), pad: 'p'.repeat(100 * 1024) }));
    s.machine.set('app-1', big);
    s.state.views.add('eng-app-1');
    s.open(1); // the first page goes, the rest wait for credit
    await settle();
    expect(s.ch.sent.filter((m) => m.t === 'snap').length).toBe(1);
    s.revoke('eng-app-1');
    await settle();
    expect(s.ended()).toEqual([{ t: 'ended', sub: 'att', reason: 'behind' }]);
  });

  it('ends `behind` when its snapshot alone passes the backlog bound', async () => {
    const s = scene({ backlogBytes: 2048 });
    s.record('app-1');
    s.machine.set('app-1', Array.from({ length: 60 }, (_, i) => item('app-1', `r${i}`)));
    s.state.views.add('eng-app-1');
    s.open(1);
    spend(s);
    await settle();
    expect(s.snaps()).toEqual([]);
    expect(s.ended()).toEqual([{ t: 'ended', sub: 'att', reason: 'behind' }]);
  });

  it('ends `unavailable` when the spine can’t place a session, rather than taking it for one nobody may rank', async () => {
    let failing = true;
    const s = scene({ getFails: () => failing });
    s.record('app-1');
    s.machine.set('app-1', [item('app-1', 'r1')]);
    s.state.views.add('eng-app-1');
    s.open();
    await settle();
    expect(s.snaps()).toEqual([]);
    expect(s.ended()).toEqual([{ t: 'ended', sub: 'att', reason: 'unavailable' }]);
    // The device's reopening, once the spine answers, places it.
    failing = false;
    s.open();
    await settle();
    expect(s.snaps()).toEqual([[item('app-1', 'r1')]]);
  });

  it('ends `unavailable` when the machine can’t answer its snapshot’s read', async () => {
    const s = scene();
    s.state.listFails = true;
    s.open();
    await settle();
    expect(s.ch.sent).toEqual([{ t: 'ended', sub: 'att', reason: 'unavailable' }]);
  });
});

// ---- The question sheet's C6.1 (docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md §P7) -----------------
// Every sheet item is admitted by the resolver on its own engine session, for every device; where both sides listed
// `rl2.sheet`, a terminal session's item is sent to a viewer, and the feed's bodies say which items are silent. The
// member's ranks here are by lane, as sminos's records are: a terminal session is ranked on its lane A record only.

const TERMINAL = '5eed0000-0000-4000-8000-00000000000a';
const RUN = '5eed0000-0000-4000-8000-00000000000b';
const OTHER = '5eed0000-0000-4000-8000-00000000000c';
const AT = '2026-11-28T10:00:00.000Z';

/** The sheet's "Question waiting" item of `session`'s question `q`, under the app session the index joins it to. */
const sheetItem = (appSessionId: string, session: string, q = 'q1') => ({
  id: `sheet:${session}:${q}`,
  appSessionId,
  sessionId: session,
  kind: 'async_input',
  request: { requestId: q, toolUseId: `call-${q}`, taskId: null, agentId: null },
  summary: 'Which one?',
  createdAt: AT,
  state: 'pending',
  stateChangedAt: AT,
  expiresAt: null,
});

/** A permission item of the app session `appSessionId`: not a sheet's, placed on its app session. */
const permItem = (appSessionId: string, id = 'perm-1') => ({ id, appSessionId, kind: 'permission', summary: 'Allow Bash?', createdAt: AT, state: 'pending', stateChangedAt: AT, expiresAt: null });
/** The same value freshly parsed, as each event of the machine's carries it. */
const fresh = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
/** The same item, asked at `createdAt`. */
const at = <T extends object>(item: T, createdAt: string): T => ({ ...item, createdAt });

/**
 * The machine (`attention.list`, `attention.snapshot`, `session.get`, `sheet.session`), the index's bindings, sminos's
 * records, and the member's ranks by lane (`<lane>:<engine session>` it views); one attention feed on a channel stand-in
 * that listed `rl2.sheet` or did not.
 */
function sheetScene(options: { listed?: boolean } = {}) {
  const listed = options.listed ?? false;
  const machine = new Map<string, unknown[]>();
  const silent = new Set<string>();
  const records = new Map<string, { appId: string; engineSessionId: string | null }>();
  const index = new Map<string, { appSessionId: string }>();
  const sminos = new Map<string, SessionRecord>();
  // the C6 recomposition (A-F2): the record a session has a role on, by session (none: it keeps its own)
  const keepers = new Map<string, { storage: string; keeper: string; keeperGen: number }>();
  // `refused`: the spine cannot load (another holds its lock, or it yielded); `loadsOnAsk`: it can, and the next
  // `sheet.session` loads it, the bindings ready from then (their own read loads nothing, as src/mawsd/sheet-seam.ts)
  // `heldAsk`: the next `sheet.session` waits for it (a request that waits on a load while newer ones are answered)
  const state = { head: 1, views: new Set<string>(), ready: true, refused: false, loadsOnAsk: false, getFails: new Set<string>(), ofFails: new Set<string>(), heldAsk: null as Promise<void> | null, asked: [] as string[] };
  const ok = (value: unknown): HostResponse => ({ t: 'res', id: '0', ok: true, value });
  const feeds = new AttentionFeeds({
    dispatch: async (owner, name, input) => {
      state.asked.push(name);
      if (name === 'attention.list') return ok([...machine.values()].flat());
      if (name === 'attention.snapshot') {
        const items = [...machine.values()].flat() as Array<{ id: string }>;
        return ok({ items, silent: items.map((item) => item.id).filter((id) => silent.has(id)) });
      }
      if (name === 'session.get') {
        const id = (input as { appSessionId: string }).appSessionId;
        if (state.getFails.has(id)) return { t: 'res', id: '0', ok: false, error: { code: 'host_unavailable', message: 'away' } };
        return ok(records.get(id) ?? null);
      }
      if (name === 'sheet.session') {
        const held = state.heldAsk;
        state.heldAsk = null;
        if (held !== null) await held;
        if (state.refused) return { t: 'res', id: '0', ok: false, error: { code: 'host_unavailable', message: 'the spine is refused' } };
        if (state.loadsOnAsk) state.ready = true;
        if (!state.ready) return { t: 'res', id: '0', ok: false, error: { code: 'internal', message: 'the index is unavailable' } };
        const session = (input as { session?: string }).session;
        const row = session === undefined ? undefined : index.get(session);
        return ok({ placement: row ?? null });
      }
      throw new Error(`unexpected ${owner} ${name}`);
    },
    ranks: async (): Promise<SessionRanks> => {
      const head = state.head;
      const current = () => state.head === head;
      return {
        current,
        holds: (placement) => current() && placement !== null && state.views.has(`${placement.target.lane}:${placement.target.session}`),
        ownsMachine: () => false,
        holdsRight: () => false,
      };
    },
    sheetListed: () => listed,
    // `ofFails`: an engine session whose own binding read fails while the index is otherwise ready
    bindings: {
      ready: () => state.ready,
      of: (session: string) => {
        if (state.ofFails.has(session)) throw new Error('the binding could not be read');
        return index.get(session) ?? null;
      },
      record: (session: string) => keepers.get(session) ?? null,
    },
    records: { record: (target: SessionTarget) => sminos.get(`${target.lane}:${target.session}`) ?? null },
    recheckRetryMs: [20, 20],
    log: () => {},
  } as ConstructorParameters<typeof AttentionFeeds>[0]);
  const plane: Plane = { open: (s) => feeds.open(s), close: (s) => feeds.close(s), stop: () => feeds.stop(), accessChanged: () => feeds.accessChanged() };
  const subs = new Subscriptions({
    authorize: () => Promise.resolve({ ok: true }) as never,
    planes: { A: plane, B: plane, feeds: plane },
    interest: new Interest({ interest: () => null, log: () => {} }),
    records: NO_RECORDS,
    now: () => Date.now(),
    log: () => {},
  });
  const ch = channel(listed ? ['rl2.sheet'] : []);
  /** Every item id the device was sent, in a snapshot (either shape) or a change. */
  const delivered = (): string[] => {
    const ids: string[] = [];
    for (const m of ch.sent) {
      if (m.t === 'snap') {
        const body = JSON.parse(m.body as string) as unknown[] | { items: unknown[] };
        ids.push(...(Array.isArray(body) ? body : body.items).map((item) => (item as { id: string }).id));
      }
      if (m.t === 'ev') ids.push(...((m.body as { items: unknown[] }).items ?? []).map((item) => (item as { id: string }).id));
    }
    return ids;
  };
  return {
    machine,
    silent,
    records,
    index,
    sminos,
    keepers,
    state,
    feeds,
    subs,
    ch,
    delivered,
    /** A terminal session: sminos's lane A record of `session`, and the index's record `appSessionId` that names it. */
    terminal(session: string, appSessionId: string, owners: string[] = ['m-1']) {
      sminos.set(`A:${session}`, { lane: 'A', session, owners });
      records.set(appSessionId, { appId: appSessionId, engineSessionId: session });
      index.set(session, { appSessionId });
    },
    /** A MAWS-run session: sminos's lane B record of `session`, run by the app session `appSessionId`. */
    run(session: string, appSessionId: string) {
      sminos.set(`B:${session}`, { lane: 'B', session, owners: ['m-1'] });
      records.set(appSessionId, { appId: appSessionId, engineSessionId: session });
      index.set(session, { appSessionId });
    },
    change(id: string, items: unknown[], quiet: string[] = []) {
      if (items.length === 0) machine.delete(id);
      else machine.set(id, items);
      feeds.event('machine', { name: 'attention.changed', payload: { appSessionId: id, items, silent: quiet } });
    },
    open(credit = 1 << 22) {
      const m: MachineFeedSubMessage = { t: 'sub', sub: 'att', feed: 'attention', cursor: null, credit };
      subs.receive(ch, m, (c, message) => subs.start(c, message, {}));
    },
    credit(bytes: number) {
      subs.credit(ch, { t: 'credit', sub: 'att', bytes });
    },
    snaps: () => ch.sent.filter((m) => m.t === 'snap').map((m) => JSON.parse(m.body as string) as unknown),
    bodies: () => ch.sent.filter((m) => m.t === 'ev').map((m) => m.body),
    seqs: () => ch.sent.filter((m) => m.t === 'ev').map((m) => m.seq),
    /** The next `sheet.session` waits until the returned release. */
    holdAsk(): () => void {
      let release: () => void = () => {};
      state.heldAsk = new Promise<void>((resolve) => (release = resolve));
      return release;
    },
    /** What the device was sent, the boot's epoch left out. */
    seen: () => ch.sent.map((m) => ({ ...m, ...(m.t === 'subbed' || m.t === 'snap' || m.t === 'ev' ? { epoch: 'e' } : {}) })),
    ended: () => ch.sent.filter((m) => m.t === 'ended') as ChannelMessage[],
  };
}

describe('the attention feed’s sheet items', () => {
  // A13's first test, written against master: its cut ranks the item on its app session as a MAWS-run one, so nobody
  // views a terminal session's item.
  it('sends a terminal session’s sheet item to a member who views the session, on a channel where both sides listed `rl2.sheet`', async () => {
    const s = sheetScene({ listed: true });
    s.terminal(TERMINAL, 'app-t');
    s.state.views.add(`A:${TERMINAL}`);
    s.machine.set('app-t', [sheetItem('app-t', TERMINAL)]);
    s.open();
    await settle();
    expect(s.delivered()).toContain(`sheet:${TERMINAL}:q1`);
  });

  it('withholds a terminal session’s sheet item where the device did not list `rl2.sheet`, and reads `attention.list` alone', async () => {
    const s = sheetScene();
    s.terminal(TERMINAL, 'app-t');
    s.state.views.add(`A:${TERMINAL}`);
    s.machine.set('app-t', [sheetItem('app-t', TERMINAL)]);
    s.open();
    await settle();
    expect(s.snaps()).toEqual([[]]);
    s.change('app-t', [sheetItem('app-t', TERMINAL), sheetItem('app-t', TERMINAL, 'q2')]);
    await settle();
    expect(s.bodies()).toEqual([]);
    expect(s.state.asked.filter((name) => name.startsWith('attention.'))).toEqual(['attention.list']);
  });

  it('admits a MAWS-run session’s sheet item on its own engine session, not on the one its app session runs now, for either kind of channel', async () => {
    for (const listed of [false, true]) {
      // app-r ran RUN and runs OTHER now; the index binds RUN to the record it discovered for the old transcript
      const scene = (views: string) => {
        const s = sheetScene({ listed });
        s.sminos.set(`B:${RUN}`, { lane: 'B', session: RUN, owners: ['m-1'] });
        s.sminos.set(`B:${OTHER}`, { lane: 'B', session: OTHER, owners: ['m-2'] });
        s.records.set('app-r', { appId: 'app-r', engineSessionId: OTHER });
        s.index.set(RUN, { appSessionId: 'app-old' });
        s.state.views.add(views);
        s.machine.set('app-r', [sheetItem('app-r', RUN)]);
        return s;
      };
      const own = scene(`B:${RUN}`);
      own.open();
      await settle();
      expect(own.delivered(), `listed: ${listed}`).toEqual([`sheet:${RUN}:q1`]);
      // master's cut ranks it on app-r's placement, OTHER, whose member then gets an item of a session it cannot view
      const moved = scene(`B:${OTHER}`);
      moved.open();
      await settle();
      expect(moved.delivered(), `listed: ${listed}`).toEqual([]);
    }
  });

  it('judges a waiting sheet item’s kind as it is taken: a MAWS-run item that turns out a terminal session’s is not sent where the device did not list `rl2.sheet`', async () => {
    for (const listed of [false, true]) {
      const s = sheetScene({ listed });
      s.run(RUN, 'app-r');
      s.state.views = new Set([`B:${RUN}`, `A:${RUN}`]); // the member views it under either kind
      s.open(1); // the snapshot spends the credit
      await settle();
      s.change('app-r', [sheetItem('app-r', RUN)]);
      await settle();
      expect(s.bodies()).toEqual([]); // waiting for credit
      s.sminos.set(`A:${RUN}`, { lane: 'A', session: RUN, owners: ['m-1'] }); // sminos's terminal record, no event said
      s.credit(1 << 20);
      await settle();
      if (listed) expect(s.delivered(), 'listed').toEqual([`sheet:${RUN}:q1`]);
      else {
        expect(s.delivered(), 'not listed').toEqual([]);
        expect(s.ended()).toEqual([{ t: 'ended', sub: 'att', reason: 'behind' }]);
      }
    }
  });

  it('sends no waiting sheet item whose binding moved with no event said, ending the stream `behind`; the feed opened again is cut afresh', async () => {
    const s = sheetScene({ listed: true });
    s.run(RUN, 'app-r');
    s.state.views.add(`B:${RUN}`);
    s.open(1);
    await settle();
    s.change('app-r', [sheetItem('app-r', RUN)]);
    await settle();
    s.index.delete(RUN); // the app session rebound: no record names RUN now
    s.credit(1 << 20);
    await settle();
    expect(s.delivered()).toEqual([]);
    expect(s.ended()).toEqual([{ t: 'ended', sub: 'att', reason: 'behind' }]);
    s.open();
    await settle();
    expect(s.snaps().at(-1)).toEqual({ items: [], silent: [] });
  });

  it('takes back a waiting sheet item whose session the member stopped viewing, telling the device nothing of it', async () => {
    const s = sheetScene({ listed: true });
    s.run(RUN, 'app-r');
    s.state.views.add(`B:${RUN}`);
    s.open(1);
    await settle();
    s.change('app-r', [sheetItem('app-r', RUN)]);
    await settle();
    s.state.views.delete(`B:${RUN}`);
    s.feeds.accessChanged();
    s.credit(1 << 20);
    await settle();
    expect(s.delivered()).toEqual([]);
    expect(s.ended()).toEqual([]);
  });

  // A14: a device that subscribes after the items were first told learns which of them were silent all along.
  it('says which items are silent in the snapshot and in each change where both sides listed `rl2.sheet`, and in neither shape where they did not', async () => {
    const listedScene = sheetScene({ listed: true });
    const plain = sheetScene();
    for (const s of [listedScene, plain]) {
      s.run(RUN, 'app-r');
      s.state.views.add(`B:${RUN}`);
      s.machine.set('app-r', [sheetItem('app-r', RUN, 'q1'), sheetItem('app-r', RUN, 'q2')]);
      s.silent.add(`sheet:${RUN}:q1`);
      s.open();
      await settle();
      s.change('app-r', [sheetItem('app-r', RUN, 'q1'), sheetItem('app-r', RUN, 'q2'), sheetItem('app-r', RUN, 'q3')], [`sheet:${RUN}:q1`, `sheet:${RUN}:q3`]);
      await settle();
    }
    expect(listedScene.snaps()).toEqual([{ items: [sheetItem('app-r', RUN, 'q1'), sheetItem('app-r', RUN, 'q2')], silent: [`sheet:${RUN}:q1`] }]);
    expect(listedScene.bodies()).toEqual([{ appSessionId: 'app-r', items: [sheetItem('app-r', RUN, 'q1'), sheetItem('app-r', RUN, 'q2'), sheetItem('app-r', RUN, 'q3')], silent: [`sheet:${RUN}:q1`, `sheet:${RUN}:q3`] }]);
    expect(listedScene.state.asked).toContain('attention.snapshot');
    expect(plain.snaps()).toEqual([[sheetItem('app-r', RUN, 'q1'), sheetItem('app-r', RUN, 'q2')]]);
    expect(plain.bodies()).toEqual([{ appSessionId: 'app-r', items: [sheetItem('app-r', RUN, 'q1'), sheetItem('app-r', RUN, 'q2'), sheetItem('app-r', RUN, 'q3')] }]);
  });

  it('withholds a sheet item it cannot judge while the bindings cannot be read, ends nothing, and sends it once they can (N23)', async () => {
    const s = sheetScene({ listed: true });
    s.terminal(TERMINAL, 'app-t');
    s.state.views.add(`A:${TERMINAL}`);
    s.machine.set('app-t', [sheetItem('app-t', TERMINAL)]);
    s.state.ready = false;
    s.open();
    await settle();
    expect(s.snaps()).toEqual([{ items: [], silent: [] }]);
    expect(s.ended()).toEqual([]);
    s.state.ready = true; // worked out again on the re-check backoff
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(s.bodies()).toEqual([{ appSessionId: 'app-t', items: [sheetItem('app-t', TERMINAL)], silent: [] }]);
  });

  it('ends `unavailable` when the bindings cannot be read for a sheet item the device holds', async () => {
    const s = sheetScene({ listed: true });
    s.terminal(TERMINAL, 'app-t');
    s.state.views.add(`A:${TERMINAL}`);
    s.machine.set('app-t', [sheetItem('app-t', TERMINAL)]);
    s.open();
    await settle();
    expect(s.delivered()).toEqual([`sheet:${TERMINAL}:q1`]);
    s.state.ready = false;
    s.change('app-t', [sheetItem('app-t', TERMINAL), sheetItem('app-t', TERMINAL, 'q2')]);
    await settle();
    expect(s.bodies()).toEqual([]);
    expect(s.ended()).toEqual([{ t: 'ended', sub: 'att', reason: 'unavailable' }]);
  });

  it('shows a member who views nothing the same messages, the bindings unreadable, whether the machine lists a sheet item they cannot view or none (N23)', async () => {
    const sent: unknown[][] = [];
    for (const withSheet of [true, false]) {
      const s = sheetScene({ listed: true });
      s.state.ready = false;
      // an app session the member views, its permission given; with the sheet, one it cannot be shown sits beside it
      s.records.set('app-p', { appId: 'app-p', engineSessionId: OTHER });
      s.state.views.add(`B:${OTHER}`);
      s.machine.set('app-p', withSheet ? [permItem('app-p'), sheetItem('app-p', RUN, 'q5')] : [permItem('app-p')]);
      if (withSheet) {
        s.run(RUN, 'app-r');
        s.machine.set('app-r', [sheetItem('app-r', RUN)]);
      }
      s.open();
      await settle();
      if (withSheet) {
        s.change('app-r', [sheetItem('app-r', RUN), sheetItem('app-r', RUN, 'q2')]);
        // the machine re-emits the whole list: the permission a fresh copy, unchanged, beside the sheet's next question
        s.change('app-p', [fresh(permItem('app-p')), sheetItem('app-p', RUN, 'q5'), sheetItem('app-p', RUN, 'q6')]);
      }
      await new Promise((resolve) => setTimeout(resolve, 60));
      sent.push(s.ch.sent.map((m) => ({ ...m, ...(m.t === 'subbed' || m.t === 'snap' ? { epoch: 'e' } : {}) })));
    }
    expect(sent[1]).toContainEqual(expect.objectContaining({ t: 'snap', body: JSON.stringify({ items: [permItem('app-p')], silent: [] }) }));
    expect(sent[0]).toEqual(sent[1]);
  });
});

describe('the attention feed’s sheet items below the floor and on the backoff (the question sheet’s C6.1)', () => {
  it('reads no placement for an app session that lists only sheet items: a read of it that would fail fails nothing, alike with a sheet the member cannot view and without (N23)', async () => {
    const sent: unknown[][] = [];
    for (const withSheet of [true, false]) {
      const s = sheetScene({ listed: true });
      s.state.getFails.add('app-h'); // the spine cannot answer for the sheet's app session
      s.records.set('app-p', { appId: 'app-p', engineSessionId: OTHER });
      s.state.views.add(`B:${OTHER}`);
      s.machine.set('app-p', [permItem('app-p')]);
      if (withSheet) {
        s.run(RUN, 'app-h'); // a MAWS-run session the member does not view
        s.machine.set('app-h', [sheetItem('app-h', RUN)]);
      }
      s.open();
      await settle();
      if (withSheet) s.change('app-h', [sheetItem('app-h', RUN), sheetItem('app-h', RUN, 'q2')]);
      await settle();
      sent.push(s.seen());
      expect(s.state.asked.filter((name) => name === 'session.get')).toEqual(['session.get']);
    }
    expect(sent[1]).toContainEqual(expect.objectContaining({ t: 'snap', body: JSON.stringify({ items: [permItem('app-p')], silent: [] }) }));
    expect(sent[0]).toEqual(sent[1]);
  });

  it('gives a waiting change taken back before it left its `seq`: the next change the device sees is numbered as if it never was', async () => {
    const seqs: unknown[][] = [];
    for (const hidden of [true, false]) {
      const s = sheetScene({ listed: true });
      s.run(RUN, 'app-r');
      s.state.views.add(`B:${RUN}`);
      s.records.set('app-p', { appId: 'app-p', engineSessionId: OTHER });
      s.state.views.add(`B:${OTHER}`);
      s.machine.set('app-p', [permItem('app-p')]);
      s.open(1);
      await settle();
      if (hidden) {
        s.change('app-r', [sheetItem('app-r', RUN)]); // queued for credit, then no longer the member's to see
        await settle();
        s.state.views.delete(`B:${RUN}`);
        s.feeds.accessChanged();
      }
      s.credit(1 << 20);
      await settle();
      s.change('app-p', [permItem('app-p'), permItem('app-p', 'perm-2')]);
      await settle();
      expect(s.delivered()).not.toContain(`sheet:${RUN}:q1`);
      seqs.push(s.seqs());
    }
    expect(seqs[1]).toEqual([1]);
    expect(seqs[0]).toEqual(seqs[1]);
  });

  it('asks `sheet.session` again on the backoff while the bindings cannot be read, so a spine that refused and then can load sends the withheld item with no other request', async () => {
    const s = sheetScene({ listed: true });
    s.terminal(TERMINAL, 'app-t');
    s.state.views.add(`A:${TERMINAL}`);
    s.machine.set('app-t', [sheetItem('app-t', TERMINAL)]);
    s.state.ready = false;
    s.state.refused = true;
    s.open();
    await settle();
    expect(s.snaps()).toEqual([{ items: [], silent: [] }]);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(s.bodies()).toEqual([]);
    // the lock is free: a request would load the spine; nothing else is asked or said
    s.state.refused = false;
    s.state.loadsOnAsk = true;
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(s.bodies()).toEqual([{ appSessionId: 'app-t', items: [sheetItem('app-t', TERMINAL)], silent: [] }]);
    expect(s.ended()).toEqual([]);
  });

  it('keeps the current ranks’ retry while an ask of older ranks is still out, and sends the withheld item once the spine can load, with no other event', async () => {
    const s = sheetScene({ listed: true });
    s.terminal(TERMINAL, 'app-t');
    s.state.views.add(`A:${TERMINAL}`);
    s.machine.set('app-t', [sheetItem('app-t', TERMINAL)]);
    s.state.ready = false;
    s.open();
    await settle();
    // the first retry's ask waits on a load that does not come
    const release = s.holdAsk();
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(s.state.heldAsk).toBeNull();
    // a new head: the ranks are read again, their ask answered at once (unavailable), and the item withheld again
    s.state.head = 2;
    s.feeds.accessChanged();
    await new Promise((resolve) => setTimeout(resolve, 60)); // the new ranks' retry fires while the old ask is out
    release(); // the old ask returns, of older ranks
    s.state.loadsOnAsk = true; // the spine can load now; nothing is said
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(s.bodies()).toEqual([{ appSessionId: 'app-t', items: [sheetItem('app-t', TERMINAL)], silent: [] }]);
    expect(s.ended()).toEqual([]);
  });
});

describe('what an attention device sees depends on nothing it cannot view (the question sheet’s C6.1, the branch review)', () => {
  const [P, Q, X] = ['5eed0000-0000-4000-8000-0000000000a1', '5eed0000-0000-4000-8000-0000000000a2', '5eed0000-0000-4000-8000-0000000000a3'];

  it('keeps a feed that holds a sheet item as it was, the bindings unreadable, whether or not a session it cannot view changes; a change of access still ends it (N23)', async () => {
    const seen: unknown[][] = [];
    for (const changed of [true, false]) {
      const s = sheetScene({ listed: true });
      s.terminal(TERMINAL, 'app-t');
      s.state.views.add(`A:${TERMINAL}`);
      s.machine.set('app-t', [sheetItem('app-t', TERMINAL)]);
      s.run(RUN, 'app-h');
      s.machine.set('app-h', [sheetItem('app-h', RUN)]); // a MAWS-run session the member does not view
      s.open();
      await settle();
      expect(s.delivered()).toEqual([`sheet:${TERMINAL}:q1`]);
      s.state.ready = false; // the bindings cannot be read; the device holds app-t's item, which nothing changes
      if (changed) s.change('app-h', [sheetItem('app-h', RUN), sheetItem('app-h', RUN, 'q2')]);
      await new Promise((resolve) => setTimeout(resolve, 60)); // past the backoff's retries
      seen.push(s.seen());
      expect(s.ended(), String(changed)).toEqual([]);
      s.feeds.accessChanged();
      await settle();
      expect(s.ended(), String(changed)).toEqual([{ t: 'ended', sub: 'att', reason: 'unavailable' }]);
    }
    expect(seen[0]).toEqual(seen[1]);
  });

  it('orders the opening snapshot, and the changes a device out of credit is sent, by the earliest item it is sent of each session, alike whether an item it cannot view is earlier still or made a session known first', async () => {
    const [T0, T1, T2, T3, T4] = ['2026-11-28T09:00:00.000Z', '2026-11-28T09:01:00.000Z', '2026-11-28T09:02:00.000Z', '2026-11-28T09:03:00.000Z', '2026-11-28T09:04:00.000Z'];
    const seen: Array<{ snap: unknown; order: unknown[] }> = [];
    for (const hidden of [true, false]) {
      const s = sheetScene({ listed: true });
      for (const [id, engine] of [['app-p', P], ['app-q', Q], ['app-x', X]] as const) {
        s.records.set(id, { appId: id, engineSessionId: engine });
        s.state.views.add(`B:${engine}`);
      }
      s.run(RUN, 'app-r'); // a MAWS-run session the member does not view, whose sheet item app-p's list carries
      s.state.views.delete(`B:${RUN}`);
      const secret = at(sheetItem('app-p', RUN), T0); // earlier than anything the device is sent
      // the machine lists its sessions in the order it first heard of each: with the hidden item, app-p first
      if (hidden) s.machine.set('app-p', [secret]);
      s.machine.set('app-q', [at(permItem('app-q'), T2)]);
      s.machine.set('app-p', hidden ? [at(permItem('app-p'), T3), secret] : [at(permItem('app-p'), T3)]);
      s.open(1); // the snapshot spends the credit
      await settle();
      s.change('app-x', [at(permItem('app-x'), T1)]); // waiting for credit
      await settle();
      s.change('app-p', [at(permItem('app-p'), T3), at(permItem('app-p', 'perm-2'), T4), ...(hidden ? [secret] : [])]);
      s.change('app-q', [at(permItem('app-q'), T2), at(permItem('app-q', 'perm-2'), T4)]);
      await settle();
      s.credit(1 << 20);
      await settle();
      seen.push({ snap: s.snaps(), order: s.bodies().map((body) => (body as { appSessionId: string }).appSessionId) });
      expect(s.delivered()).not.toContain(`sheet:${RUN}:q1`);
    }
    expect(seen[1]).toEqual({ snap: [{ items: [at(permItem('app-q'), T2), at(permItem('app-p'), T3)], silent: [] }], order: ['app-x', 'app-q', 'app-p'] });
    expect(seen[0]).toEqual(seen[1]);
  });

  it('orders them as the machine lists them where no item is hidden and its sessions were first heard of in the order of their items (master’s order)', async () => {
    const [T1, T2, T3, T5] = ['2026-11-28T09:01:00.000Z', '2026-11-28T09:02:00.000Z', '2026-11-28T09:03:00.000Z', '2026-11-28T09:05:00.000Z'];
    const s = sheetScene({ listed: false });
    const sessions = [['app-z', P, T1], ['app-m', Q, T2], ['app-a', X, T3]] as const; // the machine's order, not the ids'
    for (const [id, engine, created] of sessions) {
      s.records.set(id, { appId: id, engineSessionId: engine });
      s.state.views.add(`B:${engine}`);
      s.machine.set(id, [at(permItem(id), created)]);
    }
    s.open(0); // the snapshot waits for credit, and the changes heard meanwhile compete once it is taken
    await settle();
    for (const [id, , created] of [...sessions].reverse()) s.change(id, [at(permItem(id), created), at(permItem(id, 'perm-2'), T5)]);
    await settle();
    s.credit(1 << 20);
    await settle();
    expect(s.snaps()).toEqual([sessions.map(([id, , created]) => at(permItem(id), created))]);
    expect(s.bodies().map((body) => (body as { appSessionId: string }).appSessionId)).toEqual(['app-z', 'app-m', 'app-a']);
  });
});

describe('what an attention device sees depends on no sheet it was not given (the question sheet’s C6.1, the branch review’s second round)', () => {
  it('keeps a feed that holds a sheet item as it was, the bindings unreadable, whether or not an item of a sheet it cannot view in the same app session changes; a change of access still ends it (N23)', async () => {
    const seen: unknown[][] = [];
    for (const changed of [true, false]) {
      const s = sheetScene({ listed: true });
      s.terminal(TERMINAL, 'app-x');
      s.state.views.add(`A:${TERMINAL}`);
      s.run(RUN, 'app-x'); // a MAWS-run session the member does not view, its sheet listed under the same app session
      s.machine.set('app-x', [sheetItem('app-x', TERMINAL), sheetItem('app-x', RUN)]);
      s.open();
      await settle();
      expect(s.delivered()).toEqual([`sheet:${TERMINAL}:q1`]);
      s.state.ready = false; // the bindings cannot be read; the device holds app-x's terminal item, which nothing changes
      if (changed) s.change('app-x', [fresh(sheetItem('app-x', TERMINAL)), sheetItem('app-x', RUN), sheetItem('app-x', RUN, 'q2')], [`sheet:${RUN}:q2`]);
      await new Promise((resolve) => setTimeout(resolve, 60)); // past the backoff's retries
      seen.push(s.seen());
      expect(s.ended(), String(changed)).toEqual([]);
      s.feeds.accessChanged();
      await settle();
      expect(s.ended(), String(changed)).toEqual([{ t: 'ended', sub: 'att', reason: 'unavailable' }]);
    }
    expect(seen[0]).toEqual(seen[1]);
  });

  it('sends a new question of a sheet the member views, heard in an app session it holds an item of while the bindings cannot be read, once they can, ending nothing', async () => {
    const s = sheetScene({ listed: true });
    s.terminal(TERMINAL, 'app-x');
    s.state.views.add(`A:${TERMINAL}`);
    s.run(RUN, 'app-x');
    s.state.views.add(`B:${RUN}`); // viewed, with nothing on its sheet yet
    s.machine.set('app-x', [sheetItem('app-x', TERMINAL)]);
    s.open();
    await settle();
    s.state.ready = false;
    s.change('app-x', [sheetItem('app-x', TERMINAL), sheetItem('app-x', RUN)]);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(s.bodies()).toEqual([]);
    expect(s.ended()).toEqual([]);
    s.state.ready = true; // worked out again on the backoff
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(s.bodies()).toEqual([{ appSessionId: 'app-x', items: [sheetItem('app-x', TERMINAL), sheetItem('app-x', RUN)], silent: [] }]);
    expect(s.ended()).toEqual([]);
  });

  it('sends an item left out of the snapshot as the member’s to view once a share made while the bindings cannot be read can be judged, with no other event', async () => {
    const s = sheetScene({ listed: true });
    s.terminal(TERMINAL, 'app-t');
    s.machine.set('app-t', [sheetItem('app-t', TERMINAL)]); // not the member's to view: left out of the snapshot
    s.open();
    await settle();
    expect(s.snaps()).toEqual([{ items: [], silent: [] }]);
    s.state.ready = false;
    s.state.views.add(`A:${TERMINAL}`); // shared during the outage
    s.feeds.accessChanged();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(s.bodies()).toEqual([]);
    expect(s.ended()).toEqual([]);
    s.state.ready = true; // nothing is said; the backoff works it out again
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(s.bodies()).toEqual([{ appSessionId: 'app-t', items: [sheetItem('app-t', TERMINAL)], silent: [] }]);
    expect(s.ended()).toEqual([]);
  });
});

describe('what an attention device is sent of a session beside a sheet it cannot judge (the question sheet’s C6.1, the branch review’s round 2b)', () => {
  it('sends a first question of a sheet the member views at once, alike whether a sheet in the same app session whose own binding cannot be read sits beside it, and that sheet once it can be (N23)', async () => {
    const sent: unknown[][] = [];
    for (const withB of [true, false]) {
      const s = sheetScene({ listed: true });
      s.terminal(TERMINAL, 'app-x'); // A: the member views it, nothing on its sheet yet
      s.state.views.add(`A:${TERMINAL}`);
      if (withB) {
        s.run(RUN, 'app-x'); // B: listed under the same app session; its own binding read fails, the index otherwise ready
        s.state.views.add(`B:${RUN}`);
        s.state.ofFails.add(RUN);
        s.machine.set('app-x', [sheetItem('app-x', RUN)]);
      }
      s.open();
      await settle();
      expect(s.snaps(), String(withB)).toEqual([{ items: [], silent: [] }]);
      s.change('app-x', [sheetItem('app-x', TERMINAL), ...(withB ? [sheetItem('app-x', RUN)] : [])]); // A's first question
      await settle();
      expect(s.bodies(), String(withB)).toEqual([{ appSessionId: 'app-x', items: [sheetItem('app-x', TERMINAL)], silent: [] }]);
      sent.push(s.seen());
      expect(s.ended(), String(withB)).toEqual([]);
      if (withB) {
        s.state.ofFails.delete(RUN); // B's binding can be read: the backoff works it out again, with no other event
        await new Promise((resolve) => setTimeout(resolve, 60));
        expect(s.bodies().at(-1)).toEqual({ appSessionId: 'app-x', items: [sheetItem('app-x', TERMINAL), sheetItem('app-x', RUN)], silent: [] });
        expect(s.ended()).toEqual([]);
      }
    }
    expect(sent[0]).toEqual(sent[1]);
  });
});

// The C6 recomposition (A-F2): at a keeper change the endpoint hears the record's new keeper (a `sheet.changed`, which
// works out every feed as a change of access) before the attention service moves the item to the new keeper's app
// session. An item still listed under the old keeper's session waits for that move, so a member granted on the new keeper
// alone is never sent it under the old session's group, which their app would draw, and notify, on the old row.
describe('a sheet item at a keeper change (the C6 recomposition)', () => {
  const [X, Y] = ['5eed0000-0000-4000-8000-00000000000d', '5eed0000-0000-4000-8000-00000000000e'];
  it('sends a member granted on the new keeper alone nothing under the old session’s group, and the moved item once, under the new one', async () => {
    const s = sheetScene({ listed: true });
    s.terminal(X, 'app-x');
    s.terminal(Y, 'app-y');
    s.state.views.add(`A:${Y}`); // Y alone
    s.machine.set('app-x', [sheetItem('app-x', X)]);
    s.open();
    await settle();
    expect(s.snaps()).toEqual([{ items: [], silent: [] }]);
    // X's conversation moved to Y: the record, stored under X, is kept by Y, under either address
    const kept = { storage: X, keeper: Y, keeperGen: 1 };
    s.keepers.set(X, kept);
    s.keepers.set(Y, kept);
    s.feeds.accessChanged(); // the endpoint's `#sheetKeeper`, at the record's `sheet.changed`
    await settle();
    expect(s.bodies()).toEqual([]);
    // the attention service moves the item: X's app session emptied, Y's given it, its id still the record's
    const moved = { ...sheetItem('app-y', X), sessionId: Y };
    s.change('app-x', []);
    s.change('app-y', [moved]);
    await settle();
    expect(s.bodies()).toEqual([{ appSessionId: 'app-y', items: [moved], silent: [] }]);
    expect(s.ended()).toEqual([]);
  });

  // The branch review: an item queued for credit under the old keeper's group, when the keeper changes, is judged again
  // on the keeper the item names, so it is taken back, and the moved item goes under the new group alone
  it('takes back an item queued under the old session’s group when the keeper changes, and sends the moved item under the new one', async () => {
    const s = sheetScene({ listed: true });
    s.terminal(X, 'app-x');
    s.terminal(Y, 'app-y');
    s.state.views.add(`A:${X}`);
    s.state.views.add(`A:${Y}`);
    s.open(1);
    await settle();
    s.change('app-x', [sheetItem('app-x', X)]); // queued for credit, under X's group
    await settle();
    const kept = { storage: X, keeper: Y, keeperGen: 1 };
    s.keepers.set(X, kept);
    s.keepers.set(Y, kept);
    s.feeds.accessChanged();
    const moved = { ...sheetItem('app-y', X), sessionId: Y };
    s.change('app-x', []);
    s.change('app-y', [moved]);
    s.credit(1 << 20);
    await settle();
    expect(s.bodies()).toEqual([{ appSessionId: 'app-y', items: [moved], silent: [] }]);
    expect(s.ended()).toEqual([]);
  });
});
