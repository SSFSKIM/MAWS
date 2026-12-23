// A board of several machines' parts, drawn from props (the hosted store's H7, M2: docs/doperpowers/plans/2026-12-06-
// hosted-store-h7-components.md, S3). Equal ids stay apart by the task's key; a line names the task's own id and goes
// through its own part's host. How a store's part sends, folds and cancels a press, and each state of the look, is
// TaskBoard.store.test.tsx's (M3).
// "studio" and "loft" are two fixture machines.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PartCopy, PressStanding, StorePress } from '@shared/store-host/host';
import { commentLine, doneLine } from '@shared/task-board/lines';
import type { AttachedFileLoad } from '@shared/attached-files/host';
import type { BoardActLine, BoardActResult, BoardFile, BoardRead, BoardTask } from '@shared/task-board/model';
import { taskKey } from '@shared/task-board/presses';
import { DEFAULT_BOARD_VIEW, type BoardView } from '@shared/task-board/view';
import type { TaskBoardHost } from './host';
import { EMPTY_BOARD_MEMORY, EMPTY_TASK_MEMORY, taskMemory, type BoardMemory } from './memory';
import type { BoardPart, BoardStub, TaskRef } from './parts';
import { TaskBoard } from './TaskBoard';
import { keptMemory, useKeptMemory } from './test-support/kept-memory';
import { pinTask } from './test-support/pin';
import { storeBoardHost } from './test-support/store-host';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const STUDIO = { ref: 'studio-0000000000a1', name: 'studio' };
const LOFT = { ref: 'loft-00000000000000b2', name: 'loft' };
const NOW = Date.now();
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const KEY = '00000000-0000-4000-8000-0000000000aa';

const snapshot = (tasks: BoardTask[]): BoardRead => ({ ok: true, board: { v: 1, seq: 3, tasks, set: 9 } });

function doorHost(changes: Partial<TaskBoardHost> = {}) {
  const lines: BoardActLine[] = [];
  let keys = 0;
  const host: TaskBoardHost & { lines: BoardActLine[] } = {
    lines,
    newKey: () => `00000000-0000-4000-8000-${String((keys += 1)).padStart(12, '0')}`,
    act: (line) => {
      lines.push(line);
      const result: BoardActResult = { ok: true, verdicts: [{ v: 1, key: line.key, act: 'comment', verdict: 'applied', task: line.task, revision: 2, state: 'open', outcome: `${line.task}.1`, told: 'now' }] };
      return Promise.resolve(result);
    },
    current: () => true,
    wakesMawsSessions: false,
    takesReopen: false,
    takesFiles: false,
    openLink: () => {},
    ...changes,
  };
  return host;
}

// A fresh copy: heard a minute ago, on, not read-only, at set 9
const fresh = (): PartCopy => ({ listed: ago(60_000), heard: ago(60_000), gone: false, on: true, readOnly: false, set: 9 });

function part(machine: typeof STUDIO, tasks: BoardTask[], changes: Partial<BoardPart> = {}): BoardPart {
  return {
    machine,
    board: snapshot(tasks),
    closed: null,
    card: (id) => {
      const stub = changes.stubs?.find((entry) => entry.id === id);
      if (stub !== undefined) return { stub };
      const task = tasks.find((entry) => entry.id === id);
      return task === undefined ? 'none' : { task, seq: 3, set: 9, files: true };
    },
    stubs: [],
    host: doorHost(),
    presses: [],
    copy: null,
    ...changes,
  };
}

// A surface of several machines: the memory, the chosen task, the Mac filter and the view kept outside the board
function Surface(props: { parts: BoardPart[]; chosen?: TaskRef | null; memory?: BoardMemory; kept?: ReturnType<typeof keptMemory> }) {
  const [own] = useState(() => props.kept ?? keptMemory(props.memory ?? EMPTY_BOARD_MEMORY));
  const memory = useKeptMemory(own);
  const [chosen, setChosen] = useState<TaskRef | null>(props.chosen ?? null);
  const [machine, setMachine] = useState<string | null>(null);
  const [view, setView] = useState<BoardView>(DEFAULT_BOARD_VIEW);
  return <TaskBoard parts={props.parts} chosen={chosen} onChoose={setChosen} machine={machine} onMachine={setMachine} view={view} onView={setView} memory={memory} onMemory={own.apply} />;
}

