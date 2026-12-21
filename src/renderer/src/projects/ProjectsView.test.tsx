import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PreloadBridge, ProjectRecord } from '@shared/ipc/schema';
import { project, record } from '../../../../test/support/builders';
import { fakeClient } from '../../../../test/support/fake-client';
import { at, OTHER_MACHINE } from '../../../../test/support/machine';
import { addressOf, bareOf } from '@shared/machine/address';
import { registerSessionActions } from '../sessions/actions';
import { closeDialog, useDialogs } from '../sessions/dialogs';
import { useSessions } from '../stores/sessions';
import { resetShellStores } from '../test-support/shell-stores';
import { ProjectsView } from './ProjectsView';
import { AddProject } from '../sidebar/AddProject';
import { accessibleDescription } from '../test-support/accessible-text';

// P5 O6 M2: a project as the page holds it: addressed, named and placed as the builder names and places the bare id
const projectOnPage = (id: string, order: number, over: Partial<ProjectRecord> = {}) => project(at(id), order, { name: id, directory: `/work/${id}`, ...over });
const added = projectOnPage('atlas-personal', 0, { name: 'atlas', directory: '/work/personal/atlas' });
const discovered = projectOnPage('atlas-team', 1, { name: 'atlas', directory: '/work/team/atlas', discovered: true });
const hidden = projectOnPage('notes', 2, { directory: '/work/writing/notes', hidden: true });
const choices = [added, discovered, hidden];
// Main (the fake bridge) answers with its own ids, bare
const asMain = (p: ProjectRecord): ProjectRecord => ({ ...p, id: bareOf(p.id) });
const offs: (() => void)[] = [];
let fake: ReturnType<typeof fakeClient>;

function setProjects(projects: ProjectRecord[], loaded = true) {
  act(() => useSessions.setState({ projects: new Map(projects.map((p) => [p.id, p])), loaded }));
}
const row = (name: string) => screen.getByRole('listitem', { name });
const show = (name: string) => within(row(name)).getByRole('button', { name: `Show in sidebar: ${name}` });
const hide = (name: string) => within(row(name)).getByRole('button', { name: `Hide from sidebar: ${name}` });
const answerRemoval = (yes: boolean) => {
  const dialog = useDialogs.getState().open;
  expect(dialog?.kind).toBe('confirm');
  if (dialog?.kind === 'confirm') act(() => dialog.answer(yes));
  act(() => closeDialog());
};

beforeEach(() => {
  resetShellStores();
  setProjects(choices);
  fake = fakeClient();
  window.maws = fake.client as unknown as PreloadBridge;
});
afterEach(() => {
  cleanup();
  closeDialog();
  offs.splice(0).forEach((off) => off());
  delete (window as { maws?: PreloadBridge }).maws;
});

