// Moving a tab (docs/doperpowers/specs/2026-12-22-session-tabs-design.md, Binding 1; P4-B3's X38 for the drag): one act for
// every kind of tab, from either place to either place of the shown space. A move changes the place and nothing else: the
// state behind the tab is the one it had (never disposed, never made again), no editor is asked to close, nothing is left
// for Reopen closed tab, and a refusal leaves both places as they were. The one hand-over left is the artifact the
// Artifacts tool shows, into a tab of its own.
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { LAYOUT_DEFAULTS, tabId, type Strip, type TabRef, type TabSet } from '@shared/ipc/schema/layout';
import {
  artifactEditorFor, heldArtifactEditorState, holdArtifactEditorState, registerArtifactEditor, resetArtifactEditors, type ArtifactEditorHold, type ArtifactEditorTarget,
} from '../artifacts/registry';
import { registerEditorHost, type EditorHostScope } from '../panel/editor-host';
import { instanceIds, instanceOf, panelHost, registerPanelTool, usePanelHost } from '../panel/host';
import { useLayout } from '../stores/layout';
import { activeTab, allTabs } from '../stores/layout-model';
import { useNotices } from '../stores/notices';
import { chatId, stripOfSpace } from '../stores/spaces';
import { fail, installFakeMain, ok } from '../test-support/code';
import { A, B, panelOf, probeTool, resetPanelStores, sessionTab } from '../test-support/panel';
import { showing } from '../test-support/spaces';
import { ARTIFACTS_TOOL_ID, artifactsTool, type ArtifactsHandle } from '../tools/artifacts/ArtifactsTool';
import { requestArtifactOpen, resetOpenRequests, useOpenRequest } from '../tools/artifacts/viewers/requests'; // P4-B4 renamed the version request the open request
import { recordTranscriptScroll, takeTranscriptCarry } from '../transcript/view/scroll-carry'; // P4-B3 M5
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { SPACE_COPY } from './copy';
import { coverState, dragAccepted, draggedAcross, dropOn, moveFrontTab, moveTab, openHere, openRecordInTab, refusalOf, TAB_DRAG_TYPE, useRefusal, type Dragging, type RowPlace } from './transfer';
import { SESSION_DRAG_TYPE } from '../sidebar/drop';

const DOC = 'doc-1';
const OTHER = 'doc-2';
const artifactTab = (artifactId: string, pinned = false): TabRef => ({ id: tabId({ kind: 'artifact', artifactId, machine: TEST_MACHINE }), kind: 'artifact', artifactId, machine: TEST_MACHINE, pinned });
const DOC_TAB = artifactTab(DOC);
const CHAT = chatId(A);
const mainScope = (artifactId = DOC): EditorHostScope => ({ surface: 'main', space: A, tabId: artifactTab(artifactId).id });
const panelScope = (panelTabId: string): EditorHostScope => ({ surface: 'panel', tabId: panelTabId });

// One pane of these tabs (the last active), or two.
const panes = (...pieces: TabRef[][]): Strip => ({
  ...LAYOUT_DEFAULTS.main,
  panes: pieces.map((tabs) => ({ tabs, activeTabId: tabs.at(-1)!.id })) as TabSet['panes'], focusedPane: 0,
});
// A's space with this main area
const show = (...pieces: TabRef[][]) => useLayout.setState({ ...showing(panes(...pieces), A) });

const layout = () => useLayout.getState();
const paneIds = () => layout().main.panes.map((pane) => pane.tabs.map((tab) => tab.id));
const front = () => activeTab(layout().main)?.id;
const sideIds = () => layout().effectivePanelTabs(layout().shown).map((ref) => ref.id);
const sideFront = () => panelOf(A)?.activeTabId;
const notices = () => useNotices.getState().notices.map((notice) => notice.text);

const offs: (() => void)[] = [];
const makeEditor = () => ({ Panel: () => null, createState: vi.fn(({ artifactId }: ArtifactEditorTarget) => ({ artifactId })), dispose: vi.fn<(state: unknown) => void>() });
let editor: ReturnType<typeof makeEditor>;
let terminal: ReturnType<typeof probeTool>;

