// The prompt chords and the message arrows in a mounted transcript (UX wave U3b, landing 2, M7; docs/doperpowers/plans/
// 2026-11-15-ux-wave-U3b-transcript-rows-find.md, decisions 24 to 26, Interfaces §G and §I; acceptance 23's and 24's
// unit halves; the controller's rulings on M7's review). happy-dom has no layout, so where a row lands is the scenes' (M11); these hold what is asked of the list
// and the store, where the keyboard goes, the tint, and which presses the arrows take.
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
// A MAWS session pane's mount by default (`navigationKeys`, as the slots give it); 'desk', a session's without it
async function mounted(variant: 'session' | 'child' | 'desk' = 'session') {
  const events = threeTurns();
  const source: TranscriptSource = { key: `prompt-keys-${++keys}`, subscribe: () => () => {}, snapshot: () => Promise.resolve(events) };
  const pane = document.body.appendChild(document.createElement('div'));
  const outside = document.body.appendChild(document.createElement('textarea'));
  const view = render(<Transcript source={source} variant={variant === 'child' ? 'child' : 'session'} navigationKeys={variant === 'session'} />, { container: pane });
  await waitFor(() => expect(useTranscriptStore.getState().entries[source.key!]?.phase).toBe('live'));
  return { key: source.key!, pane, outside, view };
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

describe('a message row', () => {
  it('is marked for the arrows when it is a prompt or an answer, and no other row is', async () => {
    const { pane } = await mounted();
    const marked = [...pane.querySelectorAll<HTMLElement>('.transcript-row[data-message]')].map((row) => row.dataset.kind);
    expect(marked.filter((kind) => kind === 'user')).toHaveLength(3);
    expect(marked.filter((kind) => kind === 'assistant_text')).toHaveLength(3); // the three answers, not the commentary
    expect(marked.every((kind) => kind === 'user' || kind === 'assistant_text')).toBe(true);
  });
});

describe('the pane controls', () => {
  it('a session transcript registers its own, found by the pane that holds it', async () => {
    const { pane } = await mounted();
    expect(controlsOf(pane).root).toBe(pane.querySelector('.transcript'));
    expect(controlsOf(pane).find).not.toBeNull(); // M10: the lazy host's
  });

  it('a child transcript registers none', async () => {
    const { pane } = await mounted('child');
    expect(paneControlsIn(pane)).toBeNull();
  });

  it('a session transcript the mount does not opt in (the desk’s) registers none, and its arrows stay the list’s', async () => {
    const { key, pane } = await mounted('desk');
    expect(paneControlsIn(pane)).toBeNull();
    act(() => useTranscriptStore.getState().jumpTo(key, useTranscriptStore.getState().entries[key].rows.find((row) => row.kind === 'user')!.id, { align: 'start' }));
    await handled(key);
    expect(focusedRow()).toBe('user: prompt 1');
    expect(fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })).toBe(true); // not prevented
    expect(request(key)).toBeNull();
  });
});

