// A file's moves between the right sidebar and the main area (UX wave U6b-1, docs/doperpowers/plans/2026-11-14-ux-wave-U6b-1-
// file-beside-chat.md, M4; Decisions 12, 13, 18, 19 and 20b; sequences 1, 7, 9, 10 and 11; as session tabs make them,
// docs/doperpowers/specs/2026-12-22-session-tabs-design.md, Binding 1): the tab is the same one in its new place, and so is
// its editor, the text typed immediately before the act there once and the undo history with it (Constraint 9). The main
// area and the sidebar are drawn as the shell draws them, with the real file viewer.
import { isolateHistory, undo } from '@codemirror/commands';
import { getChunks } from '@codemirror/merge';
import { EditorView } from '@codemirror/view';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import { TEST_MACHINE } from '../../../../test/support/machine';
import { registerShellActions } from '../app/shell-actions';
import { registerSlot, resetSlots } from '../app/slots';
import { connectCodeEvents } from '../ipc/events';
import { queryClient } from '../ipc/query';
import { runAction } from '../keymap/actions-runtime';
import { MainArea } from '../main/MainArea';
import { panelHost, registerPanelTool, usePanelHost } from '../panel/host';
import { PanelHost } from '../panel/PanelHost';
import { PanelRegion } from '../panel/PanelRegion';
import { groupOf, sideGroups } from '../panel/surface-model';
import { useLayout } from '../stores/layout';
import { persistLayout } from '../stores/layout-persist';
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
import { existingViewState, useViewer, VIEWER_ENTRIES_MAX } from '../tools/code/viewer/viewer-store';
import { showing } from '../test-support/spaces';
import { SPACE_COPY } from './copy';
import { TabBodies } from './tab-bodies';
import { moveTab, refusalOf } from './transfer';

vi.mock('../app/Diagnostics', () => ({ Diagnostics: () => <section aria-label="Diagnostics">diagnostics</section> }));

const APP = '/r/app.ts';
const LIB = '/r/lib.ts';
const OTHER = '/r/c.ts';
const ORIGINAL = 'const a = 1;\n';
const KEY = (path: string) => `file:${TEST_MACHINE}:${path}`;

