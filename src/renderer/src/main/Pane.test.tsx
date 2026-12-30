// A session tab across its machine's link going down and coming back (the UX wave, U9, M3: the ticket on a pane kept through a link's loss and O-39; docs/doperpowers/
// plans/2026-11-12-ux-wave-U9-other-machines.md): a pane that has something to keep stays mounted whatever the phase, one
// status line above it carrying the phase's words, and only a tab that has never had such a pane says the words in its
// middle. Each kept pane is held across down and up and checked for the mounted node, its scroll position and its draft.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { PreloadBridge } from '@shared/ipc/schema';
import { REGISTRY } from '@shared/ipc/registry';
import type { Intent } from '@shared/ipc/schema/intent';
import type { MachineState } from '@shared/ipc/schema/machines';
import { addressingOf, addressOf } from '@shared/machine/address';
import { REMOTE_ACT_PENDING_MS } from '@shared/machine/remote-pending';
import { record, remoteRow } from '../../../../test/support/builders';
import { fakeClient } from '../../../../test/support/fake-client';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { registerSlot, resetSlots } from '../app/slots';
import { docOf, paragraph } from '../composer/editor/doc';
import { rememberRemoteDraft, resetRemoteDrafts } from '../composer/editor/drafts';
import { connectRemoteLaneB } from '../lane-b/remote-connect';
import type { RemoteView } from '@shared/ipc/schema/remote';
import { applyRemoteView, resetRemoteLaneBStore } from '../lane-b/remote-session';
import { useHubAccess } from '../stores/hub-access';
import { applyIntent, standLine, useIntents } from '../stores/intents';
import { useLayout } from '../stores/layout';
import { useMachines } from '../stores/machines';
import { useSessions } from '../stores/sessions';
import { resetShellStores } from '../test-support/shell-stores';
import { SessionTab } from './TabBody';

const addressing = addressingOf(REGISTRY);
const NOW = Date.parse('2026-11-13T09:00:00.000Z');
const REMOTE = addressOf(OTHER_MACHINE, 'app-r' as AppSessionId);
const TERMINAL = addressOf(OTHER_MACHINE, 'eng-t' as AppSessionId);
const here: MachineState = { ref: TEST_MACHINE, name: 'This Mac', local: true, state: 'up', since: new Date(NOW - 3_600_000).toISOString(), generation: 0 };
let generation = 1;
// The roster as main says it: `up` a new generation, `down` from now
const link = (state: MachineState['state'], over: Partial<MachineState> = {}) =>
  act(() => {
    if (state === 'up') generation += 1;
    useMachines.getState().applyRoster([here, { ref: OTHER_MACHINE, name: 'Studio', local: false, state, since: new Date(Date.now()).toISOString(), generation: state === 'connecting' ? 0 : generation, ...(state === 'up' && { carrier: 'relay' as const }), ...over }]);
  });
const tab = (appSessionId: AppSessionId) => ({ id: `session:${appSessionId}`, kind: 'session' as const, appSessionId, pinned: false });
const waiting = (to: AppSessionId): Intent => ({
  id: '00000000-0000-4000-8000-000000000001', to, kind: 'message', machine: 'Studio', pressedAt: NOW, stands: 'waits', asking: false, hold: null, why: null, code: null, press: 1, hidden: false, after: false, less: false, doubt: false,
  text: 'and run the tests', doc: null, draft: null, messageUuid: null, queueId: null, waitable: false, until: null, back: false, seen: false, request: null, appearance: null, lane: null,
});
const statusLine = () => document.querySelector<HTMLElement>('[data-link-phase]');
const kept = () => ({ scroller: screen.getByTestId('scroller'), draft: screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Draft' }) });

let off: () => void = () => {};
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, shouldAdvanceTime: true });
  resetShellStores();
  resetRemoteLaneBStore();
  generation = 1;
  const fake = fakeClient({ 'session.get': null, 'layout.set': undefined });
  window.maws = fake.client as unknown as PreloadBridge;
  off = connectRemoteLaneB(fake.client);
  // The transcript slot scrolls its own rows and the composer slot keeps its own draft, as the real ones do: what the
  // reader had lives in the mounted nodes
  registerSlot('transcript', ({ appSessionId }) => (
    <div data-testid="scroller" style={{ height: 100, overflowY: 'auto' }}>
      <p style={{ height: 2000 }}>transcript {appSessionId}</p>
    </div>
  ));
  registerSlot('composer', () => <textarea aria-label="Draft" defaultValue="" />);
  registerSlot('newSession', () => <h2>setup</h2>);
});
afterEach(() => {
  off();
  cleanup();
  resetRemoteDrafts();
  resetSlots();
  vi.useRealTimers();
});

