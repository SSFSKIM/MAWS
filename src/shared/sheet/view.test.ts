// The remote view of a sheet (the question sheet's C6.1, docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md
// §P1; M1): its items in one order and none of the history, cut into pages by encoded size with no item split and a stub
// for an item too large for one, held by a surface only as a whole cut, made back into a model the components take, and
// a Send that leaves a stub's question out.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SheetCardsBodySchema, cardsItems } from './cards';
import { SheetModelSchema, SheetOutcomeSchema, SheetQuestionSchema, SheetStateSchema, isHtmlPreview, type SheetModel, type SheetOutcome, type SheetQuestion } from './model';
import { modelOf } from './read';
import {
  RemoteSheetBodySchema,
  SHEET_VIEW_PAGE_BYTES,
  SheetViewItemSchema,
  SheetViewPageSchema,
  cutPages,
  modelOfView,
  takePage,
  viewItems,
  withdrawnOf,
  type HeldPages,
  type SheetViewItem,
  type SheetViewPage,
  type SheetViewWhole,
} from './view';
import { sendOf, type QuestionDraft } from './words';

const FIXTURES = join(__dirname, '../../../test/fixtures/sheet/set/fixtures');
const show = (name: string, side: 'before' | 'after' = 'before'): SheetModel => SheetModelSchema.parse(JSON.parse(readFileSync(join(FIXTURES, name, `show.${side}.json`), 'utf8')));
const encoded = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;
const parts = (items: readonly SheetViewItem[]) =>
  items.map((item) => (item.part === 'stub' ? `stub:${item.of}:${item.id}` : item.part === 'open' ? `open:${item.question.id}` : item.part === 'pending' ? `pending:${item.outcome.id}` : item.part === 'hidden' ? `hidden:${item.hidden.id}` : `sent:${item.sent.key}`));
const pageOf = (whole: Pick<SheetViewPage, 'cut' | 'pages'>, page: number, items: SheetViewItem[], door: SheetViewPage['door'] = { known: false }): SheetViewPage => ({ v: 1, session: SESSION, exists: true, seq: 4, page, items, door, ...whole });

const SESSION = '5eed0000-0000-4000-8000-000000000016';
const STOPPED = show('stopped-queue'); // q1 open with a queued answer, q3 open, q2 hidden, a queued retract, q4 pending and closed

// A question and an outcome of the fixture's shapes with the given words, for the size cases
const question = (id: string, words: Partial<SheetQuestion> = {}): SheetQuestion => ({ ...STOPPED.open[1]!, id, handle: id, ...words });
const outcomeOf = (key: string, id: string, words: Partial<SheetOutcome> = {}): SheetOutcome => ({ ...STOPPED.pending[0]!, key, id, ...words }) as SheetOutcome;

describe('viewItems', () => {
  it('lists the pending outcomes, the hidden questions, the queued lines and the open questions, in that order and the model’s', () => {
    expect(parts(viewItems(STOPPED))).toEqual(['pending:q4', 'hidden:q2', 'sent:page-1601a001', 'sent:page-1601d002', 'sent:page-1601a003', 'sent:page-1601r004', 'open:q1', 'open:q3']);
    const queued = viewItems(STOPPED).flatMap((item) => (item.part === 'sent' ? [item.sent] : []));
    expect(queued.every((sent) => sent.state === 'queued')).toBe(true); // no entry with a verdict
    expect(queued).toContainEqual({ key: 'page-1601r004', kind: 'retract', state: 'queued', target: 'page-1601a003' }); // a queued retraction
    expect(JSON.stringify(viewItems(STOPPED))).not.toContain('"receipt"'); // nothing of `closed`
    const open = viewItems(STOPPED).find((item) => item.part === 'open');
    expect(open).toEqual({ part: 'open', question: STOPPED.open[0] }); // with its queued answer on it
  });

  it('holds every item of every fixture to the wire’s schema', () => {
    for (const name of ['stopped-queue', 'batch', 'delivered-mixed', 'references', 'retract-too-late', 'imported-legacy']) {
      for (const side of ['before', 'after'] as const) {
        const raw = JSON.parse(readFileSync(join(FIXTURES, name, `show.${side}.json`), 'utf8')) as SheetModel | null;
        if (raw === null) continue;
        for (const item of viewItems(SheetModelSchema.parse(raw))) expect(SheetViewItemSchema.safeParse(item).success, `${name} ${side} ${item.part}`).toBe(true);
      }
    }
  });
});

