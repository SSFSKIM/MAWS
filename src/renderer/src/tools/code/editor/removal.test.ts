// A file's edits when what it is read and saved through is about to go (session tabs, 2026-12-22, Binding 2): its session,
// removed by the person, or the folder it is in.
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { tabId } from '@shared/ipc/schema/layout';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../../../test/support/machine';
import { discardChat } from '../../../keymap/actions-runtime';
import { registerPanelTool } from '../../../panel/host';
import { askBeforeRemoval, letGo } from '../../../shell/removal';
import { useLayout } from '../../../stores/layout';
import { useSessions } from '../../../stores/sessions';
import { heldTabs, HOME } from '../../../stores/spaces';
import { installDisk } from '../../../test-support/code-disk';
import { A, B, resetPanelStores } from '../../../test-support/panel';
import { filesTool } from '../files/FilesTool';
import { connectSideFiles } from '../files/tabs';
import { openFile, resetKeptOpens } from '../open-file';
import { useViewer } from '../viewer/viewer-store';
import { useEditorDialog, type CloseChoice } from './EditorDialogs';
import { askFilesUnder, registerEditor, sideFilesViewer } from './register';

const APP = '/r/app.ts';
const LIB = '/r/tree/lib.ts';
const KEY = (path: string) => tabId({ kind: 'file', path, line: null, appSessionId: null, machine: TEST_MACHINE });
const dirty = (path: string) => useViewer.getState().entries.get(KEY(path))?.dirty;
const inHome = () => heldTabs(useLayout.getState()).filter(({ space }) => space === HOME).map(({ tab }) => tab.id);
const remove = (session: AppSessionId) => act(() => useLayout.getState().dropSession(session));

const offs: (() => void)[] = [];
let disk: ReturnType<typeof installDisk>;
beforeEach(() => {
  resetPanelStores();
  resetKeptOpens();
  useViewer.getState().reset();
  useEditorDialog.setState({ open: null });
  disk = installDisk({ [APP]: 'const a = 1;\n', [LIB]: 'const b = 2;\n' });
  offs.push(registerPanelTool(filesTool), registerEditor(), connectSideFiles(sideFilesViewer));
});
afterEach(() => {
  offs.splice(0).forEach((off) => off());
  useViewer.getState().reset();
  vi.restoreAllMocks();
});

// `path` open in the session's space with an edit in it, in the main area or beside the chat.
async function edited(session: AppSessionId, path: string, main: boolean): Promise<void> {
  act(() => void openFile(session, path, null, { main, keep: true }));
  act(() => useViewer.getState().mount(KEY(path), { appSessionId: session, path, line: null })());
  await waitFor(() => expect(useViewer.getState().entries.get(KEY(path))?.status).toBe('ready'));
  act(() => useViewer.getState().setDirty(KEY(path), true));
}
async function answer(path: string, choice: CloseChoice): Promise<void> {
  await waitFor(() => expect(useEditorDialog.getState().open).toMatchObject({ kind: 'close', tabId: KEY(path) }));
  const { open } = useEditorDialog.getState();
  act(() => open?.kind === 'close' && open.answer(choice));
}
// The fake document has no view, so the save is the store's own word: written, or not.
const saves = () => vi.fn(async (key: string) => (useViewer.getState().setDirty(key, false), 'ok' as const));