// Read, scrolled and typed into with the link up; then the link down until the status line shows, offline, and up again.
function holdAcross(appSessionId: AppSessionId) {
  link('up');
  render(<SessionTab tab={tab(appSessionId)} paneIndex={0} />);
  const before = kept();
  before.scroller.scrollTop = 640;
  fireEvent.change(before.draft, { target: { value: 'a draft typed before the outage' } });
  expect(statusLine(), 'no line while the link is up').toBeNull();

  link('down');
  expect(statusLine()?.textContent).toBe('Reconnecting to Studio…');
  expect(statusLine()?.dataset.linkPhase).toBe('reconnecting');
  fireEvent.change(kept().draft, { target: { value: 'a draft typed before the outage, and during it' } });
  act(() => vi.advanceTimersByTime(REMOTE_ACT_PENDING_MS));
  expect(statusLine()?.textContent).toBe('Studio doesn’t answer See Studio');

  link('up');
  expect(statusLine(), 'the line goes at up').toBeNull();
  const after = kept();
  expect(after.scroller, 'the same mounted transcript').toBe(before.scroller);
  expect(after.draft, 'the same mounted composer').toBe(before.draft);
  expect(after.scroller.scrollTop, 'the reader’s place').toBe(640);
  expect(after.draft.value).toBe('a draft typed before the outage, and during it');
  expect(document.querySelector('[data-machine-offline]'), 'no full-pane placeholder at any point').toBeNull();
}