describe('cutPages', () => {
  it('answers one empty page for no items, and a real sheet in one page', () => {
    expect(cutPages([])).toEqual([[]]);
    expect(cutPages(viewItems(STOPPED))).toEqual([viewItems(STOPPED)]);
  });

  it('fills each page greedily to the bound, never splits an item, and keeps the order', () => {
    const big = (id: string): SheetViewItem => ({ part: 'open', question: question(id, { question: 'w'.repeat(6000) }) });
    const items = [big('q11'), ...viewItems(STOPPED), big('q12'), big('q13'), ...viewItems(STOPPED).slice(0, 3)];
    const bound = Math.max(...items.map(encoded)) + 4096 + 2; // every item fits a page alone
    const pages = cutPages(items, bound);
    expect(pages.length).toBeGreaterThan(1);
    expect(pages.flat()).toEqual(items);
    for (const [i, page] of pages.entries()) {
      expect(encoded(page), `page ${i}`).toBeLessThanOrEqual(bound);
      const next = pages[i + 1]?.[0];
      if (next !== undefined) expect(encoded([...page, next]), `page ${i} took no more than it could`).toBeGreaterThan(bound);
    }
  });

  it('replaces an open question or a pending outcome too large for a page by its stub, under 4 KiB, and places the items after it', () => {
    const big = question('q7', { question: 'w'.repeat(SHEET_VIEW_PAGE_BYTES), header: 'h'.repeat(200), asker: { agentId: 'agent-7', name: 'n'.repeat(500), role: 'extra' }, callId: 'c'.repeat(1000) });
    const wide = outcomeOf('page-wide0001', 'q8', { question: { ...STOPPED.pending[0]!.question, options: Array.from({ length: 4000 }, (_, n) => `${n}`.padEnd(200, 'o')) } });
    const items: SheetViewItem[] = [{ part: 'pending', outcome: wide }, { part: 'pending', outcome: STOPPED.pending[0]! }, { part: 'open', question: big }, { part: 'open', question: STOPPED.open[1]! }];
    const pages = cutPages(items);
    expect(pages).toHaveLength(1);
    expect(parts(pages[0]!)).toEqual(['stub:pending:q8', 'pending:q4', 'stub:open:q7', 'open:q3']);
    const [pending, , open] = pages[0]!;
    expect(open).toEqual({ part: 'stub', of: 'open', id: 'q7', revision: 1, handle: 'q7', header: 'h'.repeat(60), asker: { agentId: 'agent-7', name: 'n'.repeat(200) }, askedAt: big.askedAt, callId: 'c'.repeat(256), multiSelect: false });
    expect(pending).toEqual({
      part: 'stub', of: 'pending', key: 'page-wide0001', id: 'q8', revision: 1, kind: 'answer', by: 'page', at: wide.at, acceptedAt: wide.acceptedAt, recipient: { agentId: 'a1b2c3' }, taken: true, acrossStop: false,
      header: 'Cache key', asker: { agentId: 'a1b2c3', name: 'reviewer' }, askedAt: wide.question.askedAt, multiSelect: false,
    });
    for (const stub of [open, pending]) {
      expect(encoded(stub)).toBeLessThan(4096);
      expect(SheetViewItemSchema.safeParse(stub).success).toBe(true);
    }
  });

  it('holds a stub under 4 KiB at every bound when its strings are control characters, six bytes each', () => {
    const control = '\u0001';
    const big = question('q9', { question: 'w'.repeat(SHEET_VIEW_PAGE_BYTES), header: control.repeat(60), asker: { agentId: control.repeat(128), name: control.repeat(200) }, callId: control.repeat(256) });
    const [stub] = cutPages([{ part: 'open', question: big }])[0]!;
    expect(stub).toMatchObject({ part: 'stub', id: 'q9' });
    expect(encoded(stub)).toBeLessThan(4096);
    expect(SheetViewItemSchema.safeParse(stub).success).toBe(true);
  });
});

