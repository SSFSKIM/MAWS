// A video's bytes on this machine (the question sheet's C9, Track V: docs/doperpowers/plans/2026-12-06-question-sheet-c9.md,
// E3, E4, §I2): `sheet.file` reads a video of an open question a page at a time from `videos/` of the record its model was
// read from, the type read from its bytes and its length the model's; anything else is `gone`. `sheet.body` never answers
// a video, by the hash's being a video's and not by the lookup's finding no reference. The service is the real one over a
// scratch home seeded from the pin's `mixed-video`, through the wire's handlers.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ATTACHED_PAGE_BYTES } from '@shared/attached-files/kinds';
import type { HandlerContext } from '@shared/ipc/client';
import type { SheetFileRead } from '@shared/sheet/model';
import { startSheet, stopSheets, wired } from '../../../test/support/sheet-clients';
import { SHEET_FIXTURES, closedDismissed, rewriteState, seedRecord, type StoredState } from '../../../test/support/sheet-records';
import { readVideo } from './files';
import { readRecord } from './reader';

afterEach(() => {
  vi.restoreAllMocks();
  stopSheets();
});

const SESSION = '5eed0000-0000-4000-8000-000000000045'; // mixed-video: q3 open with three recordings
const NONE = '5eed0000-0000-4000-8000-0000000000c9'; // a session with no record
const MP4 = 'e897f04dafca4f8208b128734f8ee6d895286132e5f8a6fbc0ff66292722fd45';
const MOV = 'cb0c9e56eea53a7b0333ba326c127d7f48c06865eb520c393cde883c8b6e756f';
const WEBM = 'db947b7c63bc73ad67128a52fddd20561f45d23097da5c865e148010219ef2db';
const TEXT = '0d4d6c95334d7c788ba001a08253f64e92cef08eaceeece0635e371ea9855066';
const PNG = '36c907715b80d7cdad0e196256966a3353b771387aefb1116d8769dacc81b675';
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const pinned = (hash: string) => readFileSync(join(SHEET_FIXTURES, 'mixed-video/before/sheet', SESSION, 'videos', hash));

// A recording of more than two pages, an MP4 by its first bytes
const LONG = Buffer.concat([pinned(MP4), Buffer.alloc(2 * ATTACHED_PAGE_BYTES + 12_345, 0x5a)]);
const LONG_HASH = sha(LONG);
type Video = Record<string, unknown>;
const videosOf = (state: StoredState) => (state.questions.find((q) => q.id === 'q3')!.videos as Video[]);
// mixed-video's q3 with the long recording in place of its MP4, its bytes under its own hash
const withLong = (state: StoredState): StoredState => ({
  ...state,
  questions: state.questions.map((q) => (q.id === 'q3' ? { ...q, videos: videosOf(state).map((v) => (v.sha256 === MP4 ? { ...v, sha256: LONG_HASH, bytes: LONG.length, size: LONG.length } : v)) } : q)),
});
const seedLong = (home: string) => {
  expect(seedRecord(home, 'mixed-video', 'before', undefined, withLong)).toBe(SESSION);
  writeFileSync(join(home, 'sheet', SESSION, 'videos', LONG_HASH), LONG);
};
const record = (home: string) => join(home, 'sheet', SESSION);

const LOCAL = (client: HandlerContext['client']): HandlerContext => ({ client });
// A page as its bytes: what a case compares, so a failure's diff is of a line and never of a page of base64
type Shown = Exclude<SheetFileRead, { ok: true }> | { ok: true; kind: string; bytes: number; page: string };
const pageOf = (bytes: Buffer) => `${bytes.length} bytes, sha256 ${sha(bytes)}`;
const shown = (read: SheetFileRead): Shown => (read.ok ? { ok: true, kind: read.kind, bytes: read.bytes, page: pageOf(Buffer.from(read.content, 'base64')) } : read);
const raw = (handlers: Map<string, (input: unknown, context: HandlerContext) => unknown>, context: HandlerContext) => async (video: string, offset = 0, length = ATTACHED_PAGE_BYTES, session = SESSION) =>
  wired('sheet.file', await handlers.get('sheet.file')!({ session, video, offset, length }, context));
const ask = (handlers: Map<string, (input: unknown, context: HandlerContext) => unknown>, context: HandlerContext) => async (video: string, offset = 0, length = ATTACHED_PAGE_BYTES, session = SESSION) =>
  shown(await raw(handlers, context)(video, offset, length, session));

