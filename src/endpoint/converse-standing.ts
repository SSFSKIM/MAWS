// The converse standing (docs/doperpowers/plans/2026-12-06-hosted-store-h5-messages.md, MS11; the hosted store's design,
// section 5, rule 3): whether a member may reply to one session, for the store's press check. Beside sheet-standing.ts
// and channel-standing.ts, and like them it knows no kind: it speaks of a member and a session.
//
// The rule is the one the endpoint already holds a device's words to (`decideWords`, rl10/words.ts): the member's rank on
// the session the press names, by the endpoint's own record of that session (either lane) and the machine's owners by
// the head, is `converse` or above (grades.ts). A session MAWS runs is stood on like any other: a reply ends nothing.
//
// It is judged on the session the press names and on no other (the design's rule 3, binding). The endpoint drops a
// session's record when sminos withdraws it, so a reply to the session a thread held before a `/clear` meets no record
// and is lost, exactly as a session the member may not speak to is. One this machine gave to another keeps a record of
// its owners alone (`rl10.recordOrGiven`), and sminos carries a reply to it there.
//
// The preparation reads the machine's owners; the step it answers reads everything else as it is in that step, in this
// order, the first that answers: the owners' read no longer stands, `moved`; sminos's link not whole (the records are
// then what a link left behind), `unavailable`; no record of the session, `lost`; else `holds` at `converse` or above,
// and `lost` otherwise. A `lost` says whether the member still reaches the session: their rank is `list` or above, which
// is what reach's own rule asks of a single known sender who is no owner (`decideReach`, rl10/reach.ts, D2).
import { rankAtLeast, sessionRank } from './grades';
import type { SessionRecord } from './sources';

export type ConverseStandingContext = {
  /** The machine's owners as member ids under the head held now, and whether that head still stands. */
  machineOwners(): { owners: Promise<readonly string[]>; stands(): boolean };
  records: { recordOf(session: string): SessionRecord | null; linked(): boolean };
};
/** `reaches`: the member's rank on the session is `list` or above (MS11). */
export type ConverseVerdict = { is: 'holds' } | { is: 'lost'; reaches: boolean } | { is: 'moved' } | { is: 'unavailable' };
export type ConverseStanding = (session: string) => ConverseVerdict;

/** The machine's owners cannot be read now. A wait, not a refusal. */
export class ConverseUnavailable extends Error {
  constructor(why: string) {
    super(`the machine's owners cannot be read now (${why})`);
    this.name = 'ConverseUnavailable';
  }
}

const HOLDS: ConverseVerdict = { is: 'holds' };
const MOVED: ConverseVerdict = { is: 'moved' };
const UNAVAILABLE: ConverseVerdict = { is: 'unavailable' };

/** Reads the machine's owners. Throws ConverseUnavailable where they cannot be read. */
export async function prepareConverseStanding(member: string, ctx: ConverseStandingContext): Promise<ConverseStanding> {
  const read = ctx.machineOwners();
  let owners: readonly string[];
  try {
    owners = await read.owners;
  } catch {
    throw new ConverseUnavailable('the owners read failed');
  }
  return (session) => {
    if (!read.stands()) return MOVED;
    if (!ctx.records.linked()) return UNAVAILABLE;
    const record = ctx.records.recordOf(session);
    if (record === null) return { is: 'lost', reaches: false };
    const rank = sessionRank(record, member, owners);
    return rankAtLeast(rank, 'converse') ? HOLDS : { is: 'lost', reaches: rankAtLeast(rank, 'list') };
  };
}
