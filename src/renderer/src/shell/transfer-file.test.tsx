// A file's moves between the right sidebar and the main area (UX wave U6b-1, docs/doperpowers/plans/2026-11-14-ux-wave-U6b-1-
// file-beside-chat.md, M4; Decisions 12, 13 and 18; sequences 1, 7 and 9; as session tabs make them,
// docs/doperpowers/specs/2026-12-22-session-tabs-design.md, Binding 1): the tab is the same one in its new place, and so is
// its editor, the text typed immediately before the act there once and the undo history with it (Constraint 9). The main
// area and the sidebar are drawn as the shell draws them, with the real file viewer.
import { isolateHistory, undo } from '@codemirror/commands';
import { EditorView } from '@codemirror/view';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { TEST_MACHINE } from '../../../../test/support/machine';
import { registerShellActions } from '../app/shell-actions';
import { registerSlot, resetSlots } from '../app/slots';
import { queryClient } from '../ipc/query';
import { runAction } from '../keymap/actions-runtime';
import { MainArea } from '../main/MainArea';
import { panelHost, registerPanelTool } from '../panel/host';
import { PanelHost } from '../panel/PanelHost';
import { PanelRegion } from '../panel/PanelRegion';
import { groupOf, sideGroups } from '../panel/surface-model';
import { useLayout } from '../stores/layout';
import { activeTab, allTabs } from '../stores/layout-model';
import { placeOfTab } from '../stores/spaces';
import { useNotices } from '../stores/notices';
import { installDisk } from '../test-support/code-disk';
import { drag, transfer } from '../test-support/drag';
import { A, B, mainShowing, panelOf, probeTool, ref, resetPanelStores } from '../test-support/panel';
import { registerEditor, sideFilesViewer } from '../tools/code/editor/register';
import { filesTool } from '../tools/code/files/FilesTool';
import { useFiles } from '../tools/code/files/store';
import { connectSideFiles, heldFiles } from '../tools/code/files/tabs';
import { resetTreeState, useTreeState } from '../tools/code/files/tree-state';
import { openFile, resetKeptOpens } from '../tools/code/open-file';
import { FileViewer } from '../tools/code/viewer/FileViewer';
import { existingViewState, useViewer } from '../tools/code/viewer/viewer-store';
import { showing } from '../test-support/spaces';
import { TabBodies } from './tab-bodies';
import { moveTab } from './transfer';
import '../tools/code/viewer/CodeView'; // a lazy chunk: loaded with the file, which no limit times (test/support/dom-settled-setup.ts)

vi.mock('../app/Diagnostics', () => ({ Diagnostics: () => <section aria-label="Diagnostics">diagnostics</section> }));

const APP = '/r/app.ts';
const LIB = '/r/lib.ts';
const OTHER = '/r/c.ts';
const ORIGINAL = 'const a = 1;\n';
const KEY = (path: string) => `file:${TEST_MACHINE}:${path}`;

const offs: (() => void)[] = [];
let disk: ReturnType<typeof installDisk>;
beforeEach(async () => {
  resetPanelStores();
  // Review in view beside A's chat, so the column is drawn before a file is beside it.
  const review = ref('review:aaaa0001');
  useLayout.setState({
    ...showing(mainShowing(A)),
    panelBySession: new Map([[A, { tabs: [review], activeTabId: review.id }]]),
    panelSurfaces: { version: 2, stacks: { [A]: [review.id] }, pinnedTools: [], contexts: {} },
  });
  resetKeptOpens();
  resetTreeState();
  useViewer.getState().reset();
  useFiles.getState().reset();
  useNotices.setState({ notices: [] });
  disk = installDisk({ [APP]: ORIGINAL, [LIB]: 'export const b = 2;\n', [OTHER]: 'c\n' });
  offs.push(
    registerPanelTool(filesTool),
    registerPanelTool(probeTool('review', { title: 'Review', multiInstance: false }).tool),
    registerEditor(),
    connectSideFiles(sideFilesViewer),
    registerShellActions(),
  );
  registerSlot('panelHost', PanelHost);
  registerSlot('fileTab', FileViewer);
  await act(() => useTreeState.getState().load()); // Files' tree state read before any tab draws it
});
afterEach(() => {
  cleanup();
  resetSlots();
  offs.splice(0).forEach((off) => off());
  resetKeptOpens();
  useViewer.getState().reset();
});

function renderBoth() {
  return render(
    <QueryClientProvider client={queryClient}>
      <TabBodies>
        <div data-region="main" className="flex">
          <MainArea />
        </div>
        <PanelRegion />
      </TabBodies>
    </QueryClientProvider>,
  );
}

