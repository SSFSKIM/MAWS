// The board drawn (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md M4; "The look", K1 to K17; P12, P13,
// P17, P21), over a host that records every line it is handed and a memory kept as a surface keeps it, outside the
// components. The page proves the same in a browser against a real daemon (apps/sheet-page/e2e/board-drawn.spec.ts).
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BoardActLine, BoardActResult, BoardRead, BoardTask, BoardVerdict } from '@shared/task-board/model';
import type { TaskBoardHost } from './host';
import { EMPTY_BOARD_MEMORY, type BoardMemory } from './memory';
import { TaskBoard, type TaskBoardProps } from './TaskBoard';
import { PIN_LIST, pinTask } from './test-support/pin';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const applied = (line: BoardActLine): BoardVerdict => {
  if (line.act === 'reopen') throw new Error('a reopen’s verdict is answered in `reopened`, not among the verdicts (B6)');
  return line.act === 'seen'
    ? { v: 1, key: line.key, act: 'seen', verdict: 'applied', task: line.task, revision: 2, state: 'open' }
    : { v: 1, key: line.key, act: line.act, verdict: 'applied', task: line.task, revision: 2, state: line.act === 'comment' ? 'open' : line.act === 'done' ? 'done' : 'declined', outcome: `${line.task}.1`, told: 'now' };
};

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
      return Promise.resolve((answers.shift() ?? ((sent) => ({ ok: true, verdicts: [applied(sent)] })))(line));
    },
    current: () => true,
    wakesMawsSessions: false,
    openLink: () => {},
    ...changes,
  };
  return host;
}

const snapshot = (tasks: BoardTask[], seq = 3): BoardRead => ({ ok: true, board: { v: 1, seq, tasks } });

// A surface: the memory and the chosen task kept outside the board, the card drawn from the snapshot
function Surface(props: Partial<TaskBoardProps> & { host: TaskBoardHost; board: BoardRead | null; chosen?: string | null; memory?: BoardMemory }) {
  const [memory, setMemory] = useState(props.memory ?? EMPTY_BOARD_MEMORY);
  const [chosen, setChosen] = useState<string | null>(props.chosen ?? null);
  const card = (id: string) => {
    const read = props.board;
    const task = read?.ok ? read.board.tasks.find((entry) => entry.id === id) : undefined;
    return task === undefined || !read?.ok ? null : { task, seq: read.board.seq };
  };
  return <TaskBoard closed={null} card={card} onChoose={setChosen} onMemory={(update) => setMemory(update)} {...props} chosen={chosen} memory={memory} />;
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
    const board = (shown: boolean) => (shown ? <TaskBoard board={snapshot(TASKS, 7)} closed={null} card={card} chosen="t9" onChoose={() => {}} host={host} memory={memory} onMemory={(update) => void (memory = update(memory))} /> : null);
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
      <TaskBoard board={snapshot(TASKS, 7)} closed={null} card={card} chosen={chosen} onChoose={() => {}} host={host} memory={kept.memory} onMemory={(update) => void (kept.memory = update(kept.memory))} pairing={() => kept.pairing} />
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

  it('a tag chosen on a card filters the list, and its chip removes the filter', () => {
    wide();
    render(<Surface host={recordingHost()} board={snapshot(TASKS)} chosen="t4" />);
    fireEvent.click(within(cardOf('t4')).getByRole('button', { name: 'keys' }));
    expect([...document.querySelectorAll('[data-task-row]')].map((entry) => entry.getAttribute('data-task-row'))).toEqual(['t4']);
    fireEvent.click(screen.getByRole('button', { name: 'Show every task, not only keys' }));
    expect(document.querySelectorAll('[data-task-row]')).toHaveLength(TASKS.length);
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

it('the Closed tab: a tag no closed task carries says so; a read not had says why, beside the rows as they were', () => {
  wide();
  const closed = (id: string, tags: string[] = []) => pinTask({ id, tags, state: 'done', updated: false, closed: { how: 'done', seq: 5, at: '2026-11-27T16:40:00.000Z', text: '' } });
  const view = (more: Partial<TaskBoardProps>) => <Surface host={recordingHost()} board={snapshot(TASKS)} closed={snapshot([closed('t2')], 8)} chosen="t4" {...more} />;
  const { rerender } = render(view({}));
  fireEvent.click(within(cardOf('t4')).getByRole('button', { name: 'keys' })); // the tag chosen, then the Closed tab
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Closed' }));
  expect(screen.getByText('No closed task is tagged keys.')).toBeTruthy();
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
  render(<Surface host={recordingHost()} board={{ ok: true, board: PIN_LIST }} />);
  expect([...document.querySelectorAll('[data-task-row]')].map((entry) => entry.getAttribute('data-task-row'))).toEqual(['t1', 't2', 't3']);
});
