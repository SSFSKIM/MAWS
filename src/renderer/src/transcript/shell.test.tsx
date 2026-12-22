// C6's registration into C5's shell: the `transcript` slot resolves to the real transcript, a session tab renders its
// rows over the session's IPC source (not C5's fallback), and a path chip opens C5's file tab.
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AgentId, AppSessionId } from '@shared/graph/ids';
import type { PreloadBridge } from '@shared/ipc/schema';
import { bareOf } from '@shared/machine/address';
import { digest, record, status } from '../../../../test/support/builders';
import { fakeClient } from '../../../../test/support/fake-client';
import { at, TEST_MACHINE } from '../../../../test/support/machine';
import { resetSlots, useSlot } from '../app/slots';
import { SessionPane } from '../session/SessionPane';
import { useLayout } from '../stores/layout';
import { useSessions } from '../stores/sessions';
import { ticks, useTranscriptStore } from '../stores/transcript';
import { resetShellStores } from '../test-support/shell-stores';
import { builder } from './model/test-events';
import { connectTranscript, ShellTranscript, useRunningLaunch } from './shell';
import { DEFAULT_ACTIONS } from './view/default-actions';
import { registeredActions } from './view/registry';
import { useForkUnavailable } from '../lane-b/remote-unavailable'; // UX wave U3b
import { forkInPlace } from '../sessions/record-ops'; // UX wave U3b
import { currentSet } from '../stores/layout-model';

const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!;
beforeAll(() => {
  // happy-dom has no layout: a viewport for the scroller and a height per row, so the virtualiser mounts rows.
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.hasAttribute('data-transcript-scroller') ? 2000 : this.hasAttribute('data-index') ? 40 : 0;
    },
  });
});
afterAll(() => Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offsetHeight));
// The transcript's lazy chunks (./lazy.tsx) loaded before the first case: their cold transform, longer under the React
// Compiler (vitest's `renderer-compiled`), would otherwise eat a first case's one-second wait on a loaded machine.
beforeAll(() => Promise.all([import('./view/Transcript'), import('./view/TranscriptSlot'), import('./view/markdown/Markdown')]), 120_000);

let disconnect: () => void = () => {};
beforeEach(() => {
  resetShellStores();
  disconnect = connectTranscript();
});
afterEach(() => {
  cleanup();
  disconnect();
  resetSlots();
  for (const key of Object.keys(useTranscriptStore.getState().entries)) useTranscriptStore.getState().drop(key);
  delete (window as { maws?: PreloadBridge }).maws;
});

function history() {
  const b = builder();
  b.turn('u1', 'Open the file');
  b.text('m1', 0, 'See [the file](src/a.ts).');
  b.end(['u1']);
  return b.events;
}

// UX wave U3b (M3; Interfaces §D): "Fork from here" is U9's own two names, and decides nothing itself.
describe('the answer’s Fork', () => {
  it('is registered as U9’s sentence and the in-place fork', () => {
    expect(registeredActions().forkFrom).toEqual({ useUnavailable: useForkUnavailable, run: forkInPlace });
    disconnect();
    expect(registeredActions().forkFrom).toBeUndefined();
    disconnect = connectTranscript();
  });
});

// UX wave U3b, landing 2 (decision 35, Interfaces §P): Edit above a compaction reads the session's running launch from the
// engine status this window holds; none while the process ends or has ended, or where no status is held.
describe('the running launch', () => {
  it('is registered, and reads the status’s launch while its process runs', () => {
    expect(registeredActions().useRunningLaunch).toBe(useRunningLaunch);
    const id = at('app-launch') as AppSessionId;
    const { result } = renderHook(() => useRunningLaunch(id));
    expect(result.current).toBeNull(); // no status in this window
    act(() => useSessions.setState({ engine: new Map([[id, { ...status(id), launchId: 'L1', process: 'ready' }]]) }));
    expect(result.current).toBe('L1');
    act(() => useSessions.setState({ engine: new Map([[id, { ...status(id), launchId: 'L1', process: 'initializing' }]]) }));
    expect(result.current).toBe('L1');
    for (const process of ['exiting', 'exited'] as const) {
      act(() => useSessions.setState({ engine: new Map([[id, { ...status(id), launchId: 'L1', process }]]) }));
      expect(result.current, process).toBeNull();
    }
    act(() => useSessions.setState({ engine: new Map([[id, { ...status(id), launchId: 'L2', process: 'ready' }]]) }));
    expect(result.current).toBe('L2'); // launched again
  });
});

