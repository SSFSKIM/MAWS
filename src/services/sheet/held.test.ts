// MAWS #974: sminos's listing of what it holds for the sessions MAWS released, `$SMINOS_HOME/released/held.json`
// (doperpowers `sminos/types/released/`), read and watched. The watch costs nothing while the file is absent: no timer,
// no read, only a directory watch on the nearest directory on the file's way that exists.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HELD_MAX_BYTES, heldPath, parseHeld, readHeld, watchHeld, type HeldWatchIo } from './held';

const ENTRY = { session: '3f1c2a90-5b7e-4d21-9c3a-6e8f0a1b2c3d', project: 'local-work', key: 'testhost/7a0b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d:4', kind: 'say', owed: '2026-12-04T09:15:02.118Z' } as const;

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'maws-held-'));
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(root, { recursive: true, force: true });
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (check: () => boolean, what: string, ms = 3_000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(10);
  }
};
// sminos writes the file whole, by a rename
const publish = (home: string, held: unknown[]) => {
  mkdirSync(join(home, 'released'), { recursive: true });
  writeFileSync(join(home, 'released', '.held.tmp'), JSON.stringify({ v: 1, held }));
  renameSync(join(home, 'released', '.held.tmp'), heldPath(home));
};

describe('the listing', () => {
  it('reads the contract’s shape; no file is nothing held; another shape or version is unreadable', async () => {
    expect(parseHeld(JSON.stringify({ v: 1, held: [ENTRY] }))).toEqual([ENTRY]);
    expect(parseHeld(JSON.stringify({ v: 1, held: [] }))).toEqual([]);
    expect(parseHeld(JSON.stringify({ v: 2, held: [] }))).toBeNull();
    expect(parseHeld(JSON.stringify({ v: 1, held: [{ ...ENTRY, kind: 'other' }] }))).toBeNull();
    expect(parseHeld('{')).toBeNull();
    expect(await readHeld(join(root, 'none'))).toEqual([]);
    publish(root, [ENTRY]);
    expect(await readHeld(root)).toEqual([ENTRY]);
  });

  // the L4 panel's scalpel-2#7: the producer's schema (doperpowers sminos/types/released/schema/held.schema.json), and one
  // held event counted once however often it is listed
  it('holds the listing to the producer’s schema: a UUID session, a sequenced key, no other root field', () => {
    const listing = (held: unknown[], root: Record<string, unknown> = {}) => JSON.stringify({ v: 1, held, ...root });
    expect(parseHeld(listing([{ ...ENTRY, session: 'not-a-session' }])), 'a session that is no UUID').toBeNull();
    expect(parseHeld(listing([{ ...ENTRY, session: ENTRY.session.toUpperCase() }])), 'the schema’s UUID is lower-case').toBeNull();
    expect(parseHeld(listing([{ ...ENTRY, key: 'testhost/w' }])), 'a key with no seq').toBeNull();
    expect(parseHeld(listing([{ ...ENTRY, key: 'testhost/w:0' }])), 'a seq counts from 1').toBeNull();
    expect(parseHeld(listing([{ ...ENTRY, key: ':4' }])), 'a key with no writer').toBeNull();
    expect(parseHeld(listing([ENTRY], { extra: true })), 'another root field').toBeNull();
  });

  it('lists a held event once however often the file repeats it; the same key in another project is another event', () => {
    const elsewhere = { ...ENTRY, project: 'other-work' };
    expect(parseHeld(JSON.stringify({ v: 1, held: [ENTRY, { ...ENTRY, owed: '2026-12-04T09:15:03.000Z' }, elsewhere, ENTRY] }))).toEqual([ENTRY, elsewhere]);
  });

  // the L4 panel's scalpel-2#8: the listing is another program's file, read as the load probe reads its switch file
  it('reads only this user’s own regular file, within its bound: never through a symlink, never waiting on a FIFO', async () => {
    const home = (name: string) => {
      const dir = join(root, name);
      mkdirSync(join(dir, 'released'), { recursive: true });
      return dir;
    };
    const linked = home('linked');
    publish(join(root, 'target'), [ENTRY]);
    symlinkSync(heldPath(join(root, 'target')), heldPath(linked));
    expect(await readHeld(linked), 'a symlink').toBeNull();
    const piped = home('piped');
    execFileSync('mkfifo', [heldPath(piped)]);
    expect(await Promise.race([readHeld(piped), sleep(1_000).then(() => 'waited' as const)]), 'a FIFO, at once').toBeNull();
    const large = home('large');
    writeFileSync(heldPath(large), `{"v":1,"held":[]}${' '.repeat(HELD_MAX_BYTES)}`);
    expect(await readHeld(large), 'past the bound').toBeNull();
    const directory = home('directory');
    mkdirSync(heldPath(directory));
    expect(await readHeld(directory), 'a directory').toBeNull();
  });
});

