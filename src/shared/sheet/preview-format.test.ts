// The question sheet's C9, Track H, in MAWS (docs/doperpowers/plans/2026-12-06-question-sheet-c9.md, M1; the sminos
// side's §S7 and §S8, rows 1 and 2): the set at version 5, read, sent and answered by the reader, the digest, the remote
// view, the cards and the door's client as they stood before C9. Each case new in version 5 publishes
// `earlier.<side>.json`, the model a reader of version 4 computes, which copies a stored question whole: an option's
// `previewFormat` is in it as stored, and it equals the case's `show.*`, which the walkers of the set hold this reader
// (one of version 4, since the hosted store's H4) to (read.test.ts, reader.test.ts, cards.test.ts). Nothing here is a
// reader of the marker.
import { chmodSync, cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { HandlerContext, HandlerOp } from '@shared/ipc/client';
import type { CommandName, CommandOutput } from '@shared/ipc/schema';
import { validateCommandInput, validateCommandOutput } from '@shared/ipc/validate';
import { registerSheetRemote } from '../../services/sheet/remote';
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

// The ways a sheet is read and answered, through the wire's handlers over the real service and the stand-in door. Each
// reply crosses the IPC boundary as it does in production: serialized, read back, and parsed by its command's own output
// schema (a validator that refused, or cut, a marked or long preview fails here); the parsed value is what each client
// is handed: this machine's window (`sheet.read`), a native device (`sheet.view` and `sheet.lookup`, made back into a
// model by `modelOfView`), and the phone (`sheet.cards`, whose page desk-web's part parses again in its envelope).
const SESSION = '5eed0000-0000-4000-8000-000000000041'; // mixed's
const AT = '2026-12-06T10:00:00.000Z';
// The stand-in door behind a static shell script that writes down each run's arguments, one run a line, tab between
// them; where it writes and what it runs are its environment's, which the service hands every run of the door
const RECORDING_DOOR = '#!/bin/sh\nprintf \'%s\\t\' "$@" >> "$C9_DOOR_RUNS"\nprintf \'\\n\' >> "$C9_DOOR_RUNS"\nexec "$C9_STAND_IN" "$@"\n';

function wired<N extends CommandName>(name: N, reply: unknown): CommandOutput<N> {
  const parsed = validateCommandOutput(name, JSON.parse(JSON.stringify(reply)));
  if (!parsed.ok) throw new Error(`invalid output of ${name}: ${JSON.stringify(parsed.error.issues)}`);
  return parsed.value as CommandOutput<N>;
}

/** A service over a scratch home that `seed` fills, the wire's handlers over it, and the three clients' reads. */
function start(seed: (home: string) => void) {
  const home = tempDir();
  const cli = join(tempDir(), 'sminos');
  const runs = join(tempDir(), 'runs');
  writeFileSync(cli, RECORDING_DOOR);
  chmodSync(cli, 0o755);
  const service = createSheetService({
    home: Promise.resolve(home),
    shell: Promise.resolve({ PATH: process.env.PATH ?? '', C9_DOOR_RUNS: runs, C9_STAND_IN: FAKE_SMINOS }),
    env: { MAWS_SMINOS_CLI: cli },
    configHome: Promise.resolve(join(home, 'no-config')),
    sessionOf: () => null,
    onSessionsChanged: () => () => {},
    emit: () => {},
    timing: { pollMs: 40, debounceMs: 10, putMs: 10_000 },
  });
  services.push(service);
  seed(home);
  const handlers = new Map<string, (input: unknown, context: HandlerContext) => unknown>();
  const register = ((name: string, handler: (input: unknown, context: HandlerContext) => unknown) => void handlers.set(name, handler)) as never;
  registerSheet(service, register);
  registerSheetRemote(service, register, { bindings: { ready: () => true, of: () => null } });
  const client = { id: 'endpoint/device', onGone: () => () => {} } as unknown as HandlerContext['client'];
  const claim = (clientClass: HandlerOp['clientClass']): HandlerContext => ({ client, remote: true, op: { opId: 'op-1', opCreated: AT, member: 'member-a', device: 'device-1', fingerprint: 'fp', clientClass } });
  const ask = async <N extends CommandName>(name: N, input: unknown, context: HandlerContext): Promise<CommandOutput<N>> => wired(name, await handlers.get(name)!(input, context));

  const windowRead = async (session: string) => (await ask('sheet.read', { session }, { client })).model;
  const nativeRead = async (session: string): Promise<SheetModel> => {
    let held: HeldPages = null;
    let whole: SheetViewWhole | null = null;
    for (let page = 0; whole === null; page += 1) ({ held, whole } = takePage(held, await ask('sheet.view', { session, page }, claim('native-mac'))));
    const remade = modelOfView(whole!, await ask('sheet.lookup', { session, keys: [], ids: [] }, claim('native-mac')))!;
    expect(remade.tooLarge).toEqual({ questions: new Set(), outcomes: new Set() });
    return remade.model;
  };
  const phoneRead = async (session: string): Promise<SheetQuestion[]> => {
    const shown: SheetQuestion[] = [];
    const first = await ask('sheet.cards', { session, page: 0 }, claim('web-cards'));
    for (let page = 0; page < first.page.pages; page += 1) {
      const cards = page === 0 ? first : await ask('sheet.cards', { session, page }, claim('web-cards'));
      // As desk-web's part parses a page (apps/desk-web/src/cards/sheet-part.ts), in its envelope
      const body = SheetCardsBodySchema.parse(JSON.parse(JSON.stringify({ sheet: { state: 'page', page: cards.page, unreadable: cards.unreadable, fresh: cards.fresh } })));
      if (body.sheet.state === 'page') shown.push(...body.sheet.page.items.flatMap((item) => (item.part === 'open' ? [item.question] : [])));
    }
    expect(first.unreadable).toBe(false);
    return shown;
  };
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
  return { service, handlers, client, claim, windowRead, nativeRead, phoneRead, inbox, puts };
}

// §S8, rows 1 and 2; M1's "the view and the cards of those records parse, and their open questions equal the earlier
// model's": each side of each new case, its record as the set holds it (its inbox whole), read by each of the three
describe('each new case, read by the window, a native device and the phone', () => {
  for (const name of NEW) {
    for (const side of SIDES) {
      it(`${name}, ${side}: each read is the earlier model's, its open questions whole`, async () => {
        const session = (readJson(join(FIXTURES, name, 'case.json')) as { session: string }).session;
        const { windowRead, nativeRead, phoneRead } = start((home) => cpSync(join(FIXTURES, name, side), home, { recursive: true }));
        const want = earlierOf(name, side)!;
        expect(await windowRead(session)).toStrictEqual(want);
        expect((await nativeRead(session)).open).toStrictEqual(want.open);
        expect(await phoneRead(session)).toStrictEqual(want.open);
        if (want.open.length > 0) expect(longestOf(want.open)).toBeGreaterThan(LONG);
      });
    }
  }
});

// §S8, rows 1 and 2, and L12: on `mixed`, a read and then an answer to each of its two questions, by each of the three
// ways an answer is made. Each act reaches the door's client with its lines whole; none is refused before it, the
// phone's for a digest that does not meet among the refusals that must not happen. What the door then does with such a
// put is the sminos side's row 7.
describe('the mixed record, answered by each of the three ways', () => {
  const PICKS: Record<string, string> = { q1: 'Sidebar', q2: 'No' }; // q1's pick an option marked html
  // The record before its step: both questions open, nothing queued
  const clean = (home: string) => expect(seedRecord(home, 'mixed')).toBe(SESSION);
  const PUT = ['sheet', 'put', '--session', SESSION];
  const JUDGED = [...PUT, '--keeper', SESSION, '--keeper-gen', '0']; // the record's keeper, as the endpoint judged the put
  const answerOf = (question: SheetQuestion, key: string): SheetLine => ({ v: 1, key, kind: 'answer', id: question.id, revision: question.revision, picks: [PICKS[question.id]!], by: 'maws' });
  // What the door appended: the line as sent with its `by` stamped, and the door's own `at`
  const appended = (line: SheetLine, by: SheetLine['by']) => ({ ...line, by, at: expect.any(String) });
  const cleanOpen = () => earlierOf('mixed', 'before')!.open.map((question) => without(question, 'queued'));

  it('this machine’s window: reads the model, and its two answers reach the door whole', async () => {
    const { handlers, client, windowRead, inbox, puts } = start(clean);
    const model = (await windowRead(SESSION))!;
    expect(model).toStrictEqual({ ...earlierOf('mixed', 'before')!, open: cleanOpen(), sent: [] });
    expect(model.open.map(formatsOf)[0]).toEqual(MARKED);
    expect(model.open.map(previewsOf)).toEqual(storedPreviews('mixed', 'before'));
    expect(longestOf(model.open)).toBeGreaterThan(LONG);
    const sent: SheetLine[] = [];
    for (const [n, question] of model.open.entries()) {
      const line = answerOf(question, `maws-0c9a000${n + 1}`);
      expect(validateCommandInput('sheet.put', { session: SESSION, lines: [line] }).ok).toBe(true);
      expect(wired('sheet.put', await handlers.get('sheet.put')!({ session: SESSION, lines: [line] }, { client }))).toEqual({ ok: true, results: [{ key: line.key, state: 'queued' }] });
      sent.push(line);
    }
    expect(inbox()).toEqual(sent.map((line) => appended(line, 'maws')));
    expect(puts(), 'a local put names no keeper').toEqual([PUT, PUT]);
  });

  it('a native device: reads the view, and its two answers, judged on the record’s keeper, reach the door whole', async () => {
    const { service, handlers, claim, nativeRead, inbox, puts } = start(clean);
    const model = await nativeRead(SESSION);
    expect(model.open).toStrictEqual(cleanOpen());
    expect(model.open.map(formatsOf)[0]).toEqual(MARKED);
    expect(model.open.map(previewsOf)).toEqual(storedPreviews('mixed', 'before'));
    expect(longestOf(model.open)).toBeGreaterThan(LONG);
    const judged = await service.current(SESSION); // what the endpoint judges a put on: the record's keeper and generation
    expect(judged).toEqual({ keeper: SESSION, keeperGen: 0 });
    const sent: SheetLine[] = [];
    for (const [n, question] of model.open.entries()) {
      const line = { ...answerOf(question, `desk-0c9b000${n + 1}`), by: 'desk' as const };
      expect(wired('sheet.put', await handlers.get('sheet.put')!({ session: SESSION, lines: [line], judged }, claim('native-mac')))).toEqual({ ok: true, results: [{ key: line.key, state: 'queued' }] });
      sent.push(line);
    }
    expect(inbox()).toEqual(sent.map((line) => appended(line, 'maws')));
    expect(puts(), 'the judged pair reached the door').toEqual([JUDGED, JUDGED]);
  });

  it('the phone: reads the cards, and its two answers, bound by the digest of the question as its cards gave it, reach the door whole', async () => {
    const { service, handlers, claim, phoneRead, inbox, puts } = start(clean);
    const shown = await phoneRead(SESSION);
    expect(shown).toStrictEqual(cleanOpen());
    expect(shown.map(formatsOf)[0]).toEqual(MARKED);
    expect(shown.map(previewsOf)).toEqual(storedPreviews('mixed', 'before'));
    expect(longestOf(shown)).toBeGreaterThan(LONG);
    const judged = await service.current(SESSION);
    const sent: SheetLine[] = [];
    for (const [n, question] of shown.entries()) {
      const line = { ...answerOf(question, `desk-0c9c000${n + 1}`), by: 'desk' as const };
      const bound: SheetBound[] = [{ key: line.key, id: question.id, revision: question.revision, digest: await questionDigest(question) }];
      expect(validateCommandInput('sheet.put', { session: SESSION, lines: [line], bound }).ok).toBe(true);
      expect(wired('sheet.put', await handlers.get('sheet.put')!({ session: SESSION, lines: [line], bound, judged }, claim('web-cards')))).toEqual({ ok: true, results: [{ key: line.key, state: 'queued' }] });
      sent.push(line);
    }
    expect(inbox()).toEqual(sent.map((line) => appended(line, 'desk')));
    expect(puts(), 'the judged pair reached the door').toEqual([JUDGED, JUDGED]);
  });
});
