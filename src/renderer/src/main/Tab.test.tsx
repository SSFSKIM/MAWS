// A tab of the main area's row: its menu (session tabs, 2026-12-22), its label, its marks and its tips. The menu moves any tab
// to the right sidebar as it is (Binding 1): the same tab, its editor and its guard with it, nothing closed on the way.
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { LAYOUT_DEFAULTS, tabId, type Strip, type TabRef } from '@shared/ipc/schema/layout';
import { resetSlots } from '../app/slots';
import type { LibraryRow } from '@shared/ipc/schema/library';
import { registerCloseGuard } from '../keymap/actions-runtime';
import { resetLibrary } from '../library/store';
import { SPACE_COPY } from '../shell/copy';
import { showing as spaceShowing } from '../test-support/spaces';
import { COPY } from '../panel/copy';
import { editorHostOf } from '../panel/editor-host';
import { panelHost, registerPanelTool } from '../panel/host';
import { useLayout } from '../stores/layout';
import { allTabs } from '../stores/layout-model';
import { fail, installFakeMain, ok } from '../test-support/code';
import { A, B, probeTool, ref, resetPanelStores, sessionTab } from '../test-support/panel';
import { artifactsTool } from '../tools/artifacts/ArtifactsTool';
import { MainArea } from './MainArea';
import { Tab } from './Tab';
import { useTabLabel } from './tab-label';
import { accessibleDescription } from '../test-support/accessible-text';
import { tabFocusSettled } from '../test-support/tab-focus';
import { hover, unhover } from '../test-support/pointing'; // board 939
import type { SessionRecord } from '@shared/graph/session';
import { record, remoteRow } from '../../../../test/support/builders';
import { laneAState } from '../lane-a/test-support/lane-a-state'; // P5 O9
import { applyLaneAState, resetLaneAStore } from '../stores/lane-a'; // P5 O9
import { useMachines } from '../stores/machines';
import { useSessions } from '../stores/sessions';
import { addressOf } from '@shared/machine/address';
import type { AppSessionId } from '@shared/graph/ids';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';

const DECK = '00000000-0000-4000-8000-000000000001';
const ARTIFACT: TabRef = { id: tabId({ kind: 'artifact', artifactId: DECK, machine: TEST_MACHINE }), kind: 'artifact', artifactId: DECK, machine: TEST_MACHINE, pinned: false };
const offs: (() => void)[] = [];
const metadata: LibraryRow = { id: DECK, kind: 'presentation', title: 'Launch deck', createdBy: { kind: 'human' }, createdAt: 0, updatedAt: 0, lastViewedAt: null, pinned: false, agentEditsAsSuggestions: false, revision: 1, lastEditor: { kind: 'human' }, lastEditedAt: 0, sessions: [] };

const showing = (...tabs: TabRef[]): Strip => ({ ...LAYOUT_DEFAULTS.main, panes: [{ tabs, activeTabId: ARTIFACT.id }] });
const show = (strip: Strip) => useLayout.setState(spaceShowing(strip));
const artifactTabOpen = () => allTabs(useLayout.getState().main).some((t) => t.id === ARTIFACT.id);

const tabOf = (id: string) => document.querySelector<HTMLElement>(`[data-tab-id="${id}"]`)!;
async function menuOf(id: string): Promise<HTMLElement> {
  fireEvent.contextMenu(tabOf(id));
  return screen.findByRole('menu');
}
const labels = (menu: HTMLElement) => within(menu).getAllByRole('menuitem').map((item) => item.getAttribute('aria-label') ?? item.textContent);
const itemOf = (menu: HTMLElement, name: string) => within(menu).getByRole('menuitem', { name });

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
afterEach(async () => {
  cleanup();
  await tabFocusSettled();
  resetSlots();
  offs.splice(0).forEach((off) => off());
});

describe('a main tab’s menu moves it to the right sidebar', () => {
  // P4-B3 (its Decision Log 19): the editor goes with the tab, so nothing can be lost and its guard is not asked
  it('asks no guard, keeps the editor’s registration and leaves no entry for Reopen closed tab', async () => {
    show(showing(sessionTab(A), ARTIFACT));
    const closeGuard = vi.fn(async () => false);
    offs.push(registerCloseGuard('artifact', closeGuard));
    const scope = { surface: 'main', space: A, tabId: ARTIFACT.id } as const;
    render(<MainArea />);
    await waitFor(() => expect(editorHostOf(scope)?.title).toBe(metadata.title)); // the artifact's body registers it
    fireEvent.click(itemOf(await menuOf(ARTIFACT.id), SPACE_COPY.toSide));
    expect(artifactTabOpen()).toBe(false);
    expect(closeGuard).not.toHaveBeenCalled();
    expect(editorHostOf(scope)?.title).toBe(metadata.title);
    expect(useLayout.getState().main.closedTabs).toEqual([]);
  });
});

