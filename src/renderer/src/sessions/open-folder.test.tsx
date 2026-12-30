// Open folder (RW9 F2, docs/doperpowers/specs/2026-12-30-rw9-folder-before-a-chat-design.md): a folder on one of the
// person's machines opens in a chat that isn't started, once, and nothing of one machine's folder is another's.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import { FOLDERS_CAPABILITY } from '@shared/ipc/remote-unavailable';
import type { MachineState } from '@shared/ipc/schema/machines';
import type { MachineRef } from '@shared/machine/ref';
import type { Location } from '@shared/sessions/intent';
import { record } from '../../../../test/support/builders';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { forgetFolders, sayFolder } from '../ipc/place';
import { chatAlone, discardChat, newChat, registerEmptyChats, registerSessionCreator, registerCloseGuard, registerUnstartedTitle, workOf } from '../keymap/actions-runtime';
import { registerPanelTool } from '../panel/host';
import { useLayout } from '../stores/layout';
import { useMachines } from '../stores/machines';
import { useNotices } from '../stores/notices';
import { useSessions } from '../stores/sessions';
import { installFakeMain, ok } from '../test-support/code';
import { STUDIO } from '../test-support/code-disk';
import { intent, putIntent, resetSetupStore } from '../test-support/setup-intents';
import { resetShellStores } from '../test-support/shell-stores';
import { filesTool } from '../tools/code/files/FilesTool';
import { forgetDocuments, ownDocument, showDocument } from '../tools/code/files/documents';
import { fileKey, fileOfTab } from '../tools/code/files/tabs';
import { useViewer } from '../tools/code/viewer/viewer-store';
import { unstartedTitle } from './connect';
import { closeDialog, useDialogs } from './dialogs';
import { goToFolder, moveFiles, openFolder, openIn, whyNotOpen } from './open-folder';
import { runningWords } from './folder-words';
import { registerPlaceWork, type StillRunning } from './place-work';
import { PlaceLine } from './PlaceLine';
import { SessionDialogs } from './SessionDialogs';
import { beforeCloseUnstarted, discardEmptyChat, isBlankChat, isEmptyChat } from './setup-actions';
import { connectElsewhere, resetSpawnTargets, useRemoteSpawn, type SpawnTarget } from './spawn-target';

