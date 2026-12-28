// One session's sheet (the composite's §8, "The sheet", and §4.3; the C3 plan's §G and M3's proofs): the Send, its count,
// one call of the host with exactly the confirmed drafts' lines, the same lines again after a failure or a lost answer, and
// nothing for a draft the person has not confirmed; what a moved conversation's cards say; and one memory shared by mounts.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { forgetAttempts, isKnown } from './attempts';
import type { SheetModel, SheetPutResult } from '@shared/sheet/model';
import type { QuestionDraft } from '@shared/sheet/words';
import { EMPTY_MEMORY, type SheetMemory } from './memory';
import { SessionSheet, type DoorSessionSheetProps } from './SessionSheet';
import { SHEET_WORDS } from './copy';
import { fixtureHost, type RecordingHost } from './test-support/fixture-host';
import { pinModel } from './test-support/pin';
import { CLASH, CLASH_REVISED, FIXTURE, NOTICES, SEASON, sheetOf } from './test-support/questions';

afterEach(cleanup);
const draft = (revision: number, extra: Partial<QuestionDraft> = {}): QuestionDraft => ({ revision, picks: [], text: '', images: [], ...extra });

// A consumer: keeps the memory per session, as a store does, and shows the latest to the test.
let kept: SheetMemory = EMPTY_MEMORY;
function Consumer({ initial, ...props }: Omit<DoorSessionSheetProps, 'memory' | 'onMemory'> & { initial: SheetMemory }) {
  const [memory, setMemory] = useState(initial);
  useEffect(() => {
    kept = memory;
  });
  return <SessionSheet {...props} memory={memory} onMemory={setMemory} />;
}
function sheet(model: SheetModel, { host = fixtureHost(), memory = EMPTY_MEMORY, ...rest }: Partial<Omit<DoorSessionSheetProps, 'host' | 'memory'>> & { host?: RecordingHost; memory?: SheetMemory } = {}) {
  const view = render(<Consumer model={model} initial={memory} host={host} {...rest} />);
  const redraw = (next: SheetModel) => view.rerender(<Consumer model={next} initial={memory} host={host} {...rest} />);
  return { ...view, host, redraw };
}
const cardOf = (id: string) => document.querySelector<HTMLElement>(`[data-sheet-question="${id}"]`)!;
const send = () => screen.getByRole('button', { name: /^Send/ });
const typeIn = (id: string, text: string) => fireEvent.change(within(cardOf(id)).getByRole('textbox'), { target: { value: text } });
const pin = (name: string, side: 'before' | 'after') => pinModel(name, side)!;

// The question sheet's C8 (N4, N23): what a moved conversation made of an outcome or a question says so on its card, in
// the four sentences proposed for the owner, and none of them reads "Accepted. Not delivered yet."
describe('a moved conversation’s cards (C8)', () => {
  const sentences = () => [...document.querySelectorAll('[data-sheet-outcome], [data-sheet-withdrawn]')].map((card) => [card.getAttribute('data-sheet-outcome') ?? card.getAttribute('data-sheet-withdrawn'), card.getAttribute('data-sheet-moved'), card.lastElementChild!.textContent]);

  it('the fallback: fallback-asked, after, a question withdrawn, two answers not delivered and one that had been a subagent’s', () => {
    sheet(pin('fallback-asked', 'after'));
    expect(sentences()).toEqual([
      ['q3', 'not-delivered', SHEET_WORDS.moved.notDelivered],
      ['q4', 'not-delivered-sent', SHEET_WORDS.moved.notDeliveredSent],
      ['q5', 'not-delivered', SHEET_WORDS.moved.notDelivered],
      ['q1', null, SHEET_WORDS.moved.withdrawn],
    ]);
    expect(screen.queryByText(SHEET_WORDS.accepted)).toBeNull();
    expect(screen.queryByText(SHEET_WORDS.empty)).toBeNull();
  });
});

