// The keeper lookup (./keepers.ts): the record a session has a role on, found through the reverse map the records held
// keep. Its answers are pinned to the scan of every record it replaced, over random sequences of records added, changed
// and removed.
import { describe, expect, it } from 'vitest';
import { isSheetSession, keeperOf, type SheetModel } from '@shared/sheet/model';
import { HeldRecords, type Held, type SheetResolved } from './keepers';
import type { RecordKept } from './reader';

const AT = '2026-12-04T10:00:00.000Z';
const id = (block: number, n: number): string => `5eed${block.toString(16).padStart(4, '0')}-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const NOBODY = id(9, 0); // a session no record names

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
});
