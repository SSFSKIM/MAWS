// The sheet sends and reads a press (the hosted store's H7, M4: docs/doperpowers/plans/2026-12-06-hosted-store-h7-
// components.md, clause 11 and M4's "What it proves"; S4, S7, S14, S16). A sheet on a store's host is drawn as a host draws
// it: its model, `shown` and `settling` are `sheetOfRecord`'s over a record's body (H4's own `questionBody`) and the
// host's presses, read afresh at every redraw. The host is M1's fixture (./test-support/store-host.ts), moved through the
// hub's standings by the test in the store's own shapes. "studio" is a fixture machine.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PRESS_ENDS, PRESS_REFUSALS, type PressFate, type StoreRead } from 'org-protocol';
import type { SheetLine, SheetModel, SheetQuestion } from '@shared/sheet/model';
import { sheetTakes } from '@shared/sheet/store-host';
import { pressLinesOf, pressUploadName, questionBody, sheetOfRecord, type QuestionBody } from '@shared/sheet/store';
import type { QuestionDraft } from '@shared/sheet/words';
import type { PartCopy, StorePress } from '@shared/store-host/host';
import { SHEET_WORDS } from './copy';
import { EMPTY_MEMORY, type SentAct, type SheetMemory } from './memory';
import { forgetAttempts } from './attempts';
import { SessionSheet } from './SessionSheet';
import { pinModel } from './test-support/pin';
import { CLASH, FIXTURE, NOTICES, sheetOf } from './test-support/questions';
import { storeSheetHost, type FixtureStoreSheetHost } from './test-support/store-host';

// A frame's address is taken, never loaded: happy-dom's child frames do not navigate
beforeAll(() => {
  (window as unknown as { happyDOM: { settings: { navigation: { disableChildFrameNavigation: boolean } } } }).happyDOM.settings.navigation.disableChildFrameNavigation = true;
});
beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', undefined); // a preview's place is near the view at once
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  redrawn = null;
});

