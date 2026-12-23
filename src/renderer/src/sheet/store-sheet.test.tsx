// A sheet given a store's host (the hosted store's H7, M2, "The look" KS3, KS6, KS10 to KS12; S14: docs/doperpowers/
// plans/2026-12-06-hosted-store-h7-components.md): each state drawn from props alone, through M1's fixture host. The
// sending, the folding and the acts' wiring are M4's, in store-host.test.tsx.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { SheetLine, SheetModel } from '@shared/sheet/model';
import type { SheetShown } from '@shared/sheet/store-host';
import type { PartCopy, PressStanding, StoreMachine, StorePress } from '@shared/store-host/host';
import { SHEET_WORDS } from './copy';
import { EMPTY_MEMORY, type SheetMemory } from './memory';
import { SessionSheet, type StoreSessionSheetProps } from './SessionSheet';
import { pinModel } from './test-support/pin';
import { CLASH, NOTICES, sheetOf } from './test-support/questions';
import { storeSheetHost } from './test-support/store-host';

afterEach(cleanup);
const W = SHEET_WORDS.store;
const STUDIO: StoreMachine = { ref: 'studio-0000000000a1', name: 'studio' };
const at = '2026-12-06T10:00:00.000Z';
const MODEL = pinModel('answer-applied', 'before')!; // q1 queued under page-0201a001, q2 open
const HIDING = pinModel('stopped-queue', 'before')!; // q1 queued, q2 hidden under page-1601d002, q3 open
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
const copy = (extra: Partial<PartCopy> = {}): PartCopy => ({ listed: minutesAgo(1), heard: minutesAgo(1), gone: false, on: true, readOnly: false, set: 4, ...extra });
const Q2: SheetLine = { v: 1, key: 'desk-0001', kind: 'answer', id: 'q2', revision: 1, picks: ['Yes'], text: '', by: 'desk' };
const press = (standing: PressStanding, lines: SheetLine[] | null = [Q2], key = 'press-1'): StorePress<SheetLine> => ({ key, record: MODEL.session, recorded: at, lines, standing });

/** What a sheet drew of a model's body, as `sheetOfRecord` gives it: each open question at its revision, under a digest. */
const shownOf = (model: SheetModel): SheetShown => ({ keeper: model.keeper ?? model.session, keeperGen: model.keeperGen ?? 0, questions: Object.fromEntries(model.open.map((question) => [question.id, { revision: question.revision, digest: '0'.repeat(64) }])) });

function sheet(model: SheetModel, props: Partial<Omit<StoreSessionSheetProps, 'host'>> = {}, memory: SheetMemory = EMPTY_MEMORY) {
  const host = storeSheetHost();
  const view = render(<SessionSheet model={model} memory={memory} onMemory={() => {}} host={host} machine={STUDIO} copy={copy()} shown={shownOf(model)} {...props} />);
  return { ...view, host };
}
const cardOf = (id: string) => document.querySelector<HTMLElement>(`[data-sheet-question="${id}"]`)!;
const button = (root: HTMLElement, name: string | RegExp) => within(root).queryByRole('button', { name });

describe('a sheet’s waiting answer (KS11)', () => {
  it('draws a hidden row whose dismissal has a verdict as updating, with no Take back', () => {
    sheet(HIDING, { settling: new Map([['q2', 'other']]) });
    const row = document.querySelector<HTMLElement>('[data-sheet-hidden="q2"]')!;
    expect(row.textContent).toContain('Updating from studio');
    expect(button(row, 'Take back')).toBeNull();
  });
});

