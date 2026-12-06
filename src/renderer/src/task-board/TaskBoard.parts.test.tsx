// A board of several machines' parts, drawn from props (the hosted store's H7, M2: docs/doperpowers/plans/2026-12-06-
// hosted-store-h7-components.md, S2 to S4, S6, S8 to S10, S12 to S14, S17; "The look", KS1 to KS10). Equal ids stay apart
// by the task's key; a line names the task's own id and goes through its own part's host; each state of the look is
// drawn from the parts' reads, presses and copies and from the memory, and a store's part sends nothing yet (M3).
// "studio" and "loft" are two fixture machines.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PartCopy, PressStanding, StorePress } from '@shared/store-host/host';
import { doneLine, commentLine } from '@shared/task-board/lines';
import type { BoardActLine, BoardActResult, BoardRead, BoardTask } from '@shared/task-board/model';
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

const snapshot = (tasks: BoardTask[], seq = 3, set = 9): BoardRead => ({ ok: true, board: { v: 1, seq, tasks, set } });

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

// A fresh copy: heard a minute ago, on, not read-only, at set 9, nothing private
const fresh = (changes: Partial<PartCopy> = {}): PartCopy => ({ listed: ago(60_000), heard: ago(60_000), gone: false, on: true, readOnly: false, set: 9, private: 0, ...changes });

function part(machine: typeof STUDIO, tasks: BoardTask[], changes: Partial<BoardPart> = {}): BoardPart {
  const board = snapshot(tasks);
  return {
    machine,
    board,
    closed: null,
    card: (id) => {
      const stub = changes.stubs?.find((entry) => entry.id === id);
      if (stub !== undefined) return { stub };
      const task = tasks.find((entry) => entry.id === id);
      return task === undefined ? 'none' : { task, seq: 3, set: 9 };
    },
    stubs: [],
    host: doorHost(),
    presses: [],
    copy: null,
    ...changes,
  };
}

