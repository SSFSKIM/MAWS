// MAWS #974: sminos's listing of what it holds for the sessions MAWS released, `$SMINOS_HOME/released/held.json`
// (doperpowers `sminos/types/released/`), read and watched. The watch costs nothing while the file is absent: no timer,
// no read, only a directory watch on the nearest directory on the file's way that exists.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HELD_MAX_BYTES, heldPath, parseHeld, readHeld, watchHeld } from './held';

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
});