const W = SHEET_WORDS.store;
const STUDIO = { ref: 'studio-0000000000a1', name: 'studio' };
const AT = '2026-12-06T10:00:00.000Z';
const fresh = (changes: Partial<PartCopy> = {}): PartCopy => ({ listed: new Date().toISOString(), heard: new Date().toISOString(), gone: false, on: true, readOnly: false, set: 4, private: 0, ...changes });
const hex = (text: string) => Array.from(text, (c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('');
/** A question's digest at a revision: distinct per question and revision, as the record's keyed digest is. */
const digestOf = (id: string, revision: number) => hex(`${id}@${revision}`).padEnd(64, '0');
const bodyOf = (model: SheetModel): QuestionBody => questionBody(model, model.session, Object.fromEntries(model.open.map((question) => [question.id, digestOf(question.id, question.revision)])));
const readOf = (body: QuestionBody): Pick<StoreRead, 'envelope' | 'body'> => ({
  envelope: { v: 1, kind: 'question', id: body.session, whose: { of: 'session', session: body.keeper, project: null, owners: [] }, lapses: null, bytes: [] },
  body: body as unknown as Record<string, unknown>,
});
type Answered = Extract<PressFate, { state: 'answered' }>;

/** The model a question's line queued: on its question and in `sent`, as the copy lists a line the door appended. */
function queuedOn(model: SheetModel, line: SheetLine): SheetModel {
  if (line.kind === 'dismiss') return { ...model, open: model.open.filter((question) => question.id !== line.id), hidden: [...model.hidden, { id: line.id!, key: line.key }], sent: [...model.sent, { key: line.key, state: 'queued', kind: 'dismiss', id: line.id! }] };
  const queued = { key: line.key, kind: 'answer' as const, picks: line.picks ?? [], text: line.text ?? '', images: line.images ?? [], revision: line.revision!, by: line.by };
  return { ...model, open: model.open.map((question) => (question.id === line.id ? { ...question, queued } : question)), sent: [...model.sent, { key: line.key, state: 'queued', kind: 'answer', id: line.id! }] };
}

// The surface: the memory kept outside the sheet, as a consumer keeps it, and what the host's copy and presses give
let redrawn: (() => void) | null = null;
const kept: { memory: SheetMemory } = { memory: EMPTY_MEMORY }; // the memory as the surface last kept it
const hrefOf = (session: string) => `/machines/${STUDIO.ref}/s/${session}`;
function Surface(props: { read: Pick<StoreRead, 'envelope' | 'body'>; presses: readonly StorePress<SheetLine>[]; host: FixtureStoreSheetHost; copy: PartCopy; memory: SheetMemory }) {
  const [memory, setMemory] = useState(props.memory);
  useEffect(() => {
    kept.memory = memory;
  }, [memory]);
  const copied = sheetOfRecord(props.read, props.presses);
  if (copied?.is !== 'sheet') throw new Error('the record is no sheet');
  return <SessionSheet model={copied.model} tooLarge={copied.tooLarge} shown={copied.shown} settling={copied.settling} presses={props.presses} memory={memory} onMemory={setMemory} host={props.host} machine={STUDIO} copy={props.copy} sheetHref={hrefOf} live />;
}

/** Mounts a store's sheet over the body `body()` gives at each redraw, with the host's presses as they stand then (a new
 *  array, so that the compiled sheet reads them again); `presses` may filter them, as a hub that erased one. */
function mount(body: () => QuestionBody, options: { host?: FixtureStoreSheetHost; memory?: SheetMemory; copy?: PartCopy; presses?: (all: readonly StorePress<SheetLine>[]) => readonly StorePress<SheetLine>[] } = {}) {
  const host = options.host ?? storeSheetHost();
  const copy = options.copy ?? fresh();
  const surface = () => <Surface read={readOf(body())} presses={(options.presses ?? ((all) => all))(host.fixture.presses)} host={host} copy={copy} memory={options.memory ?? EMPTY_MEMORY} />;
  const view = render(surface());
  redrawn = () => view.rerender(surface());
  return host;
}
/** Lets what is out land, then draws the surface afresh. */
async function settle(): Promise<void> {
  await act(async () => {});
  await act(async () => redrawn?.());
}

const cardOf = (id: string) => document.querySelector<HTMLElement>(`[data-sheet-question="${id}"]`)!;
const button = (root: HTMLElement, name: string | RegExp) => within(root).queryByRole('button', { name });
const sendButton = () => screen.getByRole('button', { name: /^Send/ });
const notes = () => [...document.querySelectorAll<HTMLElement>('[data-sheet-note]')].map((note) => note.textContent);
const press = async (root: HTMLElement, name: string | RegExp) => {
  fireEvent.click(button(root, name)!);
  await settle();
};
const pick = (question: SheetQuestion, n = 0): QuestionDraft => ({ revision: question.revision, picks: [question.options[n]!.label], text: '', images: [] });
const drafted = (entries: [SheetQuestion, QuestionDraft][]): SheetMemory => ({ ...EMPTY_MEMORY, drafts: new Map(entries.map(([question, draft]) => [question.id, draft])) });
const answered = (host: FixtureStoreSheetHost, n: number, verdicts: Record<string, Record<string, unknown>> = {}, receipt: Record<string, unknown> = { sheet: 'appended', lines: host.fixture.presses[n]!.lines!.length }): Answered => ({ key: host.fixture.presses[n]!.key, state: 'answered', at: AT, receipt, verdicts });
const handed = (host: FixtureStoreSheetHost, n: number) => {
  const { key, record, recorded } = host.fixture.presses[n]!;
  host.fixture.summary({ key, kind: 'question', record, recorded: recorded!, state: 'handed', parts: 0 });
};
const lineOf = (host: FixtureStoreSheetHost, n: number, at = 0) => host.pressed[n]!.lines[at]!;

const TWO = sheetOf([CLASH, NOTICES, FIXTURE]); // q4, q5 and q7, all open

describe('a Send on a store’s host (clause 11, S16)', () => {
  it('hands the host what the sheet drew: a body that changed since the drawing signs the bounds that were drawn, a dismissal’s among them', async () => {
    let model = TWO;
    const host = mount(() => bodyOf(model), { memory: drafted([[CLASH, pick(CLASH)]]) });
    model = sheetOf([{ ...CLASH, revision: 2, handle: 'q4@2' }, { ...NOTICES, revision: 2, handle: 'q5@2' }, FIXTURE]); // the copy moved; the sheet is not drawn again
    fireEvent.click(sendButton());
    await act(async () => {});
    fireEvent.click(button(cardOf('q5'), 'Dismiss')!);
    await act(async () => {});
    expect(host.pressed.map(({ session, lines }) => [session, lines.map((line) => [line.kind, line.id])])).toEqual([
      [TWO.session, [['answer', 'q4']]],
      [TWO.session, [['dismiss', 'q5']]],
    ]);
    const signed = host.pressed.map(({ lines, shown }) => pressLinesOf(lines, shown)!);
    expect(signed[0]![0]!.bound).toEqual({ id: 'q4', revision: 1, digest: digestOf('q4', 1) });
    expect(signed[1]![0]!.bound).toEqual({ id: 'q5', revision: 1, digest: digestOf('q5', 1) });
    expect(host.pressed[0]!.shown).toMatchObject({ keeper: TWO.session, keeperGen: 0 });
  });

  it('reads F4’s words on the sent question’s card with Take back, releases the slot, and leaves a second question to answer and send while the first waits', async () => {
    const host = mount(() => bodyOf(TWO), { memory: drafted([[CLASH, pick(CLASH)]]) });
    await press(document.body, 'Send 1 answer');
    const q4 = cardOf('q4');
    expect(within(q4).getByText(W.waitingFor('studio'))).toBeTruthy();
    expect(within(q4).getByText(CLASH.options[0]!.label)).toBeTruthy();
    expect(button(q4, 'Take back')!.hasAttribute('disabled')).toBe(false);
    expect(button(q4, 'Edit')).toBeNull();
    fireEvent.click(within(cardOf('q5')).getByRole('checkbox', { name: /Tidal restrictions/ }));
    expect(sendButton().textContent).toBe('Send 1 answer');
    await press(document.body, 'Send 1 answer');
    expect(host.pressed.map(({ lines }) => lines.map((line) => line.id))).toEqual([['q4'], ['q5']]);
    expect(within(cardOf('q5')).getByText(W.waitingFor('studio'))).toBeTruthy();
    expect(kept.memory.sending).toBeNull();
  });

  it('keeps the drafts and says why where the hub refuses the press at its intake', async () => {
    const host = mount(() => bodyOf(TWO), { host: storeSheetHost({ outcome: () => ({ refused: 'This device is not paired.' }) }), memory: drafted([[CLASH, pick(CLASH)]]) });
    await press(document.body, 'Send 1 answer');
    expect(host.fixture.presses).toEqual([]);
    expect(notes()).toEqual(['Not sent: This device is not paired.']);
    expect((within(cardOf('q4')).getByRole('radio', { name: new RegExp(`^${CLASH.options[0]!.label}`) }) as HTMLElement).getAttribute('aria-checked')).toBe('true');
    expect(sendButton().hasAttribute('disabled')).toBe(false);
  });

  it('keeps the drafts and offers no Send again where the host’s press rejects: nothing is signed again by a retry', async () => {
    const host = storeSheetHost();
    const signed = vi.fn(() => Promise.reject(new Error('the page lost its connection')));
    mount(() => bodyOf(TWO), { host: Object.assign(host, { press: signed }), memory: drafted([[CLASH, pick(CLASH)]]) });
    await press(document.body, 'Send 1 answer');
    expect(signed).toHaveBeenCalledTimes(1);
    expect(notes()).toEqual(['Not sent: the page lost its connection']);
    expect(screen.queryByRole('button', { name: SHEET_WORDS.sendAgain })).toBeNull();
    expect((within(cardOf('q4')).getByRole('radio', { name: new RegExp(`^${CLASH.options[0]!.label}`) }) as HTMLElement).getAttribute('aria-checked')).toBe('true');
    expect(kept.memory.sending).toBeNull();
    expect(sendButton().textContent).toBe('Send 1 answer');
  });

  it('handles a press that throws as one that rejects: the drafts kept, and no Send again', async () => {
    const host = storeSheetHost();
    const signed = vi.fn(() => {
      throw new Error('the page lost its connection');
    });
    mount(() => bodyOf(TWO), { host: Object.assign(host, { press: signed }), memory: drafted([[CLASH, pick(CLASH)]]) });
    await press(document.body, 'Send 1 answer');
    expect(signed).toHaveBeenCalledTimes(1);
    expect(notes()).toEqual(['Not sent: the page lost its connection']);
    expect(screen.queryByRole('button', { name: SHEET_WORDS.sendAgain })).toBeNull();
    expect(kept.memory.sending).toBeNull();
    expect(sendButton().textContent).toBe('Send 1 answer');
  });

  it('lets go of a Send whose call this page no longer has, its drafts kept, offering no Send again', async () => {
    const host = storeSheetHost({ outcome: () => new Promise(() => {}) });
    mount(() => bodyOf(TWO), { host, memory: drafted([[CLASH, pick(CLASH)]]) });
    fireEvent.click(sendButton());
    await act(async () => {});
    const held = kept.memory;
    expect(held.sending?.state).toBe('sending');
    cleanup();
    forgetAttempts(); // a reload, as far as this window's calls go: the memory kept, the call gone
    mount(() => bodyOf(TWO), { host, memory: held });
    await settle();
    expect(kept.memory.sending).toBeNull();
    expect(notes()).toEqual([W.lost]);
    expect(screen.queryByRole('button', { name: SHEET_WORDS.sendAgain })).toBeNull();
    expect(sendButton().textContent).toBe('Send 1 answer');
  });

  it.each(['a press that waits', 'the copy’s queue'] as const)('lets go of a lost Send without a note where %s shows its line arrived, drawn as that shows it', async (evidence) => {
    const host = storeSheetHost({ outcome: () => new Promise(() => {}) });
    mount(() => bodyOf(TWO), { host, memory: drafted([[CLASH, pick(CLASH)]]) });
    fireEvent.click(sendButton());
    await act(async () => {});
    const held = kept.memory;
    const line = held.sending!.lines[0]!;
    cleanup();
    forgetAttempts();
    if (evidence === 'a press that waits') host.fixture.summary({ key: 'press-arrived-1', kind: 'question', record: TWO.session, recorded: AT, state: 'waiting', parts: 0 }, [line]);
    mount(() => bodyOf(evidence === 'the copy’s queue' ? queuedOn(TWO, line) : TWO), { host, memory: held });
    await settle();
    expect(kept.memory.sending).toBeNull();
    expect(notes()).toEqual([]);
    const q4 = cardOf('q4');
    if (evidence === 'a press that waits') expect(within(q4).getByText(W.waitingFor('studio'))).toBeTruthy();
    else expect(button(q4, 'Take back')).toBeTruthy(); // the copy's queued answer, as any
    expect(sendButton().hasAttribute('disabled') || sendButton().textContent === 'Send 0 answers').toBe(true); // q4 is not sent again
  });

  it('keeps a sent question out of Send while the presses show its press only as a summary, with no lines to draw it by', async () => {
    let shown: 'none' | 'summary' | 'whole' = 'none';
    const host = mount(() => bodyOf(TWO), {
      memory: drafted([[CLASH, pick(CLASH)]]),
      presses: (all) => (shown === 'none' ? [] : shown === 'summary' ? all.map((entry) => ({ ...entry, lines: null })) : all),
    });
    fireEvent.click(sendButton());
    await settle();
    shown = 'summary';
    await settle();
    expect(host.fixture.presses).toHaveLength(1);
    fireEvent.click(within(cardOf('q5')).getByRole('checkbox', { name: /Tidal restrictions/ }));
    expect(sendButton().textContent).toBe('Send 1 answer'); // q5's alone
    shown = 'whole';
    await settle();
    expect(within(cardOf('q4')).getByText(W.waitingFor('studio'))).toBeTruthy();
    expect(sendButton().textContent).toBe('Send 1 answer');
  });

  it('keeps a sent question out of Send until the presses show its press, though the memory learns of it first', async () => {
    const host = mount(() => bodyOf(TWO), { memory: drafted([[CLASH, pick(CLASH)]]) });
    fireEvent.click(sendButton());
    await act(async () => {}); // the press recorded and its answer in the memory; the presses not handed again yet
    expect(host.fixture.presses).toHaveLength(1);
    expect(kept.memory.sending).toBeNull();
    expect(within(cardOf('q4')).queryByText(W.waitingFor('studio'))).toBeNull();
    fireEvent.click(within(cardOf('q5')).getByRole('checkbox', { name: /Tidal restrictions/ }));
    expect(sendButton().textContent).toBe('Send 1 answer'); // q5's alone
    fireEvent.click(sendButton());
    await act(async () => {});
    expect(host.pressed.map(({ lines }) => lines.map((line) => line.id))).toEqual([['q4'], ['q5']]);
    await settle();
    expect(within(cardOf('q4')).getByText(W.waitingFor('studio'))).toBeTruthy();
    expect(within(cardOf('q5')).getByText(W.waitingFor('studio'))).toBeTruthy();
  });

  it('keeps two Macs’ Sends on sheets of one session id apart: one made first does not lose its call to the other', async () => {
    const LOFT = { ref: 'loft-00000000000000b2', name: 'loft' };
    const studio = storeSheetHost();
    const loft = storeSheetHost();
    const copied = sheetOfRecord(readOf(bodyOf(TWO)), []);
    if (copied?.is !== 'sheet') throw new Error('the record is no sheet');
    const { model, shown } = copied;
    const later: ((memory: SheetMemory) => SheetMemory)[] = [];
    function Two() {
      const [studioMemory, setFirst] = useState(drafted([[CLASH, pick(CLASH)]]));
      const [second, setSecond] = useState(drafted([[CLASH, pick(CLASH)]]));
      const common = { model, shown, copy: fresh(), presses: [] } as const;
      return (
        <>
          <button type="button" onClick={() => setFirst((memory) => later.splice(0).reduce((next, update) => update(next), memory))}>
            apply studio’s updates
          </button>
          <SessionSheet {...common} host={studio} machine={STUDIO} memory={studioMemory} onMemory={(update) => later.push(update)} />
          <SessionSheet {...common} host={loft} machine={LOFT} memory={second} onMemory={setSecond} />
        </>
      );
    }
    render(<Two />);
    const [onStudio, onLoft] = screen.getAllByRole('button', { name: /^Send/ });
    fireEvent.click(onStudio!); // its slot taken by an update not applied yet
    fireEvent.click(onLoft!);
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: 'apply studio’s updates' }));
    await act(async () => {});
    expect(loft.pressed).toHaveLength(1);
    expect(studio.pressed).toHaveLength(1);
  });

  it('reads an arrival not known so, and Send again sends that press again, never a second', async () => {
    let retry: () => void = () => {};
    const host = storeSheetHost({ outcome: () => ({ unknown: 'press-unknown-01', retry: () => new Promise((resolve) => (retry = () => resolve({ key: 'press-unknown-01' }))) }) });
    mount(() => bodyOf(TWO), { host, memory: drafted([[CLASH, pick(CLASH)]]) });
    await press(document.body, 'Send 1 answer');
    expect(within(cardOf('q4')).getByText(W.notKnown)).toBeTruthy();
    expect(button(cardOf('q4'), 'Take back')).toBeNull();
    await press(cardOf('q4'), 'Send again');
    expect(host.fixture.agained).toEqual(['press-unknown-01']);
    expect(host.pressed).toHaveLength(1);
    retry();
    await host.fixture.settled();
    await settle();
    expect(within(cardOf('q4')).getByText(W.waitingFor('studio'))).toBeTruthy();
  });
});

