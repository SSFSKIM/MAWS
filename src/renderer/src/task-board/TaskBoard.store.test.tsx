// The board sends and reads a press (the hosted store's H7, M3: docs/doperpowers/plans/2026-12-06-hosted-store-h7-
// components.md; S3 to S7, S11, S14). A store's part presses its line through its own host, the
// card follows the press from the part's presses, an answer is folded once and never into what the person typed since,
// and Take back and Send again reach the host. Each part's host is a fixture written against Z7 (./test-support/
// store-host.ts), moved through the hub's standings by the test; a part's reads are `boardOfCopy`'s where a clause is of
// a copy. "studio" and "loft" are two fixture machines.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PressFate, StorePressView } from 'org-protocol';
import type { PartCopy } from '@shared/store-host/host';
import { boardOfCopy } from '@shared/task-board/copied';
import { commentLine, doneLine, undeferLine } from '@shared/task-board/lines';
import { setNamesDeferral, setTakesReopen, type BoardActLine, type BoardRead, type BoardTask } from '@shared/task-board/model';
import { taskKey } from '@shared/task-board/presses';
import { DEFAULT_BOARD_VIEW, type BoardView } from '@shared/task-board/view';
import type { TaskBoardHost } from './host';
import { EMPTY_BOARD_MEMORY, pressMark, taskMemory, type BoardMemory } from './memory';
import type { BoardPart, TaskRef } from './parts';
import { TaskBoard } from './TaskBoard';
import { keptMemory, useKeptMemory, type KeptMemory } from './test-support/kept-memory';
import { pinTask } from './test-support/pin';
import { storeBoardHost, type FixtureStoreBoardHost } from './test-support/store-host';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const STUDIO = { ref: 'studio-0000000000a1', name: 'studio' };
const LOFT = { ref: 'loft-00000000000000b2', name: 'loft' };
const NOW = Date.now();
const ago = (ms: number) => new Date(NOW - ms).toISOString();

const T7_STUDIO = pinTask({ id: 't7', class: 'blocking', title: 'Pay the printer’s invoice', updated: false });
const T7_LOFT = pinTask({ id: 't7', class: 'blocking', title: 'Renew the loft’s data key', updated: false });
const T3 = pinTask({ id: 't3', class: 'needed', title: 'Order a paper proof', updated: false });

const snapshot = (tasks: BoardTask[], set = 9): BoardRead => ({ ok: true, board: { v: 1, seq: 3, tasks, set } });
const fresh = (changes: Partial<PartCopy> = {}): PartCopy => ({ listed: ago(60_000), heard: ago(60_000), gone: false, on: true, readOnly: false, set: 9, ...changes });

/** A part whose host is `host`, its tasks read from `tasks()` at each render, and its presses the host's as they stand. */
function part(machine: typeof STUDIO, tasks: () => BoardTask[], host: TaskBoardHost | FixtureStoreBoardHost, changes: Partial<BoardPart> = {}): BoardPart {
  const open = () => tasks().filter((task) => task.state === 'open');
  const closed = () => tasks().filter((task) => task.state !== 'open');
  return {
    machine,
    get board() {
      return snapshot(open());
    },
    get closed() {
      return closed().length === 0 ? null : snapshot(closed());
    },
    card: (id) => {
      const task = tasks().find((entry) => entry.id === id);
      return task === undefined ? 'none' : { task, seq: task.agentSeq, set: 9, files: true };
    },
    stubs: [],
    host,
    get presses() {
      return 'fixture' in host ? host.fixture.presses : [];
    },
    copy: 'fixture' in host ? fresh() : null,
    ...changes,
  };
}

// A surface of several machines, as Fleet Web keeps one: the memory, the chosen task, the Mac filter and the view
function Surface(props: { parts: BoardPart[]; kept: KeptMemory; chosen?: TaskRef | null }) {
  const memory = useKeptMemory(props.kept);
  const [chosen, setChosen] = useState<TaskRef | null>(props.chosen ?? null);
  const [machine, setMachine] = useState<string | null>(null);
  const [view, setView] = useState<BoardView>(DEFAULT_BOARD_VIEW);
  return <TaskBoard parts={props.parts} chosen={chosen} onChoose={setChosen} machine={machine} onMachine={setMachine} view={view} onView={setView} memory={memory} onMemory={props.kept.apply} />;
}

let redrawn: (() => void) | null = null; // the mounted surface's redraw
afterEach(() => {
  redrawn = null;
});

/** Mounts the surface; `redraw` hands it the parts afresh, as a surface does when its store's copy or a host's presses
 *  move (a new array, so that the compiled board reads them again). */
function mount(parts: () => BoardPart[], options: { memory?: BoardMemory; chosen?: TaskRef | null } = {}) {
  const kept = keptMemory(options.memory ?? EMPTY_BOARD_MEMORY);
  const surface = () => <Surface parts={parts()} kept={kept} chosen={options.chosen} />;
  const view = render(surface());
  redrawn = () => view.rerender(surface());
  return { kept, redraw: settle };
}