describe('Send', () => {
  it('is labelled with the count of questions with a draft answer, and sends exactly those, once, at the revision shown', async () => {
    const { host } = sheet(sheetOf([CLASH, NOTICES, SEASON]));
    expect(send().textContent).toBe('Send');
    expect((send() as HTMLButtonElement).disabled).toBe(true);
    typeIn('q4', 'Earlier.');
    expect(send().textContent).toBe('Send 1 answer');
    typeIn('q6', 'From 1 November.');
    expect(send().textContent).toBe('Send 2 answers');
    fireEvent.click(send());
    await waitFor(() => expect(kept.sending).toBeNull());
    expect(host.sent).toHaveLength(1);
    expect(host.sent[0].lines.map((line) => [line.kind, line.id, line.revision, line.text])).toEqual([
      ['answer', 'q4', 1, 'Earlier.'],
      ['answer', 'q6', 1, 'From 1 November.'],
    ]);
    expect(host.sent[0].lines.every((line) => line.by === 'maws')).toBe(true);
  });

  it('keeps every draft after a failed Send and sends the same lines again, keys and all', async () => {
    let answer: SheetPutResult = { ok: false, why: 'failed', message: 'The door timed out.' };
    const host = fixtureHost({ send: () => Promise.resolve(answer) });
    sheet(sheetOf([CLASH, SEASON]), { host });
    typeIn('q4', 'Earlier.');
    fireEvent.click(send());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send again' })).toBeTruthy());
    expect((within(cardOf('q4')).getByRole('textbox') as HTMLTextAreaElement).value).toBe('Earlier.');
    answer = { ok: true, results: [] };
    fireEvent.click(screen.getByRole('button', { name: 'Send again' }));
    await waitFor(() => expect(kept.sending).toBeNull());
    expect(host.sent).toHaveLength(2);
    expect(host.sent[1].lines).toEqual(host.sent[0].lines);
  });

  it('sends a Send whose answer never came again, as the same lines', async () => {
    const host: RecordingHost = fixtureHost({ send: () => new Promise(() => {}) });
    const first = sheet(sheetOf([CLASH]), { host });
    typeIn('q4', 'Earlier.');
    fireEvent.click(send());
    await waitFor(() => expect(kept.sending?.state).toBe('sending'));
    const memory = kept;
    first.unmount();
    forgetAttempts(); // the window that made the call is gone: a reload
    sheet(sheetOf([CLASH]), { host, memory });
    fireEvent.click(screen.getByRole('button', { name: 'Send again' }));
    expect(host.sent).toHaveLength(2);
    expect(host.sent[1].lines).toEqual(host.sent[0].lines);
  });

  it('leaves out a question rewritten while the person edits another card, until its draft is kept', async () => {
    const { host, redraw } = sheet(sheetOf([CLASH, NOTICES]));
    fireEvent.click(within(cardOf('q4')).getByRole('radio', { name: /Keep the longer route/ }));
    fireEvent.click(within(cardOf('q5')).getByRole('checkbox', { name: /Tidal restrictions/ }));
    expect(send().textContent).toBe('Send 2 answers');
    redraw(sheetOf([CLASH_REVISED, NOTICES]));
    await waitFor(() => expect(within(cardOf('q4')).getByText('Updated')).toBeTruthy());
    expect(within(cardOf('q4')).getByText('You wrote this before the question changed.')).toBeTruthy();
    expect(send().textContent).toBe('Send 1 answer');
    fireEvent.click(within(cardOf('q4')).getByRole('button', { name: 'Keep my answer' }));
    expect(within(cardOf('q4')).queryByText('Updated')).toBeNull();
    expect(send().textContent).toBe('Send 2 answers');
    fireEvent.click(send());
    await waitFor(() => expect(host.sent).toHaveLength(1));
    expect(host.sent[0].lines.map((line) => [line.id, line.revision, line.picks])).toEqual([
      ['q4', 2, ['Keep the longer route']],
      ['q5', 1, ['Tidal restrictions']],
    ]);
  });

  it('sends a dismissal as one line, and a take back as a retract of the queued key', async () => {
    const { host } = sheet(pin('stopped-queue', 'before'));
    fireEvent.click(within(cardOf('q3')).getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(kept.sending).toBeNull());
    fireEvent.click(within(document.querySelector<HTMLElement>('[data-sheet-hidden="q2"]')!).getByRole('button', { name: 'Take back' }));
    await waitFor(() => expect(host.sent).toHaveLength(2));
    expect(host.sent.map((call) => call.lines.map((line) => [line.kind, line.id ?? line.target]))).toEqual([[['dismiss', 'q3']], [['retract', 'page-1601d002']]]);
  });
});