const [ONE, TWO] = ['11111111-1111-4111-8111-111111111101', '11111111-1111-4111-8111-111111111102'].map((id) => at(id as AppSessionId)) as [AppSessionId, AppSessionId];
const MAWS = at('proj-maws' as ProjectId);
const THERE: SpawnTarget = { machine: OTHER_MACHINE, name: 'studio', checkout: '/home/user/code/atlas', key: null, folder: { path: '/home/user/code/atlas', id: 'i', binding: 'f1.x' } };
const studio = (over: Partial<MachineState> = {}) => STUDIO(OTHER_MACHINE, { capabilities: [FOLDERS_CAPABILITY], ...over });
const roster = (...machines: MachineState[]) => act(() => useMachines.getState().applyRoster(machines));
const DRAFT = { doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Fix the login' }] }] }, attachments: [], updatedAt: '2026-12-30T00:00:00.000Z' };

let made: { projectId: ProjectId | null; location: Location | null }[];
let main: ReturnType<typeof installFakeMain>;
const offs: (() => void)[] = [];
beforeEach(() => {
  resetShellStores();
  resetSetupStore();
  resetSpawnTargets();
  forgetFolders();
  useNotices.setState({ notices: [] });
  made = [];
  main = installFakeMain((name) => ok(name === 'session.intent.discard' ? { leftover: null } : name === 'files.list' ? { root: null, path: '', entries: [], truncated: false } : undefined));
  const next = [ONE, TWO];
  offs.push(
    connectElsewhere(),
    registerPanelTool(filesTool),
    registerEmptyChats({ isEmpty: isEmptyChat, isBlank: isBlankChat, discard: discardEmptyChat }),
    registerCloseGuard('session', (ref) => (ref.kind === 'session' ? beforeCloseUnstarted(ref.appSessionId).then((r) => r === 'closed') : Promise.resolve(true))),
    registerSessionCreator(async (projectId, location) => {
      made.push({ projectId, location: location ?? null });
      const id = next.shift()!;
      putIntent(intent({ appSessionId: id, projectId, location: location ?? null }));
      return id;
    }),
  );
  roster(studio());
});
afterEach(() => {
  act(() => closeDialog());
  cleanup();
  offs.splice(0).forEach((off) => off());
  resetSpawnTargets();
  forgetFolders();
});

const chosen = (id: AppSessionId) => useRemoteSpawn.getState().chosen.get(id);
const tools = (id: AppSessionId) => workOf(id).map((tab) => (tab.kind === 'tool' ? tab.toolId : tab.kind));
const shown = () => useLayout.getState().shown;
const hold = (id: AppSessionId, target: SpawnTarget | null, over: object = {}) => {
  putIntent(intent({ appSessionId: id, location: null, ...over }));
  useSessions.getState().addUnstarted(id, { projectId: null, createdAt: '2026-12-30T00:00:00.000Z' });
  if (target !== null) act(() => useRemoteSpawn.getState().choose(id, target));
  act(() => {
    useLayout.getState().goTo(id);
    useLayout.getState().goTo(null);
  });
};
const FOLDER = { machine: OTHER_MACHINE, path: '/home/user/code/atlas/', label: 'Atlas' };
const open = (folder: Parameters<typeof openFolder>[0]) => act(() => openFolder(folder));

describe('Open folder', () => {
  it('on another machine: a chat set to it with Files beside it, and no session, project or question on this Mac', async () => {
    expect(await open({ ...FOLDER, registry: 'p-atlas' })).toBe(ONE);
    expect(made).toEqual([{ projectId: null, location: null }]);
    expect(chosen(ONE)).toEqual({ machine: OTHER_MACHINE, name: 'studio', checkout: '/home/user/code/atlas', key: null, label: 'Atlas', registry: 'p-atlas' });
    expect([shown(), tools(ONE)]).toEqual([ONE, ['files']]);
    expect(main.calls.map((call) => call.name).filter((name) => /project|session\.(create|spawn)|files\./.test(name))).toEqual([]);
  });

  it('on this Mac: a chat in the folder, in its project where it has one', async () => {
    await open({ machine: TEST_MACHINE, path: '/Users/me/code/maws', projectId: MAWS });
    expect(made).toEqual([{ projectId: MAWS, location: { kind: 'directory', path: '/Users/me/code/maws' } }]);
    expect([chosen(ONE), tools(ONE)]).toEqual([undefined, ['files']]);
  });

  it('goes to one that is open, as it was left, however often it is asked', async () => {
    hold(ONE, THERE);
    act(() => useLayout.getState().goTo(ONE));
    act(() => void useLayout.getState().openTab({ kind: 'diagnostics' }));
    act(() => useLayout.getState().goTo(null));
    expect(await open(FOLDER)).toBe(ONE);
    act(() => useLayout.getState().goTo(null));
    expect(await open(FOLDER)).toBe(ONE);
    expect([made, shown(), tools(ONE)]).toEqual([[], ONE, ['diagnostics']]);
  });

  it('goes to one that is open while its machine is away too, and asks nothing of it', async () => {
    hold(ONE, THERE, { draft: DRAFT });
    roster(studio({ state: 'down', since: '2026-12-01T00:00:00.000Z' }));
    expect(await open(FOLDER)).toBe(ONE);
    expect(shown()).toBe(ONE);
  });

  it('knows a folder by its machine: this Mac’s of the same path is another, and so is one of a machine of that name', async () => {
    hold(ONE, THERE);
    expect(openIn({ machine: TEST_MACHINE, path: '/home/user/code/atlas' })).toBeNull();
    expect(openIn({ machine: 'mch_a_new_studio_0001' as MachineRef, path: '/home/user/code/atlas' })).toBeNull();
    expect(openIn({ machine: OTHER_MACHINE, path: '/home/user/code/atlas-old' })).toBeNull();
    hold(TWO, null, { location: { kind: 'directory', path: '/home/user/code/atlas' } });
    expect(openIn({ machine: TEST_MACHINE, path: '/home/user/code/atlas' })).toBe(TWO);
    expect(openIn({ machine: OTHER_MACHINE, path: '/home/user/code/atlas' })).toBe(ONE);
    expect(openIn({ machine: OTHER_MACHINE, path: '/home/user/link-to-atlas', id: 'i' }), 'by what the machine calls it').toBe(ONE);
  });

  it('isn’t a session in the folder, nor a chat that became one', async () => {
    hold(ONE, THERE);
    act(() => useSessions.setState((s) => ({ records: new Map(s.records).set(ONE, record(ONE)) })));
    expect(openIn(FOLDER)).toBeNull();
  });

  // [the machine, why not]
  it.each<[Partial<MachineState> | null, string]>([
    [null, 'studio is no longer one of your machines'],
    [{ state: 'connecting', generation: 0 }, 'Connecting to studio'],
    [{ state: 'down', since: '2026-12-01T00:00:00.000Z' }, 'studio'],
    [{ capabilities: [] }, 'studio'],
    [{ owner: false }, 'Only studio’s owners can open a folder there'],
  ])('says why it can’t, and makes no chat: %o', async (over, words) => {
    useMachines.setState({ machines: new Map(), roster: 'unread', left: new Map() });
    roster(studio());
    roster(...(over === null ? [] : [studio(over)]));
    expect(whyNotOpen(OTHER_MACHINE)).toContain(words);
    expect(await open(FOLDER)).toBeNull();
    expect(made).toEqual([]);
    expect(useNotices.getState().notices.map((notice) => notice.text)).toEqual([whyNotOpen(OTHER_MACHINE)]);
    expect(whyNotOpen(TEST_MACHINE)).toBeNull();
  });
});

describe('a folder that moved', () => {
  it('takes the files open beside the chat along to where the person says it is, and no tab of another folder or machine', async () => {
    hold(ONE, THERE);
    act(() => goToFolder(ONE));
    const files = workOf(ONE)[0]!.id;
    const show = (machine: MachineRef, file: string) => act(() => useLayout.getState().setPanelParams(files, { machine, file } as never));
    const file = () => fileOfTab(useLayout.getState().panelParams[files])?.file;
    show(OTHER_MACHINE, '/home/user/code/atlas/src/main.ts');
    act(() => moveFiles(ONE, '/home/user/work/atlas'));
    expect(file(), 'nothing said that it moved').toBe('/home/user/code/atlas/src/main.ts');
    act(() => sayFolder(ONE, THERE, { at: 'refused', reason: 'gone' }));
    act(() => moveFiles(ONE, '/home/user/work/atlas'));
    expect(file()).toBe('/home/user/work/atlas/src/main.ts');
    show(TEST_MACHINE, '/home/user/code/atlas/src/main.ts');
    act(() => moveFiles(ONE, '/home/user/work/atlas'));
    expect(file()).toBe('/home/user/code/atlas/src/main.ts');
  });
});

describe('Discard of a chat in a folder', () => {
  const press = async (id: AppSessionId) => {
    render(<SessionDialogs />);
    let done!: Promise<boolean>;
    act(() => void (done = discardChat(id)));
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 2))));
    return { done, dialog: screen.queryByRole('alertdialog') ?? screen.queryByRole('dialog') };
  };

  it('says what goes and that the folder stays', async () => {
    hold(ONE, THERE, { draft: DRAFT });
    const { done, dialog } = await press(ONE);
    expect(dialog?.textContent).toContain('Discard this chat in atlas on studio?');
    expect(dialog?.textContent).toContain('What you wrote is lost. The folder on studio stays as it is.');
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(await act(() => done)).toBe(true);
    expect(useSessions.getState().unstarted.has(ONE)).toBe(false);
  });

  it('asks nothing where nothing would be lost', async () => {
    hold(ONE, THERE);
    const { done, dialog } = await press(ONE);
    expect(dialog).toBeNull();
    expect(await act(() => done)).toBe(true);
  });

  it('says what still runs there, once, and what can’t be told; New chat lets no such chat go', async () => {
    hold(ONE, THERE);
    act(() => goToFolder(ONE));
    const [tab] = workOf(ONE);
    let still: StillRunning = { running: [], unreached: [] };
    offs.push(registerPlaceWork({ holds: (chat) => chat === ONE, tabs: () => [tab!.id], running: async () => still }));
    expect([isEmptyChat(ONE), isBlankChat(ONE)]).toEqual([false, false]);
    still = { running: [{ program: 'vite', machine: 'studio' }], unreached: [] };
    const first = await press(ONE);
    expect(first.dialog?.textContent).toContain('vite is still running in a terminal on studio, and stops. The folder on studio stays as it is.');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await act(() => first.done)).toBe(false);
    expect(main.callsOf('session.intent.discard')).toEqual([]);
    cleanup();
    still = { running: [], unreached: [] }; // an idle shell: nothing to ask about
    expect(await act(() => discardChat(ONE))).toBe(true);
  });

  it.each<[StillRunning, string[]]>([
    [{ running: [{ program: null, machine: 'studio' }], unreached: [] }, ['A program is still running in a terminal on studio, and stops.']],
    [{ running: [{ program: 'vite', machine: 'studio' }, { program: 'cargo', machine: 'studio' }], unreached: [] }, ['vite and cargo are still running in terminals on studio, and stop.']],
    [{ running: [{ program: 'node', machine: 'studio' }, { program: 'node', machine: 'studio' }], unreached: ['mini'] }, ['2 programs are still running in terminals on studio, and stop.', 'mini doesn’t answer. Anything still running in a terminal there stops when it’s back.']],
  ])('in words: %o', (still, words) => expect(runningWords(still)).toEqual(words));
});

