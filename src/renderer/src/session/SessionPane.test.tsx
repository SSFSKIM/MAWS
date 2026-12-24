import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'; // C7: vi; UX wave U2b: onTestFinished
import type { AppSessionId } from '@shared/graph/ids';
import type { PreloadBridge } from '@shared/ipc/schema';
import { addressOf } from '@shared/machine/address';
import { item, record, remoteRow, status, T0 } from '../../../../test/support/builders'; // Peers M3: status
import { fakeClient } from '../../../../test/support/fake-client';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { useAttention } from '../stores/attention';
import { registerSlot, resetSlots } from '../app/slots';
import { useSessions } from '../stores/sessions';
import { useUsage } from '../stores/usage';
import { fillStores, pageScenario, resetShellStores, scenarioFile } from '../test-support/shell-stores';
import { SessionPane } from './SessionPane';
import { useSetup } from '../sessions/store';
import { intent, resetSetupStore } from '../test-support/setup-intents';
import { useMachines } from '../stores/machines';
import { storedLayout, useLayout } from '../stores/layout';
import { persistLayout } from '../stores/layout-persist';
import { connectRemoteLaneB } from '../lane-b/remote-connect';
import { applyRemoteSession, resetRemoteLaneBStore } from '../lane-b/remote-session';
import { remoteSessionState } from '../lane-b/test-support/remote-session';
import { useEffect } from 'react'; // board 525
import { READ_REFUSED } from '@shared/org/reader'; // board 525
import { resetLaneAWatches, watchLaneA } from '../lane-a/watches'; // board 525
import { READER } from '../sessions/share/copy'; // board 525
import { resetReader } from '../sessions/share/reader'; // board 525
import { connectReaderGrades, resetReaderPanes } from '../sessions/share/reader-connect'; // board 525
import { useTranscriptStore } from '../stores/transcript'; // UX wave U12a
import { applyEvents, createState } from '../transcript/model/reduce'; // UX wave U12a
import { builder } from '../transcript/model/test-events'; // UX wave U12a
import { COMPUTER_USE_COPY } from '../computer-use/copy'; // UX wave U12a
import { COMPUTER_USE_SETTLE_MS } from '../computer-use/strip-state'; // UX wave U12a
import { openBtwCard, resetSideQuestions } from '../side/store'; // UX wave U4a
import { markThread, resetThreadStanding, STANDING_COPY } from '../sessions/thread-standing'; // Peers M3

const openNewChat = (id: AppSessionId) => useSessions.getState().addUnstarted(id, { projectId: null, createdAt: '2026-12-22T10:00:00.000Z' });

const nine = scenarioFile('nine-sessions');
const idOf = (title: string) => pageScenario(nine).sessions.find((r) => r.title.text === title)!.appId; // P5 O6 M2: the page's id
const A = at('app-a' as AppSessionId);

beforeEach(() => {
  resetShellStores();
  resetSetupStore();
  fillStores(nine);
  window.maws = fakeClient({ 'attention.request': { event: null } }).client as unknown as PreloadBridge;
});
afterEach(() => {
  cleanup();
  delete (window as { maws?: PreloadBridge }).maws;
  resetSlots();
  resetSideQuestions(); // UX wave U4a: the /btw cards too
  // C7 start: a failing assertion must not leave the fake clock or the windows to the next test
  vi.useRealTimers();
  useUsage.setState({ windows: null });
  // C7 end
});

// UX wave U2b: a session's transcript in the store holding one turn whose answer is a message, as its slot loads it.
async function withMessage(id: AppSessionId) {
  const b = builder();
  b.turn('u1', 'Count the files');
  b.text('m1', 0, '<message>Three files.</message>');
  b.end(['u1']);
  const events = b.events;
  await act(() => useTranscriptStore.getState().attach(id, { subscribe: () => () => {}, snapshot: () => Promise.resolve(events) }));
}

