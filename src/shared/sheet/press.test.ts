// The hosted store's H4 (docs/doperpowers/plans/2026-12-06-hosted-store-h4-questions.md, M2; acceptance 2): MAWS's
// reader is a reader of the set's version 4. It reads `press.jsonl` beside the inbox as one snapshot (the set's README,
// "A reader's snapshot"; C10's J16), a key's verdict from `laterVerdicts` and then `verdicts`, and lists a press's line
// that waits as queued. Held here to the ten cases new in version 4, the press's lines of the door's examples, the
// snapshot's races, the stamp, and what the wire and the sealed link carry to a peer of before (§W10's row 9). Before
// H4 this suite pinned the reader of version 3 (C10's M3, §W10's rows 7 and 8).
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canonicalize } from 'org-protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { validateCommandOutput } from '@shared/ipc/validate';
import { putLines } from '../../services/sheet/door';
import { UNREADABLE, readRecord, recordIo, recordStamp, recordStampSync, sheetRoot, type RecordIo } from '../../services/sheet/reader';
import { cardsPage, lookup, viewPage } from '../../services/sheet/remote';
import { FAKE_SMINOS, seedRecord } from '../../../test/support/sheet-records';
import { boundQuestion, questionDigest } from './bind';
import { SheetCardsBodySchema, cardsOutcome, sentOfPut } from './cards';
import { SheetModelSchema, SheetPutEntrySchema, SheetStateSchema, SheetWireSentSchema, type SheetLine, type SheetModel } from './model';
import { isWireSent, modelOf, pressLineError, sheetHolds, wireModel } from './read';
import { NEUTRAL_DOOR, SheetLookupSchema, modelOfView, takePage, type HeldPages, type SheetViewItem, type SheetViewWhole } from './view';

const SET = join(__dirname, '../../../test/fixtures/sheet/set');
const FIXTURES = join(SET, 'fixtures');
const readJson = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));
const SIDES = ['before', 'after'] as const;
type Side = (typeof SIDES)[number];

const caseOf = (name: string) => readJson(join(FIXTURES, name, 'case.json')) as { session: string };
// The cases new in version 4 (§W9): each publishes what a reader of version 3 computes beside what this reader does. From
// version 5 (the question sheet's C9, M1) two more publish an earlier model, a reader of version 4's: preview-format.test.ts's
const NEW = [
  'press-after-earlier-step',
  'press-answer-applied',
  'press-closed',
  'press-dismiss-applied',
  'press-resent',
  'press-retract-queued',
  'press-retract-too-late',
  'press-skipped',
  'press-stale',
  'today-beside-press',
];
const EARLIER = readdirSync(FIXTURES)
  .filter((name) => existsSync(join(FIXTURES, name, 'earlier.before.json')))
  .sort();
const showOf = (name: string, side: Side): SheetModel | null => readJson(join(FIXTURES, name, `show.${side}.json`)) as SheetModel | null;
const recordOf = (name: string, side: Side) => join(FIXTURES, name, side, 'sheet', caseOf(name).session);

const scratch: string[] = [];
afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'maws-sheet-press-'));
  scratch.push(dir);
  return dir;
};

// A record's model as the reader reads it, or a failure that names what it read instead
async function modelAt(home: string, session: string, io?: RecordIo): Promise<SheetModel> {
  const read = await readRecord(home, session, io);
  if (read === null || !('model' in read)) throw new Error(`no model: ${JSON.stringify(read)}`);
  return read.model;
}

const PRESSED_AT = '2026-11-23T11:00:00.000Z';
const DOOR_AT = '2026-11-23T11:05:00.000Z';
/** A press's line as the door writes it to the press file: the caller's line, `press`, and the door's `at`. */
const pressed = (line: Record<string, unknown>): string => `${JSON.stringify({ v: 1, by: 'desk', ...line, press: { at: PRESSED_AT }, at: DOOR_AT })}\n`;
const pressFile = (home: string, session: string) => join(sheetRoot(home), session, 'press.jsonl');

describe('the set from version 4', () => {
  it('is version 4 or later, with ten cases new in version 4, two in version 5 and four in version 6 that publish an earlier model', () => {
    expect((readJson(join(SET, 'MANIFEST.json')) as { version: number }).version).toBeGreaterThanOrEqual(4);
    expect(EARLIER).toEqual([...NEW, 'html-preview', 'mixed', 'mixed-video', 'video', 'video-closed', 'video-revised'].sort());
  });
});

