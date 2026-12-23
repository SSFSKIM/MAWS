// Edit above a compaction over probe 7b's recordings (UX wave U3b, landing 2; docs/doperpowers/plans/2026-11-15-ux-wave-
// U3b-transcript-rows-find.md, decision 35, Interfaces §P, Acceptance 28, Engine facts 22 and 23): ONE and TWO typed and
// answered, `/compact`, THREE typed and answered. In the process that compacted, the engine's rewind onto TWO was
// accepted; in the same session launched again, refused. The recording is read through the engine host's normaliser
// under a launch of its own and mounted in a transcript whose actions carry the app's own adapter (`useRunningLaunch`,
// which `connectTranscript` registers) over the sessions store, where the test sets the session's engine status; the
// Edit buttons are read from the drawn messages (M7a's review, finding 2).
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId } from '@shared/graph/ids';
import { Normalizer } from '../../../engine-host/normalizer';
import { status } from '../../../../test/support/builders';
import { loadUxwaveJournal } from '../../../../test/support/fixtures';
import { at } from '../../../../test/support/machine';
import { useSessions } from '../stores/sessions';
import { useTranscriptStore } from '../stores/transcript';
import type { TranscriptSource } from './source/types';
import { spyActions } from './view/rows/test-support';
import { Transcript } from './view/Transcript';
import { useRunningLaunch } from './shell'; // after the transcript: the shell reaches it through its lazy slot

// happy-dom has no layout: give the scroller a viewport and every row a height so the virtualiser mounts rows.
const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!;
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.hasAttribute('data-transcript-scroller') ? 4000 : this.hasAttribute('data-index') ? 40 : 0;
    },
  });
});
afterAll(() => Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offsetHeight));

const APP = '0f0e0d0c-0000-4000-8000-0000000ed17c' as AppSessionId;

/** A recording's journal through the engine host's normaliser, as launch `launchId` of the session produced it; its rows
 *  stop where the probe issued its rewind, the moment a person would press Edit. */
function launched(name: string, launchId: string): SessionEvent[] {
  const rows = loadUxwaveJournal(name);
  const rewind = rows.findIndex((row) => (row.frame as { event?: string }).event === 'uxw_sent');
  const normalizer = new Normalizer({ appSessionId: APP, launchId, sessionId: null });
  return (rewind < 0 ? rows : rows.slice(0, rewind)).flatMap((row) => normalizer.push(row));
}
let keys = 0;
let key = at('edit-recorded-0') as AppSessionId;
/** The session's engine status as this window holds it, keyed by the mounted transcript's session. */
const holds = (over: { launchId: string; process: 'ready' | 'exiting' | 'exited' } | null) =>
  act(() => useSessions.setState({ engine: over === null ? new Map() : new Map([[key, { ...status(key), ...over }]]) }));
/** The events mounted in a transcript with the app's adapter, the status set first; resolves once every message is drawn. */
async function mount(events: SessionEvent[], messages: number) {
  key = at(`edit-recorded-${++keys}`) as AppSessionId;
  const source: TranscriptSource = { key, subscribe: () => () => {}, snapshot: () => Promise.resolve(events) };
  return async (over: Parameters<typeof holds>[0]) => {
    holds(over);
    render(<Transcript source={source} variant="session" actions={{ ...spyActions(), useRunningLaunch }} />);
    await waitFor(() => expect(useTranscriptStore.getState().entries[key]?.phase).toBe('live'));
    await waitFor(() => expect(screen.getAllByRole('region', { name: 'Your message' })).toHaveLength(messages));
  };
}
/** Each drawn message as `[the word it asks for, or /compact; whether its Edit button is drawn]`. */
const edits = () =>
  screen.getAllByRole('region', { name: 'Your message' }).map((message) => {
    const words = message.querySelector('[data-user-content]')!.textContent ?? '';
    return [words.match(/word ([A-Z]+)\./)?.[1] ?? (words.includes('/compact') ? '/compact' : words.trim()), within(message).queryByRole('button', { name: 'Edit' }) !== null];
  });

afterEach(() => {
  cleanup();
  useSessions.setState({ engine: new Map() });
  for (const stored of Object.keys(useTranscriptStore.getState().entries)) useTranscriptStore.getState().drop(stored);
});

describe('Edit above a compaction over the recorded sessions (probe 7b)', () => {
  it('in the process that compacted: drawn on ONE and TWO above the boundary, on the /compact bubble and below it; gone when the process ends', async () => {
    const start = await mount(launched('u3b-editcmp-two-above', 'LIVE1'), 4);
    await start({ launchId: 'LIVE1', process: 'ready' });
    expect(edits()).toEqual([['ONE', true], ['TWO', true], ['/compact', true], ['THREE', true]]);
    for (const process of ['exiting', 'exited'] as const) {
      holds({ launchId: 'LIVE1', process });
      expect(edits(), process).toEqual([['ONE', false], ['TWO', false], ['/compact', true], ['THREE', true]]);
    }
    holds(null); // no status in this window
    expect(edits()).toEqual([['ONE', false], ['TWO', false], ['/compact', true], ['THREE', true]]);
  });
});
