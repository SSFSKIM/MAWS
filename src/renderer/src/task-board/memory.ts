// What a surface holds of the board between renders (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §13;
// P11, P12, P13): kept outside the components and handed to them, with every change made by these pure functions, so
// every surface draws and sends alike. Nothing of it is stored in a browser (P11): a reload forgets an unanswered act
// and an unsent note.
//
// An act is a press of Done, Decline or Comment: its line is built from the task as the card shows it (its revision),
// the one field's note and the wake the card showed, under a key the host minted at the press, and is held pending
// under that key until the door answers. A press of Reopen on a closed card (the Task Board's B6, §28) is an act too:
// its line names the revision the card shows and carries the note as its reason, and no wake. No answer, `busy` or `failed`: the same line is offered again, the same bytes
// under the same key, which the door makes the same act. A verdict ends it, and a new press is a new act under a new
// key. A `seen` goes for a deliberate act of the person's on the card, never for an address (P13), and once a viewing:
// a viewing begins when the person chooses the card (a row's press, or an address that opens it), which the component
// says with `viewing`, and what calls `opened` is the component's to say too. Beginning a viewing writes nothing.
import type { AttachedStageResult } from '@shared/attached-files/host';
import type { AttachedCheck } from '@shared/attached-files/stage';
import type { AttachedKind } from '@shared/attached-files/kinds';
import { commentLine, declineLine, doneLine, reopenLine, seenLine, type LineFile } from '@shared/task-board/lines';
import type { BoardActLine, BoardActResult, BoardFile, BoardFileMissing, BoardReopenVerdict, BoardTask, BoardVerdict } from '@shared/task-board/model';

export type DraftRefusal = 'kind' | 'too-large' | 'full' | 'failed';
export type DraftFile =
  | { ref: string; name: string; kind: AttachedKind; state: 'attaching' }
  | { ref: string; name: string; kind: AttachedKind; state: 'staged'; file: BoardFile }
  | { ref: string; name: string; kind: AttachedKind | null; state: 'refused'; why: DraftRefusal };
export const DRAFT_FILES_MAX = 8;
export type FileAct = 'done' | 'decline' | 'comment';

export interface TaskMemory {
  note: string; // the one field's text (K8): on a closed card, the reason for a Reopen (B6's K26)
  wake: boolean | null; // the box as the person left it, null while untouched
  files: readonly DraftFile[];
  queued: { act: FileAct; key: string; refs: readonly string[] } | null;
  pending: { key: string; line: BoardActLine; state: 'sending' | 'not-sent' | 'held' } | null;
  verdict: BoardVerdict | BoardReopenVerdict | BoardFileMissing | null; // what the door answered the last act, to be read
  seen: number | null; // the seq a `seen` was sent for in this viewing (P13), null while this viewing has sent none
}

export interface BoardMemory {
  tasks: Readonly<Record<string, TaskMemory>>;
  second: readonly { task: string; state: 'done' | 'declined' | 'withdrawn' | 'open' }[]; // K15's notes, an act that came second (B6's K28: a Reopen of a task already open)
}

export const EMPTY_TASK_MEMORY: TaskMemory = { note: '', wake: null, files: [], queued: null, pending: null, verdict: null, seen: null };
export const EMPTY_BOARD_MEMORY: BoardMemory = { tasks: {}, second: [] };

/** A task's memory, or an untouched one. */
export const taskMemory = (memory: BoardMemory, task: string): TaskMemory => memory.tasks[task] ?? EMPTY_TASK_MEMORY;

const withTask = (memory: BoardMemory, task: string, changes: Partial<TaskMemory>): BoardMemory => ({ ...memory, tasks: { ...memory.tasks, [task]: { ...taskMemory(memory, task), ...changes } } });

/**
 * The wake choice (P12, K9), whole: `box` is the checkbox as drawn (null: none), `wake` what a line carries. A box is
 * drawn for an asker that is stopped and that this Mac would wake (sminos's `woken`, a thread to wake and a project
 * whose notice would wake it, as the door's table reads it), and for a MAWS-run asker whose process is gone where the
 * surface's host says MAWS wakes one; ticked on a blocking task and clear on any other until the person moves it.
 * Where no box is drawn the line carries null, there being nothing to choose (running, held, ended, unknown, threadless,
 * gone in a terminal), but for a MAWS-run asker that is gone where MAWS does not wake: `false`, so the outcome stores
 * the card's "next opened" and no later reader starts that session for it.
 */
export function wakeChoice(task: BoardTask, memory: TaskMemory | undefined, wakesMawsSessions: boolean): { box: boolean | null; wake: boolean | null } {
  const { target } = task;
  const box = () => {
    const ticked = memory?.wake ?? task.class === 'blocking';
    return { box: ticked, wake: ticked };
  };
  if (target.runner === 'maws' && target.state === 'gone') return wakesMawsSessions ? box() : { box: null, wake: false };
  if (target.state === 'stopped' && target.wake === 'woken' && target.thread !== null && target.project !== null) return box();
  return { box: null, wake: null };
}

/**
 * A press of an act on the task as the card shows it: its line, under the key the host minted, and the memory with the
 * line pending. A task with a line pending is offered that line again as it was pressed, whatever the card has become.
 * A reopen carries no wake, there being nobody to wake (B6's W2): `wake` is not read for it.
 */
