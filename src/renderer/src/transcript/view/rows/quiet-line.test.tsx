// Board ticket 852: the bordered tool card retired. Every call that stands alone is the quiet line a run uses, with what
// the card showed at rest under it: an image result keeps its thumbnail, a denied call is the turn line's jump target, and
// a call keeps its open state, its focus and its status while it changes from one presentation to another.
// Every text is invented.
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { JournalRow } from '@shared/wire/journal';
import { loadUxwaveJournal } from '../../../../../../test/support/fixtures';
import { useAttention } from '../../../stores/attention';
import { useTranscriptStore } from '../../../stores/transcript';
import { item } from '../../../../../../test/support/builders';
import { sessionOfStoreKey } from '../context';
import { journalToEvents } from '../../dev/journal';
import { cellId } from '../../model/keys';
import type { Row } from '../../model/rows';
import { BASH_RESULT, builder, tool } from '../../model/test-events';
import type { TranscriptSource } from '../../source/types';
import { Transcript } from '../Transcript';
import { renderRow, rowOf, storeWith } from './test-support';

const JS = 'mcp__plugin_cua_cua_repl__js';
const PANE = 'mcp__maws__show_pane'; // obs23: a call that never joins a run, now that a js call does
const IMAGE = [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }];

afterEach(() => {
  cleanup();
  useTranscriptStore.setState({ entries: {} });
});

// The store over the events, its first turn's work open (a closed turn folds it)
async function opened(events: SessionEvent[]) {
  const store = await storeWith(events);
  const first = useTranscriptStore.getState().entries[store.key].state.order[0];
  if (!store.rows().some((row) => row.kind === 'cell')) act(() => useTranscriptStore.getState().toggleTurn(store.key, first));
  return store;
}
const cells = (rows: Row[]) => rows.filter((row): row is Extract<Row, { kind: 'cell' }> => row.kind === 'cell');
const cellRow = (rows: Row[], call: string) => cells(rows).find((row) => row.toolUseId === call)!;

// One finished turn holding every case of the ticket's table that a closed turn can hold.
function everyCase() {
  const b = builder('2026-11-20T10:00:00.000Z');
  b.turn('u1', 'Tidy the notes');
  b.toolUse('fail', 'Bash', { command: 'cat notes/missing.txt' }, 'm1', 0);
  b.result('fail', 'cat: notes/missing.txt: No such file or directory\nexit status 1', { isError: true });
  b.text('m2', 0, 'That file is gone.');
  b.toolUse('deny', 'Bash', { command: 'rm -rf notes' }, 'm3', 0);
  b.result('deny', 'Refused by an invented rule.', { isError: true, denial: 'permission-rule' });
  b.toolUse('js', JS, { code: "await page.goto('http://127.0.0.1:17391/')" }, 'm4', 0);
  b.result('js', 'ok');
  b.toolUse('shot', 'Read', { file_path: '/notes/shot.png' }, 'm5', 0);
  b.result('shot', IMAGE as never, { structured: { isImage: true } });
  b.toolUse('one', 'Bash', { command: 'ls notes', description: 'List the notes' }, 'm6', 0);
  b.result('one', 'alpha.txt', { structured: BASH_RESULT('alpha.txt') });
  b.text('m7', 0, 'Listed.');
  b.toolUse('r1', 'Read', { file_path: '/notes/alpha.txt' }, 'm8', 0);
  b.result('r1', 'alpha');
  b.toolUse('r2', 'Read', { file_path: '/notes/beta.txt' }, 'm8', 1);
  b.result('r2', 'beta');
  b.text('m9', 0, 'Done.');
  b.end(['u1']);
  return b.events;
}

describe('each case of the table, as a line', () => {
  it('an image result: its thumbnail under the line at rest, gone while the line is open', async () => {
    const store = await opened(everyCase());
    const view = renderRow(cellRow(store.rows(), 'shot'), { storeKey: store.key });
    const thumb = () => view.container.querySelector<HTMLImageElement>('[data-cell-id] > img.transcript-cell-thumb');
    expect(thumb()?.getAttribute('src')).toBe('data:image/png;base64,AAAA');
    fireEvent.click(view.container.querySelector('.transcript-cell-line')!);
    view.rerenderRow(cellRow(store.rows(), 'shot'));
    expect(thumb()).toBeNull();
    expect(view.container.querySelector('.transcript-cell-detail img.transcript-detail-image')).not.toBeNull();
  });
});

