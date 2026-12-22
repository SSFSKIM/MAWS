// Moving a tab by its drag, through the handlers (docs/doperpowers/specs/2026-12-22-session-tabs-design.md, Binding 1; P4-B3
// M4, X38; the prior art's Z1 to Z7, C1 to C3, INV-5 and M1 to M5): the main area and the right sidebar rendered as the
// shell places them, the drags driven event by event, since Playwright's Electron drag cannot press Escape mid-drag (the
// prior art's live check 5). Each target accepts exactly the drags the shared refusal allows (an accepting `dragover` is
// prevented with `dropEffect = 'move'`; a refusing target never prevents it, so the cursor says no-drop), highlights the
// place the tab will take with its name, and moves it on drop; Escape, a release elsewhere or a source unmounting clears
// every drag state. Every drag holds the browser cover while it is on (P4-B3 Decision Log 39), so no page's native view
// lies over a target.
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LAYOUT_DEFAULTS, tabId, type Strip, type TabRef, type TabSet } from '@shared/ipc/schema/layout';
import type { LibraryRow } from '@shared/ipc/schema/library';
import { registerShellActions } from '../app/shell-actions';
import { registerSlot, resetSlots } from '../app/slots';
import { registerArtifactEditor, resetArtifactEditors } from '../artifacts/registry';
import { queryClient } from '../ipc/query';
import { runAction } from '../keymap/actions-runtime';
import { connectLibrary, resetLibrary } from '../library/store';
import { MainArea } from '../main/MainArea';
import { instanceOf, panelHost, registerPanelTool, usePanelHost } from '../panel/host';
import { PanelHost } from '../panel/PanelHost';
import { PanelRegion } from '../panel/PanelRegion';
import { useLayout } from '../stores/layout';
import { allTabs, currentSet } from '../stores/layout-model';
import { useNotices } from '../stores/notices';
import { fail, installFakeMain, ok } from '../test-support/code';
import { drag, transfer } from '../test-support/drag';
import { A, panelOf, resetPanelStores, sessionTab } from '../test-support/panel';
import { ARTIFACTS_TOOL_ID, artifactsTool, type ArtifactsHandle } from '../tools/artifacts/ArtifactsTool';
import { ARTIFACTS_TOOL_COPY } from '../tools/artifacts/copy';
import { coverPane, resetCovering } from '../tools/browser/covering';
import { SPACE_COPY } from './copy';
import { SideDropEdge } from './SideDropEdge';
import { TabBodies } from './tab-bodies';
import { TAB_DRAG_TYPE } from './transfer';
import { TEST_MACHINE } from '../../../../test/support/machine';
import { showing } from '../test-support/spaces';

vi.mock('../app/Diagnostics', () => ({ Diagnostics: () => <section aria-label="Diagnostics">diagnostics</section> }));

const DOC = '00000000-0000-4000-8000-000000000001';
const row = (id: string, title: string): LibraryRow => ({
  id, kind: 'document', title, createdBy: { kind: 'human' }, createdAt: 0, updatedAt: 0, lastViewedAt: null, pinned: false, agentEditsAsSuggestions: false,
  revision: 1, lastEditor: { kind: 'human' }, lastEditedAt: 0, sessions: [],
});
const DOC_TAB: TabRef = { id: tabId({ kind: 'artifact', artifactId: DOC, machine: TEST_MACHINE }), kind: 'artifact', artifactId: DOC, machine: TEST_MACHINE, pinned: false };
const NOTES = '00000000-0000-4000-8000-000000000002';
const NOTES_TAB: TabRef = { id: tabId({ kind: 'artifact', artifactId: NOTES, machine: TEST_MACHINE }), kind: 'artifact', artifactId: NOTES, machine: TEST_MACHINE, pinned: false };
const panes = (...pieces: TabRef[][]): Strip => ({
  ...LAYOUT_DEFAULTS.main,
  panes: pieces.map((tabs) => ({ tabs, activeTabId: tabs.at(-1)!.id })) as TabSet['panes'], focusedPane: 0,
});