const wide = () => vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 1280, height: 800, top: 0, left: 0, right: 1280, bottom: 800, x: 0, y: 0, toJSON: () => ({}) });
/** Lets what is out land, then draws the surface afresh. */
async function settle(): Promise<void> {
  await act(async () => {});
  await act(async () => redrawn?.());
}
const rowOf = (id: string, machine: { ref: string }) => document.querySelector(`[data-task-row="${id}"][data-task-machine="${machine.ref}"]`) as HTMLElement | null;
const pressRow = (id: string, machine: { ref: string }) => fireEvent.click(rowOf(id, machine)!.querySelector('a, button')!);
const card = () => document.querySelector('[data-task-card]') as HTMLElement;
const button = (name: string) => within(card()).queryByRole('button', { name });
const field = () => within(card()).getByRole('textbox') as HTMLTextAreaElement;
const openCount = () => screen.getByRole('tab', { name: /Open/ }).textContent;
const notes = () => [...card().querySelectorAll('[data-task-press-note]')] as HTMLElement[];
const STUDIO_T7: TaskRef = { machine: STUDIO.ref, task: 't7' };

/** Types `text` into the card's field, as the person does. */
const type = (text: string) => fireEvent.change(field(), { target: { value: text } });
/** Presses one of the card's acts, and lets the host's answer land. */
async function pressAct(name: string): Promise<void> {
  fireEvent.click(button(name)!);
  await settle();
}

type Answered = Extract<PressFate, { state: 'answered' }>;
const receipt = (host: FixtureStoreBoardHost, n: number, rest: Record<string, unknown>): Answered => {
  const line = host.pressed[n]!;
  return { key: host.fixture.presses.find((entry) => entry.lines?.[0]?.key === line.key)!.key, state: 'answered', at: ago(1000), receipt: { v: 1, key: line.key, act: line.act, ...rest }, verdicts: {} };
};
const keyOf = (host: FixtureStoreBoardHost, n: number) => host.fixture.presses.find((entry) => entry.lines?.[0]?.key === host.pressed[n]!.key)!.key;
const stale = (host: FixtureStoreBoardHost, n = 0) => receipt(host, n, { verdict: 'stale', task: 't7', revision: 4, state: 'open' });

describe('the second landing’s proof (the Purpose)', () => {
  it('draws two machines’ t7 as two rows, presses Done on one through its host, reads F4’s words with a Take back, and the door’s stale words once answered so', async () => {
    wide();
    const studio = storeBoardHost();
    const loft = storeBoardHost();
    const { redraw } = mount(() => [part(STUDIO, () => [T7_STUDIO], studio), part(LOFT, () => [T7_LOFT], loft)]);
    expect(rowOf('t7', STUDIO)).not.toBeNull();
    expect(rowOf('t7', LOFT)).not.toBeNull();
    pressRow('t7', STUDIO);
    await pressAct('Done');
    expect(studio.pressed.map((line) => [line.act, line.task])).toEqual([['done', 't7']]);
    expect(loft.pressed).toEqual([]); // clause 1: a press goes to its own part's host
    const line = card().querySelector('[data-task-press-is="open"]') as HTMLElement;
    expect(line.querySelector('[data-task-press-standing]')!.textContent).toBe('Sent · waiting for studio');
    expect(within(line).getByRole('button', { name: 'Take back' })).toBeTruthy();
    act(() => studio.fixture.fate(stale(studio)));
    await redraw();
    expect(notes().map((note) => note.textContent)).toEqual([expect.stringContaining('Not applied: the task changed before your Done arrived.')]);
    pressRow('t7', LOFT); // clause 1: what one's host answers is drawn on it alone
    expect(card().textContent).toContain('Renew the loft’s data key');
    expect(notes()).toEqual([]);
  });
});

