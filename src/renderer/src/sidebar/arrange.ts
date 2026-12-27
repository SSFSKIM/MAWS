// The rows each of the sidebar's lists draws, in order (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "The
// sidebar"). The places and their order are the triage's (`triage/groups.ts`); this adds what only the sidebar draws: a
// side thread under its parent, a pinned session and one just started here first among the working, and a long list cut
// with "Show more". Pure, and given sessions by id alone, so a session that streams changes none of it.
import type { AppSessionId } from '@shared/graph/ids';
import type { SidebarSort } from '../overview/derive';
import type { RowRecord } from '../stores/sessions';
import { byProject, placements, workByProject, type Placement, type PlacementKey } from '../triage/groups';
import type { GroupKey, Listing } from '../triage/places';
import type { ProjectFold } from './view';

export interface RowAt {
  id: AppSessionId;
  kind: 'session' | 'listed' | 'draft'; // `listed`: another machine's, of which this window holds no record; `draft`: a chat not started yet
  nestedUnder: AppSessionId | null; // the parent it is drawn under
  depth: number; // 0 for a root, its parent's plus one below it
  team?: { size: number; open: boolean }; // it leads one
  inTeam?: AppSessionId; // drawn in the opened team of this lead
}
export interface RowGroup { key: GroupKey; rows: RowAt[] }

type Records = ReadonlyMap<AppSessionId, RowRecord>;

/** The rows as trees: a side thread or a fork follows its parent where both are in the list, the oldest first; no session is lost to a cycle. */
export function nestRows(rows: readonly { id: AppSessionId }[], records: Records): RowAt[] {
  const listed = new Set(rows.map((row) => row.id));
  const children = new Map<AppSessionId, AppSessionId[]>();
  const nested = new Set<AppSessionId>();
  for (const { id } of rows) {
    const parent = records.get(id)?.lineage?.parentAppSessionId;
    if (parent === undefined || parent === id || !listed.has(parent)) continue;
    nested.add(id);
    children.set(parent, [...(children.get(parent) ?? []), id]);
  }
  const created = (id: AppSessionId) => records.get(id)?.createdAt ?? '';
  for (const list of children.values()) list.sort((a, b) => created(a).localeCompare(created(b)));
  const out: RowAt[] = [];
  const placed = new Set<AppSessionId>();
  const grow = (id: AppSessionId, nestedUnder: AppSessionId | null, depth: number) => {
    if (placed.has(id)) return;
    placed.add(id);
    out.push({ id, kind: records.has(id) ? 'session' : 'listed', nestedUnder, depth });
    for (const child of children.get(id) ?? []) grow(child, id, depth + 1);
  };
  for (const { id } of rows) if (!nested.has(id)) grow(id, null, 0);
  for (const { id } of rows) grow(id, null, 0);
  return out;
}

// A team is one line, its lead's, with its members under it once it is opened
// (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "Teams in the sidebar"). A member that needs the person has its
// own row besides; one whose lead is in no list drawn here stands for itself, so none is left out.
interface Teams { members: ReadonlyMap<AppSessionId, Listing[]>; folded: ReadonlySet<AppSessionId>; open: ReadonlySet<string> }
const NO_TEAMS: ReadonlySet<string> = new Set();
function teamsIn({ attention, working }: Pick<Placement, 'attention' | 'working'>, open: ReadonlySet<string> = NO_TEAMS): Teams {
  const rows = [...attention, ...working];
  const listed = new Map(rows.map((row) => [row.id, row]));
  const members = Map.groupBy(rows.filter(({ lead, group }) => lead !== null && listed.get(lead)?.group === group), (row) => row.lead!);
  return { members, folded: new Set([...members.values()].flat().flatMap((row) => (row.placed.place === 'working' ? [row.id] : []))), open };
}
const ofTeams = (rows: readonly Listing[], { folded }: Teams): Listing[] => rows.filter(({ id }) => !folded.has(id));
const withTeams = (rows: readonly RowAt[], { members, open }: Teams, records: Records): RowAt[] =>
  rows.flatMap((row): RowAt[] => {
    const team = members.get(row.id);
    if (team === undefined) return [row];
    const isOpen = open.has(row.id);
    const inside = isOpen ? nestRows(team, records).map((each) => ({ ...each, inTeam: row.id, depth: row.depth + 1 + each.depth })) : [];
    return [{ ...row, team: { size: team.length, open: isOpen } }, ...inside];
  });

