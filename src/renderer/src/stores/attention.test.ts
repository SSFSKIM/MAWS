import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RequestAnswer } from '@shared/engine/answers';
import type { AttentionItem } from '@shared/graph/attention';
import type { CommandResult } from '@shared/ipc/schema';
import type { AppSessionId, EventId } from '@shared/graph/ids';
import { addressOf } from '@shared/machine/address';
import { item, record, remoteRow } from '../../../../test/support/builders';
import { ev } from '../../../../test/support/events';
import { fakeClient } from '../../../../test/support/fake-client';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { resetShellStores } from '../test-support/shell-stores';
import { ANSWER_CONFIRM_MS, ANSWERED_ELSEWHERE, connectAnswers, createAttentionStore, NOT_PENDING_MS, questionOutcome, REQUEST_RETRY_MS, selectGreyedNeedsYou, selectNeedsYou, selectPendingOf, selectQuestion, selectWaitingAgents, selectWaitingByCall, selectWaitingForms, selectWaitingRequests, useAttention } from './attention';

const M = TEST_MACHINE; // the store reads no machine from ids, so the one-machine cases keep bare ids

const S = 's1' as AppSessionId;
const older = item('s1', 'permission', '2026-09-28T09:00:00Z');
const newer = item('s1', 'question', '2026-09-28T10:00:00Z');

describe('attention snapshot and changes in both orders', () => {
  it('a change buffered while the snapshot is outstanding wins over the snapshot’s older items', () => {
    const store = createAttentionStore();
    store.getState().beginSnapshot(M);
    store.getState().applyChanged({ appSessionId: S, items: [newer] }, M);
    expect(store.getState().bySession.get(S)).toBeUndefined(); // buffered, not applied
    store.getState().applySnapshot([older], M);
    expect(store.getState()).toMatchObject({ loaded: true, pendingReplacements: null });
    expect(store.getState().bySession.get(S)).toEqual([newer]);
  });

  it('an empty change buffered before the snapshot leaves the session empty', () => {
    const store = createAttentionStore();
    store.getState().beginSnapshot(M);
    store.getState().applyChanged({ appSessionId: S, items: [] }, M);
    store.getState().applySnapshot([older], M);
    expect(store.getState().bySession.get(S)).toEqual([]);
  });

  it('keeps the last buffered change per session', () => {
    const store = createAttentionStore();
    store.getState().beginSnapshot(M);
    store.getState().applyChanged({ appSessionId: S, items: [older] }, M);
    store.getState().applyChanged({ appSessionId: S, items: [newer] }, M);
    store.getState().applySnapshot([], M);
    expect(store.getState().bySession.get(S)).toEqual([newer]);
  });

  it('a change arriving after the snapshot replaces that session’s list directly', () => {
    const store = createAttentionStore();
    store.getState().beginSnapshot(M);
    store.getState().applySnapshot([older, item('s2', 'plan', '2026-09-28T08:00:00Z')], M);
    store.getState().applyChanged({ appSessionId: S, items: [newer] }, M);
    expect(store.getState().bySession.get(S)).toEqual([newer]);
    expect(store.getState().bySession.get('s2' as AppSessionId)).toHaveLength(1);
  });

  it('records the notification delivery main reports', () => {
    const store = createAttentionStore();
    store.getState().applyNotified({ appSessionId: S, attentionId: older.id, delivery: 'fallback', at: '2026-09-28T10:00:00Z' });
    expect(store.getState().notificationDelivery).toBe('fallback');
  });

  it('selects a session’s open items and the Needs-you rows', () => {
    const store = createAttentionStore();
    store.getState().beginSnapshot(M);
    store.getState().applySnapshot([older, item('s1', 'plan', '2026-09-28T08:00:00Z', { state: 'retired' })], M);
    expect(selectPendingOf(store.getState(), S)).toEqual([older]);
    const sessions = { records: new Map([[S, record('s1')]]), recordsVersion: 1 };
    const rows = selectNeedsYou(store.getState(), sessions);
    expect(rows.map((r) => r.appSessionId)).toEqual([S]);
    expect(selectNeedsYou(store.getState(), sessions)).toBe(rows); // memoised while the versions stand
    store.getState().applyChanged({ appSessionId: S, items: [] }, M);
    expect(selectNeedsYou(store.getState(), sessions)).toEqual([]);
  });

  // perf-under-load M7's review (board 951): Overview reads every record and the sidebar its list's projection, both
  // open at once. Each records map keeps its own memo, so one reading never throws away the other's.
  it('keeps the Needs-you rows memoised for each records map, so two readers of different maps keep their own', () => {
    const store = createAttentionStore();
    store.getState().applySnapshot([older], M);
    const all = { records: new Map([[S, record('s1')]]), recordsVersion: 1 };
    const list = { records: new Map([[S, record('s1')]]), recordsVersion: 7 };
    const allRows = selectNeedsYou(store.getState(), all);
    const listRows = selectNeedsYou(store.getState(), list);
    expect(listRows).toEqual(allRows);
    expect(selectNeedsYou(store.getState(), all)).toBe(allRows);
    expect(selectNeedsYou(store.getState(), list)).toBe(listRows);
    expect(selectGreyedNeedsYou(store.getState(), all)).toBe(selectGreyedNeedsYou(store.getState(), all));
    store.getState().applyChanged({ appSessionId: S, items: [] }, M); // the attention moved: both are read again
    expect(selectNeedsYou(store.getState(), all)).toEqual([]);
    expect(selectNeedsYou(store.getState(), list)).toEqual([]);
  });
});

