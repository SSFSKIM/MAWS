// MAWS #974: mawsd's watch of sminos's held listing while the spine is not loaded (held-watch.ts): a held event the
// spine's reader has not taken or passed loads it, as an event that wakes no engine host, and is asked for again after a
// refused load or a release before the reader judged it, a bounded number of times.
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { heldKey, heldPath, readHeld, type HeldEntry, type HeldTaken } from '../services/sheet/held';
import { MAX_LOADS_PER_EVENT, watchHeldForSpine, type HeldWatch } from './held-watch';

const entry = (seq: number, session = '5eed0000-0000-4000-8000-0000000000d1'): HeldEntry => ({ session, project: 'p', key: `host/w:${seq}`, kind: 'say', owed: `2026-12-04T09:15:0${seq}.000Z` });

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'maws-held-watch-'));
});
afterEach(() => {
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

function world(home = join(root, 'sminos'), disk: { asked: Record<string, number>; taken: HeldTaken } = { asked: {}, taken: { started: {}, passed: [] } }) {
  let loaded = false;
  let loads = 0;
  let refuse = false;
  let fail = false;
  let failures = 0;
  const watch: HeldWatch = watchHeldForSpine({
    home: async () => home,
    loaded: () => loaded,
    load: async () => {
      if (refuse) return 'refused'; // the daemon's refusal, or a yield to an app: it waits for a change outside
      if (fail) {
        failures += 1;
        watch.spineReleased(); // the seam sets the spine cold, then the load rejects
        throw new Error('the load failed: the index did not open');
      }
      loads += 1;
      loaded = true; // its reader at work until the spine releases
      return 'loaded';
    },
    taken: async () => disk.taken,
    asked: { get: () => disk.asked, set: (asked) => void (disk.asked = asked) },
    read: readHeld,
    log: () => {},
  });
  const publish = (held: HeldEntry[]) => {
    mkdirSync(join(home, 'released'), { recursive: true });
    writeFileSync(join(home, 'released', '.tmp'), JSON.stringify({ v: 1, held }));
    renameSync(join(home, 'released', '.tmp'), heldPath(home));
  };
  return {
    watch, publish, disk,
    released: () => {
      loaded = false;
      watch.spineReleased();
    },
    loads: () => loads,
    failures: () => failures,
    setFail: (value: boolean) => void (fail = value),
    setRefuse: (value: boolean) => void (refuse = value),
  };
}

describe('the held watch outside the spine', () => {
  it('loads the cold spine for an event the reader has not taken, and asks no more once the reader took it', async () => {
    const w = world();
    try {
      await sleep(20);
      w.publish([entry(1)]);
      await until(() => w.loads() === 1, 'the load');
      w.disk.taken = { started: { [heldKey(entry(1))]: 1 }, passed: [] }; // the reader started its session
      w.released();
      w.publish([entry(1)]);
      await sleep(150);
      expect(w.loads()).toBe(1);
      w.publish([entry(1), entry(2)]);
      await until(() => w.loads() === 2, 'the load for the new event');
    } finally {
      w.watch.stop();
    }
  });

  it('keeps an event pending through a spine that released before its reader judged it, asking again a bounded number of times', async () => {
    const w = world();
    try {
      await sleep(20);
      w.publish([entry(1)]);
      await until(() => w.loads() === 1, 'the load');
      for (let n = 2; n <= MAX_LOADS_PER_EVENT; n += 1) {
        w.released(); // released with the event neither taken nor passed
        await until(() => w.loads() === n, `load ${n}`);
      }
      w.released();
      await sleep(150);
      expect(w.loads()).toBe(MAX_LOADS_PER_EVENT);
    } finally {
      w.watch.stop();
    }
  });

  it('keeps an event pending through a refused load: asked again at the next change, the refusal not counted', async () => {
    const w = world();
    try {
      await sleep(20);
      w.setRefuse(true);
      w.publish([entry(1)]);
      await sleep(150);
      expect(w.loads()).toBe(0);
      expect(w.disk.asked).toEqual({});
      w.setRefuse(false);
      w.released();
      await until(() => w.loads() === 1, 'the load once the daemon takes it');
    } finally {
      w.watch.stop();
    }
  });

  it('counts a load that failed against the bound: the spine set cold asks again, a bounded number of times', async () => {
    const w = world();
    try {
      await sleep(20);
      w.setFail(true);
      w.publish([entry(1)]);
      await sleep(200);
      expect(w.failures()).toBe(MAX_LOADS_PER_EVENT);
      expect(w.disk.asked).toEqual({ [heldKey(entry(1))]: MAX_LOADS_PER_EVENT });
      w.released();
      await sleep(100);
      expect(w.failures()).toBe(MAX_LOADS_PER_EVENT);
    } finally {
      w.watch.stop();
    }
  });

  it('counts on across a restart of the daemon, and forgets what is no longer listed', async () => {
    const home = join(root, 'sminos');
    const first = world(home);
    await sleep(20);
    first.publish([entry(1)]);
    await until(() => first.loads() === 1, 'the load');
    first.watch.stop();
    const disk = { asked: { ...first.disk.asked, [heldKey(entry(1))]: MAX_LOADS_PER_EVENT, [heldKey(entry(9))]: 1 }, taken: first.disk.taken };
    const second = world(home, disk);
    await sleep(150);
    expect(second.loads()).toBe(0);
    expect(second.disk.asked).toEqual({ [heldKey(entry(1))]: MAX_LOADS_PER_EVENT });
    second.watch.stop();
  });
});
