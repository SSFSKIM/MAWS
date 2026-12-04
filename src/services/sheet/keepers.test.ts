// The keeper lookup's cost (the question sheet's C7: the sheet the default way a session asks, so nearly every session
// has a record, and a busy machine holds hundreds of them a week): `SheetService.resolve` over a thousand records held,
// as its callers ask it. The endpoint's count places every sheet held at each inventory and again at every
// `session.changed` and `session.removed` (src/endpoint/sheet-count.ts, `#whole` and `#placeAgain`, through
// src/mawsd/sheet-seam.ts' `record`): one lookup per record, all on the spine's event loop in `mawsd`. A request (a
// read, a put, a body, a standing check) asks one to a few.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { afterEach, describe, expect, it } from 'vitest';
import { seedRecord, type StoredState } from '../../../test/support/sheet-records';
import { createSheetService, type SheetService } from './service';

const scratch: string[] = [];
const services: SheetService[] = [];
afterEach(() => {
  for (const service of services.splice(0)) service.stop();
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});

// A service over a scratch home that reads each record once, at its first scan: no poll or watch read runs between
// the measured passes
function start(home: string): SheetService {
  const service = createSheetService({
    home: Promise.resolve(home),
    shell: Promise.resolve({}),
    env: {},
    configHome: Promise.resolve(join(home, 'no-config')),
    sessionOf: () => null,
    onSessionsChanged: () => () => {},
    emit: () => {},
    timing: { pollMs: 600_000, debounceMs: 600_000 },
  });
  services.push(service);
  return service;
}

const AT = '2026-12-04T10:00:00.000Z';
const id = (block: number, n: number): string => `5eed${block.toString(16).padStart(4, '0')}-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const STORAGE = 1;
const KEEPER = 2;
const FORMER = 3;
const NOBODY = id(9, 0); // a session no record names
const median = (values: number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
const round = (ms: number): number => Math.round(ms * 1000) / 1000;

/**
 * A machine's thousand records as C7 leaves them: most never moved; one in ten kept by another session (generation 2,
 * one keeper before it), every fifth of those by a session that has a record of its own; some fell back; some written by
 * a newer sminos, which this build cannot read, most still naming their keeper (A-F1). Seeded before the service starts,
 * so its first scan reads them all.
 */
function seedMachine(home: string, count: number): void {
  for (let n = 0; n < count; n += 1) {
    const kind = n % 50;
    const moved = { keeper: n % 100 === 0 ? id(STORAGE, n + 1) : id(KEEPER, n), keeperGen: 2, formerKeepers: [id(FORMER, n)] };
    const edit = (state: StoredState): StoredState => {
      if (kind < 5) return { ...state, ...moved }; // one in ten moved
      if (kind === 5) return { ...state, ...moved, fallback: { successor: id(KEEPER, n), at: AT, why: 'asked' } };
      if (kind === 6) return { ...state, ...moved, closed: { ...state.closed, q9: { how: 'expired', at: AT, revision: 1, asker: 'main' } } }; // A-F1
      if (kind === 7) return { ...state, v: 2 }; // nothing in it names a keeper
      return state;
    };
    seedRecord(home, 'two-surfaces', 'before', id(STORAGE, n), edit);
  }
}

describe('the keeper lookup at a thousand records', () => {
  it('places every record held, as the endpoint’s count does, within a frame of the spine’s loop', { timeout: 120_000 }, async () => {
    const home = mkdtempSync(join(tmpdir(), 'maws-sheet-keepers-'));
    scratch.push(home);
    const count = 1000;
    seedMachine(home, count);
    const service = start(home);
    await service.ready;
    const held = [...service.held()!.records.keys()];
    expect(held).toHaveLength(count);
    // the answers the passes give, checked once: a record never moved keeps itself; one moved resolves under each address
    expect(service.resolve(id(STORAGE, 10))).toEqual({ storage: id(STORAGE, 10), keeper: id(STORAGE, 10), keeperGen: 0, role: 'keeper' });
    expect(service.resolve(id(KEEPER, 1))).toEqual({ storage: id(STORAGE, 1), keeper: id(KEEPER, 1), keeperGen: 2, role: 'keeper' });
    expect(service.resolve(id(FORMER, 1))).toEqual({ storage: id(STORAGE, 1), keeper: id(KEEPER, 1), keeperGen: 2, role: 'predecessor' });
    expect(service.resolve(id(KEEPER, 6))).toEqual({ storage: id(STORAGE, 6), keeper: id(KEEPER, 6), keeperGen: 2, role: 'keeper' }); // A-F1
    expect(service.resolve(NOBODY)).toBeNull();

    // A whole set: every record held placed once, as `#whole` and `#placeAgain` place them; the first pass warms up
    const passes: number[] = [];
    for (let pass = 0; pass < 11; pass += 1) {
      const began = performance.now();
      for (const storage of held) service.resolve(storage);
      if (pass > 0) passes.push(performance.now() - began);
    }
    // One lookup, at its dearest for the scan: a session no record names
    const lookups = 2000;
    const began = performance.now();
    for (let n = 0; n < lookups; n += 1) service.resolve(NOBODY);
    const one = (performance.now() - began) / lookups;

    const whole = median(passes);
    console.log(`keeper lookup at ${count} records: a whole set (${count} lookups) median ${round(whole)} ms, max ${round(Math.max(...passes))} ms; one lookup of a session no record names ${round(one * 1000)} µs`);
    // A frame (16 ms) is far past either answer; a shared runner's noise stays well inside it
    expect(whole).toBeLessThan(16);
  });
});
