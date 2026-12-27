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
// of a higher generation in place of the record's. A verdict that holds names the pair the door is given. Standing on a
// thread (Fleet View's FV2, F9) is the channel's own step (channel-standing.ts): ownership of the session the machine's
// own listing holds for the thread, which must be the session the press names; prepared again once where it moved, as a
// sheet's is.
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
// continuation: re-reading the ranks is not re-proving the press. A thread's step does the same through
// the same `judgedOnce` (judged-once.ts), for the ranks and for the machine's sessions or sminos's link moved since the listing it read.
// Standing on a session for a reply (the hosted store's H5, MS11) is the converse standing (converse-standing.ts): the
// member's rank on the session the press names is `converse` or above, by the endpoint's own record of it and the
// machine's owners by the head; prepared again once, through the same `judgedOnce`, where the owners' read moved. With
// `machine`, the member owns the machine too, asked in the same step.
// `holds` is that step asked where a kind launches its door's command (MAWS #1074): with no await and nothing prepared
// again, so a standing that moved answers false, as everything else that moved does, and a sheet's on the pair the door
// was given.
//
// A second entry, `judgeHeld` (H5, MS13), judges sminos's `press?`: whether a reply the words door took may still be handed
// over, from the press its proof decodes to. It shares with `judgePress` the link and the state's gates, `checkPress`,
// the read-only setting, the converse standing through `judgedOnce` and what a step rests on, and leaves out what is the
// door's alone: the kind and its `admit`. Its order and its step are at the function.
//
// A refusal reached after an await is the answer only where the link, the ref, the head and the certificates are still
// those it began with; else it is a wait (`moved`), since a refusal ends the press and a state of before could refuse a
// device paired since. `detail` is `checkPress`'s code, a word of this module's (below), or a kind's own `detail` on an
// `admit` refusal where it is a plain word (`PLAIN_WORD`); never a session, a member, or text from a press.
//
// The press that goes on is the one whose signature was checked: the handed press is copied and deeply frozen before
// `checkPress` reads it, and that one value is what `admit` is given, what `PressJudged.press` is, and what the step
// reads. A kind that changed a press in place could otherwise have a press reach its door that no signature covers.
import { checkPress, STORE_CLOCK_MS, STORE_PRESS_MAX_AGE_MS, type Certificates, type HandedPress, type Press, type PressRefusal, type SignedOrgState } from 'org-protocol';
import type { SessionRanks } from './authorize';
import { ChannelUnavailable, prepareChannelStanding, type ChannelStanding, type ChannelStandingContext } from './channel-standing';
import { ConverseUnavailable, prepareConverseStanding, type ConverseStanding, type ConverseStandingContext, type ConverseVerdict } from './converse-standing';
import { judgedOnce } from './judged-once';
import { keptPair, prepareSheetStanding, sameKept, type SheetKept, type SheetStanding, type SheetStandingContext } from './sheet-standing';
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
  /** The channel's standing check (FV2): the machine's threads, the endpoint's records, ranks; none: a thread's press waits. */
  channel?: ChannelStandingContext | undefined;
  /** Where a session this machine gave to another lives now, by that machine's name, to a member who owned it here
   * (docs/doperpowers/plans/2026-12-27-session-transfer.md); null: any other session or member. */
  movedTo?: (session: string, member: string) => string | null;
  /** The converse standing's check (H5): the machine's owners and the endpoint's records; none: a reply's press waits. */
  converse?: ConverseStandingContext | undefined;
  kind(name: string): StoreKind | null;
  now(): number;
  log(line: string): void;
  /** How old a judgment may be at its step: the engine's resolved `judgedMs` (`STORE_TIMING`'s where not given). */
  judgedMs?: number;
};
export type PressHeld = { is: 'holds'; kept?: SheetKept; standing?: SheetStanding } | { is: 'moved' } | { is: 'refused'; refusal: PressRefusal; detail?: string } | { is: 'wait'; why: string };
/**
 * `holds`: the step asked again with no await and nothing prepared again (MAWS #1074), for a kind's launch look: true only
 * where it answers `holds` now, and, for a sheet, on the pair `kept` the door was given.
 */
