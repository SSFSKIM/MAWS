// The question sheet's C6.3, Y3 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md §Q5, V15 to V20): the
// notifier's two parts per listing, its push chosen by what is new and not by the number, what it keeps and when (only
// at the hub's confirmation of the frame that told it), and across a restart, which is a new `Notifier` over the same
// files. The sheet source (src/endpoint/sheet-count.ts) over a seam in the test's hands closes the file.
import { describe, expect, it } from 'vitest';
import { Notifier, type NotifyContext } from '../../src/endpoint/notify';
import { SheetCount, type SheetHoldings, type SheetRetry, type SheetWaiting, type SheetWaitingSource } from '../../src/endpoint/sheet-count';
import type { SessionTarget } from '../../src/endpoint/sources';
import type { NotifiedFile, SheetCountedFile } from '../../src/endpoint/state/store';

const T1 = 'e0ad139c-18bc-45bd-9489-be8653145f80';
const T2 = 'f1be24ad-29cd-46ce-a59a-cf9764256091';
const T3 = 'a2cf35be-3ade-47df-b6ab-d0a875367102';
const APP = 'b4d1e2f3-0a1b-4c2d-9e3f-4a5b6c7d8e9f';
const APP2 = 'c5e2f304-1b2c-4d3e-8f40-5b6c7d8e9f0a';

type Frame = { frame: number; session: string; kind: string; pending: number };
type Files = { notified: NotifiedFile; sheets: SheetCountedFile | null };

/**
 * A notifier over files the test holds (`files`, shared with a restart), its frames numbered as the hub link numbers
 * them, every listing listed in `p1` unless `unlisted` names it, and a connection that is up unless `down()`.
 */
function world(files: Files = { notified: {}, sheets: null }) {
  const sent: Frame[] = [];
  const unlisted = new Set<string>();
  let up = true;
  let frames = 0;
  const ctx: NotifyContext = {
    send: (frame) => {
      if (!up) return false;
      frames += 1;
      sent.push({ frame: frames, session: frame.session, kind: frame.kind, pending: frame.pending });
      return frames;
    },
    listed: (session) => (unlisted.has(session) ? null : { project: 'p1' }),
    store: { read: () => files.notified, write: (next) => void (files.notified = next) },
    sheets: { read: () => files.sheets, write: (next) => void (files.sheets = next) },
    log: () => {},
  };
  const notifier = new Notifier(ctx);
  return {
    notifier,
    files,
    unlisted,
    /** The frames sent since the last call, as `[kind, pending]` or `[session, kind, pending]` with `withSession`. */
    take(withSession = false): unknown[] {
      const out = sent.splice(0).map(({ session, kind, pending }) => (withSession ? [session, kind, pending] : [kind, pending]));
      return out;
    },
    /** The hub confirms every frame sent so far. */
    confirmAll: () => notifier.confirmed(frames),
    confirm: (upTo: number) => notifier.confirmed(upTo),
    get frames() {
      return frames;
    },
    down: () => void (up = false),
    upAgain: () => void (up = true),
    /** A new process over the same files. */
    restart: () => world(files),
  };
}

/** A world past its baseline (taken over no sheet at all), so a question asked next is new. */
function counting(files?: Files) {
  const w = world(files);
  w.notifier.sheetSet(new Set());
  return w;
}

const kept = (w: { files: Files }, session: string) => w.files.sheets?.sheets?.[session];

