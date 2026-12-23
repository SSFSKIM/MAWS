import { describe, expect, it } from 'vitest';
import { RequestAnswerSchema } from '@shared/engine/answers';
import { loadJournal } from '../../../../test/support/fixtures';
import { questionAnswers, toAnswer, type VariantState } from './answers';
import { fixtureRequest } from './test-requests';

const question = fixtureRequest('pass1', 'question-roundtrip', 137);
if (question.kind !== 'question.requested') throw new Error('seq 137 is the AskUserQuestion request');
const [color, fruits] = question.questions;

describe('toAnswer, valid by RequestAnswerSchema', () => {
  const states: [VariantState, unknown][] = [
    [{ kind: 'permission', decision: 'deny', message: '' }, { kind: 'permission', decision: 'deny' }],
    [{ kind: 'permission', decision: 'deny_and_stop', message: 'stop here' }, { kind: 'permission', decision: 'deny_and_stop', message: 'stop here' }],
    [{ kind: 'plan', outcome: 'implement', mode: 'acceptEdits' }, { kind: 'plan', outcome: 'implement', feedback: null, mode: 'acceptEdits' }], // U1a §F
    [{ kind: 'plan', outcome: 'keep_planning', feedback: '  ' }, { kind: 'plan', outcome: 'keep_planning', feedback: null }],
    [{ kind: 'elicitation', action: 'accept', content: null }, { kind: 'elicitation', action: 'accept' }], // a url-mode accept carries no content
  ];

  it.each(states.map(([state, answer]) => ({ name: JSON.stringify(state), state, answer })))('$name', ({ state, answer }) => {
    const out = toAnswer(state);
    expect(out).toEqual(answer);
    expect(RequestAnswerSchema.safeParse(out).success).toBe(true);
  });

  it("a question's Other text is the answer verbatim, beside the chosen options of a multi-select", () => {
    const state: VariantState = { kind: 'question', questions: question.questions, selected: { [fruits.question]: ['Apple'] }, other: { [color.question]: 'Teal, mostly', [fruits.question]: 'Fig' } };
    expect(toAnswer(state)).toEqual({ kind: 'question', answers: { [color.question]: 'Teal, mostly', [fruits.question]: 'Apple, Fig' } });
  });

  // W4: the stepper's Skip leaves a question out, the shape the live probes recorded the engine accepting
  // (pass3/w4-question-partial seq 163 → tool result seq 167; pass3/w4-question-none seq 156 → "The user did not answer
  // the questions." seq 159; both without error).
  it('a question with no answer (a blank Other is none) is left out of the reply, and none at all is an empty map, as the W4 probes sent', () => {
    const sent = (name: string, seq: number) =>
      (loadJournal('pass3', name).find((r) => r.seq === seq)!.frame as { response: { response: { updatedInput: { answers: Record<string, string> } } } }).response.response.updatedInput.answers;
    const state: VariantState = { kind: 'question', questions: question.questions, selected: { [color.question]: ['Red'] }, other: { [fruits.question]: '   ' } };
    expect(questionAnswers(state)).toEqual({ [color.question]: 'Red' });
    expect(toAnswer(state)).toEqual({ kind: 'question', answers: sent('w4-question-partial', 163) });
    expect(toAnswer({ kind: 'question', questions: question.questions, selected: {}, other: {} })).toEqual({ kind: 'question', answers: sent('w4-question-none', 156) });
  });
});
