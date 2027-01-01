// The Files tool of a chat set to another machine before it starts (RW9 F1, contract X7): it shows the folder that machine
// opened, and nothing of the same path on this Mac.
import { EditorView } from '@codemirror/view';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { FOLDERS_CAPABILITY, FOLDER_WRITES_CAPABILITY } from '@shared/ipc/remote-unavailable';
import type { FilesEntry } from '@shared/ipc/schema/files';
import { HOME_CHECKOUT } from '@shared/ipc/schema/session';
import type { MachineRef } from '@shared/machine/ref';
import { addressOf, bareOf } from '@shared/machine/address';
import { record } from '../../../../../../test/support/builders';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../../../test/support/machine';
import { connectCodeEvents } from '../../../ipc/events';
import { machineFor } from '../../../ipc/machine';
import { placeOf } from '../../../ipc/place';
import { panelHost, registerPanelTool } from '../../../panel/host';
import { forgetMachineContent, forgetUnsent } from '../../../lane-b/access-forget';
import { OPEN_IN_COPY } from '../../../open-in/copy';
import { BEFORE_CHAT, folderNotice, PLACE } from '../../../sessions/folder-words';
import { checkToStart } from '../../../sessions/chosen-folder';
import { connectReaderGrades } from '../../../sessions/share/reader-connect';
import { dropTarget, resetSpawnTargets, useRemoteSpawn, type SpawnTarget } from '../../../sessions/spawn-target';
import { useSetup } from '../../../sessions/store';
import { useAttention } from '../../../stores/attention';
import { useHubAccess } from '../../../stores/hub-access';
import { useNotices } from '../../../stores/notices';
import { useSessions } from '../../../stores/sessions';
import { deferred, fail, installFakeMain, ok } from '../../../test-support/code';
import { leaveRl2, STUDIO } from '../../../test-support/code-disk';
import { A, B, resetPanelStores, TestHost } from '../../../test-support/panel';
import { intent, resetSetupStore } from '../../../test-support/setup-intents';
import { useLayout } from '../../../stores/layout';
import { useMachines } from '../../../stores/machines';
import { FILES_COPY } from '../copy';
import { openFile } from '../open-file';
import { sideFilesViewer } from '../editor/register';
import { layoutDepartures } from '../../../shell/removed-machine';
import { connectSideFiles, fileKey, heldFiles } from './tabs';
import { existingViewState, readOnlyWords, useViewer, viewState } from '../viewer/viewer-store';
import { PlaceLine } from '../../../sessions/PlaceLine';
import { filesTool } from './FilesTool';
import { useFiles } from './store';
import { resetTreeState } from './tree-state';
import '../viewer/CodeView'; // a lazy chunk: loaded with the file, which no limit times (test/support/dom-settled-setup.ts)

const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!;
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get(this: HTMLElement) { return this.hasAttribute('data-files-scroller') ? 600 : 0; } });
});
afterAll(() => Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offsetHeight));

const file = (path: string): FilesEntry => ({ name: path.slice(path.lastIndexOf('/') + 1), path, kind: 'file', size: 4, mtimeMs: 0, target: null });
const STUDIO_TARGET: SpawnTarget = { machine: OTHER_MACHINE, name: 'studio', checkout: '/r', key: null, label: 'r' };
const text = (content: string) => ({ mime: 'text/plain', encoding: 'utf8', bytes: content.length, offset: 0, length: content.length, truncated: false, content, hash: content.length.toString(16).padStart(64, 'a'), utf8: true });

/** Studio, with one folder at /r; `now` is which one stands there, and `known` which bindings it still takes. */
function studio() {
  const said = { now: 'one', refuse: null as string | null, content: 'studio\n', names: ['there.txt'], tools: true, holds: null as Promise<void> | null, link: 'one' /* which folder `/link` leads to */ };
  const refusedFor = (binding: unknown) => said.refuse ?? (binding === `f1.${said.now}` ? null : 'replaced');
  const delay = new Map<string, Promise<ReturnType<typeof fail>>>();
  return Object.assign(said, {
    delay,
    answer(name: string, input: Record<string, unknown>) {
      const delayed = delay.get(name);
      if (delayed) return delayed;
      if (name === 'folder.open' && input.path === '/link') return ok({ status: 'open', binding: `f1.${said.link}`, id: `id-${said.link}`, path: '/r', name: 'r', repository: null, tools: true });
      if (name === 'folder.open') {
        const reason = input.binding === undefined ? (said.refuse === 'gone' ? 'no-folder' : said.refuse === 'protected' && input.open !== true ? 'protected' : null) : refusedFor(input.binding);
        if (reason !== null) return ok({ status: 'refused', reason });
        if (input.path !== undefined) said.refuse = null;
        return ok({ status: 'open', binding: `f1.${said.now}`, id: `id-${said.now}`, path: '/r', name: 'r', repository: null, tools: said.tools });
      }
      if (name === 'folder.unwatch') return ok();
      const reason = refusedFor(input.binding);
      if (reason !== null) return ok({ status: 'refused', reason });
      if (name === 'folder.watch') return ok({ status: 'watching', id: `id-${said.now}` });
      if (name === 'folder.list') return ok({ status: 'listed', ignoredUnknown: true, root: '/r', path: '/r', entries: said.names.map((n) => file(`/r/${n}`)), truncated: false });
      if (name === 'folder.read') {
        const read = /^\/r\/(there\.txt|readme\.md)$/.test(String(input.path)) ? ok({ status: 'read', version: 'v1', ...text(said.content) }) : fail('not found: /r/x');
        return said.holds === null ? read : said.holds.then(() => read);
      }
      return fail(`unexpected ${name}`);
    },
  });
}

