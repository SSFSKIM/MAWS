// The Files tool of a chat set to another machine before it starts (RW9 F1, contract X7): it shows the folder that machine
// opened, and nothing of the same path on this Mac.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { FOLDERS_CAPABILITY } from '@shared/ipc/remote-unavailable';
import type { FilesEntry } from '@shared/ipc/schema/files';
import { HOME_CHECKOUT } from '@shared/ipc/schema/session';
import type { MachineRef } from '@shared/machine/ref';
import { bareOf } from '@shared/machine/address';
import { record } from '../../../../../../test/support/builders';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../../../test/support/machine';
import { connectCodeEvents } from '../../../ipc/events';
import { machineFor } from '../../../ipc/machine';
import { placeOf } from '../../../ipc/place';
import { panelHost, registerPanelTool } from '../../../panel/host';
import { folderNotice } from '../../../sessions/folder-words';
import { dropTarget, resetSpawnTargets, useRemoteSpawn, type SpawnTarget } from '../../../sessions/spawn-target';
import { useSetup } from '../../../sessions/store';
import { useSessions } from '../../../stores/sessions';
import { fail, installFakeMain, ok } from '../../../test-support/code';
import { leaveRl2, STUDIO } from '../../../test-support/code-disk';
import { A, resetPanelStores, TestHost } from '../../../test-support/panel';
import { useMachines } from '../../../stores/machines';
import { FILES_COPY } from '../copy';
import { openFile } from '../open-file';
import { fileKey } from './tabs';
import { useViewer } from '../viewer/viewer-store';
import { filesTool } from './FilesTool';
import { useFiles } from './store';
import { resetTreeState } from './tree-state';

const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!;
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get(this: HTMLElement) { return this.hasAttribute('data-files-scroller') ? 600 : 0; } });
});
afterAll(() => Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offsetHeight));

const file = (path: string): FilesEntry => ({ name: path.slice(path.lastIndexOf('/') + 1), path, kind: 'file', size: 4, mtimeMs: 0, target: null });
const STUDIO_TARGET: SpawnTarget = { machine: OTHER_MACHINE, name: 'studio', checkout: '/r', key: null, label: 'r' };
const text = (content: string) => ({ mime: 'text/plain', encoding: 'utf8', bytes: content.length, offset: 0, length: content.length, truncated: false, content, hash: 'a'.repeat(64), utf8: true });

/** Studio, with one folder at /r; `now` is which one stands there, and `known` which bindings it still takes. */
function studio() {
  const said = { now: 'one', refuse: null as string | null, content: 'studio\n', names: ['there.txt'] };
  const refusedFor = (binding: unknown) => said.refuse ?? (binding === `f1.${said.now}` ? null : 'replaced');
  return Object.assign(said, {
    answer(name: string, input: Record<string, unknown>) {
      if (name === 'folder.open') {
        const reason = input.binding === undefined ? (said.refuse === 'gone' ? 'no-folder' : said.refuse === 'protected' && input.open !== true ? 'protected' : null) : refusedFor(input.binding);
        if (reason !== null) return ok({ status: 'refused', reason });
        if (input.path !== undefined) said.refuse = null;
        return ok({ status: 'open', binding: `f1.${said.now}`, id: `id-${said.now}`, path: '/r', name: 'r', repository: null, tools: true });
      }
      if (name === 'folder.unwatch') return ok();
      const reason = refusedFor(input.binding);
      if (reason !== null) return ok({ status: 'refused', reason });
      if (name === 'folder.watch') return ok({ status: 'watching', id: `id-${said.now}` });
      if (name === 'folder.list') return ok({ status: 'listed', ignoredUnknown: true, root: '/r', path: '/r', entries: said.names.map((n) => file(`/r/${n}`)), truncated: false });
      if (name === 'folder.read') return input.path === '/r/there.txt' ? ok({ status: 'read', version: 'v1', ...text(said.content) }) : fail('not found: /r/x');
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
  useSessions.setState({ records: new Map() }); // the chat has not started
  there = studio();
  main = installFakeMain((name, input, target) => {
    const machine = (typeof target === 'string' ? target : (target as { machine?: MachineRef } | undefined)?.machine) ?? TEST_MACHINE;
    if (name.startsWith('folder.')) return machine === OTHER_MACHINE ? there.answer(name, input) : fail('a folder asked of this Mac');
    // this Mac has a folder at the same path: nothing of it may be shown
    if (name === 'files.list') return ok({ root: null, path: '', entries: input.path === undefined ? [{ ...file('/r'), kind: 'dir' }] : [file('/r/here.txt')], truncated: false });
    if (name === 'files.watch' || name === 'files.unwatch') return ok();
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
    await waitFor(() => expect(items()).toEqual(['r', 'there.txt']));
    Object.assign(there, { now: 'two', names: ['planted.txt'] });
    act(() => main.emit('folder.changed', { id: 'id-one', path: '/r', kind: 'invalidated' }, OTHER_MACHINE));
    await waitFor(() => expect(standing()).toContain(folderNotice('replaced', 'studio').title));
    expect(items()).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Open this one' }));
    await waitFor(() => expect(items()).toEqual(['r', 'planted.txt']));
    expect(main.callsOf('folder.open').at(-1)).toEqual({ path: '/r' });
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
