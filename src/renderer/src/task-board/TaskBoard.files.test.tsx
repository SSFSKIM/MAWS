// The person's attaching on the board (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md
// §37, M7's Proves; Y13, Y23, Y32, Y35, K38 to K41), over a host whose stagings the test answers and that records every
// line it is handed, and a memory kept outside the components. The page proves the same in a browser against a real
// daemon (apps/sheet-page/e2e/board-drawn.spec.ts), and the app in lane-a.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttachedStageResult } from '@shared/attached-files/host';
import { IMAGE_MAX } from '@shared/attached-files/kinds';
import { inTurn, type StageAnswer } from '@shared/attached-files/stage';
import { lineText } from '@shared/task-board/lines';
import type { BoardActLine, BoardActResult, BoardRead, BoardTask } from '@shared/task-board/model';
import { DEFAULT_BOARD_VIEW } from '@shared/task-board/view';
import { BOARD_WORDS } from './copy';
import type { TaskBoardHost } from './host';
import { answered, detach, DRAFT_FILES_MAX, press, taskMemory } from './memory';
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
  const answers: ((line: BoardActLine) => BoardActResult)[] = [];
  let keys = 0;
  const state = { takes: true, current: true, link: 0 };
  const host: TaskBoardHost & { lines: BoardActLine[]; stagings: typeof stagings; state: typeof state; answer(next: (line: BoardActLine) => BoardActResult): void } = {
    lines,
    stagings,
    state,
    answer: (next) => void answers.push(next),
    newKey: () => `00000000-0000-4000-8000-${String((keys += 1)).padStart(12, '0')}`,
    // as the surfaces' hosts do (P21): a key never handed out goes only for a task read on the connection
    act: (line) => {
      if (!state.current && !lines.some((sent) => sent.key === line.key)) return Promise.resolve({ ok: false, why: 'failed', message: 'Not read here yet.' });
      lines.push(line);
      return Promise.resolve((answers.shift() ?? applied)(line));
    },
    current: () => state.current,
    wakesMawsSessions: false,
    takesReopen: true,
    get takesFiles() {
      return state.takes;
    },
    openLink: () => {},
    // as the surfaces' hosts do: a staging goes only under the connection it was admitted under, while it takes files
    admit: () => {
      const at = state.link;
      return () => state.takes && state.link === at;
    },
    stage: (file, admitted) => (admitted !== undefined && !admitted() ? Promise.resolve({ ok: false, why: 'failed', message: 'Let go.' }) : new Promise<AttachedStageResult>((resolve) => stagings.push({ file, answer: resolve }))),
  };
  theHost = host;
  return host;
}

// The snapshot as last read: the service's word that it takes files where the host says the connection does, as a
// surface's own read moves both at once
const snapshot = (tasks: BoardTask[], files: boolean): BoardRead => ({ ok: true, board: { v: 1, seq: 3, tasks, set: 7 }, ...(files && { files: true as const }) });