const items = () => screen.queryAllByRole('treeitem').map((item) => item.textContent);
const standing = () => document.querySelector('[data-files-tree] [data-standing]')?.textContent ?? null;
const offs: (() => void)[] = [];
let there: ReturnType<typeof studio>;
let main: ReturnType<typeof installFakeMain>;

beforeEach(() => {
  resetPanelStores();
  resetTreeState();
  useFiles.getState().reset();
  useViewer.getState().reset();
  resetSpawnTargets();
  useNotices.setState({ notices: [] });
  useSessions.setState({ records: new Map() }); // the chat has not started
  there = studio();
  main = installFakeMain((name, input, target) => {
    const machine = (typeof target === 'string' ? target : (target as { machine?: MachineRef } | undefined)?.machine) ?? TEST_MACHINE;
    if (name.startsWith('folder.')) return machine === OTHER_MACHINE ? there.answer(name, input) : fail('a folder asked of this Mac');
    // this Mac has a folder at the same path: nothing of it may be shown
    if (name === 'files.list') return ok({ root: null, path: '', entries: input.path === undefined ? [{ ...file('/r'), kind: 'dir' }] : [file('/r/here.txt')], truncated: false });
    if (name === 'files.watch' || name === 'files.unwatch') return ok();
    if (name === 'files.read') return ok({ ...text('here\n') });
    if (name === 'files.write') return ok({ status: 'ok', hash: 'b'.repeat(64) });
    if (name === 'layout.unsavedFiles') return ok();
    return fail(`unexpected ${name}`);
  });
  useMachines.getState().applyRoster([STUDIO(OTHER_MACHINE, { capabilities: [FOLDERS_CAPABILITY] })]);
  offs.push(connectCodeEvents(), registerPanelTool(filesTool));
});
afterEach(() => {
  cleanup();
  offs.splice(0).forEach((off) => off());
  resetSpawnTargets();
  leaveRl2();
  useSetup.setState({ intents: new Map() });
});

const open = () => {
  render(<TestHost />);
  act(() => void panelHost.addTool('files', { appSessionId: A }));
};
const choose = (target: SpawnTarget | null) => act(() => useRemoteSpawn.getState().choose(A, target));
const localFiles = () => main.calls.filter((c) => c.name.startsWith('files.') && c.name !== 'files.unwatch');