describe('Take back (clause 11)', () => {
  it('cancels the press while it waits, and the answer is back on its card as a draft, with no note', async () => {
    const host = mount(() => bodyOf(TWO), { memory: drafted([[CLASH, pick(CLASH)]]) });
    await press(document.body, 'Send 1 answer');
    await press(cardOf('q4'), 'Take back');
    expect(host.fixture.cancelled).toEqual([host.fixture.presses[0]!.key]);
    expect(host.pressed).toHaveLength(1); // no retract
    expect((within(cardOf('q4')).getByRole('radio', { name: new RegExp(`^${CLASH.options[0]!.label}`) }) as HTMLElement).getAttribute('aria-checked')).toBe('true');
    expect(notes()).toEqual([]);
    expect(kept.memory.acts).toEqual([]);
    expect(sendButton().textContent).toBe('Send 1 answer');
  });

  it('of a waiting Send of two answers, says first that both go back, and keeps both drafts', async () => {
    const host = mount(() => bodyOf(TWO), { memory: drafted([[CLASH, pick(CLASH)], [NOTICES, pick(NOTICES, 1)]]) });
    await press(document.body, 'Send 2 answers');
    fireEvent.click(button(cardOf('q4'), 'Take back')!);
    expect(host.fixture.cancelled).toEqual([]);
    expect(within(cardOf('q4')).getByText('This was sent with 1 other answer, which goes back with it.')).toBeTruthy();
    fireEvent.click(button(cardOf('q4'), 'Keep')!);
    expect(button(cardOf('q4'), 'Take back')).toBeTruthy();
    fireEvent.click(button(cardOf('q4'), 'Take back')!);
    await press(cardOf('q4'), 'Take back all');
    expect(host.fixture.cancelled).toEqual([host.fixture.presses[0]!.key]);
    expect([...kept.memory.drafts.keys()].sort()).toEqual(['q4', 'q5']);
    expect(sendButton().textContent).toBe('Send 2 answers');
    expect(notes()).toEqual([]);
  });

  it('of one handed, sends a retract naming the answer’s own line and not the press, which stands on its question’s card before the copy lists the answer', async () => {
    const host = mount(() => bodyOf(TWO), { memory: drafted([[CLASH, pick(CLASH)]]) });
    await press(document.body, 'Send 1 answer');
    handed(host, 0);
    await settle();
    expect(within(cardOf('q4')).getByText(W.handedTo('studio'))).toBeTruthy();
    await press(cardOf('q4'), 'Take back');
    expect(host.fixture.cancelled).toEqual([]);
    const sent = lineOf(host, 0);
    expect(host.pressed[1]!.lines).toEqual([{ v: 1, key: expect.any(String), kind: 'retract', target: sent.key, by: 'desk' }]);
    expect(pressLinesOf(host.pressed[1]!.lines, host.pressed[1]!.shown)).toEqual([{ v: 1, key: lineOf(host, 1).key, kind: 'retract', target: sent.key }]);
    expect(button(cardOf('q4'), 'Take back')).toBeNull(); // the retract is out
    expect(kept.memory.acts.find((entry) => entry.key === lineOf(host, 1).key)?.id).toBe('q4');
    // it came too late: the note names q4, whose answer the copy never listed
    host.fixture.fate(answered(host, 0, { [sent.key]: { verdict: 'applied', kind: 'answer', at: AT, id: 'q4' } }));
    host.fixture.fate(answered(host, 1, { [lineOf(host, 1).key]: { verdict: 'too-late', kind: 'retract', at: AT, target: sent.key } }));
    await settle();
    expect(notes()).toEqual([SHEET_WORDS.notes.tooLate('q4')]);
  });

  it('of one appended, whose retract succeeds before the answer’s own verdict, draws the question open again with no Take back', async () => {
    const host = mount(() => bodyOf(TWO), { memory: drafted([[CLASH, pick(CLASH)]]) });
    await press(document.body, 'Send 1 answer');
    const sent = lineOf(host, 0);
    host.fixture.fate(answered(host, 0)); // appended; the line's verdict not had yet
    await settle();
    await press(cardOf('q4'), 'Take back');
    host.fixture.fate(answered(host, 1, { [lineOf(host, 1).key]: { verdict: 'retracted', kind: 'retract', at: AT, target: sent.key } }));
    await settle();
    const q4 = cardOf('q4');
    expect(button(q4, 'Take back')).toBeNull();
    expect(button(q4, 'Edit')).toBeNull();
    expect(within(q4).getAllByRole('radio').length).toBeGreaterThan(0); // answerable again
  });

  it('works through a store’s host on an answer the copy shows queued: Take back is a retract of its key, and Edit one press of a retract and the new answer', async () => {
    const model = pinModel('answer-applied', 'before')!; // q1 queued under page-0201a001, q2 open
    const host = mount(() => bodyOf(model));
    await press(cardOf('q1'), 'Take back');
    expect(host.pressed[0]!.lines).toEqual([{ v: 1, key: expect.any(String), kind: 'retract', target: 'page-0201a001', by: 'desk' }]);
    expect(button(cardOf('q1'), 'Take back')).toBeNull();
    expect(button(cardOf('q1'), 'Edit')).toBeNull();
    cleanup();

    const edits = mount(() => bodyOf(model));
    fireEvent.click(button(cardOf('q1'), 'Edit')!);
    fireEvent.click(within(cardOf('q1')).getByRole('radio', { name: /^Passkeys/ }));
    await press(document.body, 'Send 1 answer');
    const { lines, shown } = edits.pressed[0]!;
    expect(lines.map((line) => [line.kind, line.kind === 'retract' ? line.target : line.id])).toEqual([['retract', 'page-0201a001'], ['answer', 'q1']]);
    expect(pressLinesOf(lines, shown)!.map((line) => line.bound ?? null)).toEqual([null, { id: 'q1', revision: 1, digest: digestOf('q1', 1) }]);
    expect(within(cardOf('q1')).getByText(W.waitingFor('studio'))).toBeTruthy();
    expect(within(cardOf('q1')).getByText('Passkeys')).toBeTruthy();
  });

  it('of a dismissal the copy hides whose retract’s arrival is not known, reads so on the row and sends that press again, never a second', async () => {
    const model = pinModel('stopped-queue', 'before')!; // q2 hidden under page-1601d002
    const host = mount(() => bodyOf(model), { host: storeSheetHost({ outcome: () => ({ unknown: 'press-unknown-02', retry: () => new Promise(() => {}) }) }) });
    const row = () => document.querySelector<HTMLElement>('[data-sheet-hidden="q2"]')!;
    await press(row(), 'Take back');
    expect(row().textContent).toContain(W.notKnown);
    expect(button(row(), 'Take back')).toBeNull();
    await press(row(), 'Send again');
    expect(host.fixture.agained).toEqual(['press-unknown-02']);
    expect(host.pressed).toHaveLength(1);
  });

  it('of a dismissal the copy hides, its retract’s arrival not known, says so over the dismissal’s own verdict, which the copy does not show yet', async () => {
    const model = pinModel('stopped-queue', 'before')!; // q2 hidden under page-1601d002
    const host = storeSheetHost({ outcome: () => ({ unknown: 'press-unknown-03', retry: () => new Promise(() => {}) }) });
    mount(() => bodyOf(model), { host });
    const row = () => document.querySelector<HTMLElement>('[data-sheet-hidden="q2"]')!;
    await press(row(), 'Take back');
    host.fixture.view({ fate: { key: 'press-1601', state: 'answered', at: AT, receipt: { sheet: 'appended', lines: 1 }, verdicts: { 'page-1601d002': { verdict: 'applied', kind: 'dismiss', at: AT, id: 'q2' } } }, kind: 'question', record: model.session, recorded: AT });
    await settle();
    expect(row().textContent).toContain(W.notKnown);
    expect(row().textContent).not.toContain(W.updatingFrom('studio'));
    expect(button(row(), 'Send again')).toBeTruthy();
  });

  it('of a dismissal the copy hides, is a retract of its key', async () => {
    const model = pinModel('stopped-queue', 'before')!; // q2 hidden under page-1601d002
    const host = mount(() => bodyOf(model));
    const row = () => document.querySelector<HTMLElement>('[data-sheet-hidden="q2"]')!;
    await press(row(), 'Take back');
    expect(host.pressed[0]!.lines).toEqual([{ v: 1, key: expect.any(String), kind: 'retract', target: 'page-1601d002', by: 'desk' }]);
    expect(button(row(), 'Take back')).toBeNull();
  });
});

