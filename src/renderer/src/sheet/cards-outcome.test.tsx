// What the components make of the phone's cut (the question sheet's C6.3, docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md
// §Q1, V14; M1): a pending outcome mapped to its receipt draws the card the original draws, and a door's word made into
// a model's `sent` entry settles the act that sent it, as a lookup's would. The components are not changed for it.
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { cardsOutcome, sentOfPut } from '@shared/sheet/cards';
import type { SheetModel, SheetOutcome, SheetQuestion } from '@shared/sheet/model';
import type { QuestionDraft } from '@shared/sheet/words';
import { EMPTY_MEMORY, reconcile, type SheetMemory } from './memory';
import { OutcomeCard } from './OutcomeCard';

afterEach(cleanup);
const AT = '2026-11-30T10:00:00.000Z';
const outcome = (picks: string[], text: string): SheetOutcome => ({
  key: 'page-0000c633', id: 'q9', revision: 1, by: 'page', at: AT, acceptedAt: AT, recipient: 'main', taken: false, acrossStop: false,
  kind: 'answer', images: ['uploads/sketch.png'], textFile: `texts/${'f'.repeat(64)}.txt`, picks, text, places: picks.map(() => 2),
  question: { askedAt: AT, asker: 'main', header: 'Fixture', multiSelect: false, options: ['Replace it', 'Keep both'], question: 'May I replace it?' },
});
const drawn = (of: SheetOutcome): string => {
  const { container } = render(<OutcomeCard outcome={of} />);
  const html = container.innerHTML;
  cleanup();
  return html;
};

describe('a pending outcome mapped for the phone', () => {
  it('draws the card the original draws: a long text’s receipt, picks’ labels, a dismissal', () => {
    for (const original of [outcome([], `${'A long answer from another surface. '.repeat(600)}`), outcome(['Keep both'], 'and flag them'), outcome([], 'short')]) {
      expect(drawn(cardsOutcome(original))).toBe(drawn(original));
    }
    const dismissal: SheetOutcome = { ...outcome([], ''), kind: 'dismiss' } as SheetOutcome;
    expect(drawn(cardsOutcome(dismissal))).toBe(drawn(dismissal));
  });
});

// The owner's look (2026-12-01): a cut receipt ends with an ellipsis, in the app and on the phone alike, drawn only where
// the answer really ran past it
describe('a cut receipt', () => {
  const answerText = (of: SheetOutcome): string | null => {
    const { container } = render(<OutcomeCard outcome={of} />);
    const text = container.querySelector('.transcript-question-answer')?.textContent ?? null;
    cleanup();
    return text;
  };

  it('ends with an ellipsis where the answer ran past it, from the whole text or from the phone’s word', () => {
    const long = outcome([], 'x'.repeat(200));
    expect(answerText(long)).toBe(`${'x'.repeat(80)}…`);
    expect(answerText(cardsOutcome(long))).toBe(`${'x'.repeat(80)}…`);
  });

  it('draws no mark for a text of 80 code points, for picks, or for a receipt that carries no word of a cut', () => {
    expect(answerText(outcome([], 'x'.repeat(80)))).toBe('x'.repeat(80));
    expect(answerText(outcome(['Keep both'], 'y'.repeat(200)))).toBe('Keep both');
    expect(answerText({ ...cardsOutcome(outcome([], 'x'.repeat(200))), receiptCut: undefined } as SheetOutcome)).toBe('x'.repeat(80)); // an older endpoint's
  });
});

describe('a door’s word as the model’s sent', () => {
  it('settles the act that sent its key, as the components settle one from a lookup', () => {
    const draft: QuestionDraft = { revision: 1, picks: ['Yes'], text: '', images: [] };
    const memory: SheetMemory = { ...EMPTY_MEMORY, drafts: new Map([['q1', draft]]), acts: [{ key: 'desk-0000c634', kind: 'answer', id: 'q1', draft, sentAt: 0, state: 'sending', note: null }] };
    const sent = sentOfPut({ key: 'desk-0000c634', state: 'applied', verdict: 'applied', kind: 'answer', at: AT, id: 'q1' })!;
    const q1: SheetQuestion = { id: 'q1', revision: 1, asker: 'main', question: 'Ship it?', options: [{ label: 'Yes' }], multiSelect: false, askedAt: AT, callId: 'toolu_01Ship', references: [], handle: 'q1' };
    const model: SheetModel = { v: 1, session: '5eed0000-0000-4000-8000-0000000c6303', seq: 2, open: [q1], hidden: [], sent: [sent], pending: [], closed: {} };
    expect(reconcile(memory, { ...model, sent: [] }).drafts.get('q1'), 'listed, with no word of its act: the draft stays').toBe(draft);
    const after = reconcile(memory, model);
    expect(after.acts).toEqual([{ ...memory.acts[0], state: 'accepted' }]);
    expect(after.drafts.has('q1'), 'the draft it sent is retired').toBe(false);
    const taken = reconcile(memory, { ...model, sent: [sentOfPut({ key: 'desk-0000c634', state: 'retracted', verdict: 'retracted', kind: 'answer', at: AT, id: 'q1' })!] });
    expect(taken.acts).toEqual([]); // retired
  });
});