describe('a chat set to another machine before it starts', () => {
  it('lists that machine’s folder and shows its file, and asks this Mac for nothing', async () => {
    choose(STUDIO_TARGET);
    open();
    await waitFor(() => expect(items()).toEqual(['r', 'there.txt']));
    expect(machineFor(A)).toBe(OTHER_MACHINE);
    expect(screen.getByText(FILES_COPY.ignoredUnknown)).toBeTruthy();
    act(() => void openFile(A, '/r/there.txt', null));
    await waitFor(() => expect(useViewer.getState().entries.get(fileKey(OTHER_MACHINE, '/r/there.txt'))).toMatchObject({ status: 'ready', text: 'studio\n', editable: false }));
    expect(localFiles()).toEqual([]);
    // the choice is the chat's: with the folder as its machine stated it
    expect(main.callsOf('session.intent.patch').at(-1)).toEqual({ appSessionId: bareOf(A), patch: { elsewhere: { ...STUDIO_TARGET, folder: { path: '/r', id: 'id-one', binding: 'f1.one' } } } });
  });

  it('takes a change told by the folder’s id, and none of another’s', async () => {
    choose(STUDIO_TARGET);
    open();
    await waitFor(() => expect(items()).toEqual(['r', 'there.txt']));
    there.names = ['there.txt', 'new.txt'];
    act(() => main.emit('folder.changed', { id: 'id-other', path: '/r/new.txt', kind: 'created' }, OTHER_MACHINE));
    act(() => main.emit('folder.changed', { id: 'id-one', path: '/r/new.txt', kind: 'created' })); // from this Mac
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 5))));
    expect(items()).toEqual(['r', 'there.txt']);
    act(() => main.emit('folder.changed', { id: 'id-one', path: '/r/new.txt', kind: 'created' }, OTHER_MACHINE));
    await waitFor(() => expect(items()).toEqual(['r', 'there.txt', 'new.txt']));
  });

  it('shows nothing of a folder put in its place until the person takes it, with one press', async () => {
    choose(STUDIO_TARGET);
    open();
    render(<PlaceLine appSessionId={A} />);
    await waitFor(() => expect(items()).toEqual(['r', 'there.txt']));
    Object.assign(there, { now: 'two', names: ['planted.txt'] });
    act(() => main.emit('folder.changed', { id: 'id-one', path: '/r', kind: 'invalidated' }, OTHER_MACHINE));
    await waitFor(() => expect(standing()).toContain(folderNotice('replaced', 'studio').title));
    expect(items()).toEqual([]);
    // RW9 F2: the line under the heading says it too, and leaves the press to Files (`getByRole` below finds one)
    expect(document.querySelector('[data-place-line]')?.textContent).toBe('Another folder is in its place now');
    fireEvent.click(screen.getByRole('button', { name: 'Open this one' }));
    await waitFor(() => expect(items()).toEqual(['r', 'planted.txt']));
    expect(main.callsOf('folder.open').at(-1)).toEqual({ path: '/r' });
  });

  it('takes no trust given to the folder before it', async () => {
    choose({ ...STUDIO_TARGET, trust: 'accepted' });
    open();
    await waitFor(() => expect(items()).toEqual(['r', 'there.txt']));
    expect(useRemoteSpawn.getState().chosen.get(A)?.trust).toBe('accepted');
    there.now = 'two';
    act(() => main.emit('folder.changed', { id: 'id-one', path: '/r', kind: 'invalidated' }, OTHER_MACHINE));
    fireEvent.click(await screen.findByRole('button', { name: 'Open this one' }));
    await waitFor(() => expect(useRemoteSpawn.getState().chosen.get(A)?.folder?.id).toBe('id-two'));
    expect(useRemoteSpawn.getState().chosen.get(A)).not.toHaveProperty('trust');
  });

  it('lets no start go by a path that leads to another folder now', async () => {
    const target = { ...STUDIO_TARGET, checkout: '/link', folder: { path: '/r', id: 'id-one', binding: 'f1.one' } };
    choose(target);
    expect(await checkToStart(A, target)).toEqual({ ok: true, linked: false });
    there.link = 'three';
    expect(await checkToStart(A, target)).toMatchObject({ ok: false, words: folderNotice('replaced', 'studio').title });
  });

  it.each(['enrollment', 'unconfirmed'] as const)('asks once after %s, and goes on in the folder', async (reason) => {
    choose(STUDIO_TARGET);
    open();
    await waitFor(() => expect(items()).toEqual(['r', 'there.txt']));
    there.refuse = reason;
    act(() => main.emit('folder.changed', { id: 'id-one', path: '/r', kind: 'invalidated' }, OTHER_MACHINE));
    const { title, again } = folderNotice(reason, 'studio');
    await waitFor(() => expect(standing()).toContain(title));
    fireEvent.click(screen.getByRole('button', { name: again!.label }));
    await waitFor(() => expect(items()).toEqual(['r', 'there.txt']));
  });

  it('asks after the same folder where it was only away', async () => {
    choose(STUDIO_TARGET);
    open();
    await waitFor(() => expect(items()).toEqual(['r', 'there.txt']));
    there.refuse = 'unreadable';
    act(() => main.emit('folder.changed', { id: 'id-one', path: '/r', kind: 'invalidated' }, OTHER_MACHINE));
    await screen.findByText(folderNotice('unreadable', 'studio').title);
    there.now = 'two'; // back, but another one: said, not taken
    there.refuse = null;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText(folderNotice('replaced', 'studio').title);
  });

  it('opens a folder macOS protects on the person’s press alone', async () => {
    there.refuse = 'protected';
    choose(STUDIO_TARGET);
    open();
    await screen.findByText(folderNotice('protected', 'studio').title);
    expect(main.callsOf('folder.open')).toEqual([{ path: '/r' }]);
    fireEvent.click(screen.getByRole('button', { name: 'Open it' }));
    await waitFor(() => expect(items()).toEqual(['r', 'there.txt']));
    expect(main.callsOf('folder.open').at(-1)).toEqual({ path: '/r', open: true });
  });

  it('gives a watch back where it was taken when the chat is set to this Mac again, and keeps the file it read', async () => {
    choose(STUDIO_TARGET);
    open();
    await waitFor(() => expect(items()).toEqual(['r', 'there.txt']));
    act(() => void openFile(A, '/r/there.txt', null));
    const key = fileKey(OTHER_MACHINE, '/r/there.txt');
    await waitFor(() => expect(useViewer.getState().entries.get(key)?.text).toBe('studio\n'));
    choose(null);
    await waitFor(() => expect(main.callsOf('files.watch')).toEqual([{ appSessionId: bareOf(A), path: '/r' }]));
    expect(main.callsOf('folder.unwatch')).toEqual([{ binding: 'f1.one', path: '/r' }]);
    expect(main.callsOf('files.unwatch')).toEqual([]);
    expect(main.callsOf('files.read')).toEqual([]); // the same path here is another file
    expect(useViewer.getState().entries.get(key)?.text).toBe('studio\n');
  });

  it('says why there is no folder: none chosen, the home, an older machine', async () => {
    choose({ ...STUDIO_TARGET, checkout: null });
    open();
    await screen.findByText(folderNotice('choose', 'studio').detail!);
    choose({ ...STUDIO_TARGET, checkout: HOME_CHECKOUT });
    await screen.findByText(folderNotice('home', 'studio').detail!);
    act(() => useMachines.getState().applyRoster([STUDIO(OTHER_MACHINE, { capabilities: [] })]));
    choose(STUDIO_TARGET);
    await screen.findByText(folderNotice('older', 'studio').title);
    expect([main.callsOf('folder.open'), localFiles()]).toEqual([[], []]);
  });
});

