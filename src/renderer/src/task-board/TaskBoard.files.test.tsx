// The person's attaching on the board (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md
// §37; Y35), over a host whose stagings the test answers and that records every line it is handed, and a memory kept
// outside the components: what a press does while its files are still out, and what claims it. Picking, pasting, the
// refusals and the plain acts with files are proven in a browser against a real daemon
// (apps/sheet-page/e2e/board-drawn.spec.ts), and in the app in lane-a.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttachedStageResult } from '@shared/attached-files/host';
import type { BoardActLine, BoardActResult, BoardRead, BoardTask } from '@shared/task-board/model';
import { DEFAULT_BOARD_VIEW } from '@shared/task-board/view';
import type { TaskBoardHost } from './host';
import { detach, press, taskMemory } from './memory';
import { keptMemory, useKeptMemory, type KeptMemory } from './test-support/kept-memory';
import { TaskBoard } from './TaskBoard';
import { pinTask } from './test-support/pin';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);
const SHOT = { id: '4dace030c5812a646f2bca6b76c57bbf65830c68e79629b9df1024d14c7e6ad7', kind: 'image/png' as const, bytes: 28 };
const T1 = pinTask({ updated: false });
const T2 = pinTask({ updated: false }, 't2');

const applied = (line: BoardActLine): BoardActResult =>
  line.act === 'seen' || line.act === 'reopen' || line.act === 'defer' || line.act === 'undefer' || line.act === 'dismiss' ? { ok: true, verdicts: [] } : { ok: true, verdicts: [{ v: 1, key: line.key, act: line.act, verdict: 'applied', task: line.task, revision: 2, state: line.act === 'comment' ? 'open' : line.act === 'done' ? 'done' : 'declined', outcome: `${line.task}.1`, told: 'now' }] };

// A host that stages where told: each staging waits for the test's answer; `takes` is its connection's word. The last
// one made is the test's (`pick` reads its stagings)
let theHost: ReturnType<typeof filesHost> | null = null;
function filesHost() {
  const lines: BoardActLine[] = [];
  const stagings: { file: Blob; answer(result: AttachedStageResult): void }[] = [];
  let keys = 0;
  const state = { takes: true, current: true };
  const host: TaskBoardHost & { lines: BoardActLine[]; stagings: typeof stagings; state: typeof state } = {
    lines,
    stagings,
    state,
    newKey: () => `00000000-0000-4000-8000-${String((keys += 1)).padStart(12, '0')}`,
    // as the surfaces' hosts do (P21): a key never handed out goes only for a task read on the connection
    act: (line) => {
      if (!state.current && !lines.some((sent) => sent.key === line.key)) return Promise.resolve({ ok: false, why: 'failed', message: 'Not read here yet.' });
      lines.push(line);
      return Promise.resolve(applied(line));
    },
    current: () => state.current,
    wakesMawsSessions: false,
    takesReopen: true,
    get takesFiles() {
      return state.takes;
    },
    openLink: () => {},
    // as the surfaces' hosts do: a staging goes only while the connection takes files
    admit: () => () => state.takes,
    stage: (file) => new Promise<AttachedStageResult>((resolve) => stagings.push({ file, answer: resolve })),
  };
  theHost = host;
  return host;
}

// The snapshot as last read: the service's word that it takes files where the host says the connection does, as a
// surface's own read moves both at once
const snapshot = (tasks: BoardTask[], files: boolean): BoardRead => ({ ok: true, board: { v: 1, seq: 3, tasks, set: 7 }, ...(files && { files: true as const }) });

// A surface: the memory (`kept`, where the test holds it) and the chosen task kept outside the board, the card drawn
// from the snapshot, which is read again as the host's word moves
function Surface({ host, kept: given }: { host: TaskBoardHost; kept?: KeptMemory }) {
  const tasks = [T1, T2];
  const [own] = useState(() => keptMemory());
  const kept = given ?? own;
  const memory = useKeptMemory(kept);
  const [chosen, setChosen] = useState<string | null>('t1');
  const board = snapshot(tasks, host.takesFiles);
  const card = (id: string) => {
    const task = tasks.find((entry) => entry.id === id);
    return task === undefined ? null : { task, seq: 3, set: 7, files: true as const };
  };
  return <TaskBoard board={board} closed={null} card={card} chosen={chosen} onChoose={setChosen} view={DEFAULT_BOARD_VIEW} onView={() => {}} host={host} memory={memory} onMemory={kept.apply} />;
}