export type PressJudged = { ok: true; press: Press; kind: StoreKind; step(): PressHeld | Promise<() => PressHeld>; holds(kept?: SheetKept): boolean } | { ok: false; refusal: PressRefusal; detail?: string } | { ok: false; wait: string };

// This module's own words. A refusal's `detail`: `not-given` (a kind the machine was not given), `no-session` (a sheet
// or a converse target naming none, or a channel target naming no thread or no session), `machine`, `sheet`, `channel`
// and `session` (the standing that was not held), and `@<machine>` (a sheet whose session this machine gave to that
// one, its sheet gone with it). A wait's reason: `no-link`, `not-fresh`, `no-state`, `state-too-old`,
// `too-new`, `moved`, `admit-failed`, `sheet-unavailable`, `channel-unavailable`, `session-unavailable`, `kind-wait`. A kind's own wait on
// `admit` is always `kind-wait`: the road logs a wait's reason and acts on `moved`, and a plain word can still carry a
// record's content or pose as the check's own. A kind's `detail` on an `admit` refusal is passed on only where it is a
// plain word, and dropped otherwise.

/** A kind's `detail` that may be passed on: lower-case letters, digits, `.` and `-`, at most 64 characters. */
const PLAIN_WORD = /^[a-z0-9.-]{1,64}$/;

const wait = (why: string): PressJudged => ({ ok: false, wait: why });
const refusing = (refusal: PressRefusal, detail?: string): PressJudged => (detail === undefined ? { ok: false, refusal } : { ok: false, refusal, detail });
const refused = (refusal: PressRefusal, detail?: string): PressHeld => (detail === undefined ? { is: 'refused', refusal } : { is: 'refused', refusal, detail });
const MOVED: PressHeld = { is: 'moved' };
const SHEET_WAIT: PressHeld = { is: 'wait', why: 'sheet-unavailable' };
const CHANNEL_WAIT: PressHeld = { is: 'wait', why: 'channel-unavailable' };
const SESSION_WAIT: PressHeld = { is: 'wait', why: 'session-unavailable' };

/** Records whose sheet could not be read, already logged, by the context that judged them: logged once a record. */
const unreadLogged = new WeakMap<PressCheckContext, Set<string>>();

/** A deep copy of `value` that nothing can change: what was checked is what goes on. */
function frozen<T>(value: T): T {
  const freeze = (v: unknown): void => {
    if (typeof v !== 'object' || v === null || Object.isFrozen(v)) return;
    Object.freeze(v);
    for (const inner of Object.values(v)) freeze(inner);
  };
  const copy = structuredClone(value);
  freeze(copy);
  return copy;
}

/** What a judgment began with, which a refusal and a step hold it to. */
type Basis = { epoch: number; sites: readonly string[]; ref: string; head: SignedOrgState; certificates: Certificates; at: number };

/** Whether the link, the ref or the org's state is not what the judgment began with, or the head has grown too old. */
function basisMoved(basis: Basis, ctx: PressCheckContext): boolean {
  const link = ctx.link();
  const org = ctx.org();
  return link === null || !link.fresh || link.epoch !== basis.epoch || link.sites !== basis.sites || ctx.ref() !== basis.ref || org === null || org.head !== basis.head || org.certificates !== basis.certificates || org.tooOld;
}

/** The link and the org's state a judgment opens on, both entries alike: its basis, or the wait's reason why there is none. */
function opened(ctx: PressCheckContext): Basis | 'no-link' | 'not-fresh' | 'no-state' | 'state-too-old' {
  const link = ctx.link();
  if (link === null) return 'no-link';
  if (!link.fresh) return 'not-fresh';
  const ref = ctx.ref();
  const org = ctx.org();
  if (ref === null || org === null) return 'no-state';
  if (org.tooOld) return 'state-too-old';
  return { epoch: link.epoch, sites: link.sites, ref, head: org.head, certificates: org.certificates, at: ctx.now() };
}