describe('a waiting press (S5, S6; clause 4)', () => {
  const studioOnly = (host: FixtureStoreBoardHost, tasks: () => BoardTask[] = () => [T7_STUDIO, T3]) => () => [part(STUDIO, tasks, host), part(LOFT, () => [], storeBoardHost())];

  it('takes a Done’s note out of the field, draws it waiting with a Take back, and leaves the task out of the counts', async () => {
    wide();
    const host = storeBoardHost();
    const { kept } = mount(studioOnly(host), { chosen: STUDIO_T7 });
    expect(openCount()).toBe('Open2');
    type('paid it');
    await pressAct('Done');
    expect(host.pressed).toEqual([doneLine({ key: host.pressed[0]!.key, task: 't7', revision: T7_STUDIO.revision, text: 'paid it', wake: null })]);
    expect(field().value).toBe('');
    expect(taskMemory(kept.get(), taskKey(STUDIO.ref, 't7')).pending).toBeNull();
    const line = card().querySelector('[data-task-press-is="open"]') as HTMLElement;
    expect(line.textContent).toContain('paid it');
    expect(rowOf('t7', STUDIO)!.querySelector('[data-task-age]')!.textContent).toBe('Sent · waiting');
    expect(openCount()).toBe('Open1');
    expect(button('Done')).toBeNull();
  });

  it('holds the field while the host has not answered, as for a door', async () => {
    wide();
    let answer: (key: string) => void = () => {};
    const host = storeBoardHost({ outcome: () => new Promise((resolve) => (answer = (key) => resolve({ key }))) });
    const { kept } = mount(studioOnly(host), { chosen: STUDIO_T7 });
    type('paid it');
    await pressAct('Done');
    expect(taskMemory(kept.get(), taskKey(STUDIO.ref, 't7')).pending?.state).toBe('sending');
    expect(field().disabled).toBe(true);
    await act(async () => answer('press-held-1'));
    expect(taskMemory(kept.get(), taskKey(STUDIO.ref, 't7')).pending).toBeNull();
    expect(field().value).toBe('');
  });

  it('a refusal the copy shows before the host answers the press’s own call gives the note back once that call ends, and holds no other press’s', async () => {
    wide();
    let answer: (key: string) => void = () => {};
    const host = storeBoardHost({ outcome: () => new Promise((resolve) => (answer = (key) => resolve({ key }))) });
    const { kept, redraw } = mount(studioOnly(host), { chosen: STUDIO_T7 });
    type('paid it');
    await pressAct('Done');
    const line = host.pressed[0]!;
    // another page's press of the same task, refused, folds at once
    act(() => host.read({ fate: { key: 'press-elsewhere', state: 'answered', at: ago(1000), refusal: 'read-only' }, kind: 'task', record: 't7', recorded: ago(2000), lines: [{ ...line, key: '00000000-0000-4000-8000-0000000000ee' }] }));
    await redraw();
    expect(kept.get().presses).toEqual({ [pressMark(STUDIO.ref, 'press-elsewhere')]: 'folded' });
    // this press's refusal reaches the copy while its call is still out: not folded yet
    const fast: StorePressView = { fate: { key: 'press-fast', state: 'answered', at: ago(1000), refusal: 'read-only' }, kind: 'task', record: 't7', recorded: ago(1000), lines: [line] };
    act(() => host.read(fast));
    await redraw();
    expect(kept.get().presses?.[pressMark(STUDIO.ref, 'press-fast')]).toBeUndefined();
    await act(async () => answer('press-fast'));
    act(() => host.read(fast)); // the copy still shows it answered
    await redraw();
    expect(field().value).toBe('paid it');
    expect(notes().some((note) => note.textContent?.includes('read-only'))).toBe(true);
    expect(kept.get().presses?.[pressMark(STUDIO.ref, 'press-fast')]).toBe('folded');
  });

  it('takes a waiting press back through the host, and once cancelled gives its note back to the empty field and counts the task again', async () => {
    wide();
    const host = storeBoardHost();
    const { redraw, kept } = mount(studioOnly(host), { chosen: STUDIO_T7 });
    type('paid it');
    await pressAct('Done');
    fireEvent.click(within(card().querySelector('[data-task-press-is="open"]') as HTMLElement).getByRole('button', { name: 'Take back' }));
    expect(host.fixture.cancelled).toEqual([keyOf(host, 0)]);
    expect(kept.get().presses).toBeUndefined(); // Take back changes nothing of the memory by itself
    await redraw();
    expect(field().value).toBe('paid it');
    expect(notes()).toEqual([]); // the person's own act, its note back: nothing to say
    expect(openCount()).toBe('Open2');
  });

  it('keeps an applied Done out of the counts until the copy shows its outcome, and counts a task reopened since', async () => {
    wide();
    const host = storeBoardHost();
    let tasks = [T7_STUDIO, T3];
    const { redraw } = mount(studioOnly(host, () => tasks), { chosen: STUDIO_T7 });
    await pressAct('Done');
    act(() => host.fixture.fate(receipt(host, 0, { verdict: 'applied', task: 't7', revision: 4, state: 'done', outcome: 't7.9', told: 'now' })));
    await redraw();
    expect(rowOf('t7', STUDIO)!.querySelector('[data-task-age]')!.textContent).toBe('Applied on studio');
    expect(openCount()).toBe('Open1');
    expect(notes()).toEqual([]);
    // the card says what the door told, above the acts, with no Take back and no second Done
    const line = card().querySelector('[data-task-press-is="open"]') as HTMLElement;
    expect(line.querySelector('[data-task-press-standing]')!.textContent).toBe('Applied on studio · updating');
    expect(within(line).queryByRole('button', { name: 'Take back' })).toBeNull();
    expect(button('Done')).toBeNull();
    const outcome = { key: 't7.9', seq: 9, kind: 'done' as const, at: ago(10_000), revision: 4, text: '', wake: false, shown: null, send: null, endedLine: null };
    tasks = [{ ...T7_STUDIO, outcomes: [...T7_STUDIO.outcomes, outcome] }, T3]; // done, then reopened since: open, and holding the receipt's outcome
    await redraw();
    expect(openCount()).toBe('Open2');
    expect(card().querySelector('[data-task-press]')).toBeNull(); // the copy shows what it did: the card draws it from there
  });
});

