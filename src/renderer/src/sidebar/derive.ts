// The sidebar's readings of the stores (§5.1 as amended 2026-10-01, W11; C5 execution document, M3): the projects its
// Projects view and its search list, what a row says, and how old it is. Pure, so the layout is testable without React.
// Which list a session is in, and its order there, are `arrange.ts`'s.
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { ProjectRecord, SessionDigest } from '@shared/ipc/schema';
import { dateFormats, formatAgo } from '@shared/app/date-format';
import { lastActivity, listedActivity, type ListDigest, type SeenActivity } from '../sessions/activity';
import { branchLabel, recordBranch } from '../sessions/branch-label';
import { workingBranch, workingWorktree } from '@shared/sessions/working-folder'; // UX wave U8c-2
import { displayTitle, listedTitle } from '../sessions/title'; // E3; P5 O7 M6: listedTitle
import { projectLabels } from './project-labels';
import type { MachineRef } from '@shared/machine/ref';
import { isCheckout, machineOfRow, machineOrder, machineProject, orgIndex, primaryCheckout, registryOnly, rowOfListed, rowOfRecord, type OrgIndex, type OrgProject, type RowKey } from '../stores/org-projects'; // P5 O6 M5; P5 O7 M2: rowOfListedRecord
import type { OrgProjects, RegistryProject } from '../stores/registry'; // the project registry
import { machineOf } from '@shared/machine/address';
import type { ListedSession } from '../stores/sessions'; // P5 O8 M2
import type { Told, ToldSessions } from '../sessions/told'; // RW10 G3
import { SIDE_COPY } from '../side/copy'; // E3
import { isWorking } from '../sessions/listed-state'; // P5 O7 M10

// P5 O6 M5: a row is an org project's, keyed by its org key (an address while its machine has not derived it), or a
// machine's own project's (`machine:<ref>`), which took the place of "Other sessions": one per machine, after the
// projects (`stores/org-projects.ts`).
export type ProjectKey = RowKey;

// Case-insensitive substring over the title, the project's name, the directory and the branch (P2-D, G2: the branch the
// record names, W9's rule). The ⌘K palette and the resume chooser search sessions with the same rule, so the sidebar's
// filter, the palette and the chooser agree on what a query finds.
export function sessionMatcher(query: string, projects: ReadonlyMap<ProjectId, ProjectRecord>): (record: SessionRecord) => boolean {
  const q = query.trim().toLowerCase();
  if (q === '') return () => true;
  return (record) =>
    record.title.text.toLowerCase().includes(q) ||
    record.directory.toLowerCase().includes(q) ||
    (record.projectId !== null && (projects.get(record.projectId)?.name.toLowerCase().includes(q) ?? false)) ||
    [recordBranch(record), workingBranch(record)].some((branch) => branchLabel(branch)?.toLowerCase().includes(q) ?? false); // P2-D; UX wave U8c-2 (fix wave 1): the branch the record shows (the Resume picker's) and the working folder's
}

// P5 O8 M2: a listed row's title (`sessions/title.ts`). The search matches a listed row by its title, and (RW10 G3) by its
// project's name and the branch its machine told, as a record's. Its folder isn't told here, so nothing is found by that.
export { listedTitle };
export interface ListedFacts { projectName(listed: ListedSession): string | null; branch(listed: ListedSession): string | null }
export function listedMatcher(query: string, facts?: ListedFacts): (listed: ListedSession) => boolean {
  const q = query.trim().toLowerCase();
  if (q === '') return () => true;
  return (listed) => [listedTitle(listed), facts?.projectName(listed), branchLabel(facts?.branch(listed) ?? null)].some((text) => text?.toLowerCase().includes(q) ?? false);
}
/** What a listed session is found by beside its title, from the stores as they are. */
export function listedFacts(state: { told: ToldSessions }, index: OrgIndex): ListedFacts {
  return {
    projectName(listed) {
      const key = rowOfListed(index, listed);
      return key === null ? null : (index.orgs.get(key)?.name ?? null);
    },
    branch: ({ appId }) => state.told.get(appId)?.parts.branch ?? null,
  };
}

// ---- the project list --------------------------------------------------------------------------------------------------

