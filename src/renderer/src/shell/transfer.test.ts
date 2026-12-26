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
import { activeTab } from '../stores/layout-model';
import { useNotices } from '../stores/notices';
import { chatId } from '../stores/spaces';
import { fail, installFakeMain, ok } from '../test-support/code';
import { A, B, panelOf, probeTool, resetPanelStores, sessionTab } from '../test-support/panel';
import { showing } from '../test-support/spaces';
import { ARTIFACTS_TOOL_ID, artifactsTool, type ArtifactsHandle } from '../tools/artifacts/ArtifactsTool';
import { requestArtifactOpen, resetOpenRequests, useOpenRequest } from '../tools/artifacts/viewers/requests'; // P4-B4 renamed the version request the open request
import { recordTranscriptScroll, takeTranscriptCarry } from '../transcript/view/scroll-carry'; // P4-B3 M5
import { TEST_MACHINE } from '../../../../test/support/machine';
import { SPACE_COPY } from './copy';
import { SESSION_DRAG_TYPE } from '../sidebar/drop';
import { coverState, dragAccepted, dropOn, moveFrontTab, moveTab, openHere, openRecordInTab, refusalOf, TAB_DRAG_TYPE, type Dragging, type RowPlace } from './transfer';

const DOC = 'doc-1';
const artifactTab = (artifactId: string): TabRef => ({ id: tabId({ kind: 'artifact', artifactId, machine: TEST_MACHINE }), kind: 'artifact', artifactId, machine: TEST_MACHINE, pinned: false });
const DOC_TAB = artifactTab(DOC);
const CHAT = chatId(A);
const mainScope = (): EditorHostScope => ({ surface: 'main', space: A, tabId: DOC_TAB.id });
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
const mounted = (scope: EditorHostScope): ArtifactEditorHold => holdArtifactEditorState(scope, DOC, TEST_MACHINE, 'document', artifactEditorFor('document')!);
const handleOf = (panelTabId: string) => instanceOf(panelTabId)?.state as ArtifactsHandle | undefined;
const recordOf = (panelTabId: string) => handleOf(panelTabId)?.snapshot().view;
const add = (toolId: string, params?: unknown) => {
  let id = '';
  act(() => void (id = panelHost.addTool(toolId, { appSessionId: A, params, activate: false })));
  return id;
};
const addArtifacts = (target: string) => add(ARTIFACTS_TOOL_ID, { target });
const addTerminal = () => add('terminal');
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
});

describe('where a moved tab lands', () => {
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

  // UX wave U7b (§N, the second table): behind a page there is no tab in front, so the menu's move finds none.
  it('the keyboard’s move behind a page finds no tab in front, and says so', () => {
    show([sessionTab(A), DOC_TAB]);
    act(() => layout().openDestination({ kind: 'projects' }));
    const before = places();
    act(() => moveFrontTab('side'));
    expect([places(), notices()]).toEqual([before, [SPACE_COPY.gone]]);
  });
});

describe('the artifact an Artifacts tool shows, into a tab of its own', () => {
  const open = (id: string): boolean => {
    let result = false;
    act(() => void (result = openRecordInTab(id)));
    return result;
  };

  it('T8: a tab of it already in the space comes forward where it is; the tool keeps its own view, and neither editor is asked', async () => {
    show([sessionTab(A), DOC_TAB, artifactTab('t-1')]);
    const src = addArtifacts(DOC);
    act(() => layout().activateTab(CHAT));
    const own = mounted(mainScope());
    const tools = mounted(panelScope(src));
    const asked = [guard(mainScope(), () => false), guard(panelScope(src), () => false)];
    const before = paneIds();
    expect(open(src)).toBe(true);
    expect(paneIds()).toEqual(before);
    expect(front()).toBe(DOC_TAB.id);
    expect(recordOf(src)).toEqual({ kind: 'record', artifactId: DOC, machine: TEST_MACHINE });
    expect([heldArtifactEditorState(mainScope()), heldArtifactEditorState(panelScope(src))]).toEqual([own, tools]);
    await swept();
    expect(editor.dispose).not.toHaveBeenCalled();
    expect(asked.flatMap((fn) => fn.mock.calls)).toEqual([]);
  });

  it.each([false, true])('brings the main area back when the sidebar stands in it (the tab there already: %s)', (existing) => {
    show(existing ? [DOC_TAB, sessionTab(A)] : [sessionTab(A)]);
    act(() => layout().setPanel({ maximized: true }));
    const src = addArtifacts(DOC);
    expect(open(src)).toBe(true);
    expect([layout().regions.panel.maximized, front()]).toEqual([false, DOC_TAB.id]);
  });

  // P4-B4 (the B3 merge's review): a link's open of a main tab left before its editor took it is stale for the main
  // viewer the record lands in
  it('withdraws an open left for that artifact’s own tab before its editor took it', () => {
    show([sessionTab(A)]);
    const src = addArtifacts(DOC);
    mounted(panelScope(src));
    requestArtifactOpen(DOC, TEST_MACHINE, 'latest', mainScope(), { version: 2 });
    const asked = renderHook(() => useOpenRequest(DOC, TEST_MACHINE, mainScope()));
    expect(asked.result.current).not.toBeNull();
    expect(open(src)).toBe(true);
    expect(asked.result.current).toBeNull();
    asked.unmount();
  });
});

describe('what a target takes of the drag under way', () => {
  const tab = (source: 'main' | 'side', id: string): Dragging => ({ source, tabId: id });
  const session = (appSessionId: AppSessionId): Dragging => ({ source: 'session', appSessionId });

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

  it('an area’s cover: none for a tab of its own or no drag, accepted for one that may come, refused for one that may not', () => {
    show([sessionTab(A)]);
    const id = addTerminal();
    expect([coverState('main', null), coverState('side', tab('side', id)), coverState('main', tab('main', CHAT))]).toEqual([null, null, null]);
    expect([coverState('main', tab('side', id)), coverState('side', tab('main', CHAT))]).toEqual(['accepted', 'accepted']);
    act(() => layout().removeTools(new Set([id])));
    expect(coverState('side', tab('main', CHAT))).toBe('refused');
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
});

// P4-B3 M5 (S6), as Binding 1 makes it: within its space a conversation is moved with its body, so nothing is handed to a
// later mount (the scroll itself: `tab-bodies.test.tsx`); leaving the space takes the body down, and its place is carried.
describe('a conversation’s place in its transcript', () => {
  const place = { following: false, offset: 410, signature: '3:m2', anchor: 'm1' };
  beforeEach(() => {
    takeTranscriptCarry(A);
    takeTranscriptCarry(B);
  });

  it('going to another session carries the place of each conversation that was in view, in either place', () => {
    show([sessionTab(A)], [DOC_TAB]);
    act(() => openHere(B, { place: 'side' }));
    recordTranscriptScroll(A, place);
    recordTranscriptScroll(B, { ...place, offset: 20 });
    act(() => layout().goTo(null));
    expect([takeTranscriptCarry(A), takeTranscriptCarry(B)]).toEqual([place, { ...place, offset: 20 }]);
  });
});