describe('the sheet', () => {
  it('brings the asked question into view and puts the keyboard on it, at each ask', async () => {
    const { rerender, host } = sheet(sheetOf([CLASH, NOTICES, SEASON]), { focus: { id: 'q5', request: 1 } });
    await waitFor(() => expect(document.activeElement?.getAttribute('data-sheet-question')).toBe('q5'));
    rerender(<Consumer model={sheetOf([CLASH, NOTICES, SEASON])} initial={EMPTY_MEMORY} host={host} focus={{ id: 'q6', request: 2 }} />);
    await waitFor(() => expect(document.activeElement?.getAttribute('data-sheet-question')).toBe('q6'));
  });

  it('folds each question to its line in compact form, with one Send, and opens the asked one', async () => {
    sheet(sheetOf([CLASH, NOTICES]), { density: 'compact', focus: { id: 'q5', request: 1 } });
    expect(screen.getAllByRole('button', { name: /^Send/ })).toHaveLength(1);
    await waitFor(() => expect(within(cardOf('q5')).getAllByRole('checkbox')).toHaveLength(4));
    expect(within(cardOf('q4')).queryByRole('radio')).toBeNull();
  });

  // C3 M4's review: a compact card mounted over an answer this surface queued starts open, its answer and Take back in
  // view; one whose queued answer another surface sent stays folded to its line until chosen
  it('starts a compact card open over an answer this surface queued, and folded over one queued elsewhere', () => {
    const queued = (key: string) => ({ key, kind: 'answer' as const, picks: ['Keep the earlier sailing'], text: '', images: [], revision: 1, by: 'maws' as const });
    const model = sheetOf([{ ...CLASH, queued: queued('maws-mine') }, { ...FIXTURE, queued: queued('cli-theirs') }]);
    const mine = { key: 'maws-mine', kind: 'answer' as const, id: 'q4', draft: null, sentAt: 0, state: 'queued' as const, note: null };
    sheet(model, { density: 'compact', memory: { ...EMPTY_MEMORY, acts: [mine] } });
    expect(within(cardOf('q4')).getByRole('button', { name: /q4/ }).getAttribute('aria-expanded')).toBe('true');
    expect(within(cardOf('q4')).getByRole('button', { name: 'Take back' })).toBeTruthy();
    expect(within(cardOf('q7')).getByRole('button', { name: /q7/ }).getAttribute('aria-expanded')).toBe('false');
    expect(within(cardOf('q7')).queryByRole('button', { name: 'Take back' })).toBeNull();
  });
});

// A host whose answers the test gives, one call at a time.
function heldHost() {
  const calls: { lines: string[]; answer(result: SheetPutResult): Promise<void> }[] = [];
  const host = fixtureHost({ send: (_session, lines) => new Promise((resolve) => calls.push({ lines: lines.map((line) => line.key), answer: (result) => act(async () => resolve(result)) })) });
  return { host, calls };
}
const OK: SheetPutResult = { ok: true, results: [] };

// One memory shown by two mounts at once, as the side sheet and a session's status show one session's.
function Two({ model, host, both }: { model: SheetModel; host: RecordingHost; both: boolean }) {
  const [memory, setMemory] = useState(EMPTY_MEMORY);
  useEffect(() => {
    kept = memory;
  });
  return (
    <>
      {both && (
        <div data-mount="first">
          <SessionSheet model={model} memory={memory} onMemory={setMemory} host={host} />
        </div>
      )}
      <div data-mount="second">
        <SessionSheet model={model} memory={memory} onMemory={setMemory} host={host} density="compact" />
      </div>
    </>
  );
}

describe('shared memory', () => {
  it("does not take a live sibling's Send for a lost one, and settles it in the mount still shown", async () => {
    const { host, calls } = heldHost();
    const view = render(<Two model={sheetOf([SEASON])} host={host} both />);
    const first = document.querySelector<HTMLElement>('[data-mount="first"]')!;
    fireEvent.change(within(first).getByRole('textbox'), { target: { value: 'From 1 November.' } });
    fireEvent.click(within(first).getByRole('button', { name: /^Send/ }));
    await waitFor(() => expect(kept.sending?.state).toBe('sending'));
    expect(screen.queryByRole('button', { name: 'Send again' })).toBeNull();
    view.rerender(<Two model={sheetOf([SEASON])} host={host} both={false} />);
    expect(screen.queryByRole('button', { name: 'Send again' })).toBeNull();
    await calls[0].answer(OK);
    await waitFor(() => expect(kept.sending).toBeNull());
    expect(host.sent).toHaveLength(1);
  });
});

