// The standing check of a sheet's publication (the question sheet's C6.1, docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md
// §P4; the composite's §2): which record names a session id is part of a caller's standing, so a decision taken before a
// wait is never the proof after it. Every admission and every hand-over of anything of a sheet (a call's result, an
// act's `done`, a query's `queried`) evaluates, in the one synchronous step it is handed to the channel, the binding from
// the index (the endpoint's process holds it while the spine is loaded), the kind from the record source and the rank
// from the member's ranks, each as it is in that step. The preparation reads the ranks and asks `sheet.session` with no
// session (which loads a cold spine, and fails for an unavailable index, alike for every request: N4); the step it
// answers captures nothing else.
//
// How a path uses it, one rule: the step is called in the step of the hand-over; `holds` publishes (a path that admits
// one kind reads `lane`), `lost` tells the caller what it is told of a session it holds nothing on, `moved` prepares the
// check again and calls the step once more (`moved` again is `unavailable`), and `unavailable` (or a preparation's
// SheetUnavailable) is `unavailable`. A path naming several sessions calls the step for each in the one step it sends.
//
// The question sheet's C6.3 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md §Q3, V1 and V2): the phone's
// class stands on a sheet only by ownership, which is not a rank (a share at `manage` is not ownership). So the step also
// judges the floor `'own'` (`SessionRanks.owns`), every read and order as for a rank, and a lane B verdict says the app
// session it placed the engine session on. Which floor a channel takes on a sheet path, and the word a caller who lost
// it hears, are `classFloor`, `lostAs` and `refusedAs`: no path chooses them itself.
//
// The question sheet's C8 (docs/doperpowers/plans/2026-12-02-question-sheet-c8-moved-conversation.md, N21, N28, §T7): a
// sheet is judged on its record's keeper. The step reads, in the same step as the binding, the record the session named
// has a role on (`SheetBindingSource.record`), and places and ranks its keeper: a grant on the storage session or a
// former keeper alone admits nothing once another session keeps the record. A verdict that holds names the keeper and
// generation it judged. A path that holds an answer naming a pair of its own (a read the service made of the file, a
// put's `moved`) passes it as `answered`, and the step judges the newer of the two (by generation): an answer read under
// a later keeper than the inventory knows yet is judged on that keeper, and one read under an earlier keeper on the
// keeper now; two that name one generation and differ are `moved`, judged again once and then `unavailable`.
//
// M4's fix round: a pair is a record's provenance (`fellBack` too: a fallback moves no pair, but changes what each
// outcome says). A record that cannot be read and names no keeper: its session's verdict is `unavailable` (unread), so
// nothing of it is handed over on the storage session's standing. The C6 recomposition (A-F1): a record this build
// cannot read whose state still names its keeper is judged on that keeper (the inventory names it, `SheetRecordOf`), and
// what a path hands over of it is only that it cannot be read. The step judges standing only; a path that hands over
// an answer's content hands it only where the verdict's provenance is the answer's own (`sameKept`), and reads again or
// withholds it otherwise, an answer read before the record moved among them.
import type { DeviceClass } from 'org-protocol';
import type { SessionRank } from '@shared/ipc/grades';
import type { SessionRanks } from './authorize';
import type { EndpointServices } from './services';
import type { RecordSource } from './sources';
import { askSheetSession, sheetPlacement, SheetUnavailable, type SheetBindingSource, type SheetIndexed, type SheetRecordOf } from './targets';

/** What a sheet path is judged at: a session rank, or (C6.3's V1, the phone's class) ownership of the session. */
export type SheetFloor = SessionRank | 'own';
/** C8: a record's keeper and its generation, as a verdict judged them or an answer read them. */
export type SheetKept = { keeper: string; keeperGen: number; fellBack?: true };

