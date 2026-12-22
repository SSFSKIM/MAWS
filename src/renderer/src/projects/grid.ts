// What the Projects page lists (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "The Projects page and one
// project's list"). Pure, over the one map of places, so a card counts what the sidebar and the project's own list count.
import type { ProjectId } from '@shared/graph/ids';
import type { ProjectRecord } from '@shared/ipc/schema';
import { countsOf, placements, type Counts, type Placement } from '../triage/groups';
import { CHATS, isFolderGroup, type Filing, type GroupKey, type Listing } from '../triage/places';
import { machineOfRow, type RowKey } from '../stores/org-projects';

export const CARD_ROWS = 3;

export interface Card {
  key: GroupKey;
  counts: Counts;
  quiet: number; // apart from the snoozed, as in every count
  first: Listing[]; // what needs the person, then what works
  lastAt: number | null; // its latest activity; null, it holds no session
  people: boolean; // it holds another person's session, so its menu has the People toggle
}
export interface Grid { active: Card[]; rest: Card[] }

/** Whether its project's list shows it. Another person's session is shown where the project shows people's. */
export const listedIn = (listing: Listing, people: ReadonlySet<string>): boolean => listing.inProject && (listing.mine || people.has(listing.group));

/** The sessions each project's list shows. */
export function byGroup(listings: Iterable<Listing>, people: ReadonlySet<string>): Map<GroupKey, Listing[]> {
  const groups = new Map<GroupKey, Listing[]>();
  for (const listing of listings) {
    if (!listedIn(listing, people)) continue;
    const rows = groups.get(listing.group);
    if (rows === undefined) groups.set(listing.group, [listing]);
    else rows.push(listing);
  }
  return groups;
}

const cardOf = (key: GroupKey, rows: Listing[], people: boolean): Card => {
  const placed: Placement = placements(rows);
  const lastAt = rows.reduce((latest, row) => Math.max(latest, row.activeAt), 0);
  return { key, counts: countsOf(placed), quiet: placed.quiet.length, first: [...placed.attention, ...placed.working].slice(0, CARD_ROWS), lastAt: lastAt === 0 ? null : lastAt, people };
};

/** Every project the page has a card for: the ones not scratch and not removed, and what files sessions of no project. */
export function gridOf(filing: Filing, of: ReadonlyMap<unknown, Listing>, people: ReadonlySet<string>): Grid {
  const groups = byGroup(of.values(), people);
  const keys = new Set<GroupKey>([...filing.all].filter((key) => filing.classOf(key) === 'listed'));
  // the chats with no project, and another machine's sessions whose folder is no project there: a card while there are any
  for (const key of groups.keys()) if (key === CHATS || machineOfRow(key) !== null) keys.add(key);
  const others = new Set([...of.values()].flatMap((row) => (row.inProject && !row.mine ? [row.group] : [])));
  const cards = [...keys].map((key) => cardOf(key, groups.get(key) ?? [], others.has(key)));
  const latest = (a: Card, b: Card) => (b.lastAt ?? 0) - (a.lastAt ?? 0) || (a.key < b.key ? -1 : 1);
  const isActive = ({ counts }: Card) => counts.attention > 0 || counts.working > 0;
  return {
    active: cards.filter(isActive).sort((a, b) => Number(b.counts.attention > 0) - Number(a.counts.attention > 0) || latest(a, b)),
    rest: cards.filter((card) => !isActive(card)).sort(latest),
  };
}

// ---- as it is drawn ----------------------------------------------------------------------------------------------------

/** Whether a row or a card draws the two alike, whatever time went by. */
export const drawnAlike = (a: Listing, b: Listing): boolean => a.id === b.id && a.running === b.running && (Object.keys(a.placed) as (keyof Listing['placed'])[]).every((of) => a.placed[of] === b.placed[of]);
export const minuteOf = (at: number | null): number | null => (at === null ? null : Math.floor(at / 60_000));
const sameCard = (a: Card, b: Card): boolean =>
  a.people === b.people && a.quiet === b.quiet && (Object.keys(a.counts) as (keyof Counts)[]).every((of) => a.counts[of] === b.counts[of]) &&
  a.first.length === b.first.length && a.first.every((row, i) => drawnAlike(row, b.first[i]!)) &&
  (a.first.length > 0 || minuteOf(a.lastAt) === minuteOf(b.lastAt)); // said on a card with nothing open alone
