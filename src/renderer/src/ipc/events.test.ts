import { QueryObserver } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { MawsBridge, PreloadBridge } from '@shared/ipc/schema';
import { EMPTY_TAB_SET, NO_PROJECT } from '@shared/ipc/schema/layout';
import type { MachineState } from '@shared/ipc/schema/machines';
import { addressOf } from '@shared/machine/address';
import type { OrgKey } from '@shared/machine/org-key';
import { digest, humanTurn, item, project, record, remoteRow, status } from '../../../../test/support/builders';
import { ev } from '../../../../test/support/events';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { hostStatus } from '../test-support/host-status';
import { preloadOf } from '../test-support/preload-of';
import { createClient } from './client';
import { registerTabRetention } from '../keymap/actions-runtime';
import { createAttentionStore, selectGreyedNeedsYou, selectNeedsYou } from '../stores/attention';
import { createLayoutStore } from '../stores/layout';
import { heldTabs } from '../stores/spaces';
import { createMachinesStore, selectOffline } from '../stores/machines';
import { createSessionsStore } from '../stores/sessions';
import { ASK_AGAIN_MS, connectShell } from './events';
import { queryClient } from './query';
import { useTranscriptStore } from '../stores/transcript';
import { prStateKey, refreshPrState, scmStatusKey } from '../tools/scm/queries';
import { resetRemoteDraftSaves, saveRemoteDraft } from '../lane-b/remote-drafts';
import { resetRemoteLaneBStore } from '../lane-b/remote-session'; // P5 O7 M2
import { remoteSessionState } from '../lane-b/test-support/remote-session';
import { connectSheets, resetSheetStore, selectSheetMemory, selectSheetModel, updateSheetMemory, useSheets, watchSheet } from '../stores/sheet'; // the question sheet's C6.2

// P5 O6 M2: `fake` stands for main (its answers, events and the saved layout hold bare ids); the shell connects through
// the page's client over it, so the stores hold addresses (`A`, `at(id)`), and a saved layout from before O6 reads lifted.
const A = at('a' as AppSessionId);
// P5 O6 M4: events reach the page from the machine the fake names (`TEST_MACHINE` unless a test names another).
const pageClient = (fake: FakeClient) => createClient((): PreloadBridge => preloadOf(fake));

// The roster (`machines.list`): this machine only, unless a test adds another; null leaves it unanswered.
const SINCE = '2026-10-27T10:00:00.000Z';
const LOCAL_ENTRY: MachineState = { ref: TEST_MACHINE, name: 'This Mac', local: true, state: 'up', since: SINCE, generation: 0 };
const other = (state: MachineState['state'], generation: number): MachineState => ({ ref: OTHER_MACHINE, name: 'Studio', local: false, state, since: SINCE, generation });
const SAVED_TABS = { version: 1, ...EMPTY_TAB_SET, panes: [{ tabs: [{ id: 'session:a', kind: 'session', appSessionId: 'a', pinned: false }, { id: 'session:gone', kind: 'session', appSessionId: 'gone', pinned: false }], activeTabId: 'session:a' }], closedTabs: [] };

const newStores = () => ({ sessions: createSessionsStore(), attention: createAttentionStore(), layout: createLayoutStore(), machines: createMachinesStore() });

// `unlisted`: the sessions main has that its lists leave out (archived ones), by the id it is asked for; it has no other.
function setup(batchMs = 0, { machines = [LOCAL_ENTRY], tabs = SAVED_TABS, unlisted = {} }: { machines?: MachineState[] | null; tabs?: unknown; unlisted?: Record<string, ReturnType<typeof record>> } = {}) {
  const fake = fakeClient({
    'session.get': ({ appSessionId }: { appSessionId: string }) => unlisted[appSessionId] ?? null,
    'layout.list': { keys: ['main.tabs'] },
    'layout.get': ({ key }: { key: string }) => ({ value: key === 'main.tabs' ? tabs : null }),
    ...(machines === null ? {} : { 'machines.list': { machines } }),
  });
  const stores = newStores();
  const disconnect = connectShell(pageClient(fake), stores, { batchMs });
  return { fake, stores, disconnect };
}

// The ids of every tab some session's space keeps, the shown one's first (session tabs, 2026-12-22).
const tabIds = (stores: ReturnType<typeof setup>['stores']) => heldTabs(stores.layout.getState()).map(({ tab }) => tab.id);

async function answerSnapshots(fake: ReturnType<typeof fakeClient>) {
  await fake.reply('session.list', { sessions: [record('a')], revision: 1 });
  await fake.reply('session.projects.list', { projects: [project('p1', 0)], revision: 1 });
  await fake.reply('session.digests', { digests: [digest('a')] });
  await fake.reply('attention.list', [item('a', 'permission', '2026-09-28T10:00:00Z')]);
}