/**
 * `checkPress` on a deeply frozen copy of `value`, against the basis: the very value it proved, or its failure. A value
 * that is not JSON's is `malformed`: no press a signature can cover.
 */
async function proved(value: unknown, basis: Basis): Promise<{ ok: true; press: Press } | { ok: false; refusal: PressRefusal | 'too-new'; detail?: string }> {
  let copy: unknown;
  try {
    copy = frozen(value);
  } catch {
    return { ok: false, refusal: 'malformed' };
  }
  const checked = await checkPress(copy, { state: basis.head.state, machine: basis.ref, sites: basis.sites, now: basis.at });
  return checked.ok ? { ok: true, press: copy as Press } : checked; // checkPress held this very value to its shape and its signature
}

/**
 * A proved press's `signed` by the clock at `now`: `moved` where the clock is behind the judgment or the press is signed
 * past `STORE_CLOCK_MS` ahead, `too-old` past `STORE_PRESS_MAX_AGE_MS`, null within both bounds.
 */
function signedAt(basis: Basis, press: Press, now: number): 'moved' | 'too-old' | null {
  const signed = Date.parse(press.signed);
  if (now < basis.at || signed - now > STORE_CLOCK_MS) return 'moved';
  return now - signed > STORE_PRESS_MAX_AGE_MS ? 'too-old' : null;
}

/** Whether the judgment is older at `now` than a step may rest on. */
const judgedTooLong = (basis: Basis, ctx: PressCheckContext, now: number): boolean => now - basis.at > (ctx.judgedMs ?? STORE_TIMING.judgedMs);

/**
 * The converse standing (MS11) of `member` on `session`, prepared, as both entries ask it: `step` through `judgedOnce`
 * (prepared again once where it says `moved`), `now` with nothing prepared again (null where it says `moved`). Each asks
 * `before`, what the step rests on besides, first; `answer` gives what goes for a verdict that is not `moved`. Null where
 * the machine's owners cannot be read.
 */
async function converseOn<T>(
  member: string,
  session: string,
  converse: ConverseStandingContext,
  before: () => T | null,
  answer: (verdict: Exclude<ConverseVerdict, { is: 'moved' }>) => T,
  unavailable: T,
): Promise<{ step(): T | Promise<() => T>; now(): T | null } | null> {
  let latest: ConverseStanding;
  try {
    latest = await prepareConverseStanding(member, converse);
  } catch (error) {
    if (!(error instanceof ConverseUnavailable)) throw error;
    return null;
  }
  // a standing prepared again is the one the next step starts from
  const prepare = async (): Promise<ConverseStanding> => (latest = await prepareConverseStanding(member, converse));
  const judge = (standing: ConverseStanding): T | null => {
    const held = before();
    if (held !== null) return held;
    const verdict = standing(session);
    return verdict.is === 'moved' ? null : answer(verdict); // moved: prepared again, once, and every check made again on the continuation
  };
  return { step: () => judgedOnce(latest, prepare, judge, () => unavailable, ConverseUnavailable)(), now: () => judge(latest) };
}