describe('a press answered (S5; clause 5)', () => {
  const one = (host: FixtureStoreBoardHost) => () => [part(STUDIO, () => [T7_STUDIO, T3], host), part(LOFT, () => [T3], storeBoardHost())];

  it('applied: says so on the card with what was sent until the copy shows it, and leaves what the person typed since untouched', async () => {
    wide();
    const host = storeBoardHost();
    let tasks = [T7_STUDIO, T3];
    const { redraw } = mount(() => [part(STUDIO, () => tasks, host), part(LOFT, () => [T3], storeBoardHost())], { chosen: STUDIO_T7 });
    type('paid it');
    await pressAct('Comment');
    type('and more since');
    act(() => host.fixture.fate(receipt(host, 0, { verdict: 'applied', task: 't7', revision: 4, state: 'open', outcome: 't7.9', told: 'now' })));
    await redraw();
    const entry = card().querySelector('[data-task-event="pressed"]') as HTMLElement;
    expect(entry.textContent).toContain('commented');
    expect(entry.textContent).toContain('paid it');
    expect(entry.querySelector('[data-task-press-standing]')!.textContent).toBe('Applied on studio · updating');
    expect(within(entry).queryByRole('button', { name: 'Take back' })).toBeNull();
    expect(field().value).toBe('and more since');
    expect(notes()).toEqual([]);
    const outcome = { key: 't7.9', seq: 9, kind: 'comment' as const, at: ago(10_000), revision: 4, text: 'paid it', wake: false, shown: null, send: null, endedLine: null };
    tasks = [{ ...T7_STUDIO, outcomes: [...T7_STUDIO.outcomes, outcome] }, T3];
    await redraw();
    expect(card().querySelector('[data-task-event="pressed"]')).toBeNull(); // the copy has it now
    expect(field().value).toBe('and more since');
  });

  it('a Reopen refused `too-many-open` reads its reason on the closed card, and its reason goes back into the empty field', async () => {
    wide();
    const host = storeBoardHost({ takesReopen: true });
    const closedT9 = pinTask({ id: 't9', class: 'needed', state: 'done', updated: false, closed: { how: 'done', seq: 6, at: ago(60_000), text: '' } });
    const { redraw } = mount(() => [part(STUDIO, () => [T7_STUDIO, closedT9], host), part(LOFT, () => [T3], storeBoardHost())], { chosen: { machine: STUDIO.ref, task: 't9' } });
    const reason = () => within(card()).getByRole('textbox') as HTMLInputElement;
    fireEvent.change(reason(), { target: { value: 'still broken' } });
    await pressAct('Reopen');
    expect(host.pressed.map((line) => [line.act, 'text' in line ? line.text : null])).toEqual([['reopen', 'still broken']]);
    expect(within(card()).queryByRole('textbox')).toBeNull(); // while it waits, the Reopen is a line of the history, and no second is offered
    expect(card().querySelector('[data-task-event="pressed"]')!.textContent).toContain('still broken');
    act(() => host.fixture.fate(receipt(host, 0, { verdict: 'refused', reason: 'too-many-open' })));
    await redraw();
    expect(notes().map((note) => note.querySelector('p')!.textContent)).toEqual(['Not applied: the board holds its most open tasks. Close one, then reopen this.']);
    expect(reason().value).toBe('still broken');
    expect(notes()[0]!.querySelector('[data-task-press-sent]')).toBeNull(); // the field holds it: not drawn twice
    expect(button('Reopen')).not.toBeNull(); // pressed again once a task is closed
    expect(document.querySelector('[data-task-second]')).toBeNull(); // no K15 note: it did not come second
  });

  // The words of each answer that is not applied are press-words.test.ts's
  it('not applied: the reason with the note that was sent, above the task as the copy has it, beside newer words in the field, Use this note, and the task counted', async () => {
    wide();
    const host = storeBoardHost();
    const { redraw } = mount(one(host), { chosen: STUDIO_T7 });
    type('paid it');
    await pressAct('Done');
    type('newer words');
    act(() => host.fixture.fate(stale(host)));
    await redraw();
    expect(notes()).toHaveLength(1);
    const note = notes()[0]!;
    expect(note.textContent).toContain('Not applied: the task changed before your Done arrived.');
    expect(note.querySelector('[data-task-press-sent]')!.textContent).toBe('Done paid it');
    expect(field().value).toBe('newer words');
    expect(note.compareDocumentPosition(card().querySelector('h2')!) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy(); // under the card's head…
    expect(card().querySelector('[data-task-acts]')!.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy(); // …above the task's acts
    fireEvent.click(within(note).getByRole('button', { name: 'Use this note' }));
    expect(field().value).toBe('paid it');
    expect(openCount()).toBe('Open3');
  });
});

describe('an arrival not known (S5; clause 6)', () => {
  it('reads that it is not known whether the press arrived, and Send again calls the host’s again with its key, never its press', async () => {
    wide();
    let retried = 0;
    const retry = () => {
      retried += 1;
      return Promise.resolve({ key: 'press-unknown-1' });
    };
    const host = storeBoardHost({ outcome: () => ({ unknown: 'press-unknown-1', retry }) });
    const { redraw } = mount(() => [part(STUDIO, () => [T7_STUDIO], host), part(LOFT, () => [T3], storeBoardHost())], { chosen: STUDIO_T7 });
    type('paid it');
    await pressAct('Done');
    expect(within(card()).queryByRole('textbox')).toBeNull(); // no field while its arrival is not known
    const line = card().querySelector('[data-task-press-is="unknown"]') as HTMLElement;
    expect(line.textContent).toContain('it is not known whether this was sent');
    expect(line.textContent).not.toMatch(/not sent/i);
    fireEvent.click(within(line).getByRole('button', { name: 'Send again' }));
    expect(host.fixture.agained).toEqual(['press-unknown-1']);
    expect(host.pressed).toHaveLength(1);
    await act(() => host.fixture.settled());
    await redraw();
    expect(retried).toBe(1);
    expect(card().querySelector('[data-task-press-is="open"] [data-task-press-standing]')!.textContent).toBe('Sent · waiting for studio');
  });

  it('a press refused at the hub’s intake leaves the field as it was and says why, as a door’s call refused whole', async () => {
    wide();
    const host = storeBoardHost({ outcome: () => ({ refused: 'The hub does not take this press.' }) });
    mount(() => [part(STUDIO, () => [T7_STUDIO], host), part(LOFT, () => [T3], storeBoardHost())], { chosen: STUDIO_T7 });
    type('paid it');
    await pressAct('Done');
    expect(field().value).toBe('paid it');
    expect(card().textContent).toContain('Not sent: The hub does not take this press.');
    expect(host.fixture.presses).toEqual([]);
    expect(button('Done')!.hasAttribute('disabled')).toBe(false);
  });
});

/** A record of a task as a machine sends it (H3's `taskRecord`'s shape): the body the task, the envelope its id. */
const recordOf = (task: BoardTask, notice = false) => ({ envelope: { v: 1 as const, kind: 'task', id: task.id, whose: { of: 'machine' as const }, lapses: null, bytes: [], ...(notice && { notice: { id: 'a'.repeat(32), line: task.title } }) }, body: { v: 1, task, wakesMaws: false } });
/** A part read from a copy's records by `boardOfCopy`, as a host makes it. */
function copiedPart(machine: typeof STUDIO, records: Parameters<typeof boardOfCopy>[0], host: FixtureStoreBoardHost, set = 9, copy: PartCopy = fresh({ set })): BoardPart {
  const copied = boardOfCopy(records, { on: copy.on, readOnly: copy.readOnly, set });
  return {
    machine,
    board: copied.board,
    closed: copied.closed,
    card: copied.card,
    stubs: copied.stubs,
    unread: copied.unread,
    host,
    get presses() {
      return host.fixture.presses;
    },
    copy,
  };
}

describe('Later and Defer from a copy (S14; clause 7)', () => {
  const deferred = pinTask({ id: 't4', class: 'needed', title: 'Renew the domain', updated: false, deferred: { seq: 7, at: ago(60_000), until: null, text: 'after the release', outcome: 't4.1' } });

  it('names the deferral each card showed, and says a press answered `stale` for a newer one, which the card still draws (H8’s T7; clause 9)', async () => {
    wide();
    const host = storeBoardHost({ takesDefer: true });
    let t4: BoardTask = { ...deferred, deferred: null };
    mount(() => [copiedPart(STUDIO, [recordOf(T7_STUDIO), recordOf(t4)], host, 12), part(LOFT, () => [T3], storeBoardHost())], { chosen: { machine: STUDIO.ref, task: 't4' } });
    await userEvent.click(button('Defer')!);
    await userEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'No date' }));
    await settle();
    expect(host.pressed[0]).toMatchObject({ act: 'defer', task: 't4', deferral: null });
    // another deferral was set before it arrived
    t4 = deferred;
    act(() => host.fixture.fate(receipt(host, 0, { verdict: 'stale', task: 't4', revision: deferred.revision, state: 'open' })));
    await settle();
    expect(notes().map((note) => note.textContent)).toEqual([expect.stringContaining('Not applied: the task or its deferral changed before your Defer arrived. Look at it again, then choose Defer.')]);
    expect(card().querySelector('[data-task-deferred]')!.textContent).toContain('after the release');
    await pressAct('Move to Open');
    expect(host.pressed[1]).toEqual({ v: 1, key: expect.any(String), act: 'undefer', task: 't4', deferral: 't4.1' });
    t4 = { ...deferred, deferred: { ...deferred.deferred!, seq: 9, text: 'after the holidays', outcome: 't4.2' } };
    act(() => host.fixture.fate(receipt(host, 1, { verdict: 'stale', task: 't4', revision: deferred.revision, state: 'open' })));
    await settle();
    expect(notes().map((note) => note.textContent)).toContainEqual(expect.stringContaining('Not applied: the task’s deferral changed before your Move to Open arrived. Look at it again, then choose Move to Open.'));
    expect(card().querySelector('[data-task-deferred]')!.textContent).toContain('after the holidays');
  });

  // H8 (T7): two presses made on one copy name the same deferral, so the second would lose to the first; the owner's
  // later decision is made by taking the first back
  describe('while a Defer or a Move to Open is out', () => {
    const open: BoardTask = { ...deferred, deferred: null };
    const onT4 = (task: () => BoardTask, host: FixtureStoreBoardHost) =>
      mount(() => [copiedPart(STUDIO, [recordOf(T7_STUDIO), recordOf(task())], host, 12), part(LOFT, () => [T3], storeBoardHost())], { chosen: { machine: STUDIO.ref, task: 't4' } });
    const deferOn = async (day: string | null) => {
      await userEvent.click(button('Defer')!);
      if (day === null) await userEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'No date' }));
      else {
        await userEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Pick a date…' }));
        fireEvent.change(screen.getByLabelText('The day it comes back'), { target: { value: day } });
        await userEvent.click(within(screen.getByRole('menu')).getByRole('button', { name: 'Defer' }));
      }
      await settle();
    };
    const offered = () => ['Defer', 'Move to Open'].filter((name) => button(name) !== null);
    const others = () => ['Decline', 'Comment', 'Done'].filter((name) => button(name) === null);

    it('offers no Move to Open after a Defer, and no Defer after a Move to Open; both again once the first is not applied', async () => {
      wide();
      const host = storeBoardHost({ takesDefer: true });
      onT4(() => deferred, host);
      expect(offered()).toEqual(['Defer', 'Move to Open']);
      await deferOn(null);
      expect(offered()).toEqual([]);
      act(() => host.fixture.fate(receipt(host, 0, { verdict: 'stale', task: 't4', revision: deferred.revision, state: 'open' })));
      await settle();
      expect(offered()).toEqual(['Defer', 'Move to Open']);
      await pressAct('Move to Open');
      expect(offered()).toEqual([]);
      expect(others()).toEqual([]);
      act(() => host.fixture.fate(receipt(host, 1, { verdict: 'applied', task: 't4', revision: deferred.revision, state: 'open' })));
      await settle();
      expect(offered(), 'applied, the copy still deferred').toEqual([]);
    });

    it('withholds both on a page that did not press, from the press its host shows, its line held or not yet read; and for no other act’s', async () => {
      wide();
      const host = storeBoardHost({ takesDefer: true });
      onT4(() => deferred, host);
      const shown = (key: string, lines: BoardActLine[] | null) => host.fixture.summary({ key, kind: 'task', record: 't4', recorded: ago(1000), state: 'waiting', parts: 0 }, lines);
      act(() => shown('press-a', null));
      await settle();
      expect(offered()).toEqual([]);
      const key = '00000000-0000-4000-8000-0000000000ee';
      act(() => shown('press-a', [commentLine({ key, task: 't4', text: 'which domain?', wake: null })]));
      await settle();
      expect(offered()).toEqual(['Defer', 'Move to Open']);
      act(() => shown('press-b', [undeferLine({ key, task: 't4', deferral: 't4.1' })]));
      await settle();
      expect(offered()).toEqual([]);
    });

    it('Take back gives the Defer’s note and day back, and the new Defer goes in its place', async () => {
      wide();
      const host = storeBoardHost({ takesDefer: true });
      onT4(() => open, host);
      type('after the release');
      await deferOn('2099-12-07');
      expect(field().value).toBe('');
      await pressAct('Take back');
      expect(field().value).toBe('after the release');
      expect(notes()).toEqual([]);
      await userEvent.click(button('Defer')!);
      await userEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Pick a date…' }));
      expect((screen.getByLabelText('The day it comes back') as HTMLInputElement).value).toBe('2099-12-07');
      await userEvent.keyboard('{Escape}');
      await deferOn('2099-12-11');
      expect(host.pressed.map((line) => (line.act === 'defer' ? [line.text, line.until, line.deferral] : line.act))).toEqual([
        ['after the release', '2099-12-07', null],
        ['after the release', '2099-12-11', null],
      ]);
      act(() => host.fixture.cancel(host.fixture.presses[1]!.key));
      await settle();
      await userEvent.click(button('Defer')!);
      await userEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Pick a date…' }));
      expect((screen.getByLabelText('The day it comes back') as HTMLInputElement).value, 'the last one taken back').toBe('2099-12-11');
    });
  });

  it('keeps a settled Move to Open settled when a deferral after it is copied at the same revision', async () => {
    wide();
    const host = storeBoardHost({ takesDefer: true });
    let t4 = deferred;
    const { kept } = mount(() => [copiedPart(STUDIO, [recordOf(T7_STUDIO), recordOf(t4)], host), part(LOFT, () => [T3], storeBoardHost())], { chosen: { machine: STUDIO.ref, task: 't4' } });
    await pressAct('Move to Open');
    act(() => host.fixture.fate(receipt(host, 0, { verdict: 'applied', task: 't4', revision: deferred.revision, state: 'open' })));
    t4 = { ...deferred, deferred: null };
    await settle();
    expect(kept.get().presses?.[pressMark(STUDIO.ref, keyOf(host, 0))]).toBe('shown');
    await userEvent.click(button('Defer')!);
    await userEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'No date' }));
    await settle();
    act(() => host.fixture.fate(receipt(host, 1, { verdict: 'applied', task: 't4', revision: deferred.revision, state: 'open', outcome: 't4.2', told: 'now' })));
    const outcome = { key: 't4.2', seq: 9, kind: 'comment' as const, at: ago(1000), revision: deferred.revision, text: '', wake: false, shown: null, send: null, endedLine: null, deferred: { until: null } };
    t4 = { ...deferred, outcomes: [...deferred.outcomes, outcome] }; // deferred again, at the same revision
    await settle();
    expect(card().querySelector('[data-task-event="pressed"]')).toBeNull(); // neither the Move to Open nor the deferral is drawn again
  });
});