describe('each line settled by its own verdict (clause 11)', () => {
  it('settles a Send of two whose receipt and two verdicts arrive on three reads, each line once, with no terminal entry in the body', async () => {
    let model = TWO;
    const host = mount(() => bodyOf(model), { memory: drafted([[CLASH, pick(CLASH)], [NOTICES, pick(NOTICES, 1)]]) });
    await press(document.body, 'Send 2 answers');
    const [q4, q5] = [lineOf(host, 0, 0), lineOf(host, 0, 1)];
    // the receipt: both appended, and the copy lists them queued
    host.fixture.fate(answered(host, 0));
    model = queuedOn(queuedOn(TWO, q4), q5);
    await settle();
    for (const id of ['q4', 'q5']) expect(within(cardOf(id)).getByText(SHEET_WORDS.queued)).toBeTruthy();
    expect(button(cardOf('q4'), 'Take back')).toBeTruthy();
    expect(kept.memory.acts.map((entry) => entry.state)).toEqual(['queued', 'queued']);
    // q4 applied, the copy still showing it queued: updating, with neither Take back nor Edit, and its act gone
    host.fixture.fate(answered(host, 0, { [q4.key]: { verdict: 'applied', kind: 'answer', at: AT, id: 'q4' } }));
    await settle();
    expect(within(cardOf('q4')).getByText(W.appliedUpdating('studio'))).toBeTruthy();
    expect(button(cardOf('q4'), 'Take back')).toBeNull();
    expect(button(cardOf('q4'), 'Edit')).toBeNull();
    expect(within(cardOf('q5')).getByText(SHEET_WORDS.queued)).toBeTruthy();
    expect(kept.memory.acts.map((entry) => entry.key)).toEqual([q5.key]);
    // q5 stale, the copy still showing it queued: answerable again, its draft back and the card saying why
    host.fixture.fate(answered(host, 0, { [q4.key]: { verdict: 'applied', kind: 'answer', at: AT, id: 'q4' }, [q5.key]: { verdict: 'stale', kind: 'answer', at: AT, id: 'q5', current: 2 } }));
    await settle();
    expect(within(cardOf('q5')).getByText(SHEET_WORDS.stale)).toBeTruthy();
    expect(button(cardOf('q5'), 'Take back')).toBeNull();
    expect(kept.memory.drafts.get('q5')).toEqual(pick(NOTICES, 1));
    expect(kept.memory.acts.map((entry) => [entry.key, entry.state])).toEqual([[q5.key, 'stale']]);
    await settle(); // a read again changes nothing
    expect(kept.memory.acts.map((entry) => [entry.key, entry.state])).toEqual([[q5.key, 'stale']]);
  });

  it('draws an applied line the copy shows open with no queue yet as updating, from the press’s own line', async () => {
    const host = mount(() => bodyOf(TWO), { memory: drafted([[CLASH, pick(CLASH)]]) });
    await press(document.body, 'Send 1 answer');
    host.fixture.fate(answered(host, 0, { [lineOf(host, 0).key]: { verdict: 'applied', kind: 'answer', at: AT, id: 'q4' } }));
    await settle();
    expect(within(cardOf('q4')).getByText(W.appliedUpdating('studio'))).toBeTruthy();
    expect(within(cardOf('q4')).getByText(CLASH.options[0]!.label)).toBeTruthy();
    expect(within(cardOf('q4')).queryByRole('radio')).toBeNull();
  });

  it('retires an applied line’s act at its verdict, and it stays gone through the outcome’s arrival, its leaving and the fate’s own end', async () => {
    // the pin's press-answer-applied: this page's answer to q1, queued in the copy under its press
    const before = pinModel('press-answer-applied', 'before')!;
    const after = pinModel('press-answer-applied', 'after')!; // q1's outcome pending
    const line: SheetLine = { v: 1, key: 'desk-3001a001', kind: 'answer', id: 'q1', revision: 1, picks: ['OAuth'], text: 'OAuth first; passkeys later.', by: 'desk' };
    const draft: QuestionDraft = { revision: 1, picks: ['OAuth'], text: 'OAuth first; passkeys later.', images: [] };
    const act: SentAct = { key: line.key, kind: 'answer', id: 'q1', draft, sentAt: 0, state: 'queued', note: null };
    const host = storeSheetHost();
    host.fixture.view({ fate: { key: 'press-3001', state: 'answered', at: AT, receipt: { sheet: 'appended', lines: 1 }, verdicts: {} }, kind: 'question', record: before.session, recorded: AT }, [line]);
    let model = before;
    let erased = false;
    mount(() => bodyOf(model), { host, memory: { ...EMPTY_MEMORY, acts: [act] }, presses: (all) => (erased ? [] : all) });
    expect(kept.memory.acts).toHaveLength(1);
    host.fixture.fate({ key: 'press-3001', state: 'answered', at: AT, receipt: { sheet: 'appended', lines: 1 }, verdicts: { [line.key]: { verdict: 'applied', kind: 'answer', at: AT, id: 'q1' } } });
    await settle();
    expect(kept.memory.acts).toEqual([]);
    expect(within(cardOf('q1')).getByText(W.appliedUpdating('studio'))).toBeTruthy();
    model = after; // the outcome arrives
    await settle();
    expect(kept.memory.acts).toEqual([]);
    expect(document.querySelector('[data-sheet-question="q1"]')).toBeNull();
    model = { ...after, pending: [] }; // and leaves
    await settle();
    erased = true; // the hub erases the answered press
    await settle();
    expect(kept.memory.acts).toEqual([]);
    expect(notes()).toEqual([]);
  });

  it('reads a closed line with F4’s words, naming the question it was to once it is gone; a retracted one is forgotten', async () => {
    let model = sheetOf([CLASH, NOTICES]);
    const host = mount(() => bodyOf(model), { memory: drafted([[CLASH, pick(CLASH)], [NOTICES, pick(NOTICES)]]) });
    await press(document.body, 'Send 2 answers');
    const [q4, q5] = [lineOf(host, 0, 0), lineOf(host, 0, 1)];
    host.fixture.fate(answered(host, 0, { [q4.key]: { verdict: 'closed', kind: 'answer', at: AT, id: 'q4', how: 'answered' }, [q5.key]: { verdict: 'retracted', kind: 'answer', at: AT, id: 'q5' } }));
    model = sheetOf([NOTICES]); // q4 answered elsewhere and gone
    await settle();
    expect(notes()).toEqual([`${W.notApplied.closed('studio')}Clash rule → ${CLASH.options[0]!.label}`]);
    expect(kept.memory.acts.map((entry) => entry.key)).toEqual([q4.key]);
    // closed by the person, it stays closed while the hub still holds the verdict
    fireEvent.click(within(document.querySelector<HTMLElement>(`[data-sheet-note="${q4.key}"]`)!).getByRole('button', { name: 'Close' }));
    await settle();
    expect(notes()).toEqual([]);
  });

  it('reads a closed line the copy still shows queued with F4’s words, the card offering neither Take back nor Edit on it', async () => {
    const model = pinModel('answer-applied', 'before')!; // q1 queued under page-0201a001, sent from another page
    const host = storeSheetHost();
    host.fixture.view({ fate: { key: 'press-0201', state: 'answered', at: AT, receipt: { sheet: 'appended', lines: 1 }, verdicts: { 'page-0201a001': { verdict: 'closed', kind: 'answer', at: AT, id: 'q1', how: 'answered' } } }, kind: 'question', record: model.session, recorded: AT });
    mount(() => bodyOf(model), { host });
    expect(notes()).toEqual([`${W.notApplied.closed('studio')}`]);
    expect(button(cardOf('q1'), 'Take back')).toBeNull();
    expect(button(cardOf('q1'), 'Edit')).toBeNull();
  });
});

