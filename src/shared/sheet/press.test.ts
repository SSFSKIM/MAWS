// The hosted store's H4 (docs/doperpowers/plans/2026-12-06-hosted-store-h4-questions.md, M2; acceptance 2): MAWS's
// reader is a reader of the set's version 4. It reads `press.jsonl` beside the inbox as one snapshot (the set's README,
// "A reader's snapshot"; C10's J16), a key's verdict from `laterVerdicts` and then `verdicts`, and lists a press's line
// that waits as queued. Held here to the press's lines of the door's examples, the digest's vectors, the snapshot's races,
// the stamp, and what the wire and the sealed link carry to a peer of before (§W10's row 9); read.test.ts holds the model
// to every case of the set.
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canonicalize } from 'org-protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { validateCommandOutput } from '@shared/ipc/validate';
import { UNREADABLE, readRecord, recordIo, recordStamp, recordStampSync, sheetRoot, type RecordIo } from '../../services/sheet/reader';
import { cardsPage, lookup, viewPage } from '../../services/sheet/remote';
import { seedRecord } from '../../../test/support/sheet-records';
import { boundQuestion, questionDigest } from './bind';
import { SheetCardsBodySchema, cardsOutcome } from './cards';
import { SheetModelSchema, SheetStateSchema, type SheetModel } from './model';
import { modelOf, pressLineError, wireModel } from './read';
import { NEUTRAL_DOOR, SheetLookupSchema, modelOfView, takePage, type HeldPages, type SheetViewItem, type SheetViewWhole } from './view';

const SET = join(__dirname, '../../../test/fixtures/sheet/set');
const FIXTURES = join(SET, 'fixtures');
const readJson = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));

const caseOf = (name: string) => readJson(join(FIXTURES, name, 'case.json')) as { session: string };
const recordOf = (name: string, side: 'before' | 'after') => join(FIXTURES, name, side, 'sheet', caseOf(name).session);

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

  // a press queued, a press's outcome, and a dismissal's stale, which the wire leaves out
  for (const [name, side] of [['press-answer-applied', 'before'], ['press-answer-applied', 'after'], ['press-stale', 'after']] as const) {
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
});

// §W3, L15: the set publishes the digest's definition; MAWS's function gives the same value, taken over the question
// as the reader models it from a record that holds the vector's
describe('the digest of the set’s vectors', () => {
  const vectors = readJson(join(SET, 'digest/vectors.json')) as { name: string; question: unknown; canonical: string | null; digest: string | null }[];
  const base = readJson(join(recordOf('press-answer-applied', 'before'), 'state.json')) as Record<string, unknown>;
  const stateWith = (question: unknown) => ({ ...base, questions: [question] });

  for (const vector of vectors) {
    if (vector.digest === null) continue; // a question the record's schema refuses, so MAWS never takes a digest of it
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
    .map((file) => ({ name: file.replace('.case.json', ''), ...(readJson(join(examples, file)) as { stdin: string }) }))
    .filter(({ name }) => !['press-on-empty-record', 'press-pick-no-label', 'press-pick-unbound'].includes(name));

  for (const { name, stdin } of cases) {
    it(`${name}: a line is refused by its own rules`, () => {
      const errors = stdin
        .split('\n')
        .filter((line) => line !== '')
        .map((line) => pressLineError(JSON.parse(line), false));
      expect(errors.some((error) => error !== null)).toBe(true);
    });
  }

  it('holds a line of the press file to the door’s at, and a caller’s line to none', () => {
    const line = readFileSync(join(recordOf('press-answer-applied', 'before'), 'press.jsonl'), 'utf8').split('\n')[0]!;
    const stamped = JSON.parse(line) as Record<string, unknown>;
    expect(pressLineError(stamped, true)).toBeNull();
    expect(pressLineError(stamped, false)).not.toBeNull();
    const handed = Object.fromEntries(Object.entries(stamped).filter(([field]) => field !== 'at'));
    expect(pressLineError(handed, false)).toBeNull();
    expect(pressLineError(handed, true)).not.toBeNull();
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