describe('the reader of version 4, on every record of a case new in version 4', () => {
  for (const name of NEW) {
    for (const side of SIDES) {
      it(`${name}, ${side}: its state parses, and the reader answers show.${side}.json exactly, in place`, async () => {
        const record = recordOf(name, side);
        const want = showOf(name, side);
        expect(want, 'every side of a new case holds a record').not.toBeNull();
        const state = SheetStateSchema.safeParse(readJson(join(record, 'state.json')));
        expect(state.error).toBeUndefined();
        const tailOf = (file: string, offset: number) => (existsSync(join(record, file)) ? new Uint8Array(readFileSync(join(record, file))).subarray(offset) : new Uint8Array());
        // The fixtures' referenced files exist on no machine, so every reference reads changed.
        expect(modelOf(state.data!, tailOf('inbox.jsonl', state.data!.inbox.offset), () => true, tailOf('press.jsonl', state.data!.press?.offset ?? 0))).toStrictEqual(want);
        expect(await readRecord(join(FIXTURES, name, side), caseOf(name).session)).toStrictEqual({ model: want, mark: null }); // the set's records hold no nonce
        expect(SheetModelSchema.safeParse(want).error).toBeUndefined();
      });
    }
  }
});

describe('what a press leaves, as the reader lists it (acceptance 2)', () => {
  it('a press’s line that waits reads queued on its question, with its press, and in sent', async () => {
    const model = await modelAt(join(FIXTURES, 'press-answer-applied', 'before'), caseOf('press-answer-applied').session);
    expect(model.open.find((question) => question.id === 'q1')!.queued).toEqual({
      key: 'desk-3001a001',
      kind: 'answer',
      picks: ['OAuth'],
      text: 'OAuth first; passkeys later.',
      images: [],
      revision: 1,
      by: 'desk',
      at: expect.any(String),
      press: { at: expect.any(String) },
    });
    expect(model.sent).toEqual([{ key: 'desk-3001a001', kind: 'answer', state: 'queued', id: 'q1' }]);
    expect(sheetHolds(model)).toBe(true);
  });

  it('a press’s outcome carries its press', async () => {
    const model = await modelAt(join(FIXTURES, 'press-answer-applied', 'after'), caseOf('press-answer-applied').session);
    expect(model.pending.map((outcome) => [outcome.key, outcome.press])).toEqual([['desk-3001a001', { at: expect.any(String) }]]);
    expect(model.sent).toEqual([expect.objectContaining({ key: 'desk-3001a001', state: 'accepted', verdict: 'applied' })]);
  });

  it('a dismissal’s stale is in sent, read from laterVerdicts', async () => {
    const model = await modelAt(join(FIXTURES, 'press-stale', 'after'), caseOf('press-stale').session);
    const state = readJson(join(recordOf('press-stale', 'after'), 'state.json')) as { laterVerdicts: Record<string, unknown> };
    expect(Object.keys(state.laterVerdicts).sort()).toEqual(['desk-3201d002', 'maws-3201d004']);
    for (const key of ['desk-3201d002', 'maws-3201d004']) expect(model.sent).toContainEqual({ key, state: 'stale', ...(state.laterVerdicts[key] as object) });
  });
});

// The decision M2 holds for M4's `keys` and `known`: a press's line past the press file's cursor that no step has judged
// reads queued, whatever its session is doing; a stopped session's lines stay so until it runs.
describe('a press’s line no step has judged', () => {
  it('is queued in sent, in the sequence’s order, past the lines the step already judged', async () => {
    const home = tempDir();
    const session = seedRecord(home, 'press-answer-applied', 'after'); // its press file read to its end: one line, applied
    const before = await modelAt(home, session);
    const q2 = before.open.find((question) => question.id === 'q2')!;
    appendFileSync(pressFile(home, session), pressed({ key: 'desk-30010101', kind: 'answer', id: 'q2', revision: 1, picks: ['No'], bound: { id: 'q2', revision: 1, digest: await questionDigest(q2) } }));
    appendFileSync(pressFile(home, session), pressed({ key: 'desk-30010102', kind: 'dismiss', id: 'q1', bound: { id: 'q1', revision: 1, digest: 'f'.repeat(64) } }));
    const model = await modelAt(home, session);
    expect(model.sent).toEqual([
      expect.objectContaining({ key: 'desk-3001a001', state: 'accepted' }), // judged: its verdict, once
      { key: 'desk-30010101', kind: 'answer', state: 'queued', id: 'q2' },
      { key: 'desk-30010102', kind: 'dismiss', state: 'queued', id: 'q1' }, // q1 is closed: the step will say so
    ]);
    expect(model.open.find((question) => question.id === 'q2')!.queued).toMatchObject({ key: 'desk-30010101', by: 'desk', press: { at: PRESSED_AT }, at: DOOR_AT });
  });
});