describe('a press that appended nothing (clause 11, KS12)', () => {
  type End = [string, Answered | ((key: string) => Answered), string | null];
  const ended = (fields: Record<string, unknown>) => (key: string) => ({ key, state: 'answered', at: AT, ...fields }) as Answered;
  const cases: End[] = [
    ['a receipt `none`', ended({ receipt: { sheet: 'none' }, verdicts: {} }), W.notApplied.none('studio')],
    ['a receipt `fell-back`', ended({ receipt: { sheet: 'fell-back', fallback: { why: 'asked' } }, verdicts: {} }), W.notApplied['fell-back']],
    ['a receipt this build cannot read', ended({ receipt: { sheet: 'later' }, verdicts: {} }), W.notApplied.unreadable('studio')],
    ...PRESS_REFUSALS.map((refusal): End => [`a refusal \`${refusal}\``, ended({ refusal }), refusal === 'malformed' || refusal === 'not-here' ? W.notApplied.unread('studio') : W.notApplied[refusal]('studio')]),
    ['a refusal `switched-off` of a record no longer shared', ended({ refusal: 'switched-off', detail: 'no-record' }), W.notApplied['no-record']('studio')],
    ...PRESS_ENDS.map((end): End => [`the hub’s \`${end}\``, ended({ end }), end === 'cancelled' ? null : end === 'expired' ? W.notApplied['too-old']('studio') : W.notApplied['machine-gone']('studio')]),
  ];

  it.each(cases)('reads %s as H4’s table says, both drafts kept on their cards', async (_what, fate, words) => {
    const host = mount(() => bodyOf(TWO), { memory: drafted([[CLASH, pick(CLASH)], [NOTICES, pick(NOTICES)]]) });
    await press(document.body, 'Send 2 answers');
    host.fixture.fate(typeof fate === 'function' ? fate(host.fixture.presses[0]!.key) : fate);
    await settle();
    expect(notes()).toEqual(words === null ? [] : [words]); // one note for the Send
    expect([...kept.memory.drafts.keys()].sort()).toEqual(['q4', 'q5']);
    expect(within(cardOf('q4')).queryByText(W.waitingFor('studio'))).toBeNull();
    expect(sendButton().textContent).toBe('Send 2 answers');
    await settle();
    expect(notes()).toEqual(words === null ? [] : [words]);
  });

  it('keeps the answer on its note, under its question’s header, where the copy without the question is read before the press’s fell-back receipt', async () => {
    let model = TWO;
    const host = mount(() => bodyOf(model), { memory: drafted([[CLASH, pick(CLASH)]]) });
    await press(document.body, 'Send 1 answer');
    model = sheetOf([NOTICES, FIXTURE]); // q4 withdrawn, read first
    await settle();
    expect(document.querySelector('[data-sheet-question="q4"]')).toBeNull();
    host.fixture.fate(answered(host, 0, {}, { sheet: 'fell-back', fallback: { why: 'asked' } })); // the receipt, on a later read
    await settle();
    expect(notes()).toEqual([`${W.notApplied['fell-back']}Clash rule → ${CLASH.options[0]!.label}`]);
    expect(document.querySelector('[data-sheet-successor]')).toBeNull(); // the receipt names no successor: nothing to open
  });

  it('links the session the conversation moved on to where the fell-back receipt names it', async () => {
    const successor = '5eed0000-0000-4000-8000-0000000000ab';
    const host = mount(() => bodyOf(TWO), { memory: drafted([[CLASH, pick(CLASH)]]) });
    await press(document.body, 'Send 1 answer');
    host.fixture.fate(answered(host, 0, {}, { sheet: 'fell-back', fallback: { why: 'today', successor } }));
    await settle();
    expect(notes()).toEqual([`${W.notApplied['fell-back']}${W.movedOn}`]);
    const link = document.querySelector<HTMLAnchorElement>('[data-sheet-successor]')!;
    expect(link.getAttribute('href')).toBe(hrefOf(successor));
    expect(link.textContent).toBe(W.movedOn);
  });

  it.each([
    ['a receipt this build cannot read that carries a successor-shaped field', { sheet: 'later', fallback: { why: 'today', successor: '5eed0000-0000-4000-8000-0000000000ab' } }],
    ['a receipt `none` that carries one', { sheet: 'none', fallback: { why: 'today', successor: '5eed0000-0000-4000-8000-0000000000ab' } }],
    ['a fell-back receipt whose successor is no sheet’s session', { sheet: 'fell-back', fallback: { why: 'today', successor: '../elsewhere' } }],
  ])('links nothing for %s', async (_what, receipt) => {
    const host = mount(() => bodyOf(TWO), { memory: drafted([[CLASH, pick(CLASH)]]) });
    await press(document.body, 'Send 1 answer');
    host.fixture.fate(answered(host, 0, {}, receipt));
    await settle();
    expect(notes()).toHaveLength(1);
    expect(document.querySelector('[data-sheet-successor]')).toBeNull();
  });
});