describe('the stub, and what a part says of itself, from a copy (S13, S14; clauses 8 and 9)', () => {
  it('stands a stub with a notice under Blocking, counted, and offers no act on its card', () => {
    wide();
    const big = { envelope: { ...recordOf(T7_STUDIO, true).envelope, id: 't12' }, body: { stub: 'too-large', title: 'A very large brief', state: 'open' } };
    mount(() => [copiedPart(STUDIO, [recordOf(T3), big as unknown as ReturnType<typeof recordOf>], storeBoardHost()), part(LOFT, () => [], storeBoardHost())]);
    expect(document.querySelector('[data-task-group="blocking"] [data-task-stub="t12"]')!.textContent).toContain('A very large brief');
    expect(openCount()).toBe('Open2');
    fireEvent.click(document.querySelector('[data-task-stub="t12"] button')!);
    expect(card().textContent).toContain('Too large to show here. Open it on studio.');
    expect(within(card()).queryAllByRole('button')).toHaveLength(0);
  });
});

describe('what M3 proves beyond the clauses', () => {
  const one = (host: FixtureStoreBoardHost) => () => [part(STUDIO, () => [T7_STUDIO, T3], host), part(LOFT, () => [T3], storeBoardHost())];

  it('folds a press answered while its card is not mounted at the board’s next render, once', async () => {
    wide();
    const host = storeBoardHost();
    const { redraw, kept } = mount(one(host), { chosen: STUDIO_T7 });
    type('paid it');
    await pressAct('Done');
    pressRow('t3', STUDIO);
    act(() => host.fixture.fate(stale(host)));
    await redraw();
    const at = taskKey(STUDIO.ref, 't7');
    expect(taskMemory(kept.get(), at).note).toBe('paid it');
    act(() => kept.apply((memory) => ({ ...memory, tasks: { ...memory.tasks, [at]: { ...taskMemory(memory, at), note: '' } } })));
    await redraw();
    expect(taskMemory(kept.get(), at).note).toBe(''); // folded once: not given back again
    pressRow('t7', STUDIO);
    expect(notes()).toHaveLength(1);
  });

  it('a `seen` whose press is refused draws nothing and blocks no act', async () => {
    wide();
    const host = storeBoardHost({ outcome: (_record, lines) => (lines[0]!.act === 'seen' ? { refused: 'not now' } : { key: 'press-done' }) });
    const updated = { ...T7_STUDIO, updated: true, agentSeq: 8 };
    const { kept } = mount(() => [part(STUDIO, () => [updated, T3], host), part(LOFT, () => [T3], storeBoardHost())]);
    pressRow('t7', STUDIO);
    await settle();
    expect(host.pressed.map((line) => [line.act, 'seq' in line ? line.seq : null])).toEqual([['seen', 8]]);
    expect(taskMemory(kept.get(), taskKey(STUDIO.ref, 't7'))).toMatchObject({ pending: null, trouble: null, seen: 8 });
    expect(card().querySelector('[data-task-press]')).toBeNull();
    expect(card().textContent).not.toMatch(/Not sent|not known/);
    fireEvent.pointerDown(card());
    await settle();
    expect(host.pressed).toHaveLength(1); // once a viewing
    await pressAct('Done');
    expect(host.pressed.map((line) => line.act)).toEqual(['seen', 'done']);
  });

  it('draws Updated again on the row for an update newer than the one its `seen` was for, after the person moved on', async () => {
    wide();
    const host = storeBoardHost();
    let t7 = { ...T7_STUDIO, updated: true, agentSeq: 8 };
    const t3 = { ...T3, id: 't3' };
    mount(() => [part(STUDIO, () => [t7, t3], host), part(LOFT, () => [T3], storeBoardHost())]);
    pressRow('t7', STUDIO);
    await settle();
    expect(rowOf('t7', STUDIO)!.querySelector('.transcript-badge')).toBeNull();
    pressRow('t3', STUDIO);
    t7 = { ...t7, agentSeq: 9 }; // a sync brings an agent's newer comment
    await settle();
    expect(rowOf('t7', STUDIO)!.querySelector('.transcript-badge')).not.toBeNull();
  });
});

