// The board drawn (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md M4; "The look", K1 to K17; P12, P13,
// P17, P21), over a host that records every line it is handed and a memory kept as a surface keeps it, outside the
// components. The page proves the same in a browser against a real daemon (apps/sheet-page/e2e/board-drawn.spec.ts).
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatDateTime, formatShortDate } from '@shared/app/date-format';
import type { BoardActLine, BoardActResult, BoardCloser, BoardDeferVerdict, BoardDismissVerdict, BoardOutcome, BoardRead, BoardTask, BoardVerdict } from '@shared/task-board/model';
import { DEFAULT_BOARD_VIEW, type BoardView } from '@shared/task-board/view';
import type { TaskBoardHost } from './host';
import { attach, checked, EMPTY_BOARD_MEMORY, EMPTY_TASK_MEMORY, staged, type BoardMemory } from './memory';
import { keptMemory, useKeptMemory } from './test-support/kept-memory';
import { TaskBoard, type OneBoardProps } from './TaskBoard';
import { PIN_LIST, pinTask } from './test-support/pin';
import { deferDays, weekdayOf } from './words';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const applied = (line: BoardActLine): BoardVerdict => {
  if (line.act === 'reopen') throw new Error('a reopen’s verdict is answered in `reopened`, not among the verdicts (B6)');
  if (line.act === 'defer' || line.act === 'undefer') throw new Error('a deferral’s verdict is answered in `deferred`, not among the verdicts (B8)');
  if (line.act === 'dismiss') throw new Error('a dismissal’s verdict is answered in `dismissed`, not among the verdicts (B8’s M5)');
  return line.act === 'seen'
    ? { v: 1, key: line.key, act: 'seen', verdict: 'applied', task: line.task, revision: 2, state: 'open' }
    : { v: 1, key: line.key, act: line.act, verdict: 'applied', task: line.task, revision: 2, state: line.act === 'comment' ? 'open' : line.act === 'done' ? 'done' : 'declined', outcome: `${line.task}.1`, told: 'now' };
};

// What the door answers a line by default: applied, a reopen's in `reopened` beside the verdicts (B6's W12), a defer's
// and an undefer's in `deferred` (B8's L15), a dismissal's in `dismissed` (B8's L36)
const appliedResult = (line: BoardActLine): BoardActResult =>
  line.act === 'reopen'
    ? { ok: true, verdicts: [], reopened: [{ v: 1, key: line.key, act: 'reopen', verdict: 'applied', task: line.task, revision: line.revision + 1, state: 'open' }] }
    : line.act === 'defer'
      ? { ok: true, verdicts: [], deferred: [{ v: 1, key: line.key, act: 'defer', verdict: 'applied', task: line.task, revision: line.revision, state: 'open', outcome: `${line.task}.1`, told: 'now' }] }
      : line.act === 'undefer'
        ? { ok: true, verdicts: [], deferred: [{ v: 1, key: line.key, act: 'undefer', verdict: 'applied', task: line.task, revision: 2, state: 'open' }] }
        : line.act === 'dismiss'
          ? { ok: true, verdicts: [], dismissed: [{ v: 1, key: line.key, act: 'dismiss', verdict: 'applied', task: line.task, revision: line.revision, state: 'done' }] }
          : { ok: true, verdicts: [applied(line)] };

