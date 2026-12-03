// What the components draw of a remote view (the question sheet's C6.1, docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md
// §P1, §P9; M1, Y2): a body too large to send, a question and an outcome too large to show, each with the one sentence
// and nothing to act on; a Send that leaves such a question out; and a surface that holds pages only as a whole cut, so a
// draft on a question of a page not yet read, or of a question that became too large, is kept.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { SheetModel, SheetOutcome, SheetQuestion } from '@shared/sheet/model';
import { cutPages, modelOfView, SheetViewPageSchema, takePage, viewItems, type HeldPages, type SheetViewPage, type SheetViewWhole } from '@shared/sheet/view';
import { sendOf, type QuestionDraft } from '@shared/sheet/words';
import { EMPTY_MEMORY, editDraft, reconcile, type SheetMemory } from './memory';
import { OutcomeCard } from './OutcomeCard';
import { QuestionCard } from './QuestionCard';
import { ReferenceView } from './ReferenceView';
import { SessionSheet } from './SessionSheet';
import { fixtureHost } from './test-support/fixture-host';
import { CLASH, NOTICES, SEASON, sheetOf } from './test-support/questions';
import { TEXT_REFERENCE } from './test-support/references';

afterEach(cleanup);
const SESSION = '5eed0000-0000-4000-8000-0000000000aa';
const SENTENCE = 'Too large to show on this device.';
const PAGE = 512 * 1024;
const draft = (revision: number, text: string): QuestionDraft => ({ revision, picks: [], text, images: [] });
const noop = () => {};

const OUTCOME: SheetOutcome = {
  key: 'page-0000c601', id: 'q9', revision: 1, by: 'page', at: '2026-11-23T10:00:00.000Z', acceptedAt: '2026-11-23T10:00:00.000Z', recipient: 'main', taken: false, acrossStop: false,
  kind: 'answer', images: [], picks: ['Keep both'], text: 'and flag them', places: [2],
  question: { askedAt: '2026-11-23T09:30:00.000Z', asker: 'main', header: 'Fixture', multiSelect: false, options: ['Replace it', 'Keep both'], question: 'May I replace it?' },
};

describe('a body too large to send (Y2)', () => {
  it('is drawn where a gone body is, with the sentence, the path and the range kept', async () => {
    const host = fixtureHost({ body: () => Promise.resolve({ kind: 'too-large' }) });
    render(<ReferenceView session={SESSION} reference={TEXT_REFERENCE} host={host} />);
    const line = screen.getByRole('button', { name: /src\/auth\.ts/ });
    fireEvent.click(line);
    await waitFor(() => expect(screen.getByText(SENTENCE)).toBeTruthy());
    expect(line.textContent).toContain(TEXT_REFERENCE.path);
    expect(line.textContent).toContain(':40–42');
    expect(document.querySelector('[data-reference-body="too-large"]')).not.toBeNull();
  });
});

describe('a question too large to show (N16)', () => {
  it.each(['full', 'compact'] as const)('is its header and the sentence, with no option, field, attachment, Dismiss or queued answer (%s)', (density) => {
    const queued = { ...CLASH, queued: { key: 'maws-00000001', kind: 'answer' as const, picks: ['Keep the earlier sailing'], text: '', images: [], revision: 1, by: 'maws' as const } };
    const { container } = render(
      <QuestionCard session={SESSION} question={queued} draft={draft(1, 'kept')} mark="none" busy={false} host={fixtureHost({ saveImage: true })} density={density} tooLarge onDraft={noop} onDismiss={noop} onRetract={noop} onAttach={noop} />,
    );
    const root = container.firstElementChild as HTMLElement;
    expect(root.getAttribute('data-sheet-question')).toBe('q4');
    expect(within(root).getByText(SENTENCE)).toBeTruthy();
    expect(within(root).getByText('Clash rule')).toBeTruthy();
    for (const role of ['radio', 'checkbox', 'textbox', 'button']) expect(within(root).queryAllByRole(role), role).toEqual([]);
    expect(within(root).queryByText('Keep the earlier sailing')).toBeNull();
    expect(within(root).queryByText(/Queued/)).toBeNull();
  });

  it('draws as before without the flag', () => {
    render(<QuestionCard session={SESSION} question={CLASH} draft={undefined} mark="none" busy={false} host={fixtureHost()} onDraft={noop} onDismiss={noop} onRetract={noop} onAttach={noop} />);
    expect(screen.queryByText(SENTENCE)).toBeNull();
    expect(screen.getAllByRole('radio')).toHaveLength(3);
  });
});