const settle = () => act(async () => {});
const cardOf = (id: string) => document.querySelector(`[data-task-card="${id}"]`) as HTMLElement;
const field = (id = 't1') => screen.getByLabelText(`Your note on ${id}`);
const button = (name: string, id = 't1') => [...cardOf(id).querySelectorAll('button')].find((entry) => entry.textContent === name) as HTMLButtonElement | undefined;
const tiles = (id = 't1') => [...cardOf(id).querySelectorAll('[data-attaching-file]')].map((tile) => [tile.getAttribute('data-attaching-file'), tile.getAttribute('data-attaching-state'), tile.querySelector('[data-attaching-note]')!.textContent]);
const picker = (id = 't1') => cardOf(id).querySelector('input[type="file"]') as HTMLInputElement | null;

// A file picked under the card: drawn as its tile at once, then checked, and staged or refused
async function pick(file: File, id = 't1'): Promise<void> {
  const before = tiles(id).length;
  const staged = theHost!.stagings.length;
  fireEvent.change(picker(id)!, { target: { files: [file] } });
  expect(tiles(id)).toHaveLength(before + 1);
  await vi.waitFor(() => expect(theHost!.stagings.length > staged || tiles(id)[before]![1] === 'refused').toBe(true));
}
async function answerStaging(host: ReturnType<typeof filesHost>, n: number, result: AttachedStageResult): Promise<void> {
  host.stagings[n]!.answer(result);
  await settle();
  await settle();
}

beforeEach(() => vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 1280, height: 800, top: 0, left: 0, right: 1280, bottom: 800, x: 0, y: 0, toJSON: () => ({}) }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('attaching on an open card (K38; Y23)', () => {
  it('a press while a file is attaching waits for it, then goes with it; a press whose file is refused is let go', async () => {
    const host = filesHost();
    render(<Surface host={host} />);
    await pick(new File([PNG], 'shot.png'));
    fireEvent.change(field(), { target: { value: 'this is what I see' } });
    fireEvent.click(button('Comment')!);
    await settle();
    expect(host.lines).toEqual([]);
    expect(button('Comment')!.disabled, 'nothing else is pressed meanwhile').toBe(true);
    await answerStaging(host, 0, { ok: true, file: SHOT });
    await vi.waitFor(() => expect(host.lines).toHaveLength(1));
    expect(host.lines).toMatchObject([{ act: 'comment', text: 'this is what I see', files: [{ id: SHOT.id, name: 'shot.png' }] }]);
    expect(host.lines[0]!.key, 'under the key minted at the press').toBe('00000000-0000-4000-8000-000000000002');

    await pick(new File([PNG], 'second.png'));
    fireEvent.change(field(), { target: { value: 'and this' } });
    fireEvent.click(button('Comment')!);
    await settle();
    await answerStaging(host, 1, { ok: false, why: 'failed', message: 'no' });
    expect(host.lines).toHaveLength(1);
    expect(button('Comment')!.disabled, 'offered again, the refused tile standing').toBe(false);
  });

  it('a staging still out when the card changes task stays that task’s draft', async () => {
    const host = filesHost();
    render(<Surface host={host} />);
    await pick(new File([PNG], 'shot.png'));
    fireEvent.click(document.querySelector('[data-task-row="t2"] a, [data-task-row="t2"] button')!);
    await settle();
    expect(tiles('t2')).toEqual([]);
    await answerStaging(host, 0, { ok: true, file: SHOT });
    expect(tiles('t2')).toEqual([]);
    fireEvent.click(document.querySelector('[data-task-row="t1"] a, [data-task-row="t1"] button')!);
    await settle();
    expect(tiles('t1')).toEqual([['shot.png', 'attached', '28 bytes']]);
  });
});

