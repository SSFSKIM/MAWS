// P3-F wave S (F16, obs 7a): an artifact main tab's context menu moves the artifact into the panel ("Show in panel"),
// the mirror of the panel record's "Move to tab": the tab closes, then the Artifacts tool shows the artifact in the panel
// beside the most recently active chat in the loaded artifact's project (an unprojected artifact, the strip's; U13a).
// Without an open project chat, the item is disabled and says why, even with a pinned Artifacts tab. P4-B3: through
// the transfer's move (shell/transfer.ts),
// which carries the editor's state, so the tab's own guard is not asked.
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { LAYOUT_DEFAULTS, tabId, type Strip, type TabRef } from '@shared/ipc/schema/layout';
import { resetSlots } from '../app/slots';
import type { LibraryRow } from '@shared/ipc/schema/library';
import { library, libraryRow, resetLibrary } from '../library/store';
import { TRANSFER_COPY } from '../tools/artifacts/copy';
import { registerEditorHost } from '../panel/editor-host';
import { instanceOf, panelHost, registerPanelTool } from '../panel/host';
import { useLayout } from '../stores/layout';
import { allTabs } from '../stores/layout-model';
import { fail, installFakeMain, ok } from '../test-support/code';
import { A, panelOf, resetPanelStores, sessionTab } from '../test-support/panel';
import { ARTIFACTS_TOOL_ID, artifactsTool, type ArtifactsHandle } from '../tools/artifacts/ArtifactsTool';
import { MainArea } from './MainArea';
import { SHOW_IN_PANEL_COPY, Tab, useTabLabel } from './Tab';
import { accessibleDescription } from '../test-support/accessible-text';
import { hover, unhover } from '../test-support/pointing'; // board 939
import type { SessionRecord } from '@shared/graph/session';
import { digest, record, remoteRow } from '../../../../test/support/builders';
import { laneAState } from '../lane-a/test-support/lane-a-state'; // P5 O9
import { applyLaneAState, resetLaneAStore } from '../stores/lane-a'; // P5 O9
import { useSessions } from '../stores/sessions';
import { addressOf } from '@shared/machine/address';
import type { AppSessionId } from '@shared/graph/ids';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import type { MachineState } from '@shared/ipc/schema/machines'; // the UX wave, U9
import { useMachines } from '../stores/machines'; // the UX wave, U9
import { setDocumentHidden } from '../test-support/document-hidden'; // perf-under-load M7
import { HOME } from '@shared/layout/spaces';

const DECK = '00000000-0000-4000-8000-000000000001';
const ARTIFACT: TabRef = { id: tabId({ kind: 'artifact', artifactId: DECK, machine: TEST_MACHINE }), kind: 'artifact', artifactId: DECK, machine: TEST_MACHINE, pinned: false };
const offs: (() => void)[] = [];
const metadata: LibraryRow = { id: DECK, kind: 'presentation', title: 'Launch deck', createdBy: { kind: 'human' }, createdAt: 0, updatedAt: 0, lastViewedAt: null, pinned: false, agentEditsAsSuggestions: false, revision: 1, lastEditor: { kind: 'human' }, lastEditedAt: 0, sessions: [] };

const showing = (...tabs: TabRef[]): Strip => ({ ...LAYOUT_DEFAULTS.main, panes: [{ tabs, activeTabId: ARTIFACT.id }] });
const artifactTabOpen = () => allTabs(useLayout.getState().main).some((t) => t.id === ARTIFACT.id);
const viewOf = (id: string | undefined) => (id ? (instanceOf(id)?.state as ArtifactsHandle | undefined)?.snapshot().view : undefined);

async function menuItem(): Promise<HTMLElement> {
  await waitFor(() => expect(libraryRow(library.getState(), DECK, TEST_MACHINE).value).toEqual(metadata));
  fireEvent.contextMenu(document.querySelector<HTMLElement>(`[data-tab-id="${ARTIFACT.id}"]`)!);
  const menu = await screen.findByRole('menu');
  return within(menu).getByRole('menuitem', { name: SHOW_IN_PANEL_COPY.label });
}

