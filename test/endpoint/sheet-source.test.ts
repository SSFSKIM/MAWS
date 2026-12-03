// The question sheet's C6.3 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md §Q5, V18 to V21): the sheet
// source (src/endpoint/sheet-count.ts) over a seam in the test's hands and the real notifier: it places each sheet by
// the resolver, takes a whole set at each inventory, routes what a whole set no longer lists through the same release as
// an announcement, joins a MAWS-run member once one is held, and asks a load for a sheet placed nowhere once sminos
// names its session while the spine is released.
import { describe, expect, it } from 'vitest';
import { SheetCount, type SheetHoldings, type SheetRetry, type SheetWaiting, type SheetWaitingSource } from '../../src/endpoint/sheet-count';
import type { SessionTarget } from '../../src/endpoint/sources';
import { APP, APP2, kept, T1, T2, world, type Files } from './sheet-notifier';

/** A seam in the test's hands: what the service holds (`all`, null while the spine is cold), its inventories and the watch. */
function seam() {
  let holdings: { complete: boolean; records: Map<string, SheetWaiting> } | null = null;
  const inventories = new Set<() => void>();
  const watched: Array<{ kept: () => ReadonlyMap<string, string> | null; retry: { get(): SheetRetry | null; set(retry: SheetRetry | null): void } }> = [];
  let stops = 0;
  let loads = 0;
  const source: SheetWaitingSource = {
    all: () => (holdings === null ? null : ({ complete: holdings.complete, records: new Map(holdings.records) } satisfies SheetHoldings)),
    of: (session) => (holdings === null ? null : holdings.records.get(session)),
    onInventory: (listener) => (inventories.add(listener), () => void inventories.delete(listener)),
    watch: (kept, retry) => (watched.push({ kept, retry }), () => void (stops += 1)),
    load: () => void (loads += 1),
  };
  return {
    source,
    watched,
    stops: () => stops,
    loads: () => loads,
    load(records: Record<string, SheetWaiting>, complete = true) {
      holdings = { complete, records: new Map(Object.entries(records)) };
      for (const listener of [...inventories]) listener();
    },
    set(session: string, waiting: SheetWaiting) {
      holdings?.records.set(session, waiting);
    },
    release: () => void (holdings = null),
  };
}

/** The source over a notifier world (over `files`, a restart's), bindings and records in the test's hands. */
function counted(files?: Files, keeperGraceMs?: number) {
  const w = world(files);
  const s = seam();
  let ready = true;
  const bindings = new Map<string, { appSessionId: string } | 'throws'>();
  const laneA = new Set<string>();
  const recordListeners = new Set<(target: SessionTarget) => void>();
  const joined: Array<[string, string]> = [];
  const members = new Set<string>([T1, T2]); // the engine sessions sminos holds a member of
  const joinedTo = new Map<string, string>(); // each member's join, as Members keeps the first
  const released: string[] = [];
  const keepers = new Map<string, string>(); // C8: each record's keeper, by its storage session, at generation 1
  const count = new SheetCount({
    sheets: s.source,
    bindings: {
      ready: () => ready,
      of: (session) => {
        const bound = bindings.get(session);
        if (bound === 'throws') throw new Error('the binding cannot be read');
        return bound ?? null;
      },
      record: (session) => {
        for (const [storage, keeper] of keepers) if (session === storage || session === keeper) return { storage, keeper, keeperGen: 1 };
        return null;
      },
    },
    records: {
      record: (target) => (target.lane === 'A' && laneA.has(target.session) ? { session: target.session, lane: 'A', owners: ['m-owner'] } : null),
      onChange: (listener) => (recordListeners.add(listener), () => void recordListeners.delete(listener)),
    },
    notifier: w.notifier,
    members: {
      joinPlaced: async (engine, app) => {
        joined.push([engine, app]);
        if (!members.has(engine)) return false;
        if (!joinedTo.has(engine)) joinedTo.set(engine, app);
        return true;
      },
      releaseKept: async (engine) => void released.push(engine),
    },
    retry: { get: () => null, set: () => {} },
    log: () => {},
    recheckRetryMs: [5],
    ...(keeperGraceMs === undefined ? {} : { keeperGraceMs }),
  });
  return {
    w,
    s,
    count,
    bindings,
    laneA,
    joined,
    joinedTo,
    members,
    released,
    keepers,
    setReady: (on: boolean) => void (ready = on),
    recordChanged: (target: SessionTarget) => {
      for (const listener of [...recordListeners]) listener(target);
    },
    changed: (session: string, summary: unknown) => count.event('machine', { name: 'sheet.changed', payload: { session, summary } }),
  };
}