describe('takePage', () => {
  const items = viewItems(STOPPED);
  const cut = { cut: 'a'.repeat(32), pages: 2 };
  const other = { cut: 'b'.repeat(32), pages: 2 };
  const [first, second] = [pageOf(cut, 0, items.slice(0, 4)), pageOf(cut, 1, items.slice(4))];

  it('answers no whole for page 0 of two, and the whole once both are held, its door, seq and existence page 0’s', () => {
    const one = takePage(null, first);
    expect(one.whole).toBeNull();
    const two = takePage(one.held, { ...second, door: { known: true, available: true }, seq: 9 });
    expect(two.whole).toEqual({ session: SESSION, exists: true, seq: 4, cut: cut.cut, items, door: { known: false } } satisfies SheetViewWhole);
  });

  it('drops a page of another cut but its page 0, which starts again; a page read again takes its place', () => {
    let held: HeldPages = takePage(null, first).held;
    const stray = takePage(held, pageOf(other, 1, []));
    expect(stray.whole).toBeNull();
    expect(stray.held).toBe(held);
    const fresh = takePage(held, pageOf(other, 0, items.slice(0, 1)));
    expect(fresh.whole).toBeNull();
    expect(fresh.held?.cut).toBe(other.cut);
    expect(takePage(fresh.held, second).whole).toBeNull(); // the old cut's page 1 is not this holding's
    held = takePage(fresh.held, pageOf(other, 1, items.slice(1))).held;
    const again = takePage(held, pageOf(other, 0, items.slice(0, 1), { known: true, available: true }));
    expect(again.whole).toMatchObject({ cut: other.cut, items, door: { known: true, available: true } });
    expect(takePage(null, second)).toEqual({ held: null, whole: null }); // nothing held, not page 0
  });

  it('takes a page past the cut’s end as nothing, and holds the wire’s shape', () => {
    const held = takePage(null, first).held;
    expect(takePage(held, pageOf(cut, 5, [])).whole).toBeNull();
    expect(SheetViewPageSchema.safeParse({ ...first, session: SESSION }).success).toBe(true);
    expect(SheetViewPageSchema.safeParse({ ...first, cut: 'not-hex' }).success).toBe(false);
  });
});