describe('the push follows question ids, not the number (V16)', () => {
  it('a question answered while another arrives, in one observation, is one `waiting` with the number unchanged', () => {
    const w = world();
    w.notifier.sheet(T1, T1, ['q1'], ['q1'], 's1');
    w.notifier.sheetSet(new Set([T1]));
    w.confirmAll();
    w.take();
    // q1 answered (queued, still live) and q2 asked, seen in one read
    w.notifier.sheet(T1, T1, ['q2'], ['q1', 'q2'], 's2');
    expect(w.take()).toEqual([['waiting', 1]]);
  });

  it('one observation that adds two questions is one `waiting`; an answer alone is `settled`; a permission raised beside a sheet is `waiting` as today', () => {
    const w = counting();
    w.notifier.sheet(T1, T1, ['q1', 'q2'], ['q1', 'q2'], 's1');
    expect(w.take()).toEqual([['waiting', 2]]);
    w.confirmAll();
    w.notifier.sheet(T1, T1, ['q2'], ['q1', 'q2'], 's2');
    expect(w.take()).toEqual([['settled', 1]]);
    w.notifier.requestMessage({ kind: 'raised', session: T1, project: 'p1', sub: null, body: { request: 'r1' } });
    expect(w.take()).toEqual([['waiting', 2]]);
    w.notifier.requestMessage({ kind: 'settled', session: T1, project: 'p1', sub: null, body: { request: 'r1' } });
    expect(w.take()).toEqual([['settled', 1]]);
  });

  it('a restart whose first observation holds only counted ids sends no frame; one that holds a new id sends one `waiting`', () => {
    const w = counting();
    w.notifier.sheet(T1, T1, ['q1'], ['q1'], 's1');
    w.confirmAll();
    w.take();
    const again = w.restart();
    again.notifier.sheet(T1, T1, ['q1'], ['q1'], 's1');
    expect(again.take()).toEqual([]);
    again.notifier.sheet(T1, T1, ['q1', 'q2'], ['q1', 'q2'], 's2');
    expect(again.take()).toEqual([['waiting', 2]]);
  });

  it('a Take back makes a question wait again and pushes nothing, a restart between the answer and the take back included', () => {
    for (const restartBetween of [false, true]) {
      let w = counting();
      w.notifier.sheet(T1, T1, ['q1'], ['q1'], 's1');
      expect(w.take(), `${restartBetween}`).toEqual([['waiting', 1]]);
      w.confirmAll();
      w.notifier.sheet(T1, T1, [], ['q1'], 's2'); // answered while the session is stopped: queued
      expect(w.take()).toEqual([['settled', 0]]);
      w.confirmAll();
      if (restartBetween) w = w.restart();
      w.notifier.sheet(T1, T1, ['q1'], ['q1'], 's3'); // taken back
      expect(w.take(), `${restartBetween}`).toEqual([['settled', 1]]);
    }
    // a dismissal taken back: hidden is live, so the same
    const w = counting();
    w.notifier.sheet(T1, T1, ['q1'], ['q1'], 's1');
    w.confirmAll();
    w.notifier.sheet(T1, T1, [], ['q1'], 's2');
    w.confirmAll();
    w.notifier.sheet(T1, T1, ['q1'], ['q1'], 's3');
    expect(w.take()).toEqual([['waiting', 1], ['settled', 0], ['settled', 1]]);
  });
});

describe('the number is a sum of two parts per listing (V16, V17; B11)', () => {
  /** A terminal session with one permission and two sheet questions, all told and confirmed. */
  function told() {
    const w = counting();
    w.notifier.pendingSet('p1', [{ session: T1, request: 'r1' }]);
    w.notifier.sheet(T1, T1, ['q1', 'q2'], ['q1', 'q2'], 's1');
    expect(w.take()).toEqual([
      ['waiting', 1],
      ['waiting', 3],
    ]);
    w.confirmAll();
    return w;
  }

  it('after a restart, requests restated first leave 3 told and send nothing, and the sheet then sends nothing; the sheet first, the same', () => {
    const a = told().restart();
    a.notifier.pendingSet('p1', [{ session: T1, request: 'r1' }]);
    a.notifier.sheet(T1, T1, ['q1', 'q2'], ['q1', 'q2'], 's1');
    expect(a.take()).toEqual([]);
    const b = told().restart();
    b.notifier.sheet(T1, T1, ['q1', 'q2'], ['q1', 'q2'], 's1');
    b.notifier.pendingSet('p1', [{ session: T1, request: 'r1' }]);
    expect(b.take()).toEqual([]);
  });

  it('a restated set that leaves the session out tells `settled 2`, not 0, the sheet never observed (the spine cold); a sheet with nothing waiting tells `settled 1`', () => {
    const cold = told().restart();
    cold.notifier.pendingSet('p1', []);
    expect(cold.take()).toEqual([['settled', 2]]);
    const w = told().restart();
    w.notifier.pendingSet('p1', [{ session: T1, request: 'r1' }]);
    w.notifier.sheet(T1, T1, [], ['q1', 'q2'], 's2');
    expect(w.take()).toEqual([['settled', 1]]);
  });

  it('a MAWS-run session’s sheet is told under its app session id, beside the engine host’s count, in either order', () => {
    /** The engine host's one request and the sheet's one question under the app session id, told and confirmed. */
    const laneB = () => {
      const w = counting();
      w.notifier.laneBCount(APP, 1);
      w.notifier.sheet(T1, APP, ['q1'], ['q1'], 's1');
      expect(w.take(true)).toEqual([
        [APP, 'waiting', 1],
        [APP, 'waiting', 2],
      ]);
      w.confirmAll();
      return w;
    };
    const a = laneB().restart();
    a.notifier.laneBSet(new Map());
    expect(a.take(true)).toEqual([[APP, 'settled', 1]]);
    const b = laneB().restart();
    b.notifier.sheet(T1, APP, [], ['q1'], 's2');
    expect(b.take(true)).toEqual([[APP, 'settled', 1]]);
  });
});

