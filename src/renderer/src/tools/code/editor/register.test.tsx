// The editor's registrations (E5 execution document, M2): the close sheet's three answers (`editor dialogs`), the
// `file` close guard and `file.save` over C5's runtime, and the strip's dirty mark (`tab mark`). UX wave U6b-1 (M2): the
// same question, ⌘S and Comment on this line for a file beside the chat.
import { isolateHistory } from '@codemirror/commands';
import { EditorView } from '@codemirror/view';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { TabRef } from '@shared/ipc/schema/layout';
import { addressOf } from '@shared/machine/address';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../../../test/support/machine';
import { resetRemoteLaneBStore } from '../../../lane-b/remote-session'; // UX wave U6f
import { connectCodeEvents } from '../../../ipc/events';
import { requestCloseTab, runAction } from '../../../keymap/actions-runtime';
import { Tab } from '../../../main/Tab';
import { panelHost, registerPanelTool } from '../../../panel/host';
import { surfaceTabs } from '../../../panel/surface-model';
import { useLayout } from '../../../stores/layout';
import { activeTab, allTabs } from '../../../stores/layout-model';
import { fakeHash, installDisk, leaveRl2, overRl2 } from '../../../test-support/code-disk';
import { mainShowing, resetPanelStores, TestHost } from '../../../test-support/panel';
import { registerCommentComposer } from '../anchor/anchor';
import { filesTool } from '../files/FilesTool';
import { useFiles } from '../files/store';
import { connectSideFiles } from '../files/tabs';
import { openFile, resetKeptOpens } from '../open-file';
import { FileViewer } from '../viewer/FileViewer';
import { existingViewState, useViewer } from '../viewer/viewer-store';
import { EditorDialogs, useEditorDialog } from './EditorDialogs';
import { focusedFile, registerEditor, sideFilesViewer } from './register';
import { showing } from '../../../test-support/spaces';

const A = at('app-a' as AppSessionId); // P5 O6 M2: the page's address
const APP = '/r/app.ts';
const ID = `file:${TEST_MACHINE}:${APP}`;

const fileTab = (path = APP): Extract<TabRef, { kind: 'file' }> => ({ id: `file:${TEST_MACHINE}:${path}`, kind: 'file', path, line: null, appSessionId: A, machine: TEST_MACHINE, pinned: false });
const entry = () => useViewer.getState().entries.get(ID)!;
const view = () => EditorView.findFromDOM(document.querySelector('.cm-editor') as HTMLElement)!;
const type = (text: string) => act(() => view().dispatch({ changes: { from: 0, insert: text }, userEvent: 'input.type', annotations: isolateHistory.of('full') }));
const tabOpen = () => allTabs(useLayout.getState().main).some((tab) => tab.id === ID);
const sheet = () => document.querySelector<HTMLElement>('[data-editor-close]');

