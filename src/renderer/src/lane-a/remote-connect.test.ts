// Another machine's terminal sessions in this window (P5 O9 M9): the requests a session's
// bridge raised are cards in its pane, put in the attention store with their request views while the page watches it.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId, ToolUseId } from '@shared/graph/ids';
import type { LaneAState } from '@shared/ipc/schema/lane-a';
import { addressOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { OTHER_MACHINE } from '../../../../test/support/machine';
import { selectQuestion, useAttention } from '../stores/attention';
import { applyLaneAState, resetLaneAStore } from '../stores/lane-a';
import { laneAState } from './test-support/lane-a-state';
import { connectRemoteLaneA } from './remote-connect';

const REMOTE = addressOf(OTHER_MACHINE, 'eng-r' as AppSessionId);
const LINK: NonNullable<LaneAState['link']> = { state: 'up', refusal: null, carrier: 'direct', member: 'm', clientClass: 'native-mac', rights: [], reason: null };
const raised = { request: 'toolu_1', session: 'eng-r', tool: 'Bash', input: { command: 'npm test' }, t: Date.parse('2026-10-29T08:00:00Z') };

let off: () => void = () => {};
beforeEach(() => {
  resetLaneAStore();
  useAttention.setState({ bySession: new Map(), requests: new Map(), questions: new Map(), receipts: new Map() });
  off = connectRemoteLaneA();
});
afterEach(() => off());

describe('connectRemoteLaneA', () => {
  it('puts a remote session’s pending requests in its pane’s attention, each with its request view, until settled or unwatched', () => {
    applyLaneAState(REMOTE, laneAState(REMOTE, { engineSessionId: 'eng-r', link: LINK, acts: [], pending: [raised] }));
    const [item] = useAttention.getState().bySession.get(REMOTE)!;
    expect(item).toMatchObject({ id: addressOf(OTHER_MACHINE, 'lane-a:eng-r:toolu_1'), appSessionId: REMOTE, kind: 'permission', summary: 'Bash: npm test', createdAt: '2026-10-29T08:00:00.000Z', request: { requestId: 'toolu_1' } });
    expect(useAttention.getState().requests.get(item.id)).toMatchObject({ kind: 'permission.requested', toolName: 'Bash', input: { command: 'npm test' } });
    applyLaneAState(REMOTE, laneAState(REMOTE, { engineSessionId: 'eng-r', link: LINK, acts: [], pending: [] }));
    expect(useAttention.getState().bySession.get(REMOTE)).toEqual([]);
    applyLaneAState(REMOTE, laneAState(REMOTE, { engineSessionId: 'eng-r', link: LINK, acts: [], pending: [raised] }));
    expect(useAttention.getState().bySession.get(REMOTE)).toHaveLength(1);
    applyLaneAState(REMOTE, null); // the last watch ended
    expect(useAttention.getState().bySession.get(REMOTE)).toEqual([]);
  });

  // OX2: an attention id is machine-bound, so the mirror lifts it to the session's machine as main's ids are lifted at
  // the IPC boundary; the request view and a question's draft are keyed by it, and two machines' requests stay apart.
  it('addresses each item to its machine, so one engine session and request id on two machines are two cards', () => {
    const THIRD = 'ThirdMachineRef0000000' as MachineRef;
    const there = addressOf(THIRD, 'eng-r' as AppSessionId);
    const question = { ...raised, tool: 'AskUserQuestion', input: { questions: [{ question: 'Which file?', header: 'File', options: [], multiSelect: false }] } };
    applyLaneAState(REMOTE, laneAState(REMOTE, { engineSessionId: 'eng-r', link: LINK, acts: [], pending: [raised] }));
    applyLaneAState(there, laneAState(there, { engineSessionId: 'eng-r', link: LINK, acts: [], pending: [question] }));
    const here = useAttention.getState().bySession.get(REMOTE)![0];
    const third = useAttention.getState().bySession.get(there)![0];
    expect([here.id, third.id]).toEqual([addressOf(OTHER_MACHINE, 'lane-a:eng-r:toolu_1'), addressOf(THIRD, 'lane-a:eng-r:toolu_1')]);
    expect(useAttention.getState().requests.get(here.id)).toMatchObject({ kind: 'permission.requested', toolName: 'Bash' });
    expect(useAttention.getState().requests.get(third.id)).toMatchObject({ kind: 'question.requested' });
    useAttention.getState().setDraft(third, { answers: { 'Which file?': 'a.ts' } } as never);
    applyLaneAState(REMOTE, laneAState(REMOTE, { engineSessionId: 'eng-r', link: LINK, acts: [], pending: [] }));
    expect(useAttention.getState().bySession.get(there)).toHaveLength(1);
    expect(selectQuestion(useAttention.getState(), third)?.draft).toBeDefined(); // the other machine's settling leaves this one's draft
    // UX wave U1b (Interfaces §G, decision 21): a question's receipt is the addressed session's with the call, so the
    // answer given on one machine's question is never the other's. The ruling of 2026-11-15 on M1's D-2: a receipt lasts
    // until the row carries its own answers or the session leaves, so the machine's snapshot that drops one session's
    // emptied list leaves its receipts, and the other machine's
    const call = 'toolu_1' as ToolUseId;
    const receipts = () => useAttention.getState().receipts;
    useAttention.getState().recordReceipt(there, call, { answers: { 'Which file?': 'a.ts' } });
    useAttention.getState().recordReceipt(REMOTE, call, { settled: 'Answered in the terminal' });
    expect(receipts().get(there)?.get(call)).toEqual({ answers: { 'Which file?': 'a.ts' } });
    expect(receipts().get(REMOTE)?.get(call)).toEqual({ settled: 'Answered in the terminal' });
    applyLaneAState(REMOTE, null); // the last watch ended: the mirror empties the list
    useAttention.getState().applyRemote({ machine: OTHER_MACHINE, items: [], greyed: false }); // the machine's snapshot drops it
    expect(useAttention.getState().bySession.has(REMOTE)).toBe(false);
    expect(receipts().get(REMOTE)?.get(call)).toEqual({ settled: 'Answered in the terminal' });
    expect(receipts().get(there)?.get(call)).toEqual({ answers: { 'Which file?': 'a.ts' } });
  });

  // UC-1 (U1a's Interfaces §B, "A window on another machine"): main says in the session's state which requests the
  // session's machine said it took (`accepted`); the mirror lists a pending request unless it is named there
  it('lists no request the session’s machine said it took, until the bridge settles it or the plane is reset', () => {
    const second = { ...raised, request: 'toolu_2', input: { command: 'echo made-up' } };
    const ids = () => (useAttention.getState().bySession.get(REMOTE) ?? []).map((i) => i.request.requestId);
    applyLaneAState(REMOTE, laneAState(REMOTE, { engineSessionId: 'eng-r', link: LINK, acts: [], pending: [raised, second] }));
    expect(ids()).toEqual(['toolu_1', 'toolu_2']);
    applyLaneAState(REMOTE, laneAState(REMOTE, { engineSessionId: 'eng-r', link: LINK, acts: [], pending: [raised, second], accepted: ['toolu_1'] }));
    expect(ids()).toEqual(['toolu_2']);
    applyLaneAState(REMOTE, laneAState(REMOTE, { engineSessionId: 'eng-r', link: LINK, acts: [], pending: [raised, second], accepted: [] })); // a reset: the request restated waits again
    expect(ids()).toEqual(['toolu_1', 'toolu_2']);
  });

  // The review of M1: the snapshot must not prune a mirrored question's draft before the list is back
  it('keeps a mirrored question’s draft across a feed snapshot of the machine: the item stands and the draft is unchanged', () => {
    const question = { ...raised, request: 'toolu_q', tool: 'AskUserQuestion', input: { questions: [{ question: 'Which file?', header: 'File', options: [{ label: 'a.ts', description: '' }, { label: 'b.ts', description: '' }], multiSelect: false }] } };
    applyLaneAState(REMOTE, laneAState(REMOTE, { engineSessionId: 'eng-r', link: LINK, acts: [], pending: [question] }));
    const [card] = useAttention.getState().bySession.get(REMOTE)!;
    const draft = { step: 0, reached: 0, selected: { 'Which file?': ['b.ts'] }, other: { 'Which file?': 'made-up other text' } };
    useAttention.getState().setDraft(card, draft);
    useAttention.getState().applyRemote({ machine: OTHER_MACHINE, items: [], greyed: false });
    expect(useAttention.getState().bySession.get(REMOTE)).toEqual([card]);
    expect(selectQuestion(useAttention.getState(), card)?.draft).toBe(draft);
  });

  // RW10 G1
  it('adds to the feed’s requests what it has first, and takes from them only what it knows is over', () => {
    const say = (more: Partial<Parameters<typeof laneAState>[1]>) => applyLaneAState(REMOTE, laneAState(REMOTE, { engineSessionId: 'eng-r', link: LINK, acts: [], ...more }));
    say({ pending: [raised] });
    const [card] = useAttention.getState().bySession.get(REMOTE)!;
    say({ bridge: 'starting', pending: [] });
    useAttention.getState().applyRemote({ machine: OTHER_MACHINE, items: [card], greyed: false });
    const ids = () => (useAttention.getState().bySession.get(REMOTE) ?? []).map((i) => i.id);
    expect(ids(), 'being opened: the feed’s').toEqual([card.id]);
    say({ pending: [] });
    expect(ids(), 'its watch has said none yet, or stalls').toEqual([card.id]);
    say({ pending: [{ ...raised, request: 'toolu_2' }] });
    expect(ids(), 'heard by the watch first').toHaveLength(2);
    say({ pending: [], settled: [{ request: 'toolu_1', session: 'eng-r', winner: 'terminal', outcome: 'allow', by: 'terminal' } as never] });
    expect(ids(), 'settled: the feed is yet to say so').toEqual([]);
  });

  // An id asked under anew, or by the next process, is another request than the one a closed watch drew
  it('leaves no view of its own behind for a card to be answered by', () => {
    const say = (pending: LaneAState['pending']) => applyLaneAState(REMOTE, laneAState(REMOTE, { engineSessionId: 'eng-r', link: LINK, acts: [], pending }));
    say([raised]);
    const [card] = useAttention.getState().bySession.get(REMOTE)!;
    useAttention.getState().applyRemote({ machine: OTHER_MACHINE, items: [card], greyed: false });
    expect(useAttention.getState().requests.has(card.id)).toBe(true);
    say([]);
    expect(useAttention.getState().requests.has(card.id), 'gone from the watch').toBe(false);
    say([raised]);
    applyLaneAState(REMOTE, null);
    expect(useAttention.getState().bySession.get(REMOTE)).toEqual([card]);
    expect(useAttention.getState().requests.has(card.id), 'the watch ended').toBe(false);
    const own = { kind: 'permission.requested' } as never;
    useAttention.setState({ requests: new Map([[card.id, own]]) });
    say([]);
    expect(useAttention.getState().requests.get(card.id), 'one the card read itself').toBe(own);
  });

  it('leaves a local state’s requests to main’s own list', () => {
    const local = 'TestMachineRef00000000/app-l' as AppSessionId;
    applyLaneAState(local, laneAState(local, { pending: [raised] }));
    expect(useAttention.getState().bySession.has(local)).toBe(false);
  });
});
