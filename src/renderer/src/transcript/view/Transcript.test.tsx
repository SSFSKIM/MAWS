import type { SessionEvent } from '@shared/graph/events';
import type { AgentId, AppSessionId, EventId, MessageUuid, SessionId } from '@shared/graph/ids';
import type { Anchor } from '@shared/anchor/anchor'; // UX wave U6b-4c
import { anchoredMessage } from '@shared/anchor/message'; // UX wave U6b-4c
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import { useTranscriptStore } from '../../stores/transcript';
import { useSessions } from '../../stores/sessions'; // UX wave U6b-4c (the branch panel)
import { record } from '../../../../../test/support/builders'; // UX wave U6b-4c (the branch panel)
import { useAttention } from '../../stores/attention'; // UX wave U1b
import type { AttentionItem } from '@shared/graph/attention'; // UX wave U1b
import { afterAccepted } from '../../composer/editor/submit';
import { fakeClient } from '../../../../../test/support/fake-client';
import { at } from '../../../../../test/support/machine'; // UX wave U1b
import type { Serialized } from '../../composer/editor/serialize';
import { cellId, rowId, turnId } from '../model/keys';
import { loadJournal } from '../../../../../test/support/fixtures';
import { journalToEvents } from '../dev/journal';
import { BASH_RESULT, builder, request, tool, uuid } from '../model/test-events';
import type { OlderPagesState, SeekResult, TranscriptSource } from '../source/types';
import { createStore } from 'zustand/vanilla';
import { estimateRow, Transcript } from './Transcript';
import { markTranscriptCarry, recordTranscriptScroll, scrollSignature, takeTranscriptCarry } from './scroll-carry'; // P4-B3
import { accessibleDescription, accessibleText } from '../../test-support/accessible-text'; // ticket 815

// happy-dom has no layout: give the scroller a viewport and every row a height so the virtualiser mounts rows.
const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!;
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      if (this.hasAttribute('data-transcript-scroller')) return 2000;
      if (this.hasAttribute('data-index')) return 40;
      return 0;
    },
  });
});
afterAll(() => Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offsetHeight));
afterEach(cleanup);

let keys = 0;
const sourceOf = (events: SessionEvent[]): TranscriptSource => ({
  key: `transcript-test-${++keys}`,
  subscribe: () => () => {},
  snapshot: () => Promise.resolve(events),
});

// A closed turn whose single, denied Bash call is a standalone cell, and a second turn with an answer.
function deniedThenAnswer() {
  const b = builder();
  b.turn('u1');
  b.toolUse('t1', 'Bash', { command: 'rm -rf x' }, 'm1', 0);
  b.result('t1', 'Probe denial', { isError: true, denial: 'permission-rule' });
  b.text('m2', 0, 'Denied. Stopping.');
  b.end(['u1']);
  b.turn('u2');
  b.toolUse('t2', 'Bash', { command: 'ls' }, 'm3', 0);
  b.result('t2', 'a', { structured: BASH_RESULT('a') });
  b.text('m4', 0, 'Done.');
  b.end(['u2']);
  return b.events;
}

async function mounted(events: SessionEvent[]) {
  const source = sourceOf(events);
  render(<Transcript source={source} variant="session" />);
  await waitFor(() => expect(useTranscriptStore.getState().entries[source.key!]?.phase).toBe('live'));
  return source.key!;
}

const acceptedPrompt = (key: string) => {
  const prompt: Serialized = { mode: 'send', text: 'Next instruction', content: 'Next instruction', display: 'Next instruction', pastedContents: {}, omitted: 0, empty: false };
  afterAccepted(fakeClient().client, key as AppSessionId, prompt);
};