describe('shell event subscription', () => {
  it('loads the stores from the snapshots and hydrates the layout against the sessions that exist', async () => {
    const { fake, stores } = setup();
    expect(stores.sessions.getState().loaded).toBe(false);
    await answerSnapshots(fake);
    expect(stores.sessions.getState()).toMatchObject({ loaded: true });
    expect(stores.sessions.getState().records.has(A)).toBe(true);
    expect(stores.attention.getState().loaded).toBe(true);
    await vi.waitFor(() => expect(stores.layout.getState().hydrated).toBe(true));
    expect(tabIds(stores)).toEqual([`session:${A}`]);
  });

  it('feeds events to the stores, buffering attention changes until its snapshot lands', async () => {
    const { fake, stores } = setup();
    fake.event('attention.changed', { appSessionId: 'a', items: [] });
    fake.event('session.digest', digest('a', { phase: 'working', revision: 9 }));
    await answerSnapshots(fake);
    expect(stores.attention.getState().bySession.get(A)).toEqual([]);
    expect(stores.sessions.getState().digests.get(A)?.phase).toBe('working');
  });

  // UX wave U8c-2 (M4 decision 2): the card's pull-request row reads `scm.status` and `scm.pr.state` keyed by the session
  // alone, so a change of the session's working folder drops both answers (they were the checkout's it left) and asks
  // again; a change that leaves the folder keeps both.
  const MOVED = { agentFolder: { checkout: '/work/a/.claude/worktrees/w1', cwd: '/work/a/.claude/worktrees/w1/src', branch: 'w1', linked: true } };
  it('drops the pull-request row’s two answers when a record’s working folder changes, and for no other change', async () => {
    const { fake } = setup();
    await answerSnapshots(fake);
    try {
      for (const key of [prStateKey(A, '/work/a'), scmStatusKey(A)]) queryClient.setQueryData(key, { kept: true });
      const kept = () => [prStateKey(A, '/work/a'), scmStatusKey(A)].map((key) => queryClient.getQueryData(key) !== undefined);
      fake.event('session.changed', { record: record('a', { title: { text: 'renamed', source: 'user' } }), cause: 'update', revision: 2 });
      expect(kept()).toEqual([true, true]);
      fake.event('session.changed', { record: record('a', MOVED), cause: 'facts', revision: 3 });
      expect(kept()).toEqual([false, false]);
      for (const key of [prStateKey(A, '/work/a'), scmStatusKey(A)]) queryClient.setQueryData(key, { kept: true });
      fake.event('session.changed', { record: record('a', { agentFolder: { ...MOVED.agentFolder, cwd: '/work/a/.claude/worktrees/w1/lib' } }), cause: 'facts', revision: 4 });
      expect(kept()).toEqual([true, true]); // the agent's folder alone: the checkout is the same
      fake.event('session.changed', { record: record('a'), cause: 'facts', revision: 5 }); // back at the launch folder
      expect(kept()).toEqual([false, false]);
    } finally {
      queryClient.clear();
    }
  });

  // Held open (fix wave 1): the first `scm.status` read, asked in the launch folder, is still out when the agent moves.
  // The new folder is asked, and the launch folder's answer, landing late, is never the query's.
  it('asks the new folder when the first scm.status read is still out at a move, and never keeps the left folder’s answer', async () => {
    const { fake } = setup();
    await answerSnapshots(fake);
    const answers: { folder: string; release(): void; promise: Promise<{ folder: string }> }[] = [];
    const ask = (folder: string) => {
      let release!: () => void;
      const promise = new Promise<{ folder: string }>((resolve) => (release = () => resolve({ folder })));
      answers.push({ folder, release, promise });
      return promise;
    };
    let folder = 'launch'; // what main answers for: the record it holds at the call
    const observer = new QueryObserver(queryClient, { queryKey: scmStatusKey(A), queryFn: () => ask(folder) });
    const off = observer.subscribe(() => {});
    try {
      expect(answers.map((a) => a.folder)).toEqual(['launch']);
      folder = 'worktree';
      fake.event('session.changed', { record: record('a', MOVED), cause: 'facts', revision: 2 });
      await vi.waitFor(() => expect(answers.map((a) => a.folder)).toEqual(['launch', 'worktree']));
      answers[0].release();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(queryClient.getQueryData(scmStatusKey(A))).toBeUndefined();
      answers[1].release();
      await vi.waitFor(() => expect(queryClient.getQueryData(scmStatusKey(A))).toEqual({ folder: 'worktree' }));
      expect(observer.getCurrentResult().data).toEqual({ folder: 'worktree' });
    } finally {
      off();
      queryClient.clear();
    }
  });

  it('keeps a session’s tabs when its removal is older than what the store knows', async () => {
    const { fake, stores } = setup();
    await answerSnapshots(fake); // session.list at revision 1
    await vi.waitFor(() => expect(stores.layout.getState().hydrated).toBe(true));
    fake.event('session.changed', { record: record('a'), cause: 'update', revision: 4 });
    fake.event('session.removed', { appSessionId: 'a', revision: 3 });
    expect(stores.sessions.getState().records.has(A)).toBe(true);
    expect(tabIds(stores)).toEqual([`session:${A}`]);
  });

  // l1-sessions-13 review: the project command and the inactivity sweep archive in main, past the renderer's own archive;
  // the change event leaves the session's space instead, by the store's revision rule, and the space is kept for its return.
  it('leaves the space of a session main archived, keeping it, and only on news of the owner’s archive', async () => {
    const { fake, stores } = setup(16);
    await answerSnapshots(fake); // session.list at revision 1
    await vi.waitFor(() => expect(stores.layout.getState().hydrated).toBe(true));
    const archived = { ...record('a'), archived: true };
    fake.event('session.changed', { record: archived, cause: 'facts', revision: 2 }); // its transcript went from disk
    await vi.waitFor(() => expect(stores.sessions.getState().records.get(A)?.archived).toBe(true));
    expect(stores.layout.getState().shown).toBe(A);
    fake.event('session.changed', { record: record('a'), cause: 'facts', revision: 3 }); // and came back
    fake.event('session.changed', { record: archived, cause: 'update', revision: 2 }); // stale: the store knows newer
    await new Promise((resolve) => setTimeout(resolve, 21));
    expect(stores.sessions.getState().records.get(A)?.archived).toBe(false);
    expect(stores.layout.getState().shown).toBe(A);
    fake.event('session.changed', { record: archived, cause: 'update', revision: 4 });
    await vi.waitFor(() => expect(stores.layout.getState().shown).toBeNull());
    expect(tabIds(stores)).toEqual([`session:${A}`]);
    expect(stores.sessions.getState().records.get(A)?.archived).toBe(true); // the record stays, archived
  });

  it('goes back past a session archived before it, whose space is kept, to one that is not', async () => {
    const { fake, stores } = setup();
    await fake.reply('session.list', { sessions: ['a', 'b', 'c'].map((id) => record(id)), revision: 1 });
    await fake.reply('session.projects.list', { projects: [project('p1', 0)], revision: 1 });
    await fake.reply('session.digests', { digests: [] });
    await vi.waitFor(() => expect(stores.layout.getState().hydrated).toBe(true));
    const [B, C] = [at('b' as AppSessionId), at('c' as AppSessionId)];
    for (const id of [C, A, B]) stores.layout.getState().openSession(id);
    fake.event('session.changed', { record: { ...record('b'), archived: true }, cause: 'update', revision: 2 });
    await vi.waitFor(() => expect(stores.layout.getState().shown).toBe(A));
    fake.event('session.changed', { record: { ...record('a'), archived: true }, cause: 'update', revision: 3 });
    await vi.waitFor(() => expect(stores.layout.getState().shown).toBe(C));
    expect([stores.layout.getState().spaces.has(B), stores.layout.getState().recent]).toEqual([true, [C, A, B]]);
    fake.event('session.changed', { record: { ...record('c'), archived: true }, cause: 'update', revision: 4 });
    await vi.waitFor(() => expect(stores.layout.getState().shown).toBeNull());
  });

  it('an archive heard before the layout hydrates leaves the space it was in, kept, once it does', async () => {
    const { fake, stores } = setup();
    await fake.reply('session.list', { sessions: [record('a')], revision: 1 });
    fake.event('session.changed', { record: { ...record('a'), archived: true }, cause: 'update', revision: 2 });
    await fake.reply('session.projects.list', { projects: [project('p1', 0)], revision: 1 });
    await fake.reply('session.digests', { digests: [digest('a')] });
    await vi.waitFor(() => expect(stores.layout.getState().hydrated).toBe(true));
    expect(stores.layout.getState().shown).toBeNull();
    expect(tabIds(stores)).toEqual([`session:${A}`]);
  });

  // The list main answers leaves archived sessions out. Their spaces are kept for their return, over a restart too.
  it('keeps the space of an archived session at the start, holding its record, and drops the one main does not have', async () => {
    const { fake, stores } = setup(0, { unlisted: { gone: { ...record('gone'), archived: true } } });
    const kept = at('gone' as AppSessionId);
    await answerSnapshots(fake);
    await vi.waitFor(() => expect(stores.layout.getState().hydrated).toBe(true));
    expect(tabIds(stores)).toEqual([`session:${A}`, `session:${kept}`]);
    expect(stores.sessions.getState().records.get(kept)?.archived).toBe(true);
    fake.event('session.changed', { record: record('gone'), cause: 'update', revision: 2 }); // unarchived
    expect(stores.sessions.getState().records.get(kept)?.archived).toBe(false);
    fake.event('session.removed', { appSessionId: 'gone', revision: 3 });
    expect(tabIds(stores)).toEqual([`session:${A}`]);
  });

  it('starts without waiting for a session’s answer, and keeps the space of one nobody could answer for', async () => {
    const fake = fakeClient({ 'layout.list': { keys: ['main.tabs'] }, 'layout.get': ({ key }: { key: string }) => ({ value: key === 'main.tabs' ? SAVED_TABS : null }), 'machines.list': { machines: [LOCAL_ENTRY] } });
    const stores = newStores();
    connectShell(pageClient(fake), stores, { batchMs: 0 });
    await answerSnapshots(fake);
    await vi.waitFor(() => expect(stores.layout.getState().hydrated).toBe(true));
    const every = [`session:${A}`, `session:${at('gone' as AppSessionId)}`];
    expect([fake.pending('session.get'), tabIds(stores)]).toEqual([1, every]);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    try {
      await fake.fail('session.get', 'no answer', 'timeout');
      expect(tabIds(stores)).toEqual(every);
      await vi.advanceTimersByTimeAsync(ASK_AGAIN_MS); // asked again, and answered: main has no such session
      await fake.reply('session.get', null);
      expect(tabIds(stores)).toEqual([`session:${A}`]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops the space of a session that is removed before main has answered for it', async () => {
    const fake = fakeClient({ 'layout.list': { keys: ['main.tabs'] }, 'layout.get': ({ key }: { key: string }) => ({ value: key === 'main.tabs' ? SAVED_TABS : null }), 'machines.list': { machines: [LOCAL_ENTRY] } });
    const stores = newStores();
    connectShell(pageClient(fake), stores, { batchMs: 0 });
    await answerSnapshots(fake);
    await vi.waitFor(() => expect(fake.pending('session.get')).toBe(1));
    fake.event('session.removed', { appSessionId: 'gone', revision: 2 });
    expect(tabIds(stores)).toEqual([`session:${A}`]);
    await fake.reply('session.get', { ...record('gone'), archived: true }); // read before the removal
    expect(tabIds(stores)).toEqual([`session:${A}`]);
  });

  describe('tab retention (C10’s seventh ask)', () => {
    const retentions: (() => void)[] = [];
    afterEach(() => retentions.splice(0).forEach((off) => off()));

    it('hydration waits for ready, then keeps a record-less tab the retention retains', async () => {
      let ready!: () => void;
      const retains = vi.fn((id: string) => id === at('gone'));
      retentions.push(registerTabRetention({ ready: new Promise<boolean>((resolve) => (ready = () => resolve(true))), known: Promise.resolve(), retains }));
      const { fake, stores } = setup();
      await answerSnapshots(fake);
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(stores.layout.getState().hydrated).toBe(false); // still waiting on the intent snapshot
      ready();
      await vi.waitFor(() => expect(stores.layout.getState().hydrated).toBe(true));
      expect(tabIds(stores)).toEqual([`session:${A}`, `session:${at('gone')}`]);
    });

    it('a removal leaves a retained session’s tab open, and closes one it does not retain', async () => {
      retentions.push(registerTabRetention({ ready: Promise.resolve(true), known: Promise.resolve(), retains: (id) => id === A }));
      const { fake, stores } = setup();
      await answerSnapshots(fake);
      await vi.waitFor(() => expect(stores.layout.getState().hydrated).toBe(true));
      fake.event('session.removed', { appSessionId: 'a', revision: 2 });
      expect(stores.sessions.getState().records.has(A)).toBe(false);
      expect(tabIds(stores)).toEqual([`session:${A}`]);
      retentions.splice(0).forEach((off) => off());
      retentions.push(registerTabRetention({ ready: Promise.resolve(true), known: Promise.resolve(), retains: () => false }));
      fake.event('session.changed', { record: record('a'), cause: 'update', revision: 3 });
      fake.event('session.removed', { appSessionId: 'a', revision: 4 });
      expect(tabIds(stores)).toEqual([]);
    });
  });

  it('after a reload, knows a live idle session from the engine table at connect, before any status event', async () => {
    const first = setup();
    first.fake.event('session.status', { appSessionId: 'a', status: status('a') });
    expect(first.stores.sessions.getState().engine.get(A)?.process).toBe('ready');
    first.disconnect();

    // The reload: a fresh page's stores, connected again; the session is idle, so no status event comes.
    const { fake, stores } = setup();
    expect(fake.calls.indexOf('invoke engine.sessions')).toBeGreaterThan(fake.calls.indexOf('on session.status')); // subscribed first
    await answerSnapshots(fake);
    expect(stores.sessions.getState().engine.has(A)).toBe(false);
    await fake.reply('engine.sessions', [status('a'), status('b', { process: 'exited' })]);
    expect(stores.sessions.getState().engine.get(A)).toMatchObject({ process: 'ready', engineState: 'idle' });
    expect(stores.sessions.getState().engine.get(at('b' as AppSessionId))?.process).toBe('exited');
  });

  // E10 (X13 "Main's resync"): after a supervisor crash and restart, Stop all or Restart now, the windows stay open and
  // the page reads the process table again when the engine host is back, once per transition into ready.
  it('reads the engine table again when the engine host regains ready, once per transition', async () => {
    const { fake, stores } = setup();
    await fake.reply('engine.sessions', [status('a')]);
    const reads = () => fake.calls.filter((c) => c === 'invoke engine.sessions').length;
    expect(reads()).toBe(1);
    fake.event('engine.hostState', { state: 'restarting', pid: null, restarts: 0, revision: 2 });
    expect(reads()).toBe(1);
    fake.event('engine.hostState', { state: 'ready', pid: 4242, restarts: 0, revision: 3 });
    expect(reads()).toBe(2);
    fake.event('engine.hostState', { state: 'ready', pid: 4242, restarts: 0, revision: 4 }); // no transition
    expect(reads()).toBe(2);
    await fake.reply('engine.sessions', [status('b')]);
    expect(stores.sessions.getState().engine.get(at('b' as AppSessionId))?.process).toBe('ready');
    fake.event('engine.hostState', { state: 'crashed', pid: null, restarts: 1, revision: 5 });
    fake.event('engine.hostState', { state: 'ready', pid: 4343, restarts: 1, revision: 6 });
    expect(reads()).toBe(3);
  });

  // E10: as main does (C12, `hostEventSource`), the page forgets the statuses a host generation sent when the host leaves
  // ready, so a session the crashed supervisor ran reads not live even when the successor no longer lists it.
  const RESTARTING = { state: 'restarting', pid: null, restarts: 0, revision: 2 } as const;
  const READY = { state: 'ready', pid: 4242, restarts: 0, revision: 3 } as const;
  it('a session the crashed supervisor ran reads not live once the host left ready, and stays so when the successor lists nothing', async () => {
    const { fake, stores } = setup();
    await fake.reply('engine.sessions', [status('a', { engineState: 'running' })]);
    expect(stores.sessions.getState().engine.get(A)?.process).toBe('ready');
    fake.event('engine.hostState', RESTARTING);
    expect(stores.sessions.getState().engine.has(A)).toBe(false);
    fake.event('engine.hostState', READY);
    await fake.reply('engine.sessions', []);
    expect(stores.sessions.getState().engine.has(A)).toBe(false);
  });

  it('applies no engine table read before the host last left ready (the departed host’s answer)', async () => {
    const { fake, stores } = setup(); // the connect-time read, still unanswered
    fake.event('engine.hostState', RESTARTING);
    await fake.reply('engine.sessions', [status('a')]);
    expect(stores.sessions.getState().engine.has(A)).toBe(false);
    fake.event('engine.hostState', READY);
    await fake.reply('engine.sessions', [status('b')]);
    expect([...stores.sessions.getState().engine.keys()]).toEqual([at('b')]);
  });

  // Debt wave 5 (the cold first paint): a cold index announces thousands of records and seed digests within a second;
  // the page takes them a window at a time, so it renders once per window, not once per event.
  describe('the record side, batched per window', () => {
    afterEach(() => vi.useRealTimers());

    it('applies a window’s events together, in arrival order, with one store write per kind; a removal in between still wins over the change before it', async () => {
      const { fake, stores } = setup(16);
      await answerSnapshots(fake);
      await vi.waitFor(() => expect(stores.layout.getState().hydrated).toBe(true));
      vi.useFakeTimers();
      const writes = vi.fn();
      stores.sessions.subscribe(writes);

      for (let i = 0; i < 200; i++) fake.event('session.changed', { record: record(`s${i}`), cause: 'discovered', revision: 10 + i });
      for (let i = 0; i < 200; i++) fake.event('session.digest', digest(`s${i}`, { phase: 'exited', revision: 1 }));
      fake.event('session.removed', { appSessionId: 's7', revision: 500 });
      fake.event('session.changed', { record: record('s7'), cause: 'facts', revision: 499 }); // older than the removal
      expect(writes).not.toHaveBeenCalled();
      expect(stores.sessions.getState().records.has(at('s0' as AppSessionId))).toBe(false);

      vi.advanceTimersByTime(16);
      const state = stores.sessions.getState();
      expect(state.records.size).toBe(1 + 200 - 1); // `a`, the 200, less the removed s7
      expect(state.records.has(at('s7' as AppSessionId))).toBe(false);
      expect(state.digests.get(at('s199' as AppSessionId))?.phase).toBe('exited');
      expect(writes.mock.calls.length).toBeLessThanOrEqual(4); // changes, digests, the removal (the stale change writes nothing)
    });

    // The layout's reads held open, so events can land while hydration waits for them.
    async function heldLayout(sessions: string[]) {
      const fake = fakeClient({ 'machines.list': { machines: [LOCAL_ENTRY] } });
      const stores = newStores();
      stores.layout.setState({ hydrated: false });
      connectShell(pageClient(fake), stores, { batchMs: 60_000 }); // a window that never closes by itself in the test
      await fake.reply('session.list', { sessions: sessions.map((id) => record(id)), revision: 1 });
      await fake.reply('session.projects.list', { projects: [project('p1', 0)], revision: 1 });
      await fake.reply('session.digests', { digests: [] });
      await fake.reply('attention.list', []);
      const answerLayout = async (tabs: string[]) => {
        await fake.reply('layout.list', { keys: ['main.tabs'] });
        const main = { version: 1, ...EMPTY_TAB_SET, closedTabs: [], panes: [{ tabs: tabs.map((id) => ({ id: `session:${id}`, kind: 'session', appSessionId: id, pinned: false })), activeTabId: tabs[0] ? `session:${tabs[0]}` : '' }] };
        for (const value of [null, main, null]) await fake.reply('layout.get', { value }); // regions, main.tabs, panel.pinned
      };
      return { fake, stores, answerLayout };
    }

    it('hydration judges saved tabs against the events still in their window: a session the snapshot missed and a newer change restored keeps its tab', async () => {
      const { fake, stores, answerLayout } = await heldLayout([]);
      fake.event('session.changed', { record: record('a'), cause: 'discovered', revision: 2 });
      await answerLayout(['a']);
      expect(stores.layout.getState().hydrated).toBe(true);
      expect(tabIds(stores)).toEqual([`session:${A}`]);
    });

    it('a removal drained by hydration is replayed with the early changes: a session opened during hydration and then removed has no tab', async () => {
      const { fake, stores, answerLayout } = await heldLayout(['a']);
      stores.layout.getState().openSession(A);
      fake.event('session.removed', { appSessionId: 'a', revision: 2 });
      await answerLayout([]);
      expect(stores.layout.getState().hydrated).toBe(true);
      expect(stores.sessions.getState().records.has(A)).toBe(false);
      expect(tabIds(stores)).toEqual([]);
    });
  });

  // 2026-10-31: an upgrade's mawsd restart answers the page's first reads host_unavailable. The local machine is then
  // unknown, not empty: its restored tabs stay (none of them saved trimmed), its snapshot is taken again when its host is
  // heard, and its tabs settle once it is in.
  describe('a local snapshot that fails (an upgrade’s mawsd restart)', () => {
    const retentions: (() => void)[] = [];
    afterEach(() => retentions.splice(0).forEach((off) => off()));
    const savedTabs = (fake: FakeClient) => fake.invoked('layout.commit').flatMap((input) => (input as { entries: { key: string }[] }).entries).filter(({ key }) => key === 'main.tabs').map((entry) => JSON.stringify(entry));

    it('keeps the restored tabs, takes the snapshot again when the local host is heard, and settles them once it is in', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const { fake, stores } = setup();
      await fake.fail('session.list', 'machine is restarting; cannot answer session.list', 'host_unavailable');
      await fake.fail('session.projects.list', 'machine is restarting; cannot answer session.projects.list', 'host_unavailable');
      await fake.fail('session.digests', 'machine is restarting; cannot answer session.digests', 'host_unavailable');
      await fake.fail('attention.list', 'machine is restarting; cannot answer attention.list', 'host_unavailable');
      await vi.waitFor(() => expect(stores.layout.getState().hydrated).toBe(true));
      expect(tabIds(stores)).toEqual([`session:${A}`, `session:${at('gone')}`]);
      expect(savedTabs(fake)).not.toHaveLength(0); // the version-1 layout is written back filed (W12): whole
      for (const saved of savedTabs(fake)) for (const id of [A, at('gone')]) expect(saved).toContain(`"appSessionId":"${id}"`);
      fake.event('host.status', hostStatus(), OTHER_MACHINE); // another machine's host says nothing of this one
      expect(fake.pending('session.list')).toBe(0);
      fake.event('host.status', hostStatus());
      expect(fake.pending('session.list')).toBe(1);
      await answerSnapshots(fake);
      expect(stores.sessions.getState().records.has(A)).toBe(true);
      expect(stores.attention.getState().bySession.get(A)).toHaveLength(1);
      expect(tabIds(stores)).toEqual([`session:${A}`]); // known now: the session that is gone loses its tab
      fake.event('host.status', hostStatus());
      expect(fake.invoked('session.list')).toHaveLength(2); // answered: not taken again
      warn.mockRestore();
    });

    it('keeps the local tabs while the retention’s intents are unknown, and settles them once they are known', async () => {
      let known!: () => void;
      retentions.push(registerTabRetention({ ready: Promise.resolve(false), known: new Promise<void>((resolve) => (known = resolve)), retains: () => false }));
      const { fake, stores } = setup();
      await answerSnapshots(fake);
      await vi.waitFor(() => expect(stores.layout.getState().hydrated).toBe(true));
      expect(tabIds(stores)).toEqual([`session:${A}`, `session:${at('gone')}`]); // an unstarted session's, perhaps
      known();
      await vi.waitFor(() => expect(tabIds(stores)).toEqual([`session:${A}`]));
    });
  });

  // UX wave U7, ticket 407 (Interfaces §B): from a refused read of this Mac's sessions until all three record reads apply, the
  // sessions store says "reconnecting"; nothing else writes it.
  describe('“reconnecting” while a read of this Mac’s sessions is refused', () => {
    const restarting = (fake: FakeClient, name: 'session.list' | 'session.projects.list' | 'session.digests' | 'attention.list') =>
      fake.fail(name, `machine is restarting; cannot answer ${name}`, 'host_unavailable');
    const watch = (stores: ReturnType<typeof setup>['stores']) => {
      const seen: boolean[] = [];
      stores.sessions.subscribe((s) => {
        if (s.reconnecting !== (seen.at(-1) ?? false)) seen.push(s.reconnecting);
      });
      return seen;
    };

    it('is true from the first refusal, through a refused retry, and false once a snapshot applied', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const { fake, stores } = setup();
      expect(stores.sessions.getState().reconnecting).toBe(false);
      const seen = watch(stores);
      await restarting(fake, 'session.list');
      expect(stores.sessions.getState().reconnecting).toBe(true);
      await restarting(fake, 'session.projects.list');
      await restarting(fake, 'session.digests');
      await restarting(fake, 'attention.list');
      await vi.waitFor(() => expect(stores.sessions.getState().loaded).toBe(true)); // the body draws meanwhile
      fake.event('host.status', hostStatus());
      await restarting(fake, 'session.list'); // the retry, refused again
      await fake.reply('session.projects.list', { projects: [project('p1', 0)], revision: 1 });
      await fake.reply('session.digests', { digests: [digest('a')] });
      await fake.reply('attention.list', []);
      expect(stores.sessions.getState().reconnecting).toBe(true);
      fake.event('host.status', hostStatus());
      await answerSnapshots(fake);
      await vi.waitFor(() => expect(stores.sessions.getState().reconnecting).toBe(false));
      expect(seen).toEqual([true, false]);
      warn.mockRestore();
    });
  });
});