describe('a session the person removes', () => {
  it.each([true, false])('asks about its unsaved file though its space is not shown (in the main area: %s); Cancel keeps the session', async (main) => {
    await edited(A, APP, main);
    act(() => useLayout.getState().goTo(B));
    const asked = askBeforeRemoval(A);
    await answer(APP, 'cancel');
    expect(await asked).toBeNull();
    expect(dirty(APP)).toBe(true);
  });

  it('Save writes it while the session is still there, and nothing goes to the home space', async () => {
    const save = saves();
    const { save: own } = useViewer.getState();
    act(() => useViewer.setState({ save }));
    try {
      await edited(A, APP, true);
      const asked = askBeforeRemoval(A);
      await answer(APP, 'save');
      const removal = await asked;
      expect(save).toHaveBeenCalledExactlyOnceWith(KEY(APP));
      remove(A);
      removal!.end();
      expect(inHome()).toEqual([]);
    } finally {
      act(() => useViewer.setState({ save: own }));
    }
  });

  it('Don’t save lets the edits go with the session; each file is asked about, and one Cancel keeps all of them', async () => {
    await edited(A, APP, true);
    await edited(A, LIB, false);
    const refused = askBeforeRemoval(A);
    await answer(APP, 'discard');
    await answer(LIB, 'cancel');
    expect(await refused).toBeNull();
    expect([dirty(APP), dirty(LIB)]).toEqual([true, true]);
    expect(letGo(A, KEY(APP)), 'the session stays, so what was let go for its removal counts as unsaved again').toBe(false);
    const asked = askBeforeRemoval(A);
    await answer(APP, 'discard');
    await answer(LIB, 'discard');
    const removal = await asked;
    remove(A);
    removal!.end();
    expect(inHome()).toEqual([]);
    expect([dirty(APP), dirty(LIB)]).toEqual([undefined, undefined]);
  });

  it('asks nothing about a file another session’s space shows, which keeps its edits and saves it from now on', async () => {
    await edited(A, APP, true);
    act(() => void openFile(B, APP, null, { keep: true }));
    const removal = await askBeforeRemoval(A);
    expect(useEditorDialog.getState().open).toBeNull();
    remove(A);
    removal!.end();
    expect(inHome()).toEqual([]);
    expect(useViewer.getState().entries.get(KEY(APP))).toMatchObject({ appSessionId: B, dirty: true });
  });

  it('a file it leaves to another session’s space follows its changes on disk there', async () => {
    await edited(A, APP, true);
    act(() => void openFile(B, APP, null, { keep: true }));
    const removal = await askBeforeRemoval(A);
    remove(A);
    removal!.end();
    act(() => useViewer.getState().setDirty(KEY(APP), false)); // saved
    const calls = disk.calls.length;
    act(() => void useViewer.getState().mount(KEY(APP), { appSessionId: B, path: APP, line: null })); // B's space shown
    const watched = () => disk.calls.slice(calls).some(({ name, input }) => name === 'files.watch' && (input as { path?: string }).path === '/r');
    await waitFor(() => expect(watched(), 'its folder watched for B').toBe(true));
    await waitFor(() => expect(useViewer.getState().entries.get(KEY(APP))).toMatchObject({ status: 'ready', pending: 0 }));
    disk.files[APP] = 'const a = 2;\n';
    act(() => useViewer.getState().applyChanged({ appSessionId: B, path: APP, kind: 'changed' } as never));
    await waitFor(() => expect(useViewer.getState().entries.get(KEY(APP))?.text).toBe('const a = 2;\n'));
  });

  it('asks about a file that only an archived session shows besides, where nobody would look for the text', async () => {
    await edited(B, APP, true);
    act(() => void openFile(A, APP, null, { keep: true }));
    act(() => useSessions.setState({ records: new Map([[A, { archived: true } as never]]) }));
    try {
      const asked = askBeforeRemoval(B);
      await answer(APP, 'cancel');
      expect(await asked).toBeNull();
    } finally {
      act(() => useSessions.setState({ records: new Map() }));
    }
  });
});

describe('an unstarted chat the person discards', () => {
  it('asks once about the unsaved file beside it: Cancel keeps the chat, and Don’t save takes the edits with it', async () => {
    await edited(A, APP, false);
    const kept = discardChat(A);
    await answer(APP, 'cancel');
    expect(await kept).toBe(false);
    expect(dirty(APP)).toBe(true);
    const gone = discardChat(A);
    await answer(APP, 'discard');
    expect(await gone).toBe(true);
    expect(useEditorDialog.getState().open).toBeNull();
    expect(inHome()).toEqual([]);
  });
});

describe('a folder about to go', () => {
  it('asks about each unsaved file in it, on its machine, and says whether one was saved', async () => {
    await edited(A, APP, true);
    await edited(A, LIB, true);
    expect(await askFilesUnder(OTHER_MACHINE, ['/r/tree'])).toBe('go');
    expect(await askFilesUnder(TEST_MACHINE, ['/r/tr'])).toBe('go');
    const kept = askFilesUnder(TEST_MACHINE, ['/r/tree']);
    await answer(LIB, 'cancel');
    expect(await kept).toBe('stay');
    const let_ = askFilesUnder(TEST_MACHINE, ['/r/tree']);
    await answer(LIB, 'discard');
    expect(await let_).toBe('go');
    const { save: own } = useViewer.getState();
    act(() => useViewer.setState({ save: saves() }));
    try {
      const saved = askFilesUnder(TEST_MACHINE, ['/r/tree']);
      await answer(LIB, 'save');
      expect(await saved).toBe('saved');
    } finally {
      act(() => useViewer.setState({ save: own }));
    }
    expect(dirty(APP)).toBe(true);
  });
});
