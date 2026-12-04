// The keeper lookup (./keepers.ts): the record a session has a role on, found through the reverse map the records held
// keep. Its answers are pinned to the scan of every record it replaced, over random sequences of records added, changed
// and removed, and through the service as the disk moves; and its cost measured where the question sheet's C7 puts it:
// the sheet the default way a session asks, so nearly every session has a record and a busy machine holds hundreds a
// week. The endpoint's count places every sheet held at each inventory and again at every `session.changed` and
// `session.removed` (src/endpoint/sheet-count.ts, `#whole` and `#placeAgain`, through src/mawsd/sheet-seam.ts'
// `record`): one lookup per record, all on the spine's event loop in `mawsd`. A request (a read, a put, a body, a
// standing check) asks one to a few.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isSheetSession, keeperOf, type SheetModel } from '@shared/sheet/model';
import { rewriteState, seedRecord, type StoredState } from '../../../test/support/sheet-records';
import { HeldRecords, type Held, type SheetResolved } from './keepers';
import type { RecordKept } from './reader';
import { createSheetService, type SheetService, type SheetServiceDeps } from './service';

const scratch: string[] = [];
const services: SheetService[] = [];
afterEach(() => {
  for (const service of services.splice(0)) service.stop();
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});

// A service over a scratch home; by default it reads each record once, at its first scan, so no poll or watch read runs
// between measured passes
function start(timing: SheetServiceDeps['timing'] = { pollMs: 600_000, debounceMs: 600_000 }): { home: string; service: SheetService } {
  const home = mkdtempSync(join(tmpdir(), 'maws-sheet-keepers-'));
  scratch.push(home);
  const service = createSheetService({
    home: Promise.resolve(home),
    shell: Promise.resolve({}),
    env: {},
    configHome: Promise.resolve(join(home, 'no-config')),
    sessionOf: () => null,
    onSessionsChanged: () => () => {},
    emit: () => {},
    timing,
  });
  services.push(service);
  return { home, service };
}