/** Whether `press`, handed by the hub, may reach its kind's door, and the step that says whether it still may. */
export async function judgePress(handed: HandedPress, ctx: PressCheckContext): Promise<PressJudged> {
  const basis = opened(ctx);
  if (typeof basis === 'string') return wait(basis);
  /** A refusal reached after an await, as the answer only where what it rests on has not moved. */
  const settled = (refusal: PressRefusal, detail?: string): PressJudged => (basisMoved(basis, ctx) ? wait('moved') : refusing(refusal, detail));

  const checked = await proved(handed.press, basis);
  if (!checked.ok) return checked.refusal === 'too-new' ? wait('too-new') : settled(checked.refusal, checked.detail);
  const { press } = checked;
  const kind = ctx.kind(press.kind);
  if (kind === null) return settled('switched-off', 'not-given');
  let admitted: KindAdmit;
  try {
    admitted = await kind.admit(press);
  } catch {
    ctx.log(`endpoint: the store's ${kind.name} kind could not admit press ${press.key}; it waits`);
    return wait('admit-failed');
  }
  if (!admitted.ok) {
    if ('wait' in admitted) return wait('kind-wait');
    return settled(admitted.refusal, typeof admitted.detail === 'string' && PLAIN_WORD.test(admitted.detail) ? admitted.detail : undefined);
  }
  const admission = admitted; // `stands` is called on it, as the kind gave it
  const { target } = admission;
  if (target.of === 'sheet' && target.session === '') return settled('malformed', 'no-session');
  if (target.of === 'channel' && (target.thread === '' || target.session === '')) return settled('malformed', 'no-session');
  if (target.of === 'converse' && target.session === '') return settled('malformed', 'no-session');
  if (ctx.readOnly()) return settled('read-only');

  /** Everything but the standing, as the step reads it now: null where all of it is as the judgment found it. */
  const unmoved = (): PressHeld | null => {
    if (basisMoved(basis, ctx)) return MOVED;
    const now = ctx.now();
    const age = signedAt(basis, press, now);
    if (age === 'moved') return MOVED;
    if (age === 'too-old') return refused('too-old');
    if (ctx.readOnly()) return refused('read-only');
    if (judgedTooLong(basis, ctx, now)) return MOVED;
    return admission.stands() ? null : MOVED;
  };

  let step: () => PressHeld | Promise<() => PressHeld>;
  /** The step as it reads now, with nothing prepared again: null where the standing says `moved`. */
  let now: () => PressHeld | null;
  if (target.of === 'machine') {
    const ranks = await ctx.ranks(press.member);
    // ranks no longer current are a new head, a new policy or a changed ledger: judged again from the top
    const look = (): PressHeld => unmoved() ?? (!ranks.current() ? MOVED : ranks.ownsMachine() ? { is: 'holds' } : refused('not-theirs', 'machine'));
    step = look;
    now = look;
  } else if (target.of === 'channel') {
    const aim = target; // the thread and the session the press names, as the step reads them
    const channel = ctx.channel;
    if (channel === undefined) return wait('channel-unavailable');
    let latest: ChannelStanding;
    try {
      latest = await prepareChannelStanding(press.member, channel);
    } catch (error) {
      if (!(error instanceof ChannelUnavailable)) throw error;
      return wait('channel-unavailable');
    }
    // a standing prepared again is the one the next step starts from
    const prepare = async (): Promise<ChannelStanding> => (latest = await prepareChannelStanding(press.member, channel));
    const judge = (standing: ChannelStanding): PressHeld | null => {
      const held = unmoved();
      if (held !== null) return held;
      const verdict = standing(aim);
      if (verdict.is === 'moved') return null; // prepared again, once, and every check made again on the continuation
      if (verdict.is === 'lost') return refused('not-theirs', 'channel');
      if (verdict.is === 'unavailable') return CHANNEL_WAIT;
      return { is: 'holds' };
    };
    step = () => judgedOnce(latest, prepare, judge, () => CHANNEL_WAIT, ChannelUnavailable)();
    now = () => judge(latest);
  } else if (target.of === 'converse') {
    const converse = ctx.converse;
    if (converse === undefined) return wait('session-unavailable');
    const ranks = target.machine === true ? await ctx.ranks(press.member) : null;
    const before = (): PressHeld | null => unmoved() ?? (ranks === null ? null : !ranks.current() ? MOVED : ranks.ownsMachine() ? null : refused('not-theirs', 'machine'));
    // the session the press names, and no other (MS11); a `lost` refuses whatever it says of reach: that is `press?`'s
    const standing = await converseOn<PressHeld>(press.member, target.session, converse, before, (verdict) => (verdict.is === 'holds' ? { is: 'holds' } : verdict.is === 'lost' ? refused('not-theirs', 'session') : SESSION_WAIT), SESSION_WAIT);
    if (standing === null) return wait('session-unavailable');
    step = standing.step;
    now = standing.now;
  } else {
    const { session } = target;
    let latest: SheetStanding;
    try {
      latest = await prepareSheetStanding(press.member, ctx.sheet);
    } catch (error) {
      if (!(error instanceof SheetUnavailable)) throw error;
      return wait('sheet-unavailable');
    }
    // a standing prepared again is the one the next step starts from
    const prepare = async (): Promise<SheetStanding> => (latest = await prepareSheetStanding(press.member, ctx.sheet));
    const judge = (standing: SheetStanding): PressHeld | null => {
      const held = unmoved();
      if (held !== null) return held;
      const verdict = standing(session, 'own');
      if (verdict.is === 'moved') return null; // prepared again, once, and every check made again on the continuation
      if (verdict.is === 'lost') {
        // The sheet went with the session that kept it, so which one that was is the press's own word: it says nothing the
        // member may not know, since only one who owned that session here is answered.
        const kept = press.bound?.keeper;
        const to = ctx.movedTo?.(session, press.member) ?? (typeof kept === 'string' ? ctx.movedTo?.(kept, press.member) : null) ?? null;
        return refused('not-theirs', to === null ? 'sheet' : `@${to}`);
      }
      if (verdict.is === 'unavailable') {
        if (verdict.unread === true) unreadOnce(ctx, session, press);
        return SHEET_WAIT;
      }
      unreadLogged.get(ctx)?.delete(session);
      return { is: 'holds', kept: keptPair(verdict), standing };
    };
    step = () => judgedOnce(latest, prepare, judge, () => SHEET_WAIT, SheetUnavailable)();
    now = () => judge(latest);
  }
  const holds = (kept?: SheetKept): boolean => {
    const held = now();
    return held?.is === 'holds' && (kept === undefined || (held.kept !== undefined && sameKept(held.kept, kept)));
  };

  let held = step();
  if (held instanceof Promise) held = (await held)();
  if (held.is === 'holds') return { ok: true, press, kind, step, holds };
  if (held.is === 'refused') return refusing(held.refusal, held.detail);
  return wait(held.is === 'moved' ? 'moved' : held.why);
}