export interface ProjectListInput {
  records: ReadonlyMap<AppSessionId, SessionRecord>;
  digests: ReadonlyMap<AppSessionId, ListDigest>;
  projects: ReadonlyMap<ProjectId, ProjectRecord>; // every machine's, hidden and discovered ones included
  local: MachineRef;
  machineName(machine: MachineRef): string;
  alsoListed?: ReadonlySet<ProjectKey>; // keys that have a row though no checkout lists them (projects nobody added)
  listed?: ReadonlyMap<AppSessionId, ListedSession>; // P5 O8 M2: other machines' listed sessions (the sessions store's)
  people?: ReadonlySet<ProjectKey>; // P5 O8 M5: the rows whose People toggle is on (`stores/people.ts`)
  seen?: SeenActivity; // P5 O7 M10: a remote record's activity beyond the record (`seenActivity`), for its row's order
  chats?: boolean; // this Mac's own row is there though none of its sessions was started there: one was put there by hand
  registry?: OrgProjects; // the project registry (Interfaces §J): its row keys, names and locations (the sessions store's)
}

export interface ProjectEntry {
  key: ProjectKey;
  org: OrgProject;
  project: ProjectRecord | null; // the checkout the row's actions and card act on (`primaryCheckout`); null for a machine's row
  machine: MachineRef | null; // a machine row's machine; null for an org project's
  name: string;
  sessions: SessionRecord[]; // not archived, unsorted
  listed: ListedSession[]; // P5 O8 M2: the listed rows drawn under it, unsorted
  lastActivity: number | null; // W11 (I6): the latest movement of any of its drawn sessions, archived ones included; null without one
  others: number; // P5 O8 M5: other people's sessions filed under it and not drawn (its People toggle is off)
  // the project registry (§J): the registry's project the row is, and the machines its folders are on, this Mac's first
  // (its locations as the registry says them, and the checkouts of machines that answer their own projects)
  registry: RegistryProject | null;
  machines: MachineRef[];
}