describe('Projects sidebar membership', () => {
  it('puts sidebar projects first on the page and in Add project, followed by hidden projects, then discoveries', async () => {
    const mine = projectOnPage('z-workstation', 0);
    const other = projectOnPage('b-notes', 1);
    const hidden = projectOnPage('y-hidden', 2, { hidden: true });
    const discovered = projectOnPage('a-temporary', 3, { discovered: true });
    setProjects([discovered, hidden, other, mine]);
    render(<><ProjectsView /><AddProject /></>);
    const lists = screen.getAllByRole('list');
    expect(lists.map((list) => list.getAttribute('aria-label'))).toEqual(['In sidebar', 'Hidden', 'Discovered']); // the word cut (W130)
    expect(screen.getAllByRole('heading', { level: 2 }).map((head) => head.textContent)).toEqual(['In sidebar', 'Hidden', 'Discovered']);
    expect(document.body.textContent, 'the word cut (W129): no sentence at the top').not.toContain('Choose projects to keep in your sidebar');
    const z = screen.getByRole('listitem', { name: 'z-workstation' });
    expect(within(z).getByText(mine.directory), 'W132: the folder path under the name').toBeTruthy();
    expect(within(z).getByRole('button', { name: 'Hide from sidebar: z-workstation' }).textContent, 'W131').toBe('Hide from sidebar');
    expect(screen.getAllByRole('listitem').map((r) => r.getAttribute('aria-label'))).toEqual(['z-workstation', 'b-notes', 'y-hidden', 'a-temporary']);
    await userEvent.click(screen.getByRole('button', { name: 'Add project' }));
    const chooser = await screen.findByRole('dialog', { name: 'Add project' });
    const groups = within(chooser).getAllByRole('group');
    expect(groups.map((group) => group.getAttribute('aria-label'))).toEqual(['In sidebar', 'Hidden', 'Discovered']);
    // the word cut (W135, W136): the sentence under the title is the dialog's description, undrawn; no "In sidebar" tag
    expect(chooser.getAttribute('aria-describedby') && document.getElementById(chooser.getAttribute('aria-describedby')!)!.className).toContain('sr-only');
    expect(within(groups[0]).getAllByRole('button').map((button) => button.textContent)).toEqual(expect.arrayContaining([expect.stringContaining('z-workstation'), expect.stringContaining('b-notes')]));
    expect(within(chooser).getByRole('button', { name: 'In sidebar: z-workstation' })).toHaveProperty('disabled', true);
    expect(within(chooser).getByRole('button', { name: 'In sidebar: z-workstation' }).textContent).toBe(`z-workstation${mine.directory}`);
    await userEvent.click(within(chooser).getByRole('button', { name: 'Add y-hidden' }));
    expect(fake.invoked('session.projects.add')).toEqual([{ directory: hidden.directory }]);
    await act(() => fake.reply('session.projects.add', asMain({ ...hidden, hidden: false })));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add project' })).toBeNull());
  });

  it('offers every known project without adding discoveries, and searches names and directories with stable duplicate labels', async () => {
    const user = userEvent.setup();
    render(<ProjectsView />);
    expect(screen.getAllByRole('listitem').map((r) => r.getAttribute('aria-label'))).toEqual(['atlas · personal', 'notes', 'atlas · team']);
    expect(hide('atlas · personal')).toBeTruthy();
    expect(show('atlas · team')).toBeTruthy();
    expect(show('notes')).toBeTruthy();
    expect(within(row('atlas · team')).getByText(discovered.directory)).toBeTruthy();
    const search = screen.getByRole('searchbox', { name: 'Search projects' });
    await user.type(search, '  /WORK/TEAM  ');
    expect(screen.getAllByRole('listitem').map((r) => r.getAttribute('aria-label'))).toEqual(['atlas · team']);
    await user.clear(search);
    await user.type(search, 'No matching folder');
    expect(screen.queryByRole('listitem')).toBeNull();
    expect(screen.getByText('No matching projects')).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    // Discovery can keep arriving while the page is open; none of it is membership.
    setProjects([...choices, projectOnPage('research', 3, { discovered: true })]);
    expect(show('research')).toBeTruthy();
    expect(fake.calls).toEqual([]);
  });

  // The same checkout on two machines, and names that collide on this one: the path stands under each name, so the drawn
  // name repeats none of it, and each row and its button still have a name of their own
  it('draws the name alone over its path, and names each row apart for assistive technology', async () => {
    const there = project(addressOf(OTHER_MACHINE, 'atlas-there' as ProjectRecord['id']), 3, { name: 'atlas', directory: added.directory });
    setProjects([added, discovered, there]);
    render(<><ProjectsView /><AddProject /></>);
    const rows = screen.getAllByRole('listitem');
    expect(rows.map((r) => r.querySelector('.font-medium')!.textContent)).toEqual(['atlas', 'atlas', 'atlas']);
    const spoken = rows.map((r) => r.getAttribute('aria-label')!);
    expect(new Set(spoken).size).toBe(3);
    expect(spoken.filter((name) => / on \S/.test(name))).toHaveLength(1);
    expect(rows.map((r) => within(r).getByRole('button').getAttribute('aria-label')!.split(': ')[1])).toEqual(spoken);
    await userEvent.click(screen.getByRole('button', { name: 'Add project' }));
    const choices = within(await screen.findByRole('dialog', { name: 'Add project' })).getAllByRole('button', { name: /atlas/ });
    expect(choices.map((choice) => choice.querySelector('.truncate')!.textContent)).toEqual(['atlas', 'atlas', 'atlas']);
    expect(new Set(choices.map((choice) => choice.getAttribute('aria-label'))).size).toBe(3);
  });

  it.each([
    ['atlas · team', discovered],
    ['notes', hidden],
  ] as const)('adds %s only on request, prevents duplicate submissions, and follows the authoritative project update', async (label, chosen) => {
    const user = userEvent.setup();
    render(<ProjectsView />);
    await user.click(show(label));
    expect(fake.invoked('session.projects.add')).toEqual([{ directory: chosen.directory }]);
    expect(show(label)).toHaveProperty('disabled', true);
    await user.click(show(label));
    expect(fake.invoked('session.projects.add')).toHaveLength(1);
    const promoted = { ...chosen, discovered: false, hidden: false };
    await act(() => fake.reply('session.projects.add', asMain(promoted)));
    // A command response has no project-list revision and must not overwrite the store.
    expect(useSessions.getState().projects.get(chosen.id)).toBe(chosen);
    setProjects(choices.map((p) => p.id === chosen.id ? promoted : p));
    expect(hide(label)).toBeTruthy();
    expect(fake.calls).toEqual(['invoke session.projects.add']);
  });

  it('keeps a failed choice available, exposes the error, and permits retry without changing membership', async () => {
    const user = userEvent.setup();
    render(<ProjectsView />);
    await user.click(show('notes'));
    await act(() => fake.fail('session.projects.add', 'Directory no longer exists'));
    expect(screen.getByRole('alert').textContent).toContain('Directory no longer exists');
    expect(useSessions.getState().projects.get(hidden.id)).toBe(hidden);
    expect(show('notes')).toHaveProperty('disabled', false);
    await user.click(show('notes'));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(fake.invoked('session.projects.add')).toEqual([{ directory: hidden.directory }, { directory: hidden.directory }]);
    await act(() => fake.reply('session.projects.add', asMain({ ...hidden, hidden: false })));
  });

  it('uses the existing confirmed hide action, leaving running sessions and their records untouched', async () => {
    const running = record(at('running-atlas'), { projectId: added.id });
    act(() => useSessions.setState({ records: new Map([[running.appId, running]]) }));
    offs.push(registerSessionActions());
    render(<ProjectsView />);
    const user = userEvent.setup();
    await user.click(hide('atlas · personal'));
    expect(fake.calls).toEqual([]);
    answerRemoval(false);
    expect(fake.calls).toEqual([]);
    await user.click(hide('atlas · personal'));
    answerRemoval(true);
    await waitFor(() => expect(fake.invoked('session.projects.remove')).toEqual([{ id: bareOf(added.id) }]));
    await act(() => fake.reply('session.projects.remove', undefined));
    setProjects(choices.map((p) => p.id === added.id ? { ...p, hidden: true } : p));
    expect(show('atlas · personal')).toBeTruthy();
    expect(useSessions.getState().records.get(running.appId)).toBe(running);
    expect(fake.calls).toEqual(['invoke session.projects.remove']);
  });

  it('disables unavailable registry actions and uses the registered native folder chooser, including cancellation', async () => {
    const user = userEvent.setup();
    render(<ProjectsView />);
    // ticket 815: greyed, each keeps Tab and says why, and its press does nothing
    const choose = screen.getByRole('button', { name: 'Choose folder…' });
    for (const control of [hide('atlas · personal'), choose]) expect([control.getAttribute('aria-disabled'), accessibleDescription(control)]).toEqual(['true', 'Not available here']);
    await user.click(choose);
    expect(fake.calls).toEqual([]);
    act(() => { offs.push(registerSessionActions()); });
    for (const control of [hide('atlas · personal'), choose]) expect([control.getAttribute('aria-disabled'), (control as HTMLButtonElement).disabled]).toEqual([null, false]);
    await user.click(choose);
    expect(fake.invoked('layout.pickFiles')).toEqual([{ kind: 'directory', directory: null, multiple: false }]);
    await act(() => fake.reply('layout.pickFiles', { files: [] }));
    expect(fake.invoked('session.projects.add')).toEqual([]);
    await user.click(choose);
    await act(() => fake.reply('layout.pickFiles', { files: [{ path: '/work/selected', name: 'selected', bytes: 0, mediaType: 'inode/directory', data: null }] }));
    expect(fake.invoked('session.projects.add')).toEqual([{ directory: '/work/selected' }]);
    await act(() => fake.reply('session.projects.add', project('selected', 4, { directory: '/work/selected' })));
  });

  // the word cut (N171): the first read is a quiet spinner, nothing for its first half second
  it('distinguishes loading from an empty workspace and still offers the folder chooser when empty', async () => {
    setProjects([], false);
    render(<ProjectsView />);
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(await screen.findByRole('progressbar', { name: 'Loading projects' }, { timeout: 2000 })).toBeTruthy();
    expect(document.body.textContent).not.toContain('Loading projects');
    expect(screen.queryByText('No projects yet')).toBeNull();
    setProjects([]);
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.getByText('No projects yet')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Choose folder…' })).toBeTruthy();
  });
});
