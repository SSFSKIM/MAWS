// The return address of a working file opened from a recorded turn edit (working-file.ts): its recorded line is a one-time
// jump, taken when the viewer shows the tab's own location, never from an earlier one the tab was left at.
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { LAYOUT_DEFAULTS, type TabRef } from '@shared/ipc/schema/layout';
import { at, TEST_MACHINE } from '../../../../../../test/support/machine';
import { useLayout } from '../../../stores/layout';
import { installDisk } from '../../../test-support/code-disk';
import { FileViewer } from '../viewer/FileViewer';
import { useViewer } from '../viewer/viewer-store';
import type { ReviewFile } from './review-model';
import { createReviewUi, type ReviewUi } from './view-state';
import { openWorkingFile } from './working-file';
import { showing } from '../../../test-support/spaces';

// Review's open places a tab through the layout, which these tests drive by rendering the tab themselves.
vi.mock('../open-file', async (original) => ({
  ...(await original<typeof import('../open-file')>()),
  prepareFileOpen: (_session: unknown, path: string) => ({ path, open: () => ({ surface: 'main', tabId: 'any' }) }),
}));

const MAIN = 'app-wf' as AppSessionId;
const SESSION = at(MAIN);
const PATH = '/r/app.ts';
const ID = `file:${TEST_MACHINE}:${PATH}`;
const entry = () => useViewer.getState().entries.get(ID);
const tab = (line: number | null): Extract<TabRef, { kind: 'file' }> => ({ id: ID, kind: 'file', path: PATH, line, appSessionId: SESSION, machine: TEST_MACHINE, pinned: false });

const ui: ReviewUi = { ...createReviewUi({ session: SESSION, directory: '/r' }).getState(), scope: 'turn', turnId: 't1' as ReviewUi['turnId'] };
const file: ReviewFile = { path: PATH, displayPath: 'app.ts', oldPath: null, openPath: PATH, kind: 'modified', added: 1, removed: 0, hunks: null, blocks: [], header: null };
const HUNK = '@@ -1,1 +2,1 @@\n+recorded';

function show(line: number | null) {
  const view = render(<FileViewer tab={tab(line)} />);
  return { ...view, at: (next: number | null) => view.rerender(<FileViewer tab={tab(next)} />) };
}
const codeText = () => document.querySelector('.cm-content')?.textContent ?? null;

// CodeMirror can consume a jump before the next assertion. Record transitions, not just the final state.
function observeJumps() {
  const jumps: number[] = [];
  onTestFinished(useViewer.subscribe((state, previous) => {
    const jump = state.entries.get(ID)?.pendingJump;
    if (jump != null && jump !== previous.entries.get(ID)?.pendingJump) jumps.push(jump);
  }));
  return jumps;
}

beforeEach(() => {
  useViewer.getState().reset();
  useLayout.setState({ ...showing(LAYOUT_DEFAULTS.main), hydrated: true });
});
afterEach(() => {
  cleanup();
  useViewer.getState().reset();
  vi.restoreAllMocks();
});

describe('a recorded edit opened over an earlier explicit line', () => {
  it('jumps once to the edit when the tab moves to no line, and not again on a refresh', async () => {
    const disk = installDisk({ [PATH]: 'title\nrecorded\nend\n' });
    const view = show(1);
    await waitFor(() => expect(codeText()).toContain('recorded'));
    expect(entry()?.line).toBe(1);
    // Review's open and the tab's new location land in one commit, before the viewer applies it.
    const jumps = observeJumps();
    act(() => {
      openWorkingFile(SESSION, undefined, ui, file, HUNK);
      view.at(null);
    });
    await waitFor(() => expect(entry()?.line).toBeNull());
    await waitFor(() => expect(jumps).toEqual([2]));
    await waitFor(() => expect(entry()?.pendingJump).toBeNull()); // the code view landed on it
    // a later refresh of the same working file does not jump again
    disk.files[PATH] = 'title\nrecorded\nend\nmore\n';
    act(() => useViewer.getState().applyChanged({ appSessionId: SESSION, path: PATH, kind: 'changed' }));
    await waitFor(() => expect(codeText()).toContain('more'));
    expect(jumps).toEqual([2]);
  });

  it('does not take a newer explicit location', async () => {
    installDisk({ [PATH]: 'title\nrecorded\nend\n' });
    const view = show(1);
    await waitFor(() => expect(codeText()).toContain('recorded'));
    const jumps = observeJumps();
    act(() => {
      openWorkingFile(SESSION, undefined, ui, file, HUNK);
      view.at(3); // somebody opened the file at line 3 in the same turn
    });
    await waitFor(() => expect(entry()?.line).toBe(3));
    view.at(null);
    await waitFor(() => expect(entry()?.line).toBeNull());
    expect(jumps).not.toContain(2); // nothing left behind to fire on a later plain open
  });

  it('does not jump into a buffer with unsaved edits', async () => {
    installDisk({ [PATH]: 'title\nrecorded\nend\n' });
    const view = show(1);
    await waitFor(() => expect(entry()?.editable).toBe(true));
    act(() => useViewer.getState().setDirty(ID, true));
    const jumps = observeJumps();
    act(() => {
      openWorkingFile(SESSION, undefined, ui, file, HUNK);
      view.at(null);
    });
    await waitFor(() => expect(entry()?.line).toBeNull());
    expect(jumps).not.toContain(2);
  });
});