// A's sidebar with these tools' tabs, the first in view (their tools unregistered: a placeholder is drawn)
const BACKGROUND = 'background:probe';
const sidebarWith = (...ids: string[]) => {
  const tabs = ids.map((id) => ({ id, toolId: id.split(':')[0], pinned: false }));
  useLayout.setState({
    panelBySession: new Map([[A, { tabs, activeTabId: ids[0] ?? null }]]),
    panelSurfaces: { version: 2, stacks: ids.length === 0 ? {} : { [A]: [ids[0]] }, pinnedTools: [], contexts: {} },
  });
};
// A's space with this main area
const show = (...pieces: TabRef[][]) => useLayout.setState({ ...showing(panes(...pieces), A) });

const offs: (() => void)[] = [];
let rows: LibraryRow[];
let fakeMain: ReturnType<typeof installFakeMain>;

beforeEach(() => {
  resetPanelStores();
  sidebarWith(BACKGROUND); // its target needs a tab in view: an empty sidebar has no column
  resetArtifactEditors();
  resetLibrary();
  resetCovering();
  useNotices.setState({ notices: [] });
  rows = [row(DOC, 'Launch notes'), row(NOTES, 'Notes')];
  fakeMain = installFakeMain((name, input) => {
    if (name === 'library.list') return ok({ rows, counts: {} });
    if (name === 'library.get') return ok({ row: rows.find((r) => r.id === input.artifactId) ?? null });
    if (name === 'artifacts.get') return ok({ artifact: null });
    if (name === 'layout.get') return ok({ value: null });
    if (name === 'layout.set' || name === 'artifacts.markViewed' || name === 'browser.view.cover') return ok();
    return fail(`not answered here: ${name}`);
  });
  offs.push(connectLibrary());
  offs.push(registerPanelTool(artifactsTool));
  // An editable document's view takes every drag it is shown (ProseMirror prevents each dragover and dragenter), so a
  // refused drag that reached it would show a drop cursor.
  const take = (event: { preventDefault(): void }) => event.preventDefault();
  offs.push(registerArtifactEditor('document', { Panel: ({ artifactId }) => <p data-editable onDragEnter={take} onDragOver={take}>editing {artifactId}</p> }));
  registerSlot('panelHost', PanelHost);
});
afterEach(() => {
  cleanup();
  resetSlots();
  offs.splice(0).forEach((off) => off());
  resetCovering();
});

function renderBoth() {
  return render(
    <QueryClientProvider client={queryClient}>
      <TabBodies>
        <div data-region="main" className="flex">
          <MainArea />
          <SideDropEdge />
        </div>
        <PanelRegion />
      </TabBodies>
    </QueryClientProvider>,
  );
}

const mainTab = (id: string) => document.querySelector<HTMLElement>(`[data-region="main"] [data-tab-id="${id}"]`)!;
const panelRegion = () => document.querySelector<HTMLElement>('[data-region="panel"]')!;
const panelTab = (id: string) => panelRegion().querySelector<HTMLElement>(`[data-tab-id="${id}"]`)!;
const sideTarget = () => document.querySelector<HTMLElement>('[data-side-drop-target="upper"]');
const paneTarget = (pane: 0 | 1) => document.querySelector<HTMLElement>(`[data-pane-drop-target="${pane}"]`);
const recordOf = (id: string) => (instanceOf(id)?.state as ArtifactsHandle | undefined)?.snapshot().view;
const mainIds = () => allTabs(useLayout.getState().main).map((t) => t.id);
const sideIds = () => panelOf(A)?.tabs.map((t) => t.id) ?? [];
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));
// What a pointer over `region`'s editable content hits: a drop layer covering the content when one is mounted, else the
// content itself (happy-dom does no hit-testing).
const hitIn = (region: Element) => region.querySelector('[data-drop-overlay]') ?? region.querySelector('[data-editable]')!;

function addArtifacts(target?: string, select = true): string {
  let id = '';
  act(() => void (id = panelHost.addTool(ARTIFACTS_TOOL_ID, { appSessionId: A, params: target ? { target } : undefined, activate: select })));
  return id;
}

const CHAT = sessionTab(A).id;
const closing = (id: string) => act(() => usePanelHost.setState({ closing: new Set([id]) }));

