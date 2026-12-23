// The prompt chords and the message arrows in a mounted transcript (UX wave U3b, landing 2, M7; docs/doperpowers/plans/
// 2026-11-15-ux-wave-U3b-transcript-rows-find.md, decisions 24 to 26, Interfaces §G and §I; acceptance 23's and 24's
// unit halves; the controller's rulings on M7's review). happy-dom has no layout, so where a row lands is the scenes' (M11); these hold what is asked of the list
// and the store, where the keyboard goes, and which presses the arrows take.
import type { EventId } from '@shared/graph/ids';
import type { SessionEvent } from '@shared/graph/events';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { useTranscriptStore } from '../../stores/transcript';
import { BASH_RESULT, builder } from '../model/test-events';
import type { TranscriptSource } from '../source/types';
import { paneControlsIn, type PaneControls } from './pane-controls';
import { Transcript } from './Transcript';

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
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// Three closed turns, each the owner's prompt and an answer; the second also commentary before a call, which is no stop.
function threeTurns(): SessionEvent[] {
  const b = builder();
  for (const n of ['1', '2', '3']) {
    b.turn(`u${n}`, `prompt ${n}`);
    if (n === '2') {
      b.text('c2', 0, 'Looking.');
      b.toolUse('t2', 'Bash', { command: 'ls' }, 'c2', 1);
      b.result('t2', 'a', { structured: BASH_RESULT('a') });
    }
    b.text(`m${n}`, 0, `Answer ${n}.`);
    b.end([`u${n}`]);
  }
  return b.events;
}

let keys = 0;
// A MAWS session pane's mount by default (`navigationKeys`, as the slots give it)
async function mounted(variant: 'session' | 'child' = 'session') {
  const events = threeTurns();
  const source: TranscriptSource = { key: `prompt-keys-${++keys}`, subscribe: () => () => {}, snapshot: () => Promise.resolve(events) };
  const pane = document.body.appendChild(document.createElement('div'));
  const outside = document.body.appendChild(document.createElement('textarea'));
  render(<Transcript source={source} variant={variant} navigationKeys={variant === 'session'} />, { container: pane });
  await waitFor(() => expect(useTranscriptStore.getState().entries[source.key!]?.phase).toBe('live'));
  return { key: source.key!, pane, outside };
}

const controlsOf = (pane: HTMLElement) => paneControlsIn(pane) as PaneControls;
const handled = (key: string) => waitFor(() => expect(useTranscriptStore.getState().entries[key].jump).toBeNull());
// The kind of the row that holds the keyboard, and the words of its message.
const focusedRow = () => {
  const row = document.activeElement?.closest<HTMLElement>('.transcript-row');
  return row ? `${row.dataset.kind}: ${row.querySelector('.transcript-user-content, .transcript-answer')?.textContent?.trim()}` : null;
};
const request = (key: string) => useTranscriptStore.getState().entries[key].jump;
const prompts = (pane: HTMLElement) => [...pane.querySelectorAll<HTMLElement>('.transcript-row[data-kind="user"]')];

describe('the pane controls', () => {
  it('a child transcript registers none', async () => {
    const { pane } = await mounted('child');
    expect(paneControlsIn(pane)).toBeNull();
  });
});

describe('the prompt chords', () => {
  it('pressed from elsewhere, jump without taking the keyboard', async () => {
    const { key, pane, outside } = await mounted();
    outside.focus();
    act(() => controlsOf(pane).prompt(1, 'elsewhere'));
    expect(request(key)).toMatchObject({ align: 'start', gap: 20, keepFocus: true });
    await handled(key);
    expect(document.activeElement).toBe(outside);
  });

  it('keep their place through a press in the transcript, and start again after an accepted send took the list to its end', async () => {
    const { key, pane } = await mounted();
    act(() => controlsOf(pane).prompt(1, 'transcript'));
    await handled(key);
    fireEvent.pointerDown(prompts(pane)[0]!); // a press on a row (to select its text) moves nothing
    act(() => controlsOf(pane).prompt(1, 'transcript'));
    await handled(key);
    expect(focusedRow()).toBe('user: prompt 2');
    act(() => useTranscriptStore.getState().requestSendFollow(key)); // an accepted send: the list goes to its end
    act(() => controlsOf(pane).prompt(1, 'transcript')); // from the first row in view again, not from prompt 2
    await handled(key);
    expect(focusedRow()).toBe('user: prompt 1');
  });
});

