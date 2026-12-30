// A tab of a session on another machine as MAWS starts, drawn from the copy this Mac kept of it (./SavedTranscript.tsx): the
// tab, its line, its pane and its transcript are the app's own; main is the test's.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { createStore } from 'zustand/vanilla';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId, AttentionId } from '@shared/graph/ids';
import type { PreloadBridge } from '@shared/ipc/schema';
import { tabId } from '@shared/ipc/schema/layout';
import type { MachineState } from '@shared/ipc/schema/machines';
import { addressOf } from '@shared/machine/address';
import { savedOf } from '@shared/sessions/saved';
import { item, record, remoteRow } from '../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { OTHER_MACHINE } from '../../../../test/support/machine';
import { registerSlot, resetSlots } from '../app/slots';
import { SessionTab } from '../main/TabBody';
import { FloatingSummary } from '../panel/summary/Summary';
import { SessionPane } from '../session/SessionPane';
import { useAttention } from '../stores/attention';
import { useMachines } from '../stores/machines';
import { useSessions } from '../stores/sessions';
import { useTranscriptStore } from '../stores/transcript';
import { resetShellStores } from '../test-support/shell-stores';
import { chunksSettled } from '../transcript/lazy';
import { builder } from '../transcript/model/test-events';
import { ShellTranscript } from '../transcript/shell';
import { ipcSource } from '../transcript/source/ipc';
import { applyRemoteSession, applyRemoteView, resetRemoteLaneBStore } from './remote-session';
import { NotReadLine } from './SavedTranscript';
import { resetSavedCopies, startSavedCopies } from './saved-copy';

vi.mock('../transcript/view/markdown/Markdown', () => ({ Markdown: ({ markdown }: { markdown: string }) => <div data-markdown="">{markdown}</div> }));

const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!;
beforeAll(async () => {
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.hasAttribute('data-transcript-scroller') ? 2000 : this.hasAttribute('data-index') ? 40 : 0;
    },
  });
  await Promise.all([chunksSettled, import('./SavedTranscript'), import('../lane-a/view/BringTerminal'), import('../lane-a/view/RemoteTranscriptSlot')]);
}, 60_000);
afterAll(() => Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offsetHeight));

const APP = addressOf(OTHER_MACHINE, 'app-studio-1' as AppSessionId);
const studio = (state: MachineState['state']): MachineState => ({ ref: OTHER_MACHINE, name: 'studio', local: false, state, since: new Date(Date.now() - 3 * 3_600_000).toISOString(), generation: 1, capabilities: [] });
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

function conversation(end = true): SessionEvent[] {
  const b = builder();
  b.turn('u1', 'Fix the login');
  b.toolUse('t1', 'Bash', { command: 'cat .env', description: 'Read the settings' });
  b.result('t1', 'TOKEN=abc');
  b.text('m1', 1, 'The login works again.');
  if (end) b.end(['u1']);
  return b.events;
}
const copyOf = (events: SessionEvent[]) => ({ copy: { asOf: new Date(Date.now() - 2 * 3_600_000 - 300_000).toISOString(), place: null, text: JSON.stringify(events.flatMap((event) => savedOf(event) ?? [])) } });