beforeEach(() => {
  resetPanelStores();
  resetLibrary();
  installFakeMain((name) => {
    if (name === 'library.get') return ok({ row: metadata });
    if (name === 'library.list') return ok({ rows: [], counts: {} });
    if (name === 'layout.get') return ok({ value: null });
    if (name === 'layout.set' || name === 'artifacts.markViewed') return ok();
    return fail(`not answered here: ${name}`);
  });
  offs.push(registerPanelTool(artifactsTool));
});
afterEach(() => {
  cleanup();
  resetSlots();
  offs.splice(0).forEach((off) => off());
});

describe('Show in panel on an artifact tab', () => {
  it('moves the artifact into the panel of the session the pane shows next: the tab closes, the record shows', async () => {
    useLayout.setState({ main: showing(sessionTab(A), ARTIFACT) });
    render(<MainArea />);
    fireEvent.click(await menuItem());
    await waitFor(() => expect(artifactTabOpen()).toBe(false));
    const own = panelOf(A);
    expect(own?.tabs.map((t) => t.toolId)).toEqual([ARTIFACTS_TOOL_ID]);
    expect(own?.activeTabId).toBe(own?.tabs[0]?.id);
    expect(viewOf(own?.tabs[0]?.id)).toEqual({ kind: 'record', artifactId: DECK, machine: TEST_MACHINE });
  });

  it('with no project session, stays disabled even with a pinned Artifacts tab', async () => {
    let pinned = '';
    act(() => void (pinned = panelHost.addTool(ARTIFACTS_TOOL_ID, { appSessionId: null, pin: true })));
    useLayout.setState({ main: showing(ARTIFACT) });
    render(<MainArea />);
    const item = await menuItem();
    expect(item.getAttribute('aria-disabled')).toBe('true');
    expect(item.getAttribute('title')).toBeNull(); // the word cut (N94): the reason is the item's description and note
    expect(document.getElementById(item.getAttribute('aria-describedby')!)?.textContent).toBe(TRANSFER_COPY.noProjectSession);
    fireEvent.click(item);
    await act(async () => {});
    expect(artifactTabOpen()).toBe(true);
    expect(viewOf(pinned)).toEqual({ kind: 'list' });
  });

  it('with no session to show it beside and no pinned Artifacts tab, is disabled and says why', async () => {
    useLayout.setState({ main: showing(ARTIFACT) });
    render(<MainArea />);
    const item = await menuItem();
    expect(item.getAttribute('aria-disabled')).toBe('true');
    expect(item.getAttribute('title')).toBeNull(); // the word cut (N94): the reason is the item's description and note
    expect(document.getElementById(item.getAttribute('aria-describedby')!)?.textContent).toBe(TRANSFER_COPY.noProjectSession);
    fireEvent.click(item);
    await act(async () => {});
    expect(artifactTabOpen()).toBe(true);
    expect(useLayout.getState().panelBySession.size).toBe(0);
  });

  // P4-B3 (its Decision Log 19): the editor's state goes with the artifact (the transfer's hand-off), so nothing can be
  // lost and the tab's own guard is not asked.
  it('moves without asking the tab’s own guard', async () => {
    useLayout.setState({ main: showing(sessionTab(A), ARTIFACT) });
    const closeGuard = vi.fn(async () => false);
    act(() => void registerEditorHost({ surface: 'main', space: HOME, tabId: ARTIFACT.id }, { title: 'Deck', closeGuard }));
    render(<MainArea />);
    fireEvent.click(await menuItem());
    await waitFor(() => expect(artifactTabOpen()).toBe(false));
    expect(closeGuard).not.toHaveBeenCalled();
    expect(viewOf(panelOf(A)?.tabs[0]?.id)).toEqual({ kind: 'record', artifactId: DECK, machine: TEST_MACHINE });
  });

  // P3-F wave S (F16 review): the Artifacts tab the artifact lands in may show another one, whose guard can keep it. That
  // guard is asked before the tab lets go, once, so a refusal leaves the artifact where it was, never nowhere.
  describe('when the panel’s Artifacts tab shows another artifact', () => {
    let asks = 0;
    let allow = false;
    let dest = '';
    beforeEach(() => {
      asks = 0;
      useLayout.setState({ main: showing(sessionTab(A), ARTIFACT) });
      act(() => void (dest = panelHost.addTool(ARTIFACTS_TOOL_ID, { appSessionId: A, params: { target: 'other-1', machine: TEST_MACHINE }, activate: false })));
      const closeGuard = async () => {
        asks += 1;
        return allow;
      };
      act(() => void registerEditorHost({ surface: 'panel', tabId: dest }, { title: 'Other', closeGuard }));
    });

    it('its guard keeping it leaves the main tab open and that record in place', async () => {
      allow = false;
      render(<MainArea />);
      fireEvent.click(await menuItem());
      await act(async () => {});
      expect(artifactTabOpen()).toBe(true);
      expect(viewOf(dest)).toEqual({ kind: 'record', artifactId: 'other-1', machine: TEST_MACHINE });
      expect(asks).toBe(1);
    });

    it('its guard letting go is asked once, and the artifact lands', async () => {
      allow = true;
      render(<MainArea />);
      fireEvent.click(await menuItem());
      await waitFor(() => expect(artifactTabOpen()).toBe(false));
      expect(viewOf(dest)).toEqual({ kind: 'record', artifactId: DECK, machine: TEST_MACHINE });
      expect(asks).toBe(1);
    });
  });

  it('is offered on artifact tabs only', async () => {
    useLayout.setState({ main: showing(sessionTab(A), ARTIFACT) });
    render(<MainArea />);
    fireEvent.contextMenu(document.querySelector<HTMLElement>(`[data-tab-id="${sessionTab(A).id}"]`)!);
    const menu = await screen.findByRole('menu');
    expect(within(menu).queryByRole('menuitem', { name: SHOW_IN_PANEL_COPY.label })).toBeNull();
  });
});