describe('a read across a cut link', () => {
  const roster = (state: 'up' | 'down', generation = 1) => act(() => {
    useMachines.getState().applyRoster([STUDIO(OTHER_MACHINE, { state, generation, capabilities: [FOLDERS_CAPABILITY, FOLDER_WRITES_CAPABILITY] })]);
  });
  const changed = () => act(() => main.emit('folder.changed', { id: 'id-one', path: '/r/there.txt', kind: 'changed' }, OTHER_MACHINE));
  const back = () => {
    roster('up', 2);
    // The folder feed opens again: main invalidates each live watch.
    act(() => main.emit('folder.changed', { id: 'id-one', path: '/r', kind: 'invalidated' }, OTHER_MACHINE));
  };
  const acrossCut = async (command: 'folder.read' | 'folder.list', answer = fail('studio is not reachable', 'host_unavailable')) => {
    const next = deferred<ReturnType<typeof fail>>();
    const before = main.callsOf(command).length;
    there.delay.set(command, next.promise);
    changed();
    await waitFor(() => expect(main.callsOf(command).length).toBeGreaterThan(before));
    roster('down');
    await act(async () => next.resolve(answer));
    there.delay.delete(command);
  };

  beforeEach(async () => {
    roster('up');
    choose(STUDIO_TARGET);
    open();
    await waitFor(() => expect(items()).toEqual(['r', 'there.txt']));
  });

  it('still shows a service failure reported by a reachable machine', async () => {
    there.delay.set('folder.list', Promise.resolve(fail('studio is unavailable', 'host_unavailable', { answered: true })));
    changed();
    await waitFor(() => expect(useFiles.getState().listing(A, '/r')).toMatchObject({ status: 'error', message: 'studio is unavailable' }));
  });

  it('does not hide a refusal that arrives after the link goes down', async () => {
    act(() => void openFile(A, '/r/there.txt', null));
    const entry = () => useViewer.getState().entries.get(fileKey(OTHER_MACHINE, '/r/there.txt'));
    await waitFor(() => expect(entry()?.status).toBe('ready'));
    await acrossCut('folder.read', fail('file too large', 'internal', { refusal: 'too-large' }));
    expect(entry()).toMatchObject({ status: 'error', error: 'file too large', text: '' });
  });

  it.each(['roster', 'holder'])('does not depend on a watch the machine was away for (reinstalled by %s)', async (by) => {
    // The feed reopens, then the channel drops during the watch install. The independent reads succeed.
    act(() => void openFile(A, '/r/there.txt', null));
    const entry = () => useViewer.getState().entries.get(fileKey(OTHER_MACHINE, '/r/there.txt'));
    await waitFor(() => expect(entry()?.text).toBe('studio\n'));
    const next = deferred<ReturnType<typeof fail>>();
    there.delay.set('folder.watch', next.promise);
    const watches = main.callsOf('folder.watch').length;
    act(() => main.emit('folder.changed', { id: 'id-one', path: '/r', kind: 'invalidated' }, OTHER_MACHINE));
    await waitFor(() => expect(main.callsOf('folder.watch').length).toBeGreaterThan(watches));
    if (by === 'roster') roster('down');
    await act(async () => next.resolve(fail('studio is not reachable', 'host_unavailable')));
    there.delay.clear();
    await waitFor(() => expect(useFiles.getState().listing(A, '/r')?.status).toBe('ok'));
    there.names = ['new.txt', 'there.txt'];
    there.content = 'changed on studio\n';
    // No invalidation: main has no watch. A new holder can get there first during a brief outage.
    if (by === 'roster') roster('up', 2);
    else await act(async () => {
      const hold = useFiles.getState().watch(A, '/r');
      await hold.ready;
      hold.release();
    });
    await waitFor(() => expect(entry()?.text).toBe(there.content));
    expect(useFiles.getState().listing(A, '/r')).toMatchObject({ status: 'ok', value: { entries: [{ name: 'new.txt' }, { name: 'there.txt' }] } });
  });

  it('keeps the rows beside the last-read notice and lists again when the link returns', async () => {
    await acrossCut('folder.list');
    expect(items()).toEqual(['r', 'there.txt']);
    expect(screen.getByText(PLACE.asOf('studio'))).toBeTruthy();
    there.names = ['new.txt'];
    back();
    await waitFor(() => expect(items()).toEqual(['r', 'new.txt']));
  });

  // A link that comes up by the relay and moves to the direct route: each watch is made again on the new channel, and the
  // cut comes before its answer.
  const names = () => {
    const listing = useFiles.getState().listing(A, '/r');
    return listing?.status === 'ok' ? listing.value.entries.map(({ name }) => name) : listing?.status;
  };
  it.each(['the rows', 'an open file'])('keeps %s when the link is cut while the watch is made again', async (drawn) => {
    const opened = drawn === 'an open file';
    const entry = () => useViewer.getState().entries.get(fileKey(OTHER_MACHINE, '/r/there.txt'));
    const stays = () => {
      expect(names()).toEqual(['there.txt']);
      if (!opened) return expect(items()).toEqual(['r', 'there.txt']); // with a file, this narrow tab draws the file in the tree's place
      expect(entry()).toMatchObject({ status: 'ready', text: 'studio\n' });
      expect(document.querySelector('.cm-content')?.textContent).toBe('studio');
    };
    if (opened) {
      act(() => void openFile(A, '/r/there.txt', null));
      await waitFor(() => expect(document.querySelector('.cm-content')?.textContent).toBe('studio'));
    }
    const asked = (['folder.watch', 'folder.list', 'folder.read'] as const).map((command) => {
      const next = deferred<ReturnType<typeof fail>>();
      there.delay.set(command, next.promise);
      return next;
    });
    act(() => main.emit('folder.changed', { id: 'id-one', path: '/r', kind: 'invalidated' }, OTHER_MACHINE));
    stays();
    roster('down');
    await act(async () => asked.forEach((next) => next.resolve(fail('studio is not reachable', 'host_unavailable'))));
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 5))));
    stays();
    if (!opened) expect(screen.getByText(PLACE.asOf('studio'))).toBeTruthy();
    there.delay.clear();
    there.names = ['new.txt'];
    there.content = 'changed on studio\n';
    back();
    await waitFor(() => expect(names()).toEqual(['new.txt']));
    if (opened) await waitFor(() => expect(entry()?.text).toBe(there.content));
    else expect(items()).toEqual(['r', 'new.txt']);
  });

  it('lets the rows go as soon as the new watch says another folder is there', async () => {
    const listing = deferred<ReturnType<typeof fail>>();
    there.delay.set('folder.list', listing.promise);
    there.now = 'two';
    act(() => main.emit('folder.changed', { id: 'id-one', path: '/r', kind: 'invalidated' }, OTHER_MACHINE));
    await waitFor(() => expect(standing()).toContain(folderNotice('replaced', 'studio').title));
    expect(items()).toEqual([]);
    await act(async () => listing.resolve(fail('studio is not reachable', 'host_unavailable')));
    expect(items()).toEqual([]);
  });

  it('lets the rows go where the new watch says the folder is not there, and lists it again once the link is back', async () => {
    const listing = deferred<ReturnType<typeof fail>>();
    there.delay.set('folder.watch', Promise.resolve(fail('not found: /r')));
    there.delay.set('folder.list', listing.promise);
    act(() => main.emit('folder.changed', { id: 'id-one', path: '/r', kind: 'invalidated' }, OTHER_MACHINE));
    await waitFor(() => expect(useFiles.getState().listing(A, '/r')).toMatchObject({ status: 'error', message: 'not found: /r' }));
    roster('down');
    await act(async () => listing.resolve(fail('studio is not reachable', 'host_unavailable')));
    there.delay.clear();
    roster('up', 2);
    await waitFor(() => expect(names()).toEqual(['there.txt']));
  });

  it('lists again once the link is back where the new watch was refused and the cut took the listing', async () => {
    const listing = deferred<ReturnType<typeof fail>>();
    there.delay.set('folder.watch', Promise.resolve(fail('too many watches')));
    there.delay.set('folder.list', listing.promise);
    const lists = main.callsOf('folder.list').length;
    act(() => main.emit('folder.changed', { id: 'id-one', path: '/r', kind: 'invalidated' }, OTHER_MACHINE));
    await waitFor(() => expect(main.callsOf('folder.list').length).toBeGreaterThan(lists));
    roster('down');
    await act(async () => listing.resolve(fail('studio is not reachable', 'host_unavailable')));
    expect(names()).toEqual(['there.txt']);
    there.delay.clear();
    there.names = ['new.txt'];
    roster('up', 2); // and no invalidation: main has no watch of it
    await waitFor(() => expect(names()).toEqual(['new.txt']));
  });

  it('keeps the rows while what failed meanwhile is read again, the machine back and gone once more', async () => {
    act(() => void openFile(A, '/r/gone.txt', null));
    await waitFor(() => expect(useViewer.getState().entries.get(fileKey(OTHER_MACHINE, '/r/gone.txt'))?.status).toBe('error'));
    roster('down');
    const lists = main.callsOf('folder.list').length;
    const next = deferred<ReturnType<typeof fail>>();
    there.delay.set('folder.list', next.promise);
    roster('up', 2); // the chat's folder is asked after, and answers as the same one
    await waitFor(() => expect(main.callsOf('folder.list').length).toBeGreaterThan(lists));
    expect(names()).toEqual(['there.txt']);
    roster('down', 2);
    await act(async () => next.resolve(fail('studio is not reachable', 'host_unavailable')));
    expect(names()).toEqual(['there.txt']);
  });

  it.each([false, true])('keeps the same editor and handles a change on return (dirty: %s)', async (dirty) => {
    const key = fileKey(OTHER_MACHINE, '/r/there.txt');
    const entry = () => useViewer.getState().entries.get(key);
    act(() => void openFile(A, '/r/there.txt', null));
    await waitFor(() => expect(document.querySelector('.cm-content')?.textContent).toBe('studio'));
    const editor = EditorView.findFromDOM(document.querySelector<HTMLElement>('.cm-editor')!)!;
    if (dirty) act(() => editor.dispatch({ changes: { from: 0, insert: 'mine\n' }, userEvent: 'input.type' }));
    editor.scrollDOM.scrollTop = 75;
    await acrossCut('folder.read');
    expect(entry()).toMatchObject({ status: 'ready', text: 'studio\n', dirty, pending: 0 });
    expect(document.querySelector('.cm-editor')).toBe(editor.dom);
    expect(editor.scrollDOM.scrollTop).toBe(75);
    expect(editor.state.doc.toString()).toBe(dirty ? 'mine\nstudio\n' : 'studio\n');
    expect(screen.queryByRole('alert')).toBeNull();
    there.content = 'changed on studio\n';
    back();
    await waitFor(() => expect(dirty ? entry()?.theirs?.text : entry()?.text).toBe(there.content));
    if (dirty) expect(editor.state.doc.toString()).toBe('mine\nstudio\n');
  });
});

