// The board's scenes of the harness (the hosted store's H7, M2, "The pictures" 1 to 9): the real board over two machines'
// parts, each a store's part built from the pin's tasks (test-support/pin.ts) with M1's fixture host. A press is put in
// its standing through the host's fixture, in the shapes Fleet Web's store layer gives it (an index's summary, a fate
// read by its key, `PressUnknown`), and a press not applied is drawn from a memory the scene seeds as M3's fold will
// leave it: the press marked folded, and its note given back to a field that was empty. Nothing is sent: an act pressed
// on a store's part does nothing until M3.
import { useState } from 'react';
import { deferLine, doneLine } from '@shared/task-board/lines';
import { setTakesDefer, setTakesReopen, type BoardActLine, type BoardRead, type BoardTask } from '@shared/task-board/model';
import { taskKey } from '@shared/task-board/presses';
import { DEFAULT_BOARD_VIEW, type BoardView } from '@shared/task-board/view';
import type { PartCopy, PressStanding, StoreMachine } from '@shared/store-host/host';
import { EMPTY_BOARD_MEMORY, EMPTY_TASK_MEMORY, pressMark, TaskBoard, type BoardMemory, type BoardPart, type BoardStub, type TaskRef } from '../../../../src/renderer/src/task-board';
import { keptMemory, useKeptMemory } from '../../../../src/renderer/src/task-board/test-support/kept-memory';
import { pinTask } from '../../../../src/renderer/src/task-board/test-support/pin';
import { storeBoardHost } from '../../../../src/renderer/src/task-board/test-support/store-host';
import { ago, behind, fresh, LOFT, STUDIO } from './machines';

const SET = 9; // the pin's list's set

// studio's open tasks are the pin's own, its deferred t4 among them where its read carries deferrals (Later); loft holds
// a t1 of its own (equal ids stay apart, S3) and the pin's t4, not deferred there
const STUDIO_TASKS: BoardTask[] = [pinTask({ updated: false }), pinTask({}, 't2'), pinTask({}, 't3')];
const LOFT_TASKS: BoardTask[] = [pinTask({ title: 'Renew the backup drive’s key', project_name: 'home-lab', updated: false }), pinTask({ project_name: 'home-lab', deferred: null }, 't4')];
const T1 = STUDIO_TASKS[0]!;
// t1 as studio's copy has it once the task changed under a Done (the stale scenes): a revision on, its body rewritten
const T1_CHANGED: BoardTask = { ...T1, revision: T1.revision + 1, body: 'Open the console and sign in, then confirm the second factor on your phone. Done when the dashboard loads.' };
// a Mac whose name is long, for a waiting row with a due date: the row's words have to find room beside it
const WORK: StoreMachine = { ref: 'work-macbook-0000000c3', name: 'work-macbook-pro' };

// the keys of the lines the scenes' presses carry: a line's key is a UUID, as the door's verdict names it
const LINE = { done: '00000000-0000-4000-8000-0000000000d1', defer: '00000000-0000-4000-8000-0000000000d2', applied: '00000000-0000-4000-8000-0000000000d3' };
// the pin's deferred t4 with a due date as well: a Later row of two dates
const LATER_DUE: BoardTask = pinTask({ due: '2027-01-05' }, 't4');
const DONE_NOTE = 'Signed in and the dashboard loads.';
const done = doneLine({ key: LINE.done, task: 't1', revision: T1.revision, text: DONE_NOTE, wake: null });
const DEFER_NOTE = 'After the printer reopens.';
const defer = deferLine({ key: LINE.defer, task: 't1', revision: T1.revision, text: DEFER_NOTE, until: '2026-12-01', wake: null });

type Answered = Extract<PressStanding, { state: 'answered' }>;
/** A press of `line` and where it stands. */
type Pressing = { key: string; line: BoardActLine; standing: 'waiting' | 'handed' | 'unknown' | Answered };

interface PartOptions {
  copy: PartCopy;
  presses?: Pressing[];
  stubs?: BoardStub[];
  unread?: number;
}

/** One machine's store part over `tasks`, its presses put in place through its fixture host. What its host says the
 *  door takes is read from the part's copy as S14 has it (the set's own tests, with the kind on and not read-only;
 *  Dismiss not until H3 names it), and its read prints what a reader of that set prints (B8's `defers`), as M3's
 *  `boardOfCopy` will. */
