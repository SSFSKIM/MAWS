// The rows of the chats not started yet (session tabs, 2026-12-22, "The rest of the behavior"): one with a draft, a first
// message held back or a tab beside it is among the working sessions, titled by its draft, until it is sent or discarded.
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { SetupIntent } from '@shared/sessions/intent';
import { project, record } from '../../../../test/support/builders';
import { FOLDERS_CAPABILITY } from '@shared/ipc/remote-unavailable';
import type { ChatStart } from '@shared/ipc/schema/intent';
import type { MachineState } from '@shared/ipc/schema/machines';
import { HOME_CHECKOUT } from '@shared/ipc/schema/session';
import { addressOf } from '@shared/machine/address';
import { machineKey, type OrgKey } from '@shared/machine/org-key';
import type { MachineRef } from '@shared/machine/ref';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { newChat, registerCloseGuard, registerEmptyChats, registerSessionCreator, registerUnstartedTitle } from '../keymap/actions-runtime';
import { unstartedTitle } from '../sessions/connect';
import { connectElsewhere, resetSpawnTargets, type SpawnTarget } from '../sessions/spawn-target';
import { useSetup } from '../sessions/store';
import { NEW_CHAT } from '../sessions/title';
import { useLayout } from '../stores/layout';
import { HOME, spaceKeys } from '../stores/spaces';
import { useMachines } from '../stores/machines';
import { rowOfFolder } from '../stores/org-projects';
import { useSessions } from '../stores/sessions';
import { applyStart, forgetStart } from '../stores/starts';
import { fillStores, openInSidebar, resetShellStores, scenarioFile } from '../test-support/shell-stores';
import { CHATS } from '../triage/places';
import { draftName, useDrafts } from './drafts';
import { Sidebar } from './Sidebar';
import { useSidebarView } from './view';

const nine = scenarioFile('nine-sessions');
const MAWS = at('proj-maws' as ProjectId);
const [ONE, TWO, THREE] = ['draft-1', 'draft-2', 'draft-3'].map((id) => at(id as AppSessionId)) as [AppSessionId, AppSessionId, AppSessionId];
const text = (...lines: string[]): SetupIntent['draft'] =>
  ({ doc: { type: 'doc', content: lines.map((line) => ({ type: 'paragraph', ...(line !== '' && { content: [{ type: 'text', text: line }] }) })) }, attachments: [], updatedAt: '2026-12-22T09:00:00.000Z' });
const intent = (appSessionId: AppSessionId, over: Partial<SetupIntent> = {}): SetupIntent =>
  ({ appSessionId, projectId: MAWS, kind: 'create', createdAt: '2026-12-22T08:00:00.000Z', updatedAt: '2026-12-22T09:00:00.000Z', draft: null, message: null, ...over }) as unknown as SetupIntent;
const hold = (...intents: SetupIntent[]) => {
  useSetup.setState({ intents: new Map(intents.map((one) => [one.appSessionId, one])) });
  for (const one of intents) useSessions.getState().addUnstarted(one.appSessionId, { projectId: one.projectId, createdAt: one.createdAt });
};

const drafts = () => renderHook(() => useDrafts()).result.current.map(({ id, title, group }) => ({ id, title, group }));
const offs: (() => void)[] = [];
beforeEach(() => {
  resetShellStores();
  fillStores(nine);
  useMachines.setState({ loaded: new Set([TEST_MACHINE]) });
});
afterEach(() => {
  cleanup();
  offs.splice(0).forEach((off) => off());
  useSetup.setState({ intents: new Map() });
  useSessions.setState({ unstarted: new Map() });
});