const waiting = (ids: string[], stamp: string, live = ids): SheetWaiting => ({ ids, live, stamp });
const SUMMARY = { open: 1 };

describe('the sheet source (§Q5)', () => {
  it('starts the watch over the notifier’s stamps, takes a whole set at a load’s first scan, and places a terminal session under its own id and a MAWS-run one under its app session', () => {
    const c = counted();
    c.laneA.add(T1);
    c.bindings.set(T2, { appSessionId: APP });
    c.count.start();
    expect(c.s.watched).toHaveLength(1);
    expect(c.s.watched[0]!.kept()).toBeNull(); // nothing kept: the watch asks a load at once
    c.s.load({ [T1]: waiting(['q1'], 's1'), [T2]: waiting(['q2'], 's2') });
    expect(c.w.take(true)).toEqual([
      [T1, 'settled', 1],
      [APP, 'settled', 1],
    ]);
    expect(c.joined).toEqual([[T2, APP]]);
    c.s.set(T1, waiting(['q1', 'q3'], 's3'));
    c.changed(T1, SUMMARY);
    expect(c.w.take(true)).toEqual([[T1, 'waiting', 2]]);
    c.count.stop();
    expect(c.s.stops()).toBe(1);
  });

  it('a sheet whose binding cannot be read is not given to the notifier, its stamp not taken, and is placed again on the source’s backoff', async () => {
    const c = counted();
    c.laneA.add(T1);
    c.count.start();
    c.s.load({});
    c.w.take();
    c.bindings.set(T2, 'throws');
    c.s.set(T2, waiting(['q1'], 's1'));
    c.changed(T2, SUMMARY);
    expect(c.w.take()).toEqual([]);
    expect(c.w.notifier.sheetStamps()?.has(T2)).toBe(false);
    c.bindings.set(T2, { appSessionId: APP });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(c.w.take(true)).toEqual([[APP, 'waiting', 1]]);
    c.count.stop();
  });

  it('a whole set taken while one session’s binding read throws leaves that session’s contribution standing; an incomplete scan settles nothing', () => {
    const c = counted();
    c.laneA.add(T1);
    c.bindings.set(T2, { appSessionId: APP });
    c.count.start();
    c.s.load({ [T1]: waiting(['q1'], 's1'), [T2]: waiting(['q2'], 's2') });
    c.w.confirmAll();
    c.w.take();
    c.bindings.set(T2, 'throws');
    c.s.load({ [T2]: waiting(['q2'], 's2') }, false); // the root's listing failed: T1 not listed, and proven absent by nothing
    expect(c.w.take()).toEqual([]);
    c.s.load({ [T1]: waiting(['q1'], 's1'), [T2]: waiting(['q2'], 's2') }); // complete again: nothing new
    expect(c.w.take()).toEqual([]);
    c.s.load({ [T2]: waiting(['q2'], 's2') }); // complete, and T1 no longer listed
    expect(c.w.take(true)).toEqual([[T1, 'settled', 0]]);
    c.count.stop();
  });

  it('`sheet.changed` with no summary is the sheet gone, and a held listing is let go', () => {
    const c = counted();
    c.bindings.set(T2, { appSessionId: APP });
    c.count.start();
    c.s.load({ [T2]: waiting(['q2'], 's2') });
    c.w.confirmAll();
    c.w.take();
    c.changed(T2, null);
    expect(c.w.take(true)).toEqual([[APP, 'settled', 0]]);
    expect(c.released).toEqual([T2]);
  });

  it('a record’s change places again a sheet held with none, and a sheet with nothing waiting lets its held listing go', () => {
    const c = counted();
    c.count.start();
    c.s.load({}); // the baseline, over no sheet
    c.s.set(T1, waiting(['q1'], 's1'));
    c.changed(T1, SUMMARY); // placed nowhere: sminos holds no record of it yet
    expect(c.w.take()).toEqual([]);
    c.laneA.add(T1); // sminos reports the terminal session now
    c.recordChanged({ lane: 'A', session: T1 });
    expect(c.w.take(true)).toEqual([[T1, 'waiting', 1]]);
    c.w.confirmAll();
    c.s.set(T1, waiting([], 's2', ['q1']));
    c.changed(T1, SUMMARY);
    expect(c.released).toEqual([T1]);
    c.count.stop();
  });

  it('a whole set that no longer lists a sheet held across a restart is that sheet gone, its held listing let go (a deletion made while the endpoint was down)', () => {
    const first = counted();
    first.bindings.set(T2, { appSessionId: APP });
    first.count.start();
    first.s.load({ [T2]: waiting(['q2'], 's2') });
    first.w.confirmAll();
    first.count.stop();
    const c = counted(first.w.files);
    c.bindings.set(T2, { appSessionId: APP });
    c.count.start();
    expect(c.w.notifier.sheetListing(T2)).toBe(APP);
    c.s.load({}); // the new process's first scan: no record of T2's session
    expect(c.released).toEqual([T2]);
    expect(c.w.take(true)).toEqual([[APP, 'settled', 0]]);
    c.count.stop();
  });

  it('a MAWS-run sheet placed before its member is held is joined once a member arrives, and asked no more after', async () => {
    const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
    const c = counted();
    c.members.delete(T2); // sminos has not restated the stopped session yet
    c.bindings.set(T2, { appSessionId: APP });
    c.count.start();
    c.s.load({ [T2]: waiting(['q2'], 's2') });
    await tick();
    expect(c.joined).toEqual([[T2, APP]]);
    c.recordChanged({ lane: 'A', session: T1 }); // another session's record moved: nothing asked of T2
    await tick();
    expect(c.joined).toHaveLength(1);
    c.members.add(T2);
    c.recordChanged({ lane: 'B', session: T2, appSessionId: '' }); // its member arrives
    await tick();
    expect(c.joined).toHaveLength(2);
    expect(c.joinedTo.get(T2)).toBe(APP);
    c.recordChanged({ lane: 'B', session: T2, appSessionId: APP });
    await tick();
    expect(c.joined).toHaveLength(2);
    c.count.stop();
  });

  it('asks a join refused as not listable again once a project begins relaying, through the resolver, and not once joined (M4’s re-review)', async () => {
    const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
    const c = counted();
    c.members.delete(T2); // held, but not listable yet: `joinPlaced` answers ask again later
    c.bindings.set(T2, { appSessionId: APP });
    c.count.start();
    c.s.load({ [T2]: waiting(['q2'], 's2') });
    await tick();
    expect(c.joined).toEqual([[T2, APP]]);
    c.count.relayed(); // the project relays now, and the session would be listed
    await tick();
    expect(c.joined).toEqual([[T2, APP], [T2, APP]]);
    c.members.add(T2);
    c.count.relayed();
    await tick();
    expect(c.joined).toHaveLength(3);
    expect(c.joinedTo.get(T2)).toBe(APP);
    c.count.relayed(); // joined: nothing left to ask
    await tick();
    expect(c.joined).toHaveLength(3);
    c.count.stop();
  });

  it('a sheet placed nowhere asks a load when sminos names its session while the spine is released, and not once it was placed or gone', () => {
    const c = counted();
    c.count.start();
    c.s.load({}); // the baseline, over no sheet
    c.s.set(T1, waiting(['q1'], 's1'));
    c.changed(T1, SUMMARY); // placed nowhere: sminos holds no record of it yet
    c.s.release(); // the spine released
    c.recordChanged({ lane: 'A', session: T2 }); // another session's record: nothing to place
    expect(c.s.loads()).toBe(0);
    c.laneA.add(T1);
    c.recordChanged({ lane: 'A', session: T1 });
    expect(c.s.loads()).toBe(1);
    c.s.load({ [T1]: waiting(['q1'], 's1') }); // that load's first scan places it
    expect(c.w.take(true)).toEqual([[T1, 'waiting', 1]]);
    c.s.release();
    c.recordChanged({ lane: 'A', session: T1 });
    expect(c.s.loads()).toBe(1); // placed: nothing more to ask
    // one placed nowhere and then gone is forgotten the same way
    c.s.load({ [T1]: waiting(['q1'], 's1') });
    c.s.set(T2, waiting(['q2'], 's3'));
    c.changed(T2, SUMMARY);
    c.changed(T2, null);
    c.s.release();
    c.laneA.add(T2);
    c.recordChanged({ lane: 'A', session: T2 });
    expect(c.s.loads()).toBe(1);
    c.count.stop();
  });

  it('a MAWS-run sheet placed under app A whose binding moves to B before its member arrives is joined under B, never A (M3’s re-review, finding 3)', async () => {
    const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
    for (const cold of [false, true]) {
      const c = counted();
      c.members.delete(T2); // sminos has not restated the stopped session yet
      c.bindings.set(T2, { appSessionId: APP });
      c.count.start();
      c.s.load({ [T2]: waiting(['q2'], 's2') });
      await tick();
      expect(c.joinedTo.size, `cold ${cold}`).toBe(0);
      if (cold) c.s.release(); // the spine released before the member arrives
      c.bindings.set(T2, { appSessionId: APP2 }); // a /clear: the index names B now
      c.members.add(T2);
      c.recordChanged({ lane: 'B', session: T2, appSessionId: '' }); // its member arrives
      await tick();
      if (cold) {
        expect(c.s.loads()).toBe(1); // the inventory places it, by the binding as it is then
        expect(c.joinedTo.size).toBe(0);
        c.s.load({ [T2]: waiting(['q2'], 's2') });
        await tick();
      }
      expect(c.joinedTo.get(T2), `cold ${cold}`).toBe(APP2);
      expect(c.joined.filter(([, app]) => app === APP)).toHaveLength(1); // the one asked before the member was held
      c.count.stop();
    }
  });

  it('joins a MAWS-run member on its sheet’s account only while a question waits on it: a listing tells every member who may list the session no more than the count (M4’s walk)', async () => {
    const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
    const c = counted();
    c.bindings.set(T2, { appSessionId: APP });
    c.count.start();
    // nothing waits (every question closed or answered), then the record not read now: no join, nothing listed for it
    c.s.load({ [T2]: waiting([], 's1', ['q1']) });
    await tick();
    c.s.set(T2, { ids: null, live: null, stamp: 's2' });
    c.changed(T2, SUMMARY);
    await tick();
    expect(c.joined).toEqual([]);
    // a question waits: joined, as a live row would join it
    c.s.set(T2, waiting(['q2'], 's3'));
    c.changed(T2, SUMMARY);
    await tick();
    expect(c.joined).toEqual([[T2, APP]]);
    // a join still to make (no member held yet) is dropped once nothing waits, and not asked when the member arrives
    c.members.delete(T1);
    c.bindings.set(T1, { appSessionId: APP2 });
    c.s.set(T1, waiting(['q3'], 's4'));
    c.changed(T1, SUMMARY);
    await tick();
    expect(c.joined).toEqual([[T2, APP], [T1, APP2]]);
    c.s.set(T1, waiting([], 's5', ['q3']));
    c.changed(T1, SUMMARY);
    c.members.add(T1);
    c.recordChanged({ lane: 'B', session: T1, appSessionId: '' });
    await tick();
    expect(c.joined).toEqual([[T2, APP], [T1, APP2]]);
    expect(c.joinedTo.has(T1)).toBe(false);
    c.count.stop();
  });

  it('a record busy at the baseline that is gone at a later complete scan leaves no sheet placed nowhere behind', () => {
    const c = counted();
    c.count.start();
    c.s.load({ [T1]: { ids: null, live: null, stamp: null } }); // busy at the load's first scan, placed nowhere
    c.s.load({}); // complete, and T1 is gone
    c.s.release();
    c.laneA.add(T1);
    c.recordChanged({ lane: 'A', session: T1 });
    expect(c.s.loads()).toBe(0);
    c.count.stop();
  });
});

