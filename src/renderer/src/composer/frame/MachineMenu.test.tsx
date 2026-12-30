// "+ Session"'s machine menu (P5 O7 M4, "The machine menu", A5): beside the project chip of a New chat tab, this Mac by
// default, offering each up RL2 machine (2026-11-06: with or without a project, the local project's checkout there taken
// when it holds one); another machine chosen, the chip names it, and no line under the row says it again (the word cut,
// C67). While the machines are asked, a quiet spinner (C71). 2026-12-01 (the owner's ruling): two levels, This Mac and
// Remote machine ›, the second naming the remote chosen; the submenu searches the machines and ends with Add machine…,
// the picker of board 934 (once the Org page's enrollment sheet), greyed with the page's reason for someone who may not enroll. No RL2 machine up, the
// chip shows only while this Mac may enroll one.
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { ProjectRecord } from '@shared/ipc/schema';
import type { MachineState } from '@shared/ipc/schema/machines';
import { addressOf } from '@shared/machine/address';
import type { OrgKey } from '@shared/machine/org-key';
import { project } from '../../../../../test/support/builders';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../../test/support/machine';
import { ipc } from '../../ipc/client';
import { accessibleDescription } from '../../test-support/accessible-text';
import { useDialogs } from '../../sessions/dialogs';
import { resetRemoteSpawn, spawnTargetOf, useRemoteSpawn } from '../../sessions/remote-spawn';
import { SessionDialogs } from '../../sessions/SessionDialogs';
import { ORG } from '../../settings-tab/copy';
import { EnrollNewMachine } from '../../settings-tab/org/EnrollSheet';
import { REGISTERED, ROOT, signing, VIEW } from '../../settings-tab/org/test-support';
import type { MachineRef } from '@shared/machine/ref';
import { atTime } from '@shared/machine/page-words';
import { MACHINE } from '../../machine/copy';
import { useLayout } from '../../stores/layout';
import { useMachines } from '../../stores/machines';
import { useOrgEnroll } from '../../stores/org-enroll';
import { useSessions } from '../../stores/sessions';
import { ADD } from '../../machines-add/copy';
import { MACHINE_WORDS, MachineMenu } from './MachineMenu';

const TAB = addressOf(TEST_MACHINE, 'new-1' as AppSessionId);
const THIRD = 'ThirdMachineRef0000000' as MachineRef;
const KEY = 'repo:github.com/acme/app' as OrgKey;
const up = (ref: MachineRef, name: string, over: Partial<MachineState> = {}): MachineState => ({ ref, name, local: false, state: 'up', since: '2026-10-31T10:00:00Z', generation: 1, carrier: 'relay', ...over });
const LOCAL: MachineState = { ...up(TEST_MACHINE, 'This Mac'), local: true, carrier: undefined };
const theirs = (over: Partial<ProjectRecord> = {}): ProjectRecord => ({ ...project('app', 0), id: addressOf(OTHER_MACHINE, 'app' as ProjectId), directory: '/srv/app', org: { key: KEY, name: 'app', source: 'remote', smnsId: null }, ...over });
// the tab's local project, whose record's label is the org project the menu looks for on the other machines
const HERE = addressOf(TEST_MACHINE, 'here' as ProjectId);
const view = (key: string | null = KEY) => {
  if (key !== null) useSessions.setState({ projects: new Map([[HERE, { ...project('here', 0), id: HERE, org: { key: key as OrgKey, name: 'app', source: 'remote', smnsId: null } }]]) });
  return render(<MachineMenu appSessionId={TAB} projectId={key === null ? null : HERE} projectKey={key} disabled={null} />);
};
// The org as Settings › Org reads it: an admin whose Mac signs (a root's signer in the status, VIEW naming them admin)
// and a member.
const SIGNING = signing(ROOT);
const ADMIN = { status: SIGNING, view: VIEW };
const MEMBER = { status: SIGNING, view: { ...VIEW, members: VIEW.members.map((m) => (m.you ? { ...m, role: 'member' as const } : m)) } };