async function storePart(machine: StoreMachine, tasks: BoardTask[], options: PartOptions): Promise<BoardPart> {
  const { copy } = options;
  const set = copy.set ?? undefined;
  const writable = copy.on && !copy.readOnly && !copy.gone;
  const unknown = options.presses?.find((press) => press.standing === 'unknown');
  const host = storeBoardHost({
    markdown: { diagrams: false }, // the hosted page's host (S19)
    takesReopen: writable && setTakesReopen(set),
    takesDefer: writable && setTakesDefer(set),
    ...(unknown && { outcome: () => ({ unknown: unknown.key, retry: () => new Promise<{ key: string }>(() => {}) }) }), // `PressUnknown`, its retry never answered
  });
  for (const { key, line, standing } of options.presses ?? []) {
    const recorded = ago(5);
    if (standing === 'unknown') await host.press(line);
    else if (standing === 'waiting' || standing === 'handed') host.fixture.summary({ key, kind: 'task', record: line.task, recorded, state: standing, parts: 0 }, [line]);
    else host.fixture.view({ fate: standing, kind: 'task', record: line.task, recorded }, [line]); // read by its key, its lines held by the page that sent it
  }
  const board: BoardRead = { ok: true, board: { v: 1, seq: 9, tasks, set: SET }, ...(setTakesDefer(set) && { defers: true as const }) };
  const stubs = options.stubs ?? [];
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
    ...(options.unread !== undefined && { unread: options.unread }),
    host,
    presses: host.fixture.presses,
    copy,
  };
}

/** The surface around the board: the memory, the chosen task, the Mac filter and the view, kept outside it as a page keeps them. */
function Board({ parts, chosen, memory }: { parts: BoardPart[]; chosen: TaskRef | null; memory: BoardMemory }) {
  const [kept] = useState(() => keptMemory(memory));
  const current = useKeptMemory(kept);
  const [picked, setPicked] = useState(chosen);
  const [machine, setMachine] = useState<string | null>(null);
  const [view, setView] = useState<BoardView>(DEFAULT_BOARD_VIEW);
  return (
    <div className="flex h-full flex-col">
      <TaskBoard parts={parts} chosen={picked} onChoose={setPicked} machine={machine} onMachine={setMachine} view={view} onView={setView} memory={current} onMemory={kept.apply} />
    </div>
  );
}

const answered = (key: string, rest: { receipt: Record<string, unknown> } | { refusal: 'read-only' }): Answered =>
  'receipt' in rest ? { key, state: 'answered', at: ago(2), receipt: rest.receipt, verdicts: {} } : { key, state: 'answered', at: ago(2), refusal: rest.refusal };
const STALE = { v: 1, key: LINE.done, act: 'done', verdict: 'stale', task: 't1', revision: T1.revision + 1, state: 'open' };
const UNTIL_PAST = { v: 1, key: LINE.defer, act: 'defer', verdict: 'refused', reason: 'until-past' };

/** A memory as M3's fold leaves it for a press not applied: marked folded, and the task's field holding `note`. */
const folded = (press: string, note: string): BoardMemory => ({
  ...EMPTY_BOARD_MEMORY,
  presses: { [pressMark(STUDIO.ref, press)]: 'folded' },
  tasks: { [taskKey(STUDIO.ref, 't1')]: { ...EMPTY_TASK_MEMORY, note } },
});

const studioT1: TaskRef = { machine: STUDIO.ref, task: 't1' };
const loft = () => storePart(LOFT, LOFT_TASKS, { copy: fresh(SET) });
const studio = (options: Partial<PartOptions> = {}, tasks = STUDIO_TASKS) => storePart(STUDIO, tasks, { copy: fresh(SET), ...options });
const STALE_TASKS = [T1_CHANGED, ...STUDIO_TASKS.slice(1)];

type Scene = { parts: () => Promise<BoardPart[]>; chosen: TaskRef | null; memory?: BoardMemory };