// Every page of a read joined, each page's kind and bytes the first's
async function whole(read: (offset: number) => Promise<SheetFileRead>): Promise<{ kind: string; bytes: number; pages: number; content: Buffer }> {
  const first = await read(0);
  if (!first.ok) throw new Error(`first page: ${first.why}`);
  const parts = [Buffer.from(first.content, 'base64')];
  for (let at = parts[0]!.length; at < first.bytes; ) {
    const next = await read(at);
    if (!next.ok) throw new Error(`page at ${at}: ${next.why}`);
    expect([next.kind, next.bytes]).toEqual([first.kind, first.bytes]);
    const page = Buffer.from(next.content, 'base64');
    expect(page.length).toBeGreaterThan(0); // a page that moves nothing would read forever
    expect(page.length).toBeLessThanOrEqual(ATTACHED_PAGE_BYTES);
    parts.push(page);
    at += page.length;
  }
  return { kind: first.kind, bytes: first.bytes, pages: parts.length, content: Buffer.concat(parts) };
}

describe('sheet.file for a window of this machine', () => {
  it('answers a video of an open question in pages of the same kind and length, which together are the record’s file', async () => {
    const { home, handlers, client } = startSheet(seedLong);
    const file = ask(handlers, LOCAL(client));
    const pages = raw(handlers, LOCAL(client));
    const long = await whole((offset) => pages(LONG_HASH, offset));
    expect([long.kind, long.bytes, long.pages]).toEqual(['video/mp4', LONG.length, 3]);
    expect(long.content.equals(readFileSync(join(record(home), 'videos', LONG_HASH)))).toBe(true);
    for (const [hash, kind] of [[MOV, 'video/quicktime'], [WEBM, 'video/webm']] as const) {
      const small = await whole((offset) => pages(hash, offset));
      expect([small.kind, small.bytes, small.pages]).toEqual([kind, pinned(hash).length, 1]);
      expect(small.content.equals(pinned(hash))).toBe(true);
    }
    // a page asked shorter than the rest, and one at the last byte
    expect(await file(LONG_HASH, 10, 7)).toEqual({ ok: true, kind: 'video/mp4', bytes: LONG.length, page: pageOf(LONG.subarray(10, 17)) });
    expect(await file(LONG_HASH, LONG.length - 1)).toEqual({ ok: true, kind: 'video/mp4', bytes: LONG.length, page: pageOf(LONG.subarray(LONG.length - 1)) });
  });

  it('is gone for a closed question’s video, a reference’s hash, no file’s, a session with no record, and an offset at or past the end', async () => {
    const CLOSED = '5eed0000-0000-4000-8000-000000000044'; // video-closed
    const { service, handlers, client } = startSheet((home) => {
      seedLong(home);
      // video-closed's record after its answer, its question closed, with the QuickTime file an earlier step left
      // in videos/ (the sminos side's row 13): bytes on the disk that no open question names
      expect(seedRecord(home, 'video-closed', 'after')).toBe(CLOSED);
      mkdirSync(join(home, 'sheet', CLOSED, 'videos'));
      writeFileSync(join(home, 'sheet', CLOSED, 'videos', MOV), pinned(MOV));
    });
    const file = ask(handlers, LOCAL(client));
    expect(await file(MOV)).toMatchObject({ ok: true }); // the control: an open question's
    expect(await file(MOV, 0, ATTACHED_PAGE_BYTES, CLOSED)).toEqual({ ok: false, why: 'gone' });
    for (const hash of [TEXT, PNG, 'f'.repeat(64), MP4 /* the pin's MP4, which q3 no longer names */]) expect(await file(hash), hash).toEqual({ ok: false, why: 'gone' });
    expect(await file(MOV, 0, ATTACHED_PAGE_BYTES, NONE)).toEqual({ ok: false, why: 'gone' });
    expect(await file(LONG_HASH, LONG.length)).toEqual({ ok: false, why: 'gone' });
    expect(await file(LONG_HASH, LONG.length + ATTACHED_PAGE_BYTES)).toEqual({ ok: false, why: 'gone' });
    // the service itself, as the page calls it: a name that is no session or no hash, a page out of bounds
    for (const [session, video, offset, length] of [['not-a-session', MOV, 0, 1], [SESSION, 'MOV', 0, 1], [SESSION, MOV, -1, 1], [SESSION, MOV, 0, 0], [SESSION, MOV, 0, ATTACHED_PAGE_BYTES + 1], [SESSION, MOV, 0.5, 1]] as const) {
      expect(shown(await service.file(session, video, offset, length)), `${session} ${video} ${offset} ${length}`).toEqual({ ok: false, why: 'gone' });
    }
  });

  it('is gone for a body that is a link, a directory, of another length or of another type, and for a videos/ that is a link', async () => {
    const { home, handlers, client } = startSheet(seedLong);
    const file = ask(handlers, LOCAL(client));
    const videos = join(record(home), 'videos');
    expect(await file(WEBM)).toMatchObject({ ok: true });
    // another type: a QuickTime file's bytes under the WebM's hash
    writeFileSync(join(videos, WEBM), pinned(MOV));
    expect(await file(WEBM)).toEqual({ ok: false, why: 'gone' });
    // another length: one byte more
    writeFileSync(join(videos, WEBM), Buffer.concat([pinned(WEBM), Buffer.from([0])]));
    expect(await file(WEBM)).toEqual({ ok: false, why: 'gone' });
    // a link to the right bytes
    const elsewhere = join(home, 'elsewhere.webm');
    writeFileSync(elsewhere, pinned(WEBM));
    rmSync(join(videos, WEBM));
    symlinkSync(elsewhere, join(videos, WEBM));
    expect(await file(WEBM)).toEqual({ ok: false, why: 'gone' });
    // a directory
    rmSync(join(videos, WEBM));
    mkdirSync(join(videos, WEBM));
    expect(await file(WEBM)).toEqual({ ok: false, why: 'gone' });
    // the record's videos/ a link to a directory holding the right bytes
    expect(await file(MOV)).toMatchObject({ ok: true });
    const outside = join(home, 'outside-videos');
    mkdirSync(outside);
    writeFileSync(join(outside, MOV), pinned(MOV));
    rmSync(videos, { recursive: true });
    symlinkSync(outside, videos);
    expect(await file(MOV)).toEqual({ ok: false, why: 'gone' });
  });

  it('admits each page by the record as the disk holds it: a question dismissed since the last read is gone at once, its file still there', async () => {
    const { home, handlers, client } = startSheet(seedLong);
    const file = ask(handlers, LOCAL(client));
    expect(await file(LONG_HASH, 0)).toMatchObject({ ok: true, bytes: LONG.length }); // the read the service holds
    // the person dismisses q3; nothing removes its videos/ (the sminos side's row 13), and no poll has run yet
    rewriteState(home, SESSION, closedDismissed('q3', 'page-c9d15e05', '2026-12-06T11:00:00.000Z'));
    expect(await file(LONG_HASH, ATTACHED_PAGE_BYTES)).toEqual({ ok: false, why: 'gone' });
    expect(await file(MOV)).toEqual({ ok: false, why: 'gone' });
    expect(readFileSync(join(record(home), 'videos', LONG_HASH)).length).toBe(LONG.length);
  });

  it('checks the length and the type at every page: a file replaced between two pages answers gone for the next', async () => {
    const { home, handlers, client } = startSheet(seedLong);
    const file = ask(handlers, LOCAL(client));
    expect(await file(LONG_HASH, 0)).toMatchObject({ ok: true, bytes: LONG.length });
    const replaced = Buffer.from(LONG);
    replaced.write('free', 4, 'latin1'); // its first box no longer `ftyp`: no MP4's first bytes, the same length
    writeFileSync(join(record(home), 'videos', LONG_HASH), replaced);
    expect(await file(LONG_HASH, ATTACHED_PAGE_BYTES)).toEqual({ ok: false, why: 'gone' });
  });
});