type User = ReturnType<typeof userEvent.setup>;
// The chip's first level; and its submenu, opened from the second row (named Remote machine, or the remote chosen) by
// the keyboard, as the "+" menu's suites open theirs: jsdom lays nothing out, so Radix's pointer grace between a row and
// its submenu has no area and the pointer's way to a submenu row would close it.
async function openMenu(user: User, chip = 'This Mac') {
  await user.click(screen.getByRole('button', { name: `Machine ${chip}` }));
  return screen.getByRole('menu', { name: MACHINE_WORDS.menu });
}
async function openSub(user: User, menu: HTMLElement, row: string = MACHINE_WORDS.remote) {
  act(() => within(menu).getByRole('menuitem', { name: row }).focus());
  await user.keyboard('{ArrowRight}');
  return screen.findByRole('menu', { name: MACHINE_WORDS.machines });
}
async function openMachines(user: User, chip = 'This Mac') {
  return openSub(user, await openMenu(user, chip), chip === 'This Mac' ? MACHINE_WORDS.remote : chip);
}
// each radio row's name (its first part; the check beside it is hidden from the name) and whether it is checked
const radios = (menu: HTMLElement) => within(menu).getAllByRole('menuitemradio').map((item) => [item.getAttribute('aria-label') ?? item.firstElementChild?.textContent, item.getAttribute('aria-checked')]);

beforeEach(() => {
  resetRemoteSpawn();
  useMachines.getState().applyRoster([LOCAL, up(OTHER_MACHINE, 'mini')]);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useMachines.setState({ roster: 'unread', machines: new Map(), loaded: new Set() });
  useSessions.setState({ projects: new Map(), unstarted: new Map(), registry: { projects: [], keys: {}, moved: {}, removals: [], seen: {} } });
  useOrgEnroll.setState({ status: null, view: null });
  useDialogs.setState({ open: null });
  useLayout.setState({ destination: null });
});

