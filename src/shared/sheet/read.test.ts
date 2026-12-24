// The reader's computation held to the pinned set (docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md §B,
// M1): for every state the set holds, `modelOf` is what sminos's own `show --json` prints, and the pitfalls a port of
// sminos's reader can miss are pinned one by one (sminos/tests/test_sheet_contract.py at the pin is the reference).
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SheetModelSchema, SheetStateSchema, type SheetModel } from './model';
import { lineError, modelOf, sheetHolds, summaryOf } from './read';
import { readerModel } from '../../../test/support/sheet-records';

const FIXTURES = join(__dirname, '../../../test/fixtures/sheet/set/fixtures');
const CASES = readdirSync(FIXTURES).sort();
const readJson = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));
const sessionOf = (name: string): string => (readJson(join(FIXTURES, name, 'case.json')) as { session: string }).session;

// One side of a fixture, read as a reader reads it: the record's state, its inbox from the recorded offset on, and (the
// set's version 4) its press file from the state's cursor on.
function sideOf(name: string, side: 'before' | 'after'): { state: unknown; tail: Uint8Array; press: Uint8Array } | null {
  const record = join(FIXTURES, name, side, 'sheet', sessionOf(name));
  if (!existsSync(record)) return null;
  const state = readJson(join(record, 'state.json')) as { inbox: { offset: number }; press?: { offset: number } };
  const from = (file: string, offset: number) => (existsSync(join(record, file)) ? new Uint8Array(readFileSync(join(record, file))).subarray(offset) : new Uint8Array());
  return { state, tail: from('inbox.jsonl', state.inbox.offset), press: from('press.jsonl', state.press?.offset ?? 0) };
}

const modelOfJson = (state: unknown, tail: Uint8Array = new Uint8Array(), press?: Uint8Array) => modelOf(SheetStateSchema.parse(state), tail, () => true, press);
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const clone = <T>(value: T): T => structuredClone(value);

describe('modelOf over the pinned fixtures', () => {
  for (const name of CASES) {
    for (const side of ['before', 'after'] as const) {
      // H4: a reader of the set's version 4, `show.<side>.json` for every case, the ten new in version 4 among them
      it(`${name}, ${side}: the model is show.${side}.json`, () => {
        const want = readerModel(name, side);
        const got = sideOf(name, side);
        if (got === null) {
          expect(want).toBeNull();
          return;
        }
        // The fixtures' referenced files exist on no machine, so every reference reads changed.
        const model = modelOfJson(got.state, got.tail, got.press);
        expect(model).toStrictEqual(want);
        expect(SheetModelSchema.safeParse(want).success).toBe(true);
      });
    }
  }
});

describe('modelOf, the pitfalls of a port', () => {
  const references = () => sideOf('references', 'before')!;

  it('drops each line a drain skips and reads the good one after them', () => {
    const good = '{"v":1,"key":"maws-00000002","kind":"answer","id":"q2","revision":1,"picks":["No"],"by":"maws"}\n';
    const bad = [
      '{"v":1e999,"key":"maws-00000001","kind":"dismiss","id":"q1","by":"maws"}\n', // not 1: an infinity
      '{"v":1,"key":"maws-00000003","kind":"dismiss","id":"q1","by":"maws","text":NaN}\n', // not JSON
      '{"v":1,"key":"maws-00000004","kind":"answer","id":"q2","revision":1,"text":"\\ud83d","by":"maws"}\n', // a lone surrogate
      '{"v":1,"key":"maws-0000005\\n","kind":"dismiss","id":"q1","by":"maws"}\n', // a key with a newline after it
      '{"v":1,"key":"maws-00000006","kind":"answer","id":"q2","revision":1,"picks":["Yes","No"],"by":"maws"}\n', // two picks, single-select
      '{"v":1,"key":"maws-00000009","kind":"answer","id":"q2","revision":1,"picks":["Maybe"],"by":"maws"}\n', // no label of q2
      `{"v":1,"key":"maws-00000007","kind":"dismiss","id":"q1","by":"maws","x":${'['.repeat(100000)}1${']'.repeat(100000)}}\n`,
      `{"v":1,"key":"maws-00000008","kind":"dismiss","id":"q1","by":"maws","x":[${'['.repeat(700)}"\\ud83d"${']'.repeat(700)}]}\n`,
      '\uFEFF{"v":1,"key":"maws-00000010","kind":"dismiss","id":"q1","by":"maws"}\n', // a byte order mark is not JSON
      '{"v":1,"key":"maws-00000011","kind":"dismiss","id":"q1","by":"maws"}\n'.replace('q1', 'q1\u0000'), // a raw control character
    ];
    const invalidUtf8 = new Uint8Array([...bytes('{"v":1,"key":"maws-00000012","kind":"dismiss","id":"q1","by":"maws","batch":"'), 0xc3, 0x28, ...bytes('"}\n')]);
    const tail = new Uint8Array([...bytes(bad.join('')), ...invalidUtf8, ...bytes(good)]);
    const model = modelOfJson(references().state, tail);
    expect(model.sent.map((entry) => entry.key)).toEqual(['maws-00000002']);
    expect(model.open[1].queued?.key).toBe('maws-00000002');
    expect(model.hidden).toEqual([]);
    expect(SheetModelSchema.safeParse(model).success).toBe(true);
  });

  it('lets a dropped line shadow no later line of its key, and keeps only the first of two good ones', () => {
    const lines = [
      '{"v":1,"key":"maws-00000001","kind":"answer","id":"q2","revision":1,"picks":["Maybe"],"by":"maws"}', // dropped
      '{"v":1,"key":"maws-00000001","kind":"answer","id":"q2","revision":1,"picks":["No"],"by":"maws"}',
      '{"v":1,"key":"maws-00000001","kind":"dismiss","id":"q2","by":"maws"}', // the same key again: set aside
    ];
    const model = modelOfJson(references().state, bytes(lines.join('\n') + '\n'));
    expect(model.sent).toEqual([{ key: 'maws-00000001', kind: 'answer', state: 'queued', id: 'q2' }]);
    expect(model.open[1].queued?.picks).toEqual(['No']);
  });

  it('stops at the inbox’s last newline', () => {
    const whole = '{"v":1,"key":"maws-00000001","kind":"dismiss","id":"q1","by":"maws"}';
    expect(modelOfJson(references().state, bytes(whole)).sent).toEqual([]);
    expect(modelOfJson(references().state, bytes(`${whole}\n${whole.replace('00000001', '00000002')}`)).sent.map((entry) => entry.key)).toEqual(['maws-00000001']);
  });
});

