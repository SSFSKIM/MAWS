// The harness's scene (the hosted store's H7): the real board over two machines' parts, each a store's part built from the
// pin's tasks (test-support/pin.ts) with M1's fixture host. The hosts answer (./live.ts): an act pressed on a card is
// pressed through its part's host and drawn from the part's presses, and the spec moves a press on as the hub would,
// through the scene's named step (its door's answer), in the shape Fleet Web's store layer gives a host.
import { useEffect, useState } from 'react';
import { setNamesDeferral, setTakesDefer, setTakesReopen, type BoardRead, type BoardTask } from '@shared/task-board/model';
import { DEFAULT_BOARD_VIEW, type BoardView } from '@shared/task-board/view';
import type { PartCopy, StoreMachine } from '@shared/store-host/host';
import { EMPTY_BOARD_MEMORY, TaskBoard, type BoardPart, type TaskRef } from '../../../../src/renderer/src/task-board';
import { keptMemory, useKeptMemory } from '../../../../src/renderer/src/task-board/test-support/kept-memory';
import { pinTask } from '../../../../src/renderer/src/task-board/test-support/pin';
import { storeBoardHost, type FixtureStoreBoardHost } from '../../../../src/renderer/src/task-board/test-support/store-host';
import { answering, setList, setSteps, useScene } from './live';
import { ago, fresh, LOFT, WORK } from './machines';

const SET = 12; // the newest set: from it a store's card offers Defer (H8's T7)

// the pin's deferred t4 with a due date as well: a Later row of two dates
const LATER_DUE: BoardTask = pinTask({ due: '2027-01-05' }, 't4');
// work's open tasks are the pin's own, and its deferred t4 on Later; loft holds a t1 of its own (equal ids stay apart, S3)
// and the pin's t4, not deferred there
const WORK_TASKS: BoardTask[] = [pinTask({ updated: false }), pinTask({}, 't2'), pinTask({}, 't3'), LATER_DUE];
const LOFT_TASKS: BoardTask[] = [pinTask({ title: 'Renew the backup drive’s key', project_name: 'home-lab', updated: false }), pinTask({ project_name: 'home-lab', deferred: null }, 't4')];

/** One machine's part: its tasks and what its copy says, and its host. */
interface PartState {
  machine: StoreMachine;
  tasks: BoardTask[];
  copy: PartCopy;
  host: FixtureStoreBoardHost;
}

/** One machine's store part over `tasks`, with a host that answers. What it says the door takes is read from the part's
 *  copy as S14 has it (the set's own tests; Dismiss not until H3 names it), and its read prints what a reader of that set
 *  prints (B8's `defers`), as `boardOfCopy` does. */
function storePart(machine: StoreMachine, tasks: BoardTask[]): PartState {
  const host = storeBoardHost({
    markdown: { diagrams: false }, // the hosted page's host (S19)
    takesReopen: setTakesReopen(SET),
    takesDefer: setNamesDeferral(SET),
  });
  return { machine, tasks, copy: fresh(SET), host: answering(host) };
}

/** The part as the board is handed it, afresh: its presses as its host holds them now. */
function partOf({ machine, tasks, copy, host }: PartState): BoardPart {
  const board: BoardRead = { ok: true, board: { v: 1, seq: 9, tasks, set: SET }, ...(setTakesDefer(SET) && { defers: true as const }) };
  return {
    machine,
    board,
    closed: null,
    card: (id) => {
      const task = tasks.find((entry) => entry.id === id);
      return task === undefined ? 'none' : { task, seq: 9, set: SET, files: true };
    },
    stubs: [],
    host,
    presses: host.fixture.presses,
    copy,
  };
}

/** The surface around the board: the memory, the chosen task, the Mac filter and the view, kept outside it as a page
 *  keeps them, and the parts handed afresh whenever a host or a step moved them. */
function Board({ parts }: { parts: PartState[] }) {
  const [kept] = useState(() => keptMemory(EMPTY_BOARD_MEMORY));
  const current = useKeptMemory(kept);
  const [picked, setPicked] = useState<TaskRef | null>(null);
  const [machine, setMachine] = useState<string | null>(null);
  const [view, setView] = useState<BoardView>(DEFAULT_BOARD_VIEW);
  const handed = useScene(() => parts.map(partOf));
  useEffect(() => setList(() => setPicked(null)), []);
  return (
    <div className="flex h-full flex-col">
      <TaskBoard parts={handed} chosen={picked} onChoose={setPicked} machine={machine} onMachine={setMachine} view={view} onView={setView} memory={current} onMemory={kept.apply} />
    </div>
  );
}

/** The scene, on its list: a Done pressed on a task with a due date, on a Mac with a long name, whose words and date have
 *  to find room beside it; and on Later, a Done on a deferred task with a due date too, which its Mac has `applied` (the
 *  step) and the copy does not show yet. */
export function boardScene() {
  const work = storePart(WORK, WORK_TASKS);
  setSteps({
    applied: () => {
      const press = work.host.fixture.presses.findLast((entry) => entry.record === LATER_DUE.id)!;
      const line = press.lines![0]!;
      work.host.fixture.fate({
        key: press.key,
        state: 'answered',
        at: ago(2),
        receipt: { v: 1, key: line.key, act: line.act, verdict: 'applied', task: LATER_DUE.id, revision: LATER_DUE.revision + 1, state: 'done', outcome: 't4.9', told: 'now' },
        verdicts: {},
      });
    },
  });
  return <Board parts={[work, storePart(LOFT, LOFT_TASKS)]} />;
}