beforeEach(() => {
  resetPanelStores();
  resetArtifactEditors();
  resetOpenRequests();
  useNotices.setState({ notices: [] });
  installFakeMain((name) => {
    if (name === 'layout.get') return ok({ value: null });
    if (name === 'layout.set') return ok();
    return fail(`not answered here: ${name}`);
  });
  terminal = probeTool('terminal');
  offs.push(registerPanelTool(artifactsTool), registerPanelTool(terminal.tool));
  editor = makeEditor();
  offs.push(registerArtifactEditor('document', editor));
});
afterEach(() => {
  offs.splice(0).forEach((off) => off());
  vi.useRealTimers();
});

// A body mounted in a scope made the editor's state there (as `MountedEditor` does).
const mounted = (scope: EditorHostScope, artifactId = DOC): ArtifactEditorHold => holdArtifactEditorState(scope, artifactId, TEST_MACHINE, 'document', artifactEditorFor('document')!);
const handleOf = (panelTabId: string) => instanceOf(panelTabId)?.state as ArtifactsHandle | undefined;
const recordOf = (panelTabId: string) => handleOf(panelTabId)?.snapshot().view;
const record = (artifactId = DOC, machine = TEST_MACHINE) => ({ kind: 'record', artifactId, machine });
const add = (toolId: string, appSessionId: AppSessionId | null, params?: unknown) => {
  let id = '';
  act(() => void (id = panelHost.addTool(toolId, { appSessionId, pin: appSessionId === null, params, activate: false })));
  return id;
};
const addArtifacts = (appSessionId: AppSessionId | null, target?: string) => add(ARTIFACTS_TOOL_ID, appSessionId, target ? { target } : undefined);
const addTerminal = (appSessionId: AppSessionId | null = A) => add('terminal', appSessionId);
const guard = (scope: EditorHostScope, answer: () => boolean) => {
  const asked = vi.fn(async () => answer());
  act(() => void registerEditorHost(scope, { title: 'Doc', closeGuard: asked }));
  return asked;
};
const move = (...args: Parameters<typeof moveTab>): boolean => {
  let result = false;
  act(() => void (result = moveTab(...args)));
  return result;
};
const swept = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

// Both places of the shown space, and what each Artifacts tool shows: what a refusal leaves as it was.
const places = () => {
  const { main, panelPinned, mainPins, panelBySession, panelHome, panelActiveNoSession, shown } = layout();
  return { main, panelPinned, mainPins, panelBySession: [...panelBySession], panelHome, panelActiveNoSession, shown, records: instanceIds().map((id) => [id, id.startsWith(ARTIFACTS_TOOL_ID) ? recordOf(id) : null]) };
};

