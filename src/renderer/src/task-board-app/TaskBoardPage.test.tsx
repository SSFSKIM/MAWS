// The board's page (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §18; Q1, Q5, Q6, Q7): B2's TaskBoard over
// the window's store and the window's host, with a client the test answers. The page at the task the layout's page
// carries, a choice that opens the page at another and keeps it mounted, an address that writes nothing, the wake's box
// as the board's state says, and no new act on a card read before the link to this machine's daemon last came back.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Profiler } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BoardState } from '@shared/ipc/schema/task-board';
import type { BoardRead, BoardTask } from '@shared/task-board/model';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { openTaskBoard } from '../main/task-board';
import { useLayout } from '../stores/layout';
import { BOARD_SHOWN_MS, connectTaskBoard, resetTaskBoardStore } from '../stores/task-board';
import { BOARD_WORDS, type TaskBoardHost } from '../task-board';
import { PIN_LIST, pinTask } from '../task-board/test-support/pin';
import { daemonLink } from '../test-support/daemon-link';
import { resetShellStores } from '../test-support/shell-stores';
import { TASKS } from './copy';
import { appTaskBoardHost } from './host';
import { TaskBoardPage } from './TaskBoardPage';

const hosted = vi.hoisted(() => ({ host: null as TaskBoardHost | null }));
vi.mock('./host', async (importOriginal) => ({ ...(await importOriginal<typeof import('./host')>()), windowTaskBoardHost: () => hosted.host! }));

const ON = (wakesMaws = false): BoardState => ({ on: true, seq: 3, counts: { open: 2, blocking: 1 }, why: null, wakesMaws });
const read = (tasks: BoardTask[] = PIN_LIST.tasks, seq = 3): BoardRead => ({ ok: true, board: { v: 1, seq, tasks } });
const ASKER = 'session 5eed0000'; // t1's asker, which has no alias
const card = (id: string) => document.querySelector(`[data-task-card="${id}"]`) as HTMLElement | null;
const press = (name: string) => screen.getByRole('button', { name });
const sentLines = (fake: FakeClient) => (fake.invoked('taskBoard.act') as { lines: string[] }[]).map((call) => call.lines);
const lineOf = (fake: FakeClient, n: number) => JSON.parse(sentLines(fake)[n]![0]!) as Record<string, unknown>;

// The page as the shell mounts it: while the layout's page is the board, at the task it carries
function Page() {
  const destination = useLayout((s) => s.destination);
  return destination?.kind === 'taskBoard' ? <TaskBoardPage task={destination.task} /> : null;
}

let fake: FakeClient;
let off: () => void;

beforeEach(() => {
  resetShellStores();
  resetTaskBoardStore();
  fake = fakeClient();
  off = connectTaskBoard(fake.client, { visible: () => true, watchVisibility: () => () => {} });
  hosted.host = appTaskBoardHost(fake.client);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 1280, height: 800, top: 0, left: 0, right: 1280, bottom: 800, x: 0, y: 0, toJSON: () => ({}) });
});
afterEach(() => {
  cleanup();
  off();
  vi.restoreAllMocks();
});

const answer = (name: Parameters<FakeClient['reply']>[0], value: unknown) => act(() => fake.reply(name, value));

// The link ready and the board's state read, then the page opened at `task` and its snapshot read
async function opened(task: string | null, state: BoardState = ON(), board: BoardRead = read()): Promise<void> {
  await answer('machines.list', daemonLink(true));
  await answer('taskBoard.state', state);
  act(() => openTaskBoard(task));
  render(<Page />);
  if (state.on) await answer('taskBoard.board', board);
}

