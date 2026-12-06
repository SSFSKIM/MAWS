// The question sheet's C10 in MAWS (doperpowers' docs/doperpowers/plans/2026-12-03-question-sheet-c10-press.md, M3,
// §W10's rows 7 and 8, §W11): the set at version 4, read by the reader, the remote view, the cards and the door's client
// as they stood before C10. A case new in version 4 publishes `earlier.<side>.json`, the model a reader of version 3
// computes from its record (J10); nothing here reads a press file, which only a reader of version 4 does (H4's). From
// version 5 (the question sheet's C9, M1) the walks below take its two new cases too, held to the model a reader of
// version 4 computes; what is C9's own is preview-format.test.ts's.
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canonicalize } from 'org-protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { validateCommandOutput } from '@shared/ipc/validate';
import { putLines } from '../../services/sheet/door';
import { readRecord } from '../../services/sheet/reader';
import { cardsPage, lookup, viewPage } from '../../services/sheet/remote';
import { FAKE_SMINOS, seedRecord } from '../../../test/support/sheet-records';
import { boundQuestion, questionDigest } from './bind';
import { SheetCardsBodySchema, cardsOutcome, sentOfPut } from './cards';
import { SheetModelSchema, SheetPutEntrySchema, SheetStateSchema, type SheetLine, type SheetModel } from './model';
import { modelOf } from './read';
import { NEUTRAL_DOOR, modelOfView, takePage, type HeldPages, type SheetViewItem, type SheetViewWhole } from './view';

const SET = join(__dirname, '../../../test/fixtures/sheet/set');
const FIXTURES = join(SET, 'fixtures');
const readJson = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));
const SIDES = ['before', 'after'] as const;
type Side = (typeof SIDES)[number];

const caseOf = (name: string) => readJson(join(FIXTURES, name, 'case.json')) as { session: string };
// The cases that publish what a reader of the version before theirs computes: version 4's ten (§W9), version 5's two
const EARLIER = readdirSync(FIXTURES)
  .filter((name) => existsSync(join(FIXTURES, name, 'earlier.before.json')))
  .sort();
const earlierOf = (name: string, side: Side): SheetModel | null => readJson(join(FIXTURES, name, `earlier.${side}.json`)) as SheetModel | null;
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

describe('the set from version 4', () => {
  it('is version 4 or later, and publishes an earlier model for each of version 4’s ten new cases and version 5’s two', () => {
    expect((readJson(join(SET, 'MANIFEST.json')) as { version: number }).version).toBeGreaterThanOrEqual(4);
    expect(EARLIER).toEqual([
      'html-preview',
      'mixed',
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
    ]);
  });
});

// §W10's row 7: the record is read; a queued press's line is not listed; a press's pending outcome reads accepted; a
// dismissal's `stale` is not seen
describe('the local reader of before C10, on every record of a case that publishes an earlier model', () => {
  for (const name of EARLIER) {
    for (const side of SIDES) {
      it(`${name}, ${side}: its state parses, and the reader answers the earlier model exactly, in place`, async () => {
        const record = recordOf(name, side);
        const want = earlierOf(name, side);
        expect(want, 'every side of a new case holds a record').not.toBeNull();
        const state = SheetStateSchema.safeParse(readJson(join(record, 'state.json')));
        expect(state.error).toBeUndefined();
        const offset = state.data!.inbox.offset;
        const inbox = join(record, 'inbox.jsonl');
        const tail = existsSync(inbox) ? new Uint8Array(readFileSync(inbox)).subarray(offset) : new Uint8Array();
        // The fixtures' referenced files exist on no machine, so every reference reads changed.
        expect(modelOf(state.data!, tail, () => true)).toStrictEqual(want);
        expect(await readRecord(join(FIXTURES, name, side), caseOf(name).session)).toStrictEqual({ model: want });
        expect(SheetModelSchema.safeParse(want).error).toBeUndefined();
      });
    }
  }
});