describe('modelOfView', () => {
  const whole = (items: SheetViewItem[], exists = true): SheetViewWhole => ({ session: STOPPED.session, exists, seq: STOPPED.seq, cut: 'c'.repeat(32), items, door: { known: false } });

  it('answers the model less its closed questions and verdicts for a view with no lookup, and none for no sheet', () => {
    const made = modelOfView(whole(viewItems(STOPPED)))!;
    expect(made.model).toEqual({ ...STOPPED, sent: STOPPED.sent.filter((sent) => sent.state === 'queued'), closed: {} });
    expect([...made.tooLarge.questions, ...made.tooLarge.outcomes]).toEqual([]);
    expect(modelOfView(whole([], false))).toBeNull();
  });

  it('puts what a lookup said before the view’s queued lines, and its closings in `closed`', () => {
    const known = { sent: STOPPED.sent.filter((sent) => sent.state !== 'queued'), closed: STOPPED.closed };
    expect(modelOfView(whole(viewItems(STOPPED)), known)!.model).toEqual(STOPPED);
  });

  it('stands a stub in `open` or `pending` at its place, as a question and an outcome their schemas take, named only by `tooLarge`', () => {
    const answerStub = cutPages([{ part: 'pending', outcome: outcomeOf('page-big00001', 'q8', { text: 'x'.repeat(20000), picks: Array.from({ length: 4000 }, (_, n) => `${n}`.padEnd(200, 'p')) } as Partial<SheetOutcome>) }])[0]![0]!;
    const dismissal = { ...STOPPED.pending[0]!, kind: 'dismiss' as const, key: 'page-big00002', id: 'q9', question: { ...STOPPED.pending[0]!.question, options: Array.from({ length: 4000 }, (_, n) => `${n}`.padEnd(200, 'd')) } };
    const dismissStub = cutPages([{ part: 'pending', outcome: dismissal as SheetOutcome }])[0]![0]!;
    const openStub = cutPages([{ part: 'open', question: question('q7', { question: 'w'.repeat(SHEET_VIEW_PAGE_BYTES) }) }])[0]![0]!;
    expect([answerStub, dismissStub, openStub].map((item) => item.part)).toEqual(['stub', 'stub', 'stub']);
    const items = [answerStub, ...viewItems(STOPPED).slice(0, 1), dismissStub, ...viewItems(STOPPED).slice(1), openStub];
    const made = modelOfView(whole(items))!;
    expect(SheetModelSchema.safeParse(made.model).success).toBe(true);
    expect(made.model.pending.map((outcome) => outcome.key)).toEqual(['page-big00001', 'page-1601a000', 'page-big00002']);
    expect(made.model.open.map((q) => q.id)).toEqual(['q1', 'q3', 'q7']);
    for (const outcome of [made.model.pending[0], made.model.pending[2]]) expect(SheetOutcomeSchema.safeParse(outcome).success).toBe(true);
    expect(SheetQuestionSchema.safeParse(made.model.open[2]).success).toBe(true);
    expect(made.model.pending[0]).toMatchObject({ kind: 'answer', picks: [], text: '', images: [], places: [], question: { question: '', options: [], multiSelect: false } });
    expect(made.model.pending[2]).toMatchObject({ kind: 'dismiss', key: 'page-big00002' });
    expect(made.model.open[2]).toMatchObject({ id: 'q7', question: '', options: [], references: [], callId: STOPPED.open[1]!.callId });
    expect(made.tooLarge).toEqual({ questions: new Set(['q7']), outcomes: new Set(['page-big00001', 'page-big00002']) });
    // nothing of a question or an outcome says it is a stub: only `tooLarge` does
    const fields = (value: object) => Object.keys(value).sort();
    expect(fields(made.model.open[2]!)).toEqual(fields(question('q7')).filter((field) => field !== 'context' && field !== 'importedFrom'));
  });

  // C6.2 parses a page with these schemas: a stub past a bound `stubOf` cuts to would stand as an outcome the model refuses
  it('takes a stub only with its strings at the bounds they are cut to, and every stub it takes stands in a model the model’s schema takes', () => {
    const agent = { agentId: 'a'.repeat(128), name: 'n'.repeat(200) };
    const pendingOf = STOPPED.pending[0]!;
    const open = { part: 'stub', of: 'open', id: 'q7', revision: 1, handle: 'q7', header: 'h'.repeat(60), asker: agent, askedAt: pendingOf.question.askedAt, callId: 'c'.repeat(256), multiSelect: false } as const;
    const pending = {
      part: 'stub', of: 'pending', key: 'page-big00001', id: 'q8', revision: 1, kind: 'answer', by: 'page', at: pendingOf.at, acceptedAt: pendingOf.acceptedAt, recipient: { agentId: 'r'.repeat(128) }, taken: false, acrossStop: false,
      header: 'h'.repeat(60), asker: agent, askedAt: pendingOf.question.askedAt, multiSelect: false,
    } as const;
    for (const stub of [open, pending]) expect(SheetViewItemSchema.safeParse(stub).success).toBe(true);
    expect(SheetModelSchema.safeParse(modelOfView(whole([open, pending]))!.model).success).toBe(true);
    const past = [
      { ...open, header: 'h'.repeat(61) },
      { ...open, asker: { ...agent, name: 'n'.repeat(201) } },
      { ...open, asker: { ...agent, agentId: 'a'.repeat(129) } },
      { ...open, callId: 'c'.repeat(257) },
      { ...pending, header: 'h'.repeat(61) },
      { ...pending, asker: { ...agent, name: 'n'.repeat(201) } },
      { ...pending, asker: { ...agent, agentId: 'a'.repeat(129) } },
      { ...pending, recipient: { agentId: 'r'.repeat(129) } },
    ];
    past.forEach((stub, n) => expect(SheetViewItemSchema.safeParse(stub).success, `case ${n}`).toBe(false));
    // what each of the pending ones would have made, had the view taken it
    past.slice(4).forEach((stub, n) => expect(SheetModelSchema.safeParse(modelOfView(whole([stub]))!.model).success, `case ${n + 4}`).toBe(false));
    // a bound counts code points, not UTF-16 units
    expect(SheetViewItemSchema.safeParse({ ...open, header: '\u{1F600}'.repeat(60) }).success).toBe(true);
  });
});