describe('a tab moved keeps what runs behind it', () => {
  it('a tool, main → right → main: one instance, neither asked to close nor made again, in view where it lands', () => {
    show([sessionTab(A)]);
    const id = addTerminal();
    const { state } = instanceOf(id)!;
    expect(move(id, { place: 'main' })).toBe(true);
    expect([paneIds(), sideIds(), front()]).toEqual([[[CHAT, id]], [], id]);
    expect(move(id, { place: 'side' })).toBe(true);
    expect([paneIds(), sideIds(), sideFront()]).toEqual([[[CHAT]], [id], id]);
    expect(move(id, { place: 'main' })).toBe(true);
    expect(instanceOf(id)!.state).toBe(state);
    expect(terminal.probe).toMatchObject({ beforeClose: [], disposed: [] });
    expect(terminal.probe.created).toHaveLength(1);
  });

  it('T1: an artifact goes to the right with its editor’s state, every edit typed in it; the next tab comes to the front', async () => {
    show([sessionTab(A), DOC_TAB]);
    const held = mounted(mainScope());
    const asked = guard(mainScope(), () => false);
    expect(move(DOC_TAB.id, { place: 'side' })).toBe(true);
    expect([paneIds(), front(), sideIds(), sideFront()]).toEqual([[[CHAT]], CHAT, [DOC_TAB.id], DOC_TAB.id]);
    expect(heldArtifactEditorState(mainScope()), 'the same state, its edits with it').toBe(held);
    await swept();
    expect(editor.dispose).not.toHaveBeenCalled();
    expect(editor.createState).toHaveBeenCalledTimes(1);
    expect(asked, 'a move asks no close question').not.toHaveBeenCalled();
  });

  it('T20: a tab pinned in front, moved to the right and back, keeps its pin and its state; what is shown in every session is unchanged', async () => {
    show([sessionTab(A), artifactTab(DOC, true)]);
    const pins = layout().panelPinned;
    const held = mounted(mainScope());
    expect(move(DOC_TAB.id, { place: 'side' })).toBe(true);
    expect(move(DOC_TAB.id, { place: 'main' })).toBe(true);
    expect(allTabs(layout().main).find((tab) => tab.id === DOC_TAB.id)?.pinned).toBe(true);
    expect(layout().panelPinned).toBe(pins);
    expect(heldArtifactEditorState(mainScope())).toBe(held);
    await swept();
    expect(editor.dispose).not.toHaveBeenCalled();
    expect(editor.createState).toHaveBeenCalledTimes(1);
  });

  it('a tool shown in every session moves as one: the same instance, in its new place in every space', () => {
    show([sessionTab(A)]);
    act(() => layout().goTo(B));
    act(() => layout().goTo(A));
    const id = addTerminal(null);
    expect(move(id, { place: 'main' })).toBe(true);
    expect([layout().mainPins.map((ref) => ref.id), layout().panelPinned]).toEqual([[id], []]);
    expect(allTabs(stripOfSpace(layout(), B)!).map((tab) => tab.id)).toContain(id);
    expect(terminal.probe.disposed).toEqual([]);
  });

  // Binding 1: the rules that let one surface’s editor close for the other’s are gone, so nothing of a neighbour is asked
  it.each([['another artifact', OTHER], ['the same one', DOC]])('beside an Artifacts tool that shows %s, the tool stays as it is and is not asked', (_, shown) => {
    show([sessionTab(A), DOC_TAB]);
    const other = addArtifacts(A, shown);
    const asked = guard(panelScope(other), () => false);
    const held = mounted(panelScope(other), shown);
    expect(move(DOC_TAB.id, { place: 'side' })).toBe(true);
    expect(move(DOC_TAB.id, { place: 'main' })).toBe(true);
    expect([recordOf(other), sideIds()]).toEqual([record(shown), [other]]);
    expect(heldArtifactEditorState(panelScope(other))).toBe(held);
    expect(asked).not.toHaveBeenCalled();
  });

  it('another session’s space is untouched by a move in this one', () => {
    show([sessionTab(A), sessionTab(B), DOC_TAB]);
    act(() => layout().openTab({ kind: 'artifact', artifactId: DOC, machine: TEST_MACHINE }, { space: B, activate: false }));
    const theirs = addTerminal(B);
    const before = [stripOfSpace(layout(), B), panelOf(B)];
    expect(move(DOC_TAB.id, { place: 'side' })).toBe(true);
    expect([stripOfSpace(layout(), B), panelOf(B)]).toEqual(before);
    expect(panelOf(B)?.tabs.map((ref) => ref.id)).toEqual([theirs]);
  });
});