// P5 O6 M2 (M6's scene): a session tab whose record the page does not hold (another machine not loaded in this run) is
// titled by the title the tab last knew, not "New chat".
describe('a session tab’s label without its record', () => {
  it('is the tab’s last-known title', () => {
    const onB = addressOf(OTHER_MACHINE, 'b-session' as AppSessionId);
    const { result } = renderHook(() => useTabLabel({ id: `session:${onB}`, kind: 'session', appSessionId: onB, pinned: false, title: 'B’s shared session' }));
    expect(result.current.title).toBe('B’s shared session');
  });

  // P5 O9 M9 (fix wave 1): another machine's terminal session opened from its listed row is titled by that row
  it('is a listed row’s title, ahead of the one the tab last knew', () => {
    const onB = addressOf(OTHER_MACHINE, 'eng-r' as AppSessionId);
    useSessions.setState({ listed: new Map([[onB, { ...remoteRow(OTHER_MACHINE, 'eng-r', { lane: 'A', title: 'Ship the relay' }), appId: onB }]]) });
    const { result } = renderHook(() => useTabLabel({ id: `session:${onB}`, kind: 'session', appSessionId: onB, pinned: false, title: 'An older title' }));
    expect(result.current.title).toBe('Ship the relay');
    act(() => useSessions.setState({ listed: new Map() }));
  });
});

// P5 O7 M10 (a busy remote session's state): the tab of another machine's lane B session, its record held with no
// digest, carries its listing's state as the sidebar row does
describe('a remote lane B session tab’s glyph', () => {
  it('is its listing’s state while its record has no digest', () => {
    const onB = addressOf(OTHER_MACHINE, 'b1' as AppSessionId);
    const listed = (state: string) => new Map([[onB, { ...remoteRow(OTHER_MACHINE, 'b1', { state }), appId: onB }]]);
    useSessions.setState({ records: new Map([[onB, record(onB)]]), listed: listed('busy') });
    const { result } = renderHook(() => useTabLabel({ id: `session:${onB}`, kind: 'session', appSessionId: onB, pinned: false, title: 'b1' }));
    expect(result.current.glyph?.label).toBe('Working');
    act(() => useSessions.setState({ listed: listed('idle') }));
    expect(result.current.glyph?.label).toBe('Idle');
    act(() => useSessions.setState({ records: new Map(), listed: new Map() }));
  });
});