describe('a focus request', () => {
  it('waits for its question to be in the model, and is used once', async () => {
    const { rerender, host } = sheet(sheetOf([CLASH]), { focus: { id: 'q5', request: 1 } });
    rerender(<Consumer model={sheetOf([CLASH, NOTICES])} initial={EMPTY_MEMORY} host={host} focus={{ id: 'q5', request: 1 }} />);
    await waitFor(() => expect(document.activeElement?.getAttribute('data-sheet-question')).toBe('q5'));
    (document.activeElement as HTMLElement).blur();
    rerender(<Consumer model={sheetOf([CLASH, NOTICES, SEASON])} initial={EMPTY_MEMORY} host={host} focus={{ id: 'q5', request: 1 }} />);
    await act(async () => {});
    expect(document.activeElement?.getAttribute('data-sheet-question')).toBeNull();
  });
});

describe('a late image', () => {
  const image = new File([new Uint8Array([137, 80, 78, 71])], 'shot.png', { type: 'image/png' });
  const paste = (id: string) => fireEvent.paste(within(cardOf(id)).getByRole('textbox'), { clipboardData: { files: [image], types: ['Files'] } });

  it('says on the card when the image could not be saved', async () => {
    const host = fixtureHost({ saveImage: true });
    host.saveImage = () => Promise.reject(new Error('disk full'));
    sheet(sheetOf([CLASH]), { host });
    paste('q4');
    await waitFor(() => expect(within(cardOf('q4')).getByText('The image could not be saved.')).toBeTruthy());
  });
});

describe('what Send may take', () => {
  const queued = { key: 'cli-1901a001', kind: 'answer' as const, picks: ['Keep the earlier sailing'], text: '', images: [], revision: 1, by: 'cli' as const };

  it('keeps a draft another surface answered over in view, out of the count, until the person chooses', async () => {
    const { host } = sheet(sheetOf([{ ...CLASH, queued }, SEASON]), { memory: { ...EMPTY_MEMORY, drafts: new Map([['q4', draft(1, { text: 'Mine.' })]]) } });
    expect(within(cardOf('q4')).getByText('Another answer was queued here while you wrote yours.')).toBeTruthy();
    expect((within(cardOf('q4')).getByRole('textbox') as HTMLTextAreaElement).value).toBe('Mine.');
    expect(send().textContent).toBe('Send');
    fireEvent.click(within(cardOf('q4')).getByRole('button', { name: 'Keep mine' }));
    expect(send().textContent).toBe('Send 1 answer');
    fireEvent.click(send());
    await waitFor(() => expect(host.sent).toHaveLength(1));
    expect(host.sent[0].lines.map((line) => [line.kind, line.target ?? line.id])).toEqual([['retract', 'cli-1901a001'], ['answer', 'q4']]);
    expect(kept.acts.map((act) => [act.kind, act.id])).toEqual([['retract', 'q4'], ['answer', 'q4']]);
  });
});

// A consumer as a store is: each session's memory kept by session, every update applied to that session's memory as it
// stands when applied, through a callback made anew on each render; the sheet shown or not.
let renders = 0;
let memories: ReadonlyMap<string, SheetMemory> = new Map();
function Sessions({ model, host, shown = true }: { model: SheetModel; host: RecordingHost; shown?: boolean }) {
  const [all, setAll] = useState<ReadonlyMap<string, SheetMemory>>(new Map());
  useEffect(() => {
    memories = all;
    renders += 1; // each commit
  });
  const session = model.session;
  if (!shown) return null;
  return <SessionSheet model={model} memory={all.get(session) ?? EMPTY_MEMORY} host={host} onMemory={(update) => setAll((was) => new Map(was).set(session, update(was.get(session) ?? EMPTY_MEMORY)))} />;
}
const OTHER = '5eed0000-0000-4000-8000-0000000000bb';
const image = new File([new Uint8Array([137, 80, 78, 71])], 'shot.png', { type: 'image/png' });
const pasteInto = (card: HTMLElement) => fireEvent.paste(within(card).getByRole('textbox'), { clipboardData: { files: [image], types: ['Files'] } });
function slowImages(host: RecordingHost) {
  const saves: ((path: string) => void)[] = [];
  host.saveImage = () => new Promise((resolve) => saves.push((path) => resolve({ ok: true, path })));
  return saves;
}