describe('the rest of a main tab’s menu', () => {
  it('offers a tool "Show in every session", which pins it where it stands, and "Keep only in this session" after', async () => {
    const { tool } = probeTool('probe');
    offs.push(registerPanelTool(tool));
    show(showing(sessionTab(A)));
    let id = '';
    act(() => void (id = panelHost.addTool('probe', { appSessionId: A, at: { place: 'main' } })));
    render(<MainArea />);
    let menu = await menuOf(id);
    expect(labels(menu)).toEqual([SPACE_COPY.toSide, 'Move to other pane', SPACE_COPY.everywhere, SPACE_COPY.close, 'Close other tabs', 'Close tabs to the right']);
    fireEvent.click(itemOf(menu, SPACE_COPY.everywhere));
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(useLayout.getState().mainPins).toEqual([ref(id, true)]);
    expect(within(tabOf(id)).getByRole('img', { name: 'Pinned' })).toBeTruthy();
    expect(accessibleDescription(tabOf(id)), 'what the pin means').toBe(COPY.pinnedTip);
    act(() => useLayout.getState().goTo(B));
    expect(tabOf(id), 'in every session’s main area').toBeTruthy();
    menu = await menuOf(id);
    fireEvent.click(itemOf(menu, SPACE_COPY.onlyHere));
    expect(useLayout.getState().mainPins).toEqual([]);
    act(() => useLayout.getState().goTo(A));
    expect(tabOf(id)).toBeNull();
  });

  it('closes the others of the space it was asked in, and stops when another session is shown before it is through', async () => {
    let answer!: (allowed: boolean) => void;
    const { tool, probe } = probeTool('probe', { beforeClose: () => new Promise<boolean>((resolve) => (answer = resolve)) });
    offs.push(registerPanelTool(tool));
    show(showing(sessionTab(A), ARTIFACT));
    act(() => useLayout.getState().goTo(B));
    act(() => useLayout.getState().openTab(ARTIFACT));
    act(() => useLayout.getState().goTo(A));
    act(() => void panelHost.addTool('probe', { appSessionId: A, at: { place: 'main', index: 1 }, activate: false }));
    render(<MainArea />);
    fireEvent.click(itemOf(await menuOf(sessionTab(A).id), 'Close other tabs')); // the tool first, whose answer is waited for
    act(() => useLayout.getState().goTo(B));
    await act(async () => answer(true));
    const { main, spaces } = useLayout.getState();
    expect(allTabs(main).map((t) => t.id), 'B’s own tab of the same artifact').toContain(ARTIFACT.id);
    expect(allTabs(spaces.get(A)!.main).map((t) => t.id)).toEqual([sessionTab(A).id, ARTIFACT.id]);
    expect(probe.disposed).toHaveLength(1);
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
});

// P5 O7 M10 (a busy remote session's state): the tab of another machine's lane B session, its record held with no
// digest, carries its listing's state as the sidebar row does
describe('a remote lane B session tab’s glyph', () => {
  it('stands still and muted while its machine is out of reach', () => {
    const onB = addressOf(OTHER_MACHINE, 'b1' as AppSessionId);
    const roster = (state: 'up' | 'down') => useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'Studio', local: false, state, since: '2026-10-28T10:00:00Z', generation: 0 }]);
    useSessions.setState({ listed: new Map([[onB, { ...remoteRow(OTHER_MACHINE, 'b1', { state: 'busy' }), appId: onB }]]) });
    roster('up');
    const { result } = renderHook(() => useTabLabel({ id: `session:${onB}`, kind: 'session', appSessionId: onB, pinned: false, title: 'b1' }));
    expect(result.current.glyph).toMatchObject({ label: 'Working', tone: 'accent', pulse: true });
    act(() => roster('down'));
    expect(result.current.glyph).toMatchObject({ label: 'Working when last heard', tone: 'faint', pulse: false });
    act(() => {
      useSessions.setState({ listed: new Map() });
      useMachines.setState({ roster: 'unread', machines: new Map(), loaded: new Set() });
    });
  });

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
});