describe('the baseline (V19) and what cannot be read (V20)', () => {
  it('with nothing kept, the sheets found waiting are told `settled` with their numbers and no `waiting`; the file is then written; a question asked next is `waiting`', () => {
    const w = world();
    expect(w.notifier.sheetStamps()).toBeNull(); // the watch asks a load at once
    w.notifier.sheet(T1, T1, ['q1'], ['q1'], 's1');
    w.notifier.sheet(T2, T2, ['q1', 'q2'], ['q1', 'q2'], 's2');
    w.notifier.sheet(T3, T3, ['q1', 'q2', 'q3'], ['q1', 'q2', 'q3'], 's3');
    expect(w.take()).toEqual([]);
    expect(w.files.sheets).toBeNull();
    w.notifier.sheetSet(new Set([T1, T2, T3]));
    expect(w.take(true)).toEqual([
      [T1, 'settled', 1],
      [T2, 'settled', 2],
      [T3, 'settled', 3],
    ]);
    expect(w.files.sheets?.sheets).not.toBeNull();
    w.confirmAll();
    expect(kept(w, T2)).toMatchObject({ listing: T2, told: 2, ids: ['q1', 'q2'], stamp: 's2' });
    w.notifier.sheet(T1, T1, ['q1', 'q4'], ['q1', 'q4'], 's4');
    expect(w.take()).toEqual([['waiting', 2]]);
  });

  it('the baseline waits for every listed record to be given, readable or not', () => {
    const w = world();
    w.notifier.sheet(T1, T1, ['q1'], ['q1'], 's1');
    w.notifier.sheetSet(new Set([T1, T2])); // T2's binding could not be read: not given
    expect(w.files.sheets).toBeNull();
    w.notifier.sheet(T2, null, null, null, null); // listed and never read
    w.notifier.sheetSet(new Set([T1, T2]));
    expect(w.take()).toEqual([['settled', 1]]);
  });

  it('a counted question’s sheet turning unreadable sends nothing and keeps its entry; readable again with the same question, nothing; with a new one, `waiting`', () => {
    const w = counting();
    w.notifier.sheet(T1, T1, ['q1'], ['q1'], 's1');
    w.confirmAll();
    w.take();
    w.notifier.sheet(T1, T1, null, null, 's2');
    expect(w.take()).toEqual([]);
    expect(kept(w, T1)).toMatchObject({ told: 1, ids: ['q1'], stamp: 's2' }); // a disposition: its stamp taken
    w.notifier.sheet(T1, T1, ['q1'], ['q1'], 's3');
    expect(w.take()).toEqual([]);
    w.notifier.sheet(T1, T1, ['q1', 'q2'], ['q1', 'q2'], 's4');
    expect(w.take()).toEqual([['waiting', 2]]);
  });

  it('a record listed and never read keeps its contribution and its difference for the watch', () => {
    const w = counting();
    w.notifier.sheet(T1, T1, ['q1'], ['q1'], 's1');
    w.confirmAll();
    const again = w.restart();
    again.notifier.sheet(T1, T1, null, null, null); // busy at the load's first scan
    again.notifier.sheetSet(new Set([T1]));
    again.notifier.pendingSet('p1', []);
    expect(again.take()).toEqual([]); // 0 requests and the sheet's 1 carried: the number the hub holds
    expect(again.notifier.sheetStamps()).toEqual(new Map([[T1, 's1']]));
  });
});