describe('the line’s press', () => {
  it('discards a chat whose machine left, and opens the browser for a folder that is gone', async () => {
    main = installFakeMain((name) => ok(name === 'machine.folders.list' ? { entries: [{ name: 'work', path: '/home/user/work', protected: false }], cursor: null } : { leftover: null }));
    hold(ONE, THERE);
    render(<PlaceLine appSessionId={ONE} />);
    act(() => sayFolder(ONE, THERE, { at: 'refused', reason: 'gone' }));
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Choose another…' })));
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 5))));
    expect(useDialogs.getState().open).toMatchObject({ kind: 'remoteSetup', request: { kind: 'folder', opens: true, tab: ONE, machine: OTHER_MACHINE, home: '/home/user' } });
    roster();
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Discard' })));
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 5))));
    expect(useSessions.getState().unstarted.has(ONE)).toBe(false);
  });
});

describe('what the review found', () => {
  it('another folder at the path of one a chat holds is not that one', () => {
    hold(ONE, THERE);
    expect(openIn({ machine: OTHER_MACHINE, path: '/home/user/code/atlas', id: 'another' })).toBeNull();
    hold(TWO, { ...THERE, folder: undefined }); // not opened yet: its path is all there is
    expect(openIn({ machine: OTHER_MACHINE, path: '/home/user/code/atlas', id: 'another' })).toBe(TWO);
  });

  it('a chat that starts in a worktree not made yet isn’t in the folder the worktree is made from', () => {
    putIntent(intent({ appSessionId: ONE, projectId: 'p-1' as never, location: { kind: 'newWorktree', repoRoot: '/r/atlas', name: 'fix', base: null } as never }));
    act(() => useRemoteSpawn.getState().choose(ONE, { ...THERE, key: 'k-atlas' as never }));
    expect(openIn({ machine: OTHER_MACHINE, path: '/home/user/code/atlas' })).toBeNull();
  });

  it('a file in a tab of its own moves along too, and one that another space shows stays', () => {
    hold(ONE, THERE);
    const tab = (path: string) => ({ kind: 'file', path, line: null, appSessionId: ONE, machine: OTHER_MACHINE }) as const;
    act(() => useLayout.getState().goTo(ONE));
    act(() => void useLayout.getState().openTab(tab('/home/user/code/atlas/a.ts')));
    act(() => void useLayout.getState().openTab(tab('/home/user/code/atlas/b.ts')));
    hold(TWO, null);
    act(() => useLayout.getState().goTo(TWO));
    act(() => void useLayout.getState().openTab({ ...tab('/home/user/code/atlas/b.ts'), appSessionId: TWO }));
    act(() => sayFolder(ONE, THERE, { at: 'refused', reason: 'gone' }));
    let went = false;
    act(() => void (went = moveFiles(ONE, '/home/user/work/atlas')));
    expect(went).toBe(true);
    const paths = (id: AppSessionId) => workOf(id).flatMap((one) => (one.kind === 'file' ? [one.path] : []));
    expect([paths(ONE), paths(TWO)]).toEqual([['/home/user/work/atlas/a.ts', '/home/user/code/atlas/b.ts'], ['/home/user/code/atlas/b.ts']]);
  });

  it('a file whose text on screen is this chat’s own and unsaved stays, whatever another chat has of the same path', () => {
    hold(ONE, THERE);
    act(() => useLayout.getState().goTo(ONE));
    const path = '/home/user/code/atlas/a.ts';
    act(() => void useLayout.getState().openTab({ kind: 'file', path, line: null, appSessionId: ONE, machine: OTHER_MACHINE }));
    const key = fileKey(OTHER_MACHINE, path);
    const own = ownDocument(ONE, key, 0);
    showDocument(ONE, own);
    const entries = (dirty: string) => act(() => useViewer.setState({ entries: new Map([key, own].map((id) => [id, { dirty: id === dirty } as never])) }));
    act(() => sayFolder(ONE, THERE, { at: 'refused', reason: 'gone' }));
    const move = () => {
      let went = false;
      act(() => void (went = moveFiles(ONE, '/home/user/work/atlas')));
      return went;
    };
    entries(own);
    expect(move(), 'its own text is unsaved').toBe(false);
    entries(key);
    expect(move(), 'the unsaved text is another’s').toBe(true);
    useViewer.setState({ entries: new Map() });
    forgetDocuments();
  });

  it('a folder there stays open where a tool that shows it is in every session, and is no New chat for this Mac', async () => {
    putIntent(intent({ appSessionId: ONE, location: null, elsewhere: THERE } as never));
    useSessions.getState().addUnstarted(ONE, { projectId: null, createdAt: '2026-12-30T00:00:00.000Z' });
    act(() => useLayout.getState().goTo(ONE));
    expect(chatAlone(ONE)).toBe(true);
    act(() => goToFolder(ONE));
    act(() => useLayout.getState().closeTab(workOf(ONE)[0]!.id));
    act(() => useLayout.setState({ panelPinned: [{ id: 'files', toolId: 'files', pinned: true }] }));
    expect([workOf(ONE), chatAlone(ONE)]).toEqual([[], false]);
    for (const toolId of ['source-control', 'review', 'browser']) {
      act(() => useLayout.setState({ panelPinned: [{ id: toolId, toolId, pinned: true }] })); // RW9 F4: the Git tools show the folder too
      expect([toolId, chatAlone(ONE)]).toEqual([toolId, toolId === 'browser']);
    }
    act(() => useLayout.setState({ panelPinned: [{ id: 'files', toolId: 'files', pinned: true }] }));
    act(() => putIntent(intent({ appSessionId: ONE, location: null, elsewhere: { ...THERE, checkout: null } } as never))); // the machine alone
    expect(chatAlone(ONE)).toBe(true);
  });

  it('New chat makes one of its own where the empty one is for a folder on another machine', async () => {
    offs.push(registerUnstartedTitle(unstartedTitle));
    putIntent(intent({ appSessionId: TWO, location: null, elsewhere: THERE } as never));
    useSessions.getState().addUnstarted(TWO, { projectId: null, createdAt: '2026-12-30T00:00:00.000Z' });
    act(() => useLayout.getState().goTo(TWO));
    expect(await act(() => newChat({ row: null }))).toBe(ONE);
  });
});
