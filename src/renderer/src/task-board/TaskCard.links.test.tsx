// An agent's words on a card (the Task Board's B7c, MAWS issue 1055, its ruler's ruling B): an agent's comment, and the note
// of a withdrawal, which is its session's, are drawn as the card's Markdown with that entry's own files: a path link
// opens through the host's `openPath` for the session that wrote it (a comment's author; the body's and a withdrawal's,
// the asker), a link naming one of the entry's files opens it at full size, and a web link shows its host; no picture is
// placed in them and no frame drawn, and the entry's row of files is as it was. The person's own words, typed in the
// card's plain field, stay plain text.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttachedFileLoad } from '@shared/attached-files/host';
import type { BoardFile, BoardOutcome, BoardTask } from '@shared/task-board/model';
import type { TaskBoardHost } from './host';
import { EMPTY_BOARD_MEMORY, taskMemory } from './memory';
import { TaskCard } from './TaskCard';
import { pinTask } from './test-support/pin';

const CONSOLE: BoardFile = { id: '1'.repeat(64), name: 'console.png', kind: 'image/png', bytes: 445 };
const RUN: BoardFile = { id: '3'.repeat(64), name: 'run.webm', kind: 'video/webm', bytes: 6786 };
const ASKER = '5eed0000-0000-4000-8000-0000000000a1'; // the pin's t1's asker
const AGENT = { session: ASKER, alias: 'importer', agent: null };
const HELPER = { session: '5eed0000-0000-4000-8000-0000000000b2', alias: 'reviewer', agent: null }; // another session, commenting on t1
const WORDS = 'Done: **rotated**. See [the notes](/abs/notes.md), [the shot](console.png) and [the office](https://office.example/x).\n\n![a shot](console.png) <div>block</div>';

const outcome = (changes: Partial<BoardOutcome> = {}): BoardOutcome => ({ key: 't1.1', seq: 4, kind: 'comment', at: '2026-11-27T16:15:00.000Z', revision: 2, text: '**x**', wake: false, shown: null, send: null, endedLine: null, ...changes });

function hostOf(openPath = true) {
  const opened: [string, number | undefined, string][] = [];
  const links: string[] = [];
  const asked: string[] = [];
  const host: TaskBoardHost = {
    newKey: () => '00000000-0000-4000-8000-000000000001',
    act: () => Promise.resolve({ ok: false, why: 'failed', message: 'not in this test' }),
    current: () => true,
    wakesMawsSessions: false,
    takesReopen: false,
    takesFiles: false,
    openLink: (url) => void links.push(url),
    file: (id) => (asked.push(id), Promise.resolve<AttachedFileLoad>({ ok: true, url: `blob:test/${id.slice(0, 1)}`, release: () => {} })),
    ...(openPath && { openPath: (path: string, line: number | undefined, session: string) => void opened.push([path, line, session]) }),
  };
  return { host, opened, links, asked };
}

function draw(task: BoardTask, host: TaskBoardHost) {
  const props = { memory: taskMemory(EMPTY_BOARD_MEMORY, task.id), host, current: true, set: 7, updated: false, since: 0, cannot: null, trouble: null, now: Date.parse('2026-11-28T10:00:00.000Z'), onNote: () => {}, onWake: () => {}, onAct: () => {}, onAgain: () => {}, onTag: () => {} };
  return render(<TaskCard task={task} files {...props} />);
}

const commented = (by: BoardTask['comments'][number]['by'], text: string, files: BoardFile[]) =>
  pinTask({ body: '', files: [], comments: [{ n: 1, seq: 3, by, at: '2026-11-27T16:10:00.000Z', text, outcome: by === 'human' ? 't1.1' : null, files }], outcomes: by === 'human' ? [outcome({ seq: 3, text, files })] : [] });