// P5 O7 M6 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, M6 "The feed"; M6b's `remote.attention`): another
// machine's feed, its snapshot replacing that machine's partition whole, greyed from its link's `down` until its next
// snapshot, `up` or not; a greyed partition's rows are drawn (`selectGreyedNeedsYou`) and never counted.
describe('another machine’s attention feed', () => {
  const onB = (id: string) => addressOf(OTHER_MACHINE, id as AppSessionId);
  const bItem = (id: string, createdAt: string) => item(onB(id), 'permission', createdAt);
  const listed = new Map([onB('b1'), onB('b2')].map((appId) => [appId, { ...remoteRow(OTHER_MACHINE, appId), appId }]));
  const sessions = { records: new Map([[S, record('s1')]]), recordsVersion: 1, listed };
  const live = (store: ReturnType<typeof createAttentionStore>) => selectNeedsYou(store.getState(), sessions).map((r) => r.appSessionId);
  const greyed = (store: ReturnType<typeof createAttentionStore>) => selectGreyedNeedsYou(store.getState(), sessions).map((r) => r.appSessionId);
  const b1 = bItem('b1', '2026-09-28T08:00:00Z');
  const b2 = bItem('b2', '2026-09-28T07:00:00Z');

  it('a snapshot replaces that machine’s sessions only, and a listed row stands in for the record', () => {
    const store = createAttentionStore();
    store.getState().beginSnapshot(M);
    store.getState().applySnapshot([older], M);
    store.getState().applyRemote({ machine: OTHER_MACHINE, items: [b1, b2], greyed: false });
    expect(live(store)).toEqual([onB('b2'), onB('b1'), S]);
    store.getState().applyRemote({ machine: OTHER_MACHINE, items: [b2], greyed: false });
    expect(store.getState().bySession.has(onB('b1'))).toBe(false);
    expect(live(store)).toEqual([onB('b2'), S]);
  });

  it('greyed at the link’s down: drawn, out of the count; the next snapshot restores them', () => {
    const store = createAttentionStore();
    store.getState().applyRemote({ machine: OTHER_MACHINE, items: [b1, b2], greyed: false });
    store.getState().applyRemote({ machine: OTHER_MACHINE, items: [b1, b2], greyed: true });
    expect(live(store)).toEqual([]);
    expect(greyed(store)).toEqual([onB('b2'), onB('b1')]);
    store.getState().applyRemote({ machine: OTHER_MACHINE, items: [b1], greyed: false }); // b2 answered while it was down
    expect(live(store)).toEqual([onB('b1')]);
    expect(greyed(store)).toEqual([]);
    expect(store.getState().greyed.size).toBe(0);
  });

  it('a change heard while greyed (the pane’s stream after up) stays greyed until the snapshot', () => {
    const store = createAttentionStore();
    store.getState().applyRemote({ machine: OTHER_MACHINE, items: [b1], greyed: true });
    store.getState().applyChanged({ appSessionId: onB('b2'), items: [b2] }, OTHER_MACHINE);
    expect(live(store)).toEqual([]);
    expect(greyed(store)).toEqual([onB('b2'), onB('b1')]);
    store.getState().applyRemote({ machine: OTHER_MACHINE, items: [b1, b2], greyed: false });
    expect(live(store)).toEqual([onB('b2'), onB('b1')]);
  });

  it('a session leaving the feed (`items: []`) leaves Needs you; the feed gone (`items: []`, not greyed) empties the machine', () => {
    const store = createAttentionStore();
    store.getState().applyRemote({ machine: OTHER_MACHINE, items: [b1, b2], greyed: false });
    store.getState().applyChanged({ appSessionId: onB('b2'), items: [] }, OTHER_MACHINE);
    expect(live(store)).toEqual([onB('b1')]);
    store.getState().applyRemote({ machine: OTHER_MACHINE, items: [b1], greyed: true });
    store.getState().applyRemote({ machine: OTHER_MACHINE, items: [], greyed: false });
    expect([...store.getState().bySession.keys()]).toEqual([]);
    expect([live(store), greyed(store)]).toEqual([[], []]);
  });

  // M6c fix wave 1: an RL2 machine the roster brought up before the org rows named it was snapshotted as a socket
  // machine; once main's feed speaks for it, that list's late answer (or its failure) changes nothing, either way
  it('a late attention.list does not resurrect an item the feed answered', () => {
    const store = createAttentionStore();
    store.getState().beginSnapshot(OTHER_MACHINE);
    store.getState().applyChanged({ appSessionId: onB('b1'), items: [] }, OTHER_MACHINE); // buffered
    store.getState().applyRemote({ machine: OTHER_MACHINE, items: [], greyed: false });
    expect(store.getState().pendingReplacements).toBeNull();
    store.getState().applySnapshot([b1], OTHER_MACHINE); // read before the answer
    expect(store.getState().bySession.has(onB('b1'))).toBe(false);
    expect([live(store), greyed(store)]).toEqual([[], []]);
  });

  it('a late attention.list does not erase a current feed item, nor does its failure replay anything', () => {
    const store = createAttentionStore();
    store.getState().beginSnapshot(OTHER_MACHINE);
    store.getState().applyRemote({ machine: OTHER_MACHINE, items: [b1], greyed: false });
    store.getState().applySnapshot([], OTHER_MACHINE);
    expect(live(store)).toEqual([onB('b1')]);
    store.getState().beginSnapshot(OTHER_MACHINE); // a new generation of its link: the feed still speaks for it
    store.getState().applyChanged({ appSessionId: onB('b2'), items: [b2] }, OTHER_MACHINE); // applied, not buffered
    expect(live(store)).toEqual([onB('b2'), onB('b1')]);
    store.getState().cancelSnapshot(OTHER_MACHINE);
    expect(live(store)).toEqual([onB('b2'), onB('b1')]);
    expect(store.getState().pendingReplacements).toBeNull();
  });

  it('memoises on the listed rows too: a session listed later gains its row', () => {
    const store = createAttentionStore();
    store.getState().applyRemote({ machine: OTHER_MACHINE, items: [bItem('b3', '2026-09-28T08:00:00Z')], greyed: false });
    expect(live(store)).toEqual([]);
    const later = new Map([...listed, [onB('b3'), { ...remoteRow(OTHER_MACHINE, 'b3'), appId: onB('b3') }]]);
    expect(selectNeedsYou(store.getState(), { ...sessions, listed: later }).map((r) => r.appSessionId)).toEqual([onB('b3')]);
  });
});

describe('the originating request of an item, fetched once', () => {
  const event = ev('permission.requested', { requestId: older.request.requestId, toolName: 'Read', input: { file_path: '/r/a.md' } });

  it('asks attention.request once per item, sharing a fetch in flight, and caches the answer', async () => {
    const store = createAttentionStore();
    const fake = fakeClient();
    const a = store.getState().loadRequest(fake.client, older);
    const b = store.getState().loadRequest(fake.client, older);
    expect(fake.pending('attention.request')).toBe(1);
    await fake.reply('attention.request', { event });
    await Promise.all([a, b]);
    expect(store.getState().requests.get(older.id)).toBe(event);
    await store.getState().loadRequest(fake.client, older);
    expect(fake.invoked('attention.request')).toEqual([{ appSessionId: S, requestId: older.request.requestId }]);
  });

  it('an item with no request id has no originating request and asks nothing', async () => {
    const store = createAttentionStore();
    const fake = fakeClient();
    const bare = item('s1', 'error', '2026-09-28T09:00:00Z', { request: { requestId: null, toolUseId: null, taskId: null, agentId: null } });
    await store.getState().loadRequest(fake.client, bare);
    expect(store.getState().requests.get(bare.id)).toBeNull();
    expect(fake.invoked('attention.request')).toEqual([]);
  });

  it('retries a failed read once, after REQUEST_RETRY_MS, and caches what the retry reads', async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const store = createAttentionStore();
    const fake = fakeClient();
    const load = store.getState().loadRequest(fake.client, older);
    void fake.fail('attention.request', 'no host'); // its settle is a timer, run below
    await vi.advanceTimersByTimeAsync(REQUEST_RETRY_MS - 1);
    expect(fake.pending('attention.request')).toBe(0);
    void store.getState().loadRequest(fake.client, older); // shares the read under way, retry included
    await vi.advanceTimersByTimeAsync(1);
    expect(fake.pending('attention.request')).toBe(1);
    void fake.reply('attention.request', { event });
    await vi.advanceTimersByTimeAsync(0);
    await load;
    expect(store.getState().requests.get(older.id)).toBe(event);
    expect(store.getState().unreadable.size).toBe(0);
    warn.mockRestore();
    vi.useRealTimers();
  });

  it('a read that fails twice is cached as unreadable, so its card says so instead of waiting', async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const store = createAttentionStore();
    const fake = fakeClient();
    const load = store.getState().loadRequest(fake.client, older);
    void fake.fail('attention.request', 'no host'); // its settle is a timer, run below
    await vi.advanceTimersByTimeAsync(REQUEST_RETRY_MS);
    void fake.fail('attention.request', 'still no host');
    await vi.advanceTimersByTimeAsync(0);
    await load;
    expect(store.getState().requests.get(older.id)).toBeNull();
    expect(store.getState().unreadable.get(older.id)).toBe('still no host');
    await store.getState().loadRequest(fake.client, older); // asks nothing more
    expect(fake.invoked('attention.request')).toHaveLength(2);
    warn.mockRestore();
    vi.useRealTimers();
  });

  it('Retry forgets an unreadable read and asks again; an answered or retired item’s failure is forgotten', async () => {
    const store = createAttentionStore();
    const fake = fakeClient();
    store.getState().applySnapshot([older, newer], M);
    store.setState({ requests: new Map([[older.id, null], [newer.id, null]]), unreadable: new Map([[older.id, 'no host'], [newer.id, 'no host']]) });
    const retry = store.getState().retryRequest(fake.client, older);
    expect(store.getState().requests.has(older.id)).toBe(false); // unread again: the docked swap waits for it
    expect(store.getState().unreadable.has(older.id)).toBe(false);
    await fake.reply('attention.request', { event });
    await retry;
    expect(store.getState().requests.get(older.id)).toBe(event);
    store.getState().applyChanged({ appSessionId: S, items: [older, { ...newer, state: 'delivered' }] }, M); // newer answered
    expect(store.getState().unreadable.size).toBe(0);
    expect(store.getState().requests.has(newer.id)).toBe(false);
    expect(store.getState().requests.get(older.id)).toBe(event); // a read request stays cached
  });
});