// The turn line's "N denied" lands on the denied call itself, which takes focus.
it('the denied call is still the jump target, and takes focus; a run of one’s line takes it', async () => {
  const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!;
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) { return this.hasAttribute('data-transcript-scroller') ? 4000 : this.hasAttribute('data-index') ? 40 : 0; },
  });
  try {
    const source: TranscriptSource = { key: 'quiet-line-jump', subscribe: () => () => {}, snapshot: () => Promise.resolve(everyCase()) };
    render(<Transcript source={source} variant="session" browserActivity={false} />);
    await waitFor(() => expect(useTranscriptStore.getState().entries[source.key!]?.phase).toBe('live'));
    const target = cellId.tool(tool('deny'));
    act(() => useTranscriptStore.getState().jumpTo(source.key!, target));
    await waitFor(() => expect(document.activeElement?.getAttribute('data-cell-id')).toBe(target));
    expect(document.activeElement?.hasAttribute('data-standalone')).toBe(true);
    // and a jump to a run of one's call lands on its one line, as a jump to any lone call does
    const lone = cellId.tool(tool('one'));
    act(() => useTranscriptStore.getState().jumpTo(source.key!, lone));
    const line = () => document.querySelector(`[data-cell-id="${lone}"][data-run-of-one] > .transcript-cell-line`);
    await waitFor(() => expect(document.activeElement).toBe(line()));
  } finally {
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offsetHeight);
  }
});

// The fix wave of 2026-11-24 (the medium review of the branch). Each case failed before its fix.
describe('the fix wave', () => {
  // (1) A call that stands alone while it runs (a non-groupable call follows it in the same message) is drawn as its run
  // of one; when its result fails it is drawn as its own failed line. One disclosure across the change: opened, it stays
  // open, and the button that held the keyboard is the same element, still holding it.
  it('a lone call opened while it runs keeps its detail open and its focus when its result fails', async () => {
    const b = builder('2026-11-20T10:00:00.000Z');
    b.turn('u1', 'Build, then look');
    b.toolUse('mk', 'Bash', { command: 'make', description: 'Build the app' }, 'm1', 0);
    b.toolUse('pane', PANE, { pane: 'browser' }, 'm1', 1);
    const store = await opened(b.events);
    const row = () => cellRow(store.rows(), 'mk');
    expect(row().status).toBe('running');
    const view = renderRow(row(), { storeKey: store.key });
    const button = () => view.container.querySelector<HTMLElement>(`[data-cell-id="${cellId.tool(tool('mk'))}"] button[aria-expanded]`)!;
    const first = button();
    fireEvent.click(first);
    view.rerenderRow(row());
    act(() => button().focus());
    expect([button().getAttribute('aria-expanded'), document.activeElement === button()]).toEqual(['true', true]);
    const sent = b.events.length;
    b.result('mk', 'make: *** [all] Error 2', { isError: true });
    act(() => store.push(b.events.slice(sent)));
    expect(row().status).toBe('error');
    view.rerenderRow(row());
    expect(button()).toBe(first); // the same element: the change of presentation remounted nothing
    expect([button().getAttribute('aria-expanded'), document.activeElement === button()]).toEqual(['true', true]);
    expect(view.container.querySelector('.transcript-cell-detail')).not.toBeNull();
  });

  // (4) A lone call keeps the status cue on its one line: a call the engine moved to the background reads its moved
  // label with its running ring, then none once its task ends; a stopped call with no description reads its stopped label
  // with its stop mark, not the run's count of a stopped step.
  it('a lone call moved to the background keeps its status on its line, running and done', async () => {
    for (const [seq, status] of [[50, 'running'], [204, 'done']] as const) {
      const store = await storeWith(journalToEvents(loadUxwaveJournal('u4p1-a-seeded-1').filter((row: JournalRow) => row.seq <= seq)));
      useTranscriptStore.getState().expandAll(store.key);
      const row = cellRow(store.rows(), 'toolu_01UK719ATPuRjLtWeTEn9rZ1');
      const view = renderRow(row, { storeKey: store.key });
      const cell = view.container.querySelector<HTMLElement>('[data-cell-id]')!;
      expect([cell.dataset.status, cell.querySelector('button')?.textContent]).toEqual([status, expect.stringMatching(/^Moved node wait\.cjs a1 40 to the background after /)]);
      cleanup();
    }
  });

  it('a lone stopped call with no description reads “Stopped a command” with its stop mark', async () => {
    const b = builder('2026-11-20T10:00:00.000Z');
    b.turn('u1', 'Deploy');
    b.toolUse('dep', 'Bash', { command: './deploy.sh production' });
    b.end(['u1'], { isError: true, result: 'error_during_execution', terminalReason: 'aborted_tools' });
    const store = await opened(b.events);
    const row = cellRow(store.rows(), 'dep');
    expect([row.kind, row.status]).toEqual(['cell', 'stopped']);
    const cell = renderRow(row, { storeKey: store.key }).container.querySelector<HTMLElement>('[data-cell-id]')!;
    expect([cell.dataset.status, cell.querySelector('button')?.textContent]).toEqual(['stopped', 'Stopped a command']);
  });
});

