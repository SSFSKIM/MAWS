// Moving a tab by its drag, through the handlers (docs/doperpowers/specs/2026-12-22-session-tabs-design.md, Binding 1; P4-B3
// M4, X38; the prior art's Z2, Z4, C1, C3 and M4): the main area and the right sidebar rendered as the shell places them, the drags driven event by event, since Playwright's Electron drag cannot press Escape mid-drag (the
// prior art's live check 5). Each target accepts exactly the drags the shared refusal allows (an accepting `dragover` is
// prevented with `dropEffect = 'move'`; a refusing target never prevents it, so the cursor says no-drop), highlights the
// place the tab will take with its name, and moves it on drop; Escape, a release elsewhere or a source unmounting clears
// every drag state. Every drag holds the browser cover while it is on (P4-B3 Decision Log 39), so no page's native view
// lies over a target.
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, within } from '@testing-library/react';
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
import { allTabs } from '../stores/layout-model';
import { useNotices } from '../stores/notices';
import { fail, installFakeMain, ok } from '../test-support/code';
import { drag, transfer } from '../test-support/drag';
import { A, panelOf, resetPanelStores, sessionTab } from '../test-support/panel';
import { ARTIFACTS_TOOL_ID, artifactsTool, type ArtifactsHandle } from '../tools/artifacts/ArtifactsTool';
import { coverPane, resetCovering } from '../tools/browser/covering';
import { SPACE_COPY } from './copy';
import { SideDropEdge } from './SideDropEdge';
import { TabBodies } from './tab-bodies';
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
const recordOf = (id: string) => (instanceOf(id)?.state as ArtifactsHandle | undefined)?.snapshot().view;
const mainIds = () => allTabs(useLayout.getState().main).map((t) => t.id);
const sideIds = () => panelOf(A)?.tabs.map((t) => t.id) ?? [];
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));
// What a pointer over `region`'s editable content hits: a drop layer covering the content when one is mounted, else the
// content itself (happy-dom does no hit-testing).
const hitIn = (region: Element) => region.querySelector('[data-drop-overlay]') ?? region.querySelector('[data-editable]')!;

function addArtifacts(target: string): string {
  let id = '';
  act(() => void (id = panelHost.addTool(ARTIFACTS_TOOL_ID, { appSessionId: A, params: { target }, activate: true })));
  return id;
}

const CHAT = sessionTab(A).id;
const closing = (id: string) => act(() => usePanelHost.setState({ closing: new Set([id]) }));

describe('a main tab dragged onto the right sidebar', () => {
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
});

describe('the move actions', () => {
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