// UC-1 (A17): the session's list every in-session surface reads holds what waits.
describe('an answered request in the store', () => {
  it('is in neither the waiting calls nor the waiting agents, each the same object until the session’s list changes', () => {
    const store = createAttentionStore();
    const call = item('s1', 'permission', '2026-09-28T09:00:00Z', { id: 'att-call' as never, request: { requestId: 'req-c' as never, toolUseId: 'toolu_c' as never, taskId: 'task-c' as never, agentId: 'agent-c' as never } });
    const answered = item('s1', 'permission', '2026-09-28T09:01:00Z', { id: 'att-answered' as never, state: 'delivered', request: { requestId: 'req-d' as never, toolUseId: 'toolu_d' as never, taskId: null, agentId: 'agent-d' as never } });
    store.getState().applySnapshot([call, answered], M);
    const calls = selectWaitingByCall(store.getState(), S);
    expect([...calls.keys()]).toEqual(['toolu_c']);
    expect([...selectWaitingAgents(store.getState(), S)].sort()).toEqual(['agent-c', 'task-c']);
    expect(selectWaitingByCall(store.getState(), S)).toBe(calls);
    expect(selectWaitingAgents(store.getState(), S)).toBe(selectWaitingAgents(store.getState(), S));
    store.getState().applyChanged({ appSessionId: S, items: [call] }, M);
    expect(selectWaitingByCall(store.getState(), S)).not.toBe(calls);
  });
});

// UX wave U1a (Interfaces §B, Reported 9): a list the machine's feed and lists never carry (lane A's mirror of a remote
// terminal session) stands through that machine's snapshots, its question's draft with it.
describe('a mirrored session of another machine', () => {
  const T = addressOf(OTHER_MACHINE, 'eng-t' as AppSessionId);
  const fed = item(addressOf(OTHER_MACHINE, 'b1' as AppSessionId), 'permission', '2026-09-28T08:00:00Z');
  const asked = item(T, 'question', '2026-09-28T09:00:00Z', { id: addressOf(OTHER_MACHINE, 'lane-a:eng-t:toolu_q') as never });
  const draft = { step: 1, reached: 1, selected: { q: ['Red'] }, other: { q: 'made-up text' } };

  it('stands, with its draft, through the machine’s feed snapshot, which replaces the rest of its partition', () => {
    const store = createAttentionStore();
    store.getState().applyRemote({ machine: OTHER_MACHINE, items: [fed], greyed: false });
    store.getState().applyMirrored({ appSessionId: T, items: [asked] }, OTHER_MACHINE);
    store.getState().setDraft(asked, draft);
    const list = store.getState().bySession.get(T);
    store.getState().applyRemote({ machine: OTHER_MACHINE, items: [], greyed: false });
    expect(store.getState().bySession.get(T)).toBe(list);
    expect(store.getState().bySession.has(fed.appSessionId)).toBe(false);
    expect(selectQuestion(store.getState(), asked)?.draft).toBe(draft);
  });

  it('stands through the machine’s listed snapshot, written at once while that snapshot is outstanding', () => {
    const store = createAttentionStore();
    store.getState().beginSnapshot(OTHER_MACHINE);
    store.getState().applyMirrored({ appSessionId: T, items: [asked] }, OTHER_MACHINE);
    expect(store.getState().bySession.get(T)).toEqual([asked]);
    store.getState().setDraft(asked, draft);
    store.getState().applySnapshot([], OTHER_MACHINE);
    expect(store.getState().bySession.get(T)).toEqual([asked]);
    expect(selectQuestion(store.getState(), asked)?.draft).toBe(draft);
  });

  it('is the machine’s again once the mirror empties it: the next snapshot removes it', () => {
    const store = createAttentionStore();
    store.getState().applyMirrored({ appSessionId: T, items: [asked] }, OTHER_MACHINE);
    store.getState().setDraft(asked, draft);
    store.getState().applyMirrored({ appSessionId: T, items: [] }, OTHER_MACHINE);
    expect(store.getState().bySession.get(T)).toEqual([]);
    store.getState().applyRemote({ machine: OTHER_MACHINE, items: [], greyed: false });
    expect(store.getState().bySession.has(T)).toBe(false);
  });

  // The question sheet's C6.2 M1 (Z11): main's feed now says a terminal session's sheet items under its row, the address
  // the mirror writes; each writer replaces its own part of the session's list and neither removes the other's
  describe('with the feed’s sheet items under the same address', () => {
    const sheetQ = (question: string) => item(T, 'async_input', '2026-09-28T09:30:00Z', { id: addressOf(OTHER_MACHINE, `sheet:5eed0000-0000-4000-8000-0000000000a1:${question}`) as never });

    it('holds the mirror’s items followed by the feed’s, whichever writes first', () => {
      const store = createAttentionStore();
      const q1 = sheetQ('q1');
      store.getState().applyRemote({ machine: OTHER_MACHINE, items: [fed, q1], greyed: false });
      store.getState().applyMirrored({ appSessionId: T, items: [asked] }, OTHER_MACHINE);
      expect(store.getState().bySession.get(T)).toEqual([asked, q1]);
      const q2 = sheetQ('q2');
      store.getState().applyChanged({ appSessionId: T, items: [q1, q2] }, OTHER_MACHINE);
      expect(store.getState().bySession.get(T)).toEqual([asked, q1, q2]);
      expect(store.getState().bySession.get(fed.appSessionId)).toEqual([fed]);
    });

    it('keeps the feed’s once the mirror empties, and the mirror’s through a snapshot without the feed’s', () => {
      const store = createAttentionStore();
      const q1 = sheetQ('q1');
      store.getState().applyMirrored({ appSessionId: T, items: [asked] }, OTHER_MACHINE);
      store.getState().applyRemote({ machine: OTHER_MACHINE, items: [q1], greyed: false });
      expect(store.getState().bySession.get(T)).toEqual([asked, q1]);
      store.getState().setDraft(asked, draft);
      store.getState().applyRemote({ machine: OTHER_MACHINE, items: [], greyed: false });
      expect(store.getState().bySession.get(T)).toEqual([asked]);
      expect(selectQuestion(store.getState(), asked)?.draft).toBe(draft);
      store.getState().applyChanged({ appSessionId: T, items: [q1] }, OTHER_MACHINE);
      store.getState().applyMirrored({ appSessionId: T, items: [] }, OTHER_MACHINE);
      expect(store.getState().bySession.get(T)).toEqual([q1]);
      store.getState().applyChanged({ appSessionId: T, items: [] }, OTHER_MACHINE);
      expect(store.getState().bySession.get(T)).toEqual([]);
    });
  });
});

