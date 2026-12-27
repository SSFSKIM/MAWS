import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useTranscriptStore } from '../../../stores/transcript';
import { registerAction } from '../../../keymap/actions-runtime'; // W13
import { ENGINE_COMPAT_NOTICE_KEY, ENGINE_MOD_FLOOR_NOTICE_KEY, ENGINE_SHEET_FLOOR_NOTICE_KEY } from '@shared/engine/compat-notice'; // W13; board tickets 1115 and 1114
import { loadEventFixture } from '../../../../../../test/support/fixtures';
import { api, BASH_RESULT, builder } from '../../model/test-events';
import type { Row } from '../../model/rows';
import { renderRow, rowOf, storeWith } from './test-support';

afterEach(cleanup);

// W13: the engine host's notice that a Claude Code newer than tested sent what MAWS did not understand; board ticket 1115:
// and its notice that Claude Code is too old for the built-in mod; board ticket 1114: or for the question sheet
describe('engine compatibility notice row (W13)', () => {
  it('reads as a notice and opens Settings › Engine; any other notice offers nothing', async () => {
    const text = 'Claude Code 2.1.287 is newer than the version MAWS was verified against (2.1.283); some events were not understood';
    const b = builder();
    b.turn('u1', 'hello');
    b.emit('notice.posted', { level: 'warning', text, key: ENGINE_COMPAT_NOTICE_KEY });
    b.emit('notice.posted', { level: 'warning', text: 'Something else', key: 'gateway:mismatch' });
    b.emit('notice.posted', { level: 'warning', text: 'Too old', key: ENGINE_MOD_FLOOR_NOTICE_KEY });
    b.emit('notice.posted', { level: 'warning', text: 'Too old for the sheet', key: ENGINE_SHEET_FLOOR_NOTICE_KEY });
    const store = await storeWith(b.events);
    const [compat, other, floor, sheetFloor] = store.rows().filter((row): row is Extract<Row, { kind: 'error' }> => row.kind === 'error' && row.scope === 'notice');
    expect(compat).toMatchObject({ severity: 'notice', text, action: 'engine_settings' });
    expect(other!.action).toBeUndefined();
    expect(floor).toMatchObject({ severity: 'notice', text: 'Too old', action: 'engine_settings' });
    expect(sheetFloor).toMatchObject({ severity: 'notice', text: 'Too old for the sheet', action: 'engine_settings' });
    const opened = vi.fn();
    const off = registerAction('settings.open', opened);
    try {
      renderRow(compat!, { storeKey: store.key });
      fireEvent.click(screen.getByRole('button', { name: 'Settings › Engine' }));
      expect(opened).toHaveBeenCalledExactlyOnceWith(0); // the Engine section's place in the Settings index
    } finally {
      off();
    }
  });
});

describe('hook notice row (W1)', () => {
  // After a reload the notice comes from disk (C4's backfill: the blocked prompt's `informational` record as its own
  // turn, the prompt from "Original prompt:"), and Edit prompt hands that prompt back.
  it('reloaded from disk, a blocked prompt’s notice offers Edit prompt with the prompt the hook blocked', async () => {
    const store = await storeWith(loadEventFixture('hooks-blocking-disk'));
    const notice = store.rows().find((row): row is Extract<Row, { kind: 'error' }> => row.kind === 'error' && row.action === 'edit_prompt')!;
    const { actions, container } = renderRow(notice, { storeKey: store.key });
    expect(container.textContent).toContain('A hook blocked your prompt · BLOCKED_BY_TEST_HOOK');
    fireEvent.click(screen.getByRole('button', { name: 'Edit prompt' }));
    expect(actions.editPrompt).toHaveBeenCalledWith(expect.objectContaining({ kind: 'user', messageUuid: 'f2dd3a2b-d9d4-488b-b222-3498876dab20', text: 'BLOCKME please reply TWO' }));
  });
});

describe('thinking row', () => {
  // UX wave U2 (O-27; the owner's answer "The label only"): the live label reads the tier, never the summary's text
  it('reads the live label while it streams and its buffer behind the chevron, then Thought for {t}, and discloses its text', async () => {
    const b = builder();
    b.turn('u1');
    const delta = (text: string) =>
      b.emit('assistant.block.delta', { apiMessageId: api('m1'), blockIndex: 0, blockType: 'thinking', textDelta: null, thinkingDelta: text, inputJsonDelta: null, userMessageUuid: null });
    delta('Checking');
    const store = await storeWith(b.events);
    const live = rowOf(store.rows(), 'thinking');
    const view = renderRow(live, { storeKey: store.key });
    const toggle = screen.getByRole('button', { name: /^Thinking · \d+s$/ });
    expect(toggle.textContent).not.toContain('Checking');
    fireEvent.click(toggle);
    act(() => store.push([delta(' the path')]));
    expect(screen.getByRole('button', { name: /^Thinking · \d+s$/, expanded: true })).toBeTruthy();
    expect(view.container.querySelector('.transcript-thinking-text')?.textContent).toBe('Checking the path');
    b.tick(8000);
    b.thinking('m1', 0, 'Checking the path.');
    act(() => store.push([b.events.at(-1)!]));
    view.rerenderRow(rowOf(store.rows(), 'thinking'));
    expect(screen.getByRole('button', { name: 'Thought for 8s' }).getAttribute('aria-expanded')).toBe('true'); // the disclosure survived
    expect(view.container.textContent).toContain('Checking the path.');
  });
});