describe('editor registrations', () => {
  const offs: (() => void)[] = [];
  // CodeView's chunk loaded once up front, so no case's first wait pays for it.
  beforeAll(() => import('../viewer/CodeView'));
  beforeEach(() => {
    useViewer.getState().reset();
    useFiles.getState().reset();
    useLayout.setState({ ...showing(mainShowing(A)), hydrated: true });
    useEditorDialog.setState({ open: null });
    offs.push(registerEditor());
  });
  afterEach(() => {
    cleanup();
    offs.splice(0).forEach((off) => off());
  });

  // app.ts open in the layout and shown, edited when `dirty`, with the dialogs mounted as App.tsx mounts them.
  async function openApp({ dirty }: { dirty: boolean }) {
    const disk = installDisk({ [APP]: 'const a = 1;\n' });
    offs.push(connectCodeEvents());
    openFile(A, APP, null, { main: true });
    const shown = render(
      <>
        <FileViewer tab={fileTab()} />
        <EditorDialogs />
      </>,
    );
    await waitFor(() => expect(view()?.state.facet(EditorView.editable)).toBe(true));
    if (dirty) {
      type('// mine\n');
      await waitFor(() => expect(entry().dirty).toBe(true));
    }
    return { disk, shown };
  }

  // Session tabs (2026-12-22): a session opened with an edited file in front takes no tab's place. Its own space is shown,
  // and the file stays in the space it is in, edits and all, with nothing asked.
  describe('another session opened over an edited file', () => {
    it('keeps the file in its own space with its edits, nothing asked, and shows it again on return', async () => {
      const { shown } = await openApp({ dirty: true });
      act(() => useLayout.getState().openSession(at('app-s' as AppSessionId)));
      shown.rerender(<EditorDialogs />); // its space is not on screen
      expect(tabOpen()).toBe(false);
      expect(sheet(), 'nothing asked').toBeNull();
      expect(entry()).toMatchObject({ dirty: true, saving: false });
      act(() => useLayout.getState().openSession(A));
      expect(activeTab(useLayout.getState().main)?.id).toBe(ID);
      expect(existingViewState(ID)?.docOf?.() ?? entry().text).toBe('// mine\nconst a = 1;\n');
    });
  });

  describe('editor dialogs', () => {
    it('closes a clean file tab at once, without the sheet', async () => {
      const { disk } = await openApp({ dirty: false });
      await act(() => requestCloseTab(ID));
      expect(tabOpen()).toBe(false);
      expect(sheet()).toBeNull();
      expect(disk.callsOf('files.write')).toHaveLength(0);
    });

    it('asks before closing a dirty tab: Cancel and Escape keep it dirty, Don’t save closes it with the disk unchanged', async () => {
      const { disk } = await openApp({ dirty: true });
      let closing = requestCloseTab(ID);
      const asked = await screen.findByRole('dialog', { name: 'Save changes to app.ts?' });
      expect(within(asked).getByText('Your changes will be lost if you don’t save them.')).toBeTruthy();
      expect(document.activeElement).toBe(within(asked).getByRole('button', { name: 'Save' })); // Enter saves
      fireEvent.click(within(asked).getByRole('button', { name: 'Cancel' }));
      await act(() => closing);
      expect(tabOpen()).toBe(true);
      expect(entry().dirty).toBe(true);

      closing = requestCloseTab(ID);
      await screen.findByRole('dialog', { name: 'Save changes to app.ts?' });
      await userEvent.keyboard('{Escape}');
      await act(() => closing);
      expect(tabOpen()).toBe(true);

      closing = requestCloseTab(ID);
      fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Don’t save' }));
      await act(() => closing);
      expect(tabOpen()).toBe(false);
      expect(sheet()).toBeNull();
      expect(disk.files[APP]).toBe('const a = 1;\n');
      expect(disk.callsOf('files.write')).toHaveLength(0);
    });

    it('saves and closes on Save, from the document a hidden tab left behind', async () => {
      const { disk, shown } = await openApp({ dirty: true });
      shown.rerender(<EditorDialogs />); // the tab is no longer shown; its entry and document stay
      expect(document.querySelector('.cm-editor')).toBeNull();
      const closing = requestCloseTab(ID);
      fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save' }));
      await act(() => closing);
      expect(disk.files[APP]).toBe('// mine\nconst a = 1;\n');
      expect(tabOpen()).toBe(false);
    });

    it('keeps the tab when typing lands while the guard’s Save writes: the typing stays, dirty against what was saved', async () => {
      const { disk } = await openApp({ dirty: true });
      const write = disk.hold('files.write');
      const closing = requestCloseTab(ID);
      fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(disk.callsOf('files.write')).toHaveLength(1));
      expect(sheet()).toBeNull(); // the sheet closed on submit; the editor takes typing again
      act(() => view().dispatch({ changes: { from: view().state.doc.length, insert: '// more\n' }, userEvent: 'input.type' }));
      await act(async () => write.release());
      await act(() => closing);
      expect(tabOpen()).toBe(true);
      expect(disk.files[APP]).toBe('// mine\nconst a = 1;\n');
      expect(view().state.doc.toString()).toBe('// mine\nconst a = 1;\n// more\n');
      expect(entry()).toMatchObject({ text: '// mine\nconst a = 1;\n', saving: false, dirty: true });
    });

    it('keeps the tab when the guard’s Save finds the file changed, now showing the merge view', async () => {
      const { disk } = await openApp({ dirty: true });
      disk.files[APP] = 'const a = 2;\n'; // no event: the save finds it
      const closing = requestCloseTab(ID);
      fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save' }));
      await act(() => closing);
      expect(tabOpen()).toBe(true);
      expect(entry().theirs).toEqual({ text: 'const a = 2;\n', hash: fakeHash('const a = 2;\n'), view: 'merge', real: null });
      expect(disk.files[APP]).toBe('const a = 2;\n');
    });

    // Whole-branch review: a save from the merge view sends the hash the merge shows, so the sheet's default button
    // would write the unresolved document over the disk's change.
    it('never saves a tab in the merge view: the guard keeps it, brings it to the front and writes nothing', async () => {
      const { disk } = await openApp({ dirty: true });
      disk.files[APP] = 'const a = 2;\n'; // no event: the save finds it
      await act(async () => void (await useViewer.getState().save(ID)));
      expect(entry().theirs?.view).toBe('merge');
      act(() => useLayout.getState().activateTab(`session:${A}`));
      expect(activeTab(useLayout.getState().main)?.id).not.toBe(ID);
      await act(() => requestCloseTab(ID));
      expect(sheet()).toBeNull();
      expect(tabOpen()).toBe(true);
      expect(activeTab(useLayout.getState().main)?.id).toBe(ID);
      expect(disk.callsOf('files.write')).toHaveLength(1); // the save that found the change, only
      expect(disk.files[APP]).toBe('const a = 2;\n');
      expect(entry()).toMatchObject({ dirty: true, theirs: { view: 'merge' } });
    });
  });

  // M2's review: a save under way when the question opens may settle as a conflict before the answer; the merge view's
  // veto holds after the answer too (the guard is the side tab's as well).
  describe('a conflict that lands while the question is open', () => {
    it('Save then writes nothing more, and the main tab stays in front in the merge view', async () => {
      const { disk } = await openApp({ dirty: true });
      disk.files[APP] = 'const a = 2;\n'; // another writer, unseen by the tab: the held write answers a conflict
      const write = disk.hold('files.write');
      const saving = useViewer.getState().save(ID);
      await waitFor(() => expect(entry().saving).toBe(true));
      const closing = requestCloseTab(ID);
      const asked = await screen.findByRole('dialog');
      await act(async () => write.release());
      expect(await saving).toBe('conflict');
      expect(entry().theirs?.view).toBe('merge');
      act(() => useLayout.getState().activateTab(`session:${A}`));
      fireEvent.click(within(asked).getByRole('button', { name: 'Save' }));
      await act(() => closing);
      expect(tabOpen()).toBe(true);
      expect(activeTab(useLayout.getState().main)?.id).toBe(ID);
      expect(disk.callsOf('files.write')).toHaveLength(1);
      expect(disk.files[APP]).toBe('const a = 2;\n');
      expect(entry()).toMatchObject({ dirty: true, theirs: { view: 'merge' } });
    });
  });

  describe('file.save', () => {
    it('saves the focused pane’s file tab, and writes nothing while a session tab is active', async () => {
      const { disk } = await openApp({ dirty: true });
      act(() => useLayout.getState().activateTab(`session:${A}`));
      runAction('file.save');
      await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
      expect(disk.callsOf('files.write')).toHaveLength(0);
      act(() => useLayout.getState().activateTab(ID));
      runAction('file.save');
      await waitFor(() => expect(disk.files[APP]).toBe('// mine\nconst a = 1;\n'));
      expect(disk.callsOf('files.write')).toHaveLength(1);
    });

    // UX wave U7b (§N, the second table): a changed file's tab behind a page is not the focused one.
    it('does not save a changed file’s tab behind a page, and the same key after Back saves it', async () => {
      const { disk } = await openApp({ dirty: true });
      act(() => useLayout.getState().openDestination({ kind: 'projects' }));
      runAction('file.save');
      await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
      expect(disk.callsOf('files.write')).toHaveLength(0);
      act(() => useLayout.getState().closeDestination());
      runAction('file.save');
      await waitFor(() => expect(disk.callsOf('files.write')).toHaveLength(1));
    });
  });

  // UX wave U6e (M3; write rule 2, the page's half): an outside file is written only by a press, each of the four sending
  // one `files.writeOutside` with the real path the page pinned; nothing else the page does sends a save.
  describe('an outside file is saved only by a press (U6e)', () => {
    const OUT = '/elsewhere/notes.txt';
    const OUT_ID = `file:${TEST_MACHINE}:${OUT}`;
    const outsideEntry = () => useViewer.getState().entries.get(OUT_ID);
    const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    async function openOutside(by: 'names' | 'results') {
      const disk = installDisk({ [OUT]: 'one\n' }, { outside: ['/elsewhere'], [by]: () => true });
      offs.push(connectCodeEvents());
      openFile(A, OUT, null, { main: true });
      const shown = render(
        <>
          <FileViewer tab={fileTab(OUT)} />
          <EditorDialogs />
        </>,
      );
      await waitFor(() => expect(outsideEntry()?.status).toBe('ready'));
      return { disk, shown, saves: () => [...disk.callsOf('files.write'), ...disk.callsOf('files.writeOutside')] };
    }
    const typeAndWait = async (text: string) => {
      await waitFor(() => expect(view()?.state.facet(EditorView.editable)).toBe(true));
      type(text);
      await waitFor(() => expect(outsideEntry()!.dirty).toBe(true));
    };

    it('opening, a re-read, typing, the tab shown again and an agent’s open send no save; Save, ⌘S, the close question’s Save and Save all each send one', async () => {
      const { disk, shown, saves } = await openOutside('names');
      act(() => void openFile(A, OUT, null, { main: true })); // opened again: a re-read
      await waitFor(() => expect(disk.callsOf('files.read')).toHaveLength(2));
      await typeAndWait('a ');
      shown.rerender(<EditorDialogs />);
      shown.rerender(
        <>
          <FileViewer tab={fileTab(OUT)} />
          <EditorDialogs />
        </>,
      ); // shown again
      act(() => void openFile(A, OUT, null, { asked: 'agent' }));
      await settle();
      expect(saves()).toEqual([]);
      expect(disk.files[OUT]).toBe('one\n');

      fireEvent.click(screen.getByRole('button', { name: 'Save' })); // the bar's Save
      await waitFor(() => expect(disk.files[OUT]).toBe('a one\n'));
      await typeAndWait('b ');
      runAction('file.save'); // ⌘S
      await waitFor(() => expect(disk.files[OUT]).toBe('b a one\n'));
      await typeAndWait('c ');
      const closing = requestCloseTab(OUT_ID); // the close question's Save
      fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save' }));
      await act(() => closing);
      expect(disk.files[OUT]).toBe('c b a one\n');
      shown.unmount();
      openFile(A, OUT, null, { main: true });
      render(<FileViewer tab={fileTab(OUT)} />);
      await waitFor(() => expect(outsideEntry()?.text).toBe('c b a one\n'));
      await typeAndWait('d ');
      await act(() => useViewer.getState().saveAll()); // the quit question's Save all
      expect(disk.files[OUT]).toBe('d c b a one\n');
      expect(disk.callsOf('files.writeOutside').map((input) => [input.path, input.real])).toEqual([[OUT, OUT], [OUT, OUT], [OUT, OUT], [OUT, OUT]]);
      expect(disk.callsOf('files.write')).toEqual([]);
    });

    it('a file named only by a tool’s result takes no typing and no save by any of the four', async () => {
      const { saves } = await openOutside('results');
      expect(outsideEntry()).toMatchObject({ locked: 'result', editable: false });
      expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
      runAction('file.save');
      await act(() => useViewer.getState().saveAll());
      expect(await act(() => useViewer.getState().save(OUT_ID))).toBe('noop');
      await act(() => requestCloseTab(OUT_ID));
      expect(sheet()).toBeNull();
      await settle();
      expect(saves()).toEqual([]);
    });
  });

  // The panel's finding 3: a dirty tab in the merge view whose latest admission locks the file (a save's conflict read
  // that answers only a tool's result, or the edits moved to a session whose transcript names the file only by one) keeps
  // the ways out that write nothing: Reload takes theirs, and the close question's Don't save closes it, the bytes as they
  // are. Save stays locked: none of the routes writes.
  describe('a locked, dirty tab in the merge view keeps its ways out (U6e)', () => {
    const OUT = '/elsewhere/notes.txt';
    const OUT_ID = `file:${TEST_MACHINE}:${OUT}`;
    const B = at('app-b' as AppSessionId);
    const outsideEntry = () => useViewer.getState().entries.get(OUT_ID)!;
    const outTab = (appSessionId: AppSessionId): Extract<TabRef, { kind: 'file' }> => ({ id: OUT_ID, kind: 'file', path: OUT, line: null, appSessionId, machine: TEST_MACHINE, pinned: false });

    async function lockedInMerge(route: 'conflict read' | 'session move') {
      const names = new Set(['app-a']); // the sessions whose transcript links the file by a counted form
      const results = new Set<string>(); // … by a tool's result only
      const disk = installDisk({ [OUT]: 'one\n' }, { outside: ['/elsewhere'], names: (session) => names.has(session), results: (session) => results.has(session) });
      offs.push(connectCodeEvents());
      openFile(A, OUT, null, { main: true });
      const viewer = (appSessionId: AppSessionId) => (
        <>
          <FileViewer tab={outTab(appSessionId)} />
          <EditorDialogs />
        </>
      );
      const shown = render(viewer(A));
      await waitFor(() => expect(view()?.state.facet(EditorView.editable)).toBe(true));
      type('mine ');
      await waitFor(() => expect(outsideEntry().dirty).toBe(true));
      disk.files[OUT] = 'theirs\n'; // changed on disk: the save finds it
      if (route === 'conflict read') {
        const write = disk.hold('files.writeOutside');
        const saving = useViewer.getState().save(OUT_ID);
        await waitFor(() => expect(disk.callsOf('files.writeOutside')).toHaveLength(1));
        names.delete('app-a'); // the conflict's read answers: named only by a tool's result
        results.add('app-a');
        write.release();
        expect(await act(() => saving)).toBe('conflict');
      } else {
        expect(await act(() => useViewer.getState().save(OUT_ID))).toBe('conflict');
        expect(outsideEntry()).toMatchObject({ locked: null, theirs: { view: 'merge' } });
        results.add('app-b'); // the edits move to a session whose transcript names the file only by a tool's result
        shown.rerender(viewer(B));
      }
      await waitFor(() => expect(outsideEntry()).toMatchObject({ dirty: true, locked: 'result', editable: false, theirs: { view: 'merge', text: 'theirs\n' } }));
      await waitFor(() => expect(outsideEntry().pending).toBe(0));
      expect(screen.queryByRole('button', { name: 'Save' })).toBeNull(); // Save stays locked
      expect(await act(() => useViewer.getState().save(OUT_ID))).toBe('noop');
      return { disk, writes: () => disk.callsOf('files.writeOutside').length + disk.callsOf('files.write').length };
    }

    it.each(['conflict read', 'session move'] as const)('Reload takes theirs (%s), and nothing is written', async (route) => {
      const { disk, writes } = await lockedInMerge(route);
      const before = writes();
      fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
      await waitFor(() => expect(outsideEntry()).toMatchObject({ dirty: false, theirs: null, text: 'theirs\n' }));
      expect(writes()).toBe(before);
      expect(disk.files[OUT]).toBe('theirs\n');
    });

    it.each(['conflict read', 'session move'] as const)('the close question’s Don’t save closes it (%s), the bytes unchanged', async (route) => {
      const { disk, writes } = await lockedInMerge(route);
      const before = writes();
      const closing = requestCloseTab(OUT_ID);
      const question = await screen.findByRole('dialog');
      expect(within(question).queryByRole('button', { name: 'Save' })).toBeNull(); // the task review's finding 3
      fireEvent.click(within(question).getByRole('button', { name: 'Don’t save' }));
      await act(() => closing);
      expect(allTabs(useLayout.getState().main).some((tab) => tab.id === OUT_ID)).toBe(false);
      expect(writes()).toBe(before);
      expect(disk.files[OUT]).toBe('theirs\n');
    });
    // The task review's finding 3: the locked question offers no Save, a save that cannot happen; its two answers are
    // Cancel and Don't save, and Cancel, which keeps the tab and writes nothing, holds the keyboard.
    it.each(['conflict read', 'session move'] as const)('the close question offers no Save (%s); Cancel holds the keyboard and keeps the tab, the bytes unchanged', async (route) => {
      const { disk, writes } = await lockedInMerge(route);
      const before = writes();
      const closing = requestCloseTab(OUT_ID);
      const question = await screen.findByRole('dialog');
      expect(within(question).getAllByRole('button').map((button) => button.textContent)).toEqual(['Don’t save', 'Cancel']);
      expect(within(question).queryByRole('button', { name: 'Save' })).toBeNull();
      const cancel = within(question).getByRole('button', { name: 'Cancel' });
      await waitFor(() => expect(document.activeElement).toBe(cancel));
      fireEvent.click(cancel);
      await act(() => closing);
      expect(allTabs(useLayout.getState().main).some((tab) => tab.id === OUT_ID)).toBe(true);
      expect(outsideEntry()).toMatchObject({ dirty: true, locked: 'result' });
      expect(writes()).toBe(before);
      expect(disk.files[OUT]).toBe('theirs\n');
    });
  });

  describe('tab mark', () => {
    const strip = (tab: TabRef) => render(<Tab tab={tab} pane={0} domId={`tab-${tab.id}`} active stop onKeyDown={() => {}} />);

    it('marks a dirty file tab with a dot and data-dirty, and no other tab', async () => {
      await openApp({ dirty: true });
      const marked = strip(fileTab());
      const tab = marked.getByRole('tab', { name: 'app.ts' });
      expect(tab.getAttribute('data-dirty')).toBe('true');
      expect(within(tab).getByRole('img', { name: 'Unsaved changes' }).textContent).toBe('•');
      marked.unmount();
      const session = strip({ id: `session:${at('app-s')}`, kind: 'session', appSessionId: at('app-s' as AppSessionId), pinned: false });
      expect(session.container.querySelector('[data-dirty]')).toBeNull();
      expect(session.queryByRole('img', { name: 'Unsaved changes' })).toBeNull();
    });

    it('shows no mark for a clean file tab, and drops it once saved', async () => {
      const { disk } = await openApp({ dirty: true });
      const marked = strip(fileTab());
      expect(marked.queryByRole('img', { name: 'Unsaved changes' })).not.toBeNull();
      await act(async () => void (await useViewer.getState().save(ID)));
      expect(disk.files[APP]).toBe('// mine\nconst a = 1;\n');
      expect(marked.queryByRole('img', { name: 'Unsaved changes' })).toBeNull();
      expect(marked.getByRole('tab').hasAttribute('data-dirty')).toBe(false);
    });
  });
});