// perf-under-load M7, review round 1 (board 951): while the window is hidden a tab's label holds still, a digest's new
// phase included, and reads the session as it is once the window shows again
describe('a session tab’s label while the window is hidden', () => {
  it('holds its glyph, and draws the latest one when shown again', () => {
    const onA = addressOf(TEST_MACHINE, 'a1' as AppSessionId);
    useSessions.setState({ records: new Map([[onA, record(onA)]]), digests: new Map([[onA, digest(onA)]]) });
    const { result } = renderHook(() => useTabLabel({ id: `session:${onA}`, kind: 'session', appSessionId: onA, pinned: false, title: 'a1' }));
    expect(result.current.glyph?.label).toBe('Idle');
    act(() => setDocumentHidden(true));
    try {
      act(() => useSessions.setState({ digests: new Map([[onA, digest(onA, { phase: 'working', revision: 2 })]]) }));
      expect(result.current.glyph?.label, 'the new phase waits').toBe('Idle');
    } finally {
      act(() => setDocumentHidden(false));
    }
    expect(result.current.glyph?.label).toBe('Working');
    act(() => useSessions.setState({ records: new Map(), digests: new Map() }));
  });
});

// P5 O9 (the owner's Q1): a session a terminal or a `--bg` job holds and MAWS drives through its bridge reads like any
// MAWS session, with a small marker in its pane's tab naming where it runs, the hover card's line as its title; only
// while the session's controls port is lane A. The word cut (W10): the marker is the ⌁ glyph, its word its accessible
// name and the tab's description.
describe('a session tab driven through its holder’s bridge', () => {
  const tab = sessionTab(A);
  const holding = (holder: SessionRecord['holder']) => act(() => useSessions.setState({ records: new Map([[A, record(A, { title: { text: 'Fix drag', source: 'user' }, holder })]]) }));
  const marker = () => document.querySelector<HTMLElement>(`[data-tab-id="${tab.id}"] [data-holder-marker]`);
  afterEach(() => resetLaneAStore());

  const tabElement = () => document.querySelector<HTMLElement>(`[data-tab-id="${tab.id}"]`)!;

  it('marks a bridged terminal session with the glyph named Terminal, titled with the hover card’s line, and nothing else', async () => {
    holding({ kind: 'self' });
    render(<Tab tab={tab} pane={0} domId="t-0" active stop onKeyDown={() => {}} />);
    expect(marker()).toBeNull(); // MAWS's own
    holding({ kind: 'terminal', pid: 4242 });
    expect(marker()).toBeNull(); // read-only: no bridge drives it
    act(() => applyLaneAState(A, laneAState(A, { bridge: 'starting', reason: 'the session’s bridge is starting' })));
    expect(marker()).toBeNull(); // no port yet
    act(() => applyLaneAState(A, laneAState(A)));
    expect(marker()?.textContent).toBe('⌁');
    expect(marker()?.getAttribute('role')).toBe('img');
    expect(marker()?.getAttribute('aria-label')).toBe('Terminal');
    // the word cut (C130): no word on the bridge. Fix round 1 (W10): the line is the tab's tip, which the tab's own focus
    // stop shows at once and pointing at the glyph shows after the delay; no system title on an unfocusable glyph
    expect(marker()?.hasAttribute('title')).toBe(false);
    expect(accessibleDescription(tabElement())).toBe('Running in Terminal');
    expect(tabElement().getAttribute('aria-label'), 'the tab’s name is its title alone').toBe('Fix drag');
    // fix round 2: the glyph inserted once the bridge went live, after the tab mounted, still shows the line on pointing
    await hover(userEvent.setup(), marker()!);
    expect((await screen.findByRole('tooltip', {}, { timeout: 2000 })).textContent).toBe('Running in Terminal');
    await unhover(userEvent.setup(), marker()!);
    act(() => applyLaneAState(A, null));
    expect(marker()).toBeNull();
    expect(tabElement().hasAttribute('aria-describedby')).toBe(false);
  });

  it('marks a bridged background job’s session with the glyph named Background job', () => {
    holding({ kind: 'background_job', pid: null, jobId: 'job-1' });
    act(() => applyLaneAState(A, laneAState(A)));
    render(<Tab tab={tab} pane={0} domId="t-0" active stop onKeyDown={() => {}} />);
    expect(marker()?.textContent).toBe('⌁');
    expect(marker()?.getAttribute('aria-label')).toBe('Background job');
    expect(accessibleDescription(tabElement())).toBe('Running as bg · job-1');
    expect(marker()?.hasAttribute('title')).toBe(false);
  });

  it('shows the holder’s line as the tab’s tip on keyboard focus, and on pointing at the glyph', async () => {
    holding({ kind: 'terminal', pid: 4242 });
    act(() => applyLaneAState(A, laneAState(A)));
    render(<Tab tab={tab} pane={0} domId="t-0" active stop onKeyDown={() => {}} />);
    act(() => tabElement().focus());
    expect((await screen.findByRole('tooltip')).textContent).toBe('Running in Terminal');
    act(() => tabElement().blur());
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
    await hover(userEvent.setup(), marker()!);
    expect((await screen.findByRole('tooltip', {}, { timeout: 2000 })).textContent).toBe('Running in Terminal');
  });
});