describe('the transcript slot', () => {
  it('resolves to the shell transcript once connected, and C5’s fallback again after a reset', () => {
    expect(renderHook(() => useSlot('transcript')).result.current).toBe(ShellTranscript);
    resetSlots();
    expect(renderHook(() => useSlot('transcript')).result.current).not.toBe(ShellTranscript);
  });

  it('a session tab renders the session’s rows over its IPC source, not the fallback', async () => {
    const APP = at('app-shell-1' as AppSessionId);
    const fake = fakeClient({ 'session.events': { events: history(), lastSeq: 3, complete: true }, 'attention.request': { event: null } });
    window.maws = fake.client as unknown as PreloadBridge;
    useSessions.setState({ records: new Map([[APP, record(APP)]]) });
    render(<SessionPane appSessionId={APP} paneIndex={0} />);
    await waitFor(() => expect(screen.getByRole('region', { name: 'Your message' })).toBeTruthy());
    expect(fake.invoked('session.events')).toEqual([{ appSessionId: bareOf(APP), afterSeq: null, limit: null, provisional: true }]); // tail-first: a session on this machine
    expect(document.querySelector('[data-kind="assistant_text"]')?.textContent).toContain('See the file');
    expect(screen.queryByText('Transcript unavailable')).toBeNull();
  });

  it('tells the store whether the session’s process is live, from C5’s digest (the read model’s liveness rule)', () => {
    const APP = at('app-shell-3' as AppSessionId);
    const CHILD = 'agent-1' as AgentId;
    window.maws = fakeClient().client as unknown as PreloadBridge;
    const live = (key: string) => useTranscriptStore.getState().live[key];
    const view = render(<ShellTranscript appSessionId={APP} agentId={null} paneIndex={0} />);
    expect(live(APP)).toBe(false); // no digest: no live process known
    for (const [phase, expected] of [['working', true], ['waiting', true], ['idle', true], ['starting', true], ['exited', false], ['failed', false], ['foreign', false]] as const) {
      act(() => useSessions.getState().applyDigest(digest(APP, { phase, revision: (useSessions.getState().digests.get(APP)?.revision ?? 0) + 1 }), TEST_MACHINE));
      expect(live(APP), phase).toBe(expected);
    }
    view.unmount();
    // A child agent runs in its parent's process.
    act(() => useSessions.getState().applyDigest(digest(APP, { phase: 'working', revision: 100 }), TEST_MACHINE));
    render(<ShellTranscript appSessionId={APP} agentId={CHILD} paneIndex={0} />);
    expect(live(`${APP}:${CHILD}`)).toBe(true);
  });

  it('forgets the key’s liveness when the tab closes, so a later mount elsewhere ticks again', () => {
    const APP = at('app-shell-4' as AppSessionId);
    window.maws = fakeClient().client as unknown as PreloadBridge;
    const view = render(<ShellTranscript appSessionId={APP} agentId={null} paneIndex={0} />);
    expect(useTranscriptStore.getState().live[APP]).toBe(false);
    view.unmount();
    expect(APP in useTranscriptStore.getState().live).toBe(false);
    expect(ticks(useTranscriptStore.getState(), APP)).toBe(true);
  });

  it('a path chip opens C5’s file tab in its session’s space; links keep the default layout.openExternal', async () => {
    const APP = at('app-shell-2' as AppSessionId);
    window.maws = fakeClient({ 'session.events': { events: history(), lastSeq: 3, complete: true } }).client as unknown as PreloadBridge;
    expect(registeredActions().openExternal).toBe(DEFAULT_ACTIONS.openExternal);
    useLayout.getState().goTo(APP);
    render(<ShellTranscript appSessionId={APP} agentId={null} paneIndex={0} />);
    await waitFor(() => expect(document.querySelector('[data-chip="path"]')).toBeTruthy());
    fireEvent.click(document.querySelector<HTMLElement>('[data-chip="path"]')!);
    const pane = currentSet(useLayout.getState().main).panes[0];
    expect(pane.tabs.find((tab) => tab.id === pane.activeTabId)).toMatchObject({ kind: 'file', path: 'src/a.ts', line: null, appSessionId: APP, machine: TEST_MACHINE });
  });
});