/** M4's fix round: two provenances of one record are one: the keeper, the generation and whether it fell back. */
export const sameKept = (a: SheetKept, b: SheetKept): boolean => a.keeper === b.keeper && a.keeperGen === b.keeperGen && (a.fellBack === true) === (b.fellBack === true);
/** M4's fix round: a provenance as a verdict or an answer carries it, `fellBack` only where it is. */
export const keptPair = (kept: SheetKept): SheetKept => ({ keeper: kept.keeper, keeperGen: kept.keeperGen, ...(kept.fellBack === true ? { fellBack: true as const } : {}) });
/**
 * `unavailable` with `unread`: the bindings were ready and this session's own binding read (or its record's, C8) failed
 * (C6.3, V1); with `unreadable` too (A-T5), its record cannot be read and names no keeper. C8: a verdict that holds names
 * the keeper and generation it judged.
 */
export type SheetVerdict = (({ is: 'holds'; lane: 'A' } | { is: 'holds'; lane: 'B'; appSessionId: string }) & SheetKept) | { is: 'lost' } | { is: 'moved' } | { is: 'unavailable'; unread?: true; unreadable?: true };
/** C8: `answered`, the pair an answer the path holds names; the newer of it and the record's is judged. */
export type SheetStanding = (session: string, floor: SheetFloor, answered?: SheetKept) => SheetVerdict;

/** C8: the pair a remote answer names (both, or none: null), as the endpoint reads it from the machine. */
export function keptOfAnswer(value: unknown): SheetKept | null {
  if (typeof value !== 'object' || value === null) return null;
  const { keeper, keeperGen, fellBack } = value as { keeper?: unknown; keeperGen?: unknown; fellBack?: unknown };
  if (typeof keeper !== 'string' || keeper === '' || typeof keeperGen !== 'number' || !Number.isSafeInteger(keeperGen) || keeperGen < 0) return null;
  return { keeper, keeperGen, ...(fellBack === true ? { fellBack: true as const } : {}) };
}

/** C8: a remote answer less the pair it names, as the caller is handed it (the pair is the endpoint's, never the caller's). */
export function withoutKept(value: unknown): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return value;
  const { keeper: _keeper, keeperGen: _keeperGen, fellBack: _fellBack, ...rest } = value as Record<string, unknown>;
  void _keeper;
  void _keeperGen;
  void _fellBack;
  return rest;
}
export type SheetStandingContext = { ranks(member: string): Promise<SessionRanks>; dispatch: EndpointServices['dispatch']; bindings: SheetBindingSource; records: Pick<RecordSource, 'record'> };

/**
 * C6.3 (V2): the floor a channel of `clientClass` takes on a sheet path a native device takes at `grade`: ownership for
 * the phone's class, whatever the rank; the rank itself for a native device.
 */
export function classFloor(clientClass: DeviceClass, grade: SessionRank): SheetFloor {
  return clientClass === 'web-cards' ? 'own' : grade;
}

/** C6.3 (V1): what a caller of `clientClass` who does not stand at its floor on a sheet hears: `class` for the phone, else `grade`. */
export function lostAs(clientClass: DeviceClass): 'class' | 'grade' {
  return clientClass === 'web-cards' ? 'class' : 'grade';
}

/** C6.3 (V1): the verdict of a session whose own binding could not be read while the bindings were ready. */
export const UNREAD = { is: 'unavailable', unread: true } as const;
/** A-T5: the verdict of a session whose record cannot be read and names no keeper (UNREAD, as every caller hears it). */
export const UNREADABLE_RECORD = { is: 'unavailable', unread: true, unreadable: true } as const;

/** A-T5: what an `unavailable` verdict says happened, for a log line. */
export function unavailableWhy(verdict: { is: 'unavailable'; unread?: true; unreadable?: true }): string {
  if (verdict.unreadable === true) return 'its sheet’s record cannot be read and names no keeper';
  return verdict.unread === true ? 'its own binding could not be read' : 'the index’s bindings could not be read';
}

/**
 * C6.3 (V1, V12): what a caller of `clientClass` is told for a verdict that is neither `holds` nor `moved`. `lost` is
 * `lostAs`. `unavailable` is the bindings not readable, said as such to every caller; but where they were ready and this
 * session's own binding could not be read, the caller's ownership was not established, which the phone's class hears
 * as `class`. A native device hears `unavailable` for both, as C6.1 built it.
 */