// The UX wave, U9 (O-39, A2; T5 amended): another machine's session tab carries its title in the disabled token only in
// the offline and removed phases, never while its machine connects or reconnects within the minute; its status glyph is
// its own (an idle glyph is in the faint tone whatever the link does), so the title is read by its own element.
describe('a session tab of another machine by its link’s phase', () => {
  const onB = addressOf(OTHER_MACHINE, 'b-title' as AppSessionId);
  const tab: TabRef = { id: `session:${onB}`, kind: 'session', appSessionId: onB, pinned: false, title: 'B’s shared session' };
  const here: MachineState = { ref: TEST_MACHINE, name: 'This Mac', local: true, state: 'up', since: '2026-11-13T08:00:00.000Z', generation: 0 };
  const studio = (over: Partial<MachineState>): MachineState => ({ ref: OTHER_MACHINE, name: 'Studio', local: false, state: 'up', since: new Date().toISOString(), generation: 1, ...over });
  const titleFaint = () => within(document.querySelector<HTMLElement>(`[data-tab-id="${tab.id}"]`)!).getByText('B’s shared session').classList.contains('text-fg-faint');
  afterEach(() => useMachines.setState({ roster: 'unread', machines: new Map(), loaded: new Set() }));

  it('greys the title offline and removed, not while the machine connects or reconnects', () => {
    useSessions.setState({ records: new Map([[onB, record(onB, { title: { text: 'B’s shared session', source: 'user' } })]]) });
    act(() => useMachines.getState().applyRoster([here, studio({ state: 'connecting', generation: 0 })]));
    render(<Tab tab={tab} pane={0} domId="t-0" active stop onKeyDown={() => {}} />);
    expect(titleFaint(), 'connecting').toBe(false);
    act(() => useMachines.getState().applyRoster([here, studio({ state: 'down' })]));
    expect(titleFaint(), 'reconnecting').toBe(false);
    act(() => useMachines.getState().applyRoster([here, studio({ state: 'down', generation: 0 })]));
    expect(titleFaint(), 'offline').toBe(true);
    act(() => useMachines.getState().applyRoster([here, studio({ state: 'down', refusal: 'removed' })]));
    expect(titleFaint(), 'removed').toBe(true);
    act(() => useMachines.getState().applyRoster([here, studio({})]));
    expect(titleFaint(), 'up').toBe(false);
    act(() => useSessions.setState({ records: new Map() }));
  });
});

