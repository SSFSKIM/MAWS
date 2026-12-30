// The bytes of a list's skills and instructions before the list (RW10 G11, P4): when they count, whose they are, and that
// none stay behind.
import { createHash } from 'node:crypto';
import { writeFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ItemSchema, type CustomizeArgs, type Item } from '@shared/customized/act';
import { REMOTE_UPLOAD_PART_BYTES } from '@shared/ipc/schema/files';
import { CustomizeFiles } from './customize-files';

vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return { ...fs, writeFileSync: vi.fn(fs.writeFileSync) };
});

let dir: string;
beforeEach(() => {
  vi.useFakeTimers();
  dir = mkdtempSync(join(tmpdir(), 'maws-staged-'));
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});
const ME = { member: 'me', device: 'mac' };
const digest = (body: Buffer) => createHash('sha256').update(body).digest('hex');
const parts = (body: Buffer, id = 'i'.repeat(16)) => Array.from({ length: Math.ceil(body.length / REMOTE_UPLOAD_PART_BYTES) }, (_, at) => ({ part: { id, sha256: digest(body), bytes: body.length, offset: at * REMOTE_UPLOAD_PART_BYTES, data: body.toString('base64', at * REMOTE_UPLOAD_PART_BYTES, (at + 1) * REMOTE_UPLOAD_PART_BYTES) } }));
const put = (body: Buffer, from = 0, size = body.length): Item => ItemSchema.parse({ do: 'text-put', id: 'CLAUDE.md', was: 'absent', size, bundle: { sha256: digest(body), from } });
const waiting = () => (existsSync(join(dir, 'customize-files')) ? readdirSync(join(dir, 'customize-files')) : []);
const list = (...items: Item[]): CustomizeArgs['items'] => items;

it('counts once it is whole and of its digest, in a private file under a name nobody chose', () => {
  const files = new CustomizeFiles(() => dir);
  const body = Buffer.alloc(REMOTE_UPLOAD_PART_BYTES + 5, 'x');
  const [first, last] = parts(body);
  expect(files.take(ME, first!)).toEqual({ status: 'more', offset: REMOTE_UPLOAD_PART_BYTES });
  expect([files.of(ME, list(put(body))), waiting()]).toEqual([null, []]);
  expect(files.take(ME, last!)).toEqual({ status: 'staged' });
  const [path] = files.of(ME, list(put(body)))!;
  expect(readFileSync(path!).equals(body)).toBe(true);
  expect([statSync(path!).mode & 0o777, waiting()]).toEqual([0o600, [expect.stringMatching(/^[\w-]{43}$/)]]);
  const wrong = parts(Buffer.from('one'), 'j'.repeat(16))[0]!;
  expect(() => files.take(ME, { part: { ...wrong.part, sha256: digest(Buffer.from('another')) } })).toThrow();
  expect(waiting()).toHaveLength(1);
});

it('is its sender’s alone, and an item can name no more of it than there is', () => {
  const files = new CustomizeFiles(() => dir);
  const body = Buffer.from('Be brief.\n');
  files.take(ME, parts(body)[0]!);
  expect(files.of({ member: 'another', device: 'mac' }, list(put(body)))).toBeNull();
  expect(files.of({ member: 'me', device: 'another' }, list(put(body)))).toBeNull();
  expect(files.of(ME, list(put(body, 3)))).toBeNull();
  expect(files.of(ME, list({ do: 'plugin-off', id: 'a@b', was: 'a'.repeat(22) }, put(body, 3, 7)))).toEqual([undefined, expect.any(String)]);
});

it('goes with the list, after a while without one, and at the next start', () => {
  const files = new CustomizeFiles(() => dir);
  const body = Buffer.from('one');
  files.take(ME, parts(body)[0]!);
  files.over({ member: 'another', device: 'mac' });
  expect(waiting()).toHaveLength(1);
  files.over(ME);
  expect(waiting()).toEqual([]);
  files.take(ME, parts(body)[0]!);
  vi.advanceTimersByTime(10 * 60_000);
  expect([waiting(), files.of(ME, list(put(body)))]).toEqual([[], null]);
  files.take(ME, parts(body)[0]!);
  new CustomizeFiles(() => dir).sweep();
  expect([waiting(), files.of(ME, list(put(body)))]).toEqual([[], null]);
});
it('expires unclaimed bytes but keeps a whole list’s bytes through a slow plugin until the list ends', () => {
  const files = new CustomizeFiles(() => dir);
  const body = Buffer.from('here');
  const other = Buffer.from('other');
  files.take(ME, parts(other)[0]!);
  expect(files.of(ME, list(put(other), put(body)))).toBeNull();
  files.take(ME, parts(body)[0]!);
  const [path] = files.of(ME, list(put(body)))!;
  vi.advanceTimersByTime(32 * 60_000);
  expect(waiting()).toHaveLength(1);
  expect(readFileSync(path!)).toEqual(body);
  files.over(ME);
  expect(waiting()).toEqual([]);
});

it('leaves nothing of a write that failed after creation and never overwrites somebody else’s file', async () => {
  const fs = await vi.importActual<typeof import('node:fs')>('node:fs');
  const files = new CustomizeFiles(() => dir);
  const body = Buffer.from('private');
  vi.mocked(writeFileSync).mockImplementationOnce((path) => {
    fs.writeFileSync(path, 'part');
    throw new Error('full');
  });
  expect(() => files.take(ME, parts(body)[0]!)).toThrow('full');
  expect(waiting()).toEqual([]);
  files.take(ME, parts(body)[0]!);
  const [path] = files.of(ME, list(put(body)))!;
  files.over(ME);
  fs.writeFileSync(path!, 'somebody else');
  expect(() => files.take(ME, parts(body)[0]!)).toThrow();
  expect(readFileSync(path!, 'utf8')).toBe('somebody else');
});
