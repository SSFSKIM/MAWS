// The window's store of Peers answers (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §3, §5, §6; M2's
// Decisions): it watches a shown session before it lists it, keeps one answer per shown session and per opened row,
// holds the highest revision it has heard, never draws an answer stamped lower, re-asks on a raise only while a tool
// shows the key, empties at once on a raise that says the reader's view could have shrunk, and forgets a level whose
// disclosure closed.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import type { Peer, PeersRead } from '@shared/peers/model';
import { fakeClient, type FakeClient } from '../../../../../test/support/fake-client';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../../test/support/machine';
import { addressOf } from '@shared/machine/address';
import { connectPeers, keepLevel, retryPeers, showLevel, showPeers, touchPeers, usePeers } from './store';
import { resetThreadStanding, useThreadStanding } from '../../sessions/thread-standing'; // M3

// The window's own client, which the app never hands the store: its first use takes it. A case points it at a fake.
const windowClient = vi.hoisted(() => ({ current: null as MawsBridge | null }));
vi.mock('../../ipc/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../ipc/client')>()),
  ipc: { invoke: (...args: never[]) => (windowClient.current!.invoke as (...a: never[]) => unknown)(...args), on: (...args: never[]) => (windowClient.current!.on as (...a: never[]) => unknown)(...args) },
}));

const S = at('app-s' as AppSessionId);
const P = at('app-p' as AppSessionId);
const R = addressOf(OTHER_MACHINE, 'eng-r' as AppSessionId);

const peer = (target: AppSessionId, over: Partial<Peer> = {}): Peer => ({
  target, machine: TEST_MACHINE, alias: 'helper', worksOn: '', state: 'idle', released: false, thread: true, local: true, sameMachine: true, firstJoined: null, spawned: 0, ...over,
});
const read = (revision: number, spawned: Peer[] = []): PeersRead => ({ ok: true, revision, readAt: 'now', spawner: null, spawned });
const answer = (key: AppSessionId) => usePeers.getState().answers.get(key);
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
// A tool shows the session, and its watch has landed.
async function shown(key: AppSessionId = S): Promise<() => void> {
  const release = showPeers(key);
  await settle();
  return release;
}

let fake: FakeClient;
let off: () => void;
beforeEach(() => {
  fake = fakeClient({ 'peers.watch': undefined, 'peers.touch': undefined });
  off = connectPeers(fake.client);
});
afterEach(() => off());

describe('the shown session', () => {
  it('watches before it lists, and lets the watch go when no tool shows it', async () => {
    const release = await shown();
    expect(fake.calls.filter((c) => c.startsWith('invoke'))).toEqual(['invoke peers.watch', 'invoke peers.list']);
    expect(fake.invoked('peers.watch')).toEqual([{ on: true, appSessionId: S }]);
    expect(fake.invoked('peers.list')).toEqual([{ appSessionId: S }]);
    await fake.reply('peers.list', read(3, [peer(P)]));
    expect(answer(S)).toEqual(read(3, [peer(P)]));
    release();
    expect(fake.invoked('peers.watch')).toEqual([{ on: true, appSessionId: S }, { on: false, appSessionId: S }]);
    expect(answer(S)).toEqual(read(3, [peer(P)])); // drawn again as it was when it shows again, until the new answer lands
  });

  it('holds one watch for two tools that show one session, and lets it go with the last', async () => {
    const one = showPeers(S);
    const two = showPeers(S);
    one();
    expect(fake.invoked('peers.watch')).toEqual([{ on: true, appSessionId: S }]);
    two();
    expect(fake.invoked('peers.watch')).toEqual([{ on: true, appSessionId: S }, { on: false, appSessionId: S }]);
  });
});

// The app connects no client: the first session a tool shows in a window's life takes the window's own, and its answer
// is drawn (2026-12-06: taking it emptied what that show had just registered, so the first Peers opened stayed blank).
describe('the window’s own client', () => {
  it('draws the first answer of the first session shown, and asks again at a raise while it is shown', async () => {
    off(); // nothing connected, as in the app
    const own = fakeClient({ 'peers.watch': undefined });
    windowClient.current = own.client;
    const release = await shown();
    expect(own.invoked('peers.list')).toEqual([{ appSessionId: S }]);
    await own.reply('peers.list', read(3, [peer(P)]));
    expect(answer(S)).toEqual(read(3, [peer(P)]));
    own.event('peers.changed', { revision: 4, reader: false });
    expect(own.pending('peers.list')).toBe(1);
    release();
    expect(own.invoked('peers.watch')).toEqual([{ on: true, appSessionId: S }, { on: false, appSessionId: S }]);
  });
});