export interface Arranging {
  teams?: ReadonlySet<string>; // the leads whose teams are open
  records: Records;
  leading: ReadonlySet<AppSessionId>; // started from this window, until its first turn ends (`sessions/spawned-here.ts`)
  drafts?: readonly DraftAt[]; // the chats not started yet, before what works in their project (`drafts.ts`)
}
export interface DraftAt { id: AppSessionId; group: GroupKey }
const draftRow = ({ id }: DraftAt): RowAt => ({ id, kind: 'draft', nestedUnder: null, depth: 0 });
function withDrafts(groups: RowGroup[], drafts: readonly DraftAt[]): RowGroup[] {
  const byGroup = Map.groupBy(drafts, (draft) => draft.group);
  const of = (key: GroupKey) => (byGroup.get(key) ?? []).map(draftRow);
  const listed = new Set(groups.map((group) => group.key));
  return [...[...byGroup.keys()].filter((key) => !listed.has(key)).map((key) => ({ key, rows: of(key) })), ...groups.map((group) => ({ ...group, rows: [...of(group.key), ...group.rows] }))];
}
// A pin is the person's own order and a session just started what they look for, so both come before the rest that works.
// They lead nothing that waits: the longest wait stays first.
const led = (rows: readonly Listing[], { records, leading }: Arranging): Listing[] => {
  const rank = ({ id }: Listing) => (records.get(id)?.pinned === true ? 0 : leading.has(id) ? 1 : 2);
  return [...rows].sort((a, b) => rank(a) - rank(b));
};

/** How many rows an open list draws before "Show more", and how many more each press adds. */
export const LIST_FIRST = 100;
export const LIST_MORE = 200;
/** The same for the open project's sessions in work, which share the list with every other project. */
export const PROJECT_FIRST = 20;

// A list held still loses none of the rows it drew to its limit, whatever comes in before them: the keyboard may be on
// the last one.
// A team opened in it goes with its lead and counts for nothing.
const heads = (rows: readonly RowAt[]): RowAt[] => rows.filter((row) => row.inTeam === undefined);
const idsOf = (rows: readonly RowAt[] = []): ReadonlySet<AppSessionId> => new Set(heads(rows).map((row) => row.id));
function cutRows(rows: readonly RowAt[], limit: number, drawn: ReadonlySet<AppSessionId>): RowAt[] {
  const kept = new Set(heads(rows).flatMap((row, at) => (at < limit || drawn.has(row.id) ? [row.id] : [])));
  return rows.filter((row) => kept.has(row.inTeam ?? row.id));
}

function cut(groups: RowGroup[], limit: number, drawn: ReadonlySet<AppSessionId>): Omit<ListAt, 'any'> {
  const all = groups.flatMap((group) => group.rows);
  const kept = new Set(cutRows(all, limit, drawn));
  const left = groups.map((group) => ({ ...group, rows: group.rows.filter((row) => kept.has(row)) }));
  return { groups: left.filter((group) => group.rows.length > 0), more: heads(all).length - heads([...kept]).length };
}

export interface ListAt { groups: RowGroup[]; more: number; any: boolean } // `any`: it holds a row, drawn or not
export type AttentionLists = Record<PlacementKey, ListAt>;