describe('where a moved tab lands', () => {
  it('T7: at the drop point of a pane, in front, its pane focused', () => {
    const [t1, t2] = [artifactTab('t-1'), artifactTab('t-2')];
    show([sessionTab(A)], [t1, t2]);
    const id = addTerminal();
    expect(move(id, { place: 'main', pane: 1, index: 1 })).toBe(true);
    expect(paneIds()).toEqual([[CHAT], [t1.id, id, t2.id]]);
    expect([layout().main.panes[1]!.activeTabId, layout().main.focusedPane, layout().focusedPlace]).toEqual([id, 1, 'main']);
  });

  it('T9: in a second pane where there was one, active and focused', () => {
    show([sessionTab(A)]);
    const id = addTerminal();
    expect(move(id, { place: 'main', pane: 1, index: 0 })).toBe(true);
    expect([paneIds(), layout().main.focusedPane]).toEqual([[[CHAT], [id]], 1]);
  });

  it('T8 on the right edge: an open main tab goes into a new second pane', () => {
    const t1 = artifactTab('t-1');
    show([DOC_TAB, t1, sessionTab(A)]);
    expect(move(DOC_TAB.id, { place: 'main', pane: 1, index: 0 })).toBe(true);
    expect(paneIds()).toEqual([[t1.id, CHAT], [DOC_TAB.id]]);
  });

  it('T10: with no spot named (a menu), at the end of the focused pane, or of the sidebar’s row', () => {
    const t1 = artifactTab('t-1');
    show([sessionTab(A), t1]);
    act(() => layout().activateTab(CHAT));
    const [one, two] = [addTerminal(), addTerminal()];
    expect(move(one, { place: 'main' })).toBe(true);
    expect([paneIds(), front()]).toEqual([[[CHAT, t1.id, one]], one]);
    expect(move(t1.id, { place: 'side' })).toBe(true);
    expect(sideIds()).toEqual([two, t1.id]);
  });

  it('T2: on the right, after the tools shown in every session', () => {
    const pin = addTerminal(null);
    show([sessionTab(A), DOC_TAB]);
    expect(move(DOC_TAB.id, { place: 'side' })).toBe(true);
    expect([sideIds(), sideFront()]).toEqual([[pin, DOC_TAB.id], DOC_TAB.id]);
  });

  it('T17: the last tab of the second pane leaving closes the split, as closing it would', () => {
    show([sessionTab(A)], [DOC_TAB]);
    expect(move(DOC_TAB.id, { place: 'side' })).toBe(true);
    expect(paneIds()).toEqual([[CHAT]]);
  });

  it('brings the main area back when the sidebar stands in it, and opens a closed sidebar', () => {
    show([sessionTab(A)]);
    const id = addTerminal();
    act(() => layout().setPanel({ maximized: true }));
    expect(move(id, { place: 'main' })).toBe(true);
    expect(layout().regions.panel.maximized).toBe(false);
    act(() => layout().setPanel({ collapsed: true }));
    expect(move(id, { place: 'side' })).toBe(true);
    expect(layout().regions.panel.collapsed).toBe(false);
  });
});

// The owner's "the chat can move too"; Binding 3 for what stays in the main area
describe('the chat', () => {
  it('T14 as ruled: goes to the right beside what stays, and comes back', () => {
    show([sessionTab(A), DOC_TAB]);
    expect(refusalOf(CHAT, 'side')).toBeNull();
    expect(move(CHAT, { place: 'side' })).toBe(true);
    expect([paneIds(), sideIds()]).toEqual([[[DOC_TAB.id]], [CHAT]]);
    expect(move(CHAT, { place: 'main' })).toBe(true);
    expect([paneIds(), sideIds()]).toEqual([[[DOC_TAB.id, CHAT]], []]);
  });

  it('leaving the main area empty, brings the tab in front on the right in its place', () => {
    show([sessionTab(A)]);
    const [one, two] = [addTerminal(), addTerminal()];
    act(() => layout().revealTab(A, one));
    expect(move(CHAT, { place: 'side' })).toBe(true);
    expect(paneIds()).toEqual([[one]]);
    expect(sideIds()).toEqual([two, CHAT]);
  });

  it('alone in its space stays, and says why', () => {
    show([sessionTab(A)]);
    const before = places();
    const said = renderHook(() => useRefusal(CHAT, 'side'));
    expect(said.result.current).toBe(SPACE_COPY.alone);
    expect(move(CHAT, { place: 'side' })).toBe(false);
    expect([places(), notices()]).toEqual([before, [SPACE_COPY.alone]]);
    addTerminal();
    expect(said.result.current, 'something stands beside it now').toBeNull();
    said.unmount();
  });

  it('comes back to the main area when the last tab there leaves it', () => {
    show([DOC_TAB]);
    act(() => layout().openSession(A, { here: { place: 'side' } }));
    expect([paneIds(), sideIds()]).toEqual([[[DOC_TAB.id]], [CHAT]]);
    expect(move(DOC_TAB.id, { place: 'side' })).toBe(true);
    expect([paneIds(), sideIds()]).toEqual([[[CHAT]], [DOC_TAB.id]]);
  });

  it('openHere puts another session’s conversation in a place, once, and moves it when it is there already', () => {
    show([sessionTab(A)]);
    act(() => openHere(B, { place: 'main', pane: 1 }));
    expect([paneIds(), layout().shown]).toEqual([[[CHAT], [chatId(B)]], A]);
    act(() => openHere(B, { place: 'side' }));
    expect([paneIds(), sideIds()]).toEqual([[[CHAT]], [chatId(B)]]);
  });
});

