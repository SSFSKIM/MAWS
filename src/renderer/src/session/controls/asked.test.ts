// RW10 G1: a card of another machine's terminal session that no window here has open: what it offers and what its answer
// carries, with nothing but the request's own view; and what of that stands once the session is opened.
import { beforeEach, describe, expect, it } from 'vitest';
import type { RequestAnswer } from '@shared/engine/answers';
import type { AppSessionId, AttentionId } from '@shared/graph/ids';
import type { LaneAAnswerOutput, LaneAAsked, LaneARaised, LaneAState } from '@shared/ipc/schema/lane-a';
import { askedOf, presentedOf } from '@shared/lane-a/asked';
import { laneAEntryOf } from '@shared/lane-a/attention-entry';
import { addressOf } from '@shared/machine/address';
import { remoteRow, T0 } from '../../../../../test/support/builders';
import { fakeClient } from '../../../../../test/support/fake-client';
import { OTHER_MACHINE } from '../../../../../test/support/machine';
import { RACE, raceOf, terminalOnlyNow } from '../../lane-a/race';
import { connectRemoteLaneA } from '../../lane-a/remote-connect';
import { laneAState } from '../../lane-a/test-support/lane-a-state';
import { useAttention } from '../../stores/attention';
import { applyLaneAState, resetLaneAStore } from '../../stores/lane-a';
import { useMachines } from '../../stores/machines';
import { useSessions } from '../../stores/sessions';
import { answerSession, sessionControls } from './controls-for';
import { answered } from './lane-a';

const S = addressOf(OTHER_MACHINE, 'eng-r' as AppSessionId);
const ALLOW: RequestAnswer = { kind: 'permission', decision: 'allow', scope: 'once' };
const RULE = { type: 'addRules', destination: 'localSettings', rules: [] };
const raised = (more: Partial<LaneARaised> = {}): LaneARaised => ({ session: 'eng-r', mac: 'm', request: 'rq-1', tool: 'Bash', input: { command: 'ls' }, appearance: 'raise-1', ...more }) as LaneARaised;
const LINK = { state: 'up', refusal: null, carrier: 'direct', member: 'm', clientClass: 'native-mac', rights: [], reason: null } satisfies LaneAState['link'];

beforeEach(() => {
  resetLaneAStore();
  useAttention.setState({ ...useAttention.getInitialState(), bySession: new Map(), requests: new Map(), offline: new Set() });
  useMachines.setState({ machines: new Map([[OTHER_MACHINE, { machine: OTHER_MACHINE, name: 'mini' } as never]]) });
  useSessions.setState({ records: new Map(), listed: new Map([[S, { ...remoteRow(OTHER_MACHINE, 'eng-r', { lane: 'A', availability: 'foreign_held' }), appId: S }]]) });
});

/** The feed's item, its view read through the store as a card reads it. */
async function card(of: LaneARaised, launch: string | null = 'L1', output: LaneAAnswerOutput = { outcome: 'delivered' }) {
  const entry = laneAEntryOf(S, of, T0);
  const item = { ...entry.item, id: addressOf(OTHER_MACHINE, entry.item.id) as AttentionId };
  const asked: LaneAAsked = await askedOf(of, launch);
  const fake = fakeClient({ 'attention.request': { event: entry.request, asked }, 'laneA.answer': output } as never);
  await useAttention.getState().loadRequest(fake.client, item);
  return { item, event: entry.request, asked, fake, controls: () => sessionControls(S, fake.client)!, answer: (given: RequestAnswer, shown = entry.request.id) => answerSession(item, given, fake.client, shown) };
}