describe('Transcript', () => {
  it('an accepted send returns to following after the reader scrolled up', async () => {
    const key = await mounted(deniedThenAnswer());
    fireEvent.wheel(document.querySelector('[data-transcript-scroller]')!, { deltaY: -100 });
    expect(screen.getByRole('button', { name: 'Jump to latest' })).toBeTruthy();
    expect(useTranscriptStore.getState().entries[key].following).toBe(false);
    act(() => acceptedPrompt(key));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull());
  });

  async function sharedChildViews() {
    const source = sourceOf(deniedThenAnswer());
    const view = render(
      <>
        <section aria-label="First child view"><Transcript source={source} variant="child" /></section>
        <section aria-label="Second child view"><Transcript source={source} variant="child" /></section>
      </>,
    );
    await waitFor(() => expect(useTranscriptStore.getState().entries[source.key!]?.phase).toBe('live'));
    const views = ['First child view', 'Second child view'].map((name) => {
      const root = view.getByRole('region', { name });
      const region = within(root);
      const scroller = root.querySelector<HTMLElement>('[data-transcript-scroller]')!;
      let top = 18_000;
      Object.defineProperty(scroller, 'scrollTop', { configurable: true, get: () => top, set: (value: number) => void (top = value) });
      Object.defineProperty(scroller, 'scrollHeight', { configurable: true, get: () => 20_000 });
      Object.defineProperty(scroller, 'clientHeight', { configurable: true, get: () => 2_000 });
      const scroll = vi.fn((options?: ScrollToOptions | number, y?: number) => {
        const offset = typeof options === 'number' ? y : options?.top;
        top = Math.min(offset ?? top, 18_000);
      });
      scroller.scrollTo = scroll;
      const moveTo = (offset: number) => act(() => { top = offset; fireEvent.scroll(scroller); });
      moveTo(18_000);
      fireEvent.wheel(scroller, { deltaY: -100 });
      moveTo(1_000);
      return { region, scroll, moveTo, offset: () => top };
    });
    for (const { region, scroll } of views) {
      expect(region.getByRole('button', { name: 'Jump to latest' })).toBeTruthy();
      scroll.mockClear();
    }
    return { key: source.key!, views };
  }

  for (const method of ['Jump to latest', 'scrolling to the bottom'] as const) {
    it(`${method} in one live child view leaves another view of the same child in place`, async () => {
      const { views: [first, second] } = await sharedChildViews();
      if (method === 'Jump to latest') fireEvent.click(first.region.getByRole('button', { name: 'Jump to latest' }));
      else first.moveTo(18_000);
      await waitFor(() => expect(first.region.queryByRole('button', { name: 'Jump to latest' })).toBeNull());
      expect(second.region.getByRole('button', { name: 'Jump to latest' })).toBeTruthy();
      expect(second.offset()).toBe(1_000);
      expect(second.scroll).not.toHaveBeenCalled();
    });
  }

  it('an accepted-send request reaches a released view even when another shared child view already follows', async () => {
    const { key, views: [first, second] } = await sharedChildViews();
    fireEvent.click(first.region.getByRole('button', { name: 'Jump to latest' }));
    expect(useTranscriptStore.getState().entries[key].following).toBe(true);
    expect(second.region.getByRole('button', { name: 'Jump to latest' })).toBeTruthy();
    expect(second.scroll).not.toHaveBeenCalled();
    act(() => acceptedPrompt(key));
    await waitFor(() => expect(second.region.queryByRole('button', { name: 'Jump to latest' })).toBeNull());
    expect(second.offset()).toBe(18_000);
    expect(second.scroll).toHaveBeenCalled();
  });

  it('a jump to a standalone cell in a collapsed turn opens the turn and focuses the cell', async () => {
    const key = await mounted(deniedThenAnswer());
    const target = cellId.tool(tool('t1'));
    expect(document.querySelector(`[data-cell-id="${target}"]`)).toBeNull(); // the turn is collapsed
    act(() => useTranscriptStore.getState().jumpTo(key, target));
    await waitFor(() => expect(useTranscriptStore.getState().entries[key].jump).toBeNull());
    const cell = document.querySelector<HTMLElement>(`[data-cell-id="${target}"]`)!;
    expect(cell).not.toBeNull();
    // The cell takes focus through its own focus target (its disclosure until M4 makes the cell focusable), never
    // through the generic row wrapper.
    expect(cell.contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.hasAttribute('data-row-id')).toBe(false);
    expect(document.activeElement?.classList.contains('transcript-row')).toBe(false);
  });

  // Whole-branch review P3 (rebase task): the view handles a jump asked for during a staged restart on the old rows
  // before the fresh snapshot lands; installing the fresh state must not undo it (the turn it opened stays open and
  // the target keeps focus).
  it('a jump the view handled during a staged restart still holds once the fresh history is installed', async () => {
    const events = deniedThenAnswer();
    const key = `transcript-test-${++keys}`;
    const first = render(<Transcript source={{ key, subscribe: () => () => {}, snapshot: () => Promise.resolve(events) }} variant="session" />);
    await waitFor(() => expect(useTranscriptStore.getState().entries[key]?.phase).toBe('live'));
    first.unmount(); // the last holder detaches; the key's rows stay
    let resolve: (events: SessionEvent[]) => void = () => {};
    render(<Transcript source={{ key, subscribe: () => () => {}, snapshot: () => new Promise((r) => (resolve = r)) }} variant="session" />);
    await waitFor(() => expect(useTranscriptStore.getState().entries[key].phase).toBe('hydrating'));
    const target = cellId.tool(tool('t1'));
    act(() => useTranscriptStore.getState().jumpTo(key, target));
    await waitFor(() => expect(useTranscriptStore.getState().entries[key].jump).toBeNull()); // handled on the old rows
    expect(document.querySelector(`[data-cell-id="${target}"]`)).not.toBeNull();
    await act(async () => resolve(events.map((event) => ({ ...event, id: `disk:${event.id}` as EventId, seq: null }))));
    await waitFor(() => expect(useTranscriptStore.getState().entries[key].phase).toBe('live'));
    await waitFor(() => expect(useTranscriptStore.getState().entries[key].jump).toBeNull());
    const cell = document.querySelector<HTMLElement>(`[data-cell-id="${target}"]`);
    expect(cell).not.toBeNull();
    expect(cell!.contains(document.activeElement)).toBe(true);
  });

  // The same jump when the reader moved on during the round trip: the re-resolved jump leaves them where they are,
  // whether they put focus elsewhere or scrolled the transcript.
  for (const [how, moveOn] of [
    ['focused another control', (outside: HTMLElement) => outside.focus()],
    ['scrolled the transcript', () => {
      fireEvent.wheel(document.querySelector('[data-transcript-scroller]')!, { deltaY: 400 });
      (document.activeElement as HTMLElement | null)?.blur();
    }],
  ] as const) {
    it(`a jump re-resolved at install does not take the reader back once they ${how}`, async () => {
      const events = deniedThenAnswer();
      const key = `transcript-test-${++keys}`;
      const outside = document.body.appendChild(document.createElement('button'));
      onTestFinished(() => outside.remove());
      const first = render(<Transcript source={{ key, subscribe: () => () => {}, snapshot: () => Promise.resolve(events) }} variant="session" />);
      await waitFor(() => expect(useTranscriptStore.getState().entries[key]?.phase).toBe('live'));
      first.unmount();
      let resolve: (events: SessionEvent[]) => void = () => {};
      render(<Transcript source={{ key, subscribe: () => () => {}, snapshot: () => new Promise((r) => (resolve = r)) }} variant="session" />);
      await waitFor(() => expect(useTranscriptStore.getState().entries[key].phase).toBe('hydrating'));
      const target = cellId.tool(tool('t1'));
      act(() => useTranscriptStore.getState().jumpTo(key, target));
      await waitFor(() => expect(useTranscriptStore.getState().entries[key].jump).toBeNull());
      expect(document.querySelector(`[data-cell-id="${target}"]`)!.contains(document.activeElement)).toBe(true);
      act(() => moveOn(outside));
      const focused = document.activeElement;
      await act(async () => resolve(events.map((event) => ({ ...event, id: `disk:${event.id}` as EventId, seq: null }))));
      await waitFor(() => expect(useTranscriptStore.getState().entries[key].phase).toBe('live'));
      await waitFor(() => expect(useTranscriptStore.getState().entries[key].jump).toBeNull());
      await new Promise((r) => requestAnimationFrame(r));
      expect(document.activeElement).toBe(focused);
      expect(document.querySelector(`[data-cell-id="${target}"]`)).not.toBeNull(); // what the jump opened stays open
    });
  }

  // A jump whose target the old rows did not hold (a notification opening an item the fresh history brings) was never
  // shown, so the re-resolved jump is performed even though focus sits outside the transcript.
  it('a jump this view never handled lands at install, focus elsewhere notwithstanding', async () => {
    const events = deniedThenAnswer();
    const later = events.findIndex((event) => event.kind === 'turn.started' && event.userMessageUuid === uuid('u2'));
    const key = `transcript-test-${++keys}`;
    const outside = document.body.appendChild(document.createElement('button'));
    onTestFinished(() => outside.remove());
    const first = render(<Transcript source={{ key, subscribe: () => () => {}, snapshot: () => Promise.resolve(events.slice(later)) }} variant="session" />);
    await waitFor(() => expect(useTranscriptStore.getState().entries[key]?.phase).toBe('live'));
    first.unmount();
    let resolve: (events: SessionEvent[]) => void = () => {};
    render(<Transcript source={{ key, subscribe: () => () => {}, snapshot: () => new Promise((r) => (resolve = r)) }} variant="session" />);
    await waitFor(() => expect(useTranscriptStore.getState().entries[key].phase).toBe('hydrating'));
    const target = cellId.tool(tool('t1'));
    act(() => useTranscriptStore.getState().jumpTo(key, target)); // absent from the old rows: nothing to show yet
    expect(useTranscriptStore.getState().entries[key].jump).toBeNull();
    act(() => outside.focus());
    await act(async () => resolve(events.map((event) => ({ ...event, id: `disk:${event.id}` as EventId, seq: null }))));
    await waitFor(() => expect(useTranscriptStore.getState().entries[key].phase).toBe('live'));
    await waitFor(() => expect(document.querySelector(`[data-cell-id="${target}"]`)?.contains(document.activeElement)).toBe(true));
  });

  // P3-F (tracker row 199, the must-read): the jump's focus waits a frame; a staged restart's install can reissue the jump
  // before that frame comes, cancelling it. The reissue still owes the focus, since none was given: the reader is not
  // taken to have moved on because focus sits on the control that asked for the jump (the Needs-you row).
  describe('a jump whose frame the install cancelled', () => {
    // The frames requested from here on are held until `run`; a cancelled one never runs.
    function holdFrames() {
      const frames = new Map<number, FrameRequestCallback>();
      let next = 0;
      vi.spyOn(window, 'requestAnimationFrame').mockImplementation((frame) => {
        frames.set(++next, frame);
        return next;
      });
      vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => void frames.delete(id));
      onTestFinished(() => {
        vi.restoreAllMocks();
      });
      return {
        run: () =>
          act(() => {
            const due = [...frames.values()];
            frames.clear();
            due.forEach((frame) => frame(performance.now()));
          }),
      };
    }
    const disk = (events: SessionEvent[]) => events.map((event) => ({ ...event, id: `disk:${event.id}` as EventId, seq: null }));

    it('focuses its target on the next frame, the asking control focused meanwhile', async () => {
      const events = deniedThenAnswer();
      const key = `transcript-test-${++keys}`;
      const asker = document.body.appendChild(document.createElement('button'));
      onTestFinished(() => asker.remove());
      const first = render(<Transcript source={{ key, subscribe: () => () => {}, snapshot: () => Promise.resolve(events) }} variant="session" />);
      await waitFor(() => expect(useTranscriptStore.getState().entries[key]?.phase).toBe('live'));
      first.unmount(); // the tab left: the key's rows stay
      act(() => asker.focus());
      const frames = holdFrames();
      const target = cellId.tool(tool('t1'));
      act(() => useTranscriptStore.getState().jumpTo(key, target)); // asked on the kept rows, before the view remounts
      let resolve: (events: SessionEvent[]) => void = () => {};
      render(<Transcript source={{ key, subscribe: () => () => {}, snapshot: () => new Promise((r) => (resolve = r)) }} variant="session" />);
      await waitFor(() => expect(useTranscriptStore.getState().entries[key].phase).toBe('hydrating'));
      await act(async () => resolve(disk(events))); // the install reissues the jump before its frame came
      await waitFor(() => expect(useTranscriptStore.getState().entries[key].phase).toBe('live'));
      expect(document.activeElement).toBe(asker);
      frames.run();
      expect(document.querySelector(`[data-cell-id="${target}"]`)?.contains(document.activeElement)).toBe(true);
      expect(useTranscriptStore.getState().entries[key].jump).toBeNull();
    });

    it('focuses it when the same target was focused before and the reader asked for it again', async () => {
      const events = deniedThenAnswer();
      const key = `transcript-test-${++keys}`;
      const asker = document.body.appendChild(document.createElement('button'));
      onTestFinished(() => asker.remove());
      const first = render(<Transcript source={{ key, subscribe: () => () => {}, snapshot: () => Promise.resolve(events) }} variant="session" />);
      await waitFor(() => expect(useTranscriptStore.getState().entries[key]?.phase).toBe('live'));
      first.unmount();
      let resolve: (events: SessionEvent[]) => void = () => {};
      render(<Transcript source={{ key, subscribe: () => () => {}, snapshot: () => new Promise((r) => (resolve = r)) }} variant="session" />);
      await waitFor(() => expect(useTranscriptStore.getState().entries[key].phase).toBe('hydrating'));
      const target = cellId.tool(tool('t1'));
      act(() => useTranscriptStore.getState().jumpTo(key, target)); // the first request lands on the old rows
      await waitFor(() => expect(useTranscriptStore.getState().entries[key].jump).toBeNull());
      expect(document.querySelector(`[data-cell-id="${target}"]`)!.contains(document.activeElement)).toBe(true);
      act(() => asker.focus()); // the reader went elsewhere, then asked for the same place again
      const frames = holdFrames();
      act(() => useTranscriptStore.getState().jumpTo(key, target));
      await act(async () => resolve(disk(events))); // its frame cancelled by the install's reissue
      await waitFor(() => expect(useTranscriptStore.getState().entries[key].phase).toBe('live'));
      expect(document.activeElement).toBe(asker);
      frames.run();
      expect(document.querySelector(`[data-cell-id="${target}"]`)?.contains(document.activeElement)).toBe(true);
      expect(useTranscriptStore.getState().entries[key].jump).toBeNull();
    });
  });

  it('the denied count of a collapsed turn opens its work area and focuses the standalone denied cell itself', async () => {
    const key = await mounted(deniedThenAnswer());
    const turn = turnId.ofMessage(uuid('u1'));
    const divider = document.querySelector(`[data-row-id="${rowId.divider(turn)}"]`)!;
    expect(divider.querySelector('button[aria-expanded]')?.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(within(divider as HTMLElement).getByRole('link', { name: '1 denied' }));
    await waitFor(() => expect(useTranscriptStore.getState().entries[key].jump).toBeNull());
    const target = cellId.tool(tool('t1'));
    const cell = document.querySelector<HTMLElement>(`[data-cell-id="${target}"]`)!;
    expect(document.activeElement).toBe(cell);
    expect(cell.closest('[data-kind]')?.getAttribute('data-kind')).toBe('cell');
    expect(document.querySelector(`[data-row-id="${rowId.divider(turn)}"] button[aria-expanded]`)?.getAttribute('aria-expanded')).toBe('true');
  });

  it('an open divider names a mounted element in aria-controls', async () => {
    await mounted(deniedThenAnswer());
    const divider = document.querySelector(`[data-row-id="${rowId.divider(turnId.ofMessage(uuid('u2')))}"]`)!;
    const toggle = divider.querySelector<HTMLElement>('button[aria-expanded]')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.hasAttribute('aria-controls')).toBe(false);
    fireEvent.click(toggle);
    await waitFor(() => expect(screen.getAllByRole('button', { expanded: true }).length).toBeGreaterThan(0));
    const open = document.querySelector(`[data-row-id="${rowId.divider(turnId.ofMessage(uuid('u2')))}"] button[aria-expanded]`)!;
    expect(open.getAttribute('aria-expanded')).toBe('true');
    const controls = open.getAttribute('aria-controls')!.split(' ');
    expect(controls.length).toBeGreaterThan(0);
    for (const id of controls) expect(document.getElementById(id), `#${id} is in the DOM`).not.toBeNull();
  });

  // W8 (T3): the divider's click moves the work area: its rows grow in from nothing, and a fold closes them away
  // before the turn leaves the list.
  it('the divider’s click grows the work area’s rows in, and a fold closes them before the turn folds', async () => {
    await mounted(deniedThenAnswer());
    const turn = turnId.ofMessage(uuid('u2'));
    const toggle = () => document.querySelector<HTMLElement>(`[data-row-id="${rowId.divider(turn)}"] button[aria-expanded]`)!;
    const work = () => document.querySelector<HTMLElement>(`[data-turn-id="${turn}"][data-kind="cell"]`);
    expect(work()).toBeNull();
    fireEvent.click(toggle());
    await waitFor(() => expect(work()).not.toBeNull());
    expect(work()!.style.transition).toContain('height 300ms');
    await waitFor(() => expect(work()!.getAttribute('style')).toBeNull()); // at rest
    fireEvent.click(toggle());
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(work()!.style.height).toBe('0px'); // closing, still in the list
    expect(work()!.style.transition).toContain('height 150ms');
    await waitFor(() => expect(work()).toBeNull()); // the turn folded
    expect(document.querySelector(`[data-row-id="${rowId.divider(turn)}"]`)).not.toBeNull();
  });

  it('a jump into a turn whose fold is running calls the fold off, so its target stays in the list (W8)', async () => {
    const key = await mounted(deniedThenAnswer());
    const turn = turnId.ofMessage(uuid('u2'));
    const toggle = () => document.querySelector<HTMLElement>(`[data-row-id="${rowId.divider(turn)}"] button[aria-expanded]`)!;
    const target = cellId.tool(tool('t2')); // the turn's standalone cell, its own row
    fireEvent.click(toggle());
    await waitFor(() => expect(document.querySelector(`[data-cell-id="${target}"]`)).not.toBeNull());
    fireEvent.click(toggle());
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    act(() => useTranscriptStore.getState().jumpTo(key, target));
    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    await act(() => new Promise((resolve) => setTimeout(resolve, 200))); // past the close
    expect(useTranscriptStore.getState().rows(key).some((row) => row.id === target)).toBe(true);
    expect(document.querySelector(`[data-cell-id="${target}"]`)).not.toBeNull();
  });

  // The UX wave, U9 (O-11b): one line, "Couldn’t load this conversation", with Retry; the reason in its hover title, off the screen
  it('a history that failed to load says so with Retry, its reason in the line’s title, and Retry hydrates it', async () => {
    let attempts = 0;
    const source: TranscriptSource = {
      key: `transcript-test-${++keys}`,
      subscribe: () => () => {},
      snapshot: () => (++attempts === 1 ? Promise.reject(new Error('engine-host is not running')) : Promise.resolve(deniedThenAnswer())),
    };
    render(<Transcript source={source} variant="session" />);
    const alert = await screen.findByRole('alert');
    expect(accessibleText(alert)).toBe('Couldn’t load this conversationRetry'); // the reason after the words is drawn only where nothing points
    expect(accessibleDescription(within(alert).getByText('Couldn’t load this conversation'))).toBe('engine-host is not running'); // ticket 815: the words' tip
    expect(document.querySelector('.transcript')!.getAttribute('data-hydration')).toBe('failed');
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(useTranscriptStore.getState().entries[source.key!].phase).toBe('live'));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(document.querySelectorAll('[data-kind="user"]')).toHaveLength(2);
  });

  // The UX wave, U9 (O-39, A3): a pane with nothing to draw says it is loading, and nothing before; rows already drawn (a
  // staged restart) show nothing. The word cut (T111): what it shows is the quiet spinner, named "Loading…", from half a
  // second of the read on
  it('shows a quiet spinner named Loading… once a read with nothing to draw has been out half a second, and not before', async () => {
    let answer: (events: SessionEvent[]) => void = () => {};
    const source: TranscriptSource = { key: `transcript-test-${++keys}`, subscribe: () => () => {}, snapshot: () => new Promise((resolve) => (answer = resolve)) };
    render(<Transcript source={source} variant="session" />);
    await act(() => new Promise((resolve) => setTimeout(resolve, 400)));
    expect(screen.queryByRole('progressbar'), 'nothing in the first half second').toBeNull();
    const root = document.querySelector('.transcript')!;
    expect(root.getAttribute('data-hydration'), 'the read is out before the spinner shows').toBe('loading');
    expect(await screen.findByRole('progressbar', { name: 'Loading…' }, { timeout: 1_000 })).toBeTruthy();
    expect(root.textContent).not.toContain('Loading…');
    await act(async () => answer(deniedThenAnswer()));
    await waitFor(() => expect(useTranscriptStore.getState().entries[source.key!].phase).toBe('live'));
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(root.getAttribute('data-hydration')).toBe('ready');
  });

  it('shows nothing for a read that answers within half a second, nor while rows it already drew stay on screen through a restart', async () => {
    const key = await mounted(deniedThenAnswer());
    await act(() => new Promise((resolve) => setTimeout(resolve, 600)));
    expect(screen.queryByRole('progressbar')).toBeNull();
    act(() => useTranscriptStore.setState((s) => ({ entries: { ...s.entries, [key]: { ...s.entries[key]!, phase: 'hydrating' } } })));
    await act(() => new Promise((resolve) => setTimeout(resolve, 600)));
    expect(screen.queryByRole('progressbar'), 'the rows are the content').toBeNull();
  });

  // UX wave U1b (§C, §D): a pending question has its own row; while the session's list names its call the row draws the
  // host's card through renderRequest in place of its receipt, and no slot row is made for the request
  it('draws C7’s card through renderRequest in a waiting question’s own row', async () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('q1', 'AskUserQuestion', { questions: [] });
    b.emit('question.requested', { requestId: request('r1'), toolUseId: tool('q1'), questions: [] });
    const source = { ...sourceOf(b.events), key: at('transcript-test-waiting') }; // a MAWS session's key is its address (M5's fix)
    const item = { id: 'att-r1', appSessionId: source.key, sessionId: null, kind: 'question', request: { requestId: 'r1', toolUseId: 'q1', taskId: null, agentId: null }, summary: 'Question', createdAt: '2026-09-28T10:00:00.000Z', state: 'pending', stateChangedAt: '2026-09-28T10:00:00.000Z', expiresAt: null } as unknown as AttentionItem;
    useAttention.setState({ bySession: new Map([[source.key as AppSessionId, [item]]]), version: useAttention.getState().version + 1 });
    onTestFinished(() => useAttention.setState({ bySession: new Map(), version: useAttention.getState().version + 1 }));
    render(<Transcript source={source} variant="session" renderRequest={(slot) => <div data-card="">{`Card ${slot.requestKind} ${slot.requestId}`}</div>} />);
    await waitFor(() => expect(document.querySelector('[data-card]')?.textContent).toBe('Card question r1'));
    expect(document.querySelector('.transcript-row[data-kind="question"] [data-card]')).not.toBeNull();
    expect(document.querySelectorAll('.transcript-row[data-kind="request_slot"]')).toHaveLength(0);
  });

  it('pass2/rewind: Show reveals the hidden branch muted and not in context, Hide removes it, and the boundary stays put', async () => {
    const key = await mounted(journalToEvents(loadJournal('pass2', 'rewind')));
    const boundaryId = useTranscriptStore.getState().rows(key).find((row) => row.kind === 'boundary')!.id;
    const place = () => {
      const element = document.querySelector<HTMLElement>(`[data-row-id="${boundaryId}"]`)!;
      return { top: element.style.top, index: useTranscriptStore.getState().rows(key).findIndex((row) => row.id === boundaryId) };
    };
    const before = place();
    expect(document.querySelectorAll('[data-muted]')).toHaveLength(0);
    const boundary = document.querySelector<HTMLElement>(`[data-row-id="${boundaryId}"]`)!;
    fireEvent.click(within(boundary).getByRole('button', { name: 'Show' }));
    await waitFor(() => expect(document.querySelectorAll('[data-muted]').length).toBeGreaterThan(0));
    const muted = [...document.querySelectorAll<HTMLElement>('[data-muted]')];
    expect(muted.map((row) => row.dataset.kind)).toEqual(['user', 'assistant_text']);
    expect(muted[0].textContent).toContain('Not in context');
    expect(place()).toEqual(before);
    fireEvent.click(within(document.querySelector<HTMLElement>(`[data-row-id="${boundaryId}"]`)!).getByRole('button', { name: 'Hide' }));
    await waitFor(() => expect(document.querySelectorAll('[data-muted]')).toHaveLength(0));
    expect(place()).toEqual(before);
  });

  // A turn the owner did not start has no user row, a peer turn as much as an engine turn. UX wave U2 (O-15): one that only
  // answers has no divider either, so the mark goes on the turn's first drawn row, here its answer.
  // Ruling R8: a row is placed at its start by `top` and carries no transform, under which Chromium placed a sticky box
  // inside it (a code block's actions row) from the untransformed position, at the bottom of its frame.
  it('places each row at its start by top, with no transform', async () => {
    await mounted(deniedThenAnswer());
    await waitFor(() => expect(document.querySelectorAll('[data-row-id]').length).toBeGreaterThan(2));
    const rows = [...document.querySelectorAll<HTMLElement>('[data-row-id]')].sort((a, b) => Number(a.dataset.index) - Number(b.dataset.index));
    expect(rows.map((row) => row.style.transform)).toEqual(rows.map(() => ''));
    // every row is 40 px high here, and all of them are mounted: each starts where the one before it ends
    await waitFor(() => expect(rows.map((row) => Number.parseFloat(row.style.top))).toEqual(rows.map((row) => 40 * Number(row.dataset.index))));
  });

  it('a revealed peer turn without a user row says Not in context on its first drawn row', async () => {
    const b = builder();
    b.turn('u1');
    b.text('m1', 0, 'One');
    b.end(['u1']);
    b.turn('u2');
    b.text('m2', 0, 'Two');
    b.end(['u2']);
    b.emit('turn.started', { userMessageUuid: null, origin: null });
    b.text('m3', 0, 'Peer again');
    b.end([], { origin: 'peer' });
    b.emit('boundary.rewind', { targetMessageUuid: uuid('u2'), precedingAssistantUuid: uuid('m1-u0'), prefillText: 'prompt u2' });
    const key = await mounted(b.events);
    const boundaryId = useTranscriptStore.getState().rows(key).find((row) => row.kind === 'boundary')!.id;
    fireEvent.click(within(document.querySelector<HTMLElement>(`[data-row-id="${boundaryId}"]`)!).getByRole('button', { name: 'Show' }));
    await waitFor(() => expect(document.querySelectorAll('[data-muted]').length).toBeGreaterThan(0));
    const labelled = [...document.querySelectorAll<HTMLElement>('[data-muted]')].filter((row) => row.textContent?.includes('Not in context')).map((row) => row.dataset.kind);
    expect(labelled).toEqual(['user', 'assistant_text']);
  });
});