describe('the stamp', () => {
  it('moves when the press file appears and grows, and nothing else of the record does', async () => {
    const home = tempDir();
    const session = seedRecord(home, 'references');
    const stamps = async () => {
      const stamp = await recordStamp(home, session);
      expect(recordStampSync(home, session)).toBe(stamp);
      return stamp;
    };
    const none = await stamps();
    expect(none.split('|')).toHaveLength(4);
    expect(none.split('|').slice(2)).toEqual(['-', '-']);
    writeFileSync(pressFile(home, session), '');
    const empty = await stamps();
    expect(empty).not.toBe(none);
    appendFileSync(pressFile(home, session), pressed({ key: 'desk-00010001', kind: 'dismiss', id: 'q1', bound: { id: 'q1', revision: 1, digest: 'f'.repeat(64) } }));
    const grown = await stamps();
    expect(grown).not.toBe(empty);
    expect(grown.split('|').slice(0, 2)).toEqual(none.split('|').slice(0, 2)); // the state and the inbox did not move
    writeFileSync(join(sheetRoot(home), session, '.incarnation'), `${'a'.repeat(32)}\n`); // the nonce minted, alone
    expect((await stamps()).split('|').slice(0, 3)).toEqual(grown.split('|').slice(0, 3));
    expect(await stamps()).not.toBe(grown);
  });
});

// §W10's row 9: a client of before this reader parses `sent` with a schema that has no shape for a dismissal's `stale`.
// The wire's `sent` is that schema; the reader's adds the one entry, which the lookup and `sheet.read` leave out.
describe('a dismissal’s stale, to a client of before (§W10’s row 9)', () => {
  const name = 'press-stale';
  const session = () => caseOf(name).session;
  const KEYS = ['desk-3201a001', 'desk-3201d002', 'maws-3201a003', 'maws-3201d004'];
  const DISMISSALS = ['desk-3201d002', 'maws-3201d004'];
  const service = (model: SheetModel) => ({ read: async () => model, resolve: () => null });

  it('the wire’s schema of an entry is the one of before: it refuses a dismissal’s stale, which the reader’s model holds', async () => {
    const model = await modelAt(join(FIXTURES, name, 'after'), session());
    const stale = model.sent.filter((entry) => DISMISSALS.includes(entry.key));
    expect(stale.map((entry) => [entry.kind, entry.state])).toEqual([
      ['dismiss', 'stale'],
      ['dismiss', 'stale'],
    ]);
    for (const entry of stale) {
      expect(SheetWireSentSchema.safeParse(entry).success).toBe(false);
      expect(isWireSent(entry)).toBe(false);
    }
    expect(model.sent.filter(isWireSent).every((entry) => SheetWireSentSchema.safeParse(entry).success)).toBe(true);
  });

  it('a lookup naming all four keys answers the two answers’ stale and neither dismissal’s, which it names nowhere', async () => {
    const model = await modelAt(join(FIXTURES, name, 'after'), session());
    const answer = JSON.parse(JSON.stringify(await lookup(service(model), session(), KEYS, []))) as Awaited<ReturnType<typeof lookup>>;
    expect(answer.sent.map((entry) => [entry.key, entry.kind, entry.state])).toEqual([
      ['desk-3201a001', 'answer', 'stale'],
      ['maws-3201a003', 'answer', 'stale'],
    ]);
    const named = JSON.stringify([answer.sent, answer.closed, answer.tooLarge]);
    for (const key of DISMISSALS) expect(named).not.toContain(key);
    const { seq, sent, closed, tooLarge } = answer;
    expect(SheetLookupSchema.safeParse({ seq, sent, closed, tooLarge }).error).toBeUndefined();
    expect(validateCommandOutput('sheet.lookup', answer).ok).toBe(true);
  });

  it('sheet.read carries the model less the dismissals’ stale, as the wire takes it', async () => {
    const model = await modelAt(join(FIXTURES, name, 'after'), session());
    expect(validateCommandOutput('sheet.read', { model, door: NEUTRAL_DOOR }).ok).toBe(false); // the control
    const carried = wireModel(model);
    expect(validateCommandOutput('sheet.read', { model: carried, door: NEUTRAL_DOOR }).ok).toBe(true);
    expect(carried.sent.map((entry) => entry.key)).toEqual(['desk-3201a001', 'maws-3201a003']);
    expect({ ...carried, sent: model.sent }).toStrictEqual(model); // nothing else is left out
  });
});