describe('where a sheet is told (V21)', () => {
  it('a sheet that places nowhere tells nothing, and is told once placed', () => {
    const w = counting();
    w.notifier.sheet(T1, null, ['q1'], ['q1'], 's1');
    expect(w.take()).toEqual([]);
    expect(kept(w, T1)).toMatchObject({ listing: null, told: 0, ids: [], stamp: 's1' });
    w.notifier.sheet(T1, T1, ['q1'], ['q1'], 's1');
    expect(w.take()).toEqual([['waiting', 1]]);
  });

  it('a listing id that moves (a /clear) tells the old listing without the sheet and the new one with it, `settled`, pushing nothing', () => {
    const w = counting();
    w.notifier.sheet(T1, APP, ['q1'], ['q1'], 's1');
    w.confirmAll();
    w.take();
    w.notifier.sheet(T1, APP2, ['q1'], ['q1'], 's1');
    expect(w.take(true)).toEqual([
      [APP2, 'settled', 1],
      [APP, 'settled', 0],
    ]);
    w.confirmAll();
    expect(kept(w, T1)).toMatchObject({ listing: APP2, told: 1 });
  });

  it('a sheet no longer placed anywhere is taken out of its old listing’s number, and nothing of it is held there once confirmed', () => {
    const w = counting();
    w.notifier.sheet(T1, APP, ['q1'], ['q1'], 's1');
    w.confirmAll();
    w.take();
    w.notifier.sheet(T1, null, ['q1'], ['q1'], 's2');
    expect(w.take(true)).toEqual([[APP, 'settled', 0]]);
    w.confirmAll();
    expect(kept(w, T1)).toMatchObject({ listing: null, told: 0, ids: ['q1'] });
    expect(w.notifier.sheetListing(T1)).toBeNull();
  });

  it('a listing not listed now (private, a project not relayed, not yet signed) gets no frame, and its question is told once it is', () => {
    const w = counting();
    w.unlisted.add(T1);
    w.notifier.sheet(T1, T1, ['q1'], ['q1'], 's1');
    expect(w.take()).toEqual([]);
    expect(kept(w, T1)).toBeUndefined(); // nothing moved: it waits to be told
    w.unlisted.delete(T1);
    w.notifier.listed(T1);
    expect(w.take()).toEqual([['waiting', 1]]);
  });

  it('a withdrawn listing’s sheet part is zero at the hub, its ids stay counted, and listed again it restates its number without a push', () => {
    const w = counting();
    w.notifier.sheet(T1, T1, ['q1'], ['q1'], 's1');
    w.confirmAll();
    w.take();
    w.notifier.withdrawn(T1, 'p1');
    expect(w.take()).toEqual([['settled', 0]]);
    expect(kept(w, T1)).toMatchObject({ told: 0, ids: ['q1'] });
    w.notifier.listed(T1);
    expect(w.take()).toEqual([['settled', 1]]);
  });

  it('a sheet gone is told `settled` without it, and its entry goes once that is confirmed', () => {
    const w = counting();
    w.notifier.sheet(T1, T1, ['q1'], ['q1'], 's1');
    w.confirmAll();
    w.take();
    w.notifier.sheetGone(T1);
    expect(w.take()).toEqual([['settled', 0]]);
    expect(kept(w, T1)).toBeDefined();
    w.confirmAll();
    expect(kept(w, T1)).toBeUndefined();
    // a whole set that no longer lists a kept sheet settles it the same way
    w.notifier.sheet(T2, T2, ['q1'], ['q1'], 's2');
    w.confirmAll();
    w.take();
    w.notifier.sheetSet(new Set());
    expect(w.take(true)).toEqual([[T2, 'settled', 0]]);
  });
});