describe('a video’s changed, as the reader reads it', () => {
  it('is false while the file the video was captured from has its size and time, and true once either moves', async () => {
    const { home } = startSheet((home) => {
      const recording = join(home, 'recording.mov');
      writeFileSync(recording, pinned(MOV));
      // its size and time as the reader takes them: the time in whole milliseconds, floored from the nanoseconds
      const { size, mtimeNs } = statSync(recording, { bigint: true });
      const captured = (state: StoredState): StoredState => ({
        ...state,
        questions: state.questions.map((q) => (q.id === 'q3' ? { ...q, videos: videosOf(state).map((v) => (v.sha256 === MOV ? { ...v, abs: recording, size: Number(size), mtimeMs: Number(mtimeNs / 1_000_000n) } : v)) } : q)),
      });
      expect(seedRecord(home, 'mixed-video', 'before', undefined, captured)).toBe(SESSION);
    });
    // the reader's own read of the record, made again at each call (`changesOf` stats each file then)
    const changedOf = async () => {
      const read = await readRecord(home, SESSION);
      const q3 = read !== null && 'model' in read ? read.model.open.find((q) => q.id === 'q3') : undefined;
      return Object.fromEntries(((q3?.videos ?? []) as Video[]).map((v) => [v.sha256, v.changed]));
    };
    expect(await changedOf()).toEqual({ [MP4]: true, [MOV]: false, [WEBM]: true }); // the other two were captured on no machine
    writeFileSync(join(home, 'recording.mov'), Buffer.concat([pinned(MOV), Buffer.from([0])]));
    expect(await changedOf()).toEqual({ [MP4]: true, [MOV]: true, [WEBM]: true });
  });
});

