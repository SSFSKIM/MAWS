// Which sessions each block has, and how they stand in it (docs/doperpowers/specs/2026-12-27-fleet-page-design.md,
// "Fleet" and "Teams in the sidebar"). Pure, over the one map of places, so every count is the lists' own.
import type { AppSessionId } from '@shared/graph/ids';
import type { FleetSession } from '@shared/teams/model';
import { arrangedAlike, type Placement } from '../../triage/groups';
import type { GroupKey, Listing } from '../../triage/places';

export type Rows = ReadonlyMap<AppSessionId, Listing>;
export type Blocks = ReadonlyMap<GroupKey, Rows>;

/**
 * Whether the page lists the session: as the sidebar's Attention view does, so that nothing that waits is missing here,
 * a folder's, a machine's or a removed project's either; and another person's where its project shows people's. A
 * program's own session is in its project's block alone, when that is all the page shows.
 */
export const isListed = (listing: Listing, people: ReadonlySet<string>, alone: GroupKey | null): boolean =>
  listing.inAttention || (listing.inProject && (listing.mine ? listing.group === alone : people.has(listing.group)));

/** Whether the session keeps its block on the page: it needs the person, or it runs. */
export const isAtWork = ({ placed, running }: Listing): boolean => placed.place === 'attention' || (running && placed.place === 'working');

/** Every block's sessions, each block the same map until one of its own would move in it or be counted otherwise. */
export function blockRows(): (of: Rows, people: ReadonlySet<string>, alone: GroupKey | null) => Blocks {
  let last: { from: readonly unknown[]; blocks: Blocks } | null = null;
  return (of, people, alone) => {
    const from = [of, people, alone];
    if (last !== null && from.every((value, i) => value === last!.from[i])) return last.blocks;
    const found = new Map<GroupKey, Map<AppSessionId, Listing>>();
    for (const [id, listing] of of) {
      if (!isListed(listing, people, alone)) continue;
      const was = last?.blocks.get(listing.group)?.get(id);
      const row = was !== undefined && arrangedAlike(was, listing) ? was : listing;
      const rows = found.get(listing.group);
      if (rows === undefined) found.set(listing.group, new Map([[id, row]]));
      else rows.set(id, row);
    }
    const blocks = new Map<GroupKey, Rows>();
    for (const [key, rows] of found) {
      const was = last?.blocks.get(key);
      blocks.set(key, was !== undefined && was.size === rows.size && [...rows].every(([id, row]) => was.get(id) === row) ? was : rows);
    }
    last = { from, blocks };
    return blocks;
  };
}

/** A row of a list: `team`, the members of the team it leads; `via`, whose team it is in, where it stands outside of it. */
export interface RowIn { listing: Listing; team: readonly Listing[] | null; via: AppSessionId | null }
export interface Lists { attention: RowIn[]; working: RowIn[]; resting: RowIn[]; snoozed: RowIn[]; quiet: RowIn[]; completed: RowIn[] }

const plain = (listing: Listing): RowIn => ({ listing, team: null, via: null });

/**
 * A block's lists. A team is one row, its lead's, and its members at work are in it; one that needs the person stands on
 * its own besides. Teams come first in a list, as the drawing has them. What does not run and leads no team is `resting`. `found`: only these are shown, each on its own
 * wherever its team is folded.
 */
export function listsOf(placed: Placement, resting: ReadonlySet<AppSessionId>, found: ReadonlySet<AppSessionId> | null): Lists {
  if (found !== null) {
    const of = (rows: readonly Listing[]) => rows.flatMap((listing) => (found.has(listing.id) ? [{ listing, team: null, via: listing.lead }] : []));
    return { attention: of(placed.attention), working: of(placed.working), resting: [], snoozed: of(placed.snoozed), quiet: of(placed.quiet), completed: of(placed.completed) };
  }
  const open = [...placed.attention, ...placed.working];
  const drawn = new Set(open.map(({ id }) => id));
  const teams = Map.groupBy(open.filter(({ lead }) => lead !== null && drawn.has(lead)), ({ lead }) => lead!);
  const row = (listing: Listing): RowIn => ({ listing, team: teams.get(listing.id) ?? null, via: null });
  const teamsFirst = (rows: RowIn[]) => [...rows.filter(({ team }) => team !== null), ...rows.filter(({ team }) => team === null)];
  const working = placed.working.filter(({ lead }) => lead === null || !drawn.has(lead)).map(row);
  const still = ({ listing, team }: RowIn) => team === null && resting.has(listing.id);
  return {
    attention: teamsFirst(placed.attention.map((listing) => ({ ...row(listing), via: listing.lead }))),
    working: teamsFirst(working.filter((each) => !still(each))),
    resting: working.filter(still),
    snoozed: placed.snoozed.map(plain),
    quiet: placed.quiet.map(plain),
    completed: placed.completed.map(plain),
  };
}

/** The channel most of a block's open sessions are in, by its id; null where none has a good part of them. */
export function channelOf(rows: Iterable<Listing>, sessions: ReadonlyMap<AppSessionId, Pick<FleetSession, 'channels'>>): string | null {
  let open = 0;
  const counts = new Map<string, number>();
  for (const { id, placed } of rows) {
    if (placed.place !== 'attention' && placed.place !== 'working') continue;
    open += 1;
    for (const channel of sessions.get(id)?.channels ?? []) counts.set(channel, (counts.get(channel) ?? 0) + 1);
  }
  const [most] = [...counts].sort(([a, n], [b, m]) => m - n || (a < b ? -1 : 1));
  return most !== undefined && most[1] * 3 > open ? most[0] : null;
}