describe('the revision', () => {
  it('never draws an answer stamped below the revision it has heard, and asks again', async () => {
    await shown();
    await fake.reply('peers.list', read(3, [peer(P)]));
    fake.event('peers.changed', { revision: 5, reader: false });
    expect(fake.pending('peers.list')).toBe(1);
    await fake.reply('peers.list', read(4, [])); // worked out before the raise
    expect(answer(S)).toEqual(read(3, [peer(P)]));
    expect(fake.pending('peers.list')).toBe(1);
    await fake.reply('peers.list', read(5, []));
    expect(answer(S)).toEqual(read(5, []));
  });

  it('a raise that says the view could have shrunk empties every answer at once; any other leaves them drawn', async () => {
    await shown();
    await fake.reply('peers.list', read(3, [peer(P)]));
    fake.event('peers.changed', { revision: 4, reader: false });
    expect(answer(S)).toEqual(read(3, [peer(P)]));
    await fake.reply('peers.list', read(4, [peer(P)]));
    fake.event('peers.changed', { revision: 5, reader: true });
    expect(answer(S)).toBeUndefined(); // before the new answer arrives
    await fake.reply('peers.list', read(5, []));
    expect(answer(S)).toEqual(read(5, []));
  });

  it('a raise empties what no tool shows too, and asks again only for what a tool shows', async () => {
    const release = await shown();
    await fake.reply('peers.list', read(3, [peer(P)]));
    release();
    fake.event('peers.changed', { revision: 4, reader: false });
    expect(fake.pending('peers.list')).toBe(0);
    fake.event('peers.changed', { revision: 5, reader: true });
    expect(answer(S)).toBeUndefined();
    expect(fake.pending('peers.list')).toBe(0);
  });

  it('takes no raise it has already heard, and an ask in flight is asked once more, after it answers', async () => {
    await shown();
    await fake.reply('peers.list', read(3, []));
    fake.event('peers.changed', { revision: 3, reader: true });
    expect(answer(S)).toEqual(read(3, []));
    expect(fake.pending('peers.list')).toBe(0);
    fake.event('peers.changed', { revision: 4, reader: false });
    fake.event('peers.changed', { revision: 5, reader: false });
    expect(fake.pending('peers.list')).toBe(1);
    await fake.reply('peers.list', read(4, []));
    expect(fake.pending('peers.list')).toBe(1);
    await fake.reply('peers.list', read(5, []));
    expect(fake.pending('peers.list')).toBe(0);
  });
});

describe('a raise that says the view could have shrunk', () => {
  it('purges every answer older than it, though an answer of another key stamped with it came first, and asks them again', async () => {
    await shown();
    await fake.reply('peers.list', read(3, [peer(P, { spawned: 1 })]));
    const keep = keepLevel(P);
    showLevel(P);
    await fake.reply('peers.list', read(3, [peer(R)]));
    retryPeers(S, S);
    await settle();
    await fake.reply('peers.list', read(4, [])); // worked out after the withdrawal, and here before the event that says it
    fake.event('peers.changed', { revision: 4, reader: true });
    expect(answer(P)).toBeUndefined(); // R, withdrawn, is drawn no more
    expect(answer(S)).toEqual(read(4, []));
    expect(fake.invoked('peers.list').slice(-1)).toEqual([{ appSessionId: P }]);
    await fake.reply('peers.list', read(4, []));
    expect(answer(P)).toEqual(read(4, []));
    keep();
  });

  it('a raise that does not shrink asks again a key whose answer is older than it, though a newer answer of another key came first', async () => {
    await shown();
    await fake.reply('peers.list', read(3, []));
    showLevel(P);
    const keep = keepLevel(P);
    await fake.reply('peers.list', read(3, []));
    retryPeers(S, S);
    await settle();
    await fake.reply('peers.list', read(4, []));
    fake.event('peers.changed', { revision: 4, reader: false });
    expect(answer(P)).toEqual(read(3, [])); // drawn until it is replaced
    expect(fake.invoked('peers.list').slice(-1)).toEqual([{ appSessionId: P }]);
    keep();
  });
});

