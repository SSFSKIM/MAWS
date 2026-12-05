// The task board's named text (the Task Board's B7c, MAWS issue 1055; the seam agreed with ux-wave): a provider of files'
// named paths (../files/named.ts, `NamedTextProvider`), so a file outside a session's folders that the session linked
// on the board is admitted for it as one its own text in its transcript links is: a hit counts as that text's does
// (`counted`), and admits what such a link admits, an edit included (U6e). For a session S it holds the bodies of the tasks
// S asked, S's own comments on any task and the notes of S's withdrawals, open tasks and closed alike, each with S's
// working folder as the base of a relative link. Who wrote what is the board's own record (a task's askers, a comment's
// author, a person's comment never S's), matched here against S's engine sessions: its record's, and the ones its
// conversation went on from (board 940's `continuedFrom`); nothing the window sends takes part.
//
// It runs nothing. The open tasks are the watch's held snapshot (./watch.ts), taken at each of its reads. The closed ones
// are those the reads a window made said were closed, handed here by ./register.ts: a closed list (`taskBoard.closed`)
// and a task's own read (`taskBoard.task`), as a closed card's link is pressed only on a card a window drew from one of
// them. They are kept by task, each at the latest revision read of it. A task an open read lists at that revision or
// later is no longer a closed one, and its closed copy goes: a reopened task's body, revised, is the one that counts.
// One that leaves the closed list (pruned after its days) keeps what it said, as a transcript keeps what was written. A
// read that failed changes nothing; a snapshot the watch could not read holds nothing, closed tasks included.
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import { workingFolder } from '@shared/sessions/working-folder';
import type { BoardRead, BoardSnapshot, BoardTask, TaskRead } from '@shared/task-board/model';
import type { NamedText, NamedTextProvider } from '../files/named';
import type { BoardWatch } from './watch';

export interface TaskTextsDeps {
  watch: Pick<BoardWatch, 'snapshot' | 'onRead'>;
  // the daemon's record of an app session, null where it holds none
  session(appSessionId: AppSessionId): Pick<SessionRecord, 'engineSessionId' | 'continuedFrom' | 'directory' | 'worktree' | 'launchFolder' | 'agentFolder'> | null;
}

export interface TaskTexts extends NamedTextProvider {
  takeClosed(read: BoardRead): void; // a closed list a window read
  takeTask(read: TaskRead): void; // a task a window read
  stop(): void;
}

// A text of the board and the engine sessions that wrote it
interface Written {
  by: readonly string[];
  text: string;
}

// A task's texts by who wrote them: its body and its withdrawals' notes, its askers'; each comment, its author's, none a
// person's
function writtenOf(task: BoardTask): Written[] {
  const askers = task.askers.map((asker) => asker.session);
  const out: Written[] = [];
  if (task.body !== '') out.push({ by: askers, text: task.body });
  for (const comment of task.comments) if (comment.by !== 'human') out.push({ by: [comment.by.session], text: comment.text });
  if (task.closed?.how === 'withdrawn' && task.closed.text !== '') out.push({ by: askers, text: task.closed.text });
  for (const reopen of task.reopens ?? []) if (reopen.was.how === 'withdrawn' && reopen.was.text !== '') out.push({ by: askers, text: reopen.was.text });
  return out;
}

export function createTaskTexts(deps: TaskTextsDeps): TaskTexts {
  let open: Written[] = [];
  const closed = new Map<string, { revision: number; written: Written[] }>(); // by task
  let seq: number | null = null; // the board's `seq` the open texts are of
  let stopped = false;

  function take(snapshot: BoardSnapshot | null): void {
    if (stopped) return;
    if (snapshot === null) {
      open = [];
      closed.clear();
      seq = null;
      return;
    }
    for (const task of snapshot.tasks) if ((closed.get(task.id)?.revision ?? Infinity) <= task.revision) closed.delete(task.id);
    if (snapshot.seq === seq) return; // a read that found nothing written
    seq = snapshot.seq;
    open = snapshot.tasks.flatMap(writtenOf);
  }

  // A closed task as a window read it, kept unless a later revision of it is held
  function takeClosedTask(task: BoardTask): void {
    if ((closed.get(task.id)?.revision ?? -1) > task.revision) return;
    closed.set(task.id, { revision: task.revision, written: writtenOf(task) });
  }

  const off = deps.watch.onRead(take);
  take(deps.watch.snapshot());

  return {
    name: 'task board',
    texts(appSessionId) {
      if (stopped) return Promise.resolve([]);
      const record = deps.session(appSessionId);
      if (record === null) return Promise.resolve(null);
      const sessions = new Set<string>([...(record.continuedFrom ?? []), ...(record.engineSessionId === null ? [] : [record.engineSessionId])]);
      const base = workingFolder(record).path;
      const texts: NamedText[] = [...open, ...[...closed.values()].flatMap((task) => task.written)].filter((written) => written.by.some((session) => sessions.has(session))).map((written) => ({ text: written.text, base: base.startsWith('/') ? base : null }));
      return Promise.resolve(texts);
    },
    takeClosed(read) {
      if (!stopped && read.ok) read.board.tasks.forEach(takeClosedTask);
    },
    takeTask(read) {
      if (!stopped && read.ok && read.task !== null && read.task.closed !== null) takeClosedTask(read.task); // an open one is the watch's
    },
    stop() {
      stopped = true;
      open = [];
      closed.clear();
      off();
    },
  };
}
