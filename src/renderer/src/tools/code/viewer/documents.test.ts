// One document per file in one checkout (RW9 F3, contract X7), and a save's end told as the disk has it: a folder no chat
// has started in and sessions on the same machine, over one path that other folders come to stand at.
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { FOLDER_WRITES_CAPABILITY, FOLDERS_CAPABILITY } from '@shared/ipc/remote-unavailable';
import { FILES_MOVED } from '@shared/ipc/schema/files';
import { addressOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../../../test/support/machine';
import { sayFolder } from '../../../ipc/place';
import { moveFiles } from '../../../sessions/open-folder';
import { requestCloseTab } from '../../../keymap/actions-runtime';
import { folderNotice } from '../../../sessions/folder-words';
import { resetSpawnTargets, useRemoteSpawn, type SpawnTarget } from '../../../sessions/spawn-target';
import { registerPanelTool } from '../../../panel/host';
import { useLayout } from '../../../stores/layout';
import { useMachines } from '../../../stores/machines';
import { useSessions } from '../../../stores/sessions';
import { heldTabs, HOME } from '../../../stores/spaces';
import { fail, installFakeMain, ok } from '../../../test-support/code';
import { fakeHash, leaveRl2, STUDIO } from '../../../test-support/code-disk';
import { A, resetPanelStores } from '../../../test-support/panel';
import { EDITOR_COPY } from '../copy';
import { documentOf, handOverDocuments } from '../files/documents';
import { filesTool } from '../files/FilesTool';
import { useFiles } from '../files/store';
import { openFile } from '../open-file';
import { connectSideFiles, fileKey, inOneChange, shownElsewhere } from '../files/tabs';
import { registerEditor, sideFilesViewer } from '../editor/register';
import { useEditorDialog } from '../editor/EditorDialogs';
import { anotherFolder, useViewer, viewState } from './viewer-store';

const S1 = addressOf(OTHER_MACHINE, 's1') as AppSessionId;
const S2 = addressOf(OTHER_MACHINE, 's2') as AppSessionId;
const PATH = '/r/a.ts';
const KEY = fileKey(OTHER_MACHINE, PATH);
const FOLDER: SpawnTarget = { machine: OTHER_MACHINE, name: 'studio', checkout: '/r', key: null, label: 'r', folder: { path: '/r', id: 'id', binding: 'f1.one' } };

/** Studio: the file at PATH and the word for the checkout it is in now (null: a MAWS with no word). */
const there = { text: 'one\n', checkout: 'c1' as string | null, refuse: null as string | null, unreachable: false, writes: [] as { name: string; input: Record<string, unknown> }[] };
let onWrite: ((name: string, input: Record<string, unknown>) => unknown) | null;
const TOKEN = 'a'.repeat(32);
let frames: { machine: MachineRef; input: Record<string, unknown> }[] = [];
let frameRefused = false;
let onOutcome: () => Promise<ReturnType<typeof ok>>;
const written = (input: Record<string, unknown>) => {
  if (input.checkout !== undefined && input.checkout !== there.checkout) return fail(FILES_MOVED);
  if (input.expectedHash !== fakeHash(there.text)) return ok({ status: 'conflict', hash: fakeHash(there.text) });
  there.text = input.content as string;
  return ok({ status: 'ok', hash: fakeHash(there.text) });
};
const read = () => ({
  mime: 'text/plain', encoding: 'utf8', bytes: there.text.length, offset: 0, length: there.text.length, truncated: false, content: there.text, hash: fakeHash(there.text), utf8: true, version: `${there.checkout}:${there.text}`,
  ...(there.checkout !== null && { checkout: there.checkout }),
});

const offs: (() => void)[] = [];
beforeEach(() => {
  resetPanelStores();
  useFiles.getState().reset();
  useViewer.getState().reset();
  resetSpawnTargets();
  useSessions.setState({ records: new Map() });
  Object.assign(there, { text: 'one\n', checkout: 'c1', refuse: null, unreachable: false, writes: [] });
  onWrite = null;
  frames = [];
  frameRefused = false;
  installFakeMain(async (name, input, target) => {
    const machine = (typeof target === 'string' ? target : (target as { machine?: MachineRef } | undefined)?.machine) ?? TEST_MACHINE;
    if (name.startsWith('folder.') && machine !== OTHER_MACHINE) return fail('a folder asked of this Mac');
    if (name.endsWith('.unwatch') || name === 'files.watch') return ok();
    if (name === 'folder.watch') return ok({ status: 'watching', id: 'id' });
    if (name === 'files.read' || name === 'folder.read') {
      if (there.unreachable) return fail('studio doesn’t answer');
      if (there.refuse !== null && name === 'folder.read') return ok({ status: 'refused', reason: there.refuse });
      return ok({ ...read(), ...((input.path as string).endsWith('.html') && { mime: 'text/html' }), ...(name === 'folder.read' && { status: 'read' }) });
    }
    if (name === 'files.write' || name === 'folder.write') {
      there.writes.push({ name, input });
      if (there.refuse !== null && name === 'folder.write') return ok({ status: 'refused', reason: there.refuse });
      return (onWrite?.(name, input) as ReturnType<typeof ok> | undefined) ?? written(input);
    }
    if (name === 'layout.frameFile') {
      frames.push({ machine, input });
      if (frameRefused) return { ok: false, error: { code: 'internal', message: 'the folder: replaced', issues: { folder: 'replaced' } } } as never;
      return ok({ status: 'ready', token: TOKEN, url: `maws-artifact://${TOKEN}/page.html`, framed: 'html', neighbours: false });
    }
    return name === 'remote.outcome' ? onOutcome() : ok();
  });
  roster([FOLDERS_CAPABILITY, FOLDER_WRITES_CAPABILITY]);
});
afterEach(() => {
  offs.splice(0).forEach((off) => off());
  useViewer.getState().reset();
  resetSpawnTargets();
  leaveRl2();
});

const roster = (capabilities: string[]) => act(() => useMachines.getState().applyRoster([STUDIO(OTHER_MACHINE, { capabilities })]));
const choose = (target: SpawnTarget | null) => act(() => useRemoteSpawn.getState().choose(A, target));
const show = (chat: AppSessionId) => act(() => void offs.push(useViewer.getState().mount(KEY, { appSessionId: chat, path: PATH, line: null })));
const doc = (chat: AppSessionId | null) => documentOf(chat, KEY);
const entry = (chat: AppSessionId | null) => useViewer.getState().entries.get(doc(chat));
const ready = async (chat: AppSessionId) => {
  await waitFor(() => expect(entry(chat)).toMatchObject({ status: 'ready', pending: 0, appSessionId: chat }));
};
const typed = (chat: AppSessionId, text: string) =>
  act(() => {
    viewState(doc(chat)).docOf = () => text;
    useViewer.getState().setDirty(doc(chat), true);
  });
const textOf = (chat: AppSessionId | null) => viewState(doc(chat)).docOf?.();
const save = (chat: AppSessionId) => act(async () => useViewer.getState().save(doc(chat)));
const changed = (chat: AppSessionId) => act(() => useViewer.getState().applyChanged({ appSessionId: chat, path: PATH, kind: 'changed' } as never));

describe('a file in a folder on another machine, before its chat starts', () => {
  it('is saved there, named by the folder, the content and the checkout it was read in', async () => {
    choose(FOLDER);
    show(A);
    await ready(A);
    expect(entry(A)).toMatchObject({ editable: true, checkout: 'c1' });
    typed(A, 'mine\n');
    expect(await save(A)).toBe('ok');
    expect(there.writes).toEqual([{ name: 'folder.write', input: { binding: 'f1.one', path: PATH, content: 'mine\n', expectedHash: fakeHash('one\n'), checkout: 'c1' } }]);
    expect(entry(A)).toMatchObject({ dirty: false, text: 'mine\n', checkout: 'c1' });
  });

  it('says of a refusal what Files says of the folder, and keeps the text', async () => {
    choose(FOLDER);
    show(A);
    await ready(A);
    typed(A, 'mine\n');
    there.refuse = 'replaced';
    expect(await save(A)).toBe('error');
    expect(entry(A)).toMatchObject({ dirty: true, saving: false, saveError: EDITOR_COPY.notSavedFor(folderNotice('replaced', 'studio').title) });
    expect(textOf(A)).toBe('mine\n');
  });

  it('is never saved while the chat is set to another machine: nothing is sent, and the text stays for when it is set back', async () => {
    choose(FOLDER);
    show(A);
    await ready(A);
    typed(A, 'mine\n');
    choose(null); // this Mac
    act(() => useViewer.getState().placeMoved(A));
    expect(entry(A)!.editable).toBe(false);
    expect(await save(A)).toBe('error');
    expect(there.writes).toEqual([]);
    choose(FOLDER);
    act(() => useViewer.getState().placeMoved(A));
    expect(entry(A)).toMatchObject({ editable: true, dirty: true });
    await ready(A);
    expect(await save(A)).toBe('ok');
    expect(there.text).toBe('mine\n');
  });

  it('is read only where that machine’s MAWS can’t save in a folder yet, and editable as soon as it can', async () => {
    roster([FOLDERS_CAPABILITY]);
    choose(FOLDER);
    show(A);
    await ready(A);
    expect(entry(A)!.editable).toBe(false);
    roster([FOLDERS_CAPABILITY, FOLDER_WRITES_CAPABILITY]);
    expect(entry(A)!.editable).toBe(true);
  });
});

it('a page in a folder is framed by the folder, on its machine, and a refusal is the folder’s', async () => {
  const PAGE = fileKey(OTHER_MACHINE, '/r/page.html');
  choose(FOLDER);
  act(() => void offs.push(useViewer.getState().mount(PAGE, { appSessionId: A, path: '/r/page.html', line: null })));
  const page = () => useViewer.getState().entries.get(PAGE);
  await waitFor(() => expect(page()).toMatchObject({ error: null, status: 'ready', frame: { status: 'ready' } }));
  expect(frames).toEqual([{ machine: OTHER_MACHINE, input: { path: '/r/page.html', binding: 'f1.one' } }]);
  frameRefused = true;
  act(() => useViewer.getState().frameFailed(TOKEN));
  act(() => useViewer.getState().openAgain(PAGE));
  await waitFor(() => expect(page()).toMatchObject({ status: 'error', error: folderNotice('replaced', 'studio').title }));
});

describe('one file in a folder and in sessions', () => {
  it('is one document once both read it in one checkout, unsaved text and all, and each saves it as itself', async () => {
    show(S1);
    await ready(S1);
    typed(S1, 'mine\n');
    choose(FOLDER);
    show(A);
    expect(doc(A), 'its own until it is proven').not.toBe(doc(S1));
    await waitFor(() => expect(doc(A)).toBe(doc(S1)));
    show(A); // drawn again on the document it became
    await ready(A);
    expect(textOf(A)).toBe('mine\n');
    expect(await save(A)).toBe('ok');
    expect(there.writes.map((w) => w.name)).toEqual(['folder.write']);
  });

  it('is two where another folder came to stand at the path: neither chat sees or saves the other’s', async () => {
    choose(FOLDER);
    show(A);
    await ready(A);
    typed(A, 'mine\n');
    Object.assign(there, { text: 'theirs\n', checkout: 'c2' });
    show(S1);
    await ready(S1);
    expect(entry(S1)).toMatchObject({ text: 'theirs\n', checkout: 'c2', dirty: false });
    expect([textOf(A), entry(A)!.dirty, entry(A)!.checkout]).toEqual(['mine\n', true, 'c1']);
    typed(S1, 'edited there\n');
    expect(await save(S1)).toBe('ok');
    expect(there.text).toBe('edited there\n');
    expect(textOf(A)).toBe('mine\n');
  });

  it('with no word for the checkout, is one document between two sessions, and never between a session and a folder', async () => {
    there.checkout = null;
    show(S1);
    await ready(S1);
    choose(FOLDER);
    show(A);
    await ready(A);
    expect(doc(A)).not.toBe(doc(S1));
    typed(S1, 'mine\n');
    show(S2);
    await ready(S2);
    expect([doc(S2), textOf(S2)]).toEqual([doc(S1), 'mine\n']);
    expect(entry(A)!.dirty).toBe(false);
  });

  it('a tab that shows no document yet does not let another’s unsaved text go unasked', async () => {
    const open = (chat: AppSessionId) => act(() => useLayout.getState().openTab({ kind: 'file', path: PATH, line: null, appSessionId: chat, machine: OTHER_MACHINE }));
    open(S1);
    show(S1);
    await ready(S1);
    open(S2);
    expect(shownElsewhere(doc(S1), { space: S1, tabId: KEY })).toBe(true); // nothing to lose
    typed(S1, 'mine\n');
    expect(shownElsewhere(doc(S1), { space: S1, tabId: KEY })).toBe(false);
  });
});

describe('unsaved text whose folder was replaced', () => {
  it('is never written into the one that stands there now, the same bytes included, unless the person says so', async () => {
    show(S1);
    await ready(S1);
    typed(S1, 'mine\n');
    there.checkout = 'c2'; // a copy of the folder: the file reads the same
    expect(await save(S1)).toBe('conflict');
    expect(there.text).toBe('one\n');
    expect(entry(S1)).toMatchObject({ dirty: true, saving: false, checkout: 'c1', theirs: { text: 'one\n', view: 'merge', checkout: 'c2' } });
    expect(anotherFolder(entry(S1)!)).toBe(true);
    act(() => useViewer.getState().keepMine(doc(S1)));
    expect(await save(S1)).toBe('ok');
    expect(there.writes.map((w) => w.input.checkout)).toEqual(['c1', 'c2']);
    expect(there.text).toBe('mine\n');
  });

  it('is told of it by a change there, and Reload takes the new folder’s', async () => {
    show(S1);
    await ready(S1);
    typed(S1, 'mine\n');
    Object.assign(there, { text: 'theirs\n', checkout: 'c2' });
    changed(S1);
    await waitFor(() => expect(entry(S1)!.theirs).toMatchObject({ view: 'notice', checkout: 'c2' }));
    act(() => useViewer.getState().reload(doc(S1)));
    expect(entry(S1)).toMatchObject({ text: 'theirs\n', checkout: 'c2', dirty: false });
  });
});

describe('a save whose answer was lost', () => {
  const pending = () => ({ ok: false, error: { code: 'timeout', message: 'studio hasn’t confirmed this yet', issues: { pending: 'op-1' } } }) as never;
  const lost = () => ({ ok: false, error: { code: 'timeout', message: 'MAWS can’t say what became of this', issues: { unknown: 'lost' } } }) as never;

  it('is asked about by its own name, never sent again', async () => {
    let end!: () => void;
    const outcome = new Promise<void>((resolve) => (end = resolve));
    show(S1);
    await ready(S1);
    typed(S1, 'mine\n');
    onWrite = (_name, input) => (written(input), pending());
    onOutcome = async () => (await outcome, ok({ ok: true, value: { status: 'ok', hash: fakeHash('mine\n') } }));
    const saved = act(async () => useViewer.getState().save(doc(S1)));
    await waitFor(() => expect(entry(S1)).toMatchObject({ saving: true, saveError: 'studio hasn’t confirmed this yet' }));
    end();
    expect(await saved).toBe('ok');
    expect(entry(S1)).toMatchObject({ saving: false, saveError: null, dirty: false });
    expect(there.writes).toHaveLength(1);
  });

  it('and an edit taken back to the old text meanwhile stays unsaved, whatever is read before the end is known', async () => {
    let end!: () => void;
    const outcome = new Promise<void>((resolve) => (end = resolve));
    show(S1);
    await ready(S1);
    typed(S1, 'mine\n');
    onWrite = (_name, input) => (written(input), pending());
    onOutcome = async () => (await outcome, ok({ ok: true, value: { status: 'ok', hash: fakeHash('mine\n') } }));
    const saved = act(async () => useViewer.getState().save(doc(S1)));
    await waitFor(() => expect(entry(S1)).toMatchObject({ saving: true, saveError: 'studio hasn’t confirmed this yet' }));
    act(() => {
      viewState(doc(S1)).docOf = () => 'one\n'; // undone: the code view finds the text it was read as
      useViewer.getState().setDirty(doc(S1), false);
    });
    expect(entry(S1)!.dirty).toBe(true);
    changed(S1);
    await waitFor(() => expect(entry(S1)!.pending).toBe(0));
    expect(entry(S1)).toMatchObject({ text: 'one\n', dirty: true });
    end();
    await saved;
    expect(entry(S1)).toMatchObject({ text: 'mine\n', dirty: true, saving: false });
    expect(textOf(S1)).toBe('one\n');
  });

  it('and one taken back while a save failed is unsaved no more', async () => {
    show(S1);
    await ready(S1);
    typed(S1, 'mine\n');
    onWrite = () => {
      viewState(doc(S1)).docOf = () => 'one\n';
      useViewer.getState().setDirty(doc(S1), false);
      return fail('EIO');
    };
    expect(await save(S1)).toBe('error');
    expect(entry(S1)).toMatchObject({ dirty: false, saving: false });
  });

  it('and nobody can say: the file is looked at, and it was saved', async () => {
    show(S1);
    await ready(S1);
    typed(S1, 'mine\n');
    onWrite = (_name, input) => (written(input), lost());
    expect(await save(S1)).toBe('ok');
    expect(entry(S1)).toMatchObject({ text: 'mine\n', dirty: false, saveError: null, saving: false });
    expect(there.writes).toHaveLength(1);
  });

  it('or it wasn’t, which is said with the text kept', async () => {
    show(S1);
    await ready(S1);
    typed(S1, 'mine\n');
    onWrite = lost;
    expect(await save(S1)).toBe('error');
    expect(entry(S1)).toMatchObject({ dirty: true, saveError: EDITOR_COPY.notSaved, saving: false });
    expect(textOf(S1)).toBe('mine\n');
  });

  it('or the machine is away: it says so until the file is read again, and what was typed since is unsaved over it', async () => {
    show(S1);
    await ready(S1);
    typed(S1, 'mine\n');
    onWrite = (_name, input) => (written(input), (there.unreachable = true), lost());
    expect(await save(S1)).toBe('error');
    expect(entry(S1)).toMatchObject({ dirty: true, saveError: 'MAWS can’t say what became of this' });
    typed(S1, 'mine\nand more\n');
    there.unreachable = false;
    onWrite = null;
    changed(S1);
    await waitFor(() => expect(entry(S1)).toMatchObject({ text: 'mine\n', dirty: true, theirs: null, saveError: null }));
    expect(await save(S1)).toBe('ok');
    expect(there.text).toBe('mine\nand more\n');
  });
});

it('Save writes the text it was pressed for, though an earlier save’s end was found first and more was typed meanwhile', async () => {
  show(S1);
  await ready(S1);
  typed(S1, 'first\n');
  onWrite = (_name, input) => (written(input), (there.unreachable = true), { ok: false, error: { code: 'timeout', message: 'nobody can say', issues: { unknown: 'lost' } } } as never);
  expect(await save(S1)).toBe('error');
  there.unreachable = false;
  typed(S1, 'second\n');
  onWrite = (_name, input) => {
    onWrite = null;
    typed(S1, 'third\n'); // as the answer is on its way
    return written(input);
  };
  expect(await save(S1)).toBe('ok');
  expect(there.text).toBe('second\n');
  expect(entry(S1)).toMatchObject({ text: 'second\n', saving: false });
  expect(textOf(S1)).toBe('third\n');
});

describe('unsaved text and the chat it was typed beside', () => {
  const tabOf = (chat: AppSessionId) => act(() => useLayout.getState().openTab({ kind: 'file', path: PATH, line: null, appSessionId: chat, machine: OTHER_MACHINE }));

  it('keeps the chat’s own dirty document when the folder moves and the earlier checkout’s tab is gone', async () => {
    offs.push(connectSideFiles(sideFilesViewer));
    tabOf(S1);
    show(S1);
    await ready(S1);
    typed(S1, 'first edit');
    act(() => offs.pop()!());
    there.checkout = 'c2';
    choose(FOLDER);
    act(() => useLayout.getState().openSession(A));
    tabOf(A);
    show(A);
    await ready(A);
    typed(A, 'keep this');
    expect(doc(A)).not.toBe(KEY);
    act(() => offs.pop()!());
    act(() => {
      useViewer.getState().setDirty(KEY, false);
      useLayout.getState().dropSession(S1);
      useViewer.getState().prune();
      sayFolder(A, FOLDER, { at: 'refused', reason: 'gone' });
    });
    expect(useViewer.getState().entries.has(KEY)).toBe(false);
    act(() => {
      moveFiles(A, '/moved');
      useViewer.getState().prune();
    });
    expect([entry(A)?.dirty, textOf(A)]).toEqual([true, 'keep this']);
    expect(heldTabs(useLayout.getState()).some(({ space, tab }) => space === A && tab.id === KEY)).toBe(true);
  });

  it('goes with the chat into the session it became, which saves it', async () => {
    offs.push(connectSideFiles(sideFilesViewer));
    choose(FOLDER);
    act(() => useLayout.getState().openSession(A));
    tabOf(A);
    show(A);
    await ready(A);
    typed(A, 'mine\n');
    act(() =>
      inOneChange(() => {
        handOverDocuments(A, S1);
        useLayout.getState().handOver(A, S1);
      }),
    );
    expect(heldTabs(useLayout.getState()).filter(({ space }) => space === S1).map(({ tab }) => tab.id)).toContain(KEY);
    show(S1);
    await ready(S1);
    expect(textOf(S1)).toBe('mine\n');
    expect(await save(S1)).toBe('ok');
    expect(there.writes.at(-1)).toEqual({ name: 'files.write', input: { appSessionId: 's1', path: PATH, content: 'mine\n', expectedHash: fakeHash('one\n'), checkout: 'c1' } });
  });

  it('goes with it from behind another tab too, saved before it is shown again', async () => {
    offs.push(connectSideFiles(sideFilesViewer));
    choose(FOLDER);
    act(() => useLayout.getState().openSession(A));
    tabOf(A);
    show(A);
    await ready(A);
    typed(A, 'mine\n');
    act(() => offs.pop()!()); // another tab is in front
    act(() =>
      inOneChange(() => {
        handOverDocuments(A, S1);
        useLayout.getState().handOver(A, S1);
      }),
    );
    choose(null); // the chat that was not started is gone
    expect(await save(S1)).toBe('ok');
    expect(there.writes).toMatchObject([{ name: 'files.write', input: { content: 'mine\n' } }]);
    // and shown again it is read under its session
    show(S1);
    await ready(S1);
    expect(entry(S1)).toMatchObject({ text: 'mine\n', dirty: false });
  });

  it('is kept by the preview that turned out to show it, when its own tab has closed', async () => {
    offs.push(registerPanelTool(filesTool), connectSideFiles(sideFilesViewer));
    act(() => useLayout.getState().openSession(S1));
    tabOf(S1);
    show(S1);
    await ready(S1);
    typed(S1, 'mine\n');
    act(() => useLayout.getState().openSession(S2));
    let tab!: string;
    act(() => void (tab = openFile(S2, PATH)!.tabId));
    const preview = () => (useLayout.getState().panelParams[tab] as { preview?: true }).preview;
    expect(preview()).toBe(true);
    show(S2);
    await waitFor(() => expect(doc(S2)).toBe(doc(S1)));
    expect(preview()).toBeUndefined();
  });

  it('outlives its session in the home space, whichever document it was', async () => {
    offs.push(connectSideFiles(sideFilesViewer));
    choose(FOLDER);
    tabOf(A);
    show(A);
    await ready(A);
    typed(A, 'in the first folder\n');
    Object.assign(there, { text: 'theirs\n', checkout: 'c2' });
    tabOf(S1);
    show(S1);
    await ready(S1);
    typed(S1, 'in the second\n');
    act(() => useLayout.getState().dropSession(S1));
    expect(heldTabs(useLayout.getState()).filter(({ space }) => space === HOME).map(({ tab }) => tab.id)).toEqual([KEY]);
    expect(entry(null)).toMatchObject({ appSessionId: null, dirty: true });
    expect([textOf(null), textOf(A)]).toEqual(['in the second\n', 'in the first folder\n']);

    // a second text of the path waits behind the first, and is shown once that one is let go
    act(() => useLayout.getState().dropSession(A));
    act(() => useViewer.getState().prune());
    expect(textOf(null)).toBe('in the second\n');
    offs.push(registerEditor());
    act(() => useLayout.getState().goTo(null));
    const close = act(async () => requestCloseTab(KEY));
    await waitFor(() => expect(useEditorDialog.getState().open).not.toBeNull());
    const { open } = useEditorDialog.getState();
    act(() => open?.kind === 'close' && open.answer('discard'));
    await close;
    await waitFor(() => expect(textOf(null)).toBe('in the first folder\n'));
    expect(entry(null)).toMatchObject({ dirty: true });
    expect(heldTabs(useLayout.getState()).filter(({ space }) => space === HOME).map(({ tab }) => tab.id)).toEqual([KEY]);
  });
});
