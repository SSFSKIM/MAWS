// The card of the session's open tasks for the person, of every class: its number, its title and its class, blocking
// first, four and then "N more". Drawn only while the session has one that the "Waiting for you" card above it does not
// already show. A line opens its task beside the chat, in the session's tab of the board. Which tasks are the session's:
// task-board-app/session-tasks.ts.
import { useShallow } from 'zustand/react/shallow';
import { localTaskOf } from '@shared/attention/board-item';
import type { AppSessionId } from '@shared/graph/ids';
import { useHoldsWhileShown } from '../../app/shown';
import { ipc } from '../../ipc/client';
import { openTaskBoard } from '../../main/task-board';
import { openPageTab } from '../../pages/open';
import { selectWaitingRequests, useAttention } from '../../stores/attention';
import { useSessions } from '../../stores/sessions';
import { boardOnOf, taskBoard, useTaskBoard } from '../../stores/task-board';
import { BOARD_WORDS } from '../../task-board';
import { TASKS } from '../../task-board-app/copy';
import { sessionTasksOf } from '../../task-board-app/session-tasks';
import { BareCount } from '../../ui/count';
import { Tip } from '../../ui/tip';
import { SUMMARY_COPY } from '../copy';
import { CARD_ROWS } from './RunningCard';

const LINE = 'flex h-7 w-full min-w-0 items-center gap-1.5 px-3 text-left text-ui-sm outline-accent hover:bg-bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2';

function openTask(task: string): void {
  if (!openPageTab('taskBoard', { at: { kind: 'taskBoard', task } })) openTaskBoard(task);
}

export function SessionTasksCard({ appSessionId }: { appSessionId: AppSessionId }) {
  useHoldsWhileShown(['board'], () => taskBoard.watch());
  const open = useTaskBoard((s) => (boardOnOf(s) ? s.open : null));
  const own = useSessions(useShallow((s) => (open === null || open.length === 0 ? [] : sessionTasksOf(open, appSessionId, s, ipc.localMachine))));
  const waiting = useAttention((s) => selectWaitingRequests(s, appSessionId));
  const shown = new Set(waiting.map((item) => localTaskOf(item.id, ipc.localMachine)));
  const tasks = own.filter((task) => !shown.has(task.id));
  if (tasks.length === 0) return null;
  const more = tasks.length - CARD_ROWS;
  return (
    <section aria-label={TASKS.sessionCard} className="shrink-0 overflow-hidden border-b border-border text-ui text-fg">
      <h3 className="flex h-10 min-w-0 items-center gap-1.5 px-3 font-medium">
        {TASKS.sessionCard} <BareCount count={tasks.length} meaning={`${tasks.length} ${TASKS.open(tasks.length)}`} />
      </h3>
      <div className="flex min-w-0 flex-col pb-1">
        {tasks.slice(0, CARD_ROWS).map((task) => (
          <Tip key={task.id} content={task.title}>
            <button type="button" className={`${LINE} text-fg`} onClick={() => openTask(task.id)}>
              <span className="shrink-0 text-fg-muted tabular-nums">{task.id}</span>{' '}
              <span className="min-w-0 flex-1 truncate">{task.title}</span>{' '}
              <span className={`shrink-0 ${task.class === 'blocking' ? 'text-warning' : 'text-fg-muted'}`}>{BOARD_WORDS.classes[task.class]}</span>
            </button>
          </Tip>
        ))}
        {more > 0 && (
          <button type="button" aria-label={TASKS.moreName(more)} className={`${LINE} text-fg-muted hover:text-fg`} onClick={() => openTaskBoard()}>
            {SUMMARY_COPY.more(more)}
          </button>
        )}
      </div>
    </section>
  );
}