describe('the title of a draft', () => {
  const named = (over: Partial<SetupIntent>, target: SpawnTarget | null = null, project?: { name: string }) => draftName(intent(ONE, over), target, project, '/Users/me');
  const studio = (over: Partial<SpawnTarget> = {}): SpawnTarget => ({ machine: OTHER_MACHINE, name: 'studio', checkout: '/home/user/code/atlas', key: null, ...over });

  it('is its first line with text in it, else the message held back', () => {
    expect(named({ draft: text('', '  Rework the tab strip  ', 'and its menu') }).title).toBe('Rework the tab strip');
    expect(named({ message: { content: 'x', display: 'Held back\nuntil the folder is trusted' } }).title).toBe('Held back');
  });

  it('is the folder it works in while nothing is typed, and New chat where it has none', () => {
    expect(named({ location: { kind: 'directory', path: '/Users/me/code/maws' } }, null, { name: 'MAWS' }).title).toBe('MAWS');
    expect(named({ location: { kind: 'existingWorktree', repoRoot: '/r', path: '/r/.claude/worktrees/tab-strip' } }, null, { name: 'MAWS' }).title).toBe('tab-strip');
    expect(named({ projectId: null, location: { kind: 'directory', path: '/Users/me/notes' } }).title).toBe('notes');
    expect(named({ projectId: null, location: { kind: 'directory', path: '/Users/me' } }).title).toBe(NEW_CHAT);
    expect(named({ projectId: null, location: null, draft: text('') }).title).toBe(NEW_CHAT);
  });

  it('is the folder on another machine and stays it, whatever is typed, with the first line beside it', () => {
    const machine = { ref: OTHER_MACHINE, name: 'studio' };
    expect(named({}, studio())).toEqual({ title: 'atlas', words: null, machine });
    expect(named({ draft: text('Fix the login') }, studio({ label: 'Atlas' }), { name: 'MAWS' })).toEqual({ title: 'Atlas', words: 'Fix the login', machine });
    expect(named({ draft: text('Fix the login') }, studio({ checkout: HOME_CHECKOUT }))).toEqual({ title: 'Fix the login', words: null, machine });
    expect(named({}, studio({ checkout: null })).title).toBe(NEW_CHAT);
  });
});

describe('which chats have a row', () => {
  it('not one whose chat is there already (RW9 F6)', () => {
    hold(intent(ONE, { draft: text('First idea') }), intent(TWO, { draft: text('Second') }));
    const started: ChatStart = { tab: ONE, machine: OTHER_MACHINE, name: 'mini', message: 'm', pressedAt: 1, stands: 'going', asking: false, cut: false, session: null, why: null };
    act(() => applyStart(started));
    expect(drafts()).toHaveLength(2);
    cleanup();
    act(() => applyStart({ ...started, stands: 'started', session: addressOf(OTHER_MACHINE, 'app-9' as AppSessionId) }));
    expect(drafts().map(({ id }) => id)).toEqual([TWO]);
    act(() => forgetStart(ONE));
  });

  it('one with a draft, one with a message held back and one with a tab beside it, the one touched last first; one with nothing has none', () => {
    hold(
      intent(ONE, { draft: text('First idea'), updatedAt: '2026-12-22T09:00:00.000Z' }),
      intent(TWO, { message: { content: 'x', display: 'Held back' }, updatedAt: '2026-12-22T10:00:00.000Z', projectId: null }),
      intent(THREE),
    );
    expect(drafts()).toEqual([
      { id: TWO, title: 'Held back', group: expect.any(String) },
      { id: ONE, title: 'First idea', group: MAWS },
    ]);
    cleanup();
    act(() => {
      useLayout.getState().goTo(THREE);
      useLayout.getState().openTab({ kind: 'diagnostics' });
      useLayout.getState().goTo(null);
    });
    expect(drafts().map((draft) => [draft.id, draft.title])).toEqual([[TWO, 'Held back'], [ONE, 'First idea'], [THREE, NEW_CHAT]]);
  });

  it('goes as the draft is emptied, and as the chat begins', () => {
    hold(intent(ONE, { draft: text('First idea') }), intent(TWO, { draft: text('Second') }));
    const { result } = renderHook(() => useDrafts());
    expect(result.current).toHaveLength(2);
    act(() => hold(intent(ONE, { draft: text('') }), intent(TWO, { draft: text('Second') })));
    expect(result.current.map((draft) => draft.id)).toEqual([TWO]);
    act(() => useSessions.setState((s) => ({ records: new Map(s.records).set(TWO, record(TWO)) })));
    expect(result.current).toEqual([]);
  });

  it('is filed under its project once this machine has answered, and anew when the project goes by another key', () => {
    useMachines.setState({ loaded: new Set() });
    hold(intent(ONE, { draft: text('First idea') }));
    const { result } = renderHook(() => useDrafts());
    expect(result.current[0]!.group).toBe(CHATS);
    act(() => useMachines.setState({ loaded: new Set([TEST_MACHINE]) }));
    expect(result.current[0]!.group).toBe(MAWS);
    act(() => useSessions.setState((s) => ({ projects: new Map(s.projects).set(MAWS, { ...s.projects.get(MAWS)!, org: { key: 'org-maws' as OrgKey, name: 'maws', source: 'remote', smnsId: null } }), projectsVersion: s.projectsVersion + 1 })));
    expect(result.current[0]!.group).toBe('org-maws');
  });

  it('a side thread and a request from another machine are no chats the person left', () => {
    hold(
      intent(ONE, { draft: text('Aside'), lineage: { kind: 'side-thread' } as never }),
      intent(TWO, { draft: text('Asked from elsewhere'), launchedBy: {} as never }),
      intent(THREE, { draft: text('A fork'), kind: 'fork' }),
    );
    expect(drafts()).toEqual([]);
  });
});