// P5 O6 M4 (docs/doperpowers/plans/2026-10-27-p5-o6-machine-dimension.md, "`connectShell` per machine"; OX2): one
// subscription per event, each event applied to the partition of the machine it came from, and each machine's snapshots
// taken when its link comes up and again for each new generation of it.
describe('the shell per machine', () => {
  const onB = (id: string) => addressOf(OTHER_MACHINE, id as AppSessionId);
  const titledB = (id: string, text: string) => record(id, { title: { text, source: 'user' } });
  const recordIds = (stores: ReturnType<typeof setup>['stores']) => [...stores.sessions.getState().records.keys()].sort();
  const sessionTabs = (...ids: string[]) => ({
    version: 3,
    current: NO_PROJECT,
    sets: { [NO_PROJECT]: { panes: [{ tabs: ids.map((id) => ({ id: `session:${id}`, kind: 'session', appSessionId: id, pinned: false })), activeTabId: `session:${ids[0]}` }], focusedPane: 0, splitRatio: 0.5 } },
    closedTabs: [],
  });
  // The page's own transcripts of B's sessions
  const fill = (key: string) => useTranscriptStore.setState((s) => ({ entries: { ...s.entries, [key]: {} as never } }));
  const filled = () => Object.keys(useTranscriptStore.getState().entries).filter((key) => key.startsWith(OTHER_MACHINE)).sort();
  // B's snapshots, answered after this machine's (the fake answers the oldest invocation of each command first).
  async function answerOther(fake: FakeClient, sessions: ReturnType<typeof record>[], revision: number, items: ReturnType<typeof item>[] = []) {
    await fake.reply('session.list', { sessions, revision });
    await fake.reply('session.projects.list', { projects: [], revision });
    await fake.reply('session.digests', { digests: [] });
    await fake.reply('attention.list', items);
  }

  it('takes another machine’s snapshots on that machine when its link comes up, and keeps each machine’s events in its partition', async () => {
    const { fake, stores } = setup(0, { machines: [LOCAL_ENTRY, other('connecting', 0)] });
    await answerSnapshots(fake);
    expect(fake.machines('session.list')).toEqual([TEST_MACHINE]);
    expect(selectOffline(stores.machines.getState(), OTHER_MACHINE)).toBe(true);
    fake.event('machines.changed', { machines: [LOCAL_ENTRY, other('up', 1)] });
    for (const name of ['session.list', 'session.projects.list', 'session.digests', 'attention.list', 'engine.sessions'] as const) expect(fake.machines(name)).toEqual([TEST_MACHINE, OTHER_MACHINE]);
    expect(stores.machines.getState().loaded.has(OTHER_MACHINE)).toBe(false);
    await answerOther(fake, [record('b1')], 5);
    expect(stores.machines.getState().loaded.has(OTHER_MACHINE)).toBe(true);
    expect(recordIds(stores)).toEqual([A, onB('b1')].sort());
    fake.event('session.changed', { record: record('b2'), cause: 'discovered', revision: 6 }, OTHER_MACHINE);
    fake.event('session.changed', { record: record('b3'), cause: 'discovered', revision: 2 }, OTHER_MACHINE); // older than B's list
    fake.event('session.changed', { record: record('a3'), cause: 'discovered', revision: 2 }); // newer than this machine's
    expect(recordIds(stores)).toEqual([A, at('a3'), onB('b1'), onB('b2')].sort());
  });

  it('a machine going down keeps its records and attention and forgets its statuses; up again, it is read again into the same records', async () => {
    const { fake, stores } = setup(0, { machines: [LOCAL_ENTRY, other('up', 1)] });
    await answerSnapshots(fake);
    await answerOther(fake, [record('b1'), record('b2')], 5, [item('b1', 'permission', '2026-09-28T10:00:00Z')]);
    fake.event('session.status', { appSessionId: 'a', status: status('a') });
    fake.event('session.status', { appSessionId: 'b1', status: status('b1') }, OTHER_MACHINE);
    expect(stores.sessions.getState().engine.has(onB('b1'))).toBe(true);

    fake.event('machines.changed', { machines: [LOCAL_ENTRY, other('down', 1)] });
    expect(stores.sessions.getState().engine.has(onB('b1'))).toBe(false);
    expect(stores.sessions.getState().engine.has(A)).toBe(true);
    expect(recordIds(stores)).toEqual([A, onB('b1'), onB('b2')].sort());
    expect(stores.attention.getState().bySession.get(onB('b1'))).toHaveLength(1);
    expect(selectOffline(stores.machines.getState(), OTHER_MACHINE)).toBe(true);

    fake.event('machines.changed', { machines: [LOCAL_ENTRY, other('up', 2)] }); // a restarted machine: its counters start afresh
    expect(fake.machines('session.list')).toEqual([TEST_MACHINE, OTHER_MACHINE, OTHER_MACHINE]);
    await answerOther(fake, [titledB('b1', 'read again')], 1); // b1 changed and b2 deleted meanwhile
    expect(recordIds(stores)).toEqual([A, onB('b1')].sort());
    expect(stores.sessions.getState().records.get(onB('b1'))?.title.text).toBe('read again');
    fake.event('session.changed', { record: titledB('b1', 'renamed'), cause: 'update', revision: 2 }, OTHER_MACHINE);
    expect(stores.sessions.getState().records.get(onB('b1'))?.title.text).toBe('renamed');
  });

  // UX wave U8c-2 (the branch review, finding 7): a machine's snapshot that replaces a record whose working folder moved
  // (the agent moved while the link was down) resets the session's two scm reads as a change does, so a Refresh still out
  // for the folder it left writes nothing; a snapshot that leaves the folder keeps them.
  it('resets a session’s scm reads when a new generation’s snapshot replaces its record with another working folder', async () => {
    const { fake } = setup(0, { machines: [LOCAL_ENTRY, other('up', 1)] });
    await answerSnapshots(fake);
    await answerOther(fake, [record('b1')], 5);
    const b1 = onB('b1');
    const keys = [prStateKey(b1, '/work/b1'), scmStatusKey(b1)];
    const kept = () => keys.map((key) => queryClient.getQueryData(key) !== undefined);
    try {
      for (const key of keys) queryClient.setQueryData(key, { kept: true });
      fake.event('machines.changed', { machines: [LOCAL_ENTRY, other('up', 2)] });
      await answerOther(fake, [titledB('b1', 'read again')], 1); // the same folder
      expect(kept()).toEqual([true, true]);
      let release!: () => void;
      const held = { invoke: () => new Promise((resolve) => (release = () => resolve({ ok: true, value: { branch: 'main', pr: { number: 1 } } }))) } as unknown as MawsBridge;
      const refreshing = refreshPrState(b1, '/work/b1', held); // the summary's Refresh, asked of the folder the agent then left
      fake.event('machines.changed', { machines: [LOCAL_ENTRY, other('up', 3)] });
      await answerOther(fake, [record('b1', { agentFolder: { checkout: '/work/b1/.claude/worktrees/w1', cwd: '/work/b1/.claude/worktrees/w1', branch: 'w1', linked: true } })], 1);
      expect(kept()).toEqual([false, false]);
      release();
      await refreshing;
      expect(queryClient.getQueryData(prStateKey(b1, '/work/b1'))).toBeUndefined();
    } finally {
      queryClient.clear();
    }
  });

  it.each(['terminal', 'app'])('a verified %s view recovers the last offline edit without another keystroke', async (lane) => {
    const { fake, disconnect } = setup(0, { machines: [LOCAL_ENTRY, other('up', 1)] });
    try {
      await answerSnapshots(fake);
      const id = onB(lane);
      const edit = { doc: { text: 'while offline' }, attachments: [], updatedAt: 'v1' };
      void saveRemoteDraft(fake.client, id, edit, () => {});
      await fake.reply('session.drafts.get', null);
      await vi.waitFor(() => expect(fake.pending('session.drafts.set')).toBe(1));
      const failed = () => fake.fail('session.drafts.set', 'Not sent', 'host_unavailable');
      if (lane === 'app') await failed();
      fake.event('remote.view', { appSessionId: lane, ...(lane === 'terminal' && { watch: 'w' }), view: { state: 'current', reason: null, missing: [], verifies: true } }, OTHER_MACHINE);
      if (lane === 'terminal') await failed(); // the reconnect can also beat the refusal
      await vi.waitFor(() => expect(fake.pending('session.drafts.get')).toBe(1));
      await fake.reply('session.drafts.get', null);
      await vi.waitFor(() => expect(fake.pending('session.drafts.set')).toBe(1));
      expect(fake.invoked('session.drafts.set').at(-1)).toMatchObject({ draft: edit, replaces: null });
      await fake.reply('session.drafts.set', undefined);
    } finally {
      disconnect();
      resetRemoteDraftSaves();
      resetRemoteLaneBStore();
    }
  });

  // P5 O7 M2 (the overlay rule): a lane B session main holds on B keeps the status this page last heard through B's link
  // going down, so Stop and Esc still reach its turn under the link's hold (A4); main forgetting it (the stream idle or
  // ended) forgets it here too
  // RW4: what was read of a session goes with the access to it, whichever tab shows it, and an answer still out is main's to refuse
  it('lets go of what it read of a session whose access was taken away, and of every session of a machine that left the roster', async () => {
    const { fake, stores } = setup(16, { machines: [LOCAL_ENTRY, other('up', 1)] });
    await answerSnapshots(fake);
    const removed = { state: 'unknown', reason: 'removed', missing: [], verifies: true };
    const read = (id: string) => queryClient.setQueryData(['maws', 'fs.read', { appSessionId: onB(id), path: 'a.ts' }], 'text');
    const held = () => queryClient.getQueryCache().getAll().map((query) => (query.queryKey[2] as { appSessionId: string }).appSessionId).filter((id) => id.startsWith(OTHER_MACHINE));
    for (const id of ['b1', 'b2', 'b3']) {
      fill(onB(id));
      read(id);
    }
    fake.event('remote.view', { appSessionId: 'b1', watch: 'w1', view: removed }, OTHER_MACHINE); // one window's watch alone
    expect(filled(), 'a watch’s own word is not the session’s').toHaveLength(3);
    fake.event('session.changed', { record: record('b1'), cause: 'live', revision: 9 }, OTHER_MACHINE); // in the window's batch still
    fake.event('remote.view', { appSessionId: 'b1', view: removed }, OTHER_MACHINE);
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(stores.sessions.getState().records.has(onB('b1'))).toBe(false);
    expect([filled(), held()]).toEqual([[onB('b2'), onB('b3')], [onB('b2'), onB('b3')]]);
    fake.event('machines.changed', { machines: [LOCAL_ENTRY, other('down', 1)] });
    expect(filled(), 'a lost link keeps what is known').toHaveLength(2);
    fake.event('machines.changed', { machines: [LOCAL_ENTRY] });
    expect([filled(), held()]).toEqual([[], []]);
    expect(stores.machines.getState().left.get(OTHER_MACHINE)).toBe('Studio');
    fake.event('machines.changed', { machines: [LOCAL_ENTRY, other('connecting', 0)] });
    expect(stores.machines.getState().left.size).toBe(0);
    resetRemoteLaneBStore();
  });

  it('keeps the status of a lane B session main holds on a machine that went down, until main says its stream is idle', async () => {
    resetRemoteLaneBStore();
    const { fake, stores } = setup(0, { machines: [LOCAL_ENTRY, other('up', 1)] });
    await answerSnapshots(fake);
    await answerOther(fake, [record('b1'), record('b2')], 5);
    fake.event('session.status', { appSessionId: 'b1', status: status('b1', { engineState: 'running', turn: humanTurn }) }, OTHER_MACHINE);
    fake.event('session.status', { appSessionId: 'b2', status: status('b2') }, OTHER_MACHINE);
    fake.event('remote.session', remoteSessionState('b1' as AppSessionId), OTHER_MACHINE); // main says it from the session's machine
    fake.event('machines.changed', { machines: [LOCAL_ENTRY, other('down', 1)] });
    fake.event('remote.session', remoteSessionState('b1' as AppSessionId, { stream: 'paused', link: { state: 'down', carrier: null, refusal: null, member: 'member-1', rights: [] } }), OTHER_MACHINE);
    expect(stores.sessions.getState().engine.get(onB('b1'))?.turn).not.toBeNull();
    expect(stores.sessions.getState().engine.has(onB('b1'))).toBe(true);
    expect(stores.sessions.getState().engine.has(onB('b2'))).toBe(false);
    fake.event('remote.session', remoteSessionState('b1' as AppSessionId, { stream: 'idle' }), OTHER_MACHINE);
    expect(stores.sessions.getState().engine.has(onB('b1'))).toBe(false);
    resetRemoteLaneBStore();
  });

  // P5 O7 M10 (A): a lane B session on B has no digest, so the turns its stream delivers are kept for its activity; this
  // machine's sessions have digests, which say theirs
  it('keeps the turns another machine’s session streams here, and none of this machine’s', async () => {
    const { fake, stores } = setup(0, { machines: [LOCAL_ENTRY, other('up', 1)] });
    await answerSnapshots(fake);
    await answerOther(fake, [record('b1')], 5);
    fake.event('session.eventBatch', { appSessionId: 'b1', events: [ev('turn.ended', { at: '2026-11-05T10:04:00.000Z' })] }, OTHER_MACHINE);
    fake.event('session.eventBatch', { appSessionId: 'a', events: [ev('turn.ended', { at: '2026-11-05T10:05:00.000Z' })] });
    expect([...stores.sessions.getState().turnsSeen]).toEqual([[onB('b1'), Date.parse('2026-11-05T10:04:00.000Z')]]);
  });

  // M4's review: events heard before the first roster belong to no generation the page has reconciled.
  it('takes the first generation it learns as new: B’s events heard before the roster do not outrank B’s restarted counter', async () => {
    const { fake, stores } = setup(0, { machines: null });
    fake.event('session.changed', { record: titledB('b', 'before the restart'), cause: 'update', revision: 900 }, OTHER_MACHINE);
    fake.event('machines.changed', { machines: [LOCAL_ENTRY, other('down', 1)] });
    fake.event('machines.changed', { machines: [LOCAL_ENTRY, other('up', 2)] });
    await answerSnapshots(fake);
    await answerOther(fake, [titledB('b', 'after the restart')], 1);
    expect(stores.sessions.getState().records.get(onB('b'))?.title.text).toBe('after the restart');
  });

  it('forgets B’s statuses heard before the first roster when that roster reports B down', async () => {
    const { fake, stores } = setup(0, { machines: null });
    fake.event('session.status', { appSessionId: 'b', status: status('b') }, OTHER_MACHINE);
    expect(stores.sessions.getState().engine.has(onB('b'))).toBe(true);
    await fake.reply('machines.list', { machines: [LOCAL_ENTRY, other('down', 1)] });
    expect(stores.sessions.getState().engine.has(onB('b'))).toBe(false);
  });

  it('a new generation drops the events still queued from the generation before', async () => {
    const { fake, stores } = setup(60_000, { machines: [LOCAL_ENTRY, other('up', 1)] }); // a window that never closes by itself
    await answerSnapshots(fake);
    await answerOther(fake, [record('b1')], 5);
    fake.event('session.changed', { record: titledB('b1', 'from the generation before'), cause: 'update', revision: 50 }, OTHER_MACHINE);
    fake.event('session.changed', { record: record('a4'), cause: 'discovered', revision: 9 }); // this machine's stays queued
    fake.event('machines.changed', { machines: [LOCAL_ENTRY, other('up', 2)] });
    await answerOther(fake, [titledB('b1', 'after the restart')], 1); // its reply applies the window first
    expect(stores.sessions.getState().records.get(onB('b1'))?.title.text).toBe('after the restart');
    expect(stores.sessions.getState().records.has(at('a4' as AppSessionId))).toBe(true);
  });

  it('keeps another machine’s tabs until that machine has loaded, then drops the ones it does not list', async () => {
    const { fake, stores } = setup(0, { machines: [LOCAL_ENTRY, other('connecting', 0)], tabs: sessionTabs(A, onB('b1'), onB('b9')) });
    await answerSnapshots(fake);
    await vi.waitFor(() => expect(stores.layout.getState().hydrated).toBe(true));
    expect(tabIds(stores).sort()).toEqual([`session:${A}`, `session:${onB('b1')}`, `session:${onB('b9')}`].sort()); // each session's tab in its own space
    fake.event('machines.changed', { machines: [LOCAL_ENTRY, other('up', 1)] });
    await answerOther(fake, [record('b1')], 5);
    expect(tabIds(stores).sort()).toEqual([`session:${A}`, `session:${onB('b1')}`].sort()); // each session's tab in its own space
  });

  it.each([['closed', true], ['grade', false]])('a refusal of another machine’s session says it is gone only when it is about the session (%s)', async (refusal, kept) => {
    const fake = fakeClient({ 'layout.list': { keys: ['main.tabs'] }, 'layout.get': ({ key }: { key: string }) => ({ value: key === 'main.tabs' ? sessionTabs(A, onB('b9')) : null }), 'machines.list': { machines: [LOCAL_ENTRY, other('connecting', 0)] } });
    const stores = newStores();
    const disconnect = connectShell(pageClient(fake), stores, { batchMs: 0 });
    await answerSnapshots(fake);
    await vi.waitFor(() => expect(stores.layout.getState().hydrated).toBe(true));
    fake.event('machines.changed', { machines: [LOCAL_ENTRY, other('up', 1)] });
    await answerOther(fake, [], 5);
    await fake.fail('session.get', 'refused', 'internal', { refusal });
    expect(tabIds(stores).includes(`session:${onB('b9')}`)).toBe(kept);
    disconnect();
  });

  it('hydrates once the roster has answered or failed: a down machine’s tab and a failed roster’s are kept, a machine no longer listed loses its tabs', async () => {
    const down = setup(0, { machines: null, tabs: sessionTabs(A, onB('b9')) });
    await answerSnapshots(down.fake);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(down.stores.layout.getState().hydrated).toBe(false); // the roster answers after the local snapshot and the layout reads
    await down.fake.reply('machines.list', { machines: [LOCAL_ENTRY, other('down', 3)] });
    await vi.waitFor(() => expect(down.stores.layout.getState().hydrated).toBe(true));
    expect(tabIds(down.stores).sort()).toEqual([`session:${A}`, `session:${onB('b9')}`].sort()); // each session's tab in its own space

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const failed = setup(0, { machines: null, tabs: sessionTabs(A, onB('b9')) });
    await answerSnapshots(failed.fake);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(failed.stores.layout.getState().hydrated).toBe(false); // the roster is still unread
    await failed.fake.fail('machines.list', 'no main handler registered for machines.list');
    await vi.waitFor(() => expect(failed.stores.layout.getState().hydrated).toBe(true));
    expect(tabIds(failed.stores).sort()).toEqual([`session:${A}`, `session:${onB('b9')}`].sort()); // each session's tab in its own space
    expect(warn.mock.calls.map(([line]) => line)).toEqual(['[shell] machines.list unavailable; keeping every other machine’s tabs']);
    warn.mockRestore();

    const answered = setup(0, { machines: [LOCAL_ENTRY], tabs: sessionTabs(A, onB('b9')) });
    await answerSnapshots(answered.fake);
    await vi.waitFor(() => expect(answered.stores.layout.getState().hydrated).toBe(true));
    expect(tabIds(answered.stores)).toEqual([`session:${A}`]);
  });
});

