// What main holds of a machine's statements about a session (RW6, contract X4), through the two adapters that feed it,
// over a fake link: what stands, what no longer does, and which point a view stands at.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { TERMINAL_RECORDS_CAPABILITY } from '@shared/ipc/remote-unavailable';
import { NO_PROJECT } from '@shared/ipc/schema/layout';
import { addressOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { FakeLink, MINI, type FakeSub } from '../../../test/lane-b/fake-link';
import { record, status } from '../../../test/support/builders';
import { createRemoteLaneA } from '../lane-a/remote';
import { createRemoteLaneB } from '../lane-b/remote';
import { createStatedSessions } from './stated';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const LOCAL = 'LocalMachineRef0000000' as MachineRef;
const APP = 'app-1';
const PEERS = ['rl2.ready-mark', 'rl2.feeds', 'rl2.stated', TERMINAL_RECORDS_CAPABILITY];
const NOTHING = { conversation: null, launch: null, ledger: null, standing: null };
const YOURS = { yours: true, mark: 'standing-1' };

async function lab({ peers = PEERS, terminal = false } = {}) {
  const link = new FakeLink();
  link.peers = [...peers];
  link.answers.set('session.get', (input) => ({ ok: true, output: record(String(input.appSessionId)) }));
  link.answers.set('session.terminalRecord', (input) => ({ ok: true, output: { ...record('P-1' as AppSessionId), engineSessionId: String(input.session) } }));
  const id = addressOf(MINI, APP as AppSessionId);
  const listeners = new Set<() => void>();
  let tabs: unknown = { version: 3, current: NO_PROJECT, sets: { [NO_PROJECT]: { panes: [{ tabs: [{ id: `session:${id}`, kind: 'session', appSessionId: id, pinned: false }], activeTabId: `session:${id}` }], focusedPane: 0, splitRatio: 0.5 } }, closedTabs: [] };
  const remote = (machine: MachineRef) => (machine === MINI ? link : null);
  const stated = createStatedSessions({ remote, log: () => {} });
  const changes: string[] = [];
  const lanes = new Map<string, 'A' | 'B'>();
  stated.onChange((_machine, session) => void changes.push(session));
  const laneB = createRemoteLaneB({
    local: LOCAL, stated, remote, onRemote: () => () => {}, emit: () => {}, log: () => {},
    layout: { get: (key) => (key === 'main.tabs' ? tabs : null) as never, onChange: (listener) => (listeners.add(listener as () => void), () => {}) },
    laneOf: (_machine, session) => lanes.get(session) ?? (terminal ? 'A' : 'B'),
  });
  const laneA = createRemoteLaneA({ local: LOCAL, stated, emit: () => {}, log: () => {} });
  await vi.advanceTimersByTimeAsync(0);
  const sub = (feed: string | undefined): FakeSub => link.open().find((s) => s.request.feed === feed && s.request.session !== undefined)!;
  let seq = 0;
  return {
    link, stated, changes, lanes, laneA, laneB,
    stream: () => sub(undefined).sink,
    feed: () => sub('checkout').sink,
    of: () => stated.of(MINI, APP),
    closeTab() {
      tabs = null;
      for (const listener of listeners) listener.call(null, ...(['main.tabs'] as unknown as []));
    },
    at: (given: (row: string | null) => boolean) => stated.at(MINI, APP, given),
    /** The app session's stream current on launch L1, its status saying `conversation`. */
    runs(conversation: unknown) {
      const { sink } = sub(undefined);
      sink.subbed('snapshot', { epoch: 'L1', seq: 0 });
      this.says(conversation);
      if (peers.includes('rl2.ready-mark')) sink.ready!({ epoch: 'L1', seq: 0 }, []);
    },
    says: (conversation: unknown) => sub(undefined).sink.snapshot({ epoch: 'L1', seq: ++seq }, { status: { ...status(APP), launchId: 'L1', ...(conversation === undefined ? {} : { conversation }) } }),
    feeds(payload: unknown, open = true) {
      const { sink } = sub('checkout');
      if (open) sink.subbed('snapshot', { epoch: 'c', seq: 0 });
      sink.event({ epoch: 'c', seq: ++seq }, { name: 'session.stated', payload });
    },
  };
}

describe('an app session', () => {
  it('tells listeners when releasing the last stream clears the ledger alone', () => {
    const link = new FakeLink();
    const stated = createStatedSessions({ remote: () => link, log: () => {} });
    link.tellLedgers({ 'engine-host': 'led-1' });
    const ledgers: (string | null)[] = [];
    stated.onChange(() => ledgers.push(stated.of(MINI, APP).ledger));
    stated.streamed(MINI, APP, { lane: 'B', conversation: null, launch: null, current: false });
    stated.streamed(MINI, APP, null);
    expect(stated.of(MINI, APP)).toEqual(NOTHING);
    expect(ledgers).toEqual(['led-1', null]);
  });

  it('has its stream’s point and launch, its feed’s standing and its engine host’s ledger, and says each change once', async () => {
    const l = await lab();
    expect(l.of()).toEqual(NOTHING);
    l.runs({ name: 'n', mark: 'r-1' });
    l.feeds({ appSessionId: APP, standing: YOURS, conversation: { name: 'n', mark: 'r-0' } });
    l.link.tellLedgers({ 'engine-host': 'led-1', sminos: 'led-2' });
    expect(l.of()).toEqual({ conversation: { name: 'n', mark: 'r-1' }, launch: 'L1', ledger: 'led-1', standing: YOURS });
    const told = l.changes.length;
    l.says({ name: 'n', mark: 'r-1' });
    expect(l.changes.length).toBe(told);
    l.says({ name: 'n', mark: null });
    expect(l.changes.length).toBe(told + 1);
    expect(l.of().conversation).toEqual({ name: 'n', mark: null });
  });

  it('that its machine doesn’t run stands where its feed says, once its stream ended', async () => {
    const l = await lab();
    l.runs({ name: 'n', mark: 'r-1' });
    l.feeds({ appSessionId: APP, standing: YOURS, conversation: { name: 'n', mark: 'r-2' } });
    l.stream().ended('unavailable', 'not-running');
    expect(l.of()).toMatchObject({ conversation: { name: 'n', mark: 'r-2' }, launch: null, standing: YOURS });
  });

  it('is still known by its last word once the connection is lost, and by the answer of a machine asked with no tab open', async () => {
    const l = await lab();
    expect(l.stated.last(MINI, APP)).toBeNull();
    l.runs({ name: 'n', mark: 'r-1' });
    l.feeds({ appSessionId: APP, standing: YOURS, conversation: { name: 'n', mark: 'r-0' }, waits: true });
    l.link.lose();
    expect(l.stated.last(MINI, APP)).toEqual({ lane: 'B', standing: YOURS, waits: true, conversation: { name: 'n', mark: 'r-1' } });
    expect(l.stated.atLast(MINI, APP, (row) => row === 'r-1')).toEqual({ name: 'n', mark: 'r-1' });
    expect(l.stated.atLast(MINI, APP, (row) => row === 'r-0'), 'its view hadn’t the last row').toBeNull();
    l.stated.answered(MINI, 'app-2', 'B', { appSessionId: 'app-2', standing: { yours: false, mark: null } });
    expect(l.stated.last(MINI, 'app-2')).toEqual({ lane: 'B', standing: { yours: false, mark: null }, waits: false, conversation: null });
  });

  it('has nothing stated once the connection is lost, until its machine says it again on the next', async () => {
    const l = await lab();
    l.runs({ name: 'n', mark: 'r-1' });
    l.feeds({ appSessionId: APP, standing: YOURS });
    l.link.tellLedgers({ 'engine-host': 'led-1' });
    const told = l.changes.length;
    l.link.lose();
    expect(l.of()).toEqual(NOTHING);
    expect(l.changes.length).toBeGreaterThan(told);
    l.link.relink();
    expect(l.of().standing, 'before the feed is answered there').toBeNull();
    l.feed().subbed('snapshot', { epoch: 'c2', seq: 0 });
    expect(l.of().standing, 'the last channel’s word').toBeNull();
    l.feeds({ appSessionId: APP, standing: { yours: true, mark: 'standing-2' } }, false);
    expect(l.of().standing).toEqual({ yours: true, mark: 'standing-2' });
  });

  // A session keeps its id when it moves to another machine
  it('that moved to another machine has nothing there of what the machine it left stated', () => {
    const [here, there] = [new FakeLink(), new FakeLink('OtherMachineRef0000000' as MachineRef)];
    for (const link of [here, there]) link.peers = PEERS;
    const stated = createStatedSessions({ remote: (machine) => (machine === MINI ? here : there), log: () => {} });
    stated.streamed(MINI, APP, { lane: 'B', conversation: { name: 'n', mark: 'r-1' }, launch: 'L1', current: true });
    stated.fed(MINI, APP, 'B', { appSessionId: APP, standing: YOURS });
    expect(stated.of(there.machine, APP)).toEqual(NOTHING);
    stated.fed(there.machine, APP, 'B', { appSessionId: APP, standing: { yours: true, mark: 'standing-2' } });
    expect([stated.of(MINI, APP).standing, stated.of(there.machine, APP).standing]).toEqual([YOURS, { yours: true, mark: 'standing-2' }]);
  });

  it('has no standing once its feed ended, or said what doesn’t read', async () => {
    const l = await lab();
    l.feeds({ appSessionId: APP, standing: YOURS });
    l.feeds({ appSessionId: APP, standing: { yours: 'yes' } }, false);
    expect(l.of().standing).toBeNull();
    l.feeds({ appSessionId: APP, standing: YOURS }, false);
    expect(l.of().standing).toEqual(YOURS);
    l.feed().ended('behind');
    expect(l.of().standing).toBeNull();
  });

  it('has no point or launch of the status before one that doesn’t read', async () => {
    const l = await lab();
    l.runs({ name: 'n', mark: 'r-1' });
    l.stream().snapshot({ epoch: 'L1', seq: 90 }, { status: { launchId: 7 } });
    expect(l.of()).toMatchObject({ conversation: null, launch: null });
    l.says({ name: 'n', mark: 'r-2' });
    expect(l.of().launch).toBe('L1');
    l.stream().snapshot({ epoch: 'L1', seq: 91 }, { status: null });
    expect(l.of()).toMatchObject({ conversation: null, launch: null });
  });

  it('has nothing of a stream that was let go while a send is still out', async () => {
    const l = await lab();
    l.runs({ name: 'n', mark: 'r-1' });
    const ctx = { client: { id: 'page', onGone: () => () => {} }, target: MINI } as never;
    void l.laneB.dispatch(l.link, 'session.send', { appSessionId: APP, content: 'hi' } as never, ctx);
    await vi.advanceTimersByTimeAsync(0);
    expect(l.link.acts).toHaveLength(1);
    l.closeTab();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(l.of()).toEqual(NOTHING);
  });

  it('has nothing stated by an older machine: a status without the field, a feed on a channel that lists none', async () => {
    const l = await lab({ peers: ['rl2.ready-mark', 'rl2.feeds'] });
    l.runs(undefined);
    l.feeds({ appSessionId: APP, standing: YOURS });
    expect(l.of()).toMatchObject({ conversation: null, standing: null });
    const older = await lab({ peers: ['rl2.feeds', 'rl2.stated'] }); // no `ready`: nothing vouches for the view
    older.runs({ name: 'n', mark: 'r-1' });
    expect(older.of()).toMatchObject({ conversation: null, launch: null });
  });
});

describe('the point a view stands at', () => {
  // the statement and the rows come with no order between them: neither first may pass for the other
  it('is the machine’s only once the view was given the row it names, whichever came first', async () => {
    const l = await lab();
    const view = new Set<string | null>(['r-1']);
    const given = (row: string | null) => view.has(row);
    l.runs({ name: 'n', mark: 'r-1' });
    expect(l.at(given)).toEqual({ name: 'n', mark: 'r-1' });
    l.says({ name: 'n', mark: 'r-2' }); // stated before the row it names is drawn
    expect(l.at(given)).toBeNull();
    view.add('r-2');
    expect(l.at(given)).toEqual({ name: 'n', mark: 'r-2' });
    view.add('r-3'); // the row before its statement: the point is still the older one, which the machine finds passed
    expect(l.at(given)).toEqual({ name: 'n', mark: 'r-2' });
    l.says({ name: 'n', mark: null }); // a turn runs
    expect(l.at(given)).toBeNull();
  });

  it('is held to the view as well where the feed states it, and is an empty conversation’s only for an empty view', async () => {
    const l = await lab();
    l.feeds({ appSessionId: APP, standing: YOURS, conversation: { name: 'n', mark: 'r-2' } });
    expect(l.at((row) => row === 'r-1')).toBeNull();
    expect(l.at((row) => row === 'r-2')).toEqual({ name: 'n', mark: 'r-2' });
    l.feeds({ appSessionId: APP, standing: YOURS, conversation: { name: 'n', mark: 'empty' } }, false);
    expect(l.at((row) => row === null)).toEqual({ name: 'n', mark: 'empty' });
    expect(l.at((row) => row === 'r-1')).toBeNull();
  });
});

describe('a terminal session', () => {
  const plane = (kind: string, body: unknown) => ({ project: 'p', machine: 'mini', session: APP, kind, sub: 'u', n: 0, body });
  const snapshot = (extra: object) => plane('snapshot', { rows: [], more: false, subagents: [], streaming: [], presence: { record: { status: 'idle' }, bridge: true, launch: 'L1', capabilities: {} }, ...extra });

  it('has its bridge’s point and launch, sminos’s ledger, and the standing its record’s feed states', async () => {
    const l = await lab({ terminal: true });
    const client = { onGone: () => () => {} };
    await l.laneA.dispatch(l.link, 'laneA.watch', { appSessionId: APP }, { client } as never);
    l.link.tellLedgers({ 'engine-host': 'led-1', sminos: 'led-2' });
    const { sink } = l.link.open().find((s) => s.request.session?.lane === 'A')!;
    sink.subbed('snapshot', { epoch: 'e', seq: 1 });
    sink.snapshot({ epoch: 'e', seq: 1 }, snapshot({ conversation: { name: 'n', mark: 'r-1' } }));
    expect(l.of().conversation, 'before the view is current').toBeNull();
    sink.ready!({ epoch: 'e', seq: 1 }, []);
    l.feeds({ appSessionId: 'P-1', standing: YOURS });
    expect(l.of()).toEqual({ conversation: { name: 'n', mark: 'r-1' }, launch: 'L1', ledger: 'led-2', standing: YOURS });
    sink.event({ epoch: 'e', seq: 2 }, plane('conversation', { name: 'n', mark: null }));
    expect(l.of().conversation).toEqual({ name: 'n', mark: null });
    sink.snapshot({ epoch: 'e', seq: 3 }, snapshot({})); // an sminos that states none
    expect(l.of().conversation).toBeNull();
    sink.ended('unavailable', 'service');
    expect(l.of()).toMatchObject({ launch: null, standing: YOURS });
    l.lanes.set('P-1', 'B'); // its record is MAWS's own again: the feed's end is still the terminal's
    l.feed().ended('behind');
    expect(l.of().standing).toBeNull();
  });
});
