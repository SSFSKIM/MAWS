// UX wave U3b, landing 2 (M10; docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, decisions 31 to 34,
// card 1's place A, Interfaces §K's bar and §L's words; the unit halves of acceptance 16 and 17): the find bar over a
// mounted session transcript. Its chunk loads at the first ⌘F or ⌘G and not before; ⌘F opens the bar with the caret in
// its field, or selects its text when open; the count reads its numbers and says its words to a screen reader; Enter and
// ⇧Enter step, but not while an input method composes; Esc stops a walk of earlier messages, then closes the bar and gives
// the keyboard back; ⌘G on a closed bar opens it on its last query without taking the keyboard; the button for earlier
// messages follows the pager at once; the bar's height is the list's top inset while it is open; and the marks are
// registered by the rows the list mounts. happy-dom has no layout and no `CSS.highlights`: the registry is a fake
// installed before the chunk loads, and where a mark paints is the scenes' (M11).
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { createRef } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createStore } from 'zustand/vanilla';
import type { SessionEvent } from '@shared/graph/events';
import { useTranscriptStore } from '../../../stores/transcript';
import { builder, uuid } from '../../model/test-events';
import type { OlderPagesState, TranscriptSource } from '../../source/types';
import { paneControlsIn, type PaneControls } from '../pane-controls';
import { Transcript, type TranscriptListHandle } from '../Transcript';
import { drawnText } from './test-support';

const chunk = vi.hoisted(() => ({ loads: 0 }));
vi.mock('./index', async (importOriginal) => {
  chunk.loads += 1;
  return importOriginal();
});

class FakeHighlight extends Set<Range> {
  priority = 0;
}
const highlights = new Map<string, FakeHighlight>();
const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!;
const rect = Object.getOwnPropertyDescriptor(Element.prototype, 'getBoundingClientRect')!;
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      if (this.hasAttribute('data-transcript-scroller')) return 2000;
      if (this.hasAttribute('data-index')) return 40;
      return 0;
    },
  });
  // the bar's box, 8 px under the pane's top and 44 px tall; everything else at the origin
  Object.defineProperty(Element.prototype, 'getBoundingClientRect', {
    configurable: true,
    value(this: Element) {
      const bottom = this.hasAttribute('data-transcript-find') ? 52 : 0;
      return { top: bottom === 0 ? 0 : 8, bottom, left: 0, right: 0, width: 0, height: bottom === 0 ? 0 : 44, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    },
  });
  vi.stubGlobal('Highlight', FakeHighlight);
  const css = CSS; // happy-dom's, which has no `highlights`
  vi.stubGlobal('CSS', { escape: (value: string) => css.escape(value), supports: (...args: [string, string?]) => css.supports(...(args as [string, string])), highlights });
});
afterAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offsetHeight);
  Object.defineProperty(Element.prototype, 'getBoundingClientRect', rect);
  vi.unstubAllGlobals();
});
afterEach(() => {
  cleanup();
  highlights.clear();
  for (const key of Object.keys(useTranscriptStore.getState().entries)) useTranscriptStore.getState().drop(key);
});

function threeTurns(): SessionEvent[] {
  const b = builder();
  b.turn('u1', 'prompt one');
  b.text('m1', 0, 'The gauge reads north.');
  b.end(['u1']);
  b.turn('u2', 'prompt two');
  b.text('m2', 0, 'A gauge, and another gauge.');
  b.end(['u2']);
  b.turn('u3', 'prompt three');
  b.text('m3', 0, 'Last gauge here.');
  b.end(['u3']);
  return b.events;
}