// E11 (W-C; E1's blocking-ask screenshots): the viewport changing height with no scroll and no row change (the composer
// below growing with an attention notice) moves the end out of view; a following reader is kept at the end.
describe('follow mode across a change of the viewport’s height', () => {
  const resized: ((height: number) => void)[] = [];
  const Native = globalThis.ResizeObserver;
  beforeAll(() => {
    globalThis.ResizeObserver = class {
      private readonly targets: Element[] = [];
      constructor(private readonly callback: ResizeObserverCallback) {}
      observe(target: Element) {
        this.targets.push(target);
        if (target.hasAttribute('data-transcript-scroller')) resized.push((height) => this.callback([{ target, contentRect: { height } } as ResizeObserverEntry], this));
      }
      unobserve() {}
      disconnect() {
        resized.length = 0;
      }
    };
  });
  afterAll(() => {
    globalThis.ResizeObserver = Native;
  });

  const rows = () => {
    const b = builder();
    for (let i = 0; i < 80; i++) {
      b.turn(`u${i}`);
      b.text(`m${i}`, 0, `Answer ${i}`);
      b.end([`u${i}`]);
    }
    return b.events;
  };

  it('a following reader is scrolled back to the end; one who scrolled up is left where they are', async () => {
    await mounted(rows());
    const scroller = document.querySelector<HTMLElement>('[data-transcript-scroller]')!;
    const scrolls: unknown[] = [];
    scroller.scrollTo = ((options: ScrollToOptions) => void scrolls.push(options)) as typeof scroller.scrollTo;
    act(() => resized.forEach((fire) => fire(2000))); // the first report: the height it opened at
    expect(scrolls).toEqual([]);
    act(() => resized.forEach((fire) => fire(1800))); // the composer grew
    expect(scrolls).not.toEqual([]); // following: pinned to the end again

    let top = 18_000; // happy-dom has no scroll metrics: the scroller's, by hand, the reader at the end
    Object.defineProperty(scroller, 'scrollTop', { configurable: true, get: () => top, set: (value: number) => void (top = value) });
    Object.defineProperty(scroller, 'scrollHeight', { configurable: true, get: () => 20_000 });
    Object.defineProperty(scroller, 'clientHeight', { configurable: true, get: () => 2_000 });
    act(() => void fireEvent.scroll(scroller)); // at the end
    act(() => {
      fireEvent.wheel(scroller, { deltaY: -1 });
      top = 0; // the reader scrolls up: follow mode ends
      fireEvent.scroll(scroller);
    });
    await screen.findByRole('button', { name: 'Jump to latest' });
    scrolls.length = 0;
    act(() => resized.forEach((fire) => fire(1600)));
    expect(scrolls).toEqual([]);
  });
});