describe('a page that did not make the press (clause 14 on a sheet, S7)', () => {
  it('draws an open press with lines as any, its question’s waiting line and Take back, which cancels it', async () => {
    const host = storeSheetHost();
    const line: SheetLine = { v: 1, key: 'desk-0099a001', kind: 'answer', id: 'q4', revision: 1, picks: [CLASH.options[1]!.label], by: 'desk' };
    host.fixture.summary({ key: 'press-0099', kind: 'question', record: TWO.session, recorded: AT, state: 'waiting', parts: 0 }, [line]);
    mount(() => bodyOf(TWO), { host });
    expect(within(cardOf('q4')).getByText(W.waitingFor('studio'))).toBeTruthy();
    await press(cardOf('q4'), 'Take back');
    expect(host.fixture.cancelled).toEqual(['press-0099']);
  });

  it('draws a verdict of a press with no lines as a note at the sheet’s head: closed naming its question, a too-late Take back as another page’s', async () => {
    const host = storeSheetHost();
    host.fixture.view({ fate: { key: 'press-0098', state: 'answered', at: AT, receipt: { sheet: 'appended', lines: 2 }, verdicts: { 'desk-0098a001': { verdict: 'closed', kind: 'answer', at: AT, id: 'q9', how: 'answered' }, 'desk-0098r002': { verdict: 'too-late', kind: 'retract', at: AT, target: 'desk-0097a001' }, 'desk-0098a003': { verdict: 'applied', kind: 'answer', at: AT, id: 'q8' } } }, kind: 'question', record: TWO.session, recorded: AT });
    mount(() => bodyOf(TWO), { host });
    expect(notes()).toEqual([`${W.notApplied.closed('studio')}q9`, W.notApplied.tooLateElsewhere]);
    fireEvent.click(within(document.querySelector<HTMLElement>('[data-sheet-note="desk-0098a001"]')!).getByRole('button', { name: 'Close' }));
    await settle();
    await settle();
    expect(notes()).toEqual([W.notApplied.tooLateElsewhere]);
  });

  it('names the question a too-late Take back targets where a press’s lines hold that line', async () => {
    const host = storeSheetHost();
    host.fixture.view({ fate: { key: 'press-0097', state: 'answered', at: AT, receipt: { sheet: 'appended', lines: 1 }, verdicts: { 'desk-0097a001': { verdict: 'applied', kind: 'answer', at: AT, id: 'q7' } } }, kind: 'question', record: TWO.session, recorded: AT }, [{ v: 1, key: 'desk-0097a001', kind: 'answer', id: 'q7', revision: 1, picks: ['Keep both'], by: 'desk' }]);
    host.fixture.view({ fate: { key: 'press-0098', state: 'answered', at: AT, receipt: { sheet: 'appended', lines: 1 }, verdicts: { 'desk-0098r002': { verdict: 'too-late', kind: 'retract', at: AT, target: 'desk-0097a001' } } }, kind: 'question', record: TWO.session, recorded: AT });
    mount(() => bodyOf(TWO), { host });
    expect(notes()).toEqual([SHEET_WORDS.notes.tooLate('q7')]);
  });
});