describe('a session tab of another machine through an outage', () => {
  it('keeps a pane with a record mounted across down and up: the same node, the scroll position and the draft', () => {
    useSessions.setState({
      listed: new Map([[REMOTE, { ...remoteRow(OTHER_MACHINE, 'app-r'), appId: REMOTE }]]),
      listedMachines: new Set([OTHER_MACHINE]),
      records: new Map([[REMOTE, addressing.output('session.get').lift(record('app-r'), OTHER_MACHINE)!]]),
    });
    holdAcross(REMOTE);
  });

  it('keeps a terminal session’s recordless pane mounted across down and up: the same node, the scroll position and the draft', () => {
    useSessions.setState({ listed: new Map([[TERMINAL, { ...remoteRow(OTHER_MACHINE, 'eng-t', { lane: 'A', availability: 'foreign_held' }), appId: TERMINAL }]]), listedMachines: new Set([OTHER_MACHINE]) });
    holdAcross(TERMINAL);
  });

  it('keeps a pane it has mounted even when what it was drawn from leaves the stores during the outage', () => {
    useSessions.setState({
      listed: new Map([[REMOTE, { ...remoteRow(OTHER_MACHINE, 'app-r'), appId: REMOTE }]]),
      listedMachines: new Set([OTHER_MACHINE]),
      records: new Map([[REMOTE, addressing.output('session.get').lift(record('app-r'), OTHER_MACHINE)!]]),
    });
    link('up');
    render(<SessionTab tab={tab(REMOTE)} paneIndex={0} />);
    link('down');
    act(() => useSessions.setState({ records: new Map() }));
    expect(statusLine()?.textContent, 'still the line, not the words in the middle').toBe('Reconnecting to Studio…');
    expect(statusLine()?.dataset.linkWords).toBe('line');
  });

  it('says the phase in the middle of a tab that never had a pane in this run, and mounts the pane once the link is up', () => {
    useSessions.setState({ listed: new Map([[REMOTE, { ...remoteRow(OTHER_MACHINE, 'app-r'), appId: REMOTE }]]), listedMachines: new Set([OTHER_MACHINE]) });
    link('connecting');
    render(<SessionTab tab={tab(REMOTE)} paneIndex={0} />);
    expect(statusLine()?.textContent, 'A2: a restored tab reads Connecting until the link is up').toBe('Connecting to Studio…');
    expect(statusLine()?.dataset.linkWords).toBe('middle');
    expect(screen.queryByText('Opening on Studio…')).toBeNull();
    link('down', { generation: 0 }); // the first attempt failed
    expect(statusLine()?.textContent).toBe('Studio doesn’t answer See Studio');
    link('up');
    expect(statusLine()).toBeNull();
    expect(screen.getByRole('status').textContent, 'the pane, opening the session there').toBe('Opening on Studio…');
  });

  // RW6: after a restart of this app with the machine away nothing of the session can be drawn, but a message that waits
  // for the machine goes by itself all the same, so the person has to see it and be able to stop it
  it('shows a message that waits under whatever is said in a pane that can’t be drawn yet, and can stop it there', () => {
    useSessions.setState({ listed: new Map([[REMOTE, { ...remoteRow(OTHER_MACHINE, 'app-r'), appId: REMOTE }]]), listedMachines: new Set([OTHER_MACHINE]) });
    link('down', { generation: 0 });
    render(<SessionTab tab={tab(REMOTE)} paneIndex={0} />);
    expect(screen.queryByRole('region', { name: 'Messages being sent' })).toBeNull();
    act(() => (applyIntent(waiting(REMOTE)), standLine(waiting(REMOTE).id)));
    const buttons = () => within(screen.getByRole('region', { name: 'Messages being sent' })).getAllByRole('button').map((button) => button.textContent);
    expect(statusLine()?.textContent).toBe('Studio doesn’t answer See Studio');
    expect(screen.getByText('and run the tests')).toBeTruthy();
    expect(buttons(), 'no Edit: there is no box to put the words in').toEqual(['Cancel', 'Dismiss']);
    link('up');
    expect(screen.getByText('Opening on Studio…')).toBeTruthy();
    expect(screen.getAllByText('and run the tests')).toHaveLength(1);
    expect(buttons()).toEqual(['Cancel', 'Dismiss']);
  });

  // RW4: with the link up the line says what keeps the session itself from being its machine's now, as main says it
  it('with the link up, says at once that the machine stopped sending the session, that it is catching up only once that lasts, and nothing of a view that is current or an older machine’s', () => {
    useSessions.setState({ listed: new Map([[TERMINAL, { ...remoteRow(OTHER_MACHINE, 'eng-t', { lane: 'A', availability: 'foreign_held' }), appId: TERMINAL }]]), listedMachines: new Set([OTHER_MACHINE]) });
    link('up');
    render(<SessionTab tab={tab(TERMINAL)} paneIndex={0} />);
    const says = (view: Partial<RemoteView>) => act(() => applyRemoteView({ appSessionId: TERMINAL, view: { state: 'current', reason: null, missing: [], verifies: true, ...view } }));
    const passes = (ms: number) => act(() => vi.advanceTimersByTime(ms));
    says({});
    passes(5_000);
    expect(statusLine()).toBeNull();
    says({ state: 'last-known', reason: 'service' });
    expect(statusLine()?.textContent).toBe('Studio answers, but the service that runs its sessions doesn’t See Studio');
    const facts = { parts: { sminos: { is: 'down', why: 'not-running', looked: new Date().toISOString() } }, needs: { session: ['sminos'] } };
    link('up', { rights: ['spawn'], said: { heard: { at: new Date().toISOString(), live: true, may: { chat: true, terminal: true, folder: true }, facts } } } as unknown as Partial<MachineState>);
    expect(statusLine()?.textContent, 'the machine’s own word for it, where it has one').toBe('sminos isn’t running on Studio See Studio');
    act(() => screen.getByRole('button', { name: 'See Studio' }).click());
    expect(useLayout.getState().destination).toEqual({ kind: 'machine', ref: OTHER_MACHINE });
    act(() => useLayout.setState({ destination: null }));
    link('up');
    says({ state: 'last-known', reason: 'ended' });
    expect(statusLine()?.textContent).toBe('Studio stopped sending this session’s updates');
    says({ state: 'catching-up' });
    expect(statusLine()).toBeNull();
    passes(1_000);
    expect(statusLine()?.textContent).toBe('Catching up with Studio…');
    says({ missing: ['pendingItems'] });
    expect(statusLine()?.textContent).toBe('Studio couldn’t say what waits for an answer here');
    says({ state: 'unverified', verifies: false });
    passes(5_000);
    expect(statusLine()).toBeNull();
    says({ state: 'last-known', reason: 'route' });
    link('down');
    expect(statusLine()?.textContent, 'the link’s own words first').toBe('Reconnecting to Studio…');
  });

  // RW4: access taken away, by the machine for one session or for this Mac, or here by signing out
  it('shows nothing of a session once access to it was taken away, only why, and opens it afresh when it is back', () => {
    useSessions.setState({ listed: new Map([[TERMINAL, { ...remoteRow(OTHER_MACHINE, 'eng-t', { lane: 'A', availability: 'foreign_held' }), appId: TERMINAL }]]), listedMachines: new Set([OTHER_MACHINE]) });
    link('up');
    render(<SessionTab tab={tab(TERMINAL)} paneIndex={0} />);
    const before = kept().draft;
    const says = (view: RemoteView | null) => act(() => applyRemoteView({ appSessionId: TERMINAL, view }));
    const only = (words: string) => {
      expect([statusLine()?.dataset.linkWords, statusLine()?.textContent]).toEqual(['middle', words]);
      expect(screen.queryByTestId('scroller')).toBeNull();
    };
    says({ state: 'unknown', reason: 'removed', missing: [], verifies: true });
    only('Studio no longer lets you open this session');
    says(null);
    expect(statusLine()).toBeNull();
    expect(kept().draft).not.toBe(before);
    link('down', { refusal: 'removed' });
    only('This Mac is no longer allowed on Studio See Studio');
    act(() => useMachines.getState().applyRoster([here]));
    only('Studio is no longer one of your machines');
    // RW11 H3: what the person wrote here and didn't send is said under it, and no other time
    const wrote = () => document.querySelector('[data-left-words]')?.textContent ?? null;
    act(() => rememberRemoteDraft(TERMINAL, docOf([paragraph({ type: 'text', text: 'and run' }), paragraph({ type: 'text', text: 'the tests' })])));
    act(() => useIntents.setState((s) => ({ intents: new Map(s.intents) })));
    expect(wrote()).toBe('and run\nthe tests');
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(writeText.mock.calls).toEqual([['and run\nthe tests']]);
    expect(statusLine()?.textContent).toBe('Studio is no longer one of your machines');
    act(() => useIntents.setState({ intents: new Map([['i', { ...useIntents.getInitialState().intents.get('i')!, id: 'i', kind: 'message', to: TERMINAL, machine: 'Studio', stands: 'unknown', why: null, text: 'stop it', hidden: false }]]) }));
    expect([...document.querySelectorAll('[data-left-words]')].map((left) => [left.parentElement!.getAttribute('aria-label'), left.textContent])).toEqual([['Studio can’t say whether this arrived', 'stop it'], ['You wrote this and didn’t send it', 'and run\nthe tests']]);
    act(() => useHubAccess.setState({ standing: 'signed-out' }));
    expect(wrote()).toBeNull();
    only('This Mac is signed out. Sign in to open this session');
    link('up');
    expect(kept().draft).toBeTruthy();
    act(() => useHubAccess.setState({ standing: null }));
  });
});
