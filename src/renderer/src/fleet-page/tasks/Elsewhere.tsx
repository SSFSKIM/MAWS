// The tasks known only by what each marks the session it stops with (`TaskItem.mark`): their Mac's own are not here, since
// it sends none, or they are still being read. Over the board, which has every other task: what the part's number counts is
// on the page. There is no card of one here, so a press opens its session.
import { readable, useWhileShown } from '../../app/shown';
import { useNow } from '../../app/use-now';
import type { TaskItem, WaitingItem } from '../../inbox/model';
import { useInboxWaiting } from '../../inbox/waiting';
import { openSessionTab } from '../../projects/open';
import { BOARD_WORDS } from '../../task-board';
import { ageOf } from '../../task-board/words';
import { FLEET } from '../copy';

const waitingStore = readable(useInboxWaiting);
const isMark = (item: WaitingItem): item is TaskItem => item.kind === 'task' && item.mark !== null;

export function TasksElsewhere() {
  const marks = useWhileShown(waitingStore, (s) => s.items).filter(isMark);
  const now = useNow();
  if (marks.length === 0) return null;
  // however many they are, the board under them keeps its room
  const macs = [...Map.groupBy(marks, ({ mac }) => mac?.name ?? '')].map(([mac, tasks]) => (
    <section key={mac} data-tasks-elsewhere="" aria-label={FLEET.tasksOn(mac)} className="px-4 pt-3 pb-4">
      <p className="m-0 mb-2 text-ui-sm text-fg-muted">{FLEET.tasksNotHere(mac)}</p>
      <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(min(300px,100%),360px))] gap-[7px] p-0">
        {tasks.map((task) => (
          <li key={task.id} data-task-mark={task.id} className="min-w-0">
            <button type="button" onClick={(event) => openSessionTab(task.session!, event.metaKey)} className="block w-full cursor-default rounded-md border border-border bg-bg-raised px-3 py-2.5 text-left text-ui text-fg outline-accent hover:border-border-strong focus-visible:outline-2">
              <span className="block [overflow-wrap:anywhere]">{task.title}</span>
              <span className="mt-1 flex flex-wrap items-baseline gap-x-2.5 text-ui-sm text-fg-faint tabular-nums">
                <span className="font-medium text-warning">{BOARD_WORDS.classes.blocking}</span>
                <span className="min-w-0 truncate">{task.asker}</span>
                {task.since > 0 && <span>{ageOf(new Date(task.since).toISOString(), now)}</span>}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  ));
  return <div className="max-h-[40vh] shrink-0 overflow-y-auto border-b border-border">{macs}</div>;
}