describe('a move that is refused leaves both places as they were', () => {
  it('a tab that is closing', () => {
    show([sessionTab(A)]);
    const id = addTerminal();
    act(() => usePanelHost.setState({ closing: new Set([id]) }));
    const before = places();
    expect(refusalOf(id, 'main')).toBe(SPACE_COPY.closing);
    expect(move(id, { place: 'main' })).toBe(false);
    expect([places(), notices()]).toEqual([before, [SPACE_COPY.closing]]);
  });

  it('a tab that is no longer open, or stands in another session’s space', () => {
    show([sessionTab(A)]);
    const theirs = addTerminal(B);
    const before = places();
    for (const id of ['terminal:gone', theirs]) {
      expect(refusalOf(id, 'main')).toBe(SPACE_COPY.gone);
      expect(move(id, { place: 'main' })).toBe(false);
    }
    expect(places()).toEqual(before);
  });

  // UX wave U7b (§N, the second table): behind a page there is no tab in front, so the menu's move finds none.
  it('the keyboard’s move behind a page finds no tab in front, and says so', () => {
    show([sessionTab(A), DOC_TAB]);
    act(() => layout().openDestination({ kind: 'projects' }));
    const before = places();
    act(() => moveFrontTab('side'));
    expect([places(), notices()]).toEqual([before, [SPACE_COPY.gone]]);
  });

  it('the keyboard’s move takes the tab in front of the other place', () => {
    show([sessionTab(A), DOC_TAB]);
    const id = addTerminal();
    act(() => layout().revealTab(A, id));
    act(() => moveFrontTab('main'));
    expect(paneIds()).toEqual([[CHAT, DOC_TAB.id, id]]);
    act(() => layout().activateTab(DOC_TAB.id));
    act(() => moveFrontTab('side'));
    expect([paneIds(), sideIds()]).toEqual([[[CHAT, id]], [DOC_TAB.id]]);
  });
});

// P4-B3 (its Decision Log 32): a move is not a close, so reopening never makes a second view of what the person moved.
describe('the closed-tab history', () => {
  it('is unchanged by a move either way, and by an artifact leaving its tool', () => {
    useLayout.setState({ ...showing({ ...panes([sessionTab(A), DOC_TAB]), closedTabs: [{ tab: artifactTab('old'), place: 'main', pane: 0, index: 0 }] }, A) });
    const { closedTabs } = layout().main;
    move(DOC_TAB.id, { place: 'side' });
    move(DOC_TAB.id, { place: 'main' });
    const src = addArtifacts(A, OTHER);
    act(() => void openRecordInTab(src));
    expect(layout().main.closedTabs).toEqual(closedTabs);
    act(() => void layout().reopenClosed());
    expect(paneIds().flat().filter((id) => id === DOC_TAB.id), 'reopened what was closed, never what moved').toHaveLength(1);
    expect(paneIds().flat()).toContain(artifactTab('old').id);
  });
});