// P5 O8 M2 (docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md, "The snapshot rule"): the org's rows fill the listed
// partition; a machine they name takes no record snapshot, and loads only once they are complete without it pending.
describe('the org rows', () => {
  const onB = (id: string) => addressOf(OTHER_MACHINE, id as AppSessionId);
  const sessionTabs = (...ids: string[]) => ({
    version: 3,
    current: NO_PROJECT,
    sets: { [NO_PROJECT]: { panes: [{ tabs: ids.map((id) => ({ id: `session:${id}`, kind: 'session', appSessionId: id, pinned: false })), activeTabId: `session:${ids[0]}` }], focusedPane: 0, splitRatio: 0.5 } },
    closedTabs: [],
  });
  const rowsOf = (over: { complete?: boolean; pending?: string[]; sessions?: string[] } = {}) => ({
    machines: [OTHER_MACHINE],
    rows: (over.sessions ?? ['b1']).map((id) => remoteRow(OTHER_MACHINE, id, { title: `Studio ${id}` })),
    complete: over.complete ?? true,
    pending: over.pending ?? [],
    members: [{ id: 'member-1', email: 'sam@example.com', name: 'Sam' }],
    member: 'member-1',
  });
  const SNAPSHOT_READS = ['session.list', 'session.projects.list', 'session.digests', 'attention.list', 'engine.sessions'] as const;

  it('applies no org.rows answer older than an org.rows.changed', async () => {
    const { fake, stores } = setup();
    fake.event('org.rows.changed', rowsOf({ sessions: ['newer'] }));
    await fake.reply('org.rows', rowsOf({ sessions: ['older'] }));
    expect([...stores.sessions.getState().listed.keys()]).toEqual([onB('newer')]);
  });

  it('a machine the rows name takes none of the five snapshot reads when its link comes up, nor a table read when its host regains ready', async () => {
    const { fake, stores } = setup(0, { machines: [LOCAL_ENTRY, other('connecting', 0)] });
    await answerSnapshots(fake);
    await fake.reply('org.rows', rowsOf({ complete: false }));
    fake.event('machines.changed', { machines: [LOCAL_ENTRY, other('up', 1)] });
    fake.event('engine.hostState', { state: 'ready' }, OTHER_MACHINE);
    for (const name of SNAPSHOT_READS) expect(fake.machines(name), name).toEqual([TEST_MACHINE]);
    expect(stores.machines.getState().loaded.has(OTHER_MACHINE)).toBe(false);
  });

  // P5 O7 M6 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, M6 "The feed"; M6b's `remote.attention`): main's
  // feed of the machine, lifted to its addresses, replaces its partition; greyed from the link's `down` through an `up`
  // until the next snapshot, which the roster never says.
  it('applies remote.attention to the machine’s partition, greyed through an up until the next snapshot', async () => {
    const { fake, stores } = setup(0, { machines: [LOCAL_ENTRY, other('connecting', 0)] });
    await answerSnapshots(fake);
    await fake.reply('org.rows', rowsOf({ sessions: ['b1', 'b2'] }));
    fake.event('machines.changed', { machines: [LOCAL_ENTRY, other('up', 1)] }); // listed: no snapshot of its own
    const sessions = () => stores.sessions.getState();
    const live = () => selectNeedsYou(stores.attention.getState(), sessions()).map((r) => r.appSessionId);
    const greyed = () => selectGreyedNeedsYou(stores.attention.getState(), sessions()).map((r) => r.appSessionId);
    const b1 = item('b1', 'permission', '2026-09-28T08:00:00Z');
    const b2 = item('b2', 'question', '2026-09-28T09:00:00Z');
    fake.event('remote.attention', { machine: OTHER_MACHINE, items: [b1, b2], greyed: false }, OTHER_MACHINE);
    expect(live()).toEqual([onB('b1'), onB('b2'), A]); // no record for either: their listed rows stand in
    fake.event('attention.changed', { appSessionId: 'b2', items: [] }, OTHER_MACHINE); // left the feed (answered, or unshared)
    expect(live()).toEqual([onB('b1'), A]);
    fake.event('machines.changed', { machines: [LOCAL_ENTRY, other('down', 1)] });
    fake.event('remote.attention', { machine: OTHER_MACHINE, items: [b1], greyed: true }, OTHER_MACHINE);
    expect([live(), greyed()]).toEqual([[A], [onB('b1')]]);
    fake.event('machines.changed', { machines: [LOCAL_ENTRY, other('up', 2)] });
    expect([live(), greyed()], 'up is not the snapshot').toEqual([[A], [onB('b1')]]);
    fake.event('remote.attention', { machine: OTHER_MACHINE, items: [b2], greyed: false }, OTHER_MACHINE);
    expect([live(), greyed()]).toEqual([[onB('b2'), A], []]);
    expect(stores.attention.getState().bySession.has(onB('b1'))).toBe(false);
  });

  it('keeps the named machine’s restored tabs while the rows are incomplete or it is pending, and loads it only at complete rows without it pending, keeping a listed tab', async () => {
    const { fake, stores } = setup(0, { machines: [LOCAL_ENTRY, other('connecting', 0)], tabs: sessionTabs(A, onB('b1'), onB('b9')) });
    const every = [`session:${A}`, `session:${onB('b1')}`, `session:${onB('b9')}`].sort();
    await fake.reply('org.rows', rowsOf({ complete: false, sessions: [] })); // the cache alone, before the hub's snapshot
    await answerSnapshots(fake);
    await vi.waitFor(() => expect(stores.layout.getState().hydrated).toBe(true));
    fake.event('machines.changed', { machines: [LOCAL_ENTRY, other('up', 1)] });
    expect(tabIds(stores).sort()).toEqual(every);
    fake.event('org.rows.changed', rowsOf({ complete: false })); // a multi-page snapshot still arriving
    expect(tabIds(stores).sort()).toEqual(every);
    expect(stores.machines.getState().loaded.has(OTHER_MACHINE)).toBe(false);
    fake.event('org.rows.changed', rowsOf({ pending: [OTHER_MACHINE] })); // the last page in before a delayed key rotation
    expect(tabIds(stores).sort()).toEqual(every);
    expect(stores.machines.getState().loaded.has(OTHER_MACHINE)).toBe(false);
    fake.event('org.rows.changed', rowsOf());
    expect(stores.machines.getState().loaded.has(OTHER_MACHINE)).toBe(true);
    await vi.waitFor(() => expect(tabIds(stores).sort()).toEqual([`session:${A}`, `session:${onB('b1')}`].sort())); // b1 listed, b9 known to nobody, its machine asked
  });
});

