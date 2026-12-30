// What waits for the person, as one store (docs/doperpowers/specs/2026-12-25-inbox-design.md): the sidebar's row, the
// page's projects and its list read this array and nothing else, so what is counted is what is shown. It is made from the
// stores that hold each kind, anew only when one of them moved, and an item that came out the same is the same object:
// most of what moves in a window (a transcript that grows) changes nothing here, and then nothing is told.
//
// - The questions of a sheet, from the attention items the sheet's own service makes; one of a session the app has no
//   record of, from its sheet's summary.
// - The board's open tasks, this Mac's and the other Macs' as their copies have them, less those put off to a later day and
//   those a press under way already closed. Of a Mac whose tasks are not here, those that stop a session, by the mark each
//   puts on it: a task is never among what a session asks.
// - The sessions the sidebar has as blocked, by whatever holds them that is neither of the two, a question asked by
//   another way than the sheet an item of its own, read here once for its questions: one the person put away
//   with what it waited for is not among them until it comes back, as in the sidebar.
import { create } from 'zustand';
import { isBoardItem, taskOfItem } from '@shared/attention/board-item';
import { headingOf } from '@shared/attention/headings';
import { isActionable, waits } from '@shared/attention/kinds';
import { questionOfItem } from '@shared/attention/sheet-item';
import { askedOnce } from '@shared/attention/waiting';
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId } from '@shared/graph/ids';
import { isAddress, machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { boardCounts } from '@shared/task-board/counts';
import type { BoardTask } from '@shared/task-board/model';
import { awaited, taskKey } from '@shared/task-board/presses';
import { ipc } from '../ipc/client';
import { displayTitle, listedTitle } from '../sessions/title';
import { incarnationOf, isGreyed, useAttention, type AttentionState } from '../stores/attention';
import { machineName, selectOrgIndex } from '../stores/org-projects';
import { useMachines } from '../stores/machines';
import { sameValue } from '../stores/same';
import { useSessions, type SessionsState } from '../stores/sessions';
import { sheetKey, useSheets, type SheetsState } from '../stores/sheet';
import { boardOnOf, useTaskBoard, type TaskBoardState } from '../stores/task-board';
import { useOtherMacs, type OtherMacs } from '../task-board-app/other-macs';
import { sessionOfEngine } from '../task-board-app/host';
import { askerName } from '../task-board/words';
import { inputOf, placesStore, type Places } from '../triage/places';
import { INBOX } from './copy';
import { byWait, filerFor, type Filer, type InboxProject, type OnMac, type StoppedItem, type TaskItem, type WaitingItem } from './model';

/** Requests only a Mac that is offline could take: on no list and in no count, and said in one line. */
export interface Away { ref: MachineRef; mac: string; n: number }
/** A task's project: the one it was assigned in, else its session's. Null, one whose words did not come here, names neither. */
export type TaskFiler = (task: BoardTask | null, on: MachineRef) => InboxProject;
export interface InboxWaiting { items: readonly WaitingItem[]; away: readonly Away[]; filer: Filer; ofTask: TaskFiler }
/** `reported`: the machines whose word these items are of, as the attention store had it when they were read. */
export interface InboxRead extends InboxWaiting { reported: ReadonlySet<MachineRef> | null }

export interface Sources {
  local: MachineRef;
  attention: Pick<AttentionState, 'bySession' | 'greyed' | 'answerable' | 'requests'>;
  sessions: SessionsState;
  board: Pick<TaskBoardState, 'state' | 'open'>;
  others: Pick<OtherMacs, 'macs'>;
  sheets: Pick<SheetsState, 'summaries'>;
  places: Places;
  machines: ReadonlyMap<MachineRef, { name: string }>;
  waitsOf(id: AppSessionId): readonly { id: string; at: string }[]; // a session's waits, by the sidebar's rule
}

const ms = (at: string): number => {
  const time = Date.parse(at);
  return Number.isNaN(time) ? 0 : time;
};

/** A session's requests that no sheet and no board has. A question on the sheet that also came another way is the sheet's. */
export function onlyInSession(items: readonly AttentionItem[], isListed: (item: AttentionItem) => boolean): AttentionItem[] {
  const open = items.filter((item) => waits(item) && isActionable(item) && item.kind !== 'error' && item.kind !== 'essential_unread');
  const own = open.filter((item) => questionOfItem(item.id) === null && !isListed(item));
  const apart = new Set<string>();
  for (const item of own) {
    // asked over the bridge and in the terminal's dialog, it joins its place on the sheet
    const others = open.filter((other) => questionOfItem(other.id) !== null);
    if (others.length === 0) break;
    const joined = askedOnce([item, ...others]);
    if (joined.length <= others.length) for (const one of own) if (one === item || (one.kind === 'question' && one.summary === item.summary)) apart.add(one.id);
  }
  return askedOnce(own.filter((item) => !apart.has(item.id))).sort((a, b) => ms(a.createdAt) - ms(b.createdAt));
}

// A question that came to the app as a request, which its card can answer once it is read (`attention.request`)
const isQuestion = (item: AttentionItem): boolean => (item.kind === 'question' || item.kind === 'async_input') && item.request.requestId !== null;
const requestOf = (item: AttentionItem): Pick<StoppedItem, 'since' | 'request' | 'says' | 'heading' | 'char' | 'tone'> => {
  const { text, char, tone } = headingOf(item);
  return { since: ms(item.createdAt), request: item.id, says: item.summary, heading: text, char, tone };
};

/** A session's project, as the sidebar files it. */
function projectOfSession(id: AppSessionId, sessions: SessionsState, local: MachineRef): InboxProject {
  const index = selectOrgIndex(sessions, local);
  const filer = filerFor(index);
  const record = sessions.records.get(id);
  const listed = sessions.listed.get(id);
  const project = record?.projectId == null ? undefined : sessions.projects.get(record.projectId);
  const here = !isAddress(id) || machineOf(id) === local;
  if (listed?.orgKey != null && (!here || project === undefined)) return filer.ofRow(listed.orgKey);
  return filer.ofRow(project === undefined ? null : index.keyOf(project));
}

const taskFiler = (sessions: SessionsState, local: MachineRef, filer: Filer): TaskFiler => (task, on) => {
  if (task === null) return filer.ofRow(null);
  if (task.project !== null && filer.knows(task.project)) return filer.ofSminos(task.project, null);
  const session = sessionOfEngine(task.target.session, sessions.records, on);
  return session === null ? filer.ofSminos(task.project, task.project_name ?? null) : projectOfSession(session, sessions, local);
};

export function waitingFrom({ local, attention, sessions, board, others, sheets, places, machines, waitsOf }: Sources): InboxWaiting {
  const index = selectOrgIndex(sessions, local);
  const filer = filerFor(index);
  const ofTask = taskFiler(sessions, local, filer);
  const items: WaitingItem[] = [];
  const away = new Map<MachineRef, number>();
  const refOf = (id: string): MachineRef => (isAddress(id) ? machineOf(id) : local);
  const onMac = (ref: MachineRef): OnMac => (ref === local ? null : { ref, name: machineName(machines, ref, local) });
  const titleOf = (id: AppSessionId): string => {
    const record = sessions.records.get(id);
    const listed = sessions.listed.get(id);
    return record !== undefined ? displayTitle(record) : listed !== undefined ? listedTitle(listed) : INBOX.session;
  };
  // under its block on the page: also where the person put it, and another Mac's of no project under that Mac
  const projectOf = (id: AppSessionId): InboxProject => places.of.get(id)?.group ?? projectOfSession(id, sessions, local);

  // ---- the questions on the sheets
  for (const [id, waiting] of attention.bySession) {
    if (sessions.records.get(id)?.archived === true || sessions.listed.get(id)?.mine === false) continue;
    const bySheet = new Map<string, AttentionItem[]>();
    for (const item of waiting) {
      const question = waits(item) ? questionOfItem(item.id) : null;
      if (question === null) continue;
      if (isGreyed(attention, item)) away.set(refOf(id), (away.get(refOf(id)) ?? 0) + 1);
      else bySheet.set(question.session, [...(bySheet.get(question.session) ?? []), item]);
    }
    for (const [session, asked] of bySheet) {
      const first = asked.reduce((a, b) => (ms(b.createdAt) < ms(a.createdAt) ? b : a));
      items.push({ kind: 'questions', id: `sheet:${sheetKey(refOf(id), session, local)}`, project: projectOf(id), since: ms(first.createdAt), count: asked.length, mac: onMac(refOf(id)), session: id, sheet: sheetKey(refOf(id), session, local), title: titleOf(id), asks: first.summary });
    }
  }
  for (const summary of sheets.summaries.values()) {
    if (summary.appSessionId !== null || summary.open === 0 || summary.movedTo !== undefined) continue;
    items.push({ kind: 'questions', id: `sheet:${summary.session}`, project: filer.ofRow(null), since: ms(summary.oldestAskedAt ?? ''), count: summary.open, mac: null, session: null, sheet: summary.session, title: summary.title ?? INBOX.session, asks: '' });
  }

  // ---- the tasks
  // sminos has a name for a session that joined a project; any other is called what the sidebar calls it
  const askerOf = (task: BoardTask, ref: MachineRef): Pick<TaskItem, 'session' | 'asker'> => {
    const [{ session: engine, alias }] = task.askers as [BoardTask['askers'][number]];
    const session = sessionOfEngine(engine, sessions.records, ref);
    return { session, asker: alias === null && session !== null ? titleOf(session) : askerName(task) };
  };
  const addTasks = (tasks: readonly BoardTask[], ref: MachineRef, closing: ReadonlySet<string>) => {
    for (const task of tasks) {
      if (boardCounts([task], closing).open === 0) continue;
      const key = taskKey(ref === local ? null : ref, task.id);
      items.push({ kind: 'task', id: `task:${key}`, project: ofTask(task, ref), since: ms(task.createdAt), count: 1, mac: onMac(ref), task, stub: null, mark: null, key, title: task.title, ...askerOf(task, ref), blocking: task.class === 'blocking' });
    }
  };
  if (boardOnOf(board)) addTasks(board.open, local, new Set());
  const onBoards = new Set<string>([local]); // the Macs whose tasks are here
  for (const mac of others.macs) {
    if (!mac.copy.on || mac.copy.gone || mac.loading) continue;
    const ref = mac.ref as MachineRef;
    onBoards.add(ref);
    const tasks = mac.read.board.ok ? mac.read.board.board.tasks : [];
    addTasks(tasks, ref, awaited(mac.presses, tasks));
    for (const stub of mac.read.stubs) {
      if (!stub.blocking && stub.state !== 'open') continue;
      const key = taskKey(ref, stub.id);
      items.push({ kind: 'task', id: `task:${key}`, project: ofTask(null, ref), since: 0, count: 1, mac: { ref, name: mac.name }, session: null, task: null, stub, mark: null, key, title: stub.title, asker: null, blocking: stub.blocking });
    }
  }
  for (const [id, waiting] of attention.bySession) {
    const ref = refOf(id);
    if (onBoards.has(ref) || sessions.records.get(id)?.archived === true || sessions.listed.get(id)?.mine === false) continue;
    for (const mark of waiting) {
      const task = waits(mark) ? taskOfItem(mark.id) : null;
      if (task === null) continue;
      const key = taskKey(ref, task);
      items.push({ kind: 'task', id: `task:${key}`, project: projectOf(id), since: ms(mark.createdAt), count: 1, mac: onMac(ref), session: id, task: null, stub: null, mark, key, title: mark.summary, asker: titleOf(id), blocking: true });
    }
  }

  // ---- the sessions that are stopped
  for (const [id, { inAttention, placed }] of places.of) {
    if (!inAttention || placed.place !== 'attention' || placed.why !== 'blocked') continue;
    const ref = refOf(id);
    const waiting = attention.bySession.get(id) ?? [];
    const asks = onlyInSession(waiting, (item) => isBoardItem(item.id));
    const [first] = asks;
    if (first === undefined) {
      const own = waitsOf(id).filter((wait) => /^(?:held|blocked|listed):/.test(wait.id));
      if (own.length === 0) continue;
      items.push({ ...stopOf(id), since: Math.min(...own.map((wait) => ms(wait.at))) || (placed.since ?? 0), request: null, says: INBOX.inTerminal, heading: INBOX.waits, char: '◐', tone: 'warning', more: 0 });
      continue;
    }
    const answerable = asks.filter((item) => !isGreyed(attention, item));
    if (answerable.length < asks.length) away.set(ref, (away.get(ref) ?? 0) + asks.length - answerable.length);
    // answered as its list has it, by which the store knows it: one that was joined with another has the older one's time here
    for (const asked of answerable.filter(isQuestion)) {
      const read = attention.requests.get(asked.id) ?? null;
      const questions = read?.kind === 'question.requested' && read.questions.length > 0 ? read : null;
      const original = waiting.find((one) => one.id === asked.id)!;
      items.push({ ...stopOf(id), ...requestOf(asked), kind: 'ask', id: `ask:${incarnationOf(original)}`, count: questions?.questions.length ?? 1, more: 0, asked: original, asks: questions });
    }
    const others = answerable.filter((item) => !isQuestion(item));
    if (others[0] !== undefined) items.push({ ...stopOf(id), ...requestOf(others[0]), more: others.length - 1 });
  }
  function stopOf(id: AppSessionId): Pick<StoppedItem, 'kind' | 'id' | 'project' | 'count' | 'mac' | 'session' | 'title'> {
    return { kind: 'stopped', id: `stopped:${id}`, project: projectOf(id), count: 1, mac: onMac(refOf(id)), session: id, title: titleOf(id) };
  }

  return { items: items.sort(byWait), away: [...away].map(([ref, n]) => ({ ref, mac: machineName(machines, ref, local), n })), filer, ofTask };
}

const EMPTY: InboxRead = { reported: null, items: [], away: [], filer: { ofRow: () => 'chats', ofSminos: () => 'chats', knows: () => false, ofPlace: () => 'chats' }, ofTask: () => 'chats' };
export const useInboxWaiting = create<InboxRead>()(() => EMPTY);

const SETTLE_MS = 80; // several stores move for one event: they are read once

// All that a filing reads: the projects, and of each session which it is to the engine and to a task that names it, and where
// it stands. A session has no engine id at first, and another after a /clear.
const filedBy = (sessions: SessionsState): unknown[] => [
  sessions.projects,
  sessions.registry,
  ...[...sessions.records].flatMap(([id, { engineSessionId, continuedFrom, projectId }]) => [id, engineSessionId, continuedFrom?.length, projectId]),
  ...[...sessions.listed].flatMap(([id, { orgKey }]) => [id, orgKey]),
];

/** Follows the stores for the window's life. */
export function connectInboxWaiting(local: MachineRef = ipc.localMachine): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inputs: readonly unknown[] = [];
  let known = new Set<AppSessionId>(); // the sessions the last reading named: another's record moving changes nothing
  const read = () => {
    timer = null;
    const [attention, sessions, board, others, sheets, places, { machines }] = [useAttention.getState(), useSessions.getState(), useTaskBoard.getState(), useOtherMacs.getState(), useSheets.getState(), placesStore.getState(), useMachines.getState()] as const;
    const about = [...known].flatMap((id) => [sessions.records.get(id)?.title, sessions.records.get(id)?.projectId, sessions.records.get(id)?.archived, sessions.listed.get(id), places.of.get(id)?.group]);
    const blocked = [...places.of.values()].flatMap(({ id, inAttention, placed }) => (inAttention && placed.place === 'attention' && placed.why === 'blocked' ? [id, placed.since] : [])); // the map is a new one with each transcript's growth
    const now = [...blocked, attention.bySession, attention.greyed, attention.answerable, attention.requests, attention.reported, ...filedBy(sessions), board.state, board.open, others.macs, sheets.summaries, machines, ...about];
    if (now.length === inputs.length && now.every((value, i) => value === inputs[i])) return;
    inputs = now;
    const held = useInboxWaiting.getState();
    const next = waitingFrom({ local, attention, sessions, board, others, sheets, places, machines, waitsOf: (id) => inputOf(id)?.waits ?? [] });
    known = new Set(next.items.flatMap((item) => (item.session === null ? [] : [item.session])));
    for (const item of next.items) if (item.kind === 'ask' && !attention.requests.has(item.asked.id)) void useAttention.getState().loadRequest(ipc, item.asked);
    const before = new Map(held.items.map((item) => [item.id, item]));
    const items = next.items.map((item) => (sameValue(before.get(item.id), item) ? before.get(item.id)! : item));
    const same = items.length === held.items.length && items.every((item, i) => item === held.items[i]);
    const filed = projectsMoved(sessions);
    if (!same || filed || held.reported !== attention.reported || !sameValue(held.away, next.away)) useInboxWaiting.setState({ reported: attention.reported, items: same ? held.items : items, away: sameValue(held.away, next.away) ? held.away : next.away, filer: filed ? next.filer : held.filer, ofTask: filed ? next.ofTask : held.ofTask });
  };
  let projects: readonly unknown[] = [];
  const projectsMoved = (sessions: SessionsState): boolean => {
    const now = filedBy(sessions);
    const moved = now.length !== projects.length || now.some((value, i) => value !== projects[i]);
    projects = now;
    return moved;
  };
  const soon = () => void (timer ??= setTimeout(read, SETTLE_MS));
  const offs = [useAttention, useSessions, useTaskBoard, useOtherMacs, useSheets, useMachines].map((store) => (store as { subscribe(listener: () => void): () => void }).subscribe(soon));
  offs.push(placesStore.subscribe(soon));
  read();
  return () => {
    for (const off of offs) off();
    if (timer !== null) clearTimeout(timer);
    useInboxWaiting.setState(EMPTY);
  };
}