describe('the artifact an Artifacts tool shows, into a tab of its own', () => {
  const open = (id: string): boolean => {
    let result = false;
    act(() => void (result = openRecordInTab(id)));
    return result;
  };

  it('in the main area, at the end, in front; the tool back on its list; the editor’s state travels and nothing is asked', async () => {
    const t1 = artifactTab('t-1');
    show([sessionTab(A), t1]);
    act(() => layout().activateTab(CHAT));
    const src = addArtifacts(A, DOC);
    const held = mounted(panelScope(src));
    const asked = guard(panelScope(src), () => false);
    expect(open(src)).toBe(true);
    expect([paneIds(), front()]).toEqual([[[CHAT, t1.id, DOC_TAB.id]], DOC_TAB.id]);
    expect(recordOf(src)).toEqual({ kind: 'list' });
    expect(heldArtifactEditorState(mainScope())).toBe(held);
    await swept();
    expect(editor.dispose).not.toHaveBeenCalled();
    expect(editor.createState).toHaveBeenCalledTimes(1);
    expect(asked).not.toHaveBeenCalled();
  });

  it.each(['main', 'side'] as const)('T8: a tab of it already in the space (%s) comes forward where it is; the tool keeps its own view, and neither editor is asked', async (place) => {
    show([sessionTab(A), DOC_TAB, artifactTab('t-1')]);
    const src = addArtifacts(A, DOC);
    if (place === 'side') move(DOC_TAB.id, { place: 'side' });
    act(() => layout().activateTab(CHAT));
    const own = mounted(mainScope());
    const tools = mounted(panelScope(src));
    const asked = [guard(mainScope(), () => false), guard(panelScope(src), () => false)];
    const before = paneIds();
    expect(open(src)).toBe(true);
    expect(paneIds()).toEqual(before);
    expect(place === 'main' ? front() : sideFront()).toBe(DOC_TAB.id);
    expect(recordOf(src)).toEqual(record());
    expect([heldArtifactEditorState(mainScope()), heldArtifactEditorState(panelScope(src))]).toEqual([own, tools]);
    await swept();
    expect(editor.dispose).not.toHaveBeenCalled();
    expect(asked.flatMap((fn) => fn.mock.calls)).toEqual([]);
  });

  // P5 O6 M4: an artifact id names no machine, so another machine's artifact of the same id is another tab.
  it('another machine’s artifact of the same id is not that tab: the record gets one of its own', () => {
    const theirs: TabRef = { id: tabId({ kind: 'artifact', artifactId: DOC, machine: OTHER_MACHINE }), kind: 'artifact', artifactId: DOC, machine: OTHER_MACHINE, pinned: false };
    show([sessionTab(A), theirs]);
    const src = addArtifacts(A, DOC);
    expect(open(src)).toBe(true);
    expect(paneIds()).toEqual([[CHAT, theirs.id, DOC_TAB.id]]);
    expect(recordOf(src)).toEqual({ kind: 'list' });
  });

  it('a tab of it in another session’s space is that session’s: this space gets its own', () => {
    show([sessionTab(A)]);
    act(() => layout().openTab({ kind: 'artifact', artifactId: DOC, machine: TEST_MACHINE }, { space: B, activate: false }));
    const src = addArtifacts(A, DOC);
    expect(open(src)).toBe(true);
    expect([layout().shown, paneIds()]).toEqual([A, [[CHAT, DOC_TAB.id]]]);
  });

  it.each([false, true])('brings the main area back when the sidebar stands in it (the tab there already: %s)', (existing) => {
    show(existing ? [DOC_TAB, sessionTab(A)] : [sessionTab(A)]);
    act(() => layout().setPanel({ maximized: true }));
    const src = addArtifacts(A, DOC);
    expect(open(src)).toBe(true);
    expect([layout().regions.panel.maximized, front()]).toEqual([false, DOC_TAB.id]);
  });

  it('T12 and T13: a tool showing no record (the list, another tool) has none to open', () => {
    show([sessionTab(A)]);
    const [list, other] = [addArtifacts(A), addTerminal()];
    const before = places();
    expect([open(list), open(other)]).toEqual([false, false]);
    expect(places()).toEqual(before);
  });

  it('a tool that is closing refuses, its record kept', () => {
    show([sessionTab(A)]);
    const src = addArtifacts(A, DOC);
    act(() => usePanelHost.setState({ closing: new Set([src]) }));
    expect(open(src)).toBe(false);
    expect([recordOf(src), notices(), paneIds()]).toEqual([record(), [SPACE_COPY.closing], [[CHAT]]]);
  });

  // P4-B4 (the B3 merge's review): a link's open of a main tab left before its editor took it is stale for the main
  // viewer the record lands in, on both paths (the carried state adopted by a new tab, a tab there already activated)
  it.each([false, true])('withdraws an open left for that artifact’s own tab before its editor took it (the tab there already: %s)', (existing) => {
    show(existing ? [DOC_TAB, sessionTab(A)] : [sessionTab(A)]);
    const src = addArtifacts(A, DOC);
    mounted(panelScope(src));
    requestArtifactOpen(DOC, TEST_MACHINE, 'latest', mainScope(), { version: 2 });
    const asked = renderHook(() => useOpenRequest(DOC, TEST_MACHINE, mainScope()));
    expect(asked.result.current).not.toBeNull();
    expect(open(src)).toBe(true);
    expect(asked.result.current).toBeNull();
    asked.unmount();
  });

  it('an ordinary open in the tool still asks for its version', () => {
    const id = addArtifacts(A);
    const asked = renderHook(() => useOpenRequest(DOC, TEST_MACHINE, panelScope(id)));
    act(() => void handleOf(id)!.open({ target: DOC, at: { version: 1 } }));
    expect(asked.result.current?.at).toEqual({ version: 1 });
    asked.unmount();
  });
});

