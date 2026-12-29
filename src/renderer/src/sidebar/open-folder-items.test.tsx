// Where Open folder stands (RW9 F2, docs/doperpowers/specs/2026-12-30-rw9-folder-before-a-chat-design.md): a project's row
// and its locations, and a started session's folder, each naming the machine the folder is on, this Mac's among them.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ContextMenu } from 'radix-ui';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import { FOLDERS_CAPABILITY } from '@shared/ipc/remote-unavailable';
import type { MachineState } from '@shared/ipc/schema/machines';
import { addressOf } from '@shared/machine/address';
import type { OrgKey } from '@shared/machine/org-key';
import type { MachineRef } from '@shared/machine/ref';
import type { Location } from '@shared/sessions/intent';
import { project, record } from '../../../../test/support/builders';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { registerSessionCreator } from '../keymap/actions-runtime';
import { registerPanelTool } from '../panel/host';
import { OpenSessionFolder } from '../sessions/OpenSessionFolder';
import { resetSpawnTargets, useRemoteSpawn } from '../sessions/spawn-target';
import { useMachines } from '../stores/machines';
import type { OrgProjectLocation, RegistryProject } from '../stores/registry';
import { useSessions } from '../stores/sessions';
import { installFakeMain, ok } from '../test-support/code';
import { STUDIO } from '../test-support/code-disk';
import { intent, putIntent, resetSetupStore } from '../test-support/setup-intents';
import { resetShellStores } from '../test-support/shell-stores';
import { filesTool } from '../tools/code/files/FilesTool';
import { foldersOf, OpenFolderItems } from './open-folder-items';
import { ProjectLocations } from './ProjectLocations';

const NEW = at('11111111-1111-4111-8111-111111111101' as AppSessionId);
const MINI = 'mch_mini_0000000000001' as MachineRef;
const machine = (over: Partial<MachineState> = {}) => STUDIO(OTHER_MACHINE, { capabilities: [FOLDERS_CAPABILITY], ...over });
const location = (ref: MachineRef, path: string, over: Partial<OrgProjectLocation> = {}): OrgProjectLocation => ({ machine: ref, pid: 'p-atlas', path, key: 'k' as OrgKey, name: 'atlas', source: 'folder', acts: true, ...over });
const registered = (...locations: OrgProjectLocation[]): RegistryProject => ({ id: 'reg-atlas', name: 'Atlas', hub: true, renamable: true, locations });
const LOCAL = location(TEST_MACHINE, '/Users/dana/code/atlas');
const REMOTE = location(OTHER_MACHINE, '/home/dana/code/atlas');
const P = at('p-atlas' as ProjectId);
const RECORD = project(P, 0, { name: 'Atlas', directory: LOCAL.path });

let made: { projectId: ProjectId | null; location: Location | null }[];
const offs: (() => void)[] = [];
beforeEach(() => {
  resetShellStores();
  resetSetupStore();
  resetSpawnTargets();
  made = [];
  installFakeMain((name) => ok(name === 'files.list' ? { root: null, path: '', entries: [], truncated: false } : undefined));
  offs.push(
    registerPanelTool(filesTool),
    registerSessionCreator(async (projectId, place) => {
      made.push({ projectId, location: place ?? null });
      putIntent(intent({ appSessionId: NEW, projectId, location: place ?? null }));
      return NEW;
    }),
  );
  act(() => useMachines.getState().applyRoster([machine(), machine({ ref: MINI, name: 'mini', state: 'down', since: '2026-12-01T00:00:00.000Z' })]));
});
afterEach(() => {
  cleanup();
  offs.splice(0).forEach((off) => off());
  resetSpawnTargets();
});
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 2))));
const chosen = () => useRemoteSpawn.getState().chosen.get(NEW);

const menu = async (folders: Parameters<typeof OpenFolderItems>[0]['folders']) => {
  render(
    <ContextMenu.Root>
      <ContextMenu.Trigger>row</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content>
          <OpenFolderItems folders={folders} />
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>,
  );
  fireEvent.contextMenu(screen.getByText('row'));
  return within(await screen.findByRole('menu')).getAllByRole('menuitem');
};