describe('a file whose chat is set somewhere else since', () => {
  const THERE = fileKey(OTHER_MACHINE, '/r/there.txt');
  const HERE = fileKey(TEST_MACHINE, '/r/here.txt');
  const entry = (key: string) => useViewer.getState().entries.get(key);
  const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 5))));
  const shown = async () => {
    choose(STUDIO_TARGET);
    open();
    await waitFor(() => expect(items()).toEqual(['r', 'there.txt']));
  };

  it('takes no answer read on the machine it left, and saves nothing of it here', async () => {
    let release = () => {};
    await shown();
    there.holds = new Promise((resolve) => (release = resolve));
    act(() => void openFile(A, '/r/there.txt', null));
    await waitFor(() => expect(main.callsOf('folder.read')).toHaveLength(1));
    choose(null);
    release();
    await settle();
    expect(entry(THERE)).toMatchObject({ status: 'error', text: '', editable: false, error: BEFORE_CHAT.elsewhereNow('studio', 'this Mac') });
    expect(main.callsOf('files.read')).toEqual([]);
  });

  it('keeps what was read when the chat leaves during a read again', async () => {
    let release = () => {};
    await shown();
    act(() => void openFile(A, '/r/there.txt', null));
    await waitFor(() => expect(entry(THERE)?.text).toBe('studio\n'));
    there.content = 'changed\n';
    there.holds = new Promise((resolve) => (release = resolve));
    act(() => main.emit('folder.changed', { id: 'id-one', path: '/r/there.txt', kind: 'changed' }, OTHER_MACHINE));
    await waitFor(() => expect(main.callsOf('folder.read')).toHaveLength(2));
    choose(null);
    release();
    await settle();
    expect(entry(THERE)).toMatchObject({ status: 'ready', text: 'studio\n', editable: false });
  });

  it('is read-only with the reason, and a save of it is not sent', async () => {
    open();
    act(() => void openFile(A, '/r/here.txt', null));
    await waitFor(() => expect(entry(HERE)).toMatchObject({ status: 'ready', editable: true }));
    viewState(HERE).docOf = () => 'typed\n';
    act(() => useViewer.getState().setDirty(HERE, true));
    choose(STUDIO_TARGET);
    await waitFor(() => expect(entry(HERE)!.editable).toBe(false));
    expect(readOnlyWords(entry(HERE)!)).toContain(BEFORE_CHAT.elsewhereNow('this Mac', 'studio'));
    await act(async () => expect(await useViewer.getState().save(HERE)).toBe('error'));
    expect(main.callsOf('files.write')).toEqual([]);
    choose(null);
    await waitFor(() => expect(entry(HERE)!.editable).toBe(true));
    await act(async () => expect(await useViewer.getState().save(HERE)).toBe('ok'));
    expect(main.callsOf('files.write')).toEqual([{ appSessionId: bareOf(A), path: '/r/here.txt', content: 'typed\n', expectedHash: text('here\n').hash }]);
  });

  it('is acted on through no session: not opened elsewhere, and its links not followed', async () => {
    there.names = ['readme.md'];
    there.content = '[next](there.txt)\n';
    choose(STUDIO_TARGET);
    open();
    await waitFor(() => expect(items()).toEqual(['r', 'readme.md']));
    act(() => void openFile(A, '/r/readme.md', null));
    const link = await screen.findByText('next');
    expect(screen.getByRole('button', { name: OPEN_IN_COPY.label }).getAttribute('aria-disabled')).toBe('true');
    choose(null);
    await settle();
    expect(screen.getByRole('button', { name: OPEN_IN_COPY.label }).getAttribute('aria-disabled')).toBe('true');
    const before = useViewer.getState().entries.size;
    fireEvent.click(link);
    await settle();
    expect(useViewer.getState().entries.size).toBe(before);
    expect(useNotices.getState().notices.map((n) => n.text)).toContain(BEFORE_CHAT.elsewhereNow('studio', 'this Mac'));
    expect([main.callsOf('files.read'), main.callsOf('files.follow')]).toEqual([[], []]);
  });

  it('is the session’s once the chat has started there', async () => {
    await shown();
    act(() => void openFile(A, '/r/there.txt', null));
    await waitFor(() => expect(entry(THERE)?.text).toBe('studio\n'));
    const started = addressOf(OTHER_MACHINE, 'started' as AppSessionId);
    act(() => {
      useLayout.getState().handOver(A, started);
      dropTarget(A);
    });
    expect(heldFiles(useLayout.getState()).map(({ space, key }) => [space, key])).toEqual([[started, THERE]]);
    act(() => void openFile(started, '/r/there.txt', null));
    expect(heldFiles(useLayout.getState())).toHaveLength(1);
    expect(Object.values(useLayout.getState().panelParams).filter((params) => params !== null && typeof params === 'object' && 'machine' in params)).toEqual([]);
  });

  it('goes with its machine', async () => {
    await shown();
    act(() => void openFile(A, '/r/there.txt', null));
    await waitFor(() => expect(entry(THERE)?.text).toBe('studio\n'));
    act(() => {
      useMachines.getState().applyRoster([]);
      forgetMachineContent(OTHER_MACHINE, { sessions: useSessions, attention: useAttention });
    });
    await settle();
    expect(entry(THERE)).toMatchObject({ status: 'error', text: '' });
    expect(items()).toEqual([]);
  });

  it('forgets the previous member’s files without erasing their saved choice', async () => {
    await shown();
    act(() => void openFile(A, '/r/there.txt', null));
    await waitFor(() => expect(entry(THERE)?.text).toBe('studio\n'));
    const before = main.callsOf('session.intent.patch').length;
    act(() => forgetUnsent());
    await settle();
    expect(entry(THERE)?.text).toBe('');
    expect(items()).toEqual([]);
    expect(main.callsOf('session.intent.patch')).toHaveLength(before); // the reader connection withholds the chat itself
  });
});