// The project registry (docs/doperpowers/plans/2026-11-10-project-registry.md, Interfaces §J.1): main's `org.projects`
// and each `org.projects.changed`, the whole value, held by the sessions store with its other machines' locations as
// records; an answer older than an event is not applied.
describe('the project registry', () => {
  const ID = '11111111-2222-4333-8444-555555555555';
  const onB = (id: string) => addressOf(OTHER_MACHINE, id as ProjectId);
  const registryOf = (pids: string[]) => ({
    projects: [{ id: ID, name: 'scrape', hub: true, renamable: true, locations: pids.map((pid) => ({ machine: OTHER_MACHINE, pid, path: `/srv/${pid}`, key: `id:${ID}` as OrgKey, name: pid, source: 'folder', acts: true })) }],
    keys: { [ID]: `id:${ID}` },
    moved: {},
    removals: [],
    seen: {},
  });

  it('applies org.projects at connect and each org.projects.changed whole, its locations on other machines as project records', async () => {
    const { fake, stores } = setup();
    expect(fake.invoked('org.projects')).toHaveLength(1);
    await fake.reply('org.projects', registryOf(['p-1']));
    expect(stores.sessions.getState().registry.projects.map((p) => p.id)).toEqual([ID]);
    expect([...stores.sessions.getState().projects.keys()]).toEqual([onB('p-1')]);
    fake.event('org.projects.changed', registryOf(['p-2']));
    expect([...stores.sessions.getState().projects.keys()]).toEqual([onB('p-2')]);
  });

  it('applies no org.projects answer older than an org.projects.changed', async () => {
    const { fake, stores } = setup();
    fake.event('org.projects.changed', registryOf(['newer']));
    await fake.reply('org.projects', registryOf(['older']));
    expect([...stores.sessions.getState().projects.keys()]).toEqual([onB('newer')]);
  });
});

