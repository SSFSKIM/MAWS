// A session's previous questions on its sheet (the question sheet's C11; its §8): what the line counts, when anything is
// read, and that an opened one shows the answer and offers no way to give one.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SheetClosedLine, SheetClosedQuestion } from '@shared/sheet/closed';
import type { SheetClosed, SheetModel } from '@shared/sheet/model';
import { SHEET_WORDS } from './copy';
import type { SheetHistory } from './host';
import { EMPTY_MEMORY } from './memory';
import { SessionSheet } from './SessionSheet';
import { fixtureHost } from './test-support/fixture-host';
import { pinModel } from './test-support/pin';
import { CLASH, FIXTURE, sheetOf } from './test-support/questions';
import { TEXT_REFERENCE } from './test-support/references';

afterEach(cleanup);

const AT = '2026-12-24T10:00:00.000Z';
const answered: SheetClosed = { how: 'answered', at: AT, revision: 1, asker: 'main', receipt: 'Keep the longer route', places: [2] };
const line = (id: string, rest: Partial<SheetClosedLine> = {}): SheetClosedLine => ({ id, how: 'answered', at: AT, question: CLASH.question, receipt: 'Keep the longer route', ...rest });
const VIDEO = { kind: 'video', place: 2, path: 'runs/import.mp4', abs: '/work/harbour/runs/import.mp4', sha256: 'c'.repeat(64), bytes: 3997, size: 3997, mtimeMs: 1, mediaType: 'video/mp4', changed: null };
const WHOLE: SheetClosedQuestion = {
  id: 'q4', how: 'answered', at: AT, kept: 'whole',
  question: { ...CLASH, references: [TEXT_REFERENCE], videos: [VIDEO] },
  answer: { picks: ['Keep the longer route'], text: 'Only in summer.', images: [], at: AT },
};

function drawn(model: SheetModel, history?: Partial<SheetHistory>) {
  const asks = {
    list: vi.fn(history?.list ?? (async () => [])),
    question: vi.fn(history?.question ?? (async () => WHOLE)),
    body: vi.fn(async () => ({ kind: 'gone' as const })),
    file: vi.fn(async () => ({ ok: false as const, why: 'gone' as const })),
  } satisfies SheetHistory;
  const host = fixtureHost({ history: asks });
  const of = (shown: SheetModel) => <SessionSheet model={shown} memory={EMPTY_MEMORY} onMemory={() => {}} host={host} />;
  const view = render(of(model));
  return { asks, host, redraw: (next: SheetModel) => view.rerender(of(next)) };
}
const fold = (n: number) => screen.getByRole('button', { name: SHEET_WORDS.previous.line(n) });
const press = (button: HTMLElement) => act(async () => void fireEvent.click(button));

describe('the previous questions', () => {
  it('counts and lists no question that still has a card of its own, reads the list when the line is unfolded and again when the record moves', async () => {
    const pending = { key: 'maws-accepted-1', id: 'q2', kind: 'answer' as const, revision: 1, by: 'maws' as const, at: AT, acceptedAt: AT, recipient: 'main' as const, taken: false, acrossStop: false, images: [], picks: ['Keep both'], text: '', places: [2], question: { asker: 'main' as const, question: FIXTURE.question, options: ['Replace it', 'Keep both'], multiSelect: false, askedAt: AT } };
    const moved: SheetClosed = { how: 'withdrawn', reason: 'moved', at: AT, revision: 1, asker: 'main' };
    const model = sheetOf([], { closed: { q1: answered, q2: answered, q3: moved }, pending: [pending] });
    const { asks, redraw } = drawn(model, { list: async () => [line('q5'), line('q3'), line('q2'), line('q1')] });
    expect(asks.list).not.toHaveBeenCalled();
    await press(fold(1));
    expect(screen.getAllByRole('listitem').map((item) => item.getAttribute('data-sheet-previous-line'))).toEqual(['q1']);
    await act(async () => redraw({ ...model, seq: 2, closed: { ...model.closed, q5: answered } }));
    expect(asks.list).toHaveBeenCalledTimes(2);
    expect(screen.getAllByRole('listitem').map((item) => item.getAttribute('data-sheet-previous-line'))).toEqual(['q5', 'q1']);
  });

  it('lists a dismissed question at once as Dismissed, with no card that says it waits to be delivered', async () => {
    drawn(pinModel('dismiss-applied', 'after')!, { list: async () => [line('q1', { how: 'dismissed', receipt: undefined })] });
    expect(document.querySelector('[data-sheet-outcome]')).toBeNull();
    await press(fold(1));
    expect(screen.getByRole('listitem').textContent).toContain(SHEET_WORDS.dismissed);
  });

  it('opens a line to the whole card, its pick and its note, with nothing to answer by and no recording asked for', async () => {
    const { asks, host } = drawn(sheetOf([], { closed: { q4: answered } }), { list: async () => [line('q4')] });
    await press(fold(1));
    expect(asks.question).not.toHaveBeenCalled();
    await press(within(screen.getByRole('listitem')).getByRole('button'));
    const card = document.querySelector<HTMLElement>('[data-sheet-previous-card="q4"]')!;
    expect(within(card).getByText(SHEET_WORDS.previous.picked).closest('li')!.textContent).toContain('Keep the longer route');
    expect(card.textContent).toContain('Only in summer.');
    for (const role of ['textbox', 'radio', 'checkbox']) expect(within(card).queryByRole(role), role).toBeNull();
    expect(screen.queryByRole('button', { name: SHEET_WORDS.dismiss })).toBeNull();
    // a press on an option shows its preview, and answers nothing
    await press(within(card).getByRole('button', { name: /Keep the earlier sailing/ }));
    expect(card.querySelector('[data-sheet-preview]')!.getAttribute('data-sheet-preview')).toBe('Keep the earlier sailing');
    expect(host.sent).toEqual([]);
    await press(within(card).getByRole('button', { name: /import\.mp4/ }));
    expect(card.textContent).toContain(SHEET_WORDS.previous.recording);
    expect(asks.file).not.toHaveBeenCalled();
    await press(within(card).getByRole('button', { name: /auth\.ts/ }));
    expect(asks.body).toHaveBeenCalledWith(expect.any(String), 'q4', TEXT_REFERENCE.sha256); // by the question that names it, never the open ones' call
    expect(host.bodies).toEqual([]);
  });
});