// P4-B3 (its Decision Log 14; Claude's rule): a session moved between a pane and a floating card is a remount, and a
// transcript mounts at its end. Each mount records where the reader was as it goes; a card's float or dock marks the
// next mount, which comes back there: at the end when the reader followed, else at the same row when the content is
// unchanged, else at the end. An unmarked mount (an ordinary tab switch) opens at the end as before.
describe('the scroll carried across a card’s float and dock', () => {
  const turns = () => {
    const b = builder();
    for (let i = 0; i < 80; i++) {
      b.turn(`u${i}`);
      b.text(`m${i}`, 0, `Answer ${i}`);
      b.end([`u${i}`]);
    }
    return b.events;
  };
  const scroller = () => document.querySelector<HTMLElement>('[data-transcript-scroller]')!;
  const rendered = () => [...document.querySelectorAll<HTMLElement>('[data-row-id]')];
  const startOf = (row: HTMLElement) => Number.parseFloat(row.style.top); // a row is placed at its start by `top`
  // happy-dom has no scroll metrics: the scroller's, by hand, and every scroll the list makes kept
  function scrollMetrics() {
    let top = 0;
    const scrolls: number[] = [];
    vi.spyOn(HTMLElement.prototype, 'scrollTo').mockImplementation(function (this: HTMLElement, options?: ScrollToOptions | number) {
      if (typeof options === 'object' && options.top !== undefined && this.hasAttribute('data-transcript-scroller')) scrolls.push((top = options.top));
    });
    vi.spyOn(HTMLElement.prototype, 'scrollTop', 'get').mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute('data-transcript-scroller') ? top : 0;
    });
    vi.spyOn(HTMLElement.prototype, 'scrollTop', 'set').mockImplementation(function (this: HTMLElement, value: number) {
      if (this.hasAttribute('data-transcript-scroller')) top = value;
    });
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(20_000);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(2_000);
    onTestFinished(() => void vi.restoreAllMocks());
    return { scrolls, scrollTo: (value: number) => act(() => void ((top = value), fireEvent.scroll(scroller()))) };
  }
  async function mount(key: string, events: SessionEvent[]) {
    const view = render(<Transcript source={{ key, subscribe: () => () => {}, snapshot: () => Promise.resolve(events) }} variant="session" />);
    await waitFor(() => expect(useTranscriptStore.getState().entries[key]?.phase).toBe('live'));
    return view;
  }

  it('records, as it unmounts, whether the reader followed, the offset, the content’s signature and the first visible row', async () => {
    const metrics = scrollMetrics();
    const key = `transcript-test-${++keys}`;
    const view = await mount(key, turns());
    metrics.scrollTo(18_000); // at the end
    act(() => { fireEvent.wheel(scroller(), { deltaY: -1 }); });
    metrics.scrollTo(410); // the reader scrolls up: follow mode ends
    const offset = scroller().scrollTop; // the rows there measured as they mounted, and the place moved with them
    const first = rendered().find((row) => startOf(row) <= offset && offset < startOf(row) + 40)!;
    const ids = useTranscriptStore.getState().entries[key].rows.map((row) => row.id);
    view.unmount();
    markTranscriptCarry(key);
    expect(takeTranscriptCarry(key)).toEqual({ following: false, offset, signature: `${ids.length}:${ids.at(-1)}`, anchor: first.dataset.rowId });
  });

  it('a marked mount of unchanged content comes back with the same row at the top, not following', async () => {
    const metrics = scrollMetrics();
    const key = `transcript-test-${++keys}`;
    const events = turns();
    (await mount(key, events)).unmount();
    const ids = useTranscriptStore.getState().entries[key].rows.map((row) => row.id);
    const anchor = ids[3];
    recordTranscriptScroll(key, { following: false, offset: 999, signature: scrollSignature(ids.map((id) => ({ id }))), anchor });
    markTranscriptCarry(key);
    metrics.scrolls.length = 0;
    await mount(key, events);
    const row = rendered().find((r) => r.dataset.rowId === anchor)!;
    expect(metrics.scrolls.at(-1), 'the row at the top, where the rows measured put it').toBe(startOf(row));
    expect(metrics.scrolls.every((top) => top < 2_000), 'never to the end').toBe(true);
    expect(screen.getByRole('button', { name: 'Jump to latest' })).toBeTruthy();
  });

  it('a marked mount goes to the end when the reader followed, or when the content changed; an unmarked one always does', async () => {
    const metrics = scrollMetrics();
    const events = turns();
    const ends = async (key: string) => {
      metrics.scrolls.length = 0;
      const view = await mount(key, events);
      expect(metrics.scrolls.at(-1), 'at the end').toBeGreaterThan(2_000);
      expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();
      view.unmount();
    };
    const key = `transcript-test-${++keys}`;
    (await mount(key, events)).unmount();
    const ids = useTranscriptStore.getState().entries[key].rows.map((row) => row.id);
    const same = scrollSignature(ids.map((id) => ({ id })));
    recordTranscriptScroll(key, { following: true, offset: 18_000, signature: same, anchor: ids[3] });
    markTranscriptCarry(key);
    await ends(key);
    recordTranscriptScroll(key, { following: false, offset: 120, signature: `${ids.length - 1}:${ids.at(-2)}`, anchor: ids[3] });
    markTranscriptCarry(key);
    await ends(key);
    recordTranscriptScroll(key, { following: false, offset: 120, signature: same, anchor: ids[3] });
    await ends(key); // not marked
  });

  // M2 review (P2): a dock renders the pane's transcript in the same commit that removes the card's, so the new mount
  // must take the place the removed one recorded in that commit, not an older record. Both directions, each one commit.
  describe('a mount swapped for another in one commit (a dock, a float)', () => {
    function Swap({ source, at }: { source: TranscriptSource; at: 'pane' | 'card' }) {
      return at === 'pane' ? (
        <section data-at="pane">
          <Transcript source={source} variant="session" />
        </section>
      ) : (
        <aside data-at="card">
          <Transcript source={source} variant="session" />
        </aside>
      );
    }
    const rowAt = (top: number) => rendered().find((row) => startOf(row) <= top && top < startOf(row) + 40)!.dataset.rowId!;
    const shownAt = (id: string) => startOf(rendered().find((row) => row.dataset.rowId === id)!);

    async function swapScene() {
      const metrics = scrollMetrics();
      const key = `transcript-test-${++keys}`;
      const source: TranscriptSource = { key, subscribe: () => () => {}, snapshot: () => Promise.resolve(turns()) };
      const view = render(<Swap source={source} at="pane" />);
      await waitFor(() => expect(useTranscriptStore.getState().entries[key]?.phase).toBe('live'));
      const ids = useTranscriptStore.getState().entries[key].rows.map((row) => row.id);
      // an older record of this session (the last float's), which the swap must not restore
      recordTranscriptScroll(key, { following: false, offset: 120, signature: scrollSignature(ids.map((id) => ({ id }))), anchor: ids[3] });
      const swap = (at: 'pane' | 'card') =>
        act(() => {
          markTranscriptCarry(key);
          view.rerender(<Swap source={source} at={at} />);
        });
      return { metrics, ids, swap, inCard: () => document.querySelector('[data-at="card"] [data-transcript-scroller]') !== null };
    }

    it('a reader scrolled up comes back at the row the removed mount showed, pane to card and card to pane', async () => {
      const { metrics, ids, swap, inCard } = await swapScene();
      metrics.scrollTo(18_000);
      act(() => { fireEvent.wheel(scroller(), { deltaY: -1 }); });
      metrics.scrollTo(410);
      const there = rowAt(scroller().scrollTop); // as the rows there measured
      expect(there).not.toBe(ids[3]);
      swap('card');
      expect(inCard()).toBe(true);
      // the virtualiser re-aims at the row over the next frames, as the rows above it measure
      await waitFor(() => expect(metrics.scrolls.at(-1)).toBe(shownAt(there)));
      expect(screen.getByRole('button', { name: 'Jump to latest' })).toBeTruthy();
      metrics.scrollTo(810);
      const back = rowAt(scroller().scrollTop);
      expect(back).not.toBe(there);
      swap('pane');
      expect(inCard()).toBe(false);
      await waitFor(() => expect(metrics.scrolls.at(-1)).toBe(shownAt(back)));
      expect(screen.getByRole('button', { name: 'Jump to latest' })).toBeTruthy();
    });

    it('a reader at the end stays pinned: the swapped-in mount follows at the end', async () => {
      const { metrics, swap } = await swapScene();
      metrics.scrollTo(18_000);
      swap('card');
      expect(metrics.scrolls.at(-1), 'at the end').toBeGreaterThan(2_000);
      expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();
    });
  });
});

