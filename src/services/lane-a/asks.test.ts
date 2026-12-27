// The questions asked with the tool before the sheet, as the local page lists and answers them
// (docs/doperpowers/specs/2026-12-25-other-questions-design.md).
import { describe, expect, it } from 'vitest';
import type { RequestAnswer } from '@shared/engine/answers';
import type { AppSessionId } from '@shared/graph/ids';
import type { LaneAAnswerOutput, LaneARaised } from '@shared/ipc/schema/lane-a';
import { laneAEntryOf, laneARequestId } from '@shared/lane-a/attention-entry';
import { createAsks } from './asks';

const APP = 'app-1' as AppSessionId;
const ENGINE = 'e5b1c0de-0000-4000-8000-000000000001';
const question = (text: string, multiSelect = false) => ({ question: text, header: text, options: [{ label: 'Red' }, { label: 'Blue' }], multiSelect });
const raised = (request: string, questions: unknown[], more: Partial<LaneARaised> = {}): LaneARaised => ({ request, session: ENGINE, tool: 'mcp__sminos__AskUserQuestion', input: { questions }, async: true, ...more });

const R1 = raised('r1', [question('Ship it?')], { async: undefined, tool: 'AskUserQuestion' });
const R2 = raised('r2', [question('Colour?'), question('Shades?', true), question('Name?')]);
const at = (raise: LaneARaised, minute: number) => laneAEntryOf(APP, raise, `2026-12-25T10:0${minute}:00.000Z`);

async function started(said: LaneAAnswerOutput = { outcome: 'delivered' }) {
  const given: { request: string; answer: RequestAnswer }[] = [];
  const asks = createAsks({ ready: Promise.resolve(), title: () => 'Timetable', answer: async (_app, request, answer) => (given.push({ request, answer }), said) });
  asks.set(APP, [
    at(R2, 2),
    at(R1, 1),
    at({ request: 'r0', session: ENGINE, tool: 'Bash', input: { command: 'ls' } }, 0),
  ]);
  await asks.ready;
  return { asks, given };
}
const idOf = laneARequestId;

describe('the questions asked with the tool before the sheet', () => {
  it('lists questions alone, oldest first, and says which one its session waits on', async () => {
    const { asks } = await started();
    expect(asks.list()!.map(({ id, session, title, waits, questions }) => [id, session, title, waits, questions.length])).toEqual([
      [idOf(R1), ENGINE, 'Timetable', true, 1],
      [idOf(R2), ENGINE, 'Timetable', false, 3],
    ]);
    asks.set(APP, []);
    expect(asks.list()).toEqual([]);
  });

  it('answers the questions that were answered, by their own words, and leaves the rest out', async () => {
    const { asks, given } = await started();
    expect(await asks.answer({ id: idOf(R2), answers: ['Red', null, 'Fern'] })).toEqual({ ok: true });
    expect(given).toEqual([{ request: 'r2', answer: { kind: 'question', answers: { 'Colour?': 'Red', 'Name?': 'Fern' } } }]);
  });

  it('dismisses one its session goes on without, never one it waits on', async () => {
    const { asks, given } = await started();
    expect(await asks.answer({ id: idOf(R2), dismiss: true })).toEqual({ ok: true });
    expect(given).toEqual([{ request: 'r2', answer: { kind: 'permission', decision: 'deny' } }]);
    expect(await asks.answer({ id: idOf(R1), dismiss: true })).toMatchObject({ ok: false, why: 'refused' });
    expect(given).toHaveLength(1);
  });

  // RW6: the page still shows the first; the answer picked for it would go to a question the person has not read
  it('gives an answer to no question asked again under its id with other words', async () => {
    const { asks, given } = await started();
    asks.set(APP, [at({ ...R1, input: { questions: [question('Delete it?')] } }, 1)]);
    expect(await asks.answer({ id: idOf(R1), answers: ['Red'] })).toEqual({ ok: false, why: 'gone' });
    expect(given).toEqual([]);
  });

  it('calls no question gone, and lists none, before the bridges have spoken', async () => {
    const asks = createAsks({ ready: new Promise(() => {}), title: () => null, answer: async () => ({ outcome: 'delivered' }) });
    expect(asks.list()).toBeNull();
    expect(await asks.answer({ id: idOf(R1), answers: ['Red'] })).toMatchObject({ ok: false, why: 'refused' });
  });

  it('says what became of an answer that did not land', async () => {
    const answer = { id: idOf(R1), answers: ['Red'] };
    expect(await (await started()).asks.answer({ ...answer, id: 'lane-a:gone' })).toEqual({ ok: false, why: 'gone' });
    expect(await (await started({ outcome: 'not_pending', settled: null, message: 'already answered' })).asks.answer(answer)).toEqual({ ok: false, why: 'gone' });
    expect(await (await started({ outcome: 'not_pending', settled: null, terminalOnly: true, message: 'answer it there' })).asks.answer(answer)).toEqual({ ok: false, why: 'refused', message: 'answer it there' });
    expect(await (await started({ outcome: 'unknown', why: 'timeout' })).asks.answer(answer)).toEqual({ ok: false, why: 'unsure' });
  });
});