// A surface of several machines: the memory, the chosen task, the Mac filter and the view kept outside the board
function Surface(props: { parts: BoardPart[]; chosen?: TaskRef | null; memory?: BoardMemory; machine?: string | null; kept?: ReturnType<typeof keptMemory> }) {
  const [own] = useState(() => props.kept ?? keptMemory(props.memory ?? EMPTY_BOARD_MEMORY));
  const memory = useKeptMemory(own);
  const [chosen, setChosen] = useState<TaskRef | null>(props.chosen ?? null);
  const [machine, setMachine] = useState<string | null>(props.machine ?? null);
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
const pressOf = (line: BoardActLine | null, standing: PressStanding, record = line?.task ?? 't7'): StorePress<BoardActLine> => ({ key: `press-${(made += 1)}`, record, recorded: standing.state === 'unknown' ? null : ago(60_000), lines: line === null ? null : [line], standing });
const done = (text = 'paid it') => doneLine({ key: KEY, task: 't7', revision: 3, text, wake: null });

describe('equal ids stay apart (S3, clause 1)', () => {
  it('draws two machines’ t7 as two rows, and choosing one opens its card and no other’s', () => {
    wide();
    render(<Surface parts={[part(STUDIO, [T7_STUDIO]), part(LOFT, [T7_LOFT, T3_LOFT])]} />);
    expect(rowOf('t7', STUDIO).textContent).toContain('Pay the printer’s invoice');
    expect(rowOf('t7', LOFT).textContent).toContain('Renew the loft’s data key');
    pressRow('t7', LOFT);
    expect(card().textContent).toContain('Renew the loft’s data key');
    expect(card().textContent).not.toContain('Pay the printer’s invoice');
    expect(rowOf('t7', LOFT).querySelector('[aria-current="true"]')).not.toBeNull();
    expect(rowOf('t7', STUDIO).querySelector('[aria-current="true"]')).toBeNull();
  });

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

  it('presses nothing on a store’s part yet (M3)', async () => {
    wide();
    const host = storeBoardHost();
    render(<Surface parts={[part(STUDIO, [T7_STUDIO], { host, copy: fresh() }), part(LOFT, [T7_LOFT])]} chosen={{ machine: STUDIO.ref, task: 't7' }} />);
    await userEvent.click(button('Done')!);
    await settle();
    expect(host.pressed).toEqual([]);
  });
});

describe('one list, a Mac filter, labels (S8, S10; KS1, KS2; clause 2)', () => {
  it('names each row’s Mac and offers the Mac filter where there is more than one part', async () => {
    render(<Surface parts={[part(STUDIO, [T7_STUDIO]), part(LOFT, [T7_LOFT, T3_LOFT])]} />);
    expect(rowOf('t7', STUDIO).querySelector('[data-task-mac]')!.textContent).toBe('studio · ');
    expect(rowOf('t3', LOFT).querySelector('[data-task-mac]')!.textContent).toBe('loft · ');
    expect(screen.getByRole('tab', { name: /Open/ }).textContent).toBe('Open3');
    const filter = document.querySelector('[data-task-view="machine"]') as HTMLElement;
    expect(filter.textContent).toBe('All Macs');
    await userEvent.click(filter);
    expect(screen.getAllByRole('menuitemradio').map((item) => item.textContent)).toEqual(['All Macs', 'studio', 'loft']);
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'loft' }));
    expect(rowOf('t7', STUDIO)).toBeNull();
    expect(rowOf('t7', LOFT)).not.toBeNull();
    expect(document.querySelector('[data-task-hidden]')!.textContent).toContain('2 of 3 shown');
    expect(document.querySelector('[data-task-hidden-blocking]')!.textContent).toContain('1 blocking hidden');
    expect(screen.getByRole('tab', { name: /Open/ }).textContent).toBe('Open3'); // the count is every Mac's
    await userEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(rowOf('t7', STUDIO)).not.toBeNull();
  });

  it('draws no label and no filter with one part', () => {
    render(<Surface parts={[part(STUDIO, [T7_STUDIO, pinTask({ id: 't3', class: 'needed' })])]} />);
    expect(document.querySelector('[data-task-mac]')).toBeNull();
    expect(document.querySelector('[data-task-view="machine"]')).toBeNull();
  });
});

describe('a part’s age (S9; KS3; clause 3)', () => {
  it('says once at the list’s head, and under a card’s head, how old a copy is whose machine has not called for an hour; on no row', () => {
    wide();
    const copy = fresh({ heard: ago(60 * 60_000), listed: ago(2 * 60 * 60_000) });
    render(<Surface parts={[part(STUDIO, [T7_STUDIO], { copy }), part(LOFT, [T7_LOFT], { copy: fresh() })]} chosen={{ machine: STUDIO.ref, task: 't7' }} />);
    const lines = [...document.querySelectorAll('[data-task-part="behind"]')];
    expect(lines.map((line) => line.textContent)).toEqual(['studio · copy from 2h ago']);
    expect(lines[0]!.getAttribute('title')).not.toBeNull(); // the exact time on a press
    expect(card().querySelector('[data-task-behind]')!.textContent).toBe('studio · copy from 2h ago');
    expect(document.querySelector('[data-task-row] [data-task-behind]')).toBeNull();
  });

  it('says nothing of a part whose machine called a minute ago, whatever its copy’s own time', () => {
    wide();
    render(<Surface parts={[part(STUDIO, [T7_STUDIO], { copy: fresh({ listed: ago(60 * 60_000), heard: ago(60_000) }) }), part(LOFT, [T7_LOFT])]} chosen={{ machine: STUDIO.ref, task: 't7' }} />);
    expect(document.querySelector('[data-task-part="behind"]')).toBeNull();
    expect(card().querySelector('[data-task-behind]')).toBeNull();
  });
});

