// The board's rows on the Fleet page: a column a project, in it the tasks under the name of the session that asked
// (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "Tasks"). Where there are more projects than columns fit, the
// rest stand under them, so nothing that waits is off to the side. A row is a title and what tells one from another; its
// card has the rest.
import { useMemo, useState, type ReactNode } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { AppSessionId } from '@shared/graph/ids';
import { actedAt } from '@shared/task-board/model';
import { useInboxWaiting } from '../../inbox/waiting';
import { ipc } from '../../ipc/client';
import { displayTitle, listedTitle } from '../../sessions/title';
import { useSessions, type SessionsState } from '../../stores/sessions';
import { BOARD_WORDS as W, type DrawnRow, type ListRowsProps } from '../../task-board';
import { engineRecords, sessionOfEngine } from '../../task-board-app/host';
import { ageOf, askerName, closedHowOf, closerOf, dueOf, laterDay } from '../../task-board/words';
import type { GroupKey } from '../../triage/places';
import { useGroupNames } from '../../triage/use-places';
import { columnsOf, pack, type Asked, type Packed } from './arrange';

const NARROWEST = 300; // px: a column's least width; four stand in a window of 1440
const GAP = 14;

// How many columns fit in the box's own width, never the window's
function useFit(): [(element: HTMLDivElement | null) => (() => void) | undefined, number] {
  const [fit, setFit] = useState(1);
  const [box] = useState(() => (element: HTMLDivElement | null) => {
    if (element === null) return undefined;
    const measure = () => setFit(Math.max(1, Math.floor((element.getBoundingClientRect().width + GAP) / (NARROWEST + GAP))));
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  });
  return [box, fit];
}

const titleOf = ({ records, listed }: SessionsState, id: AppSessionId): string | null => {
  const record = records.get(id);
  const row = listed.get(id);
  return record !== undefined ? displayTitle(record) : row !== undefined ? listedTitle(row) : null;
};