describe('the prompt chords', () => {
  it('walk the prompts from the first row in view, then from the prompt last jumped to, each taking the keyboard', async () => {
    const { key, pane } = await mounted();
    const walk: (string | null)[] = [];
    for (const direction of [1, 1, 1, -1] as const) {
      act(() => controlsOf(pane).prompt(direction, 'transcript'));
      await handled(key);
      walk.push(focusedRow());
    }
    expect(walk).toEqual(['user: prompt 1', 'user: prompt 2', 'user: prompt 3', 'user: prompt 2']); // the first row in view is the time above prompt 1
  });

  it('jump to the prompt’s top with 20 px kept above it', async () => {
    const { key, pane } = await mounted();
    act(() => controlsOf(pane).prompt(1, 'transcript'));
    expect(request(key)).toMatchObject({ align: 'start', gap: 20 });
    expect(request(key)).not.toHaveProperty('keepFocus');
    await handled(key);
  });

  it('pressed from elsewhere, jump without taking the keyboard', async () => {
    const { key, pane, outside } = await mounted();
    outside.focus();
    act(() => controlsOf(pane).prompt(1, 'elsewhere'));
    expect(request(key)).toMatchObject({ align: 'start', gap: 20, keepFocus: true });
    await handled(key);
    expect(document.activeElement).toBe(outside);
  });

  it('jump to nothing past the last prompt or above the first, and leave the keyboard where it is', async () => {
    const { key, pane } = await mounted();
    for (let n = 0; n < 3; n++) {
      act(() => controlsOf(pane).prompt(1, 'transcript'));
      await handled(key);
    }
    expect(focusedRow()).toBe('user: prompt 3');
    act(() => controlsOf(pane).prompt(1, 'transcript')); // past prompt 3: the list's end
    expect(request(key)).toBeNull();
    expect(focusedRow()).toBe('user: prompt 3');
    fireEvent.wheel(pane.querySelector('[data-transcript-scroller]')!, { deltaY: -100 });
    act(() => controlsOf(pane).prompt(-1, 'transcript')); // from the first row in view, the top here: no prompt above it
    expect(request(key)).toBeNull();
  });

  it('start again from the first row in view once the reader scrolled', async () => {
    const { key, pane } = await mounted();
    act(() => controlsOf(pane).prompt(1, 'transcript'));
    await handled(key);
    act(() => controlsOf(pane).prompt(1, 'transcript'));
    await handled(key);
    fireEvent.wheel(pane.querySelector('[data-transcript-scroller]')!, { deltaY: -100 });
    act(() => controlsOf(pane).prompt(1, 'transcript')); // from the top row again, not from prompt 2
    await handled(key);
    expect(focusedRow()).toBe('user: prompt 1');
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

  it('keep their place through Home, End, the page keys and Space pressed in the transcript, which move nothing here', async () => {
    const { key, pane } = await mounted();
    act(() => controlsOf(pane).prompt(1, 'transcript'));
    await handled(key);
    for (const init of [{ key: 'Home' }, { key: 'End' }, { key: 'PageDown' }, { key: ' ' }]) fireEvent.keyDown(document.activeElement!, init);
    act(() => controlsOf(pane).prompt(1, 'transcript'));
    await handled(key);
    expect(focusedRow()).toBe('user: prompt 2');
  });

  it('tint the prompt jumped to, and none under reduced motion', async () => {
    const { key, pane } = await mounted();
    act(() => controlsOf(pane).prompt(1, 'transcript'));
    await handled(key);
    expect(prompts(pane).map((row) => row.hasAttribute('data-tint'))).toEqual([true, false, false]);
    const quiet = { onchange: null, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false };
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({ matches: query.includes('reduce'), media: query, ...quiet }) as MediaQueryList);
    act(() => controlsOf(pane).prompt(1, 'transcript'));
    await handled(key);
    expect(prompts(pane)[1]!.hasAttribute('data-tint')).toBe(false);
  });
});

describe('the message arrows', () => {
  const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });

  it('after a prompt chord, move between the messages, skipping commentary, and do nothing at the ends', async () => {
    const { key, pane } = await mounted();
    act(() => controlsOf(pane).prompt(1, 'transcript'));
    await handled(key);
    const walk: (string | null)[] = [focusedRow()];
    for (const arrow of ['ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown'] as const) {
      press(arrow);
      await handled(key);
      walk.push(focusedRow());
    }
    // the last press, on the last message, does nothing
    expect(walk).toEqual([
      'user: prompt 1', 'assistant_text: Answer 1.', 'user: prompt 2', 'assistant_text: Answer 2.', 'user: prompt 2', 'assistant_text: Answer 2.',
      'user: prompt 3', 'assistant_text: Answer 3.', 'assistant_text: Answer 3.',
    ]);
  });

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

  it('act on a message a jump focused, though a pointer press on it, with the keyboard elsewhere since, came in the 500 ms before', async () => {
    const { key, pane, outside } = await mounted();
    let now = 1_000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const first = prompts(pane)[0]!;
    fireEvent.pointerDown(first);
    act(() => outside.focus());
    now += 100;
    act(() => controlsOf(pane).prompt(1, 'transcript'));
    await handled(key);
    expect(focusedRow()).toBe('user: prompt 1');
    expect(fireEvent.keyDown(first, { key: 'ArrowDown' })).toBe(false);
  });

  it('leave Home, End, the page keys and a modified arrow to the list', async () => {
    const { key, pane } = await mounted();
    act(() => controlsOf(pane).prompt(1, 'transcript'));
    await handled(key);
    const row = document.activeElement!;
    for (const init of [{ key: 'Home' }, { key: 'End' }, { key: 'PageDown' }, { key: 'PageUp' }, { key: 'ArrowDown', shiftKey: true }, { key: 'ArrowDown', altKey: true }])
      expect(fireEvent.keyDown(row, init), JSON.stringify(init)).toBe(true);
    expect(focusedRow()).toBe('user: prompt 1');
  });

  it('do nothing on an element inside a message, or with the focus in a field', async () => {
    const { pane, outside } = await mounted();
    outside.focus();
    expect(fireEvent.keyDown(outside, { key: 'ArrowDown' })).toBe(true);
    const inside = prompts(pane)[0]!.querySelector<HTMLElement>('button');
    if (inside) {
      inside.focus();
      expect(fireEvent.keyDown(inside, { key: 'ArrowDown' })).toBe(true);
    }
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

  for (const [how, moveOn, again] of [
    ['is performed again at install with the keyboard where it was kept', () => {}, true],
    ['is not once the keyboard went elsewhere since', (other: HTMLElement) => other.focus(), false],
  ] as const) {
    it(how, async () => {
      const events = threeTurns();
      const key = `prompt-keys-${++keys}`;
      const composer = document.body.appendChild(document.createElement('textarea'));
      const other = document.body.appendChild(document.createElement('button'));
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
      act(() => moveOn(other));
      const runFrames = holdFrames();
      await act(async () => resolve(disk(events)));
      await phase(key, 'live');
      expect(request(key) !== null, 'the re-resolved jump waits for its frame').toBe(again);
      runFrames();
      expect(request(key)).toBeNull();
      expect(document.activeElement).toBe(again ? composer : other);
    });
  }
});