// §W10's row 8, at version 4: a remote client of before reads these models through the view, the lookup and the cards,
// each parsed with the wire's schemas. The service stands in for the record's read; the pages, the lookup and the cards
// are the remote side's own.
describe('the remote client of before, through the view and the cards', () => {
  const serviceOf = (model: SheetModel) => ({
    read: async () => model,
    readVerified: async () => ({ fresh: true as const, model }),
    door: () => NEUTRAL_DOOR,
    resolve: () => null,
    summary: () => null,
  });

  for (const name of NEW) {
    for (const side of SIDES) {
      it(`${name}, ${side}: its view, lookup and cards parse, and carry the reader’s questions, outcomes and keys`, async () => {
        const model = await modelAt(join(FIXTURES, name, side), caseOf(name).session);
        const service = serviceOf(model);
        const session = model.session;
        const openOf = (m: Pick<SheetModel, 'open'>) => m.open.map((question) => [question.id, question.revision]);
        const pendingOf = (m: Pick<SheetModel, 'pending'>) => m.pending.map((outcome) => [outcome.key, outcome.id, outcome.kind]);
        const hiddenOf = (m: Pick<SheetModel, 'hidden'>) => m.hidden.map((hidden) => hidden.id);
        const sentOf = (m: Pick<SheetModel, 'sent'>) => m.sent.map((entry) => [entry.key, entry.state]).sort();

        let held: HeldPages = null;
        let whole: SheetViewWhole | null = null;
        const first = await viewPage(service, session, 0);
        for (let page = 0; page < first.pages; page += 1) {
          const view = page === 0 ? first : await viewPage(service, session, page);
          expect(validateCommandOutput('sheet.view', view).ok, `view page ${page}`).toBe(true);
          ({ held, whole } = takePage(held, JSON.parse(JSON.stringify(view)) as typeof view));
        }
        expect(whole).not.toBeNull();

        const keys = model.sent.filter((entry) => entry.state !== 'queued').map((entry) => entry.key);
        const known = JSON.parse(JSON.stringify(await lookup(service, session, keys, Object.keys(model.closed)))) as Awaited<ReturnType<typeof lookup>>;
        expect(validateCommandOutput('sheet.lookup', known).ok).toBe(true);
        const remade = modelOfView(whole!, known);
        expect(SheetModelSchema.safeParse(remade?.model).error).toBeUndefined();
        expect(remade!.tooLarge).toEqual({ questions: new Set(), outcomes: new Set() });
        expect(remade!.model.open).toEqual(model.open);
        expect(openOf(remade!.model)).toEqual(openOf(model));
        expect(remade!.model.pending).toEqual(model.pending);
        expect(pendingOf(remade!.model)).toEqual(pendingOf(model));
        expect(hiddenOf(remade!.model)).toEqual(hiddenOf(model));
        expect(sentOf(remade!.model)).toEqual(sentOf(wireModel(model))); // every key but a dismissal's stale

        const items: SheetViewItem[] = [];
        const cards = await cardsPage(service, session, 0);
        for (let page = 0; page < cards.page.pages; page += 1) {
          const answer = page === 0 ? cards : await cardsPage(service, session, page);
          expect(validateCommandOutput('sheet.cards', answer).ok, `cards page ${page}`).toBe(true);
          const body = SheetCardsBodySchema.safeParse(JSON.parse(JSON.stringify({ sheet: { state: 'page', page: answer.page, unreadable: answer.unreadable, fresh: answer.fresh } })));
          expect(body.error, `cards body ${page}`).toBeUndefined();
          if (body.data!.sheet.state === 'page') items.push(...body.data!.sheet.page.items);
        }
        const part = <P extends SheetViewItem['part']>(which: P) => items.filter((item): item is Extract<SheetViewItem, { part: P }> => item.part === which);
        expect(part('stub')).toEqual([]);
        expect(part('open').map((item) => item.question)).toEqual(model.open);
        expect(part('hidden').map((item) => item.hidden.id)).toEqual(hiddenOf(model));
        expect(part('pending').map((item) => item.outcome)).toEqual(model.pending.map(cardsOutcome));
        expect(part('sent').map((item) => item.sent)).toEqual(model.sent.filter((entry) => entry.state === 'queued'));
      });
    }
  }
});