// P5 O6 M4 (OX2): a machine's snapshot answers for that machine's sessions only, and buffers that machine's changes.
describe('attention partitions its snapshots by machine', () => {
  const onB = (id: string) => addressOf(OTHER_MACHINE, id) as AppSessionId;
  const onBItem = item(onB('s9'), 'permission', '2026-09-28T09:30:00Z');

  it('B’s snapshot replaces B’s sessions and none of A’s', () => {
    const store = createAttentionStore();
    store.getState().beginSnapshot(M);
    store.getState().applySnapshot([older], M);
    store.getState().beginSnapshot(OTHER_MACHINE);
    store.getState().applySnapshot([onBItem], OTHER_MACHINE);
    store.getState().beginSnapshot(OTHER_MACHINE);
    store.getState().applySnapshot([], OTHER_MACHINE);
    expect(store.getState().bySession.get(S)).toEqual([older]);
    expect(store.getState().bySession.has(onB('s9'))).toBe(false);
  });

  it('while B’s snapshot is outstanding, A’s changes apply and B’s wait for it', () => {
    const store = createAttentionStore();
    store.getState().beginSnapshot(OTHER_MACHINE);
    store.getState().applyChanged({ appSessionId: S, items: [newer] }, M);
    store.getState().applyChanged({ appSessionId: onB('s9'), items: [onBItem] }, OTHER_MACHINE);
    expect(store.getState().bySession.get(S)).toEqual([newer]);
    expect(store.getState().bySession.has(onB('s9'))).toBe(false);
    expect([...(store.getState().pendingReplacements?.keys() ?? [])]).toEqual([onB('s9')]);
    store.getState().applySnapshot([], OTHER_MACHINE);
    expect(store.getState().bySession.get(onB('s9'))).toEqual([onBItem]);
    expect(store.getState().pendingReplacements).toBeNull();
  });

  it('a cancelled snapshot replays its buffer and removes nothing', () => {
    const store = createAttentionStore();
    store.getState().beginSnapshot(OTHER_MACHINE);
    store.getState().applySnapshot([onBItem], OTHER_MACHINE);
    store.getState().beginSnapshot(OTHER_MACHINE);
    store.getState().applyChanged({ appSessionId: onB('s8'), items: [] }, OTHER_MACHINE);
    store.getState().cancelSnapshot(OTHER_MACHINE);
    expect(store.getState().bySession.get(onB('s9'))).toEqual([onBItem]);
    expect(store.getState().bySession.get(onB('s8'))).toEqual([]);
    expect(store.getState().pendingReplacements).toBeNull();
  });
});

// UX wave U1b (Interfaces §A): the session's waiting requests and the calls its transcript marks, each by the shared
// rule and the same object until the session's list changes.
describe('the list a transcript draws', () => {
  const form = item('s1', 'question', '2026-09-28T09:00:00Z', { id: 'att-form' as never, request: { requestId: 'req-f' as never, toolUseId: 'toolu_f' as never, taskId: null, agentId: null } });
  const prompt = item('s1', 'permission', '2026-09-28T08:00:00Z', { id: 'att-prompt' as never, request: { requestId: 'req-p' as never, toolUseId: 'toolu_p' as never, taskId: null, agentId: null } });
  const answered = item('s1', 'question', '2026-09-28T07:00:00Z', { id: 'att-done' as never, state: 'delivered', request: { requestId: 'req-d' as never, toolUseId: 'toolu_d' as never, taskId: null, agentId: null } });

  it('selects the waiting requests oldest first and the calls of the forms among them, memoised per list', () => {
    const store = createAttentionStore();
    store.getState().applySnapshot([form, prompt, answered], M);
    const requests = selectWaitingRequests(store.getState(), S);
    const forms = selectWaitingForms(store.getState(), S);
    expect(requests.map((i) => i.id)).toEqual(['att-prompt', 'att-form']);
    expect([...forms]).toEqual(['toolu_f']);
    expect(selectWaitingRequests(store.getState(), S)).toBe(requests);
    expect(selectWaitingForms(store.getState(), S)).toBe(forms);
    store.getState().applyChanged({ appSessionId: S, items: [prompt] }, M);
    expect(selectWaitingForms(store.getState(), S).size).toBe(0);
    expect(selectWaitingRequests(store.getState(), 'nobody' as AppSessionId)).toEqual([]);
  });
});

// UX wave U1b (Interfaces §G, decisions 8 and 21): what is known of a question's answer before the transcript's own row
// carries it, by the addressed session together with the call.
describe('a question’s receipt', () => {
  const call = 'toolu_r' as never;

  it('is kept per session and call; a settlement never replaces an answer or a dismissal, an answer replaces a settlement', () => {
    const store = createAttentionStore();
    const receipt = () => store.getState().receipts.get(S)?.get(call);
    store.getState().recordReceipt(S, call, { settled: 'Answered in the terminal' });
    expect(receipt()).toEqual({ settled: 'Answered in the terminal' });
    store.getState().recordReceipt(S, call, { answers: { 'Which file?': 'a.ts' } });
    expect(receipt()).toEqual({ answers: { 'Which file?': 'a.ts' } });
    store.getState().recordReceipt(S, call, { settled: 'Answered elsewhere' });
    expect(receipt()).toEqual({ answers: { 'Which file?': 'a.ts' } });
    store.getState().recordReceipt(S, 'toolu_x' as never, { dismissed: true });
    store.getState().recordReceipt(S, 'toolu_x' as never, { settled: 'Answered in the terminal' });
    expect(store.getState().receipts.get(S)?.get('toolu_x' as never)).toEqual({ dismissed: true });
  });

  it('writing what is held already changes nothing', () => {
    const store = createAttentionStore();
    store.getState().recordReceipt(S, call, { settled: 'Answered in the terminal' });
    const held = store.getState().receipts;
    store.getState().recordReceipt(S, call, { settled: 'Answered in the terminal' });
    expect(store.getState().receipts).toBe(held);
  });

  // The ruling of 2026-11-15 on M1's D-2: a receipt lasts until the row carries its own answers or the session leaves,
  // so a machine's feed snapshot that drops a session's emptied list leaves its receipts; the session's leaving drops them
  it('stands through a snapshot that drops its session’s list; the session’s leaving drops its own alone', () => {
    const store = createAttentionStore();
    const T = addressOf(OTHER_MACHINE, 'eng-t' as AppSessionId);
    const kept = addressOf(TEST_MACHINE, 'eng-t' as AppSessionId);
    const asked = item(T, 'question', '2026-09-28T09:00:00Z', { id: addressOf(OTHER_MACHINE, 'lane-a:eng-t:toolu_r') as never });
    store.getState().applyMirrored({ appSessionId: T, items: [asked] }, OTHER_MACHINE);
    store.getState().recordReceipt(T, call, { answers: { q: 'a' } });
    store.getState().recordReceipt(kept, call, { answers: { q: 'b' } }); // one engine session and call id on another machine
    store.getState().applyMirrored({ appSessionId: T, items: [] }, OTHER_MACHINE); // answered: the list is empty
    store.getState().applyRemote({ machine: OTHER_MACHINE, items: [], greyed: false }); // the machine's snapshot drops it
    expect(store.getState().bySession.has(T)).toBe(false);
    expect(store.getState().receipts.get(T)?.get(call)).toEqual({ answers: { q: 'a' } });
    store.getState().forgetReceipts(T); // the session left
    expect(store.getState().receipts.has(T)).toBe(false);
    expect(store.getState().receipts.get(kept)?.get(call)).toEqual({ answers: { q: 'b' } });
    const held = store.getState().receipts;
    store.getState().forgetReceipts(T);
    expect(store.getState().receipts).toBe(held);
  });
});

