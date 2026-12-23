// The board's scenes of the harness (the hosted store's H7, "The pictures" 1 to 9): the real board over two machines'
// parts, each a store's part built from the pin's tasks (test-support/pin.ts) with M1's fixture host. Since M5 the hosts
// answer (./live.ts): an act pressed on a card is pressed through its part's host and drawn from the part's presses, and
// the spec moves a press on as the hub would, through a scene's named steps (handed, its door's answer, the copy that
// changed under it), each in the shapes Fleet Web's store layer gives a host. A press not applied is folded by the board
// itself, its note given back to the field or offered beside it, as M3 built it; no memory is seeded.
import { useEffect, useState } from 'react';
import { setNamesDeferral, setTakesDefer, setTakesReopen, type BoardRead, type BoardTask } from '@shared/task-board/model';
import { DEFAULT_BOARD_VIEW, type BoardView } from '@shared/task-board/view';
import type { PartCopy, PressStanding, StoreMachine } from '@shared/store-host/host';
import { EMPTY_BOARD_MEMORY, TaskBoard, type BoardPart, type BoardStub, type TaskRef } from '../../../../src/renderer/src/task-board';
import { keptMemory, useKeptMemory } from '../../../../src/renderer/src/task-board/test-support/kept-memory';
import { pinTask } from '../../../../src/renderer/src/task-board/test-support/pin';
import { storeBoardHost, type FixtureStoreBoardHost } from '../../../../src/renderer/src/task-board/test-support/store-host';
import { answering, setList, setSteps, useScene } from './live';
import { ago, behind, fresh, LOFT, STUDIO } from './machines';

const SET = 12; // the newest set: from it a store's card offers Defer (H8's T7)

// studio's open tasks are the pin's own, its deferred t4 among them where its read carries deferrals (Later); loft holds
// a t1 of its own (equal ids stay apart, S3) and the pin's t4, not deferred there
const STUDIO_TASKS: BoardTask[] = [pinTask({ updated: false }), pinTask({}, 't2'), pinTask({}, 't3')];
const LOFT_TASKS: BoardTask[] = [pinTask({ title: 'Renew the backup drive’s key', project_name: 'home-lab', updated: false }), pinTask({ project_name: 'home-lab', deferred: null }, 't4')];
const T1 = STUDIO_TASKS[0]!;
// t1 as studio's copy has it once the task changed under a Done (the stale scenes): a revision on, its body rewritten
const T1_CHANGED: BoardTask = { ...T1, revision: T1.revision + 1, body: 'Open the console and sign in, then confirm the second factor on your phone. Done when the dashboard loads.' };
// a Mac whose name is long, for a waiting row with a due date: the row's words have to find room beside it
const WORK: StoreMachine = { ref: 'work-macbook-0000000c3', name: 'work-macbook-pro' };

// the pin's deferred t4 with a due date as well: a Later row of two dates
const LATER_DUE: BoardTask = pinTask({ due: '2027-01-05' }, 't4');

/** One machine's part as a scene keeps it: what its copy holds now, which a step may change, and its host. */
interface PartState {
  machine: StoreMachine;
  tasks: BoardTask[];
  copy: PartCopy;
  stubs: BoardStub[];
  unread?: number;
  host: FixtureStoreBoardHost;
}

const retries: (() => void)[] = []; // each Send again's retry, as yet unanswered

/** One machine's store part over `tasks`, with a host that answers. What it says the door takes is read from the part's
 *  copy as S14 has it (the set's own tests, with the kind on and not read-only; Dismiss not until H3 names it), and its
 *  read prints what a reader of that set prints (B8's `defers`), as `boardOfCopy` does. `unknown`: the store layer
 *  throws `PressUnknown` for every press, its retry answered when the scene's step `retry-answers` runs. */
