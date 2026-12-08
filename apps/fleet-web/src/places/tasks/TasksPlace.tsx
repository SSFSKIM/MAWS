// Tasks (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M7b): the Task Board's own components given
// every machine's part (tasks/parts.ts), mounted as apps/sheet-page mounts the board, and drawing nothing of their own.
// The chosen task is the address (V2, `/machines/<ref>/tasks/<id>`), every row a real link to it; the Mac filter is the
// list's address (`/tasks?machine=<ref>`, S8), kept while a task is open, which its address does not carry. The memory
// and the view are the session's (state.ts).
import { useEffect, useSyncExternalStore } from 'react';
import { TaskBoard, type TaskRef } from '../../../../../src/renderer/src/task-board';
import { addressOf, type Route } from '../../addresses';
import { useShell } from '../../shell/context';
import { SHELL } from '../../shell/copy';
import { NoMacs } from '../NoMacs';
import { Note } from '../Note';
import { CutLine, Unsynced, useChannelCut } from '../cut';
import { boardParts, cutBoardParts } from './parts';

const ALL: Route = { at: 'tasks', machine: null };
const taskAddress = (task: TaskRef) => addressOf({ at: 'task', machine: task.machine, task: task.task });

export function TasksPlace({ route }: { route: Route }) {
  const { copy, places, go } = useShell();
  const machines = useSyncExternalStore(copy.subscribe, copy.machines);
  const memory = useSyncExternalStore(places.subscribe, places.boardMemory);
  const view = useSyncExternalStore(places.subscribe, places.boardView);
  const kept = useSyncExternalStore(places.subscribe, places.taskFilter);
  // The list's address says the filter; a task's keeps the one the list had
  const listed = route.at === 'tasks' ? route.machine : null;
  useEffect(() => {
    if (route.at === 'tasks') places.setTaskFilter(listed);
  }, [route.at, listed, places]);
  const rostered = useSyncExternalStore(copy.subscribe, copy.rostered);
  const cut = useChannelCut(route.at === 'tasks' ? route.channel : null);
  if (!rostered) return null;
  const whole = boardParts(copy, machines, places.boardHost);
  const parts = cut === null ? whole : cutBoardParts(whole, cut.sessions);
  // A Mac the roster does not name, or one that does not serve the store, has no board to draw a task or a list from
  const named = route.at === 'task' ? route.machine : listed;
  if (named !== null && !parts.some((part) => part.machine.ref === named)) return <Note text={SHELL.noneNamed} testId="no-mac" back={ALL} backText={SHELL.allTasks} />;
  if (parts.length === 0) return <NoMacs />;
  const filter = route.at === 'tasks' ? listed : kept;
  const chosen: TaskRef | null = route.at === 'task' ? { machine: route.machine, task: route.task } : null;
  return (
    <div data-fleet-tasks="" className="flex h-full min-h-0 flex-col">
      {cut !== null && <CutLine what="Tasks" name={cut.name} all={ALL} />}
      <TaskBoard
        parts={parts}
        chosen={chosen}
        onChoose={(task) => go(task === null ? { at: 'tasks', machine: filter, channel: route.at === 'tasks' ? (route.channel ?? null) : null } : { at: 'task', machine: task.machine, task: task.task })}
        machine={filter}
        onMachine={(machine) => {
          places.setTaskFilter(machine);
          if (route.at === 'tasks') go({ at: 'tasks', machine, channel: route.channel ?? null }); // the cut stays
        }}
        hrefOf={taskAddress}
        view={view}
        onView={places.setBoardView}
        memory={memory}
        onMemory={places.rememberBoard}
      />
      <Unsynced kind="task" />
    </div>
  );
}