describe('session pane', () => {
  // UX wave U12a: the computer-use strip is mounted in the full pane only, directly above the transcript's wrapper
  it('draws the computer-use line above the transcript in the full pane, and none in the compact one', () => {
    vi.useFakeTimers();
    const id = idOf('Fix sidebar drag');
    registerSlot('transcript', () => <p>transcript</p>);
    const b = builder();
    b.turn('u1');
    b.toolUse('j1', 'mcp__plugin_cua_cua_repl__js', { code: 'await cua.click()' });
    const state = applyEvents(createState(null, null), b.events);
    useTranscriptStore.setState({ entries: { [id]: { state, rows: [], phase: 'live', error: null, following: true, sendFollowRequest: 0, working: true, clock: null, jump: null } } });
    try {
      const { unmount } = render(<SessionPane appSessionId={id} paneIndex={0} />);
      act(() => void vi.advanceTimersByTime(COMPUTER_USE_SETTLE_MS));
      const line = screen.getByText(COMPUTER_USE_COPY.running);
      expect(line.compareDocumentPosition(screen.getByText('transcript')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      unmount();
      render(<SessionPane appSessionId={id} paneIndex={0} compact />);
      act(() => void vi.advanceTimersByTime(COMPUTER_USE_SETTLE_MS));
      expect(screen.queryByText(COMPUTER_USE_COPY.running)).toBeNull();
    } finally {
      useTranscriptStore.setState({ entries: {} });
    }
  });

  // UX wave U1b (M3; decision 1): a waiting request is drawn in the session's transcript, never above its composer, with
  // the fallback composer as with a registered one
  it('shows the transcript slot over the composer with no request between them, and nothing under it (W2: no status line)', () => {
    const id = idOf('Fix sidebar drag');
    registerSlot('transcript', ({ appSessionId, agentId, paneIndex }) => <p>transcript {`${appSessionId} ${agentId} ${paneIndex}`}</p>);
    registerSlot('requestCard', ({ item, placement, paneIndex }) => <p>request {`${item.kind} ${placement} ${paneIndex}`}</p>);
    render(<SessionPane appSessionId={id} paneIndex={1} />);
    expect(screen.getByText(`transcript ${id} null 1`)).toBeTruthy();
    expect(screen.getByText('Composer unavailable')).toBeTruthy();
    expect(screen.queryByText(/^request /)).toBeNull();
    expect(screen.queryByRole('group', { name: 'Session status' })).toBeNull();
  });

  it('draws no request beside a registered composer either', () => {
    const id = idOf('Fix sidebar drag');
    registerSlot('requestCard', ({ item, placement }) => <p>request {`${item.kind} ${placement}`}</p>);
    registerSlot('composer', ({ appSessionId, paneIndex }) => <p>composer {`${appSessionId} ${paneIndex}`}</p>);
    render(<SessionPane appSessionId={id} paneIndex={1} />);
    expect(screen.getByText(`composer ${id} 1`)).toBeTruthy();
    expect(screen.queryByText('request permission docked')).toBeNull();
  });

  it('docks no request when nothing waits', () => {
    registerSlot('requestCard', () => <p>request</p>);
    render(<SessionPane appSessionId={idOf('Charter + research')} paneIndex={0} />);
    expect(screen.queryByText('request')).toBeNull();
    expect(screen.getByText('Composer unavailable')).toBeTruthy();
  });

  it('draws no card of its own for a waiting request', () => {
    render(<SessionPane appSessionId={idOf('Fix sidebar drag')} paneIndex={0} />);
    expect(screen.getByText('Composer unavailable')).toBeTruthy();
    expect(screen.queryByText('Approval needed')).toBeNull();
  });

  it('replaces the composer of a foreign-live session with its holder, and docks no request', () => {
    const id = idOf('Somersault terminal run');
    registerSlot('requestCard', () => <p>request</p>);
    render(<SessionPane appSessionId={id} paneIndex={0} />);
    expect(screen.getByText('Live in Terminal · read-only') /* the word cut (C128): the pid waits on the line */).toBeTruthy();
    expect(screen.queryByText('Composer unavailable')).toBeNull();
    expect(screen.queryByText('request')).toBeNull();
  });

  // UX wave U4a (decision 12): where the pane mounts the composer, which draws a waiting message in its stack, the
  // transcript is told so; in place of the holder notice it is not, and draws its held bubbles as before.
  it('tells the transcript slot there is a stack where it mounts the composer, and not where the holder notice stands', () => {
    registerSlot('transcript', ({ waiting }) => <p>transcript waiting {waiting ?? 'none'}</p>);
    const { unmount } = render(<SessionPane appSessionId={idOf('Charter + research')} paneIndex={0} />);
    expect(screen.getByText('Composer unavailable')).toBeTruthy();
    expect(screen.getByText('transcript waiting stacked')).toBeTruthy();
    unmount();
    render(<SessionPane appSessionId={idOf('Somersault terminal run')} paneIndex={0} />);
    expect(screen.getByText('Live in Terminal · read-only') /* the word cut (C128): the pid waits on the line */).toBeTruthy();
    expect(screen.getByText('transcript waiting none')).toBeTruthy();
  });

  // UX wave U2b (M2; A14, decision 16): no bar above the transcript, whatever the lane; where the holder notice stands in
  // the composer's place (a terminal session nobody drives), the view's switch stands above it while MAWS draws the view
  // in force there, and is absent otherwise.
  it('draws no bar above the transcript, and the view’s switch above the holder notice while the view is in force', async () => {
    const id = idOf('Somersault terminal run');
    onTestFinished(() => useTranscriptStore.getState().drop(id));
    await withMessage(id);
    const inForce = (on: boolean) => useTranscriptStore.getState().setToHumanView(id, { lane: on, tailMessage: false });
    const view = render(<SessionPane appSessionId={id} paneIndex={0} />);
    expect(document.querySelector('[data-owner-bar]')).toBeNull();
    expect(document.querySelector('[data-view-switch]')).toBeNull();
    act(() => inForce(true));
    expect(document.querySelector('[data-owner-bar]')).toBeNull();
    const notice = screen.getByText('Live in Terminal · read-only') /* the word cut (C128): the pid waits on the line */;
    const switchLine = document.querySelector('[data-view-switch]')!;
    expect(switchLine.textContent).toBe('to-human view · full transcript ›');
    expect(switchLine.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(); // directly above the notice
    view.unmount();
  });

  it('draws no bar above the transcript of a session whose lane is on', async () => {
    const id = idOf('Charter + research');
    onTestFinished(() => useTranscriptStore.getState().drop(id));
    await withMessage(id);
    act(() => useTranscriptStore.getState().setToHumanView(id, { lane: true, tailMessage: false }));
    render(<SessionPane appSessionId={id} paneIndex={0} />);
    expect(document.querySelector('[data-owner-bar]')).toBeNull();
    expect(screen.queryByRole('group', { name: 'Session view' })).toBeNull();
  });

  // UX wave U4a (M7; decision 26 a): the `/btw` card is a layer of the pane over the transcript's bottom right corner,
  // beside the transcript's scroller and never inside it; the compact pill, which draws no transcript, has it in the flow
  // directly above the composer's frame
  it('draws the session’s /btw card over the transcript’s corner, a layer of the pane and not of the scroller', () => {
    const id = idOf('Charter + research');
    registerSlot('transcript', () => <p>transcript</p>);
    act(() => openBtwCard(id));
    render(<SessionPane appSessionId={id} paneIndex={0} />);
    const card = document.querySelector<HTMLElement>('[data-btw-card]')!;
    expect(card.getAttribute('data-btw-card')).toBe('corner');
    const scroller = screen.getByText('transcript').parentElement!;
    expect(scroller.contains(card)).toBe(false);
    expect(card.parentElement).toBe(scroller.parentElement);
    expect(card.contains(screen.getByText('Composer unavailable'))).toBe(false);
  });

  it('in the compact pill, which draws no transcript, the /btw card stands directly above the composer’s frame', () => {
    const id = idOf('Charter + research');
    act(() => openBtwCard(id));
    render(<SessionPane appSessionId={id} paneIndex={0} compact />);
    const card = document.querySelector<HTMLElement>('[data-btw-card]')!;
    expect(card.getAttribute('data-btw-card')).toBe('flow');
    expect(card.compareDocumentPosition(screen.getByText('Composer unavailable')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  // C10 (M5): the notice's actions are C10's HolderActions, pinned in `sessions/HolderActions.test.tsx`
  it('a background-job holder with a known id offers "Attach in a terminal tab"; one without an id only "Fork a copy"', () => {
    useSessions.setState({ records: new Map([[A, record(A, { holder: { kind: 'background_job', pid: 42, jobId: 'e6dcd828' } })]]) });
    const { unmount } = render(<SessionPane appSessionId={A} paneIndex={0} />);
    expect(screen.getByText('Live as background job · read-only')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Attach in a terminal tab' }) as HTMLButtonElement).disabled).toBe(false);
    unmount();
    useSessions.setState({ records: new Map([[A, record(A, { holder: { kind: 'background_job', pid: 42, jobId: null } })]]) });
    render(<SessionPane appSessionId={A} paneIndex={0} />);
    expect(screen.queryByRole('button', { name: 'Attach in a terminal tab' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Fork a copy' })).toBeTruthy();
  });

  it('an unstarted session (no record) shows the newSession slot above the composer and nothing else', () => {
    const NEW = at('app-new-1' as AppSessionId);
    registerSlot('newSession', ({ appSessionId }) => <h2>setup {appSessionId}</h2>);
    openNewChat(NEW);
    render(<SessionPane appSessionId={NEW} paneIndex={0} />);
    const setup = screen.getByRole('heading', { name: `setup ${NEW}` });
    const composer = screen.getByText('Composer unavailable');
    expect(setup.compareDocumentPosition(composer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByText('Transcript unavailable')).toBeNull();
    expect(screen.queryByRole('group', { name: 'Session status' })).toBeNull();
  });

  it('C5’s newSession fallback renders nothing', () => {
    openNewChat(at('app-new-2' as AppSessionId));
    const { container } = render(<SessionPane appSessionId={at('app-new-2' as AppSessionId)} paneIndex={0} />);
    expect(container.textContent).toBe('Composer unavailable');
  });

  // At launch the layout is drawn before a busy or restarting machine answers its session list: a restored tab is then
  // a session nothing is known about, not an empty new chat.
  it.each([false, true])('a restored tab whose session is not read yet waits with no composer (compact %s), then opens as started', (compact) => {
    const OLD = at('5b1d7c1e-restored' as AppSessionId);
    useSessions.setState({ loaded: false, reconnecting: true });
    useSetup.setState({ loaded: false });
    registerSlot('composer', () => <textarea aria-label="Message" />);
    render(<SessionPane appSessionId={OLD} paneIndex={0} compact={compact} />);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByRole('status', { name: 'Loading session…' })).toBeTruthy();
    act(() => useSetup.getState().applyIntents([])); // the setups are read and it is none of them
    expect(screen.queryByRole('textbox')).toBeNull();
    act(() => void useSessions.getState().applyChanged({ record: record(OLD), cause: 'live', revision: 9 } as never, TEST_MACHINE));
    expect(screen.getByRole('textbox', { name: 'Message' })).toBeTruthy();
    expect(screen.queryByRole('status', { name: 'Loading session…' })).toBeNull();
  });

  it('a restored new chat shows its composer as soon as its setup is read, before any session record', () => {
    const NEW = at('app-new-4' as AppSessionId);
    useSessions.setState({ loaded: false });
    useSetup.setState({ loaded: false });
    render(<SessionPane appSessionId={NEW} paneIndex={0} />);
    expect(screen.queryByText('Composer unavailable')).toBeNull();
    act(() => useSetup.getState().applyIntents([intent({ appSessionId: NEW, message: null })]));
    expect(screen.getByText('Composer unavailable')).toBeTruthy();
    // its start drops the setup before the record arrives: the composer stays
    act(() => {
      useSetup.getState().follow(NEW);
      useSetup.getState().applyIntentChanged({ appSessionId: NEW, intent: null });
    });
    expect(screen.getByText('Composer unavailable')).toBeTruthy();
  });

  it('swaps to the ordinary pane when the record arrives', () => {
    const NEW = at('app-new-3' as AppSessionId);
    openNewChat(NEW);
    render(<SessionPane appSessionId={NEW} paneIndex={0} />);
    expect(screen.queryByText('Transcript unavailable')).toBeNull();
    act(() => void useSessions.getState().applyChanged({ record: record(NEW), cause: 'live', revision: 7 } as never, TEST_MACHINE));
    expect(screen.getByText('Transcript unavailable')).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Session status' })).toBeNull();
  });

  // P5 O9 M9: another machine's terminal session is a listed lane A row with no record; it reads as started, its
  // composer the lane A port's (never the holder notice); UX wave U1b: its pending request is its transcript's.
  it('shows another machine’s listed lane A session as started, with its composer and no request docked', () => {
    const REMOTE = addressOf(OTHER_MACHINE, 'eng-r' as AppSessionId);
    useSessions.setState({ listed: new Map([[REMOTE, { ...remoteRow(OTHER_MACHINE, 'eng-r', { lane: 'A', availability: 'foreign_held' }), appId: REMOTE }]]) });
    registerSlot('transcript', ({ appSessionId }) => <p>transcript {appSessionId}</p>);
    registerSlot('newSession', () => <h2>setup</h2>);
    registerSlot('requestCard', ({ item, placement }) => <p>request {`${item.kind} ${placement}`}</p>);
    useAttention.setState({ bySession: new Map([[REMOTE, [item(REMOTE, 'permission', T0)]]]) });
    render(<SessionPane appSessionId={REMOTE} paneIndex={0} />);
    expect(screen.getByText(`transcript ${REMOTE}`)).toBeTruthy();
    expect(screen.getByText('Composer unavailable')).toBeTruthy();
    expect(screen.queryByText(/^request /)).toBeNull();
    expect(screen.queryByRole('heading', { name: 'setup' })).toBeNull();
  });

  // P5 O7 M2: another machine's lane B session opens as "Opening on <machine>…" until main has read its record there, then
  // swaps to the started pane; one main can't place says so, with Try again, which makes main open it again.
  describe('another machine’s lane B session', () => {
    const REMOTE = addressOf(OTHER_MACHINE, 'app-r' as AppSessionId);
    let fake: ReturnType<typeof fakeClient>;
    let off: () => void = () => {};
    beforeEach(() => {
      resetRemoteLaneBStore();
      useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'mini', local: false, state: 'up', since: T0, generation: 0, carrier: 'relay' }]);
      useSessions.setState({ listed: new Map([[REMOTE, { ...remoteRow(OTHER_MACHINE, 'app-r'), appId: REMOTE }]]), listedMachines: new Set([OTHER_MACHINE]) });
      fake = fakeClient({ 'session.get': null });
      off = connectRemoteLaneB(fake.client);
      registerSlot('transcript', ({ appSessionId }) => <p>transcript {appSessionId}</p>);
      registerSlot('newSession', () => <h2>setup</h2>);
    });
    afterEach(() => off());

    it('reads “Opening on <machine>…” with no record, then swaps to the started pane when main says the record', () => {
      render(<SessionPane appSessionId={REMOTE} paneIndex={0} />);
      expect(screen.getByRole('status').textContent).toBe('Opening on mini…');
      expect(screen.queryByRole('heading', { name: 'setup' })).toBeNull();
      expect(screen.queryByText('Composer unavailable')).toBeNull();
      expect(fake.invoked('session.get')).toEqual([{ appSessionId: REMOTE }]); // the pane's announcement
      act(() => void useSessions.getState().applyChanged({ record: record(REMOTE), cause: 'live', revision: 7 } as never, OTHER_MACHINE));
      expect(screen.getByText(`transcript ${REMOTE}`)).toBeTruthy();
      expect(screen.getByText('Composer unavailable')).toBeTruthy();
    });

    it('says main can’t place the session, with Try again, which writes the tabs again', () => {
      useLayout.setState({ hydrated: true });
      const stop = persistLayout(fake.client);
      applyRemoteSession(remoteSessionState(REMOTE, { stream: 'ended', reason: 'mini can’t place this session' }));
      render(<SessionPane appSessionId={REMOTE} paneIndex={0} />);
      expect(screen.getByRole('status').textContent).toContain('mini can’t place this session');
      act(() => screen.getByRole('button', { name: 'Try again' }).click());
      expect(fake.invoked('layout.commit')).toEqual([{ entries: [{ key: 'main.tabs', value: storedLayout(useLayout.getState()).get('main.tabs') }] }]);
      stop();
      useLayout.setState({ hydrated: false });
    });

    it('offers no Try again to a device the machine removed', () => {
      applyRemoteSession(remoteSessionState(REMOTE, { stream: 'ended', link: { state: 'down', carrier: null, refusal: 'removed', member: null, rights: [] }, reason: 'This Mac is no longer allowed on mini' }));
      render(<SessionPane appSessionId={REMOTE} paneIndex={0} />);
      expect(screen.getByRole('status').textContent).toContain('This Mac is no longer allowed on mini');
      expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    });
  });

  // Board 525: another member's session whose read its machine refused at the member's grade (Can message) says what the
  // member can do there and whom to ask for View, with no transcript and no composer, and asks nothing more of the machine
  // until a listing change, a sign-in or a reopen asks afresh. An owner's `grade` is the machine not holding the record
  // yet: their pane reads on.
  describe('a session the member can only message', () => {
    const ANA = { id: 'member-ana', email: 'ana@example.test', name: 'Ana' };
    const REMOTE = addressOf(OTHER_MACHINE, 'eng-r' as AppSessionId);
    let fake: ReturnType<typeof fakeClient>;
    let off: () => void = () => {};
    const listA = (over: { mine?: boolean; revision?: number } = {}) =>
      useSessions.setState({
        listed: new Map([[REMOTE, { ...remoteRow(OTHER_MACHINE, 'eng-r', { lane: 'A', availability: 'foreign_held', owners: over.mine ? ['member-me'] : [ANA.id], mine: over.mine ?? false, revision: over.revision ?? 1 }), appId: REMOTE }]]),
        members: new Map([[ANA.id, ANA]]),
        member: 'member-me',
      });
    // the transcript slot holds the page's watch of the session, as the real one does
    function WatchingTranscript({ appSessionId }: { appSessionId: AppSessionId }) {
      useEffect(() => watchLaneA(appSessionId, () => {}, { client: fake.client }), [appSessionId]);
      return <p>transcript {appSessionId}</p>;
    }
    beforeEach(() => {
      fake = fakeClient({ 'laneA.watch': { watch: 'w1' }, 'laneA.unwatch': undefined, 'session.get': null, 'layout.set': undefined });
      registerSlot('transcript', WatchingTranscript);
      off = connectReaderGrades(() => {});
    });
    afterEach(() => {
      off();
      resetLaneAWatches();
      resetReader();
      resetReaderPanes();
      resetRemoteLaneBStore();
      useSessions.setState({ listed: new Map(), members: new Map(), member: null });
    });
    const refuse = async () => {
      await act(async () => {});
      act(() => fake.event('laneA.plane', { appSessionId: REMOTE, watch: 'w1', paused: 'grade' }, OTHER_MACHINE));
    };

    it('lane A: says the member can’t read it and whom to ask for View, lets the watch go and opens none', async () => {
      listA();
      render(<SessionPane appSessionId={REMOTE} paneIndex={0} />);
      expect(screen.getByText(`transcript ${REMOTE}`)).toBeTruthy();
      await refuse();
      const notice = screen.getByRole('status', { name: 'Your access' });
      expect(notice.textContent).toContain(READER.cantRead);
      expect(notice.textContent).toContain('Ask Ana for View to read it.');
      expect(screen.queryByText(`transcript ${REMOTE}`)).toBeNull();
      expect(screen.queryByText('Composer unavailable')).toBeNull();
      expect(fake.invoked('laneA.unwatch')).toEqual([{ appSessionId: REMOTE, watch: 'w1' }]);
      await act(async () => {});
      expect(fake.invoked('laneA.watch')).toHaveLength(1);
    });

    it('lane A: reads on for an owner, whose `grade` is the machine not holding the record yet', async () => {
      listA({ mine: true });
      render(<SessionPane appSessionId={REMOTE} paneIndex={0} />);
      await refuse();
      expect(screen.getByText(`transcript ${REMOTE}`)).toBeTruthy();
      expect(screen.queryByRole('status', { name: 'Your access' })).toBeNull();
      expect(fake.invoked('laneA.unwatch')).toEqual([]);
    });

    it('lane A: reads again when the session’s listing moves (a share raised), and at a reopen', async () => {
      listA();
      const pane = render(<SessionPane appSessionId={REMOTE} paneIndex={0} />);
      await refuse();
      act(() => listA({ revision: 2 }));
      await act(async () => {});
      expect(screen.getByText(`transcript ${REMOTE}`)).toBeTruthy();
      expect(fake.invoked('laneA.watch')).toHaveLength(2);
      await refuse();
      expect(screen.getByRole('status', { name: 'Your access' })).toBeTruthy();
      pane.unmount();
      render(<SessionPane appSessionId={REMOTE} paneIndex={0} />);
      await act(async () => {});
      expect(screen.getByText(`transcript ${REMOTE}`)).toBeTruthy();
      expect(fake.invoked('laneA.watch')).toHaveLength(3);
    });

    it('lane B: main’s refused read is the same notice for another member’s session, and placing words for an owner’s', () => {
      useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'mini', local: false, state: 'up', since: T0, generation: 0, carrier: 'relay' }]);
      const others = { ...remoteRow(OTHER_MACHINE, 'eng-r', { owners: [ANA.id], mine: false }), appId: REMOTE };
      useSessions.setState({ listed: new Map([[REMOTE, others]]), listedMachines: new Set([OTHER_MACHINE]), members: new Map([[ANA.id, ANA]]), member: 'member-me' });
      applyRemoteSession(remoteSessionState(REMOTE, { stream: 'opening', reason: READ_REFUSED }));
      const pane = render(<SessionPane appSessionId={REMOTE} paneIndex={0} />);
      expect(screen.getByRole('status', { name: 'Your access' }).textContent).toContain('Ask Ana for View to read it.');
      pane.unmount();
      act(() => useSessions.setState({ listed: new Map([[REMOTE, { ...others, owners: ['member-me'], mine: true }]]) }));
      render(<SessionPane appSessionId={REMOTE} paneIndex={0} />);
      expect(screen.getByRole('status').textContent).toBe('Opening on mini…');
      act(() => applyRemoteSession(remoteSessionState(REMOTE, { stream: 'ended', reason: READ_REFUSED })));
      expect(screen.getByRole('status').textContent).toContain('mini can’t place this session');
    });
  });
});

// Peers M3 (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §9, R9): a sminos thread Peers showed, in its tab
describe('a thread Peers showed', () => {
  const T = at('app-thread' as AppSessionId);
  beforeEach(() => {
    resetThreadStanding();
    registerSlot('transcript', () => <p>transcript</p>);
    registerSlot('composer', ({ appSessionId }) => <p>composer {appSessionId}</p>);
    useSessions.setState((s) => ({ records: new Map(s.records).set(T, record(T, { holder: { kind: 'none' } })), engine: new Map() }));
  });
  afterEach(() => resetThreadStanding());

  it('draws Ended where its composer was once known ended, and no input', () => {
    markThread(T, 'ended');
    render(<SessionPane appSessionId={T} paneIndex={0} />);
    expect(screen.getByText(STANDING_COPY.ended)).toBeTruthy();
    expect(screen.queryByText(`composer ${T}`)).toBeNull();
  });

  it('says above its composer that a send restarts it in MAWS while no process runs it, and shows it once it stops while open', () => {
    markThread(T, 'live');
    act(() => useSessions.getState().applyStatus({ appSessionId: T, status: status(T, { process: 'ready' }) }, TEST_MACHINE));
    render(<SessionPane appSessionId={T} paneIndex={0} />);
    expect(screen.queryByText(STANDING_COPY.stopped)).toBeNull();
    act(() => useSessions.getState().applyStatus({ appSessionId: T, status: status(T, { process: 'exited' }) }, TEST_MACHINE));
    const notice = screen.getByText(STANDING_COPY.stopped);
    expect(notice.compareDocumentPosition(screen.getByText(`composer ${T}`)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('says nothing for a session Peers never showed', () => {
    render(<SessionPane appSessionId={T} paneIndex={0} />);
    expect(screen.queryByText(STANDING_COPY.stopped)).toBeNull();
    expect(screen.getByText(`composer ${T}`)).toBeTruthy();
  });
});