function storePart(machine: StoreMachine, tasks: BoardTask[], options: { copy: PartCopy; stubs?: BoardStub[]; unread?: number; unknown?: boolean }): PartState {
  const { copy } = options;
  const set = copy.set ?? undefined;
  const writable = copy.on && !copy.readOnly && !copy.gone;
  const host = storeBoardHost({
    markdown: { diagrams: false }, // the hosted page's host (S19)
    takesReopen: writable && setTakesReopen(set),
    takesDefer: writable && setNamesDeferral(set),
    ...(options.unknown === true && {
      outcome: () => {
        const key = `press-${machine.name}-unknown`;
        return { unknown: key, retry: () => new Promise<{ key: string }>((answer) => void retries.push(() => answer({ key }))) };
      },
    }),
  });
  return { machine, tasks, copy, stubs: options.stubs ?? [], ...(options.unread !== undefined && { unread: options.unread }), host: answering(host) };
}

/** The part as the board is handed it, afresh: its presses as its host holds them now. */
function partOf({ machine, tasks, copy, stubs, unread, host }: PartState): BoardPart {
  const set = copy.set ?? undefined;
  const board: BoardRead = { ok: true, board: { v: 1, seq: 9, tasks, set: SET }, ...(setTakesDefer(set) && { defers: true as const }) };
  return {
    machine,
    board,
    closed: null,
    card: (id) => {
      const stub = stubs.find((entry) => entry.id === id);
      if (stub !== undefined) return { stub };
      const task = tasks.find((entry) => entry.id === id);
      return task === undefined ? 'none' : { task, seq: 9, set: SET, files: true };
    },
    stubs,
    ...(unread !== undefined && { unread }),
    host,
    presses: host.fixture.presses,
    copy,
  };
}

/** The surface around the board: the memory, the chosen task, the Mac filter and the view, kept outside it as a page
 *  keeps them, and the parts handed afresh whenever a host or a step moved them. */