describe('readVideo', () => {
  it('reads a page of a regular file under videos/ as the model names it, and nothing it does not name', async () => {
    const { home } = startSheet(seedLong);
    const named = { sha256: LONG_HASH, mediaType: 'video/mp4' as const, bytes: LONG.length };
    expect(shown(await readVideo(record(home), named, 3, 5))).toEqual({ ok: true, kind: 'video/mp4', bytes: LONG.length, page: pageOf(LONG.subarray(3, 8)) });
    expect(shown(await readVideo(record(home), { ...named, mediaType: 'video/webm' }, 0, 5))).toEqual({ ok: false, why: 'gone' });
    expect(shown(await readVideo(record(home), { ...named, bytes: LONG.length - 1 }, 0, 5))).toEqual({ ok: false, why: 'gone' });
    expect(shown(await readVideo(join(home, 'sheet', NONE), named, 0, 5))).toEqual({ ok: false, why: 'gone' });
  });
});

describe('sheet.file for anyone else (E4)', () => {
  it('answers a caller the endpoint carries gone, whatever its class, and never asks the service', async () => {
    const { service, handlers, claim } = startSheet(seedLong);
    const file = vi.spyOn(service, 'file');
    for (const clientClass of ['native-mac', 'web-cards', undefined] as const) {
      expect(await ask(handlers, claim(clientClass))(LONG_HASH), String(clientClass)).toEqual({ ok: false, why: 'gone' });
    }
    expect(file).not.toHaveBeenCalled();
  });
});

describe('sheet.body and a video’s hash (E4)', () => {
  it('is gone for a hash an open question’s video carries, though a reference of the question carries it too; served again once no video does', async () => {
    // q3's image reference given the WebM's hash, its bytes a PNG's under refs/: the lookup by references alone would serve it
    const shadow = (state: StoredState): StoredState => ({
      ...state,
      questions: state.questions.map((q) => (q.id === 'q3' ? { ...q, references: (q.references as Video[]).map((r) => (r.sha256 === PNG ? { ...r, sha256: WEBM } : r)) } : q)),
    });
    const { home, handlers, client, claim } = startSheet((home) => {
      expect(seedRecord(home, 'mixed-video', 'before', undefined, shadow)).toBe(SESSION);
      writeFileSync(join(home, 'sheet', SESSION, 'refs', WEBM), readFileSync(join(home, 'sheet', SESSION, 'refs', PNG)));
    });
    for (const context of [LOCAL(client), claim('native-mac')]) {
      const body = async (ref: string) => wired('sheet.body', await handlers.get('sheet.body')!({ session: SESSION, of: { ref } }, context));
      expect(await body(TEXT)).toMatchObject({ kind: 'text' });
      for (const ref of [MP4, MOV, WEBM]) expect(await body(ref), ref).toMatchObject({ kind: 'gone' });
    }
    // the phone's: not allowed, which the endpoint answers class, where the service's own refusal would be a body gone
    for (const ref of [MP4, MOV, WEBM]) expect(wired('sheet.cardsBody', await handlers.get('sheet.cardsBody')!({ session: SESSION, ref }, claim('web-cards'))), ref).toMatchObject({ allowed: false });
    // the WebM no longer among q3's videos: its hash is the image reference's alone, and is served
    const NEXT = '5eed0000-0000-4000-8000-0000000000c8';
    seedRecord(home, 'mixed-video', 'before', NEXT, (state) => {
      const shadowed = shadow(state);
      return { ...shadowed, questions: shadowed.questions.map((q) => (q.id === 'q3' ? { ...q, videos: videosOf(shadowed).filter((v) => v.sha256 !== WEBM) } : q)) };
    });
    writeFileSync(join(home, 'sheet', NEXT, 'refs', WEBM), readFileSync(join(home, 'sheet', NEXT, 'refs', PNG)));
    expect(wired('sheet.body', await handlers.get('sheet.body')!({ session: NEXT, of: { ref: WEBM } }, LOCAL(client)))).toMatchObject({ kind: 'image', mediaType: 'image/png' });
  });
});
