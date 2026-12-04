// MAWS #974: mawsd's watch of sminos's held listing while the spine is not loaded (held-watch.ts): a held event the
// loaded spine has not seen loads it, as an event that wakes no engine host; nothing else does.
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { heldPath, readHeld, type HeldEntry } from '../services/sheet/held';
import { watchHeldForSpine } from './held-watch';

const entry = (seq: number, session = '5eed0000-0000-4000-8000-0000000000d1'): HeldEntry => ({ session, project: 'p', key: `host/w:${seq}`, kind: 'say', owed: `2026-12-04T09:15:0${seq}.000Z` });

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'maws-held-watch-'));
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

function world(home = join(root, 'sminos')) {
  let loaded = false;
  let loads = 0;
  let asked: string[] = [];
  const reads: number[] = [];
  const stop = watchHeldForSpine({
    home: async () => home,
    loaded: () => loaded,
    load: () => void (loads += 1),
    asked: { get: () => asked, set: (keys) => void (asked = keys) },
    read: (dir) => (reads.push(1), readHeld(dir)),
    log: () => {},
  });
  const publish = (held: HeldEntry[]) => {
    mkdirSync(join(home, 'released'), { recursive: true });
    writeFileSync(join(home, 'released', '.tmp'), JSON.stringify({ v: 1, held }));
    renameSync(join(home, 'released', '.tmp'), heldPath(home));
  };
  return {
    stop, publish,
    loads: () => loads,
    reads: () => reads.length,
    asked: () => asked,
    setLoaded: (value: boolean) => void (loaded = value),
  };
}

describe('the held watch outside the spine', () => {
  it('costs nothing while the listing is absent: no load, no read and no timer', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
    const w = world();
    for (let i = 0; i < 50 && w.reads() === 0; i += 1) await new Promise((resolve) => setImmediate(resolve));
    for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setImmediate(resolve));
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
    expect(w.loads()).toBe(0);
    expect(w.reads()).toBe(1); // the one read at the start, which finds no file
    w.stop();
  });

  it('loads the cold spine for a held event it has not seen, and not for the same listing again', async () => {
    const w = world();
    try {
      await sleep(20);
      w.publish([entry(1)]);
      await until(() => w.loads() === 1, 'the load');
      w.publish([entry(1)]); // the spine came and went; the entry stays (a session it will not run)
      await sleep(150);
      expect(w.loads()).toBe(1);
      w.publish([entry(1), entry(2)]);
      await until(() => w.loads() === 2, 'the load for the new event');
    } finally {
      w.stop();
    }
  });

  it('loads nothing for an empty listing, and nothing while the spine is loaded, whose reader takes the event', async () => {
    const w = world();
    try {
      await sleep(20);
      w.publish([]);
      await sleep(150);
      w.setLoaded(true);
      w.publish([entry(1)]);
      await until(() => w.asked().length === 1, 'the event seen');
      w.setLoaded(false);
      w.publish([entry(1)]);
      await sleep(150);
      expect(w.loads()).toBe(0);
    } finally {
      w.stop();
    }
  });

  it('keeps what it asked for across a restart of the daemon: a listing already asked for loads nothing', async () => {
    const home = join(root, 'sminos');
    const first = world(home);
    await sleep(20);
    first.publish([entry(1)]);
    await until(() => first.loads() === 1, 'the load');
    const kept = first.asked();
    first.stop();
    let loads = 0;
    const second = watchHeldForSpine({ home: async () => home, loaded: () => false, load: () => void (loads += 1), asked: { get: () => kept, set: () => {} }, log: () => {} });
    await sleep(150);
    expect(loads).toBe(0);
    second();
  });
});