export function press(memory: BoardMemory, task: BoardTask, act: 'done' | 'decline' | 'comment' | 'reopen', key: string, wake: boolean | null): { memory: BoardMemory; line: BoardActLine } {
  const kept = taskMemory(memory, task.id);
  if (kept.pending !== null) return { memory: withTask(memory, task.id, { pending: { ...kept.pending, state: 'sending' } }), line: kept.pending.line };
  const fields = { key, task: task.id, text: kept.note, wake };
  const line =
    act === 'reopen'
      ? reopenLine({ key, task: task.id, revision: task.revision, text: kept.note })
      : act === 'done'
        ? doneLine({ ...fields, revision: task.revision })
        : act === 'decline'
          ? declineLine({ ...fields, revision: task.revision })
          : commentLine(fields);
  return { memory: withTask(memory, task.id, { pending: { key, line, state: 'sending' }, verdict: null }), line };
}

/** The door's verdict for a key in an answered call: among the verdicts, or a reopen's in `reopened` (B6's W12). */
export function verdictFor(result: BoardActResult, key: string): BoardVerdict | BoardReopenVerdict | undefined {
  if (!result.ok) return undefined;
  return result.verdicts.find((candidate) => candidate.key === key) ?? result.reopened?.find((candidate) => candidate.key === key);
}

/**
 * What the door's answer for a pending act leaves (K12, K15). Applied: the note and the pending act go, the verdict
 * stays to be read. Stale, closed, unknown, refused: the pending act goes, the note and the verdict stay, and a
 * `closed` adds K15's note; so does a reopen's `open` (B6's K28), the task being open already. No verdict for the key
 * (busy, failed, nothing of it heard): the act reads `not-sent` under the same key, to be offered again. A call refused
 * whole (`refused`): the door will never take that line, so it goes with no verdict, and the note stays for a new press.
 */
export function answered(memory: BoardMemory, key: string, result: BoardActResult): BoardMemory {
  const task = Object.keys(memory.tasks).find((id) => memory.tasks[id]!.pending?.key === key);
  if (task === undefined) return memory;
  const { pending } = memory.tasks[task]!;
  if (!result.ok) return result.why === 'refused' ? withTask(memory, task, { pending: null }) : withTask(memory, task, { pending: { ...pending!, state: 'not-sent' } });
  const verdict = verdictFor(result, key);
  if (verdict === undefined) return withTask(memory, task, { pending: { ...pending!, state: 'not-sent' } });
  if (verdict.verdict === 'applied') return withTask(memory, task, { note: '', pending: null, verdict });
  const next = withTask(memory, task, { pending: null, verdict });
  const second = verdict.verdict === 'open' ? 'open' : verdict.verdict === 'closed' && (verdict.state === 'done' || verdict.state === 'declined' || verdict.state === 'withdrawn') ? verdict.state : null;
  if (second === null) return next;
  return { ...next, second: [...next.second.filter((entry) => entry.task !== task), { task, state: second }] };
}

/** The pending act that was not sent, offered again as the same line under the same key (P11); null where none waits. */
export function again(memory: BoardMemory, task: string): { memory: BoardMemory; line: BoardActLine } | null {
  const { pending } = taskMemory(memory, task);
  if (pending === null || pending.state !== 'not-sent') return null;
  return { memory: withTask(memory, task, { pending: { ...pending, state: 'sending' } }), line: pending.line };
}

/** A viewing of the task's card begins: the person chose it (a row's press, or an address that opens it). Writes nothing. */
export const viewing = (memory: BoardMemory, task: string): BoardMemory => (taskMemory(memory, task).seen === null ? memory : withTask(memory, task, { seen: null }));

/**
 * The `seen` for a card the person opened by an act of their own (P13): a line naming `seq`, the read the card was
 * drawn from, for a task that reads Updated and whose viewing has sent none, under the key the host minted, else null.
 * Once a viewing, whatever `seq` the board has moved to since. The memory it answers records the `seen`; a surface
 * keeps it once the door applied the line, so a `seen` that fails leaves the memory as it was and goes at the next
 * such act.
 */
export function opened(memory: BoardMemory, task: BoardTask, seq: number, key: string): { memory: BoardMemory; line: BoardActLine | null } {
  if (!task.updated || taskMemory(memory, task.id).seen !== null) return { memory, line: null };
  return { memory: withTask(memory, task.id, { seen: seq }), line: seenLine({ key, task: task.id, seq }) };
}

// Stubs (the Task Board's B7, M7's red run)
export const lineFiles = (_kept: TaskMemory): LineFile[] => [];
export const carriesFiles = (_line: BoardActLine): boolean => false;
export const hold = (memory: BoardMemory, _key: string): BoardMemory => memory;
export const attach = (memory: BoardMemory, _task: string, _ref: string, _given: string | null, _check: AttachedCheck): BoardMemory => memory;
export const staged = (memory: BoardMemory, _task: string, _ref: string, _result: AttachedStageResult): BoardMemory => memory;
export const detach = (memory: BoardMemory, _task: string, _ref: string): BoardMemory => memory;
export const queue = (memory: BoardMemory, _task: string, _act: FileAct, _key: string): BoardMemory => memory;
export const queuedState = (_kept: TaskMemory): 'wait' | 'go' | 'drop' | null => null;
export const unqueue = (memory: BoardMemory, _task: string): BoardMemory => memory;