describe('an outcome too large to show (N16)', () => {
  it('is its header and the sentence, with no answer and no control', () => {
    const { container } = render(<OutcomeCard outcome={OUTCOME} tooLarge />);
    const root = container.firstElementChild as HTMLElement;
    expect(root.getAttribute('data-sheet-outcome')).toBe('q9');
    expect(within(root).getByText('Fixture')).toBeTruthy();
    expect(within(root).getByText(SENTENCE)).toBeTruthy();
    expect(within(root).queryByText(/Keep both/)).toBeNull();
    expect(within(root).queryAllByRole('button')).toEqual([]);
    cleanup();
    render(<OutcomeCard outcome={OUTCOME} />);
    expect(screen.getByText(/Keep both/)).toBeTruthy();
    expect(screen.queryByText(SENTENCE)).toBeNull();
  });
});

// A surface over a remote view, as C6.2's and C6.3's will be: it takes pages into a holding, and hands the components a
// model only once a whole cut is held, else keeps the model it shows.
function surface(initial: SheetModel, memory: SheetMemory) {
  let shown = initial;
  let held: HeldPages = null;
  let tooLarge = { questions: new Set<string>() as ReadonlySet<string>, outcomes: new Set<string>() as ReadonlySet<string> };
  let kept = reconcile(memory, initial);
  return {
    take(page: SheetViewPage) {
      const taken = takePage(held, page);
      held = taken.held;
      if (taken.whole !== null) {
        const made = modelOfView(taken.whole)!;
        shown = made.model;
        tooLarge = made.tooLarge;
      }
      kept = reconcile(kept, shown);
    },
    get model() {
      return shown;
    },
    get memory() {
      return kept;
    },
    get tooLarge() {
      return tooLarge;
    },
  };
}
const pagesOf = (model: SheetModel, bound = PAGE): SheetViewPage[] => {
  const pages = cutPages(viewItems(model), bound);
  const cut = `${model.seq}`.padStart(32, '0');
  return pages.map((items, page) => ({ v: 1, session: model.session, exists: true, seq: model.seq, cut, page, pages: pages.length, items, door: { known: false } }));
};

describe('a surface handed one page of two (A11)', () => {
  it('keeps a draft on a question of the page it has not read, because no model was made of a part', () => {
    // two questions of some 6 KiB each, cut at a bound that takes one a page
    const [clash, season] = [{ ...CLASH, question: `${CLASH.question} ${'a'.repeat(6000)}` }, { ...SEASON, question: `${SEASON.question} ${'b'.repeat(6000)}` }];
    const model = sheetOf([clash, season], { seq: 3 });
    const bound = Math.max(...viewItems(model).map((item) => new TextEncoder().encode(JSON.stringify(item)).length)) + 4096 + 2;
    const [first, second] = pagesOf(model, bound);
    expect(second).toBeDefined();
    const s = surface(model, editDraft(reconcile(EMPTY_MEMORY, model), season, draft(1, 'Ends on the 28th.')));
    s.take(first!);
    expect(s.memory.drafts.get('q6')?.text).toBe('Ends on the 28th.');
    // a model of page 0 alone would have dropped it
    const part: SheetViewWhole = { session: model.session, exists: true, seq: 3, cut: first!.cut, items: first!.items, door: { known: false } };
    expect(reconcile(s.memory, modelOfView(part)!.model).drafts.has('q6')).toBe(false);
    s.take(second!);
    expect(s.model.open.map((q) => q.id)).toEqual(['q4', 'q6']);
    expect(s.memory.drafts.get('q6')?.text).toBe('Ends on the 28th.');
  });
});