export function TaskColumns({ tab, rows, now, onRow, narrowed }: ListRowsProps) {
  const [box, fit] = useFit();
  const ofTask = useInboxWaiting((s) => s.ofTask);
  const records = useSessions((s) => engineRecords(s.records));
  const nameOf = useGroupNames();
  const columns = useMemo(() => columnsOf(rows, ipc.localMachine, ofTask, (engine, on) => sessionOfEngine(engine, records, on)), [rows, ofTask, records]);
  const by = new Map(columns.map((column) => [column.project, column]));
  // sminos has a name for a session that joined a project; any other is called what the sidebar calls it
  const unnamed = [...new Set(columns.flatMap(({ asked }) => asked.flatMap(({ session, first }) => (session !== null && first.task?.askers[0]?.alias == null ? [session] : []))))];
  const titles = useSessions(useShallow((s) => unnamed.map((id) => titleOf(s, id))));
  const askerOf = ({ session, first }: Asked): string => (session === null ? null : titles[unnamed.indexOf(session)]) ?? (first.task === null ? W.stubsHeading : askerName(first.task));
  const [held, setHeld] = useState<Packed | null>(null);
  const packed = pack(held, columns, fit, narrowed);
  if (packed !== held) setHeld(packed);
  const { tracks } = packed;
  return (
    <div ref={box} data-task-columns={tracks.length} className="flex min-w-0 items-start gap-3.5">
      {tracks.map((track, at) => (
        <div key={at} className={`flex min-w-0 flex-1 flex-col gap-5 ${fit === 1 ? '' : 'max-w-[360px]'}`}>
          {track.map((project) => {
            const column = by.get(project);
            if (column === undefined) return null;
            const name = project.startsWith('sminos:') ? (column.given ?? nameOf('chats')) : nameOf(project as GroupKey);
            return (
              <section key={project} data-task-project={project} aria-label={name} className="min-w-0">
                <h2 className="m-0 mx-1 flex min-w-0 items-baseline gap-1.5 text-ui font-semibold">
                  <span className="min-w-0 truncate">{name}</span>
                  <span className="flex-none font-normal text-fg-faint tabular-nums">{column.count}</span>
                </h2>
                {column.asked.map((asked) => (
                  <div key={asked.key} className="pt-2.5">
                    <h3 data-task-asked-by="" className="m-0 mx-1 mb-1.5 flex min-w-0 items-baseline gap-1.5 text-ui-sm font-normal text-fg-muted">
                      <span className="min-w-0 truncate">{askerOf(asked)}</span>
                      {asked.first.mac !== null && (
                        <span data-task-mac="" className="flex-none text-fg-faint">
                          {asked.first.mac}
                        </span>
                      )}
                    </h3>
                    <ul className="m-0 flex list-none flex-col gap-[7px] p-0">
                      {asked.rows.map((row) => (
                        <TaskRow key={row.key} row={row} tab={tab} now={now} onRow={onRow} />
                      ))}
                    </ul>
                  </div>
                ))}
              </section>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function TaskRow({ row, tab, now, onRow }: { row: DrawnRow; tab: ListRowsProps['tab']; now: number; onRow(key: string): void }) {
  const { task, waiting, status } = row;
  return (
    <li data-task-row={row.id} data-task-key={row.key} data-task-machine={row.machine ?? undefined} data-task-class={task?.class ?? (row.blocking ? 'blocking' : undefined)} data-task-stub={task === null ? '' : undefined} data-task-waiting={waiting ? '' : undefined}>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => onRow(row.key)}
        className="block w-full cursor-default rounded-md border border-border bg-bg-raised px-3 py-2.5 text-left text-ui text-fg outline-accent hover:border-border-strong focus-visible:outline-2"
      >
        <span className={`block [overflow-wrap:anywhere] ${waiting || (task !== null && task.state !== 'open') ? 'text-fg-muted' : ''}`}>{row.title}</span>
        <span className="mt-1 flex flex-wrap items-baseline gap-x-2.5 text-ui-sm text-fg-faint tabular-nums">
          {row.blocking && tab !== 'closed' ? <span className={waiting ? '' : 'font-medium text-warning'}>{W.classes.blocking}</span> : task?.class === 'optional' && tab !== 'closed' ? <span>{W.classes.optional}</span> : null}
          {status !== null && (
            <span data-task-status={status.is} className={status.is === 'flag' ? 'text-accent' : ''}>
              {status.words}
            </span>
          )}
          {task === null ? <span>{W.stubRowAlone}</span> : tab === 'closed' ? <Closed task={task} now={now} /> : <Open task={task} now={now} aged={status === null} />}
        </span>
      </button>
    </li>
  );
}

type Task = NonNullable<DrawnRow['task']>;
function Open({ task, now, aged }: { task: Task; now: number; aged: boolean }): ReactNode {
  const due = dueOf(task.due, now);
  const day = laterDay(task, now);
  return (
    <>
      {aged && <span data-task-age="">{ageOf(task.createdAt, now)}</span>}
      {due !== null && (
        <span data-task-due="" data-over={due.over ? '' : undefined} className={due.over ? 'text-warning' : ''}>
          {due.text}
        </span>
      )}
      {day !== null && <span data-task-until="">{day.row}</span>}
      {task.comments.length > 0 && <span>{W.comments(task.comments.length)}</span>}
      {task.updated && (
        <span data-task-updated="" className="text-accent">
          {W.updated}
        </span>
      )}
    </>
  );
}

const Closed = ({ task, now }: { task: Task; now: number }): ReactNode =>
  task.closed === null ? null : (
    <>
      <span data-task-closer={task.closed.how === 'done' ? closerOf(task.closed).who : undefined}>{closedHowOf(task.closed)}</span>
      <span data-task-age="">{ageOf(actedAt(task.closed), now)}</span>
    </>
  );