export function refusedAs(clientClass: DeviceClass, verdict: { is: 'lost' } | { is: 'unavailable'; unread?: true; unreadable?: true }): 'class' | 'grade' | 'unavailable' {
  if (verdict.is === 'lost') return lostAs(clientClass);
  return verdict.unread === true && clientClass === 'web-cards' ? 'class' : 'unavailable';
}

/** The step asked with no session: what it answers before any session is looked at (`moved`, `unavailable`), else `lost`; no binding is read. */
export const NO_SESSION = '';

/** Reads the member's ranks, then asks `sheet.session` with no session, which loads a cold spine and fails for an unavailable index. Throws SheetUnavailable. */
export async function prepareSheetStanding(member: string, ctx: SheetStandingContext): Promise<SheetStanding> {
  const ranks = await ctx.ranks(member);
  await askSheetSession(undefined, ctx.dispatch);
  return standingOver(ranks, ctx);
}

/** The step over ranks already read, capturing nothing else: each call reads the bindings, the kind and the rank as they are then. */
export function standingOver(ranks: SessionRanks, ctx: Pick<SheetStandingContext, 'bindings' | 'records'>): SheetStanding {
  return (session, floor, answered) => {
    if (!ranks.current()) return { is: 'moved' };
    // asked before any session is looked at, so alike for every session and for none
    if (!ctx.bindings.ready()) return { is: 'unavailable' };
    if (session === NO_SESSION) return { is: 'lost' };
    // C8: the record the session has a role on, and the keeper judged (the newer of it and an answer's); the binding is the
    // index's synchronous read, and each can fail after the bindings said they were ready: nothing can be told then
    let kept: SheetKept;
    let indexed: SheetIndexed;
    try {
      const record: SheetRecordOf | null = ctx.bindings.record?.(session) ?? null;
      if (record?.unreadable === true) return UNREADABLE_RECORD; // M4's fix round: nothing names its keeper
      const held: SheetKept = record === null ? { keeper: session, keeperGen: 0 } : keptPair(record);
      if (answered === undefined || answered.keeperGen < held.keeperGen) kept = held;
      else if (answered.keeperGen > held.keeperGen) kept = answered;
      else if (answered.keeper === held.keeper) kept = held;
      else return { is: 'moved' };
      indexed = ctx.bindings.of(kept.keeper);
    } catch {
      return { is: 'unavailable', unread: true };
    }
    const placement = sheetPlacement(kept.keeper, indexed, ctx.records);
    if (placement === null || !(floor === 'own' ? ranks.owns?.(placement) === true : ranks.holds(placement, floor))) return { is: 'lost' };
    const { target } = placement;
    return target.lane === 'A' ? { is: 'holds', lane: 'A', ...keptPair(kept) } : { is: 'holds', lane: 'B', appSessionId: target.appSessionId, ...keptPair(kept) };
  };
}

/**
 * §P4's rule 2 for a hand-over made in a later step than the preparation's: `judge` is called in the step of the
 * hand-over with the prepared step, and answers what goes, or null for `moved`; on null the check is prepared again and
 * `judge` called once more, and a second null (or a preparation's SheetUnavailable) is `unavailable()`. What it answers
 * is either what goes now, or a promise of the next step, so the hand-over itself stays in the step `judge` ran in.
 */
export function judgedOnce<T>(standing: SheetStanding, prepare: () => Promise<SheetStanding>, judge: (standing: SheetStanding) => T | null, unavailable: () => T): () => T | Promise<() => T> {
  return () => {
    const first = judge(standing);
    if (first !== null) return first;
    return prepare().then(
      (again) => () => judge(again) ?? unavailable(),
      (error: unknown) => {
        if (!(error instanceof SheetUnavailable)) throw error;
        return () => unavailable();
      },
    );
  };
}