describe('every change through an update', () => {
  it('settles a busy answer once: the retry offered stays as it is, with a consumer whose callback is new on every render', async () => {
    const { host, calls } = heldHost();
    render(<Sessions model={sheetOf([CLASH])} host={host} />);
    typeIn('q4', 'Earlier.');
    fireEvent.click(send());
    await waitFor(() => expect(calls).toHaveLength(1));
    const attempt = memories.get(sheetOf([]).session)!.sending!.attempt;
    await calls[0].answer({ ok: false, why: 'busy', message: 'The record is busy.' });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send again' })).toBeTruthy());
    const settled = memories.get(sheetOf([]).session);
    const count = renders;
    await act(async () => new Promise((resolve) => setTimeout(resolve, 30)));
    expect(renders).toBe(count);
    expect(memories.get(sheetOf([]).session)).toBe(settled);
    expect(settled!.sending).toMatchObject({ attempt, state: 'failed', note: 'The record is busy.' });
    expect(isKnown(attempt)).toBe(false); // nothing of it is kept once settled
  });

  it("lands a late image in its session's memory after the sheet is gone, and shows it when the sheet is back", async () => {
    const host = fixtureHost({ saveImage: true });
    const saves = slowImages(host);
    const view = render(<Sessions model={sheetOf([CLASH])} host={host} />);
    typeIn('q4', 'Earlier.');
    pasteInto(cardOf('q4'));
    await waitFor(() => expect(saves).toHaveLength(1));
    view.rerender(<Sessions model={sheetOf([CLASH])} host={host} shown={false} />);
    await act(async () => saves[0]('uploads/maws-late.png'));
    expect(memories.get(sheetOf([]).session)?.drafts.get('q4')).toEqual(draft(1, { text: 'Earlier.', images: ['uploads/maws-late.png'] }));
    view.rerender(<Sessions model={sheetOf([CLASH])} host={host} />);
    expect(document.querySelector('[data-sheet-upload="uploads/maws-late.png"]')).not.toBeNull();
  });

  it('lands a late image in the session it was pasted in, never in the next session the same mount shows', async () => {
    const host = fixtureHost({ saveImage: true });
    const saves = slowImages(host);
    const view = render(<Sessions model={sheetOf([CLASH])} host={host} />);
    pasteInto(cardOf('q4'));
    await waitFor(() => expect(saves).toHaveLength(1));
    view.rerender(<Sessions model={sheetOf([CLASH], { session: OTHER })} host={host} />);
    await act(async () => saves[0]('uploads/maws-late.png'));
    expect(memories.get(sheetOf([]).session)?.drafts.get('q4')?.images).toEqual(['uploads/maws-late.png']);
    expect(memories.get(OTHER)?.drafts.has('q4') ?? false).toBe(false);
  });
});

describe('what a Send reserves', () => {
  // A consumer that holds every update until the test applies it, in the order the test chooses.
  let pending: ((current: SheetMemory) => SheetMemory)[] = [];
  let apply: (updates: ((current: SheetMemory) => SheetMemory)[]) => void = () => {};
  function Batched({ model, host }: { model: SheetModel; host: RecordingHost }) {
    const [memory, setMemory] = useState(EMPTY_MEMORY);
    useEffect(() => {
      kept = memory;
      apply = (updates) => setMemory((was) => updates.reduce((current, update) => update(current), was));
    });
    return <SessionSheet model={model} memory={memory} host={host} onMemory={(update) => pending.push(update)} />;
  }
  const flush = async () => {
    while (pending.length > 0) {
      const updates = pending;
      pending = [];
      await act(async () => apply(updates));
    }
  };

  it('starts one host call for two presses of Send before either is applied, and one for two presses of Send again', async () => {
    pending = [];
    const { host, calls } = heldHost();
    render(<Batched model={sheetOf([CLASH])} host={host} />);
    await flush();
    typeIn('q4', 'Earlier.');
    await flush();
    fireEvent.click(send());
    fireEvent.click(send()); // drawn from the same render: the first press is not applied yet
    await flush();
    expect(calls).toHaveLength(1);
    await calls[0].answer({ ok: false, why: 'busy', message: 'The record is busy.' });
    await flush();
    const again = screen.getByRole('button', { name: 'Send again' });
    fireEvent.click(again);
    fireEvent.click(again);
    await flush();
    expect(calls).toHaveLength(2);
    expect(calls[1].lines).toEqual(calls[0].lines);
  });
});