function Board({ parts, chosen }: { parts: PartState[]; chosen: TaskRef | null }) {
  const [kept] = useState(() => keptMemory(EMPTY_BOARD_MEMORY));
  const current = useKeptMemory(kept);
  const [picked, setPicked] = useState(chosen);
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

type Answered = Extract<PressStanding, { state: 'answered' }>;
/** The last press `host` sent of a line for `task`, and that line. */
function lastPress(host: FixtureStoreBoardHost, task: string) {
  const press = host.fixture.presses.findLast((entry) => entry.record === task)!;
  return { key: press.key, line: press.lines![0]! };
}
/** The door's receipt for the last press of `task`, its line's key and act, with `rest` (the verdict). */
const receipt = (host: FixtureStoreBoardHost, task: string, rest: Record<string, unknown>): Answered => {
  const { key, line } = lastPress(host, task);
  return { key, state: 'answered', at: ago(2), receipt: { v: 1, key: line.key, act: line.act, ...rest }, verdicts: {} };
};

const loft = () => storePart(LOFT, LOFT_TASKS, { copy: fresh(SET) });
const studio = (options: { copy?: PartCopy; stubs?: BoardStub[]; unknown?: boolean } = {}, tasks = STUDIO_TASKS) => storePart(STUDIO, tasks, { copy: fresh(SET), ...options });
const studioT1: TaskRef = { machine: STUDIO.ref, task: 't1' };

/** A scene: its parts, the card chosen at its start, and what the hub or the copy may do next, by name. */
type Scene = { parts: () => PartState[]; chosen: TaskRef | null; steps?: (parts: PartState[]) => Record<string, () => void> };

/** studio's last press of t1 handed to its Mac, as the index next shows it. */
const handedStep = ([studioPart]: PartState[]) => ({
  handed: () => {
    const { key } = lastPress(studioPart!.host, 't1');
    const press = studioPart!.host.fixture.presses.find((entry) => entry.key === key)!;
    studioPart!.host.fixture.summary({ key, kind: 'task', record: 't1', recorded: press.recorded!, state: 'handed', parts: 0 });
  },
});

const SCENES: Record<string, Scene> = {
  // 1, 2: the list of two machines, studio's copy behind, and a record of loft's it cannot read
  list: { parts: () => [studio({ copy: behind(SET) }), storePart(LOFT, LOFT_TASKS, { copy: fresh(SET), unread: 1 })], chosen: studioT1 },
  filter: { parts: () => [studio({ copy: behind(SET) }), storePart(LOFT, LOFT_TASKS, { copy: fresh(SET), unread: 1 })], chosen: { machine: LOFT.ref, task: 't1' } },
  // 3 to 5: a Done with a note pressed on studio's t1, which waits; then handed; and one whose arrival is not known
  waiting: { parts: () => [studio(), loft()], chosen: studioT1, steps: handedStep },
  unknown: { parts: () => [studio({ unknown: true }), loft()], chosen: studioT1, steps: () => ({ 'retry-answers': () => retries.splice(0).forEach((answer) => answer()) }) },
  // 3: a Done pressed on a task with a due date, on a Mac with a long name: the row's words and the date have to find
  // room beside it; and on Later, a Done applied on a deferred task with a due date too that the copy does not show yet
  'waiting-due': {
    parts: () => [storePart(WORK, [...STUDIO_TASKS, LATER_DUE], { copy: fresh(SET) }), loft()],
    chosen: null,
    steps: ([work]) => ({
      applied: () => work!.host.fixture.fate(receipt(work!.host, 't4', { verdict: 'applied', task: 't4', revision: LATER_DUE.revision + 1, state: 'done', outcome: 't4.9', told: 'now' })),
    }),
  },
  // 6, 7, 13: a Done pressed on studio's t1, answered `stale` once the task changed under it (6), refused `read-only`
  // by a Mac set read-only since (6), or answered by a receipt this version cannot read (13); a deferral answered
  // `until-past` (7)
  answered: {
    parts: () => [studio(), loft()],
    chosen: studioT1,
    steps: ([studioPart]) => ({
      stale: () => {
        studioPart!.tasks = [T1_CHANGED, ...STUDIO_TASKS.slice(1)];
        studioPart!.host.fixture.fate(receipt(studioPart!.host, 't1', { verdict: 'stale', task: 't1', revision: T1_CHANGED.revision, state: 'open' }));
      },
      'refused-read-only': () => {
        studioPart!.copy = { ...studioPart!.copy, readOnly: true };
        const { key } = lastPress(studioPart!.host, 't1');
        studioPart!.host.fixture.fate({ key, state: 'answered', at: ago(2), refusal: 'read-only' });
      },
      'until-past': () => studioPart!.host.fixture.fate(receipt(studioPart!.host, 't1', { verdict: 'refused', reason: 'until-past' })),
      // 13 (M3): a receipt whose verdict this version does not know, which may have applied the Done
      unreadable: () => studioPart!.host.fixture.fate(receipt(studioPart!.host, 't1', { verdict: 'exploded', task: 't1' })),
    }),
  },
  // 7: Later from a copy whose set takes deferrals
  later: {
    parts: () => [storePart(STUDIO, [...STUDIO_TASKS, pinTask({}, 't4'), pinTask({ id: 't8', class: 'blocking', title: 'Book the van for the move', deferred: { seq: 8, at: ago(24 * 60), until: null, text: '', outcome: 't8.1' } })], { copy: fresh(SET) }), loft()],
    chosen: { machine: STUDIO.ref, task: 't4' },
  },
  // 8: a blocking task's stub, and another's
  stub: {
    parts: () => [
      studio({
        stubs: [
          { id: 't12', title: 'Reconcile the year’s receipts', state: 'open', blocking: true },
          { id: 't14', title: 'Read the long import log', state: 'open', blocking: false },
        ],
      }),
      loft(),
    ],
    chosen: { machine: STUDIO.ref, task: 't12' },
  },
  // 9: a read-only part's card; a part that is gone
  'read-only': { parts: () => [studio({ copy: fresh(SET, { readOnly: true }) }), loft()], chosen: studioT1 },
  gone: { parts: () => [studio(), storePart(LOFT, [], { copy: fresh(SET, { gone: true, heard: ago(31 * 24 * 60), listed: ago(31 * 24 * 60) }) })], chosen: studioT1 },
};

export const BOARD_SCENES = Object.keys(SCENES);

/** The board drawn for `name`; `list`: start on the list, with no card chosen. */
export function boardScene(name: string, list: boolean) {
  const scene = SCENES[name]!;
  const parts = scene.parts();
  setSteps(scene.steps?.(parts) ?? {});
  return <Board parts={parts} chosen={list ? null : scene.chosen} />;
}