function recordingHost(changes: Partial<TaskBoardHost> = {}) {
  const lines: BoardActLine[] = [];
  let keys = 0;
  const answers: ((line: BoardActLine) => BoardActResult)[] = [];
  const host: TaskBoardHost & { lines: BoardActLine[]; answer(next: (line: BoardActLine) => BoardActResult): void } = {
    lines,
    answer: (next) => void answers.push(next),
    newKey: () => `00000000-0000-4000-8000-${String((keys += 1)).padStart(12, '0')}`,
    act: (line) => {
      lines.push(line);
      return Promise.resolve((answers.shift() ?? appliedResult)(line));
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

// A snapshot as a reader older than the set's version 6 prints it, with no `set`, unless one is named
const snapshot = (tasks: BoardTask[], seq = 3, set?: number): BoardRead => ({ ok: true, board: { v: 1, seq, tasks, ...(set !== undefined && { set }) } });

// A surface: the memory (kept as a surface's store keeps it), the chosen task and the view kept outside the board, the card drawn from the snapshot (or the
// closed tasks), with that read's `set`
function Surface(props: Partial<OneBoardProps> & { host: TaskBoardHost; board: BoardRead | null; chosen?: string | null; memory?: BoardMemory; view?: BoardView }) {
  const [kept] = useState(() => keptMemory(props.memory ?? EMPTY_BOARD_MEMORY));
  const memory = useKeptMemory(kept);
  const [chosen, setChosen] = useState<string | null>(props.chosen ?? null);
  const [view, setView] = useState<BoardView>(props.view ?? DEFAULT_BOARD_VIEW);
  const card = (id: string) => {
    for (const read of [props.board, props.closed ?? null]) {
      const task = read?.ok ? read.board.tasks.find((entry) => entry.id === id) : undefined;
      if (task !== undefined && read?.ok) return { task, seq: read.board.seq, ...(read.board.set !== undefined && { set: read.board.set }) };
    }
    return null;
  };
  const onView = (next: BoardView) => {
    setView(next);
    props.onView?.(next);
  };
  return <TaskBoard closed={null} card={card} onChoose={setChosen} onMemory={kept.apply} {...props} chosen={chosen} memory={memory} view={view} onView={onView} />;
}

const wide = () => vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 1280, height: 800, top: 0, left: 0, right: 1280, bottom: 800, x: 0, y: 0, toJSON: () => ({}) });
const settle = () => act(async () => {});
const row = (id: string) => document.querySelector(`[data-task-row="${id}"] a, [data-task-row="${id}"] button`) as HTMLElement;
const cardOf = (id: string) => document.querySelector(`[data-task-card="${id}"]`) as HTMLElement;

const TASKS = [
  pinTask({ id: 't9', title: 'Pay the printer’s proof invoice', askers: [{ ...pinTask().askers[0]!, alias: 'proof-layout' }], target: { state: 'stopped', wake: 'woken', thread: '7d000000-0000-4000-8000-0000000000b9' } }),
  pinTask({ id: 't4', class: 'needed', due: '2099-12-05', updated: false, tags: ['keys'], title: 'Rotate the fare API signing key', askers: [{ ...pinTask().askers[0]!, alias: 'fare-cleanup', agent: { id: 'a1', name: 'reviewer' } }] }),
  pinTask({ id: 't3', class: 'needed', due: '2020-11-21', updated: false, title: 'Renew the harbour data API key', target: { state: 'ended' } }),
  pinTask({ id: 't13', class: 'optional', updated: false, title: 'Order a paper proof', project_name: null, target: { state: 'gone', runner: 'maws' } }),
  pinTask({ id: 't7', updated: false, title: 'Log in to the harbour office console' }),
];

describe('the list (K2 to K5)', () => {
  it('draws the open tasks under their class in the board’s order, each row its two lines', () => {
    render(<Surface host={recordingHost()} board={snapshot(TASKS)} />);
    expect([...document.querySelectorAll('[data-task-group]')].map((group) => [group.getAttribute('data-task-group'), group.querySelector('h3')!.textContent])).toEqual([
      ['blocking', '□Blocking2'],
      ['needed', 'Needed2'],
      ['optional', 'Optional1'],
    ]);
    expect([...document.querySelectorAll('[data-task-row]')].map((entry) => entry.getAttribute('data-task-row'))).toEqual(['t7', 't9', 't3', 't4', 't13']);
    expect(screen.getByRole('tab', { name: /Open/ }).textContent).toBe('Open5');
    const who = (id: string) => document.querySelector(`[data-task-row="${id}"] [data-task-who]`)!.textContent;
    expect(who('t9')).toBe('web-console · proof-layout · stopped');
    expect(who('t4')).toBe('web-console · fare-cleanup · from reviewer · running');
    expect(who('t3')).toBe('web-console · session 5eed0000 · ended');
    expect(who('t13')).toBe('session 5eed0000 · stopped'); // no project's name, never its id; a MAWS-run session that is gone reads stopped
    expect(document.querySelector('[data-task-row="t3"] [data-task-due]')!.hasAttribute('data-over')).toBe(true);
    expect(document.querySelector('[data-task-row="t4"] [data-task-due]')!.hasAttribute('data-over')).toBe(false);
    expect(row('t9').textContent).toContain('Updated');
    expect(row('t7').textContent).not.toContain('Updated');
  });

  it('says so in the list’s place when nothing is open, and when the board cannot be read', () => {
    const { rerender } = render(<Surface host={recordingHost()} board={snapshot([])} />);
    expect(screen.getByText('No open tasks on this Mac')).toBeTruthy();
    expect(screen.getByText('A session’s tasks for you appear here when it assigns one.')).toBeTruthy();
    rerender(<Surface host={recordingHost()} board={{ ok: false, why: 'unreadable', detail: 'The board is too large to read.' }} />);
    expect(screen.getByText('The task board on this Mac could not be read.')).toBeTruthy();
    expect(screen.getByText('The board is too large to read.')).toBeTruthy();
  });
});

// A board in long use: its open tasks' numbers run from two digits to three
describe('ids of any length, and a read on its way', () => {
  it('gives every id one column as wide as the longest, the second line under the title', () => {
    render(<Surface host={recordingHost()} board={snapshot([pinTask({ id: 't44', title: 'Run the checks' }), pinTask({ id: 't113', title: 'Review the lesson' })])} />);
    const list = document.querySelector<HTMLElement>('[data-task-list]')!;
    expect(list.style.getPropertyValue('--task-id')).toBe('max(24px, 3.65ch)');
    for (const id of ['t44', 't113']) {
      const entry = document.querySelector(`[data-task-row="${id}"]`)!;
      expect([...entry.querySelectorAll('span')].find((span) => span.textContent === id)!.className).toContain('w-(--task-id)');
      expect(entry.querySelector('[data-task-who]')!.closest('.text-ui-sm')!.className).toContain('var(--task-id)');
    }
  });

  it('says the first read is on its way, and draws it once it is in', async () => {
    const { rerender } = render(<Surface host={recordingHost()} board={null} />);
    expect(screen.getByRole('status', { name: 'Reading the tasks…' })).toBeTruthy();
    expect(await screen.findByRole('progressbar', { name: 'Reading the tasks…' })).toBeTruthy();
    rerender(<Surface host={recordingHost()} board={snapshot(TASKS)} />);
    expect(screen.queryByRole('status', { name: 'Reading the tasks…' })).toBeNull();
    expect(row('t7')).toBeTruthy();
  });
});

describe('the layout (K1)', () => {
  it('stands the card beside the list at 900 px of its own width and more', () => {
    wide();
    render(<Surface host={recordingHost()} board={snapshot(TASKS)} chosen="t7" />);
    expect(document.querySelector('[data-task-board]')!.getAttribute('data-task-board')).toBe('wide');
    expect(row('t7')).toBeTruthy();
    expect(cardOf('t7')).toBeTruthy();
    expect(row('t7').getAttribute('aria-current')).toBe('true');
  });

  it('below it, an address whose task cannot be read says why in the card’s place', () => {
    const { rerender } = render(<Surface host={recordingHost()} board={{ ok: false, why: 'not-installed', detail: '' }} chosen="t7" />);
    expect(screen.getByText('sminos was not found on this Mac, so its tasks cannot be shown.')).toBeTruthy();
    rerender(<Surface host={recordingHost()} board={null} trouble="unavailable" chosen="t7" />);
    expect(screen.getByText('MAWS’s session services are not available right now. Trying again.')).toBeTruthy();
    rerender(<Surface host={recordingHost()} board={snapshot(TASKS)} card={() => ({ trouble: 'failed' })} chosen="t99" />);
    expect(screen.getByText('MAWS did not answer. Trying again.')).toBeTruthy();
    rerender(<Surface host={recordingHost()} board={snapshot(TASKS)} card={() => ({ ok: false, why: 'unreadable', detail: 'The board is too large to read.' })} chosen="t99" />);
    expect(screen.getByText('The task board on this Mac could not be read.')).toBeTruthy();
    expect(screen.getByText('The board is too large to read.')).toBeTruthy();
  });

  it('a width crossing the line restyles the card it shows and does not mount it again', () => {
    let measured = 1280;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({ width: measured, height: 800, top: 0, left: 0, right: measured, bottom: 800, x: 0, y: 0, toJSON: () => ({}) }));
    const observed: (() => void)[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          observed.push(callback);
        }
        observe() {}
        disconnect() {}
      },
    );
    try {
      render(<Surface host={recordingHost()} board={snapshot(TASKS)} chosen="t7" />);
      const board = () => document.querySelector('[data-task-board]')!.getAttribute('data-task-board');
      expect(board()).toBe('wide');
      const card = cardOf('t7');
      measured = 600;
      act(() => observed.forEach((measure) => measure()));
      expect(board()).toBe('narrow');
      expect(row('t7'), 'the list gone, the card in its place').toBeNull();
      expect(cardOf('t7'), 'the same card, not mounted again').toBe(card);
      measured = 1280;
      act(() => observed.forEach((measure) => measure()));
      expect(board()).toBe('wide');
      expect(row('t7')).toBeTruthy();
      expect(cardOf('t7')).toBe(card);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('below it, stands the list alone, and a chosen task’s card in its place', () => {
    render(<Surface host={recordingHost()} board={snapshot(TASKS)} />);
    expect(document.querySelector('[data-task-board]')!.getAttribute('data-task-board')).toBe('narrow');
    fireEvent.click(row('t7'));
    expect(cardOf('t7')).toBeTruthy();
    expect(row('t7')).toBeNull();
  });
});

describe('seen, by a deliberate act and never by an address (P13)', () => {
  it('goes once for a press of an Updated row, naming the snapshot’s seq, and not for a row that is not Updated', async () => {
    wide();
    const host = recordingHost();
    render(<Surface host={host} board={snapshot(TASKS, 7)} />);
    fireEvent.click(row('t9'));
    await settle();
    expect(host.lines).toEqual([{ v: 1, key: '00000000-0000-4000-8000-000000000001', act: 'seen', task: 't9', seq: 7 }]);
    fireEvent.click(row('t9'));
    fireEvent.pointerDown(cardOf('t9'));
    await settle();
    expect(host.lines).toHaveLength(1);
    fireEvent.click(row('t7'));
    await settle();
    expect(host.lines).toHaveLength(1);
  });

  it('sends nothing for a card an address opened, and goes at the first press or key inside it', async () => {
    wide();
    const host = recordingHost();
    render(<Surface host={host} board={snapshot(TASKS, 7)} chosen="t9" />);
    await settle();
    expect(host.lines).toEqual([]);
    expect(within(cardOf('t9')).getByText('Updated')).toBeTruthy();
    fireEvent.keyDown(screen.getByLabelText('Your note on t9'), { key: 'a' });
    await settle();
    expect(host.lines.map((line) => [line.act, line.task])).toEqual([['seen', 't9']]);
    fireEvent.pointerDown(cardOf('t9'));
    await settle();
    expect(host.lines).toHaveLength(1);
  });

  it('a seen the door did not apply goes again at the next such act', async () => {
    wide();
    const host = recordingHost();
    host.answer(() => ({ ok: false, why: 'failed', message: 'MAWS did not answer.' }));
    render(<Surface host={host} board={snapshot(TASKS, 7)} chosen="t9" />);
    fireEvent.pointerDown(cardOf('t9'));
    await settle();
    fireEvent.pointerDown(cardOf('t9'));
    await settle();
    expect(host.lines.map((line) => line.act)).toEqual(['seen', 'seen']);
  });

  it('names the read the card draws, which may be newer than the list’s row', async () => {
    wide();
    const host = recordingHost();
    const shown = TASKS.find((task) => task.id === 't9')!;
    render(<Surface host={host} board={snapshot(TASKS, 7)} card={(id) => (id === 't9' ? { task: { ...shown, title: 'Pay the proof invoice, as read again' }, seq: 11 } : null)} />);
    fireEvent.click(row('t9'));
    await settle();
    expect(cardOf('t9').textContent).toContain('as read again');
    expect(host.lines).toEqual([{ v: 1, key: '00000000-0000-4000-8000-000000000001', act: 'seen', task: 't9', seq: 11 }]);
  });

  it('an answer that arrives after its viewing ended is kept by none: a new viewing sends its own', async () => {
    wide();
    const held: ((result: BoardActResult) => void)[] = [];
    const sent: BoardActLine[] = [];
    const host = recordingHost({
      act: (line) => {
        sent.push(line);
        return line.act === 'seen' && held.length === 0 ? new Promise((resolve) => held.push(resolve)) : Promise.resolve({ ok: true, verdicts: [applied(line)] });
      },
    });
    render(<Surface host={host} board={snapshot(TASKS, 7)} />);
    fireEvent.click(row('t9'));
    fireEvent.click(row('t7'));
    fireEvent.click(row('t9')); // a new viewing of t9, while the first viewing's seen is out
    await act(async () => held[0]!({ ok: true, verdicts: [applied(sent[0]!)] }));
    fireEvent.pointerDown(cardOf('t9'));
    await settle();
    expect(sent.map((line) => [line.act, line.task])).toEqual([
      ['seen', 't9'],
      ['seen', 't9'],
    ]);
  });

  it('an answer that arrives after the board left the screen (a connection’s end, a pairing’s change) is kept by none', async () => {
    wide();
    const held: ((result: BoardActResult) => void)[] = [];
    const sent: BoardActLine[] = [];
    const host = recordingHost({
      act: (line) => {
        sent.push(line);
        return held.length === 0 ? new Promise((resolve) => held.push(resolve)) : Promise.resolve({ ok: true, verdicts: [applied(line)] });
      },
    });
    let memory = EMPTY_BOARD_MEMORY;
    const card = (id: string) => ({ task: TASKS.find((task) => task.id === id)!, seq: 7 });
    const board = (shown: boolean) => (shown ? <TaskBoard board={snapshot(TASKS, 7)} closed={null} card={card} chosen="t9" onChoose={() => {}} host={host} memory={memory} onMemory={(update) => void (memory = update(memory))} view={DEFAULT_BOARD_VIEW} onView={() => {}} /> : null);
    const { rerender } = render(board(true));
    fireEvent.pointerDown(cardOf('t9'));
    rerender(board(false));
    expect(sent.map((line) => line.act)).toEqual(['seen']);
    await act(async () => held[0]!({ ok: true, verdicts: [applied(sent[0]!)] }));
    expect(memory.tasks.t9?.seen ?? null).toBeNull();
  });

  // A board over a memory kept outside it, whose every line is held until the test answers it
  function heldBoard() {
    const held: { line: BoardActLine; answer(result: BoardActResult): void }[] = [];
    const host = recordingHost({ act: (line) => new Promise((answer) => void held.push({ line, answer })) });
    const kept = { memory: EMPTY_BOARD_MEMORY, pairing: 0 };
    const card = (id: string) => ({ task: TASKS.find((task) => task.id === id)!, seq: 7 });
    const board = (chosen: string | null) => (
      <TaskBoard board={snapshot(TASKS, 7)} closed={null} card={card} chosen={chosen} onChoose={() => {}} host={host} memory={kept.memory} onMemory={(update) => void (kept.memory = update(kept.memory))} pairing={() => kept.pairing} view={DEFAULT_BOARD_VIEW} onView={() => {}} />
    );
    return { held, kept, board };
  }

  it('an answer that arrives after Back to the list is kept by none', async () => {
    wide();
    const { held, kept, board } = heldBoard();
    const { rerender } = render(board('t9'));
    fireEvent.pointerDown(cardOf('t9'));
    rerender(board(null)); // Back to /tasks: the viewing ends, the board still on screen
    await act(async () => held[0]!.answer({ ok: true, verdicts: [applied(held[0]!.line)] }));
    expect(kept.memory.tasks.t9?.seen ?? null).toBeNull();
  });

  it('a pairing’s reset that lands before the board leaves the screen: an answer after it writes nothing, a seen’s or an act’s', async () => {
    wide();
    const { held, kept, board } = heldBoard();
    render(board('t9'));
    fireEvent.pointerDown(cardOf('t9')); // the seen
    fireEvent.click(screen.getByRole('button', { name: 'Done' })); // and a Done, the task's line held too
    expect(held.map((entry) => entry.line.act)).toEqual(['seen', 'done']);
    kept.pairing += 1; // the store's reset, synchronous: its memory let go before React unmounts anything
    kept.memory = EMPTY_BOARD_MEMORY;
    await act(async () => {
      held[0]!.answer({ ok: true, verdicts: [applied(held[0]!.line)] });
      held[1]!.answer({ ok: true, verdicts: [{ v: 1, key: held[1]!.line.key, act: 'done', verdict: 'closed', task: 't9', revision: 2, state: 'done' }] });
    });
    expect(kept.memory).toBe(EMPTY_BOARD_MEMORY);
  });
});

describe('the acts (K8 to K12; P11, P12, P21)', () => {
  const open = async (host: TaskBoardHost, chosen: string, tasks = TASKS) => {
    wide();
    render(<Surface host={host} board={snapshot(tasks)} chosen={chosen} />);
    await settle();
  };
  const type = (id: string, text: string) => fireEvent.change(screen.getByLabelText(`Your note on ${id}`), { target: { value: text } });
  const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;

  it('a Done for a running asker carries the card’s revision, the note and no wake, and the card says nothing of a box', async () => {
    const host = recordingHost();
    await open(host, 't7');
    expect(within(cardOf('t7')).queryByRole('checkbox')).toBeNull();
    expect(cardOf('t7').querySelector('[data-task-sentence]')!.textContent).toBe('session 5eed0000 is running and hears of a Done or a comment at once.');
    type('t7', 'logged in with account B');
    fireEvent.click(button('Done'));
    await settle();
    expect(host.lines).toEqual([{ v: 1, key: '00000000-0000-4000-8000-000000000001', act: 'done', task: 't7', revision: 2, text: 'logged in with account B', wake: null }]);
  });

  it('Decline and Comment wait for text, and whitespace is text', async () => {
    await open(recordingHost(), 't7');
    expect(button('Decline').disabled).toBe(true);
    expect(button('Comment').disabled).toBe(true);
    expect(button('Done').disabled).toBe(false);
    type('t7', ' ');
    expect(button('Decline').disabled).toBe(false);
    expect(button('Comment').disabled).toBe(false);
  });

  it('holds the note to the door’s length in code points', async () => {
    await open(recordingHost(), 't7');
    type('t7', '😀'.repeat(10_001));
    expect([...(screen.getByLabelText('Your note on t7') as HTMLTextAreaElement).value]).toHaveLength(10_000);
  });

  it('for a stopped asker this Mac would wake: the box, ticked on a blocking task, and the line carries it as it stands', async () => {
    const host = recordingHost();
    await open(host, 't9');
    const box = screen.getByRole('checkbox', { name: 'Wake proof-layout' });
    expect(box.getAttribute('aria-checked')).toBe('true');
    expect(cardOf('t9').querySelector('[data-task-sentence]')!.textContent).toBe('proof-layout is stopped. It is started in the background to read what you did.');
    fireEvent.click(box);
    expect(box.getAttribute('aria-checked')).toBe('false');
    expect(cardOf('t9').querySelector('[data-task-sentence]')!.textContent).toBe('proof-layout is stopped. It reads what you did when it next resumes.');
    type('t9', 'paid');
    fireEvent.click(button('Comment'));
    await settle();
    expect(host.lines.filter((line) => line.act === 'comment')).toEqual([{ v: 1, key: expect.any(String), act: 'comment', task: 't9', text: 'paid', wake: false }]);
  });

  it('clear by default on a task that is not blocking', async () => {
    const host = recordingHost();
    const needed = pinTask({ id: 't5', class: 'needed', updated: false, askers: [{ ...pinTask().askers[0]!, alias: 'fare-cleanup' }], target: { state: 'stopped', wake: 'woken', thread: '7d000000-0000-4000-8000-0000000000b9' } });
    await open(host, 't5', [needed]);
    expect(screen.getByRole('checkbox', { name: 'Wake fare-cleanup' }).getAttribute('aria-checked')).toBe('false');
    fireEvent.click(button('Done'));
    await settle();
    expect(host.lines[0]).toMatchObject({ act: 'done', wake: false });
  });

  it('a MAWS-run asker that is gone: no box and `wake: false` where the host does not wake one; the box, ticked, where it does', async () => {
    const maws = pinTask({ id: 't12', updated: false, askers: [{ ...pinTask().askers[0]!, alias: 'tide-parser' }], target: { state: 'gone', runner: 'maws' } });
    const host = recordingHost();
    await open(host, 't12', [maws]);
    expect(within(cardOf('t12')).queryByRole('checkbox')).toBeNull();
    expect(cardOf('t12').querySelector('[data-task-sentence]')!.textContent).toBe('MAWS runs tide-parser, and it is not running. It reads what you did when it is next opened.');
    fireEvent.click(button('Done'));
    await settle();
    expect(host.lines[0]).toMatchObject({ act: 'done', wake: false });
    cleanup();
    const waking = recordingHost({ wakesMawsSessions: true });
    await open(waking, 't12', [maws]);
    expect(screen.getByRole('checkbox', { name: 'Wake tide-parser' }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(button('Done'));
    await settle();
    expect(waking.lines[0]).toMatchObject({ act: 'done', wake: true });
  });

  it('a held wake and an ended asker: a sentence and no box, and the line carries null', async () => {
    const held = pinTask({ id: 't2', updated: false, askers: [{ ...pinTask().askers[0]!, alias: 'fare-cleanup' }], target: { state: 'stopped', wake: 'held', why: 'its permission mode asks for approval', thread: '7d000000-0000-4000-8000-0000000000b9' } });
    const host = recordingHost();
    await open(host, 't2', [held]);
    expect(within(cardOf('t2')).queryByRole('checkbox')).toBeNull();
    expect(cardOf('t2').querySelector('[data-task-sentence]')!.textContent).toBe('fare-cleanup is stopped, and this Mac holds its wake: its permission mode asks for approval. It reads what you did when it is next resumed.');
    fireEvent.click(button('Done'));
    await settle();
    expect(host.lines[0]).toMatchObject({ wake: null });
  });

  it('offers no act on a task that is not current, and offers them once it is (P21)', async () => {
    let current = false;
    const host = recordingHost({ current: () => current });
    await open(host, 't7');
    expect(button('Done').disabled).toBe(true);
    expect(screen.getByText('Reading this task again before it can be sent.')).toBeTruthy();
    fireEvent.click(button('Done'));
    expect(host.lines).toEqual([]);
    current = true;
    cleanup();
    await open(host, 't7');
    expect(button('Done').disabled).toBe(false);
  });

  it('an act not sent is offered again as the same line under the same key (P11), and a press after a verdict is a new key', async () => {
    const host = recordingHost();
    host.answer(() => ({ ok: false, why: 'failed', message: 'MAWS did not answer.' }));
    await open(host, 't7');
    type('t7', 'done it');
    fireEvent.click(button('Done'));
    await settle();
    // no verdict came, so the card says the answer was lost, never that nothing was sent
    expect(cardOf('t7').querySelector('[data-task-not-sent]')!.textContent).toContain('The answer to what you sent was not received. MAWS did not answer.');
    fireEvent.click(button('Send again'));
    await settle();
    expect(host.lines).toHaveLength(2);
    expect(host.lines[1]).toEqual(host.lines[0]); // the same line, its key with it
  });

  it('a retry the door answers busy keeps the act’s answer lost: the first send may have been applied', async () => {
    const host = recordingHost();
    host.answer(() => ({ ok: false, why: 'failed', message: 'MAWS did not answer.' })); // the reply lost
    host.answer(() => ({ ok: false, why: 'busy', message: 'The board was busy; send again.' })); // the retry applied nothing
    await open(host, 't7');
    type('t7', 'checked');
    fireEvent.click(button('Comment'));
    await settle();
    fireEvent.click(button('Send again'));
    await settle();
    expect(host.lines[1]).toEqual(host.lines[0]);
    expect(cardOf('t7').querySelector('[data-task-not-sent]')!.textContent).toContain('The answer to what you sent was not received. The board was busy; send again.');
    fireEvent.click(button('Send again'));
    await settle(); // the default answer: applied, a verdict at last
    expect(cardOf('t7').querySelector('[data-task-not-sent]')).toBeNull();
  });

  it('an act the door answered busy reads "Not sent.", since the door said it applied nothing', async () => {
    const host = recordingHost();
    host.answer(() => ({ ok: false, why: 'busy', message: 'The board was busy; send again.' }));
    await open(host, 't7');
    fireEvent.click(button('Done'));
    await settle();
    expect(cardOf('t7').querySelector('[data-task-not-sent]')!.textContent).toContain('Not sent. The board was busy; send again.');
  });

  it('an act whose answer was lost keeps its Send again when the card reads closed, and offers no new act', async () => {
    wide();
    const host = recordingHost();
    host.answer(() => ({ ok: false, why: 'failed', message: 'MAWS did not answer.' })); // the door applied it; the answer was lost
    const t7 = TASKS.find((task) => task.id === 't7')!;
    const { rerender } = render(<Surface host={host} board={snapshot(TASKS)} chosen="t7" />);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await settle();
    const closed = { ...t7, state: 'done' as const, updated: false, closed: { how: 'done' as const, seq: 4, at: '2026-11-27T16:40:00.000Z', text: '' } };
    rerender(<Surface host={host} board={snapshot([closed])} chosen="t7" />);
    expect(cardOf('t7').querySelector('[data-task-closing="done"]')).not.toBeNull();
    expect(within(cardOf('t7')).queryByRole('button', { name: 'Done' })).toBeNull();
    expect(cardOf('t7').querySelector('textarea')).toBeNull();
    expect(cardOf('t7').querySelector('[data-task-not-sent]')!.textContent).toContain('The answer to what you sent was not received.');
    expect(cardOf('t7').textContent).not.toContain('Not sent.');
    fireEvent.click(within(cardOf('t7')).getByRole('button', { name: 'Send again' }));
    await settle();
    expect(host.lines).toHaveLength(2);
    expect(host.lines[1]).toEqual(host.lines[0]);
    expect(within(cardOf('t7')).queryByRole('button', { name: 'Send again' })).toBeNull();
  });

  it('an unanswered act comes before Reopen (B6’s W19): Send again alone, the same Done under its key; once it is answered, Reopen, under a key the Done’s never was', async () => {
    wide();
    const host = recordingHost({ takesReopen: true });
    host.answer(() => ({ ok: false, why: 'failed', message: 'MAWS did not answer.' })); // the door applied it; the answer was lost
    const t7 = TASKS.find((task) => task.id === 't7')!;
    const { rerender } = render(<Surface host={host} board={snapshot(TASKS, 3, 6)} chosen="t7" />);
    await settle();
    fireEvent.change(screen.getByLabelText('Your note on t7'), { target: { value: 'logged in' } });
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await settle();
    const closed = { ...t7, state: 'done' as const, updated: false, closed: { how: 'done' as const, seq: 4, at: '2026-11-27T16:40:00.000Z', text: 'logged in' } };
    rerender(<Surface host={host} board={snapshot([closed], 4, 6)} chosen="t7" />);
    expect(cardOf('t7').querySelector('[data-task-closing="done"]')).not.toBeNull();
    expect(within(cardOf('t7')).getByRole('button', { name: 'Send again' })).toBeTruthy();
    expect(within(cardOf('t7')).queryByRole('button', { name: 'Reopen' })).toBeNull();
    expect(within(cardOf('t7')).queryByLabelText('Your reason to reopen t7')).toBeNull();
    fireEvent.click(within(cardOf('t7')).getByRole('button', { name: 'Send again' }));
    await settle(); // the default answer: the verdict the door first gave that key, applied
    expect(host.lines).toHaveLength(2);
    expect(JSON.stringify(host.lines[1])).toBe(JSON.stringify(host.lines[0]));
    expect(within(cardOf('t7')).queryByRole('button', { name: 'Send again' })).toBeNull();
    fireEvent.change(within(cardOf('t7')).getByLabelText('Your reason to reopen t7'), { target: { value: 'not yet' } });
    fireEvent.click(within(cardOf('t7')).getByRole('button', { name: 'Reopen' }));
    await settle();
    expect(host.lines).toHaveLength(3);
    expect(host.lines[2]).toEqual({ v: 1, key: expect.any(String), act: 'reopen', task: 't7', revision: t7.revision, text: 'not yet' });
    expect(host.lines[2]!.key).not.toBe(host.lines[0]!.key);
  });

  it('a stale verdict: the note above the task’s text, and the typed note kept (K12)', async () => {
    const host = recordingHost();
    host.answer((line) => ({ ok: true, verdicts: [{ v: 1, key: line.key, act: 'done', verdict: 'stale', task: 't7', revision: 3, state: 'open' }] }));
    await open(host, 't7');
    type('t7', 'logged in');
    fireEvent.click(button('Done'));
    await settle();
    const note = cardOf('t7').querySelector('[data-task-stale]')!;
    expect(note.textContent).toBe('The task changed before your Done arrived, so nothing was applied. Your note is kept. Read it again, then choose Done.');
    expect(note.compareDocumentPosition(cardOf('t7').querySelector('[data-task-markdown]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect((screen.getByLabelText('Your note on t7') as HTMLTextAreaElement).value).toBe('logged in');
  });

  it('an act that came second leaves a note at the list’s head until it is closed (K15)', async () => {
    const host = recordingHost();
    host.answer((line) => ({ ok: true, verdicts: [{ v: 1, key: line.key, act: 'done', verdict: 'closed', task: 't7', revision: 2, state: 'done' }] }));
    await open(host, 't7');
    fireEvent.click(button('Done'));
    await settle();
    expect(document.querySelector('[data-task-second="t7"]')!.textContent).toBe('t7 was already completed');
    fireEvent.click(within(document.querySelector('[data-task-second="t7"]') as HTMLElement).getByRole('button', { name: 'Close' }));
    expect(document.querySelector('[data-task-second]')).toBeNull();
  });

  it('where sminos was not found, the reason stands in the buttons’ place (K16)', async () => {
    const host = recordingHost();
    host.answer(() => ({ ok: false, why: 'not-installed', message: 'Tasks cannot be completed from here: sminos was not found on this Mac.' }));
    await open(host, 't7');
    fireEvent.click(button('Done'));
    await settle();
    expect(cardOf('t7').textContent).toContain('Tasks cannot be completed from here: sminos was not found on this Mac.');
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
  });
});

describe('Reopen on a closed card (B6: K26 to K28; W19)', () => {
  const T8 = pinTask({ id: 't8', state: 'done', revision: 2, updated: false, outcomes: [{ key: 't8.1', seq: 4, kind: 'done', at: '2026-11-27T16:40:00.000Z', revision: 1, text: 'Paid, receipt R-77120.', wake: true, shown: null, send: null, endedLine: null }], closed: { how: 'done', seq: 4, at: '2026-11-27T16:40:00.000Z', text: 'Paid, receipt R-77120.' } });
  const open = async (host: TaskBoardHost, tasks: BoardTask[] = [T8, ...TASKS], chosen = 't8') => {
    wide();
    const view = render(<Surface host={host} board={snapshot(tasks, 3, 6)} chosen={chosen} />);
    await settle();
    return view;
  };
  const reason = () => within(cardOf('t8')).getByLabelText('Your reason to reopen t8') as HTMLInputElement;
  const reopen = () => within(cardOf('t8')).getByRole('button', { name: 'Reopen' }) as HTMLButtonElement;

  it('where the host takes a reopen: under what became of the task its sentence, the one-line field and Reopen (K26); where it does not, K14 as built', async () => {
    await open(recordingHost({ takesReopen: true }));
    expect(cardOf('t8').querySelector('[data-task-closing="done"]')).not.toBeNull();
    expect(reason().tagName).toBe('INPUT');
    expect(reason().placeholder).toBe('Why you reopen it (optional)');
    expect(reopen().disabled, 'the reason is optional').toBe(false);
    expect(cardOf('t8').textContent).toContain('It is kept for 30 days.');
    expect(cardOf('t8').textContent).not.toContain('The asker can reopen it.');
    expect(within(cardOf('t8')).queryByRole('button', { name: 'Done' })).toBeNull();
    cleanup();
    await open(recordingHost());
    expect(cardOf('t8').textContent).toContain('The asker can reopen it. It is kept for 30 days.');
    expect(within(cardOf('t8')).queryByRole('button', { name: 'Reopen' })).toBeNull();
    expect(cardOf('t8').querySelector('input, textarea')).toBeNull();
  });

  it('Reopen hands the host one line: the card’s task and revision, the reason, a fresh key and no wake; applied, the surface reads the task again, and the tab it was chosen under stays', async () => {
    const host = recordingHost({ takesReopen: true });
    const onActed = vi.fn();
    wide();
    const { rerender } = render(<Surface host={host} board={snapshot([T8, ...TASKS], 3, 6)} chosen="t8" onActed={onActed} />);
    await settle();
    expect(screen.getByRole('tab', { name: 'Closed' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.change(reason(), { target: { value: 'the receipt is for the wrong month' } });
    fireEvent.click(reopen());
    await settle();
    expect(host.lines).toEqual([{ v: 1, key: '00000000-0000-4000-8000-000000000001', act: 'reopen', task: 't8', revision: 2, text: 'the receipt is for the wrong month' }]);
    expect(onActed).toHaveBeenCalledWith('t8');
    expect(reason().value, 'applied: the reason goes').toBe('');
    const reopened = { ...T8, state: 'open' as const, revision: 3, closed: null, reopens: [{ seq: 5, at: '2026-11-27T17:00:00.000Z', text: 'the receipt is for the wrong month', was: T8.closed! }] };
    rerender(<Surface host={host} board={snapshot([reopened, ...TASKS], 5, 6)} chosen="t8" onActed={onActed} />);
    expect(screen.getByRole('tab', { name: 'Closed' }).getAttribute('aria-selected')).toBe('true');
    expect(within(cardOf('t8')).getByRole('button', { name: 'Done' })).toBeTruthy();
    expect(cardOf('t8').querySelector('[data-task-closing]')).toBeNull();
    const events = [...cardOf('t8').querySelectorAll('[data-task-event]')];
    expect(events.map((event) => event.textContent)).toEqual([expect.stringContaining('marked it done'), expect.stringContaining('reopened it')]);
    expect(events[1]!.textContent).toContain('You');
    expect(events[1]!.textContent).toContain('the receipt is for the wrong month');
  });

  it('a reopened withdrawal’s history: the withdrawal with its reason, then "You reopened it" with its time and reason (K27); over an older sminos neither', () => {
    wide();
    const t3 = pinTask({}, 't3');
    render(<Surface host={recordingHost()} board={snapshot([t3], 5, 6)} chosen="t3" />);
    const events = [...cardOf('t3').querySelectorAll('[data-task-event]')];
    expect(events.map((event) => event.getAttribute('data-task-event'))).toEqual(['withdrawn', 'person']);
    expect(events[0]!.textContent).toContain('Withdrawn by its session');
    expect(events[0]!.textContent).toContain('not needed after all');
    expect(events[1]!.textContent).toContain('reopened it');
    expect(events[1]!.textContent).toContain('it is needed after all');
    cleanup();
    render(<Surface host={recordingHost()} board={snapshot([t3], 5)} chosen="t3" />);
    expect(cardOf('t3').querySelectorAll('[data-task-event]')).toHaveLength(0);
    expect(cardOf('t3').textContent).not.toContain('it is needed after all');
  });

  it('open: K15’s note at the list’s head, "t8 was already reopened" (K28)', async () => {
    const host = recordingHost({ takesReopen: true });
    host.answer((line) => ({ ok: true, verdicts: [], reopened: [{ v: 1, key: line.key, act: 'reopen', verdict: 'open', task: 't8', revision: 3, state: 'open' }] }));
    await open(host);
    fireEvent.click(reopen());
    await settle();
    expect(document.querySelector('[data-task-second="t8"]')!.textContent).toBe('t8 was already reopened');
  });

  it('stale: K28’s note on the card, the reason still in the field; too-many-open its own; a press after either is a new line under a new key', async () => {
    const host = recordingHost({ takesReopen: true });
    host.answer((line) => ({ ok: true, verdicts: [], reopened: [{ v: 1, key: line.key, act: 'reopen', verdict: 'stale', task: 't8', revision: 4, state: 'done' }] }));
    host.answer((line) => ({ ok: true, verdicts: [], reopened: [{ v: 1, key: line.key, act: 'reopen', verdict: 'refused', reason: 'too-many-open' }] }));
    await open(host);
    fireEvent.change(reason(), { target: { value: 'wrong month' } });
    fireEvent.click(reopen());
    await settle();
    expect(cardOf('t8').querySelector('[data-task-stale]')!.textContent).toBe('The task changed before your Reopen arrived, so nothing was applied. Read it again, then choose Reopen.');
    expect(reason().value).toBe('wrong month');
    fireEvent.click(reopen());
    await settle();
    expect(cardOf('t8').querySelector('[data-task-stale]')!.textContent).toBe('The board holds its most open tasks. Close one, then reopen this.');
    expect(reason().value).toBe('wrong month');
    expect(host.lines.map((line) => line.key)).toEqual(['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002']);
  });

  it('a reopen the door did not answer is offered again alone, as the same bytes under its key (P11), whatever the host now says of the door', async () => {
    const host = recordingHost({ takesReopen: true });
    host.answer(() => ({ ok: false, why: 'failed', message: 'MAWS did not answer.' }));
    host.answer(() => ({ ok: false, why: 'busy', message: 'The board was busy; send again.' }));
    const { rerender } = await open(host);
    fireEvent.change(reason(), { target: { value: 'wrong month' } });
    fireEvent.click(reopen());
    await settle();
    expect(cardOf('t8').querySelector('[data-task-not-sent]')!.textContent).toContain('The answer to what you sent was not received. MAWS did not answer.');
    expect(within(cardOf('t8')).queryByRole('button', { name: 'Reopen' })).toBeNull();
    expect(within(cardOf('t8')).queryByLabelText('Your reason to reopen t8'), 'the retry stands alone').toBeNull();
    // the host no longer knows the door takes one (a reconnect, an older door): the retry still stands, and the card hands
    // the host the same line; whether it goes out is the host's (§28: held until the door is known to take it)
    (host as { takesReopen: boolean }).takesReopen = false;
    rerender(<Surface host={host} board={snapshot([T8, ...TASKS], 3, 6)} chosen="t8" />);
    expect(within(cardOf('t8')).queryByLabelText('Your reason to reopen t8')).toBeNull();
    expect(cardOf('t8').textContent).toContain('It is kept for 30 days.');
    expect(cardOf('t8').textContent).not.toContain('The asker can reopen it.');
    fireEvent.click(within(cardOf('t8')).getByRole('button', { name: 'Send again' }));
    await settle();
    // a retry answered busy keeps the first send's answer lost, as for any act (it may have been applied)
    expect(cardOf('t8').querySelector('[data-task-not-sent]')!.textContent).toContain('The answer to what you sent was not received. The board was busy; send again.');
    fireEvent.click(within(cardOf('t8')).getByRole('button', { name: 'Send again' }));
    await settle();
    expect(host.lines).toHaveLength(3);
    expect(host.lines[0]).toMatchObject({ act: 'reopen', text: 'wrong month' });
    expect(JSON.stringify(host.lines[1])).toBe(JSON.stringify(host.lines[0]));
    expect(JSON.stringify(host.lines[2])).toBe(JSON.stringify(host.lines[0]));
    expect(within(cardOf('t8')).queryByRole('button', { name: 'Send again' })).toBeNull();
  });

  it('while a reopen is being sent the card draws no field and no Reopen, and the reason comes back with a refusal', async () => {
    const host = recordingHost({ takesReopen: true });
    let answer: (result: BoardActResult) => void = () => {};
    host.act = (line) => (host.lines.push(line), new Promise((done) => (answer = done)));
    await open(host);
    fireEvent.change(reason(), { target: { value: 'wrong month' } });
    fireEvent.click(reopen());
    await settle();
    expect(within(cardOf('t8')).queryByLabelText('Your reason to reopen t8')).toBeNull();
    expect(within(cardOf('t8')).queryByRole('button', { name: 'Reopen' })).toBeNull();
    await act(async () => answer({ ok: true, verdicts: [], reopened: [{ v: 1, key: host.lines[0]!.key, act: 'reopen', verdict: 'refused', reason: 'too-many-open' }] }));
    expect(reason().value).toBe('wrong month');
  });

  it('is offered on a closed card whose own read is not current while the host takes a reopen, and a Done on an open card in that state cannot be pressed (P21 stands for the three acts)', async () => {
    const host = recordingHost({ takesReopen: true, current: () => false });
    await open(host);
    expect(reopen().disabled).toBe(false);
    fireEvent.click(reopen());
    await settle();
    expect(host.lines).toHaveLength(1);
    cleanup();
    await open(host, [T8, ...TASKS], 't7');
    expect((screen.getByRole('button', { name: 'Done' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('is asked of the host again at the press: one that no longer takes a reopen sends nothing', async () => {
    const host = recordingHost({ takesReopen: true });
    await open(host);
    (host as { takesReopen: boolean }).takesReopen = false;
    fireEvent.click(reopen());
    await settle();
    expect(host.lines).toEqual([]);
  });
});

describe('the card (K7, K11, K13, K14) and the tags (K17)', () => {
  it('draws the history in order, an agent’s comment new since the task was last seen marked new, and under the person’s act what was sent', () => {
    wide();
    const task = pinTask({
      id: 't7',
      seenSeq: 4,
      askers: [{ ...pinTask().askers[0]!, alias: 'importer' }],
      outcomes: [{ key: 't7.1', seq: 4, kind: 'done', at: '2026-11-27T14:20:00.000Z', revision: 2, text: 'Signed in.', wake: false, shown: null, send: { state: 'sent', how: 'notice', at: '2026-11-27T14:20:01.000Z', session: '5eed0000-0000-4000-8000-0000000000a1', agent: null, liveOnly: true, project: null, answer: 'sent' }, endedLine: null }],
      comments: [{ n: 1, seq: 5, by: { session: '5eed0000-0000-4000-8000-0000000000a1', alias: 'importer', agent: null }, at: '2026-11-27T14:31:00.000Z', text: 'Still the sign-in page.', outcome: null }],
    });
    render(<Surface host={recordingHost()} board={snapshot([task])} chosen="t7" />);
    const events = [...cardOf('t7').querySelectorAll('[data-task-event]')];
    expect(events.map((event) => event.getAttribute('data-task-event'))).toEqual(['person', 'agent']);
    expect(events[0]!.textContent).toContain('You');
    expect(events[0]!.textContent).toContain('marked it done');
    expect(events[0]!.querySelector('[data-task-sent]')!.textContent).toBe('Sent to importer');
    expect(events[1]!.querySelector('[data-task-new]')).not.toBeNull();
  });

  it('a closed task’s card is read-only: what became of it, and how long it is kept (K14)', () => {
    wide();
    const done = pinTask({ id: 't8', state: 'done', updated: false, outcomes: [{ key: 't8.1', seq: 4, kind: 'done', at: '2026-11-27T16:40:00.000Z', revision: 1, text: 'Paid, receipt R-77120.', wake: true, shown: null, send: null, endedLine: null }], closed: { how: 'done', seq: 4, at: '2026-11-27T16:40:00.000Z', text: 'Paid, receipt R-77120.' } });
    render(<Surface host={recordingHost()} board={snapshot([done])} chosen="t8" />);
    expect(cardOf('t8').querySelector('[data-task-closing="done"]')!.textContent).toContain('Done by you');
    expect(cardOf('t8').textContent).toContain('Paid, receipt R-77120.');
    expect(cardOf('t8').textContent).toContain('The asker can reopen it. It is kept for 30 days.');
    expect(cardOf('t8').querySelector('textarea')).toBeNull();
    expect(within(cardOf('t8')).queryByRole('button', { name: 'Done' })).toBeNull();
  });

  it('a closed task an address names is shown under the Closed tab (P17)', () => {
    wide();
    const done = pinTask({ id: 't8', state: 'done', updated: false, closed: { how: 'done', seq: 4, at: '2026-11-27T16:40:00.000Z', text: '' } });
    render(<Surface host={recordingHost()} board={snapshot([done, ...TASKS])} chosen="t8" />);
    expect(screen.getByRole('tab', { name: 'Closed' }).getAttribute('aria-selected')).toBe('true');
  });

  it('Open pressed before the chosen card is read stays when the card reads closed (MAWS ticket 1069); one chosen with no press shows Closed (P17)', async () => {
    wide();
    const done = pinTask({ id: 't8', state: 'done', updated: false, closed: { how: 'done', seq: 4, at: '2026-11-27T16:40:00.000Z', text: '' } });
    const selected = () => screen.getByRole('tab', { selected: true }).textContent;
    const pressed = render(<Surface host={recordingHost()} board={snapshot(TASKS)} chosen="t8" />);
    expect(selected(), 'no card read yet: Open, the default').toMatch(/^Open/);
    await userEvent.click(screen.getByRole('tab', { name: /^Open/ }));
    pressed.rerender(<Surface host={recordingHost()} board={snapshot(TASKS)} closed={snapshot([done], 4)} chosen="t8" />);
    expect(cardOf('t8').querySelector('[data-task-closing="done"]'), 'the card reads closed').not.toBeNull();
    expect(selected(), 'the press stands').toMatch(/^Open/);
    pressed.unmount();

    const unpressed = render(<Surface host={recordingHost()} board={snapshot(TASKS)} chosen="t8" />);
    unpressed.rerender(<Surface host={recordingHost()} board={snapshot(TASKS)} closed={snapshot([done], 4)} chosen="t8" />);
    expect(selected(), 'no press: the card’s own tab').toBe('Closed');
  });

  it('the row of the card an address chose, pressed under Open, keeps Open when its task closes (P17)', () => {
    wide();
    const { rerender } = render(<Surface host={recordingHost()} board={snapshot(TASKS)} chosen="t4" />);
    fireEvent.click(row('t4'));
    const done = { ...TASKS[1]!, state: 'done' as const, closed: { how: 'done' as const, seq: 4, at: '2026-11-27T16:40:00.000Z', text: '' } };
    rerender(<Surface host={recordingHost()} board={snapshot(TASKS.filter((task) => task.id !== 't4'))} closed={snapshot([done], 4)} chosen="t4" />);
    expect(cardOf('t4').querySelector('[data-task-closing="done"]'), 'the card reads closed').not.toBeNull();
    expect(screen.getByRole('tab', { name: /^Open/ }).getAttribute('aria-selected')).toBe('true');
  });

  it('a tag chosen on a card sets the Tag filter of the tab shown (K21), and Show all clears it', () => {
    wide();
    const views: BoardView[] = [];
    render(<Surface host={recordingHost()} board={snapshot(TASKS)} chosen="t4" onView={(view) => views.push(view)} />);
    fireEvent.click(within(cardOf('t4')).getByRole('button', { name: 'keys' }));
    expect([...document.querySelectorAll('[data-task-row]')].map((entry) => entry.getAttribute('data-task-row'))).toEqual(['t4']);
    expect(views.at(-1)).toEqual({ ...DEFAULT_BOARD_VIEW, open: { ...DEFAULT_BOARD_VIEW.open, filters: { project: null, class: null, tag: 'keys' } } });
    expect(screen.getByRole('button', { name: 'Tag: keys' }).textContent).toBe('keys');
    expect(document.querySelector('[data-task-filter]'), 'K17’s chip is gone').toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(document.querySelectorAll('[data-task-row]')).toHaveLength(TASKS.length);
    expect(views.at(-1)).toEqual(DEFAULT_BOARD_VIEW);
  });

  it('the Closed tab: the surface told it shows, the closed tasks newest first, and the 30 days under them (K6)', () => {
    const shown: boolean[] = [];
    const closed = (id: string, seq: number, how: 'done' | 'declined' | 'withdrawn') => pinTask({ id, state: how, updated: false, closed: { how, seq, at: '2026-11-27T16:40:00.000Z', text: '' } });
    render(<Surface host={recordingHost()} board={snapshot(TASKS)} closed={snapshot([closed('t2', 5, 'done'), closed('t6', 8, 'declined'), closed('t5', 6, 'withdrawn')], 8)} onClosedShown={(value) => shown.push(value)} />);
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Closed' }));
    expect(shown.at(-1)).toBe(true);
    expect([...document.querySelectorAll('[data-task-row]')].map((entry) => entry.getAttribute('data-task-row'))).toEqual(['t6', 't5', 't2']);
    expect(document.querySelector('[data-task-row="t6"] [data-task-who]')!.textContent).toMatch(/^Declined by you · web-console · session 5eed0000$/);
    expect(screen.getByText('A closed task is kept for 30 days.')).toBeTruthy();
  });
});

it('the Closed tab: a filter no closed task meets says so (K25); a read not had says why, beside the rows as they were', () => {
  wide();
  const closed = (id: string, tags: string[] = []) => pinTask({ id, tags, state: 'done', updated: false, closed: { how: 'done', seq: 5, at: '2026-11-27T16:40:00.000Z', text: '' } });
  const keys: BoardView = { ...DEFAULT_BOARD_VIEW, closed: { ...DEFAULT_BOARD_VIEW.closed, filters: { project: null, class: null, tag: 'keys' } } };
  const view = (more: Partial<OneBoardProps>) => <Surface host={recordingHost()} board={snapshot(TASKS)} closed={snapshot([closed('t2')], 8)} chosen="t4" view={keys} {...more} />;
  const { rerender } = render(view({}));
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Closed' }));
  expect(document.querySelector('[data-task-list-note="no-match"]')!.textContent).toBe('No task matches.Show all');
  rerender(view({ closed: null, closedTrouble: 'unavailable' }));
  expect(document.querySelector('[data-task-list-note="unavailable"]')!.textContent).toContain('MAWS’s session services are not available right now.');
  rerender(view({ closed: snapshot([closed('t2', ['keys'])], 8), closedTrouble: 'failed' }));
  expect(document.querySelector('[data-task-trouble="failed"]')!.textContent).toBe('MAWS did not answer. Trying again.');
  expect(document.querySelector('[data-task-row="t2"]')).not.toBeNull();
});

it('the tabs are tabs: arrow keys move between them, and the list is the panel each names', async () => {
  render(<Surface host={recordingHost()} board={snapshot(TASKS)} closed={snapshot([], 3)} />);
  const open = screen.getByRole('tab', { name: /Open/ });
  expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(open.id);
  act(() => open.focus());
  fireEvent.keyDown(open, { key: 'ArrowRight' });
  await act(() => new Promise((wake) => setTimeout(wake, 0))); // the roving focus moves on the next task
  const closed = screen.getByRole('tab', { name: 'Closed' });
  expect(document.activeElement).toBe(closed);
  expect(closed.getAttribute('aria-selected')).toBe('true');
  expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(closed.id);
  expect(screen.getByText('No task was closed here in the last 30 days.')).toBeTruthy();
});

it('the pin’s own list draws as the command orders it', () => {
  render(<Surface host={recordingHost()} board={{ ok: true, board: PIN_LIST, defers: true }} />);
  expect([...document.querySelectorAll('[data-task-row]')].map((entry) => entry.getAttribute('data-task-row'))).toEqual(['t1', 't2', 't6', 't3']); // t4, the pin's deferred task (needed), is Later's (B8's M3); t6 (B10's) needed and undated
});

// The Task Board's B6, M4 (docs/doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md §27, K19 to K25; W15 to
// W18): the times on a row and on the card's head, drawn by the `set` of the read they come from; the toolbar's search,
// filters and sort; and what a view hides.
describe('the times (K22, K23; W18)', () => {
  const MINUTE = 60_000;
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
  const CREATED = ago(2 * 60 * MINUTE);
  const changed = pinTask({ id: 't4', class: 'needed', due: '2099-12-05', updated: false, createdAt: CREATED, updatedAt: ago(5 * MINUTE), title: 'Rotate the fare API signing key' });
  const unchanged = pinTask({ id: 't7', updated: false, createdAt: CREATED, updatedAt: CREATED, title: 'Log in to the harbour office console' });
  const marked = pinTask({ id: 't9', updated: true, createdAt: CREATED, updatedAt: ago(5 * MINUTE), title: 'Pay the printer’s proof invoice' });
  const first = (id: string) => row(id).querySelector('span')!.textContent;
  const age = (id: string) => document.querySelector(`[data-task-row="${id}"] [data-task-age]`)!.textContent;

  it('a row ends "updated" and its age once its task changed after it was created, and its second line "created" and its age', () => {
    render(<Surface host={recordingHost()} board={snapshot([changed, unchanged, marked], 3, 6)} />);
    expect(first('t4')).toMatch(/updated 5m$/);
    expect(age('t4')).toBe('created 2h');
    expect(document.querySelector('[data-task-row="t4"] [data-task-due]')!.textContent).toBe('due Dec 5, 2099');
    expect(row('t4').children[1]!.textContent, 'the second line ends with both').toMatch(/created 2h · due Dec 5, 2099$/);
    expect(first('t7'), 'an unchanged task’s row says nothing of a change').not.toMatch(/updated/i);
    expect(age('t7')).toBe('created 2h');
    expect(row('t9').querySelector('.transcript-badge')!.textContent, 'the badge carries the age').toBe('Updated 5m');
    expect(first('t9')).not.toMatch(/updated 5m$/);
  });

  it('over a sminos older than the set’s version 6 no row says when it changed, whatever its task carries', () => {
    render(<Surface host={recordingHost()} board={snapshot([changed, unchanged, marked], 3)} />);
    expect(first('t4')).not.toMatch(/updated/i);
    expect(age('t4')).toBe('created 2h');
    expect(row('t9').querySelector('.transcript-badge')!.textContent).toBe('Updated');
  });

  it('a closed row’s second line ends "created" and "closed", each with its age', () => {
    const done = pinTask({ id: 't8', state: 'done', updated: false, createdAt: ago(3 * 24 * 60 * MINUTE), updatedAt: ago(2 * 60 * MINUTE), closed: { how: 'done', seq: 4, at: ago(2 * 60 * MINUTE), text: '' } });
    render(<Surface host={recordingHost()} board={snapshot([unchanged], 3, 6)} closed={snapshot([done], 4, 6)} />);
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Closed' }));
    expect(age('t8')).toBe('created 3d · closed 2h');
    expect(first('t8'), 'a closed row says when it closed, not that it changed').not.toMatch(/updated/i);
  });

  it('the card’s head gives "Created" and "Updated" as full dates and times, equal or not; over an older sminos "Created" alone', () => {
    wide();
    const times = (id: string) => cardOf(id).querySelector('[data-task-times]')!.textContent;
    const full = (iso: string) => formatDateTime(Date.parse(iso));
    const { unmount } = render(<Surface host={recordingHost()} board={snapshot([changed, unchanged], 3, 6)} chosen="t4" />);
    expect(times('t4')).toBe(`Created ${full(CREATED)} · Updated ${full(changed.updatedAt!)}`);
    expect(full(CREATED)).toMatch(/^[A-Z][a-z]{2} \d{1,2}, \d{4}, \d{1,2}:\d{2}\s[AP]M$/);
    fireEvent.click(row('t7'));
    expect(times('t7'), 'both, though equal').toBe(`Created ${full(CREATED)} · Updated ${full(CREATED)}`);
    unmount();
    render(<Surface host={recordingHost()} board={snapshot([changed], 3)} chosen="t4" />);
    expect(times('t4')).toBe(`Created ${full(CREATED)}`);
  });
});

describe('the toolbar (K19 to K21, K24, K25; W15, W16)', () => {
  // Five open tasks: two blocking, two needed, one optional; two projects and two tags
  const OPEN = [
    pinTask({ id: 't2', updated: false, project_name: 'quayside', tags: ['keys'], title: 'Log in to the console', createdAt: '2026-11-27T16:02:00.000Z', updatedAt: '2026-11-27T16:40:00.000Z' }),
    pinTask({ id: 't9', updated: false, project_name: 'harbour', title: 'Pay the proof invoice', createdAt: '2026-11-27T16:09:00.000Z', updatedAt: '2026-11-27T16:09:00.000Z' }),
    pinTask({ id: 't3', class: 'needed', updated: false, due: '2099-02-01', project_name: 'quayside', title: 'Rotate the signing key', createdAt: '2026-11-27T16:03:00.000Z', updatedAt: '2026-11-27T16:50:00.000Z' }),
    pinTask({ id: 't10', class: 'needed', updated: false, due: '2099-01-05', tags: ['fare'], project_name: null, title: 'Renew the fare key', createdAt: '2026-11-27T16:10:00.000Z', updatedAt: '2026-11-27T16:10:00.000Z' }),
    pinTask({ id: 't4', class: 'optional', updated: false, project_name: 'harbour', title: 'Order a proof', body: 'A paper proof of the harbour map.', createdAt: '2026-11-27T16:04:00.000Z', updatedAt: '2026-11-27T16:20:00.000Z' }),
  ];
  const rows = () => [...document.querySelectorAll('[data-task-row]')].map((entry) => entry.getAttribute('data-task-row'));
  const groups = () => [...document.querySelectorAll('[data-task-group]')].map((group) => [group.getAttribute('data-task-group'), [...group.querySelectorAll('[data-task-row]')].map((entry) => entry.getAttribute('data-task-row'))]);
  const toolbar = () => document.querySelector('[data-task-toolbar]') as HTMLElement;
  const hidden = () => document.querySelector('[data-task-hidden]');
  const choose = async (user: ReturnType<typeof userEvent.setup>, control: string, item: string) => {
    await user.click(within(toolbar()).getByRole('button', { name: new RegExp(`^${control}`) }));
    await user.click(await screen.findByRole('menuitemradio', { name: item }));
  };
  const items = async (user: ReturnType<typeof userEvent.setup>, control: string) => {
    await user.click(within(toolbar()).getByRole('button', { name: new RegExp(`^${control}`) }));
    const names = (await screen.findAllByRole('menuitemradio')).map((item) => item.textContent);
    await user.keyboard('{Escape}');
    return names;
  };

  it('is two rows under the tabs: the search alone, then Project, Priority, Tag and the sort, each control its name until a value is chosen', () => {
    render(<Surface host={recordingHost()} board={snapshot(OPEN, 3, 6)} />);
    const [first, second] = [...toolbar().querySelectorAll('[data-task-toolbar-row]')] as HTMLElement[];
    expect(within(first!).getByRole('searchbox', { name: 'Search tasks' })).toBeTruthy();
    expect(within(first!).queryAllByRole('button'), 'the search alone on the first row').toEqual([]);
    expect(within(second!).getAllByRole('button').map((button) => button.textContent)).toEqual(['Project', 'Priority', 'Tag', 'Sort: Board order']);
    expect(hidden(), 'nothing hidden, nothing said').toBeNull();
  });

  it('a value a control cuts with "…" reads whole on hover: each chosen value and the sort carry it as their title (K19, the ruling of 2026-12-02)', async () => {
    const user = userEvent.setup();
    const long = { project: 'harbour-office-north-quayside', tag: 'quarterly-compliance-review' };
    const tasks = OPEN.map((task) => (task.id === 't3' ? { ...task, project_name: long.project, tags: [long.tag] } : task));
    render(<Surface host={recordingHost()} board={snapshot(tasks, 3, 6)} />);
    const control = (name: string) => toolbar().querySelector(`[data-task-view="${name}"]`)!;
    expect(control('project').getAttribute('title'), 'a control showing its name needs no title').toBeNull();
    expect(control('sort').getAttribute('title')).toBe('Sort: Board order');
    await choose(user, 'Project', long.project);
    await choose(user, 'Tag', long.tag);
    await choose(user, 'Sort', 'Recently updated');
    expect(control('project').getAttribute('title')).toBe(long.project);
    expect(control('tag').getAttribute('title')).toBe(long.tag);
    expect(control('sort').getAttribute('title')).toBe('Sort: Recently updated');
  });

  it('each filter’s menu opens with All and lists what the tab’s rows show (K21)', async () => {
    const user = userEvent.setup();
    render(<Surface host={recordingHost()} board={snapshot(OPEN, 3, 6)} />);
    expect(await items(user, 'Project')).toEqual(['All', 'harbour', 'quayside']);
    expect(await items(user, 'Priority')).toEqual(['All', 'Blocking', 'Needed', 'Optional']);
    expect(await items(user, 'Tag')).toEqual(['All', 'fare', 'keys']);
    expect(await items(user, 'Sort')).toEqual(['Board order', 'Recently updated', 'Newest', 'Oldest', 'Due date']);
  });

  it('a sort chosen orders the rows within each heading, the headings standing, and is the surface’s to keep', async () => {
    const user = userEvent.setup();
    const views: BoardView[] = [];
    render(<Surface host={recordingHost()} board={snapshot(OPEN, 3, 6)} onView={(view) => views.push(view)} />);
    expect(groups()).toEqual([['blocking', ['t2', 't9']], ['needed', ['t10', 't3']], ['optional', ['t4']]]);
    await choose(user, 'Sort', 'Newest');
    expect(groups()).toEqual([['blocking', ['t9', 't2']], ['needed', ['t10', 't3']], ['optional', ['t4']]]);
    expect(within(toolbar()).getByRole('button', { name: /^Sort/ }).textContent).toBe('Sort: Newest');
    expect(views.at(-1)).toEqual({ ...DEFAULT_BOARD_VIEW, open: { ...DEFAULT_BOARD_VIEW.open, sort: 'newest' } });
    await choose(user, 'Sort', 'Recently updated');
    expect(groups()).toEqual([['blocking', ['t2', 't9']], ['needed', ['t3', 't10']], ['optional', ['t4']]]);
    expect([...document.querySelectorAll('[data-task-group] h3')].map((heading) => heading.textContent)).toEqual(['□Blocking2', 'Needed2', 'Optional1']);
  });

  it('the Closed tab has its own sorts, "Recently closed" its default, and its own filters', async () => {
    const user = userEvent.setup();
    const closed = (id: string, seq: number) => pinTask({ id, state: 'done', updated: false, closed: { how: 'done', seq, at: '2026-11-27T16:40:00.000Z', text: '' } });
    render(<Surface host={recordingHost()} board={snapshot(OPEN, 3, 6)} closed={snapshot([closed('t5', 9), closed('t12', 7), closed('t1', 8)], 9, 6)} />);
    await choose(user, 'Sort', 'Newest');
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Closed' }));
    expect(within(toolbar()).getByRole('button', { name: /^Sort/ }).textContent).toBe('Sort: Recently closed');
    expect(rows()).toEqual(['t5', 't1', 't12']);
    expect(await items(user, 'Sort')).toEqual(['Recently closed', 'Newest', 'Oldest']);
    await choose(user, 'Sort', 'Oldest');
    expect(rows()).toEqual(['t1', 't5', 't12']);
  });

  it('a project, a class and a tag chosen narrow the list, the search narrows it further, and the line under the toolbar says what is hidden (K24)', async () => {
    const user = userEvent.setup();
    render(<Surface host={recordingHost()} board={snapshot(OPEN, 3, 6)} />);
    await choose(user, 'Project', 'quayside');
    expect(rows()).toEqual(['t2', 't3']);
    expect(within(toolbar()).getByRole('button', { name: 'Project: quayside' }).textContent).toBe('quayside');
    expect(hidden()!.textContent).toBe('2 of 5 shown□1 blocking hiddenShow all');
    expect(hidden()!.querySelector('[data-task-hidden-blocking]')!.className).toContain('text-warning');
    await choose(user, 'Priority', 'Needed');
    expect(rows()).toEqual(['t3']);
    expect(within(toolbar()).getByRole('button', { name: 'Priority: Needed' }).textContent).toBe('Needed');
    expect(hidden()!.textContent).toBe('1 of 5 shown□2 blocking hiddenShow all');
    await choose(user, 'Priority', 'All');
    await choose(user, 'Tag', 'keys');
    expect(rows()).toEqual(['t2']);
    await choose(user, 'Tag', 'All');
    await user.type(within(toolbar()).getByRole('searchbox'), 'ROTATE');
    expect(rows()).toEqual(['t3']);
    expect(screen.getByRole('tab', { name: /Open/ }).textContent, 'the tab counts every open task').toBe('Open5');
    await user.click(within(hidden() as HTMLElement).getByRole('button', { name: 'Show all' }));
    expect(rows()).toEqual(['t2', 't9', 't10', 't3', 't4']);
    expect((within(toolbar()).getByRole('searchbox') as HTMLInputElement).value).toBe('');
    expect(within(toolbar()).getAllByRole('button').map((button) => button.textContent)).toEqual(['Project', 'Priority', 'Tag', 'Sort: Board order']);
    expect(hidden()).toBeNull();
  });

  it('the search reads the id, the title and the body, and is the board’s own: no view the surface keeps holds it (W16)', async () => {
    const user = userEvent.setup();
    const views: BoardView[] = [];
    render(<Surface host={recordingHost()} board={snapshot(OPEN, 3, 6)} onView={(view) => views.push(view)} />);
    await user.type(within(toolbar()).getByRole('searchbox'), 'paper map');
    expect(rows()).toEqual(['t4']);
    expect(hidden()!.textContent).toBe('1 of 5 shown□2 blocking hiddenShow all');
    await user.clear(within(toolbar()).getByRole('searchbox'));
    await user.type(within(toolbar()).getByRole('searchbox'), 't10');
    expect(rows()).toEqual(['t10']);
    expect(views).toEqual([]);
  });

  it('nothing matches: one line and Show all in the list’s place (K25), the blocking hidden still said', async () => {
    const user = userEvent.setup();
    render(<Surface host={recordingHost()} board={snapshot(OPEN, 3, 6)} />);
    await user.type(within(toolbar()).getByRole('searchbox'), 'nowhere');
    expect(rows()).toEqual([]);
    expect(document.querySelector('[data-task-list-note="no-match"]')!.textContent).toBe('No task matches.Show all');
    expect(hidden()!.textContent, 'one Show all on screen').toBe('0 of 5 shown□2 blocking hidden');
    await user.click(screen.getByRole('button', { name: 'Show all' }));
    expect(rows()).toHaveLength(5);
  });

  it('a kept filter naming what no task has is kept, and the list reads K25 (§27)', () => {
    const view: BoardView = { ...DEFAULT_BOARD_VIEW, open: { filters: { project: 'elsewhere', class: null, tag: null }, sort: 'board' } };
    render(<Surface host={recordingHost()} board={snapshot(OPEN, 3, 6)} view={view} />);
    expect(within(toolbar()).getByRole('button', { name: 'Project: elsewhere' })).toBeTruthy();
    expect(document.querySelector('[data-task-list-note="no-match"]')).not.toBeNull();
  });

  it('a filter or the search over a tab with no task at all reads K25 with its Show all, and an unfiltered empty tab its own empty line', async () => {
    const user = userEvent.setup();
    const kept: BoardView = { open: { filters: { project: 'quayside', class: null, tag: null }, sort: 'board' }, closed: { filters: { project: null, class: null, tag: 'fare' }, sort: 'closed' } };
    render(<Surface host={recordingHost()} board={snapshot([], 3, 6)} closed={snapshot([], 3, 6)} view={kept} />);
    expect(document.querySelector('[data-task-list-note="no-match"]')!.textContent, 'the kept project’s last task gone').toBe('No task matches.Show all');
    expect(document.querySelector('[data-task-list-note="empty"]')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Show all' }));
    expect(document.querySelector('[data-task-list-note="empty"]'), 'the filter cleared, the empty board says so').not.toBeNull();
    expect(document.querySelector('[data-task-list-note="no-match"]')).toBeNull();
    await user.type(within(toolbar()).getByRole('searchbox'), 'key');
    expect(document.querySelector('[data-task-list-note="no-match"]'), 'the search alone').not.toBeNull();
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Closed' }));
    expect(document.querySelector('[data-task-list-note="no-match"]')!.textContent).toBe('No task matches.Show all');
    expect(document.querySelector('[data-task-list-note="no-closed"]')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Show all' }));
    expect(document.querySelector('[data-task-list-note="no-closed"]')).not.toBeNull();
  });

  it('over a sminos older than the set’s version 6 the sort offers no "Recently updated", and a kept one reads as the board’s order (W18)', async () => {
    const user = userEvent.setup();
    const view: BoardView = { ...DEFAULT_BOARD_VIEW, open: { ...DEFAULT_BOARD_VIEW.open, sort: 'updated' } };
    const views: BoardView[] = [];
    render(<Surface host={recordingHost()} board={snapshot(OPEN, 3)} view={view} onView={(next) => views.push(next)} />);
    expect(within(toolbar()).getByRole('button', { name: /^Sort/ }).textContent).toBe('Sort: Board order');
    expect(groups()).toEqual([['blocking', ['t2', 't9']], ['needed', ['t10', 't3']], ['optional', ['t4']]]);
    expect(await items(user, 'Sort')).toEqual(['Board order', 'Newest', 'Oldest', 'Due date']);
    expect(views, 'the kept sort is not rewritten').toEqual([]);
  });
});

// The Task Board's B8 (docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md §42, M3's Proves; K43 to K52; L16 to
// L20, L23): the Later tab, Defer and its menu, a deferred card and Move to Open, over a host that records every line.
describe('Later, Defer and Move to Open (B8)', () => {
  const NOW = Date.now();
  const deferral = (until: string | null, text = 'after the release') => ({ seq: 9, at: '2026-11-27T16:20:00.000Z', until, text, outcome: 't9.1' });
  const told = (until: string | null) => ({ key: 't9.1', seq: 9, kind: 'comment' as const, at: '2026-11-27T16:20:00.000Z', revision: 2, text: 'after the release', wake: false, shown: null, send: null, endedLine: null, form: 4, deferred: { until } });
  // a read as the service of B8 answers it over a sminos of version 8: its `set` and its word that it takes deferrals
  const at8 = (tasks: BoardTask[], seq = 3): BoardRead => ({ ok: true, board: { v: 1, seq, tasks, set: 8 }, defers: true });
  const DEFERRED = TASKS.map((task) => (task.id === 't9' ? { ...task, updated: false, deferred: deferral('2099-12-10'), outcomes: [told('2099-12-10')] } : task.id === 't13' ? { ...task, deferred: deferral(null, '') } : { ...task, updated: false }));
  const OPEN = TASKS.map((task) => ({ ...task, updated: false }));
  const tabs = () => screen.getAllByRole('tab').map((tab) => tab.textContent);
  const rows = () => [...document.querySelectorAll('[data-task-row]')].map((entry) => entry.getAttribute('data-task-row'));
  const deferButton = (id: string) => within(cardOf(id)).getByRole('button', { name: 'Defer' }) as HTMLButtonElement;
  const menu = () => screen.getByRole('menu');
  const defers = (host: { lines: BoardActLine[] }) => host.lines.filter((line) => line.act === 'defer' || line.act === 'undefer');
  const type = (id: string, text: string) => fireEvent.change(screen.getByLabelText(`Your note on ${id}`), { target: { value: text } });
  const SHOT = { id: '4dace030c5812a646f2bca6b76c57bbf65830c68e79629b9df1024d14c7e6ad7', kind: 'image/png' as const, bytes: 28 };
  // a task's draft: the note, and shot.png chosen and staged
  const drafted = (task: string, note: string): BoardMemory => {
    const noted = { ...EMPTY_BOARD_MEMORY, tasks: { [task]: { ...EMPTY_TASK_MEMORY, note } } };
    return staged(checked(attach(noted, task, 'r1', 'shot.png'), task, 'r1', { ok: true, kind: 'image/png' }), task, 'r1', { ok: true, file: SHOT });
  };
  const attachedTo = (id: string) => cardOf(id).querySelector('[data-attaching-file="shot.png"]');

  it('with the door at 8 the tabs are Open, Later and Closed, Open and Later each with its count; a deferred task is listed under Later with its day, alone (K43, K47)', async () => {
    const user = userEvent.setup();
    render(<Surface host={recordingHost({ takesDefer: true })} board={at8(DEFERRED)} />);
    expect(tabs()).toEqual(['Open3', 'Later2', 'Closed']);
    expect(rows()).toEqual(['t7', 't3', 't4']);
    await user.click(screen.getByRole('tab', { name: /Later/ }));
    expect(rows()).toEqual(['t9', 't13']);
    expect(document.querySelector('[data-task-row="t9"] [data-task-until]')!.textContent).toBe(`until ${formatShortDate(new Date(2099, 11, 10).getTime(), NOW)}`);
    expect(document.querySelector('[data-task-row="t13"] [data-task-until]')!.textContent).toBe('no date');
    expect(document.querySelector('[data-task-row="t7"]')).toBeNull();
  });

  it('Later with nothing under it says so; over a read that does not carry deferrals the tabs are the two they were and a picked Later reads as Open (K43, L16)', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Surface host={recordingHost({ takesDefer: true })} board={at8(OPEN)} />);
    await user.click(screen.getByRole('tab', { name: /Later/ }));
    expect(screen.getByText('Nothing is deferred.')).toBeTruthy();
    rerender(<Surface host={recordingHost()} board={snapshot(OPEN, 3, 7)} />);
    expect(tabs()).toEqual(['Open5', 'Closed']);
    expect(screen.getByRole('tab', { name: /Open/ }).getAttribute('aria-selected')).toBe('true');
    expect(rows()).toEqual(['t7', 't9', 't3', 't4', 't13']);
    rerender(<Surface host={recordingHost()} board={{ ok: true, board: { v: 1, seq: 3, tasks: OPEN, set: 8 } }} />);
    expect(tabs(), 'a daemon of before B8: set 8, no word').toEqual(['Open5', 'Closed']);
  });

  it('a card reached by an address whose task is deferred opens under Later, with its day, its note and Move to Open (K48, K52)', () => {
    wide();
    render(<Surface host={recordingHost({ takesDefer: true })} board={at8(DEFERRED)} chosen="t9" />);
    expect(screen.getByRole('tab', { name: /Later/ }).getAttribute('aria-selected')).toBe('true');
    const line = cardOf('t9').querySelector('[data-task-deferred]')!;
    expect(line.textContent).toContain(`Deferred until ${weekdayOf('2099-12-10', NOW)}`);
    expect(line.textContent).toContain('after the release');
    expect(within(cardOf('t9')).getByRole('button', { name: 'Move to Open' })).toBeTruthy();
    const event = cardOf('t9').querySelector('[data-task-event="deferred"]')!;
    expect(event.textContent).toContain(`You`);
    expect(event.textContent).toContain(`deferred it until ${formatShortDate(new Date(2099, 11, 10).getTime(), NOW)}`);
    expect(event.textContent).toContain('after the release');
    expect(event.querySelector('[data-task-sent]')!.textContent).toBe('proof-layout reads it at its next start');
  });

  it('Defer stands after Decline and opens its menu: Tomorrow and Next week with their days, Pick a date…, No date (K44, K45)', async () => {
    const user = userEvent.setup();
    wide();
    render(<Surface host={recordingHost({ takesDefer: true })} board={at8(OPEN)} chosen="t7" />);
    expect(within(cardOf('t7')).getAllByRole('button').map((button) => button.textContent).filter((name) => ['Decline', 'Defer', 'Comment', 'Done'].includes(name!))).toEqual(['Decline', 'Defer', 'Comment', 'Done']);
    expect(deferButton('t7').disabled, 'pressable with the field empty').toBe(false);
    await user.click(deferButton('t7'));
    const days = deferDays(Date.now());
    expect(within(menu()).getAllByRole('menuitem').map((item) => item.textContent)).toEqual([`Tomorrow${weekdayOf(days.tomorrow, Date.now())}`, `Next week${weekdayOf(days.nextWeek, Date.now())}`, 'Pick a date…', 'No date']);
    expect(within(menu()).queryByRole('menuitemcheckbox'), 'a running asker: no box').toBeNull();
  });

  it('Tomorrow and Next week each send one defer line naming the day the menu showed beside it; No date, `until` null (§42)', async () => {
    const user = userEvent.setup();
    const host = recordingHost({ takesDefer: true });
    wide();
    render(<Surface host={host} board={at8(OPEN)} chosen="t7" />);
    type('t7', 'after the release');
    await user.click(deferButton('t7'));
    const days = deferDays(Date.now());
    await user.click(within(menu()).getByRole('menuitem', { name: /Tomorrow/ }));
    await settle();
    expect(defers(host)).toEqual([{ v: 1, key: expect.stringMatching(/^0{8}-/), act: 'defer', task: 't7', revision: 2, text: 'after the release', until: days.tomorrow, wake: null }]);
    expect((screen.getByLabelText('Your note on t7') as HTMLTextAreaElement).value, 'applied: the note goes').toBe('');
    await user.click(deferButton('t7'));
    await user.click(within(menu()).getByRole('menuitem', { name: /Next week/ }));
    await settle();
    await user.click(deferButton('t7'));
    await user.click(within(menu()).getByRole('menuitem', { name: 'No date' }));
    await settle();
    expect(defers(host).map((line) => (line.act === 'defer' ? [line.until, line.text] : null))).toEqual([
      [days.tomorrow, 'after the release'],
      [days.nextWeek, ''],
      [null, ''],
    ]);
    expect(new Set(defers(host).map((line) => line.key)).size, 'a fresh key each').toBe(3);
  });

  it('Pick a date… shows the date field, its earliest day tomorrow, and sends nothing until Defer is pressed; then exactly one line', async () => {
    const user = userEvent.setup();
    const host = recordingHost({ takesDefer: true });
    wide();
    render(<Surface host={host} board={at8(OPEN)} chosen="t7" />);
    type('t7', 'after the release');
    await user.click(deferButton('t7'));
    await user.click(within(menu()).getByRole('menuitem', { name: 'Pick a date…' }));
    const field = within(menu()).getByLabelText('The day it comes back') as HTMLInputElement;
    expect(field.type).toBe('date');
    expect(field.min).toBe(deferDays(Date.now()).tomorrow);
    const go = within(menu()).getByRole('button', { name: 'Defer' }) as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    fireEvent.change(field, { target: { value: '2099-12-10' } });
    expect(defers(host)).toEqual([]);
    await user.click(go);
    await settle();
    expect(defers(host)).toEqual([{ v: 1, key: expect.any(String), act: 'defer', task: 't7', revision: 2, text: 'after the release', until: '2099-12-10', wake: null }]);
  });

  it('the wake is Defer’s own: on a stopped asker’s blocking card, its box clear at each opening and the card’s box neither read nor moved (L19, K46)', async () => {
    const user = userEvent.setup();
    const host = recordingHost({ takesDefer: true });
    wide();
    render(<Surface host={host} board={at8(OPEN)} chosen="t9" />);
    const cardBox = within(cardOf('t9')).getByRole('checkbox', { name: 'Wake proof-layout' });
    expect(cardBox.getAttribute('aria-checked')).toBe('true');
    await user.click(deferButton('t9'));
    const box = within(menu()).getByRole('menuitemcheckbox', { name: 'Wake proof-layout to tell it' });
    expect(box.getAttribute('aria-checked')).toBe('false');
    await user.click(within(menu()).getByRole('menuitem', { name: 'No date' }));
    await settle();
    await user.click(deferButton('t9'));
    await user.click(within(menu()).getByRole('menuitemcheckbox', { name: 'Wake proof-layout to tell it' }));
    expect(within(menu()).getByRole('menuitemcheckbox').getAttribute('aria-checked'), 'the menu stays, its box ticked').toBe('true');
    await user.click(within(menu()).getByRole('menuitem', { name: 'No date' }));
    await settle();
    await user.click(deferButton('t9'));
    expect(within(menu()).getByRole('menuitemcheckbox').getAttribute('aria-checked'), 'clear again at the next opening').toBe('false');
    await user.keyboard('{Escape}');
    expect(cardBox.getAttribute('aria-checked'), 'the card’s box unmoved').toBe('true');
    fireEvent.click(within(cardOf('t9')).getByRole('button', { name: 'Done' }));
    await settle();
    expect(host.lines.filter((line) => line.act !== 'seen').map((line) => [line.act, 'wake' in line ? line.wake : undefined])).toEqual([
      ['defer', false],
      ['defer', true],
      ['done', true],
    ]);
  });

  it('on a card with no box a deferral carries what any act’s line carries there: null, or false for a MAWS-run asker MAWS does not wake', async () => {
    const user = userEvent.setup();
    const maws = pinTask({ id: 't12', updated: false, askers: [{ ...pinTask().askers[0]!, alias: 'tide-parser' }], target: { state: 'gone', runner: 'maws' } });
    const host = recordingHost({ takesDefer: true });
    wide();
    render(<Surface host={host} board={at8([maws])} chosen="t12" />);
    await user.click(deferButton('t12'));
    expect(within(menu()).queryByRole('menuitemcheckbox')).toBeNull();
    await user.click(within(menu()).getByRole('menuitem', { name: 'No date' }));
    await settle();
    expect(defers(host)[0]).toMatchObject({ act: 'defer', wake: false });
  });

  it('Move to Open hands the door one undefer line and nothing else, and keeps the note and the attached file (L23)', async () => {
    const host = recordingHost({ takesDefer: true });
    wide();
    render(<Surface host={host} board={at8(DEFERRED)} chosen="t9" memory={drafted('t9', 'a note kept')} />);
    fireEvent.click(within(cardOf('t9')).getByRole('button', { name: 'Move to Open' }));
    await settle();
    expect(defers(host)).toEqual([{ v: 1, key: expect.any(String), act: 'undefer', task: 't9' }]);
    expect((screen.getByLabelText('Your note on t9') as HTMLTextAreaElement).value).toBe('a note kept');
    expect(attachedTo('t9')).not.toBeNull();
    expect(screen.getByRole('tab', { name: /Later/ }).getAttribute('aria-selected'), 'the list stays on the tab it was on').toBe('true');
  });

  it('a deferral takes the note and no file: the menu says so while one is attached, and the file stays once it is applied (L23)', async () => {
    const user = userEvent.setup();
    const host = recordingHost({ takesDefer: true });
    wide();
    render(<Surface host={host} board={at8(OPEN)} chosen="t7" memory={drafted('t7', 'after the release')} />);
    await user.click(deferButton('t7'));
    expect(menu().querySelector('[data-task-files-stay]')!.textContent).toBe('Attached files stay on the card.');
    await user.click(within(menu()).getByRole('menuitem', { name: 'No date' }));
    await settle();
    expect(defers(host)).toEqual([{ v: 1, key: expect.any(String), act: 'defer', task: 't7', revision: 2, text: 'after the release', until: null, wake: null }]);
    expect((screen.getByLabelText('Your note on t7') as HTMLTextAreaElement).value).toBe('');
    expect(attachedTo('t7'), 'the file stays staged on the card').not.toBeNull();
  });

  it('a task deferred under a card picked from the Open tab leaves the list on Open, its row gone and its card on screen (K52)', async () => {
    const user = userEvent.setup();
    const host = recordingHost({ takesDefer: true });
    wide();
    const { rerender } = render(<Surface host={host} board={at8(OPEN)} />);
    await user.click(row('t7'));
    await user.click(deferButton('t7'));
    await user.click(within(menu()).getByRole('menuitem', { name: 'No date' }));
    await settle();
    // the surface reads the task again (`onActed`), and its board shows it deferred
    rerender(<Surface host={host} board={at8(OPEN.map((task) => (task.id === 't7' ? { ...task, deferred: deferral(null, '') } : task)))} />);
    expect(screen.getByRole('tab', { name: /Open/ }).getAttribute('aria-selected')).toBe('true');
    expect(rows()).not.toContain('t7');
    expect(cardOf('t7').querySelector('[data-task-deferred]')!.textContent).toContain('Deferred, no date');
  });

  it('what the door refused is said on the card: stale with the note kept, until-past; closed at the list’s head (K50)', async () => {
    const user = userEvent.setup();
    const host = recordingHost({ takesDefer: true });
    const refused = (verdict: Partial<BoardDeferVerdict>) => (line: BoardActLine): BoardActResult => ({ ok: true, verdicts: [], deferred: [{ v: 1, key: line.key, act: 'defer', ...verdict } as BoardDeferVerdict] });
    wide();
    render(<Surface host={host} board={at8(OPEN)} chosen="t7" />);
    type('t7', 'after the release');
    host.answer(refused({ verdict: 'stale', task: 't7', revision: 3, state: 'open' }));
    await user.click(deferButton('t7'));
    await user.click(within(menu()).getByRole('menuitem', { name: 'No date' }));
    await settle();
    expect(cardOf('t7').querySelector('[data-task-stale]')!.textContent).toBe('The task or its deferral changed before your Defer arrived, so nothing was applied. Look at it again, then choose Defer.');
    expect((screen.getByLabelText('Your note on t7') as HTMLTextAreaElement).value).toBe('after the release');
    host.answer(refused({ verdict: 'refused', reason: 'until-past' }));
    await user.click(deferButton('t7'));
    await user.click(within(menu()).getByRole('menuitem', { name: /Tomorrow/ }));
    await settle();
    expect(cardOf('t7').querySelector('[data-task-stale]')!.textContent).toBe('That day has already come. Pick a later one.');
    host.answer(refused({ verdict: 'closed', task: 't7', revision: 2, state: 'done' }));
    await user.click(deferButton('t7'));
    await user.click(within(menu()).getByRole('menuitem', { name: 'No date' }));
    await settle();
    expect(document.querySelector('[data-task-second="t7"]')!.textContent).toBe('t7 was already completed');
  });

  it('a deferral the door did not answer is offered again, and its second line is byte for byte the first (P11)', async () => {
    const user = userEvent.setup();
    const host = recordingHost({ takesDefer: true });
    wide();
    render(<Surface host={host} board={at8(OPEN)} chosen="t7" />);
    host.answer(() => ({ ok: false, why: 'failed', message: 'no answer' }));
    await user.click(deferButton('t7'));
    await user.click(within(menu()).getByRole('menuitem', { name: 'No date' }));
    await settle();
    expect(within(cardOf('t7')).queryByRole('button', { name: 'Defer' }), 'Send again is the card’s only action').toBeNull();
    fireEvent.click(within(cardOf('t7')).getByRole('button', { name: 'Send again' }));
    await settle();
    const [first, second] = defers(host);
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
  });

  // a card as the service of H8 reads it over a sminos of version 12
  const chosenAt12 = (id: string, says?: true) => ({ task: DEFERRED.find((task) => task.id === id)!, seq: 3, set: 12, ...(says && { namesDeferral: says }) });

  it('this Mac’s Defer and Move to Open name the deferral their card shows only where its read says the door takes one (H8’s T7)', async () => {
    for (const says of [true, undefined] as const) {
      const host = recordingHost({ takesDefer: true });
      wide();
      const { unmount } = render(<Surface host={host} board={at8(DEFERRED)} chosen="t9" card={() => chosenAt12('t9', says)} />);
      fireEvent.click(within(cardOf('t9')).getByRole('button', { name: 'Move to Open' }));
      await settle();
      expect(defers(host)).toEqual([{ v: 1, key: expect.any(String), act: 'undefer', task: 't9', ...(says && { deferral: 't9.1' }) }]);
      unmount();
    }
  });

  it('a Move to Open the door answered `stale` is said on the card, with no word of the task’s text (H8’s T7)', async () => {
    const host = recordingHost({ takesDefer: true });
    host.answer((line) => ({ ok: true, verdicts: [], undeferStale: [{ v: 1, key: line.key, act: 'undefer', verdict: 'stale', task: 't9', revision: 2, state: 'open' }] }));
    wide();
    render(<Surface host={host} board={at8(DEFERRED)} chosen="t9" card={() => chosenAt12('t9', true)} />);
    fireEvent.click(within(cardOf('t9')).getByRole('button', { name: 'Move to Open' }));
    await settle();
    expect(cardOf('t9').querySelector('[data-task-stale]')!.textContent).toBe('The task’s deferral changed before your Move to Open arrived, so nothing was applied. Look at it again, then choose Move to Open.');
  });

  it('a Done pressed on a deferred task’s card closes it as from Open', async () => {
    const host = recordingHost({ takesDefer: true });
    wide();
    render(<Surface host={host} board={at8(DEFERRED)} chosen="t9" />);
    type('t9', 'paid');
    fireEvent.click(within(cardOf('t9')).getByRole('button', { name: 'Done' }));
    await settle();
    expect(host.lines.filter((line) => line.act !== 'seen')).toEqual([{ v: 1, key: expect.any(String), act: 'done', task: 't9', revision: 2, text: 'paid', wake: true }]);
  });

  it('no Defer and no Move to Open where the host does not say the connection takes them; neither pressable on a card that is not current (L16, L20)', () => {
    wide();
    const { rerender } = render(<Surface host={recordingHost({ takesDefer: false })} board={at8(DEFERRED)} chosen="t9" />);
    expect(within(cardOf('t9')).queryByRole('button', { name: 'Defer' })).toBeNull();
    expect(within(cardOf('t9')).queryByRole('button', { name: 'Move to Open' })).toBeNull();
    expect(cardOf('t9').querySelector('[data-task-deferred]'), 'it still says it is deferred').not.toBeNull();
    rerender(<Surface host={recordingHost({ takesDefer: true, current: () => false })} board={at8(DEFERRED)} chosen="t9" />);
    expect(deferButton('t9').disabled).toBe(true);
    expect((within(cardOf('t9')).getByRole('button', { name: 'Move to Open' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('a lost connection hides nothing: the read on screen keeps its three tabs and its deferred task under Later, and offers neither act (L16)', () => {
    wide();
    const { rerender } = render(<Surface host={recordingHost({ takesDefer: true })} board={at8(DEFERRED)} chosen="t9" />);
    rerender(<Surface host={recordingHost({ takesDefer: false, current: () => false })} board={at8(DEFERRED)} trouble="unavailable" chosen="t9" />);
    expect(tabs()).toEqual(['Open3', 'Later2', 'Closed']);
    expect(rows()).toEqual(['t9', 't13']);
    expect(within(cardOf('t9')).queryByRole('button', { name: 'Defer' })).toBeNull();
    expect(within(cardOf('t9')).queryByRole('button', { name: 'Move to Open' })).toBeNull();
  });
});

describe('Dismiss, and who closed a task (B8, M6)', () => {
  const RELAY: BoardCloser = { thread: '7d000000-0000-4000-8000-0000000000b2', session: '5eed0000-0000-4000-8000-0000000000a2', alias: 'relay-fix', project: null };
  const at = (minute: number) => `2026-11-27T16:${String(minute).padStart(2, '0')}:00.000Z`;
  // a read as the service of B8's M5 answers it over a sminos of version 9: its `set`, and its words on deferrals and dismissals
  const at9 = (tasks: BoardTask[], seq = 3): BoardRead => ({ ok: true, board: { v: 1, seq, tasks, set: 9 }, defers: true, dismisses: true });
  const OPEN = TASKS.map((task) => ({ ...task, updated: false }));
  const acts = (id: string) => [...cardOf(id).querySelectorAll('[data-task-acts] button')].map((button) => button.textContent);
  const dismissButton = (id: string) => within(cardOf(id)).getByRole('button', { name: 'Dismiss' }) as HTMLButtonElement;
  const dismissals = (host: { lines: BoardActLine[] }) => host.lines.filter((line) => line.act === 'dismiss');
  const type = (id: string, text: string) => fireEvent.change(screen.getByLabelText(`Your note on ${id}`), { target: { value: text } });
  const told = (changes: Partial<BoardOutcome> = {}): BoardOutcome => ({ key: 't8.1', seq: 4, kind: 'done', at: at(15), revision: 1, text: 'Ran the migration, see `notes/run.md`.', wake: false, shown: null, send: { state: 'sent', how: 'notice', at: at(16), session: '5eed0000-0000-4000-8000-0000000000a1', agent: null, liveOnly: true, project: null, answer: 'sent' }, endedLine: null, form: 5, by: RELAY, ...changes });
  const closedBy = (id: string, closed: NonNullable<BoardTask['closed']>, more: Partial<BoardTask> = {}) => pinTask({ id, state: 'done', updated: false, comments: [], outcomes: [], closed, ...more });
  const BY_RELAY = closedBy('t8', { how: 'done', seq: 4, at: at(15), text: 'Ran the migration, see `notes/run.md`.', by: RELAY }, { outcomes: [told()] });
  const BY_NAMELESS = closedBy('t6', { how: 'done', seq: 5, at: at(17), text: 'checked', by: { ...RELAY, alias: null } }, { closings: [{ how: 'done', seq: 5, at: at(17), text: 'checked', by: { ...RELAY, alias: null } }] });
  const DISMISSED = closedBy('t5', { how: 'done', seq: 6, at: at(20), text: 'already merged', dismissed: true }, { closings: [{ how: 'done', seq: 6, at: at(20), text: 'already merged', dismissed: true }] });
  const BY_YOU = closedBy('t2', { how: 'done', seq: 3, at: at(10), text: 'Paid.' }, { outcomes: [told({ key: 't2.1', seq: 3, text: 'Paid.', form: undefined, by: null })] });

  it('an open card’s row of acts is Decline, Defer, Comment, Dismiss, Done where the host takes a dismissal, and Dismiss is pressable with the field empty (K53)', () => {
    wide();
    render(<Surface host={recordingHost({ takesDefer: true, takesDismiss: true })} board={at9(OPEN)} chosen="t7" />);
    expect(acts('t7')).toEqual(['Decline', 'Defer', 'Comment', 'Dismiss', 'Done']);
    expect(dismissButton('t7').disabled).toBe(false);
    expect(dismissButton('t7').title).toBe('Close it as done. Nobody is told.');
  });

  it('pressed with a note, hands the door exactly one dismiss line: the task, its revision, the note, a fresh key, no wake and no file; applied, the note goes and the list stays on its tab (L39)', async () => {
    const host = recordingHost({ takesDismiss: true });
    wide();
    render(<Surface host={host} board={at9(OPEN)} />);
    fireEvent.click(row('t7'));
    type('t7', 'already merged');
    fireEvent.click(dismissButton('t7'));
    await settle();
    expect(dismissals(host)).toEqual([{ v: 1, key: expect.stringMatching(/^[0-9a-f-]{36}$/), act: 'dismiss', task: 't7', revision: 2, text: 'already merged' }]);
    expect(Object.keys(dismissals(host)[0]!)).toEqual(['v', 'key', 'act', 'task', 'revision', 'text']);
    expect((screen.getByLabelText('Your note on t7') as HTMLTextAreaElement).value).toBe('');
    expect(screen.getByRole('tab', { name: /^Open/ }).getAttribute('aria-selected')).toBe('true');
  });

  it('a deferred task’s card offers Dismiss too, directly before Done', () => {
    wide();
    const deferred = OPEN.map((task) => (task.id === 't9' ? { ...task, deferred: { seq: 9, at: at(20), until: null, text: '', outcome: 't9.1' } } : task));
    render(<Surface host={recordingHost({ takesDefer: true, takesDismiss: true })} board={at9(deferred)} chosen="t9" />);
    expect(acts('t9').slice(-2)).toEqual(['Dismiss', 'Done']);
  });

  it('the wake box is not Dismiss’s: on a stopped asker’s blocking card, ticked, the dismiss line carries no wake and a Done still carries true (L39)', async () => {
    const host = recordingHost({ takesDismiss: true });
    wide();
    render(<Surface host={host} board={at9(OPEN)} chosen="t9" />);
    expect((within(cardOf('t9')).getByRole('checkbox') as HTMLElement).getAttribute('data-state')).toBe('checked');
    fireEvent.click(dismissButton('t9'));
    await settle();
    expect(dismissals(host)[0]).not.toHaveProperty('wake');
    // the board not read again, the card is still open: a Done pressed on it carries the box, unmoved
    fireEvent.click(within(cardOf('t9')).getByRole('button', { name: 'Done' }));
    await settle();
    expect(host.lines.filter((line) => line.act === 'done').at(-1)).toMatchObject({ task: 't9', wake: true });
  });

  it('no file is dropped in silence: with a file attached Dismiss is disabled and its title says why; removed, it is pressable (L39, K53)', () => {
    wide();
    const SHOT = { id: '4dace030c5812a646f2bca6b76c57bbf65830c68e79629b9df1024d14c7e6ad7', kind: 'image/png' as const, bytes: 28 };
    const withFile = staged(checked(attach(EMPTY_BOARD_MEMORY, 't7', 'r1', 'shot.png'), 't7', 'r1', { ok: true, kind: 'image/png' }), 't7', 'r1', { ok: true, file: SHOT });
    const { unmount } = render(<Surface host={recordingHost({ takesDismiss: true })} board={at9(OPEN)} chosen="t7" memory={withFile} />);
    expect(dismissButton('t7').disabled).toBe(true);
    expect(dismissButton('t7').title).toBe('A dismissal carries no file. Remove it, or choose Done.');
    unmount();
    render(<Surface host={recordingHost({ takesDismiss: true })} board={at9(OPEN)} chosen="t7" memory={{ ...withFile, tasks: { t7: { ...withFile.tasks.t7!, files: [] } } }} />);
    expect(dismissButton('t7').disabled).toBe(false);
  });

  it('what the door refused is said on the card: stale with the note kept (K57); closed at the list’s head; one not answered is offered again byte for byte (P11)', async () => {
    const host = recordingHost({ takesDismiss: true });
    const refused = (verdict: Partial<BoardDismissVerdict>) => (line: BoardActLine): BoardActResult => ({ ok: true, verdicts: [], dismissed: [{ v: 1, key: line.key, act: 'dismiss', ...verdict } as BoardDismissVerdict] });
    wide();
    render(<Surface host={host} board={at9(OPEN)} chosen="t7" />);
    type('t7', 'already merged');
    host.answer(refused({ verdict: 'stale', task: 't7', revision: 3, state: 'open' }));
    fireEvent.click(dismissButton('t7'));
    await settle();
    expect(cardOf('t7').querySelector('[data-task-stale]')!.textContent).toBe('The task changed before your Dismiss arrived, so nothing was applied. Your note is kept. Read it again, then choose Dismiss.');
    expect((screen.getByLabelText('Your note on t7') as HTMLTextAreaElement).value).toBe('already merged');
    host.answer(refused({ verdict: 'closed', task: 't7', revision: 2, state: 'declined' }));
    fireEvent.click(dismissButton('t7'));
    await settle();
    expect(document.querySelector('[data-task-second="t7"]')!.textContent).toBe('t7 was already declined');
    host.answer(() => ({ ok: false, why: 'failed', message: 'no answer' }));
    fireEvent.click(dismissButton('t7'));
    await settle();
    expect(within(cardOf('t7')).queryByRole('button', { name: 'Dismiss' }), 'Send again is the card’s only action').toBeNull();
    fireEvent.click(within(cardOf('t7')).getByRole('button', { name: 'Send again' }));
    await settle();
    const [, , first, second] = dismissals(host);
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
  });

  it('no Dismiss where the host does not say the connection takes one; not pressable on a card that is not current (L36, L39)', () => {
    wide();
    const { rerender } = render(<Surface host={recordingHost({ takesDefer: true })} board={at9(OPEN)} chosen="t7" />);
    expect(acts('t7')).toEqual(['Decline', 'Defer', 'Comment', 'Done']);
    rerender(<Surface host={recordingHost({ takesDismiss: true, current: () => false })} board={at9(OPEN)} chosen="t7" />);
    expect(dismissButton('t7').disabled).toBe(true);
  });

  it('is asked of the host again at the press: one that no longer takes a dismissal sends nothing', async () => {
    let takes = true;
    const host = recordingHost();
    Object.defineProperty(host, 'takesDismiss', { get: () => takes });
    wide();
    render(<Surface host={host} board={at9(OPEN)} chosen="t7" />);
    takes = false;
    fireEvent.click(dismissButton('t7'));
    await settle();
    expect(dismissals(host)).toEqual([]);
  });

  it('a Closed row says who closed it: "Done by" the session’s name, "Dismissed", and "Done by you" as before (K54)', async () => {
    render(<Surface host={recordingHost()} board={at9(OPEN)} closed={at9([BY_RELAY, BY_NAMELESS, DISMISSED, BY_YOU], 8)} />);
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Closed' }));
    const who = (id: string) => document.querySelector(`[data-task-row="${id}"] [data-task-who]`)!;
    expect(who('t8').textContent).toMatch(/^Done by relay-fix · /);
    expect(who('t6').textContent).toMatch(/^Done by session 5eed0000 · /);
    expect(who('t5').textContent).toMatch(/^Dismissed · /);
    expect(who('t2').textContent).toMatch(/^Done by you · /);
    expect(['t8', 't6', 't5', 't2'].map((id) => who(id).getAttribute('data-task-closer'))).toEqual(['session', 'session', 'dismissed', 'person']);
  });

  it('a closed card’s closing says the same in its head, a session’s note as Markdown with the line on what was sent, a dismissal’s plain with "Nobody was told." (K55)', () => {
    wide();
    const { unmount } = render(<Surface host={recordingHost()} board={at9([])} closed={at9([BY_RELAY])} chosen="t8" />);
    const closing = () => cardOf(document.querySelector('[data-task-card]')!.getAttribute('data-task-card')!).querySelector('[data-task-closing="done"]')!;
    expect(closing().getAttribute('data-task-closer')).toBe('session');
    expect(closing().textContent).toMatch(/^Done by relay-fix/);
    expect(closing().querySelector('code')!.textContent, 'the note drawn as Markdown').toBe('notes/run.md');
    expect(closing().querySelector('[data-task-sent]')!.textContent).toBe('Sent to session 5eed0000');
    expect(closing().querySelector('[data-task-nobody-told]')).toBeNull();
    unmount();
    const second = render(<Surface host={recordingHost()} board={at9([])} closed={at9([DISMISSED])} chosen="t5" />);
    expect(closing().getAttribute('data-task-closer')).toBe('dismissed');
    expect(closing().textContent).toMatch(/^Dismissed/);
    expect(closing().querySelector('p')!.textContent).toBe('already merged');
    expect(closing().querySelector('[data-task-nobody-told]')!.textContent).toBe('Nobody was told.');
    expect(closing().querySelector('[data-task-sent]')).toBeNull();
    second.unmount();
    const third = render(<Surface host={recordingHost()} board={at9([])} closed={at9([BY_NAMELESS])} chosen="t6" />);
    expect(closing().textContent).toMatch(/^Done by session 5eed0000/);
    expect(closing().querySelector('[data-task-sent]'), 'a session’s own done told nobody').toBeNull();
    third.unmount();
    render(<Surface host={recordingHost()} board={at9([])} closed={at9([BY_YOU])} chosen="t2" />);
    expect(closing().getAttribute('data-task-closer')).toBe('person');
    expect(closing().textContent).toMatch(/^Done by you/);
  });

  it('under a done card that offers no Reopen, K58’s sentence where the card’s set is 9 or more, and today’s where it is 8', () => {
    wide();
    const { unmount } = render(<Surface host={recordingHost()} board={at9([])} closed={at9([BY_YOU])} chosen="t2" />);
    expect(cardOf('t2').textContent).toContain('Any session can reopen it. It is kept for 30 days.');
    unmount();
    render(<Surface host={recordingHost()} board={at9([])} closed={{ ok: true, board: { v: 1, seq: 3, tasks: [BY_YOU], set: 8 }, defers: true }} chosen="t2" />);
    expect(cardOf('t2').textContent).toContain('The asker can reopen it. It is kept for 30 days.');
    expect(cardOf('t2').textContent).not.toContain('Any session');
  });

  it('after a reopen the history keeps each closing: "‹name› marked it done" and "You dismissed it", each with its note (K56), and a session’s told reopen its line on what was sent (K59)', () => {
    wide();
    const GAMMA = '5eed0000-0000-4000-8000-0000000000a3';
    const reopen = told({ key: 't8.2', seq: 7, kind: 'comment', text: '', form: 6, at: at(30), revision: 2, by: { ...RELAY, session: GAMMA, alias: 'gamma' }, send: null });
    const reopened = { ...BY_RELAY, state: 'open' as const, closed: null, revision: 2, outcomes: [told(), reopen], comments: [{ n: 1, seq: 7, by: { session: GAMMA, alias: 'gamma', agent: null }, at: at(30), text: 'the migration did not run', outcome: 't8.2' }, { n: 2, seq: 9, by: { session: GAMMA, alias: 'gamma', agent: null }, at: at(35), text: 'still checking', outcome: null }] };
    const dismissedAgain = { ...DISMISSED, state: 'open' as const, closed: null, revision: 2, reopens: [{ seq: 8, at: at(31), text: 'not yet', was: DISMISSED.closed! }] };
    render(<Surface host={recordingHost()} board={at9([reopened, dismissedAgain])} chosen="t8" />);
    const events = () => [...document.querySelectorAll('[data-task-card] [data-task-event]')];
    expect(events().map((event) => [event.getAttribute('data-task-event'), event.getAttribute('data-task-closer')])).toEqual([
      ['closed', 'session'],
      ['agent', null],
      ['agent', null],
    ]);
    expect(events()[0]!.textContent).toMatch(/^relay-fix\s?marked it done/);
    expect(events()[0]!.querySelector('code')!.textContent).toBe('notes/run.md');
    expect(events()[0]!.querySelector('[data-task-sent]')!.textContent).toBe('Sent to session 5eed0000');
    expect(events()[1]!.querySelector('[data-task-sent]')!.textContent, 'the reopen that was told').toBe('session 5eed0000 reads it at its next start');
    expect(events()[2]!.querySelector('[data-task-sent]'), 'an agent’s comment that told nobody').toBeNull();
    fireEvent.click(row('t5'));
    expect(events().map((event) => [event.getAttribute('data-task-event'), event.getAttribute('data-task-closer')])).toEqual([
      ['closed', 'dismissed'],
      ['person', null],
    ]);
    expect(events()[0]!.textContent).toMatch(/^You\s?dismissed it/);
    expect(events()[0]!.textContent).toContain('already merged');
  });

  it('through a daemon that dropped a closing’s maker, the card and the row read "Done by you", and no card offers Dismiss (L38)', () => {
    wide();
    const dropped = { ...BY_RELAY, closed: { how: 'done' as const, seq: 4, at: at(15), text: 'Ran the migration.' }, outcomes: [told({ by: undefined })] };
    render(<Surface host={recordingHost({ takesDefer: true })} board={{ ok: true, board: { v: 1, seq: 3, tasks: OPEN, set: 9 }, defers: true }} closed={{ ok: true, board: { v: 1, seq: 3, tasks: [dropped], set: 9 }, defers: true }} chosen="t8" />);
    expect(cardOf('t8').querySelector('[data-task-closing="done"]')!.textContent).toMatch(/^Done by you/);
  });
});
