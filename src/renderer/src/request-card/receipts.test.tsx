// UX wave U1b (the U1b document, Interfaces §G "The receipt"; decisions 8 and 21): the follower of the lane A store that
// writes a question's receipt, started by `connectRequestCard()`: each settlement a terminal session's state lists, under
// that session's addressed id and the call the settlement names (the bridge's request id is the call's, C17). The receipt
// of a delivered answer is the attention store's (stores/attention.test.ts).
// Every question, id and word is invented.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RequestAnswer } from '@shared/engine/answers';
import type { AppSessionId, ToolUseId } from '@shared/graph/ids';
import type { PreloadBridge } from '@shared/ipc/schema';
import type { LaneAState } from '@shared/ipc/schema/lane-a';
import { laneARequestId } from '@shared/lane-a/attention-entry';
import { addressOf } from '@shared/machine/address';
import { record, remoteRow } from '../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { laneAState } from '../lane-a/test-support/lane-a-state';
import { useAttention } from '../stores/attention';
import { applyLaneAList, applyLaneAState, resetLaneAStore } from '../stores/lane-a';
import { useSessions } from '../stores/sessions';
import { resetShellStores } from '../test-support/shell-stores';
import { SETTLED_MS } from '../lane-a/race';
import { followSessionsLeaving, followSettlements, followSettling } from './receipts';
import { fixtureRequest, itemFor, permission } from './test-requests';
import './RequestCard'; // connects the answer port the store delivers through

const HERE = at('eng-here' as AppSessionId);
const THERE = addressOf(OTHER_MACHINE, 'eng-here' as AppSessionId); // one engine session on two machines
const CALL = 'toolu_asked' as ToolUseId;
const receiptOf = (session: AppSessionId, call: ToolUseId = CALL) => useAttention.getState().receipts.get(session)?.get(call);
type Settled = LaneAState['settled'][number];
const settled = (over: Partial<Settled>): Settled => ({ request: CALL, session: 'eng-here', winner: 'terminal', outcome: 'answered', by: 'terminal', ...over });
const stateWith = (session: AppSessionId, list: Settled[]) => laneAState(session, { engineSessionId: 'eng-here', settled: list });

let stop: () => void = () => {};
let fake: FakeClient;
beforeEach(() => {
  resetShellStores();
  resetLaneAStore();
  useAttention.setState({ receipts: new Map() });
  fake = fakeClient();
  window.maws = fake.client as unknown as PreloadBridge;
});
afterEach(() => {
  stop();
  stop = () => {};
  delete (window as { maws?: PreloadBridge }).maws;
});

describe('the follower of settlements', () => {
  it('words each settlement under its session and call: a dismissal; withdrawn by the bridge, nothing; any other outcome, the settlement’s words', () => {
    stop = followSettlements();
    applyLaneAState(HERE, stateWith(HERE, [
      settled({ request: 'toolu_dismissed', outcome: 'withdrawn', by: 'terminal' }),
      settled({ request: 'toolu_cleared', outcome: 'withdrawn', winner: 'other', by: 'bridge' }),
      settled({ request: 'toolu_answered' }),
      settled({ request: 'toolu_allowed', outcome: 'allow' }),
      settled({ request: 'toolu_mine', outcome: 'withdrawn', winner: 'web', by: 'maws' }), // this window's own dismissal
    ]));
    expect(receiptOf(HERE, 'toolu_dismissed' as ToolUseId)).toEqual({ dismissed: true });
    expect(receiptOf(HERE, 'toolu_cleared' as ToolUseId)).toBeUndefined();
    expect(receiptOf(HERE, 'toolu_answered' as ToolUseId)).toEqual({ settled: 'Answered in the terminal' });
    expect(receiptOf(HERE, 'toolu_allowed' as ToolUseId)).toEqual({ settled: 'Answered in the terminal: Allowed' });
    expect(receiptOf(HERE, 'toolu_mine' as ToolUseId)).toEqual({ dismissed: true });
  });

  // After a reload the window's memory is empty; this Mac's services rebuild a terminal session's settlements from its
  // bridge's snapshot (`src/services/lane-a/state.ts`), and the list the window asks for carries them
  it('rebuilds a dismissal’s receipt from the lane A state this Mac’s services give a reloaded window, and from one held when it starts', () => {
    stop = followSettlements();
    expect(receiptOf(HERE)).toBeUndefined();
    applyLaneAList(TEST_MACHINE, [stateWith(HERE, [settled({ outcome: 'withdrawn', winner: 'web', by: 'maws' })])]);
    expect(receiptOf(HERE)).toEqual({ dismissed: true });
    stop();
    useAttention.setState({ receipts: new Map() });
    stop = followSettlements();
    expect(receiptOf(HERE)).toEqual({ dismissed: true });
  });

  // The branch review (2026-11-15 UTC): a late answer's port writes what it was told of the settlement into the lane A
  // store's `told` before it says `not_pending`. With a state stream that has not caught up (the request still listed
  // pending, no settlement), the receipt is written from `told` in the settlement's own words, not the generic one.
  it('writes what a late answer was told through the lane A port, while the state still lists the request pending', async () => {
    const LANE = at('app-lane-late' as AppSessionId);
    useSessions.setState((s) => ({ records: new Map(s.records).set(LANE, record(LANE, { holder: { kind: 'terminal', pid: 4242 } })), recordsVersion: s.recordsVersion + 1 }));
    fake = fakeClient({ 'laneA.answer': { outcome: 'not_pending', settled: { winner: 'terminal', outcome: 'answered', by: 'terminal' }, message: 'already answered' }, 'laneA.catalog': null });
    window.maws = fake.client as unknown as PreloadBridge;
    const raised = { request: CALL, session: 'eng-late', tool: 'AskUserQuestion', input: {} };
    applyLaneAState(LANE, laneAState(LANE, { engineSessionId: 'eng-late', pending: [raised] }));
    stop = followSettlements();
    const question = fixtureRequest('pass1', 'question-roundtrip', 137);
    const item = itemFor(question, LANE, { kind: 'async_input', request: { requestId: CALL as never, toolUseId: CALL, taskId: null, agentId: null } });
    const answer: RequestAnswer = { kind: 'question', answers: { 'Which fruits do you like?': 'Apple' } };
    await expect(useAttention.getState().deliver(item, answer, laneARequestId(raised))).resolves.toBe('not_pending');
    expect(fake.invoked('laneA.answer')).toHaveLength(1);
    expect(receiptOf(LANE)).toEqual({ settled: 'Answered in the terminal' });
  });
});