const wide = () => vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 1280, height: 800, top: 0, left: 0, right: 1280, bottom: 800, x: 0, y: 0, toJSON: () => ({}) });
const settle = () => act(async () => {});
const rowOf = (id: string, machine: { ref: string }) => document.querySelector(`[data-task-row="${id}"][data-task-machine="${machine.ref}"]`) as HTMLElement;
const pressRow = (id: string, machine: { ref: string }) => fireEvent.click(rowOf(id, machine).querySelector('a, button')!);
const card = () => document.querySelector('[data-task-card]') as HTMLElement;
const button = (name: string) => within(card()).queryByRole('button', { name });

const T7_STUDIO = pinTask({ id: 't7', class: 'blocking', title: 'Pay the printer’s invoice', updated: false });
const T7_LOFT = pinTask({ id: 't7', class: 'blocking', title: 'Renew the loft’s data key', updated: false });
const T3_LOFT = pinTask({ id: 't3', class: 'needed', title: 'Order a paper proof', updated: false });

let made = 0;
const pressOf = (line: BoardActLine, standing: PressStanding): StorePress<BoardActLine> => ({ key: `press-${(made += 1)}`, record: line.task, recorded: standing.state === 'unknown' ? null : ago(60_000), lines: [line], standing });

describe('equal ids stay apart (S3, clause 1)', () => {
  it('keeps a note typed on one machine’s t7 off the other’s, by the task’s key', async () => {
    wide();
    const kept = keptMemory();
    render(<Surface parts={[part(STUDIO, [T7_STUDIO]), part(LOFT, [T7_LOFT])]} kept={kept} chosen={{ machine: STUDIO.ref, task: 't7' }} />);
    await userEvent.type(within(card()).getByRole('textbox'), 'mine');
    expect(taskMemory(kept.get(), taskKey(STUDIO.ref, 't7')).note).toBe('mine');
    expect(kept.get().tasks.t7).toBeUndefined();
    pressRow('t7', LOFT);
    expect((within(card()).getByRole('textbox') as HTMLTextAreaElement).value).toBe('');
  });

  it('sends a door’s part’s line through that part’s host, naming the task’s own id', async () => {
    wide();
    const studio = doorHost();
    const loft = doorHost();
    const kept = keptMemory();
    render(<Surface parts={[part(STUDIO, [T7_STUDIO], { host: studio }), part(LOFT, [T7_LOFT], { host: loft })]} kept={kept} chosen={{ machine: LOFT.ref, task: 't7' }} />);
    await userEvent.type(within(card()).getByRole('textbox'), 'a note');
    await userEvent.click(button('Comment')!);
    await settle();
    expect(loft.lines.map((line) => [line.act, line.task])).toEqual([['comment', 't7']]);
    expect(studio.lines).toEqual([]);
  });

  it('sends a door’s part’s queued file through that part’s host while the other machine’s t7 is chosen', async () => {
    wide();
    const studio = doorHost({ takesFiles: true });
    const loft = doorHost({ takesFiles: true });
    const file = { id: '1'.repeat(64), kind: 'image/png' as const, bytes: 445 };
    // loft's t7 has a comment pressed while its file staged, which has staged since: it goes as it was pressed
    const memory: BoardMemory = {
      ...EMPTY_BOARD_MEMORY,
      tasks: {
        [taskKey(LOFT.ref, 't7')]: {
          ...EMPTY_TASK_MEMORY,
          files: [{ ref: 'r1', name: 'shot.png', kind: 'image/png', state: 'staged', file: { ...file, name: 'shot.png' } }],
          queued: { act: 'comment', key: KEY, refs: ['r1'], revision: 3, text: 'see the shot', wake: null },
        },
      },
    };
    render(<Surface parts={[part(STUDIO, [T7_STUDIO], { host: studio }), part(LOFT, [T7_LOFT], { host: loft })]} memory={memory} chosen={{ machine: STUDIO.ref, task: 't7' }} />);
    await settle();
    expect(loft.lines).toEqual([commentLine({ key: KEY, task: 't7', text: 'see the shot', wake: null, files: [{ id: file.id, name: 'shot.png' }] })]);
    expect(studio.lines).toEqual([]);
    expect(card().textContent).toContain('Pay the printer’s invoice');
  });
});

