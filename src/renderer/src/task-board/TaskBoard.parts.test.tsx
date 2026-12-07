// A board of several machines' parts, drawn from props (the hosted store's H7, M2: docs/doperpowers/plans/2026-12-06-
// hosted-store-h7-components.md, S2 to S4, S6, S8 to S10, S12 to S14, S17; "The look", KS1 to KS10). Equal ids stay apart
// by the task's key; a line names the task's own id and goes through its own part's host; each state of the look is
// drawn from the parts' reads, presses and copies and from the memory. How a store's part sends, folds and cancels a
// press is TaskBoard.store.test.tsx's (M3).
// "studio" and "loft" are two fixture machines.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PartCopy, PressStanding, StorePress } from '@shared/store-host/host';
import { doneLine, commentLine } from '@shared/task-board/lines';
import type { AttachedFileLoad, LinkedCopyLoad } from '@shared/attached-files/host';
import type { BoardActLine, BoardActResult, BoardFile, BoardLink, BoardRead, BoardTask } from '@shared/task-board/model';
import { taskKey } from '@shared/task-board/presses';
import { DEFAULT_BOARD_VIEW, type BoardView } from '@shared/task-board/view';
import type { TaskBoardHost } from './host';
import { EMPTY_BOARD_MEMORY, EMPTY_TASK_MEMORY, pressMark, taskMemory, type BoardMemory } from './memory';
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