let keys = 0;
async function mounted(options: { older?: boolean } = {}) {
  const events = threeTurns();
  const pager = createStore<OlderPagesState>(() => ({ more: true, loadingOlder: false, olderFailed: null, revision: 0 }));
  const loadOlder = vi.fn(() => pager.setState({ loadingOlder: true }));
  const source: TranscriptSource = {
    key: `find-bar-${++keys}`,
    subscribe: () => () => {},
    snapshot: () => Promise.resolve(events),
    ...(options.older === true && { older: { state: pager, loadOlder } }),
  };
  const pane = document.body.appendChild(document.createElement('div'));
  const composer = pane.appendChild(document.createElement('textarea'));
  const handle = createRef<TranscriptListHandle>();
  render(<Transcript source={source} variant="session" navigationKeys handle={handle} />, { container: pane.appendChild(document.createElement('div')) });
  await waitFor(() => expect(useTranscriptStore.getState().entries[source.key!]?.phase).toBe('live'));
  const controls = paneControlsIn(pane) as PaneControls;
  return { pane, composer, handle, controls, find: controls.find!, pager, loadOlder };
}

const bar = () => document.querySelector<HTMLElement>('[data-transcript-find]');
const field = () => bar()!.querySelector<HTMLInputElement>('input')!;
const count = () => bar()!.querySelector<HTMLElement>('[role="status"]')!;
const shown = () => [...count().childNodes].filter((node) => !(node instanceof Element && node.classList.contains('sr-only'))).map((node) => node.textContent).join('');
const spoken = () => count().querySelector('.sr-only')?.textContent ?? shown();
// The file's first open imports find's chunk (find-host.tsx), whose transform under the React Compiler on a loaded
// runner can pass waitFor's one-second default (a hosted unit shard, 2026-12-04); later opens find it loaded.
async function opened(find: PaneControls['find']) {
  act(() => find!.open());
  await waitFor(() => expect(bar()).not.toBeNull(), { timeout: 5000 });
}
async function typed(query: string) {
  fireEvent.change(field(), { target: { value: query } });
  if (query.length > 2) await waitFor(() => expect(shown()).toMatch(/ \/ |^0$/), { timeout: 2000 });
}