describe('what a target takes of the drag under way', () => {
  const tab = (source: 'main' | 'side', id: string): Dragging => ({ source, tabId: id });
  const session = (appSessionId: AppSessionId): Dragging => ({ source: 'session', appSessionId });

  it('nothing without a drag; a tab goes to either place', () => {
    show([sessionTab(A), DOC_TAB]);
    const id = addTerminal();
    expect((['main', 'side', 'split'] as const).map((where) => dragAccepted(where, null))).toEqual([false, false, false]);
    expect(dragAccepted('side', tab('main', DOC_TAB.id))).toBe(true);
    expect(dragAccepted('main', tab('side', id))).toBe(true);
    expect(dragAccepted('main', session(B))).toBe(true);
    expect(dragAccepted('side', session(B))).toBe(true);
  });

  it('the chat alone stays in the main area: the sidebar refuses it, its own row and the own session’s row too', () => {
    show([sessionTab(A)]);
    expect((['main', 'side', 'split'] as const).map((where) => dragAccepted(where, tab('main', CHAT)))).toEqual([true, false, false]);
    expect(dragAccepted('side', session(A))).toBe(false);
  });

  it('a second pane is offered only while something stays beside it', () => {
    show([sessionTab(A)]);
    const id = addTerminal();
    expect(dragAccepted('split', tab('side', id)), 'the chat stays').toBe(true);
    show([sessionTab(A), DOC_TAB]);
    expect(dragAccepted('split', tab('main', DOC_TAB.id))).toBe(true);
    useLayout.setState({ ...showing(LAYOUT_DEFAULTS.main) });
    expect(dragAccepted('split', session(B)), 'an empty main area: no split to promise').toBe(false);
    expect(dragAccepted('main', session(B)), 'its body still takes it').toBe(true);
  });

  it('a tab that is closing is taken nowhere', () => {
    show([sessionTab(A)]);
    const id = addTerminal();
    act(() => usePanelHost.setState({ closing: new Set([id]) }));
    expect((['main', 'side', 'split'] as const).map((where) => dragAccepted(where, tab('side', id)))).toEqual([false, false, false]);
  });

  it('an area’s cover: none for a tab of its own or no drag, accepted for one that may come, refused for one that may not', () => {
    show([sessionTab(A)]);
    const id = addTerminal();
    expect([coverState('main', null), coverState('side', tab('side', id)), coverState('main', tab('main', CHAT))]).toEqual([null, null, null]);
    expect([coverState('main', tab('side', id)), coverState('side', tab('main', CHAT))]).toEqual(['accepted', 'accepted']);
    act(() => layout().removeTools(new Set([id])));
    expect(coverState('side', tab('main', CHAT))).toBe('refused');
  });

  it('the sidebar’s other group takes a side tab across, never one of its own or a main tab', () => {
    show([sessionTab(A), DOC_TAB]);
    const [one, two] = [addTerminal(), addTerminal()];
    act(() => layout().moveTo(two, { place: 'side', group: 'lower' }));
    act(() => layout().setDragging({ source: 'side', tabId: two }));
    expect([draggedAcross(A, 'upper'), draggedAcross(A, 'lower')]).toEqual([two, null]);
    act(() => layout().setDragging({ source: 'side', tabId: one }));
    expect([draggedAcross(A, 'upper'), draggedAcross(A, 'lower')]).toEqual([null, one]);
    act(() => layout().setDragging({ source: 'main', tabId: DOC_TAB.id }));
    expect([draggedAcross(A, 'upper'), draggedAcross(A, 'lower')]).toEqual([null, null]);
    act(() => layout().setDragging(null));
  });
});

