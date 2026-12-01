// The question sheet's C6.3, Y3 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md §Q5, V15 to V20): the
// notifier's two parts per listing (its sheets' part held by src/endpoint/sheet-tally.ts), its push chosen by what is
// new and not by the number, what it keeps and when (at the hub's confirmation of the frame that told it, or where what
// was observed is what the hub holds), and across a restart, which is a new `Notifier` over the same files. The source
// that feeds it is sheet-source.test.ts'.
import { describe, expect, it } from 'vitest';
import { APP, APP2, counting, kept, T1, T2, T3, world, type Files } from './sheet-notifier';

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

  it('a permission raised while the link is down, as the one confirmed sheet question is answered, is `waiting` at the reconnect though the sum is flat', () => {
    const w = counting();
    w.notifier.sheet(T1, T1, ['q1'], ['q1'], 's1');
    expect(w.take()).toEqual([['waiting', 1]]);
    w.confirmAll();
    w.notifier.ended();
    w.down();
    w.notifier.sheet(T1, T1, [], ['q1'], 's2'); // q1 answered: queued, still live
    w.notifier.requestMessage({ kind: 'raised', session: T1, project: 'p1', sub: null, body: { request: 'r1' } });
    expect(w.take()).toEqual([]);
    w.upAgain();
    w.notifier.welcome();
    expect(w.take()).toEqual([['waiting', 1]]);
    w.confirmAll();
    w.notifier.welcome();
    expect(w.take()).toEqual([]);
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
  it('a sheet that places nowhere tells nothing and keeps nothing (a new process places it from a scan), and is told once placed', () => {
    const w = counting();
    w.notifier.sheet(T1, null, ['q1'], ['q1'], 's1');
    expect(w.take()).toEqual([]);
    expect(kept(w, T1)).toBeUndefined();
    expect(w.notifier.sheetStamps()).toEqual(new Map([[T1, 's1']])); // held in this process: no second load
    expect(w.restart().notifier.sheetStamps()).toEqual(new Map()); // a new process's watch loads, and its scan places it
    w.notifier.sheet(T1, T1, ['q1'], ['q1'], 's1');
    expect(w.take()).toEqual([['waiting', 1]]);
    w.confirmAll();
    expect(kept(w, T1)).toMatchObject({ listing: T1, told: 1, stamp: 's1' });
  });

  it('a listing id that moves (a /clear) tells the old listing without the sheet and the new one with it, `settled`, pushing nothing', () => {
    const w = counting();
    w.notifier.sheet(T1, APP, ['q1'], ['q1'], 's1');
    w.confirmAll();
    w.take();
    w.notifier.sheet(T1, APP2, ['q1'], ['q1'], 's1');
    expect(w.take(true)).toEqual([
      [APP, 'settled', 0],
      [APP2, 'settled', 1],
    ]);
    w.confirmAll();
    expect(kept(w, T1)).toMatchObject({ listing: APP2, told: 1, stamp: 's1' });
  });

  it('a move’s two frames are each in flight on their own: a drop before either is confirmed tells both again; one after the old listing’s tells the new one alone', () => {
    const moved = () => {
      const w = counting();
      w.notifier.sheet(T1, APP, ['q1'], ['q1'], 's1');
      w.confirmAll();
      w.take();
      w.notifier.sheet(T1, APP2, ['q1'], ['q1'], 's1');
      expect(w.take(true)).toEqual([
        [APP, 'settled', 0],
        [APP2, 'settled', 1],
      ]);
      return w;
    };
    const w = moved();
    w.notifier.ended(); // neither frame confirmed
    w.notifier.welcome();
    expect(w.take(true)).toEqual([
      [APP, 'settled', 0],
      [APP2, 'settled', 1],
    ]);
    const v = moved();
    v.confirm(v.frames - 1); // the old listing's leg alone
    expect(kept(v, T1)).toMatchObject({ listing: null, told: 0, stamp: null }); // held at neither: no stamp
    v.notifier.ended();
    v.notifier.welcome();
    expect(v.take(true)).toEqual([[APP2, 'settled', 1]]);
    // stopped there instead: the new process's watch has no stamp of it, so it loads and places it again
    const u = moved();
    u.confirm(u.frames - 1);
    expect(u.restart().notifier.sheetStamps()?.has(T1)).toBe(false);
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
    again.notifier.pendingSet('p2', []); // another project's set: the files apart, nothing told of T1 yet
    expect(again.take()).toEqual([]);
    again.notifier.sheet(T1, T1, ['q1', 'q2'], ['q1', 'q2'], 's2'); // its sheet read: told, the requests' part the confirmed one
    expect(again.take()).toEqual([['waiting', 3]]);
    again.notifier.pendingSet('p1', [{ session: T1, request: 'r1' }]);
    expect(again.take()).toEqual([]);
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
  it('sheetStamps answers what this process observed, else what is confirmed on disk; sheetListing only a listing with a part above zero', () => {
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
    expect(again.notifier.sheetStamps()).toEqual(new Map([[T1, 's1']])); // T2, placed nowhere with a question, is read again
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

describe('a stamp is confirmed only where the hub holds what was observed (V16, V17)', () => {
  it('an answer observed with no connection keeps the confirmed stamp, so a new process reads the sheet again and settles the number', () => {
    const w = counting();
    w.notifier.sheet(T1, T1, ['q1', 'q2'], ['q1', 'q2'], 's1');
    w.confirmAll();
    w.take();
    w.down();
    w.notifier.sheet(T1, T1, ['q2'], ['q1', 'q2'], 's2'); // q1 answered while the hub link is down
    expect(w.take()).toEqual([]);
    expect(w.notifier.sheetStamps()).toEqual(new Map([[T1, 's2']])); // this process holds it for the next welcome
    expect(kept(w, T1)).toMatchObject({ told: 2, stamp: 's1' });
    const again = w.restart(); // stopped before any welcome, the spine cold
    expect(again.notifier.sheetStamps()).toEqual(new Map([[T1, 's1']])); // behind the disk: its watch loads
    again.notifier.sheet(T1, T1, ['q2'], ['q1', 'q2'], 's2');
    expect(again.take()).toEqual([['settled', 1]]);
  });

  it('a baseline taken with no connection is told by the next process: no stamp is kept until the hub holds its numbers', () => {
    const w = world();
    w.down();
    w.notifier.sheet(T1, T1, ['q1'], ['q1'], 's1');
    w.notifier.sheetSet(new Set([T1]));
    expect(w.take()).toEqual([]);
    expect(kept(w, T1)).toMatchObject({ listing: null, told: 0, ids: ['q1'], stamp: null }); // q1 waived, nothing held
    const again = w.restart();
    expect(again.notifier.sheetStamps()).toEqual(new Map()); // its watch loads
    again.notifier.sheet(T1, T1, ['q1'], ['q1'], 's1');
    expect(again.take()).toEqual([['settled', 1]]); // waived: told, never pushed
  });

  it('a sheet alone never makes a first `settled 0`', () => {
    const w = counting();
    w.notifier.sheet(T1, T1, [], [], 's1');
    w.notifier.listed(T1);
    w.notifier.welcome();
    expect(w.take()).toEqual([]);
    expect(kept(w, T1)).toMatchObject({ told: 0, stamp: 's1' }); // nothing to tell: what the hub holds of it
  });
});

describe('a `settled 0` never confirmed at a stop (M3’s re-review, finding 1)', () => {
  it('a terminal session’s one question answered, stopped before the hub confirmed the zero: sminos’s set never names it, its sheet read settles it, and its next question pushes', () => {
    const w = counting();
    w.notifier.sheet(T1, T1, ['q1'], ['q1'], 's1');
    w.confirmAll();
    w.take();
    w.notifier.sheet(T1, T1, [], ['q1'], 's2'); // q1 answered: `settled 0`, its row gone from notified.json
    expect(w.take()).toEqual([['settled', 0]]);
    expect(w.files.notified[T1]).toBeUndefined();
    const again = w.restart();
    again.notifier.pendingSet('p1', []); // sminos's set after the restart: it never names T1
    again.notifier.welcome();
    expect(again.take()).toEqual([]);
    expect(again.notifier.sheetStamps()).toEqual(new Map([[T1, 's1']])); // behind the disk: its watch loads
    again.notifier.sheet(T1, T1, [], ['q1'], 's2');
    expect(again.take()).toEqual([['settled', 0]]);
    again.notifier.sheet(T1, T1, ['q2'], ['q1', 'q2'], 's3'); // the next question
    expect(again.take()).toEqual([['waiting', 1]]);
  });
});

describe('the requests’ part across a restart (V17)', () => {
  /** One permission and two sheet questions told and confirmed, as `requests` and `sheet`. */
  function confirmed() {
    const w = counting();
    w.notifier.pendingSet('p1', [{ session: T1, request: 'r1' }]);
    w.notifier.sheet(T1, T1, ['q1', 'q2'], ['q1', 'q2'], 's1');
    w.confirmAll();
    w.take();
    return w;
  }

  it('a `settled` in flight at a stop does not make the unchanged permission’s restatement a `waiting`', () => {
    const w = confirmed();
    w.notifier.sheet(T1, T1, ['q2'], ['q1', 'q2'], 's2'); // q1 answered: `settled 2`, never confirmed
    expect(w.take()).toEqual([['settled', 2]]);
    const again = w.restart();
    again.notifier.pendingSet('p1', [{ session: T1, request: 'r1' }]); // the same permission
    expect(again.take()).toEqual([['settled', 3]]); // the confirmed number, the files being apart
    again.notifier.sheet(T1, T1, ['q2'], ['q1', 'q2'], 's2'); // its watch's load
    expect(again.take()).toEqual([['settled', 2]]);
  });

  it('a permission whose `waiting` was in flight at a stop is pushed again (the stated window), not taken as told', () => {
    const w = counting();
    w.notifier.sheet(T1, T1, ['q1', 'q2'], ['q1', 'q2'], 's1');
    w.confirmAll();
    w.notifier.pendingSet('p1', [{ session: T1, request: 'r1' }]);
    expect(w.take()).toEqual([['waiting', 2], ['waiting', 3]]);
    const again = w.restart();
    again.notifier.pendingSet('p1', [{ session: T1, request: 'r1' }]);
    expect(again.take()).toEqual([['waiting', 3]]);
  });

  it('a `wrote` sent before the requests restate leaves the requests’ part as it was, so a new permission after it is `waiting`', () => {
    const again = confirmed().restart();
    again.notifier.hostMessage({ kind: 'host', session: T1, project: 'p1', sub: null, body: { event: { kind: 'message', writer: 'w1', seq: 1 } } });
    expect(again.take()).toEqual([['wrote', 3]]);
    again.notifier.pendingSet('p1', [
      { session: T1, request: 'r1' },
      { session: T1, request: 'r2' },
    ]);
    expect(again.take()).toEqual([['waiting', 4]]);
  });
});