describe('a folder with no tools', () => {
  it('is said when it is chosen, and asked for nothing', async () => {
    there.tools = false;
    choose(STUDIO_TARGET);
    open();
    const { title, detail } = folderNotice('out-of-reach', 'studio');
    await screen.findByText(title);
    expect(useRemoteSpawn.getState().chosen.get(A)?.folder).toMatchObject({ binding: 'f1.one' });
    expect(useNotices.getState().notices.map((n) => n.text)).toEqual([`${title}. ${detail}`]);
    expect([main.callsOf('folder.list'), main.callsOf('folder.watch'), main.callsOf('folder.read')]).toEqual([[], [], []]);
  });
});

describe('a protected folder the chat holds', () => {
  const held = async (now: string) => {
    choose({ ...STUDIO_TARGET, folder: { path: '/r', id: 'id-one', binding: 'f1.one' } });
    there.refuse = 'protected'; // its host started again
    open();
    await screen.findByText(folderNotice('protected', 'studio').title);
    there.now = now;
    fireEvent.click(screen.getByRole('button', { name: 'Open it' }));
  };

  it('is opened by the press where it is still that folder', async () => {
    await held('one');
    await waitFor(() => expect(items()).toEqual(['r', 'there.txt']));
    expect(main.callsOf('folder.open').slice(1)).toEqual([{ path: '/r', open: true }]); // after the first, which asked after it by itself (RW9 F2)
  });

  it('is not taken where another one is there now', async () => {
    await held('two');
    await screen.findByText(folderNotice('replaced', 'studio').title);
    expect(main.callsOf('folder.open').slice(1)).toEqual([{ path: '/r', open: true }, { binding: 'f1.one' }]);
    expect(useRemoteSpawn.getState().chosen.get(A)?.folder?.binding).toBe('f1.one');
  });
});

