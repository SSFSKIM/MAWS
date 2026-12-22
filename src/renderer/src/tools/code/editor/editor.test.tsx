// The editor (E5 execution document, M2): the editing state machine over a fake main that hashes and compares as the
// service does, with answers held back so the interleavings are exact (`editor state`), and the code view's editing
// half (`code view editing`): editable by kind, the dirty listener, the baseline counter.
import { isolateHistory, undo } from '@codemirror/commands';
import { openSearchPanel } from '@codemirror/search';
import { EditorSelection } from '@codemirror/state';
import { EditorView, keymap, runScopeHandlers } from '@codemirror/view';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { FILES_READ_MAX_LENGTH } from '@shared/ipc/schema/files';
import { effectiveChord } from '@shared/keymap/actions';
import { formatChord } from '@shared/keymap/chord';
import { LAYOUT_DEFAULTS, type TabRef } from '@shared/ipc/schema/layout';
import { at, TEST_MACHINE } from '../../../../../../test/support/machine';
import { connectCodeEvents } from '../../../ipc/events';
import { useLayout } from '../../../stores/layout';
import { allTabs } from '../../../stores/layout-model';
import { fakeHash, installDisk, type DiskFile, type DiskOptions } from '../../../test-support/code-disk';
import { useFiles } from '../files/store';
import { connectSideFiles } from '../files/tabs';
import { openFile } from '../open-file';
import { FileViewer } from '../viewer/FileViewer';
import { useViewer, VIEWER_ENTRIES_MAX } from '../viewer/viewer-store';
import { sideFilesViewer } from './register';
import { showing } from '../../../test-support/spaces';
import { HOME, stripOfSpace } from '../../../stores/spaces';

// P5 O6 M2: the page's ids are addresses and its file tabs name their machine; the fake disk (main) is asked and
// answers with the bare MAIN_A and MAIN_B.
const MAIN_A = 'app-a' as AppSessionId;
const MAIN_B = 'app-b' as AppSessionId;
const A = at(MAIN_A);
const B = at(MAIN_B);
const FILE = (path: string) => `file:${TEST_MACHINE}:${path}`;
const MiB = 1024 * 1024;
const APP = '/r/app.ts';

const fileTab = (path: string, appSessionId: AppSessionId = A): Extract<TabRef, { kind: 'file' }> => ({ id: FILE(path), kind: 'file', path, line: null, appSessionId, machine: TEST_MACHINE, pinned: false });
const entry = (path = APP) => useViewer.getState().entries.get(FILE(path))!;
const viewer = () => document.querySelector('[data-file-viewer]')!;
const view = () => EditorView.findFromDOM(document.querySelector('.cm-editor') as HTMLElement)!;
const doc = () => view().state.doc.toString();
const saveButton = () => screen.queryByRole('button', { name: 'Save' });
const theirsNotice = () => document.querySelector('[data-theirs-notice]')?.textContent ?? null;

// The owner's edit: one undoable step each, as typing apart in time would be.
const type = (text: string, at = 0) => act(() => view().dispatch({ changes: { from: at, insert: text }, userEvent: 'input.type', annotations: isolateHistory.of('full') }));
const replaceAll = (text: string) => act(() => view().dispatch({ changes: { from: 0, to: view().state.doc.length, insert: text }, userEvent: 'input.paste', annotations: isolateHistory.of('full') }));
const undoOnce = () => act(() => void undo(view()));
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));
// The selection's ranges (board 973: several), each one's anchor and head as a line (1-based) and a column (characters
// from the line's start), and `main` the main range's index.
type Place = [line: number, column: number];
const offsetOf = ([line, column]: Place) => view().state.doc.line(line).from + column;
const placeOf = (offset: number): Place => {
  const line = view().state.doc.lineAt(offset);
  return [line.number, offset - line.from];
};
const placeSelection = (ranges: [anchor: Place, head: Place][], main: number) =>
  act(() => view().dispatch({ selection: EditorSelection.create(ranges.map(([anchor, head]) => EditorSelection.range(offsetOf(anchor), offsetOf(head))), main) }));
const selections = () => {
  const { selection } = view().state;
  return { ranges: selection.ranges.map((range) => [placeOf(range.anchor), placeOf(range.head)]), main: selection.mainIndex };
};