const region = (name: 'main' | 'panel') => document.querySelector<HTMLElement>(`[data-region="${name}"]`)!;
const editorIn = (name: 'main' | 'panel') => {
  const element = region(name).querySelector<HTMLElement>('.cm-editor');
  return element ? EditorView.findFromDOM(element) : null;
};
const type = (view: EditorView, text: string) => act(() => view.dispatch({ changes: { from: 0, insert: text }, userEvent: 'input.type', annotations: isolateHistory.of('full') }));
const sideTabs = (id: AppSessionId) => (panelOf(id)?.tabs ?? []).filter((tab) => tab.toolId === 'files');
const sideTabOf = (path: string, id: AppSessionId = A) => sideTabs(id).find((tab) => (useLayout.getState().panelParams[tab.id] as { file?: string } | undefined)?.file === path)?.id;
const mainTabOf = (path: string) => allTabs(useLayout.getState().main).find((tab) => tab.id === KEY(path));
const front = () => activeTab(useLayout.getState().main)?.id;
const closedIds = () => useLayout.getState().main.closedTabs.map(({ tab }) => tab.id);
// Every tab of a session's space that shows the file, with its place
const viewsOf = (path: string, id: AppSessionId = A) => {
  const state = useLayout.getState();
  return heldFiles(state).filter((held) => held.space === id && held.key === KEY(path)).map(({ tabId }) => [tabId, placeOfTab(state, id, tabId)]);
};
const toMain = (tabId: string) => moveTab(tabId, { place: 'main' });
const toSide = (tabId: string) => moveTab(tabId, { place: 'side' });
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

// The editor in `name` showing the text it is given, and editable.
async function editorShowing(name: 'main' | 'panel', text: string): Promise<EditorView> {
  await waitFor(() => {
    expect(editorIn(name)?.state.doc.toString()).toBe(text);
    expect(editorIn(name)?.state.facet(EditorView.editable)).toBe(true);
  });
  return editorIn(name)!;
}

async function openBeside(path: string, options: { keep?: boolean } = {}): Promise<EditorView> {
  act(() => void openFile(A, path, null, options));
  await waitFor(() => expect(region('panel').querySelector('[data-files-tab]')?.getAttribute('data-file')).toBe(path));
  return editorShowing('panel', disk.files[path] as string);
}

async function openInMain(path: string): Promise<EditorView> {
  act(() => void openFile(A, path, null, { main: true }));
  return editorShowing('main', disk.files[path] as string);
}

// Undoes the editor's history twice: back to the text before the first typing.
const undoTwice = (view: EditorView) => act(() => {
  undo(view);
  undo(view);
});

async function menuItem(target: HTMLElement, name: string): Promise<HTMLElement> {
  fireEvent.contextMenu(target);
  return within(await screen.findByRole('menu')).getByRole('menuitem', { name });
}

const panelTabElement = (id: string) => region('panel').querySelector<HTMLElement>(`[data-tab-id="${id}"]`)!;

// ---- a move, either way --------------------------------------------------------------------------------------------------

describe('a file moved between the right sidebar and the main area', () => {
  // Every way of moving it is one act (`moveTab`): the menus, the drags and the refusals are transfer-drag.test.tsx's
  it('to the main area by the button in its bar and back by View ▸ Move to right sidebar: the same tab and the same editor, the text typed just before each move there once, and two undos take back both typings', async () => {
    renderBoth();
    const editor = await openBeside(APP);
    const tabId = sideTabOf(APP)!;
    type(editor, '// one\n');
    fireEvent.click(region('panel').querySelector<HTMLElement>('[data-move-to-main]')!);
    expect(viewsOf(APP)).toEqual([[tabId, 'main']]);
    expect(front()).toBe(tabId);
    expect(useLayout.getState().panelParams[tabId]).toEqual({ file: APP, line: null }); // kept, not the preview
    expect(await editorShowing('main', `// one\n${ORIGINAL}`)).toBe(editor);
    expect(editorIn('panel')).toBeNull();
    type(editor, '// two\n');
    act(() => runAction('artifact.moveToPanel'));
    expect(viewsOf(APP)).toEqual([[tabId, 'side']]);
    expect(await editorShowing('panel', `// two\n// one\n${ORIGINAL}`)).toBe(editor);
    expect(editorIn('main')).toBeNull();
    undoTwice(editor);
    expect(editor.state.doc.toString()).toBe(ORIGINAL);
    expect(closedIds()).toEqual([]); // a move is not a close
  });
});

// ---- Reopen closed tab (Decision 18; sequence 9) ---------------------------------------------------------------------------