// RW9 F2 (docs/doperpowers/specs/2026-12-30-rw9-folder-before-a-chat-design.md)
describe('a chat set to a folder on another machine', () => {
  const THERE = addressOf(OTHER_MACHINE, 'p-atlas' as ProjectId);
  const elsewhere = (over: object = {}) => ({ machine: OTHER_MACHINE, name: 'studio', checkout: '/home/user/code/atlas', key: null, folder: { path: '/home/user/code/atlas', id: 'i', binding: 'f1.x' }, ...over });
  const studio = (over: Partial<MachineState> = {}): MachineState => ({ ref: OTHER_MACHINE, name: 'studio', local: false, state: 'up', since: '2026-12-22T08:00:00.000Z', generation: 1, carrier: 'direct', capabilities: [FOLDERS_CAPABILITY], owner: true, ...over });
  const chat = (over: object = {}) => intent(ONE, { projectId: null, location: null, elsewhere: elsewhere(over), ...(over as Partial<SetupIntent>) } as never);
  const put = (one: SetupIntent) => act(() => {
    useSetup.getState().applyIntents([one]);
    useSessions.getState().addUnstarted(ONE, { projectId: null, createdAt: one.createdAt });
  });
  const openBeside = () => act(() => {
    useLayout.getState().goTo(ONE);
    useLayout.getState().openTab({ kind: 'diagnostics' });
    useLayout.getState().goTo(null);
  });
  const row = () => screen.getAllByRole('treeitem').find((item) => item.dataset.kind === 'draft');
  const roster = (machines: MachineState[]) => act(() => useMachines.getState().applyRoster(machines));
  beforeEach(() => {
    offs.push(connectElsewhere(), registerUnstartedTitle(unstartedTitle));
    useMachines.setState({ machines: new Map(), roster: 'unread', left: new Map() });
  });
  afterEach(() => resetSpawnTargets());

  it('has no row while the folder is only chosen, and one named after it once something is open or typed there', () => {
    put(chat());
    expect(drafts()).toEqual([]);
    openBeside();
    expect(drafts()).toEqual([{ id: ONE, title: 'atlas', group: CHATS }]);
  });

  it('is there after a restart before its machine has answered, and says nothing of it', () => {
    useMachines.setState({ loaded: new Set() });
    put(chat({ draft: text('Fix the login') }));
    useSidebarView.setState((s) => ({ state: { ...s.state, view: 'attention', open: ['working'] } }));
    render(<Sidebar />);
    expect(row()?.getAttribute('aria-label')).toBe('atlas on studio, Fix the login, not sent yet');
    expect(row()?.dataset.offline).toBeUndefined();
    roster([studio({ state: 'connecting', generation: 0 })]);
    expect(row()?.dataset.offline).toBeUndefined();
    roster([studio({ state: 'down', generation: 0 })]);
    expect(row()?.getAttribute('aria-label')).toContain('studio doesn’t answer');
    expect(within(row()!).getByText('@studio')).toBeTruthy();
    expect(row()?.dataset.offline).toBe('true');
  });

  it('sits under its project on that machine, the deepest that holds it, and in Chats where it has none', () => {
    openBeside();
    act(() => useSessions.setState((s) => ({ projects: new Map(s.projects).set(THERE, project(THERE, 9, { name: 'Atlas', directory: '/home/user/code/atlas' })), projectsVersion: s.projectsVersion + 1 })));
    put(chat({ checkout: '/home/user/code/atlas/web', folder: undefined }));
    openBeside();
    expect(drafts()[0]!.group).toBe(sessionRowOf('/home/user/code/atlas/web'));
    expect(drafts()[0]!.group).not.toBe(CHATS);
    put({ ...chat({ checkout: '/home/user/code/atlas-old', folder: undefined }), updatedAt: '2026-12-22T09:00:01.000Z' });
    expect(drafts()[0]!.group).toBe(CHATS); // a name that only begins the same
  });
  const sessionRowOf = (path: string) => rowOfFolder(useSessions.getState(), TEST_MACHINE, { machine: OTHER_MACHINE, path });

  it('isn’t the machine that has its name now', () => {
    put(chat({ draft: text('Fix the login') }));
    openInSidebar(machineKey(TEST_MACHINE)); // the row this Mac’s chats of no project are under, there for this one alone
    render(<Sidebar />);
    roster([studio({ ref: 'mch_another_studio_0001' as MachineRef })]);
    expect(row()?.getAttribute('aria-label')).toContain('The studio this folder was on is no longer one of your machines');
  });

  it('is not brought forward for a new chat in this Mac’s project it was made in', async () => {
    offs.push(registerEmptyChats({ isEmpty: () => true, isBlank: () => true, discard: async () => true }));
    const made = vi.fn(async () => TWO);
    offs.push(registerSessionCreator(made));
    put({ ...chat(), projectId: MAWS });
    useLayout.getState().goTo(ONE);
    expect(await newChat({ row: MAWS as never })).toBe(TWO);
    expect(made).toHaveBeenCalledOnce();
  });
});