// The long-transcript window's jumps into history (residue 2): what the reader sees while the pages back to a message
// are on their way, and when the jump ends without landing.
describe('a jump to a message older than what is loaded', () => {
  // A source with older history whose walks back the test settles, one at a time.
  function pagedSource() {
    const walks: { target: MessageUuid; settle: (result: SeekResult) => void; progress?: (share: number) => void }[] = [];
    const stopSeek = vi.fn(() => walks.at(-1)?.settle({ outcome: 'stopped' }));
    const source: TranscriptSource = {
      ...sourceOf(deniedThenAnswer()),
      older: {
        state: createStore<OlderPagesState>(() => ({ more: true, loadingOlder: false, olderFailed: null, revision: 0 })),
        loadOlder: () => {},
        seek: (target, progress) => new Promise<SeekResult>((settle) => walks.push({ target, settle, ...(progress && { progress }) })),
        stopSeek,
      },
    };
    return { source, walks, stopSeek };
  }
  const anchor = { messageUuid: 'older' as MessageUuid, blockIndex: 0 };

  it('says it is loading, with how far once known, and Stop gives up the walk', async () => {
    const { source, walks, stopSeek } = pagedSource();
    render(<Transcript source={source} variant="session" />);
    await act(async () => {});
    let reaching!: Promise<unknown>;
    act(() => void (reaching = useTranscriptStore.getState().reachMessage(source.key!, anchor)));
    const bar = await screen.findByTestId('reach');
    expect(bar.textContent).toContain('Finding the message…'); // the word cut (T114)
    expect(walks.map((walk) => walk.target)).toEqual([anchor.messageUuid]);
    act(() => walks[0]!.progress?.(0.4));
    expect(screen.getByTestId('reach').textContent).toContain('40%');
    fireEvent.click(within(screen.getByTestId('reach')).getByRole('button', { name: 'Stop' }));
    expect(stopSeek).toHaveBeenCalled();
    await act(() => reaching);
    expect(screen.queryByTestId('reach')).toBeNull();
  });

  it('says the message is no longer in the transcript when it is in none of the history, until dismissed', async () => {
    const { source, walks } = pagedSource();
    render(<Transcript source={source} variant="session" />);
    await act(async () => {});
    let reaching!: Promise<unknown>;
    act(() => void (reaching = useTranscriptStore.getState().reachMessage(source.key!, anchor)));
    await act(async () => walks[0]!.settle({ outcome: 'absent' }));
    await act(() => reaching);
    expect(screen.getByTestId('reach').dataset.phase).toBe('missing');
    expect(screen.getByTestId('reach').textContent).toContain('That message is no longer in this transcript.');
    fireEvent.click(within(screen.getByTestId('reach')).getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByTestId('reach')).toBeNull();
  });

  it('offers Retry when a page did not load, and walks again on a click', async () => {
    const { source, walks } = pagedSource();
    render(<Transcript source={source} variant="session" />);
    await act(async () => {});
    let reaching!: Promise<unknown>;
    act(() => void (reaching = useTranscriptStore.getState().reachMessage(source.key!, anchor)));
    await act(async () => walks[0]!.settle({ outcome: 'failed', error: 'the host did not answer' }));
    await act(() => reaching);
    expect(screen.getByTestId('reach').textContent).toContain('Earlier messages didn’t load: the host did not answer');
    fireEvent.click(within(screen.getByTestId('reach')).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(walks).toHaveLength(2));
    expect(screen.getByTestId('reach').dataset.phase).toBe('loading');
    await act(async () => walks[1]!.settle({ outcome: 'absent' }));
    await waitFor(() => expect(screen.getByTestId('reach').dataset.phase).toBe('missing'));
  });
});