// A surface: the memory (`kept`, where the test holds it) and the chosen task kept outside the board, the card drawn
// from the snapshot, which is read again as the host's word moves; a new `mount` mounts the board anew over them, as the
// app's page does at a navigation
function Surface({ host, chosen: initial = 't1', tasks = [T1, T2], kept: given, mount = 0 }: { host: TaskBoardHost; chosen?: string; tasks?: BoardTask[]; kept?: KeptMemory; mount?: number }) {
  const [own] = useState(() => keptMemory());
  const kept = given ?? own;
  const memory = useKeptMemory(kept);
  const [chosen, setChosen] = useState<string | null>(initial);
  const board = snapshot(tasks, host.takesFiles);
  const card = (id: string) => {
    const task = tasks.find((entry) => entry.id === id);
    return task === undefined ? null : { task, seq: 3, set: 7, files: true as const };
  };
  return <TaskBoard key={mount} board={board} closed={null} card={card} chosen={chosen} onChoose={setChosen} view={DEFAULT_BOARD_VIEW} onView={() => {}} host={host} memory={memory} onMemory={kept.apply} />;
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
  it('offers Attach where the host stages and its connection takes files, and none where it does not take them, a paste then attaching nothing', async () => {
    const host = filesHost();
    const { rerender } = render(<Surface host={host} />);
    expect(button('Attach')).toBeTruthy();
    host.state.takes = false;
    rerender(<Surface host={host} />);
    expect(button('Attach')).toBeUndefined();
    expect(picker()).toBeNull();
    fireEvent.paste(field(), { clipboardData: { files: [new File([PNG], 'image.png')], items: [] } });
    await settle();
    expect(tiles()).toEqual([]);
    expect(host.stagings).toEqual([]);
  });

  it('offers no Attach on a surface that stages nothing', () => {
    const host = filesHost();
    delete (host as Partial<TaskBoardHost>).stage;
    render(<Surface host={host} />);
    expect(button('Attach')).toBeUndefined();
  });

  it('a picture picked is staged at once, its tile Attaching… and then its size; Comment with words hands the door one comment line naming it', async () => {
    const host = filesHost();
    render(<Surface host={host} />);
    const shot = new File([PNG], 'shot.png', { type: 'image/png' });
    await pick(shot);
    expect(host.stagings.map((staging) => staging.file)).toEqual([shot]);
    expect(tiles()).toEqual([['shot.png', 'attaching', 'Attaching…']]);
    await answerStaging(host, 0, { ok: true, file: SHOT });
    expect(tiles()).toEqual([['shot.png', 'attached', '28 bytes']]);
    fireEvent.change(field(), { target: { value: 'this is what I see' } });
    fireEvent.click(button('Comment')!);
    await settle();
    expect(host.lines).toEqual([{ v: 1, key: expect.any(String), act: 'comment', task: 't1', text: 'this is what I see', wake: null, files: [{ id: SHOT.id, name: 'shot.png' }] }]);
    expect(tiles(), 'applied: the draft’s files go with its note').toEqual([]);
    expect((field() as HTMLTextAreaElement).value).toBe('');
  });

  it('a picture pasted into the field is attached as pasted-1.png', async () => {
    const host = filesHost();
    render(<Surface host={host} />);
    fireEvent.paste(field(), { clipboardData: { files: [new File([PNG], 'image.png', { type: 'image/png' })], items: [] } });
    await vi.waitFor(() => expect(tiles()).toEqual([['pasted-1.png', 'attaching', 'Attaching…']]));
    expect(host.stagings).toHaveLength(1);
  });

  it('with a file staged and no words Comment can be pressed, its line’s text empty; with none and no words it cannot (Y13)', async () => {
    const host = filesHost();
    render(<Surface host={host} />);
    expect(button('Comment')!.disabled).toBe(true);
    await pick(new File([PNG], 'shot.png'));
    await answerStaging(host, 0, { ok: true, file: SHOT });
    expect(button('Comment')!.disabled).toBe(false);
    expect(button('Decline')!.disabled, 'a decline still says why').toBe(true);
    fireEvent.click(button('Comment')!);
    await settle();
    expect(lineText(host.lines[0]!)).toBe(`{"v":1,"key":"${host.lines[0]!.key}","act":"comment","task":"t1","text":"","wake":null,"files":[{"id":"${SHOT.id}","name":"shot.png"}]}`);
  });

  it('a text file and a picture one byte past 16 MiB each show their sentence on the tile, and neither is staged', async () => {
    const host = filesHost();
    render(<Surface host={host} />);
    await pick(new File(['some notes'], 'notes.txt', { type: 'text/plain' }));
    await pick(new File([PNG, new Uint8Array(IMAGE_MAX + 1 - PNG.length)], 'huge.png', { type: 'image/png' }));
    expect(tiles()).toEqual([
      ['notes.txt', 'refused', 'Not a picture or a video the board takes.'],
      ['huge.png', 'refused', 'Larger than 16 MB.'],
    ]);
    expect(host.stagings).toEqual([]);
    expect(button('Comment')!.disabled, 'a refused file is no reason to comment').toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Remove notes.txt' }));
    expect(tiles().map((tile) => tile[0])).toEqual(['huge.png']);
  });

  it('a staging the service refused says why on its tile', async () => {
    const host = filesHost();
    render(<Surface host={host} />);
    await pick(new File([PNG], 'a.png'));
    await pick(new File([PNG], 'b.png'));
    await answerStaging(host, 0, { ok: false, why: 'full', message: 'The board’s files are full.' });
    await answerStaging(host, 1, { ok: false, why: 'failed', message: 'no answer' });
    expect(tiles()).toEqual([
      ['a.png', 'refused', 'The board’s files are full.'],
      ['b.png', 'refused', 'Could not be attached; try again.'],
    ]);
  });

  it('a Done and a Decline carry the draft’s files', async () => {
    for (const [name, act] of [
      ['Done', 'done'],
      ['Decline', 'decline'],
    ] as const) {
      const host = filesHost();
      render(<Surface host={host} />);
      await pick(new File([PNG], 'proof.png'));
      await answerStaging(host, 0, { ok: true, file: SHOT });
      fireEvent.change(field(), { target: { value: 'rotated' } });
      fireEvent.click(button(name)!);
      await settle();
      expect(host.lines, name).toMatchObject([{ act, text: 'rotated', files: [{ id: SHOT.id, name: 'proof.png' }] }]);
      cleanup();
    }
  });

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

// A file whose first bytes are read only when the test says, or never (`fail`)
function slowFile(name: string, bytes: Uint8Array<ArrayBuffer> = PNG) {
  let release!: () => void;
  let refuse!: () => void;
  const read = new Promise<ArrayBuffer>((resolve, reject) => {
    release = () => resolve(new Uint8Array(bytes).buffer);
    refuse = () => reject(new DOMException('The file could not be read.', 'NotReadableError'));
  });
  const file = new File([bytes], name);
  const original = file.slice.bind(file);
  file.slice = ((start?: number, end?: number) => Object.assign(original(start, end), { arrayBuffer: () => read })) as typeof file.slice;
  return { file, release, refuse };
}

describe('what the person chose, as chosen (K38; §37)', () => {
  it('a file holds its tile from the moment it is chosen, in the order chosen, whatever order the checks end in', async () => {
    const host = filesHost();
    render(<Surface host={host} />);
    const a = slowFile('a.png');
    const b = slowFile('b.png');
    fireEvent.change(picker()!, { target: { files: [a.file, b.file] } });
    expect(tiles(), 'drawn at the choice').toEqual([
      ['a.png', 'attaching', 'Attaching…'],
      ['b.png', 'attaching', 'Attaching…'],
    ]);
    b.release();
    await settle();
    a.release();
    await vi.waitFor(() => expect(host.stagings).toHaveLength(2));
    expect(tiles().map((tile) => tile[0])).toEqual(['a.png', 'b.png']);
  });

  it('a press while a file is still being checked waits for it, and goes with it', async () => {
    const host = filesHost();
    render(<Surface host={host} />);
    const slow = slowFile('shot.png');
    fireEvent.change(picker()!, { target: { files: [slow.file] } });
    fireEvent.change(field(), { target: { value: 'this is what I see' } });
    fireEvent.click(button('Comment')!);
    await settle();
    expect(host.lines, 'not sent without the file it was pressed with').toEqual([]);
    slow.release();
    await vi.waitFor(() => expect(host.stagings).toHaveLength(1));
    await answerStaging(host, 0, { ok: true, file: SHOT });
    await vi.waitFor(() => expect(host.lines).toHaveLength(1));
    expect(host.lines).toMatchObject([{ act: 'comment', text: 'this is what I see', files: [{ id: SHOT.id, name: 'shot.png' }] }]);
  });

  it('files chosen past what an act carries are not drawn, read or staged', async () => {
    const host = filesHost();
    render(<Surface host={host} />);
    const many = Array.from({ length: DRAFT_FILES_MAX + 1 }, (_, n) => new File([PNG], `${n + 1}.png`));
    fireEvent.change(picker()!, { target: { files: many } });
    await vi.waitFor(() => expect(host.stagings).toHaveLength(DRAFT_FILES_MAX));
    await settle();
    expect(host.stagings.map((staging) => staging.file)).toEqual(many.slice(0, DRAFT_FILES_MAX));
    expect(tiles()).toHaveLength(DRAFT_FILES_MAX);
  });

  it('a file whose bytes cannot be read is refused on its tile, and nothing of it is staged', async () => {
    const host = filesHost();
    render(<Surface host={host} />);
    const gone = slowFile('gone.png');
    fireEvent.change(picker()!, { target: { files: [gone.file] } });
    gone.refuse();
    await vi.waitFor(() => expect(tiles()).toEqual([['gone.png', 'refused', 'Could not be attached; try again.']]));
    expect(host.stagings).toEqual([]);
  });
});

describe('a press that waits for its files (§37)', () => {
  const stopped = (revision: number) => pinTask({ updated: false, revision, class: 'blocking', target: { state: 'stopped', thread: '7d000000-0000-4000-8000-0000000000b1', project: '1c0de000-0000-5000-8000-0000000000aa', wake: 'woken', why: '' } });

  it('goes as it was pressed: the revision the card showed and the wake it was pressed with, though the task was revised and the box moved meanwhile', async () => {
    const host = filesHost();
    const { rerender } = render(<Surface host={host} tasks={[stopped(2)]} />);
    await pick(new File([PNG], 'proof.png'));
    fireEvent.change(field(), { target: { value: 'rotated' } });
    fireEvent.click(button('Done')!);
    await settle();
    fireEvent.click(cardOf('t1').querySelector('[role="checkbox"]')!);
    rerender(<Surface host={host} tasks={[stopped(3)]} />);
    await answerStaging(host, 0, { ok: true, file: SHOT });
    await vi.waitFor(() => expect(host.lines).toHaveLength(1));
    expect(host.lines).toMatchObject([{ act: 'done', revision: 2, text: 'rotated', wake: true, files: [{ id: SHOT.id, name: 'proof.png' }] }]);
  });

  it('a file taken out while it waits lets the press go, and nothing is sent', async () => {
    const host = filesHost();
    render(<Surface host={host} />);
    await pick(new File([PNG], 'shot.png'));
    fireEvent.change(field(), { target: { value: 'this is what I see' } });
    fireEvent.click(button('Comment')!);
    await settle();
    const remove = screen.getByRole('button', { name: 'Remove shot.png' }) as HTMLButtonElement;
    expect(remove.disabled, 'Remove stays offered while the press waits').toBe(false);
    fireEvent.click(remove);
    await settle();
    expect(tiles()).toEqual([]);
    expect(button('Comment')!.disabled, 'the press let go: the card offers its acts again').toBe(false);
    await answerStaging(host, 0, { ok: true, file: SHOT });
    expect(host.lines).toEqual([]);
  });
});

describe('what the door answered an act with files (K39, K41; Y35)', () => {
  it('file-missing: the card says so, the tiles are gone and the note kept', async () => {
    const host = filesHost();
    render(<Surface host={host} />);
    await pick(new File([PNG], 'proof.png'));
    await answerStaging(host, 0, { ok: true, file: SHOT });
    fireEvent.change(field(), { target: { value: 'rotated' } });
    host.answer((line) => ({ ok: true, verdicts: [], fileMissing: [line.key] }));
    fireEvent.click(button('Done')!);
    await settle();
    expect(cardOf('t1').querySelector('[data-task-stale]')!.textContent).toBe('A file was no longer held, so nothing was applied. Attach it again, then choose again.');
    expect(tiles()).toEqual([]);
    expect((field() as HTMLTextAreaElement).value).toBe('rotated');
  });

  it('a line with files the door gave no verdict, held while the connection takes no files: it waits with no button and is not sent; it goes as it was, once, when files are taken again', async () => {
    const host = filesHost();
    const { rerender } = render(<Surface host={host} />);
    await pick(new File([PNG], 'shot.png'));
    await answerStaging(host, 0, { ok: true, file: SHOT });
    fireEvent.change(field(), { target: { value: 'this is what I see' } });
    host.answer(() => ({ ok: false, why: 'failed', message: 'MAWS did not answer.' }));
    fireEvent.click(button('Comment')!);
    await settle();
    expect(cardOf('t1').querySelector('[data-task-not-sent]')).not.toBeNull();
    host.state.takes = false; // the connection now reads an older door
    rerender(<Surface host={host} />);
    await settle();
    expect(cardOf('t1').querySelector('[data-task-waiting]')!.textContent).toBe('Waiting to send: the board here can’t take files right now.');
    expect(cardOf('t1').querySelector('[data-task-not-sent]')).toBeNull();
    expect(button('Send again')).toBeUndefined();
    for (const name of ['Done', 'Comment', 'Decline']) expect(button(name), `${name} is not offered while an act waits`).toBeUndefined();
    expect(host.lines).toHaveLength(1);
    host.state.takes = true;
    rerender(<Surface host={host} />);
    await vi.waitFor(() => expect(host.lines).toHaveLength(2));
    expect(lineText(host.lines[1]!)).toBe(lineText(host.lines[0]!));
    expect(cardOf('t1').querySelector('[data-task-waiting]')).toBeNull();
    rerender(<Surface host={host} />);
    await settle();
    expect(host.lines, 'once').toHaveLength(2);
  });

  it('a press with files while the connection takes none is held, not sent, and goes once it does', async () => {
    const host = filesHost();
    const { rerender } = render(<Surface host={host} />);
    await pick(new File([PNG], 'shot.png'));
    await answerStaging(host, 0, { ok: true, file: SHOT });
    host.state.takes = false;
    rerender(<Surface host={host} />);
    fireEvent.click(button('Done')!);
    await settle();
    expect(host.lines).toEqual([]);
    expect(cardOf('t1').querySelector('[data-task-waiting]')).not.toBeNull();
    host.state.takes = true;
    rerender(<Surface host={host} />);
    await vi.waitFor(() => expect(host.lines).toHaveLength(1));
    expect(host.lines).toMatchObject([{ act: 'done', files: [{ id: SHOT.id, name: 'shot.png' }] }]);
  });
  it('a held line whose resend finds files no longer taken is held again, and goes once they are taken again', async () => {
    const host = filesHost();
    let lose = false;
    const kept = keptMemory();
    kept.before = () => {
      if (!lose) return;
      lose = false;
      host.state.takes = false; // the grant gone between the render that saw it and the resend
    };
    const { rerender } = render(<Surface host={host} kept={kept} />);
    await pick(new File([PNG], 'shot.png'));
    await answerStaging(host, 0, { ok: true, file: SHOT });
    host.state.takes = false;
    rerender(<Surface host={host} kept={kept} />);
    fireEvent.click(button('Done')!);
    await settle();
    expect(cardOf('t1').querySelector('[data-task-waiting]')).not.toBeNull();
    lose = true;
    host.state.takes = true;
    rerender(<Surface host={host} kept={kept} />);
    await settle();
    expect(host.lines).toEqual([]);
    expect(cardOf('t1').querySelector('[data-task-waiting]')).not.toBeNull();
    host.state.takes = true;
    rerender(<Surface host={host} kept={kept} />);
    await vi.waitFor(() => expect(host.lines).toHaveLength(1));
    expect(host.lines).toMatchObject([{ act: 'done', files: [{ id: SHOT.id, name: 'shot.png' }] }]);
  });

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
  it('a file taken out on a board mounted anew is not staged when its check ends on the board it was chosen on', async () => {
    const host = filesHost();
    const kept = keptMemory();
    const { rerender } = render(<Surface host={host} kept={kept} />);
    const slow = slowFile('shot.png');
    fireEvent.change(picker()!, { target: { files: [slow.file] } });
    rerender(<Surface host={host} kept={kept} mount={1} />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove shot.png' }));
    expect(tiles()).toEqual([]);
    slow.release();
    await settle();
    await settle();
    expect(host.stagings).toEqual([]);
  });

  it('a file whose check ends after the connection moved is not staged, and its tile says so', async () => {
    const host = filesHost();
    render(<Surface host={host} />);
    const slow = slowFile('shot.png');
    fireEvent.change(picker()!, { target: { files: [slow.file] } });
    host.state.link = 1; // a reconnect while its first bytes are read
    slow.release();
    await vi.waitFor(() => expect(tiles()).toEqual([['shot.png', 'refused', 'Could not be attached; try again.']]));
    expect(host.stagings).toEqual([]);
  });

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

  // What the door answered a press sent from a staging's end, the board left: kept with the task's draft in the
  // surface's memory, so the card mounted anew says it as the card left would have
  it.each([
    ['busy', { ok: false, why: 'busy', message: 'The board was busy; send again.' }],
    ['refused', { ok: false, why: 'refused', message: 'the door is closed' }],
  ] as const)('a press sent once the board was left and answered %s: the card mounted anew says so as the mounted card does, the draft kept', async (_name, answer) => {
    const said = async (unmount: boolean) => {
      const host = filesHost();
      const kept = keptMemory();
      const view = render(<Surface host={host} kept={kept} />);
      await pick(new File([PNG], 'shot.png'));
      fireEvent.change(field(), { target: { value: 'this is what I see' } });
      fireEvent.click(button('Comment')!);
      await settle();
      host.answer(() => answer);
      if (unmount) view.unmount();
      await answerStaging(host, 0, { ok: true, file: SHOT });
      await vi.waitFor(() => expect(host.lines).toHaveLength(1));
      await settle();
      if (unmount) render(<Surface host={host} kept={kept} mount={1} />);
      const card = cardOf('t1');
      const shown = { text: card.textContent, note: (field() as HTMLTextAreaElement).value, tiles: tiles() };
      cleanup();
      return shown;
    };
    const stayed = await said(false);
    const left = await said(true);
    expect(left).toEqual(stayed);
    expect(left.text).toContain(answer.why === 'busy' ? `${BOARD_WORDS.notSent}` : BOARD_WORDS.refused(answer.message));
    expect(left.text).toContain(answer.message);
    if (answer.why === 'busy') expect(left.text).not.toContain(BOARD_WORDS.answerLost);
    expect(left.note).toBe('this is what I see');
  });

  // Files stage one after another (the surfaces' `inTurn`): one taken out while it waits for its turn is never uploaded
  it('a file removed while it waits its turn is not staged: two picked, the second removed while the first uploads, one upload', async () => {
    const host = filesHost();
    const turns = inTurn((file) => new Promise<StageAnswer>((resolve) => void host.stagings.push({ file, answer: resolve })));
    let asked = 0;
    host.stage = (file, admitted) => {
      asked += 1;
      return turns(file, admitted);
    };
    render(<Surface host={host} />);
    await pick(new File([PNG], 'first.png'));
    fireEvent.change(picker()!, { target: { files: [new File([PNG], 'second.png')] } });
    await vi.waitFor(() => expect(asked).toBe(2)); // its check ended: it waits for its turn
    expect(host.stagings).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Remove second.png' }));
    await settle();
    await answerStaging(host, 0, { ok: true, file: SHOT });
    await settle();
    expect(host.stagings).toHaveLength(1);
    expect(tiles().map(([name, state]) => [name, state])).toEqual([['first.png', 'attached']]);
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

  it('a held line sends itself again only while it is still held: one made not-sent first waits for Send again', async () => {
    const host = filesHost();
    const kept = keptMemory();
    const { rerender } = render(<Surface host={host} kept={kept} />);
    await pick(new File([PNG], 'shot.png'));
    await answerStaging(host, 0, { ok: true, file: SHOT });
    host.state.takes = false;
    rerender(<Surface host={host} kept={kept} />);
    fireEvent.click(button('Done')!);
    await settle();
    const key = taskMemory(kept.get(), 't1').pending!.key;
    expect(taskMemory(kept.get(), 't1').pending!.state).toBe('held');
    kept.before = (update) => {
      const now = taskMemory(kept.get(), 't1').pending;
      if (now?.state !== 'held' || taskMemory(update(kept.get()), 't1').pending?.state !== 'sending') return;
      kept.before = null;
      kept.apply((memory) => answered(memory, key, { ok: false, why: 'failed', message: 'MAWS did not answer.' })); // not-sent, first
    };
    host.state.takes = true;
    rerender(<Surface host={host} kept={kept} />);
    await settle();
    await settle();
    expect(host.lines).toEqual([]);
    expect(taskMemory(kept.get(), 't1').pending!.state).toBe('not-sent');
    expect(button('Send again')).toBeTruthy();
  });

  it('a closed card offers no Reopen while a press with files waits on it', async () => {
    const host = filesHost();
    const { rerender } = render(<Surface host={host} />);
    await pick(new File([PNG], 'shot.png'));
    fireEvent.change(field(), { target: { value: 'this is what I see' } });
    fireEvent.click(button('Comment')!);
    await settle();
    const closed = pinTask({ updated: false, state: 'done', revision: 2, closed: { how: 'done', seq: 4, at: '2026-11-27T16:40:00.000Z', text: 'Done elsewhere.' } });
    rerender(<Surface host={host} tasks={[closed, T2]} />);
    await settle();
    expect(cardOf('t1')).not.toBeNull();
    expect(button('Reopen')).toBeUndefined();
  });
});