// The branch review: a view holds no closed history, but the questions a fallback withdrew are what a sheet that fell
// back still says, so page 0 lists them, bounded, and the model of the view holds them as withdrawn closings
describe('the questions a fallback withdrew', () => {
  const FELL = show('fallback-asked', 'after');
  const whole = (withdrawn?: SheetViewWhole['withdrawn']): SheetViewWhole => ({ session: FELL.session, exists: true, seq: FELL.seq, cut: 'c'.repeat(32), items: [], door: { known: false }, ...(withdrawn === undefined ? {} : { withdrawn }) });

  it('lists each by its id, revision, time and header, in the record’s order; no other closing', () => {
    expect(withdrawnOf(FELL)).toEqual([{ id: 'q1', revision: 1, at: '2026-11-23T10:00:00.000Z', header: 'Auth method' }]);
    expect(withdrawnOf(STOPPED)).toEqual([]);
  });

  it('lists at most 200, each header cut to 60', () => {
    const closed = Object.fromEntries(Array.from({ length: 250 }, (_, i) => [`q${i + 1}`, { ...FELL.closed.q1!, header: 'h'.repeat(100) }]));
    const listed = withdrawnOf({ ...FELL, closed });
    expect(listed).toHaveLength(200);
    expect(listed[0]).toEqual({ id: 'q1', revision: 1, at: '2026-11-23T10:00:00.000Z', header: 'h'.repeat(60) });
    expect(encoded(listed)).toBeLessThan(64 * 1024);
  });

  it('carries page 0’s list into the whole, and the model holds each as a withdrawn closing, a lookup’s closing over it', () => {
    const listed = withdrawnOf(FELL);
    const one = takePage(null, { ...pageOf({ cut: 'a'.repeat(32), pages: 2 }, 0, []), withdrawn: listed });
    expect(takePage(one.held, pageOf({ cut: 'a'.repeat(32), pages: 2 }, 1, [])).whole?.withdrawn).toEqual(listed);
    const model = modelOfView(whole(listed))!.model;
    expect(model.closed).toEqual({ q1: { how: 'withdrawn', reason: 'moved', at: '2026-11-23T10:00:00.000Z', revision: 1, asker: 'main', header: 'Auth method' } });
    expect(SheetModelSchema.safeParse(model).success).toBe(true);
    expect(modelOfView(whole(listed), { sent: [], closed: { q1: FELL.closed.q1! } })!.model.closed).toEqual({ q1: FELL.closed.q1 });
    expect(modelOfView(whole())!.model.closed).toEqual({});
  });
});

describe('a remote body', () => {
  it('is a body as the machine answers it, or too large to send', () => {
    for (const body of [{ kind: 'text', text: 'a' }, { kind: 'gone' }, { kind: 'too-large' }, { kind: 'image', mediaType: 'image/png', data: '' }]) expect(RemoteSheetBodySchema.safeParse(body).success, body.kind).toBe(true);
    expect(RemoteSheetBodySchema.safeParse({ kind: 'too-large', bytes: 1 }).success).toBe(false);
  });
});

