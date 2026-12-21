// The Task Board's attention items (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §19; Q8 to Q13): one
// `async_input` item for each open blocking task whose target has not ended, on the app session the index holds for that
// target, made on the spine from the watch's snapshot (src/services/task-board/attention.ts). No kind is added
// (`ATTENTION_KINDS` travels closed in whole lists, so a new kind would empty an older build's lists): a board item is
// told apart by its id, `board:<task>`, bare on the spine and lifted to an address in a window, so the readers take both.
//
// A board item is listed among the session's waiting requests (the "Waiting for you" card, Needs you, the session's
// glyph, the badges) and placed nowhere in a transcript: no form, no end card, no waiting mark on a call, no jump pill
// (`waiting.ts`, `kinds.ts`). It is told by no notice of MAWS's (the asker's mod tells it), changes nothing of its
// session (no digest, no process, no request view), and every way to it opens the board at its task, and only on the
// machine whose store holds the task (`localTaskOf`): another machine's `t7` is another store's task.
import type { AttentionItem } from '../graph/attention';
import type { AppSessionId, AttentionId, RequestId, SessionId } from '../graph/ids';
import { bareOf, isAddress, machineOf } from '../machine/address';
import type { MachineRef } from '../machine/ref';
import { TASK_MARK } from '../task-board/counts';
import { isDeferred, isTaskId, type BoardSnapshot } from '../task-board/model';
import type { AttentionTone } from './headings';

export const BOARD_ITEM_PREFIX = 'board:';

/** The task a board item stands for (`t7`), of a bare id or an address; null for any other item. */
export function taskOfItem(id: string): string | null {
  const bare = isAddress(id) ? bareOf(id) : id;
  if (!bare.startsWith(BOARD_ITEM_PREFIX)) return null;
  const task = bare.slice(BOARD_ITEM_PREFIX.length);
  return isTaskId(task) ? task : null;
}

/** Whether an attention item (by its bare id or its address) is a board item. */
export const isBoardItem = (id: string): boolean => taskOfItem(id) !== null;

export const boardItemId = (task: string): AttentionId => `${BOARD_ITEM_PREFIX}${task}` as AttentionId;

/**
 * The task of a board item of the machine `local`: a bare id (the spine's, which is that machine's) or an address
 * naming `local`. Null for another machine's board item, whose task is another store's, and for any other item.
 */
export function localTaskOf(id: string, local: MachineRef): string | null {
  if (isAddress(id) && machineOf(id) !== local) return null;
  return taskOfItem(id);
}

/** A board item's line wherever an item's kind would give one (`headingOf`): the task's mark in the warning tone. */
export const BOARD_HEADING: { readonly char: string; readonly tone: AttentionTone; readonly text: string } = { char: TASK_MARK, tone: 'warning', text: 'Task for you' } as const;

// When the task last began to wait: its own time, or the deferral or the reopen after which it asks again under the same id.
function askedAgainAt(task: BoardSnapshot['tasks'][number]): string {
  const reopen = task.reopens?.at(-1);
  const last = task.outcomes.findLast((outcome) => outcome.deferred != null);
  if (!last?.deferred || (reopen && reopen.seq > last.seq)) return reopen?.at ?? task.createdAt;
  // The board judges the day in local time. An indefinite deferral lifted by hand leaves no opening time:
  // keep its occurrence distinct, but give a terminal command no date by which to cover it.
  const due = new Date(`${last.deferred.until}T00:00:00`);
  return Number.isFinite(due.getTime()) ? due.toISOString() : `after(${last.at})`;
}

/**
 * The board items of a snapshot, by the app session each marks (Q9): one for each task that is open, blocking, not
 * deferred (the Task Board's B8, K51: a deferred task waits on nobody until its day), and whose target has not ended,
 * on the app session `appSessionOf` gives for the target's session (null: none, or one the app does not mark, an
 * archived one). A needed or an optional task marks no session. The target is the reader's, so
 * after a `/clear` the item stands on the successor the task's outcomes would go to.
 */
export function boardItemsOf(snapshot: BoardSnapshot, appSessionOf: (engineSession: string) => AppSessionId | null): Map<AppSessionId, AttentionItem[]> {
  const bySession = new Map<AppSessionId, AttentionItem[]>();
  for (const task of snapshot.tasks) {
    if (task.state !== 'open' || task.class !== 'blocking' || task.target.state === 'ended' || isDeferred(task)) continue;
    const appSessionId = appSessionOf(task.target.session);
    if (appSessionId === null) continue;
    const item: AttentionItem = {
      id: boardItemId(task.id),
      appSessionId,
      sessionId: task.target.session as SessionId,
      kind: 'async_input',
      request: { requestId: task.id as RequestId, toolUseId: null, taskId: null, agentId: null },
      summary: task.title, // an agent's words, shown to the person as text, as a row of the board shows them
      createdAt: task.createdAt,
      state: 'pending',
      stateChangedAt: askedAgainAt(task),
      expiresAt: null,
    };
    bySession.set(appSessionId, [...(bySession.get(appSessionId) ?? []), item]);
  }
  return bySession;
}
