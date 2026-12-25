// What the Inbox holds and how it is ordered, filed and counted (docs/doperpowers/specs/2026-12-25-inbox-design.md). Pure:
// the sidebar's row, the page's projects, its kinds and its list all read the one array `waitingItems` makes, so what one
// counts the others show.
//
// Filing has one answer. A session's project is the app's (its record's checkout, or its listing's); a message and a task
// name sminos's, which is looked up among the same projects. What no project here answers for goes by the session that said
// or asked it, and with none known, by sminos's own id where that has a name, else under "No project".
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { MachineRef } from '@shared/machine/ref';
import { inChatFolder } from '@shared/machine/chat-folder';
import type { InboxPlace } from '@shared/messages/model';
import type { BoardStub } from '@shared/task-board/presses';
import type { BoardTask } from '@shared/task-board/model';
import type { AttentionTone } from '@shared/attention/headings';
import { projectIdOf, type OrgIndex, type RowKey } from '../stores/org-projects';
import { CHATS, type GroupKey } from '../triage/places';

/** A project of the Inbox: the app's own row, or a project only sminos has a name for. */
export type InboxProject = GroupKey | `sminos:${string}`;
export const NO_PROJECT = CHATS;

/** A place an item is on: null for this Mac. */
export type OnMac = { ref: MachineRef; name: string } | null;

interface Item {
  id: string;
  project: InboxProject;
  since: number; // when it began to wait
  holds: boolean; // a session goes no further, or waits for an answer, until it is settled
  count: number; // what it counts for: a sheet, its questions; anything else, one
  mac: OnMac;
}
/** The questions that wait on one session's sheet, answered together as the sheet sends them. */
export interface QuestionsItem extends Item { kind: 'questions'; session: AppSessionId | null; sheet: string; title: string; asks: string }
/** A session stopped at something only it can settle. */
export interface StoppedItem extends Item { kind: 'stopped'; session: AppSessionId; title: string; request: string | null; says: string; heading: string; char: string; tone: AttentionTone; more: number }
/** `session`: the one that asked, where the app has it. */
export interface TaskItem extends Item { kind: 'task'; session: AppSessionId | null; task: BoardTask | null; stub: BoardStub | null; key: string; title: string; asker: string | null; blocking: boolean }
export type WaitingItem = QuestionsItem | StoppedItem | TaskItem;

/** The list's kinds. A session stopped at a request asks the person something, so it stands with the questions. */
export type Kind = 'all' | 'messages' | 'questions' | 'tasks';
export const KINDS: readonly Kind[] = ['all', 'messages', 'questions', 'tasks'];
export const kindOf = (item: WaitingItem): Exclude<Kind, 'all' | 'messages'> => (item.kind === 'task' ? 'tasks' : 'questions');

/** What holds a session up first, then the rest, each the longest wait first. */
export const byWait = (a: WaitingItem, b: WaitingItem): number => Number(b.holds) - Number(a.holds) || a.since - b.since || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export const countOf = (items: readonly WaitingItem[]): number => items.reduce((n, item) => n + item.count, 0);

// ---- filing -----------------------------------------------------------------------------------------------------------

export interface Filer {
  /** A project record's: the app's row for it, a chat's own folder being none. */
  ofRow(key: RowKey | null | undefined): InboxProject;
  /** sminos's project, by its id; `named`: the name it came with, null for none. */
  ofSminos(id: string | null, named: string | null): InboxProject;
  /** Whether a project here is sminos's. */
  knows(id: string): boolean;
  /** The messages of one place. */
  ofPlace(place: Pick<InboxPlace, 'id' | 'name' | 'folder'>): InboxProject;
}

let filing: { index: OrgIndex; filer: Filer } | null = null;
/** The same filer until a project moved. */
export function filerFor(index: OrgIndex): Filer {
  if (filing?.index !== index) filing = { index, filer: filerOf(index) };
  return filing.filer;
}

