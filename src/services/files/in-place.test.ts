// What a cut-off save leaves, and what a start makes of it (./in-place.ts; RW9 F3).
import { createHash } from 'node:crypto';
import fs, { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInPlace, HALF_SAVED, tornFrom, type Ending } from './in-place';

let home: string;
let dir: string;
let file: string;
const lines: string[] = [];
beforeEach(() => {
  home = fs.realpathSync.native(mkdtempSync(join(tmpdir(), 'in-place-')));
  dir = join(home, 'maws', 'saves');
  file = join(home, 'a.txt');
  [lines.length, endings.length] = [0, 0];
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

const text = (letter: string, length: number) => Buffer.from(letter.repeat(length));
/** A save of `now` over `was` whose process ended once `left` was in the file. */
async function cut(was: Buffer, now: Buffer, left: Buffer): Promise<void> {
  writeFileSync(file, was);
  const never = new Promise<void>(() => {});
  let written!: () => void;
  const down = new Promise<void>((done) => (written = done));
  const place = createInPlace({ dir, at: () => (written(), never) });
  // As in the file service, let startup finish listing old entries before creating this save's entry.
  await place.ready(file);
  const handle = await open(file, 'r+');
  void place.write({ handle, stat: await handle.stat({ bigint: true }), real: file }, was, now, () => Promise.resolve(true), 'op-1');
  await down;
  try {
    fs.writeSync(handle.fd, left, 0, left.length, 0);
    truncateSync(file, left.length);
  } finally {
    await handle.close();
  }
}
const endings: Ending[] = [];
const start = () => createInPlace({ dir, log: (line) => lines.push(line), ended: (ending) => endings.push(ending) }).ready(file);
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const kept = () => readdirSync(dir);

describe('a start after a save was cut off', () => {
  const was = text('o', 5000);
  it.each([
    ['its first pages were written', text('n', 9000), Buffer.concat([text('n', 4096), text('o', 904)])],
    ['a later page was, and the one before it not yet', text('n', 9000), Buffer.concat([text('o', 5000), Buffer.alloc(3192), text('n', 808)])],
    ['it was all written and not cut to its length', text('n', 700), Buffer.concat([text('n', 700), text('o', 4300)])],
  ])('finishes it where %s', async (_what, now, left) => {
    await cut(was, now, left);
    const { ino } = statSync(file);
    await start();
    expect(readFileSync(file)).toEqual(now);
    expect(statSync(file).ino).toBe(ino);
    expect(kept()).toEqual([]);
    expect(lines).toEqual(['a save cut off earlier was finished']);
    expect(endings).toEqual([{ op: 'op-1', saved: true, hash: sha(now) }]);
  });

  it('does nothing where it hadn’t begun, or had ended', async () => {
    for (const left of [was, text('n', 9000)]) {
      await cut(was, text('n', 9000), left);
      await start();
      expect(readFileSync(file)).toEqual(left);
      expect(kept()).toEqual([]);
    }
    expect(lines).toEqual([]);
    expect(endings).toEqual([{ op: 'op-1', saved: false, hash: sha(was) }, { op: 'op-1', saved: true, hash: sha(text('n', 9000)) }]);
  });

  it('goes back, and says so, where the save had been told as failed', async () => {
    await cut(was, text('n', 9000), Buffer.concat([text('n', 4096), text('o', 904)]));
    renameSync(join(dir, kept()[0]!), join(dir, kept()[0]!.replace('.save', '.back')));
    await start();
    expect(readFileSync(file)).toEqual(was);
    expect(endings).toEqual([{ op: 'op-1', saved: false, hash: sha(was) }]);
  });

  it('goes back too where all of it was written, and only putting it on the disk had failed', async () => {
    await cut(was, text('n', 9000), text('n', 9000));
    renameSync(join(dir, kept()[0]!), join(dir, kept()[0]!.replace('.save', '.back')));
    await start();
    expect(readFileSync(file)).toEqual(was);
    expect(endings).toEqual([{ op: 'op-1', saved: false, hash: sha(was) }]);
    expect(kept()).toEqual([]);
  });

  it('leaves a file another program has written since, keeps nothing of it, says nothing of the save, and names no path in the log', async () => {
    const left = Buffer.concat([text('n', 4096), text('o', 904), Buffer.from('someone’s line\n')]);
    await cut(was, text('n', 9000), left);
    await start();
    expect(readFileSync(file)).toEqual(left);
    expect(kept()).toEqual([]);
    expect(endings).toEqual([]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toContain('a.txt');
  });

  it('leaves a file someone wrote later, though the cut write could have left the very same', async () => {
    await cut(Buffer.from('x=1\n'), Buffer.from('x=2\ny=3\n'), Buffer.from('x=2\n'));
    const later = new Date(Date.now() + 60_000);
    utimesSync(file, later, later);
    await start();
    expect(readFileSync(file, 'utf8')).toBe('x=2\n');
    expect([kept(), endings]).toEqual([[], []]);
  });

  it('waits a week for a file whose disk is away, and mends it as it is next asked for', async () => {
    await cut(was, text('n', 9000), Buffer.concat([text('n', 4096), text('o', 904)]));
    renameSync(file, `${file}.away`);
    const place = createInPlace({ dir });
    await place.ready(file);
    expect(fs.existsSync(file)).toBe(false);
    expect(kept()).toHaveLength(1);
    renameSync(`${file}.away`, file);
    await place.ready(file);
    expect(readFileSync(file)).toEqual(text('n', 9000));
    expect(kept()).toEqual([]);
    place.dispose();

    await cut(was, text('n', 9000), Buffer.concat([text('n', 4096), text('o', 904)]));
    renameSync(file, `${file}.away`);
    const old = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
    utimesSync(join(dir, kept()[0]!), old, old);
    await start();
    await vi.waitFor(() => expect(kept()).toEqual([]));
  });

  it('goes back where putting the old bytes back was itself cut off, within a page', async () => {
    await cut(Buffer.from('aaaa'), Buffer.from('bbbb'), Buffer.from('abba'));
    renameSync(join(dir, kept()[0]!), join(dir, kept()[0]!.replace('.save', '.back')));
    await start();
    expect([readFileSync(file, 'utf8'), kept()]).toEqual(['aaaa', []]);
  });

  it('shows nobody a file it knows is half written and can’t mend: it says so until it can', async () => {
    await cut(was, text('n', 9000), Buffer.concat([text('n', 4096), text('o', 904)]));
    const failing = vi.spyOn(fs, 'writeSync').mockImplementation(() => {
      throw Object.assign(new Error('EIO'), { code: 'EIO' });
    });
    const place = createInPlace({ dir });
    try {
      await expect(place.ready(file)).rejects.toThrow(HALF_SAVED);
    } finally {
      failing.mockRestore();
    }
    await place.ready(file);
    expect([readFileSync(file), kept()]).toEqual([text('n', 9000), []]);
  });

  it('finishes it though the start that began to was cut off as well, long after the save', async () => {
    const [now, torn] = [text('n', 9000), Buffer.concat([text('n', 4096), text('o', 904)])];
    await cut(was, now, torn);
    const long = new Date(Date.now() - 3_600_000);
    for (const path of [file, join(dir, kept()[0]!)]) utimesSync(path, long, long);
    const write = fs.writeSync.bind(fs) as (fd: number, buffer: Buffer, offset: number, length: number, position: number) => number;
    let calls = 0;
    const failing = vi.spyOn(fs, 'writeSync').mockImplementation(((fd: number, buffer: Buffer, _offset: number, _length: number, position: number) => {
      if (++calls === 1) return write(fd, buffer, 0, 6000, position);
      throw Object.assign(new Error('EIO'), { code: 'EIO' });
    }) as never);
    await createInPlace({ dir }).ready(file).catch(() => {}); // and that process ends here
    failing.mockRestore();
    await start();
    expect([readFileSync(file), kept()]).toEqual([now, []]);
  });

  it('reads nothing of a file that has become longer than the save could make it', async () => {
    await cut(was, text('n', 9000), text('x', 200_000));
    const read = vi.spyOn(fs, 'readSync');
    try {
      await start();
      expect(read).not.toHaveBeenCalled();
    } finally {
      read.mockRestore();
    }
    expect([statSync(file).size, kept()]).toEqual([200_000, []]);
  });

  it('leaves another file at the path', async () => {
    await cut(was, text('n', 9000), Buffer.concat([text('n', 4096), text('o', 904)]));
    const torn = readFileSync(file);
    renameSync(file, `${file}.away2`);
    writeFileSync(file, torn);
    await start();
    expect(readFileSync(file)).toEqual(torn);
  });

  it('passes over an entry cut off while it was written, and what isn’t one', async () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, was);
    writeFileSync(join(dir, `${'0'.repeat(8)}-0000-0000-0000-000000000000.save`), '{"path":');
    writeFileSync(join(dir, 'notes.txt'), 'kept');
    await start();
    expect(kept()).toEqual(['notes.txt']);
    expect(readFileSync(file)).toEqual(was);
  });
});

it('tells the blocks of a cut write from anything else', () => {
  const [was, now] = [text('o', 1000), text('n', 1000)];
  expect(tornFrom(Buffer.concat([text('o', 512), text('n', 488)]), was, now)).toBe(true);
  expect(tornFrom(Buffer.concat([text('o', 500), text('n', 500)]), was, now)).toBe(false); // no page begins there
  expect(tornFrom(Buffer.concat([text('n', 700), text('o', 300)]), was, now)).toBe(true); // it stopped there
  expect(tornFrom(text('n', 999), was, now)).toBe(false);
  expect(tornFrom(text('n', 1001), was, now)).toBe(false);
});
