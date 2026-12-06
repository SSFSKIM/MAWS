// The question sheet's C9, Track H, in MAWS (docs/doperpowers/plans/2026-12-06-question-sheet-c9.md, M1; the sminos
// side's §S7 and §S8, rows 1 and 2): the set at version 5, read, sent and answered by the reader, the digest, the remote
// view, the cards and the door's client as they stood before C9. Each case new in version 5 publishes
// `earlier.<side>.json`, the model a reader of version 4 computes, which copies a stored question whole: an option's
// `previewFormat` is in it as stored, and it equals the case's `show.*`, which the walkers of the set hold this reader
// (one of version 4, since the hosted store's H4) to (read.test.ts, reader.test.ts, cards.test.ts). Nothing here is a
// reader of the marker.
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { HandlerContext, HandlerOp } from '@shared/ipc/client';
import { validateCommandInput } from '@shared/ipc/validate';
import { cardsPage, lookup, registerSheetRemote, viewPage } from '../../services/sheet/remote';
import { createSheetService, registerSheet, type SheetService } from '../../services/sheet/service';
import { FAKE_SMINOS, seedRecord } from '../../../test/support/sheet-records';
import { questionDigest, type SheetBound } from './bind';
import { SheetCardsBodySchema } from './cards';
import { SheetStateSchema, type SheetLine, type SheetModel, type SheetQuestion } from './model';
import { modelOf } from './read';
import { modelOfView, takePage, type HeldPages, type SheetViewWhole } from './view';

const SET = join(__dirname, '../../../test/fixtures/sheet/set');
const FIXTURES = join(SET, 'fixtures');
const readJson = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));
const NEW = ['html-preview', 'mixed'] as const; // version 5's cases (§S7)
const SIDES = ['before', 'after'] as const;
const earlierOf = (name: string, side: (typeof SIDES)[number]) => readJson(join(FIXTURES, name, `earlier.${side}.json`)) as SheetModel | null;
// The marker as a member a reader of version 4 does not name: read off the model, not through a type that has it
const formatsOf = (question: SheetQuestion) => question.options.map((option) => [option.label, (option as Record<string, unknown>).previewFormat ?? null]);
const MARKED = [['Sidebar', 'html'], ['Tabs', 'html'], ['One page', null]]; // §S7: the marker on two options, nothing kept on the third
const without = <T extends object>(value: T, member: string) => Object.fromEntries(Object.entries(value).filter(([key]) => key !== member)) as T;
const recordOf = (name: string, side: (typeof SIDES)[number]) => join(FIXTURES, name, side, 'sheet', (readJson(join(FIXTURES, name, 'case.json')) as { session: string }).session);
// Each option's preview as the record stores it, question by question: what every way of reading must carry whole
const previewsOf = (question: { options: { preview?: string }[] }) => question.options.map((option) => option.preview ?? null);
// Past the bound of a Markdown preview (8,000 characters): what only an HTML preview may be, which no reader of version 4
// knew could arrive. `html-preview`'s and `mixed`'s first option is a mockup of 9,222.
const LONG = 8_000;
const longestOf = (questions: readonly { options: { preview?: string }[] }[]) => Math.max(0, ...questions.flatMap((question) => question.options.map((option) => option.preview?.length ?? 0)));
const storedPreviews = (name: string, side: (typeof SIDES)[number]) => (readJson(join(recordOf(name, side), 'state.json')) as { questions: { options: { preview?: string }[] }[] }).questions.map(previewsOf);

const scratch: string[] = [];
const services: SheetService[] = [];
afterEach(() => {
  for (const service of services.splice(0)) service.stop();
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'maws-sheet-c9-'));
  scratch.push(dir);
  return dir;
};