const offs: (() => void)[] = [];
let disk: ReturnType<typeof installDisk>;
beforeAll(() => import('../tools/code/viewer/CodeView'));
beforeEach(async () => {
  resetPanelStores();
  // Review in view beside A's chat, so the column is drawn before a file is beside it (a target for a main tab's drag).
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
const sideTarget = () => document.querySelector<HTMLElement>('[data-side-drop-target="upper"]')!;
const documentOf = (path: string) => existingViewState(KEY(path))?.docOf?.();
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
const mainTabElement = (id: string) => region('main').querySelector<HTMLElement>(`[data-tab-id="${id}"]`)!;

// ---- to the main area ----------------------------------------------------------------------------------------------------

describe('a file in the right sidebar moves to the main area', () => {
  const ways: [string, (tabId: string) => Promise<void> | void][] = [
    ['its tab’s menu', async (tabId) => fireEvent.click(await menuItem(panelTabElement(tabId), SPACE_COPY.toMain))],
    ['the button in its bar', () => fireEvent.click(region('panel').querySelector<HTMLElement>('[data-move-to-main]')!)],
    ['View ▸ Move to main space', () => act(() => runAction('artifact.moveToTab'))],
    ['a drag onto the main strip', (tabId) => {
      const dt = transfer();
      drag('dragStart', panelTabElement(tabId), dt);
      const strip = within(region('main')).getByRole('tablist');
      expect(drag('dragOver', strip, dt)).toBe(true);
      drag('drop', strip, dt);
    }],
    ['a drag onto a pane’s body', (tabId) => {
      const dt = transfer();
      drag('dragStart', panelTabElement(tabId), dt);
      const target = document.querySelector<HTMLElement>('[data-pane-drop-target="0"]')!;
      expect(drag('dragOver', target, dt)).toBe(true);
      drag('drop', target, dt);
    }],
    ['a drag onto the right edge', (tabId) => {
      const dt = transfer();
      drag('dragStart', panelTabElement(tabId), dt);
      const edge = screen.getByTestId('drop-edge');
      expect(drag('dragOver', edge, dt)).toBe(true);
      drag('drop', edge, dt);
    }],
  ];

  it.each(ways)('by %s: the same tab and the same editor, in front, the text typed just before there once, and two undos take back both typings', async (_, act_) => {
    renderBoth();
    const side = await openBeside(APP);
    const tabId = sideTabOf(APP)!;
    type(side, '// one\n');
    await act_(tabId);
    expect(viewsOf(APP)).toEqual([[tabId, 'main']]);
    expect(front()).toBe(tabId);
    expect(useLayout.getState().panelParams[tabId]).toEqual({ file: APP, line: null }); // kept, not the preview
    const main = await editorShowing('main', `// one\n${ORIGINAL}`);
    expect(main).toBe(side);
    expect(editorIn('panel')).toBeNull();
    type(main, '// two\n');
    undoTwice(main);
    expect(main.state.doc.toString()).toBe(ORIGINAL);
    expect(closedIds()).toEqual([]); // a move is not a close
    expect(useLayout.getState().dragging).toBeNull();
  });

  it('is in one place at every moment of the move, either way', async () => {
    renderBoth();
    await openBeside(APP);
    const tabId = sideTabOf(APP)!;
    const seen: unknown[] = [];
    const off = useLayout.subscribe(() => void seen.push(viewsOf(APP)));
    act(() => void expect(toMain(tabId)).toBe(true));
    act(() => void expect(toSide(tabId)).toBe(true));
    off();
    expect(new Set(seen.map((views) => JSON.stringify(views)))).toEqual(new Set([JSON.stringify([[tabId, 'main']]), JSON.stringify([[tabId, 'side']])]));
  });

  // Binding 1: the same file can be open in two spaces, and moving one of them never touches the other
  it('leaves another session’s tab of the same file where it is', async () => {
    renderBoth();
    await openBeside(APP, { keep: true });
    act(() => void openFile(B, APP, null, { keep: true }));
    const theirs = viewsOf(APP, B);
    expect(theirs).toHaveLength(1);
    act(() => void toMain(sideTabOf(APP)!));
    expect(viewsOf(APP, B)).toEqual(theirs);
    expect(viewsOf(APP)).toHaveLength(1);
  });

  it('⌘-click on a path whose file is in the sidebar brings that tab to the main area with its typed text and its undo', async () => {
    renderBoth();
    const side = await openBeside(APP);
    type(side, '// one\n');
    const tabId = sideTabOf(APP)!;
    act(() => void openFile(A, APP, null, { main: true }));
    expect(viewsOf(APP)).toEqual([[tabId, 'main']]);
    const main = await editorShowing('main', `// one\n${ORIGINAL}`);
    act(() => void undo(main));
    expect(main.state.doc.toString()).toBe(ORIGINAL);
  });

  it('refuses a side tab whose close is being asked, with its sentence, and moves nothing', async () => {
    renderBoth();
    const side = await openBeside(APP, { keep: true });
    type(side, '// mine\n');
    await waitFor(() => expect(useViewer.getState().entries.get(KEY(APP))?.dirty).toBe(true));
    const tabId = sideTabOf(APP)!;
    act(() => void panelHost.closeTab(tabId)); // the question stays open
    await waitFor(() => expect(usePanelHost.getState().closing.has(tabId)).toBe(true));
    expect(refusalOf(tabId, 'main')).toBe(SPACE_COPY.closing);
    expect(toMain(tabId)).toBe(false);
    expect(viewsOf(APP)).toEqual([[tabId, 'side']]);
  });
});

// ---- beside the chat -----------------------------------------------------------------------------------------------------

describe('a main file tab moves to the right sidebar', () => {
  const ways: [string, (key: string) => Promise<void> | void][] = [
    ['its tab’s menu', async (key) => fireEvent.click(await menuItem(mainTabElement(key), SPACE_COPY.toSide))],
    ['View ▸ Move to right sidebar', () => act(() => runAction('artifact.moveToPanel'))],
    ['a drag onto the sidebar', (key) => {
      const dt = transfer();
      drag('dragStart', mainTabElement(key), dt);
      const target = sideTarget();
      expect(drag('dragOver', target, dt)).toBe(true);
      drag('drop', target, dt);
    }],
  ];

  it.each(ways)('by %s: the same tab and the same editor, in view there, the chat in front in the main area, with the text typed just before and its undo', async (_, act_) => {
    renderBoth();
    const main = await openInMain(APP);
    type(main, '// one\n');
    await act_(KEY(APP));
    expect(viewsOf(APP)).toEqual([[KEY(APP), 'side']]);
    expect(front()).toBe(`session:${A}`);
    const side = await editorShowing('panel', `// one\n${ORIGINAL}`);
    expect(side).toBe(main);
    expect(editorIn('main')).toBeNull();
    type(side, '// two\n');
    undoTwice(side);
    expect(side.state.doc.toString()).toBe(ORIGINAL);
    expect(closedIds()).toEqual([]);
  });

  // Files opened with no session shown belong to the home space, which has a right sidebar as any space
  it('one opened with no session moves in the home space', async () => {
    const file = { id: KEY(APP), kind: 'file', path: APP, line: null, appSessionId: null, machine: TEST_MACHINE, pinned: false } as const;
    useLayout.setState({ ...showing({ ...mainShowing(), panes: [{ tabs: [{ id: 'diagnostics', kind: 'diagnostics', pinned: false }, file], activeTabId: file.id }] }), panelBySession: new Map(), panelSurfaces: { version: 2, stacks: {}, pinnedTools: [], contexts: {} } });
    renderBoth();
    expect(refusalOf(KEY(APP), 'side')).toBeNull();
    act(() => void expect(toSide(KEY(APP))).toBe(true));
    expect(useLayout.getState().panelHome.map((ref) => ref.id)).toEqual([KEY(APP)]);
    expect(useNotices.getState().notices).toEqual([]);
  });

  it('a move leaves nothing for Reopen closed tab, either way', async () => {
    renderBoth();
    await openInMain(APP);
    act(() => void expect(toSide(KEY(APP))).toBe(true));
    act(() => void expect(toMain(KEY(APP))).toBe(true));
    expect(closedIds()).toEqual([]);
    act(() => runAction('tab.reopen'));
    expect(viewsOf(APP)).toEqual([[KEY(APP), 'main']]);
  });
});

// ---- a named video or sound moved (UX wave U6b-2, docs/doperpowers/plans/2026-11-15-ux-wave-U6b-2-file-frames.md, Decision
// Log 26 c) -------------------------------------------------------------------------------------------------------------------
// A file outside the session's folders that the transcript names is read again at every mount (U6c's `revisit`), which
// starts its player over. A move mounts nothing: the player goes over as it is, playing from where it was, and nothing is
// read or asked again (session tabs, Binding 1).

describe('a named video or sound moved between the sidebar and the main area', () => {
  const OUTSIDE = '/elsewhere';
  const named = { video: `${OUTSIDE}/tide.webm`, audio: `${OUTSIDE}/bell.wav` } as const;

  it.each(['video', 'audio'] as const)('a named %s moved to the main area and back is the same player at the same position, nothing read or asked again', async (kind) => {
    const path = named[kind];
    disk = installDisk({ [path]: `invented ${kind} bytes` }, { outside: [OUTSIDE], names: (appSessionId, asked) => appSessionId === 'app-a' && asked === path });
    offs.push(connectCodeEvents());
    renderBoth();
    act(() => void openFile(A, path));
    const player = (name: 'main' | 'panel') => region(name).querySelector<HTMLMediaElement>(`[data-file-viewer][data-path="${path}"] [data-artifact-media="${kind}"]`);
    await waitFor(() => expect(player('panel')).not.toBeNull());
    expect(useViewer.getState().entries.get(KEY(path))?.named).toBe(true);
    // the player has reached 7.5 s
    const first = player('panel')!;
    Object.defineProperty(first, 'currentTime', { value: 7.5, writable: true, configurable: true });
    fireEvent.timeUpdate(first);
    await settle();
    const calls = () => [disk.callsOf('files.read').length, disk.callsOf('layout.frameFile').length];
    const before = calls();
    const tabId = sideTabOf(path)!;
    for (const [to, move] of [['main', toMain], ['panel', toSide]] as const) {
      act(() => void expect(move(tabId)).toBe(true));
      await settle();
      expect(player(to), to).toBe(first);
      expect(first.currentTime).toBe(7.5);
      expect(player(to === 'main' ? 'panel' : 'main')).toBeNull();
    }
    expect(calls()).toEqual(before);
    expect([disk.issued.length, disk.released()]).toEqual([1, []]);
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

  it('a closed Files tab comes back in the sidebar, the file’s own main tab giving the file over', async () => {
    renderBoth();
    await openBeside(APP, { keep: true });
    const tabId = sideTabOf(APP)!;
    await act(() => panelHost.closeTab(tabId));
    expect(closedIds()).toEqual([tabId]);
    const main = await openInMain(APP);
    type(main, '// mine\n');
    act(() => runAction('tab.reopen'));
    expect(viewsOf(APP)).toEqual([[tabId, 'side']]);
    await editorShowing('panel', `// mine\n${ORIGINAL}`);
  });

  it('is this space’s: with another session shown nothing of A’s comes back, and going back to A it does', async () => {
    await closedUnderA();
    act(() => useLayout.getState().goTo(B));
    act(() => runAction('tab.reopen'));
    expect([viewsOf(APP), viewsOf(APP, B)]).toEqual([[], []]);
    act(() => useLayout.getState().goTo(A));
    act(() => runAction('tab.reopen'));
    expect(mainTabOf(APP)).toMatchObject({ appSessionId: A });
    await editorShowing('main', ORIGINAL);
  });

  // One document per file in the window: another session's tab of it stays that session's, and shares the text
  it.each([['saved'], ['with unsaved edits']])('open in another session’s space, %s, that tab stays there and this one shows the same document, its undo history and its scroll with it', async (how) => {
    await closedUnderA();
    act(() => useLayout.getState().goTo(B));
    act(() => void openFile(B, APP, null, { keep: true }));
    const side = await editorShowing('panel', ORIGINAL);
    type(side, '// mine\n');
    await waitFor(() => expect(useViewer.getState().entries.get(KEY(APP))?.dirty).toBe(true));
    if (how === 'saved') {
      expect(await act(() => useViewer.getState().save(KEY(APP)))).toBe('ok');
      expect(useViewer.getState().entries.get(KEY(APP))?.dirty).toBe(false);
    }
    side.scrollDOM.scrollTop = 120;
    const theirs = viewsOf(APP, B);
    act(() => useLayout.getState().goTo(A));
    act(() => runAction('tab.reopen'));
    expect([viewsOf(APP), viewsOf(APP, B)]).toEqual([[[KEY(APP), 'main']], theirs]);
    const main = await editorShowing('main', `// mine\n${ORIGINAL}`);
    expect(existingViewState(KEY(APP))?.codeScroll).toBe(120);
    expect(useViewer.getState().entries.get(KEY(APP))?.dirty).toBe(how !== 'saved');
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

// ---- the merge view across a move (the Mac run's second failure) ----------------------------------------------------------

describe('a file in the merge view moved to the main area', () => {
  const numbered = (edit: Record<number, string> = {}) => Array.from({ length: 10 }, (_, i) => `${edit[i + 1] ?? `line ${i + 1}`}\n`).join('');
  const chunksIn = (name: 'main' | 'panel') => region(name).querySelectorAll<HTMLElement>('.cm-deletedChunk');

  it('takes theirs there: the chunk’s lines are the disk’s, and the bar counts one change', async () => {
    offs.push(connectCodeEvents());
    disk.files[APP] = numbered();
    renderBoth();
    const side = await openBeside(APP, { keep: true });
    act(() => {
      const line = side.state.doc.line(2);
      side.dispatch({ changes: { from: line.from, to: line.to, insert: 'mine 2' }, userEvent: 'input.type', annotations: isolateHistory.of('full') });
    });
    await waitFor(() => expect(useViewer.getState().entries.get(KEY(APP))?.dirty).toBe(true));
    disk.files[APP] = numbered({ 8: 'theirs 8' });
    act(() => disk.emit('files.changed', { appSessionId: 'app-a' as AppSessionId, path: APP, kind: 'changed' }));
    fireEvent.click(await within(region('panel')).findByRole('button', { name: 'Compare' }));
    await waitFor(() => expect(chunksIn('panel')).toHaveLength(2));
    act(() => void toMain(sideTabOf(APP)!));
    await waitFor(() => expect(chunksIn('main')).toHaveLength(2));
    const counted = () => region('main').querySelector('[data-merge-changes]')?.textContent;
    expect(counted()).toBe('2 changes');
    fireEvent.click(within(chunksIn('main')[1]).getByRole('button', { name: 'Take theirs' }));
    await waitFor(() => expect(counted()).toBe('1 change'));
    const main = editorIn('main')!;
    expect(main.state.doc.toString()).toBe(numbered({ 2: 'mine 2', 8: 'theirs 8' }));
    expect(getChunks(main.state)?.chunks).toHaveLength(1);
  });
});

// ---- the viewer's hold (Decision 20b; sequence 11) -------------------------------------------------------------------------

describe('the editor’s state across a move, at the viewer’s cap', () => {
  // Twenty other files with unsaved edits, each in a main tab not in front: none is the cap's to take.
  function twentyUnsaved() {
    for (let i = 0; i < VIEWER_ENTRIES_MAX; i++) {
      const path = `/r/x${i}.ts`;
      act(() => useLayout.getState().openTab({ kind: 'file', path, line: null, appSessionId: A, machine: TEST_MACHINE }, { activate: false }));
      const off = useViewer.getState().mount(KEY(path), { appSessionId: A, path, line: null });
      act(() => useViewer.getState().setDirty(KEY(path), true));
      act(off);
    }
    expect(useViewer.getState().entries.size).toBeGreaterThan(VIEWER_ENTRIES_MAX);
  }

  it.each([['to the main area'], ['to the sidebar']])('a clean file with an undo history moved %s keeps its history and its scroll', async (direction) => {
    renderBoth();
    const inward = direction === 'to the main area';
    const view = inward ? await openBeside(APP, { keep: true }) : await openInMain(APP);
    type(view, '// mine\n');
    await waitFor(() => expect(useViewer.getState().entries.get(KEY(APP))?.dirty).toBe(true));
    expect(await act(() => useViewer.getState().save(KEY(APP)))).toBe('ok');
    expect(useViewer.getState().entries.get(KEY(APP))?.dirty).toBe(false);
    view.scrollDOM.scrollTop = 120;
    expect(view.scrollDOM.scrollTop).toBe(120);
    twentyUnsaved();
    act(() => void (inward ? toMain(sideTabOf(APP)!) : toSide(KEY(APP))));
    const moved = await editorShowing(inward ? 'main' : 'panel', `// mine\n${ORIGINAL}`);
    expect([moved === view, moved.scrollDOM.scrollTop]).toEqual([true, 120]);
    act(() => void undo(moved));
    expect(moved.state.doc.toString()).toBe(ORIGINAL);
  });

  it.each([['its menu'], ['a drag onto the column’s lower part']])('a clean file with an undo history moved to the other group by %s keeps its history and its scroll', async (way) => {
    renderBoth();
    const view = await openBeside(APP, { keep: true });
    type(view, '// mine\n');
    await waitFor(() => expect(useViewer.getState().entries.get(KEY(APP))?.dirty).toBe(true));
    expect(await act(() => useViewer.getState().save(KEY(APP)))).toBe('ok');
    view.scrollDOM.scrollTop = 120;
    twentyUnsaved();
    const tabId = sideTabOf(APP)!;
    if (way === 'its menu') fireEvent.click(await menuItem(panelTabElement(tabId), 'Move below'));
    else {
      const dt = transfer();
      drag('dragStart', panelTabElement(tabId), dt);
      const target = document.querySelector<HTMLElement>('[data-side-lower-drop] [data-drop-overlay]')!;
      drag('dragEnter', target, dt);
      expect(drag('dragOver', target, dt)).toBe(true);
      drag('drop', target, dt);
    }
    expect(groupOf(sideGroups(useLayout.getState(), A), tabId)).toBe('lower');
    const moved = await editorShowing('panel', `// mine\n${ORIGINAL}`);
    expect([moved === view, moved.scrollDOM.scrollTop]).toEqual([true, 120]);
    act(() => void undo(moved));
    expect(moved.state.doc.toString()).toBe(ORIGINAL);
  });

  it('a save that settles in the turn before the move, with the store over its cap, leaves the entry and its history', async () => {
    renderBoth();
    const view = await openBeside(APP, { keep: true });
    type(view, '// mine\n');
    await waitFor(() => expect(useViewer.getState().entries.get(KEY(APP))?.dirty).toBe(true));
    twentyUnsaved();
    const write = disk.hold('files.write');
    const saving = useViewer.getState().save(KEY(APP));
    await waitFor(() => expect(useViewer.getState().entries.get(KEY(APP))?.saving).toBe(true));
    await act(async () => {
      write.release();
      expect(await saving).toBe('ok');
      expect(useViewer.getState().entries.get(KEY(APP))).toMatchObject({ dirty: false, saving: false }); // evictable now
      expect(toMain(sideTabOf(APP)!)).toBe(true);
    });
    const moved = await editorShowing('main', `// mine\n${ORIGINAL}`);
    act(() => void undo(moved));
    expect(moved.state.doc.toString()).toBe(ORIGINAL);
  });

  it('a side file with unsaved edits whose tab is not in view keeps its entry and text while another file opens beside the chat', async () => {
    renderBoth();
    const view = await openBeside(APP, { keep: true });
    type(view, '// mine\n');
    await openBeside(LIB);
    await openBeside(OTHER); // the preview reused, and mounted
    await settle();
    expect(useViewer.getState().entries.get(KEY(APP))?.dirty).toBe(true);
    expect(documentOf(APP)).toBe(`// mine\n${ORIGINAL}`);
  });
});

// ---- a drag whose source changes (sequence 7) ------------------------------------------------------------------------------

describe('a file tab’s drag whose source changes', () => {
  it('a tab closed mid-drag ends the drag, and a drop that arrives then moves nothing', async () => {
    renderBoth();
    await openBeside(APP);
    const tabId = sideTabOf(APP)!;
    const dt = transfer();
    drag('dragStart', panelTabElement(tabId), dt);
    expect(useLayout.getState().dragging).toEqual({ source: 'side', tabId });
    await act(() => panelHost.closeTab(tabId));
    expect(useLayout.getState().dragging).toBeNull();
    const strip = within(region('main')).getByRole('tablist');
    expect(drag('dragOver', strip, dt)).toBe(false);
    drag('drop', strip, dt);
    expect(viewsOf(APP)).toEqual([]);
  });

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

// ---- the stored writes of a real move (Decision 19; sequence 10) --------------------------------------------------------------

describe('a move’s stored writes', () => {
  // Binding 7: all of a change goes out in one write of the file, so an interrupted one leaves the last complete state
  it('is one write, which holds the space with the tab in its new place and in no other', async () => {
    renderBoth();
    await openBeside(APP, { keep: true });
    const writes: { key: string; value: unknown }[][] = [];
    const client = {
      localMachine: TEST_MACHINE,
      invoke(name: string, input: { entries: { key: string; value: unknown }[] }) {
        if (name === 'layout.commit') writes.push(input.entries);
        return Promise.resolve({ ok: true, value: undefined });
      },
      on: () => () => {},
    } as unknown as MawsBridge;
    offs.push(persistLayout(client));
    const tabId = sideTabOf(APP)!;
    act(() => void toMain(tabId));
    await act(() => new Promise((resolve) => setTimeout(resolve, 400))); // past the write delay
    expect(writes).toHaveLength(1);
    const space = writes[0].find(({ key }) => key === `space.${A}`)?.value as { main: { panes: { tabs: { id: string }[] }[] }; side: { tabs: { id: string }[] }; params: Record<string, unknown> };
    expect(space.main.panes[0].tabs.map((tab) => tab.id)).toEqual([`session:${A}`, tabId]);
    expect(space.side.tabs.map((tab) => tab.id)).not.toContain(tabId);
    expect(space.params[tabId]).toEqual({ file: APP, line: null });
  });
});

// ---- the agent's mark across the person's moves (UX wave U6e, decision 19) ------------------------------------------------

// Decision 19: "The first open of that file by the person (a click, Open File…, a move of the tab) removes the mark and reads
// again." Every way the person moves a file's tab is that open: the tab's `agent` (where the tab has one) and the entry's
// mark both go, and the file is read again as the person's. The file is outside the folders and the person chose it for
// A: a grant, which a read with `agent` skips, so the agent's reads are refused and the person's admit it. Each case starts
// from the agent's mark on the tab and its entry, and the entry is kept across the act.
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

  const intoMain: [string, (tabId: string) => Promise<void> | void][] = [
    ['its tab’s menu', async (tabId) => fireEvent.click(await menuItem(panelTabElement(tabId), SPACE_COPY.toMain))],
    ['the button in its bar', () => fireEvent.click(region('panel').querySelector<HTMLElement>('[data-move-to-main]')!)],
    ['View ▸ Move to main space', () => act(() => runAction('artifact.moveToTab'))],
    ['a drag onto the main strip', (tabId) => {
      const dt = transfer();
      drag('dragStart', panelTabElement(tabId), dt);
      const strip = within(region('main')).getByRole('tablist');
      expect(drag('dragOver', strip, dt)).toBe(true);
      drag('drop', strip, dt);
    }],
    ['⌘-click, the tree’s open as a main tab', () => act(() => void openFile(A, OUT, null, { main: true }))],
  ];

  it.each(intoMain)('to the main area by %s, the agent’s tab beside the chat reads as the person’s there', async (_, move) => {
    renderBoth();
    const tabId = await agentMarkedBeside();
    const before = reads().length;
    await move(tabId);
    expect([front(), viewsOf(OUT)]).toEqual([tabId, [[tabId, 'main']]]);
    expect(paramsOf(tabId)).toEqual({ file: OUT, line: null });
    await readAsPersons(before);
  });

  it.each(intoMain)('to the main area by %s, the person’s tab the agent’s show read reads as the person’s there', async (_, move) => {
    renderBoth();
    const tabId = await personsTabTheAgentShowed();
    const before = reads().length;
    await move(tabId);
    expect(front()).toBe(tabId);
    await readAsPersons(before);
  });

  const intoSide: [string, (key: string) => Promise<void> | void][] = [
    ['its tab’s menu', async (key) => fireEvent.click(await menuItem(mainTabElement(key), SPACE_COPY.toSide))],
    ['View ▸ Move to right sidebar', () => act(() => runAction('artifact.moveToPanel'))],
    ['a drag onto the sidebar', (key) => {
      const dt = transfer();
      drag('dragStart', mainTabElement(key), dt);
      const target = sideTarget();
      expect(drag('dragOver', target, dt)).toBe(true);
      drag('drop', target, dt);
    }],
  ];

  it.each(intoSide)('beside the chat by %s, the main tab the agent’s open read reads as the person’s there', async (_, move) => {
    renderBoth();
    act(() => void openFile(A, OUT, null, { asked: 'agent', main: true })); // no entry yet: the main tab's reads are the agent's
    await waitFor(() => expect(refusal()).not.toBeNull());
    expect(front()).toBe(KEY(OUT));
    expect(entry()).toMatchObject({ status: 'error', agent: true });
    const before = reads().length;
    await move(KEY(OUT));
    expect(viewsOf(OUT)).toEqual([[KEY(OUT), 'side']]);
    await readAsPersons(before);
  });

  // The architect's ruling 1, the review's own path: a main tab restored with the layout and not in front holds a file the
  // person chose (a grant, no name in the transcript); the agent shows it before its viewer has read anything, so its fresh
  // entry is the agent's while the tab has no mark; the person moves it beside the chat by its menu, without a click on it
  // first. The destination's mount has no mark either: only the person's act takes the entry's back.
  it('beside the chat by its tab’s menu, a restored main tab the agent’s show read first, never clicked, reads as the person’s there', async () => {
    renderBoth();
    act(() => useLayout.getState().openTab({ kind: 'file', path: OUT, line: null, appSessionId: A, machine: TEST_MACHINE }, { activate: false }));
    expect(entry()).toBeUndefined(); // restored: nothing read yet
    act(() => void openFile(A, OUT, null, { asked: 'agent', main: true })); // the agent's show brings it in front
    await waitFor(() => expect(refusal()).not.toBeNull());
    expect(entry()).toMatchObject({ status: 'error', agent: true });
    const before = reads().length;
    fireEvent.click(await menuItem(mainTabElement(KEY(OUT)), SPACE_COPY.toSide));
    expect(viewsOf(OUT)).toEqual([[KEY(OUT), 'side']]);
    await readAsPersons(before);
  });

  // U6b-1's branch review, finding 4: a file with unsaved edits or a save under way opens kept, and the agent's mark stays
  // on such a kept tab; the tab here is given that state directly.
  it.each([['its menu'], ['a drag onto the column’s lower part']])('into the other group by %s, the agent’s kept tab loses its mark and reads as the person’s', async (way) => {
    renderBoth();
    const tabId = await agentMarkedBeside();
    act(() => useLayout.getState().setPanelParams(tabId, { file: OUT, line: null, agent: true })); // kept, marked
    await settle();
    const before = reads().length;
    if (way === 'its menu') fireEvent.click(await menuItem(panelTabElement(tabId), 'Move below'));
    else {
      const dt = transfer();
      drag('dragStart', panelTabElement(tabId), dt);
      const target = document.querySelector<HTMLElement>('[data-side-lower-drop] [data-drop-overlay]')!;
      drag('dragEnter', target, dt);
      expect(drag('dragOver', target, dt)).toBe(true);
      drag('drop', target, dt);
    }
    expect(groupOf(sideGroups(useLayout.getState(), A), tabId)).toBe('lower');
    expect(paramsOf(tabId)).toEqual({ file: OUT, line: null });
    await readAsPersons(before);
  });

  it('into the other group by its menu, the agent’s preview tab is kept, loses its mark and reads as the person’s', async () => {
    renderBoth();
    const tabId = await agentMarkedBeside();
    const before = reads().length;
    fireEvent.click(await menuItem(panelTabElement(tabId), 'Move below'));
    expect(paramsOf(tabId)).toEqual({ file: OUT, line: null });
    await readAsPersons(before);
  });

  it.each([['the agent’s tab beside the chat'], ['the person’s tab the agent’s show read']])('Reopen closed tab over %s reads as the person’s in the main area', async (start) => {
    renderBoth();
    act(() => void openFile(A, OUT, null, { main: true })); // the person's main tab, closed and remembered
    await waitFor(() => expect(entry()).toMatchObject({ status: 'ready' }));
    act(() => runAction('tab.close'));
    await waitFor(() => expect(mainTabOf(OUT)).toBeUndefined());
    expect(closedIds()).toContain(KEY(OUT));
    act(() => useLayout.getState().activateTab(`session:${A}`));
    await settle();
    if (start === 'the agent’s tab beside the chat') await agentMarkedBeside();
    else await personsTabTheAgentShowed();
    const before = reads().length;
    act(() => runAction('tab.reopen'));
    expect([front(), viewsOf(OUT)]).toEqual([KEY(OUT), [[KEY(OUT), 'main']]]);
    await readAsPersons(before);
  });
});