describe('a waiting press (S6; KS4, KS5; clause 4)', () => {
  const studio = (presses: StorePress<BoardActLine>[]) => part(STUDIO, [T7_STUDIO, pinTask({ id: 't9', class: 'needed', updated: false })], { host: storeBoardHost(), copy: fresh(), presses });

  it('draws a waiting Done’s row muted with F4’s words in its age’s place, and leaves it out of its tab’s and its heading’s count', () => {
    render(<Surface parts={[studio([pressOf(done(), { state: 'waiting' })]), part(LOFT, [T3_LOFT])]} />);
    const row = rowOf('t7', STUDIO);
    expect(row.hasAttribute('data-task-waiting')).toBe(true);
    expect(row.querySelector('[data-task-age]')!.textContent).toBe('Sent · waiting for studio');
    expect(screen.getByRole('tab', { name: /Open/ }).textContent).toBe('Open2');
    expect(document.querySelector('[data-task-group="blocking"] h3')!.textContent).toBe('□Blocking0');
  });

  it('draws an applied Done the copy does not show yet the same way, in its own words', () => {
    const applied: PressStanding = { key: 'p', state: 'answered', at: ago(1000), receipt: { v: 1, key: KEY, act: 'done', verdict: 'applied', task: 't7', revision: 4, state: 'done', outcome: 't7.9', told: 'now' }, verdicts: {} };
    render(<Surface parts={[studio([pressOf(null, applied, 't7')]), part(LOFT, [T3_LOFT])]} />);
    expect(rowOf('t7', STUDIO).querySelector('[data-task-age]')!.textContent).toBe('Applied on studio · updating');
    expect(screen.getByRole('tab', { name: /Open/ }).textContent).toBe('Open2');
  });

  it('takes nothing out of the counts for a waiting comment', () => {
    render(<Surface parts={[studio([pressOf(commentLine({ key: KEY, task: 't7', text: 'soon', wake: null }), { state: 'waiting' })]), part(LOFT, [T3_LOFT])]} />);
    expect(rowOf('t7', STUDIO).hasAttribute('data-task-waiting')).toBe(false);
    expect(screen.getByRole('tab', { name: /Open/ }).textContent).toBe('Open3');
  });

  it('draws a waiting Done on its card above the acts, with what was sent and a Cancel, and Done, Decline and Dismiss off', () => {
    wide();
    render(<Surface parts={[studio([pressOf(done('paid it'), { state: 'waiting' })]), part(LOFT, [T3_LOFT])]} chosen={{ machine: STUDIO.ref, task: 't7' }} />);
    const line = card().querySelector('[data-task-press-is="open"]') as HTMLElement;
    expect(line.textContent).toContain('Done');
    expect(line.textContent).toContain('paid it');
    expect(line.querySelector('[data-task-press-standing]')!.textContent).toBe('Sent · waiting for studio');
    expect(within(line).getByRole('button', { name: 'Cancel' })).toBeTruthy();
    expect(button('Done')).toBeNull();
    expect(button('Decline')).toBeNull();
    expect(button('Dismiss')).toBeNull();
    expect(button('Comment')).not.toBeNull();
    expect(within(card()).getByRole('textbox')).toBeTruthy();
  });

  it('offers no Cancel once the press is handed, with the same words', () => {
    wide();
    render(<Surface parts={[studio([pressOf(done(), { state: 'handed' })]), part(LOFT, [T3_LOFT])]} chosen={{ machine: STUDIO.ref, task: 't7' }} />);
    const line = card().querySelector('[data-task-press-is="open"]') as HTMLElement;
    expect(line.querySelector('[data-task-press-standing]')!.textContent).toBe('Sent · waiting for studio');
    expect(within(line).queryByRole('button', { name: 'Cancel' })).toBeNull();
  });

  it('draws a waiting comment as a line of the card’s history in the same words, and the acts as they are', () => {
    wide();
    render(<Surface parts={[studio([pressOf(commentLine({ key: KEY, task: 't7', text: 'tomorrow', wake: null }), { state: 'waiting' })]), part(LOFT, [T3_LOFT])]} chosen={{ machine: STUDIO.ref, task: 't7' }} />);
    const entry = card().querySelector('[data-task-event="pressed"]') as HTMLElement;
    expect(entry.textContent).toContain('You');
    expect(entry.textContent).toContain('commented');
    expect(entry.textContent).toContain('tomorrow');
    expect(entry.querySelector('[data-task-press-standing]')!.textContent).toBe('Sent · waiting for studio');
    expect(button('Done')).not.toBeNull();
  });
});

