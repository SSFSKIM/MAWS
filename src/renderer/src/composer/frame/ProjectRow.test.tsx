// New chat (2026-10-01, the owner's ruling after Codex's new-thread composer): the project row's chip, its menu (the
// project picker), the read-only branch and the Worktree checkbox.
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FOLDERS_CAPABILITY } from '@shared/ipc/remote-unavailable';
import { BEFORE_CHAT } from '../../sessions/folder-words';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import { project, record } from '../../../../../test/support/builders';
import { addressOf } from '@shared/machine/address';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../../test/support/machine';
import type { MachineState } from '@shared/ipc/schema/machines';
import type { OrgKey } from '@shared/machine/org-key';
import { HOME_CHECKOUT, SPAWN_HOME_CAPABILITY } from '@shared/ipc/schema/session';
import { ipc } from '../../ipc/client';
import { accessibleDescription } from '../../test-support/accessible-text';
import { useDialogs } from '../../sessions/dialogs';
import { resetRemoteSpawn, spawnTargetOf, useRemoteSpawn, type SpawnTarget } from '../../sessions/remote-spawn';
import { forgetRemotePlaces } from '../../sessions/remote-setup';
import { useMachines } from '../../stores/machines';
import { useSessions } from '../../stores/sessions';
import { resetShellStores } from '../../test-support/shell-stores';
import type { HookResult } from '../setup-intent';
import type { ProjectRowBinding } from './bindings';
import { NO_PROJECT, NO_PROJECT_LABEL, PLACE_WORDS, ProjectRow } from './ProjectRow';

// P5 O6 M2: the page holds addresses; the picker lists this machine's projects (M5)
const ALPHA = at('alpha' as ProjectId);
const BETA = at('beta' as ProjectId);
const GAMMA = at('gamma' as ProjectId);
const THERE = addressOf(OTHER_MACHINE, 'studio' as ProjectId);

function binding(over: Partial<ProjectRowBinding> = {}): ProjectRowBinding {
  return {
    projectId: null,
    label: null,
    path: null,
    branch: null,
    worktree: null,
    disabled: null,
    choose: vi.fn(async () => ({ ok: true as const })),
    newProject: vi.fn(async () => ({ ok: true as const })),
    setWorktree: vi.fn(async () => ({ ok: true as const })),
    ...over,
  };
}

beforeEach(() => {
  resetShellStores();
  // beta was active last, then alpha; gamma has no session (it sorts by when it was added, the oldest here)
  useSessions.setState({
    projects: new Map([
      [ALPHA, project(ALPHA, 0, { name: 'Alpha', directory: '/work/alpha' })],
      [BETA, project(BETA, 1, { name: 'beta', directory: '/work/beta' })],
      [GAMMA, project(GAMMA, 2, { name: 'Alpha', directory: '/elsewhere/alpha-two', createdAt: '2026-01-01T00:00:00.000Z' })],
      [THERE, project(THERE, 3, { name: 'studio-only', directory: '/work/studio' })], // another machine's: not offered
    ]),
    records: new Map([
      [at('s-a' as AppSessionId), record(at('s-a'), { projectId: ALPHA, updatedAt: '2026-09-29T10:00:00.000Z' })],
      [at('s-b' as AppSessionId), record(at('s-b'), { projectId: BETA, updatedAt: '2026-09-30T10:00:00.000Z' })],
    ]),
  });
});
afterEach(cleanup);

const menu = () => screen.getByRole('dialog', { name: 'Choose a project' });
const rows = () => within(menu()).getAllByRole('option').map((o) => o.textContent);