describe('the set at version 5', () => {
  it('is version 5, and publishes what a reader of version 4 computes for each of its two new cases, the marker as stored', () => {
    expect((readJson(join(SET, 'MANIFEST.json')) as { version: number }).version).toBe(5);
    for (const name of NEW) {
      for (const side of SIDES) expect(earlierOf(name, side), `${name} ${side}`).not.toBeUndefined();
    }
    expect(earlierOf('html-preview', 'before')!.open).toEqual([]); // the call adds the question
    expect(earlierOf('html-preview', 'after')!.open.map(formatsOf)).toEqual([MARKED]);
    expect(earlierOf('mixed', 'before')!.open.map(formatsOf)).toEqual([MARKED, [['Yes', null], ['No', null]]]);
    expect(earlierOf('mixed', 'after')!.open.map(formatsOf)).toEqual([MARKED]); // the queued answer to the other applied
  });

  // §S8, row 1: the record is read, the marker in the model as stored
  for (const name of NEW) {
    for (const side of SIDES) {
      it(`${name}, ${side}: the reader of before C9 parses the record and answers the earlier model, the marker kept`, () => {
        const record = recordOf(name, side);
        const state = SheetStateSchema.safeParse(readJson(join(record, 'state.json')));
        expect(state.error).toBeUndefined();
        const tail = new Uint8Array(readFileSync(join(record, 'inbox.jsonl'))).subarray(state.data!.inbox.offset);
        const model = modelOf(state.data!, tail, () => true);
        expect(model).toStrictEqual(earlierOf(name, side));
        expect(JSON.stringify(model).includes('"previewFormat":"html"')).toBe(model.open.length > 0);
        expect(model.open.map(previewsOf)).toEqual(storedPreviews(name, side)); // each preview whole, whatever its length
        if (model.open.length > 0) expect(longestOf(model.open)).toBeGreaterThan(LONG);
      });
    }
  }
});

// §S7: the digest names four members of an option, and the marker is none of them
describe('the digest of a question whose option carries the marker', () => {
  const vectors = readJson(join(SET, 'digest/vectors.json')) as { name: string; question: SheetQuestion; digest: string | null }[];
  const marked = vectors.find((vector) => vector.name === 'previewFormat html')!;
  const takenOut = vectors.find((vector) => vector.name === 'previewFormat taken out')!;

  it('is the vectors’ digest, which is the digest of the same question without the member', async () => {
    expect(JSON.stringify(marked.question)).toContain('"previewFormat":"html"');
    const stripped = { ...marked.question, options: marked.question.options.map((option) => without(option, 'previewFormat')) };
    expect(JSON.stringify(stripped)).not.toContain('previewFormat');
    const state = SheetStateSchema.safeParse({ ...(readJson(join(FIXTURES, 'mixed/before/sheet/5eed0000-0000-4000-8000-000000000041/state.json')) as object), questions: [marked.question] });
    expect(state.error).toBeUndefined();
    const [question] = modelOf(state.data!, new Uint8Array(), () => true).open;
    expect(await questionDigest(question!)).toBe(marked.digest);
    expect(await questionDigest(stripped)).toBe(marked.digest);
    expect(takenOut.digest).toBe(marked.digest);
  });
});

