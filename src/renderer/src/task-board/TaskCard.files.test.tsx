// A card's files (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §35, K29 to K34;
// Y8, Y10, Y23, Y31; M5's Proves): the row after the body holds exactly the body's reading's unplaced files, a comment's
// and a closing's files stand under their text, a wordless comment is its row alone, a read that does not allow files
// draws none, and a card left for another releases every URL it was handed.
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttachedFileLoad } from '@shared/attached-files/host';
import type { BoardFile, BoardOutcome, BoardTask } from '@shared/task-board/model';
import type { TaskBoardHost } from './host';
import { EMPTY_BOARD_MEMORY, taskMemory } from './memory';
import { TaskCard } from './TaskCard';
import { pinTask } from './test-support/pin';

const CONSOLE: BoardFile = { id: '1'.repeat(64), name: 'console.png', kind: 'image/png', bytes: 445 };
const SPACED: BoardFile = { id: '2'.repeat(64), name: 'the run.png', kind: 'image/png', bytes: 512 };
const RUN: BoardFile = { id: '3'.repeat(64), name: 'run.webm', kind: 'video/webm', bytes: 6786 };
const PROOF: BoardFile = { id: '4'.repeat(64), name: 'proof.mp4', kind: 'video/mp4', bytes: 3997 };
const FILES = [CONSOLE, SPACED, RUN];
const AGENT = { session: '5eed0000-0000-4000-8000-0000000000a1', alias: 'importer', agent: null };

const outcome = (changes: Partial<BoardOutcome> = {}): BoardOutcome => ({ key: 't1.1', seq: 4, kind: 'done', at: '2026-11-27T16:15:00.000Z', revision: 2, text: 'logged in', wake: false, shown: null, send: null, endedLine: null, ...changes });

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
  it.each([
    ['places none', 'Rotate the key.', [], FILES],
    ['places some', 'Step 2:\n\n![the console](console.png)', [CONSOLE], [SPACED, RUN]],
    ['places all', '![a](console.png) ![b](<the run.png>) ![c](run.webm)', [CONSOLE, SPACED, RUN], []],
    ['places one twice', '![a](console.png)\n\n![b](shots/console.png)', [CONSOLE, CONSOLE], [SPACED, RUN]],
    ['places one in a table cell', '| step | shot |\n|---|---|\n| 2 | ![a](console.png) |', [CONSOLE], [SPACED, RUN]],
    ['writes one in code', '`![a](console.png)`', [], FILES],
    ['is empty', '', [], FILES],
  ])('holds exactly the reading’s unplaced where the body %s', async (_, body, inText, unplaced) => {
    const { view } = draw(pinTask({ body, files: FILES }));
    await act(async () => {});
    expect(placed(view.container)).toEqual(inText.map((file) => file.id));
    expect(namesIn(row(view.container))).toEqual(unplaced.length === 0 ? null : unplaced.map((file) => file.id));
    if (unplaced.length > 0) expect(row(view.container)!.textContent).toMatch(/^Attached/);
  });

  it('draws no file, and the body’s image as before, where the read does not allow files (Y23), and asks for none', async () => {
    const { host, asked } = fileHost();
    const { view } = draw(pinTask({ body: '![the console](console.png)', files: FILES }), false, host);
    await act(async () => {});
    expect(view.container.querySelector('[data-attached-file]')).toBeNull();
    expect(view.container.querySelector('[data-link-refused]')!.textContent).toBe('the console');
    expect(asked).toEqual([]);
  });

  it('reads a file once for the card, its placed picture and its tile alike', async () => {
    const { host, asked } = fileHost();
    const shot: BoardTask = pinTask({ body: '![the console](console.png)', files: [CONSOLE], comments: [{ n: 1, seq: 3, by: AGENT, at: '2026-11-27T16:10:00.000Z', text: 'and again', outcome: null, files: [CONSOLE] }] });
    const { view } = draw(shot, true, host);
    await act(async () => {});
    expect(view.container.querySelectorAll('img[src="blob:test/1"]')).toHaveLength(2);
    expect(asked).toEqual([CONSOLE.id]);
  });
});

describe('a file replaced under the same name (Y9)', () => {
  it.each([
    ['in the row', 'Rotate the key.'],
    ['placed in the body', 'The run: ![](run.webm)'],
  ])('starts afresh %s: the new video waits for its own press, and its press reads it', async (_, body) => {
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

describe('a comment’s and a closing’s files (K33)', () => {
  it('stand under an agent’s comment and a human’s, with no word, a human’s those of its outcome as the reader gives them', async () => {
    const task = pinTask({
      body: '',
      files: [],
      comments: [
        { n: 1, seq: 3, by: AGENT, at: '2026-11-27T16:10:00.000Z', text: 'the page after step 2', outcome: null, files: [CONSOLE] },
        { n: 2, seq: 4, by: 'human', at: '2026-11-27T16:12:00.000Z', text: 'this is what I see', outcome: 't1.1', files: [SPACED] },
      ],
      outcomes: [outcome({ key: 't1.1', seq: 4, kind: 'comment', text: 'this is what I see', files: [SPACED] })],
    });
    const { view } = draw(task);
    await act(async () => {});
    const events = [...view.container.querySelectorAll('[data-task-event]')];
    expect(events.map((event) => [event.getAttribute('data-task-event'), namesIn(event.querySelector('[data-attached-files]'))])).toEqual([
      ['agent', [CONSOLE.id]],
      ['person', [SPACED.id]],
    ]);
    expect(events[0]!.textContent).toContain('the page after step 2');
    expect(view.container.querySelector('[aria-label="Attached"]')).toBeNull();
  });

  it('draws a wordless comment as its row alone, and its stored text where the read does not allow files', async () => {
    const wordless = pinTask({
      files: [],
      comments: [{ n: 1, seq: 4, by: 'human', at: '2026-11-27T16:12:00.000Z', text: '(1 file)', wordless: true, outcome: 't1.1', files: [CONSOLE] }],
      outcomes: [outcome({ key: 't1.1', seq: 4, kind: 'comment', text: '', files: [CONSOLE] })],
    });
    const drawn = draw(wordless).view;
    await act(async () => {});
    const event = drawn.container.querySelector('[data-task-event="person"]')!;
    expect(event.textContent).not.toContain('(1 file)');
    expect(namesIn(event.querySelector('[data-attached-files]'))).toEqual([CONSOLE.id]);
    cleanup();
    const older = draw(wordless, false).view.container.querySelector('[data-task-event="person"]')!;
    expect(older.textContent).toContain('(1 file)');
    expect(older.querySelector('[data-attached-files]')).toBeNull();
  });

  it('stand under a done’s text', async () => {
    const done = pinTask({ state: 'done', files: [], closed: { how: 'done', seq: 4, at: '2026-11-27T16:15:00.000Z', text: 'rotated' }, outcomes: [outcome({ files: [PROOF] })] });
    const { view } = draw(done);
    await act(async () => {});
    const closing = view.container.querySelector('[data-task-closing="done"]')!;
    expect(closing.textContent).toContain('rotated');
    expect(namesIn(closing.querySelector('[data-attached-files]'))).toEqual([PROOF.id]);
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
