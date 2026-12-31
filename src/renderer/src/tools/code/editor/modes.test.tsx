// The code view's merge, conflict and comment modes (E5 execution document, M3): the merge view over the disk's version
// with its chunk controls and the bar's count, git's conflict blocks drawn and resolved, and the comment gutter producing
// X10's file-line anchor.
import { getChunks, getOriginalDoc } from '@codemirror/merge';
import { isolateHistory } from '@codemirror/commands';
import { EditorView } from '@codemirror/view';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { LAYOUT_DEFAULTS, type TabRef } from '@shared/ipc/schema/layout';
import { at, TEST_MACHINE } from '../../../../../../test/support/machine';
import { connectCodeEvents } from '../../../ipc/events';
import { useLayout } from '../../../stores/layout';
import { fakeHash, installDisk, type DiskFile } from '../../../test-support/code-disk';
import { commentOnCursorLine, registerCommentComposer } from '../anchor/anchor';
import { useFiles } from '../files/store';
import { openFile } from '../open-file';
import { FileViewer } from '../viewer/FileViewer';
import { useViewer } from '../viewer/viewer-store';
import { showing } from '../../../test-support/spaces';
import '../viewer/CodeView'; // a lazy chunk: loaded with the file, which no limit times (test/support/dom-settled-setup.ts)

// P5 O6 M2: the page's id is an address and its file tabs name their machine; the fake disk (main) is told MAIN_A.
const MAIN_A = 'app-a' as AppSessionId;
const A = at(MAIN_A);
const FILE = (path: string) => `file:${TEST_MACHINE}:${path}`;
const MiB = 1024 * 1024;
const APP = '/r/app.ts';
const MERGE = '/r/conflicts/merge.ts';

const fileTab = (path: string): Extract<TabRef, { kind: 'file' }> => ({ id: FILE(path), kind: 'file', path, line: null, appSessionId: A, machine: TEST_MACHINE, pinned: false });
const entry = (path = APP) => useViewer.getState().entries.get(FILE(path))!;
const view = () => EditorView.findFromDOM(document.querySelector('.cm-editor') as HTMLElement)!;
const doc = () => view().state.doc.toString();
const lines = (...texts: string[]) => texts.map((text) => `${text}\n`).join('');
const numbered = (count: number, edit: Record<number, string> = {}) => lines(...Array.from({ length: count }, (_, i) => edit[i + 1] ?? `line ${i + 1}`));
const bar = () => document.querySelector<HTMLElement>('[data-editor-controls]');
// A line's comment mark, by its label (CodeMirror hides its gutters from the accessibility tree, so not by role).
const mark = (line: number) => document.querySelector<HTMLElement>(`.cm-comment-mark[aria-label="Comment on line ${line}"]`)!;

// The owner's edit: one undoable step.
const replaceLine = (n: number, text: string) =>
  act(() => {
    const line = view().state.doc.line(n);
    view().dispatch({ changes: { from: line.from, to: line.to, insert: text }, userEvent: 'input.type', annotations: isolateHistory.of('full') });
  });

