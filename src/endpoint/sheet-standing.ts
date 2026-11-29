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
import type { SessionRank } from '@shared/ipc/grades';
import type { SessionRanks } from './authorize';
import type { EndpointServices } from './services';
import type { RecordSource } from './sources';
import { askSheetSession, sheetPlacement, SheetUnavailable, type SheetBindingSource, type SheetIndexed } from './targets';

export type SheetVerdict = { is: 'holds'; lane: 'A' | 'B' } | { is: 'lost' } | { is: 'moved' } | { is: 'unavailable' };
export type SheetStanding = (session: string, grade: SessionRank) => SheetVerdict;
export type SheetStandingContext = { ranks(member: string): Promise<SessionRanks>; dispatch: EndpointServices['dispatch']; bindings: SheetBindingSource; records: Pick<RecordSource, 'record'> };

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
  return (session, grade) => {
    if (!ranks.current()) return { is: 'moved' };
    // asked before any session is looked at, so alike for every session and for none
    if (!ctx.bindings.ready()) return { is: 'unavailable' };
    if (session === NO_SESSION) return { is: 'lost' };
    // the binding is the index's synchronous read, which can fail after it said it was ready: nothing can be told then
    let indexed: SheetIndexed;
    try {
      indexed = ctx.bindings.of(session);
    } catch {
      return { is: 'unavailable' };
    }
    const placement = sheetPlacement(session, indexed, ctx.records);
    return placement !== null && ranks.holds(placement, grade) ? { is: 'holds', lane: placement.target.lane } : { is: 'lost' };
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