describe('an arrival not known (KS6)', () => {
  it('says it is not known whether the press arrived and offers Send again, and no other act on the task', () => {
    wide();
    const host = storeBoardHost();
    render(<Surface parts={[part(STUDIO, [T7_STUDIO], { host, copy: fresh(), presses: [pressOf(done(), { state: 'unknown' })] }), part(LOFT, [T3_LOFT])]} chosen={{ machine: STUDIO.ref, task: 't7' }} />);
    const line = card().querySelector('[data-task-press-is="unknown"]') as HTMLElement;
    expect(line.textContent).toContain('It is not known whether this reached the hub. If it did, studio applies it as usual.');
    expect(within(line).getByRole('button', { name: 'Send again' })).toBeTruthy();
    for (const name of ['Done', 'Decline', 'Comment']) expect(button(name)).toBeNull();
    expect(card().textContent).not.toContain('Not sent');
  });
});

describe('a press not applied (KS7)', () => {
  const stale: PressStanding = { key: 'p', state: 'answered', at: ago(1000), receipt: { v: 1, key: KEY, act: 'done', verdict: 'stale', task: 't7', revision: 4, state: 'open' }, verdicts: {} };

  it('draws a folded answer as a note above the task, with the reason and what was sent, until it is closed', async () => {
    wide();
    const press = pressOf(done('paid it'), stale);
    const kept = keptMemory({ ...EMPTY_BOARD_MEMORY, presses: { [press.key]: 'folded' } });
    render(<Surface parts={[part(STUDIO, [T7_STUDIO], { host: storeBoardHost(), copy: fresh(), presses: [press] }), part(LOFT, [T3_LOFT])]} kept={kept} chosen={{ machine: STUDIO.ref, task: 't7' }} />);
    const note = card().querySelector('[data-task-press-note]') as HTMLElement;
    expect(note.textContent).toContain('The task changed before your Done arrived, so nothing was applied.');
    expect(note.querySelector('[data-task-press-sent]')!.textContent).toBe('Done paid it');
    expect(within(note).queryByRole('button', { name: 'Put it back' })).toBeNull(); // the field holds no other words
    expect(screen.getByRole('tab', { name: /Open/ }).textContent).toBe('Open2'); // the task counts again
    await userEvent.click(within(note).getByRole('button', { name: 'Close' }));
    expect(card().querySelector('[data-task-press-note]')).toBeNull();
    expect(kept.get().presses).toEqual({ [press.key]: 'closed' });
  });

  it('puts the sent note in place of other words in the field, and draws no note an answer the memory has not folded', async () => {
    wide();
    const press = pressOf(done('paid it'), stale);
    const other = pressOf(done('second try'), { key: 'q', state: 'answered', at: ago(1000), refusal: 'read-only' });
    const kept = keptMemory({ ...EMPTY_BOARD_MEMORY, presses: { [press.key]: 'folded' }, tasks: { [taskKey(STUDIO.ref, 't7')]: { ...EMPTY_TASK_MEMORY, note: 'newer words' } } });
    render(<Surface parts={[part(STUDIO, [T7_STUDIO], { host: storeBoardHost(), copy: fresh(), presses: [press, other] }), part(LOFT, [T3_LOFT])]} kept={kept} chosen={{ machine: STUDIO.ref, task: 't7' }} />);
    expect(card().querySelectorAll('[data-task-press-note]')).toHaveLength(1);
    await userEvent.click(within(card()).getByRole('button', { name: 'Put it back' }));
    expect(taskMemory(kept.get(), taskKey(STUDIO.ref, 't7')).note).toBe('paid it');
  });
});