describe('in a project’s menu', () => {
  it('is one row for this Mac’s folder, opened in the project', async () => {
    const [item, ...more] = await menu(foldersOf(RECORD, undefined));
    expect([item!.textContent, more]).toEqual(['Open folder', []]);
    fireEvent.click(item!);
    await settle();
    expect(made).toEqual([{ projectId: P, location: { kind: 'directory', path: LOCAL.path } }]);
  });

  it('names the machine where the folder is on another one', async () => {
    const [item] = await menu(foldersOf(project(addressOf(OTHER_MACHINE, 'p-atlas' as ProjectId), 0, { directory: REMOTE.path }), registered(REMOTE)));
    expect(item!.textContent).toBe('Open folder on studio');
    fireEvent.click(item!);
    await settle();
    expect(made).toEqual([{ projectId: null, location: null }]);
    expect(chosen()).toMatchObject({ machine: OTHER_MACHINE, checkout: REMOTE.path, label: 'Atlas', registry: 'reg-atlas' });
  });

  it('asks which where there are several, this Mac first, and leaves out a folder that is missing or no machine of yours', async () => {
    const away = location(MINI, '/Users/dana/atlas');
    const folders = foldersOf(RECORD, registered(REMOTE, away, LOCAL, location(OTHER_MACHINE, '/gone', { state: 'missing' }), location(OTHER_MACHINE, '/theirs', { acts: false })));
    expect(folders.map((f) => [f.machine, f.path])).toEqual([[TEST_MACHINE, LOCAL.path], [OTHER_MACHINE, REMOTE.path], [MINI, away.path]]);
    const [sub] = await menu(folders);
    fireEvent.click(sub!);
    const menus = await screen.findAllByRole('menu');
    const items = within(menus.at(-1)!).getAllByRole('menuitem');
    expect(items.map((item) => [item.textContent, item.getAttribute('aria-disabled')])).toEqual([
      ['This Mac~/code/atlas', null],
      ['studio~/code/atlas', null],
      [expect.stringContaining('mini'), 'true'], // away: says why
    ]);
  });
});

describe('beside a project’s locations', () => {
  it('is on each folder that can be opened now, and opens that machine’s', async () => {
    render(<ProjectLocations project={registered(LOCAL, REMOTE, location(MINI, '/Users/dana/atlas'))} view={{ machine: (ref) => ({ name: ref === TEST_MACHINE ? 'This Mac' : ref === OTHER_MACHINE ? 'studio' : 'mini', local: ref === TEST_MACHINE, up: ref !== MINI, since: null }), seen: {} }} />);
    expect(screen.getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual(['Open folder, ~/code/atlas on This Mac', 'Open folder, /home/dana/code/atlas on studio']);
    fireEvent.click(screen.getByRole('button', { name: 'Open folder, /home/dana/code/atlas on studio' }));
    await settle();
    expect(chosen()).toMatchObject({ machine: OTHER_MACHINE, checkout: REMOTE.path, registry: 'reg-atlas' });
  });
});

describe('in a started session’s location', () => {
  const show = (id: AppSessionId, over: Partial<SessionRecord>) => {
    act(() => useSessions.setState((s) => ({ records: new Map(s.records).set(id, record(id, over)) })));
    render(<OpenSessionFolder appSessionId={id} onOpened={() => {}} />);
    return screen.queryByRole('button', { name: 'Open folder' });
  };

  it('opens the folder on the session’s own machine', async () => {
    fireEvent.click(show(addressOf(OTHER_MACHINE, 's1' as AppSessionId), { directory: '/home/dana/code/atlas', projectId: addressOf(OTHER_MACHINE, 'p-atlas' as ProjectId) })!);
    await settle();
    expect(made).toEqual([{ projectId: null, location: null }]);
    expect(chosen()).toMatchObject({ machine: OTHER_MACHINE, checkout: '/home/dana/code/atlas', key: null });
  });

  it('opens a worktree on this Mac as that worktree', async () => {
    const repoRoot = '/Users/dana/code/atlas';
    fireEvent.click(show(at('s1' as AppSessionId), { directory: `${repoRoot}/.claude/worktrees/tabs`, projectId: P })!);
    await settle();
    expect(made).toEqual([{ projectId: P, location: { kind: 'existingWorktree', repoRoot, path: `${repoRoot}/.claude/worktrees/tabs` } }]);
    expect(chosen()).toBeUndefined();
  });

  it('is not there for a session with no folder', () => {
    expect(show(at('s1' as AppSessionId), { directory: '' })).toBeNull();
  });
});