describe('a row’s one status (fix round 2)', () => {
  const status = () => {
    const age = rowOf('t7', STUDIO).querySelector('[data-task-age]')!;
    return { words: age.textContent, flag: age.hasAttribute('data-task-flag'), awaiting: age.hasAttribute('data-task-awaiting'), accent: age.querySelector('[data-task-awaiting-lead]')!.classList.contains('text-accent') };
  };

  it('says an arrival not known over a waiting Done, in the accent, and keeps the Done out of the counts', () => {
    const presses = [pressOf(doneLine({ key: KEY, task: 't7', revision: 3, text: 'paid it', wake: null }), { state: 'waiting' }), pressOf(commentLine({ key: KEY, task: 't7', text: 'soon', wake: null }), { state: 'unknown' })];
    const t9 = pinTask({ id: 't9', class: 'needed', updated: false });
    render(<Surface parts={[part(STUDIO, [T7_STUDIO, t9], { host: storeBoardHost(), copy: fresh(), presses }), part(LOFT, [T3_LOFT])]} />);
    expect(status()).toEqual({ words: 'Not confirmed', flag: true, awaiting: false, accent: true });
    expect(screen.getByRole('tab', { name: /Open/ }).textContent).toBe('Open2');
  });
});

describe('what the review asked of M2a (fix round 1)', () => {
  const SHOT: BoardFile = { id: '1'.repeat(64), name: 'shot.png', kind: 'image/png', bytes: 445 };
  const filesHost = (url: string) => doorHost({ file: () => Promise.resolve<AttachedFileLoad>({ ok: true, url, release: () => {} }) });

  it('reads a file of one machine’s t7 through its own host, after the other machine’s t7 with the same file was drawn', async () => {
    wide();
    vi.stubGlobal('IntersectionObserver', undefined);
    try {
      const withShot = (task: BoardTask) => ({ ...task, body: '', files: [SHOT] });
      render(<Surface parts={[part(STUDIO, [withShot(T7_STUDIO)], { host: filesHost('blob:studio/1') }), part(LOFT, [withShot(T7_LOFT)], { host: filesHost('blob:loft/1') })]} chosen={{ machine: STUDIO.ref, task: 't7' }} />);
      await settle();
      expect(card().querySelector('img')!.getAttribute('src')).toBe('blob:studio/1');
      pressRow('t7', LOFT);
      await settle();
      expect(card().textContent).toContain('Renew the loft’s data key');
      expect(card().querySelector('img')!.getAttribute('src')).toBe('blob:loft/1');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('draws Closed’s stubs with no closed read, and says by machine that a first read failed beside the rows that read', async () => {
    const closedStub: BoardStub = { id: 't15', title: 'A large closed one', state: 'done', blocking: false };
    render(<Surface parts={[part(STUDIO, [T7_STUDIO], { stubs: [closedStub] }), part(LOFT, [], { board: null, trouble: 'failed' })]} />);
    expect(document.querySelector(`[data-task-part="unreadable"][data-task-machine="${LOFT.ref}"]`)!.textContent).toBe('The tasks of loft could not be read.');
    expect(rowOf('t7', STUDIO)).not.toBeNull();
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Closed' }));
    expect(document.querySelector('[data-task-stub="t15"]')!.textContent).toContain('A large closed one');
  });
});