describe('the watch', () => {
  it('while the file and its directories are absent: no timer and no change, until the file appears', async () => {
    const home = join(root, 'sminos');
    const changes: number[] = [];
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
    const watch = watchHeld(home, () => void changes.push(Date.now()));
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
    try {
      await sleep(50);
      expect(changes).toEqual([]);
      mkdirSync(home);
      await sleep(50);
      publish(home, [ENTRY]);
      await until(() => changes.length > 0, 'the change once the file appears');
      const seen = changes.length;
      publish(home, []);
      await until(() => changes.length > seen, 'the change of a rewrite');
    } finally {
      watch.close();
    }
  });

  it('follows the file’s directory removed and made again', async () => {
    publish(root, [ENTRY]);
    let changes = 0;
    const watch = watchHeld(root, () => void (changes += 1));
    try {
      rmSync(join(root, 'released'), { recursive: true });
      await until(() => changes > 0, 'the removal');
      const seen = changes;
      publish(root, [ENTRY]);
      await until(() => changes > seen, 'the file made again');
    } finally {
      watch.close();
    }
  });

  it('once closed, says nothing more', async () => {
    let changes = 0;
    const watch = watchHeld(root, () => void (changes += 1));
    watch.close();
    publish(root, [ENTRY]);
    await sleep(100);
    expect(changes).toBe(0);
  });

  // A world of directories by path, each with an identity, whose watches the test fires
  function fakeIo(existing: Record<string, number>) {
    const dirs = new Map(Object.entries(existing));
    const watches: { path: string; ino: number; listener: () => void; closed: boolean }[] = [];
    let failNext: string | null = null;
    const io: HeldWatchIo = {
      watch: (path, listener) => {
        if (failNext === path) dirs.delete(path); // gone between the look and the watch
        if (!dirs.has(path)) {
          failNext = null;
          throw Object.assign(new Error(`ENOENT: ${path}`), { code: 'ENOENT' });
        }
        const w = { path, ino: dirs.get(path)!, listener, closed: false };
        watches.push(w);
        const handle = { close: () => void (w.closed = true), on: () => handle };
        return handle as never;
      },
      exists: (path) => dirs.has(path),
      identity: (path) => dirs.get(path) ?? null,
    };
    const open = () => watches.filter((w) => !w.closed);
    return { io, dirs, open, failOnce: (path: string) => void (failNext = path) };
  }

  it('re-arms where the directory it would watch vanished between the look and the watch, with no timer', () => {
    const home = '/h';
    const world = fakeIo({ '/': 1, '/h': 2, '/h/released': 3 });
    world.failOnce('/h/released'); // removed as the watch opened
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
    const watch = watchHeld(home, () => {}, world.io);
    expect(world.open().map((w) => w.path)).toEqual(['/h']);
    expect(vi.getTimerCount()).toBe(0);
    watch.close();
  });

  it('follows the directory replaced under it (a new one renamed over it): the watch moves to the new one, a change', () => {
    const world = fakeIo({ '/': 1, '/h': 2, '/h/released': 3 });
    let changes = 0;
    const watch = watchHeld('/h', () => void (changes += 1), world.io);
    const [first] = world.open();
    expect(first).toMatchObject({ path: '/h/released', ino: 3 });
    world.dirs.set('/h/released', 4); // replaced
    first!.listener(); // the old directory's last event
    expect(world.open()).toEqual([expect.objectContaining({ path: '/h/released', ino: 4 })]);
    expect(changes).toBe(1);
    watch.close();
  });
});

