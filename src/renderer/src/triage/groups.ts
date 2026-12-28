// How the lists arrange the sessions they show (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "The
// sidebar" and "The Projects page"): by place, and in the Attention view by project inside each place. Pure, over the
// one map of places (./places.ts), so every surface that counts counts the same.
import type { MachineRef } from '@shared/machine/ref';
import { machineOfRow } from '../stores/org-projects';
import { NO_PROJECT_WORDS } from './copy';
import { CHATS, isFolderGroup, samePlace, type GroupKey, type Listing } from './places';

/** Its five lists, `quiet` apart from what the person snoozed; each in the order it is drawn. */
export interface Placement { attention: Listing[]; working: Listing[]; snoozed: Listing[]; quiet: Listing[]; completed: Listing[] }
export type PlacementKey = keyof Placement;
export const placementOf = ({ placed }: Listing): PlacementKey | null => (placed.place === 'none' ? null : placed.quiet ? 'quiet' : placed.place);

export const isBlocked = ({ placed }: Listing): boolean => placed.why === 'blocked' || placed.why === 'error';
/** What runs, the one last asked first; then the rest, the latest first. */
function atWork(a: Listing, b: Listing): number {
  return Number(b.running) - Number(a.running) || (a.running ? b.askedAt - a.askedAt : b.activeAt - a.activeAt);
}
const LAST = Number.POSITIVE_INFINITY;
// Needs attention: what waits for an answer, then what was said, the longest wait first. Working: what runs, by when the
// person last asked it for something, then the latest at rest: the activity of what runs is always now, and an order by it
// moves the rows every few seconds with nothing done. Snoozed: the next to come back first. The rest: the latest first.
const ORDER: Record<PlacementKey, (a: Listing, b: Listing) => number> = {
  attention: (a, b) => Number(isBlocked(b)) - Number(isBlocked(a)) || (a.placed.since ?? 0) - (b.placed.since ?? 0),
  working: atWork,
  snoozed: (a, b) => (a.placed.wakesAt ?? LAST) - (b.placed.wakesAt ?? LAST) || b.activeAt - a.activeAt || 0,
  quiet: (a, b) => b.activeAt - a.activeAt,
  completed: (a, b) => b.activeAt - a.activeAt,
};
const inOrder = (key: PlacementKey) => (a: Listing, b: Listing): number => {
  const by = ORDER[key](a, b);
  return Number.isNaN(by) || by === 0 ? (a.id < b.id ? -1 : 1) : by;
};

// What waits is ordered by since when, and what runs by when it was asked: their last activity, which moves with every
// line a session writes, orders nothing.
const byActivity = ({ placed, running }: Listing): boolean => placed.place !== 'attention' && !(placed.place === 'working' && running);
/** Whether the lists put `b` just where they put `a`, and count it the same. */
export const arrangedAlike = (a: Listing, b: Listing): boolean => a === b || (!byActivity(b) && samePlace({ ...a, activeAt: b.activeAt }, b));

export function placements(listings: Iterable<Listing>): Placement {
  const out: Placement = { attention: [], working: [], snoozed: [], quiet: [], completed: [] };
  for (const listing of listings) {
    const key = placementOf(listing);
    if (key !== null) out[key].push(listing);
  }
  for (const key of Object.keys(out) as PlacementKey[]) out[key].sort(inOrder(key));
  return out;
}

export interface Group { key: GroupKey; rows: Listing[] }
/** A place's sessions by project, the projects in the order of their first row. */
export function byProject(rows: readonly Listing[]): Group[] {
  const groups = new Map<GroupKey, Listing[]>();
  for (const row of rows) {
    const group = groups.get(row.group);
    if (group === undefined) groups.set(row.group, [row]);
    else group.push(row);
  }
  return [...groups].map(([key, list]) => ({ key, rows: list }));
}
/** Working's: the project the person last asked for something first, so that none moves as its sessions start and stop. */
export function workByProject(rows: readonly Listing[]): Group[] {
  const asked = (group: Group) => Math.max(...group.rows.map((row) => row.askedAt));
  return byProject(rows).sort((a, b) => asked(b) - asked(a) || (a.key < b.key ? -1 : 1));
}

export interface Counts { attention: number; working: number; running: number; snoozed: number; completed: number }
export const countsOf = (at: Placement): Counts => ({ attention: at.attention.length, working: at.working.length, running: at.working.filter((row) => row.running).length, snoozed: at.snoozed.length, completed: at.completed.length });
/** When the next snoozed session comes back; null, none has an end. */
export const nextWake = (at: Placement): number | null => at.snoozed[0]?.placed.wakesAt ?? null;

/** A group's name, given the projects' labels (`projectLabels`' rule) and the machines' names. */
/** What a loose folder is called: its last part, and the root by its sign. */
export const folderName = (key: GroupKey): string => key.slice(key.indexOf('/')).split('/').filter(Boolean).at(-1) ?? '/';

export function groupName(key: GroupKey, { projectName, machineName }: { projectName(key: GroupKey): string | null; machineName(machine: MachineRef): string }): string {
  if (key === CHATS) return NO_PROJECT_WORDS;
  if (isFolderGroup(key)) return folderName(key);
  const machine = machineOfRow(key);
  return machine !== null ? machineName(machine) : (projectName(key) ?? NO_PROJECT_WORDS);
}
