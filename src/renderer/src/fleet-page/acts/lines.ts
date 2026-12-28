// Which channels a move joins and leaves (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "Acts", the table):
// the difference between those the session is in at the press and those it is to be in, so what it was in already is
// neither joined nor, by Undo, left, and a channel the table does not name is never left.

type Ids = readonly string[];
export interface Changes { join: string[]; leave: string[] }

/** `now`: the session's; `from`: those of the lead whose team it leaves, null where it was in none; `to`: those of the lead it goes to, null for on its own. */
export function changesOf(now: Ids, from: Ids | null, to: Ids | null): Changes {
  const [has, goes] = [new Set(now), new Set(to ?? [])];
  return {
    join: [...goes].filter((channel) => !has.has(channel)),
    leave: [...new Set(from ?? [])].filter((channel) => has.has(channel) && !goes.has(channel)),
  };
}