describe('a main tab dragged onto the right sidebar', () => {
  it('Z1, Z3, Z7: the drag moves only; the sidebar is one target with one highlight naming it; the drop moves the tab (T1)', async () => {
    show([sessionTab(A), DOC_TAB]);
    renderBoth();
    await settle();
    expect(sideTarget(), 'no target before a drag').toBeNull();
    const dt = transfer();
    drag('dragStart', mainTab(DOC_TAB.id), dt);
    expect(dt.getData(TAB_DRAG_TYPE)).toBe(DOC_TAB.id);
    expect(dt.effectAllowed).toBe('move');
    expect(useLayout.getState().dragging).toEqual({ source: 'main', tabId: DOC_TAB.id });
    const target = sideTarget()!;
    expect(target).toBeTruthy();
    expect(within(target).queryByText(SPACE_COPY.rightSidebar), 'labelled only while hovered').toBeNull();
    expect(drag('dragEnter', target, dt)).toBe(true);
    expect(drag('dragOver', target, dt)).toBe(true);
    expect(dt.dropEffect).toBe('move');
    expect(within(target).getByText(SPACE_COPY.rightSidebar)).toBeTruthy();
    drag('drop', target, dt);
    await settle();
    expect(mainIds()).toEqual([CHAT]);
    expect(sideIds()).toEqual([BACKGROUND, DOC_TAB.id]);
    expect(panelRegion().querySelector('[data-editable]'), 'the artifact is in view there').not.toBeNull();
    expect(useLayout.getState().dragging, 'INV-5').toBeNull();
    expect(sideTarget()).toBeNull();
  });

  it('a session’s chat goes the same way while something stays', async () => {
    show([sessionTab(A), DOC_TAB]);
    renderBoth();
    await settle();
    const dt = transfer();
    drag('dragStart', mainTab(CHAT), dt);
    expect(drag('dragOver', sideTarget()!, dt)).toBe(true);
    drag('drop', sideTarget()!, dt);
    await settle();
    expect([mainIds(), sideIds()]).toEqual([[DOC_TAB.id], [BACKGROUND, CHAT]]);
  });

  // Z2 and M5 (the M4 review's P3): a refused drag over the sidebar never shows a drop cursor, even where it shows
  // content that takes every drag (an editable document): the layer covers it for every main tab's drag and accepts only
  // what may go there.
  it('a tab that may not go there now is refused over the sidebar, editable content included', async () => {
    show([sessionTab(A), { id: 'terminal:x', kind: 'tool', toolId: 'terminal', pinned: false }]);
    addArtifacts(DOC);
    renderBoth();
    await settle();
    expect(panelRegion().querySelector('[data-editable]'), 'the sidebar shows an editable record').not.toBeNull();
    closing('terminal:x');
    const dt = transfer();
    drag('dragStart', mainTab('terminal:x'), dt);
    expect(drag('dragEnter', hitIn(panelRegion()), dt)).toBe(false);
    expect(drag('dragOver', hitIn(panelRegion()), dt), 'never prevented: the no-drop cursor').toBe(false);
    expect(dt.dropEffect).toBe('none');
    expect(within(panelRegion()).queryByText(SPACE_COPY.rightSidebar), 'no highlight').toBeNull();
    drag('drop', hitIn(panelRegion()), dt);
    await settle();
    expect(mainIds()).toEqual([CHAT, 'terminal:x']);
    drag('dragEnd', mainTab('terminal:x'), dt);
    expect(sideTarget(), 'gone with the drag').toBeNull();
  });

  it('with the sidebar closed a target stands at the right edge for the drag, and a drop there opens it with the tab', async () => {
    show([sessionTab(A), DOC_TAB]);
    act(() => useLayout.getState().setPanel({ collapsed: true }));
    renderBoth();
    await settle();
    expect(screen.queryByTestId('side-drop-edge')).toBeNull();
    const dt = transfer();
    drag('dragStart', mainTab(DOC_TAB.id), dt);
    const edge = screen.getByTestId('side-drop-edge');
    expect(within(edge).getByText(SPACE_COPY.rightSidebar)).toBeTruthy();
    expect(drag('dragOver', edge, dt)).toBe(true);
    drag('drop', edge, dt);
    await settle();
    expect(useLayout.getState().regions.panel.collapsed).toBe(false);
    expect(sideIds()).toEqual([BACKGROUND, DOC_TAB.id]);
    expect(screen.queryByTestId('side-drop-edge')).toBeNull();
  });

  it('the chat alone in its space finds no target: the closed sidebar’s edge and the split’s stay away', () => {
    sidebarWith();
    show([sessionTab(A)]);
    renderBoth();
    drag('dragStart', mainTab(CHAT), transfer());
    expect([screen.queryByTestId('side-drop-edge'), screen.queryByTestId('drop-edge')]).toEqual([null, null]);
  });

  it('C1: Escape (the drag ends with no drop) changes nothing and clears every drag state', async () => {
    show([sessionTab(A), DOC_TAB]);
    renderBoth();
    await settle();
    const before = useLayout.getState().main;
    const dt = transfer();
    drag('dragStart', mainTab(DOC_TAB.id), dt);
    drag('dragEnter', sideTarget()!, dt);
    drag('dragEnd', mainTab(DOC_TAB.id), dt);
    await settle();
    expect(useLayout.getState().main).toBe(before);
    expect(useLayout.getState().dragging).toBeNull();
    expect(sideTarget()).toBeNull();
    expect(sideIds()).toEqual([BACKGROUND]);
  });

  it('C2 and C3: leaving the window keeps the drag; a release elsewhere ends it, changing nothing', () => {
    show([sessionTab(A), DOC_TAB]);
    renderBoth();
    const before = useLayout.getState().main;
    const dt = transfer();
    drag('dragStart', mainTab(DOC_TAB.id), dt);
    drag('dragLeave', document.body, dt);
    expect(useLayout.getState().dragging).not.toBeNull();
    drag('drop', document.body, dt); // not a target: heard on the window
    expect(useLayout.getState().dragging).toBeNull();
    expect(useLayout.getState().main).toBe(before);
  });

  it('INV-5: the source unmounting mid-drag ends the drag', () => {
    show([sessionTab(A), DOC_TAB]);
    renderBoth();
    drag('dragStart', mainTab(DOC_TAB.id), transfer());
    act(() => useLayout.getState().closeTab(DOC_TAB.id));
    expect(useLayout.getState().dragging).toBeNull();
  });
});