// ---- a file beside the chat (UX wave U6b-1, M2) ------------------------------------------------------------------------
// Its close asks what a main file tab's close asks, by the file's key (`closeGuardOf`), and its answer acts only on the
// tab that asked while it still holds the file (sequence 2); ⌘S and Comment on this line act on the file whose viewer
// holds the keyboard, else on the main tab on screen when it is a file (R4). Over the fake disk, with the panel host as
// C5's region hands it its props and the dialogs mounted as App.tsx mounts them.
describe('a file beside the chat as an editor', () => {
  const LIB = '/r/lib.ts';
  const LIB_ID = `file:${TEST_MACHINE}:${LIB}`;
  const offs: (() => void)[] = [];
  let disk: ReturnType<typeof installDisk>;
  beforeAll(() => import('../viewer/CodeView'));
  beforeEach(() => {
    resetPanelStores();
    resetKeptOpens();
    useViewer.getState().reset();
    useFiles.getState().reset();
    useEditorDialog.setState({ open: null });
    disk = installDisk({ [APP]: 'const a = 1;\n', [LIB]: 'export const b = 2;\n' });
    offs.push(registerPanelTool(filesTool), registerEditor(), connectSideFiles(sideFilesViewer), connectCodeEvents());
  });
  afterEach(() => {
    cleanup();
    offs.splice(0).forEach((off) => off());
    resetKeptOpens();
  });

  const sideTabs = () => (useLayout.getState().panelBySession.get(A)?.tabs ?? []).filter((tab) => tab.toolId === 'files');
  const sideEditor = () => {
    const element = document.querySelector<HTMLElement>('[data-files-tab] .cm-editor');
    return element ? EditorView.findFromDOM(element) : null;
  };
  const mainEditor = () => EditorView.findFromDOM(document.querySelector<HTMLElement>('[data-main-file] .cm-editor')!)!;
  const typeIn = (target: EditorView, text: string) => act(() => target.dispatch({ changes: { from: 0, insert: text }, userEvent: 'input.type', annotations: isolateHistory.of('full') }));
  const closeSide = (tabId: string) => panelHost.closeTab(tabId);
  const docOf = (key: string) => existingViewState(key)?.docOf?.() ?? useViewer.getState().entries.get(key)?.text;

  // app.ts beside A's chat (kept, so a later open adds beside it), edited when `dirty`; lib.ts as a main tab when `main`.
  async function openBeside({ dirty, main = false }: { dirty: boolean; main?: boolean }) {
    act(() => void openFile(A, APP, null, { keep: true }));
    if (main) act(() => void openFile(A, LIB, null, { main: true }));
    render(
      <>
        <TestHost />
        {main ? <div data-main-file><FileViewer tab={fileTab(LIB)} /></div> : null}
        <textarea aria-label="composer" />
        <EditorDialogs />
      </>,
    );
    await waitFor(() => expect(sideEditor()?.state.facet(EditorView.editable)).toBe(true));
    if (main) await waitFor(() => expect(mainEditor().state.facet(EditorView.editable)).toBe(true));
    if (dirty) {
      typeIn(sideEditor()!, '// mine\n');
      await waitFor(() => expect(entry().dirty).toBe(true));
    }
    const [tab] = sideTabs();
    return tab.id;
  }

  describe('its close (L4; sequence 2)', () => {
    it('closes a clean side tab at once, without the sheet', async () => {
      const tabId = await openBeside({ dirty: false });
      await act(() => closeSide(tabId));
      expect(sideTabs()).toEqual([]);
      expect(sheet()).toBeNull();
    });

    it('asks as a main file tab asks: Cancel keeps it with its edit, Don’t save closes it, the disk unchanged and no main tab made', async () => {
      const tabId = await openBeside({ dirty: true });
      let closing = closeSide(tabId);
      const asked = await screen.findByRole('dialog', { name: 'Save changes to app.ts?' });
      expect(sheet()!.getAttribute('data-editor-close')).toBe(ID);
      fireEvent.click(within(asked).getByRole('button', { name: 'Cancel' }));
      await act(() => closing);
      expect(sideTabs().map((tab) => tab.id)).toEqual([tabId]);
      expect(entry().dirty).toBe(true);

      closing = closeSide(tabId);
      fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Don’t save' }));
      expect(await act(() => closing)).toBe(true);
      expect(sideTabs()).toEqual([]);
      expect(tabOpen()).toBe(false); // the answer let it go: no main tab keeps it
      expect(disk.files[APP]).toBe('const a = 1;\n');
      expect(disk.callsOf('files.write')).toHaveLength(0);
    });

    it('saves and closes on Save; a save that finds the file changed keeps the tab, now in the merge view', async () => {
      const tabId = await openBeside({ dirty: true });
      disk.files[APP] = 'const a = 2;\n'; // no event: the save finds it
      let closing = closeSide(tabId);
      fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save' }));
      await act(() => closing);
      expect(sideTabs().map((tab) => tab.id)).toEqual([tabId]);
      expect(entry().theirs?.view).toBe('merge');

      // in the merge view the close is vetoed and the tab comes into view, nothing written
      act(() => void openFile(A, LIB, null, { keep: true }));
      expect(surfaceTabs(useLayout.getState(), A).map((tab) => tab.id)).not.toContain(tabId);
      const writes = disk.callsOf('files.write').length;
      closing = closeSide(tabId);
      await act(() => closing);
      expect(sheet()).toBeNull();
      expect(surfaceTabs(useLayout.getState(), A).map((tab) => tab.id)).toContain(tabId);
      expect(disk.callsOf('files.write')).toHaveLength(writes);

      act(() => useViewer.getState().keepMine(ID)); // the disk's version adopted as the baseline, the edit standing
      closing = closeSide(tabId);
      fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save' }));
      expect(await act(() => closing)).toBe(true);
      expect(disk.files[APP]).toBe('// mine\nconst a = 1;\n');
      expect(sideTabs().map((tab) => tab.id)).not.toContain(tabId);
    });

    // Sequence 2: the tab that asked is gone while the question is open and a main tab holds the file (a tab being closed
    // is refused every move, so nothing the person does leaves this); the answer then changes nothing.
    it.each(['Don’t save', 'Save'])('with the question held open while another tab comes to hold the file and this one goes, “%s” changes nothing: the main tab keeps the edit', async (answer) => {
      const tabId = await openBeside({ dirty: true });
      const closing = closeSide(tabId);
      const asked = await screen.findByRole('dialog');
      act(() => {
        useLayout.getState().openTab({ kind: 'file', path: APP, line: null, appSessionId: A, machine: TEST_MACHINE });
        useLayout.getState().updatePanelTabs(A, (refs) => refs.filter((ref) => ref.id !== tabId));
      });
      fireEvent.click(within(asked).getByRole('button', { name: answer }));
      await act(() => closing);
      expect(tabOpen()).toBe(true);
      expect(sideTabs()).toEqual([]);
      expect(entry().dirty).toBe(true);
      expect(docOf(ID)).toBe('// mine\nconst a = 1;\n');
      expect(disk.callsOf('files.write')).toHaveLength(0);
      expect(disk.files[APP]).toBe('const a = 1;\n');
    });

    it('a conflict that lands while the question is open: Save writes nothing more, the tab stays and comes into view', async () => {
      const tabId = await openBeside({ dirty: true });
      disk.files[APP] = 'const a = 2;\n'; // another writer, unseen by the tab: the held write answers a conflict
      const write = disk.hold('files.write');
      const saving = useViewer.getState().save(ID);
      await waitFor(() => expect(entry().saving).toBe(true));
      const closing = closeSide(tabId);
      const asked = await screen.findByRole('dialog');
      await act(async () => write.release());
      expect(await saving).toBe('conflict');
      expect(entry().theirs?.view).toBe('merge');
      act(() => void openFile(A, LIB, null, { keep: true }));
      expect(surfaceTabs(useLayout.getState(), A).map((tab) => tab.id)).not.toContain(tabId);
      fireEvent.click(within(asked).getByRole('button', { name: 'Save' }));
      await act(() => closing);
      expect(sideTabs().map((tab) => tab.id)).toContain(tabId);
      expect(surfaceTabs(useLayout.getState(), A).map((tab) => tab.id)).toContain(tabId);
      expect(disk.callsOf('files.write')).toHaveLength(1);
      expect(disk.files[APP]).toBe('const a = 2;\n');
      expect(entry()).toMatchObject({ dirty: true, theirs: { view: 'merge' } });
    });

    it('a question never answered keeps the tab', async () => {
      const tabId = await openBeside({ dirty: true });
      void closeSide(tabId);
      await screen.findByRole('dialog');
      expect(sideTabs().map((tab) => tab.id)).toEqual([tabId]);
      expect(entry().dirty).toBe(true);
    });
  });

  describe('⌘S and Comment on this line (R4)', () => {
    it('saves the side file while the keyboard is in it, and not the main file tab on screen', async () => {
      await openBeside({ dirty: true, main: true });
      typeIn(mainEditor(), '// main\n');
      await waitFor(() => expect(useViewer.getState().entries.get(LIB_ID)?.dirty).toBe(true));
      expect(activeTab(useLayout.getState().main)?.id).toBe(LIB_ID);
      act(() => sideEditor()!.contentDOM.focus());
      runAction('file.save');
      await waitFor(() => expect(disk.files[APP]).toBe('// mine\nconst a = 1;\n'));
      expect(disk.callsOf('files.write').map((call) => call.path)).toEqual([APP]);
      expect(useViewer.getState().entries.get(LIB_ID)?.dirty).toBe(true);
    });

    it('with the keyboard elsewhere saves the main file tab on screen, as today, and leaves the side file unsaved', async () => {
      await openBeside({ dirty: true, main: true });
      typeIn(mainEditor(), '// main\n');
      await waitFor(() => expect(useViewer.getState().entries.get(LIB_ID)?.dirty).toBe(true));
      act(() => screen.getByRole('textbox', { name: 'composer' }).focus());
      runAction('file.save');
      await waitFor(() => expect(disk.files[LIB]).toBe('// main\nexport const b = 2;\n'));
      expect(disk.callsOf('files.write').map((call) => call.path)).toEqual([LIB]);
      expect(entry().dirty).toBe(true);
    });

    it('with a session’s tab in front and the keyboard in the composer saves nothing, and the side file stays unsaved', async () => {
      await openBeside({ dirty: true });
      expect(activeTab(useLayout.getState().main)?.kind).toBe('session');
      act(() => screen.getByRole('textbox', { name: 'composer' }).focus());
      runAction('file.save');
      expect(disk.callsOf('files.write')).toHaveLength(0);
      expect(entry()).toMatchObject({ dirty: true, saving: false });
    });

    // UX wave U7b (§N): the side column is not on screen behind a page, so its file holds no keyboard there.
    it('behind a page saves nothing, the keyboard left in the side file; after Back the same key saves it', async () => {
      await openBeside({ dirty: true });
      act(() => sideEditor()!.contentDOM.focus());
      act(() => useLayout.getState().openDestination({ kind: 'projects' }));
      runAction('file.save');
      expect(disk.callsOf('files.write')).toHaveLength(0);
      act(() => useLayout.getState().closeDestination());
      act(() => sideEditor()!.contentDOM.focus());
      runAction('file.save');
      await waitFor(() => expect(disk.files[APP]).toBe('// mine\nconst a = 1;\n'));
    });

    it('Comment on this line opens the composer on the side file’s cursor line while the keyboard is in it', async () => {
      const composer = vi.fn();
      offs.push(registerCommentComposer(composer));
      await openBeside({ dirty: false });
      act(() => runAction('file.commentLine'));
      expect(composer).not.toHaveBeenCalled(); // the keyboard is not in it, and a session's tab is in front
      act(() => sideEditor()!.contentDOM.focus());
      act(() => runAction('file.commentLine'));
      expect(composer).toHaveBeenCalledExactlyOnceWith({ kind: 'file-line', locator: `${APP}#L1`, label: 'app.ts:1', path: APP, line: 1 }, { appSessionId: A });
    });

    it('focusedFile names the side file that holds the keyboard, else the main file tab on screen, else nothing', async () => {
      await openBeside({ dirty: false, main: true });
      act(() => sideEditor()!.contentDOM.focus());
      expect(focusedFile()).toBe(ID);
      act(() => screen.getByRole('textbox', { name: 'composer' }).focus());
      expect(focusedFile()).toBe(LIB_ID);
      act(() => useLayout.getState().activateTab(`session:${A}`));
      expect(focusedFile()).toBeNull();
    });

    // Session tabs (2026-12-22, Binding 1): a main file tab moved to the right sidebar is still the file the keyboard is in.
    it('saves a file tab moved to the right sidebar while the keyboard is in it, and nothing behind a page', async () => {
      await openBeside({ dirty: false, main: true });
      typeIn(mainEditor(), '// main\n');
      await waitFor(() => expect(useViewer.getState().entries.get(LIB_ID)?.dirty).toBe(true));
      act(() => void useLayout.getState().moveTo(LIB_ID, { place: 'side' }));
      expect(activeTab(useLayout.getState().main)?.kind).toBe('session');
      act(() => mainEditor().contentDOM.focus()); // its view, drawn here by this suite wherever the tab stands
      expect(focusedFile()).toBe(LIB_ID);
      act(() => useLayout.getState().openDestination({ kind: 'projects' }));
      expect(focusedFile()).toBeNull();
      act(() => useLayout.getState().closeDestination());
      act(() => mainEditor().contentDOM.focus());
      runAction('file.save');
      await waitFor(() => expect(disk.files[LIB]).toBe('// main\nexport const b = 2;\n'));
      expect(disk.callsOf('files.write').map((call) => call.path)).toEqual([LIB]);
    });
  });
});