describe('the hub’s word (V16)', () => {
  it('an id is counted, and sheet-counted.json moves, only at `confirmed`; nothing in flight is sent a second `waiting`', () => {
    const w = counting();
    w.notifier.sheet(T1, T1, ['q1'], ['q1'], 's1');
    expect(w.take()).toEqual([['waiting', 1]]);
    expect(kept(w, T1)).toBeUndefined();
    w.notifier.sheet(T1, T1, ['q1'], ['q1'], 's2'); // a second observation
    w.notifier.listed(T1);
    w.notifier.pendingSet('p1', []); // a requests' restatement
    expect(w.take()).toEqual([]);
    w.confirmAll();
    expect(kept(w, T1)).toMatchObject({ listing: T1, told: 1, sum: 1, ids: ['q1'], stamp: 's2' });
  });

  it('a question observed after a heartbeat was sent is not confirmed by its answer; each answer confirms its own frames', () => {
    const w = counting();
    w.notifier.sheet(T1, T1, ['q1'], ['q1'], 's1');
    const first = w.frames; // a heartbeat goes here
    w.notifier.sheet(T1, T1, ['q1', 'q2'], ['q1', 'q2'], 's2');
    expect(w.take()).toEqual([
      ['waiting', 1],
      ['waiting', 2],
    ]);
    w.confirm(first);
    expect(kept(w, T1)).toMatchObject({ ids: ['q1'], told: 1 });
    w.notifier.ended(); // the connection ends with q2's frame in flight
    w.notifier.welcome();
    expect(w.take()).toEqual([['waiting', 2]]); // q2 again, and q1 not
  });

  it('a connection that ends with a frame in flight tells that listing again at the next welcome, a fallen number as `settled` though it equals the number last sent', () => {
    const w = counting();
    w.notifier.sheet(T1, T1, ['q1'], ['q1'], 's1');
    w.confirmAll();
    w.notifier.sheet(T1, T1, [], ['q1'], 's2');
    expect(w.take()).toEqual([['waiting', 1], ['settled', 0]]);
    w.notifier.ended();
    w.notifier.welcome();
    expect(w.take()).toEqual([['settled', 0]]);
  });

  it('a question observed while no connection is up is told `waiting` at the next welcome, once, also where the endpoint was started again in between', () => {
    const w = counting();
    w.down();
    w.notifier.sheet(T1, T1, ['q1'], ['q1'], 's1');
    expect(w.take()).toEqual([]);
    expect(w.notifier.sheetStamps()).toEqual(new Map([[T1, 's1']])); // no second load in this process
    expect(kept(w, T1)).toBeUndefined(); // the next process's watch still sees it
    w.upAgain();
    w.notifier.welcome();
    expect(w.take()).toEqual([['waiting', 1]]);
    w.confirmAll();
    w.notifier.welcome();
    expect(w.take()).toEqual([]);
    const v = counting();
    v.down();
    v.notifier.sheet(T1, T1, ['q1'], ['q1'], 's1');
    const after = v.restart();
    after.notifier.sheet(T1, T1, ['q1'], ['q1'], 's1');
    expect(after.take()).toEqual([['waiting', 1]]);
  });

  it('a stop with a frame in flight leaves the two files apart; the new process tells the question `waiting` once more, and a `settled` in flight ends with the true number (the stated window)', () => {
    const w = counting();
    w.notifier.pendingSet('p1', [{ session: T1, request: 'r1' }]);
    w.confirmAll();
    w.notifier.sheet(T1, T1, ['q1'], ['q1'], 's1');
    w.confirmAll();
    w.notifier.sheet(T1, T1, ['q1', 'q2'], ['q1', 'q2'], 's2');
    expect(w.take()).toEqual([['waiting', 1], ['waiting', 2], ['waiting', 3]]);
    // stopped with q2's frame in flight: notified.json says 3, sheet-counted.json's sum 2
    expect(w.files.notified[T1]?.pending).toBe(3);
    expect(kept(w, T1)).toMatchObject({ sum: 2, ids: ['q1'] });
    const again = w.restart();
    again.notifier.sheet(T1, T1, ['q1', 'q2'], ['q1', 'q2'], 's2');
    expect(again.take()).toEqual([]); // the files apart: told once the requests restate
    again.notifier.pendingSet('p1', [{ session: T1, request: 'r1' }]);
    expect(again.take()).toEqual([['waiting', 3]]);
    // a `settled` in flight: the hub ends with the true number once the requests restate
    const s = counting();
    s.notifier.pendingSet('p1', [{ session: T2, request: 'r1' }]);
    s.notifier.sheet(T2, T2, ['q1'], ['q1'], 's1');
    s.confirmAll();
    s.notifier.pendingSet('p1', []);
    expect(s.take(true)).toEqual([
      [T2, 'waiting', 1],
      [T2, 'waiting', 2],
      [T2, 'settled', 1],
    ]);
    const next = s.restart();
    next.notifier.pendingSet('p1', []);
    expect(next.take(true)).toEqual([[T2, 'settled', 1]]);
  });
});

