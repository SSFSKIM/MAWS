// Z3, the answer (docs/doperpowers/plans/2026-12-03-hosted-store-h0-contracts.md, acceptance 5): the three parts a
// machine sends of what became of a press, the confirmation after which it may forget one, and the fate a page reads.
import { describe, expect, it } from 'vitest';
import { STORE_ANSWER_MAX_BYTES, STORE_RECORDS_MAX } from '../src/store.ts';
import {
  answerRef,
  isHandedPress,
  isPressAnswer,
  isPressAnswerRef,
  isPressFate,
  isStoreAnswersAnswer,
  isStoreAnswersCall,
  isStorePressesAnswer,
  isStorePressesCall,
  PRESS_ENDS,
  PRESS_REFUSALS,
  type PressAnswer,
} from '../src/store-answer.ts';
import { SIGNER_NOW, StoreSigner } from '../test-support/store-signer.ts';
import { expectExact, expectRefused } from './support/store-shapes.ts';

const key = '00000000-0000-4000-8000-000000000001';
const head = { v: 1, key, at: SIGNER_NOW } as const;
const refusal: PressAnswer = { ...head, part: 'refusal', refusal: 'not-proven', detail: 'bad-signature' };
const receipt: PressAnswer = { ...head, part: 'receipt', receipt: { v: 1, key, act: 'done', verdict: 'applied', task: 't-0001', revision: 4, state: 'done' } };
const verdict: PressAnswer = { ...head, part: 'verdict', line: 'line-key-0001', verdict: { key: 'line-key-0001', state: 'applied', kind: 'answer', at: SIGNER_NOW } };

describe('an answer', () => {
  it('is one of three parts, each held to its exact keys', () => {
    expectExact(isPressAnswer, refusal, ['detail']);
    expectExact(isPressAnswer, receipt);
    expectExact(isPressAnswer, verdict);
  });

  it('names every refusal before the door, and the hub’s three ends', () => {
    // `too-new` is not among them: a clock catches up, so a machine leaves such a press handed
    expect(PRESS_REFUSALS).toEqual(['malformed', 'not-here', 'not-proven', 'not-theirs', 'read-only', 'switched-off', 'old-door', 'file-missing', 'too-old']);
    expect(isPressAnswer({ ...head, part: 'refusal', refusal: 'too-new' })).toBe(false);
    expect(PRESS_ENDS).toEqual(['cancelled', 'expired', 'machine-gone']);
    for (const name of PRESS_REFUSALS) expect(isPressAnswer({ ...head, part: 'refusal', refusal: name }), name).toBe(true);
  });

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

  it('confirm an answer by its press, its part and, for a verdict, its line', () => {
    expectExact(isPressAnswerRef, { key, part: 'verdict', line: 'line-key-0001' });
    expectExact(isPressAnswerRef, { key, part: 'receipt' });
    expect(isPressAnswerRef({ key, part: 'receipt', line: 'line-key-0001' })).toBe(false);
    expect(isPressAnswerRef({ key, part: 'verdict' })).toBe(false);
    expectExact(isStoreAnswersAnswer, { v: 1, confirmed: [{ key, part: 'refusal' }], gone: [{ key, part: 'verdict', line: 'line-key-0001' }] });
    expect(isStoreAnswersAnswer({ v: 1, confirmed: [{ key, part: 'receipt' }], gone: [{ key, part: 'receipt' }] }), 'one part both confirmed and gone').toBe(false);
    expect(isStoreAnswersAnswer({ v: 1, confirmed: [{ key, part: 'receipt' }, { key, part: 'receipt' }], gone: [] })).toBe(false);
    expect([refusal, receipt, verdict].map(answerRef)).toEqual([{ key, part: 'refusal' }, { key, part: 'receipt' }, { key, part: 'verdict', line: 'line-key-0001' }]);
  });
});

describe('a press’s fate', () => {
  it('is waiting, handed, or answered in one of three ways', () => {
    expectExact(isPressFate, { key, state: 'waiting' });
    expectExact(isPressFate, { key, state: 'handed' });
    expectExact(isPressFate, { key, state: 'answered', at: SIGNER_NOW, end: 'expired' });
    expectExact(isPressFate, { key, state: 'answered', at: SIGNER_NOW, refusal: 'file-missing', detail: 'c'.repeat(64) }, ['detail']);
    expectExact(isPressFate, { key, state: 'answered', at: SIGNER_NOW, receipt: { ok: true }, verdicts: { 'line-key-0001': { state: 'stale' } } });
  });

  it('refuses a fate that says two things', () => {
    const answered = { key, state: 'answered', at: SIGNER_NOW };
    expect(isPressFate({ ...answered, end: 'cancelled', receipt: { ok: true }, verdicts: {} })).toBe(false);
    expect(isPressFate({ ...answered, refusal: 'too-old', end: 'expired' })).toBe(false);
    expect(isPressFate({ key, state: 'waiting', at: SIGNER_NOW })).toBe(false);
    expect(isPressFate({ ...answered })).toBe(false);
    expect(isPressFate({ ...answered, end: 'refused' })).toBe(false);
    expect(isPressFate({ ...answered, receipt: { ok: true }, verdicts: { q1: {} } })).toBe(false);
  });
});
