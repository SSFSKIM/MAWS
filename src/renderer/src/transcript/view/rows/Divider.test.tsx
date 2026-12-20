import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useTranscriptStore } from '../../../stores/transcript';
import { NO_ACTIONS } from '../context';
import { cellId } from '../../model/keys';
import { BASH_RESULT, builder, tool } from '../../model/test-events';
import { renderRow, rowOf, storeWith } from './test-support';

afterEach(cleanup);

// One turn: a denied Bash call, one run Bash call, an answer.
function deniedTurn(close = true) {
  const b = builder();
  b.turn('u1');
  b.toolUse('t1', 'Bash', { command: 'rm -rf x' }, 'm1', 0);
  b.result('t1', 'Probe denial', { isError: true, denial: 'permission-rule' });
  b.toolUse('t2', 'Bash', { command: 'ls' }, 'm2', 0);
  b.result('t2', 'a', { structured: BASH_RESULT('a') });
  b.tick(64_000);
  b.text('m3', 0, 'Done.');
  if (close) b.end(['u1'], { durationMs: 134_000 });
  return b;
}

describe('divider row', () => {
  it('reads the completed copy with the turn’s caption, and a denied count linking to the denied cell', async () => {
    const store = await storeWith(deniedTurn().events);
    const divider = rowOf(store.rows(), 'divider');
    const jumpTo = vi.spyOn(useTranscriptStore.getState(), 'jumpTo');
    renderRow(divider, { storeKey: store.key });
    expect(screen.queryByRole('button', { name: /Review/ })).toBeNull();
    const toggle = screen.getByRole('button', { name: /^2m 14s · Ran a command/ }); // UX wave U2 (O-15): the denied call is no part; the word cut (T1): no "Worked for"
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(screen.getByRole('link', { name: '1 denied' }));
    expect(jumpTo).toHaveBeenCalledWith(store.key, cellId.tool(tool('t1')), { turnId: divider.turnId });
    jumpTo.mockRestore();
  });

  // The word cut (T2): a caption folded to `+N` sets the turn's lines apart, so the count is not read as one of them
  it('sets a folded caption’s count apart from the turn’s lines', async () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('e1', 'Edit', { file_path: '/p/a.ts', old_string: 'a', new_string: 'b\nc\nd\ne' });
    b.result('e1', 'done');
    for (const [id, command] of [['c1', 'ls'], ['c2', 'pwd']]) {
      b.toolUse(id, 'Bash', { command });
      b.result(id, 'ok', { structured: BASH_RESULT('ok') });
    }
    b.toolUse('g1', 'Grep', { pattern: 'TODO' });
    b.result('g1', 'a.ts:1: match');
    b.toolUse('w1', 'WebSearch', { query: 'x' });
    b.result('w1', 'found');
    b.tick(3_000);
    b.end(['u1']);
    const store = await storeWith(b.events);
    renderRow(rowOf(store.rows(), 'divider'), { storeKey: store.key });
    const line = screen.getByRole('button', { name: /^\d+s · /, expanded: false });
    expect(line.textContent).toMatch(/^\d+s · Edited a\.ts, ran 2 commands, \+2 · \+\d+( −\d+)?$/);
    expect(line.querySelector('.transcript-counts')?.textContent).toMatch(/^\+\d+/);
    expect(line.querySelector('.transcript-counts-apart')).not.toBeNull();
  });

  // fix round 1: the fold is the caption's data, so a file whose name ends like a count keeps its lines beside it
  it('keeps the lines beside a caption that only ends like a fold', async () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('e1', 'Edit', { file_path: '/p/notes, +6', old_string: 'a', new_string: 'b\nc' });
    b.result('e1', 'done');
    b.tick(3_000);
    b.end(['u1']);
    const store = await storeWith(b.events);
    renderRow(rowOf(store.rows(), 'divider'), { storeKey: store.key });
    const line = screen.getByRole('button', { name: /^\d+s · /, expanded: false });
    expect(line.textContent).toMatch(/^\d+s · Edited notes, \+6 \+\d+( −\d+)?$/);
    expect(line.querySelector('.transcript-counts-apart')).toBeNull();
  });

  it('toggles the work area: its rows join and leave the list, and aria-controls names the work area’s rows while open', async () => {
    const store = await storeWith(deniedTurn().events);
    const view = renderRow(rowOf(store.rows(), 'divider'), { storeKey: store.key });
    expect(screen.getByRole('button', { name: /^2m 14s/ }).hasAttribute('aria-controls')).toBe(false);
    const before = store.rows().length;
    fireEvent.click(screen.getByRole('button', { name: /^2m 14s/ }));
    const expanded = store.rows();
    expect(expanded.length).toBeGreaterThan(before);
    const divider = rowOf(expanded, 'divider');
    expect(divider.expanded).toBe(true);
    view.rerenderRow(divider);
    // The work area's rows by their element ids (`t` is the test's id prefix): the denied call and the run call, not
    // the answer after them; the turn's line ends the turn, under them (board ticket 789).
    const work = expanded.slice(expanded.findIndex((row) => row.kind === 'user') + 1, expanded.indexOf(divider)).filter((row) => row.kind !== 'time');
    expect(work.map((row) => row.kind)).toEqual(['cell', 'cell', 'assistant_text']);
    expect(screen.getByRole('button', { name: /^2m 14s/ }).getAttribute('aria-controls')).toBe(work.slice(0, 2).map((row) => `t-${row.id}`).join(' '));
    // W8: a fold reads closed at once and leaves the list once its rows have closed (the 150 ms close).
    fireEvent.click(screen.getByRole('button', { name: /^2m 14s/ }));
    expect(screen.getByRole('button', { name: /^2m 14s/ }).getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByRole('button', { name: /^2m 14s/ }).hasAttribute('aria-controls')).toBe(false);
    await waitFor(() => expect(store.rows()).toHaveLength(before));
  });

  // Board ticket 789: the line ends its turn, so a click opens or folds the work above it; the line asks the list to keep
  // it where it is on screen through the motion (the list's anchor: keep-in-place.test.ts, Transcript-scroll.test.tsx)
  it.each([false, true])('asks the list to keep the clicked line in place while the work above it opens or folds (folding=%s)', async (folding) => {
    const store = await storeWith(deniedTurn().events);
    if (folding) act(() => useTranscriptStore.getState().toggleTurn(store.key, rowOf(store.rows(), 'divider').turnId!));
    const keepInPlace = vi.fn();
    const line = rowOf(store.rows(), 'divider');
    renderRow(line, { storeKey: store.key, keepInPlace });
    fireEvent.click(screen.getByRole('button', { name: /^2m 14s/ }));
    expect(keepInPlace).toHaveBeenCalledOnce();
    expect(keepInPlace).toHaveBeenCalledWith(line.id, expect.any(Number));
    // the row tests share one motion (context.tsx, NO_MOTION): the fold this click started runs out here, not in the next case
    await act(() => new Promise((resolve) => setTimeout(resolve, 200))); // past the 150 ms close
  });

  it('a second click while a fold runs takes it back, and the turn stays open (W8)', async () => {
    const store = await storeWith(deniedTurn().events);
    const view = renderRow(rowOf(store.rows(), 'divider'), { storeKey: store.key });
    const toggle = () => screen.getByRole('button', { name: /^2m 14s/ });
    fireEvent.click(toggle());
    view.rerenderRow(rowOf(store.rows(), 'divider'));
    const open = store.rows().length;
    fireEvent.click(toggle());
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle());
    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    await act(() => new Promise((resolve) => setTimeout(resolve, 200))); // past the 150 ms close
    expect(store.rows()).toHaveLength(open);
  });

  it('a fold whose turn the store folded meanwhile leaves it folded (W8)', async () => {
    const store = await storeWith(deniedTurn().events);
    const view = renderRow(rowOf(store.rows(), 'divider'), { storeKey: store.key });
    const toggle = () => screen.getByRole('button', { name: /^2m 14s/ });
    const before = store.rows().length;
    fireEvent.click(toggle());
    view.rerenderRow(rowOf(store.rows(), 'divider'));
    fireEvent.click(toggle());
    // The store folds the turn itself inside the 150 ms (a working turn that finishes while the reader follows).
    act(() => useTranscriptStore.getState().toggleTurn(store.key, rowOf(store.rows(), 'divider').turnId!));
    expect(store.rows()).toHaveLength(before);
    await act(() => new Promise((resolve) => setTimeout(resolve, 200))); // past the close
    expect(rowOf(store.rows(), 'divider').expanded).toBe(false);
    expect(store.rows()).toHaveLength(before);
  });

  it('opens the turn summary popover from its trailing control', async () => {
    const store = await storeWith(deniedTurn().events);
    renderRow(rowOf(store.rows(), 'divider'), { storeKey: store.key });
    fireEvent.click(screen.getByRole('button', { name: 'Turn summary' }));
    expect(await screen.findByText(/Worked for 2m 14s on claude-test · Ran a command · 1 denied \(permission-rule\)/)).toBeDefined(); // UX wave U2: every part
    expect(screen.queryByRole('button', { name: 'Review changes' })).toBeNull();
  });

  it.each(['inline', 'summary'])('reviews the selected older turn (%s) without folding or starting a restore', async (route) => {
    const b = builder();
    for (const id of ['older', 'latest']) {
      b.turn(id);
      b.toolUse(`edit-${id}`, 'Edit', { file_path: `/p/${id}.ts`, old_string: 'a', new_string: 'b' });
      b.result(`edit-${id}`, 'done');
      b.end([id]);
    }
    const store = await storeWith(b.events);
    const divider = rowOf(store.rows(), 'divider');
    expect(divider.turnId).toBe('turn:older');
    const rewind = { canUndo: vi.fn(async () => ({ ok: true, reason: null, files: ['/p/older.ts'] })), undo: vi.fn(async () => {}) };
    const { actions } = renderRow(divider, { storeKey: store.key, rewind });
    if (route === 'summary') {
      fireEvent.click(screen.getByRole('button', { name: 'Turn summary' }));
      fireEvent.click(screen.getByRole('button', { name: 'Review changes' }));
    } else {
      fireEvent.click(screen.getByRole('button', { name: 'Review changes in 1 file' }));
    }
    expect(rowOf(store.rows(), 'divider').expanded).toBe(divider.expanded);
    expect(actions.reviewChanges).toHaveBeenCalledExactlyOnceWith('turn:older', undefined, store.key);
    expect(rewind.canUndo).not.toHaveBeenCalled();
    expect(rewind.undo).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('does not offer a dead review action on mounts without a review tool', async () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('e1', 'Edit', { file_path: '/p/a.ts', old_string: 'a', new_string: 'b' });
    b.result('e1', 'done');
    b.end(['u1']);
    const store = await storeWith(b.events);
    renderRow(rowOf(store.rows(), 'divider'), { storeKey: store.key, actions: NO_ACTIONS });
    expect(screen.queryByRole('button', { name: /Review/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Turn summary' }));
    expect(screen.queryByRole('button', { name: /Review/ })).toBeNull();
  });

  describe('while the turn works', () => {
    beforeEach(() => vi.useFakeTimers({ now: Date.parse('2026-09-28T10:00:05.000Z'), toFake: ['Date', 'setInterval', 'clearInterval'] }));
    afterEach(() => vi.useRealTimers());

    it('ticks its duration from the last event, by wall time since it arrived', async () => {
      const b = deniedTurn(false);
      const store = await storeWith(b.events);
      const divider = rowOf(store.rows(), 'divider');
      expect(divider.state).toBe('working');
      renderRow(divider, { storeKey: store.key });
      const elapsed = Date.parse(b.events.at(-1)!.at) - Date.parse(divider.startedAt); // 64.9 s of event time
      expect(screen.getByRole('button', { name: /Working for/ }).textContent).toContain(`Working for 1m ${String(Math.floor(elapsed / 1000) - 60).padStart(2, '0')}s`);
      act(() => vi.advanceTimersByTime(3000));
      expect(screen.getByRole('button', { name: /Working for/ }).textContent).toContain(`Working for 1m ${String(Math.floor(elapsed / 1000) - 57).padStart(2, '0')}s`);
    });

    // C5's liveness rule: without a live process the events are history, so nothing ticks from the wall clock.
    it('with no live process (the shell said so) stays at the last event’s time, and ticks again once live', async () => {
      const b = deniedTurn(false);
      const store = await storeWith(b.events);
      const divider = rowOf(store.rows(), 'divider');
      const elapsed = Math.floor((Date.parse(b.events.at(-1)!.at) - Date.parse(divider.startedAt)) / 1000) - 60;
      act(() => useTranscriptStore.getState().setLive(store.key, false));
      renderRow(divider, { storeKey: store.key });
      act(() => vi.advanceTimersByTime(5000));
      expect(screen.getByRole('button', { name: /Working for/ }).textContent).toContain(`Working for 1m ${String(elapsed).padStart(2, '0')}s`);
      act(() => useTranscriptStore.getState().setLive(store.key, true));
      act(() => vi.advanceTimersByTime(1000));
      expect(screen.getByRole('button', { name: /Working for/ }).textContent).toContain(`Working for 1m ${String(elapsed + 6).padStart(2, '0')}s`);
      act(() => useTranscriptStore.getState().setLive(store.key, null));
    });
  });
});

// R1: while a turn works, the most recent status line a plugin pinned reads under its divider, the label untouched.
describe('a plugin’s status line under the working divider', () => {
  const statusOf = (b: ReturnType<typeof builder>, plugin: string, text: string) => b.emit('plugin.status', { plugin, text });

  it('shows the most recent line across plugins while the turn works, clears with an empty text, and leaves the label alone', async () => {
    const b = deniedTurn(false);
    statusOf(b, 'alpha', 'indexing 3/9');
    statusOf(b, 'beta', 'watching 2 files');
    const store = await storeWith(b.events);
    const divider = rowOf(store.rows(), 'divider');
    expect(divider.state).toBe('working');
    const view = renderRow(divider, { storeKey: store.key });
    const line = () => view.container.querySelector('.transcript-plugin-status');
    expect(line()?.textContent).toBe('beta · watching 2 files');
    expect(screen.getByRole('button', { name: /Working for/ }).textContent).not.toContain('watching');
    act(() => store.push([{ ...b.events.at(-1)!, id: 'clear-beta' as never, text: '' } as never]));
    expect(line()?.textContent).toBe('alpha · indexing 3/9');
    act(() => store.push([{ ...b.events.at(-2)!, id: 'clear-alpha' as never, text: '' } as never]));
    expect(line()).toBeNull();
  });

  it('shows nothing under a completed turn’s divider', async () => {
    const b = deniedTurn(true);
    statusOf(b, 'alpha', 'idle');
    const store = await storeWith(b.events);
    const view = renderRow(rowOf(store.rows(), 'divider'), { storeKey: store.key });
    expect(view.container.querySelector('.transcript-plugin-status')).toBeNull();
  });
});