// P4-B3 Decision Log 39: a Browser page is a native view above the renderer, so a target over a pane or the sidebar
// showing one would be out of reach under it. A placed page stands in for the Browser pane here (`coverPane`); the
// window's cover is asked as a drag starts and lifted however it ends.
describe('the browser cover while a drag is on', () => {
  const covers = () => fakeMain.callsOf('browser.view.cover').map((input) => input.covered);
  const PAGE = { x: 0, y: 0, width: 400, height: 300 };

  it('asked at a main tab’s dragstart, lifted by its drop on a target (the move made)', async () => {
    show([sessionTab(A), DOC_TAB]);
    const page = coverPane(() => PAGE);
    renderBoth();
    await settle();
    expect(covers()).toEqual([]);
    const dt = transfer();
    drag('dragStart', mainTab(DOC_TAB.id), dt);
    expect(covers(), 'the pages show their pictures for the drag').toEqual([true]);
    drag('dragOver', sideTarget()!, dt);
    drag('drop', sideTarget()!, dt);
    await settle();
    expect(sideIds()).toContain(DOC_TAB.id);
    expect(covers()).toEqual([true, false]);
    page.release();
  });

  it('lifted by Escape (the drag ends with no drop), a release elsewhere and the source unmounting, for either place’s drag', async () => {
    show([sessionTab(A), DOC_TAB, NOTES_TAB]);
    const page = coverPane(() => PAGE);
    const id = addArtifacts(DOC);
    renderBoth();
    await settle();
    drag('dragStart', mainTab(NOTES_TAB.id), transfer());
    drag('dragEnd', mainTab(NOTES_TAB.id));
    expect(covers(), 'Escape').toEqual([true, false]);
    drag('dragStart', panelTab(id), transfer());
    drag('drop', document.body); // not a target: heard on the window
    expect(covers(), 'a release elsewhere').toEqual([true, false, true, false]);
    drag('dragStart', mainTab(NOTES_TAB.id), transfer());
    act(() => useLayout.getState().closeTab(NOTES_TAB.id));
    expect(covers(), 'the source unmounting').toEqual([true, false, true, false, true, false]);
    expect(useLayout.getState().dragging).toBeNull();
    page.release();
  });
});