describe('a question that becomes too large at the same revision (N16)', () => {
  // A question just under the bound, which a queued answer of 20,000 characters from another surface takes past it
  const near = (): SheetQuestion => ({ ...SEASON, references: [], question: 'w'.repeat(PAGE - 4096 - 12_000) });
  const queuedOn = (question: SheetQuestion): SheetQuestion => ({ ...question, queued: { key: 'page-0000c602', kind: 'answer', picks: [], text: 't'.repeat(20_000), images: [], revision: 1, by: 'page' } });
  const queuedLine = { key: 'page-0000c602', kind: 'answer' as const, state: 'queued' as const, id: 'q6' };

  it('keeps its draft, leaves it out of Send and its count, and draws and counts it again once it is drawable', async () => {
    const drawable = sheetOf([CLASH, near()], { seq: 5 });
    const stubbed = sheetOf([CLASH, queuedOn(near())], { seq: 5, sent: [queuedLine] });
    const s = surface(drawable, EMPTY_MEMORY);
    for (const page of pagesOf(drawable)) s.take(page);
    expect([...s.tooLarge.questions]).toEqual([]);
    let memory = editDraft(s.memory, near(), draft(1, 'Ends on the 28th.'));
    memory = editDraft(memory, CLASH, { ...draft(1, ''), picks: ['Keep the earlier sailing'] });

    const later = surface(drawable, memory);
    for (const page of pagesOf({ ...stubbed, seq: 6 })) later.take(page);
    expect([...later.tooLarge.questions]).toEqual(['q6']);
    expect(later.model.open.find((q) => q.id === 'q6')?.revision).toBe(1);
    expect(later.memory.drafts.get('q6')?.text).toBe('Ends on the 28th.');
    let n = 0;
    const sent = sendOf(later.model.open, later.memory.drafts, 'maws', () => `maws-c6-${String((n += 1)).padStart(4, '0')}`, later.tooLarge.questions);
    expect(sent).toMatchObject({ lines: [{ kind: 'answer', id: 'q4', picks: ['Keep the earlier sailing'] }], ids: ['q4'], left: 0 });
    expect(sent.lines).toHaveLength(1);

    // drawn: the stub's card has no field, and Send counts the other card alone
    const host = fixtureHost();
    function Sheet({ model, tooLarge, initial }: { model: SheetModel; tooLarge: typeof later.tooLarge; initial: SheetMemory }) {
      const [kept, setKept] = useState(initial);
      return <SessionSheet model={model} memory={kept} onMemory={setKept} host={host} tooLarge={tooLarge} />;
    }
    const view = render(<Sheet model={later.model} tooLarge={later.tooLarge} initial={later.memory} />);
    const card = () => document.querySelector<HTMLElement>('[data-sheet-question="q6"]')!;
    expect(within(card()).getByText(SENTENCE)).toBeTruthy();
    expect(within(card()).queryByRole('textbox')).toBeNull();
    expect(screen.getByRole('button', { name: /^Send/ }).textContent).toBe('Send 1 answer');

    // the queued answer taken back elsewhere: the question is drawable again at the same revision, its draft drawn and counted
    const again = surface(later.model, later.memory);
    for (const page of pagesOf({ ...drawable, seq: 7 })) again.take(page);
    expect([...again.tooLarge.questions]).toEqual([]);
    view.unmount();
    render(<Sheet model={again.model} tooLarge={again.tooLarge} initial={again.memory} />);
    expect((within(card()).getByRole('textbox') as HTMLTextAreaElement).value).toBe('Ends on the 28th.');
    expect(screen.getByRole('button', { name: /^Send/ }).textContent).toBe('Send 2 answers');
  });

  it('draws an outcome stub in the sheet as its header and the sentence', () => {
    const wide: SheetOutcome = { ...OUTCOME, question: { ...OUTCOME.question, options: Array.from({ length: 4000 }, (_, n) => `${n}`.padEnd(200, 'o')) } };
    const s = surface(sheetOf([NOTICES]), EMPTY_MEMORY);
    for (const page of pagesOf(sheetOf([NOTICES], { pending: [wide], seq: 2 }))) s.take(page);
    expect([...s.tooLarge.outcomes]).toEqual(['page-0000c601']);
    render(<SessionSheet model={s.model} memory={s.memory} onMemory={noop} host={fixtureHost()} tooLarge={s.tooLarge} />);
    const outcome = document.querySelector<HTMLElement>('[data-sheet-outcome="q9"]')!;
    expect(within(outcome).getByText(SENTENCE)).toBeTruthy();
    expect(within(outcome).getByText('Fixture')).toBeTruthy();
  });
});

