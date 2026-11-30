// The question sheet's ring in the engine host (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md, §V and
// "When MAWS rings"): the table and the holds (`SheetOwed`) and one process's ringer (`SheetRinger`), on a fake clock and
// a fake queue, with the regression table's rows that name the host under their numbers.
import { describe, expect, it } from 'vitest';
import type { AppSessionId, MessageUuid } from '@shared/graph/ids';
import { RECHECK_MS, RING_BARE_MAX, RING_STILL_MAX, RING_STILL_MS } from '@shared/maws/sheet-ring';
import { MemorySessionStateStore } from './store/memory-session-state-store';
import { SheetOwed, SheetRingFold, SheetRinger, type RingerClock, type SheetRingerDeps } from './sheet-ring';

const S = 'app-sheet-1' as AppSessionId;
const OTHER = 'app-sheet-2' as AppSessionId;

// A clock whose timers run only when the test moves it
class FakeClock implements RingerClock {
  t = 1_000_000;
  private timers: { at: number; run: () => void; live: boolean }[] = [];
  armed = 0; // timers ever armed
  now(): number {
    return this.t;
  }
  after(ms: number, run: () => void): () => void {
    const timer = { at: this.t + ms, run, live: true };
    this.timers.push(timer);
    this.armed += 1;
    return () => void (timer.live = false);
  }
  get pending(): number[] {
    return this.timers.filter((timer) => timer.live).map((timer) => timer.at - this.t);
  }
  advance(ms: number): void {
    const end = this.t + ms;
    for (;;) {
      const next = this.timers.filter((timer) => timer.live && timer.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      this.t = next.at;
      next.live = false;
      next.run();
    }
    this.t = end;
  }
}

// One process over one SheetOwed: the queue's facts as flags; `write` registers a uuid as the queue does, inside the call
function rig(opts: { owed?: SheetOwed; store?: MemorySessionStateStore; clock?: FakeClock; evidence?: 'yes' | 'no' | 'unknown'; inWrite?: (uuid: MessageUuid) => void } = {}) {
  const store = opts.store ?? new MemorySessionStateStore();
  const lines: string[] = [];
  const owed = opts.owed ?? new SheetOwed({ store, log: (line) => lines.push(line) });
  const clock = opts.clock ?? new FakeClock();
  const state = { ready: true, busy: false, stopOwns: false, evidence: opts.evidence ?? ('yes' as 'yes' | 'no' | 'unknown'), failWrite: false, asked: 0 };
  const writes: MessageUuid[] = [];
  const deps: SheetRingerDeps = {
    of: () => owed.of(S),
    sheetLaunch: () => state.evidence,
    askEvidence: () => void (state.asked += 1),
    ready: () => state.ready,
    busy: () => state.busy,
    stopOwns: () => state.stopOwns,
    write: async () => {
      const uuid = `ring-${writes.length + 1}` as MessageUuid;
      writes.push(uuid);
      ringer.registered(uuid);
      opts.inWrite?.(uuid);
      if (state.failWrite) throw new Error('write failed');
    },
    clock,
    log: (line) => lines.push(line),
  };
  const ringer: SheetRinger = new SheetRinger(deps);
  return { owed, store, clock, state, writes, ringer, lines, attach: () => owed.attach(S, ringer) };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const tell = (owed: SheetOwed, main: string[], rest: string[] = [], id: AppSessionId = S) => owed.tell([{ appSessionId: id, main, rest }]);

// The ring's ends as the engine's rows give them (the ring's-end table)
const run = (r: ReturnType<typeof rig>, uuid: MessageUuid) => {
  r.ringer.lifecycle(uuid, 'started');
  r.ringer.turnEnded([uuid], 2, false);
  r.ringer.lifecycle(uuid, 'completed');
};
const drop = (r: ReturnType<typeof rig>, uuid: MessageUuid) => {
  r.ringer.lifecycle(uuid, 'started');
  r.ringer.dropped();
  r.ringer.turnEnded([uuid], 0, false);
  r.ringer.lifecycle(uuid, 'completed');
};

describe('SheetOwed, the table and the holds', () => {
  it('replaces the table whole: a session it does not name owes nothing', async () => {
    const r = rig();
    await r.owed.tell([{ appSessionId: S, main: ['k-main-0001'], rest: ['k-rest-0001'] }, { appSessionId: OTHER, main: [], rest: ['k-rest-0002'] }]);
    expect([...r.owed.of(S).main]).toEqual(['k-main-0001']);
    expect([...r.owed.of(OTHER).rest]).toEqual(['k-rest-0002']);
    await r.owed.tell([{ appSessionId: OTHER, main: [], rest: [] }]);
    expect(r.owed.of(S).main.size).toBe(0);
    expect(r.owed.of(S).rest.size).toBe(0);
  });

  it('answers `held` for a session whose keys, main and rest together, are not empty and all held', async () => {
    const r = rig();
    await tell(r.owed, ['k-main-0001'], ['k-rest-0001']);
    r.owed.stopAccepted(S);
    expect(await r.owed.tell([{ appSessionId: S, main: ['k-main-0001'], rest: ['k-rest-0001'] }, { appSessionId: OTHER, main: [], rest: [] }])).toEqual({ held: [S], unknown: [] });
    expect(await tell(r.owed, ['k-main-0001'], ['k-rest-0001', 'k-rest-0002'])).toEqual({ held: [], unknown: [] }); // a key the Stop never saw
    expect(await tell(r.owed, [], [])).toEqual({ held: [], unknown: [] }); // nothing owed is nothing held
  });

  it('takes the hold where the Stop is accepted, in that call, and saves it; a person’s message empties it', async () => {
    const r = rig();
    await tell(r.owed, ['k-main-0001'], ['k-rest-0001']);
    r.owed.stopAccepted(S);
    expect([...r.owed.of(S).hold].sort()).toEqual(['k-main-0001', 'k-rest-0001']); // in memory at once
    await flush();
    expect((await r.store.loadSheetHold(S)).sort()).toEqual(['k-main-0001', 'k-rest-0001']);
    r.owed.personWrote(S);
    expect(r.owed.of(S).hold.size).toBe(0);
    await flush();
    expect(await r.store.loadSheetHold(S)).toEqual([]);
  });

  it('keeps a Stop and a person’s message made before the hold was read from the store over what the store held', async () => {
    const store = new MemorySessionStateStore();
    await store.saveSheetHold(S, ['k-old-00001']);
    const first = rig({ store });
    first.owed.stopAccepted(S); // before any read: joins the file's keys
    await tell(first.owed, ['k-main-0001']);
    expect([...first.owed.of(S).hold]).toEqual(['k-old-00001']); // the table was empty at the Stop
    const second = rig({ store });
    second.owed.personWrote(S); // before any read: the file's keys are gone
    await tell(second.owed, ['k-old-00001']);
    expect(second.owed.of(S).hold.size).toBe(0);
    await flush();
    expect(await store.loadSheetHold(S)).toEqual([]);
  });

  it('logs a save that fails, and the hold holds in memory', async () => {
    const r = rig();
    r.store.saveSheetHold = async () => {
      throw new Error('disk full');
    };
    await tell(r.owed, ['k-main-0001']);
    r.owed.stopAccepted(S);
    await flush();
    expect([...r.owed.of(S).hold]).toEqual(['k-main-0001']);
    expect(r.lines.some((line) => line.includes('not saved') && line.includes('disk full'))).toBe(true);
  });
});

// The branch review, finding 4: a read of the hold that fails leaves it unknown, not empty; nothing rings for the session,
// `tell` answers it held, and the read is tried again until one succeeds
function failingReads(store: MemorySessionStateStore): { failing: boolean; reads: number } {
  const reads = { failing: true, reads: 0 };
  const load = store.loadSheetHold.bind(store);
  store.loadSheetHold = async (id) => {
    reads.reads += 1;
    if (reads.failing) throw new Error('EIO: i/o error');
    return load(id);
  };
  return reads;
}

describe('SheetOwed, a hold whose read fails (the branch review, finding 4)', () => {
  it('a hold that held the answer and could not be read: no ring, `unknown` for the session, and after a read succeeds held and still none', async () => {
    const store = new MemorySessionStateStore();
    await store.saveSheetHold(S, ['k-main-0001']);
    const disk = failingReads(store);
    const r = rig({ store });
    await r.attach();
    expect(await tell(r.owed, ['k-main-0001'])).toEqual({ held: [], unknown: [S] }); // the narrow confirmation, item 3: a retryable unknown, not held
    expect(r.writes).toEqual([]);
    r.clock.advance(RECHECK_MS.first);
    await flush();
    expect(r.writes).toEqual([]);
    expect(r.lines.filter((line) => line.includes('could not be read') && line.includes('EIO'))).toHaveLength(1); // once per streak
    const reads = disk.reads;
    disk.failing = false;
    r.clock.advance(RECHECK_MS.first * 2); // row 7's pass reads it again
    await flush();
    expect(disk.reads).toBeGreaterThan(reads);
    expect([...r.owed.of(S).hold]).toEqual(['k-main-0001']);
    expect(await tell(r.owed, ['k-main-0001'])).toEqual({ held: [S], unknown: [] }); // read now: held
    r.clock.advance(60 * 60_000);
    expect(r.writes).toEqual([]);
  });

  it('an empty hold that could not be read rings once a read succeeds, at row 7’s next pass', async () => {
    const store = new MemorySessionStateStore();
    const disk = failingReads(store);
    const r = rig({ store });
    await r.attach();
    await tell(r.owed, ['k-main-0001']);
    r.clock.advance(RECHECK_MS.first);
    await flush();
    expect(r.writes).toEqual([]);
    disk.failing = false;
    r.clock.advance(RECHECK_MS.first * 2); // the read succeeds
    await flush();
    r.clock.advance(RECHECK_MS.first * 4); // the hold is known and empty: it rings
    await flush();
    expect(r.writes).toEqual(['ring-1']);
  });

  it('a person’s message written while the hold is unknown empties it whatever the file held: known, saved, and it rings', async () => {
    const store = new MemorySessionStateStore();
    await store.saveSheetHold(S, ['k-main-0001']);
    const disk = failingReads(store);
    const r = rig({ store });
    const telling = tell(r.owed, ['k-main-0001']); // the first read starts, and fails after the person's message
    r.owed.personWrote(S);
    expect(await telling).toEqual({ held: [], unknown: [] });
    await flush();
    disk.failing = false;
    expect(await store.loadSheetHold(S)).toEqual([]);
    await r.attach();
    expect(r.writes).toEqual(['ring-1']);
  });
});

describe('SheetRinger, the predicate', () => {
  it('writes one ring for an answer owed to an idle, ready sheet launch whose process shows the tool', async () => {
    const r = rig();
    await r.attach();
    expect(r.writes).toEqual([]); // row 1: nothing owed
    await tell(r.owed, ['k-main-0001']);
    expect(r.writes).toEqual(['ring-1']);
    await tell(r.owed, ['k-main-0001']); // the same table: nothing changes, and a ring is unended
    r.clock.advance(10 * 60_000);
    expect(r.writes).toEqual(['ring-1']);
  });

  it('rings for nothing but `main`: a dismissal and an answer for another recipient are in no `main`', async () => {
    const r = rig();
    await r.attach();
    await tell(r.owed, [], ['k-rest-0001']);
    r.clock.advance(60_000);
    expect(r.writes).toEqual([]);
  });

  it('writes nothing before it is attached, that is before the hold is in memory', async () => {
    const r = rig();
    await tell(r.owed, ['k-main-0001']);
    r.ringer.consider();
    expect(r.writes).toEqual([]);
    await r.attach();
    expect(r.writes).toEqual(['ring-1']);
  });

  it('A8: a process that does not show the tool is never rung; without an answer of mcp_status, it asks on row 7’s schedule', async () => {
    const none = rig({ evidence: 'no' });
    await none.attach();
    await tell(none.owed, ['k-main-0001']);
    none.clock.advance(10 * 60_000);
    expect(none.writes).toEqual([]);
    expect(none.clock.pending).toEqual([]);

    const unknown = rig({ evidence: 'unknown' });
    await unknown.attach();
    await tell(unknown.owed, ['k-main-0001']);
    expect(unknown.state.asked).toBe(1);
    expect(unknown.clock.pending).toEqual([RECHECK_MS.first]);
    unknown.clock.advance(RECHECK_MS.first);
    expect(unknown.state.asked).toBe(2);
    expect(unknown.writes).toEqual([]);
    unknown.state.evidence = 'yes'; // the answer's noting considers again
    unknown.ringer.consider();
    expect(unknown.writes).toEqual(['ring-1']);
  });

  it('A8: a process that shows the tool and whose rings run bare is rung exactly twice, each counted before the next', async () => {
    const r = rig();
    await r.attach();
    await tell(r.owed, ['k-main-0001']);
    for (let i = 0; i < 5; i++) {
      const last = r.writes.at(-1);
      if (last) run(r, last);
      r.clock.advance(RING_STILL_MS[RING_STILL_MS.length - 1]);
    }
    expect(r.writes).toHaveLength(RING_BARE_MAX);
    expect(r.lines.some((line) => line.includes('rung no more'))).toBe(true);
  });

  it('B2c: two rings run bare with nothing else in the host: the third pass counts the second and stops at two', async () => {
    const r = rig();
    await r.attach();
    await tell(r.owed, ['k-main-0001']);
    run(r, r.writes[0]!);
    r.clock.advance(RING_STILL_MS[0]);
    expect(r.writes).toHaveLength(2);
    run(r, r.writes[1]!);
    r.clock.advance(RING_STILL_MS[1]);
    expect(r.writes).toHaveLength(2);
    r.clock.advance(60 * 60_000);
    expect(r.writes).toHaveLength(2);
  });

  it('B2b: two rings ran bare; the process is released and launched again: the new launch’s ringer has its own budget', async () => {
    const store = new MemorySessionStateStore();
    const owed = new SheetOwed({ store, log: () => {} });
    const first = rig({ owed, store });
    await first.attach();
    await tell(owed, ['k-main-0001']);
    run(first, first.writes[0]!);
    first.clock.advance(RING_STILL_MS[0]);
    run(first, first.writes[1]!);
    first.clock.advance(RING_STILL_MS[1]);
    expect(first.writes).toHaveLength(2);
    first.ringer.end();
    owed.detach(S, first.ringer);
    const second = rig({ owed, store });
    await second.attach();
    expect(second.writes).toEqual(['ring-1']);
  });

  it('a table that shows a key gone resets the bare count: a long sheet’s rings after a landing are no bare runs', async () => {
    const r = rig();
    await r.attach();
    await tell(r.owed, ['k-main-0001', 'k-main-0002']);
    run(r, r.writes[0]!);
    r.clock.advance(RING_STILL_MS[0]);
    run(r, r.writes[1]!);
    await tell(r.owed, ['k-main-0002']); // a key left: bare 0, still 0, deadline now
    expect(r.writes).toHaveLength(3);
  });

  it('A4b: a sheet of five envelopes’ worth lands in five rings; each table that shows keys gone is progress', async () => {
    const r = rig();
    await r.attach();
    const keys = Array.from({ length: 5 }, (_, i) => `k-batch-000${i}`);
    await tell(r.owed, keys);
    for (let i = 1; i <= 5; i++) {
      expect(r.writes).toHaveLength(i);
      run(r, r.writes[i - 1]!); // the turn ran the model and landed the first envelope
      await tell(r.owed, keys.slice(i)); // and the next table shows its keys gone
    }
    expect(r.writes).toHaveLength(5);
    expect(r.lines.some((line) => line.includes('rung no more'))).toBe(false);
  });

  it('B2a: four rings with nothing landing; then a new answer: the table’s arrival resets the count before the pass reads it', async () => {
    const r = rig();
    await r.attach();
    await tell(r.owed, ['k-main-0001']);
    for (let i = 0; i < RING_STILL_MAX; i++) {
      drop(r, r.writes.at(-1)!);
      r.clock.advance(RING_STILL_MS[Math.min(i, RING_STILL_MS.length - 1)]);
    }
    expect(r.writes).toHaveLength(RING_STILL_MAX);
    r.clock.advance(60 * 60_000);
    expect(r.writes).toHaveLength(RING_STILL_MAX);
    await tell(r.owed, ['k-main-0001', 'k-main-0002']);
    expect(r.writes).toHaveLength(RING_STILL_MAX + 1);
  });

  it('B2d: the fourth ring without progress ends: no timer is armed and no wait past the array’s end is read', async () => {
    const r = rig();
    await r.attach();
    await tell(r.owed, ['k-main-0001']);
    const waits: number[] = [];
    for (let i = 0; i < RING_STILL_MAX; i++) {
      drop(r, r.writes.at(-1)!);
      waits.push(...r.clock.pending);
      if (i < RING_STILL_MAX - 1) r.clock.advance(r.clock.pending[0]!);
    }
    expect(waits).toEqual([...RING_STILL_MS]); // 2, 15, 120 seconds; after the fourth, none
    expect(r.clock.pending).toEqual([]);
    expect(r.writes).toHaveLength(RING_STILL_MAX);
  });

  it('B3b: an answer owed and the session busy for ten minutes: one timer at a time, 2 s doubling to a minute, no write', async () => {
    const r = rig();
    await r.attach();
    r.state.busy = true;
    await tell(r.owed, ['k-main-0001']);
    const seen: number[] = [];
    let elapsed = 0;
    while (elapsed < 10 * 60_000) {
      expect(r.clock.pending).toHaveLength(1);
      const next = r.clock.pending[0]!;
      seen.push(next);
      r.ringer.consider(); // a call nobody thought of, while the row fails: no second timer
      expect(r.clock.pending).toHaveLength(1);
      r.clock.advance(next);
      elapsed += next;
    }
    expect(seen.slice(0, 7)).toEqual([2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000]);
    expect(r.writes).toEqual([]);
    r.state.busy = false;
    r.clock.advance(60_000);
    expect(r.writes).toEqual(['ring-1']);
  });

  it('writes nothing while a Stop owns the session, and nothing while the process is not ready', async () => {
    const r = rig();
    await r.attach();
    r.state.stopOwns = true;
    await tell(r.owed, ['k-main-0001']);
    expect(r.writes).toEqual([]);
    r.state.stopOwns = false;
    r.state.ready = false;
    r.clock.advance(RECHECK_MS.first);
    expect(r.writes).toEqual([]);
    r.state.ready = true;
    r.clock.advance(2 * RECHECK_MS.first);
    expect(r.writes).toEqual(['ring-1']);
  });

  it('a write that fails takes the ring and the count back and arms row 7’s timer', async () => {
    const r = rig();
    await r.attach();
    r.state.failWrite = true;
    await tell(r.owed, ['k-main-0001']);
    await flush();
    expect(r.writes).toEqual(['ring-1']);
    expect(r.clock.pending).toEqual([RECHECK_MS.first]);
    r.state.failWrite = false;
    r.clock.advance(RECHECK_MS.first);
    expect(r.writes).toEqual(['ring-1', 'ring-2']);
    await flush();
    run(r, 'ring-2' as MessageUuid);
    expect(r.clock.pending).toEqual([RING_STILL_MS[0]]); // the failed write was no ring: this is the first
  });

  it('A4a: the tool drops a ring whose rows are read inside the write’s own drain: the end is applied, and the timer considers again', async () => {
    const r: ReturnType<typeof rig> = rig({ inWrite: (uuid) => { if (uuid === 'ring-1') drop(r, uuid); } });
    await r.attach();
    await tell(r.owed, ['k-main-0001']);
    expect(r.writes).toEqual(['ring-1']);
    expect(r.ringer.startedRing).toBeNull();
    expect(r.clock.pending).toEqual([RING_STILL_MS[0]]);
    r.clock.advance(RING_STILL_MS[0]);
    expect(r.writes).toEqual(['ring-1', 'ring-2']);
  });
});

describe('SheetRinger, the ring’s ends', () => {
  it('B3a: the engine discards, refuses or cancels a ring before starting it: gone, and the timer rings again', async () => {
    for (const state of ['discarded', 'refused', 'cancelled'] as const) {
      const r = rig();
      await r.attach();
      await tell(r.owed, ['k-main-0001']);
      r.ringer.lifecycle('ring-1' as MessageUuid, state);
      expect(r.lines).toContain('sheet ring: ended gone');
      expect(r.clock.pending).toEqual([RING_STILL_MS[0]]);
      r.clock.advance(RING_STILL_MS[0]);
      expect(r.writes, state).toEqual(['ring-1', 'ring-2']);
    }
  });

  it('D1: a Stop after the ring started ends it stopped whichever row is read first, and counts no bare run', async () => {
    // W7: an aborted result that names the ring (num_turns 0 or more), then `cancelled` after the `started`
    for (const order of ['result first', 'cancelled first'] as const) {
      for (const numTurns of [0, 2]) {
        const r = rig();
        await r.attach();
        await tell(r.owed, ['k-main-0001']);
        r.ringer.lifecycle('ring-1' as MessageUuid, 'started');
        if (order === 'result first') {
          r.ringer.turnEnded(['ring-1' as MessageUuid], numTurns, true);
          r.ringer.lifecycle('ring-1' as MessageUuid, 'cancelled');
        } else {
          r.ringer.lifecycle('ring-1' as MessageUuid, 'cancelled');
          r.ringer.turnEnded(['ring-1' as MessageUuid], numTurns, true);
        }
        expect(r.lines.filter((line) => line.startsWith('sheet ring: ended')), `${order}, ${numTurns}`).toEqual(['sheet ring: ended stopped']);
        // no bare run: two more rings run bare before the process is rung no more
        r.clock.advance(RING_STILL_MS[0]);
        run(r, r.writes.at(-1)!);
        r.clock.advance(RING_STILL_MS[1]);
        run(r, r.writes.at(-1)!);
        r.clock.advance(RING_STILL_MS[2]);
        expect(r.writes, `${order}, ${numTurns}`).toHaveLength(3);
      }
    }
  });

  it('D2: a ring folded into a running turn and dropped ends at the warning, no result read; one filled ends at that turn’s end', async () => {
    const dropped = rig();
    await dropped.attach();
    await tell(dropped.owed, ['k-main-0001']);
    dropped.ringer.lifecycle('ring-1' as MessageUuid, 'started');
    dropped.ringer.lifecycle('ring-1' as MessageUuid, 'completed');
    expect(dropped.ringer.startedRing).toBe('ring-1');
    dropped.ringer.dropped();
    expect(dropped.lines).toContain('sheet ring: ended dropped');
    dropped.ringer.turnEnded(['person-1' as MessageUuid], 3, false); // the running turn's own end changes nothing
    expect(dropped.lines.filter((line) => line.startsWith('sheet ring: ended'))).toEqual(['sheet ring: ended dropped']);

    const filled = rig();
    await filled.attach();
    await tell(filled.owed, ['k-main-0001']);
    filled.ringer.lifecycle('ring-1' as MessageUuid, 'started');
    filled.ringer.lifecycle('ring-1' as MessageUuid, 'completed');
    filled.ringer.turnEnded(['person-1' as MessageUuid], 3, false); // does not name the ring; comes while it is completed
    expect(filled.lines).toContain('sheet ring: ended ran');
  });

  it('a drop warning before the ring started, a later row for a ring already ended, and another frame’s rows change nothing', async () => {
    const r = rig();
    await r.attach();
    await tell(r.owed, ['k-main-0001']);
    r.ringer.dropped(); // not started: no evidence
    r.ringer.lifecycle('person-1' as MessageUuid, 'cancelled');
    r.ringer.turnEnded(['person-1' as MessageUuid], 2, false);
    expect(r.lines.some((line) => line.startsWith('sheet ring: ended'))).toBe(false);
    drop(r, 'ring-1' as MessageUuid);
    r.ringer.lifecycle('ring-1' as MessageUuid, 'cancelled');
    expect(r.lines.filter((line) => line.startsWith('sheet ring: ended'))).toEqual(['sheet ring: ended dropped']);
  });

  it('an adopter’s restored ring is its own: no second ring beside it, and its end is followed', async () => {
    const r = rig();
    r.ringer.restore('ring-old' as MessageUuid);
    await tell(r.owed, ['k-main-0001']);
    await r.attach();
    expect(r.writes).toEqual([]);
    r.ringer.lifecycle('ring-old' as MessageUuid, 'cancelled');
    expect(r.clock.pending).toEqual([RING_STILL_MS[0]]);
    r.clock.advance(RING_STILL_MS[0]);
    expect(r.writes).toEqual(['ring-1']);
  });

  it('ends with the process: the timer is cleared and nothing more is written', async () => {
    const r = rig();
    await r.attach();
    r.state.busy = true;
    await tell(r.owed, ['k-main-0001']);
    expect(r.clock.pending).toHaveLength(1);
    r.ringer.end();
    expect(r.clock.pending).toEqual([]);
    r.state.busy = false;
    r.ringer.consider();
    expect(r.writes).toEqual([]);
  });
});

describe('the Stop’s hold, over the ringer', () => {
  it('A2: a ring unstarted, then Stop: the hold has the table’s keys, the withdrawal cancels the ring (gone), and no ring follows', async () => {
    const r = rig();
    await r.attach();
    await tell(r.owed, ['k-main-0001']);
    expect(r.writes).toEqual(['ring-1']);
    r.owed.stopAccepted(S); // where the Stop is accepted, before anything moves
    r.state.stopOwns = true;
    r.ringer.lifecycle('ring-1' as MessageUuid, 'cancelled'); // the withdrawal
    r.state.stopOwns = false;
    r.ringer.consider(); // the withdrawal's end
    r.clock.advance(60 * 60_000);
    expect([...r.owed.of(S).hold]).toEqual(['k-main-0001']);
    expect(r.writes).toEqual(['ring-1']);
  });

  it('A3: answer a, Stop; an hour later answer b: b is not held and rings', async () => {
    const r = rig();
    await r.attach();
    r.state.busy = true; // the turn the Stop ends
    await tell(r.owed, ['k-a-000001']);
    r.owed.stopAccepted(S);
    r.state.busy = false;
    r.clock.advance(60 * 60_000);
    expect(r.writes).toEqual([]);
    await tell(r.owed, ['k-a-000001', 'k-b-000001']);
    expect(r.writes).toEqual(['ring-1']);
    expect([...r.owed.of(S).hold]).toEqual(['k-a-000001']);
  });

  it('B1a: Stop with nothing owed; an hour idle; an answer is told: the hold is empty and it rings', async () => {
    const r = rig();
    await r.attach();
    r.owed.stopAccepted(S);
    r.clock.advance(60 * 60_000);
    await tell(r.owed, ['k-main-0001']);
    expect(r.owed.of(S).hold.size).toBe(0);
    expect(r.writes).toEqual(['ring-1']);
  });

  it('B1b: a ring unstarted, Stop, the process released, the host exits and another starts: the hold is read from the store', async () => {
    const store = new MemorySessionStateStore();
    const first = rig({ store });
    await first.attach();
    await tell(first.owed, ['k-main-0001'], ['k-rest-0001']);
    first.owed.stopAccepted(S);
    first.ringer.lifecycle('ring-1' as MessageUuid, 'cancelled');
    first.ringer.end();
    await flush();
    // a second engine host over the same store: the teller's table, and the hold's answer for a session with no process
    const second = new SheetOwed({ store, log: () => {} });
    expect(await tell(second, ['k-main-0001'], ['k-rest-0001'])).toEqual({ held: [S], unknown: [] });
    // and a launch under it attaches to the hold before it may ring
    const launch = rig({ owed: second, store });
    await launch.attach();
    launch.clock.advance(60 * 60_000);
    expect(launch.writes).toEqual([]);
    second.personWrote(S); // the person's message: then a new answer rings as any does
    await tell(second, ['k-main-0001', 'k-main-0002'], ['k-rest-0001']);
    expect(launch.writes).toEqual(['ring-1']);
  });

  it('a hold stands and a new answer comes: the table gains a key that is not held, and it rings', async () => {
    const r = rig();
    await r.attach();
    r.state.busy = true;
    await tell(r.owed, ['k-a-000001']);
    r.owed.stopAccepted(S);
    r.state.busy = false;
    await tell(r.owed, ['k-a-000001'], ['k-sub-00001']); // a key for another recipient: no ring
    r.clock.advance(60_000);
    expect(r.writes).toEqual([]);
    await tell(r.owed, ['k-a-000001', 'k-b-000001'], ['k-sub-00001']);
    expect(r.writes).toEqual(['ring-1']);
  });
});

describe('SheetRinger, the task review’s fix wave 1', () => {
  it('a ring’s end writes nothing itself: its caller has the queue consider its head first, then the ringer (finding 3)', async () => {
    const r = rig();
    await r.attach();
    await tell(r.owed, ['k-main-0001']);
    const [ring] = r.writes;
    r.ringer.lifecycle(ring!, 'started');
    await tell(r.owed, ['k-main-0002']); // the ring filled the first; a second came: `still` 0, `deadline` now
    r.ringer.turnEnded([ring!], 1, false);
    expect(r.writes).toHaveLength(1); // nothing written inside the end
    r.state.busy = true; // the queue released the person's message waiting behind the ring
    r.ringer.consider();
    expect(r.writes).toHaveLength(1);
    r.state.busy = false;
    r.ringer.consider();
    expect(r.writes).toHaveLength(2);
  });

  it('A4b’s other order: a key leaves before the ring’s result: the ring landed it, and is not counted bare (finding 4)', async () => {
    const r = rig();
    await r.attach();
    await tell(r.owed, ['k-main-0001', 'k-main-0002']);
    const [first] = r.writes;
    r.ringer.lifecycle(first!, 'started');
    await tell(r.owed, ['k-main-0002']); // the table shows the first key gone before the ring's turn ends
    r.ringer.turnEnded([first!], 2, false);
    r.ringer.consider();
    expect(r.writes).toHaveLength(2);
    run(r, r.writes[1]!); // this one does run bare
    r.clock.advance(RING_STILL_MS[0]);
    r.ringer.consider();
    expect(r.writes).toHaveLength(3); // one bare run so far, not two
    expect(r.lines.some((line) => line.includes('rung no more'))).toBe(false);
  });

  it('a write that fails after a table changed `main` leaves `still` as that table set it: four rings, not five (finding 4)', async () => {
    let failed = false;
    const box: { r?: ReturnType<typeof rig> } = {};
    const r = rig({
      inWrite: () => {
        if (failed) return;
        failed = true;
        void tell(box.r!.owed, ['k-main-0002']); // a table arrives inside the write that then fails
      },
    });
    box.r = r;
    await r.attach();
    r.state.failWrite = true;
    await tell(r.owed, ['k-main-0001']);
    await flush();
    expect(r.writes).toHaveLength(1);
    r.state.failWrite = false;
    let seen = r.writes.length;
    for (let i = 0; i < 10; i++) { // each ring dropped as soon as it is written, past every wait
      r.clock.advance(RING_STILL_MS[RING_STILL_MS.length - 1] + RECHECK_MS.cap);
      r.ringer.consider();
      if (r.writes.length === seen) continue;
      seen = r.writes.length;
      drop(r, r.writes.at(-1)!);
    }
    expect(r.writes).toHaveLength(1 + RING_STILL_MAX);
  });

  it('without evidence, asks for it on row 7’s schedule only: other triggers during the wait ask nothing (finding 7)', async () => {
    const r = rig({ evidence: 'unknown' });
    await r.attach();
    await tell(r.owed, ['k-main-0001']);
    expect(r.state.asked).toBe(1);
    r.ringer.consider();
    r.ringer.consider();
    await tell(r.owed, ['k-main-0001', 'k-main-0002']);
    r.ringer.lifecycle('ring-x' as MessageUuid, 'completed');
    expect(r.state.asked).toBe(1);
    r.clock.advance(RECHECK_MS.first);
    expect(r.state.asked).toBe(2);
    r.ringer.consider();
    expect(r.state.asked).toBe(2);
    r.clock.advance(RECHECK_MS.first * 2);
    expect(r.state.asked).toBe(3);
    expect(r.writes).toEqual([]);
  });
});

describe('SheetRingFold, an adoption’s read of its journal', () => {
  const row = (seq: number, direction: 'in' | 'out' | 'meta', frame: Record<string, unknown>) => ({ seq, at: '2026-11-28T00:00:00.000Z', direction, frame });
  it('names a ring written and neither started, dropped, withdrawn, abandoned nor named by a result', () => {
    const fold = new SheetRingFold();
    const rings = ['r-unstarted', 'r-started', 'r-cancel', 'r-abandon', 'r-ended', 'r-unwritten'];
    let seq = 0;
    for (const uuid of rings) {
      fold.push(row(++seq, 'meta', { event: 'sheet_ring', messageUuid: uuid }));
      if (uuid !== 'r-unwritten') fold.push(row(++seq, 'out', { type: 'user', uuid, message: { role: 'user', content: 'x' } }));
      fold.push(row(++seq, 'in', { type: 'command_lifecycle', command_uuid: uuid, state: 'queued' }));
    }
    fold.push(row(++seq, 'in', { type: 'command_lifecycle', command_uuid: 'r-started', state: 'started' }));
    fold.push(row(++seq, 'meta', { event: 'queue', action: 'cancel', messageUuid: 'r-cancel' }));
    fold.push(row(++seq, 'meta', { event: 'queue', action: 'abandon', messageUuid: 'r-abandon' }));
    fold.push(row(seq + 1, 'out', { type: 'user', uuid: 'person-1', message: { role: 'user', content: 'y' } }));
    expect(fold.unstarted(new Set(['r-ended']))).toEqual(['r-unstarted']);
  });

  it('M5 fix wave 1: names a ring the engine started that no terminal lifecycle or result has ended, as started', () => {
    const fold = new SheetRingFold();
    let seq = 0;
    for (const uuid of ['r-running', 'r-completed', 'r-cancelled', 'r-ended']) {
      fold.push(row(++seq, 'meta', { event: 'sheet_ring', messageUuid: uuid }));
      fold.push(row(++seq, 'out', { type: 'user', uuid, message: { role: 'user', content: 'x' } }));
      fold.push(row(++seq, 'in', { type: 'command_lifecycle', command_uuid: uuid, state: 'started' }));
    }
    fold.push(row(++seq, 'in', { type: 'command_lifecycle', command_uuid: 'r-completed', state: 'completed' }));
    fold.push(row(seq + 1, 'in', { type: 'command_lifecycle', command_uuid: 'r-cancelled', state: 'cancelled' }));
    expect(fold.started(new Set(['r-ended']))).toEqual(['r-running']);
    expect(fold.unstarted(new Set(['r-ended']))).toEqual([]);
  });
});