// The last fix round of 2026-11-24 (the medium review of the fix wave). Each case failed before its fix.
describe('the last fix round', () => {
  // (1) A run opened while it stands (one call, its turn still open) stays open once following text unwraps it into its
  // call's one line: one disclosure key for both presentations.
  it('a live one-call run opened stays open when following text unwraps it', async () => {
    const b = builder('2026-11-20T10:00:00.000Z');
    b.turn('u1', 'List the notes');
    b.toolUse('ls', 'Bash', { command: 'ls notes', description: 'List the notes' }, 'm1', 0);
    b.result('ls', 'alpha.txt', { structured: BASH_RESULT('alpha.txt') });
    const store = await storeWith(b.events); // the turn still open: its work in sight, the call in its run
    const run = rowOf(store.rows(), 'group');
    act(() => useTranscriptStore.getState().toggleGroup(store.key, run.id));
    expect(rowOf(store.rows(), 'group').expanded).toBe(true);
    const sent = b.events.length;
    b.text('m2', 0, 'Listed.');
    act(() => store.push(b.events.slice(sent)));
    expect(cellRow(store.rows(), 'ls').runExpanded).toBe(true);
    const view = renderRow(cellRow(store.rows(), 'ls'), { storeKey: store.key });
    expect(view.container.querySelector('[data-cell-id] > .transcript-cell-line')?.getAttribute('aria-expanded')).toBe('true');
  });

  // (2) Decision 21: a foreground call left alone while its turn runs, held by a permission request that names no call of
  // the turn, is not running: its line reads what it is to do with no running ring, as its run's line did. A call in the
  // background (it has its result and still runs) is not held.
  it('a lone call held by a permission for no call of its turn reads as held, not running', async () => {
    const b = builder('2026-11-20T10:00:00.000Z');
    b.turn('u1', 'Build, then look');
    b.toolUse('mk', 'Bash', { command: 'make' }, 'm1', 0);
    b.toolUse('pane', PANE, { pane: 'browser' }, 'm1', 1);
    const store = await opened(b.events);
    const session = sessionOfStoreKey(store.key)!;
    const draw = () => renderRow(cellRow(store.rows(), 'mk'), { storeKey: store.key }).container.querySelector<HTMLElement>(`[data-cell-id="${cellId.tool(tool('mk'))}"]`)!;
    const free = draw();
    expect([free.dataset.status, free.hasAttribute('data-held'), free.querySelector('button')?.textContent]).toEqual(['running', false, 'Running make']);
    cleanup();
    const terminal = item(session, 'permission', '2026-11-20T10:00:09.000Z', { request: { requestId: 'req-term' as never, toolUseId: 'toolu_terminal' as never, taskId: null, agentId: null } });
    act(() => useAttention.setState({ bySession: new Map([[session, [terminal]]]) }));
    try {
      const held = draw();
      expect([held.hasAttribute('data-held'), held.querySelector('button')?.textContent]).toEqual([true, 'Run make']); // what it is to do: neither running nor done
      expect(style.textContent).toContain('.transcript-cell[data-held] > .transcript-cell-line::before { content: \'\'; border: 0;'); // no ring in its slot
    } finally {
      act(() => useAttention.setState({ bySession: new Map() }));
    }
  });

  // (3) U2a §B counts only a run's finished edits: a lone edit whose result is not in shows no line counts.
  it('a lone edit shows its line counts only once its result is in', async () => {
    const b = builder('2026-11-20T10:00:00.000Z');
    b.turn('u1', 'Fix the typo');
    b.toolUse('ed', 'Edit', { file_path: '/p/notes.md', old_string: 'teh', new_string: 'the' }, 'm1', 0);
    b.toolUse('pane', PANE, { pane: 'browser' }, 'm1', 1);
    const store = await opened(b.events);
    const counts = () => renderRow(cellRow(store.rows(), 'ed'), { storeKey: store.key }).container.querySelector('[data-cell-id] .transcript-counts');
    expect(cellRow(store.rows(), 'ed').status).toBe('running');
    expect(counts()).toBeNull();
    cleanup();
    const sent = b.events.length;
    b.result('ed', 'The file /p/notes.md has been updated.', { structured: { filePath: '/p/notes.md', structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-teh', '+the'] }] } });
    act(() => store.push(b.events.slice(sent)));
    expect(counts()?.textContent).toBe('+1 −1');
  });
});