describe('a drop puts what it carries where the line stood', () => {
  const drop = (type: string, payload: string, to: RowPlace) =>
    act(() => dropOn({ dataTransfer: { getData: (asked: string) => (asked === type ? payload : '') } } as unknown as Parameters<typeof dropOn>[0], to));

  it('the index counts the row as drawn, the dragged tab in it when it is one of the row’s', () => {
    const [t1, t2] = [artifactTab('t-1'), artifactTab('t-2')];
    show([DOC_TAB, t1, t2, sessionTab(A)]);
    drop(TAB_DRAG_TYPE, DOC_TAB.id, { place: 'main', pane: 0, index: 2 }); // between t-1 and t-2
    expect(paneIds()).toEqual([[t1.id, DOC_TAB.id, t2.id, CHAT]]);
    drop(TAB_DRAG_TYPE, t2.id, { place: 'main', pane: 0, index: 0 });
    expect(paneIds()).toEqual([[t2.id, t1.id, DOC_TAB.id, CHAT]]);
  });

  it('between tabs of the other place, and along the sidebar’s own row', () => {
    show([sessionTab(A), DOC_TAB]);
    const [one, two] = [addTerminal(), addTerminal()];
    drop(TAB_DRAG_TYPE, DOC_TAB.id, { place: 'side', index: 1 });
    expect(sideIds()).toEqual([one, DOC_TAB.id, two]);
    drop(TAB_DRAG_TYPE, one, { place: 'side', index: 3 });
    expect(sideIds()).toEqual([DOC_TAB.id, two, one]);
  });

  it('a session’s row opens its conversation there, the space shown staying the same one', () => {
    show([sessionTab(A), DOC_TAB]);
    drop(SESSION_DRAG_TYPE, B, { place: 'main', pane: 0, index: 1 });
    expect([layout().shown, paneIds()]).toEqual([A, [[CHAT, chatId(B), DOC_TAB.id]]]);
    drop(SESSION_DRAG_TYPE, A, { place: 'side' });
    expect([paneIds(), sideIds()], 'the shown session’s own row carries its chat').toEqual([[[chatId(B), DOC_TAB.id]], [CHAT]]);
  });

  it('ends the drag, whatever it carried', () => {
    act(() => layout().setDragging({ source: 'main', tabId: DOC_TAB.id }));
    drop('text/plain', 'nothing of ours', { place: 'main', pane: 0 });
    expect(layout().dragging).toBeNull();
  });
});

// P4-B3 M5 (S6), as Binding 1 makes it: within its space a conversation is moved with its body, so nothing is handed to a
// later mount (the scroll itself: `tab-bodies.test.tsx`); leaving the space takes the body down, and its place is carried.
describe('a conversation’s place in its transcript', () => {
  const place = { following: false, offset: 410, signature: '3:m2', anchor: 'm1' };
  const other = artifactTab(OTHER);
  beforeEach(() => {
    takeTranscriptCarry(A);
    takeTranscriptCarry(B);
  });

  it('a tab switch, a reorder and a move within the space leave nothing waiting for a later mount', () => {
    show([other, sessionTab(A)], [DOC_TAB]);
    recordTranscriptScroll(A, place);
    act(() => layout().activateTab(other.id));
    act(() => layout().activateTab(CHAT));
    move(CHAT, { place: 'main', pane: 0, index: 0 });
    move(CHAT, { place: 'main', pane: 1, index: 0 });
    move(CHAT, { place: 'side' });
    expect(takeTranscriptCarry(A)).toBeNull();
  });

  it('going to another session carries the place of each conversation that was in view, in either place', () => {
    show([sessionTab(A)], [DOC_TAB]);
    act(() => openHere(B, { place: 'side' }));
    recordTranscriptScroll(A, place);
    recordTranscriptScroll(B, { ...place, offset: 20 });
    act(() => layout().goTo(null));
    expect([takeTranscriptCarry(A), takeTranscriptCarry(B)]).toEqual([place, { ...place, offset: 20 }]);
  });

  it('one behind another tab was not on screen: nothing is carried', () => {
    show([sessionTab(A), DOC_TAB]);
    recordTranscriptScroll(A, place);
    act(() => layout().goTo(null));
    expect(takeTranscriptCarry(A)).toBeNull();
  });
});