// The acceptance's clauses 2, 3 and 9 as written, each whole on parts a host reads from a store's copy (`boardOfCopy`),
// whose host says what the door takes as Z7's table has it (S14).
describe('clauses 2, 3 and 9 whole, on parts read from a copy (M5)', () => {
  const T4 = pinTask({ id: 't4', class: 'needed', title: 'Renew the domain', updated: false, deferred: { seq: 7, at: ago(60_000), until: null, text: '', outcome: 't4.1' } });
  const closedTask = (id: string, title: string) => pinTask({ id, class: 'needed', title, state: 'done', updated: false, closed: { how: 'done', seq: 6, at: ago(60_000), text: '' } });
  const T5 = closedTask('t5', 'File the receipts');
  const T6 = closedTask('t6', 'Return the router');
  /** A store's host as Z7's table has it: what the door takes read from the part's set, the kind on and not read-only. */
  const hostOf = (copy: PartCopy) => {
    const writable = copy.on && !copy.readOnly && !copy.gone;
    return storeBoardHost({ takesReopen: writable && setTakesReopen(copy.set ?? undefined), takesDefer: writable && setNamesDeferral(copy.set ?? undefined) });
  };
  const studio = (copy = fresh(), more: ReturnType<typeof recordOf>[] = []) => copiedPart(STUDIO, [recordOf(T7_STUDIO), recordOf(T3), recordOf(T4), recordOf(T5), ...more], hostOf(copy), copy.set ?? 9, copy);
  const loft = (copy = fresh()) => copiedPart(LOFT, [recordOf(T7_LOFT), recordOf(T6)], hostOf(copy), copy.set ?? 9, copy);
  const rowsOf = (group: string) => [...document.querySelectorAll(`[data-task-group="${group}"] [data-task-row]`)].map((row) => `${row.getAttribute('data-task-row')}@${row.getAttribute('data-task-machine')}`);
  const hidden = () => document.querySelector('[data-task-hidden]')?.textContent ?? null;
  const tab = (name: string) => fireEvent.mouseDown(screen.getByRole('tab', { name: new RegExp(`^${name}`) }));
  const filter = () => document.querySelector('[data-task-view="machine"]') as HTMLElement | null;
  const lines = (kind: string) => [...document.querySelectorAll(`[data-task-part="${kind}"]`)].map((line) => line.textContent);

  it('clause 2: both machines’ tasks in one list under the class headings, each row naming its Mac; the Mac filter narrows every tab and the hidden line counts it; one part has neither', async () => {
    mount(() => [studio(), loft()]);
    expect(rowsOf('blocking').sort()).toEqual([`t7@${LOFT.ref}`, `t7@${STUDIO.ref}`]);
    expect(rowsOf('needed')).toEqual([`t3@${STUDIO.ref}`]);
    // each row names the Mac its task is on, under every tab (Open's line runs on past the name with a separator)
    const named = () => [...document.querySelectorAll('[data-task-row]')].map((row) => [row.getAttribute('data-task-row'), row.getAttribute('data-task-machine'), row.querySelector('[data-task-mac]')?.textContent?.replace(/ · $/, '')]);
    const studioMac = STUDIO.name;
    const loftMac = LOFT.name;
    expect(named().sort()).toEqual([['t3', STUDIO.ref, studioMac], ['t7', LOFT.ref, loftMac], ['t7', STUDIO.ref, studioMac]]);
    tab('Later');
    expect(named()).toEqual([['t4', STUDIO.ref, studioMac]]);
    tab('Closed');
    expect(named().sort()).toEqual([['t5', STUDIO.ref, studioMac], ['t6', LOFT.ref, loftMac]]);
    tab('Open');
    await userEvent.click(filter()!);
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'loft' }));
    expect(rowsOf('blocking')).toEqual([`t7@${LOFT.ref}`]);
    expect(rowOf('t3', STUDIO)).toBeNull();
    expect(hidden()).toContain('1 of 3 shown');
    tab('Later');
    expect(rowOf('t4', STUDIO)).toBeNull();
    expect(hidden()).toContain('0 of 1 shown');
    tab('Closed');
    expect(rowOf('t5', STUDIO)).toBeNull();
    expect(rowOf('t6', LOFT)).not.toBeNull();
    expect(hidden()).toContain('1 of 2 shown');
    cleanup();
    mount(() => [studio()]);
    expect(rowOf('t7', STUDIO)).not.toBeNull();
    expect(document.querySelector('[data-task-mac]')).toBeNull();
    expect(filter()).toBeNull();
  });

  it('clause 3: a part whose machine called an hour ago says its copy’s age once at the list’s head and on its own card, on no row and on no other part’s card; one that called a minute ago says nothing, whatever its copy’s time', () => {
    wide();
    mount(() => [studio(fresh({ heard: ago(60 * 60_000), listed: ago(2 * 60 * 60_000) })), loft(fresh({ heard: ago(60_000), listed: ago(5 * 60 * 60_000) }))], { chosen: STUDIO_T7 });
    expect(lines('behind')).toEqual(['studio · copy from 2h ago']);
    expect(card().querySelector('[data-task-behind]')!.textContent).toBe('studio · copy from 2h ago');
    expect(document.querySelector('[data-task-row] [data-task-behind]')).toBeNull();
    pressRow('t7', LOFT);
    expect(card().textContent).toContain('Renew the loft’s data key');
    expect(card().querySelector('[data-task-behind]')).toBeNull();
  });

  it('clause 9: a read-only part’s cards, open and closed, offer no act and say why', () => {
    wide();
    mount(() => [studio(fresh({ readOnly: true })), loft()], { chosen: STUDIO_T7 });
    const why = 'Nothing can be sent to studio from here: it is set read-only.';
    expect(card().querySelector('[data-task-cannot]')!.textContent).toBe(why);
    for (const name of ['Done', 'Decline', 'Defer', 'Comment']) expect(button(name)).toBeNull();
    expect(within(card()).queryByRole('textbox')).toBeNull();
    tab('Closed');
    pressRow('t5', STUDIO);
    expect(card().querySelector('[data-task-cannot]')!.textContent).toBe(why);
    expect(button('Reopen')).toBeNull();
  });

  it('clause 9: a part the hub dropped says so; a part with a record this build cannot read draws the rest and says how many it left out', () => {
    const odd = { envelope: { ...recordOf(T3).envelope, id: 't40' }, body: { v: 2, task: { id: 't40' }, wakesMaws: false } } as unknown as ReturnType<typeof recordOf>;
    mount(() => [studio(fresh(), [odd]), loft(fresh({ gone: true, heard: ago(31 * 24 * 60 * 60_000) }))]);
    expect(lines('unread')).toEqual(['1 task on studio can’t be shown here. Open it on studio.']);
    expect(rowOf('t7', STUDIO)).not.toBeNull();
    expect(rowOf('t3', STUDIO)).not.toBeNull();
    expect(rowOf('t40', STUDIO)).toBeNull();
    expect(lines('gone')).toEqual(['loft is not shown: not heard from for 30 days. It is shown again once loft is on and online.']);
  });
});