beforeEach(() => vi.stubGlobal('IntersectionObserver', undefined));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('an agent’s comment', () => {
  it('is Markdown: its emphasis drawn, a web link with its host, no picture placed and no frame, and its row of files as it was', async () => {
    const { host, links, asked } = hostOf();
    const view = draw(commented(AGENT, WORDS, [CONSOLE, RUN]), host);
    await act(async () => {});
    const event = view.container.querySelector('[data-task-event="agent"]')!;
    expect(event.querySelector('[data-streamdown="strong"]')!.textContent).toBe('rotated');
    expect(event.textContent).not.toContain('**');
    fireEvent.click(screen.getByRole('link', { name: 'the office' }));
    expect(links).toEqual(['https://office.example/x']);
    expect(event.querySelector('[data-link-host]')!.textContent).toBe('(office.example)');
    expect(event.querySelectorAll('[data-attached-as="placed"]')).toHaveLength(0); // no picture placed: an image naming the comment's file is a link to it
    expect(event.querySelector(`[data-attached-link="${CONSOLE.id}"]`)!.textContent).toBe('the shot');
    expect([...event.querySelectorAll('[data-attached-link]')].map((link) => link.textContent)).toEqual(['the shot', 'a shot']);
    expect(event.textContent).toContain('<div>block</div>'); // HTML is its text: no frame in a comment
    expect([...event.querySelectorAll('[data-attached-files] [data-attached-file]')].map((tile) => tile.getAttribute('data-attached-file'))).toEqual([CONSOLE.id, RUN.id]);
    expect(event.querySelectorAll('[data-attached-files] [data-attached-as="tile"]')).toHaveLength(2);
    expect(asked).toEqual([CONSOLE.id]); // the row's picture, read once for the card
  });

  it('opens its path link through the host’s openPath, for the session that wrote it', async () => {
    const { host, opened } = hostOf();
    const view = draw({ ...commented(HELPER, WORDS, [CONSOLE]), body: 'See [the plan](plan.md).' }, host);
    await act(async () => {});
    fireEvent.click(view.container.querySelector('[data-task-event="agent"] [data-chip="path"][data-path="/abs/notes.md"]')!);
    fireEvent.click(view.container.querySelector('[data-task-markdown] [data-chip="path"][data-path="plan.md"]')!);
    expect(opened).toEqual([
      ['/abs/notes.md', undefined, HELPER.session],
      ['plan.md', undefined, ASKER],
    ]);
  });

  it('opens a link naming one of its files at full size, the read the card shares with its row', async () => {
    const { host, asked, opened } = hostOf(false);
    draw(commented(AGENT, WORDS, [CONSOLE]), host);
    await act(async () => {});
    await userEvent.click(screen.getByRole('button', { name: 'the shot' }));
    await act(async () => {});
    expect(screen.getByRole('dialog').querySelector('img')!.getAttribute('src')).toBe('blob:test/1');
    expect(asked).toEqual([CONSOLE.id]);
    expect(opened).toEqual([]);
  });

  it('names the comment’s own files, not the task’s', () => {
    const { host } = hostOf(false);
    const task = { ...commented(AGENT, '[the shot](console.png)', []), files: [CONSOLE] };
    const view = draw(task, host);
    expect(screen.queryByRole('button', { name: 'the shot' })).toBeNull();
    expect(view.container.querySelector('[data-task-event="agent"] [data-link-refused]')!.textContent).toBe('the shot');
  });
});

describe('the person’s words', () => {
  it('stay plain text: a comment holding **x** is drawn as written', async () => {
    const { host } = hostOf();
    const view = draw(commented('human', '**x** and [the notes](/abs/notes.md)', []), host);
    await act(async () => {});
    const event = view.container.querySelector('[data-task-event="person"]')!;
    expect(event.textContent).toContain('**x** and [the notes](/abs/notes.md)');
    expect(event.querySelector('[data-streamdown="strong"]')).toBeNull();
    expect(event.querySelector('[data-chip="path"]')).toBeNull();
  });

  it('stay plain text in a done’s closing', async () => {
    const { host } = hostOf();
    const done = pinTask({ state: 'done', files: [], closed: { how: 'done', seq: 4, at: '2026-11-27T16:15:00.000Z', text: '**x**' }, outcomes: [outcome({ kind: 'done', text: '**x**' })] });
    const view = draw(done, host);
    await act(async () => {});
    const closing = view.container.querySelector('[data-task-closing="done"]')!;
    expect(closing.textContent).toContain('**x**');
    expect(closing.querySelector('[data-streamdown="strong"]')).toBeNull();
  });
});

it('a withdrawal’s note, its session’s, is Markdown: its path link opens through openPath', async () => {
  const { host, opened } = hostOf();
  const withdrawn = pinTask({ state: 'withdrawn', files: [], closed: { how: 'withdrawn', seq: 4, at: '2026-11-27T16:15:00.000Z', text: 'Not needed: **fixed** in [the notes](/abs/notes.md).' }, outcomes: [] });
  const view = draw(withdrawn, host);
  await act(async () => {});
  const closing = view.container.querySelector('[data-task-closing="withdrawn"]')!;
  expect(closing.querySelector('[data-streamdown="strong"]')!.textContent).toBe('fixed');
  fireEvent.click(closing.querySelector('[data-chip="path"][data-path="/abs/notes.md"]')!);
  expect(opened).toEqual([['/abs/notes.md', undefined, ASKER]]);
});