// N16: a question sent as a stub gives no line of a Send, and is neither among its questions nor counted as left
describe('sendOf, skipping a stub’s question', () => {
  const draft = (revision: number, text: string): QuestionDraft => ({ revision, picks: [], text, images: [] });
  const open = [question('q3'), question('q5')];
  const drafts = new Map([
    ['q3', draft(1, 'first')],
    ['q5', draft(1, 'second')],
  ]);
  let n = 0;
  const key = () => `maws-skip-${String((n += 1)).padStart(4, '0')}`;

  it('builds the other cards’ lines alone, with the default as before', () => {
    expect(sendOf(open, drafts, 'maws', key, new Set(['q3']))).toMatchObject({ lines: [{ kind: 'answer', id: 'q5', text: 'second' }], ids: ['q5'], left: 0 });
    expect(sendOf(open, drafts, 'maws', key).ids).toEqual(['q3', 'q5']);
    expect(sendOf(open, drafts, 'maws', key, new Set(['q3', 'q5']))).toEqual({ lines: [], ids: [], left: 0 });
  });
});

// The question sheet's C9, M3 (its MAWS plan's §I6 rows 18 and 19; L11): an option's HTML marker crosses each wire a
// question takes as a build before Track H sends it. Track H changes no reader, so that build's `modelOf` is this one's: it
// copies the stored option whole. Its model (`sheet.read`, row 18), its view's page (another Mac, row 19) and the phone's
// cards each parse to what was sent, the marker among it, and the question made back from the view is one whose preview
// this build frames.
describe('an option’s HTML marker on each wire', () => {
  const MOCKUP = '<!doctype html>\n<html><head><title>A mockup</title></head><body><p id="m">Direction A</p><script>document.title = "ran";</script></body></html>\n';
  const record = join(FIXTURES, 'two-surfaces', 'before', 'sheet', '5eed0000-0000-4000-8000-000000000004');
  const stored = JSON.parse(readFileSync(join(record, 'state.json'), 'utf8')) as { questions: Record<string, unknown>[] };
  const marked = {
    ...stored.questions[0],
    options: [
      { label: 'Sidebar', recommended: true, preview: MOCKUP, previewFormat: 'html' },
      { label: 'Tabs', preview: 'Tabs, as **Markdown**.' },
    ],
  };
  const sent = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T; // as the wire carries it
  const model = sent(modelOf(SheetStateSchema.parse({ ...stored, questions: [marked] }), new Uint8Array(), () => false));

  it('is in the model as stored, and the model’s schema keeps it as sent (row 18)', () => {
    expect(model.open[0]!.options[0]).toEqual({ label: 'Sidebar', recommended: true, preview: MOCKUP, previewFormat: 'html' });
    expect(SheetModelSchema.parse(model)).toEqual(model);
    expect(SheetModelSchema.parse(model).open[0]!.options.map(isHtmlPreview)).toEqual([true, false]);
  });

  it('is in the view’s page as sent, and in the model made back from it (row 19)', () => {
    const [items] = cutPages(viewItems(model));
    const page = sent(pageOf({ cut: 'c'.repeat(32), pages: 1 }, 0, items!));
    expect(SheetViewPageSchema.parse(page)).toEqual(page);
    const whole = takePage(null, SheetViewPageSchema.parse(page)).whole!;
    const back = modelOfView(whole)!.model.open[0]!;
    expect(back.options[0]).toEqual(model.open[0]!.options[0]);
    expect(back.options.map(isHtmlPreview)).toEqual([true, false]);
  });

  it('is in the phone’s cards as sent', () => {
    const [items] = cutPages(cardsItems(model));
    const body = sent({ sheet: { state: 'page' as const, page: pageOf({ cut: 'd'.repeat(32), pages: 1 }, 0, items!), unreadable: false, fresh: true } });
    expect(SheetCardsBodySchema.parse(body)).toEqual(body);
    const open = body.sheet.page.items.find((item) => item.part === 'open');
    expect(open?.part === 'open' && open.question.options[0]).toEqual(model.open[0]!.options[0]);
  });
});