// UX wave U1b (Interfaces §G "The delivery"; decision 17): a card's delivery is held by the request, under the item's id,
// so every mounted card of the item reads one state and a card mounted again finds the one it left; the entry goes with
// its item. The session's port is given by the card's module (`connectAnswers`); here a test's, whose writes it holds open.
describe('a card’s delivery', () => {
  const asked = item('s1', 'question', '2026-09-28T09:00:00Z', { id: 'att-asked' as never, request: { requestId: 'req-a' as never, toolUseId: 'toolu_a' as never, taskId: null, agentId: null } });
  const prompt = item('s1', 'permission', '2026-09-28T09:01:00Z', { id: 'att-prompt' as never, request: { requestId: 'req-p' as never, toolUseId: 'toolu_p' as never, taskId: null, agentId: null } });
  const ANSWERS: RequestAnswer = { kind: 'question', answers: { 'Which file?': 'a.ts' } };
  const DENY: RequestAnswer = { kind: 'permission', decision: 'deny', message: '' };
  type Sent = { item: AttentionItem; answer: RequestAnswer; presented: EventId | null | undefined; settle: (result: CommandResult<'session.answer'>) => void };
  let sent: Sent[] = [];
  let terminalOnly = false;
  let off: () => void = () => {};
  const connect = () => {
    sent = [];
    terminalOnly = false;
    off = connectAnswers({
      send: (item, answer, presented) => new Promise((settle) => sent.push({ item, answer, presented, settle })),
      terminalOnly: () => terminalOnly,
      reload: () => {},
      unconfirmedWords: () => null,
    });
  };
  const outcome = (value: 'delivered' | 'not_pending' | 'write_failed', nth = 0) => sent[nth]!.settle({ ok: true, value: { outcome: value } });
  afterEach(() => {
    off();
    vi.useRealTimers();
  });
  const listed = (...items: AttentionItem[]) => {
    const store = createAttentionStore();
    store.getState().applySnapshot(items, M);
    return store;
  };

  it('is answering while the write is out, then sent until the item leaves the list, when it goes', async () => {
    connect();
    const store = listed(asked);
    const answered = store.getState().deliver(asked, ANSWERS);
    expect(store.getState().deliveries.get(asked.id)).toEqual({ phase: 'answering' });
    outcome('delivered');
    expect(await answered).toBe('delivered');
    expect(store.getState().deliveries.get(asked.id)).toEqual({ phase: 'sent' });
    store.getState().applyChanged({ appSessionId: S, items: [asked] }, M);
    expect(store.getState().deliveries.get(asked.id)).toEqual({ phase: 'sent' }); // still listed
    store.getState().applyChanged({ appSessionId: S, items: [] }, M);
    expect(store.getState().deliveries.has(asked.id)).toBe(false);
  });

  it('held open: the item leaves the list while the write is out, and the entry goes with it, the receipt still written at the outcome', async () => {
    connect();
    const store = listed(asked);
    const answered = store.getState().deliver(asked, ANSWERS);
    store.getState().applyChanged({ appSessionId: S, items: [] }, M);
    expect(store.getState().deliveries.has(asked.id)).toBe(false);
    outcome('delivered');
    expect(await answered).toBe('delivered');
    expect(store.getState().deliveries.has(asked.id)).toBe(false);
    expect(store.getState().receipts.get(S)?.get('toolu_a' as never)).toEqual({ answers: { 'Which file?': 'a.ts' } });
  });

  it('held open: a second call for the item while one is out sends nothing, and both callers get the one outcome', async () => {
    connect();
    const store = listed(asked);
    const first = store.getState().deliver(asked, ANSWERS);
    const second = store.getState().deliver(asked, DENY);
    expect(sent).toHaveLength(1);
    outcome('delivered');
    expect(await Promise.all([first, second])).toEqual(['delivered', 'delivered']);
    expect(await store.getState().deliver(asked, DENY)).toBe('delivered'); // sent: one answer per request
    expect(sent).toHaveLength(1);
  });

  it('keeps the first Send busy across a gap in the list; a second caller joins it', async () => {
    connect();
    const store = listed(asked);
    const first = store.getState().deliver(asked, ANSWERS);
    store.getState().applySnapshot([], M);
    store.getState().applySnapshot([{ ...asked }], M);
    expect(store.getState().deliveries.get(asked.id)?.phase).toBe('answering');
    const joined = store.getState().deliver(asked, DENY);
    expect(sent).toHaveLength(1);
    outcome('delivered');
    await Promise.all([first, joined]);
    expect(store.getState().deliveries.get(asked.id)?.phase).toBe('sent');
    expect(selectQuestion(store.getState(), asked)?.attempt?.answer).toEqual(ANSWERS);
  });

  it('a last edit on the old card and its late answer both belong to the old call, even at the same time and id', async () => {
    connect();
    const next = { ...asked, request: { ...asked.request, toolUseId: 'toolu_new' as never } };
    const store = listed(asked);
    const old = store.getState().deliver(asked, ANSWERS);
    store.getState().applySnapshot([next], M);
    const draft = (text: string) => ({ step: 0, reached: 0, selected: {}, other: { 'Which file?': text } });
    store.getState().setDraft(next, draft('new'));
    store.getState().setDraft(asked, draft('last edit'));
    outcome('delivered');
    await old;
    expect(selectQuestion(store.getState(), next)).toEqual({ draft: draft('new') });
    expect(selectQuestion(store.getState(), asked)).toMatchObject({ draft: draft('last edit'), attempt: { answer: ANSWERS, status: { phase: 'sent' } } });
  });

  it('a refused dismissal cannot settle an earlier answer that may have arrived', async () => {
    connect();
    const store = listed(asked);
    const send = store.getState().deliver(asked, ANSWERS);
    sent[0]!.settle({ ok: false, error: { code: 'internal', message: 'No reply', issues: { unknown: 'timeout' } } });
    await send;
    const retry = store.getState().deliver(asked, DENY);
    outcome('write_failed', 1);
    await retry;
    expect(questionOutcome(selectQuestion(store.getState(), asked))).toEqual({ phase: 'unsure', answer: ANSWERS });
  });

  it('a failed write keeps its answer and its detail, and the next call sends again', async () => {
    connect();
    const store = listed(prompt);
    const failed = store.getState().deliver(prompt, DENY);
    sent[0]!.settle({ ok: false, error: { code: 'internal', message: 'the link is down' } });
    expect(await failed).toBe('write_failed');
    expect(store.getState().deliveries.get(prompt.id)).toEqual({ phase: 'failed', detail: 'the link is down', answer: DENY });
    const retried = store.getState().deliver(prompt, DENY);
    expect(store.getState().deliveries.get(prompt.id)).toEqual({ phase: 'answering' });
    outcome('write_failed', 1);
    expect(await retried).toBe('write_failed');
    expect(store.getState().deliveries.get(prompt.id)).toEqual({ phase: 'failed', detail: null, answer: DENY });
    expect(sent.map((s) => s.answer)).toEqual([DENY, DENY]);
  });

  // RW1 delayed approval: the answer goes with the event the person was shown, and a failure keeps that event beside the
  // answer, so a Retry sends both as they were, whatever the item's request reads by then (its id names the request alone)
  it('sends the event the answer was given on, and a failed write keeps it for the Retry', async () => {
    connect();
    const store = listed(prompt);
    const shown = 'app-r:L1:7:0' as EventId;
    const failed = store.getState().deliver(prompt, DENY, shown);
    sent[0]!.settle({ ok: false, error: { code: 'invalid_input', message: 'the request changed' } });
    expect(await failed).toBe('write_failed');
    expect(store.getState().deliveries.get(prompt.id)).toEqual({ phase: 'failed', detail: 'the request changed', answer: DENY, presented: shown });
    expect(sent.map((s) => s.presented)).toEqual([shown]);
  });

  it('answered elsewhere says so for NOT_PENDING_MS, by a timer of its own, then the card closes; one the terminal alone answers goes back to pending', async () => {
    vi.useFakeTimers();
    connect();
    const store = listed(prompt);
    const answered = store.getState().deliver(prompt, DENY);
    outcome('not_pending');
    expect(await answered).toBe('not_pending');
    expect(store.getState().deliveries.get(prompt.id)).toEqual({ phase: 'not_pending' });
    vi.advanceTimersByTime(NOT_PENDING_MS - 1);
    expect(store.getState().deliveries.get(prompt.id)).toEqual({ phase: 'not_pending' });
    vi.advanceTimersByTime(1);
    expect(store.getState().deliveries.get(prompt.id)).toEqual({ phase: 'closed' });
    store.getState().applyChanged({ appSessionId: S, items: [] }, M);
    expect(store.getState().deliveries.has(prompt.id)).toBe(false);

    const again = listed(prompt);
    terminalOnly = true;
    const refused = again.getState().deliver(prompt, DENY);
    outcome('not_pending', 1);
    expect(await refused).toBe('not_pending');
    expect(again.getState().deliveries.has(prompt.id)).toBe(false);
  });

  it('writes a question’s receipt at a delivered answer, a dismissal for its decline, and nothing for another kind or another outcome', async () => {
    connect();
    const store = listed(asked, prompt);
    const call = 'toolu_a' as never;
    void store.getState().deliver(asked, DENY);
    outcome('write_failed');
    await vi.waitFor(() => expect(store.getState().deliveries.get(asked.id)?.phase).toBe('failed'));
    expect(store.getState().receipts.size).toBe(0);
    const dismissed = store.getState().deliver(asked, DENY);
    outcome('delivered', 1);
    await dismissed;
    expect(store.getState().receipts.get(S)?.get(call)).toEqual({ dismissed: true });
    const allowed = store.getState().deliver(prompt, DENY);
    outcome('delivered', 2);
    await allowed;
    expect(store.getState().receipts.get(S)?.has('toolu_p' as never)).toBe(false);
  });

  // UX wave U1b M3 (decision 8a): a question answered elsewhere says so on its row past the card's two seconds
  // Decision 8b: a plan's row keeps the known answer too
  it('a plan answered elsewhere leaves the receipt Answered elsewhere under its call', async () => {
    connect();
    const plan = item('s1', 'plan', '2026-09-28T09:02:00Z', { id: 'att-plan' as never, request: { requestId: 'req-plan' as never, toolUseId: 'toolu_plan' as never, taskId: null, agentId: null } });
    const store = listed(plan);
    const late = store.getState().deliver(plan, { kind: 'plan', outcome: 'implement', feedback: null } as RequestAnswer);
    outcome('not_pending');
    await late;
    expect(store.getState().receipts.get(S)?.get('toolu_plan' as never)).toEqual({ settled: ANSWERED_ELSEWHERE });
  });

  it('a question answered elsewhere leaves the receipt Answered elsewhere, which an answer or a settlement held already outranks, and a prompt none', async () => {
    vi.useFakeTimers();
    connect();
    const store = listed(asked, prompt);
    const late = store.getState().deliver(asked, ANSWERS);
    outcome('not_pending');
    await late;
    expect(store.getState().receipts.get(S)?.get('toolu_a' as never)).toEqual({ settled: ANSWERED_ELSEWHERE });
    vi.advanceTimersByTime(NOT_PENDING_MS);
    expect(store.getState().deliveries.get(asked.id)).toEqual({ phase: 'closed' });
    store.getState().applyChanged({ appSessionId: S, items: [prompt] }, M); // the list lets it go: the receipt stays
    expect(store.getState().receipts.get(S)?.get('toolu_a' as never)).toEqual({ settled: ANSWERED_ELSEWHERE });
    const prompted = store.getState().deliver(prompt, DENY);
    outcome('not_pending', 1);
    await prompted;
    expect(store.getState().receipts.get(S)?.has('toolu_p' as never)).toBe(false);

    const said = listed(asked);
    said.getState().recordReceipt(S, 'toolu_a' as never, { settled: 'Answered in the terminal' }); // the follower's words first
    const after = said.getState().deliver(asked, ANSWERS);
    outcome('not_pending', 2);
    await after;
    expect(said.getState().receipts.get(S)?.get('toolu_a' as never)).toEqual({ settled: 'Answered in the terminal' });
  });

  // M2's review: the leaving is said once, at its edge; an outcome that lands after it writes no receipt for the session
  it('an outcome that lands after its session left writes no receipt, delivered or answered elsewhere; a session not left still gets its own', async () => {
    connect();
    const store = listed(asked);
    const delivered = store.getState().deliver(asked, ANSWERS);
    store.getState().forgetReceipts(S); // the session leaves while the write is out, with no receipt held yet
    outcome('delivered');
    await delivered;
    expect(store.getState().receipts.has(S)).toBe(false);

    const again = listed(asked);
    const late = again.getState().deliver(asked, ANSWERS);
    again.getState().forgetReceipts(S);
    outcome('not_pending', 1);
    await late;
    expect(again.getState().receipts.has(S)).toBe(false);

    const stayed = listed(asked);
    stayed.getState().forgetReceipts(S); // left before this answer went out: its answer is this session's again
    const answered = stayed.getState().deliver(asked, ANSWERS);
    outcome('delivered', 2);
    await answered;
    expect(stayed.getState().receipts.get(S)?.get('toolu_a' as never)).toEqual({ answers: { 'Which file?': 'a.ts' } });
  });
});