describe('a side tab dragged into the main area', () => {
  // the strip's tabs laid out 100 px each (happy-dom has no layout)
  function laidOut(strip: HTMLElement): HTMLElement {
    within(strip).getAllByRole('tab').forEach((t, i) => {
      t.getBoundingClientRect = () => ({ left: i * 100, right: i * 100 + 100, width: 100, top: 0, bottom: 30, height: 30, x: i * 100, y: 0, toJSON: () => ({}) });
    });
    return strip;
  }
  const mainStrip = () => within(document.querySelector<HTMLElement>('[data-region="main"]')!).getByRole('tablist');

  it('Z1: every tab of the sidebar drags, whatever its tool shows, its id the payload', async () => {
    show([sessionTab(A)]);
    const id = addArtifacts(); // its list: no artifact in view
    renderBoth();
    await settle();
    expect(panelTab(id).getAttribute('draggable')).toBe('true');
    const dt = transfer();
    drag('dragStart', panelTab(id), dt);
    expect(dt.getData(TAB_DRAG_TYPE)).toBe(id);
    expect(dt.effectAllowed).toBe('move');
    expect(useLayout.getState().dragging).toEqual({ source: 'side', tabId: id });
    expect(paneTarget(0)?.dataset.dropOverlay).toBe('accepted');
  });

  it('Z4: a main strip shows the insertion line with the place’s name, and the drop inserts the tab there (T7), what it shows with it', async () => {
    show([sessionTab(A), NOTES_TAB]);
    const id = addArtifacts(DOC);
    renderBoth();
    await settle();
    const { state } = instanceOf(id)!;
    const strip = laidOut(mainStrip());
    const dt = transfer();
    drag('dragStart', panelTab(id), dt);
    expect(drag('dragOver', strip, dt, 120)).toBe(true);
    expect(dt.dropEffect).toBe('move');
    expect(within(strip.parentElement!).getByText(SPACE_COPY.mainSpace)).toBeTruthy();
    drag('drop', strip, dt, 120);
    await settle();
    expect(mainIds()).toEqual([CHAT, id, NOTES_TAB.id]);
    expect(instanceOf(id)!.state).toBe(state);
    expect(recordOf(id)).toEqual({ kind: 'record', artifactId: DOC, machine: TEST_MACHINE });
    expect(useLayout.getState().dragging).toBeNull();
  });

  it('Z5: a pane’s body highlights the whole pane, labelled, and the drop appends the tab there (T10)', async () => {
    show([sessionTab(A), NOTES_TAB]);
    act(() => useLayout.getState().activateTab(CHAT));
    const id = addArtifacts(DOC);
    renderBoth();
    await settle();
    expect(paneTarget(0)).toBeNull();
    const dt = transfer();
    drag('dragStart', panelTab(id), dt);
    const target = paneTarget(0)!;
    expect(drag('dragEnter', target, dt)).toBe(true);
    expect(drag('dragOver', target, dt)).toBe(true);
    expect(within(target).getByText(SPACE_COPY.mainSpace)).toBeTruthy();
    drag('drop', target, dt);
    await settle();
    expect(mainIds()).toEqual([CHAT, NOTES_TAB.id, id]);
    expect(currentSet(useLayout.getState().main).panes[0].activeTabId).toBe(id);
  });

  it('Z6: the right edge, with no split, highlights the right half and makes pane 1 with the tab (T9)', async () => {
    show([sessionTab(A)]);
    const id = addArtifacts(DOC);
    renderBoth();
    await settle();
    const dt = transfer();
    drag('dragStart', panelTab(id), dt);
    const edge = screen.getByTestId('drop-edge');
    expect(drag('dragEnter', edge, dt)).toBe(true);
    expect(drag('dragOver', edge, dt)).toBe(true);
    expect(within(screen.getByTestId('drop-edge-highlight')).getByText(SPACE_COPY.split)).toBeTruthy();
    drag('drop', edge, dt);
    await settle();
    expect(currentSet(useLayout.getState().main).panes.map((p) => p.tabs.map((t) => t.id))).toEqual([[CHAT], [id]]);
  });

  it('a tab refused mid-drag finds no target over a pane’s editable body', async () => {
    show([sessionTab(A), NOTES_TAB]); // an editable document in front in main
    const id = addArtifacts(DOC);
    renderBoth();
    await settle();
    const body = document.querySelector<HTMLElement>('[data-region="main"] [role="tabpanel"]')!;
    await waitFor(() => expect(body.querySelector('[data-editable]')).not.toBeNull());
    const dt = transfer();
    drag('dragStart', panelTab(id), dt);
    expect(drag('dragOver', hitIn(body), dt), 'accepted while the move is allowed').toBe(true);
    closing(id); // the tab starts closing
    const refused = transfer();
    expect(drag('dragEnter', hitIn(body), refused)).toBe(false);
    expect(drag('dragOver', hitIn(body), refused)).toBe(false);
    expect(refused.dropEffect).toBe('none');
    expect(within(body).queryByText(SPACE_COPY.mainSpace)).toBeNull();
  });

  it('a main tab finds no pane-body target: along its own area the rows take it', async () => {
    show([sessionTab(A), NOTES_TAB]);
    renderBoth();
    await settle();
    drag('dragStart', mainTab(NOTES_TAB.id), transfer());
    expect(paneTarget(0)).toBeNull();
  });
});