// UX wave U3b (M3; decision 12, Interfaces §C, ruled R15): the mount places each answer's action row from the list it
// draws, once per change of the list, and a row draws it from the mount's store.
describe('the answers’ action rows', () => {
  const words = () => [...document.querySelectorAll('.transcript-answer-actions')].map((line) => line.previousElementSibling?.textContent); // the answer's body, which the row draws first

  it('stand under the last answer before each prompt and under the list’s last answer, and follow a turn that arrives', async () => {
    const b = builder();
    b.turn('u1', 'Check the gauges.');
    b.text('m1', 0, 'Looking at the log.');
    b.toolUse('t1', 'Read', { file_path: '/work/gauges.csv' }, 'm1', 1);
    b.result('t1', 'station,offset');
    b.text('m2', 0, 'All five are inside the limit.');
    b.end(['u1']);
    b.turn('u2', 'Draft the note.');
    b.text('m3', 0, 'Here is the note.');
    b.end(['u2']);
    let push: (batch: SessionEvent[]) => void = () => {};
    const source: TranscriptSource = { key: `transcript-test-${++keys}`, subscribe: (listener) => ((push = listener), () => {}), snapshot: () => Promise.resolve([...b.events]) };
    render(<Transcript source={source} variant="session" />);
    await waitFor(() => expect(useTranscriptStore.getState().entries[source.key!]?.phase).toBe('live'));
    await waitFor(() => expect(words()).toEqual(['All five are inside the limit.', 'Here is the note.']));
    const from = b.events.length;
    b.turn('u3', 'Send it.');
    b.text('m4', 0, 'Sent.');
    b.end(['u3']);
    act(() => push(b.events.slice(from)));
    await waitFor(() => expect(words()).toEqual(['All five are inside the limit.', 'Here is the note.', 'Sent.']));
  });

  it('make an answer that has one 16 px taller in the list’s first guess', () => {
    const answer = { id: 'text:a' as never, turnId: null, at: '2026-11-15T10:00:00.000Z', kind: 'assistant_text' as const, messageUuid: null, blockIndex: 0, markdown: 'Done.', live: false, phase: 'answer' as const, model: null };
    expect(estimateRow(answer, true) - estimateRow(answer)).toBe(16);
  });
});

