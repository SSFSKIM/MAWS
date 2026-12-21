// What the Projects page lists (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "The Projects page and one
// project's list"). Pure, over the one map of places, so a card counts what the sidebar and the project's own list count.
import type { ProjectId } from '@shared/graph/ids';
import type { ProjectRecord } from '@shared/ipc/schema';
import { countsOf, placements, type Counts, type Placement } from '../triage/groups';
import { CHATS, type Filing, type GroupKey, type Listing } from '../triage/places';
import { machineOfRow, type RowKey } from '../stores/org-projects';

export const CARD_ROWS = 3;

export interface Card {
  key: GroupKey;
  counts: Counts;
  first: Listing[]; // what needs the person, then what works
  lastAt: number | null; // its latest activity; null, it holds no session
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

const cardOf = (key: GroupKey, rows: Listing[]): Card => {
  const placed: Placement = placements(rows);
  const lastAt = rows.reduce((latest, row) => Math.max(latest, row.activeAt), 0);
  return { key, counts: countsOf(placed), first: [...placed.attention, ...placed.working].slice(0, CARD_ROWS), lastAt: lastAt === 0 ? null : lastAt };
};

/** Every project the page has a card for: the ones not scratch and not removed, and what files sessions of no project. */
export function gridOf(filing: Filing, of: ReadonlyMap<unknown, Listing>, people: ReadonlySet<string>): Grid {
  const groups = byGroup(of.values(), people);
  const keys = new Set<GroupKey>([...filing.all].filter((key) => filing.classOf(key) === 'listed'));
  // the chats with no project, and another machine's sessions whose folder is no project there: a card while there are any
  for (const key of groups.keys()) if (key === CHATS || machineOfRow(key) !== null) keys.add(key);
  const cards = [...keys].map((key) => cardOf(key, groups.get(key) ?? []));
  const latest = (a: Card, b: Card) => (b.lastAt ?? 0) - (a.lastAt ?? 0) || (a.key < b.key ? -1 : 1);
  const isActive = ({ counts }: Card) => counts.attention > 0 || counts.working > 0;
  return {
    active: cards.filter(isActive).sort((a, b) => Number(b.counts.attention > 0) - Number(a.counts.attention > 0) || latest(a, b)),
    rest: cards.filter((card) => !isActive(card)).sort(latest),
  };
}

/** Whether the group is a project, which can be removed; the others stand for sessions of none. */
export const isProject = (key: GroupKey): key is RowKey => key !== CHATS && machineOfRow(key) === null && !key.startsWith('folder:');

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
  const why = [gone > 0 && (gone === 1 ? '1 folder no longer exists' : `${gone} folders no longer exist`), temporary > 0 && (temporary === 1 ? '1 is temporary' : `${temporary} are temporary`)];
  return `${left.length} scratch projects were left out: ${why.filter(Boolean).join(', ')}.`;
}

/** The folders taken out of MAWS, each of which can be added again. */
export const removedOf = (projects: Iterable<ProjectRecord>): ProjectRecord[] => [...projects].filter((project) => project.hidden === true).sort(byName);