// The question sheet's C8 (docs/doperpowers/plans/2026-12-02-question-sheet-c8-moved-conversation.md, M4's fix round,
// H17): an outcome the fallback marked not delivered, too large for a page, keeps that disposition in its stub, without the
// session the conversation moved on to, and its card says it under the sentence that says it is too large.
describe('an outcome too large to show that the fallback marked not delivered (the question sheet’s C8, H17)', () => {
  const SUCCESSOR = '5eed0000-0000-4000-8000-0000000000bb';
  const BOUND = 16 * 1024;
  const stubbedOf = (outcome: SheetOutcome) => {
    const pages = cutPages([{ part: 'pending', outcome }], BOUND);
    const stub = pages[0]![0]!;
    const page: SheetViewPage = { v: 1, session: SESSION, exists: true, seq: 1, cut: '0'.repeat(32), page: 0, pages: 1, items: pages[0]!, door: { known: false } };
    return { stub, page, made: modelOfView({ session: SESSION, exists: true, seq: 1, cut: page.cut, items: page.items, door: page.door })! };
  };

  it.each([
    [{}, 'not-delivered', 'Not delivered: the conversation moved on before this answer reached it.'],
    [{ sent: true as const }, 'not-delivered-sent', 'Not delivered to the conversation. The subagent that asked may have received it before the session moved.'],
  ])('keeps it in the stub, names no successor, and draws it (%o)', (extra, mark, words) => {
    const large: SheetOutcome = { ...OUTCOME, text: 'x'.repeat(BOUND), notDelivered: { at: '2026-11-23T10:05:00.000Z', successor: SUCCESSOR, ...extra } };
    const { stub, page, made } = stubbedOf(large);
    expect(stub).toMatchObject({ part: 'stub', of: 'pending', key: OUTCOME.key, notDelivered: { at: '2026-11-23T10:05:00.000Z', ...extra } });
    expect(JSON.stringify(stub)).not.toContain(SUCCESSOR);
    expect(SheetViewPageSchema.safeParse(page).success).toBe(true);
    expect(made.tooLarge.outcomes.has(OUTCOME.key)).toBe(true);
    const { container } = render(<OutcomeCard outcome={made.model.pending[0]!} tooLarge />);
    const root = container.firstElementChild as HTMLElement;
    expect(root.getAttribute('data-sheet-moved')).toBe(mark);
    expect(within(root).getByText(SENTENCE)).toBeTruthy();
    expect(within(root).getByText(words)).toBeTruthy();
    expect(within(root).queryByText(/Accepted/)).toBeNull();
  });

  it('keeps an outcome held at a keeper change held in its stub', () => {
    const { stub, made } = stubbedOf({ ...OUTCOME, text: 'x'.repeat(BOUND), seam: 2 });
    expect(stub).toMatchObject({ part: 'stub', of: 'pending', seam: 2 });
    const { container } = render(<OutcomeCard outcome={made.model.pending[0]!} tooLarge />);
    expect((container.firstElementChild as HTMLElement).getAttribute('data-sheet-moved')).toBe('held');
  });
});