function part(machine: typeof STUDIO, tasks: BoardTask[], changes: Partial<BoardPart> = {}, closedTasks: BoardTask[] = []): BoardPart {
  const board = snapshot(tasks);
  return {
    machine,
    board,
    closed: closedTasks.length === 0 ? null : snapshot(closedTasks),
    card: (id) => {
      const stub = changes.stubs?.find((entry) => entry.id === id);
      if (stub !== undefined) return { stub };
      const task = [...tasks, ...closedTasks].find((entry) => entry.id === id);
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

  it('presses a store’s part’s line through its own host, naming the task’s own id (M3)', async () => {
    wide();
    const host = storeBoardHost();
    const loft = doorHost();
    render(<Surface parts={[part(STUDIO, [T7_STUDIO], { host, copy: fresh() }), part(LOFT, [T7_LOFT], { host: loft })]} chosen={{ machine: STUDIO.ref, task: 't7' }} />);
    await userEvent.click(button('Done')!);
    await settle();
    expect(host.pressed.map((line) => [line.act, line.task])).toEqual([['done', 't7']]);
    expect(loft.lines).toEqual([]);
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
    expect(card().querySelector('[data-task-behind]')!.textContent).toBe('studio · copy from 2h ago');
    // the exact time a press away, by pointer, touch or key, on the list's line and the card's alike
    for (const line of [lines[0]!, card().querySelector('[data-task-behind]')!]) {
      const toggle = within(line as HTMLElement).getByRole('button', { name: 'studio · copy from 2h ago' });
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      fireEvent.click(toggle);
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      expect(line.querySelector('[data-task-behind-exact]')!.textContent).toMatch(/^ · \S/);
    }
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
    expect(rowOf('t7', STUDIO).querySelector('[data-task-age]')!.textContent).toBe('Applied on studio');
    expect(rowOf('t7', STUDIO).querySelector('[data-task-awaiting-tail]')!.textContent).toBe(' · updating'); // after the words' Mac part, kept when that gives way
    expect(screen.getByRole('tab', { name: /Open/ }).textContent).toBe('Open2');
  });

  it('takes nothing out of the counts for a waiting comment', () => {
    render(<Surface parts={[studio([pressOf(commentLine({ key: KEY, task: 't7', text: 'soon', wake: null }), { state: 'waiting' })]), part(LOFT, [T3_LOFT])]} />);
    expect(rowOf('t7', STUDIO).hasAttribute('data-task-waiting')).toBe(false);
    expect(screen.getByRole('tab', { name: /Open/ }).textContent).toBe('Open3');
  });

  it('draws a waiting Done on its card above the acts, with what was sent and a Take back, and Done, Decline and Dismiss off', () => {
    wide();
    render(<Surface parts={[studio([pressOf(done('paid it'), { state: 'waiting' })]), part(LOFT, [T3_LOFT])]} chosen={{ machine: STUDIO.ref, task: 't7' }} />);
    const line = card().querySelector('[data-task-press-is="open"]') as HTMLElement;
    expect(line.textContent).toContain('Done');
    expect(line.textContent).toContain('paid it');
    expect(line.querySelector('[data-task-press-standing]')!.textContent).toBe('Sent · waiting for studio');
    expect(within(line).getByRole('button', { name: 'Take back' })).toBeTruthy();
    expect(button('Done')).toBeNull();
    expect(button('Decline')).toBeNull();
    expect(button('Dismiss')).toBeNull();
    expect(button('Comment')).not.toBeNull();
    expect(within(card()).getByRole('textbox').getAttribute('placeholder')).toBe('A comment'); // Comment its one act
    expect(card().querySelector('[data-task-sentence]')).toBeNull(); // nothing is heard at once while the Done is out
  });

  it('offers no Take back once the press is handed, in its Mac’s words', () => {
    wide();
    render(<Surface parts={[studio([pressOf(done(), { state: 'handed' })]), part(LOFT, [T3_LOFT])]} chosen={{ machine: STUDIO.ref, task: 't7' }} />);
    const line = card().querySelector('[data-task-press-is="open"]') as HTMLElement;
    expect(line.querySelector('[data-task-press-standing]')!.textContent).toBe('Sent · studio has it');
    expect(within(line).queryByRole('button', { name: 'Take back' })).toBeNull();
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
    expect(line.textContent).toContain('The connection dropped, so it is not known whether this was sent. Sending again is safe.');
    expect(within(line).getByRole('button', { name: 'Send again' })).toBeTruthy();
    for (const name of ['Done', 'Decline', 'Comment']) expect(button(name)).toBeNull();
    expect(within(card()).queryByRole('textbox')).toBeNull(); // nothing can be sent, so no field
    expect(card().textContent).not.toContain('Not sent');
  });
});

describe('a press not applied (KS7)', () => {
  const stale: PressStanding = { key: 'p', state: 'answered', at: ago(1000), receipt: { v: 1, key: KEY, act: 'done', verdict: 'stale', task: 't7', revision: 4, state: 'open' }, verdicts: {} };

  it('draws a folded answer as a note above the task, with the reason and what was sent, until it is closed', async () => {
    wide();
    const press = pressOf(done('paid it'), stale);
    const kept = keptMemory({ ...EMPTY_BOARD_MEMORY, presses: { [pressMark(STUDIO.ref, press.key)]: 'folded' } });
    render(<Surface parts={[part(STUDIO, [T7_STUDIO], { host: storeBoardHost(), copy: fresh(), presses: [press] }), part(LOFT, [T3_LOFT])]} kept={kept} chosen={{ machine: STUDIO.ref, task: 't7' }} />);
    const note = card().querySelector('[data-task-press-note]') as HTMLElement;
    expect(note.textContent).toContain('Not applied: the task changed before your Done arrived.');
    expect(note.querySelector('[data-task-press-sent]')!.textContent).toBe('Done paid it');
    expect(within(note).queryByRole('button', { name: 'Use this note' })).toBeNull(); // the field holds no other words
    expect(screen.getByRole('tab', { name: /Open/ }).textContent).toBe('Open2'); // the task counts again
    await userEvent.click(within(note).getByRole('button', { name: 'Close' }));
    expect(card().querySelector('[data-task-press-note]')).toBeNull();
    expect(kept.get().presses).toEqual({ [pressMark(STUDIO.ref, press.key)]: 'closed' });
  });

  it('puts the sent note in place of other words in the field, and folds an answer the memory has not, by itself (M3)', async () => {
    wide();
    const press = pressOf(done('paid it'), stale);
    const other = pressOf(done('second try'), { key: 'q', state: 'answered', at: ago(1000), refusal: 'read-only' });
    const kept = keptMemory({ ...EMPTY_BOARD_MEMORY, presses: { [pressMark(STUDIO.ref, press.key)]: 'folded' }, tasks: { [taskKey(STUDIO.ref, 't7')]: { ...EMPTY_TASK_MEMORY, note: 'newer words' } } });
    render(<Surface parts={[part(STUDIO, [T7_STUDIO], { host: storeBoardHost(), copy: fresh(), presses: [press, other] }), part(LOFT, [T3_LOFT])]} kept={kept} chosen={{ machine: STUDIO.ref, task: 't7' }} />);
    expect(card().querySelectorAll('[data-task-press-note]')).toHaveLength(2); // `other`, unmarked, is folded at the first render
    expect(kept.get().presses?.[pressMark(STUDIO.ref, other.key)]).toBe('folded');
    await userEvent.click(within(card().querySelector(`[data-task-press-note="${press.key}"]`) as HTMLElement).getByRole('button', { name: 'Use this note' }));
    expect(taskMemory(kept.get(), taskKey(STUDIO.ref, 't7')).note).toBe('paid it');
    expect(card().querySelector(`[data-task-press-note="${press.key}"] [data-task-press-sent]`)).toBeNull(); // the field holds it now: it is not drawn twice
  });
});

describe('a row’s one status (fix round 2)', () => {
  const t9 = pinTask({ id: 't9', class: 'needed', updated: false });
  const studio = (presses: StorePress<BoardActLine>[]) => part(STUDIO, [T7_STUDIO, t9], { host: storeBoardHost(), copy: fresh(), presses });
  const folded = (...presses: StorePress<BoardActLine>[]) => keptMemory({ ...EMPTY_BOARD_MEMORY, presses: Object.fromEntries(presses.map((press) => [pressMark(STUDIO.ref, press.key), 'folded' as const])) });
  const status = () => {
    const age = rowOf('t7', STUDIO).querySelector('[data-task-age]')!;
    return { words: age.textContent, flag: age.hasAttribute('data-task-flag'), awaiting: age.hasAttribute('data-task-awaiting'), accent: age.querySelector('[data-task-awaiting-lead]')!.classList.contains('text-accent') };
  };
  const refused = (): PressStanding => ({ key: 'r', state: 'answered', at: ago(1000), refusal: 'read-only' });

  it('says an arrival not known over a waiting Done, in the accent, and keeps the Done out of the counts', () => {
    render(<Surface parts={[studio([pressOf(done(), { state: 'waiting' }), pressOf(commentLine({ key: KEY, task: 't7', text: 'soon', wake: null }), { state: 'unknown' })]), part(LOFT, [T3_LOFT])]} />);
    expect(status()).toEqual({ words: 'Not confirmed', flag: true, awaiting: false, accent: true });
    expect(screen.getByRole('tab', { name: /Open/ }).textContent).toBe('Open2');
  });

  it('says a newer waiting Done over an older press not applied, muted', () => {
    const older = pressOf(done('first try'), refused());
    render(<Surface parts={[studio([older, pressOf(done(), { state: 'waiting' })]), part(LOFT, [T3_LOFT])]} kept={folded(older)} />);
    expect(status()).toEqual({ words: 'Sent · waiting for studio', flag: false, awaiting: true, accent: false });
    expect(screen.getByRole('tab', { name: /Open/ }).textContent).toBe('Open2');
  });

  it('says a known refusal is not applied, and an answer it cannot read is unread, which may have applied it', () => {
    const refusal = pressOf(done(), refused());
    render(<Surface parts={[studio([refusal]), part(LOFT, [T3_LOFT])]} kept={folded(refusal)} />);
    expect(status()).toEqual({ words: 'Not applied', flag: true, awaiting: false, accent: true });
    cleanup();
    const unreadable = pressOf(done(), { key: 'u', state: 'answered', at: ago(1000), receipt: { v: 1, key: KEY, act: 'done', verdict: 'applied' }, verdicts: {} });
    render(<Surface parts={[studio([unreadable]), part(LOFT, [T3_LOFT])]} kept={folded(unreadable)} />);
    expect(status()).toEqual({ words: 'Answer unread', flag: true, awaiting: false, accent: true });
    expect(screen.getByRole('tab', { name: /Open/ }).textContent).toBe('Open3'); // counted as any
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
      '1 task on studio can’t be shown here. Open it on studio.',
      '3 tasks on loft can’t be shown here. Open them on loft.',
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
    expect(document.querySelector(`[data-task-part="gone"][data-task-machine="${LOFT.ref}"]`)!.textContent).toBe('loft is not shown: not heard from for 30 days. It is shown again once loft is on and online.');
    expect(document.querySelector(`[data-task-part="behind"][data-task-machine="${LOFT.ref}"]`)).toBeNull(); // gone says it all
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

  it('keeps a press’s mark by its machine: the same key closed on loft leaves studio’s to be folded and drawn', () => {
    wide();
    const stale: PressStanding = { key: 'p', state: 'answered', at: ago(1000), receipt: { v: 1, key: KEY, act: 'done', verdict: 'stale', task: 't7', revision: 4, state: 'open' }, verdicts: {} };
    const studioPress = { ...pressOf(done('paid it'), stale), key: 'press-shared' };
    const loftPress = { ...pressOf(done('mine'), stale), key: 'press-shared' };
    const kept = keptMemory({ ...EMPTY_BOARD_MEMORY, presses: { [pressMark(LOFT.ref, 'press-shared')]: 'closed' } });
    render(<Surface parts={[part(STUDIO, [T7_STUDIO], { host: storeBoardHost(), copy: fresh(), presses: [studioPress] }), part(LOFT, [T7_LOFT], { host: storeBoardHost(), copy: fresh(), presses: [loftPress] })]} kept={kept} chosen={{ machine: STUDIO.ref, task: 't7' }} />);
    expect(card().querySelector('[data-task-press-note]')).not.toBeNull();
    expect(kept.get().presses).toEqual({ [pressMark(LOFT.ref, 'press-shared')]: 'closed', [pressMark(STUDIO.ref, 'press-shared')]: 'folded' });
    pressRow('t7', LOFT);
    expect(card().querySelector('[data-task-press-note]')).toBeNull();
  });

  it('settles a door’s answer on the task it was pressed for, though the other machine’s host minted the same key', async () => {
    wide();
    const line = commentLine({ key: '00000000-0000-4000-8000-000000000001', task: 't7', text: 'a note', wake: null });
    const studio = doorHost();
    const loft = doorHost({ newKey: () => line.key }); // the key studio's pending act is under
    const kept = keptMemory({ ...EMPTY_BOARD_MEMORY, tasks: { [taskKey(STUDIO.ref, 't7')]: { ...EMPTY_TASK_MEMORY, note: 'studio’s draft', pending: { key: line.key, line, state: 'not-sent' } } } });
    render(<Surface parts={[part(STUDIO, [T7_STUDIO], { host: studio }), part(LOFT, [T7_LOFT], { host: loft })]} kept={kept} chosen={{ machine: LOFT.ref, task: 't7' }} />);
    await userEvent.type(within(card()).getByRole('textbox'), 'loft’s');
    await userEvent.click(button('Comment')!);
    await settle();
    expect(loft.lines.map((sent) => sent.key)).toEqual([line.key]);
    expect(taskMemory(kept.get(), taskKey(LOFT.ref, 't7')).pending).toBeNull();
    expect(taskMemory(kept.get(), taskKey(STUDIO.ref, 't7')).pending?.state).toBe('not-sent');
    expect(taskMemory(kept.get(), taskKey(STUDIO.ref, 't7')).note).toBe('studio’s draft');
  });

  it('counts a deferred task with a waiting Done in neither Later nor its heading, and draws its row', () => {
    const deferred = pinTask({ id: 't8', class: 'blocking', updated: false, deferred: { seq: 7, at: ago(1000), until: null, text: '', outcome: 't8.1' } });
    const read: BoardRead = { ok: true, board: { v: 1, seq: 3, tasks: [T7_STUDIO, deferred], set: 9 }, defers: true };
    render(<Surface parts={[part(STUDIO, [T7_STUDIO, deferred], { board: read, host: storeBoardHost(), copy: fresh(), presses: [pressOf(doneLine({ key: KEY, task: 't8', revision: 3, text: '', wake: null }), { state: 'waiting' })] }), part(LOFT, [T3_LOFT])]} />);
    expect(screen.getByRole('tab', { name: /Later/ }).textContent).toBe('Later0');
    fireEvent.mouseDown(screen.getByRole('tab', { name: /Later/ }));
    expect(document.querySelector('[data-task-group="blocking"] h3')!.textContent).toBe('□Blocking0');
    expect(rowOf('t8', STUDIO).hasAttribute('data-task-waiting')).toBe(true);
  });

  it('offers no Move to Open while a press’s arrival is not known', () => {
    wide();
    const deferred = pinTask({ id: 't7', class: 'blocking', updated: false, deferred: { seq: 7, at: ago(1000), until: null, text: '', outcome: 't7.1' } });
    const host = { ...storeBoardHost(), takesDefer: true };
    render(<Surface parts={[part(STUDIO, [deferred], { host, copy: fresh(), presses: [pressOf(commentLine({ key: KEY, task: 't7', text: 'x', wake: null }), { state: 'unknown' })] }), part(LOFT, [T3_LOFT])]} chosen={{ machine: STUDIO.ref, task: 't7' }} />);
    expect(card().querySelector('[data-task-deferred]')).not.toBeNull();
    expect(button('Move to Open')).toBeNull();
  });

  it('draws a waiting Done on a card the copy already shows closed, and a read-only part’s reason on a closed card', () => {
    wide();
    const closedT7 = pinTask({ id: 't7', state: 'done', updated: false, closed: { how: 'done', at: ago(1000), seq: 4, text: '' } });
    render(<Surface parts={[part(STUDIO, [], { host: storeBoardHost(), copy: fresh({ readOnly: true }), presses: [pressOf(done('paid it'), { state: 'handed' })] }, [closedT7]), part(LOFT, [T3_LOFT])]} chosen={{ machine: STUDIO.ref, task: 't7' }} />);
    const line = card().querySelector('[data-task-press-is="open"]') as HTMLElement;
    expect(line.querySelector('[data-task-press-standing]')!.textContent).toBe('Sent · studio has it');
    expect(card().querySelector('[data-task-cannot]')!.textContent).toBe('Nothing can be sent to studio from here: it is set read-only.');
  });

  it('draws Closed’s stubs with no closed read, and says by machine that a first read failed beside the rows that read', async () => {
    const closedStub: BoardStub = { id: 't15', title: 'A large closed one', state: 'done', blocking: false };
    render(<Surface parts={[part(STUDIO, [T7_STUDIO], { stubs: [closedStub] }), part(LOFT, [], { board: null, trouble: 'failed' })]} />);
    expect(document.querySelector(`[data-task-part="unreadable"][data-task-machine="${LOFT.ref}"]`)!.textContent).toBe('The tasks of loft could not be read.');
    expect(rowOf('t7', STUDIO)).not.toBeNull();
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Closed' }));
    expect(document.querySelector('[data-task-stub="t15"]')!.textContent).toContain('A large closed one');
  });

  it('offers the Mac filter and says what it hides on a Closed known only by stubs, two machines’ and no read', async () => {
    const studioStub: BoardStub = { id: 't15', title: 'A large closed one', state: 'done', blocking: false };
    const loftStub: BoardStub = { id: 't16', title: 'Another large one', state: 'declined', blocking: false };
    render(<Surface parts={[part(STUDIO, [T7_STUDIO], { stubs: [studioStub] }), part(LOFT, [T3_LOFT], { stubs: [loftStub] })]} />);
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Closed' }));
    expect(document.querySelector('[data-task-hidden]')).toBeNull();
    const filter = document.querySelector('[data-task-view="machine"]') as HTMLElement;
    expect(filter.textContent).toBe('All Macs');
    await userEvent.click(filter);
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'loft' }));
    expect(document.querySelector('[data-task-stub="t15"]')).toBeNull();
    expect(document.querySelector('[data-task-stub="t16"]')).not.toBeNull();
    expect(document.querySelector('[data-task-hidden]')!.textContent).toContain('1 of 2 shown');
  });
});

