// @vitest-environment happy-dom
// When a mounted view starts a round of reads of the mod's summaries (UX wave U2b; the execution document, §M, "The
// reads"; M7's review, finding 1): at each close of a stretch and each end of a turn, told by their own identities (a
// stretch newly closed, by its key; a turn newly ended, by its id), so a batch that brings several of them, or one
// that ends a turn and starts the next, still starts a round. Several in one batch start one round. Every text is
// invented.
import type { SessionEvent } from '@shared/graph/events';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { at } from '../../../../../test/support/machine';
import { resetSurfaceRegistry } from '../../engine-surface/registry';
import { useSessions } from '../../stores/sessions';
import { BASH_RESULT, builder } from '../../transcript/model/test-events';
import type { TranscriptSource } from '../../transcript/source/types';
import { Transcript } from '../../transcript/view/Transcript';

const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!;
const environment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const actEnvironment = environment.IS_REACT_ACT_ENVIRONMENT;
beforeAll(() => {
  environment.IS_REACT_ACT_ENVIRONMENT = true; // the pushes are wrapped in act()
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      if (this.hasAttribute('data-transcript-scroller')) return 4000;
      if (this.hasAttribute('data-index')) return 40;
      return 0;
    },
  });
});
afterAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offsetHeight);
  environment.IS_REACT_ACT_ENVIRONMENT = actEnvironment;
});
afterEach(() => {
  cleanup();
  resetSurfaceRegistry();
  useSessions.setState({ engine: new Map() });
});

let keys = 0;
function sourceOf(events: SessionEvent[]) {
  let listener: ((batch: SessionEvent[]) => void) | null = null;
  const source: TranscriptSource = {
    key: at(`read-moments-${++keys}`),
    subscribe(l) {
      listener = l;
      return () => (listener = null);
    },
    snapshot: () => Promise.resolve(events),
  };
  return { source, push: (batch: SessionEvent[]) => act(() => listener?.(batch)) };
}

const call = (b: ReturnType<typeof builder>, id: string, description: string) => {
  b.toolUse(id, 'Bash', { command: 'true', description });
  b.result(id, 'ok', { structured: BASH_RESULT('ok') });
};

/**
 * A closed turn with its message (so the view is in force), then a turn still running: a call and a message, so its
 * stretch has closed; then steps, each answering how many rounds it started.
 */
async function sequence() {
  const b = builder();
  b.turn('u0', 'Find the notes');
  call(b, 't0', 'Find the notes');
  b.text('m0', 0, '<message>Found the notes.</message>');
  b.end(['u0']);
  b.turn('u1', 'Tidy the notes');
  call(b, 'ta', 'Read the first notes');
  b.text('ma', 0, '<message>Read the first notes.</message>');
  const { source, push } = sourceOf([...b.events]);
  const moved = vi.fn();
  const view = render(<Transcript source={source} variant="session" ownerLane atRest={false} summaries={{ stored: [], moved }} />);
  await waitFor(() => expect(screen.queryAllByRole('button', { name: /^› / }).length).toBeGreaterThan(0));
  const rounds = async (step: () => void | Promise<void>) => {
    const before = moved.mock.calls.length;
    await step();
    return moved.mock.calls.length - before;
  };
  const batch = (add: (b: ReturnType<typeof builder>) => void) => async () => {
    const from = b.events.length;
    add(b);
    await push(b.events.slice(from));
  };
  const rest = (resting: boolean) => () => view.rerender(<Transcript source={source} variant="session" ownerLane atRest={resting} summaries={{ stored: [], moved }} />);
  return { rounds, batch, rest };
}

describe('a round of reads at each close of a stretch and each end of a turn, in a mounted view', () => {
  it('a batch that closes a second stretch while the first stays closed and the turn runs on starts a round', async () => {
    const { rounds, batch } = await sequence();
    const second = batch((b) => {
      call(b, 'tb', 'Read the second notes');
      b.text('mb', 0, '<message>Read the second notes.</message>');
    });
    expect(await rounds(second)).toBe(1);
  });

  it('a batch that ends the turn and starts the next starts a round', async () => {
    const { rounds, batch } = await sequence();
    const next = batch((b) => {
      b.end(['u1']);
      b.turn('u2', 'And the rest?');
      call(b, 'tc', 'Read the rest');
    });
    expect(await rounds(next)).toBe(1);
  });

  // A session whose turns' state comes from the disk while whether one runs is the bridge port's word (`atRest`): the
  // two arrive apart. A turn counts as ended by "none runs" only once this view saw it run.
  it('the port says the turn is over before the disk does, and the next turn starts on disk while the port still says none runs: one round at each end', async () => {
    const { rounds, batch, rest } = await sequence();
    expect(await rounds(rest(true))).toBe(1); // the port: the turn is over
    expect(await rounds(batch((b) => b.end(['u1'])))).toBe(0); // the disk's end of it
    expect(await rounds(batch((b) => b.turn('u2', 'Then the rest')))).toBe(0); // the next turn's rows, at rest
    expect(await rounds(rest(false))).toBe(0); // the port: it runs
    expect(await rounds(batch((b) => call(b, 'tb', 'Read the rest')))).toBe(0);
    expect(await rounds(batch((b) => b.end(['u2'])))).toBe(1);
  });
});