// UX wave U6e (decision 11; Decision Log 14 (b)): a main file tab has the file's full path as its tooltip; its accessible
// name stays its title; any other tab's tooltip is its name. The word cut's fix wave for M4: the path is a `Tip` keyboard
// focus reaches, and the name clips its stem, keeping its extension drawn.
describe('a file tab’s tooltip (U6e)', () => {
  const fileTab = (path: string): TabRef => ({ id: tabId({ kind: 'file', path, line: null, appSessionId: A, machine: TEST_MACHINE }), kind: 'file', path, line: null, appSessionId: A, machine: TEST_MACHINE, pinned: false });

  it('is the full path, shown on the tab’s focus, the name staying the base name, a file glyph before it', async () => {
    render(<Tab tab={fileTab('/elsewhere/notes/plans/todo.txt')} pane={0} domId="t-file" active stop onKeyDown={() => {}} />);
    const element = document.getElementById('t-file')!;
    expect(element.getAttribute('title')).toBeNull();
    expect(element.getAttribute('aria-label')).toBe('todo.txt');
    expect(accessibleDescription(element)).toBe('/elsewhere/notes/plans/todo.txt');
    act(() => element.focus());
    expect((await screen.findByRole('tooltip')).textContent).toBe('/elsewhere/notes/plans/todo.txt');
    // the word cut (W13): a file glyph before the name, where the blue extension stood
    expect(element.querySelector('svg')).not.toBeNull();
    expect(element.textContent).not.toContain('TXT');
    cleanup();
    render(<Tab tab={sessionTab(A)} pane={0} domId="t-session" active stop onKeyDown={() => {}} />);
    const session = document.getElementById('t-session')!;
    // board ticket 815: the name is the system tooltip of the words it repeats, not of the whole tab, so the pin and the
    // close glyph, whose tips are their own, show no other tooltip over them
    expect(session.getAttribute('title')).toBeNull();
    expect(session.querySelector('[title]')?.getAttribute('title')).toBe(session.getAttribute('aria-label'));
    cleanup();
    render(<Tab tab={{ ...sessionTab(A), pinned: true }} pane={0} domId="t-pinned" active stop onKeyDown={() => {}} />);
    const pinned = document.getElementById('t-pinned')!;
    expect(screen.getByRole('img', { name: 'Pinned' }).closest('[title]')).toBeNull();
    expect(within(pinned).getByRole('button', { name: /^Close / }).closest('[title]')).toBeNull();
  });

  it('clips the stem of a long name and keeps its extension, so two names that differ only there stay apart', () => {
    const stem = 'a-rather-long-module-name-for-the-strip';
    render(
      <>
        <Tab tab={fileTab(`/w/${stem}.ts`)} pane={0} domId="t-ts" active={false} stop={false} onKeyDown={() => {}} />
        <Tab tab={fileTab(`/w/${stem}.json`)} pane={0} domId="t-json" active={false} stop={false} onKeyDown={() => {}} />
        <Tab tab={fileTab('/w/.env')} pane={0} domId="t-dot" active={false} stop={false} onKeyDown={() => {}} />
      </>,
    );
    for (const [id, suffix] of [['t-ts', '.ts'], ['t-json', '.json']] as const) {
      const tab = document.getElementById(id)!;
      const kept = tab.querySelector<HTMLElement>('[data-tab-suffix]')!;
      expect(kept.textContent).toBe(suffix);
      expect(kept.className).toContain('shrink-0');
      const clipped = kept.previousElementSibling as HTMLElement;
      expect(clipped.textContent).toBe(stem);
      expect(clipped.className).toContain('truncate');
      // a compact tab keeps a little of the stem drawn: the stem never goes under two characters, the extension gives way first
      expect(clipped.className).toContain('min-w-[2ch]');
      expect(kept.className).toContain('max-w-[calc(100%-2ch)]');
      expect(tab.textContent).toContain(`${stem}${suffix}`);
    }
    expect(document.getElementById('t-dot')!.querySelector('[data-tab-suffix]'), 'a leading dot opens the name').toBeNull();
  });
});