// UX wave U3b (M4; decisions 16 and 17, Interfaces §E): while the mount is told a compaction runs, the drawn list's last
// row says so, with the time so far once it reaches a second; nothing of it remains once it is told none runs.
describe('the compaction’s row', () => {
  const T0 = Date.parse('2026-11-15T10:00:00.000Z');
  afterEach(() => void vi.useRealTimers());
  const lastRow = () => [...document.querySelectorAll<HTMLElement>('[data-row-id]')].at(-1)!;

  it('is the last row while `compacting` holds a time, ticks once a second, and goes when it is null', async () => {
    const source = sourceOf(deniedThenAnswer());
    const view = render(<Transcript source={source} variant="session" browserActivity={false} compacting={null} />); // no browser activity: the test's key is no address
    await waitFor(() => expect(useTranscriptStore.getState().entries[source.key!]?.phase).toBe('live'));
    await screen.findByText('Done.');
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] }); // the row's clock, once the history is in
    vi.setSystemTime(T0);
    view.rerender(<Transcript source={source} variant="session" browserActivity={false} compacting={T0} />);
    expect(lastRow().dataset.rowId).toBe('activity:compacting');
    const line = within(lastRow()).getByRole('status');
    expect(line.textContent).toBe('Compacting…');
    act(() => void vi.advanceTimersByTime(1_000));
    expect(line.textContent).toBe('Compacting… 1s');
    expect(within(line).getByRole('timer').textContent).toBe('1s');
    act(() => void vi.advanceTimersByTime(61_000));
    expect(line.textContent).toBe('Compacting… 1m 02s');
    view.rerender(<Transcript source={source} variant="session" browserActivity={false} compacting={null} />);
    expect(document.querySelector('[data-row-id="activity:compacting"]')).toBeNull();
    expect(screen.queryByText(/Compacting…/)).toBeNull();
  });

  it('is guessed at the turn line’s height before it is measured', () => {
    const activity = { id: 'activity:compacting' as never, turnId: null, at: '2026-11-15T10:00:00.000Z', kind: 'activity' as const, activity: 'compacting' as const, since: '2026-11-15T10:00:00.000Z' };
    expect(estimateRow(activity)).toBe(40);
  });
});

