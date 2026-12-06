// The question sheet's C9, Track V, in MAWS (docs/doperpowers/plans/2026-12-06-question-sheet-c9.md, M5; the sminos
// side's §S7 and §S8, rows 9 to 11 and 15): the set at version 6, read, sent and answered by this build's reader, the
// digest, the remote view, the cards and the door's client. Each case new in version 6 publishes `earlier.<side>.json`,
// the model a reader of version 5 computes, which copies a stored question whole: its `videos` as stored, with no
// `changed`. M5's rehearsal held the reader of before Track V to those files on the same cases; they stay here as a record
// of what that build computes, read from the files: each is this reader's `show.*` less a video's `changed`, which the
// wire and `filesOf` take as it is sent (the two stages, E1).
import { cpSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { validateCommandInput } from '@shared/ipc/validate';
import { startSheet, stopSheets, wired } from '../../../test/support/sheet-clients';
import { seedRecord } from '../../../test/support/sheet-records';
import { questionDigest, type SheetBound } from './bind';
import { SheetStateSchema, filesOf, type SheetLine, type SheetModel, type SheetQuestion } from './model';
import { modelOf } from './read';

const SET = join(__dirname, '../../../test/fixtures/sheet/set');
const FIXTURES = join(SET, 'fixtures');
const readJson = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));
const NEW = ['video', 'video-revised', 'video-closed', 'mixed-video'] as const; // version 6's cases (§S7)
const SIDES = ['before', 'after'] as const;
type Side = (typeof SIDES)[number];
const sessionOf = (name: string) => (readJson(join(FIXTURES, name, 'case.json')) as { session: string }).session;
const earlierOf = (name: string, side: Side) => readJson(join(FIXTURES, name, `earlier.${side}.json`)) as SheetModel | null;
const showOf = (name: string, side: Side) => readJson(join(FIXTURES, name, `show.${side}.json`)) as SheetModel | null;
const recordOf = (name: string, side: Side) => join(FIXTURES, name, side, 'sheet', sessionOf(name));
const without = <T extends object>(value: T, member: string) => Object.fromEntries(Object.entries(value).filter(([key]) => key !== member)) as T;
// A question's videos as a member a reader of version 5 does not name: read off the model, not through a type that has it
const videosOf = (question: object) => ((question as { videos?: Record<string, unknown>[] }).videos ?? []);
const storedVideos = (name: string, side: Side) => (readJson(join(recordOf(name, side), 'state.json')) as { questions: object[] }).questions.map(videosOf);

// The three recordings of `video`, `video-revised`, `video-closed` and `mixed-video`, and the text and the image beside them
const MP4 = 'e897f04dafca4f8208b128734f8ee6d895286132e5f8a6fbc0ff66292722fd45';
const MOV = 'cb0c9e56eea53a7b0333ba326c127d7f48c06865eb520c393cde883c8b6e756f';
const WEBM = 'db947b7c63bc73ad67128a52fddd20561f45d23097da5c865e148010219ef2db';
const TEXT = '0d4d6c95334d7c788ba001a08253f64e92cef08eaceeece0635e371ea9855066';
const PNG = '36c907715b80d7cdad0e196256966a3353b771387aefb1116d8769dacc81b675';
const VIDEOS = [MP4, MOV, WEBM];
const ORDER = [TEXT, MP4, MOV, PNG, WEBM]; // the entry's order (§S7)

afterEach(stopSheets);