/** sminos's word on held words (MS13; the words set's `press?`). */
export type HeldWord = 'words' | 'peer' | 'refuse';
/**
 * What sminos asks about: the ask's own `session`, its reply's `key` and `text`, and `recorded`, the hub's time the reply
 * carries (outside the signature, so nothing here judges it); `press`, what the proof decodes to (null: nothing); and
 * `fits`, whether that is a reply press whose line's `key`, `session` and `text` are the ask's (`replyPressError`, which
 * this module may not import), read only once the press's org, machine and signature were judged. `machine`: a press of a
 * kind whose replies are the machine's owners' alone (`PressTarget`'s), which `words` then asks too, else `refuse`.
 */
export type HeldAsk = { session: string; key: string; text: string; recorded: string; press: unknown | null; fits: boolean; machine?: true };

/**
 * MS13: whether words sminos holds may be handed over now. Null: no answer. Else a step, called with no await where the
 * frame is written, which answers the word, or null where anything the judgment rested on has moved.
 *
 * In this order, the first that answers: the link named and fresh, the org's state read and not too old, and sminos's
 * link whole, else no answer; the endpoint holds a record of the ask's session, else no answer; the proof decodes to a
 * press at all, else `refuse`; `checkPress` on it, on the head as it is now (another org or machine, and a press signed
 * too far ahead, are no answer, since they say nothing of the signer here; any other failure is `refuse`); a reply press
 * whose line is the ask's, else `refuse`; the machine set read-only, `refuse`; the converse standing on the ask's session,
 * `words` where it holds, `peer` where it is lost and the member still reaches the session, `refuse` where they reach
 * nothing, and no answer where it is unavailable or moved twice. The kind's `admit` is not asked: the door's set is no
 * part of whether held words are still the owner's, and an unreadable door must not hide a read-only machine.
 *
 * Every word rests on the basis (the link's epoch, freshness and sites, the ref, the head and the certificates, the
 * judgment no older than `judgedMs` and the clock not behind it), sminos's link whole and the session's record held. A
 * word that passed `checkPress` rests on the press's `signed` within both of its bounds by the clock as the step reads
 * it, and a `refuse` for its age on its being too old still; a word from the read-only setting or the standing on that
 * setting as it was; a word from the standing on the standing asked again in the step, which answers the same word.
 * `words` is so the step `judgePress` answers for the door, less the kind's `stands()`.
 */