// The question sheet's C6.2 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-2-app-remote.md §Q4): whether a machine
// serves the sheet is followed by its roster entry's own listing at every word of the roster, not by its generation.
describe('another machine’s sheets, by the roster', () => {
  const ENGINE = '5eed0000-0000-4000-8000-0000000000d4';
  const KEY = addressOf(OTHER_MACHINE, ENGINE);
  const serving = (generation: number, listing: string[] | undefined): MachineState => ({ ...other('up', generation), ...(listing && { capabilities: listing }) });
  const asked = (fake: FakeClient, name: 'sheet.list' | 'sheet.view') => fake.machines(name).filter((machine) => machine === OTHER_MACHINE).length;
  const page = { v: 1, session: ENGINE, exists: true, seq: 1, cut: '0'.repeat(32), page: 0, pages: 1, items: [], door: { known: false } };
  afterEach(() => resetSheetStore());

  it('lists a machine whose entry lists rl2.sheet at each new generation or when it starts listing it, forgets it when it stops within a generation or leaves, and asks one without it nothing', async () => {
    const { fake, disconnect } = setup(0, { machines: [LOCAL_ENTRY, serving(1, ['rl2.project-acts'])] });
    const off = connectSheets(pageClient(fake));
    await fake.reply('sheet.list', { sessions: [], door: { known: false } }); // this Mac's
    const unwatch = watchSheet(KEY);
    expect(asked(fake, 'sheet.list')).toBe(0);
    expect(asked(fake, 'sheet.view')).toBe(0);
    expect(selectSheetModel(useSheets.getState(), KEY)).toBeNull(); // no sheet: today's behaviour

    fake.event('machines.changed', { machines: [LOCAL_ENTRY, serving(1, ['rl2.project-acts', 'rl2.sheet'])] }); // the same generation, a new channel
    expect(asked(fake, 'sheet.list')).toBe(1);
    await fake.reply('sheet.list', { sessions: [], door: { known: false } });
    expect(asked(fake, 'sheet.view')).toBe(1); // the watched session, read
    fake.event('machines.changed', { machines: [LOCAL_ENTRY, serving(1, ['rl2.sheet'])] }); // listed at the last word too
    expect(asked(fake, 'sheet.list')).toBe(1);

    fake.event('machines.changed', { machines: [LOCAL_ENTRY, serving(1, [])] }); // it stops serving inside the generation
    await fake.reply('sheet.view', page); // asked before: lands nowhere
    expect(selectSheetModel(useSheets.getState(), KEY)).toBeNull();
    expect(useSheets.getState().models.has(KEY)).toBe(true);

    fake.event('machines.changed', { machines: [LOCAL_ENTRY, other('down', 1)] }); // down: asked nothing
    fake.event('machines.changed', { machines: [LOCAL_ENTRY, serving(2, ['rl2.sheet'])] }); // up again, serving
    expect(asked(fake, 'sheet.list')).toBe(2);
    await fake.reply('sheet.list', { sessions: [], door: { known: false } });
    expect(asked(fake, 'sheet.view')).toBe(2);
    await fake.reply('sheet.view', page);
    expect(selectSheetModel(useSheets.getState(), KEY)).not.toBeNull();
    fake.event('machines.changed', { machines: [LOCAL_ENTRY, other('down', 2)] }); // a link down keeps the sheet as last known
    expect(selectSheetModel(useSheets.getState(), KEY)).not.toBeNull();
    fake.event('machines.changed', { machines: [LOCAL_ENTRY, serving(3, ['rl2.sheet'])] });
    expect(asked(fake, 'sheet.list')).toBe(3);

    fake.event('machines.changed', { machines: [LOCAL_ENTRY] }); // it left the roster
    expect(selectSheetModel(useSheets.getState(), KEY)).toBeNull();
    await fake.reply('sheet.list', { sessions: [], door: { known: false } }); // its last list lands nowhere: no read follows
    expect(asked(fake, 'sheet.view')).toBe(2);
    unwatch();
    off();
    disconnect();
  });

  // fix round 1: a reconnect's grace reports the machine up with no listing, which is not a downgrade
  // fix round 2: the first known listing after an omitted one lists and reads again, at the same generation
  it('keeps a machine’s sheets and drafts through an entry that omits its listing, asking nothing then; lists and reads again at the next listing; forgets only a listing that lacks the name', async () => {
    const { fake, disconnect } = setup(0, { machines: [LOCAL_ENTRY, serving(1, ['rl2.sheet'])] });
    const off = connectSheets(pageClient(fake));
    await fake.reply('sheet.list', { sessions: [], door: { known: false } }); // this Mac's
    await fake.reply('sheet.list', { sessions: [], door: { known: false } }); // the machine's
    const unwatch = watchSheet(KEY);
    await fake.reply('sheet.view', page);
    expect(selectSheetModel(useSheets.getState(), KEY)).not.toBeNull();
    const draft = { revision: 1, picks: ['Yes'], text: '', images: [] };
    updateSheetMemory(KEY, (current) => ({ ...current, drafts: new Map([['q1', draft]]) }));

    fake.event('machines.changed', { machines: [LOCAL_ENTRY, serving(1, undefined)] }); // the grace: up, listing omitted
    expect(selectSheetModel(useSheets.getState(), KEY)).not.toBeNull();
    expect(asked(fake, 'sheet.list')).toBe(1);
    expect(asked(fake, 'sheet.view')).toBe(1);
    fake.event('machines.changed', { machines: [LOCAL_ENTRY, serving(1, ['rl2.sheet'])] }); // the channel back, the same generation
    expect(asked(fake, 'sheet.list')).toBe(2); // listed again
    await fake.reply('sheet.list', { sessions: [], door: { known: false } });
    expect(asked(fake, 'sheet.view')).toBe(2); // and the watched session read again
    await fake.reply('sheet.view', page);
    expect(selectSheetModel(useSheets.getState(), KEY)).not.toBeNull();
    expect(selectSheetMemory(useSheets.getState(), KEY).drafts.get('q1')).toEqual(draft);
    fake.event('machines.changed', { machines: [LOCAL_ENTRY, serving(1, ['rl2.sheet'])] }); // listed at the last word: nothing more
    expect(asked(fake, 'sheet.list')).toBe(2);

    fake.event('machines.changed', { machines: [LOCAL_ENTRY, serving(1, undefined)] });
    expect(selectSheetModel(useSheets.getState(), KEY)).not.toBeNull();
    fake.event('machines.changed', { machines: [LOCAL_ENTRY, serving(1, ['rl2.project-acts'])] }); // a listing that lacks it
    expect(selectSheetModel(useSheets.getState(), KEY)).toBeNull();
    expect(asked(fake, 'sheet.view')).toBe(2);
    unwatch();
    off();
    disconnect();
  });
});