// UX wave U1b M3 (Interfaces §G "The settling receipt"): held per session by the follower, released by its timer
describe('a settling receipt', () => {
  const entry = (id: string) => ({ id: id as never, call: null, agentId: null, summary: 'Bash: ls', words: 'Answered in the terminal: Allowed', until: 0 });
  it('is held per session, once per request, and released alone; it is no waiting request', () => {
    const store = createAttentionStore();
    store.getState().holdSettling(S, entry('a'));
    store.getState().holdSettling(S, entry('a'));
    store.getState().holdSettling(S, entry('b'));
    expect(store.getState().settling.get(S)?.map((e) => e.id)).toEqual(['a', 'b']);
    expect(selectWaitingRequests(store.getState(), S)).toEqual([]);
    store.getState().releaseSettling(S, 'a' as never);
    expect(store.getState().settling.get(S)?.map((e) => e.id)).toEqual(['b']);
    store.getState().releaseSettling(S, 'b' as never);
    expect(store.getState().settling.has(S)).toBe(false);
  });
});

// UX wave U1b M3 (the architect's ruling of 2026-11-15): the test reset clears the answers the app's store holds in
// flight, so a case that leaves one out keeps no later case's answer to the same request from being sent. The two cases
// run in this order: the first leaves its answer out, the second answers the same item.
describe('the test reset and an answer left in flight', () => {
  const asked = item('s1', 'question', '2026-09-28T09:00:00Z', { id: 'att-left' as never, request: { requestId: 'req-left' as never, toolUseId: 'toolu_left' as never, taskId: null, agentId: null } });
  const ANSWERS: RequestAnswer = { kind: 'question', answers: { 'Which file?': 'a.ts' } };
  let sent = 0;
  let off: () => void = () => {};
  beforeEach(() => {
    resetShellStores();
    sent = 0;
    off = connectAnswers({ send: () => ((sent += 1), new Promise<never>(() => {})), terminalOnly: () => false, reload: () => {}, unconfirmedWords: () => null }); // a write that never answers
  });
  afterEach(() => off());

  it('an earlier case leaves its answer out', () => {
    void useAttention.getState().deliver(asked, ANSWERS);
    expect(sent).toBe(1);
  });

  it('a later case answering the same request still sends it', () => {
    void useAttention.getState().deliver(asked, ANSWERS);
    expect(sent).toBe(1);
  });
});