describe('Reopen closed tab on a file that is open again', () => {
  // The file's main tab, closed under A: clean, so closed at once and remembered
  async function closedUnderA() {
    renderBoth();
    await openInMain(APP);
    act(() => runAction('tab.close'));
    await waitFor(() => expect(mainTabOf(APP)).toBeUndefined());
    expect(closedIds()).toEqual([KEY(APP)]);
  }

  it('beside this session’s chat: the main tab comes back with the text typed there, one undo removing it, and leaves no second view of it and no history entry', async () => {
    await closedUnderA();
    const side = await openBeside(APP);
    type(side, '// mine\n');
    act(() => runAction('tab.reopen'));
    expect(viewsOf(APP)).toEqual([[KEY(APP), 'main']]);
    expect(mainTabOf(APP)).toMatchObject({ appSessionId: A });
    expect(closedIds()).toEqual([]);
    const main = await editorShowing('main', `// mine\n${ORIGINAL}`);
    act(() => void undo(main));
    expect(main.state.doc.toString()).toBe(ORIGINAL);
  });

  // One document per file in the window: another session's tab of it stays that session's, and shares the text
  it('open in another session’s space with unsaved edits, that tab stays there and this one shows the same document, its undo history and its scroll with it', async () => {
    await closedUnderA();
    act(() => useLayout.getState().goTo(B));
    act(() => void openFile(B, APP, null, { keep: true }));
    const side = await editorShowing('panel', ORIGINAL);
    type(side, '// mine\n');
    await waitFor(() => expect(useViewer.getState().entries.get(KEY(APP))?.dirty).toBe(true));
    side.scrollDOM.scrollTop = 120;
    const theirs = viewsOf(APP, B);
    act(() => useLayout.getState().goTo(A));
    act(() => runAction('tab.reopen'));
    expect([viewsOf(APP), viewsOf(APP, B)]).toEqual([[[KEY(APP), 'main']], theirs]);
    const main = await editorShowing('main', `// mine\n${ORIGINAL}`);
    expect(existingViewState(KEY(APP))?.codeScroll).toBe(120);
    expect(useViewer.getState().entries.get(KEY(APP))?.dirty).toBe(true);
    act(() => void undo(main));
    expect(main.state.doc.toString()).toBe(ORIGINAL);
  });
});

// ---- a second session's open of a file with unsaved edits (the branch review's fourth finding) ------------------------------

describe('a file with unsaved edits opened beside a second session’s chat', () => {
  it('is a kept tab there, not a preview, so a later open in that session does not replace it', async () => {
    renderBoth();
    const side = await openBeside(APP);
    type(side, '// mine\n');
    await waitFor(() => expect(useViewer.getState().entries.get(KEY(APP))?.dirty).toBe(true));
    act(() => void openFile(B, APP)); // an open that would give B a preview
    const tabId = sideTabOf(APP, B)!;
    expect(useLayout.getState().panelParams[tabId]).toEqual({ file: APP, line: null });
    act(() => void openFile(B, LIB));
    expect(sideTabOf(APP, B)).toBe(tabId);
  });
});

// ---- a drag whose source changes (sequence 7) ------------------------------------------------------------------------------

describe('a file tab’s drag whose source changes', () => {
  it('a preview tab given another file mid-drag ends the drag', async () => {
    renderBoth();
    await openBeside(APP);
    const tabId = sideTabOf(APP)!;
    drag('dragStart', panelTabElement(tabId), transfer());
    expect(useLayout.getState().dragging).not.toBeNull();
    act(() => void openFile(A, LIB));
    expect(sideTabOf(LIB)).toBe(tabId); // the same tab, replaced
    expect(useLayout.getState().dragging).toBeNull();
  });
});

// ---- the agent's mark across the person's moves (UX wave U6e, decision 19) ------------------------------------------------