describe('the board’s page', () => {
  it('says the board is off while its switch is, and reads nothing of it', async () => {
    await opened(null, { on: false });
    expect(screen.getByText(TASKS.off)).toBeTruthy();
    expect(document.querySelector('[data-task-board]')).toBeNull();
    expect(fake.invoked('taskBoard.board')).toEqual([]);
  });

  it('draws the snapshot; a row chosen opens the page at its task, the page kept mounted, and writes nothing', async () => {
    await opened(null);
    expect([...document.querySelectorAll('[data-task-row]')].map((row) => row.getAttribute('data-task-row'))).toEqual(['t1', 't2', 't3']);
    const board = document.querySelector('[data-task-board]');
    act(() => fireEvent.click(document.querySelector('[data-task-row="t2"] a, [data-task-row="t2"] button')!));
    expect(useLayout.getState().destination).toEqual({ kind: 'taskBoard', task: 't2' });
    expect(document.querySelector('[data-task-board]'), 'the same page').toBe(board);
    expect(card('t2')).not.toBeNull();
    expect(fake.invoked('taskBoard.act'), 't2 reads no Updated: nothing to mark seen').toEqual([]);
  });

  it('opened at an Updated task writes nothing; a press inside its card sends one seen (Q6)', async () => {
    await opened('t1');
    expect(card('t1')).not.toBeNull();
    expect(fake.invoked('taskBoard.act')).toEqual([]);
    act(() => void fireEvent.pointerDown(card('t1')!));
    expect(sentLines(fake)).toHaveLength(1);
    expect(lineOf(fake, 0)).toMatchObject({ act: 'seen', task: 't1', seq: 3 });
  });

  it('Done on a running asker’s card hands the door one line, its note and no wake', async () => {
    await opened('t1');
    act(() => void fireEvent.change(screen.getByLabelText(BOARD_WORDS.fieldName('t1')), { target: { value: 'logged in with account B' } }));
    act(() => fireEvent.click(press('Done')));
    expect(sentLines(fake)).toHaveLength(1);
    expect(lineOf(fake, 0)).toEqual({ v: 1, key: expect.stringMatching(/^[0-9a-f-]{36}$/), act: 'done', task: 't1', revision: 2, text: 'logged in with account B', wake: null });
  });

  for (const wakesMaws of [false, true]) {
    it(`for a MAWS-run asker that is gone, ${wakesMaws ? 'with the state saying MAWS wakes, the box ticked and a Done carrying true' : 'the sentence, no box, and a Done carrying false'} (Q7)`, async () => {
      const gone = pinTask({ target: { state: 'gone', runner: 'maws' } }, 't1');
      await opened('t1', ON(wakesMaws), read([gone, pinTask({}, 't2')]));
      const box = screen.queryByRole('checkbox', { name: BOARD_WORDS.wake(ASKER) });
      if (wakesMaws) expect(box?.getAttribute('aria-checked')).toBe('true');
      else expect(box).toBeNull();
      act(() => fireEvent.click(press('Done')));
      expect(lineOf(fake, 0)).toMatchObject({ act: 'done', task: 't1', wake: wakesMaws });
    });
  }

  // perf-under-load M7, review round 2 (board 951): the page subscribes to each value apart, so the wake bit moving alone
  // (the board's snapshot unchanged) must still redraw the box
  it('shows the wake box when only the state’s wake bit turns on, and hides it when it turns off', async () => {
    const gone = pinTask({ target: { state: 'gone', runner: 'maws' } }, 't1');
    await opened('t1', ON(false), read([gone, pinTask({}, 't2')]));
    const box = () => screen.queryByRole('checkbox', { name: BOARD_WORDS.wake(ASKER) });
    expect(box()).toBeNull();
    act(() => fake.event('taskBoard.changed', ON(true)));
    expect(box()?.getAttribute('aria-checked'), 'the box, once MAWS wakes').toBe('true');
    act(() => fake.event('taskBoard.changed', ON(false)));
    expect(box(), 'no box once it does not').toBeNull();
  });

  it('offers no new act on a card read before the link came back, until its first read since has landed; a line pressed before is offered as it was (Q5)', async () => {
    await opened('t1');
    act(() => fireEvent.click(press('Done')));
    await act(() => fake.fail('taskBoard.act', 'taskBoard.act did not answer within its budget', 'timeout'));
    const first = sentLines(fake)[0];

    // main's link to this machine's daemon lost and found again, the engine host's state never moving
    act(() => fake.event('machines.changed', daemonLink(false)));
    act(() => fake.event('machines.changed', daemonLink(true)));
    expect(fake.pending('taskBoard.board'), 'the first read since, held').toBe(1);
    act(() => fireEvent.click(press(BOARD_WORDS.sendAgain)));
    expect(sentLines(fake)).toEqual([first, first]); // the same bytes, though the card is not current
    await act(() => fake.reply('taskBoard.act', { ok: true, verdicts: [{ v: 1, key: lineOf(fake, 0).key, act: 'done', verdict: 'stale', task: 't1', revision: 3, state: 'open' }] }));

    // the line answered, a new press would be a new line: none goes while the card is not current
    expect(document.querySelector('[data-task-not-current]')).not.toBeNull();
    expect((press('Done') as HTMLButtonElement).disabled).toBe(true);
    act(() => fireEvent.click(press('Done')));
    expect(sentLines(fake)).toHaveLength(2);

    await answer('taskBoard.state', ON());
    await answer('taskBoard.board', read());
    expect(document.querySelector('[data-task-not-current]')).toBeNull();
    expect((press('Done') as HTMLButtonElement).disabled).toBe(false);
  });

  // perf-under-load M7, review round 1 (finding 5): an unchanged read draws nothing, the chosen card's included
  it.each([null, 't2'])('commits nothing when the board is read again unchanged (at %s)', async (task) => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    await answer('machines.list', daemonLink(true));
    await answer('taskBoard.state', ON());
    act(() => openTaskBoard(task));
    let commits = 0;
    render(<Profiler id="board" onRender={() => void (commits += 1)}><Page /></Profiler>);
    await answer('taskBoard.board', read());
    const before = commits;
    act(() => vi.advanceTimersByTime(BOARD_SHOWN_MS));
    await answer('taskBoard.board', read()); // the same board again
    expect(commits, 'an unchanged read').toBe(before);
    vi.useRealTimers();
  });
});