describe('the project row', () => {
  // UX wave U4a M6 (l3-input-07; decision 24): two projects named alike each show, dimmed in the folder name's place, the
  // part of the path that tells them apart; every row's title is its whole path
  it('lists the projects most recently active first, the folder beside a name it differs from, then New project and No project', async () => {
    const delta = at('delta' as ProjectId);
    useSessions.setState({ projects: new Map([...useSessions.getState().projects, [delta, project(delta, 4, { name: 'Delta', directory: '/work/delta-app', createdAt: '2025-12-01T00:00:00.000Z' })]]) });
    const b = binding();
    render(<ProjectRow binding={b} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Choose a project' }));
    expect(within(menu()).getByPlaceholderText('Search projects')).toBeTruthy();
    // the two Alphas: the part of the path that tells them apart, in the folder's place
    expect(rows()).toEqual(['beta', 'Alphawork', 'Alphaelsewhere', 'Deltadelta-app', 'New project', 'No project']); // the word cut (C70)
    const options = within(menu()).getAllByRole('option');
    expect(options.slice(0, 4).map((o) => o.title)).toEqual(['/work/beta', '/work/alpha', '/elsewhere/alpha-two', '/work/delta-app']);
  });

  // M6 re-review: with a third namesake whose parent part alone would read "x" too, every row of the name is told apart
  // by its whole path, so no two read alike
  it('keeps every row of a shared name distinct when some of their parent parts tie', async () => {
    const [x, y, z] = [at('repo-x' as ProjectId), at('repo-y' as ProjectId), at('repo-z' as ProjectId)];
    useSessions.setState({
      projects: new Map([
        [x, project(x, 0, { name: 'repo', directory: '/work/x', createdAt: '2026-03-01T00:00:00.000Z' })],
        [y, project(y, 1, { name: 'repo', directory: '/work/y', createdAt: '2026-02-01T00:00:00.000Z' })],
        [z, project(z, 2, { name: 'repo', directory: '/x/repo', createdAt: '2026-01-01T00:00:00.000Z' })],
      ]),
      records: new Map(),
    });
    render(<ProjectRow binding={binding()} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Choose a project' }));
    expect(rows()).toEqual(['repox', 'repoy', 'reporepo', 'New project', NO_PROJECT]);
  });

  it('searches names and paths, says when nothing matches, and chooses a project, a new one or none', async () => {
    const b = binding();
    render(<ProjectRow binding={b} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Choose a project' }));
    await user.type(within(menu()).getByPlaceholderText('Search projects'), 'elsewhere');
    expect(rows()).toEqual(['Alphaelsewhere', 'New project', NO_PROJECT]);
    await user.clear(within(menu()).getByPlaceholderText('Search projects'));
    await user.type(within(menu()).getByPlaceholderText('Search projects'), 'zzz');
    expect(within(menu()).getByText('No projects found')).toBeTruthy();
    await user.clear(within(menu()).getByPlaceholderText('Search projects'));
    await user.click(within(menu()).getByRole('option', { name: 'beta' }));
    expect(b.choose).toHaveBeenCalledWith(BETA);
    expect(screen.queryByRole('dialog', { name: 'Choose a project' })).toBeNull(); // closes once chosen
    await user.click(screen.getByRole('button', { name: 'Choose a project' }));
    await user.click(within(menu()).getByRole('option', { name: 'New project' }));
    expect(b.newProject).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Choose a project' }));
    await user.click(within(menu()).getByRole('option', { name: NO_PROJECT }));
    expect(b.choose).toHaveBeenLastCalledWith(null);
  });

  it('the Worktree checkbox writes, and it and all menu choices are disabled while the write is pending, then released', async () => {
    let resolve!: (result: HookResult) => void;
    const pending = new Promise<HookResult>((done) => { resolve = done; });
    const b = binding({ projectId: ALPHA, label: 'Alpha', path: '/work/alpha', worktree: false, setWorktree: vi.fn(() => pending) });
    render(<ProjectRow binding={b} />);
    const user = userEvent.setup();
    const checkbox = screen.getByRole('checkbox', { name: 'Worktree' }) as HTMLInputElement;
    const chip = screen.getByRole('button', { name: 'Project Alpha' });
    await user.click(checkbox);
    await user.click(chip);
    expect(b.setWorktree).toHaveBeenCalledExactlyOnceWith(true);
    expect(checkbox.disabled).toBe(true);
    expect(within(menu()).getAllByRole('option').every((o) => o.getAttribute('aria-disabled') === 'true')).toBe(true);
    await user.click(within(menu()).getByRole('option', { name: 'beta' }));
    expect(b.choose).not.toHaveBeenCalled();
    await act(async () => resolve({ ok: true }));
    expect(checkbox.disabled).toBe(false);
    expect(screen.queryByRole('dialog', { name: 'Choose a project' })).toBeNull();
    await user.click(chip);
    expect(within(menu()).getAllByRole('option').every((o) => o.getAttribute('aria-disabled') === 'false')).toBe(true);
  });

  it('hides No project once no project is the choice, and shows a refused write', async () => {
    const b = binding({ label: 'No project', path: '/Users/someone', choose: vi.fn(async () => ({ ok: false as const, error: 'projectId: unknown project beta' })) });
    render(<ProjectRow binding={b} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Project No project' }));
    expect(rows()).not.toContain(NO_PROJECT);
    await user.click(within(menu()).getByRole('option', { name: 'beta' }));
    expect(screen.getByRole('alert').textContent).toBe('projectId: unknown project beta');
    expect(menu()).toBeTruthy(); // stays open on a refusal
  });
});

// 2026-11-06 (the owner's ruling: the machine first, the place following it): with another machine chosen for a place of
// its own, the chip and its menu are that machine's: its projects, New project there and its home.
describe('the project row on another machine', () => {
  const TAB = at('new-1' as AppSessionId);
  const HOME_PAGE = { entries: [{ name: 'Developer', path: '/Users/mini/Developer', protected: false }], cursor: null };
  const theirs = (id: string, name: string, directory: string, createdAt = '2026-01-01T00:00:00.000Z') => project(addressOf(OTHER_MACHINE, id as ProjectId), 0, { name, directory, createdAt });
  const onMini = (over: Partial<SpawnTarget> = {}) => useRemoteSpawn.getState().choose(TAB, { machine: OTHER_MACHINE, name: 'mini', checkout: null, key: null, ...over });
  const answer = () =>
    vi.spyOn(ipc, 'invoke').mockImplementation((async (name: string) => {
      if (name === 'session.projects.list') return { ok: true, value: { projects: [theirs('notes', 'notes', '/Users/mini/notes'), theirs('app', 'app', '/Users/mini/src/app', '2026-02-01T00:00:00.000Z')], revision: 1 } };
      if (name === 'machine.folders.list') return { ok: true, value: HOME_PAGE };
      return { ok: false, error: { code: 'internal', message: `unexpected ${name}` } };
    }) as never);
  const MINI: MachineState = { ref: OTHER_MACHINE, name: 'mini', local: false, state: 'up', since: '2026-11-06T00:00:00Z', generation: 1, carrier: 'relay', capabilities: [SPAWN_HOME_CAPABILITY, FOLDERS_CAPABILITY] };
  const roster = () => useMachines.getState().applyRoster([{ ref: TEST_MACHINE, name: 'This Mac', local: true, state: 'up', since: '2026-11-06T00:00:00Z', generation: 0 }, MINI]);
  afterEach(() => {
    resetRemoteSpawn();
    forgetRemotePlaces(); // the UX wave, U9: the chooser's listing of this run
    useDialogs.setState({ open: null });
    useMachines.setState({ roster: 'unread', machines: new Map(), loaded: new Set() });
    vi.restoreAllMocks();
  });

  // The UX wave, U9 (O-39, A1; M5): the machine's projects show as they answer, the folder read holding nothing back;
  // the two choices that need it wait for it
  it('lists the machine’s projects before its folders answer, New project and No project disabled until they do', async () => {
    roster();
    let folders: (value: unknown) => void = () => {};
    vi.spyOn(ipc, 'invoke').mockImplementation((async (name: string) => {
      if (name === 'session.projects.list') return { ok: true, value: { projects: [theirs('notes', 'notes', '/Users/mini/notes')], revision: 1 } };
      if (name === 'machine.folders.list') return new Promise((resolve) => (folders = resolve));
      return { ok: false, error: { code: 'internal', message: `unexpected ${name}` } };
    }) as never);
    onMini();
    render(<ProjectRow binding={binding()} appSessionId={TAB} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Choose a project' }));
    await vi.waitFor(() => expect(rows()).toEqual(['notes', BEFORE_CHAT.openFolder, 'New project', NO_PROJECT]));
    expect(within(menu()).getAllByRole('option').slice(1).map((o) => o.getAttribute('aria-disabled'))).toEqual(['true', 'true', 'true']);
    await act(async () => folders({ ok: true, value: HOME_PAGE }));
    await vi.waitFor(() => expect(within(menu()).getAllByRole('option').slice(1).map((o) => o.getAttribute('aria-disabled'))).toEqual(['false', 'false', 'false']));
  });

  it('reads Choose a project there, lists that machine’s projects newest first, and a choice is the place there, no branch or Worktree box', async () => {
    roster();
    const invoke = answer();
    onMini();
    render(<ProjectRow binding={binding({ projectId: ALPHA, label: 'Alpha', path: '/work/alpha', branch: 'main', worktree: false })} appSessionId={TAB} />);
    const chip = screen.getByRole('button', { name: 'Choose a project' });
    expect(accessibleDescription(chip), 'C65: no tooltip before a place is chosen there').toBe('');
    expect(screen.queryByLabelText(/^Branch /)).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    const user = userEvent.setup();
    await user.click(chip);
    await vi.waitFor(() => expect(rows()).toEqual(['app', 'notes', BEFORE_CHAT.openFolder, 'New project', NO_PROJECT])); // app's sessions none here: by when each was added
    expect(invoke).toHaveBeenCalledWith('session.projects.list', undefined, { machine: OTHER_MACHINE });
    expect(invoke).toHaveBeenCalledWith('machine.folders.list', {}, { machine: OTHER_MACHINE });
    await user.click(within(menu()).getByRole('option', { name: 'notes' }));
    expect(spawnTargetOf(TAB, null)).toEqual({ machine: OTHER_MACHINE, name: 'mini', checkout: '/Users/mini/notes', key: null, label: 'notes' });
    expect(accessibleDescription(screen.getByRole('button', { name: 'Project notes' }))).toBe(PLACE_WORDS.chosen('notes', 'mini'));
    expect(PLACE_WORDS.chosen('notes', 'mini')).toBe('notes on mini');
  });

  it('takes the home for No project, and opens that machine’s folder sheet for New project', async () => {
    roster();
    answer();
    onMini();
    render(<ProjectRow binding={binding()} appSessionId={TAB} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Choose a project' }));
    await vi.waitFor(() => expect(within(menu()).getByRole('option', { name: NO_PROJECT }).getAttribute('aria-disabled')).toBe('false'));
    await user.click(within(menu()).getByRole('option', { name: NO_PROJECT }));
    expect(spawnTargetOf(TAB, null)).toEqual({ machine: OTHER_MACHINE, name: 'mini', checkout: HOME_CHECKOUT, key: null, label: NO_PROJECT_LABEL });
    await user.click(screen.getByRole('button', { name: `Project ${NO_PROJECT_LABEL}` }));
    await vi.waitFor(() => expect(within(menu()).getByRole('option', { name: 'New project' }).getAttribute('aria-disabled')).toBe('false'));
    expect(rows()).not.toContain(NO_PROJECT); // the choice already
    await user.click(within(menu()).getByRole('option', { name: 'New project' }));
    expect(useDialogs.getState().open).toEqual({ kind: 'remoteSetup', request: { kind: 'folder', tab: TAB, machine: OTHER_MACHINE, name: 'mini', key: null, home: '/Users/mini', first: HOME_PAGE, suggestions: [] } });
  });

  // RW9 F1: a folder opened for this chat alone, by the same sheet; nothing is asked of a machine that opens none
  it('opens the folder sheet for Open folder…, greyed with why on a machine whose MAWS opens none', async () => {
    roster();
    answer();
    onMini();
    render(<ProjectRow binding={binding()} appSessionId={TAB} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Choose a project' }));
    const open = () => within(menu()).getByRole('option', { name: /^Open folder/ });
    await vi.waitFor(() => expect(open().getAttribute('aria-disabled')).toBe('false'));
    act(() => useMachines.getState().applyRoster([{ ...MINI, capabilities: [SPAWN_HOME_CAPABILITY] }]));
    expect([open().getAttribute('aria-disabled'), open().textContent]).toEqual(['true', 'Open folder…Can’t open a folder on mini yet. Update MAWS on mini and try again.']);
    act(() => roster());
    await user.click(open());
    expect(useDialogs.getState().open).toMatchObject({ kind: 'remoteSetup', request: { kind: 'folder', opens: true, tab: TAB, machine: OTHER_MACHINE, first: HOME_PAGE } });
  });

  it('keeps the local project’s words, branch and Worktree box for its checkout there, the menu that machine’s, the checkout marked', async () => {
    const KEY = 'repo:github.com/acme/app' as OrgKey;
    useSessions.setState({ projects: new Map(useSessions.getState().projects).set(ALPHA, project(ALPHA, 0, { name: 'Alpha', directory: '/work/alpha', org: { key: KEY, name: 'app', source: 'remote', smnsId: null } })) });
    roster();
    answer();
    useRemoteSpawn.getState().choose(TAB, { machine: OTHER_MACHINE, name: 'mini', checkout: '/Users/mini/src/app', key: KEY });
    render(<ProjectRow binding={binding({ projectId: ALPHA, label: 'Alpha', path: '/work/alpha', branch: 'main', worktree: false })} appSessionId={TAB} />);
    expect(screen.getByLabelText('Branch main')).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'Worktree' })).toBeTruthy();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Project Alpha' }));
    await vi.waitFor(() => expect(rows()).toEqual(['app✓', 'notes', BEFORE_CHAT.openFolder, 'New project', NO_PROJECT]));
  });
});