export async function judgeHeld(ask: HeldAsk, ctx: PressCheckContext): Promise<(() => HeldWord | null) | null> {
  const converse = ctx.converse;
  if (converse === undefined) return null;
  const { records } = converse;
  const basis = opened(ctx);
  if (typeof basis === 'string' || !records.linked()) return null;
  if (records.recordOf(ask.session) === null) return null; // its restatement may not have reached the endpoint yet
  /** What every word rests on, as the step reads it now. */
  const rests = (): boolean => {
    const now = ctx.now();
    return !basisMoved(basis, ctx) && now >= basis.at && !judgedTooLong(basis, ctx, now) && records.linked() && records.recordOf(ask.session) !== null;
  };
  const refusal = (more: () => boolean) => (): HeldWord | null => (rests() && more() ? 'refuse' : null);

  if (ask.press === null) return refusal(() => true);
  const checked = await proved(ask.press, basis);
  if (!checked.ok) {
    if (checked.refusal === 'not-here' || checked.refusal === 'too-new') return null;
    if (checked.refusal !== 'too-old') return refusal(() => true);
    const signed = Date.parse((ask.press as Press).signed); // checkPress held it to a press's shape before its age
    return refusal(() => ctx.now() - signed > STORE_PRESS_MAX_AGE_MS);
  }
  const { press } = checked;
  /** The press's `signed` still within both of its bounds. */
  const timely = (): boolean => signedAt(basis, press, ctx.now()) === null;
  if (!ask.fits) return refusal(timely);
  if (ctx.readOnly()) return refusal(() => timely() && ctx.readOnly());

  const ranks = ask.machine === true ? await ctx.ranks(press.member) : null;
  const standing = await converseOn<HeldWord | 'none'>(
    press.member,
    ask.session,
    converse,
    () => (!rests() || !timely() || ctx.readOnly() || ranks?.current() === false ? 'none' : ranks?.ownsMachine() === false ? 'refuse' : null),
    (verdict) => (verdict.is === 'holds' ? 'words' : verdict.is === 'lost' ? (verdict.reaches ? 'peer' : 'refuse') : 'none'),
    'none',
  );
  if (standing === null) return null;
  let word = standing.step();
  if (word instanceof Promise) word = (await word)();
  if (word === 'none') return null;
  const judged = word;
  return () => (standing.now() === judged ? judged : null);
}

/** A sheet record that could not be read keeps its press handed until the hub expires it: said once a record. */
function unreadOnce(ctx: PressCheckContext, session: string, press: Press): void {
  let logged = unreadLogged.get(ctx);
  if (logged === undefined) unreadLogged.set(ctx, (logged = new Set()));
  if (logged.has(session)) return;
  logged.add(session);
  ctx.log(`endpoint: the store's ${press.kind} press ${press.key} waits: its sheet's record could not be read`);
}