describe('the record’s schema', () => {
  it('keeps a field a later sminos adds', () => {
    const { state } = sideOf('references', 'before')!;
    const record = clone(state) as { questions: Record<string, unknown>[] };
    record.questions[0].later = { kept: true };
    expect((modelOfJson(record).open[0] as Record<string, unknown>).later).toEqual({ kept: true });
  });
});

describe('lineError', () => {
  const answer = { v: 1, key: 'maws-00000001', kind: 'answer', id: 'q1', revision: 1, picks: ['Yes'], by: 'maws' };

  it('refuses a line that fails the line’s schema, its text counted in code points', () => {
    const refused = [
      [answer],
      { ...answer, extra: 1 },
      { ...answer, v: 2 },
      { ...answer, key: 'short' },
      { ...answer, revision: 0 },
      { ...answer, picks: [], text: '' },
      { ...answer, text: 'x'.repeat(20001) },
      { ...answer, images: ['uploads/../x.png'] },
      { ...answer, id: 'q1\n' },
      { ...answer, text: '\ud83d' },
      { v: 1, key: 'maws-00000002', kind: 'retract', by: 'maws' }, // no target
    ];
    for (const line of refused) expect(lineError(line), JSON.stringify(line).slice(0, 120)).toEqual(expect.any(String));
    expect(lineError({ ...answer, text: '\u{1F600}'.repeat(20000) })).toBeNull();
  });
});

// The question sheet's C5 (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md, F5): what makes a resume a sheet
// launch: an open or hidden question, a pending outcome, or a line still queued; a record that has only closed questions,
// and no record, hold nothing.
describe('sheetHolds', () => {
  const empty: SheetModel = { v: 1, session: 'e0000000-0000-4000-8000-0000000000c5', seq: 3, open: [], hidden: [], sent: [], pending: [], closed: {} };
  const one = <K extends 'open' | 'hidden' | 'pending' | 'sent'>(key: K, entry: unknown): SheetModel => ({ ...empty, [key]: [entry] }) as SheetModel;

  it('holds for an open question, a hidden one, a pending outcome or a queued line of any kind', () => {
    expect(sheetHolds(one('open', { id: 'q1' }))).toBe(true);
    expect(sheetHolds(one('hidden', { id: 'q1', key: 'k-dismiss-1' }))).toBe(true);
    expect(sheetHolds(one('pending', { id: 'q1', key: 'k-answer-1' }))).toBe(true);
    for (const queued of [{ key: 'k-answer-1', state: 'queued', kind: 'answer', id: 'q1' }, { key: 'k-retract-1', state: 'queued', kind: 'retract', target: 'k-answer-1' }]) expect(sheetHolds(one('sent', queued))).toBe(true);
  });

  it('holds nothing for no record, an empty one, closed questions alone, or lines no longer queued', () => {
    expect(sheetHolds(null)).toBe(false);
    expect(sheetHolds(empty)).toBe(false);
    expect(sheetHolds({ ...empty, closed: { q1: { at: '2026-11-27T10:00:00.000Z', how: 'answered' } } } as unknown as SheetModel)).toBe(false);
    expect(sheetHolds(one('sent', { key: 'k-answer-1', state: 'delivered', verdict: 'applied', kind: 'answer', at: '2026-11-27T10:00:00.000Z', id: 'q1' }))).toBe(false);
  });
});

// The question sheet's C8 (docs/doperpowers/plans/2026-12-02-question-sheet-c8-moved-conversation.md, N19): the model
// carries what the record holds of a move, each member only where the record holds it.
describe('a moved conversation’s record (C8)', () => {
  it('counts the answers not delivered apart from those pending, and names the session a record that fell back moved to', () => {
    const fell = modelOfJson(sideOf('fallback-asked', 'after')!.state);
    expect(summaryOf(fell, { appSessionId: null, title: null, live: null })).toMatchObject({ pending: 0, notDelivered: 3, movedTo: fell.fallback!.successor });
    const held = modelOfJson(sideOf('keeper-adopted', 'after')!.state);
    const summary = summaryOf(held, { appSessionId: null, title: null, live: null });
    expect(summary.pending, 'held, not undelivered: still to come').toBe(2);
    expect(summary).not.toHaveProperty('notDelivered');
    expect(summary).not.toHaveProperty('movedTo');
  });

  it('holds a record whose pending answers the fallback marked not delivered as holding nothing, and one held at the seam as holding them', () => {
    expect(sheetHolds(modelOfJson(sideOf('fallback-asked', 'after')!.state))).toBe(false); // nothing open, nothing queued, every pending answer not delivered
    const held = modelOfJson(sideOf('seam-cleared', 'before')!.state);
    expect(sheetHolds({ ...held, open: [] })).toBe(true);
  });
});