describe('the set at version 6', () => {
  it('is version 6, and publishes what a reader of version 5 computes for each of its four new cases: show less each video’s changed', () => {
    expect((readJson(join(SET, 'MANIFEST.json')) as { version: number }).version).toBe(6);
    for (const name of NEW) {
      for (const side of SIDES) {
        const show = showOf(name, side);
        const taken = show === null ? null : { ...show, open: show.open.map((question) => ('videos' in question ? { ...question, videos: videosOf(question).map((video) => without(video, 'changed')) } : question)) };
        expect(earlierOf(name, side), `${name} ${side}`).toStrictEqual(taken);
      }
    }
    // §S7: the three recordings at places 2, 3 and 5 among the entry's references, a text and an image in `references`
    const [question] = earlierOf('video', 'after')!.open;
    expect(videosOf(question!).map((video) => [video.place, video.mediaType, video.sha256])).toEqual([
      [2, 'video/mp4', MP4],
      [3, 'video/quicktime', MOV],
      [5, 'video/webm', WEBM],
    ]);
    expect(question!.references.map((reference) => [reference.kind, reference.sha256])).toEqual([
      ['text', TEXT],
      ['image', PNG],
    ]);
    expect(earlierOf('video-revised', 'after')!.open.map(videosOf)).toEqual([[]]); // the revise names the text alone
    expect(earlierOf('video-closed', 'after')!.open).toEqual([]);
    expect(earlierOf('mixed-video', 'before')!.open.map((q) => [q.id, videosOf(q).length])).toEqual([['q1', 0], ['q2', 0], ['q3', 3]]);
  });

  // This build's reader on each record: `show.*`, each video with `changed` (the walkers, read.test.ts and reader.test.ts,
  // hold every case to it); `filesOf` lays the files out in the entry's order
  for (const name of NEW) {
    for (const side of SIDES) {
      it(`${name}, ${side}: the reader answers show.${side}.json, each video kept with its changed, and filesOf gives the entry's order`, () => {
        const want = showOf(name, side);
        if (want === null) {
          expect(earlierOf(name, side)).toBeNull();
          return;
        }
        const record = recordOf(name, side);
        const state = SheetStateSchema.safeParse(readJson(join(record, 'state.json')));
        expect(state.error).toBeUndefined();
        const tail = new Uint8Array(readFileSync(join(record, 'inbox.jsonl'))).subarray(state.data!.inbox.offset);
        const model = modelOf(state.data!, tail, () => true);
        expect(model).toStrictEqual(want);
        for (const question of model.open) {
          expect(videosOf(question).every((video) => video.changed === true)).toBe(true);
          const files = filesOf(question);
          expect(files.map((file) => file.sha256)).toEqual(ORDER.filter((hash) => files.some((file) => file.sha256 === hash))); // every file of a question of these cases is one of the five
        }
      });
    }
  }

  it('lays the files of video’s question out as the entry named them: a text, an MP4, a QuickTime file, an image and a WebM file', () => {
    const [question] = showOf('video', 'after')!.open;
    expect(filesOf(question!).map((file) => [file.kind, file.sha256])).toEqual([
      ['text', TEXT],
      ['video', MP4],
      ['video', MOV],
      ['image', PNG],
      ['video', WEBM],
    ]);
  });
});

// §S7: the digest names four members of an option and seven of a reference, and `videos` is none of them
describe('the digest of a question with videos', () => {
  const vectors = readJson(join(SET, 'digest/vectors.json')) as { name: string; question: SheetQuestion; digest: string | null }[];
  const withVideos = vectors.find((vector) => vector.name === 'videos')!;

  it('is the vectors’ digest, which is the digest of the same question without them', async () => {
    expect(videosOf(withVideos.question).length).toBeGreaterThan(0);
    const stripped = without(withVideos.question, 'videos');
    const state = SheetStateSchema.safeParse({ ...(readJson(join(recordOf('mixed-video', 'before'), 'state.json')) as object), questions: [withVideos.question] });
    expect(state.error).toBeUndefined();
    const [question] = modelOf(state.data!, new Uint8Array(), () => true).open;
    expect(withVideos.digest).not.toBeNull();
    expect(await questionDigest(question!)).toBe(withVideos.digest);
    expect(await questionDigest(stripped)).toBe(withVideos.digest);
  });
});