describe('the right edge (Z6)', () => {
  it('T16: never offered for the only tab of the only pane; offered for a tab whose pane keeps another', () => {
    show([DOC_TAB]);
    renderBoth();
    drag('dragStart', mainTab(DOC_TAB.id), transfer());
    expect(screen.queryByTestId('drop-edge')).toBeNull();
    drag('dragEnd', mainTab(DOC_TAB.id), transfer());

    cleanup();
    show([NOTES_TAB, DOC_TAB]);
    renderBoth();
    drag('dragStart', mainTab(DOC_TAB.id), transfer());
    expect(screen.getByTestId('drop-edge')).toBeTruthy();
  });

  it('promises no split over an empty main area: a tab dropped there fills its one pane', async () => {
    const pin = { id: 'background:pin', toolId: 'background', pinned: true };
    sidebarWith();
    useLayout.setState({ ...showing(LAYOUT_DEFAULTS.main), panelPinned: [pin], panelActiveNoSession: pin.id, panelSurfaces: { version: 2, stacks: { '@none': [pin.id] }, pinnedTools: [], contexts: {} } });
    renderBoth();
    await settle();
    const dt = transfer();
    drag('dragStart', panelTab(pin.id), dt);
    expect(screen.queryByTestId('drop-edge')).toBeNull();
    const body = document.querySelector<HTMLElement>('[data-region="main"] [role="tabpanel"]')!;
    expect(drag('dragOver', hitIn(body), dt)).toBe(true);
    drag('drop', hitIn(body), dt);
    await settle();
    expect(currentSet(useLayout.getState().main).panes.map((p) => p.tabs.map((t) => t.id))).toEqual([[pin.id]]);
  });
});