describe('a verdict of a press this page did not make, read from itself (M4)', () => {
  it('marks a question whose answer another page sent stale, once: the person’s edit clears the mark and it does not come back', async () => {
    const host = storeSheetHost();
    host.fixture.view({ fate: { key: 'press-0096', state: 'answered', at: AT, receipt: { sheet: 'appended', lines: 1 }, verdicts: { 'desk-0096a001': { verdict: 'stale', kind: 'answer', at: AT, id: 'q4', current: 2 } } }, kind: 'question', record: TWO.session, recorded: AT });
    const revised = sheetOf([{ ...CLASH, revision: 2, handle: 'q4@2' }, NOTICES, FIXTURE]); // the page opens on the newer revision
    mount(() => bodyOf(revised), { host });
    expect(within(cardOf('q4')).getByText(SHEET_WORDS.stale)).toBeTruthy();
    fireEvent.click(within(cardOf('q4')).getByRole('radio', { name: new RegExp(`^${CLASH.options[1]!.label}`) }));
    await settle();
    await settle();
    expect(within(cardOf('q4')).queryByText(SHEET_WORDS.stale)).toBeNull();
    expect(kept.memory.acts).toEqual([]);
  });

  it('draws an applied line the copy shows open with no queue yet as updating where the host holds no lines, with no answer to offer', async () => {
    const host = storeSheetHost();
    host.fixture.view({ fate: { key: 'press-0095', state: 'answered', at: AT, receipt: { sheet: 'appended', lines: 1 }, verdicts: { 'desk-0095a001': { verdict: 'applied', kind: 'answer', at: AT, id: 'q4' } } }, kind: 'question', record: TWO.session, recorded: AT }, null);
    mount(() => bodyOf(TWO), { host, memory: drafted([[CLASH, pick(CLASH)]]) });
    const q4 = cardOf('q4');
    expect(within(q4).getByText(W.appliedUpdating('studio'))).toBeTruthy();
    expect(within(q4).queryByRole('radio')).toBeNull();
    expect(within(q4).queryByRole('textbox')).toBeNull();
    expect(button(q4, 'Take back')).toBeNull();
    expect(button(q4, 'Edit')).toBeNull();
    expect(sendButton().textContent).toBe('Send'); // the draft it stands over is not sent
  });
});