const SCENES: Record<string, Scene> = {
  // 1, 2: the list of two machines, studio's copy behind, loft's private count and a record it cannot read
  list: { parts: async () => [await studio({ copy: behind(SET) }), await storePart(LOFT, LOFT_TASKS, { copy: fresh(SET, { private: 2 }), unread: 1 })], chosen: studioT1 },
  filter: { parts: async () => [await studio({ copy: behind(SET) }), await storePart(LOFT, LOFT_TASKS, { copy: fresh(SET, { private: 2 }), unread: 1 })], chosen: { machine: LOFT.ref, task: 't1' } },
  // 3 to 5: a Done with a note, waiting, handed, of unknown arrival
  waiting: { parts: async () => [await studio({ presses: [{ key: 'press-studio-waiting', line: done, standing: 'waiting' }] }), await loft()], chosen: studioT1 },
  handed: { parts: async () => [await studio({ presses: [{ key: 'press-studio-handed', line: done, standing: 'handed' }] }), await loft()], chosen: studioT1 },
  // 3: a waiting Done on a task with a due date, on a Mac with a long name: the row's words and the date have to find
  // room beside it; and on Later, an applied Done the copy does not show yet, on a deferred task with a due date too
  'waiting-due': {
    parts: async () => [
      await storePart(WORK, [...STUDIO_TASKS, LATER_DUE], {
        copy: fresh(SET),
        presses: [
          { key: 'press-work-waiting', line: doneLine({ key: LINE.done, task: 't2', revision: STUDIO_TASKS[1]!.revision, text: 'Rotated.', wake: null }), standing: 'waiting' },
          { key: 'press-work-applied', line: doneLine({ key: LINE.applied, task: 't4', revision: LATER_DUE.revision, text: '', wake: null }), standing: answered('press-work-applied', { receipt: { v: 1, key: LINE.applied, act: 'done', verdict: 'applied', task: 't4', revision: LATER_DUE.revision + 1, state: 'done', outcome: 't4.9', told: 'now' } }) },
        ],
      }),
      await loft(),
    ],
    chosen: null,
  },
  unknown: { parts: async () => [await studio({ presses: [{ key: 'press-studio-unknown', line: done, standing: 'unknown' }] }), await loft()], chosen: studioT1 },
  // 6: a Done not applied as `stale`, its note given back to the empty field; the same with other words in the field; one refused `read-only`
  'stale-given-back': {
    parts: async () => [await studio({ presses: [{ key: 'press-studio-stale', line: done, standing: answered('press-studio-stale', { receipt: STALE }) }] }, STALE_TASKS), await loft()],
    chosen: studioT1,
    memory: folded('press-studio-stale', DONE_NOTE),
  },
  'stale-other-words': {
    parts: async () => [await studio({ presses: [{ key: 'press-studio-stale', line: done, standing: answered('press-studio-stale', { receipt: STALE }) }] }, STALE_TASKS), await loft()],
    chosen: studioT1,
    memory: folded('press-studio-stale', 'The console asks for a second factor now.'),
  },
  'refused-read-only': {
    // the Mac has been set read-only since, as its copy now says: the card under the note offers nothing (state 9's)
    parts: async () => [await studio({ copy: fresh(SET, { readOnly: true }), presses: [{ key: 'press-studio-refused', line: done, standing: answered('press-studio-refused', { refusal: 'read-only' }) }] }), await loft()],
    chosen: studioT1,
    memory: folded('press-studio-refused', DONE_NOTE),
  },
  // 7: a deferral refused `until-past`, its note given back; and Later from a copy whose set takes deferrals
  'until-past': {
    parts: async () => [await studio({ presses: [{ key: 'press-studio-defer', line: defer, standing: answered('press-studio-defer', { receipt: UNTIL_PAST }) }] }), await loft()],
    chosen: studioT1,
    memory: folded('press-studio-defer', DEFER_NOTE),
  },
  later: {
    parts: async () => [
      await storePart(STUDIO, [...STUDIO_TASKS, pinTask({}, 't4'), pinTask({ id: 't8', class: 'blocking', title: 'Book the van for the move', deferred: { seq: 8, at: ago(24 * 60), until: null, text: '', outcome: 't8.1' } })], {
        copy: fresh(SET),
      }),
      await loft(),
    ],
    chosen: { machine: STUDIO.ref, task: 't4' },
  },
  // 8: a blocking task's stub, and another's
  stub: {
    parts: async () => [
      await studio({
        stubs: [
          { id: 't12', title: 'Reconcile the year’s receipts', state: 'open', blocking: true },
          { id: 't14', title: 'Read the long import log', state: 'open', blocking: false },
        ],
      }),
      await loft(),
    ],
    chosen: { machine: STUDIO.ref, task: 't12' },
  },
  // 9: a read-only part's card; a part that is gone
  'read-only': { parts: async () => [await studio({ copy: fresh(SET, { readOnly: true }) }), await loft()], chosen: studioT1 },
  gone: { parts: async () => [await studio(), await storePart(LOFT, [], { copy: fresh(SET, { gone: true, heard: ago(31 * 24 * 60), listed: ago(31 * 24 * 60) }) })], chosen: studioT1 },
};

export const BOARD_SCENES = Object.keys(SCENES);

/** The board drawn for `name`; `list`: start on the list, with no card chosen. */
export async function boardScene(name: string, list: boolean) {
  const scene = SCENES[name]!;
  const parts = await scene.parts();
  return <Board parts={parts} chosen={list ? null : scene.chosen} memory={scene.memory ?? EMPTY_BOARD_MEMORY} />;
}