// RW1 delayed approval: an item's id is `${app}:${requestId}`, which a replacement (a later launch asking again) reuses. A
// read of the request is the incarnation's it was made for: it goes when its item leaves every list or comes back as another
// incarnation (another `createdAt`), including through another machine's feed snapshot that never says the list empty; a
// read still out then lands nowhere. A failed, sent or unconfirmed answer, a draft and a box's text are the incarnation's too.
describe('a request id a replacement reuses', () => {
  const R = addressOf(OTHER_MACHINE, 'r1' as AppSessionId);
  const ID = `${R}:req-1` as AttentionItem['id'];
  const first = item(R, 'permission', '2026-12-21T09:00:00.000Z', { id: ID, request: { requestId: 'req-1' as never, toolUseId: 'toolu_1' as never, taskId: null, agentId: null } });
  const replacement = { ...first, createdAt: '2026-12-21T09:05:00.000Z', stateChangedAt: '2026-12-21T09:05:00.000Z' };
  const shownFirst = ev('permission.requested', { id: 'r1:L1:7:0' as never, requestId: 'req-1' as never, toolName: 'Bash', input: { command: 'ls' } });
  const shownReplacement = ev('permission.requested', { id: 'r1:L2:3:0' as never, requestId: 'req-1' as never, toolName: 'Bash', input: { command: 'ls' } });
  const feed = (store: ReturnType<typeof createAttentionStore>, ...items: AttentionItem[]) => store.getState().applyRemote({ machine: OTHER_MACHINE, items, greyed: false });
  const read = async (store: ReturnType<typeof createAttentionStore>, fake: ReturnType<typeof fakeClient>, of: AttentionItem, event: unknown) => {
    const load = store.getState().loadRequest(fake.client, of);
    await fake.reply('attention.request', { event });
    await load;
  };

  it('a successful read goes when the item leaves the list, and the next incarnation reads its own', async () => {
    const store = createAttentionStore();
    const fake = fakeClient();
    store.getState().applyChanged({ appSessionId: R, items: [first] }, OTHER_MACHINE);
    await read(store, fake, first, shownFirst);
    store.getState().applyChanged({ appSessionId: R, items: [] }, OTHER_MACHINE);
    expect(store.getState().requests.has(ID)).toBe(false);
    store.getState().applyChanged({ appSessionId: R, items: [replacement] }, OTHER_MACHINE);
    await read(store, fake, replacement, shownReplacement);
    expect(store.getState().requests.get(ID)).toBe(shownReplacement);
    expect(fake.invoked('attention.request')).toHaveLength(2);
  });

  it('a feed snapshot replacing the item in place drops the old read; an unchanged snapshot keeps it and asks nothing', async () => {
    const store = createAttentionStore();
    const fake = fakeClient();
    feed(store, first);
    await read(store, fake, first, shownFirst);
    feed(store, { ...first }); // the same incarnation, said again as a new object
    await store.getState().loadRequest(fake.client, { ...first });
    expect(store.getState().requests.get(ID)).toBe(shownFirst);
    expect(fake.invoked('attention.request')).toHaveLength(1);
    feed(store, replacement); // never said empty in between
    expect(store.getState().requests.has(ID)).toBe(false);
    await read(store, fake, replacement, shownReplacement);
    expect(store.getState().requests.get(ID)).toBe(shownReplacement);
    feed(store, { ...replacement });
    await store.getState().loadRequest(fake.client, replacement);
    expect(fake.invoked('attention.request')).toHaveLength(2);
  });

  it('a read still out when its incarnation is replaced lands nowhere; the replacement asks its own', async () => {
    const store = createAttentionStore();
    const fake = fakeClient();
    feed(store, first);
    const stale = store.getState().loadRequest(fake.client, first);
    feed(store, replacement);
    const fresh = store.getState().loadRequest(fake.client, replacement);
    expect(fake.pending('attention.request')).toBe(2); // not the old read shared
    await fake.reply('attention.request', { event: shownFirst }, 0);
    await stale;
    expect(store.getState().requests.has(ID)).toBe(false);
    await fake.reply('attention.request', { event: shownReplacement });
    await fresh;
    expect(store.getState().requests.get(ID)).toBe(shownReplacement);
  });

  it('a read still out when its item leaves lands nowhere', async () => {
    const store = createAttentionStore();
    const fake = fakeClient();
    feed(store, first);
    const stale = store.getState().loadRequest(fake.client, first);
    feed(store);
    await fake.reply('attention.request', { event: shownFirst });
    await stale;
    expect(store.getState().requests.has(ID)).toBe(false);
  });

  it('a view another writer seeded (a lane A mirror) is not the store’s read and stands', () => {
    const store = createAttentionStore();
    store.setState({ requests: new Map([[ID, shownFirst]]) });
    store.getState().applyMirrored({ appSessionId: R, items: [first] }, OTHER_MACHINE);
    store.getState().applyMirrored({ appSessionId: R, items: [replacement] }, OTHER_MACHINE);
    expect(store.getState().requests.get(ID)).toBe(shownFirst);
  });

  describe('its answer', () => {
    type Sent = { item: AttentionItem; presented: EventId | null | undefined; settle: (result: CommandResult<'session.answer'>) => void };
    let sent: Sent[] = [];
    let off: () => void = () => {};
    let reload: (item: AttentionItem) => void = () => {};
    const ALLOW: RequestAnswer = { kind: 'permission', decision: 'allow', scope: 'once' };
    beforeEach(() => {
      sent = [];
      off = connectAnswers({
        send: (item, _answer, presented) => new Promise((settle) => sent.push({ item, presented, settle })),
        terminalOnly: () => false,
        reload: (item) => reload(item),
        unconfirmedWords: () => 'Not confirmed on r1',
      });
    });
    afterEach(() => off());
    const unconfirmed: CommandResult<'session.answer'> = { ok: false, error: { code: 'internal', message: 'Not confirmed on r1', issues: { refusal: 'answer-unconfirmed' } } };

    it('a failed answer, a form’s draft and a box’s text of the old incarnation are gone at the replacement, which is answered with its own event', async () => {
      const store = createAttentionStore();
      feed(store, first);
      store.getState().setTextDraft(ID, 'no');
      store.getState().setElicitationDraft(ID, { name: 'typed for the first' });
      const failed = store.getState().deliver(first, ALLOW, shownFirst.id);
      sent[0]!.settle({ ok: false, error: { code: 'internal', message: 'link down' } });
      expect(await failed).toBe('write_failed');
      feed(store, replacement);
      expect(store.getState().deliveries.has(ID)).toBe(false); // no Retry of the old answer
      expect(store.getState().textDrafts.has(ID)).toBe(false);
      expect(store.getState().elicitationDrafts.has(ID)).toBe(false);
      const answered = store.getState().deliver(replacement, ALLOW, shownReplacement.id);
      sent[1]!.settle({ ok: true, value: { outcome: 'delivered' } });
      expect(await answered).toBe('delivered');
      expect(sent.map((s) => s.presented)).toEqual([shownFirst.id, shownReplacement.id]);
    });

    it.each([false, true])('a sent answer, or one still out, does not stand for the replacement (empty snapshot in between: %s)', async (empty) => {
      const store = createAttentionStore();
      feed(store, first);
      const out = store.getState().deliver(first, ALLOW, shownFirst.id);
      if (empty) feed(store);
      feed(store, replacement);
      const answered = store.getState().deliver(replacement, ALLOW, shownReplacement.id);
      expect(sent).toHaveLength(2);
      sent[0]!.settle({ ok: true, value: { outcome: 'delivered' } });
      expect(await out).toBe('delivered');
      expect(store.getState().deliveries.get(ID)).toEqual({ phase: 'answering' }); // the old outcome writes nothing on it
      sent[1]!.settle({ ok: true, value: { outcome: 'delivered' } });
      expect(await answered).toBe('delivered');
      expect(store.getState().deliveries.get(ID)).toEqual({ phase: 'sent' });
      feed(store, { ...replacement, createdAt: '2026-12-21T09:09:00.000Z' });
      const third = store.getState().deliver({ ...replacement, createdAt: '2026-12-21T09:09:00.000Z' }, ALLOW, 'r1:L3:1:0' as EventId);
      expect(sent).toHaveLength(3);
      sent[2]!.settle({ ok: true, value: { outcome: 'delivered' } });
      await third;
    });

    it('an answer main could not confirm is held unconfirmed: no Retry, nothing sent again, the item left listed', async () => {
      const store = createAttentionStore();
      feed(store, first);
      const answered = store.getState().deliver(first, ALLOW, shownFirst.id);
      sent[0]!.settle(unconfirmed);
      expect(await answered).toBe('unconfirmed');
      expect(store.getState().deliveries.get(ID)).toEqual({ phase: 'unconfirmed', detail: 'Not confirmed on r1' });
      expect(await store.getState().deliver(first, ALLOW, shownFirst.id)).toBe('unconfirmed');
      expect(sent).toHaveLength(1);
      expect(store.getState().bySession.get(R)).toEqual([first]);
      feed(store, replacement); // a new prompt: its own, and answerable
      expect(store.getState().deliveries.has(ID)).toBe(false);
      void store.getState().deliver(replacement, ALLOW, shownReplacement.id);
      expect(sent).toHaveLength(2);
    });

    // The host sent the same request again (it restarted, or reconnected): the same incarnation, a new event id
    it('refused as changed, the request is read again and the next answer names the event it now has; the old answer is not kept', async () => {
      const store = createAttentionStore();
      const fake = fakeClient();
      reload = (of) => void store.getState().loadRequest(fake.client, of);
      feed(store, first);
      await read(store, fake, first, shownFirst);
      const answered = store.getState().deliver(first, ALLOW, shownFirst.id);
      sent[0]!.settle({ ok: false, error: { code: 'internal', message: 'the request changed on r1', issues: { refusal: 'request-changed' } } });
      expect(await answered).toBe('write_failed');
      expect(store.getState().deliveries.get(ID)).toEqual({ phase: 'failed', detail: 'the request changed on r1', answer: null });
      expect(store.getState().requests.has(ID)).toBe(false); // nothing shows the old event any more
      const redelivered = { ...shownFirst, id: 'r1:L1:42:0' as EventId };
      await fake.reply('attention.request', { event: redelivered });
      await vi.waitFor(() => expect(store.getState().requests.get(ID)).toBe(redelivered));
      expect(sent).toHaveLength(1); // the press is not sent again by itself
      void store.getState().deliver(first, ALLOW, redelivered.id);
      expect(sent.map((s) => s.presented)).toEqual([shownFirst.id, redelivered.id]);
    });

    describe('with no outcome by the bound', () => {
      beforeEach(() => void vi.useFakeTimers());
      afterEach(() => void vi.useRealTimers());
      const overdue = async () => {
        const store = createAttentionStore();
        feed(store, first);
        const answered = store.getState().deliver(first, ALLOW, shownFirst.id);
        await vi.advanceTimersByTimeAsync(ANSWER_CONFIRM_MS);
        expect(await answered).toBe('unconfirmed');
        expect(store.getState().deliveries.get(ID)).toEqual({ phase: 'unconfirmed', detail: 'Not confirmed on r1' });
        expect(await store.getState().deliver(first, ALLOW, shownFirst.id)).toBe('unconfirmed'); // no second answer meanwhile
        expect(sent).toHaveLength(1);
        return store;
      };
      const settle = async (result: CommandResult<'session.answer'>) => {
        sent[0]!.settle(result);
        await vi.advanceTimersByTimeAsync(0);
      };

      it('settled later as never applied: a failure whose Retry sends it again', async () => {
        const store = await overdue();
        await settle({ ok: false, error: { code: 'host_unavailable', message: 'never received', issues: { refusal: 'not-sent' } } });
        expect(store.getState().deliveries.get(ID)).toEqual({ phase: 'failed', detail: 'never received', answer: ALLOW, presented: shownFirst.id });
        void store.getState().deliver(first, ALLOW, shownFirst.id);
        expect(sent).toHaveLength(2);
      });

      it('settled later as applied: sent', async () => {
        const store = await overdue();
        await settle({ ok: true, value: { outcome: 'delivered' } });
        expect(store.getState().deliveries.get(ID)).toEqual({ phase: 'sent' });
      });

      it.each([unconfirmed, { ok: false as const, error: { code: 'internal' as const, message: 'the call broke' } }])('ended without proof that it was not applied: still unconfirmed', async (result) => {
        const store = await overdue();
        await settle(result);
        expect(store.getState().deliveries.get(ID)?.phase).toBe('unconfirmed');
      });

      it('settled after a replacement took its id: the replacement’s own answer stands', async () => {
        const store = await overdue();
        feed(store, replacement);
        void store.getState().deliver(replacement, ALLOW, shownReplacement.id);
        await settle({ ok: false, error: { code: 'host_unavailable', message: 'never received', issues: { refusal: 'not-sent' } } });
        expect(store.getState().deliveries.get(ID)).toEqual({ phase: 'answering' });
      });
    });
  });
});
