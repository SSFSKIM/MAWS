// A video's bytes and the two sealed entrances (the question sheet's C9, Track V: docs/doperpowers/plans/2026-12-06-question-sheet-c9.md,
// E4, §8.4; L10, and M5's "one valid request sent three ways"). Through a started, enrolled endpoint over the real sheet
// service (test/endpoint/sheet-world.ts), on a terminal session's record seeded from the pin's `mixed-video`, its MP4 a
// recording of a few kilobytes, small enough for one sealed message: `sheet.body` asked for a video's hash by each class
// of device the endpoint admits (a native device whose member views the session and does not own it, one whose member
// owns it, and the owner's phone) is refused before any byte of it is read, each after the same question's text is served
// to it, so the caller is shown to be one that is served. Every open of a file under the record is counted, and none is
// of `videos/`. And `sheet.file`, which reads a video's bytes, is offered to none of them, the owner's devices included:
// the service's `file` is never asked.
import { createHash } from 'node:crypto';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { seedRecord, type StoredState } from '../support/sheet-records';
import { sheetWorld, stopSheetWorlds } from './sheet-world';

// Every path a file is opened by, in this suite's module graph: the service's reads go through these
const opened = vi.hoisted(() => [] as string[]);
vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>();
  return {
    ...actual,
    open: ((path: string, ...rest: unknown[]) => (opened.push(String(path)), (actual.open as (...args: unknown[]) => unknown)(path, ...rest))) as typeof actual.open,
    readFile: ((path: unknown, ...rest: unknown[]) => (opened.push(String(path)), (actual.readFile as (...args: unknown[]) => unknown)(path, ...rest))) as typeof actual.readFile,
  };
});
vi.mock('node:fs', async (original) => {
  const actual = await original<typeof import('node:fs')>();
  return {
    ...actual,
    openSync: ((path: string, ...rest: unknown[]) => (opened.push(String(path)), (actual.openSync as (...args: unknown[]) => unknown)(path, ...rest))) as typeof actual.openSync,
    readFileSync: ((path: unknown, ...rest: unknown[]) => (opened.push(String(path)), (actual.readFileSync as (...args: unknown[]) => unknown)(path, ...rest))) as typeof actual.readFileSync,
  };
});

afterEach(async () => {
  vi.restoreAllMocks();
  await stopSheetWorlds();
});

const S = '5eed0000-0000-4000-8000-000000000c90';
const PIN_MP4 = 'e897f04dafca4f8208b128734f8ee6d895286132e5f8a6fbc0ff66292722fd45';
const MOV = 'cb0c9e56eea53a7b0333ba326c127d7f48c06865eb520c393cde883c8b6e756f';
const TEXT = '0d4d6c95334d7c788ba001a08253f64e92cef08eaceeece0635e371ea9855066'; // q3's text reference
const PNG = '36c907715b80d7cdad0e196256966a3353b771387aefb1116d8769dacc81b675'; // q3's image reference
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

