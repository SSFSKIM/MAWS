// The press check (docs/doperpowers/plans/2026-12-03-hosted-store-h2-machine.md, M2; the hosted store's design, section
// 5): whether a press the hub handed may reach a kind's door, beside authorize.ts and the one place that judges it. A
// kind names what a press is aimed at (`PressTarget`); it never says whether the member may, so a kind added later
// cannot forget the check or write a looser one.
//
// The order, the first that fails answering: the link is named and the org's state was read afresh on it, and the head
// is not too old, else wait; `checkPress` (its refusal and code as they are; `too-new` is a wait, since a clock catches
// up); the kind, else `switched-off`; the kind's `admit` (its refusal, or a wait); the read-only setting; the standing,
// else `not-theirs` or a wait. The kind is asked before the standing because only the kind can say what the press is
// aimed at; all of it comes before the key, which is what H0's order is for.
//
// Standing on the machine is the head's: `SessionRanks.ownsMachine()`, so a grant is no ownership. Standing on a sheet is
// the sheet's own step (sheet-standing.ts) at the floor `'own'` for every signer, on the record's keeper as the machine
// holds it. No pair is passed as `answered`: a press's pair is a signer's claim, and the step would judge a claimed pair
// of a higher generation in place of the record's. A verdict that holds names the pair the door is given.
//
// A judgment is good for one synchronous step. A judgment that holds answers `step`, which the caller calls in the step
// it hands the press over (to `stage`, then to `door`, each after a judgment of its own), and which answers `holds` only
// where everything the judgment rested on is as it found it: the link's epoch, its freshness and its very `sites`; the
// ref; the very head and certificates `checkPress` and the ranks were read against, the head not too old; the press's
// `signed` within both of `checkPress`'s bounds by the clock as it reads then; the judgment no older than
// `STORE_TIMING.judgedMs` and the clock not behind it; the read-only setting off; the kind's admission (`stands()`); the
// standing. It answers `read-only` and `too-old` as refusals and everything else that moved as `moved`, on which the
// caller judges again from the top. Where a sheet's step says `moved` (ranks no longer current: a new head, a new policy,
// a changed ledger), the standing is prepared again through `judgedOnce` and every check above is made again on its
// continuation: re-reading the ranks is not re-proving the press.
//
// A refusal reached after an await is the answer only where the link, the ref, the head and the certificates are still
// those it began with; else it is a wait (`moved`), since a refusal ends the press and a state of before could refuse a
// device paired since. `detail` is `checkPress`'s code or a word of this module's (below); never a session, a member,
// or a kind's or a press's text.
import { checkPress, STORE_CLOCK_MS, STORE_PRESS_MAX_AGE_MS, type Certificates, type HandedPress, type Press, type PressRefusal, type SignedOrgState } from 'org-protocol';
import type { SessionRanks } from './authorize';
import { judgedOnce, keptPair, prepareSheetStanding, type SheetKept, type SheetStanding, type SheetStandingContext } from './sheet-standing';
import type { KindAdmit, StoreKind } from './store/kind';
import { STORE_TIMING } from './store/timing';
import { SheetUnavailable } from './targets';

export type PressCheckContext = {
  ref(): string | null;
  org(): { head: SignedOrgState; certificates: Certificates; tooOld: boolean } | null;
  /** Null: no link is named; `sites` the same array until a store-ask replaces it. */
  link(): { epoch: number; fresh: boolean; sites: readonly string[] } | null;
  readOnly(): boolean;
  /** Authorizer.ranks at the clock. */
  ranks(member: string): Promise<SessionRanks>;
  /** The sheet's standing check: dispatch, bindings, records, ranks. */
  sheet: SheetStandingContext;
  kind(name: string): StoreKind | null;
  now(): number;
  log(line: string): void;
};
export type PressHeld = { is: 'holds'; kept?: SheetKept; standing?: SheetStanding } | { is: 'moved' } | { is: 'refused'; refusal: PressRefusal; detail?: string } | { is: 'wait'; why: string };
export type PressJudged = { ok: true; press: Press; kind: StoreKind; step(): PressHeld | Promise<() => PressHeld> } | { ok: false; refusal: PressRefusal; detail?: string } | { ok: false; wait: string };

// This module's own words. A refusal's `detail`: `not-given` (a kind the machine was not given), `no-session` (a sheet
// target naming none), `machine` and `sheet` (the standing that was not held). A wait's reason: `no-link`, `not-fresh`,
// `no-state`, `state-too-old`, `too-new`, `moved`, `admit-failed`, `sheet-unavailable`, or the kind's own from `admit`.
// A kind's `detail` on a refusal is not passed on: it is no word of this list, and could name anything.

const wait = (why: string): PressJudged => ({ ok: false, wait: why });
const refusing = (refusal: PressRefusal, detail?: string): PressJudged => (detail === undefined ? { ok: false, refusal } : { ok: false, refusal, detail });
const refused = (refusal: PressRefusal, detail?: string): PressHeld => (detail === undefined ? { is: 'refused', refusal } : { is: 'refused', refusal, detail });
const MOVED: PressHeld = { is: 'moved' };
const SHEET_WAIT: PressHeld = { is: 'wait', why: 'sheet-unavailable' };

/** Records whose sheet could not be read, already logged, by the context that judged them: logged once a record. */
const unreadLogged = new WeakMap<PressCheckContext, Set<string>>();

/** What a judgment began with, which a refusal and a step hold it to. */
type Basis = { epoch: number; sites: readonly string[]; ref: string; head: SignedOrgState; certificates: Certificates; at: number };

/** Whether the link, the ref or the org's state is not what the judgment began with, or the head has grown too old. */
function basisMoved(basis: Basis, ctx: PressCheckContext): boolean {
  const link = ctx.link();
  const org = ctx.org();
  return link === null || !link.fresh || link.epoch !== basis.epoch || link.sites !== basis.sites || ctx.ref() !== basis.ref || org === null || org.head !== basis.head || org.certificates !== basis.certificates || org.tooOld;
}

/** RED STUB: checks nothing, and holds every press of a kind it was given. */
export async function judgePress(handed: HandedPress, ctx: PressCheckContext): Promise<PressJudged> {
  const press = handed.press as Press;
  const kind = ctx.kind(press.kind);
  if (kind === null) return wait('no-kind');
  return { ok: true, press, kind, step: () => ({ is: 'holds' }) };
}