// §W3, L15: the set publishes the digest's definition; MAWS's function gives the same value, taken over the question
// as the reader models it from a record that holds the vector's
describe('the digest of the set’s vectors', () => {
  const vectors = readJson(join(SET, 'digest/vectors.json')) as { name: string; question: unknown; canonical: string | null; digest: string | null }[];
  const base = readJson(join(recordOf('press-answer-applied', 'before'), 'state.json')) as Record<string, unknown>;
  const stateWith = (question: unknown) => ({ ...base, questions: [question] });

  it('holds vectors with a digest and vectors with none', () => {
    expect(vectors.filter((vector) => vector.digest !== null).length).toBeGreaterThan(0);
    expect(vectors.filter((vector) => vector.digest === null).length).toBeGreaterThan(0);
  });

  for (const vector of vectors) {
    if (vector.digest === null) {
      // A question with no digest is one the record's schema refuses, so MAWS never takes a digest of it
      it(`${vector.name}: has no digest, and is a question no state of this reader holds`, () => {
        expect(vector.canonical).toBeNull();
        expect(SheetStateSchema.safeParse(stateWith(vector.question)).success).toBe(false);
      });
      continue;
    }
    it(`${vector.name}: is the published canonical form and digest`, async () => {
      const state = SheetStateSchema.safeParse(stateWith(vector.question));
      expect(state.error).toBeUndefined();
      const [question] = modelOf(state.data!, new Uint8Array(), () => true).open;
      expect(canonicalize(boundQuestion(question!))).toBe(vector.canonical);
      expect(await questionDigest(question!)).toBe(vector.digest);
    });
  }
});

// The door's examples (examples/door/): each press's call but `press-pick-unbound` exits 2 with nothing appended. Of
// those, the lines a press's line's own rules refuse, as a caller hands them; the rest the door refuses for the record
// (a record that holds nothing; a pick no label of the question the bound meets).
describe('pressLineError, over the door’s examples', () => {
  const examples = join(SET, 'examples/door');
  const cases = readdirSync(examples)
    .filter((file) => file.endsWith('.case.json') && (file.startsWith('press-') || file === 'bound-without-press.case.json'))
    .map((file) => ({ name: file.replace('.case.json', ''), ...(readJson(join(examples, file)) as { stdin: string; exit: number }) }));
  const BY_THE_RECORD = ['press-on-empty-record', 'press-pick-no-label', 'press-pick-unbound'];

  it('covers every press’s call of the examples', () => {
    expect(cases.map((entry) => entry.name).sort()).toEqual([
      'bound-without-press',
      'press-bound-other-id',
      'press-bound-other-revision',
      'press-bound-part',
      'press-delivered',
      'press-mixed',
      'press-names-at',
      'press-no-bound',
      'press-no-time',
      'press-on-empty-record',
      'press-pick-no-label',
      'press-pick-unbound',
      'press-retract-bound',
    ]);
  });

  for (const { name, stdin, exit } of cases) {
    it(`${name}: ${BY_THE_RECORD.includes(name) ? 'every line is a press’s line' : 'a line is refused by its own rules'}`, () => {
      const errors = stdin
        .split('\n')
        .filter((line) => line !== '')
        .map((line) => pressLineError(JSON.parse(line), false));
      expect(exit).toBe(name === 'press-pick-unbound' ? 0 : 2);
      if (BY_THE_RECORD.includes(name)) expect(errors).toEqual(errors.map(() => null));
      else expect(errors.some((error) => error !== null)).toBe(true);
    });
  }

  it('holds a line of the press file to the door’s at, and a caller’s line to none', () => {
    const line = readFileSync(join(recordOf('press-answer-applied', 'before'), 'press.jsonl'), 'utf8').split('\n')[0]!;
    const stamped = JSON.parse(line) as Record<string, unknown>;
    expect(pressLineError(stamped, true)).toBeNull();
    expect(pressLineError(stamped, false)).toBe("a press's line names no at: the door stamps its own");
    const handed = Object.fromEntries(Object.entries(stamped).filter(([field]) => field !== 'at'));
    expect(pressLineError(handed, false)).toBeNull();
    expect(pressLineError(handed, true)).toBe("a line of the press file carries the door's at");
    expect(pressLineError({ ...handed, by: 'phone' }, false)).toBe('by is one of page, maws, desk, cli'); // today's rules first
    expect(pressLineError({ ...handed, bound: { ...(handed.bound as object), extra: 1 } }, false)).toBe("a press's answer carries bound {id, revision, digest}");
  });
});

