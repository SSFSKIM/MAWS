// A card's files (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §35, K29 to K34;
// Y8, Y9, Y23, Y31; M5's Proves): the row after the body holds exactly the body's reading's unplaced files, a read that
// does not allow files draws none, a file replaced under its name starts afresh, and a card left for another releases
// every URL it was handed.
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttachedFileLoad } from '@shared/attached-files/host';
import type { BoardFile, BoardTask } from '@shared/task-board/model';
import type { TaskBoardHost } from './host';
import { EMPTY_BOARD_MEMORY, taskMemory } from './memory';
import { TaskCard } from './TaskCard';
import { pinTask } from './test-support/pin';

const CONSOLE: BoardFile = { id: '1'.repeat(64), name: 'console.png', kind: 'image/png', bytes: 445 };
const SPACED: BoardFile = { id: '2'.repeat(64), name: 'the run.png', kind: 'image/png', bytes: 512 };
const RUN: BoardFile = { id: '3'.repeat(64), name: 'run.webm', kind: 'video/webm', bytes: 6786 };
const FILES = [CONSOLE, SPACED, RUN];

function fileHost() {
  const asked: string[] = [];
  const released: string[] = [];
  const host: TaskBoardHost = {
    newKey: () => '00000000-0000-4000-8000-000000000001',
    act: () => Promise.resolve({ ok: false, why: 'failed', message: 'not in this test' }),
    current: () => true,
    wakesMawsSessions: false,
    takesReopen: false,
    takesFiles: false,
    openLink: () => {},
    file: (id) => {
      asked.push(id);
      const url = `blob:test/${id.slice(0, 1)}`;
      return Promise.resolve<AttachedFileLoad>({ ok: true, url, release: () => void released.push(url) });
    },
  };
  return { host, asked, released };
}

function draw(task: BoardTask, files = true, host = fileHost().host) {
  const props = { memory: taskMemory(EMPTY_BOARD_MEMORY, task.id), host, current: true, set: 7, updated: false, since: 0, cannot: null, trouble: null, now: Date.parse('2026-11-28T10:00:00.000Z'), onNote: () => {}, onWake: () => {}, onAct: () => {}, onAgain: () => {}, onTag: () => {} };
  const view = render(<TaskCard task={task} files={files} {...props} />);
  return { view, redraw: (next: BoardTask) => view.rerender(<TaskCard task={next} files={files} {...props} />) };
}

const row = (root: ParentNode) => root.querySelector('[aria-label="Attached"]');
const namesIn = (root: Element | null) => (root === null ? null : [...root.querySelectorAll('[data-attached-file]')].map((element) => element.getAttribute('data-attached-file')));
const placed = (root: ParentNode) => [...root.querySelectorAll('[data-task-markdown] [data-attached-as="placed"]')].map((element) => element.getAttribute('data-attached-file'));

beforeEach(() => vi.stubGlobal('IntersectionObserver', undefined));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the row after the body (K32, §35)', () => {
  it('holds exactly the reading’s unplaced files', async () => {
    const { view } = draw(pinTask({ body: 'Step 2:\n\n![the console](console.png)', files: FILES }));
    await act(async () => {});
    expect(placed(view.container)).toEqual([CONSOLE.id]);
    expect(namesIn(row(view.container))).toEqual([SPACED.id, RUN.id]);
  });

  it('draws no file, and the body’s image as before, where the read does not allow files (Y23), and asks for none', async () => {
    const { host, asked } = fileHost();
    const { view } = draw(pinTask({ body: '![the console](console.png)', files: FILES }), false, host);
    await act(async () => {});
    expect(view.container.querySelector('[data-attached-file]')).toBeNull();
    expect(view.container.querySelector('[data-link-refused]')!.textContent).toBe('the console');
    expect(asked).toEqual([]);
  });
});

describe('a file replaced under the same name (Y9)', () => {
  it('starts afresh where the body places it: the new video waits for its own press, and its press reads it', async () => {
    const body = 'The run: ![](run.webm)';
    const { host, asked } = fileHost();
    const { view, redraw } = draw(pinTask({ body, files: [RUN] }), true, host);
    await act(async () => {});
    act(() => view.getByRole('button', { name: 'Play run.webm' }).click());
    expect(asked).toEqual([RUN.id]);
    const again: BoardFile = { ...RUN, id: '6'.repeat(64), bytes: 7000 };
    redraw(pinTask({ body, files: [again] }));
    await act(async () => {});
    expect(view.queryByText('Loading…')).toBeNull();
    act(() => view.getByRole('button', { name: 'Play run.webm' }).click());
    expect(asked).toEqual([RUN.id, again.id]);
  });
});

describe('a card left for another (Y31)', () => {
  it('releases every URL it was handed, and the card opened again reads its files again', async () => {
    const { host, asked, released } = fileHost();
    const first = pinTask({ body: '![the console](console.png)', files: [CONSOLE] });
    const { redraw } = draw(first, true, host);
    await act(async () => {});
    expect(asked).toEqual([CONSOLE.id]);
    redraw(pinTask({ files: [] }, 't2'));
    expect(released).toEqual(['blob:test/1']);
    redraw(first);
    await act(async () => {});
    expect(asked).toEqual([CONSOLE.id, CONSOLE.id]);
  });
});