let fake: FakeClient;
let off: () => void;
let live: SessionEvent[];
function start(copy: object | null) {
  live = conversation();
  fake = fakeClient({ 'remote.saved': copy ?? { copy: null }, 'remote.save': undefined, 'remote.keeps': { under: 'w1' }, 'session.events': () => ({ events: live, lastSeq: 9, complete: true }), 'session.queue.list': { entries: [], paused: false, pauseReason: null, steers: [], withdrawn: [] }, 'browser.agent.activities.list': { activities: [] } });
  window.maws = fake.client as unknown as PreloadBridge;
  off = startSavedCopies(fake.client);
}
beforeEach(() => {
  resetShellStores();
  resetRemoteLaneBStore();
  resetSavedCopies();
  registerSlot('transcript', ShellTranscript);
  registerSlot('composer', () => <textarea aria-label="Draft" defaultValue="" />);
  registerSlot('newSession', () => null);
  useMachines.setState({ machines: new Map([[OTHER_MACHINE, studio('down')]]) });
  useSessions.setState({ records: new Map(), listed: new Map([[APP, { ...remoteRow(OTHER_MACHINE, APP, { lane: 'B', title: 'Login' }), appId: APP }]]), listedMachines: new Set([OTHER_MACHINE]) } as never);
});
afterEach(() => {
  cleanup();
  off();
  resetSlots();
  resetShellStores();
  useMachines.setState({ machines: new Map() });
  for (const key of Object.keys(useTranscriptStore.getState().entries)) useTranscriptStore.getState().drop(key);
  delete (window as { maws?: PreloadBridge }).maws;
});
const open = async () => {
  render(<SessionTab tab={{ kind: 'session', id: tabId({ kind: 'session', appSessionId: APP }), appSessionId: APP } as never} paneIndex={0} />);
  await settle();
  await settle();
};
const words = () => document.body.textContent!;

it('with the machine away: the conversation at rest, its age, and nothing in it that acts', async () => {
  start(copyOf(conversation(false))); // it was at work
  await open();
  expect(words()).toContain('Fix the login');
  expect(words()).toContain('The login works again.');
  expect(screen.getByRole('status', { name: '' }).textContent).toBe('studio doesn’t answer. This is the conversation as of 2 hours ago See studio');
  expect(words()).not.toMatch(/Working|Stopped|TOKEN|cat \.env/);
  expect(document.querySelector('.transcript-working-dots')).toBeNull();
  expect(screen.queryByRole('button', { name: /^(Edit|Reply|Fork|Restore)/ })).toBeNull();
  expect(screen.getByRole('textbox', { name: 'Draft' })).toBeTruthy(); // a message can be written
  expect(useTranscriptStore.getState().entries[APP]).toBeUndefined(); // nobody who reads the session finds it
});

it('a call whose content was left out says so when it is opened', async () => {
  start(copyOf(conversation(false)));
  await open();
  const row = [...document.querySelectorAll<HTMLElement>('button')].find((button) => button.textContent?.includes('Read the settings'))!;
  fireEvent.click(row);
  await settle();
  expect(words()).toContain('Not saved on this Mac. It’s here once studio answers.');
});

it('the machine’s own word takes its place whole, once it is there', async () => {
  start(copyOf(conversation(false)));
  await open();
  live = [...conversation(), ...(() => { const b = builder('2026-09-28T11:00:00.000Z'); b.turn('u2', 'And the logout'); return b.events.map((event, i) => ({ ...event, id: `n${i}` }) as SessionEvent); })()];
  await act(async () => {
    useMachines.setState({ machines: new Map([[OTHER_MACHINE, studio('up')]]) });
    applyRemoteView({ appSessionId: APP, view: { state: 'catching-up', reason: null, missing: [], verifies: true } });
  });
  expect(words()).toContain('This is the conversation as of 2 hours ago');
  await act(async () => useSessions.setState({ records: new Map([[APP, record(APP)]]) }));
  await settle();
  await settle();
  expect(words()).toContain('And the logout');
  expect(words()).not.toContain('This is the conversation as of');
  expect(document.querySelectorAll('.transcript')).toHaveLength(1);
});

it('its own rows, there before its record, take the copy’s place only with it: a pane without one has none', async () => {
  start(copyOf(conversation(false)));
  await open();
  const source = ipcSource(APP);
  await act(async () => {
    useMachines.setState({ machines: new Map([[OTHER_MACHINE, studio('up')]]) });
    await useTranscriptStore.getState().attach(APP, source); // as a card beside it does
  });
  await settle();
  expect(useTranscriptStore.getState().rows(APP).length).toBeGreaterThan(0);
  expect(words()).toContain('This is the conversation as of 2 hours ago');
  await act(async () => useSessions.setState({ records: new Map([[APP, record(APP)]]) }));
  await settle();
  expect(words()).not.toContain('This is the conversation as of');
  expect(words()).toContain('The login works again.');
});

