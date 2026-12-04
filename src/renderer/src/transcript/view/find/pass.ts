// UX wave U3b, landing 2 (docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, decision 29 and
// Interfaces §K): find's one resumable pass. Its work is units that cannot be split (one turn's derivation, one part's
// drawing, one row's scan); between units it reads the clock, and past 8 ms in its task it yields to the event loop.
// After a yield it takes its units afresh, so the caller reads the store again and goes on with what its cache does not
// hold; no unit, and no row, is held across a yield.

/** The longest a task of the pass runs before it yields, past the unit it is in. */
export const SLICE_MS = 8;

export interface PassClock {
  now(): number;
  yield(): Promise<void>;
}

/** Does `units()` until `clock.now()` is 8 ms past the task's start, then awaits `clock.yield()` and takes `units()`
 *  again; 'done' when a task finds none left, 'stale' as soon as `stale()` says the generation moved. */
export async function runPass(units: () => Iterable<() => void>, clock: PassClock, stale: () => boolean): Promise<'done' | 'stale'> {
  for (;;) {
    if (stale()) return 'stale';
    const start = clock.now();
    let late = false;
    for (const unit of units()) {
      unit();
      if (stale()) return 'stale';
      if (clock.now() - start >= SLICE_MS) {
        late = true;
        break;
      }
    }
    if (!late) return 'done';
    await clock.yield();
  }
}