describe('its row in the sidebar', () => {
  const draftRow = () => screen.getAllByRole('treeitem', { name: 'First idea, not sent yet' })[0]!;
  const kept = () => spaceKeys(useLayout.getState()).filter((key) => key !== HOME);

  it('is in its project’s list, and a press goes to its space with what was put beside it', () => {
    hold(intent(ONE, { draft: text('First idea') }));
    useLayout.getState().goTo(ONE);
    useLayout.getState().openTab({ kind: 'diagnostics' });
    useLayout.getState().goTo(null);
    openInSidebar(MAWS);
    render(<Sidebar />);
    fireEvent.click(draftRow());
    expect(useLayout.getState().shown).toBe(ONE);
    expect(useLayout.getState().main.panes[0].tabs.map((tab) => tab.kind)).toEqual(['session', 'diagnostics']);
    expect(draftRow().getAttribute('aria-selected')).toBe('true');
  });

  it('Discard asks as closing its chat does: kept while the answer is no, then gone with its space', async () => {
    hold(intent(ONE, { draft: text('First idea') }));
    useLayout.getState().goTo(ONE);
    useLayout.getState().goTo(null);
    const guard = vi.fn(async () => false);
    offs.push(registerCloseGuard('session', guard));
    openInSidebar(MAWS);
    render(<Sidebar />);
    const press = async () => {
      fireEvent.pointerEnter(draftRow());
      await act(async () => void fireEvent.click(within(draftRow()).getByRole('button', { name: 'Discard' })));
    };
    await press();
    expect(guard).toHaveBeenCalledOnce();
    expect(kept()).toContain(ONE);
    guard.mockResolvedValue(true);
    await press();
    expect(kept()).not.toContain(ONE);
    expect(useSessions.getState().unstarted.has(ONE)).toBe(false);
    expect(useLayout.getState().shown, 'pressing Discard does not go there').toBeNull();
  });
});