// UX wave U6b-4c (docs/doperpowers/plans/2026-11-18-ux-wave-U6b-4c-markdown-links.md, decision 9): a child's mount gives its
// rows an `openFile` that adds the agent's id to the options, so every click source (a path link, a read's chip, an edit's
// chip, an anchored comment's chip) carries it with no edit of its own; a session's own transcript adds none. Invented paths.
describe('the agent’s id on what a child’s transcript opens', () => {
  const SESSION = at('app-parent' as AppSessionId);
  const ANCHOR: Anchor = { kind: 'file-line', locator: '/x/anchored.txt#L4', label: 'anchored.txt:4', path: '/x/anchored.txt', line: 4 };
  const HUNK = { oldStart: 7, oldLines: 1, newStart: 7, newLines: 1, lines: ['-a', '+b'] };
  function events() {
    const b = builder();
    b.emit('turn.started', { userMessageUuid: uuid('u1'), origin: 'human' });
    b.emit('user.message', { messageUuid: uuid('u1'), content: anchoredMessage({ anchor: ANCHOR, text: 'Why twice?', destination: 'main', screenshot: false }), isReplay: false, isSynthetic: false, origin: 'human', bash: null });
    b.toolUse('t1', 'Read', { file_path: '/x/read.txt' });
    b.result('t1', '1\tread');
    b.toolUse('t2', 'Edit', { file_path: '/x/edited.txt', old_string: 'a', new_string: 'b' });
    b.result('t2', 'ok', { structured: { filePath: '/x/edited.txt', structuredPatch: [HUNK] } });
    b.text('m1', 0, 'Wrote [the notes](/x/linked.txt).');
    b.end(['u1']);
    return b.events;
  }
  // Every click source of the mount, clicked once, in this order; what `openFile` heard
  async function clicked(variant: 'session' | 'child', key: string, agentId?: AgentId) {
    const source: TranscriptSource = { key, ...(agentId && { agentId }), subscribe: () => () => {}, snapshot: () => Promise.resolve(events()) };
    const openFile = vi.fn();
    render(<Transcript source={source} variant={variant} actions={{ openFile }} browserActivity={false} />);
    await waitFor(() => expect(useTranscriptStore.getState().entries[key]?.phase).toBe('live'));
    act(() => useTranscriptStore.getState().expandAll(key, { cells: true }));
    const chips: [string, string | null][] = [
      ['[data-chip="path"]', '/x/linked.txt'], // ticket 815: a link's and a read chip's path is their tip, in their description
      ['.transcript-read .transcript-chip', '/x/read.txt'],
      ['.transcript-chip[title="/x/edited.txt"]', null],
      ['[data-chip="anchor"]', null],
    ];
    for (const [selector, path] of chips) {
      const chip = () => [...document.querySelectorAll(selector)].find((element) => path === null || accessibleDescription(element) === path);
      await waitFor(() => expect(chip()).toBeDefined());
      fireEvent.click(chip()!);
    }
    return openFile.mock.calls as [string, number | undefined, AppSessionId | null, { main?: boolean; agent?: string } | undefined][];
  }

  it('a child’s link, read chip, edit chip and anchored comment each open with the agent’s id; a session’s own add none', async () => {
    const child = await clicked('child', `${SESSION}:agent-x`, 'agent-x' as AgentId);
    expect(child.map(([path, line, session, options]) => [path, line, session, options?.agent])).toEqual([
      ['/x/linked.txt', undefined, SESSION, 'agent-x'],
      ['/x/read.txt', undefined, SESSION, 'agent-x'],
      ['/x/edited.txt', 7, SESSION, 'agent-x'],
      ['/x/anchored.txt', 4, SESSION, 'agent-x'],
    ]);
    expect(child[0][3]).toEqual({ main: false, agent: 'agent-x' }); // the link's own option kept beside it
    cleanup();
    const own = await clicked('session', SESSION);
    expect(own.map(([path, line, session, options]) => [path, line, session, options?.agent])).toEqual([
      ['/x/linked.txt', undefined, SESSION, undefined],
      ['/x/read.txt', undefined, SESSION, undefined],
      ['/x/edited.txt', 7, SESSION, undefined],
      ['/x/anchored.txt', 4, SESSION, undefined],
    ]);
    expect(own.every(([, , , options]) => options === undefined || !('agent' in options))).toBe(true);
  });

  // The medium review's finding 4: a mount that opens no file (the desk's drill-in) keeps an image chip inert in a child's
  // transcript too, though the child adds the agent's id to every open; where files open, the chip opens with that id
  it('a child’s image chip opens with the agent’s id where files open, and is no control where none do', async () => {
    const key = `${SESSION}:agent-z`;
    const images = () => {
      const b = builder();
      b.emit('turn.started', { userMessageUuid: uuid('u1'), origin: 'human' });
      b.text('m1', 0, 'The shot: ![shot](/x/shot.png)');
      b.end(['u1']);
      return b.events;
    };
    const source: TranscriptSource = { key, agentId: 'agent-z' as AgentId, subscribe: () => () => {}, snapshot: () => Promise.resolve(images()) };
    render(<Transcript source={source} variant="child" browserActivity={false} />);
    await waitFor(() => expect(document.querySelector('[data-chip="image"]')).not.toBeNull());
    expect(document.querySelector('[data-chip="image"]')!.tagName, 'no opener: inert').toBe('SPAN');
    cleanup();
    const openFile = vi.fn();
    render(<Transcript source={source} variant="child" actions={{ openFile }} browserActivity={false} />);
    await waitFor(() => expect(document.querySelector('button[data-chip="image"]')).not.toBeNull());
    fireEvent.click(document.querySelector('button[data-chip="image"]')!);
    expect(openFile.mock.calls).toEqual([['/x/shot.png', undefined, SESSION, { main: false, agent: 'agent-z' }]]);
  });

  it('a child’s mount whose source names no agent adds none', async () => {
    const calls = await clicked('child', `${SESSION}:unnamed`);
    expect(calls.every(([, , , options]) => options === undefined || !('agent' in options))).toBe(true);
    expect(calls).toHaveLength(4);
  });

  // The branch panel (scalpel-2, finding 3): a drill-in left on screen after `/clear` names the conversation it was drawn
  // for, not the one the session is in when the link is clicked, so the daemon can keep Q11's refusal
  it('a child’s opens carry the conversation the session was in when the mount took its source, also after the session moved to another (`/clear`; the branch panel)', async () => {
    const engine = (id: string) => useSessions.setState({ records: new Map([[SESSION, record(SESSION, { engineSessionId: id as SessionId })]]) });
    onTestFinished(() => useSessions.setState({ records: new Map() }));
    engine('engine-drawn');
    const key = `${SESSION}:agent-y`;
    const source: TranscriptSource = { key, agentId: 'agent-y' as AgentId, subscribe: () => () => {}, snapshot: () => Promise.resolve(events()) };
    const openFile = vi.fn();
    render(<Transcript source={source} variant="child" actions={{ openFile }} browserActivity={false} />);
    await waitFor(() => expect(useTranscriptStore.getState().entries[key]?.phase).toBe('live'));
    act(() => engine('engine-cleared'));
    const link = () => [...document.querySelectorAll('[data-chip="path"]')].find((element) => accessibleDescription(element) === '/x/linked.txt');
    await waitFor(() => expect(link()).toBeDefined());
    fireEvent.click(link()!);
    expect(openFile.mock.calls[0]?.[3]).toEqual({ main: false, agent: 'agent-y', conversation: 'engine-drawn' });
  });
});