describe('the find bar', () => {
  it('loads its chunk at the first ⌘F and not before, and opens with the caret in its field, named as §L says', async () => {
    const { find, composer } = await mounted();
    expect(find).not.toBeNull();
    expect(chunk.loads).toBe(0);
    expect(bar()).toBeNull();
    composer.focus();
    await opened(find);
    expect(chunk.loads).toBe(1);
    expect(bar()!.getAttribute('role')).toBe('search');
    expect(bar()!.getAttribute('aria-label')).toBe('Find in session…');
    expect(field().placeholder).toBe('Find in session…');
    expect(document.activeElement).toBe(field());
    expect([...bar()!.querySelectorAll('button')].map((button) => button.getAttribute('aria-label'))).toEqual(['Previous match', 'Next match', 'Close']);
  });

  it('counts nothing below the minimum, then shows the numbers and says the words', async () => {
    const { find } = await mounted();
    await opened(find);
    await typed('ga');
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(shown()).toBe('');
    await typed('gauge');
    expect(shown()).toMatch(/^\d \/ 4$/);
    expect(spoken()).toMatch(/^\d of 4 results$/);
    await typed('anemometer');
    expect(shown()).toBe('0');
    expect(spoken()).toBe('No results');
  });

  // M11's measured scenes read a pass's ends from the bar's own attribute, which costs the product nothing
  it('carries its search’s phase: idle below the minimum, then ready with the count', async () => {
    const { find } = await mounted();
    await opened(find);
    expect(bar()!.getAttribute('data-phase')).toBe('idle');
    await typed('gauge');
    expect(bar()!.getAttribute('data-phase')).toBe('ready');
  });

  it('steps on Enter and back on ⇧Enter, wrapping, and the field keeps the keyboard; Enter while an input method composes does nothing', async () => {
    const { find } = await mounted();
    await opened(find);
    await typed('gauge');
    const at = () => Number(shown().split(' / ')[0]);
    const first = at();
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(at()).toBe((first % 4) + 1);
    fireEvent.keyDown(field(), { key: 'Enter', shiftKey: true });
    expect(at()).toBe(first);
    fireEvent.keyDown(field(), { key: 'Enter', isComposing: true });
    expect(at()).toBe(first);
    expect(document.activeElement).toBe(field());
  });

  it('⌘F on an open bar selects its text', async () => {
    const { find } = await mounted();
    await opened(find);
    await typed('gauge');
    field().setSelectionRange(5, 5);
    act(() => find.open());
    expect([field().selectionStart, field().selectionEnd]).toEqual([0, 5]);
  });

  it('Esc closes the bar and gives the keyboard back; ⌘G then reopens it on its last query without taking the keyboard', async () => {
    const { find, composer } = await mounted();
    composer.focus();
    await opened(find);
    await typed('gauge');
    fireEvent.keyDown(field(), { key: 'Escape' });
    expect(bar()).toBeNull();
    expect(document.activeElement).toBe(composer);
    act(() => find.step(1));
    await waitFor(() => expect(bar()).not.toBeNull());
    expect(field().value).toBe('gauge');
    await waitFor(() => expect(shown()).toMatch(/ \/ 4$/));
    expect(document.activeElement).toBe(composer);
  });

  it('⌘G and ⇧⌘G on a closed bar step from the match it left: within a row, wrapping, and back (M10’s fix wave)', async () => {
    const { find } = await mounted();
    await opened(find);
    await typed('gauge'); // m1 has one, m2 two, m3 one
    const at = () => Number(shown().split(' / ')[0]);
    while (at() !== 2) fireEvent.keyDown(field(), { key: 'Enter' }); // m2's first
    const reopened: number[] = [];
    for (const direction of [1, 1, 1, -1, -1] as const) {
      fireEvent.keyDown(field(), { key: 'Escape' });
      expect(bar()).toBeNull();
      act(() => find.step(direction));
      await waitFor(() => expect(shown()).toMatch(/ \/ 4$/));
      reopened.push(at());
    }
    expect(reopened).toEqual([3, 4, 1, 4, 3]);
  });

  it('Esc closes a bar that ⌘G reopened while a message row held the keyboard, and the keyboard stays on the row (the panel’s scalpel-2#6)', async () => {
    const { find, pane } = await mounted();
    await opened(find);
    await typed('gauge');
    fireEvent.keyDown(field(), { key: 'Escape' });
    const row = await waitFor(() => pane.querySelector<HTMLElement>('.transcript-row[data-message]')!);
    row.focus();
    act(() => find.step(1));
    await waitFor(() => expect(shown()).toMatch(/ \/ 4$/));
    expect(document.activeElement).toBe(row);
    fireEvent.keyDown(row, { key: 'Escape' });
    expect(bar()).toBeNull();
    expect(document.activeElement).toBe(row);
  });

  it('counts a prompt once the queue gives it to the transcript, with the transcript’s store unchanged (the confirming review)', async () => {
    const b = builder();
    b.turn('u1', 'prompt one');
    b.text('m1', 0, 'The gauge reads north.');
    b.end(['u1']);
    b.turn('u2', 'count slowly');
    b.emit('user.message', { messageUuid: uuid('s1'), content: 'and the spare gauge', isReplay: false, isSynthetic: false, origin: 'human', bash: null });
    const source: TranscriptSource = { key: `find-bar-${++keys}`, subscribe: () => () => {}, snapshot: () => Promise.resolve(b.events) };
    const pane = document.body.appendChild(document.createElement('div'));
    const draw = (waiting?: 'stacked') => <Transcript source={source} variant="session" navigationKeys browserActivity={false} waiting={waiting} />;
    const view = render(draw('stacked'), { container: pane.appendChild(document.createElement('div')) });
    await waitFor(() => expect(useTranscriptStore.getState().entries[source.key!]?.phase).toBe('live'));
    const find = (paneControlsIn(pane) as PaneControls).find!;
    await opened(find);
    await typed('gauge');
    expect(shown(), 'the stack draws the waiting prompt: one match').toBe('1 / 1');
    await act(() => new Promise((resolve) => setTimeout(resolve, 600))); // every recount the hydration asked for has run
    expect(shown()).toBe('1 / 1');
    const rows = useTranscriptStore.getState().entries[source.key!]!.rows;
    view.rerender(draw(undefined)); // the stack is gone: the transcript draws the prompt
    expect(useTranscriptStore.getState().entries[source.key!]!.rows).toBe(rows);
    await waitFor(() => expect(shown()).toMatch(/ \/ 2$/), { timeout: 2000 });
  });

  it('the close button closes it too', async () => {
    const { find, composer } = await mounted();
    composer.focus();
    await opened(find);
    fireEvent.click(bar()!.querySelector('button[aria-label="Close"]')!);
    expect(bar()).toBeNull();
    expect(document.activeElement).toBe(composer);
  });

  it('keeps the list’s top inset at its bottom edge while open, and gives it back when closed', async () => {
    const { find, handle } = await mounted();
    await opened(find);
    await waitFor(() => expect(handle.current!.band().top).toBe(52));
    fireEvent.keyDown(field(), { key: 'Escape' });
    expect(handle.current!.band().top).toBe(0);
  });

  it('registers the marks of the rows the list mounts, the current one in its own highlight', async () => {
    const { find } = await mounted();
    await opened(find);
    await typed('gauge');
    await waitFor(() => expect(highlights.get('transcript-find-current')?.size).toBe(1));
    expect([...highlights.get('transcript-find')!].map(drawnText)).toEqual(['gauge', 'gauge', 'gauge']);
    expect([...highlights.get('transcript-find-current')!].map(drawnText)).toEqual(['gauge']);
    fireEvent.keyDown(field(), { key: 'Escape' });
    await waitFor(() => expect(highlights.get('transcript-find')!.size + highlights.get('transcript-find-current')!.size).toBe(0));
  });

  describe('earlier messages', () => {
    it('shows the button while the pager says older pages remain, and follows the pager at once', async () => {
      const { find, pager } = await mounted({ older: true });
      await opened(find);
      await typed('gauge');
      const button = () => [...bar()!.querySelectorAll('button')].find((b) => b.textContent === 'Search earlier messages') ?? null;
      expect(button()).not.toBeNull();
      act(() => pager.setState({ more: false }));
      expect(button(), 'hidden as the pager says so, not at its next look').toBeNull();
    });

    it('reads “Searching earlier messages…” while it asks; Esc first stops it, then closes the bar', async () => {
      const { find, loadOlder } = await mounted({ older: true });
      await opened(find);
      await typed('gauge');
      loadOlder.mockClear();
      const button = [...bar()!.querySelectorAll('button')].find((b) => b.textContent === 'Search earlier messages')!;
      button.focus(); // pressed from the keyboard: the button had the focus, and the words take its place
      fireEvent.click(button);
      expect(loadOlder).toHaveBeenCalledTimes(1);
      expect(bar()!.textContent).toContain('Searching earlier messages…');
      expect(document.activeElement, 'the keyboard is in the field, not lost with the button').toBe(field());
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      expect(bar()).not.toBeNull();
      expect(bar()!.textContent).not.toContain('Searching earlier messages…');
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      expect(bar()).toBeNull();
    });

    it('Esc from a message row first stops the search of earlier messages, then closes the bar (the panel’s scalpel-2#6)', async () => {
      const { find, pane } = await mounted({ older: true });
      await opened(find);
      await typed('gauge');
      fireEvent.click([...bar()!.querySelectorAll('button')].find((b) => b.textContent === 'Search earlier messages')!);
      const row = pane.querySelector<HTMLElement>('.transcript-row[data-message]')!;
      row.focus();
      fireEvent.keyDown(row, { key: 'Escape' });
      expect(bar()).not.toBeNull();
      expect(bar()!.textContent).not.toContain('Searching earlier messages…');
      fireEvent.keyDown(row, { key: 'Escape' });
      expect(bar()).toBeNull();
    });
  });
});