const bandOf = ({ counts }: Card): number => (counts.attention > 0 ? 0 : counts.working > 0 ? 1 : 2);
const same = <T>(a: readonly T[], b: readonly T[]): boolean => a.length === b.length && a.every((value, i) => value === b[i]);

/**
 * `next` with whatever draws as it did kept from `was`: its cards, and their order until a card comes, goes or moves
 * between needing the person, working and neither. So a session that streams draws nothing here and moves no card.
 */
export function steadyGrid(next: Grid, was: Grid | null): Grid {
  if (was === null) return next;
  const before = new Map([...was.active, ...was.rest].map((card) => [card.key, card]));
  const now = new Map<GroupKey, Card>();
  let moved = false;
  for (const card of [...next.active, ...next.rest]) {
    const old = before.get(card.key);
    moved ||= old === undefined || bandOf(old) !== bandOf(card);
    now.set(card.key, old !== undefined && sameCard(old, card) ? old : card);
  }
  moved ||= now.size !== before.size;
  const from = moved ? next : was;
  const active = from.active.map(({ key }) => now.get(key)!);
  const rest = from.rest.map(({ key }) => now.get(key)!);
  return same(active, was.active) && same(rest, was.rest) ? was : { active, rest };
}

/** `next` where `was` had each card, what is new after them: the grid while the pointer or the keyboard is on it. */
export function heldGrid(next: Grid, was: Grid): Grid {
  const now = new Map([...next.active, ...next.rest].map((card) => [card.key, card]));
  const had = new Set([...was.active, ...was.rest].map(({ key }) => key));
  const held = (cards: Card[], fresh: Card[]) => [...cards.flatMap(({ key }) => now.get(key) ?? []), ...fresh.filter(({ key }) => !had.has(key))];
  return { active: held(was.active, next.active), rest: held(was.rest, next.rest) };
}

/** Whether the group is a project, which can be removed; the others stand for sessions of none. */
export const isProject = (key: GroupKey): key is RowKey => key !== CHATS && machineOfRow(key) === null && !isFolderGroup(key);

export interface LeftOut { key: RowKey; project: ProjectRecord; why: 'gone' | 'temporary' }

const byName = (a: ProjectRecord, b: ProjectRecord) => a.name.localeCompare(b.name) || a.directory.localeCompare(b.directory);

/** The scratch projects, the ones whose folder is gone first. */
export function leftOutOf(filing: Filing, gone: ReadonlySet<ProjectId>): LeftOut[] {
  const out: LeftOut[] = [];
  for (const [key, projects] of filing.index.projects) {
    if (filing.classOf(key) !== 'scratch') continue;
    const kept = projects.filter((project) => !project.hidden);
    out.push({ key, project: kept[0]!, why: kept.every((project) => gone.has(project.id)) ? 'gone' : 'temporary' });
  }
  return out.sort((a, b) => Number(a.why === 'temporary') - Number(b.why === 'temporary') || byName(a.project, b.project));
}

export function leftOutWords(left: readonly LeftOut[]): string {
  const gone = left.filter(({ why }) => why === 'gone').length;
  const temporary = left.length - gone;
  if (left.length === 1) return `1 scratch project was left out: ${gone === 1 ? 'its folder no longer exists' : 'it is temporary'}.`;
  if (gone === 0 || temporary === 0) return `${left.length} scratch projects were left out: ${gone > 0 ? 'their folders no longer exist' : 'they are temporary'}.`;
  const why = [gone === 1 ? '1 folder no longer exists' : `${gone} folders no longer exist`, temporary === 1 ? '1 is temporary' : `${temporary} are temporary`];
  return `${left.length} scratch projects were left out: ${why.join(', ')}.`;
}

/** The folders taken out of MAWS, each of which can be added again. */
export const removedOf = (projects: Iterable<ProjectRecord>): ProjectRecord[] => [...projects].filter((project) => project.hidden === true).sort(byName);