// §S8, rows 9 and 10: each side of each new case, its record as the set holds it (its inbox whole), read by each of the
// three ways a sheet is read (test/support/sheet-clients.ts)
describe('each new case, read by the window, a native device and the phone', () => {
  for (const name of NEW) {
    for (const side of SIDES) {
      it(`${name}, ${side}: each read is this reader's model, its open questions whole, each video with its changed`, async () => {
        const want = showOf(name, side);
        const { windowRead, nativeRead, phoneRead } = startSheet((home) => cpSync(join(FIXTURES, name, side), home, { recursive: true }));
        const session = sessionOf(name);
        expect(await windowRead(session)).toStrictEqual(want);
        expect((await nativeRead(session)).open).toStrictEqual(want?.open ?? []);
        expect(await phoneRead(session)).toStrictEqual(want?.open ?? []);
      });
    }
  }
});

// §S8, rows 9, 10 and 15, and L12's Track V row: on `mixed-video`, a read and then an answer to each of its three
// questions, by each of the three ways an answer is made. Each act reaches the door's client with its lines whole; none
// is refused before it, the phone's for a digest that does not meet among the refusals that must not happen. What the door
// then does with such a put is the sminos side's row 15.
describe('the mixed-video record, answered by each of the three ways', () => {
  const SESSION = sessionOf('mixed-video');
  const PICKS: Record<string, string> = { q1: 'Tabs', q2: 'No', q3: 'Yes' }; // q3 the question with the recordings
  // The record before its step: the three questions open, nothing queued
  const clean = (home: string) => expect(seedRecord(home, 'mixed-video')).toBe(SESSION);
  const PUT = ['sheet', 'put', '--session', SESSION];
  const JUDGED = [...PUT, '--keeper', SESSION, '--keeper-gen', '0']; // the record's keeper, as the endpoint judged the put
  const answerOf = (question: SheetQuestion, key: string): SheetLine => ({ v: 1, key, kind: 'answer', id: question.id, revision: question.revision, picks: [PICKS[question.id]!], by: 'maws' });
  // What the door appended: the line as sent with its `by` stamped, and the door's own `at`
  const appended = (line: SheetLine, by: SheetLine['by']) => ({ ...line, by, at: expect.any(String) });
  const cleanOpen = () => showOf('mixed-video', 'before')!.open.map((question) => without(question, 'queued'));
  // each video as stored, with the `changed` this reader adds (the fixtures' files are on no machine: changed)
  const withVideos = (open: readonly SheetQuestion[]) => expect(open.map((question) => videosOf(question))).toEqual(storedVideos('mixed-video', 'before').map((videos) => videos.map((video) => ({ ...video, changed: true }))));

  it('this machine’s window: reads the model, and its three answers reach the door whole', async () => {
    const { handlers, client, windowRead, inbox, puts } = startSheet(clean);
    const model = (await windowRead(SESSION))!;
    expect(model).toStrictEqual({ ...showOf('mixed-video', 'before')!, open: cleanOpen(), sent: [] });
    withVideos(model.open);
    const sent: SheetLine[] = [];
    for (const [n, question] of model.open.entries()) {
      const line = answerOf(question, `maws-0c9e000${n + 1}`);
      expect(validateCommandInput('sheet.put', { session: SESSION, lines: [line] }).ok).toBe(true);
      expect(wired('sheet.put', await handlers.get('sheet.put')!({ session: SESSION, lines: [line] }, { client }))).toEqual({ ok: true, results: [{ key: line.key, state: 'queued' }] });
      sent.push(line);
    }
    expect(inbox(SESSION)).toEqual(sent.map((line) => appended(line, 'maws')));
    expect(puts(), 'a local put names no keeper').toEqual([PUT, PUT, PUT]);
  });

  it('a native device: reads the view, and its three answers, judged on the record’s keeper, reach the door whole', async () => {
    const { service, handlers, claim, nativeRead, inbox, puts } = startSheet(clean);
    const model = await nativeRead(SESSION);
    expect(model.open).toStrictEqual(cleanOpen());
    withVideos(model.open);
    const judged = await service.current(SESSION); // what the endpoint judges a put on: the record's keeper and generation
    expect(judged).toEqual({ keeper: SESSION, keeperGen: 0 });
    const sent: SheetLine[] = [];
    for (const [n, question] of model.open.entries()) {
      const line = { ...answerOf(question, `desk-0c9f000${n + 1}`), by: 'desk' as const };
      expect(wired('sheet.put', await handlers.get('sheet.put')!({ session: SESSION, lines: [line], judged }, claim('native-mac')))).toEqual({ ok: true, results: [{ key: line.key, state: 'queued' }] });
      sent.push(line);
    }
    expect(inbox(SESSION)).toEqual(sent.map((line) => appended(line, 'maws')));
    expect(puts(), 'the judged pair reached the door').toEqual([JUDGED, JUDGED, JUDGED]);
  });

  it('the phone: reads the cards, and its three answers, bound by the digest of the question as its cards gave it, reach the door whole', async () => {
    const { service, handlers, claim, phoneRead, inbox, puts } = startSheet(clean);
    const shown = await phoneRead(SESSION);
    expect(shown).toStrictEqual(cleanOpen());
    withVideos(shown);
    const judged = await service.current(SESSION);
    const sent: SheetLine[] = [];
    for (const [n, question] of shown.entries()) {
      const line = { ...answerOf(question, `desk-0c9d000${n + 1}`), by: 'desk' as const };
      const bound: SheetBound[] = [{ key: line.key, id: question.id, revision: question.revision, digest: await questionDigest(question) }];
      expect(validateCommandInput('sheet.put', { session: SESSION, lines: [line], bound }).ok).toBe(true);
      expect(wired('sheet.put', await handlers.get('sheet.put')!({ session: SESSION, lines: [line], bound, judged }, claim('web-cards')))).toEqual({ ok: true, results: [{ key: line.key, state: 'queued' }] });
      sent.push(line);
    }
    expect(inbox(SESSION)).toEqual(sent.map((line) => appended(line, 'desk')));
    expect(puts(), 'the judged pair reached the door').toEqual([JUDGED, JUDGED, JUDGED]);
  });
});

