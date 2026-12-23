// An agent's words on a card (the Task Board's B7c, MAWS issue 1055, its ruler's ruling B): an agent's comment is drawn as
// the card's Markdown with that entry's own files: a link naming one of them is a link to it, and a web link shows its
// host; no picture is placed in it and no frame drawn, and the entry's row of files is as it was. The person's own words,
// typed in the card's plain field, stay plain text.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttachedFileLoad } from '@shared/attached-files/host';
import type { BoardFile, BoardOutcome, BoardTask } from '@shared/task-board/model';
import type { TaskBoardHost } from './host';
import { EMPTY_BOARD_MEMORY, taskMemory } from './memory';
import { TaskCard } from './TaskCard';
import { pinTask } from './test-support/pin';

const CONSOLE: BoardFile = { id: '1'.repeat(64), name: 'console.png', kind: 'image/png', bytes: 445 };
const RUN: BoardFile = { id: '3'.repeat(64), name: 'run.webm', kind: 'video/webm', bytes: 6786 };
const AGENT = { session: '5eed0000-0000-4000-8000-0000000000a1', alias: 'importer', agent: null };
const WORDS = 'Done: **rotated**. See [the notes](/abs/notes.md), [the shot](console.png) and [the office](https://office.example/x).\n\n![a shot](console.png) <div>block</div>';

const outcome = (changes: Partial<BoardOutcome> = {}): BoardOutcome => ({ key: 't1.1', seq: 4, kind: 'comment', at: '2026-11-27T16:15:00.000Z', revision: 2, text: '**x**', wake: false, shown: null, send: null, endedLine: null, ...changes });

function hostOf() {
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
    openPath: () => {},
  };
  return { host, links, asked };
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
});