describe('a press held while the connection takes no files (K41; Y35)', () => {
  it('a held line never sent goes, once files are taken, only for a card read on the connection (P21): otherwise it is offered as Send again', async () => {
    const host = filesHost();
    const { rerender } = render(<Surface host={host} />);
    await pick(new File([PNG], 'shot.png'));
    await answerStaging(host, 0, { ok: true, file: SHOT });
    host.state.takes = false;
    rerender(<Surface host={host} />);
    fireEvent.click(button('Done')!);
    await settle();
    host.state.current = false;
    host.state.takes = true;
    rerender(<Surface host={host} />);
    await settle();
    expect(host.lines).toEqual([]);
    expect(cardOf('t1').querySelector('[data-task-waiting]')).toBeNull();
    expect(button('Send again')).toBeTruthy();
    host.state.current = true;
    rerender(<Surface host={host} />);
    fireEvent.click(button('Send again')!);
    await settle();
    expect(host.lines).toMatchObject([{ act: 'done', files: [{ id: SHOT.id, name: 'shot.png' }] }]);
  });
});

describe('what the board sends, as the memory it shares stands (round 2)', () => {
  // The person pressed and left the board (a sheet or a session opened) while a file was still staging: the press goes
  // from the staging's end, claimed in the memory the surface keeps, under the key minted at the press, once
  it('a press still waiting when the board is unmounted goes once its file is staged, once, under its key', async () => {
    const host = filesHost();
    const kept = keptMemory();
    const view = render(<Surface host={host} kept={kept} />);
    await pick(new File([PNG], 'shot.png'));
    fireEvent.change(field(), { target: { value: 'this is what I see' } });
    fireEvent.click(button('Done')!);
    await settle();
    expect(taskMemory(kept.get(), 't1').queued).not.toBeNull();
    view.unmount();
    await answerStaging(host, 0, { ok: true, file: SHOT });
    await vi.waitFor(() => expect(host.lines).toHaveLength(1));
    expect(host.lines).toMatchObject([{ act: 'done', key: '00000000-0000-4000-8000-000000000002', text: 'this is what I see', files: [{ id: SHOT.id, name: 'shot.png' }] }]);
    await settle();
    await settle();
    expect(host.lines).toHaveLength(1);
    expect(taskMemory(kept.get(), 't1').queued).toBeNull();
    expect(taskMemory(kept.get(), 't1').pending).toBeNull(); // answered: applied
  });

  it('a waiting press ready to go sends nothing where a Remove reached the memory before it was claimed', async () => {
    const host = filesHost();
    const kept = keptMemory();
    render(<Surface host={host} kept={kept} />);
    await pick(new File([PNG], 'shot.png'));
    fireEvent.change(field(), { target: { value: 'this is what I see' } });
    fireEvent.click(button('Comment')!);
    await settle();
    const ref = taskMemory(kept.get(), 't1').files[0]!.ref;
    kept.before = (update) => {
      const now = kept.get();
      if (taskMemory(now, 't1').pending !== null || taskMemory(update(now), 't1').pending === null) return;
      kept.before = null;
      kept.apply((memory) => detach(memory, 't1', ref)); // the Remove, first
    };
    await answerStaging(host, 0, { ok: true, file: SHOT });
    await settle();
    expect(host.lines).toEqual([]);
    expect(taskMemory(kept.get(), 't1').pending).toBeNull();
  });

  it('a press sends nothing where another act on the task reached the memory before it', async () => {
    const host = filesHost();
    const kept = keptMemory();
    render(<Surface host={host} kept={kept} />);
    fireEvent.change(field(), { target: { value: 'which account?' } });
    const other = '00000000-0000-4000-8000-0000000000aa';
    kept.before = (update) => {
      const now = kept.get();
      if (taskMemory(now, 't1').pending !== null || taskMemory(update(now), 't1').pending === null) return;
      kept.before = null;
      kept.apply((memory) => press(memory, T1, 'comment', other, null).memory); // a press on another board, first
    };
    fireEvent.click(button('Comment')!);
    await settle();
    expect(host.lines).toEqual([]);
    expect(taskMemory(kept.get(), 't1').pending?.key).toBe(other);
  });
});