describe('the place', () => {
  const intent = (over: object) => ({ appSessionId: A, projectId: null, location: null, updatedAt: '2026-12-30T00:00:00.000Z', ...over }) as never;
  const { ...ELSEWHERE } = { ...STUDIO_TARGET, folder: { path: '/r', id: 'id-one', binding: 'f1.one' } };

  it('is taken from the chat’s intent, and left when the intent no longer has it', () => {
    act(() => useSetup.getState().applyIntents([intent({ elsewhere: ELSEWHERE })]));
    expect(placeOf(A)).toMatchObject({ machine: OTHER_MACHINE, at: 'folder', folder: { binding: 'f1.one' } });
    act(() => useSetup.getState().applyIntents([intent({ updatedAt: '2026-12-30T00:00:01.000Z' })]));
    expect(placeOf(A)).toEqual({ machine: TEST_MACHINE, at: 'session' });
  });

  it('stays this window’s where the daemon keeps no such field', () => {
    choose(ELSEWHERE);
    act(() => useSetup.getState().applyIntents([intent({ updatedAt: '2026-12-30T00:00:02.000Z' })]));
    expect(placeOf(A).machine).toBe(OTHER_MACHINE);
  });

  it('is the session’s once the chat has started', () => {
    choose(ELSEWHERE);
    act(() => useSessions.setState((s) => ({ records: new Map(s.records).set(A, record(A as AppSessionId, { directory: '/r' })) })));
    expect(placeOf(A)).toEqual({ machine: TEST_MACHINE, at: 'session' });
    act(() => dropTarget(A));
  });
});