describe('a press and the card’s answer', () => {
  const TWO = sheetOf([CLASH, NOTICES]); // q4 and q5 (several picks), both open to answer
  const pick = (label: string) => ({ revision: 1, picks: [label], text: '', images: [] });
  const drafts: SheetMemory = { ...EMPTY_MEMORY, drafts: new Map([['q4', pick('Keep the longer route')], ['q5', pick('Tidal restrictions')]]) };
  const otherPage: StorePress<SheetLine> = { key: 'press-3', record: TWO.session, recorded: at, lines: [{ v: 1, key: 'desk-0021', kind: 'answer', id: 'q4', revision: 1, picks: ['Keep the earlier sailing'], by: 'desk' }], standing: { state: 'waiting' } };

  it('keeps a draft a press stands over out of Send, drawn as neither the card nor the count, and gives it back when the press is gone', () => {
    const view = render(<SessionSheet model={TWO} memory={drafts} onMemory={() => {}} host={storeSheetHost()} machine={STUDIO} copy={copy()} shown={shownOf(TWO)} presses={[otherPage]} />);
    expect(within(cardOf('q4')).getByText(W.waitingFor('studio'))).toBeTruthy();
    expect(within(cardOf('q4')).queryByRole('radio')).toBeNull();
    expect((within(cardOf('q5')).getByRole('checkbox', { name: /Tidal restrictions/ }) as HTMLElement).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('button', { name: /^Send/ }).textContent).toBe('Send 1 answer'); // q5's alone
    view.rerender(<SessionSheet model={TWO} memory={drafts} onMemory={() => {}} host={storeSheetHost()} machine={STUDIO} copy={copy()} shown={shownOf(TWO)} presses={[]} />);
    expect((within(cardOf('q4')).getByRole('radio', { name: /Keep the longer route/ }) as HTMLElement).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('button', { name: /^Send/ }).textContent).toBe('Send 2 answers');
  });

  it('draws a press the copy shows queued as the copy’s queued answer, so a draft written before it was queued is a conflict, not lost to Edit', () => {
    const appended = press({ key: 'press-1', state: 'answered', at, receipt: { sheet: 'appended', lines: 1, running: true, startSet: 3 }, verdicts: {} }, [{ v: 1, key: 'page-0201a001', kind: 'answer', id: 'q1', revision: 1, picks: ['OAuth'], by: 'desk' }]);
    const earlier: SheetMemory = { ...EMPTY_MEMORY, drafts: new Map([['q1', { revision: 1, picks: ['Passkeys'], text: '', images: [] }]]) };
    sheet(MODEL, { presses: [appended] }, earlier);
    const card = cardOf('q1');
    expect(within(card).getByText(SHEET_WORDS.conflictQueued)).toBeTruthy();
    expect(button(card, 'Keep mine')).toBeTruthy();
    expect(button(card, 'Edit')).toBeNull();
    cleanup();
    sheet(MODEL, { presses: [appended] });
    expect(within(cardOf('q1')).getByText(W.startWait('studio'))).toBeTruthy();
    expect(button(cardOf('q1'), 'Edit')).toBeTruthy();
    expect(button(cardOf('q1'), 'Take back')).toBeTruthy();
  });
});

describe('what a part takes (S14, KS10)', () => {
  const offers = () => ({
    send: screen.queryByRole('button', { name: /^Send/ }) !== null,
    dismiss: button(cardOf('q2'), 'Dismiss') !== null,
    takeBack: button(cardOf('q1'), 'Take back') !== null,
  });

  it('offers none of them with a door of set 3, a part off, read-only or gone, and says why in Send’s place', () => {
    const cases: [Partial<PartCopy>, string][] = [
      [{ set: 3 }, W.takesNone['old-door']('studio')],
      [{ on: false }, W.takesNone.off('studio')],
      [{ readOnly: true }, W.takesNone['read-only']('studio')],
      [{ gone: true }, W.takesNone.gone('studio')],
    ];
    for (const [extra, words] of cases) {
      sheet(MODEL, { copy: copy(extra) });
      expect(offers()).toEqual({ send: false, dismiss: false, takeBack: false });
      expect(document.querySelector('[data-sheet-foot]')!.textContent).toBe(words);
      cleanup();
    }
  });

  it('offers no paste where the part takes none, where the same host saves one on a part that takes', async () => {
    let saved = 0;
    const host = { ...storeSheetHost(), saveImage: () => ((saved += 1), Promise.resolve({ ok: true as const, path: 'uploads/x.png' })) };
    const paste = (part: PartCopy) => {
      render(<SessionSheet model={MODEL} memory={EMPTY_MEMORY} onMemory={() => {}} host={host} machine={STUDIO} copy={part} shown={shownOf(MODEL)} />);
      const image = new File([new Uint8Array([1])], 'a.png', { type: 'image/png' });
      fireEvent.paste(within(cardOf('q2')).getByRole('textbox'), { clipboardData: { files: [image], types: ['Files'] } });
    };
    paste(copy({ readOnly: true }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(saved).toBe(0);
    cleanup();
    paste(copy());
    await waitFor(() => expect(saved).toBe(1));
  });
});

describe('a copy behind (KS3, S9)', () => {
  it('says how old the copy is, once, at the sheet’s head, where its machine last called an hour ago', () => {
    sheet(MODEL, { copy: copy({ heard: minutesAgo(60), listed: minutesAgo(120) }) });
    const lines = document.querySelectorAll('[data-sheet-behind]');
    expect(lines).toHaveLength(1);
    expect(lines[0]!.textContent).toBe('studio · copy from 2h ago');
  });
});