// Decision 19: "The first open of that file by the person (a click, Open File…, a move of the tab) removes the mark and reads
// again." Every way the person moves a file's tab is that open, and is one of three acts, `moveTab`, a move to the sidebar's
// other group and Reopen closed tab: the tab's `agent` (where the tab has one) and the entry's mark both go, and the file
// is read again as the person's. The file is outside the folders and the person chose it for A: a grant, which a read with
// `agent` skips, so the agent's reads are refused and the person's admit it. Each case starts from the agent's mark on the
// tab and its entry, and the entry is kept across the act.
describe('the person’s moves of a file the agent marked (U6e)', () => {
  const OUT = '/elsewhere/notes.txt';
  const NOTES = 'notes\n';
  beforeEach(() => {
    disk = installDisk({ [APP]: ORIGINAL, [LIB]: 'export const b = 2;\n', [OTHER]: 'c\n', [OUT]: NOTES }, { outside: ['/elsewhere'] });
    disk.grant('app-a', OUT);
  });
  const entry = () => useViewer.getState().entries.get(KEY(OUT));
  const reads = () => disk.callsOf('files.read').filter((input) => input.path === OUT);
  const refusal = () => document.querySelector('[data-refusal]');
  const paramsOf = (tabId: string) => useLayout.getState().panelParams[tabId];
  const reviewTab = () => panelOf(A)!.tabs.find((tab) => tab.toolId === 'review')!.id;

  // The agent's open beside A's chat: a marked tab, read as the agent's, refused.
  async function agentMarkedBeside(): Promise<string> {
    const from = reads().length;
    act(() => void openFile(A, OUT, null, { asked: 'agent' }));
    const tabId = sideTabOf(OUT)!;
    expect(paramsOf(tabId)).toMatchObject({ agent: true });
    await waitFor(() => expect(refusal()).not.toBeNull());
    expect(reads().slice(from).every((input) => input.agent === true)).toBe(true);
    expect(entry()).toMatchObject({ status: 'error', agent: true });
    return tabId;
  }
  // The person's own kept tab whose entry the cap took, drawn again by the agent's show: no mark on the tab, the entry's
  // reads the agent's (the panel's finding 1), refused.
  async function personsTabTheAgentShowed(): Promise<string> {
    act(() => void openFile(A, OUT, null, { keep: true }));
    const tabId = sideTabOf(OUT)!;
    await waitFor(() => expect(entry()).toMatchObject({ status: 'ready', agent: false }));
    act(() => panelHost.selectTab(reviewTab()));
    await settle();
    act(() => useViewer.setState((s) => ({ entries: new Map([...s.entries].filter(([key]) => key !== KEY(OUT))) })));
    act(() => void openFile(A, OUT, null, { asked: 'agent' }));
    await waitFor(() => expect(refusal()).not.toBeNull());
    expect(paramsOf(tabId)).not.toHaveProperty('agent');
    expect(entry()).toMatchObject({ status: 'error', agent: true });
    return tabId;
  }
  // The person's act read the file again as the person's, and it is admitted.
  async function readAsPersons(before: number) {
    await waitFor(() => expect(reads().length).toBeGreaterThan(before));
    expect(reads().at(-1)).not.toHaveProperty('agent');
    await waitFor(() => expect(entry()).toMatchObject({ status: 'ready', text: NOTES, agent: false }));
    expect(refusal()).toBeNull();
  }

  it.each([
    ['the agent’s tab beside the chat', agentMarkedBeside],
    ['the person’s tab the agent’s show read', personsTabTheAgentShowed],
  ])('to the main area, %s reads as the person’s there', async (_, start) => {
    renderBoth();
    const tabId = await start();
    const before = reads().length;
    act(() => void toMain(tabId));
    expect([front(), viewsOf(OUT)]).toEqual([tabId, [[tabId, 'main']]]);
    expect(paramsOf(tabId)).toEqual({ file: OUT, line: null });
    await readAsPersons(before);
  });

  it('beside the chat, the main tab the agent’s open read reads as the person’s there', async () => {
    renderBoth();
    act(() => void openFile(A, OUT, null, { asked: 'agent', main: true })); // no entry yet: the main tab's reads are the agent's
    await waitFor(() => expect(refusal()).not.toBeNull());
    expect(front()).toBe(KEY(OUT));
    expect(entry()).toMatchObject({ status: 'error', agent: true });
    const before = reads().length;
    act(() => void toSide(KEY(OUT)));
    expect(viewsOf(OUT)).toEqual([[KEY(OUT), 'side']]);
    await readAsPersons(before);
  });

  // U6b-1's branch review, finding 4: a file with unsaved edits or a save under way opens kept, and the agent's mark stays
  // on such a kept tab; the tab here is given that state directly.
  it('into the other group by its menu, the agent’s kept tab loses its mark and reads as the person’s', async () => {
    renderBoth();
    const tabId = await agentMarkedBeside();
    act(() => useLayout.getState().setPanelParams(tabId, { file: OUT, line: null, agent: true })); // kept, marked
    await settle();
    const before = reads().length;
    fireEvent.click(await menuItem(panelTabElement(tabId), 'Move below'));
    expect(groupOf(sideGroups(useLayout.getState(), A), tabId)).toBe('lower');
    expect(paramsOf(tabId)).toEqual({ file: OUT, line: null });
    await readAsPersons(before);
  });

  it('Reopen closed tab over the agent’s tab beside the chat reads as the person’s in the main area', async () => {
    renderBoth();
    act(() => void openFile(A, OUT, null, { main: true })); // the person's main tab, closed and remembered
    await waitFor(() => expect(entry()).toMatchObject({ status: 'ready' }));
    act(() => runAction('tab.close'));
    await waitFor(() => expect(mainTabOf(OUT)).toBeUndefined());
    expect(closedIds()).toContain(KEY(OUT));
    act(() => useLayout.getState().activateTab(`session:${A}`));
    await settle();
    await agentMarkedBeside();
    const before = reads().length;
    act(() => runAction('tab.reopen'));
    expect([front(), viewsOf(OUT)]).toEqual([KEY(OUT), [[KEY(OUT), 'main']]]);
    await readAsPersons(before);
  });
});
