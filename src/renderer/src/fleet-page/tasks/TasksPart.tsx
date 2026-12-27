// What the sessions hand the person (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "Tasks").
import type { MachineRef } from '@shared/machine/ref';
import { TaskBoardPage } from '../../task-board-app/TaskBoardPage';

export function TasksPart({ task, machine }: { task: string | null; machine?: MachineRef }) {
  return <TaskBoardPage task={task} machine={machine} />;
}