describe('what a part takes (clause 11, S14)', () => {
  const offers = async (part: PartCopy) => {
    const model = pinModel('answer-applied', 'before')!;
    const host = mount(() => bodyOf(model), { copy: part, memory: drafted([[model.open[1]!, pick(model.open[1]!)]]) });
    const image = new File([new Uint8Array([1, 2, 3])], 'a.png', { type: 'image/png' });
    fireEvent.paste(within(cardOf('q2')).getByRole('textbox'), { clipboardData: { files: [image], types: ['Files'] } });
    // a part that takes a press uploads the picture; one that takes none refuses the paste before anything is read
    if (sheetTakes(part).takes) await waitFor(() => expect(host.images).toHaveLength(1));
    await settle();
    const found = { send: screen.queryByRole('button', { name: /^Send/ }) !== null, dismiss: button(cardOf('q2'), 'Dismiss') !== null, takeBack: button(cardOf('q1'), 'Take back') !== null, paste: host.images.length > 0 };
    cleanup();
    return found;
  };

  it('offers Send, Dismiss, Take back and a paste with a door of set 4 or one not known, and none with a set of 3, or a part off or read-only', async () => {
    for (const set of [4, null]) expect(await offers(fresh({ set }))).toEqual({ send: true, dismiss: true, takeBack: true, paste: true });
    for (const part of [fresh({ set: 3 }), fresh({ on: false }), fresh({ readOnly: true })]) expect(await offers(part)).toEqual({ send: false, dismiss: false, takeBack: false, paste: false });
  });

  it('names a pasted picture as a press names it, by the SHA-256 of its bytes, and sends it on the answer', async () => {
    const model = pinModel('answer-applied', 'before')!;
    const host = mount(() => bodyOf(model), { memory: drafted([[model.open[1]!, pick(model.open[1]!)]]) });
    fireEvent.paste(within(cardOf('q2')).getByRole('textbox'), { clipboardData: { files: [new File([new Uint8Array([1, 2, 3])], 'a.png', { type: 'image/png' })], types: ['Files'] } });
    const named = pressUploadName('039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81', 'image/png'); // the SHA-256 of 01 02 03
    await waitFor(() => expect(kept.memory.drafts.get('q2')?.images).toEqual([named]));
    await settle();
    await press(document.body, 'Send 1 answer');
    expect(host.pressed[0]!.lines[0]!.images).toEqual([named]);
  });
});

describe('C9’s frame on a store’s host', () => {
  it('runs an option’s HTML preview in a frame the host mints', async () => {
    const PAGE = '<p id="mock">Direction A</p>';
    const question: SheetQuestion = { ...FIXTURE, id: 'q8', handle: 'q8', options: [{ label: 'Sidebar', recommended: true, preview: PAGE, previewFormat: 'html' }, { label: 'Tabs' }] };
    const host = mount(() => bodyOf(sheetOf([question])), { host: storeSheetHost({ frame: true }) });
    await waitFor(() => expect(host.frames).toHaveLength(1));
    expect(host.frames[0]!.document).toContain('Direction A');
    // the frame's url is minted before the preview renders with it: the src is read once React has drawn it (two CI
    // sightings read it undefined right after host.frames filled, 2026-12-13 and 2026-12-17)
    await waitFor(() => expect(document.querySelector('[data-sheet-preview] iframe')?.getAttribute('src')).toBe(host.frames[0]!.url));
    expect(screen.queryByText(SHEET_WORDS.notRun)).toBeNull();
  });
});
