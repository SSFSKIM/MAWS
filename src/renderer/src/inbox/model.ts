// What waits for the person and what was said to them, and how it is ordered, filed and counted
// (docs/doperpowers/specs/2026-12-25-inbox-design.md). Pure: the sidebar's row and each part of the Fleet page read the one
// array `waitingFrom` makes, so what one counts the others show.
//
// Filing has one answer. A session's project is the app's (its record's checkout, or its listing's); a message and a task
// name sminos's, which is looked up among the same projects. What no project here answers for goes by the session that said
// or asked it, and with none known, by sminos's own id where that has a name, else under "No project".
import type { AttentionItem } from '@shared/graph/attention';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { MachineRef } from '@shared/machine/ref';
import { inChatFolder } from '@shared/machine/chat-folder';
import type { InboxPlace } from '@shared/messages/model';
import type { BoardStub } from '@shared/task-board/presses';
import type { BoardTask } from '@shared/task-board/model';
import type { AttentionTone } from '@shared/attention/headings';
import { projectIdOf, type OrgIndex, type RowKey } from '../stores/org-projects';
import { CHATS, type GroupKey } from '../triage/places';

/** A project as these are filed: the app's own row, or a project only sminos has a name for. */
export type InboxProject = GroupKey | `sminos:${string}`;
export const NO_PROJECT = CHATS;

/** A place an item is on: null for this Mac. */
export type OnMac = { ref: MachineRef; name: string } | null;

interface Item {
  id: string;
  project: InboxProject;
  since: number; // when it began to wait
  count: number; // what it counts for: a sheet or another question asked, its questions; anything else, one
  mac: OnMac;
}
/** The questions that wait on one session's sheet, answered together as the sheet sends them. */
export interface QuestionsItem extends Item { kind: 'questions'; session: AppSessionId | null; sheet: string; title: string; asks: string }
/** A session stopped at something only it can settle. */
export interface StoppedItem extends Item { kind: 'stopped'; session: AppSessionId; title: string; request: string | null; says: string; heading: string; char: string; tone: AttentionTone; more: number }
/** A question a session asked by another way than its sheet, over its terminal's bridge or in a session the app runs: one
 * call, answered together. `asks`: null until it is read, and where it is none that can be answered here; the card is then
 * the line of a stopped session. */
export interface AskItem extends Omit<StoppedItem, 'kind'> { kind: 'ask'; asked: AttentionItem; asks: QuestionsAsked | null }
export type QuestionsAsked = Extract<SessionEvent, { kind: 'question.requested' }>;
/** `session`: the one that asked, where the app has it. `mark`: all there is of a task on a Mac whose tasks are not here, what it marks the session it stops with. */
export interface TaskItem extends Item { kind: 'task'; session: AppSessionId | null; task: BoardTask | null; stub: BoardStub | null; mark: AttentionItem | null; key: string; title: string; asker: string | null; blocking: boolean }
export type WaitingItem = QuestionsItem | StoppedItem | AskItem | TaskItem;

/** A session stopped at a request asks the person something, so it stands with the questions. */
export const kindOf = (item: WaitingItem): 'questions' | 'tasks' => (item.kind === 'task' ? 'tasks' : 'questions');

const holdsNothing = (item: WaitingItem): boolean => item.kind === 'task' && !item.blocking;
const rank = (item: WaitingItem): number => (item.kind !== 'task' ? 1 : item.blocking ? 0 : 2);
/** The tasks a session is stopped by, then the questions and the stopped sessions, each the longest wait first; then the tasks that hold nothing up, the newest first. */
export const byWait = (a: WaitingItem, b: WaitingItem): number => rank(a) - rank(b) || (holdsNothing(a) ? b.since - a.since : a.since - b.since) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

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

// ---- the projects of the messages -------------------------------------------------------------------------------------

export interface ProjectRow {
  key: InboxProject;
  ids: readonly string[]; // the places whose messages are filed here
  given: string | null; // the name its messages came with, for a project the app has none for
  unread: number; // of the leads and of the sessions in no team
  inside: number; // of members of teams
  lastAt: number; // its last message
}

/** Each project the sessions spoke in: those with something unread to the person first, each the last spoken first. `inside`: how many of a place's unread are members'. */
export function projectRows(told: readonly InboxPlace[], { ofPlace }: Pick<Filer, 'ofPlace'>, inside: ReadonlyMap<string, number>): ProjectRow[] {
  const rows = new Map<InboxProject, ProjectRow & { ids: string[] }>();
  for (const each of told) {
    const key = ofPlace(each);
    const members = Math.min(each.unread, inside.get(each.id) ?? 0);
    let row = rows.get(key);
    if (row === undefined) rows.set(key, (row = { key, ids: [], given: null, unread: 0, inside: 0, lastAt: 0 }));
    row.ids.push(each.id);
    row.given ??= each.name;
    row.unread += each.unread - members;
    row.inside += members;
    row.lastAt = Math.max(row.lastAt, Date.parse(each.lastAt));
  }
  return [...rows.values()].sort((a, b) => Number(b.unread > 0) - Number(a.unread > 0) || b.lastAt - a.lastAt || (a.key < b.key ? -1 : 1));
}