// §S8, rows 1 and 2, and L12: on `mixed`, a read and then an answer to each of its two questions, by each of the three
// ways an answer is made, through the wire's handlers over the real service and the stand-in door. Each act reaches the
// door's client with its lines whole; none is refused before it, the phone's for a digest that does not meet among the
// refusals that must not happen. What the door then does with such a put is the sminos side's row 7.
describe('the mixed record, answered by each of the three ways', () => {
  const SESSION = '5eed0000-0000-4000-8000-000000000041';
  const AT = '2026-12-06T10:00:00.000Z';
  const PICKS: Record<string, string> = { q1: 'Sidebar', q2: 'No' }; // q1's pick an option marked html

  function start() {
    const home = tempDir();
    // The stand-in door behind a shell that writes down each run's arguments, one run a line, tab between them
    const cli = join(tempDir(), 'sminos');
    const runs = join(tempDir(), 'runs');
    writeFileSync(cli, `#!/bin/sh\nprintf '%s\\t' "$@" >> "${runs}"\nprintf '\\n' >> "${runs}"\nexec "${FAKE_SMINOS}" "$@"\n`);
    chmodSync(cli, 0o755);
    const service = createSheetService({
      home: Promise.resolve(home),
      shell: Promise.resolve({ PATH: process.env.PATH ?? '' }),
      env: { MAWS_SMINOS_CLI: cli },
      configHome: Promise.resolve(join(home, 'no-config')),
      sessionOf: () => null,
      onSessionsChanged: () => () => {},
      emit: () => {},
      timing: { pollMs: 40, debounceMs: 10, putMs: 10_000 },
    });
    services.push(service);
    expect(seedRecord(home, 'mixed')).toBe(SESSION); // the record before its step: both questions open, nothing queued
    const handlers = new Map<string, (input: unknown, context: HandlerContext) => unknown>();
    const register = ((name: string, handler: (input: unknown, context: HandlerContext) => unknown) => void handlers.set(name, handler)) as never;
    registerSheet(service, register);
    registerSheetRemote(service, register, { bindings: { ready: () => true, of: () => null } });
    const client = { id: 'endpoint/device', onGone: () => () => {} } as unknown as HandlerContext['client'];
    const claim = (clientClass: HandlerOp['clientClass']): HandlerContext => ({ client, remote: true, op: { opId: 'op-1', opCreated: AT, member: 'member-a', device: 'device-1', fingerprint: 'fp', clientClass } });
    const inbox = () =>
      readFileSync(join(home, 'sheet', SESSION, 'inbox.jsonl'), 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Record<string, unknown>);
    // The arguments of every put the door was run with, in order
    const puts = () =>
      (existsSync(runs) ? readFileSync(runs, 'utf8').split('\n') : [])
        .map((run) => run.split('\t').filter(Boolean))
        .filter((args) => args[1] === 'put');
    return { service, handlers, client, claim, inbox, puts };
  }
  const PUT = ['sheet', 'put', '--session', SESSION];
  const JUDGED = [...PUT, '--keeper', SESSION, '--keeper-gen', '0']; // the record's keeper, as the endpoint judged the put
  const answerOf = (question: SheetQuestion, key: string): SheetLine => ({ v: 1, key, kind: 'answer', id: question.id, revision: question.revision, picks: [PICKS[question.id]!], by: 'maws' });
  // What the door appended: the line as sent with its `by` stamped, and the door's own `at`
  const appended = (line: SheetLine, by: SheetLine['by']) => ({ ...line, by, at: expect.any(String) });

  it('this machine’s window: reads the model, and its two answers reach the door whole', async () => {
    const { handlers, client, inbox, puts } = start();
    const { model } = (await handlers.get('sheet.read')!({ session: SESSION }, { client })) as { model: SheetModel };
    expect(model).toStrictEqual({ ...earlierOf('mixed', 'before')!, open: earlierOf('mixed', 'before')!.open.map((question) => without(question, 'queued')), sent: [] });
    expect(model.open.map(formatsOf)[0]).toEqual(MARKED);
    expect(model.open.map(previewsOf)).toEqual(storedPreviews('mixed', 'before'));
    expect(longestOf(model.open)).toBeGreaterThan(LONG);
    const sent: SheetLine[] = [];
    for (const [n, question] of model.open.entries()) {
      const line = answerOf(question, `maws-0c9a000${n + 1}`);
      expect(validateCommandInput('sheet.put', { session: SESSION, lines: [line] }).ok).toBe(true);
      expect(await handlers.get('sheet.put')!({ session: SESSION, lines: [line] }, { client })).toEqual({ ok: true, results: [{ key: line.key, state: 'queued' }] });
      sent.push(line);
    }
    expect(inbox()).toEqual(sent.map((line) => appended(line, 'maws')));
    expect(puts(), 'a local put names no keeper').toEqual([PUT, PUT]);
  });

  it('a native device: reads the view, and its two answers, judged on the record’s keeper, reach the door whole', async () => {
    const { service, handlers, claim, inbox, puts } = start();
    let held: HeldPages = null;
    let whole: SheetViewWhole | null = null;
    const first = await viewPage(service, SESSION, 0);
    for (let page = 0; page < first.pages; page += 1) ({ held, whole } = takePage(held, JSON.parse(JSON.stringify(page === 0 ? first : await viewPage(service, SESSION, page))) as typeof first));
    const remade = modelOfView(whole!, await lookup(service, SESSION, [], []))!;
    expect(remade.tooLarge).toEqual({ questions: new Set(), outcomes: new Set() });
    expect(remade.model.open.map(formatsOf)[0]).toEqual(MARKED);
    expect(remade.model.open.map(previewsOf)).toEqual(storedPreviews('mixed', 'before'));
    expect(longestOf(remade.model.open)).toBeGreaterThan(LONG);
    const judged = await service.current(SESSION); // what the endpoint judges a put on: the record's keeper and generation
    expect(judged).toEqual({ keeper: SESSION, keeperGen: 0 });
    const sent: SheetLine[] = [];
    for (const [n, question] of remade.model.open.entries()) {
      const line = { ...answerOf(question, `desk-0c9b000${n + 1}`), by: 'desk' as const };
      expect(await handlers.get('sheet.put')!({ session: SESSION, lines: [line], judged }, claim('native-mac'))).toEqual({ ok: true, results: [{ key: line.key, state: 'queued' }] });
      sent.push(line);
    }
    expect(inbox()).toEqual(sent.map((line) => appended(line, 'maws')));
    expect(puts(), 'the judged pair reached the door').toEqual([JUDGED, JUDGED]);
  });

  it('the phone: reads the cards, and its two answers, bound by the digest of the question as its cards gave it, reach the door whole', async () => {
    const { service, handlers, claim, inbox, puts } = start();
    const cards = await cardsPage(service, SESSION, 0);
    expect(cards.page.pages).toBe(1);
    // As desk-web's part parses a page (apps/desk-web/src/cards/sheet-part.ts), after the wire
    const body = SheetCardsBodySchema.parse(JSON.parse(JSON.stringify({ sheet: { state: 'page', page: cards.page, unreadable: cards.unreadable, fresh: cards.fresh } })));
    const shown = body.sheet.state === 'page' ? body.sheet.page.items.flatMap((item) => (item.part === 'open' ? [item.question] : [])) : [];
    expect(shown.map((question) => question.id)).toEqual(['q1', 'q2']);
    expect(shown.map(formatsOf)[0]).toEqual(MARKED);
    expect(shown.map(previewsOf)).toEqual(storedPreviews('mixed', 'before'));
    expect(longestOf(shown)).toBeGreaterThan(LONG);
    const judged = await service.current(SESSION);
    const sent: SheetLine[] = [];
    for (const [n, question] of shown.entries()) {
      const line = { ...answerOf(question, `desk-0c9c000${n + 1}`), by: 'desk' as const };
      const bound: SheetBound[] = [{ key: line.key, id: question.id, revision: question.revision, digest: await questionDigest(question) }];
      expect(validateCommandInput('sheet.put', { session: SESSION, lines: [line], bound }).ok).toBe(true);
      expect(await handlers.get('sheet.put')!({ session: SESSION, lines: [line], bound, judged }, claim('web-cards'))).toEqual({ ok: true, results: [{ key: line.key, state: 'queued' }] });
      sent.push(line);
    }
    expect(inbox()).toEqual(sent.map((line) => appended(line, 'desk')));
    expect(puts(), 'the judged pair reached the door').toEqual([JUDGED, JUDGED]);
  });
});