describe('the menus and actions share the drop’s refusal (M1 to M5)', () => {
  const menuItem = async (at: HTMLElement, name: string) => {
    fireEvent.contextMenu(at);
    return within(await screen.findByRole('menu')).getByRole('menuitem', { name });
  };

  it('M3: a side tab’s menu offers “Move to main space” whatever its tool shows, greyed with the reason while the tab closes', async () => {
    show([sessionTab(A)]);
    const id = addArtifacts();
    renderBoth();
    await settle();
    closing(id);
    let item = await menuItem(panelTab(id), SPACE_COPY.toMain);
    expect(item.getAttribute('aria-disabled')).toBe('true');
    // the word cut (N94's pattern): the reason is the item's description and note, not a system tooltip
    expect(item.getAttribute('title')).toBeNull();
    expect(within(screen.getByRole('menu')).getByRole('menuitem', { name: SPACE_COPY.toMain, description: SPACE_COPY.closing })).toBe(item);
    fireEvent.keyDown(item, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

    act(() => usePanelHost.setState({ closing: new Set() }));
    item = await menuItem(panelTab(id), SPACE_COPY.toMain);
    expect(item.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(item);
    await settle();
    expect(mainIds()).toEqual([CHAT, id]);
  });

  it('M2: the record bar’s “Open in its own tab” appends the artifact to the focused pane (INV-6)', async () => {
    show([NOTES_TAB, sessionTab(A)]);
    act(() => useLayout.getState().activateTab(NOTES_TAB.id));
    const id = addArtifacts(DOC);
    renderBoth();
    await settle();
    fireEvent.click(within(panelRegion()).getByRole('button', { name: ARTIFACTS_TOOL_COPY.ownTab }));
    await settle();
    expect(mainIds()).toEqual([NOTES_TAB.id, CHAT, DOC_TAB.id]);
    expect(recordOf(id)).toEqual({ kind: 'list' });
  });

  it('M5: the chat alone has “Move to right sidebar” greyed with the drag’s refusal', async () => {
    sidebarWith();
    show([sessionTab(A)]);
    renderBoth();
    const item = await menuItem(mainTab(CHAT), SPACE_COPY.toSide);
    expect(item.getAttribute('aria-disabled')).toBe('true');
    expect(item.getAttribute('title')).toBeNull(); // the word cut (N94): the reason is the item's description and note
    expect(document.getElementById(item.getAttribute('aria-describedby')!)?.textContent).toBe(SPACE_COPY.alone);
    // the word cut (N94, N90's pattern): it stays in the keyboard's reach, its reason its row note on focus; selecting it
    // does nothing and keeps the menu open
    expect(item.hasAttribute('data-disabled')).toBe(false);
    act(() => within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Move to other pane' }).focus());
    await userEvent.setup().keyboard('{ArrowUp}');
    expect(document.activeElement).toBe(item);
    expect(item.querySelector('[data-row-note]')?.hasAttribute('data-open')).toBe(true);
    fireEvent.click(item);
    expect(screen.getByRole('menu')).toBeTruthy();
    expect(mainIds()).toEqual([CHAT]);
  });

  it('an artifact’s tab moves from its menu with no session shown, and nothing of the library is waited for', async () => {
    sidebarWith();
    rows = [];
    useLayout.setState({ ...showing(panes([NOTES_TAB, DOC_TAB])) });
    renderBoth();
    fireEvent.click(await menuItem(mainTab(DOC_TAB.id), SPACE_COPY.toSide));
    await settle();
    expect([mainIds(), useLayout.getState().panelHome.map((ref) => ref.id)]).toEqual([[NOTES_TAB.id], [DOC_TAB.id]]);
  });

  it('M4: the two moves are keymap actions with no chord, on the tab in front; a refusal says why', async () => {
    offs.push(registerShellActions());
    sidebarWith();
    show([sessionTab(A), DOC_TAB]);
    renderBoth();
    await settle();
    await act(async () => runAction('artifact.moveToPanel'));
    await settle();
    expect([mainIds(), sideIds()]).toEqual([[CHAT], [DOC_TAB.id]]);

    await act(async () => runAction('artifact.moveToTab'));
    await settle();
    expect([mainIds(), sideIds()]).toEqual([[CHAT, DOC_TAB.id], []]);
    await act(async () => runAction('artifact.moveToTab'));
    expect(useNotices.getState().notices.map((n) => n.text), 'nothing in front on the right').toEqual([SPACE_COPY.gone]);

    act(() => useLayout.getState().closeTab(DOC_TAB.id));
    await act(async () => runAction('artifact.moveToPanel'));
    expect(useNotices.getState().notices.map((n) => n.text)).toEqual([SPACE_COPY.alone]);
  });
});
