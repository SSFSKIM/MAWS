// A task's line on a session's surfaces (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md N9, Q12; frame 6):
// one bordered row a board item, the task's id faint, its title, and "Open" at the line's end, which shows this
// machine's board at that task. Nothing is closed from it. The Overview's session card and the project channel's
// "Waiting on you" draw it.
//
// Open is offered only where there is a board of this machine to open: the item is this machine's (`localTaskOf`; another
// machine's `t7` is another store's task), or its task is in that machine's part of the Tasks page (`there`, the hosted
// store's H8: ./other-board.ts), whose address then carries the machine; and the actions it is given open one. Those are the transcript actions of the
// surface, its context's by default: a mount that registers no `openTaskBoard` (the desk; the transcript actions'
// default, NO_ACTIONS) draws the line the same with no Open.
import type { AttentionItem } from '@shared/graph/attention';
import { localTaskOf, taskOfItem } from '@shared/attention/board-item';
import { isAddress, machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { TASKS } from '../task-board-app/copy';
import { NO_ACTIONS, useTranscriptContext, type TranscriptActions } from '../transcript/view/context';

/** What opens the board at the item's task here; null where the item is another machine's whose tasks are not here (`there`
 * says they are) or the actions open no board. */
export function boardOpenOf(actions: Pick<TranscriptActions, 'openTaskBoard'>, id: string, local: MachineRef | null, there = false): (() => void) | null {
  if (local === null || actions.openTaskBoard === NO_ACTIONS.openTaskBoard) return null;
  const task = localTaskOf(id, local);
  if (task !== null) return () => actions.openTaskBoard(task);
  const theirs = there && isAddress(id) ? taskOfItem(id) : null;
  return theirs === null ? null : () => actions.openTaskBoard(theirs, machineOf(id));
}

export function BoardLine({ item, local, there = false, actions, className = '' }: { item: AttentionItem; local: MachineRef | null; there?: boolean; actions?: Pick<TranscriptActions, 'openTaskBoard'>; className?: string }) {
  const ambient = useTranscriptContext().actions;
  const task = taskOfItem(item.id);
  const open = boardOpenOf(actions ?? ambient, item.id, local, there);
  return (
    <div data-board-line={item.id} className={`flex h-8 min-w-0 items-center gap-2 rounded-sm border border-border bg-bg px-2.5 text-ui-sm ${className}`}>
      {task !== null && <span className="shrink-0 text-fg-faint tabular-nums">{task}</span>}
      <span className="min-w-0 flex-1 truncate font-medium text-fg">{item.summary}</span>
      {open !== null && task !== null && (
        <button
          type="button"
          aria-label={TASKS.openLineName(task)}
          onClick={(event) => {
            event.stopPropagation(); // a card that opens its session on a click keeps it
            open();
          }}
          className="shrink-0 cursor-default rounded-sm px-1 text-fg-muted outline-accent hover:text-fg focus-visible:outline-2"
        >
          {TASKS.openLine}
        </button>
      )}
    </div>
  );
}