// P5 O6 M5: every listed org project, then each machine's own project that holds a session (T3: named after the machine,
// the local machine's first, then by name), each with its sessions from every machine and
// its last activity; a hidden project's sessions are in none. Org projects are sorted by recency of activity:
// the latest movement of any of their sessions (archived ones included, so archiving does not demote a project), one
// without sessions by when its checkout was added; ties by its checkout's order, then the name.
//
// P5 O8 M2 ("Drawing", membership): another machine's listed session the member owns joins the row `rowOfListed` files it
// under, unless a record holds its address (the yield rule: the record's row is drawn); it counts as activity by what its
// machine told of it (RW10 G3), else by its issue. P5 O7 M2: a record at a listed address is filed where its listing is,
// so the row stands still: another machine's (a lane B session main read over its link) always, this Mac's while its
// project is not known here (`rowOfRecord`).
//
// P5 O8 M5 ("The People toggle"): ownership comes first. An address, a record's or a listing's, is others' when a listing
// at it exists and isn't the member's, and yours otherwise (a record carries no owners). Filed as above, others' rows are
// drawn only under a row whose People toggle is on (`people`), else counted in its `others`, so a record a lane opened of
// someone else's session leaves the list with the toggle. Drawn, they count as activity; a machine's row with others' sessions alone is kept, so its "+N others" and toggle stay reachable.
export function projectList({ records, digests, projects, local, machineName, alsoListed, listed: remoteSessions = new Map(), people = new Set(), seen, chats = false, registry }: ProjectListInput): ProjectEntry[] {
  const index = orgIndex(projects.values(), local, registry);
  const grouped = new Map<ProjectKey, { live: SessionRecord[]; listed: ListedSession[]; activity: number; others: number }>();
  const groupOf = (key: ProjectKey) => {
    let entry = grouped.get(key);
    if (!entry) grouped.set(key, (entry = { live: [], listed: [], activity: Number.NEGATIVE_INFINITY, others: 0 }));
    return entry;
  };
  const isTheirs = (appId: AppSessionId) => remoteSessions.get(appId)?.mine === false;
  for (const record of records.values()) {
    const key = rowOfRecord(index, projects, record, remoteSessions, alsoListed); // P5 O7 M2: one row per address
    if (key === null) continue; // a hidden project's: nowhere
    const entry = groupOf(key);
    if (isTheirs(record.appId) && !people.has(key)) {
      if (!record.archived) entry.others++;
      continue;
    }
    entry.activity = Math.max(entry.activity, lastActivity(record, digests.get(record.appId), seen?.get(record.appId)));
    if (!record.archived) entry.live.push(record);
  }
  for (const session of remoteSessions.values()) {
    if (records.has(session.appId)) continue; // the record's row is drawn (or counted) in its place
    const key = rowOfListed(index, session, alsoListed);
    if (key === null) continue; // an all-hidden project's: nowhere
    const entry = groupOf(key);
    if (!session.mine && !people.has(key)) {
      entry.others++;
      continue;
    }
    entry.activity = Math.max(entry.activity, seen?.get(session.appId) ?? listedActivity(session, undefined));
    entry.listed.push(session);
  }
  const listedKeys = [...index.orgs.keys()].filter((key) => index.listed.has(key) || alsoListed?.has(key));
  const primaries = new Map(listedKeys.flatMap((key) => {
    const primary = primaryCheckout(index, key, local);
    return primary ? [[key, primary] as const] : [];
  }));
  const labels = projectLabels([...primaries.values()].map((p) => ({ ...p, name: index.orgs.get(index.keyOf(p))!.name })));
  // the project registry: the machines a row's folders are on, this Mac's first
  const byMachine = machineOrder(local, machineName);
  const machinesOf = (key: ProjectKey): MachineRef[] => {
    const org = index.orgs.get(key);
    const held = [...(org?.registry?.locations.map((l) => l.machine) ?? []), ...(index.projects.get(key) ?? []).filter((p) => isCheckout(p) && !p.hidden).map((p) => machineOf(p.id))];
    return [...new Set(held)].sort(byMachine);
  };
  // a row's latest drawn movement; null with none (others' rows the toggle hides leave a group with no activity)
  const entryActivity = (key: ProjectKey): number | null => {
    const activity = grouped.get(key)?.activity;
    return activity !== undefined && Number.isFinite(activity) ? activity : null;
  };
  const entryOf = (org: OrgProject, project: ProjectRecord | null, machine: MachineRef | null, name: string): ProjectEntry => {
    const group = grouped.get(org.id);
    const sessions = group?.live ?? [];
    const remote = group?.listed ?? [];
    return {
      key: org.id,
      org,
      project,
      machine,
      name,
      registry: org.registry ?? null,
      machines: machine === null ? machinesOf(org.id) : [machine],
      sessions,
      listed: remote,
      lastActivity: entryActivity(org.id),
      others: group?.others ?? 0,
    };
  };
  // this app's machines' rows by recency, as before; then (the project registry, provisionally: Plan of Work, M11) the rows
  // whose folders only the registry names, none on a machine that answers its own projects, by name
  const here = [...primaries]
    .filter(([key]) => !registryOnly(index, key))
    .map(([key, project]) => ({ entry: entryOf(index.orgs.get(key)!, project, null, labels.get(project.id)!), activity: entryActivity(key) ?? Date.parse(project.createdAt) }))
    .sort((a, b) => b.activity - a.activity || a.entry.project!.order - b.entry.project!.order || a.entry.name.localeCompare(b.entry.name))
    .map(({ entry }) => entry);
  const elsewhere = listedKeys
    .filter((key) => registryOnly(index, key))
    .map((key) => {
      const primary = primaries.get(key) ?? null;
      return entryOf(index.orgs.get(key)!, primary, null, primary === null ? index.orgs.get(key)!.name : labels.get(primary.id)!);
    })
    .sort((a, b) => a.name.localeCompare(b.name) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const listed = [...here, ...elsewhere];
  const machines = [...new Set([...grouped.keys()].map(machineOfRow).filter((m) => m !== null).concat(chats ? [local] : []))].sort(machineOrder(local, machineName));
  const own = machines.map((machine) => entryOf(machineProject(machine, machineName(machine)), null, machine, machineName(machine))).filter((entry) => entry.sessions.length > 0 || entry.listed.length > 0 || entry.others > 0 || (chats && entry.machine === local));
  return [...listed, ...own];
}

// The list while searching: the org projects whose name matches, and every row holding a session that matches (`holds`,
// where a session can stand under another project than its own).
export function filterProjectList<E extends ProjectEntry>(entries: E[], query: string, projects: ReadonlyMap<ProjectId, ProjectRecord>, holds?: (entry: E) => boolean, facts?: ListedFacts): E[] {
  const q = query.trim().toLowerCase();
  if (q === '') return entries;
  const matches = sessionMatcher(query, projects);
  const matchesListed = listedMatcher(query, facts);
  return entries.filter((e) => (e.machine === null && e.name.toLowerCase().includes(q)) || (holds?.(e) ?? (e.sessions.some(matches) || e.listed.some(matchesListed))));
}

// The projects in order of recency, as the sidebar ranks its rows (a New chat's project picker): the latest movement of
// any of a project's sessions, else when it was added; ties by its order, then its name.
export function projectsByRecency(records: ReadonlyMap<AppSessionId, SessionRecord>, digests: ReadonlyMap<AppSessionId, SessionDigest>, projects: readonly ProjectRecord[]): ProjectRecord[] {
  const activity = new Map<ProjectId, number>();
  for (const record of records.values()) {
    if (record.projectId === null) continue;
    activity.set(record.projectId, Math.max(activity.get(record.projectId) ?? Number.NEGATIVE_INFINITY, lastActivity(record, digests.get(record.appId))));
  }
  const at = (p: ProjectRecord) => activity.get(p.id) ?? Date.parse(p.createdAt);
  return [...projects].sort((a, b) => at(b) - at(a) || a.order - b.order || a.name.localeCompare(b.name));
}

// ---- row text ----------------------------------------------------------------------------------------------------------

// A worktree session's branch (C10's record, else the index's), as its row's ⎇ label and its hover card name it; null
// for a session in the project directory and for a worktree whose record names none (W9, H2: the record cannot tell a
// detached checkout). UX wave U8c-2 (M4 decision 11): the linked worktree the agent works in and its recorded branch.
export function rowBranch(record: SessionRecord): string | null {
  if (workingWorktree(record) === null) return null;
  return branchLabel(workingBranch(record));
}

// What a lineage row says after its title: nested under its parent, the anchor's label unless the title is that already (a
// side thread is named by it); a thread or fork listed as a root, whose it is.
export function lineageCaption(record: SessionRecord, nested: boolean, parentTitle: string | null): string | null {
  const lineage = record.lineage;
  if (lineage === null) return null;
  if (!nested) return SIDE_COPY.lineage.orphan(lineage.kind, parentTitle);
  const label = lineage.kind === 'side-thread' ? (lineage.anchor?.label ?? null) : null;
  return label !== null && label !== displayTitle(record) ? label : null;
}

// A row's age, compact in the display locale (`@shared/app/date-format`): now, 2m, 2h, 3d, 1w.
export const formatAge = (ms: number): string => dateFormats().age(ms);

// A working session is "now"; otherwise the age of its last activity (P5 O7 M10: `seen` included, a remote record's;
// `listed`, its listing, which says whether it works). RW10 G3: `away`, its machine is out of reach, and nobody knows that it
// works now: its last activity then.
export function sessionAge(record: SessionRecord, digest: SessionDigest | null | undefined, now: number, seen?: number, listed?: ListedSession, away = false): string {
  if (!away && isWorking(digest, listed)) return formatAge(0);
  return formatAge(now - lastActivity(record, digest, seen));
}
/** RW10 G3: the same of a session known from its listing, and from what its machine told of it. */
export function listedAge(listed: ListedSession, digest: SessionDigest | undefined, told: Told | undefined, now: number, away: boolean): string {
  const works = digest === undefined || digest.phase === 'foreign' ? listed.state === 'busy' : isWorking(digest);
  return formatAge(!away && works ? 0 : Math.max(0, now - listedActivity(listed, told)));
}

// A waiting request shows how long its item has waited (the request preview, C7's card).
export const needsYouAge = (oldest: AttentionItem, now: number): string => formatAge(now - Date.parse(oldest.createdAt));

// E11 F2b (plan 2.4): an outcome (a failed turn, an interruption) says when it happened; anything else waits on an answer and says for how
// long ("waiting 5m").
const OUTCOMES: ReadonlySet<AttentionItem['kind']> = new Set(['error', 'interrupted']);
export const itemAge = (item: AttentionItem, now: number): string =>
  OUTCOMES.has(item.kind) ? formatAgo(Math.max(0, now - Date.parse(item.createdAt))) : `waiting ${needsYouAge(item, now)}`;