describe('the machine menu', () => {
  it('opens on two rows, This Mac chosen and Remote machine, whose submenu offers the machines with this project’s checkout; once one is chosen the chip and the second row name it', async () => {
    const invoke = vi.spyOn(ipc, 'invoke').mockResolvedValue({ ok: true, value: { projects: [theirs()], revision: 1 } } as never);
    view();
    const user = userEvent.setup();
    const menu = await openMenu(user);
    expect(radios(menu), 'This Mac, chosen: the first level’s one radio').toEqual([['This Mac', 'true']]);
    expect(accessibleDescription(within(menu).getByRole('menuitemradio', { name: 'This Mac' }))).toBe(MACHINE_WORDS.localLine);
    const remote = within(menu).getByRole('menuitem', { name: MACHINE_WORDS.remote });
    expect([remote.getAttribute('aria-haspopup'), remote.textContent]).toEqual(['menu', `${MACHINE_WORDS.remote}›`]);
    const machines = await openSub(user, menu);
    await waitFor(() => expect(radios(machines)).toEqual([['mini', 'false']]));
    expect(invoke).toHaveBeenCalledWith('session.projects.list', undefined, { machine: OTHER_MACHINE });
    await user.click(within(machines).getByRole('menuitemradio', { name: 'mini' }));
    expect(spawnTargetOf(TAB, KEY)).toEqual({ machine: OTHER_MACHINE, name: 'mini', checkout: '/srv/app', key: KEY });
    expect(screen.queryByRole('menu'), 'a choice closes the menu').toBeNull();
    expect(document.body.textContent, 'C67: no line under the row').not.toMatch(/Lane B|inference route/);
    const again = await openMenu(user, 'mini');
    expect(radios(again), 'This Mac no longer chosen').toEqual([['This Mac', 'false']]);
    const chosenRow = within(again).getByRole('menuitem', { name: 'mini' });
    expect(chosenRow.textContent, 'the second row names the remote chosen, what it is under it, with its check').toBe('miniRemote machine✓›');
    expect(accessibleDescription(chosenRow)).toBe(MACHINE_WORDS.remote);
    const listed = await openSub(user, again, 'mini');
    await waitFor(() => expect(radios(listed)).toEqual([['mini', 'true']]));
    await user.click(within(again).getByRole('menuitemradio', { name: 'This Mac' }));
    expect(spawnTargetOf(TAB, KEY)).toBeNull();
    expect(screen.getByRole('button', { name: 'Machine This Mac' })).toBeTruthy();
  });

  it('falls back to no place on a machine with no checkout of the local project, and one where the member can’t start chats says so in its row, which leads to its page', async () => {
    useMachines.getState().applyRoster([LOCAL, up(OTHER_MACHINE, 'mini'), up(THIRD, 'vm', { rights: ['shell'] })]);
    vi.spyOn(ipc, 'invoke').mockResolvedValue({ ok: true, value: { projects: [theirs({ org: undefined })], revision: 1 } } as never); // no checkout of this project
    view();
    const user = userEvent.setup();
    const machines = await openMachines(user);
    const closed = await within(machines).findByRole('menuitem', { name: 'vm' });
    expect(closed.textContent, 'the reason shown in the row, not only a tooltip').toBe('vmYou can’t start chats on vmSee why ›');
    expect(accessibleDescription(closed)).toBe('You can’t start chats on vm');
    await user.click(closed);
    expect([spawnTargetOf(TAB, KEY), useLayout.getState().destination], 'nothing is chosen').toEqual([null, { kind: 'machine', ref: THIRD }]);
    await user.click(await within(await openMachines(user)).findByRole('menuitemradio', { name: 'mini' }));
    expect(spawnTargetOf(TAB, KEY)).toEqual({ machine: OTHER_MACHINE, name: 'mini', checkout: null, key: null });
    expect(useDialogs.getState().open).toBeNull(); // no sheet: the project chip offers mini's places
  });

  it('keeps the place and the trust a setup accepted when the same machine is chosen again', async () => {
    vi.spyOn(ipc, 'invoke').mockResolvedValue({ ok: true, value: { projects: [theirs()], revision: 1 } } as never);
    useRemoteSpawn.getState().choose(TAB, { machine: OTHER_MACHINE, name: 'mini', checkout: '/Users/mini/notes', key: null, label: 'notes', trust: 'accepted' });
    view();
    const user = userEvent.setup();
    const machines = await openMachines(user, 'mini');
    await user.click(await within(machines).findByRole('menuitemradio', { name: 'mini' }));
    expect(spawnTargetOf(TAB, KEY)).toEqual({ machine: OTHER_MACHINE, name: 'mini', checkout: '/Users/mini/notes', key: null, label: 'notes', trust: 'accepted' });
  });

  // The project registry's M11 (re-review, finding 1): a New chat in a project with no folder here, opened on one of its
  // locations, keeps that project: another machine chosen takes the project's location there from the registry.
  it('in a project with no folder here, keeps the project when another machine is chosen, its location there from the registry', async () => {
    const P = '5d8e1c72-4b3a-4f6e-8d9c-0a1b2c3d4e5f';
    const at = (ref: MachineRef, pid: string) => ({ machine: ref, pid, path: `/srv/${pid}`, key: `folder:${ref}:${pid}` as OrgKey, name: pid, source: 'folder' as const, acts: true });
    useMachines.getState().applyRoster([LOCAL, up(OTHER_MACHINE, 'mini'), up(THIRD, 'vm')]);
    useSessions.setState({
      unstarted: new Map([[TAB, { projectId: null, createdAt: '2026-11-10T09:00:00Z', registry: P }]]),
      registry: { projects: [{ id: P, name: 'scrape', hub: true, renamable: true, locations: [at(OTHER_MACHINE, 'p-a'), at(THIRD, 'p-b')] }], keys: {}, moved: {}, removals: [], seen: {} },
    });
    useRemoteSpawn.getState().choose(TAB, { machine: OTHER_MACHINE, name: 'mini', checkout: '/srv/p-a', key: null, label: 'scrape', registry: P });
    const invoke = vi.spyOn(ipc, 'invoke');
    view(null);
    const user = userEvent.setup();
    const machines = await openMachines(user, 'mini');
    await user.click(await within(machines).findByRole('menuitemradio', { name: 'vm' }));
    expect(spawnTargetOf(TAB, null)).toEqual({ machine: THIRD, name: 'vm', checkout: '/srv/p-b', key: null, label: 'scrape', registry: P });
    expect(invoke).not.toHaveBeenCalledWith('session.projects.list', undefined, expect.anything());
  });

  it('is a menu the keyboard walks: → opens the submenu on its search, ↓ goes into the list and ↑ back, ← and Esc close one level at a time', async () => {
    useMachines.getState().applyRoster([LOCAL, up(OTHER_MACHINE, 'mini'), up(THIRD, 'vm')]);
    view(null);
    const user = userEvent.setup();
    act(() => screen.getByRole('button', { name: 'Machine This Mac' }).focus());
    await user.keyboard('{Enter}');
    const menu = screen.getByRole('menu', { name: MACHINE_WORDS.menu });
    await waitFor(() => expect(document.activeElement).toBe(within(menu).getByRole('menuitemradio', { name: 'This Mac' })));
    await user.keyboard('{ArrowDown}');
    const remote = within(menu).getByRole('menuitem', { name: MACHINE_WORDS.remote });
    expect(document.activeElement).toBe(remote);
    await user.keyboard('{ArrowRight}');
    const machines = await screen.findByRole('menu', { name: MACHINE_WORDS.machines });
    const search = within(machines).getByRole('textbox', { name: MACHINE_WORDS.search });
    expect(document.activeElement, '→ lands on the search').toBe(search);
    await user.keyboard('v');
    await waitFor(() => expect(radios(machines).map(([name]) => name)).toEqual(['vm']));
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(within(machines).getByRole('menuitemradio', { name: 'vm' }));
    await user.keyboard('{ArrowUp}');
    expect(document.activeElement, '↑ from the first row, back to the search').toBe(search);
    await user.keyboard('{ArrowLeft}');
    expect(screen.getByRole('menu', { name: MACHINE_WORDS.machines }), '← in the typed search moves its caret').toBeTruthy();
    await user.keyboard('{ArrowLeft}');
    expect(screen.queryByRole('menu', { name: MACHINE_WORDS.machines }), '← at the field’s start closes the submenu').toBeNull();
    expect(document.activeElement).toBe(remote);
    await user.keyboard('{Enter}');
    expect(document.activeElement, 'Enter opens it again').toBe(within(await screen.findByRole('menu', { name: MACHINE_WORDS.machines })).getByRole('textbox', { name: MACHINE_WORDS.search }));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu', { name: MACHINE_WORDS.machines }), 'Esc closes the submenu alone').toBeNull();
    expect([screen.queryByRole('menu', { name: MACHINE_WORDS.menu }) !== null, document.activeElement]).toEqual([true, remote]);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu', { name: MACHINE_WORDS.menu }), 'and again the menu').toBeNull();
    expect(spawnTargetOf(TAB, null)).toBeNull();
  });

  it('ends the submenu with Add machine…, which opens the picker (board 934) carrying this chat, for an admin whose Mac signs', async () => {
    useOrgEnroll.setState(ADMIN);
    vi.spyOn(ipc, 'invoke').mockResolvedValue({ ok: true, value: { hosts: [], problem: null } } as never); // ssh.hosts
    render(
      <>
        <MachineMenu appSessionId={TAB} projectId={null} projectKey={null} disabled={null} />
        <SessionDialogs />
      </>,
    );
    const user = userEvent.setup();
    const machines = await openMachines(user);
    expect(within(machines).getAllByRole('menuitem').at(-1)?.textContent, 'the last row').toBe(`+${MACHINE_WORDS.add}`);
    const add = within(machines).getByRole('menuitem', { name: MACHINE_WORDS.add });
    expect(add.getAttribute('aria-disabled')).toBeNull();
    await user.click(add);
    expect(useDialogs.getState().open).toEqual({ kind: 'addMachine', chat: { appSessionId: TAB, projectId: null, projectKey: null } });
    expect(await screen.findByRole('dialog', { name: ADD.pickerTitle })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: ADD.search }), 'the picker’s search').toBeTruthy();
    expect(screen.queryByRole('menu'), 'the menu closed behind it').toBeNull();
  });

  it('judges Add machine… by the status org.changed publishes, not the older view, and the sheet offers its start by the same judgment', async () => {
    useOrgEnroll.setState({ status: REGISTERED, view: { ...VIEW, maySign: true } }); // the view still says this Mac signs; the status no longer does
    const { unmount } = view(null);
    const user = userEvent.setup();
    let add = within(await openMachines(user)).getByRole('menuitem', { name: MACHINE_WORDS.add });
    expect([add.getAttribute('aria-disabled'), accessibleDescription(add)]).toEqual(['true', ORG.enrollCantSign]);
    unmount();
    useOrgEnroll.setState({ status: SIGNING, view: { ...VIEW, maySign: false } }); // the view lags behind a Mac that signs now
    const shown = view(null);
    add = within(await openMachines(user)).getByRole('menuitem', { name: MACHINE_WORDS.add });
    expect(add.getAttribute('aria-disabled')).toBeNull();
    shown.unmount();
    const sheet = render(<EnrollNewMachine chat={null} onClose={() => {}} />);
    expect(screen.getByRole('button', { name: ORG.makeCode }), 'a start offered').toBeTruthy();
    expect(screen.queryByText(ORG.enrollCantSign)).toBeNull();
    sheet.unmount();
    useOrgEnroll.setState({ status: REGISTERED, view: { ...VIEW, maySign: true } });
    render(<EnrollNewMachine chat={null} onClose={() => {}} />);
    expect(screen.queryByRole('button', { name: ORG.makeCode }), 'no start main would refuse').toBeNull();
    expect(screen.getByText(ORG.enrollCantSign)).toBeTruthy();
  });

  it('lets Tab and Shift+Tab in the search leave the menu, both levels closed, for what Tab from the chip reaches', async () => {
    render(
      <>
        <button type="button">before</button>
        <MachineMenu appSessionId={TAB} projectId={null} projectKey={null} disabled={null} />
        <button type="button">after</button>
      </>,
    );
    const user = userEvent.setup();
    const search = within(await openMachines(user)).getByRole('textbox', { name: MACHINE_WORDS.search });
    expect(document.activeElement).toBe(search);
    await user.keyboard('{Tab}');
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'after' })));
    expect(screen.queryByRole('menu')).toBeNull();
    await openMachines(user);
    await user.keyboard('{Shift>}{Tab}{/Shift}');
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'before' })));
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('with no RL2 machine up, shows for an admin whose Mac signs, its submenu saying there is no other machine, and is absent for anyone else', async () => {
    useMachines.getState().applyRoster([LOCAL, up(OTHER_MACHINE, 'profile-b', { carrier: 'socket' })]);
    useOrgEnroll.setState(MEMBER);
    const { unmount } = view(null);
    expect(screen.queryByRole('button', { name: /^Machine / }), 'a member').toBeNull();
    unmount();
    useOrgEnroll.setState(ADMIN);
    view(null);
    const machines = await openMachines(userEvent.setup());
    expect(await within(machines).findByText(MACHINE_WORDS.none)).toBeTruthy();
    expect(within(machines).queryAllByRole('menuitemradio')).toEqual([]);
    expect(within(machines).getByRole('menuitem', { name: MACHINE_WORDS.add }).getAttribute('aria-disabled')).toBeNull();
  });

  it('lists a machine that doesn’t answer with when it was last heard from, and asks it nothing', async () => {
    const at = new Date(Date.now() - 3 * 60_000);
    useMachines.getState().applyRoster([LOCAL, up(OTHER_MACHINE, 'mini', { state: 'down', carrier: undefined, since: at.toISOString() }), up(THIRD, 'vm', { state: 'connecting', carrier: undefined, generation: 0 })]);
    const invoke = vi.spyOn(ipc, 'invoke');
    view();
    const machines = await openMachines(userEvent.setup());
    const silent = await within(machines).findByRole('menuitem', { name: 'mini' });
    expect(accessibleDescription(silent)).toBe(`Doesn’t answer. Last heard from at ${atTime(at.getTime(), Date.now())}.`);
    const coming = within(machines).getByRole('menuitemradio', { name: 'vm' });
    expect(accessibleDescription(coming), 'one on its way can be chosen').toBe('Connecting to vm…');
    expect(within(machines).getAllByText(/^See why/)).toHaveLength(1);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('a machine whose Claude Code was signed out at the last look says so, is looked at again, and can be chosen all the same', async () => {
    const heard = { at: new Date().toISOString(), live: true, may: { chat: true, terminal: true, folder: true }, facts: { parts: { chats: { is: 'ok' }, claude: { is: 'signed-out', looked: new Date().toISOString() } }, needs: { chat: ['chats', 'claude'] } } };
    useMachines.getState().applyRoster([LOCAL, up(OTHER_MACHINE, 'mini', { rights: ['spawn'], said: { heard } } as unknown as Partial<MachineState>)]);
    const invoke = vi.spyOn(ipc, 'invoke').mockResolvedValue({ ok: true, value: { answered: true } } as never);
    view(null);
    const user = userEvent.setup();
    const machines = await openMachines(user);
    const row = await within(machines).findByRole('menuitemradio', { name: 'mini' });
    expect(accessibleDescription(row)).toBe('Claude Code on mini isn’t signed in');
    expect(within(machines).getByRole('menuitem', { name: 'See why: mini' })).toBeTruthy();
    expect(invoke.mock.calls.filter(([name]) => name === 'machines.check')).toEqual([['machines.check', { machine: OTHER_MACHINE }]]);
    await user.click(row);
    expect(spawnTargetOf(TAB, null)?.machine).toBe(OTHER_MACHINE);
  });

  it('while the person’s machines aren’t read, says that and never that there are none', async () => {
    useMachines.setState({ roster: 'unread', machines: new Map() });
    useOrgEnroll.setState(ADMIN);
    view(null);
    const user = userEvent.setup();
    const machines = await openMachines(user);
    expect(await within(machines).findByText(MACHINE.notYet)).toBeTruthy();
    act(() => useMachines.getState().rosterFailed());
    expect(within(machines).getByText(MACHINE_WORDS.unread)).toBeTruthy();
    expect(within(machines).queryByText(MACHINE_WORDS.none)).toBeNull();
    act(() => useMachines.getState().applyRoster([LOCAL, up(OTHER_MACHINE, 'mini')]));
    expect(await within(machines).findByRole('menuitemradio', { name: 'mini' }), 'read while the menu is open').toBeTruthy();
  });

  it('names the machine the chat is set to while it is away, and offers this Mac', async () => {
    useOrgEnroll.setState({ status: null, view: null });
    act(() => useMachines.getState().applyRoster([LOCAL, { ...up(OTHER_MACHINE, 'mini'), state: 'down' } as never]));
    view();
    expect(screen.getByRole('button', { name: 'Machine This Mac' }), 'its one other machine is away, and the menu says why').toBeTruthy();
    act(() => useRemoteSpawn.getState().choose(TAB, { machine: OTHER_MACHINE, name: 'mini', checkout: '/srv/app', key: KEY }));
    const user = userEvent.setup();
    await user.click(within(await openMenu(user, 'mini')).getByRole('menuitemradio', { name: 'This Mac' }));
    expect(spawnTargetOf(TAB, KEY)).toBeNull();
  });
});