const AT = '2026-12-04T10:00:00.000Z';
const id = (block: number, n: number): string => `5eed${block.toString(16).padStart(4, '0')}-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const STORAGE = 1;
const KEEPER = 2;
const FORMER = 3;
const NOBODY = id(9, 0); // a session no record names
// a closing of a kind this build does not read: the record as a newer sminos writes it, its state still read for its keeper (A-F1)
const newer = (state: StoredState): StoredState => ({ ...state, closed: { ...state.closed, q9: { how: 'expired', at: AT, revision: 1, asker: 'main' } } });

/**
 * The lookup the reverse map replaced (service.ts before the question sheet's C7), as it was: every record held scanned,
 * a record naming the session its keeper returned at once, else the first naming it a former keeper, else its own.
 */
function scanned(records: ReadonlyMap<string, Held>, session: string): SheetResolved | null {
  const roleOf = (model: SheetModel): SheetResolved | null => {
    const named = session === model.session || session === model.keeper || (model.formerKeepers ?? []).includes(session);
    if (!named) return null;
    const keeper = keeperOf(model);
    return { storage: model.session, keeper, keeperGen: model.keeperGen ?? 0, role: model.fallback === undefined && session === keeper ? 'keeper' : 'predecessor', ...(model.fallback === undefined ? {} : { fellBack: true as const }) };
  };
  const unreadableRole = (storage: string, kept: RecordKept): SheetResolved => ({
    storage,
    keeper: kept.keeper,
    keeperGen: kept.keeperGen,
    role: kept.fellBack !== true && session === kept.keeper ? 'keeper' : 'predecessor',
    ...(kept.fellBack === true ? { fellBack: true as const } : {}),
  });
  if (!isSheetSession(session)) return null;
  let former: SheetResolved | null = null;
  for (const [storage, entry] of records) {
    if (storage === session) continue;
    if (entry.model === null) {
      if (entry.kept === undefined) continue;
      if (entry.kept.keeper === session) return unreadableRole(storage, entry.kept);
      if (entry.kept.formerKeepers?.includes(session) === true) former ??= unreadableRole(storage, entry.kept);
      continue;
    }
    const found = roleOf(entry.model);
    if (found === null) continue;
    if (entry.model.keeper === session) return found;
    former ??= found;
  }
  if (former !== null) return former;
  const own = records.get(session);
  if (own === undefined) return null;
  if (own.model !== null) return roleOf(own.model);
  return own.kept === undefined ? { storage: session, keeper: session, keeperGen: 0, role: 'keeper', unreadable: true } : unreadableRole(session, own.kept);
}

// mulberry32: a fixed sequence per seed, so a failure names the seed that makes it again
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('the keeper lookup’s answers', () => {
  // Six sessions, each one a record's storage session, keeper or former keeper, so a session two records name, a
  // keeper with a record of its own and a record naming its own session come often
  const SESSIONS = Array.from({ length: 6 }, (_, n) => id(4, n));
  const ASKED = [...SESSIONS, NOBODY, 'not-a-session'];

  // A record as the disk may hold it: readable, with any of the keeping fields its schema admits; or one this build
  // cannot read, its state naming a keeper (A-F1) or nothing
  function heldOf(storage: string, next: () => number): Held {
    const pick = (): string => SESSIONS[Math.floor(next() * SESSIONS.length)]!;
    const formers = (): string[] => Array.from({ length: 1 + Math.floor(next() * 3) }, pick);
    const roll = next();
    if (roll < 0.6) {
      const keeper = next() < 0.3 ? undefined : pick();
      const model = { v: 1, session: storage, seq: 0, open: [], hidden: [], sent: [], pending: [], closed: {} } as SheetModel;
      if (keeper !== undefined) {
        model.keeper = keeper;
        model.keeperGen = 1 + Math.floor(next() * 3);
      }
      if (next() < 0.5) model.formerKeepers = formers();
      if (next() < 0.2) model.fallback = { successor: pick(), at: AT, why: 'asked' };
      return { model };
    }
    if (roll < 0.85) {
      const kept: RecordKept = { keeper: pick(), keeperGen: Math.floor(next() * 3) };
      if (next() < 0.5) kept.formerKeepers = formers();
      if (next() < 0.2) kept.fellBack = true;
      return { model: null, kept };
    }
    return { model: null };
  }

  it('gives what the scan of every record gives, as records are added, change keeper and go', () => {
    // what the comparisons met, so the property is not met by sequences that never reach a case
    const met = { keeper: 0, former: 0, own: 0, unreadableKept: 0, unreadableOwn: 0, fellBack: 0, none: 0, twoNaming: 0, twoKeeping: 0, changed: 0, removed: 0 };
    for (let seed = 1; seed <= 60; seed += 1) {
      const next = random(seed);
      const held = new HeldRecords<Held>();
      const reference = new Map<string, Held>(); // a plain Map given the same steps: the scan's records, in their order
      for (let step = 0; step < 200; step += 1) {
        const storage = SESSIONS[Math.floor(next() * SESSIONS.length)]!;
        if (next() < 0.25) {
          if (reference.has(storage)) met.removed += 1;
          expect(held.delete(storage)).toBe(reference.delete(storage));
        } else {
          const entry = heldOf(storage, next);
          if (reference.has(storage)) met.changed += 1;
          held.set(storage, entry);
          reference.set(storage, entry);
        }
        for (const session of ASKED) {
          const want = scanned(reference, session);
          expect(held.resolve(session), `seed ${seed}, step ${step}, ${session}`).toEqual(want);
          const naming = [...reference].filter(([at, entry]) => at !== session && [(entry.model ?? entry.kept)?.keeper, ...((entry.model ?? entry.kept)?.formerKeepers ?? [])].includes(session));
          if (naming.length > 1) met.twoNaming += 1;
          if (naming.filter(([, entry]) => (entry.model ?? entry.kept)?.keeper === session).length > 1) met.twoKeeping += 1; // the order decides
          if (want === null) met.none += 1;
          else if (want.unreadable === true) met.unreadableOwn += 1;
          else if (want.storage === session) met.own += 1;
          else if (want.keeper === session) met.keeper += 1;
          else met.former += 1;
          if (want !== null && want.storage !== session && reference.get(want.storage)?.model === null) met.unreadableKept += 1;
          if (want?.fellBack === true) met.fellBack += 1;
        }
      }
      expect(held.size).toBe(reference.size);
      expect([...held.keys()]).toEqual([...reference.keys()]); // the Map's own order, as the scan read it
    }
    for (const [kind, count] of Object.entries(met)) expect(count, kind).toBeGreaterThan(50);
  });

  it('stays right through the service as the disk adds a record, moves its keeper twice, rewrites it unreadable and removes it', async () => {
    const { home, service } = start({ pollMs: 40, debounceMs: 10 });
    await service.ready;
    const [X, Y, Z] = [id(STORAGE, 0), id(KEEPER, 0), id(FORMER, 0)];
    seedRecord(home, 'two-surfaces', 'before', X);
    await vi.waitFor(() => expect(service.summary(X)).not.toBeNull());
    expect(service.resolve(X)).toEqual({ storage: X, keeper: X, keeperGen: 0, role: 'keeper' });
    expect(service.resolve(Y)).toBeNull();

    rewriteState(home, X, (state) => ({ ...state, keeper: Y, keeperGen: 1 }));
    await vi.waitFor(() => expect(service.summary(X)).toMatchObject({ keeper: Y }));
    expect(service.resolve(Y)).toEqual({ storage: X, keeper: Y, keeperGen: 1, role: 'keeper' });
    expect(service.resolve(X)).toEqual({ storage: X, keeper: Y, keeperGen: 1, role: 'predecessor' });

    rewriteState(home, X, (state) => ({ ...state, keeper: Z, keeperGen: 2, formerKeepers: [Y] }));
    await vi.waitFor(() => expect(service.summary(X)).toMatchObject({ keeper: Z }));
    expect(service.resolve(Z)).toEqual({ storage: X, keeper: Z, keeperGen: 2, role: 'keeper' });
    expect(service.resolve(Y)).toEqual({ storage: X, keeper: Z, keeperGen: 2, role: 'predecessor' });

    rewriteState(home, X, newer);
    await vi.waitFor(() => expect(service.summary(X)).toMatchObject({ unreadable: true, keeper: Z }));
    expect(service.resolve(Z)).toEqual({ storage: X, keeper: Z, keeperGen: 2, role: 'keeper' });
    expect(service.resolve(Y)).toEqual({ storage: X, keeper: Z, keeperGen: 2, role: 'predecessor' });

    rmSync(join(home, 'sheet', X), { recursive: true });
    await vi.waitFor(() => expect(service.summary(X)).toBeNull());
    for (const session of [X, Y, Z]) expect(service.resolve(session), session).toBeNull();
  });
});

const median = (values: number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
const round = (ms: number): number => Math.round(ms * 1000) / 1000;

/**
 * A machine's thousand records as C7 leaves them: most never moved; one in ten kept by another session (generation 2,
 * one keeper before it), every tenth of those by a session that has a record of its own; some fell back; some written by
 * a newer sminos, which this build cannot read, half of them still naming their keeper (A-F1). Seeded before the service starts,
 * so its first scan reads them all.
 */
function seedMachine(home: string, count: number): void {
  for (let n = 0; n < count; n += 1) {
    const kind = n % 50;
    const moved = { keeper: n % 100 === 0 ? id(STORAGE, n + 1) : id(KEEPER, n), keeperGen: 2, formerKeepers: [id(FORMER, n)] };
    const edit = (state: StoredState): StoredState => {
      if (kind < 5) return { ...state, ...moved };
      if (kind === 5) return { ...state, ...moved, fallback: { successor: id(KEEPER, n), at: AT, why: 'asked' } };
      if (kind === 6) return newer({ ...state, ...moved });
      if (kind === 7) return { ...state, v: 2 }; // nothing in it names a keeper
      return state;
    };
    seedRecord(home, 'two-surfaces', 'before', id(STORAGE, n), edit);
  }
}

describe('the keeper lookup at a thousand records', () => {
  it('places every record held, as the endpoint’s count does, well within a frame of the spine’s loop', { timeout: 120_000 }, async () => {
    const { home, service } = start();
    const count = 1000;
    seedMachine(home, count);
    await service.ready;
    const held = [...service.held()!.records.keys()];
    expect(held).toHaveLength(count);
    // the answers the passes give, checked once: a record never moved keeps itself; one moved resolves under each address
    expect(service.resolve(id(STORAGE, 10))).toEqual({ storage: id(STORAGE, 10), keeper: id(STORAGE, 10), keeperGen: 0, role: 'keeper' });
    expect(service.resolve(id(KEEPER, 1))).toEqual({ storage: id(STORAGE, 1), keeper: id(KEEPER, 1), keeperGen: 2, role: 'keeper' });
    expect(service.resolve(id(FORMER, 1))).toEqual({ storage: id(STORAGE, 1), keeper: id(KEEPER, 1), keeperGen: 2, role: 'predecessor' });
    expect(service.resolve(id(KEEPER, 6))).toEqual({ storage: id(STORAGE, 6), keeper: id(KEEPER, 6), keeperGen: 2, role: 'keeper' }); // A-F1
    expect(service.resolve(id(STORAGE, 1))).toEqual({ storage: id(STORAGE, 0), keeper: id(STORAGE, 1), keeperGen: 2, role: 'keeper' }); // a keeper with a record of its own
    expect(service.resolve(NOBODY)).toBeNull();

    // A whole set: every record held placed once, as `#whole` and `#placeAgain` place them; the first pass warms up
    const passes: number[] = [];
    for (let pass = 0; pass < 11; pass += 1) {
      const began = performance.now();
      for (const storage of held) service.resolve(storage);
      if (pass > 0) passes.push(performance.now() - began);
    }
    // One lookup, of a session no record names (the scan's dearest: it read every record)
    const lookups = 2000;
    const began = performance.now();
    for (let n = 0; n < lookups; n += 1) service.resolve(NOBODY);
    const one = (performance.now() - began) / lookups;

    const whole = median(passes);
    console.log(`keeper lookup at ${count} records: a whole set (${count} lookups) median ${round(whole)} ms, max ${round(Math.max(...passes))} ms; one lookup of a session no record names ${round(one * 1000)} µs`);
    // The scan this replaced took 20 ms a whole set on an M2 Pro; the map, well under one. A frame (16 ms) leaves a
    // shared runner's noise far inside it and still fails a lookup that reads every record again
    expect(whole).toBeLessThan(16);
  });
});
