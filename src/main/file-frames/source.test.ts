// A file frame's sources of bytes (UX wave U6b-2, docs/doperpowers/plans/2026-11-15-ux-wave-U6b-2-file-frames.md,
// Interfaces §C; M3, decision 6): a file of this Mac read by the files service's raw read as the page that owns the
// token, at every request; a copy of another machine's file read from the descriptor that holds it. Every path here is
// invented.
import { mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { endableClientRef, type ClientRef } from '@shared/ipc/client';
import type { FilesReadInput, FilesReadOutput } from '@shared/ipc/schema/files';
import { copySource, FrameReadError, localSource, type RawRead } from './source';

const SESSION = 'app-session-1' as AppSessionId;
const PATH = '/work/invented/report.pdf';
const owner = endableClientRef('page:3.1');

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

/** A raw read that answers `answer` and records what it was asked, and as whom. */
function reader(answer: (input: FilesReadInput) => Awaited<ReturnType<RawRead>>) {
  const asked: Array<{ input: FilesReadInput; as: ClientRef }> = [];
  const read: RawRead = async (input, as) => {
    asked.push({ input, as });
    return answer(input);
  };
  return { read, asked };
}
const answer = (bytes: Buffer, extra: Partial<FilesReadOutput> = {}): Awaited<ReturnType<RawRead>> => ({
  ok: true,
  value: { encoding: 'base64', content: bytes.toString('base64'), bytes: 1000, offset: 10, length: bytes.length, truncated: true, mime: 'application/pdf', hash: null, utf8: null, identity: '1:2:1000:3:4', ...extra },
});
const why = async (promise: Promise<unknown>) => {
  const error = await promise.then(() => null, (thrown: unknown) => thrown);
  expect(error).toBeInstanceOf(FrameReadError);
  return error as FrameReadError;
};

describe('localSource', () => {
  it('a local read asks files.read with raw, named and the page that owns the token, and nothing else', async () => {
    const { read, asked } = reader(() => answer(Buffer.from('%PDF-1.7')));
    const source = localSource(read, owner, { appSessionId: SESSION, path: PATH }, { named: true }, '1:2:1000:3:4');
    const page = await source.read(10, 8);
    expect(asked).toHaveLength(1);
    expect(asked[0]!.input).toStrictEqual({ appSessionId: SESSION, path: PATH, offset: 10, length: 8, raw: true, named: true });
    expect(asked[0]!.as).toBe(owner);
    expect(Buffer.from(page.bytes).toString()).toBe('%PDF-1.7');
    expect(page).toMatchObject({ size: 1000, identity: '1:2:1000:3:4' });
  });

  // RW9 F3: each range is a request of its own, so a page or a film would go on in another version otherwise
  it('a read of another version than the frame was issued for is refused', async () => {
    let identity = '1:2:1000:3:4';
    const source = localSource(async () => answer(Buffer.from('%PDF'), { identity }), owner, { appSessionId: SESSION, path: PATH }, { named: true }, '1:2:1000:3:4');
    expect((await source.read(0, 4)).size).toBe(1000);
    identity = '1:2:1000:5:6';
    expect((await why(source.read(0, 4))).why).toBe('refused');
  });

  it('an answer with no identity is unserved', async () => {
    const older: FilesReadOutput = { ...(answer(Buffer.from('%PDF')) as { value: FilesReadOutput }).value };
    delete older.identity; // a daemon that does not know `raw` answers the plain read
    const source = localSource(async () => ({ ok: true, value: older }), owner, { appSessionId: SESSION, path: PATH }, { named: true }, '1:2:1000:3:4');
    expect((await why(source.read(0, 4))).why).toBe('unserved');
  });
});

describe('copySource', () => {
  it('a copy’s source reads the descriptor and closes it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'maws-frame-source-'));
    dirs.push(dir);
    await writeFile(join(dir, 'copy'), 'abcdefghij');
    const handle = await open(join(dir, 'copy'), 'r');
    const source = copySource(handle, 10);
    const middle = await source.read(2, 5);
    expect(Buffer.from(middle.bytes).toString()).toBe('cdefg');
    expect(middle.size).toBe(10);
    const tail = await source.read(8, 5);
    expect(Buffer.from(tail.bytes).toString()).toBe('ij');
    const past = await source.read(12, 5);
    expect(past.bytes.length).toBe(0);
    expect(new Set([middle.identity, tail.identity, past.identity]).size).toBe(1); // a copy cannot change: it has no name
    await source.close();
    expect(handle.fd).toBe(-1);
    await source.close(); // a second close does nothing
  });
});
