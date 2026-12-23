// Z3, the answer (docs/doperpowers/plans/2026-12-03-hosted-store-h0-contracts.md, acceptance 5): the parts a
// machine sends of what became of a press, and the two calls that hand presses and take answers.
import { describe, expect, it } from 'vitest';
import { STORE_ANSWER_MAX_BYTES, STORE_RECORDS_MAX } from '../src/store.ts';
import { isHandedPress, isPressAnswer, isStoreAnswersCall, isStorePressesAnswer, isStorePressesCall, type PressAnswer } from '../src/store-answer.ts';
import { SIGNER_NOW, StoreSigner } from '../test-support/store-signer.ts';
import { expectExact, expectRefused } from './support/store-shapes.ts';

const key = '00000000-0000-4000-8000-000000000001';
const head = { v: 1, key, at: SIGNER_NOW } as const;
const refusal: PressAnswer = { ...head, part: 'refusal', refusal: 'not-proven', detail: 'bad-signature' };
const receipt: PressAnswer = { ...head, part: 'receipt', receipt: { v: 1, key, act: 'done', verdict: 'applied', task: 't-0001', revision: 4, state: 'done' } };
const verdict: PressAnswer = { ...head, part: 'verdict', line: 'line-key-0001', verdict: { key: 'line-key-0001', state: 'applied', kind: 'answer', at: SIGNER_NOW } };

describe('an answer', () => {
  it('refuses a value out of its rule', () => {
    expectRefused(isPressAnswer, refusal, {
      'a refusal with no name': { refusal: 'busy' },
      'a detail longer than 64 characters': { detail: 'x'.repeat(65) },
      'a refusal that carries a receipt': { receipt: {} },
      'another part': { part: 'end' },
    });
    expectRefused(isPressAnswer, receipt, {
      'a receipt that is no object': { receipt: 'applied' },
      'a receipt that is not JSON': { receipt: { text: '\ud800' } },
      'a receipt larger than an answer holds': { receipt: { text: 'x'.repeat(STORE_ANSWER_MAX_BYTES) } },
      'a receipt that names a line': { line: 'line-key-0001' },
    });
    expectRefused(isPressAnswer, verdict, { 'a line that is no key': { line: 'q1' }, 'a verdict that is a list': { verdict: [] } });
  });
});

describe('the two calls of a press’s road', () => {
  it('hand presses and take answers in exact shapes', async () => {
    const signer = await StoreSigner.make();
    const stored = { press: await signer.native(), recorded: SIGNER_NOW };
    expectExact(isStorePressesCall, { v: 1, after: null });
    expectExact(isStorePressesCall, { v: 1, after: { recorded: SIGNER_NOW, key } });
    expect(isStorePressesCall({ v: 1, after: key })).toBe(false);
    expect(isStorePressesCall({ v: 1, after: { recorded: SIGNER_NOW, key: 'short' } })).toBe(false);
    expectExact(isStorePressesAnswer, { v: 1, presses: [stored], more: false });
    expect(isStorePressesAnswer({ v: 1, presses: [], more: false })).toBe(true);
    expect(isStorePressesAnswer({ v: 1, presses: [stored, stored], more: true })).toBe(false);
    expect(isStorePressesAnswer({ v: 1, presses: [{ press: stored.press }], more: false })).toBe(false);
    expect(isStorePressesAnswer({ v: 1, presses: [], more: true }), 'more promised, and nothing to go on from').toBe(false);
    // a press out of shape is the machine's to refuse by itself: the page holds its key and no more
    const odd = { press: { key, v: 2, shape: 'of a later version' }, recorded: SIGNER_NOW };
    expectExact(isHandedPress, odd);
    expect(isStorePressesAnswer({ v: 1, presses: [stored, { ...odd, press: { ...odd.press, key: 'another-key-0002' } }], more: false })).toBe(true);
    expect(isHandedPress({ press: { v: 1 }, recorded: SIGNER_NOW })).toBe(false);
    expectExact(isStoreAnswersCall, { v: 1, answers: [refusal, verdict] });
    expectRefused(isStoreAnswersCall, { v: 1, answers: [receipt] }, { 'one part sent twice': { answers: [receipt, { ...receipt, receipt: { other: true } }] }, 'no answer': { answers: [] }, 'more answers than a call holds': { answers: Array.from({ length: STORE_RECORDS_MAX + 1 }, (_, i) => ({ ...receipt, key: `press-key-${i}` })) } });
  });
});