it('that the session could not be read is said over the copy, with another try at the session itself', async () => {
  start(copyOf(conversation(false)));
  await open();
  live = [];
  await act(async () => {
    useMachines.setState({ machines: new Map([[OTHER_MACHINE, studio('up')]]) });
    useSessions.setState({ records: new Map([[APP, record(APP)]]) });
  });
  await settle();
  const retry = vi.spyOn(useTranscriptStore.getState(), 'retry').mockResolvedValue();
  act(() => useTranscriptStore.setState((s) => ({ entries: { ...s.entries, [APP]: { ...s.entries[APP]!, phase: 'failed', error: 'no' } } })));
  expect(words()).toMatch(/^This is the conversation as of 2 hours agoCouldn’t load this conversationRetry/);
  expect(words()).toContain('The login works again.');
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(retry.mock.calls).toEqual([[APP]]);
});

it('that nothing older could be read is said there too, where all that came is no conversation', async () => {
  const loadOlder = vi.fn();
  const older = { state: createStore(() => ({ more: true, loadingOlder: false, olderFailed: 'no' })), loadOlder };
  render(<NotReadLine storeKey={APP} older={older} />);
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(loadOlder).toHaveBeenCalledTimes(1);
  act(() => older.state.setState({ olderFailed: null as never }));
  expect(words()).toBe('');
});

it('a session main could not place is tried again from the copy', async () => {
  start(copyOf(conversation(false)));
  useMachines.setState({ machines: new Map([[OTHER_MACHINE, studio('up')]]) });
  act(() => applyRemoteSession({ address: APP, stream: 'ended', reason: null, controls: {}, link: { phase: 'up', refusal: null } } as never));
  await open();
  expect(words()).toContain('Opening on studio…Retry');
});

it('the cards stand beside it from the first, as they will with the session’s own word', async () => {
  start(copyOf(conversation()));
  render(<FloatingSummary appSessionId={APP} />);
  expect(words()).toBe('');
  await open();
  expect(screen.getByRole('group', { name: 'Session cards' }).textContent).toContain('studio doesn’t answer');
  expect(words()).toContain('Its details come back when studio does.');
});

it('drawn elsewhere than in a tab it says its age itself, once', async () => {
  start(copyOf(conversation()));
  render(<SessionPane appSessionId={APP} paneIndex={0} />);
  await settle();
  await settle();
  expect(words()).toContain('The login works again.');
  expect(words().split('This is the conversation as of 2 hours ago')).toHaveLength(2);
});

it('goes from the screen in the step in which it may not be shown any more', async () => {
  start(copyOf(conversation()));
  await open();
  await act(async () => fake.event('remote.unsaved', { of: APP }));
  expect(words()).toBe('studio doesn’t answer See studio');
});

it('without a copy the tab says what it always did', async () => {
  start(null);
  await open();
  expect(words()).toBe('studio doesn’t answer See studio');
});

it('what waits there stands over the copy, a request with it: none is drawn in the copy', async () => {
  start(copyOf(conversation(false)));
  await open();
  await act(async () => {
    const request = { ...item(APP, 'permission', new Date().toISOString()), id: addressOf(OTHER_MACHINE, 'att-1' as AttentionId), summary: 'Bash: npm publish' };
    useAttention.setState({ bySession: new Map([[APP, [request]]]), offline: new Set([OTHER_MACHINE]), greyed: new Set([OTHER_MACHINE]) } as never);
  });
  expect(words()).toContain('npm publish');
  expect(words()).toContain('The login works again.');
});