// The Task Board's B9 shares one path with H7b (H7's "How it lands"): the board hands the card whether the chosen read
// allows linked copies (B9's N17), and H7b changed how the board chooses that read. The same card, its read allowing
// copies and not, on a mount of one board and on a part of a door's host and of a store's
describe('a card’s linked copies through the board (B9’s N17; H7’s "How it lands")', () => {
  const REPORT: BoardLink = { path: 'docs/report.md', id: '1'.repeat(64), kind: 'text/plain', bytes: 10, at: ago(60_000) };
  const LINKED = pinTask({ id: 't7', class: 'blocking', title: 'Read the report', body: 'Read [the report](docs/report.md).', links: [REPORT], files: [], comments: [], outcomes: [], updated: false });
  const linked: TaskBoardHost['linked'] = () => Promise.resolve<LinkedCopyLoad>({ ok: false, why: 'gone' });
  const read = (links: boolean) => (id: string) => (id === 't7' ? { task: LINKED, seq: 3, set: 11, files: true, links } : ('none' as const));
  const copies = () => card().querySelectorAll('[data-linked-copy]').length;

  it.each([true, false])('draws the body’s link to its copy where the chosen read allows copies (%s), on a mount of one board', async (links) => {
    wide();
    render(<TaskBoard board={snapshot([LINKED], 3, 11)} closed={null} card={read(links)} chosen="t7" onChoose={() => {}} view={DEFAULT_BOARD_VIEW} onView={() => {}} host={doorHost({ linked })} memory={EMPTY_BOARD_MEMORY} onMemory={() => {}} />);
    await waitFor(() => expect(card().querySelector('[data-task-markdown] a, [data-task-markdown] button, [data-task-markdown] [data-link-refused]')).not.toBeNull());
    expect(copies()).toBe(links ? 1 : 0);
  });

  it.each([true, false])('draws the body’s link to its copy where the chosen read allows copies (%s), on a door’s part and on a store’s', async (links) => {
    wide();
    for (const host of [doorHost({ linked }), { ...storeBoardHost(), linked }]) {
      render(<Surface parts={[part(STUDIO, [LINKED], { host, card: read(links) }), part(LOFT, [T3_LOFT])]} chosen={{ machine: STUDIO.ref, task: 't7' }} />);
      await waitFor(() => expect(card().querySelector('[data-task-markdown] a, [data-task-markdown] button, [data-task-markdown] [data-link-refused]')).not.toBeNull());
      expect(copies()).toBe(links ? 1 : 0);
      cleanup();
    }
  });
});