describe('the stub (S13; KS8; clause 8)', () => {
  const blocking: BoardStub = { id: 't12', title: 'A very large brief', state: 'open', blocking: true };
  const plain: BoardStub = { id: 't14', title: 'A large note', state: 'open', blocking: false };

  it('draws a blocking stub under Blocking and another after the class headings, each counted, and a card that offers no act', () => {
    wide();
    render(<Surface parts={[part(STUDIO, [pinTask({ id: 't3', class: 'needed', updated: false })], { host: storeBoardHost(), copy: fresh(), stubs: [blocking, plain] }), part(LOFT, [T3_LOFT])]} />);
    expect(document.querySelector('[data-task-group="blocking"] [data-task-stub="t12"]')!.textContent).toContain('A very large brief');
    expect(document.querySelector('[data-task-group="blocking"] h3')!.textContent).toBe('□Blocking1');
    expect(document.querySelector('[data-task-stubs] [data-task-stub="t14"]')).not.toBeNull();
    expect(screen.getByRole('tab', { name: /Open/ }).textContent).toBe('Open4');
    fireEvent.click(document.querySelector('[data-task-stub="t12"] button')!);
    expect(card().textContent).toContain('A very large brief');
    expect(card().textContent).toContain('Too large to show here. Open it on studio.');
    expect(within(card()).queryAllByRole('button')).toHaveLength(0);
  });
});

describe('what a part says of itself (S17; KS9, KS10; clause 9)', () => {
  it('counts a part’s private records and the records it could not read, one line each at the list’s foot', () => {
    render(<Surface parts={[part(STUDIO, [T7_STUDIO], { host: storeBoardHost(), copy: fresh({ private: 2 }), unread: 1 }), part(LOFT, [T3_LOFT], { host: storeBoardHost(), copy: fresh({ private: 0 }), unread: 3 })]} />);
    expect([...document.querySelectorAll('[data-task-part="private"], [data-task-part="unread"]')].map((line) => line.textContent)).toEqual([
      '2 more on studio, from private sessions',
      '1 task on studio cannot be read by this version.',
      '3 tasks on loft cannot be read by this version.',
    ]);
  });

  it('says on a read-only part’s card why it offers no act', () => {
    wide();
    render(<Surface parts={[part(STUDIO, [T7_STUDIO], { host: storeBoardHost(), copy: fresh({ readOnly: true }) }), part(LOFT, [T3_LOFT])]} chosen={{ machine: STUDIO.ref, task: 't7' }} />);
    expect(card().querySelector('[data-task-cannot]')!.textContent).toBe('Nothing can be sent to studio from here: it is set read-only.');
    for (const name of ['Done', 'Decline', 'Comment']) expect(button(name)).toBeNull();
  });

  it('says at the list’s head that a part is switched off, or that nothing is kept of it', () => {
    render(<Surface parts={[part(STUDIO, [T7_STUDIO], { host: storeBoardHost(), copy: fresh({ on: false }) }), part(LOFT, [T3_LOFT], { host: storeBoardHost(), copy: fresh({ gone: true, heard: ago(31 * 24 * 60 * 60_000) }) })]} />);
    expect(document.querySelector(`[data-task-part="off"][data-task-machine="${STUDIO.ref}"]`)!.textContent).toBe('Tasks are switched off on studio.');
    expect(document.querySelector(`[data-task-part="gone"][data-task-machine="${LOFT.ref}"]`)!.textContent).toBe('Nothing is kept of loft: it has not been heard from for 30 days.');
    expect(document.querySelector(`[data-task-part="behind"][data-task-machine="${LOFT.ref}"]`)).toBeNull(); // gone says it all
  });
});