// A key is 8 to 128 of [A-Za-z0-9._:-], so `constructor` and `__proto__` are keys: each map is read by its own entries
describe('a key a plain object’s prototype also answers', () => {
  it('reads its verdict from verdicts where laterVerdicts holds another key, and the wire takes the entry', () => {
    const record = recordOf('press-stale', 'after');
    const raw = readJson(join(record, 'state.json')) as { verdicts: Record<string, unknown>; laterVerdicts: Record<string, unknown> };
    const retracted = (key: string) => ({ verdict: 'retracted', kind: 'retract', at: '2026-11-23T10:00:00.000Z', target: key });
    const text = JSON.stringify({ ...raw, verdicts: { ...raw.verdicts, constructor: retracted('desk-3201a001') } }).replace('"constructor":', '"__proto__":{"verdict":"retracted","kind":"retract","at":"2026-11-23T10:00:00.000Z","target":"maws-3201a003"},"constructor":');
    const state = SheetStateSchema.parse(JSON.parse(text));
    expect(Object.keys(state.laterVerdicts!)).toEqual(['desk-3201d002', 'maws-3201d004']); // another dismissal, not these keys
    const model = modelOf(state, new Uint8Array(), () => true);
    expect(model.sent.filter((entry) => ['__proto__', 'constructor'].includes(entry.key))).toEqual([
      { key: '__proto__', state: 'retracted', ...retracted('maws-3201a003') },
      { key: 'constructor', state: 'retracted', ...retracted('desk-3201a001') },
    ]);
    expect(SheetModelSchema.safeParse(model).error).toBeUndefined();
    expect(validateCommandOutput('sheet.read', { model: wireModel(model), door: NEUTRAL_DOOR }).ok).toBe(true);
  });
});

describe('a press’s answer whose pick is no label of its question (§W4’s 5c)', () => {
  const answerTo = (key: string, digest: string) => pressed({ key, kind: 'answer', id: 'q1', revision: 1, picks: ['Maybe'], bound: { id: 'q1', revision: 1, digest } });

  it('is skipped where its bound meets the question, and still sets aside a later line of its key', async () => {
    const home = tempDir();
    const session = seedRecord(home, 'references');
    const q1 = (await modelAt(home, session)).open.find((question) => question.id === 'q1')!;
    const digest = await questionDigest(q1);
    appendFileSync(pressFile(home, session), answerTo('desk-00050001', digest));
    appendFileSync(pressFile(home, session), pressed({ key: 'desk-00050001', kind: 'dismiss', id: 'q1', bound: { id: 'q1', revision: 1, digest } }));
    const model = await modelAt(home, session);
    expect(model.sent).toEqual([]);
    expect(model.open.find((question) => question.id === 'q1')!.queued).toBeUndefined();
    expect(model.hidden).toEqual([]);
  });

  it('is queued where its bound meets no question, and reads stale once a step judges it', async () => {
    const home = tempDir();
    const session = seedRecord(home, 'references');
    appendFileSync(pressFile(home, session), answerTo('desk-00050002', 'f'.repeat(64)));
    expect((await modelAt(home, session)).sent).toEqual([{ key: 'desk-00050002', kind: 'answer', state: 'queued', id: 'q1' }]);
  });
});