describe('a request of a session no window has open', () => {
  it('is answered with what its card showed, with nothing else asked of the machine', async () => {
    const c = await card(raised());
    expect(c.controls().capability('answer')).toEqual({ available: true });
    expect(c.controls().answerCapability(c.item, ALLOW)).toEqual({ available: true });
    expect(await c.answer(ALLOW)).toEqual({ ok: true, value: { outcome: 'delivered' } });
    expect(c.fake.invoked('laneA.answer')).toEqual([{ appSessionId: S, request: 'rq-1', answer: ALLOW, presented: await presentedOf(c.event, c.asked) }]);
    expect(c.fake.invoked('laneA.watch')).toEqual([]);
    expect(c.controls().capability('send'), 'the rest waits for the session to be opened').toMatchObject({ available: false });
  });

  it('offers a lasting allow by the one suggestion it came with, and says what only its terminal can do', async () => {
    const [none, one] = [await card(raised()), await card(raised({ request: 'rq-2', suggestions: [RULE] as never }))];
    const lasting: RequestAnswer = { kind: 'permission', decision: 'allow', scope: 'local_settings' };
    expect(none.controls().answerCapability(none.item, lasting)).toMatchObject({ available: false });
    expect(one.controls().answerCapability(one.item, lasting)).toEqual({ available: true });
    expect(one.controls().answerCapability(one.item, { kind: 'permission', decision: 'deny_and_stop' } as never)).toMatchObject({ available: false });
    const question = await card(raised({ request: 'rq-3', tool: 'AskUserQuestion', async: true, input: { questions: [{ question: 'Which?', header: 'H', options: [], multiSelect: false }] } }));
    expect(question.controls().answerCapability(question.item, { kind: 'question', answers: { 'Which?': 'a' } } as never)).toEqual({ available: true });
    expect(question.controls().answerCapability(question.item, { kind: 'permission', decision: 'deny' } as never)).toEqual({ available: false, reason: 'Dismiss it in the terminal on mini' });
    useMachines.setState({ machines: new Map([[OTHER_MACHINE, { machine: OTHER_MACHINE, name: 'mini', capabilities: ['rl2.terminal-tools'] } as never]]) });
    expect(question.controls().answerCapability(question.item, { kind: 'permission', decision: 'deny' } as never), 'where the machine carries one').toEqual({ available: true });
  });

  it('is the terminal’s alone past its window', async () => {
    const c = await card(raised({ deadline: new Date(Date.now() - 1000).toISOString() }));
    expect(c.controls().answerCapability(c.item, ALLOW)).toEqual({ available: false, reason: RACE.terminal });
    expect(terminalOnlyNow(c.item)).toBe(true);
    const later = await card(raised({ request: 'rq-2', deadline: new Date(Date.now() + 60_000).toISOString() }), 'L1', { outcome: 'not_pending', settled: null, terminalOnly: true, message: 'closed' });
    expect(terminalOnlyNow(later.item)).toBe(false);
    expect(await later.answer(ALLOW)).toEqual({ ok: true, value: { outcome: 'not_pending' } });
    expect(terminalOnlyNow(later.item), 'as its machine then says').toBe(true);
  });

  it('the terminal’s alone is said of the raise it was said of, and of no later one under its id', async () => {
    const LATE: LaneAAnswerOutput = { outcome: 'not_pending', settled: null, terminalOnly: true, message: 'closed' };
    const first = await card(raised(), 'L1', LATE);
    await first.answer(ALLOW);
    const says = (c: typeof first) => [c.controls().answerCapability(c.item, ALLOW).available, terminalOnlyNow(c.item)];
    expect(says(first)).toEqual([false, true]);
    for (const [of, launch] of [[raised({ appearance: 'raise-2' }), 'L1'], [raised(), 'L2']] as const) {
      useAttention.setState({ requests: new Map() }); // listed anew, its view is read again
      expect(says(await card(of, launch))).toEqual([true, false]);
    }
    // the answer comes once the session is open, and asks anew under that id
    applyLaneAState(S, laneAState(S, { launch: 'L1', pending: [raised({ appearance: 'raise-2' })], link: LINK, acts: [] }));
    answered(S, 'rq-1', LATE, { of: first.asked });
    expect(says(first)).toEqual([true, false]);
  });

  it('is not answered as another one, nor offered while its machine can’t be reached', async () => {
    const c = await card(raised());
    expect(await c.answer(ALLOW, 'lane-a:eng-r:rq-1:raise-0' as never)).toMatchObject({ ok: false, error: { issues: { refusal: 'request-changed' } } });
    expect(await c.answer(ALLOW, null as never)).toMatchObject({ ok: false, error: { issues: { refusal: 'not-presented' } } });
    expect(c.fake.invoked('laneA.answer')).toEqual([]);
    useAttention.setState({ offline: new Set([OTHER_MACHINE]) });
    expect(c.controls().answerCapability(c.item, ALLOW)).toEqual({ available: false, reason: 'mini doesn’t answer' });
  });

  it('is not answered by a view that doesn’t say which process asked, nor read again at the press', async () => {
    const c = await card(raised());
    useAttention.setState({ requests: new Map([[c.item.id, { ...c.event }]]) }); // as a watch wrote it
    expect(await c.answer(ALLOW)).toMatchObject({ ok: false, error: { issues: { refusal: 'request-changed' } } });
    expect(c.fake.invoked('attention.request')).toHaveLength(1);
    expect(c.fake.invoked('laneA.answer')).toEqual([]);
  });

  it('still sends against the card when the watch opened before the request came', async () => {
    const c = await card(raised());
    applyLaneAState(S, laneAState(S, { bridge: 'starting', reason: 'reading', ops: [], controls: {}, link: LINK, acts: [] }));
    expect(c.controls().answerCapability(c.item, ALLOW)).toEqual({ available: true });
    applyLaneAState(S, laneAState(S, { launch: 'L1', pending: [], link: LINK, acts: [] }));
    expect(await c.answer(ALLOW)).toEqual({ ok: true, value: { outcome: 'delivered' } });
    expect(c.fake.invoked('laneA.answer')).toEqual([{ appSessionId: S, request: 'rq-1', answer: ALLOW, presented: await presentedOf(c.event, c.asked) }]);
  });

  it('does not settle a leading card with an older appearance under the same id', async () => {
    const c = await card(raised());
    const earlier = { request: 'rq-1', session: 'eng-r', winner: 'terminal', outcome: 'deny', by: 'terminal', appearance: 'earlier', launch: 'L1' };
    const state = laneAState(S, { engineSessionId: 'eng-r', launch: 'L1', pending: [], settled: [earlier], link: LINK, acts: [] });
    const off = connectRemoteLaneA();
    try {
      useAttention.getState().applyRemote({ machine: OTHER_MACHINE, items: [c.item], greyed: false });
      applyLaneAState(S, state);
      expect.soft(useAttention.getState().bySession.get(S)).toContainEqual(c.item);
      expect.soft(raceOf(state, null, 'rq-1', Date.now(), c.asked).settled).toBeNull();
      expect(await c.answer(ALLOW)).toEqual({ ok: true, value: { outcome: 'delivered' } });
    } finally { off(); }
  });

  it('does not tell the card someone answered on a missing request without a settlement', async () => {
    const c = await card(raised(), 'L1', { outcome: 'not_pending', settled: null, message: 'it is no longer pending' });
    expect(await c.answer(ALLOW)).toMatchObject({ ok: false });
  });
});
