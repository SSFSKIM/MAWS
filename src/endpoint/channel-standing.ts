// The channel's standing (docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md, F9; Interfaces, "The
// threads' source and the channel's standing"): whether a member may press an act on one of this machine's threads, for
// the store's press check. Beside sheet-standing.ts and not inside src/endpoint/fleet/, since the engine's side may not
// import from the reader's: this file knows no kind. It speaks of a thread, a session and a member.
//
// The member must own the session this machine's own listing holds for the thread, by the endpoint's own record of that
// session, and that session must be the one the press says the owner was shown; a session MAWS runs (lane B) is never
// stood on, since ending one MAWS will restart cannot be undone. The preparation reads the ranks, makes the listing one
// begun after the endpoint's sessions and sminos's link last moved (`ask`), and takes its mark; the step it answers
// reads everything else as it is in that step, in the table's order, and answers `moved` where the mark moved since
// (a session came, went or changed owners, lane or channels; the link ended and came back; another listing).
import type { SessionRanks } from './authorize';

/** What the standing reads of the machine's threads; the reader of src/endpoint/fleet/ fills it. */
export interface ThreadSource {
  /** Makes `of` answer from a listing begun after the endpoint's sessions and sminos's link last moved (the pace's
   *  rule for rows). Rejects ChannelUnavailable while sminos is not linked, and when the listing cannot be read. */
  ask(): Promise<void>;
  /** Null while the reader is not linked (the pace's word: a link ended, or a restatement not yet done), read in the
   *  step that asks: the endpoint's records are then what the link left behind, and prove nothing. Null too while the
   *  listing in hand is older than the last change (one landed after `ask` settled), where `of` answers null as well.
   *  Else a mark of `N` and of which listing `of` answers from: it moves whenever either does. */
  mark(): string | null;
  /** The session this machine's listing holds for the thread: the one local row, not ended, whose `thread` it is. Null: none, or more than one. */
  of(thread: string): { session: string } | null;
}

/** The machine's threads cannot be read now: sminos is not linked, or its listing cannot be read. A wait, not a refusal. */
export class ChannelUnavailable extends Error {
  constructor(why: string) {
    super(`the machine's threads cannot be read now (${why})`);
    this.name = 'ChannelUnavailable';
  }
}

export type ChannelStandingContext = {
  ranks(member: string): Promise<SessionRanks>;
  threads: ThreadSource;
  /** The lane the endpoint's own record gives the session (`rl10.members`); null: it holds none. */
  lane(session: string): 'A' | 'B' | null;
};
export type ChannelVerdict = { is: 'holds' } | { is: 'lost' } | { is: 'moved' } | { is: 'unavailable' };
export type ChannelStanding = (target: { thread: string; session: string; machine?: true }) => ChannelVerdict;

const MOVED: ChannelVerdict = { is: 'moved' };
const LOST: ChannelVerdict = { is: 'lost' };
const UNAVAILABLE: ChannelVerdict = { is: 'unavailable' };
const HOLDS: ChannelVerdict = { is: 'holds' };

/** Reads the member's ranks, then asks for a listing of the present moment, then takes its mark. Throws ChannelUnavailable. */
export async function prepareChannelStanding(member: string, ctx: ChannelStandingContext): Promise<ChannelStanding> {
  const ranks = await ctx.ranks(member);
  await ctx.threads.ask();
  const taken = ctx.threads.mark();
  return (target) => {
    if (!ranks.current()) return MOVED;
    const mark = ctx.threads.mark();
    if (mark === null) return UNAVAILABLE; // sminos is not linked in this step: the records prove nothing
    if (mark !== taken) return MOVED;
    const held = ctx.threads.of(target.thread);
    if (held === null || held.session !== target.session) return LOST;
    const lane = ctx.lane(target.session);
    if (lane === 'B') return LOST;
    if (lane === null) return UNAVAILABLE; // the listing is ahead of the endpoint's records
    if (ranks.owns?.({ target: { lane: 'A', session: target.session } }) !== true) return LOST;
    if (target.machine === true && !ranks.ownsMachine()) return LOST;
    return HOLDS;
  };
}

/**
 * The once-more rule of sheet-standing.ts' `judgedOnce`, for this standing: `judge` is called in the step of the
 * hand-over with the prepared step, and answers what goes, or null for `moved`; on null the standing is prepared again
 * and `judge` called once more, and a second null (or a preparation's ChannelUnavailable) is `unavailable()`. What it
 * answers is either what goes now, or a promise of the next step, so the hand-over itself stays in the step `judge` ran in.
 */
export function channelJudgedOnce<T>(standing: ChannelStanding, prepare: () => Promise<ChannelStanding>, judge: (standing: ChannelStanding) => T | null, unavailable: () => T): () => T | Promise<() => T> {
  return () => {
    const first = judge(standing);
    if (first !== null) return first;
    return prepare().then(
      (again) => () => judge(again) ?? unavailable(),
      (error: unknown) => {
        if (!(error instanceof ChannelUnavailable)) throw error;
        return () => unavailable();
      },
    );
  };
}