/** The Attention view's five lists, by project; a closed one has no rows. What needs attention is never cut. `drawn`, the lists as they are held. */
export function attentionLists(listings: Iterable<Listing>, { open, limits, drawn = null, ...arranging }: Arranging & { open: ReadonlySet<PlacementKey>; limits: ReadonlyMap<string, number>; drawn?: AttentionLists | null }): AttentionLists {
  const at = placements([...listings].filter((listing) => listing.inAttention));
  const drafts = arranging.drafts ?? [];
  const teams = teamsIn(at, arranging.teams);
  const list = (key: PlacementKey): ListAt => {
    const any = at[key].length > 0 || (key === 'working' && drafts.length > 0);
    if (!open.has(key)) return { groups: [], more: 0, any };
    const groups = (key === 'working' ? workByProject : byProject)(at[key]).flatMap((group) => {
      const rows = ofTeams(key === 'working' ? led(group.rows, arranging) : group.rows, teams);
      return rows.length === 0 ? [] : [{ key: group.key, rows: withTeams(nestRows(rows, arranging.records), teams, arranging.records) }];
    });
    if (key === 'attention') return { any, groups, more: 0 };
    const listed = key === 'working' ? withDrafts(groups, drafts) : groups;
    return { any, ...cut(listed, limits.get(key) ?? LIST_FIRST, idsOf(drawn?.[key].groups.flatMap((group) => group.rows))) };
  };
  return { attention: list('attention'), working: list('working'), snoozed: list('snoozed'), quiet: list('quiet'), completed: list('completed') };
}

export interface FoldAt { count: number; rows: RowAt[]; more: number }
export interface ProjectLists { top: RowAt[]; more: number; folds: Record<ProjectFold, FoldAt> }

/** The open project's lists: what needs attention and what is in work together, in that order, then its three folded ones. `drawn`, the lists as they are held. */
export function projectLists(listings: readonly Listing[], { sort, open, limits, drawn = null, ...arranging }: Arranging & { sort: SidebarSort; open: ReadonlySet<ProjectFold>; limits: ReadonlyMap<string, number>; drawn?: ProjectLists | null }): ProjectLists {
  const at = placements(listings);
  const sorted = (rows: Listing[]) => (sort === 'recency' ? [...rows].sort((a, b) => b.activeAt - a.activeAt) : rows);
  const teams = teamsIn({ attention: sorted(at.attention), working: sorted(at.working) }, arranging.teams);
  const waiting = withTeams(nestRows(sorted(at.attention), arranging.records), teams, arranging.records);
  const working = withTeams(nestRows(ofTeams(led(sorted(at.working), arranging), teams), arranging.records), teams, arranging.records);
  const first = cutRows(working, (limits.get('top') ?? PROJECT_FIRST) - heads(waiting).length, idsOf(drawn?.top));
  const fold = (key: ProjectFold): FoldAt => {
    if (!open.has(key)) return { count: at[key].length, rows: [], more: 0 };
    const rows = nestRows(at[key], arranging.records);
    const shown = cutRows(rows, limits.get(key) ?? LIST_FIRST, idsOf(drawn?.folds[key].rows));
    return { count: rows.length, rows: shown, more: rows.length - shown.length };
  };
  return { top: [...waiting, ...(arranging.drafts ?? []).map(draftRow), ...first], more: heads(working).length - heads(first).length, folds: { snoozed: fold('snoozed'), quiet: fold('quiet'), completed: fold('completed') } };
}

/** What a search found in one project, in the order of the places and whole: a session is found wherever it is listed. */
export function foundRows(found: readonly AppSessionId[], of: ReadonlyMap<AppSessionId, Listing>, records: Records): RowAt[] {
  const at: Placement = placements(found.flatMap((id) => of.get(id) ?? []));
  const placed = [at.attention, at.working, at.snoozed, at.completed, at.quiet].flat();
  const known = new Set(placed.map((listing) => listing.id));
  return nestRows([...placed, ...found.filter((id) => !known.has(id)).map((id) => ({ id }))], records);
}

/** Answers the value it answered before while the new one says the same, so what is drawn from it is not drawn again. */
export function keepSame<T>(): (value: T) => T {
  let last: { text: string; value: T } | null = null;
  return (value) => {
    const text = JSON.stringify(value);
    if (last === null || last.text !== text) last = { text, value };
    return last.value;
  };
}

/** The same for lists arranged from the ones drawn before them, which the arranging is given. */
export function keepDrawn<T>(): (arrange: (drawn: T | null) => T) => T {
  const keep = keepSame<T>();
  let drawn: T | null = null;
  return (arrange) => (drawn = keep(arrange(drawn)));
}
