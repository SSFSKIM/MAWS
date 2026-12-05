// The task board's named text (the Task Board's B7c, MAWS issue 1055; the seam agreed with ux-wave): a provider of files'
// named paths (../files/named.ts, `NamedTextProvider`), so a file outside a session's folders that the session linked
// on the board opens read-only for it as one its transcript links does. For a session S it holds the bodies of the tasks
// S asked, S's own comments on any task and the notes of S's withdrawals, open tasks and closed alike, each with S's
// working folder as the base of a relative link. Who wrote what is the board's own record (a task's askers, a comment's
// author, a person's comment never S's), matched here against S's engine sessions: its record's, and the ones its
// conversation went on from (board 940's `continuedFrom`); nothing the window sends takes part.
//
// No check runs sminos. The open tasks are the watch's held snapshot (./watch.ts), taken at each of its reads; the closed
// ones are one `sminos task list --closed --json` (the service's `closed`) for each change of the board's `seq`, read from
// the watch's listener, never from a check, one at a time, a change during it owing one more; until it answers, the
// closed tasks read before stand. A snapshot the watch could not read holds nothing; a closed read that failed holds no
// closed task until the next change.
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import { workingFolder } from '@shared/sessions/working-folder';
import type { BoardRead, BoardSnapshot, BoardTask } from '@shared/task-board/model';
import type { NamedText, NamedTextProvider } from '../files/named';
import type { BoardWatch } from './watch';

export interface TaskTextsDeps {
  watch: Pick<BoardWatch, 'snapshot' | 'onRead'>;
  closed(): Promise<BoardRead>; // the service's `sminos task list --closed --json`
  // the daemon's record of an app session, null where it holds none
  session(appSessionId: AppSessionId): Pick<SessionRecord, 'engineSessionId' | 'continuedFrom' | 'directory' | 'worktree' | 'launchFolder' | 'agentFolder'> | null;
}

export interface TaskTexts extends NamedTextProvider {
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
  let closed: Written[] = [];
  let seq: number | null = null; // the board's `seq` the texts are of
  let reading = false;
  let owed = false;
  let stopped = false;

  // The closed tasks, read once for the change of `seq` that asked; a change during the read owes one more
  async function readClosed(): Promise<void> {
    if (reading) {
      owed = true;
      return;
    }
    reading = true;
    try {
      do {
        owed = false;
        const asked = seq;
        const read = await deps.closed().catch((): null => null);
        if (stopped) return;
        if (asked === seq) closed = read?.ok === true ? read.board.tasks.flatMap(writtenOf) : [];
      } while (owed && !stopped);
    } finally {
      reading = false;
    }
  }

  function take(snapshot: BoardSnapshot | null): void {
    if (stopped) return;
    if (snapshot === null) {
      open = [];
      closed = [];
      seq = null;
      return;
    }
    if (snapshot.seq === seq) return; // a read that found nothing written
    seq = snapshot.seq;
    open = snapshot.tasks.flatMap(writtenOf);
    void readClosed(); // the closed tasks read before stand until this read replaces them
  }

  const off = deps.watch.onRead(take);
  take(deps.watch.snapshot());

  return {
    name: 'task board',
    texts(appSessionId) {
      if (stopped) return Promise.resolve([]);
      const record = deps.session(appSessionId);
      if (record === null) return Promise.resolve(null);
      const sessions = new Set([...(record.continuedFrom ?? []), ...(record.engineSessionId === null ? [] : [record.engineSessionId])]);
      const base = workingFolder(record).path;
      const texts: NamedText[] = [...open, ...closed].filter((written) => written.by.some((session) => sessions.has(session))).map((written) => ({ text: written.text, base: base.startsWith('/') ? base : null }));
      return Promise.resolve(texts);
    },
    stop() {
      stopped = true;
      open = [];
      closed = [];
      off();
    },
  };
}