describe('editor', () => {
  const offs: (() => void)[] = [];
  // CodeView's chunk loaded once up front, so no case's first wait pays for it.
  beforeAll(() => import('../viewer/CodeView'));
  beforeEach(() => {
    useViewer.getState().reset();
    useFiles.getState().reset();
    useLayout.setState({ ...showing(LAYOUT_DEFAULTS.main, A), hydrated: true });
  });
  afterEach(() => {
    cleanup();
    offs.splice(0).forEach((off) => off());
  });

  // A file tab over the fake disk, its main's events connected, its editor loaded and editable.
  async function open(files: Record<string, DiskFile>, path = APP, options?: DiskOptions) {
    const disk = installDisk(files, options);
    offs.push(connectCodeEvents());
    openFile(A, path, null, { main: true }); // the layout holds the tab, so a remount finds its entry
    const shown = render(<FileViewer tab={fileTab(path)} />);
    await waitFor(() => expect(entry(path)?.editable).toBe(true));
    await waitFor(() => expect(view().state.facet(EditorView.editable)).toBe(true));
    return { disk, shown };
  }
  const changed = (disk: ReturnType<typeof installDisk>, path = APP) => act(() => disk.emit('files.changed', { appSessionId: MAIN_A, path, kind: 'changed' }));

  describe('code view editing', () => {
    it('reads every chunk with its hash and edits a complete text, read-only until it is', async () => {
      const text = `${'const line = 1; '.repeat(63)}\n`.repeat(1040); // past one chunk
      expect(text.length).toBeGreaterThan(MiB);
      const disk = installDisk({ [APP]: text });
      disk.hold('files.read').release(); // the first chunk answers at once
      const rest = disk.hold('files.read');
      render(<FileViewer tab={fileTab(APP)} />);
      await waitFor(() => expect(entry()?.status).toBe('ready'));
      await waitFor(() => expect(document.querySelector('.cm-content')?.getAttribute('title')).toBe('Read-only until the file has loaded'));
      expect(view().state.facet(EditorView.editable)).toBe(false);
      expect(viewer().getAttribute('data-editable')).toBe('false');
      rest.release();
      await waitFor(() => expect(entry().editable).toBe(true));
      await waitFor(() => expect(view().state.facet(EditorView.editable)).toBe(true));
      expect(document.querySelector('.cm-content')?.hasAttribute('title')).toBe(false);
      expect(viewer().getAttribute('data-editable')).toBe('true');
      expect(disk.callsOf('files.read').map((input) => [input.offset, input.hash])).toEqual([
        [0, true],
        [MiB, true],
      ]);
      expect(entry().hash).toBe(fakeHash(text));
    });

    it('ends a load read-only when a continuation answers another hash, even with zero bytes (the file shrank)', async () => {
      const text = `${'const line = 1; '.repeat(63)}\n`.repeat(1040); // past one chunk
      const disk = installDisk({ [APP]: text });
      const first = disk.hold('files.read'); // answered with the whole file as it is when the call arrives
      render(<FileViewer tab={fileTab(APP)} />);
      await waitFor(() => expect(disk.callsOf('files.read')).toHaveLength(1));
      disk.files[APP] = 'x\n'; // shrunk before the continuation: it answers zero bytes with the new file's hash
      await act(async () => first.release());
      await waitFor(() => expect(disk.callsOf('files.read')).toHaveLength(2));
      await settle();
      expect(disk.callsOf('files.read')[1]).toMatchObject({ offset: MiB, hash: true });
      expect(entry()).toMatchObject({ status: 'ready', hash: null, editable: false, complete: false, text: text.slice(0, MiB) });
      await waitFor(() => expect(document.querySelector('.cm-content')?.getAttribute('title')).toBe('Read-only until the file has loaded'));
      expect(view().state.facet(EditorView.editable)).toBe(false);
    });

    it('keeps a head and a lossy decode read-only, each with its reason as the content’s title', async () => {
      installDisk({ '/r/big.log': { text: 'log line\n', bytes: 5 * MiB }, '/r/latin1.txt': { text: 'caf�\n', bytes: 5, utf8: false } });
      const head = render(<FileViewer tab={fileTab('/r/big.log')} />);
      await waitFor(() => expect(document.querySelector('.cm-content')?.getAttribute('title')).toBe('Read-only: the file is larger than the editor’s cap'));
      expect(entry('/r/big.log').editable).toBe(false);
      head.unmount();
      render(<FileViewer tab={fileTab('/r/latin1.txt')} />);
      await waitFor(() => expect(document.querySelector('.cm-content')?.getAttribute('title')).toBe('Read-only: the file is not UTF-8'));
      expect(entry('/r/latin1.txt')).toMatchObject({ editable: false, complete: true });
      expect(view().state.facet(EditorView.editable)).toBe(false);
    });

    it('keeps a text read-only when main says its bytes are not UTF-8, even when the decode is as long as the file', async () => {
      // `a f0 9f 92 \n`: the truncated sequence decodes to U+FFFD, three bytes as the three it replaced
      installDisk({ '/r/cut.txt': { text: 'a\uFFFD\n', bytes: 5, utf8: false } });
      render(<FileViewer tab={fileTab('/r/cut.txt')} />);
      await waitFor(() => expect(document.querySelector('.cm-content')?.getAttribute('title')).toBe('Read-only: the file is not UTF-8'));
      expect(entry('/r/cut.txt')).toMatchObject({ editable: false, complete: true, bytes: 5 });
      expect(view().state.facet(EditorView.editable)).toBe(false);
    });

    it('marks the viewer dirty on an edit and clean again when the edit is undone', async () => {
      await open({ [APP]: 'const a = 1;\n' });
      expect(saveButton()).toBeNull();
      type('// typed\n');
      await waitFor(() => expect(entry().dirty).toBe(true));
      expect(viewer().getAttribute('data-dirty')).toBe('true');
      expect(saveButton()).not.toBeNull();
      undoOnce();
      await waitFor(() => expect(entry().dirty).toBe(false));
      expect(viewer().getAttribute('data-dirty')).toBe('false');
      expect(saveButton()).toBeNull();
    });

    // Whole-branch review: a replacement of everything maps a cursor to 0, so a followed tab's next keystrokes would
    // land at line 1, unseen. Board 973: placing carets leaves the document clean, so every range keeps its ends' lines
    // and columns, and the main one stays main.
    it('keeps every range’s lines and columns when a change load replaces a clean document, clamped to a shorter one', async () => {
      const { disk } = await open({ [APP]: 'line 1\nline 2\nline 3 here\nline 4\n' });
      placeSelection([[[1, 0], [1, 4]], [[3, 4], [3, 4]]], 1); // a range on line 1, the main caret on line 3
      disk.files[APP] = 'one\ntwo\nthree is longer\nfour\n';
      changed(disk);
      await waitFor(() => expect(doc()).toBe('one\ntwo\nthree is longer\nfour\n'));
      expect(selections()).toEqual({ ranges: [[[1, 0], [1, 3]], [[3, 4], [3, 4]]], main: 1 });
      expect(entry().dirty).toBe(false);
      disk.files[APP] = 'a\nbc'; // two lines: the caret goes to the last line, its column to that line's end
      changed(disk);
      await waitFor(() => expect(doc()).toBe('a\nbc'));
      expect(selections()).toEqual({ ranges: [[[1, 0], [1, 1]], [[2, 2], [2, 2]]], main: 1 });
    });

    it('keeps every caret’s line and column across Reload', async () => {
      const { disk } = await open({ [APP]: 'line 1\nline 2\nline 3 here\n' });
      type('// mine\n');
      placeSelection([[[1, 2], [1, 2]], [[3, 4], [3, 4]]], 1); // board 973: two carets, the second the main one
      disk.files[APP] = 'one\ntwo\nthree is longer\n';
      changed(disk);
      fireEvent.click(await screen.findByRole('button', { name: 'Reload' }));
      await waitFor(() => expect(doc()).toBe('one\ntwo\nthree is longer\n'));
      expect(selections()).toEqual({ ranges: [[[1, 2], [1, 2]], [[3, 4], [3, 4]]], main: 1 });
      expect(entry().dirty).toBe(false);
    });

    // UX wave U6b-5a (docs/doperpowers/plans/2026-11-17-ux-wave-U6b-5-rest-of-keyboard.md, M3, decision 17; B8): ⌘[ and ⌘]
    // are Back and Forward, so the editor binds neither and the page leaves them to the menu; Tab and ⇧Tab still indent
    it('binds neither Mod-[ nor Mod-] in an editable file, and Tab and ⇧Tab still indent', async () => {
      await open({ [APP]: 'const a = 1;\n' });
      const keys = view().state.facet(keymap).flat().flatMap((binding) => [binding.key, binding.mac, binding.win, binding.linux]);
      expect(keys).not.toContain('Mod-[');
      expect(keys).not.toContain('Mod-]');
      expect(keys).toContain('Mod-/'); // the control: the same search finds the rest of CodeMirror's default keymap
      const press = (shiftKey: boolean) => act(() => void runScopeHandlers(view(), new KeyboardEvent('keydown', { key: 'Tab', shiftKey }), 'editor'));
      press(false);
      expect(doc()).not.toBe('const a = 1;\n');
      expect(doc().trimStart()).toBe('const a = 1;\n');
      press(true);
      expect(doc()).toBe('const a = 1;\n');
    });

    it('edits markdown in Source, keeping the buffer and the mark across Rendered', async () => {
      installDisk({ '/r/README.md': '# Title\n' });
      render(<FileViewer tab={fileTab('/r/README.md')} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Source' }));
      await waitFor(() => expect(view().state.facet(EditorView.editable)).toBe(true));
      await waitFor(() => expect(doc()).toBe('# Title\n'));
      undoOnce(); // a fresh view's first text is no step to undo
      expect(doc()).toBe('# Title\n');
      type('Intro\n', '# Title\n'.length);
      await waitFor(() => expect(entry('/r/README.md').dirty).toBe(true));
      fireEvent.click(screen.getByRole('button', { name: 'Rendered' }));
      expect(await screen.findByRole('heading', { name: 'Title' })).toBeTruthy();
      expect(viewer().getAttribute('data-editable')).toBe('false'); // the rendered view has no editor
      expect(entry('/r/README.md').dirty).toBe(true);
      fireEvent.click(screen.getByRole('button', { name: 'Source' }));
      await waitFor(() => expect(doc()).toBe('# Title\nIntro\n'));
    });
  });

  describe('editor state', () => {
    it('saves the document against the baseline’s hash, and its own write’s event lands nothing', async () => {
      const { disk } = await open({ [APP]: 'const a = 1;\n' });
      type('// typed\n');
      await waitFor(() => expect(saveButton()).not.toBeNull());
      fireEvent.click(saveButton()!);
      await waitFor(() => expect(entry().dirty).toBe(false));
      expect(disk.callsOf('files.write')).toEqual([{ appSessionId: MAIN_A, path: APP, content: '// typed\nconst a = 1;\n', expectedHash: fakeHash('const a = 1;\n') }]);
      expect(disk.files[APP]).toBe('// typed\nconst a = 1;\n');
      expect(entry()).toMatchObject({ text: '// typed\nconst a = 1;\n', hash: fakeHash('// typed\nconst a = 1;\n'), saving: false, theirs: null });
      expect(saveButton()).toBeNull();
      const epoch = entry().epoch;
      changed(disk); // the watcher reports the own write
      await waitFor(() => expect(disk.callsOf('files.read')).toHaveLength(2));
      await settle();
      expect(entry()).toMatchObject({ updated: 0, epoch, theirs: null });
      expect(document.querySelector('[data-updated]')).toBeNull();
    });

    it('offers Reload, Keep mine and Compare for a change on disk under unsaved edits; Reload takes the disk’s text', async () => {
      const { disk } = await open({ [APP]: 'const a = 1;\n' });
      type('// mine\n');
      disk.files[APP] = 'const a = 2;\n';
      changed(disk);
      await waitFor(() => expect(theirsNotice()).toBe('Changed on disk'));
      expect(viewer().getAttribute('data-theirs')).toBe('notice');
      expect(screen.getByRole('button', { name: 'Keep mine' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Compare' })).toBeTruthy();
      expect(doc()).toBe('// mine\nconst a = 1;\n');
      fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
      await waitFor(() => expect(doc()).toBe('const a = 2;\n'));
      expect(entry()).toMatchObject({ dirty: false, theirs: null, text: 'const a = 2;\n', hash: fakeHash('const a = 2;\n'), updated: 0 });
      expect(theirsNotice()).toBeNull();
      expect(saveButton()).toBeNull();
      expect(document.querySelector('[data-updated]')).toBeNull(); // the owner's own act
    });

    // E11 W-D (tracker row E5 "change load does not say why disk cannot become theirs")
    it('says in the bar why a change on disk under unsaved edits cannot be theirs, and drops it once the disk is text again', async () => {
      const { disk } = await open({ [APP]: 'const a = 1;\n' });
      type('// mine\n');
      const unusable = () => document.querySelector('[data-disk-unusable]');
      disk.files[APP] = { text: 'log line\n', bytes: 5 * MiB };
      changed(disk);
      await waitFor(() => expect(unusable()?.textContent).toBe('Changed on disk · too large to merge'));
      expect(unusable()?.getAttribute('data-disk-unusable')).toBe('head');
      expect(entry()).toMatchObject({ dirty: true, theirs: null });
      expect(doc()).toBe('// mine\nconst a = 1;\n');
      disk.files[APP] = { text: 'caf�\n', bytes: 5, utf8: false };
      changed(disk);
      await waitFor(() => expect(unusable()?.textContent).toBe('Changed on disk · not UTF-8, can’t merge'));
      disk.files[APP] = 'const a = 2;\n';
      changed(disk);
      await waitFor(() => expect(theirsNotice()).toBe('Changed on disk'));
      expect(unusable()).toBeNull();
    });

    // W-D review I1: a disk version on offer that the disk no longer holds is withdrawn when the disk turns unusable, so
    // the bar says why instead of offering Reload and Keep mine against it.
    it('withdraws an earlier theirs when a later change on disk cannot be theirs, and says why', async () => {
      const { disk } = await open({ [APP]: 'const a = 1;\n' });
      type('// mine\n');
      disk.files[APP] = 'const a = 2;\n';
      changed(disk);
      await waitFor(() => expect(theirsNotice()).toBe('Changed on disk'));
      disk.files[APP] = { text: 'log line\n', bytes: 5 * MiB };
      changed(disk);
      await waitFor(() => expect(document.querySelector('[data-disk-unusable]')?.getAttribute('data-disk-unusable')).toBe('head'));
      expect(theirsNotice()).toBeNull();
      expect(screen.queryByRole('button', { name: 'Reload' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Keep mine' })).toBeNull();
      expect(entry()).toMatchObject({ dirty: true, theirs: null, diskUnusable: 'head' });
      expect(doc()).toBe('// mine\nconst a = 1;\n');
    });

    it('withdraws an earlier theirs when a save’s conflict read finds the disk unusable, and says why', async () => {
      const { disk } = await open({ [APP]: 'const a = 1;\n' });
      type('// mine\n');
      disk.files[APP] = 'const a = 2;\n';
      changed(disk);
      await waitFor(() => expect(theirsNotice()).toBe('Changed on disk'));
      disk.files[APP] = { text: 'log line\n', bytes: 5 * MiB }; // no event
      fireEvent.click(saveButton()!);
      await waitFor(() => expect(document.querySelector('[data-disk-unusable]')?.getAttribute('data-disk-unusable')).toBe('head'));
      expect(theirsNotice()).toBeNull();
      expect(screen.queryByRole('button', { name: 'Reload' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Keep mine' })).toBeNull();
      expect(entry()).toMatchObject({ dirty: true, saving: false, theirs: null, diskUnusable: 'head' });
      expect(disk.files[APP]).toEqual({ text: 'log line\n', bytes: 5 * MiB }); // nothing written
    });

    it('leaves theirs empty when a change event’s read answers the baseline’s own hash', async () => {
      const { disk } = await open({ [APP]: 'const a = 1;\n' });
      type('// mine\n');
      changed(disk); // spurious: the disk is the baseline
      await waitFor(() => expect(disk.callsOf('files.read')).toHaveLength(2));
      await settle();
      expect(entry()).toMatchObject({ theirs: null, dirty: true });
      expect(theirsNotice()).toBeNull();
    });

    // P4 W2-C (tracker 2026-10-06, E5): the disk back at the baseline holds no theirs any more, so the merge view's save
    // sends the baseline's hash and lands, rather than conflicting once more first
    it('withdraws theirs when the disk returns to the baseline under unsaved edits; the next save lands at once', async () => {
      const { disk } = await open({ [APP]: 'const a = 1;\n' });
      type('// mine\n');
      disk.files[APP] = 'const a = 2;\n';
      changed(disk);
      fireEvent.click(await screen.findByRole('button', { name: 'Compare' }));
      await waitFor(() => expect(entry().theirs?.view).toBe('merge'));
      disk.files[APP] = 'const a = 1;\n'; // undone on disk
      changed(disk);
      await waitFor(() => expect(entry().theirs).toBeNull());
      expect(theirsNotice()).toBeNull();
      expect(entry()).toMatchObject({ dirty: true, hash: fakeHash('const a = 1;\n'), diskUnusable: null });
      expect(doc()).toBe('// mine\nconst a = 1;\n');
      fireEvent.click(saveButton()!);
      await waitFor(() => expect(disk.files[APP]).toBe('// mine\nconst a = 1;\n'));
      expect(disk.callsOf('files.write').map((input) => input.expectedHash)).toEqual([fakeHash('const a = 1;\n')]);
      await waitFor(() => expect(entry()).toMatchObject({ theirs: null, dirty: false, saving: false }));
    });

    it('lands nothing from a save’s conflict read that a newer change read overtook', async () => {
      const { disk } = await open({ [APP]: 'const a = 1;\n' });
      type('// mine\n');
      disk.files[APP] = 'const a = 3;\n'; // no event: the save conflicts and reads the file whole
      const conflictRead = disk.hold('files.read');
      const reads = disk.callsOf('files.read').length;
      fireEvent.click(saveButton()!);
      await waitFor(() => expect(disk.callsOf('files.read')).toHaveLength(reads + 1)); // answered with 3 once released
      disk.files[APP] = 'const a = 1;\n'; // back to the baseline, and its event's read answers first
      changed(disk);
      await waitFor(() => expect(disk.callsOf('files.read')).toHaveLength(reads + 2));
      await settle();
      await act(async () => conflictRead.release());
      await settle();
      expect(entry()).toMatchObject({ theirs: null, saving: false, dirty: true, hash: fakeHash('const a = 1;\n') });
      expect(theirsNotice()).toBeNull();
      fireEvent.click(saveButton()!);
      await waitFor(() => expect(disk.files[APP]).toBe('// mine\nconst a = 1;\n'));
    });

    // the ordering that makes withdrawing theirs safe: a change read issued before a save's conflict read and answered
    // after it (the baseline, read before the disk moved on) is older than the conflict read and lands nothing
    it('lands nothing from a change read older than a save’s conflict read, so the conflict’s theirs stands', async () => {
      const { disk } = await open({ [APP]: 'const a = 1;\n' });
      type('// mine\n');
      const read = disk.hold('files.read');
      changed(disk); // spurious, answered with the baseline once released
      await waitFor(() => expect(disk.callsOf('files.read')).toHaveLength(2));
      disk.files[APP] = 'const a = 3;\n'; // no event yet
      fireEvent.click(saveButton()!);
      await waitFor(() => expect(entry().theirs).toEqual({ text: 'const a = 3;\n', hash: fakeHash('const a = 3;\n'), view: 'merge', real: null }));
      await act(async () => read.release());
      await settle();
      expect(entry()).toMatchObject({ theirs: { hash: fakeHash('const a = 3;\n'), view: 'merge' }, saving: false, dirty: true });
    });

    // the review (P4 W2-C): a conflict answering the theirs already shown reads the disk too, and its read supersedes the
    // loads in flight, so an older read of the baseline cannot withdraw theirs while the disk still holds it
    it('lands nothing from a change read older than a save’s conflict with the theirs already shown', async () => {
      const { disk } = await open({ [APP]: 'const a = 1;\n' });
      type('// mine\n');
      disk.files[APP] = 'const a = 2;\n';
      changed(disk);
      await waitFor(() => expect(entry().theirs).toEqual({ text: 'const a = 2;\n', hash: fakeHash('const a = 2;\n'), view: 'notice', real: null }));
      disk.files[APP] = 'const a = 1;\n'; // back to the baseline: its event's read answers the baseline once released
      const read = disk.hold('files.read');
      const reads = disk.callsOf('files.read').length;
      changed(disk);
      await waitFor(() => expect(disk.callsOf('files.read')).toHaveLength(reads + 1));
      disk.files[APP] = 'const a = 2;\n'; // and theirs again, its event not yet come
      fireEvent.click(saveButton()!);
      await waitFor(() => expect(entry()).toMatchObject({ theirs: { hash: fakeHash('const a = 2;\n'), view: 'merge' }, saving: false }));
      expect(disk.callsOf('files.read')).toHaveLength(reads + 2); // the conflict's own read, answered with theirs
      await act(async () => read.release());
      await settle();
      expect(entry()).toMatchObject({ theirs: { text: 'const a = 2;\n', hash: fakeHash('const a = 2;\n'), view: 'merge' }, dirty: true, hash: fakeHash('const a = 1;\n') });
    });

    // review round 2 (P4 W2-C): a conflict reply can describe an older disk than a change read in flight, so the conflict
    // reads the disk itself rather than taking the theirs shown as current; this read is the newest and says the disk is
    // back at the baseline
    it('withdraws theirs when a save conflicts with the theirs shown but the disk has returned to the baseline meanwhile', async () => {
      const { disk } = await open({ [APP]: 'const a = 1;\n' });
      type('// mine\n');
      disk.files[APP] = 'const a = 2;\n';
      changed(disk);
      await waitFor(() => expect(entry().theirs).toEqual({ text: 'const a = 2;\n', hash: fakeHash('const a = 2;\n'), view: 'notice', real: null }));
      const write = disk.hold('files.write');
      fireEvent.click(saveButton()!); // sent with the baseline's hash: the disk answers conflict(2), held
      await waitFor(() => expect(disk.callsOf('files.write')).toHaveLength(1));
      disk.files[APP] = 'const a = 1;\n'; // back to the baseline; its event's read answers the baseline, held
      const read = disk.hold('files.read');
      const reads = disk.callsOf('files.read').length;
      changed(disk);
      await waitFor(() => expect(disk.callsOf('files.read')).toHaveLength(reads + 1));
      await act(async () => write.release());
      await waitFor(() => expect(entry().saving).toBe(false));
      await act(async () => read.release());
      await settle();
      expect(entry()).toMatchObject({ theirs: null, saving: false, dirty: true, hash: fakeHash('const a = 1;\n') });
      expect(theirsNotice()).toBeNull();
      fireEvent.click(saveButton()!);
      await waitFor(() => expect(disk.files[APP]).toBe('// mine\nconst a = 1;\n'));
      expect(disk.callsOf('files.write').map((input) => input.expectedHash)).toEqual([fakeHash('const a = 1;\n'), fakeHash('const a = 1;\n')]);
    });

    it('reads the disk into the merge view when a save conflicts with the theirs already shown', async () => {
      const { disk } = await open({ [APP]: 'const a = 1;\n' });
      type('// mine\n');
      disk.files[APP] = 'const a = 2;\n';
      changed(disk);
      await waitFor(() => expect(theirsNotice()).toBe('Changed on disk'));
      const reads = disk.callsOf('files.read').length;
      fireEvent.click(saveButton()!);
      await waitFor(() => expect(entry()).toMatchObject({ theirs: { text: 'const a = 2;\n', hash: fakeHash('const a = 2;\n'), view: 'merge' }, saving: false }));
      expect(disk.callsOf('files.read')).toHaveLength(reads + 1);
      expect(disk.callsOf('files.read').at(-1)).toEqual({ appSessionId: MAIN_A, path: APP, offset: 0, length: FILES_READ_MAX_LENGTH, hash: true, named: true });
    });

    // UX wave U6c (Decision Log 15 e): a save's conflict read that answers `named` (the folder left the session's while
    // the save was in flight, and the transcript links the file) makes the entry named and not editable, the document
    // standing, so no later save sends the write the service would refuse. UX wave U6e (W6): that is a daemon of the
    // parent pin's answer, `named` with no `outside`; this build's daemon is the case after these.
    for (const disk2 of ['the baseline', 'another version'] as const) {
      it(`makes the entry named and read-only when a save's conflict read answers named with ${disk2}, the edits standing`, async () => {
        const names = new Set<string>();
        const { disk } = await open({ [APP]: 'const a = 1;\n' }, APP, { names: (_, path) => names.has(path), older: true });
        type('// mine\n');
        placeSelection([[[1, 3], [1, 3]], [[2, 2], [2, 2]]], 1); // board 973: two carets, which read-only leaves one of
        disk.files[APP] = 'const a = 3;\n'; // no event: the save conflicts with 3, its reply held
        const write = disk.hold('files.write');
        fireEvent.click(saveButton()!);
        await waitFor(() => expect(disk.callsOf('files.write')).toHaveLength(1));
        if (disk2 === 'the baseline') disk.files[APP] = 'const a = 1;\n';
        disk.outside.add('/r'); // before the conflict reads the file
        names.add(APP);
        await act(async () => write.release());
        await waitFor(() => expect(entry().saving).toBe(false));
        expect(disk.callsOf('files.read').at(-1)).toMatchObject({ offset: 0, length: FILES_READ_MAX_LENGTH, hash: true, named: true });
        expect(entry()).toMatchObject({ named: true, editable: false, dirty: true });
        expect(entry().theirs).toEqual(disk2 === 'the baseline' ? null : { text: 'const a = 3;\n', hash: fakeHash('const a = 3;\n'), view: 'merge', real: null });
        expect(doc()).toBe('// mine\nconst a = 1;\n');
        await waitFor(() => expect(view().state.facet(EditorView.editable)).toBe(false));
        expect(selections(), 'the main caret alone').toEqual({ ranges: [[[2, 2], [2, 2]]], main: 0 });
        expect(await useViewer.getState().save(FILE(APP))).toBe('noop');
        expect(disk.callsOf('files.write')).toHaveLength(1);
      });
    }

    // UX wave U6e (decision 6): from this build's daemon the same read answers `outside` too: the entry, which had no pin,
    // takes the real path it answers, stays editable, and its next save is the outside save with that pin, never
    // files.write again.
    it('pins the real path a save’s conflict read answers for a file now outside, the edits standing; the next save is files.writeOutside', async () => {
      const names = new Set<string>();
      const { disk } = await open({ [APP]: 'const a = 1;\n' }, APP, { names: (_, path) => names.has(path) });
      type('// mine\n');
      disk.files[APP] = 'const a = 3;\n';
      const write = disk.hold('files.write');
      fireEvent.click(saveButton()!);
      await waitFor(() => expect(disk.callsOf('files.write')).toHaveLength(1));
      disk.outside.add('/r');
      names.add(APP);
      await act(async () => write.release());
      await waitFor(() => expect(entry().saving).toBe(false));
      expect(entry()).toMatchObject({ named: true, pin: APP, locked: null, editable: true, dirty: true });
      expect(entry().theirs).toEqual({ text: 'const a = 3;\n', hash: fakeHash('const a = 3;\n'), view: 'merge', real: APP });
      fireEvent.click(saveButton()!);
      await waitFor(() => expect(disk.files[APP]).toBe('// mine\nconst a = 1;\n'));
      expect(disk.callsOf('files.writeOutside')).toEqual([{ appSessionId: MAIN_A, path: APP, content: '// mine\nconst a = 1;\n', expectedHash: fakeHash('const a = 3;\n'), real: APP }]);
      expect(disk.callsOf('files.write')).toHaveLength(1);
    });

    it('withdraws theirs when a save’s conflict read finds the disk back at the baseline; the next save lands', async () => {
      const { disk } = await open({ [APP]: 'const a = 1;\n' });
      type('// mine\n');
      disk.files[APP] = 'const a = 3;\n'; // no event: the save conflicts with 3, its reply held
      const write = disk.hold('files.write');
      fireEvent.click(saveButton()!);
      await waitFor(() => expect(disk.callsOf('files.write')).toHaveLength(1));
      disk.files[APP] = 'const a = 1;\n'; // back to the baseline before the conflict reads the file
      await act(async () => write.release());
      await waitFor(() => expect(entry().saving).toBe(false));
      expect(entry()).toMatchObject({ theirs: null, dirty: true, hash: fakeHash('const a = 1;\n') }); // not the baseline offered as theirs
      expect(theirsNotice()).toBeNull();
      fireEvent.click(saveButton()!);
      await waitFor(() => expect(disk.files[APP]).toBe('// mine\nconst a = 1;\n'));
      expect(disk.callsOf('files.write')).toHaveLength(2);
    });

    // round 3: the disk an earlier read found unusable is the baseline again by the conflict read, so the bar's "cannot
    // be merged" goes with theirs
    it('drops the bar’s unusable disk when a save’s conflict read finds the disk back at the baseline', async () => {
      const { disk } = await open({ [APP]: 'const a = 1;\n' });
      type('// mine\n');
      disk.files[APP] = { text: 'caf�\n', bytes: 5, utf8: false };
      changed(disk);
      await waitFor(() => expect(entry().diskUnusable).toBe('encoding'));
      const write = disk.hold('files.write'); // the save conflicts with the non-UTF-8 disk, its reply held
      fireEvent.click(saveButton()!);
      await waitFor(() => expect(disk.callsOf('files.write')).toHaveLength(1));
      disk.files[APP] = 'const a = 1;\n'; // back to the baseline, no event: the conflict read is what answers
      await act(async () => write.release());
      await waitFor(() => expect(entry().saving).toBe(false));
      expect(entry()).toMatchObject({ theirs: null, diskUnusable: null, dirty: true, hash: fakeHash('const a = 1;\n') });
      expect(document.querySelector('[data-disk-unusable]')).toBeNull();
    });

    it('lands a change read issued while clean and answered after an edit as theirs, the edit standing', async () => {
      const { disk } = await open({ [APP]: 'const a = 1;\n' });
      disk.files[APP] = 'const a = 2;\n';
      const read = disk.hold('files.read');
      changed(disk);
      await waitFor(() => expect(disk.callsOf('files.read')).toHaveLength(2));
      type('// mine\n');
      await waitFor(() => expect(entry().dirty).toBe(true));
      await act(async () => read.release());
      await waitFor(() => expect(theirsNotice()).toBe('Changed on disk'));
      expect(doc()).toBe('// mine\nconst a = 1;\n');
      expect(entry()).toMatchObject({ text: 'const a = 1;\n', theirs: { text: 'const a = 2;\n', hash: fakeHash('const a = 2;\n'), view: 'notice' }, updated: 0 });
    });

    it('lands nowhere a change read a save outran', async () => {
      const { disk } = await open({ [APP]: 'const a = 1;\n' });
      type('// mine\n');
      const read = disk.hold('files.read');
      changed(disk); // answered with the disk before the write
      await waitFor(() => expect(disk.callsOf('files.read')).toHaveLength(2));
      fireEvent.click(saveButton()!);
      await waitFor(() => expect(entry().hash).toBe(fakeHash('// mine\nconst a = 1;\n')));
      await act(async () => read.release());
      await settle();
      expect(entry()).toMatchObject({ text: '// mine\nconst a = 1;\n', theirs: null, dirty: false, updated: 0 });
      expect(doc()).toBe('// mine\nconst a = 1;\n');
    });

    // `loads` is the e2e's barrier for "my own save's re-read has finished": it moves only once a load is over, whatever
    // the load did, and the viewer root shows it.
    it('counts each completed load on the viewer root: an open load, one that lands nothing, one that lands in theirs', async () => {
      const { disk } = await open({ [APP]: 'const a = 1;\n' });
      const loads = () => viewer().getAttribute('data-loads');
      await waitFor(() => expect(loads()).toBe('1')); // the open load
      expect(entry().loads).toBe(1);

      const epoch = entry().epoch;
      const spurious = disk.hold('files.read'); // the disk is the baseline: this load lands nothing
      changed(disk);
      await waitFor(() => expect(disk.callsOf('files.read')).toHaveLength(2));
      await settle();
      expect(loads()).toBe('1'); // not before it completes
      await act(async () => spurious.release());
      await waitFor(() => expect(loads()).toBe('2'));
      expect(entry()).toMatchObject({ updated: 0, theirs: null, epoch });

      type('// mine\n');
      await waitFor(() => expect(entry().dirty).toBe(true));
      disk.files[APP] = 'const a = 2;\n';
      changed(disk); // lands in theirs
      await waitFor(() => expect(theirsNotice()).toBe('Changed on disk'));
      expect(loads()).toBe('3');
      expect(entry()).toMatchObject({ loads: 3, updated: 0 });
    });

    it('counts a change load a save outran once its read is answered, though it lands nowhere', async () => {
      const { disk } = await open({ [APP]: 'const a = 1;\n' });
      type('// mine\n');
      const read = disk.hold('files.read');
      changed(disk);
      await waitFor(() => expect(disk.callsOf('files.read')).toHaveLength(2));
      fireEvent.click(saveButton()!);
      await waitFor(() => expect(entry().hash).toBe(fakeHash('// mine\nconst a = 1;\n')));
      expect(entry().loads).toBe(1);
      await act(async () => read.release());
      await waitFor(() => expect(entry().loads).toBe(2));
      expect(entry()).toMatchObject({ text: '// mine\nconst a = 1;\n', theirs: null, dirty: false, updated: 0 });
    });

    // One write can raise two events (the file's and its directory's), so two overlapping loads: the older one's answer
    // moves `loads` while the newer is still in flight, and only `pending` back at 0 says every load is over.
    it('keeps a load in flight pending after an older, superseded one completes', async () => {
      const { disk } = await open({ [APP]: 'const a = 1;\n' });
      const attributes = () => [viewer().getAttribute('data-loads'), viewer().getAttribute('data-pending')];
      await waitFor(() => expect(attributes()).toEqual(['1', '0']));
      disk.files[APP] = 'const a = 2;\n';
      const older = disk.hold('files.read');
      changed(disk);
      await waitFor(() => expect(disk.callsOf('files.read')).toHaveLength(2));
      const newer = disk.hold('files.read');
      changed(disk); // supersedes the older load
      await waitFor(() => expect(disk.callsOf('files.read')).toHaveLength(3));
      await waitFor(() => expect(attributes()).toEqual(['1', '2']));

      await act(async () => older.release());
      await waitFor(() => expect(attributes()).toEqual(['2', '1'])); // a completion, and the barrier still unsatisfied
      expect(entry()).toMatchObject({ loads: 2, pending: 1, updated: 0, text: 'const a = 1;\n' });

      await act(async () => newer.release());
      await waitFor(() => expect(attributes()).toEqual(['3', '0']));
      expect(entry()).toMatchObject({ loads: 3, pending: 0, updated: 1, text: 'const a = 2;\n' });
    });

    it('keeps typing done during a save dirty against the content it submitted, which an undo returns to', async () => {
      const { disk } = await open({ [APP]: 'const a = 1;\n' });
      type('A');
      const write = disk.hold('files.write');
      fireEvent.click(saveButton()!);
      await waitFor(() => expect(screen.getByRole('button', { name: 'Saving…' })).toHaveProperty('disabled', true));
      type('B', view().state.doc.length);
      await act(async () => write.release());
      await waitFor(() => expect(entry().saving).toBe(false));
      expect(disk.files[APP]).toBe('Aconst a = 1;\n');
      expect(entry()).toMatchObject({ text: 'Aconst a = 1;\n', dirty: true });
      expect(doc()).toBe('Aconst a = 1;\nB');
      undoOnce();
      await waitFor(() => expect(entry().dirty).toBe(false));
    });

    it('adopts the disk’s text on Keep mine: the old baseline is dirty against it, the disk’s text is clean, the next save wins', async () => {
      const { disk } = await open({ [APP]: 'const a = 1;\n' });
      type('// mine\n');
      disk.files[APP] = 'const a = 2;\n';
      changed(disk);
      await waitFor(() => expect(theirsNotice()).toBe('Changed on disk'));
      fireEvent.click(screen.getByRole('button', { name: 'Keep mine' }));
      await waitFor(() => expect(theirsNotice()).toBeNull());
      expect(entry()).toMatchObject({ text: 'const a = 2;\n', hash: fakeHash('const a = 2;\n'), dirty: true, theirs: null });
      expect(doc()).toBe('// mine\nconst a = 1;\n');
      undoOnce(); // back to the old baseline, which is no longer the disk's
      await waitFor(() => expect(doc()).toBe('const a = 1;\n'));
      expect(entry().dirty).toBe(true);
      replaceAll('const a = 2;\n');
      await waitFor(() => expect(entry().dirty).toBe(false));
      replaceAll('// mine again\n');
      fireEvent.click(await screen.findByRole('button', { name: 'Save' }));
      await waitFor(() => expect(disk.files[APP]).toBe('// mine again\n'));
      expect(disk.callsOf('files.write').at(-1)?.expectedHash).toBe(fakeHash('const a = 2;\n'));
    });

    it('sends the stale hash from the notice (a conflict opening the merge view) and theirs’ hash from the merge view', async () => {
      const { disk } = await open({ [APP]: 'const a = 1;\n' });
      type('// mine\n');
      disk.files[APP] = 'const a = 2;\n';
      changed(disk);
      await waitFor(() => expect(theirsNotice()).toBe('Changed on disk'));
      fireEvent.click(saveButton()!);
      await waitFor(() => expect(theirsNotice()).toBe('Changed on disk'));
      expect(disk.callsOf('files.write')[0].expectedHash).toBe(fakeHash('const a = 1;\n'));
      expect(disk.files[APP]).toBe('const a = 2;\n'); // nothing written
      expect(viewer().getAttribute('data-theirs')).toBe('merge');
      expect(screen.queryByRole('button', { name: 'Compare' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy();
      fireEvent.click(saveButton()!);
      await waitFor(() => expect(disk.files[APP]).toBe('// mine\nconst a = 1;\n'));
      expect(disk.callsOf('files.write')[1].expectedHash).toBe(fakeHash('const a = 2;\n'));
      await waitFor(() => expect(entry()).toMatchObject({ theirs: null, dirty: false }));
    });

    it('turns the notice into the merge view on Compare', async () => {
      const { disk } = await open({ [APP]: 'const a = 1;\n' });
      type('// mine\n');
      disk.files[APP] = 'const a = 2;\n';
      changed(disk);
      fireEvent.click(await screen.findByRole('button', { name: 'Compare' }));
      await waitFor(() => expect(entry().theirs?.view).toBe('merge'));
      expect(theirsNotice()).toBe('Changed on disk');
    });

    // U1c (the architect's ruling on the notice cut at the side panel's width): the reason, in both its forms and where it
    // says why the disk's version cannot be merged, carries nothing that cuts its text, and the controls' row wraps, so in
    // a narrow bar the counter and the buttons move to a further line in their own order rather than squeezing the reason;
    // the row's order is the reading and tab order.
    it('never cuts the reason, in either form or why the disk cannot be merged, and wraps the controls after it in their order', async () => {
      const CUTS = ['truncate', 'overflow-hidden', 'text-ellipsis', 'whitespace-nowrap'];
      const REASON = '[data-theirs-notice], [data-disk-unusable]';
      const row = () => document.querySelector<HTMLElement>('[data-editor-controls]')!;
      const parts = () =>
        Array.from(row().children).filter((part) => !(part as HTMLElement).hidden).map((part) => // a tip's hidden description is no part of the layout
          part.matches(REASON) ? 'reason' : part.querySelector('[data-merge-changes]') ? 'changes' : (part.textContent ?? ''),
        );
      const expectLaidOut = (order: string[]) => {
        const reason = row().querySelector(REASON)!;
        expect(reason.className.split(/\s+/).filter((name) => CUTS.includes(name)), 'what would cut the reason').toEqual([]);
        expect(row().className.split(/\s+/)).toContain('flex-wrap');
        expect(parts()).toEqual(order);
        const moved = Array.from(row().querySelectorAll<HTMLElement>('*')).filter((el) => el.tabIndex > 0 || /(^|\s)order-/.test(el.className));
        expect(moved, 'nothing reordered for the eye or the keyboard').toEqual([]);
      };
      const { disk } = await open({ [APP]: 'const a = 1;\n' });
      type('// mine\n');
      disk.files[APP] = { text: 'caf\uFFFD\n', bytes: 5, utf8: false };
      changed(disk);
      await waitFor(() => expect(document.querySelector('[data-disk-unusable]')?.textContent).toBe('Changed on disk · not UTF-8, can’t merge'));
      expectLaidOut(['reason', 'Save']);
      disk.files[APP] = 'const a = 2;\n';
      changed(disk);
      await waitFor(() => expect(theirsNotice()).toBe('Changed on disk'));
      expectLaidOut(['reason', 'Reload', 'Keep mine', 'Compare', 'Save']);
      fireEvent.click(saveButton()!);
      await waitFor(() => expect(theirsNotice()).toBe('Changed on disk'));
      await waitFor(() => expect(row().querySelector('[data-merge-changes]')).not.toBeNull());
      expectLaidOut(['reason', 'changes', 'Reload', 'Keep mine', 'Save']);
    });

    it('reads the file whole into the merge view when a save conflicts on a change the tab never saw', async () => {
      const { disk } = await open({ [APP]: 'const a = 1;\n' });
      type('// mine\n');
      disk.files[APP] = 'const a = 3;\n'; // no event
      fireEvent.click(saveButton()!);
      await waitFor(() => expect(entry().theirs).toEqual({ text: 'const a = 3;\n', hash: fakeHash('const a = 3;\n'), view: 'merge', real: null }));
      expect(disk.callsOf('files.read').at(-1)).toEqual({ appSessionId: MAIN_A, path: APP, offset: 0, length: FILES_READ_MAX_LENGTH, hash: true, named: true });
      expect(entry().saving).toBe(false);
    });

    // Whole-branch review: a head's hash is discarded, so asking for it costs main a whole-file read and a SHA-256 on
    // every change for nothing.
    it('asks no hash on a change load of a head, and asks again once the file has become code', async () => {
      const BIG = '/r/big.log';
      const disk = installDisk({ [BIG]: { text: 'log line\n', bytes: 5 * MiB } });
      offs.push(connectCodeEvents());
      openFile(A, BIG, null, { main: true });
      render(<FileViewer tab={fileTab(BIG)} />);
      await waitFor(() => expect(entry(BIG)?.kind).toBe('head'));
      expect(disk.callsOf('files.read')[0].hash).toBe(true); // an open load: the kind is undecided
      changed(disk, BIG);
      await waitFor(() => expect(disk.callsOf('files.read')).toHaveLength(2));
      await settle();
      expect(disk.callsOf('files.read')[1]).not.toHaveProperty('hash');
      disk.files[BIG] = 'small now\n';
      changed(disk, BIG);
      await waitFor(() => expect(entry(BIG)).toMatchObject({ kind: 'code', editable: true, hash: fakeHash('small now\n') }));
      expect(disk.callsOf('files.read').slice(2).map((input) => input.hash)).toEqual([undefined, true]);
    });

    it('answers noop to a save while one runs, and to a clean tab', async () => {
      const { disk } = await open({ [APP]: 'const a = 1;\n' });
      expect(await useViewer.getState().save(FILE(APP))).toBe('noop');
      type('x');
      const write = disk.hold('files.write');
      let first!: Promise<string>;
      act(() => void (first = useViewer.getState().save(FILE(APP))));
      expect(await useViewer.getState().save(FILE(APP))).toBe('noop');
      await act(async () => write.release());
      expect(await first).toBe('ok');
      expect(disk.callsOf('files.write')).toHaveLength(1);
    });

    it('keeps a file removed under unsaved edits editable, shows the save’s failure, and clears it on the next edit', async () => {
      const { disk } = await open({ [APP]: 'const a = 1;\n' });
      type('// mine\n');
      delete disk.files[APP];
      act(() => disk.emit('files.changed', { appSessionId: MAIN_A, path: APP, kind: 'removed' }));
      await waitFor(() => expect(entry().removed).toBe(true));
      expect(view().state.facet(EditorView.editable)).toBe(true);
      fireEvent.click(saveButton()!);
      expect((await screen.findByRole('alert')).textContent).toBe(`Could not save: not found: ${APP}`);
      expect(entry()).toMatchObject({ dirty: true, saving: false });
      type('more ');
      await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    });

    it('writes a CRLF file back with its CRLF line breaks', async () => {
      const { disk } = await open({ '/r/win.txt': 'one\r\ntwo\r\n' }, '/r/win.txt');
      type('zero\n'); // CodeMirror's own break, in the editor
      fireEvent.click(await screen.findByRole('button', { name: 'Save' }));
      await waitFor(() => expect(disk.files['/r/win.txt']).toBe('zero\r\none\r\ntwo\r\n'));
      await waitFor(() => expect(entry('/r/win.txt').dirty).toBe(false));
    });

    it('never evicts an idle tab with unsaved edits past the bound, and removes it once the layout drops its tab', async () => {
      const files = Object.fromEntries(Array.from({ length: VIEWER_ENTRIES_MAX + 3 }, (_, i) => [`/r/f${i}.ts`, `${i}\n`]));
      installDisk(files);
      for (let i = 0; i < VIEWER_ENTRIES_MAX + 3; i++) openFile(A, `/r/f${i}.ts`, null, { main: true });
      const first = render(<FileViewer tab={fileTab('/r/f0.ts')} />);
      await waitFor(() => expect(entry('/r/f0.ts')?.editable).toBe(true));
      await waitFor(() => expect(view().state.facet(EditorView.editable)).toBe(true));
      type('// mine\n');
      await waitFor(() => expect(entry('/r/f0.ts').dirty).toBe(true));
      first.unmount();
      for (let i = 1; i < VIEWER_ENTRIES_MAX + 3; i++) render(<FileViewer tab={fileTab(`/r/f${i}.ts`)} />).unmount();
      expect(useViewer.getState().entries.size).toBe(VIEWER_ENTRIES_MAX);
      expect(entry('/r/f0.ts').dirty).toBe(true); // the least recently used, passed over
      act(() => useLayout.getState().closeTab(FILE('/r/f0.ts')));
      expect(useViewer.getState().entries.has(FILE('/r/f0.ts'))).toBe(false);
    });

    // E11 W-D (tracker row E5 "dirty file tab pruned silently"): no path but a guarded close drops a file's edits; its
    // session's removal takes the session's space, and the tab goes to the home space (session tabs, Binding 2)
    it('keeps a dirty file tab, its entry and its document when its session is removed', async () => {
      offs.push(connectSideFiles(sideFilesViewer));
      const { shown } = await open({ [APP]: 'const a = 1;\n' });
      type('// mine\n');
      await waitFor(() => expect(entry().dirty).toBe(true));
      shown.unmount();
      act(() => useLayout.getState().dropSession(A));
      expect(allTabs(stripOfSpace(useLayout.getState(), HOME)!).map((tab) => tab.id)).toEqual([FILE(APP)]);
      expect(entry()).toMatchObject({ dirty: true, text: 'const a = 1;\n' });
      render(<FileViewer tab={fileTab(APP)} />);
      await waitFor(() => expect(doc()).toBe('// mine\nconst a = 1;\n'));
    });

    it('keeps a dirty tab’s document when it is rebound to another session, re-reading under it into theirs', async () => {
      const { disk, shown } = await open({ [APP]: 'const a = 1;\n' });
      type('// mine\n');
      await waitFor(() => expect(entry().dirty).toBe(true));
      disk.files[APP] = 'const a = 2;\n';
      disk.calls.splice(0);
      const read = disk.hold('files.read');
      shown.rerender(<FileViewer tab={fileTab(APP, B)} />);
      await waitFor(() => expect(disk.callsOf('files.read')).toHaveLength(1));
      await settle();
      // while the new session's read is pending: the document and the baseline stand
      expect(entry()).toMatchObject({ appSessionId: B, text: 'const a = 1;\n', hash: fakeHash('const a = 1;\n'), dirty: true, theirs: null });
      expect(doc()).toBe('// mine\nconst a = 1;\n');
      await act(async () => read.release());
      await waitFor(() => expect(theirsNotice()).toBe('Changed on disk'));
      expect(disk.calls.filter((call) => call.name !== 'files.unwatch').map((call) => [call.name, call.input.appSessionId])).toEqual([
        ['files.watch', MAIN_B],
        ['files.read', MAIN_B],
      ]);
      expect(entry()).toMatchObject({ appSessionId: B, text: 'const a = 1;\n', dirty: true, theirs: { text: 'const a = 2;\n', view: 'notice' } });
      expect(doc()).toBe('// mine\nconst a = 1;\n');
    });

    // A dirty tab saving, discarded (its entry goes with the tab) and the same path reopened while the old write's answer
    // is pending: the old answer belongs to the entry that is gone, and lands nowhere on the fresh one, whichever of the
    // two answers arrives first.
    for (const order of ['the old write first', 'the new read first'] as const) {
      it(`lands nowhere a save’s answer for a discarded entry when the path is reopened (${order})`, async () => {
        const { disk, shown } = await open({ [APP]: 'const a = 1;\n' });
        type('// mine\n');
        await waitFor(() => expect(entry().dirty).toBe(true));
        const write = disk.hold('files.write');
        let saved!: Promise<string>;
        act(() => void (saved = useViewer.getState().save(FILE(APP))));
        await waitFor(() => expect(disk.callsOf('files.write')).toHaveLength(1));
        expect(disk.files[APP]).toBe('// mine\nconst a = 1;\n'); // the fake disk writes when the call arrives
        shown.unmount();
        act(() => useLayout.getState().closeTab(FILE(APP))); // Don't save: the entry goes with the tab
        expect(useViewer.getState().entries.has(FILE(APP))).toBe(false);

        const read = disk.hold('files.read');
        openFile(A, APP, null, { main: true });
        render(<FileViewer tab={fileTab(APP)} />);
        await waitFor(() => expect(disk.callsOf('files.read')).toHaveLength(2));
        expect(entry()).toMatchObject({ status: 'loading', saving: false, dirty: false });
        if (order === 'the old write first') {
          await act(async () => write.release());
          const answered = await act(() => saved);
          expect(entry()).toMatchObject({ status: 'loading', text: '', hash: null, baseline: 0, saving: false });
          expect(answered).toBe('noop'); // landed nowhere: the entry it was for is gone
          await act(async () => read.release());
        } else {
          await act(async () => read.release());
          await waitFor(() => expect(entry().status).toBe('ready'));
          await act(async () => write.release());
          await act(() => saved);
        }
        await waitFor(() => expect(entry().editable).toBe(true));
        expect(entry()).toMatchObject({ status: 'ready', text: '// mine\nconst a = 1;\n', hash: fakeHash('// mine\nconst a = 1;\n'), baseline: 0, saving: false, dirty: false, theirs: null });
        await waitFor(() => expect(doc()).toBe('// mine\nconst a = 1;\n'));
        expect(await saved).toBe('noop');
      });
    }

    it('lands nowhere a conflict read for a discarded entry when the path is reopened', async () => {
      const { disk, shown } = await open({ [APP]: 'const a = 1;\n' });
      type('// mine\n');
      await waitFor(() => expect(entry().dirty).toBe(true));
      disk.files[APP] = 'const a = 3;\n'; // no event: the save conflicts and reads the file whole
      const conflictRead = disk.hold('files.read');
      let saved!: Promise<string>;
      act(() => void (saved = useViewer.getState().save(FILE(APP))));
      await waitFor(() => expect(disk.callsOf('files.read').at(-1)?.length).toBe(FILES_READ_MAX_LENGTH));
      shown.unmount();
      act(() => useLayout.getState().closeTab(FILE(APP)));
      openFile(A, APP, null, { main: true });
      render(<FileViewer tab={fileTab(APP)} />);
      await waitFor(() => expect(entry()?.editable).toBe(true));
      await act(async () => conflictRead.release());
      const answered = await act(() => saved);
      expect(entry()).toMatchObject({ text: 'const a = 3;\n', saving: false, dirty: false, theirs: null, saveError: null });
      expect(answered).toBe('noop');
    });
  });

  // The word cut (docs/doperpowers/specs/2026-11-16-word-cut-design.md, M3 task 5)
  describe('the word cut', () => {
    // T338: the Save button's tooltip is its chord alone, a tip the keyboard reaches; none when no chord is bound
    it('Save’s tooltip is the chord alone, shown on focus; no system tooltip', async () => {
      await open({ [APP]: 'const a = 1;\n' });
      type('// mine\n');
      const save = await screen.findByRole('button', { name: 'Save' });
      const chord = formatChord(effectiveChord('file.save', {})!);
      expect(save.hasAttribute('title')).toBe(false);
      act(() => save.focus());
      expect((await screen.findByRole('tooltip')).textContent).toBe(chord);
      expect(screen.getByRole('button', { name: 'Save', description: chord })).toBe(save);
    });

    // T336: the find bar's words as conventional glyphs, each keeping its word as its accessible name and its tooltip
    it('the find bar draws ↓ ↑ Aa .* ab| with their words as names and tips; all, replace and replace all keep their words', async () => {
      await open({ [APP]: 'const a = 1;\n' });
      act(() => void openSearchPanel(view()));
      await waitFor(() => expect(document.querySelector('.cm-search')).not.toBeNull());
      const panel = document.querySelector<HTMLElement>('.cm-search')!;
      const control = (name: string) => panel.querySelector<HTMLElement>(`[name="${name}"]`)!;
      const tipOf = (element: HTMLElement) => (element.closest('label') ?? element).getAttribute('data-find-tip');
      for (const [name, glyph, word] of [
        ['next', '↓', 'Next match'],
        ['prev', '↑', 'Previous match'],
      ] as const) {
        expect(control(name).textContent).toBe(glyph);
        expect(control(name).getAttribute('aria-label')).toBe(word);
        expect(tipOf(control(name))).toBe(word);
      }
      for (const [name, glyph, word] of [
        ['case', 'Aa', 'Match case'],
        ['re', '.*', 'Regular expression'],
        ['word', 'ab|', 'By word'],
      ] as const) {
        const box = control(name);
        expect(box.closest('label')!.textContent).toBe(glyph);
        expect(box.getAttribute('aria-label')).toBe(word);
        expect(tipOf(box)).toBe(word);
        expect(screen.getByRole('checkbox', { name: word })).toBe(box);
      }
      expect(control('select').textContent).toBe('all');
      expect(panel.querySelector('button[name="replace"]')!.textContent).toBe('replace'); // the field shares its name
      expect(control('replaceAll').textContent).toBe('replace all');
      expect(panel.querySelectorAll('[title]')).toHaveLength(0);
    });
  });
});