describe('the message arrows', () => {
  const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });

  it('do nothing on a message a pointer press focused in the 500 ms before, and act once the focus came later', async () => {
    const { key, pane } = await mounted();
    let now = 1_000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const first = prompts(pane)[0]!;
    fireEvent.pointerDown(first);
    now += 100;
    act(() => first.focus());
    expect(fireEvent.keyDown(first, { key: 'ArrowDown' })).toBe(true); // not prevented: the list scrolls as today
    expect(focusedRow()).toBe('user: prompt 1');
    act(() => first.blur());
    fireEvent.pointerDown(first);
    now += 600;
    act(() => first.focus());
    expect(fireEvent.keyDown(first, { key: 'ArrowDown' })).toBe(false);
    await handled(key);
    expect(focusedRow()).toBe('assistant_text: Answer 1.');
  });

  it('act on a message a jump went back to, though a pointer press on it came in the 500 ms before', async () => {
    const { key, pane } = await mounted();
    let now = 1_000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const first = prompts(pane)[0]!;
    fireEvent.pointerDown(first);
    act(() => first.focus()); // the pointer's focus
    now += 100;
    act(() => controlsOf(pane).prompt(1, 'transcript')); // from the time row above it: prompt 1, already focused
    await handled(key);
    expect(focusedRow()).toBe('user: prompt 1');
    expect(fireEvent.keyDown(first, { key: 'ArrowDown' })).toBe(false);
    await handled(key);
    expect(focusedRow()).toBe('assistant_text: Answer 1.');
  });
});

// A jump that leaves the keyboard where it is, asked while a staged restart holds the old rows, is shown on them; the
// install re-resolves it over the fresh history, and with the keyboard still where it was kept the view performs it
// again there (its frame is held to tell a performed jump, handled once the frame comes, from one passed over at once)
describe('a staged jump that left the keyboard where it was', () => {
  const disk = (events: SessionEvent[]) => events.map((event) => ({ ...event, id: `disk:${event.id}` as EventId, seq: null }));
  const phase = (key: string, want: string) => waitFor(() => expect(useTranscriptStore.getState().entries[key]?.phase).toBe(want));
  function holdFrames() {
    const frames = new Map<number, FrameRequestCallback>();
    let next = 0;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((frame) => {
      frames.set(++next, frame);
      return next;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => void frames.delete(id));
    return () => act(() => {
      const due = [...frames.values()];
      frames.clear();
      due.forEach((frame) => frame(performance.now()));
    });
  }

  it('is performed again at install with the keyboard where it was kept', async () => {
    const events = threeTurns();
    const key = `prompt-keys-${++keys}`;
    const composer = document.body.appendChild(document.createElement('textarea'));
    const first = render(<Transcript source={{ key, subscribe: () => () => {}, snapshot: () => Promise.resolve(events) }} variant="session" navigationKeys />);
    await phase(key, 'live');
    first.unmount(); // the tab left: the key's rows stay
    let resolve: (events: SessionEvent[]) => void = () => {};
    render(<Transcript source={{ key, subscribe: () => () => {}, snapshot: () => new Promise((r) => (resolve = r)) }} variant="session" navigationKeys />);
    await phase(key, 'hydrating');
    act(() => composer.focus());
    const target = useTranscriptStore.getState().entries[key].rows.find((row) => row.kind === 'user')!.id;
    act(() => useTranscriptStore.getState().jumpTo(key, target, { align: 'start', gap: 20, focus: false }));
    await handled(key); // shown on the old rows
    const runFrames = holdFrames();
    await act(async () => resolve(disk(events)));
    await phase(key, 'live');
    expect(request(key) !== null, 'the re-resolved jump waits for its frame').toBe(true);
    runFrames();
    expect(request(key)).toBeNull();
    expect(document.activeElement).toBe(composer);
  });
});