// §S8, row 11, and E4: no entrance serves a video's bytes as a body. Each resolves a hash against `references` and opens a
// file under `refs/`, and a video is in neither; this build's `sheet.body` refuses a video's hash before it looks
// (`bodyFrom`). The text and the image of the same question are served, as controls. The sealed entrances' own case,
// through the endpoint with every open counted, is test/endpoint/sheet-video.test.ts's.
describe('a video’s hash, asked of each entrance', () => {
  const SESSION = sessionOf('mixed-video');

  it.skip('is gone to this machine’s window and to a native device, and not allowed to the phone; the same question’s text and image are served', async () => {
    const { service, handlers, client, claim } = startSheet((home) => void seedRecord(home, 'mixed-video'));
    const asks = [
      ['the window', (ref: string) => handlers.get('sheet.body')!({ session: SESSION, of: { ref } }, { client })],
      ['a native device', (ref: string) => handlers.get('sheet.body')!({ session: SESSION, of: { ref } }, claim('native-mac'))],
    ] as const;
    for (const [who, ask] of asks) {
      expect(wired('sheet.body', await ask(TEXT)), who).toMatchObject({ kind: 'text', text: expect.stringContaining('step1') });
      expect(wired('sheet.body', await ask(PNG)), who).toMatchObject({ kind: 'image', mediaType: 'image/png' });
      for (const ref of VIDEOS) expect(wired('sheet.body', await ask(ref)), `${who} ${ref}`).toMatchObject({ kind: 'gone' });
    }
    const phone = (ref: string) => handlers.get('sheet.cardsBody')!({ session: SESSION, ref }, claim('web-cards'));
    expect(wired('sheet.cardsBody', await phone(TEXT))).toMatchObject({ allowed: true, body: { kind: 'text' } });
    expect(wired('sheet.cardsBody', await phone(PNG))).toMatchObject({ allowed: true, body: { kind: 'image' } });
    for (const ref of VIDEOS) expect(wired('sheet.cardsBody', await phone(ref)), ref).toMatchObject({ allowed: false });
    for (const ref of VIDEOS) expect(await service.body(SESSION, { ref }), ref).toEqual({ kind: 'gone' });
  });
});
