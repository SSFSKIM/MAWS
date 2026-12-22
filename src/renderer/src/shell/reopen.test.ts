// Reopen closed tab (session tabs, 2026-12-22, Binding 1): a file has one view in a space, so the tab that comes back takes
// the file from the one that shows it meanwhile, with what is typed in it.
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { tabId } from '@shared/ipc/schema/layout';
import { TEST_MACHINE } from '../../../../test/support/machine';
import { registerPanelTool } from '../panel/host';
import { useLayout } from '../stores/layout';
import { installDisk } from '../test-support/code-disk';
import { A, resetPanelStores } from '../test-support/panel';
import { sideFilesViewer } from '../tools/code/editor/register';
import { filesTool } from '../tools/code/files/FilesTool';
import { connectSideFiles, heldFiles } from '../tools/code/files/tabs';
import { openFile, resetKeptOpens } from '../tools/code/open-file';
import { useViewer } from '../tools/code/viewer/viewer-store';
import { reopenTab } from './reopen';

const APP = '/r/app.ts';
const KEY = tabId({ kind: 'file', path: APP, line: null, appSessionId: null, machine: TEST_MACHINE });
const layout = () => useLayout.getState();
const views = () => heldFiles(layout()).filter((held) => held.key === KEY).map((held) => held.tabId);

const offs: (() => void)[] = [];
beforeEach(() => {
  resetPanelStores();
  resetKeptOpens();
  useViewer.getState().reset();
  installDisk({ [APP]: 'const a = 1;\n' });
  layout().goTo(A);
  offs.push(registerPanelTool(filesTool), connectSideFiles(sideFilesViewer));
});
afterEach(() => {
  offs.splice(0).forEach((off) => off());
  useViewer.getState().reset();
});

// The file's document in the window, no view of it mounted, with an edit in it
async function typed() {
  act(() => useViewer.getState().mount(KEY, { appSessionId: A, path: APP, line: null })());
  await waitFor(() => expect(useViewer.getState().entries.get(KEY)?.status).toBe('ready'));
  act(() => useViewer.getState().setDirty(KEY, true));
  return useViewer.getState().entries.get(KEY)!;
}

describe('a file tab reopened while another tab of the space shows the file', () => {
  it.each([true, false])('takes the edited document over, never let go of between the two tabs (the closed one in the main area: %s)', async (inMain) => {
    act(() => void openFile(A, APP, null, { main: inMain, keep: true }));
    const [closed] = views();
    act(() => (inMain ? layout().closeTab(closed!) : layout().removeTools(new Set([closed!]), A)));
    act(() => void openFile(A, APP, null, { main: !inMain, keep: true }));
    expect(views()).toHaveLength(1);
    expect(views()).not.toEqual([closed]);
    expect((await typed()).dirty).toBe(true);
    const counted: number[] = [];
    const off = useViewer.subscribe((state) => void counted.push(state.entries.size));
    act(() => reopenTab());
    off();
    expect(views()).toEqual([closed]);
    expect(useViewer.getState().entries.get(KEY)?.dirty).toBe(true);
    expect(counted).not.toContain(0);
  });
});