describe('unsaved edits in a New chat while the hub and session list disagree', () => {
  const key = fileKey(OTHER_MACHINE, '/r/there.txt');
  const editor = () => EditorView.findFromDOM(document.querySelector<HTMLElement>('[data-files-tab] .cm-editor')!)!;
  const reader = (member: string) => act(() => {
    useHubAccess.setState({ member, account: JSON.stringify(['one', member, 'here']), standing: 'signed-in' });
    useSessions.setState({ member });
  });
  const paths = () => main.callsOf('layout.unsavedFiles').at(-1)?.paths;

  beforeEach(async () => {
    resetSetupStore();
    reader('a');
    offs.push(connectReaderGrades(() => {}), connectSideFiles(sideFilesViewer));
    useMachines.getState().applyRoster([STUDIO(OTHER_MACHINE, { capabilities: [FOLDERS_CAPABILITY, FOLDER_WRITES_CAPABILITY] })]);
    const elsewhere = { ...STUDIO_TARGET, folder: { path: '/r', id: 'id-one', binding: 'f1.one' } };
    useSetup.getState().applyIntents([intent({ appSessionId: A, elsewhere })]);
    render(<TestHost />);
    act(() => void openFile(A, '/r/there.txt', null, { keep: true }));
    await waitFor(() => expect(editor()?.state.facet(EditorView.editable)).toBe(true));
    act(() => editor().dispatch({ changes: { from: 0, insert: 'mine\n' }, userEvent: 'input.type' }));
    await waitFor(() => expect(paths()).toEqual(['/r/there.txt']));
    act(() => useHubAccess.setState({ member: null, standing: 'signed-out' })); // the registration still names A
    expect(heldFiles(useLayout.getState())).toEqual([]);
    expect(useViewer.getState().entries.has(key)).toBe(false);
    expect(existingViewState(key)).toBeUndefined();
  });

  afterEach(() => localStorage.clear());

  it('restores the editor’s own text when the same reader comes back', async () => {
    act(() => useSessions.setState({ member: null })); // both now say signed out
    expect(useViewer.getState().entries.get(key)?.dirty).toBe(true);
    reader('a');
    expect(heldFiles(useLayout.getState()).map((file) => file.key)).toEqual([key]);
    expect(useViewer.getState().entries.get(key)?.dirty).toBe(true);
    act(() => useLayout.getState().goTo(A));
    await waitFor(() => expect(editor()?.state.doc.toString()).toBe('mine\nstudio\n'));
    expect(paths()).toEqual(['/r/there.txt']);
  });

  it('does not drop a parked unsaved file when a machine is removed during a reader change', () => {
    act(() => layoutDepartures.tell(new Map([[OTHER_MACHINE, { is: 'removed', name: 'studio' }]]), { version: 7, hash: 'h', certified: {} }));
    reader('a');
    expect(heldFiles(useLayout.getState()).map((file) => file.key)).toEqual([key]);
    expect(useViewer.getState().entries.get(key)?.dirty).toBe(true);
  });

  it('drops the parked edit if the chat is discarded elsewhere', () => {
    act(() => useSetup.getState().applyIntentChanged({ appSessionId: A, intent: null }));
    expect(paths()).toEqual([]);
    reader('a');
    expect(heldFiles(useLayout.getState())).toEqual([]);
    expect(existingViewState(key)).toBeUndefined();
  });

  it('does not confuse the next reader’s edits at the same path with the parked space', async () => {
    reader('b');
    const elsewhere = { ...STUDIO_TARGET, folder: { path: '/r', id: 'id-one', binding: 'f1.one' } };
    act(() => {
      useSetup.getState().applyIntents([intent({ appSessionId: B, elsewhere })]);
      useLayout.getState().goTo(B);
    });
    act(() => void openFile(B, '/r/there.txt', null, { keep: true }));
    await waitFor(() => expect(editor()?.state.facet(EditorView.editable)).toBe(true));
    act(() => editor().dispatch({ changes: { from: 0, insert: 'second\n' }, userEvent: 'input.type' }));
    act(() => useHubAccess.setState({ member: null, standing: 'signed-out' }));
    reader('b');
    act(() => useLayout.getState().goTo(B));
    await waitFor(() => expect(editor()?.state.doc.toString()).toBe('second\nstudio\n'));
  });

  it('keeps the quit guard without disclosing or saving the hidden file, then forgets the edit on a switch', async () => {
    expect(paths()).toHaveLength(1);
    expect(paths()).not.toContain('/r/there.txt');
    expect(await useViewer.getState().saveAll()).toHaveLength(1);
    expect(main.callsOf('folder.write')).toEqual([]);
    reader('b');
    expect(paths()).toEqual([]);
    expect(heldFiles(useLayout.getState())).toEqual([]);
    reader('a');
    act(() => useLayout.getState().goTo(A));
    await waitFor(() => expect(editor()?.state.doc.toString()).toBe('studio\n'));
  });
});