describe('the reader’s snapshot', () => {
  it('reads a press file shorter than its cursor from its end', async () => {
    const home = tempDir();
    const session = seedRecord(home, 'press-answer-applied', 'after');
    truncateSync(pressFile(home, session), 100); // the cursor is at 320
    appendFileSync(pressFile(home, session), '\n');
    const model = await modelAt(home, session);
    expect(model.sent.filter((entry) => entry.state === 'queued')).toEqual([]);
  });

  it('lists a line of the press file that is no press’s line nowhere, and reads the good one after it', async () => {
    const home = tempDir();
    const session = seedRecord(home, 'references');
    const file = pressFile(home, session);
    appendFileSync(file, 'not json\n');
    appendFileSync(file, '{"v":1,"key":"page-00060001","kind":"dismiss","id":"q1","by":"page","at":"2026-11-23T11:05:00.000Z"}\n'); // today's line
    appendFileSync(file, pressed({ key: 'desk-00060002', kind: 'answer', id: 'q1', revision: 1, picks: ['Yes'] })); // no bound
    appendFileSync(file, pressed({ key: 'desk-00060003', kind: 'dismiss', id: 'q1', bound: { id: 'q1', revision: 1, digest: 'f'.repeat(64) } }));
    const model = await modelAt(home, session);
    expect(model.sent).toEqual([{ key: 'desk-00060003', kind: 'dismiss', state: 'queued', id: 'q1' }]);
    expect(model.hidden).toEqual([{ id: 'q1', key: 'desk-00060003' }]);
  });

  it('reads a record made again at its path between the two reads of its state again, and never mixes the two', async () => {
    const home = tempDir();
    const session = seedRecord(home, 'press-answer-applied'); // its press file holds desk-3001a001, unjudged
    const record = join(sheetRoot(home), session);
    // the record made again beside it: the same state and inbox, another press's line, and its own nonce
    const again = join(tempDir(), 'again');
    mkdirSync(again);
    for (const file of ['state.json', 'inbox.jsonl']) writeFileSync(join(again, file), readFileSync(join(record, file)));
    writeFileSync(join(again, 'press.jsonl'), pressed({ key: 'desk-30019999', kind: 'dismiss', id: 'q2', bound: { id: 'q2', revision: 1, digest: 'f'.repeat(64) } }));
    writeFileSync(join(again, '.incarnation'), `${'a'.repeat(32)}\n`);
    let swapped = false;
    const io: RecordIo = {
      ...recordIo,
      readTail: async (path, offset) => {
        const read = await recordIo.readTail(path, offset);
        if (!swapped && path.endsWith('press.jsonl')) {
          swapped = true;
          renameSync(record, `${record}.old`);
          renameSync(again, record);
        }
        return read;
      },
    };
    const model = await modelAt(home, session, io);
    expect(swapped).toBe(true);
    expect(model.sent.map((entry) => entry.key)).toEqual(['desk-30019999']); // the new record's, read whole
  });

  it('reads again where the inbox grew while the press file was read, so the act at the Mac stands first', async () => {
    const home = tempDir();
    const session = seedRecord(home, 'press-answer-applied'); // desk-3001a001 answers q1 in the press file
    const record = join(sheetRoot(home), session);
    let grown = false;
    let reads = 0;
    const io: RecordIo = {
      ...recordIo,
      readState: async (path) => ((reads += 1), recordIo.readState(path)),
      readTail: async (path, offset) => {
        const read = await recordIo.readTail(path, offset);
        if (!grown && path.endsWith('press.jsonl')) {
          grown = true;
          appendFileSync(join(record, 'inbox.jsonl'), '{"v":1,"key":"maws-30010001","kind":"answer","id":"q1","revision":1,"picks":["OAuth"],"by":"maws","at":"2026-11-23T11:06:00.000Z"}\n');
        }
        return read;
      },
    };
    const model = await modelAt(home, session, io);
    expect(reads).toBe(4); // two snapshots
    expect(model.open.find((question) => question.id === 'q1')!.queued?.key).toBe('maws-30010001');
    expect(model.sent.map((entry) => [entry.key, entry.state])).toEqual([
      ['maws-30010001', 'queued'],
      ['desk-3001a001', 'queued'],
    ]);
  });

  it('reads again where only the record’s nonce changed, a record made again on the same device and inode', async () => {
    const home = tempDir();
    const session = seedRecord(home, 'press-answer-applied'); // its press file holds desk-3001a001, unjudged
    const record = join(sheetRoot(home), session);
    writeFileSync(join(record, '.incarnation'), `${'a'.repeat(32)}\n`);
    let remade = false;
    const io: RecordIo = {
      ...recordIo,
      readTail: async (path, offset) => {
        const read = await recordIo.readTail(path, offset);
        if (!remade && path.endsWith('press.jsonl')) {
          // the same directory, another record in it: a new nonce, the same state and inbox, another press's line
          remade = true;
          writeFileSync(join(record, '.incarnation'), `${'b'.repeat(32)}\n`);
          writeFileSync(join(record, 'press.jsonl'), pressed({ key: 'desk-30019998', kind: 'dismiss', id: 'q2', bound: { id: 'q2', revision: 1, digest: 'f'.repeat(64) } }));
        }
        return read;
      },
    };
    const model = await modelAt(home, session, io);
    expect(remade).toBe(true);
    expect(model.sent.map((entry) => entry.key)).toEqual(['desk-30019998']);
  });

  it('verifies no snapshot on an inbox size it could not learn, and learns absence as 0', async () => {
    const home = tempDir();
    const session = seedRecord(home, 'press-answer-applied');
    const record = join(sheetRoot(home), session);
    rmSync(join(record, 'inbox.jsonl')); // read as empty, size 0: an unknown size must not pass for it
    let probes = 0;
    const unknown: RecordIo = { ...recordIo, size: async () => ((probes += 1), 'unknown' as const) };
    expect(await readRecord(home, session, unknown)).toEqual({ busy: true });
    expect(probes).toBe(4);
    expect((await modelAt(home, session)).sent.map((entry) => entry.key)).toEqual(['desk-3001a001']); // the true size verifies
    expect(await recordIo.size(join(record, 'inbox.jsonl'))).toBe(0);
    expect(await recordIo.size(join(record, 'state.json', 'below'))).toBe('unknown'); // ENOTDIR: no absence
    expect(await recordIo.size(join(record, 'press.jsonl'))).toBe(readFileSync(join(record, 'press.jsonl')).length);
  });

  it('says a record whose press file is a link is unreadable, as an inbox that is one is, and names its keeper', async () => {
    const home = tempDir();
    const session = seedRecord(home, 'references');
    const elsewhere = join(tempDir(), 'press.jsonl');
    writeFileSync(elsewhere, '');
    symlinkSync(elsewhere, pressFile(home, session));
    expect(await readRecord(home, session)).toEqual({ unreadable: UNREADABLE.notFile, kept: { keeper: session, keeperGen: 0 } });
  });
});