// §W10's row 8: a remote client of before C10 reads these models through the view, the lookup and the cards, each
// parsed with the wire's schemas as such a client parses them. The service stands in for the record's read; the pages,
// the lookup and the cards are the remote side's own.
describe('the remote client of before C10, through the view and the cards', () => {
  const serviceOf = (model: SheetModel) => ({
    read: async () => model,
    readVerified: async () => ({ fresh: true as const, model }),
    door: () => NEUTRAL_DOOR,
    resolve: () => null,
    summary: () => null,
  });

  for (const name of EARLIER) {
    for (const side of SIDES) {
      it(`${name}, ${side}: its view, lookup and cards parse, and carry the local reader's questions, outcomes and keys`, async () => {
        const model = earlierOf(name, side)!;
        const service = serviceOf(model);
        const session = model.session;
        // What the local reader shows, by the names a remote client sees them by
        const openOf = (m: Pick<SheetModel, 'open'>) => m.open.map((question) => [question.id, question.revision]);
        const pendingOf = (m: Pick<SheetModel, 'pending'>) => m.pending.map((outcome) => [outcome.key, outcome.id, outcome.kind]);
        const hiddenOf = (m: Pick<SheetModel, 'hidden'>) => m.hidden.map((hidden) => hidden.id);
        const sentOf = (m: Pick<SheetModel, 'sent'>) => m.sent.map((entry) => [entry.key, entry.state]).sort();

        // The view, each page as it crosses the wire: validated, then serialized and read back
        let held: HeldPages = null;
        let whole: SheetViewWhole | null = null;
        const first = await viewPage(service, session, 0);
        for (let page = 0; page < first.pages; page += 1) {
          const view = page === 0 ? first : await viewPage(service, session, page);
          expect(validateCommandOutput('sheet.view', view).ok, `view page ${page}`).toBe(true);
          ({ held, whole } = takePage(held, JSON.parse(JSON.stringify(view)) as typeof view));
        }
        expect(whole).not.toBeNull();

        // A client looks up the keys with a verdict; the queued lines are the view's own items
        const keys = model.sent.filter((entry) => entry.state !== 'queued').map((entry) => entry.key);
        const ids = Object.keys(model.closed);
        const known = JSON.parse(JSON.stringify(await lookup(service, session, keys, ids))) as Awaited<ReturnType<typeof lookup>>;
        expect(validateCommandOutput('sheet.lookup', known).ok).toBe(true);
        expect(known.sent.map((entry) => entry.key).sort()).toEqual([...keys].sort());
        const remade = modelOfView(whole!, known);
        expect(SheetModelSchema.safeParse(remade?.model).error).toBeUndefined();
        // §W10's row 8: the view makes back what the local reader shows, no item dropped and none too large
        expect(remade!.tooLarge).toEqual({ questions: new Set(), outcomes: new Set() });
        expect(openOf(remade!.model)).toEqual(openOf(model));
        expect(remade!.model.open).toEqual(model.open);
        expect(pendingOf(remade!.model)).toEqual(pendingOf(model));
        expect(remade!.model.pending).toEqual(model.pending);
        expect(hiddenOf(remade!.model)).toEqual(hiddenOf(model));
        expect(sentOf(remade!.model)).toEqual(sentOf(model));

        // The cards, each page's body as desk-web's part parses it (apps/desk-web/src/cards/sheet-part.ts)
        const items: SheetViewItem[] = [];
        const cards = await cardsPage(service, session, 0);
        for (let page = 0; page < cards.page.pages; page += 1) {
          const answer = page === 0 ? cards : await cardsPage(service, session, page);
          expect(validateCommandOutput('sheet.cards', answer).ok, `cards page ${page}`).toBe(true);
          const body = SheetCardsBodySchema.safeParse(JSON.parse(JSON.stringify({ sheet: { state: 'page', page: answer.page, unreadable: answer.unreadable, fresh: answer.fresh } })));
          expect(body.error, `cards body ${page}`).toBeUndefined();
          if (body.data!.sheet.state === 'page') items.push(...body.data!.sheet.page.items);
        }
        // The same questions, hidden ones and outcomes; an outcome as the cards project it, its receipt for its text
        const part = <P extends SheetViewItem['part']>(which: P) => items.filter((item): item is Extract<SheetViewItem, { part: P }> => item.part === which);
        expect(part('stub')).toEqual([]);
        expect(part('open').map((item) => item.question)).toEqual(model.open);
        expect(part('hidden').map((item) => item.hidden.id)).toEqual(hiddenOf(model));
        expect(pendingOf({ pending: part('pending').map((item) => item.outcome) })).toEqual(pendingOf(model));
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
      // A question with no digest is one the record's schema refuses, so MAWS never takes a digest of it; one it took
      // would be a finding against §W3.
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

// §W5: what `put` prints for a press. The door's client of before C10, given that object as the command's output,
// answers every result of it, the dismissal's `stale` among them, and the wire carries it to a window
describe('the door’s client of before C10, given what put prints for a press', () => {
  it('answers every result of examples/door/press-results.json', async () => {
    const printed = join(SET, 'examples/door/press-results.json');
    const { session, results } = readJson(printed) as { session: string; results: { key: string; kind: string; id?: string; target?: string }[] };
    const home = tempDir();
    expect(seedRecord(home, 'press-answer-applied')).toBe(session);
    const shown = join(tempDir(), 'results.json');
    writeFileSync(shown, readFileSync(printed));
    // A line for each key it answers, of the kind its result names
    const lines = results.map(({ key, kind, id, target }): SheetLine =>
      kind === 'retract' ? { v: 1, key, kind: 'retract', target: target!, by: 'desk' } : kind === 'dismiss' ? { v: 1, key, kind: 'dismiss', id: id!, by: 'desk' } : { v: 1, key, kind: 'answer', id: id!, revision: 1, picks: ['OAuth'], by: 'desk' },
    );
    const cli = { path: FAKE_SMINOS, env: { PATH: process.env.PATH ?? '', SMINOS_HOME: home, FAKE_SMINOS_RESULTS: shown }, source: 'named' as const };
    const answered = await putLines(cli, session, lines, 10_000);
    expect(answered).toEqual({ ok: true, results });
    for (const result of results) expect(SheetPutEntrySchema.safeParse(result).error, result.key).toBeUndefined();
    expect(validateCommandOutput('sheet.put', answered).ok).toBe(true);
    // The phone of before C10 keeps each verdict its model's `sent` can hold; a dismissal's `stale` it cannot, and it
    // claims none for that key
    expect(results.map((result) => sentOfPut(SheetPutEntrySchema.parse(result))?.state ?? null)).toEqual(['accepted', 'stale', null, 'closed', 'retracted', 'too-late']);
  });
});