// The ruling of 2026-11-15 on M1's D-2: a receipt lasts until the row carries its own answers (the row then reads its own,
// §D) or the session leaves. A session leaves this window when it stops being one the window knows: a record it holds
// (removed, or gone from its machine's snapshot) or another machine's listed row (gone from the listing). Its list
// emptied or dropped by a feed snapshot is no leaving: that is exactly when a receipt speaks.
describe('a receipt’s lifetime', () => {
  const UNLISTED = addressOf(OTHER_MACHINE, 'eng-later' as AppSessionId); // a session the window has not seen listed yet
  const listing = (...ids: AppSessionId[]) => new Map(ids.map((appId) => [appId, { ...remoteRow(OTHER_MACHINE, 'eng-here', { lane: 'A' }), appId }]));
  const hold = () => {
    useSessions.setState((s) => ({ records: new Map(s.records).set(HERE, record(HERE)), recordsVersion: s.recordsVersion + 1, listed: listing(THERE) }));
    useAttention.getState().recordReceipt(HERE, CALL, { answers: { 'Which file?': 'a.ts' } });
    useAttention.getState().recordReceipt(THERE, CALL, { settled: 'Answered in the terminal' });
    useAttention.getState().recordReceipt(UNLISTED, CALL, { dismissed: true });
  };

  it('goes when its session’s listing is gone, and only that session’s', () => {
    stop = followSessionsLeaving();
    hold();
    useSessions.setState({ listed: listing(THERE) }); // the listing again, still naming it
    expect(receiptOf(THERE)).toEqual({ settled: 'Answered in the terminal' });
    useSessions.setState({ listed: listing() });
    expect(receiptOf(THERE)).toBeUndefined();
    expect(receiptOf(HERE)).toEqual({ answers: { 'Which file?': 'a.ts' } });
    expect(receiptOf(UNLISTED)).toEqual({ dismissed: true }); // never seen, never left
  });

  it('goes when its session’s record is removed', () => {
    stop = followSessionsLeaving();
    hold();
    useSessions.getState().applyRemoved({ appSessionId: HERE, revision: 1_000 }, TEST_MACHINE);
    expect(receiptOf(HERE)).toBeUndefined();
    expect(receiptOf(THERE)).toEqual({ settled: 'Answered in the terminal' });
  });
});

// UX wave U1b M3 (Interfaces §G "The settling receipt"; decision 20): a request this window listed as waiting that leaves
// its session's list settled elsewhere stands SETTLED_MS where it stood, held in the store by the follower's own timer.
describe('the follower of settling receipts', () => {
  const prompt = permission({ requestId: 'toolu_prompt' as never, toolUseId: 'toolu_prompt' as never, input: { command: 'make' } });
  const asked = itemFor(prompt, HERE, { summary: 'Bash: make' });
  const held = () => useAttention.getState().settling.get(HERE) ?? [];
  afterEach(() => vi.useRealTimers());

  it('holds one the terminal answered for SETTLED_MS, with its words; one this window answered, or with no settlement, writes none', () => {
    vi.useFakeTimers();
    stop = followSettling();
    useAttention.getState().applyChanged({ appSessionId: HERE, items: [asked] }, TEST_MACHINE);
    applyLaneAState(HERE, stateWith(HERE, [settled({ request: 'toolu_prompt', outcome: 'allow' })]));
    useAttention.getState().applyChanged({ appSessionId: HERE, items: [] }, TEST_MACHINE);
    expect(held().map((e) => [e.id, e.summary, e.words, e.call])).toEqual([[asked.id, 'Bash: make', 'Answered in the terminal: Allowed', 'toolu_prompt']]);
    vi.advanceTimersByTime(SETTLED_MS - 1);
    expect(held()).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(held()).toEqual([]);

    applyLaneAState(HERE, stateWith(HERE, [settled({ request: 'toolu_prompt', outcome: 'allow', winner: 'web', by: 'maws' })]));
    useAttention.getState().applyChanged({ appSessionId: HERE, items: [asked] }, TEST_MACHINE);
    useAttention.getState().applyChanged({ appSessionId: HERE, items: [] }, TEST_MACHINE);
    expect(held()).toEqual([]);
    applyLaneAState(HERE, stateWith(HERE, []));
    useAttention.getState().applyChanged({ appSessionId: HERE, items: [asked] }, TEST_MACHINE);
    useAttention.getState().applyChanged({ appSessionId: HERE, items: [] }, TEST_MACHINE);
    expect(held()).toEqual([]);
  });
});