// ---- UX wave U6f (docs/doperpowers/plans/2026-11-15-ux-wave-U6f-outside-file-another-machine.md; R8, B9) ----------------
// A file outside the folders on another machine, beside its session's chat, whose save is on its way (main holds it under
// the link's hold, and nothing the page does withdraws it): the close asks what any save on its way asks, with the guard
// as U6b-1 leaves it, unchanged. Over the fake disk standing for main's adapter, which answers the save when released.
describe('a file outside the folders on another machine, closed while its save is on its way (U6f, R8)', () => {
  const T = addressOf(OTHER_MACHINE, 'app-there' as AppSessionId);
  const OUT = '/elsewhere/notes.txt';
  const OUT_ID = `file:${OTHER_MACHINE}:${OUT}`;
  const offs: (() => void)[] = [];
  let disk: ReturnType<typeof installDisk>;
  beforeAll(() => import('../viewer/CodeView'));
  beforeEach(() => {
    resetPanelStores();
    resetKeptOpens();
    resetRemoteLaneBStore();
    useViewer.getState().reset();
    useFiles.getState().reset();
    useEditorDialog.setState({ open: null });
    overRl2(T);
    useLayout.setState({ ...showing(mainShowing(T)) });
    disk = installDisk({ [OUT]: 'one\n' }, { outside: ['/elsewhere'], names: (appSessionId, path) => appSessionId === 'app-there' && path === OUT });
    offs.push(registerPanelTool(filesTool), registerEditor(), connectSideFiles(sideFilesViewer), connectCodeEvents());
  });
  afterEach(() => {
    cleanup();
    offs.splice(0).forEach((off) => off());
    resetKeptOpens();
    leaveRl2();
  });

  const sideTabs = () => (useLayout.getState().panelBySession.get(T)?.tabs ?? []).filter((tab) => tab.toolId === 'files');
  const outside = () => useViewer.getState().entries.get(OUT_ID)!;
  const sideEditor = () => {
    const element = document.querySelector<HTMLElement>('[data-files-tab] .cm-editor');
    return element ? EditorView.findFromDOM(element) : null;
  };

  async function savingBeside() {
    act(() => void openFile(T, OUT, null, { keep: true }));
    render(
      <>
        <TestHost />
        <EditorDialogs />
      </>,
    );
    await waitFor(() => expect(sideEditor()?.state.facet(EditorView.editable)).toBe(true));
    act(() => sideEditor()!.dispatch({ changes: { from: 0, insert: 'mine ' }, userEvent: 'input.type', annotations: isolateHistory.of('full') }));
    await waitFor(() => expect(outside().dirty).toBe(true));
    const write = disk.hold('files.writeOutside');
    const saving = useViewer.getState().save(OUT_ID);
    await waitFor(() => expect(disk.callsOf('files.writeOutside')).toHaveLength(1));
    expect(outside()).toMatchObject({ saving: true, dirty: true });
    const [tab] = sideTabs();
    return { tabId: tab.id, write, saving };
  }

  it('asks the close question; its Save sends no second save and the tab stays; another session opened then takes nothing of it', async () => {
    const { tabId, write, saving } = await savingBeside();
    const closing = panelHost.closeTab(tabId);
    const asked = await screen.findByRole('dialog', { name: 'Save changes to notes.txt?' });
    fireEvent.click(within(asked).getByRole('button', { name: 'Save' }));
    expect(await act(() => closing)).toBe(false);
    expect(sideTabs().map((tab) => tab.id)).toEqual([tabId]);
    expect(disk.callsOf('files.writeOutside')).toHaveLength(1);
    act(() => useLayout.getState().openSession(A)); // its space is shown; the file is being saved in T's all the same
    expect(sideTabs().map((tab) => tab.id)).toEqual([tabId]);
    expect(outside()).toMatchObject({ saving: true, dirty: true });
    await act(async () => write.release());
    expect(await saving).toBe('ok');
    expect(disk.files[OUT]).toBe('mine one\n');
  });

  it('its Don’t save closes the tab and takes nothing back: the save lands once', async () => {
    const { tabId, write, saving } = await savingBeside();
    const closing = panelHost.closeTab(tabId);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Don’t save' }));
    expect(await act(() => closing)).toBe(true);
    expect(sideTabs()).toEqual([]);
    await act(async () => write.release());
    await act(() => saving);
    expect(disk.callsOf('files.writeOutside')).toHaveLength(1);
    expect(disk.files[OUT]).toBe('mine one\n');
  });

  it('its Cancel keeps the tab and its edits', async () => {
    const { tabId, write } = await savingBeside();
    const closing = panelHost.closeTab(tabId);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(await act(() => closing)).toBe(false);
    expect(sideTabs().map((tab) => tab.id)).toEqual([tabId]);
    expect(outside().dirty).toBe(true);
    await act(async () => write.release());
  });
});