describe('what the watch and the hold read', () => {
  it('sheetStamps answers what this process disposed of, else what is confirmed on disk; sheetListing only a listing with a part above zero', () => {
    const w = counting();
    w.notifier.sheet(T1, T1, ['q1'], ['q1'], 's1');
    w.confirmAll();
    w.notifier.sheet(T2, null, ['q1'], ['q1'], 's2');
    expect(w.notifier.sheetStamps()).toEqual(
      new Map([
        [T1, 's1'],
        [T2, 's2'],
      ]),
    );
    expect(w.notifier.sheetListing(T1)).toBe(T1);
    expect(w.notifier.sheetListing(T2)).toBeNull();
    const again = w.restart();
    expect(again.notifier.sheetStamps()).toEqual(
      new Map([
        [T1, 's1'],
        [T2, 's2'],
      ]),
    );
    expect(again.notifier.sheetListing(T1)).toBe(T1);
  });

  it('a file that does not exist is nothing kept; the watch’s retry stays as the notifier writes', () => {
    const files: Files = { notified: {}, sheets: { v: 1, sheets: null, retry: { of: 'x', at: 1, tries: 1 } } };
    const w = world(files);
    expect(w.notifier.sheetStamps()).toBeNull();
    w.notifier.sheetSet(new Set());
    expect(files.sheets).toEqual({ v: 1, sheets: {}, retry: { of: 'x', at: 1, tries: 1 } });
  });
});

// ---- The sheet source ------------------------------------------------------------------------------------------------

/** A seam in the test's hands: what the service holds (`all`, null while the spine is cold), its inventories and the watch. */
function seam() {
  let holdings: { complete: boolean; records: Map<string, SheetWaiting> } | null = null;
  const inventories = new Set<() => void>();
  const watched: Array<{ kept: () => ReadonlyMap<string, string> | null; retry: { get(): SheetRetry | null; set(retry: SheetRetry | null): void } }> = [];
  let stops = 0;
  const source: SheetWaitingSource = {
    all: () => (holdings === null ? null : ({ complete: holdings.complete, records: new Map(holdings.records) } satisfies SheetHoldings)),
    of: (session) => (holdings === null ? null : holdings.records.get(session)),
    onInventory: (listener) => (inventories.add(listener), () => void inventories.delete(listener)),
    watch: (kept, retry) => (watched.push({ kept, retry }), () => void (stops += 1)),
  };
  return {
    source,
    watched,
    stops: () => stops,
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

/** The source over a notifier world, bindings and records in the test's hands. */
function counted() {
  const w = world();
  const s = seam();
  let ready = true;
  const bindings = new Map<string, { appSessionId: string } | 'throws'>();
  const laneA = new Set<string>();
  const recordListeners = new Set<(target: SessionTarget) => void>();
  const joined: Array<[string, string]> = [];
  const released: string[] = [];
  const count = new SheetCount({
    sheets: s.source,
    bindings: {
      ready: () => ready,
      of: (session) => {
        const bound = bindings.get(session);
        if (bound === 'throws') throw new Error('the binding cannot be read');
        return bound ?? null;
      },
    },
    records: {
      record: (target) => (target.lane === 'A' && laneA.has(target.session) ? { session: target.session, lane: 'A', owners: ['m-owner'] } : null),
      onChange: (listener) => (recordListeners.add(listener), () => void recordListeners.delete(listener)),
    },
    notifier: w.notifier,
    members: {
      joinPlaced: async (engine, app) => void joined.push([engine, app]),
      releaseKept: async (engine) => void released.push(engine),
    },
    retry: { get: () => null, set: () => {} },
    log: () => {},
    recheckRetryMs: [5],
  });
  return {
    w,
    s,
    count,
    bindings,
    laneA,
    joined,
    released,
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
});