export function filerOf(index: OrgIndex): Filer {
  const bySminos = new Map<string, InboxProject>();
  const chats = new Set<RowKey>();
  const rows = new Map<ProjectId, RowKey>();
  for (const [key, records] of index.projects) {
    if (records.every((record) => inChatFolder(record.directory))) chats.add(key);
    for (const record of records) {
      rows.set(record.id, key);
      const id = projectIdOf(record, index.registry.ownIds);
      if (id !== null && !bySminos.has(id)) bySminos.set(id, chats.has(key) ? NO_PROJECT : key);
    }
  }
  for (const org of index.orgs.values()) if (org.smnsId !== null && !bySminos.has(org.smnsId)) bySminos.set(org.smnsId, org.id);
  const ofRow: Filer['ofRow'] = (key) => (key == null || chats.has(key) || !index.orgs.has(key) ? NO_PROJECT : key);
  const ofSminos: Filer['ofSminos'] = (id, named) => (id === null ? NO_PROJECT : (bySminos.get(id) ?? (named === null ? NO_PROJECT : `sminos:${id}`)));
  return { ofRow, ofSminos, knows: (id) => bySminos.has(id), ofPlace: ({ id, name, folder }) => (folder === null ? ofSminos(id, name) : ofRow(rows.get(folder))) };
}

// ---- the projects at the left -----------------------------------------------------------------------------------------

export interface ProjectRow {
  key: InboxProject;
  ids: readonly string[]; // the places whose messages are filed here
  given: string | null; // the name its messages or tasks came with, for a project the app has none for
  waiting: number;
  unread: number;
  lastAt: number | null; // its last message; null: it has none
  stamp: string; // moves with its messages
}

/** Each project with something in it: those with something waiting or unread first, each the last spoken first. */
export function projectRows(items: readonly WaitingItem[], told: readonly InboxPlace[], { ofPlace }: Filer): ProjectRow[] {
  const rows = new Map<InboxProject, ProjectRow & { ids: string[] }>();
  const rowOf = (key: InboxProject) => {
    let row = rows.get(key);
    if (row === undefined) rows.set(key, (row = { key, ids: [], given: null, waiting: 0, unread: 0, lastAt: null, stamp: '' }));
    return row;
  };
  for (const each of told) {
    const { id, name, unread, lastAt, stamp } = each;
    const row = rowOf(ofPlace(each));
    row.ids.push(id);
    row.given ??= name;
    row.unread += unread;
    row.lastAt = Math.max(row.lastAt ?? 0, Date.parse(lastAt));
    row.stamp += `${stamp}\n`;
  }
  for (const item of items) {
    const row = rowOf(item.project);
    row.waiting += item.count;
    if (item.kind === 'task') row.given ??= item.task?.project_name ?? null;
  }
  const since = new Map<InboxProject, number>();
  for (const item of items) since.set(item.project, Math.max(since.get(item.project) ?? 0, item.since));
  const last = (row: ProjectRow) => row.lastAt ?? since.get(row.key) ?? 0;
  const owes = (row: ProjectRow) => row.waiting + row.unread > 0;
  return [...rows.values()].sort((a, b) => Number(owes(b)) - Number(owes(a)) || last(b) - last(a) || (a.key < b.key ? -1 : 1));
}

// ---- the list under the person's eyes -----------------------------------------------------------------------------------

/** An item as the list draws it: `settled`, it waits no more, and stands where it was until it is out of sight. */
export interface Standing { item: WaitingItem; settled: boolean }

/**
 * The list after a change. Nothing already there moves: what waits no more keeps its place while it is in sight (`seen`),
 * and what has come takes its place by the order, but never above what the person is typing in (`typing`).
 */
export function stand(before: readonly Standing[], now: readonly WaitingItem[], { seen, typing }: { seen: ReadonlySet<string>; typing: string | null }): Standing[] {
  const waiting = new Map(now.map((item) => [item.id, item]));
  const list = before.flatMap(({ item }): Standing[] => {
    const as = waiting.get(item.id);
    waiting.delete(item.id);
    return as !== undefined ? [{ item: as, settled: false }] : seen.has(item.id) || typing === item.id ? [{ item, settled: true }] : [];
  });
  for (const item of [...waiting.values()].sort(byWait)) {
    const typedAt = typing === null ? -1 : list.findIndex((entry) => entry.item.id === typing);
    const at = list.findIndex((entry, i) => i > typedAt && byWait(item, entry.item) < 0);
    list.splice(at === -1 ? list.length : at, 0, { item, settled: false });
  }
  return list;
}
