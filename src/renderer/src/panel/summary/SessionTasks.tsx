// The card of the session's open tasks for the person, of every class: its number, its title and its class, blocking
// first, three and then "N more". Drawn only while the session has one that the "Waiting for you" card above it does not
// already show. A line opens its task beside the chat, in the session's tab of the board, and so does Open under it; Done
// is the board's (../../task-board-app/TaskActs.tsx). Which tasks are the session's: task-board-app/session-tasks.ts.
import { useShallow } from 'zustand/react/shallow';
import { localTaskOf } from '@shared/attention/board-item';
import type { AppSessionId } from '@shared/graph/ids';
import { useHoldsWhileShown } from '../../app/shown';
import { ipc } from '../../ipc/client';
import { useInboxLeft } from '../../inbox/left';
import { openTaskBoard } from '../../main/task-board';
import { openPageTab } from '../../pages/open';
import { selectWaitingRequests, useAttention } from '../../stores/attention';
import { useSessions } from '../../stores/sessions';
import { boardOnOf, taskBoard, useTaskBoard } from '../../stores/task-board';
import { BOARD_WORDS } from '../../task-board';
import { TASKS } from '../../task-board-app/copy';
import { TaskActs } from '../../task-board-app/TaskActs';
import { sessionTasksOf } from '../../task-board-app/session-tasks';
import { BareCount } from '../../ui/count';
import { Tip } from '../../ui/tip';
import { SUMMARY_COPY } from '../copy';

const CARD_ROWS = 3;

const LINE = 'flex min-h-7 w-full min-w-0 items-start gap-1.5 px-2.5 py-1 text-left text-ui-sm leading-5 outline-accent hover:bg-bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2';

function openTask(task: string): void {
  if (!openPageTab('taskBoard', { at: { kind: 'taskBoard', task } })) openTaskBoard(task);
}

function openAll(): void {
  useInboxLeft.setState({ project: null, kind: 'tasks' });
  openTaskBoard();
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
    <section aria-label={TASKS.sessionCard} className="m-1 shrink-0 rounded-lg border border-warning/45 text-ui text-fg">
      <h3 className="m-0 flex min-w-0 items-center gap-1.5 px-2.5 pt-2 text-ui-sm font-medium text-warning">
        {TASKS.sessionCard} <BareCount count={tasks.length} meaning={`${tasks.length} ${TASKS.open(tasks.length)}`} />
      </h3>
      <div className="flex min-w-0 flex-col divide-y divide-border">
        {tasks.slice(0, CARD_ROWS).map((task) => (
          <div key={task.id} className="flex min-w-0 flex-col pb-2.5">
            <Tip content={task.title}>
              <button type="button" className={`${LINE} text-fg`} onClick={() => openTask(task.id)}>
                <span className="shrink-0 text-fg-muted tabular-nums">{task.id}</span>{' '}
                <span className="line-clamp-2 min-w-0 flex-1 wrap-anywhere">{task.title}</span>{' '}
                <span className={`shrink-0 ${task.class === 'blocking' ? 'text-warning' : 'text-fg-muted'}`}>{BOARD_WORDS.classes[task.class]}</span>
              </button>
            </Tip>
            <TaskActs task={task} onOpen={() => openTask(task.id)} />
          </div>
        ))}
        {more > 0 && (
          <button type="button" aria-label={TASKS.moreName(more)} className={`${LINE} text-fg-muted hover:text-fg`} onClick={openAll}>
            {SUMMARY_COPY.more(more)}
          </button>
        )}
      </div>
    </section>
  );
}
