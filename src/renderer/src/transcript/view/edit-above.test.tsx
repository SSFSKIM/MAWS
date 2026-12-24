// Edit above a compaction in a mounted transcript (UX wave U3b, landing 2; docs/doperpowers/plans/2026-11-15-ux-wave-U3b-
// transcript-rows-find.md, decision 35, Interfaces §P, Acceptance 28; ticket 698): the mount weighs the launches that
// made the boundaries each message's rewind crosses against the session's running launch, which its actions' hook gives,
// and a change of that launch or of its process re-renders the rows whose entry changed and no other.
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId } from '@shared/graph/ids';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { create } from 'zustand';
import { at } from '../../../../../test/support/machine';
import { useTranscriptStore } from '../../stores/transcript';
import type { RowId } from '../model/rows';
import { builder } from '../model/test-events';
import type { TranscriptSource } from '../source/types';
import type { TranscriptActions } from './context';
import { spyActions } from './rows/test-support';
import { Transcript } from './Transcript';

// Every render of a message asks its entry once (a hook, which the React Compiler never skips): the probe of which rows
// re-render
const asked = vi.hoisted(() => [] as string[]);
vi.mock('./context', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./context')>();
  return { ...actual, useEditAbove: (id: RowId) => (asked.push(id), actual.useEditAbove(id)) };
});

// happy-dom has no layout: give the scroller a viewport and every row a height so the virtualiser mounts rows.
const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!;
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.hasAttribute('data-transcript-scroller') ? 2000 : this.hasAttribute('data-index') ? 40 : 0;
    },
  });
});
afterAll(() => Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offsetHeight));
afterEach(cleanup);

const COMPACTED = { trigger: 'manual', preTokens: 18_000, postTokens: 3_000, logicalParentUuid: null, historical: false };

// Three prompts with a compaction after each of the first two: the first made by an earlier launch, L0, the second by
// the running one, L1, each boundary's id in the engine host's form (`<app>:<launch>:<seq>:<n>`)
function twoProcesses(): SessionEvent[] {
  const b = builder();
  b.turn('u1', 'Survey the north field.');
  b.text('m1', 0, 'Seven gauges read low.');
  b.end(['u1']);
  b.emit('boundary.compaction', COMPACTED, { id: 'app-edit:L0:12:0' });
  b.turn('u2', 'Recheck the low gauges.');
  b.text('m2', 0, 'Two of them are fine.');
  b.end(['u2']);
  b.emit('boundary.compaction', COMPACTED, { id: 'app-edit:L1:5:0' });
  b.turn('u3', 'Order parts for the rest.');
  b.text('m3', 0, 'Ordered five.');
  b.end(['u3']);
  return b.events;
}

let keys = 0;
const sourceOf = (events: SessionEvent[]): TranscriptSource => ({ key: at(`app-edit-${++keys}`), subscribe: () => () => {}, snapshot: () => Promise.resolve(events) });

// The session's engine status as the sessions store would hold it: its launch and its process
const useStatus = create<{ launchId: string; process: 'ready' | 'exiting' | 'exited' } | null>(() => null);
const useRunningLaunch = vi.fn((appSessionId: AppSessionId) => (void appSessionId, useStatus((status) => (status === null || status.process !== 'ready' ? null : status.launchId))));

// M7a's review, finding 1: a compaction an earlier launch made between turns, then a rewind that hid the turn before it
function rewoundOverCompaction(): SessionEvent[] {
  const b = builder();
  for (const [u, words] of [['u0', 'Count the gauges.'], ['u1', 'Survey the north field.'], ['u2', 'Recheck the low gauges.']] as const) {
    b.turn(u, words);
    b.text(`m-${u}`, 0, `Done with ${u}.`);
    b.end([u]);
  }
  b.emit('boundary.compaction', COMPACTED, { id: 'app-edit:L0:30:0' });
  b.emit('boundary.rewind', { targetMessageUuid: 'u2' as never, precedingAssistantUuid: null, prefillText: 'Recheck the low gauges.' }, { id: 'app-edit:L1:4:0' });
  b.turn('u3', 'Order parts for the rest.');
  b.text('m-u3', 0, 'Ordered five.');
  b.end(['u3']);
  return b.events;
}

async function mount(actions: Partial<TranscriptActions>, events = twoProcesses(), messages = 3) {
  const source = sourceOf(events);
  render(<Transcript source={source} variant="session" actions={actions} />);
  await waitFor(() => expect(useTranscriptStore.getState().entries[source.key!]?.phase).toBe('live'));
  await waitFor(() => expect(screen.getAllByRole('region', { name: 'Your message' })).toHaveLength(messages));
  return source.key!;
}

/** Each message's words and whether it draws Edit, in the list's order. */
const edits = () =>
  screen.getAllByRole('region', { name: 'Your message' }).map((message) => [message.querySelector('[data-user-content]')!.textContent, within(message).queryByRole('button', { name: 'Edit' }) !== null]);

describe('Edit above a compaction, in a mounted transcript', () => {
  afterEach(() => useStatus.setState(null, true));

  it('is drawn between the boundaries and below them while the later one’s launch runs, never above the earlier one’s', async () => {
    useStatus.setState({ launchId: 'L1', process: 'ready' }, true);
    const key = await mount({ ...spyActions(), useRunningLaunch });
    expect(edits()).toEqual([
      ['Survey the north field.', false], // its rewind crosses L0's boundary too: the running process never held it
      ['Recheck the low gauges.', true],
      ['Order parts for the rest.', true], // below every compaction: today's Edit
    ]);
    expect(useRunningLaunch).toHaveBeenCalledWith(key);
  });

  it('goes above the boundary when the process ends, and no other row re-renders', async () => {
    useStatus.setState({ launchId: 'L1', process: 'ready' }, true);
    await mount({ ...spyActions(), useRunningLaunch });
    asked.length = 0;
    act(() => useStatus.setState({ launchId: 'L1', process: 'exiting' }, true));
    expect(edits()).toEqual([['Survey the north field.', false], ['Recheck the low gauges.', false], ['Order parts for the rest.', true]]);
    expect(asked).toEqual(['user:u2']); // the one message whose entry changed
    asked.length = 0;
    act(() => useStatus.setState({ launchId: 'L1', process: 'exited' }, true));
    expect(asked).toEqual([]); // no entry changed
  });

  it('does not change on the live branch when the reader reveals a rewound branch that holds a compaction', async () => {
    useStatus.setState({ launchId: 'L1', process: 'ready' }, true);
    const key = await mount({ ...spyActions(), useRunningLaunch }, rewoundOverCompaction());
    const live = [['Count the gauges.', true], ['Survey the north field.', true], ['Order parts for the rest.', true]];
    expect(edits()).toEqual(live);
    act(() => useTranscriptStore.getState().toggleBoundary(key, 'boundary:app-edit:L1:4:0' as RowId));
    await waitFor(() => expect(screen.getAllByRole('region', { name: 'Your message' })).toHaveLength(4)); // the branch's message, drawn muted
    expect(edits().filter(([words]) => words !== 'Recheck the low gauges.')).toEqual(live);
  });
});
