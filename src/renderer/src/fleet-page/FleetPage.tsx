// The Fleet page (docs/doperpowers/specs/2026-12-27-fleet-page-design.md): every session by project, and what they say, ask
// and hand the person, each kind in a part of its own. Its address is the board's (`taskBoard` in the stored layout), which
// the builds before it read as their Inbox: with a task it is the Tasks part at that task's card, else as the page was left
// (./left.ts).
import type { Destination } from '@shared/ipc/schema/layout';
import type { MachineRef } from '@shared/machine/ref';
import { usePagePlace } from '../pages/place';
import { BlocksPart } from './blocks/BlocksPart';
import { FleetBar, partOf } from './FleetBar';
import { useFleetLeft } from './left';
import { MessagesPart } from './messages/MessagesPart';
import { QuestionsPart } from './questions/QuestionsPart';
import { TasksPart } from './tasks/TasksPart';

export function FleetPage({ task, machine }: { task: string | null; machine?: MachineRef }) {
  const { tab } = usePagePlace();
  const at: Destination = { kind: 'taskBoard', task, ...(machine !== undefined && { machine }) };
  const part = partOf(useFleetLeft((s) => s.part), at);
  return (
    <div data-fleet={part} className="@container/fleet flex min-h-0 min-w-0 flex-1 flex-col bg-bg text-ui text-fg">
      {tab !== null && <div className="flex h-10 shrink-0 items-center border-b border-border px-1.5"><FleetBar at={at} /></div>}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {part === 'fleet' && <BlocksPart />}
        {part === 'messages' && <MessagesPart />}
        {part === 'questions' && <QuestionsPart />}
        {part === 'tasks' && <TasksPart task={task} machine={machine} />}
      </div>
    </div>
  );
}