// The question sheet's C8 (docs/doperpowers/plans/2026-12-02-question-sheet-c8-moved-conversation.md, M4): a sheet is told
// by its storage session and placed by its record's keeper, so a keeper change moves it between listings and pushes nothing.
describe('a moved conversation’s sheet (the question sheet’s C8, M4)', () => {
  it('moves from the storage session’s listing to the keeper’s in two `settled` legs, its sum the same and nothing fresh', () => {
    const c = counted();
    c.laneA.add(T1);
    c.count.start();
    c.s.load({ [T1]: waiting(['q1'], 's1') });
    expect(c.w.take(true)).toEqual([[T1, 'settled', 1]]);
    c.w.confirmAll();
    // T2 continues the conversation: a member, then T1's record kept by it
    c.laneA.add(T2);
    c.recordChanged({ lane: 'A', session: T2 });
    expect(c.w.take()).toEqual([]);
    c.keepers.set(T1, T2);
    c.s.set(T1, waiting(['q1'], 's2'));
    c.changed(T1, { ...SUMMARY, keeper: T2 });
    expect(c.w.take(true)).toEqual([
      [T1, 'settled', 0],
      [T2, 'settled', 1],
    ]);
    c.w.confirmAll();
    expect(kept(c.w, T1)).toMatchObject({ listing: T2, told: 1, sum: 1, ids: ['q1'], stamp: 's2' });
    expect(c.w.notifier.sheetListing(T1)).toBe(T2);
    c.count.stop();
  });

  // the fix round's finding 6: the count does not depend on which of the adoption and the keeper's record is heard first
  it('stays told under the storage session’s listing while its keeper places nowhere yet, and moves in two `settled` legs once it does', () => {
    const c = counted();
    c.laneA.add(T1);
    c.count.start();
    c.s.load({ [T1]: waiting(['q1'], 's1') });
    expect(c.w.take(true)).toEqual([[T1, 'settled', 1]]);
    c.w.confirmAll();
    // the adoption first: T1's record kept by T2, of which sminos holds no record yet
    c.keepers.set(T1, T2);
    c.s.set(T1, waiting(['q1'], 's2'));
    c.changed(T1, { ...SUMMARY, keeper: T2 });
    expect(c.w.take(true)).toEqual([]); // nothing of T1's part goes while T2 cannot be listed
    expect(kept(c.w, T1)).toMatchObject({ listing: T1, told: 1, sum: 1, ids: ['q1'] });
    // then T2's record: the sheet moves, its sum the same, nothing fresh
    c.laneA.add(T2);
    c.recordChanged({ lane: 'A', session: T2 });
    expect(c.w.take(true)).toEqual([
      [T1, 'settled', 0],
      [T2, 'settled', 1],
    ]);
    c.w.confirmAll();
    expect(kept(c.w, T1)).toMatchObject({ listing: T2, told: 1, sum: 1, ids: ['q1'] });
    c.count.stop();
  });

  it('pushes no question a second time when the storage session’s listing is withdrawn while its push is in flight and the keeper’s is told', () => {
    const c = counted();
    c.laneA.add(T1);
    c.count.start();
    c.s.load({ [T1]: waiting(['q0'], 's1') });
    expect(c.w.take(true)).toEqual([[T1, 'settled', 1]]);
    c.w.confirmAll();
    // a question asked: its push goes, and is not confirmed yet
    c.s.set(T1, waiting(['q0', 'q1'], 's2'));
    c.changed(T1, SUMMARY);
    expect(c.w.take(true)).toEqual([[T1, 'waiting', 2]]);
    // T1's listing withdrawn (its session left) with that push in flight; then T2 keeps the record
    c.w.unlisted.add(T1);
    c.w.notifier.withdrawn(T1, 'p1');
    expect(c.w.take(true)).toEqual([[T1, 'settled', 0]]);
    c.laneA.add(T2);
    c.keepers.set(T1, T2);
    c.s.set(T1, waiting(['q0', 'q1'], 's3'));
    c.changed(T1, { ...SUMMARY, keeper: T2 });
    expect(c.w.take(true)).toEqual([[T2, 'settled', 2]]); // the same count, and no second push of q1
    c.w.confirmAll();
    expect(kept(c.w, T1)).toMatchObject({ listing: T2, told: 2, sum: 2, ids: ['q0', 'q1'] });
    // read again after the hub took both frames: nothing pushes
    c.s.set(T1, waiting(['q0', 'q1'], 's4'));
    c.changed(T1, { ...SUMMARY, keeper: T2 });
    expect(c.w.take(true)).toEqual([]);
    c.count.stop();
  });

  // the fix round's re-review, 5: the hold publishes nothing new under the storage session's listing
  it('holds the storage session’s listing at what it was told while its keeper places nowhere, and pushes a question asked meanwhile once, under the keeper', () => {
    const c = counted();
    c.laneA.add(T1);
    c.count.start();
    c.s.load({ [T1]: waiting(['q1'], 's1') });
    expect(c.w.take(true)).toEqual([[T1, 'settled', 1]]);
    c.w.confirmAll();
    // T2 keeps the record before sminos holds a record of it, and asks q2 meanwhile
    c.keepers.set(T1, T2);
    c.s.set(T1, waiting(['q1', 'q2'], 's2'));
    c.changed(T1, { ...SUMMARY, keeper: T2 });
    expect(c.w.take(true)).toEqual([]); // no push to T1's owners, and T1's number as it was
    expect(kept(c.w, T1)).toMatchObject({ listing: T1, told: 1, sum: 1, ids: ['q1'] });
    // T2 placed: the sheet moves, and q2 pushes once, under T2
    c.laneA.add(T2);
    c.recordChanged({ lane: 'A', session: T2 });
    expect(c.w.take(true)).toEqual([
      [T1, 'settled', 0],
      [T2, 'waiting', 2],
    ]);
    c.w.confirmAll();
    expect(kept(c.w, T1)).toMatchObject({ listing: T2, told: 2, sum: 2, ids: ['q1', 'q2'] });
    c.s.set(T1, waiting(['q1', 'q2'], 's3'));
    c.changed(T1, { ...SUMMARY, keeper: T2 });
    expect(c.w.take(true)).toEqual([]);
    c.count.stop();
  });

  // M4's fix round 3: the hold's exits besides the keeper's placement
  it('tells the storage session’s listing zero once the held sheet’s waiting set is read empty, its keeper still placed nowhere', () => {
    const c = counted();
    c.laneA.add(T1);
    c.count.start();
    c.s.load({ [T1]: waiting(['q1'], 's1') });
    expect(c.w.take(true)).toEqual([[T1, 'settled', 1]]);
    c.w.confirmAll();
    c.keepers.set(T1, T2);
    c.s.set(T1, waiting(['q1'], 's2'));
    c.changed(T1, { ...SUMMARY, keeper: T2 });
    expect(c.w.take(true)).toEqual([]);
    // q1 answered under T2, which sminos still holds no record of
    c.s.set(T1, waiting([], 's3'));
    c.changed(T1, { open: 0, keeper: T2 });
    expect(c.w.take(true)).toEqual([[T1, 'settled', 0]]);
    c.count.stop();
  });

  it('places the held sheet nowhere once its grace runs out with the keeper never placed, and under the keeper if it places after', async () => {
    const c = counted(undefined, 20);
    c.laneA.add(T1);
    c.count.start();
    c.s.load({ [T1]: waiting(['q1'], 's1') });
    expect(c.w.take(true)).toEqual([[T1, 'settled', 1]]);
    c.w.confirmAll();
    c.keepers.set(T1, T2);
    c.s.set(T1, waiting(['q1'], 's2'));
    c.changed(T1, { ...SUMMARY, keeper: T2 });
    expect(c.w.take(true)).toEqual([]);
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(c.w.take(true)).toEqual([[T1, 'settled', 0]]); // T1's owners no longer count a question it does not keep
    c.w.confirmAll();
    c.laneA.add(T2);
    c.recordChanged({ lane: 'A', session: T2 });
    expect(c.w.take(true)).toEqual([[T2, 'settled', 1]]); // q1 was pushed already: nothing fresh
    c.count.stop();
  });

  // the fix round's re-review, 6: a withdrawn listing's push is counted only at the hub's confirmation
  it('pushes again a question whose frame the hub never took when its listing was withdrawn and the connection ended, for a sheet that did not move', () => {
    const c = counted();
    c.laneA.add(T1);
    c.count.start();
    c.s.load({ [T1]: waiting(['q0'], 's1') });
    expect(c.w.take(true)).toEqual([[T1, 'settled', 1]]);
    c.w.confirmAll();
    c.s.set(T1, waiting(['q0', 'q1'], 's2'));
    c.changed(T1, SUMMARY);
    expect(c.w.take(true)).toEqual([[T1, 'waiting', 2]]);
    c.w.unlisted.add(T1);
    c.w.notifier.withdrawn(T1, 'p1');
    expect(c.w.take(true)).toEqual([[T1, 'settled', 0]]);
    expect(kept(c.w, T1)?.ids).toEqual(['q0']); // q1's frame never confirmed: not counted
    c.w.notifier.ended(); // the connection ended with that frame untaken
    c.w.unlisted.delete(T1);
    c.w.notifier.listed(T1);
    expect(c.w.take(true)).toEqual([[T1, 'waiting', 2]]); // the push retried
    c.count.stop();
  });

  it('counts a withdrawn listing’s push once the hub confirms its frame, so the keeper’s listing does not push it again', () => {
    const c = counted();
    c.laneA.add(T1);
    c.count.start();
    c.s.load({ [T1]: waiting(['q0'], 's1') });
    expect(c.w.take(true)).toEqual([[T1, 'settled', 1]]);
    c.w.confirmAll();
    c.s.set(T1, waiting(['q0', 'q1'], 's2'));
    c.changed(T1, SUMMARY);
    expect(c.w.take(true)).toEqual([[T1, 'waiting', 2]]);
    const pushed = c.w.frames;
    c.w.unlisted.add(T1);
    c.w.notifier.withdrawn(T1, 'p1');
    expect(c.w.take(true)).toEqual([[T1, 'settled', 0]]);
    c.w.confirm(pushed); // the hub took the push, after the listing was withdrawn
    expect(kept(c.w, T1)?.ids).toEqual(['q0', 'q1']);
    c.w.notifier.ended(); // and the connection ended: what was confirmed stays counted
    c.laneA.add(T2);
    c.keepers.set(T1, T2);
    c.s.set(T1, waiting(['q0', 'q1'], 's3'));
    c.changed(T1, { ...SUMMARY, keeper: T2 });
    expect(c.w.take(true)).toEqual([[T2, 'settled', 2]]);
    c.count.stop();
  });
});