// §W5: what `put` prints for a press. The door's client, given that object as the command's output, answers every
// result of it, the dismissal's `stale` among them, and the wire carries it to a window
describe('the door’s client, given what put prints for a press', () => {
  it('answers every result of examples/door/press-results.json', async () => {
    const printed = join(SET, 'examples/door/press-results.json');
    const { session, results } = readJson(printed) as { session: string; results: { key: string; kind: string; id?: string; target?: string }[] };
    const home = tempDir();
    expect(seedRecord(home, 'press-answer-applied')).toBe(session);
    const shown = join(tempDir(), 'results.json');
    writeFileSync(shown, readFileSync(printed));
    const lines = results.map(({ key, kind, id, target }): SheetLine =>
      kind === 'retract' ? { v: 1, key, kind: 'retract', target: target!, by: 'desk' } : kind === 'dismiss' ? { v: 1, key, kind: 'dismiss', id: id!, by: 'desk' } : { v: 1, key, kind: 'answer', id: id!, revision: 1, picks: ['OAuth'], by: 'desk' },
    );
    const cli = { path: FAKE_SMINOS, env: { PATH: process.env.PATH ?? '', SMINOS_HOME: home, FAKE_SMINOS_RESULTS: shown }, source: 'named' as const };
    const answered = await putLines(cli, session, lines, 10_000);
    expect(answered).toEqual({ ok: true, results });
    for (const result of results) expect(SheetPutEntrySchema.safeParse(result).error, result.key).toBeUndefined();
    expect(validateCommandOutput('sheet.put', answered).ok).toBe(true);
    // A reader of version 4 holds every verdict a press's line can have, a dismissal's `stale` among them
    expect(results.map((result) => sentOfPut(SheetPutEntrySchema.parse(result))?.state ?? null)).toEqual(['accepted', 'stale', 'stale', 'closed', 'retracted', 'too-late']);
  });
});