describe('editor modes', () => {
  const offs: (() => void)[] = [];
  beforeEach(() => {
    useViewer.getState().reset();
    useFiles.getState().reset();
    useLayout.setState({ ...showing(LAYOUT_DEFAULTS.main, A), hydrated: true });
  });
  afterEach(() => {
    cleanup();
    offs.splice(0).forEach((off) => off());
  });

  async function open(files: Record<string, DiskFile>, path = APP, { editable = true } = {}) {
    const disk = installDisk(files);
    offs.push(connectCodeEvents());
    openFile(A, path, null, { main: true });
    const shown = render(<FileViewer tab={fileTab(path)} />);
    await waitFor(() => expect(entry(path)?.status).toBe('ready'));
    if (editable) await waitFor(() => expect(view()?.state.facet(EditorView.editable)).toBe(true));
    else await waitFor(() => expect(document.querySelector('.cm-content')).not.toBeNull());
    return { disk, shown };
  }

  // app.ts edited on line 2 while the disk changed line 8, the change seen and compared: two chunks in the merge view.
  async function merging() {
    const opened = await open({ [APP]: numbered(10) });
    replaceLine(2, 'mine 2');
    await waitFor(() => expect(entry().dirty).toBe(true));
    opened.disk.files[APP] = numbered(10, { 8: 'theirs 8' });
    act(() => opened.disk.emit('files.changed', { appSessionId: MAIN_A, path: APP, kind: 'changed' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Compare' }));
    await waitFor(() => expect(document.querySelectorAll('.cm-deletedChunk')).toHaveLength(2));
    return opened;
  }
  const chunkControl = (chunk: number, name: 'Keep mine' | 'Take theirs') =>
    within(document.querySelectorAll<HTMLElement>('.cm-deletedChunk')[chunk]).getByRole('button', { name });
  const barButton = (name: string) => within(bar()!).getByRole('button', { name });

  describe('code view editing', () => {
    it('takes theirs for one chunk and keeps mine for the other, and Save writes the resolution against theirs’ hash', async () => {
      const { disk } = await merging();
      fireEvent.click(chunkControl(1, 'Take theirs'));
      await waitFor(() => expect(within(bar()!).getByText('1 change')).toBeTruthy());
      expect(doc()).toBe(numbered(10, { 2: 'mine 2', 8: 'theirs 8' }));
      expect(getChunks(view().state)?.chunks).toHaveLength(1);
      fireEvent.click(chunkControl(0, 'Keep mine'));
      await waitFor(() => expect(within(bar()!).getByText('0 changes')).toBeTruthy());
      expect(doc()).toBe(numbered(10, { 2: 'mine 2', 8: 'theirs 8' })); // keeping mine changes no line
      fireEvent.click(barButton('Save'));
      await waitFor(() => expect(disk.files[APP]).toBe(numbered(10, { 2: 'mine 2', 8: 'theirs 8' })));
      expect(disk.callsOf('files.write').at(-1)?.expectedHash).toBe(fakeHash(numbered(10, { 8: 'theirs 8' })));
      await waitFor(() => expect(entry()).toMatchObject({ theirs: null, dirty: false }));
      expect(document.querySelector('.cm-deletedChunk')).toBeNull();
      expect(getChunks(view().state)).toBeNull();
      expect(document.querySelector('.cm-editor')?.classList.contains('cm-merge-b')).toBe(false);
      expect(bar()).toBeNull();
    });

    // E5 M4 (M3's review): a disk version the watcher never reported is still never overwritten by a resolution.
    it('answers a save from the merge view with conflict when the disk moved on unseen, keeping the resolution and taking the newer version as the original', async () => {
      const { disk } = await merging();
      fireEvent.click(chunkControl(1, 'Take theirs'));
      await waitFor(() => expect(within(bar()!).getByText('1 change')).toBeTruthy());
      const resolution = numbered(10, { 2: 'mine 2', 8: 'theirs 8' });
      expect(doc()).toBe(resolution);
      const third = numbered(10, { 8: 'theirs 8', 10: 'third 10' });
      disk.files[APP] = third; // no files.changed: the watcher missed it
      fireEvent.click(barButton('Save'));
      await waitFor(() => expect(getOriginalDoc(view().state).toString()).toBe(third));
      const write = disk.callsOf('files.write').at(-1)!;
      expect(write.expectedHash).toBe(fakeHash(numbered(10, { 8: 'theirs 8' }))); // the version the merge view showed
      expect(disk.files[APP]).toBe(third); // nothing written over it
      expect(doc()).toBe(resolution);
      expect(entry()).toMatchObject({ saving: false, saveError: null, dirty: true, theirs: { view: 'merge', text: third, hash: fakeHash(third) } });
      expect(document.querySelector('.cm-editor')?.classList.contains('cm-merge-b')).toBe(true);
    });

    it('keeps the merge view’s resolution across a hidden tab', async () => {
      const { shown } = await merging();
      fireEvent.click(chunkControl(0, 'Keep mine')); // changes only the original
      await waitFor(() => expect(getChunks(view().state)?.chunks).toHaveLength(1));
      shown.rerender(<div />);
      shown.rerender(<FileViewer tab={fileTab(APP)} />);
      await waitFor(() => expect(document.querySelectorAll('.cm-deletedChunk')).toHaveLength(1));
      expect(getChunks(view().state)?.chunks).toHaveLength(1);
      expect(within(bar()!).getByText('1 change')).toBeTruthy();
      // the controls drawn again act on the tab's new view (UX wave U6b-1, the Mac run's second failure)
      fireEvent.click(chunkControl(0, 'Take theirs'));
      await waitFor(() => expect(within(bar()!).getByText('0 changes')).toBeTruthy());
      expect(doc()).toBe(numbered(10, { 2: 'mine 2', 8: 'theirs 8' })); // mine kept on line 2, theirs taken on line 8
    });

    const CONFLICTED = lines('first', '<<<<<<< HEAD', 'mine', '||||||| base', 'base', '=======', 'theirs', '>>>>>>> feature', 'last');

    it('resolves a block from its action: no marker left, the counter gone, and Save writes it', async () => {
      const { disk } = await open({ [MERGE]: CONFLICTED }, MERGE);
      await waitFor(() => expect(bar()?.textContent).toContain('1 conflict'));
      fireEvent.click(await screen.findByRole('button', { name: 'Accept both' }));
      await waitFor(() => expect(doc()).toBe(lines('first', 'mine', 'theirs', 'last')));
      expect(document.querySelector('.cm-conflict-actions')).toBeNull();
      expect(document.querySelector('[data-conflicts]')).toBeNull();
      await waitFor(() => expect(entry(MERGE).dirty).toBe(true));
      fireEvent.click(barButton('Save'));
      await waitFor(() => expect(disk.files[MERGE]).toBe(lines('first', 'mine', 'theirs', 'last')));
    });

    it('steps through the blocks from the bar, and saves a document with blocks left as it is', async () => {
      const two = lines('top', '<<<<<<< HEAD', 'a', '=======', 'b', '>>>>>>> one', 'middle', '<<<<<<< HEAD', 'c', '=======', 'd', '>>>>>>> two');
      const { disk } = await open({ [MERGE]: two }, MERGE);
      await waitFor(() => expect(bar()?.textContent).toContain('2 conflicts'));
      const starts = [2, 8].map((n) => view().state.doc.line(n).from);
      fireEvent.click(barButton('Next conflict'));
      expect(view().state.selection.main.head).toBe(starts[0]);
      fireEvent.click(barButton('Next conflict'));
      expect(view().state.selection.main.head).toBe(starts[1]);
      fireEvent.click(barButton('Next conflict')); // wraps
      expect(view().state.selection.main.head).toBe(starts[0]);
      fireEvent.click(barButton('Previous conflict')); // wraps back
      expect(view().state.selection.main.head).toBe(starts[1]);
      fireEvent.click(within(document.querySelectorAll<HTMLElement>('.cm-conflict-actions')[1]).getByRole('button', { name: 'Accept theirs' }));
      await waitFor(() => expect(bar()?.textContent).toContain('1 conflict'));
      fireEvent.click(barButton('Save'));
      await waitFor(() => expect(disk.files[MERGE]).toBe(lines('top', '<<<<<<< HEAD', 'a', '=======', 'b', '>>>>>>> one', 'middle', 'd')));
    });

    it('finds a block typed into the document, and draws none over the merge view', async () => {
      const { disk } = await open({ [APP]: numbered(10) });
      act(() => view().dispatch({ changes: { from: 0, insert: lines('<<<<<<< HEAD', 'a', '=======', 'b', '>>>>>>> feature') }, userEvent: 'input.paste' }));
      await waitFor(() => expect(bar()?.textContent).toContain('1 conflict'));
      expect(document.querySelector('.cm-conflict-actions')).not.toBeNull();
      disk.files[APP] = numbered(10, { 8: 'theirs 8' });
      act(() => disk.emit('files.changed', { appSessionId: MAIN_A, path: APP, kind: 'changed' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Compare' }));
      await waitFor(() => expect(document.querySelector('.cm-deletedChunk')).not.toBeNull());
      expect(document.querySelector('.cm-conflict-actions')).toBeNull();
      expect(document.querySelector('.cm-conflict-marker')).toBeNull();
      expect(document.querySelector('[data-conflicts]')).toBeNull();
    });

    it('offers no resolution in a read-only view, whose blocks and comment gutter still show', async () => {
      await open({ '/r/big.log': { text: lines('<<<<<<< HEAD', 'a', '=======', 'b', '>>>>>>> feature'), bytes: 5 * MiB } }, '/r/big.log', { editable: false });
      await waitFor(() => expect(document.querySelector('.cm-conflict-actions')).not.toBeNull());
      const buttons = within(document.querySelector<HTMLElement>('.cm-conflict-actions')!).getAllByRole('button');
      expect(buttons.map((button) => (button as HTMLButtonElement).disabled)).toEqual([true, true, true]);
      await waitFor(() => expect(mark(2)).toBeTruthy());
    });

    it('opens the registered composer with the file-line anchor of the clicked gutter line and the tab’s session, each mark keeping its line as lines are added above it', async () => {
      const composer = vi.fn();
      offs.push(registerCommentComposer(composer));
      await open({ [APP]: numbered(10) });
      const marks = () => document.querySelectorAll<HTMLElement>('.cm-comment-mark');
      expect(marks()).toHaveLength(11); // ten lines and the empty one after the last newline
      fireEvent.click(mark(7));
      expect(composer).toHaveBeenCalledWith({ kind: 'file-line', locator: `${APP}#L7`, label: 'app.ts:7', path: APP, line: 7 }, { appSessionId: A });
      act(() => view().dispatch({ changes: { from: 0, insert: 'new\n' }, userEvent: 'input.type' }));
      await waitFor(() => expect(marks()).toHaveLength(12));
      fireEvent.click(marks()[7]); // the eighth line's, line 7's before
      expect(composer).toHaveBeenLastCalledWith(expect.objectContaining({ line: 8, label: 'app.ts:8' }), { appSessionId: A });
    });

    // E11 (W-C): CodeMirror hides its gutters from assistive technology, so the mark has a keyboard twin, for the
    // cursor's line as it stands at the press (which tab it acts on is register.test.tsx's)
    it('Comment on this line opens the composer for the cursor’s line', async () => {
      const composer = vi.fn();
      offs.push(registerCommentComposer(composer));
      await open({ [APP]: numbered(10) });
      act(() => view().dispatch({ selection: { anchor: view().state.doc.line(5).from + 2 } }));
      commentOnCursorLine(FILE(APP));
      expect(composer).toHaveBeenCalledWith({ kind: 'file-line', locator: `${APP}#L5`, label: 'app.ts:5', path: APP, line: 5 }, { appSessionId: A });
      act(() => view().dispatch({ selection: { anchor: view().state.doc.line(9).to } }));
      commentOnCursorLine(FILE(APP));
      expect(composer).toHaveBeenLastCalledWith(expect.objectContaining({ line: 9 }), { appSessionId: A });
    });
  });
});
