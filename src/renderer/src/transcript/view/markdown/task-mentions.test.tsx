// A task's number in the assistant's words (./task-mentions.tsx): a link where the board holds the task, its text
// everywhere else, and nothing of the Markdown made again when the board is read.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Row } from '../../model/rows';
import { at } from '../../../../../../test/support/machine';
import { NO_ACTIONS, TranscriptProvider, useTranscriptContext, type TranscriptActions } from '../context';
import { renderRow, spyActions } from '../rows/test-support';
import { Markdown } from './Markdown';
import { linkBoardTasks, TaskMentions } from './task-mentions';

const SESSION = at('app-mentions');
let titles: Map<string, string>;
const listeners = new Set<() => void>();
const board = (tasks: Record<string, string>) => act(() => {
  titles = new Map(Object.entries(tasks));
  for (const listener of [...listeners]) listener();
});

beforeEach(() => {
  titles = new Map([['t163', 'Rotate the key'], ['t164', 'Renew the certificate']]);
  linkBoardTasks({ titleOf: (task, session) => (session === SESSION ? (titles.get(task) ?? null) : null), subscribe: (listener) => (listeners.add(listener), () => void listeners.delete(listener)) });
});
afterEach(() => {
  cleanup();
  linkBoardTasks(null);
  expect(listeners.size).toBe(0);
});

function draw(markdown: string, { live = false, actions = { ...NO_ACTIONS, openTaskBoard: vi.fn() } as TranscriptActions, storeKey = SESSION as string } = {}) {
  function Surface() {
    const context = useTranscriptContext();
    return <TranscriptProvider value={{ ...context, actions, storeKey }}><TaskMentions><Markdown markdown={markdown} live={live} /></TaskMentions></TranscriptProvider>;
  }
  return { ...render(<Surface />), actions };
}
const links = () => screen.queryAllByRole('link').filter((link) => link.dataset.chip === 'task').map((link) => link.textContent);

describe('which numbers are links', () => {
  it.each([
    ['See t163 and t164.', ['t163', 't164']],
    ['Waiting on ***t164***, **t163** and _t164_', ['t164', 't163', 't164']],
    ['(t164), “t163”, t164: done; t163’s owner, t164?', ['t164', 't163', 't164', 't163', 't164']],
    ['t164를 확인해 주세요. t163은 끝났습니다.', ['t164', 't163']],
    ['| Task | State |\n| --- | --- |\n| t164 | a |\n| a | t163 |', ['t164', 't163']],
    ['- t163\n- t164\n\n# t164', ['t163', 't164', 't164']],
  ])('%s', (markdown, expected) => {
    draw(markdown);
    expect(links()).toEqual(expected);
  });

  it.each([
    'No such task: t999, t0, t0164, T164.',
    'Inline `t164` and `run t164 now`.',
    '```\nt164\n```',
    '[about t164](https://example.com/t164) https://example.com/t164 [t164](notes.md)',
    'src/t164 t164/notes ./t164 ~/t164 C:\\\\t164 docs/t164/x',
    't164.md notes.t164 t164-fix fix-t164 my_t164 t164_x report-t164.txt',
    '--task=t164 #t164 @t164 t164@host t164:12 t164.2 at164 t164b',
    '**t164**.md and src/**t164** and `src/`t164',
    '$$t164$$',
  ])('none in: %s', (markdown) => {
    draw(markdown);
    expect(links()).toEqual([]);
  });

  it('leaves the words of the text as they were', () => {
    const text = 'Before t164, ***t163*** and t999 after.';
    linkBoardTasks(null);
    const plain = render(<Markdown markdown={text} live={false} />).container.textContent;
    const { container } = draw(text);
    expect(container.textContent).toBe(plain);
  });

  it('links nothing for a session of another board, nor where nothing opens a board', () => {
    draw('t164', { storeKey: 'OtherMachineRef0000000/app-x' });
    draw('t164', { actions: NO_ACTIONS });
    expect(links()).toEqual([]);
  });
});

describe('the link', () => {
  it('is named by its number and title, takes the keyboard, and opens the task', () => {
    const { actions } = draw('See t164.');
    const link = screen.getByRole('link', { name: 'Open t164: Renew the certificate' });
    expect(link.tabIndex).toBe(0);
    fireEvent.click(link);
    fireEvent.keyDown(link, { key: 'Enter' });
    fireEvent.keyDown(link, { key: ' ' });
    expect(vi.mocked(actions.openTaskBoard).mock.calls).toEqual([['t164'], ['t164'], ['t164']]);
  });

  it('a number drawn before the board is read becomes a link when it is, its text node kept and nothing parsed again', () => {
    titles = new Map();
    const { container } = draw('See t164 now.');
    expect(links()).toEqual([]);
    const paragraph = container.querySelector('p')!;
    const text = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
    const nodes: Node[] = [];
    while (text.nextNode()) nodes.push(text.currentNode);
    const touched: MutationRecord[] = [];
    const observer = new MutationObserver((records) => touched.push(...records));
    observer.observe(container, { childList: true, characterData: true, subtree: true });
    board({ t164: 'Renew the certificate' });
    touched.push(...observer.takeRecords());
    observer.disconnect();
    expect(links()).toEqual(['t164']);
    expect(touched).toEqual([]); // attributes alone: a selection and find's marks stand
    expect(nodes.every((node) => container.contains(node))).toBe(true);
    board({});
    expect(links()).toEqual([]);
  });

  it('links in a streaming text too', () => {
    draw('Now t164 is', { live: true });
    expect(links()).toEqual(['t164']);
  });
});

describe('whose words', () => {
  const base = { id: 'r1', turnId: null, messageUuid: null, at: '2026-12-01T10:00:00.000Z' } as unknown as Row;
  const row = (over: Record<string, unknown>) => ({ ...base, ...over }) as unknown as Row;
  const shown = (r: Row) => renderRow(r, { storeKey: SESSION, actions: spyActions() });

  it('an assistant’s answer, its messages to the person and a message it sent', () => {
    shown(row({ kind: 'assistant_text', markdown: 'Asked in t164.', live: false, phase: 'answer' }));
    shown(row({ kind: 'assistant_text', markdown: 'Done. <message>Please do **t163**.</message>', live: false, phase: 'answer' }));
    shown(row({ kind: 'to_human', toolUseId: 'toolu_1', text: 'And t164.', pending: false }));
    expect(links()).toEqual(['t164', 't163', 't164']);
  });

  it('never the person’s own', () => {
    shown(row({ kind: 'user', text: 'What is t164?', attachments: [], placeholders: [], lines: 1, editable: false, steer: false, dropped: false }));
    expect(screen.getByText(/What is t164/)).toBeTruthy();
    expect(links()).toEqual([]);
  });
});