// W8 (T1): the CLI's words and colour while the block streams, under Codex's shimmer.
describe('live thinking label', () => {
  beforeEach(() => vi.useFakeTimers({ now: Date.parse('2026-09-28T10:00:05.000Z'), toFake: ['Date', 'setInterval', 'clearInterval'] }));
  afterEach(() => vi.useRealTimers());

  const streaming = () => {
    const b = builder();
    b.turn('u1');
    const delta = (text: string) =>
      b.emit('assistant.block.delta', { apiMessageId: api('m1'), blockIndex: 0, blockType: 'thinking', textDelta: null, thinkingDelta: text, inputJsonDelta: null, userMessageUuid: null });
    delta(''); // With no readable text, the generic label still owns the clock and warmth.
    return { b, delta };
  };
  const shimmer = () => document.querySelector<HTMLElement>('[data-shimmer]')!;

  // the word cut (T37): no effort, the model chip's
  it('reads the tier and the time the block has run, ticking once a second, and warms from 10 s', async () => {
    const store = await storeWith(streaming().b.events);
    renderRow(rowOf(store.rows(), 'thinking'), { storeKey: store.key });
    expect(shimmer().textContent).toBe('Thinking · 0s');
    expect(screen.queryByRole('button')).toBeNull();
    expect(shimmer().dataset.warmth).toBe('0');
    act(() => vi.advanceTimersByTime(12_000));
    expect(shimmer().textContent).toBe('Still thinking · 12s');
    expect(shimmer().dataset.warmth).toBe('0.25');
    expect(shimmer().style.getPropertyValue('--thinking-warmth')).toBe('25%');
    act(() => vi.advanceTimersByTime(36_000));
    expect(shimmer().textContent).toBe('Deep in thought · 48s');
    expect(shimmer().dataset.warmth).toBe('1');
  });

  it('without a live process follows the events, not the clock', async () => {
    const { b, delta } = streaming();
    const store = await storeWith(b.events);
    useTranscriptStore.getState().setLive(store.key, false);
    renderRow(rowOf(store.rows(), 'thinking'), { storeKey: store.key });
    act(() => vi.advanceTimersByTime(30_000));
    expect(shimmer().textContent).toBe('Thinking · 0s');
    b.tick(21_000);
    act(() => store.push([delta('')]));
    expect(shimmer().textContent).toBe('Thinking more · 21s');
  });
});

describe('group and cell disclosure', () => {
  // UX wave U2 (O-29): the run folds; opened, each call is its own row and discloses only itself
  it('folds the run onto one line, opens it onto each call’s row, and discloses only the chosen cell through the store', async () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'Bash', { command: 'ls' }, 'm1', 0);
    b.result('t1', 'a.txt', { structured: BASH_RESULT('a.txt') });
    b.toolUse('t2', 'Bash', { command: 'pwd' }, 'm1', 1);
    b.result('t2', '/x', { structured: BASH_RESULT('/x') });
    const store = await storeWith(b.events);
    const group = rowOf(store.rows(), 'group');
    const view = renderRow(group, { storeKey: store.key });
    expect(view.container.querySelector('[data-cell-count]')?.getAttribute('data-cell-count')).toBe('2');
    expect(view.container.querySelectorAll('[data-cell-id]')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: /^Ran ls\s*, ran pwd$/, expanded: false }));
    view.rerenderRow(rowOf(store.rows(), 'group'));
    expect(screen.getByRole('button', { name: /^Ran ls\s*, ran pwd$/, expanded: true })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /^Ran (ls|pwd)$/, expanded: false }).map((button) => button.textContent)).toEqual(['Ran ls', 'Ran pwd']);
    const cells = view.container.querySelectorAll('[data-cell-id]');
    expect(Array.from(cells, (cell) => cell.getAttribute('data-cell-id'))).toEqual(['cell:t1', 'cell:t2']);
    expect(view.container.textContent).not.toContain('a.txt');
    expect(view.container.textContent).not.toContain('/x');
    fireEvent.click(cells[0].querySelector('button')!);
    view.rerenderRow(rowOf(store.rows(), 'group'));
    expect(view.container.querySelector('[data-cell-id="cell:t1"][data-expanded]')?.textContent).toContain('a.txt');
    expect(view.container.querySelector('[data-cell-id="cell:t2"][data-expanded]')).toBeNull();
    expect(view.container.textContent).not.toContain('/x');
  });
});