describe('a video’s hash at the sealed entrances (L10)', () => {
  it('is refused to a native device that views, one that owns and the owner’s phone, the same question’s text served to each, and no file under videos/ is opened', async () => {
    const w = await sheetWorld();
    const { A, B, a1, b1, bw } = w.org;
    // q3's MP4 a recording of four kilobytes, under its own hash
    const record = join(w.home, 'sheet', S);
    const head = readFileSync(join(__dirname, '../fixtures/sheet/set/fixtures/mixed-video/before/sheet/5eed0000-0000-4000-8000-000000000045/videos', PIN_MP4));
    const video = Buffer.concat([head, Buffer.alloc(4096 - head.length, 0x5a)]);
    const withVideo = (state: StoredState): StoredState => ({
      ...state,
      questions: state.questions.map((q) => (q.id === 'q3' ? { ...q, videos: (q.videos as Record<string, unknown>[]).map((v) => (v.sha256 === PIN_MP4 ? { ...v, sha256: sha(video), bytes: video.length, size: video.length } : v)) } : q)),
    });
    seedRecord(w.home, 'mixed-video', 'before', S, withVideo);
    writeFileSync(join(record, 'videos', sha(video)), video);
    w.records.set({ lane: 'A', session: S, owners: [B], shares: [{ member: A, grade: 'view' }] });
    const callers = [
      ['a native device that views and does not own', await w.open(a1, A), { ok: true, output: expect.objectContaining({ kind: 'gone' }) }],
      ['a native device that owns', await w.open(b1, B), { ok: true, output: expect.objectContaining({ kind: 'gone' }) }],
      ['the owner’s phone', await w.open(bw, B), { ok: false, code: 'class' }],
    ] as const;
    for (const [who, device, refused] of callers) {
      opened.length = 0;
      expect(await device.body(S, { ref: TEXT }), who).toMatchObject({ ok: true, output: { kind: 'text', text: expect.stringContaining('step1') } });
      expect(opened.some((path) => path.includes(`/${S}/refs/${TEXT}`)), `${who}: the text's open is counted`).toBe(true);
      for (const ref of [sha(video), MOV]) expect(await device.body(S, { ref }), `${who} ${ref}`).toEqual(refused);
      expect(opened.filter((path) => path.includes(`/${S}/videos`)), who).toEqual([]);
    }
  });

  it('is class to the owner’s phone where a reference carries a video’s hash too, and a reference whose file is missing is still gone', async () => {
    const w = await sheetWorld();
    const { B, bw } = w.org;
    const record = join(w.home, 'sheet', S);
    // q3's image reference given the QuickTime video's hash, its bytes a PNG's under refs/: the references alone admit it
    const shadow = (state: StoredState): StoredState => ({
      ...state,
      questions: state.questions.map((q) => (q.id === 'q3' ? { ...q, references: (q.references as Record<string, unknown>[]).map((r) => (r.sha256 === PNG ? { ...r, sha256: MOV } : r)) } : q)),
    });
    seedRecord(w.home, 'mixed-video', 'before', S, shadow);
    writeFileSync(join(record, 'refs', MOV), readFileSync(join(record, 'refs', PNG)));
    w.records.set({ lane: 'A', session: S, owners: [B], shares: [] });
    const phone = await w.open(bw, B);
    expect(await phone.body(S, { ref: MOV })).toEqual({ ok: false, code: 'class' });
    // the control: a reference of the question whose file is gone is a body that is gone, as before
    rmSync(join(record, 'refs', TEXT));
    expect(await phone.body(S, { ref: TEXT })).toMatchObject({ ok: true, output: { kind: 'gone' } });
  });
});

describe('sheet.file at the endpoint (E4)', () => {
  it('is offered to no device, the owner’s among them, as a call and as an act; the machine is never asked and the service’s file never called', async () => {
    const w = await sheetWorld();
    const { A, B, a1, b1, bw } = w.org;
    seedRecord(w.home, 'mixed-video', 'before', S);
    w.records.set({ lane: 'A', session: S, owners: [B], shares: [{ member: A, grade: 'view' }] });
    const file = vi.spyOn(w.service, 'file');
    const input = { session: S, video: MOV, offset: 0, length: 1024 };
    for (const [who, device] of [['a native device that views', await w.open(a1, A)], ['a native device that owns', await w.open(b1, B)], ['the owner’s phone', await w.open(bw, B)]] as const) {
      device.regardless = true; // sent whatever the endpoint listed
      expect(await device.body(S, { ref: TEXT }), `${who}: served`).toMatchObject({ ok: true });
      const from = w.asked.length;
      expect(await device.call('sheet.file', input), who).toEqual({ ok: false, code: 'not-offered' });
      const action = await device.seal(device.device.action({ machine: device.machine, action: 'sheet.file', args: input }));
      expect((await device.act(action)).ack, who).toEqual({ state: 'refused', reason: 'not-offered' });
      expect(w.asked.slice(from), who).toEqual([]);
    }
    expect(file).not.toHaveBeenCalled();
  });
});