describe('a level', () => {
  it('is asked for by the peer’s own target while shown, and forgotten when its disclosure closes', async () => {
    await shown();
    await fake.reply('peers.list', read(3, [peer(P, { spawned: 1 }), peer(R, { machine: OTHER_MACHINE, local: false, sameMachine: false })]));
    const keep = keepLevel(P);
    const level = showLevel(P);
    expect(fake.invoked('peers.list')).toEqual([{ appSessionId: S }, { appSessionId: P }]);
    await fake.reply('peers.list', read(3, [peer(at('app-q' as AppSessionId))]));
    expect(answer(P)?.ok).toBe(true);
    level();
    keep();
    await settle();
    expect(answer(P)).toBeUndefined();
    expect(fake.invoked('peers.watch')).toEqual([{ on: true, appSessionId: S }]); // a level holds no watch of its own
  });

  it('keeps a level’s answer that another holder keeps in the same task (a drill-in opened from it, M3)', async () => {
    await shown();
    await fake.reply('peers.list', read(3, [peer(P, { spawned: 1 })]));
    const keep = keepLevel(P);
    showLevel(P);
    await fake.reply('peers.list', read(3, [peer(R)]));
    keep();
    const drill = keepLevel(P);
    await settle();
    expect(answer(P)).toEqual(read(3, [peer(R)]));
    drill();
  });

  it('an answer for a level whose disclosure closed while it was asked is not kept', async () => {
    await shown();
    await fake.reply('peers.list', read(3, []));
    const keep = keepLevel(P);
    const level = showLevel(P);
    level();
    keep();
    await fake.reply('peers.list', read(3, []));
    expect(answer(P)).toBeUndefined();
  });
});

describe('failures', () => {
  it('a read that cannot be had is drawn as the failure it is, and Try again marks the listing dirty before it asks', async () => {
    await shown();
    await fake.reply('peers.list', { ok: false, revision: 3, why: 'failed', detail: 'sminos could not list the sessions (exit 1).' } satisfies PeersRead);
    expect(answer(S)).toMatchObject({ ok: false, why: 'failed' });
    retryPeers(S, S);
    await settle();
    expect(fake.invoked('peers.touch')).toEqual([{ appSessionId: S }]);
    expect(fake.calls.filter((c) => c.startsWith('invoke')).slice(-2)).toEqual(['invoke peers.touch', 'invoke peers.list']);
  });

  it('a route the client could not answer reads as a failed read, never as no peers', async () => {
    await shown();
    await fake.fail('peers.list', 'gone', 'internal');
    expect(answer(S)).toEqual({ ok: false, revision: 0, why: 'failed', detail: 'MAWS could not reach the listing.' });
  });

  it('an answer that says no watch is held watches again and asks once more; a second one is drawn', async () => {
    await shown();
    await fake.reply('peers.list', { ok: false, revision: 3, why: 'not-watching', detail: 'Peers are read only for a session a window watches.' } satisfies PeersRead);
    await settle();
    expect(fake.invoked('peers.watch')).toEqual([{ on: true, appSessionId: S }, { on: true, appSessionId: S }]);
    expect(fake.pending('peers.list')).toBe(1);
    await fake.reply('peers.list', { ok: false, revision: 3, why: 'not-watching', detail: 'x' } satisfies PeersRead);
    expect(answer(S)).toMatchObject({ ok: false, why: 'not-watching' });
    expect(fake.pending('peers.list')).toBe(0);
  });
});

describe('a turn’s end', () => {
  it('is said for the shown session', async () => {
    touchPeers(S);
    await settle();
    expect(fake.invoked('peers.touch')).toEqual([{ appSessionId: S }]);
  });
});

// M3 (§9): every peer it shows that is a thread is marked, with what its answer says of it, for the tab's guard
describe('the marks', () => {
  beforeEach(() => resetThreadStanding());

  it('marks each thread an answer shows, the spawner’s and a level’s too, and no session MAWS runs', async () => {
    const lead = at('app-lead' as AppSessionId);
    const ended = at('app-ended' as AppSessionId);
    const maws = at('app-maws' as AppSessionId);
    await shown();
    await fake.reply('peers.list', { ...read(1, [peer(P, { state: 'stopped' }), peer(ended, { state: 'ended' }), peer(maws, { thread: false })]), spawner: { kind: 'peer', peer: peer(lead, { state: 'working' }) } });
    const release = keepLevel(P);
    showLevel(P);
    await settle();
    await fake.reply('peers.list', read(1, [peer(R)]));
    const { marked, known } = useThreadStanding.getState();
    expect([...marked].sort()).toEqual([P, R, ended, lead].sort());
    expect(Object.fromEntries(known)).toEqual({ [P]: 'stopped', [ended]: 'ended', [lead]: 'live', [R]: 'live' });
    release();
  });
});
