import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { accessibleDescription, accessibleText } from '../test-support/accessible-text';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId, MessageUuid, ProjectId } from '@shared/graph/ids';
import { type PreloadBridge, type ProjectRecord } from '@shared/ipc/schema';
import { SessionRecordSchema, type SessionRecord } from '@shared/graph/session';
import { addressOf, compileAddressing } from '@shared/machine/address';
import { fakeClient } from '../../../../test/support/fake-client';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { machineKey, type OrgKey } from '@shared/machine/org-key';
import type { MachineState } from '@shared/ipc/schema/machines'; // the UX wave, U9
import { useMachines } from '../stores/machines';
import { registerSessionAction } from '../app/session-actions';
import { registerSessionCreator } from '../keymap/actions-runtime';
import { closeDialog, useDialogs } from '../sessions/dialogs';
import { digest, item as attentionItem, project, record, remoteRow, status } from '../../../../test/support/builders';
import { registerRemoteOpener } from '../sessions/remote-openers'; // P5 O8 M2
import { useAttention } from '../stores/attention';
import { useLayout } from '../stores/layout';
import { useNotices } from '../stores/notices';
import { activeTab, currentSet } from '../stores/layout-model';
import { SPACE_COPY } from '../shell/copy';
import { useSessions, type ListedSession } from '../stores/sessions';
import { usePeople } from '../stores/people'; // P5 O8 M5
import { setHistoryHost } from '../transcript/far/ask';
import { TestHost } from '../transcript/far/test-host';
import { connectRemoteReadMarks, resetRemoteReadMarks } from '../lane-b/read-marks'; // P5 O7 M2
import { fillStores, openInSidebar, pageScenario, resetShellStores, scenarioFile } from '../test-support/shell-stores';
import type { ProjectKey } from './derive';
import { useSidebarView } from './view';
import { useResumeChooser } from '../resume/host'; // P2-D
import { clearPreviewCache } from '../resume/preview'; // P2-D
import { revealProject } from './reveal';
import { SEARCH_IN_CONVERSATIONS } from './copy';
import { Sidebar } from './Sidebar';
import { useFleet } from '../fleet-page/store';
import { selectOrgIndex } from '../stores/org-projects';
import { togglePalette, usePalette } from '../palette/CommandPalette';

// Session tabs, 2026-12-22: the menu of another machine's session, listed here alone, starts with the way to its space and
// the one that opens its conversation in the main area of the space shown.
const LISTED_OPENS = [SPACE_COPY.goTo, SPACE_COPY.openMain];

// P5 O6 M2: a scenario file is main's (bare ids), which `fillStores` and the fake `window.maws` take; the page holds it
// lifted (`page`), so a test finds a store's, the layout's or the DOM's id through `idOf` or `at`, and main's through
// `bareIdOf`
// Its one session with no project is a chat, in a folder of its own: the Projects view lists it under "No project"
const CHAT = '/Users/me/MAWS/2026-09-28-ab2c';
const scenario = scenarioFile('nine-sessions');
const nine = { ...scenario, sessions: scenario.sessions.map((r) => (r.projectId === null ? { ...r, directory: CHAT } : r)) };
const page = pageScenario(nine);
const idOf = (title: string) => page.sessions.find((r) => r.title.text === title)!.appId;
const bareIdOf = (title: string) => nine.sessions.find((r) => r.title.text === title)!.appId;
const recordOnPage = (record: SessionRecord) => compileAddressing(SessionRecordSchema).lift(record, TEST_MACHINE) as SessionRecord;
const recordAsMain = (record: SessionRecord) => compileAddressing(SessionRecordSchema).lower(record).value;
const offs: (() => void)[] = [];

const projectsTree = () => screen.getByRole('tree', { name: 'Projects' });
const row = (title: string) => screen.getByRole('treeitem', { name: title });
const label = (t: HTMLElement) => t.getAttribute('aria-label');
const projectRows = () => within(projectsTree()).getAllByRole('treeitem').filter((t) => t.dataset.kind === 'project').map(label);
const sessionRows = (el: HTMLElement) =>
  within(el)
    .queryAllByRole('treeitem')
    .filter((t) => t.dataset.kind === 'session')
    .map(label);
// One project open, with every list folded inside it, so its rows are drawn whatever their place. A bare key, as the scenario names them
const opened = (project: string | null) => act(() => openInSidebar(project));
const expand = (key?: string) => opened(key === undefined ? null : key === 'other' ? machineKey(TEST_MACHINE) : at(key));
const expanded = () => useSidebarView.getState().state.project;
const toggle = (user: ReturnType<typeof userEvent.setup>, name: string) => user.click(within(row(name)).getAllByText(name)[0]);

// The scenarios' own day: none of their sessions has been quiet for three
const NOW = Date.parse('2026-09-28T10:10:00Z');
beforeEach(() => {
  vi.setSystemTime(NOW);
  resetShellStores();
  opened(null);
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
  closeDialog();
  useResumeChooser.setState({ open: null }); // P2-D
  offs.splice(0).forEach((off) => off());
  delete (window as { maws?: PreloadBridge }).maws;
});

describe('sidebar destination search', () => {
  it('puts local results ahead of unrelated waits and enters the first match, not an older selection', () => {
    fillStores(nine);
    render(<Sidebar />);
    const field = screen.getByRole('searchbox');
    const scroller = screen.getByTestId('sidebar-tree');
    scroller.scrollTop = 240;
    act(() => field.focus());
    fireEvent.change(field, { target: { value: 'north star' } });
    const status = within(screen.getByRole('navigation')).getByRole('status');
    expect(status.textContent).toContain('1 session');
    expect(scroller.scrollTop).toBe(0);
    const match = row('Workstation north star');
    expect(sessionRows(projectsTree()), 'nothing that waits is drawn over what was asked for').toEqual(['Workstation north star']);
    expect(screen.queryByRole('tab')).toBeNull();
    fireEvent.keyDown(field, { key: 'ArrowDown', isComposing: true });
    expect(document.activeElement).toBe(field);
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(match);
  });

  it('keeps Escape local while composing or clearing, then lets the surrounding sidebar close', () => {
    fillStores(nine);
    const close = vi.fn();
    render(<div onKeyDown={(event) => { if (event.key === 'Escape') close(); }}><Sidebar /></div>);
    const field = screen.getByRole('searchbox');
    fireEvent.change(field, { target: { value: '하' } });
    fireEvent.keyDown(field, { key: 'Escape', isComposing: true });
    expect((field as HTMLInputElement).value).toBe('하');
    fireEvent.keyDown(field, { key: 'Escape' });
    expect((field as HTMLInputElement).value).toBe('');
    expect(close).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(close).toHaveBeenCalledOnce();
  });

  it('filters locally, carries the query on Enter, the palette accelerator or the search inside conversations, and clears on Escape', async () => {
    fillStores(nine);
    render(<Sidebar />);
    const field = screen.getByRole('searchbox', { name: 'Search projects and sessions' });
    await userEvent.type(field, 'Workstation north star');
    expect(projectRows()).toEqual(['MAWS']);
    usePalette.setState({ open: false, query: '', scope: 'sessions' });
    fireEvent.keyDown(field, { key: 'Enter', isComposing: true });
    expect(usePalette.getState().open).toBe(false);
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(usePalette.getState()).toMatchObject({ open: true, query: 'Workstation north star', scope: 'all' });
    usePalette.setState({ open: false, query: '', scope: 'all' });
    act(() => { field.focus(); togglePalette(); });
    expect(usePalette.getState()).toMatchObject({ open: true, query: 'Workstation north star', scope: 'all' });
    usePalette.setState({ open: false, query: '', scope: 'all' });
    fireEvent.click(screen.getByRole('button', { name: SEARCH_IN_CONVERSATIONS }));
    expect(usePalette.getState()).toMatchObject({ open: true, query: 'Workstation north star', scope: 'sessions' });
    fireEvent.keyDown(field, { key: 'Escape' });
    expect((field as HTMLInputElement).value).toBe('');
    usePalette.setState({ open: false, query: '', scope: 'all' });
  });
});

describe('sidebar action stability', () => {
  const alpha = project('alpha', 0);
  const beta = project('beta', 1);
  const first = record('first', { projectId: alpha.id, updatedAt: '2026-10-24T10:00:00Z' });
  const second = record('second', { projectId: alpha.id, updatedAt: '2026-10-24T09:00:00Z' });
  const elsewhere = record('elsewhere', { projectId: beta.id, updatedAt: '2026-10-24T08:00:00Z' });
  const start = () => {
    fillStores({ projects: [alpha, beta], sessions: [first, second, elsewhere], digests: [], attention: [], engine: [], timeline: [] });
    expand(alpha.id);
    return render(<><Sidebar /><button>Outside</button></>);
  };
  const working = (id: AppSessionId) => act(() => useSessions.getState().applyDigest(digest(at(id), { phase: 'working', turnStartedAt: id === elsewhere.appId ? '2026-10-24T13:00:00Z' : '2026-10-24T12:00:00Z' }), TEST_MACHINE));

  it.each(['pointer', 'keyboard'] as const)('holds both project and session ranks for the %s, while statuses stay live, then applies the latest ranks on leaving', (input) => {
    start();
    const tree = screen.getByTestId('sidebar-tree');
    if (input === 'pointer') fireEvent.pointerEnter(tree);
    else act(() => row('first').focus());
    working(second.appId);
    working(elsewhere.appId);
    expect(projectRows()).toEqual(['alpha', 'beta']);
    expect(sessionRows(row('alpha'))).toEqual(['first', 'second']);
    expect(within(row('second')).getByRole('img', { name: 'Running' })).toBeTruthy();
    if (input === 'pointer') fireEvent.pointerLeave(tree);
    else act(() => screen.getByRole('button', { name: 'Outside' }).focus());
    expect(projectRows()).toEqual(['beta', 'alpha']);
    expect(sessionRows(row('alpha'))).toEqual(['second', 'first']);
  });

  it('keeps ranks held when the pointer leaves for the project context menu', async () => {
    start();
    const tree = screen.getByTestId('sidebar-tree');
    fireEvent.pointerEnter(tree);
    fireEvent.contextMenu(row('alpha'));
    fireEvent.pointerLeave(tree);
    working(elsewhere.appId);
    expect(projectRows()).toEqual(['alpha', 'beta']);
    await screen.findByRole('menu');
    await userEvent.click(screen.getByRole('button', { name: 'Outside' }));
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    act(() => screen.getByRole('button', { name: 'Outside' }).focus());
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Outside' }));
    await waitFor(() => expect(projectRows()).toEqual(['beta', 'alpha']));
  });

  it('holds the project under the pointer while its folder icon changes as it opens', () => {
    start();
    expand();
    const outside = screen.getByRole('button', { name: 'Outside' });
    act(() => outside.focus());
    const project = row('alpha');
    const line = project.querySelector<HTMLElement>('[data-project-line]')!;
    const icon = line.querySelector('svg path')!;
    fireEvent.pointerOver(icon);
    working(elsewhere.appId);
    expect(projectRows()).toEqual(['alpha', 'beta']);
    fireEvent.click(icon);
    expect(project.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(outside);
    expect(projectRows()).toEqual(['alpha', 'beta']);
    fireEvent.pointerLeave(line);
    expect(projectRows()).toEqual(['beta', 'alpha']);
  });

  it('releases the hold of a pointer on a hover card when the card closes under it', async () => {
    start();
    const user = userEvent.setup();
    act(() => screen.getByRole('button', { name: 'Outside' }).focus());
    await user.hover(row('first'));
    const card = await screen.findByRole('dialog', { name: 'first' });
    await user.hover(card);
    working(elsewhere.appId);
    expect(projectRows()).toEqual(['alpha', 'beta']);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Outside' }));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'first' })).toBeNull());
    await waitFor(() => expect(projectRows()).toEqual(['beta', 'alpha']));
  });

  it('releases a pointer-only rank hold when the hovered session is removed without leave', () => {
    start();
    fireEvent.pointerEnter(row('first'));
    working(elsewhere.appId);
    expect(projectRows()).toEqual(['alpha', 'beta']);
    act(() => useSessions.getState().applyRemoved({ appSessionId: at(first.appId), revision: useSessions.getState().revision + 1 }, TEST_MACHINE));
    expect(projectRows()).toEqual(['beta', 'alpha']);
  });

  it('lets an explicit sort change take effect while keyboard focus remains in the sidebar', async () => {
    start();
    act(() => useSessions.getState().applyDigest(digest(at(second.appId), { phase: 'working', turnStartedAt: '2026-10-24T07:00:00Z' }), TEST_MACHINE));
    expect(sessionRows(row('alpha'))).toEqual(['second', 'first']);
    act(() => row('second').focus());
    act(() => useLayout.getState().setSidebar({ sort: 'recency' }));
    expect(sessionRows(row('alpha'))).toEqual(['first', 'second']);
    expect(document.activeElement).toBe(row('second'));
  });
});

describe('sidebar recovery routes', () => {
  it('reports a failed hidden-project restore without revealing a row that remains hidden', async () => {
    const project = nine.projects.find((p) => p.name === 'MAWS')!;
    fillStores({ ...nine, projects: nine.projects.map((p) => ({ ...p, hidden: p.id === project.id })) });
    useLayout.getState().setSidebar({ collapsed: true });
    const fake = fakeClient();
    window.maws = fake.client as unknown as PreloadBridge;
    render(<Sidebar />);
    act(() => revealProject(at(project.id)));
    await act(() => fake.fail('session.projects.add', 'Directory no longer exists'));
    expect(screen.queryByRole('treeitem', { name: 'MAWS' })).toBeNull();
    expect(useLayout.getState().regions.sidebar.collapsed).toBe(true);
    expect(expanded()).toBeNull();
    expect(useNotices.getState().notices.at(-1)).toMatchObject({ level: 'danger', text: 'Directory no longer exists' });
  });
});

describe('the project list', () => {
  beforeEach(() => fillStores(nine));

  it('says at the end of each project’s row how many of its sessions need the person and how many run, open or closed', () => {
    render(<Sidebar />);
    const said = (name: string) => [...row(name).querySelectorAll('[data-project-line] [aria-label$=" waiting"], [data-project-line] [aria-label$=" working"]')].map((mark) => [mark.getAttribute('aria-label'), mark.textContent]);
    expect(said('MAWS')).toEqual([['2 waiting', '2'], ['1 working', '1']]);
    expect(said('codex_somersault')).toEqual([['1 waiting', '1']]);
    expect(said('claude-usage-menubar')).toEqual([['1 working', '1']]);
    expect(said('No project')).toEqual([['1 waiting', '1']]); // it wrote to the person, and was not read
    expand('proj-maws');
    expect(said('MAWS')).toHaveLength(2);
  });

  it('a click opens a project in place and closes the one that was open; another click closes it', async () => {
    const user = userEvent.setup();
    render(<Sidebar />);
    await toggle(user, 'MAWS');
    expect(expanded()).toBe(at('proj-maws'));
    expect(row('MAWS').getAttribute('aria-expanded')).toBe('true');
    // What waits, the longest first, then what is in work, the pinned one before the rest
    expect(sessionRows(row('MAWS'))).toEqual(['Fix sidebar drag', 'Sidebar interaction pass', 'Workstation north star', 'Charter + research']);
    expect(within(row('MAWS')).getByRole('group', { name: 'MAWS' })).toBeTruthy();
    await toggle(user, 'codex_somersault');
    expect(expanded()).toBe(at('proj-codex-somersault'));
    expect(row('MAWS').getAttribute('aria-expanded')).toBe('false');
    await waitFor(() => expect(sessionRows(row('MAWS'))).toEqual([])); // once the close has run
    await toggle(user, 'codex_somersault');
    expect(expanded()).toBeNull();
  });

  it('lists fifteen projects, then "Show more" for the rest (for this run), with this machine’s row last; the open one and one that needs the person always show; a search lists every project', async () => {
    const extra = (n: number): ProjectRecord => ({ ...nine.projects[0], id: `proj-x${n}` as ProjectId, name: `extra-${n}`, directory: `/x/extra-${n}`, order: 10 + n, createdAt: `2026-08-0${n}T00:00:00.000Z` });
    const many = Array.from({ length: 9 }, (_, n) => extra(n + 1)).concat(Array.from({ length: 5 }, (_, n) => ({ ...extra(n + 1), id: `proj-y${n}` as ProjectId, name: `other-${n}`, directory: `/x/other-${n}`, createdAt: `2026-07-0${n + 1}T00:00:00.000Z` })));
    fillStores({ ...nine, projects: [...nine.projects, ...many] });
    const user = userEvent.setup();
    const { unmount } = render(<Sidebar />);
    const first = ['claude-usage-menubar', 'codex_somersault', 'MAWS', ...Array.from({ length: 9 }, (_, n) => `extra-${9 - n}`), 'other-4', 'other-3', 'other-2'];
    expect(projectRows()).toEqual([...first, 'No project']);
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('15 of 17 projects');
    const rows = within(projectsTree()).getAllByRole('treeitem').map((item) => label(item) ?? item.textContent);
    expect(rows.indexOf('Show more')).toBe(rows.indexOf('No project') - 1);
    const field = screen.getByRole('searchbox', { name: 'Search projects and sessions' });
    await user.type(field, 'other');
    expect(projectRows()).toEqual(['other-4', 'other-3', 'other-2', 'other-1', 'other-0']);
    await user.clear(field);
    opened(at('proj-y0'));
    expect(projectRows()).toEqual([...first, 'other-0', 'No project']);
    opened(null);
    await user.click(row('Show more'));
    expect(projectRows()).toEqual([...first, 'other-1', 'other-0', 'No project']);
    expect(screen.queryByRole('treeitem', { name: 'Show more' })).toBeNull();
    expect(document.activeElement).toBe(row('other-1')); // the first project it revealed
    unmount();
    render(<Sidebar />);
    expect(projectRows()).toHaveLength(16);
  });
});

// W11 (I5): the removal action hides a project from the sidebar; a hidden project and its sessions show nowhere in the
// tree (never under its machine’s row), and "Hidden projects…" at the end offers them back.
describe('removing a project from the sidebar', () => {
  beforeEach(() => fillStores(nine));

  it('a hidden project and its sessions are listed nowhere, and "Hidden projects…" opens the list to show it again', async () => {
    const maws = nine.projects.find((p) => p.id === 'proj-maws')!;
    fillStores({ ...nine, projects: nine.projects.map((p) => (p.id === maws.id ? { ...p, hidden: true } : p)) });
    expand('other');
    const user = userEvent.setup();
    render(<Sidebar />);
    expect(projectRows()).toEqual(['claude-usage-menubar', 'codex_somersault', 'No project']);
    expect(sessionRows(row('No project'))).toEqual(['Terminal workflow notes']); // none of MAWS's
    await user.click(screen.getByRole('button', { name: 'Hidden projects…' }));
    expect(useDialogs.getState().open).toEqual({ kind: 'hiddenProjects' });
  });
});

describe('an expanded project', () => {
  beforeEach(() => fillStores(nine));

  // P5 O2 M2: the owner's Keep running mark, offered while the session's engine status reports it
  it('offers Keep running while the engine status reports the mark, and Stop keeping running once it holds', async () => {
    const id = idOf('Charter + research');
    const bare = bareIdOf('Charter + research'); // main's id, which the bridge receives
    const fake = fakeClient({ 'session.setKeep': (input: { keep: boolean }) => ({ kept: input.keep }) });
    window.maws = fake.client as unknown as PreloadBridge;
    expand('proj-maws');
    render(<Sidebar />);
    fireEvent.contextMenu(row('Charter + research'));
    expect(within(await screen.findByRole('menu')).queryByRole('menuitem', { name: 'Keep running' })).toBeNull(); // no mark reported yet
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    const live = useSessions.getState().engine.get(id) ?? status(id);
    act(() => useSessions.getState().applyStatuses([{ ...live, kept: false }], TEST_MACHINE));
    fireEvent.contextMenu(row('Charter + research'));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Keep running' }));
    expect(fake.invoked('session.setKeep')).toEqual([{ appSessionId: bare, keep: true }]);
    act(() => useSessions.getState().applyStatuses([{ ...live, kept: true }], TEST_MACHINE));
    fireEvent.contextMenu(row('Charter + research'));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Stop keeping running' }));
    expect(fake.invoked('session.setKeep')).toEqual([{ appSessionId: bare, keep: true }, { appSessionId: bare, keep: false }]);
  });

  it('search reaches every matching session beyond the browsing cap and reports the count', () => {
    fillStores(scenarioFile('many-sessions'));
    render(<Sidebar />);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'MAWS' } });
    const expected = [...useSessions.getState().records.values()].filter((r) => r.projectId === at('proj-maws') && !r.archived);
    expect(expected.length).toBeGreaterThan(8);
    expect(sessionRows(row('MAWS'))).toHaveLength(expected.length);
    expect(within(row('MAWS')).getByLabelText(`${expected.length} matching sessions`)).toBeTruthy();
  });
});

// W11 (I7, as the owner corrected it); P2-D (the P2 spec, child P2-D, G1 to G5): the project row's search icon and its
// context menu open the resume chooser `/resume` opens too, scoped to the project, and open a session from it.
describe('the resume chooser from the sidebar', () => {
  const TURNS = { turns: [{ prompt: { text: 'Fix the drag handle', at: '2026-09-28T10:00:00.000Z' }, answer: { text: 'Done: the handle drags.', at: '2026-09-28T10:01:00.000Z' }, toolCalls: 3 }], earlier: true, source: 'transcript' };
  let fake: ReturnType<typeof fakeClient>;
  beforeEach(() => {
    clearPreviewCache();
    fillStores(nine);
    const maws = nine.projects.find((p) => p.id === 'proj-maws')!;
    fake = fakeClient({
      'git.worktree.list': { repoRoot: maws.directory, commonDir: `${maws.directory}/.git`, worktrees: [{ repoRoot: maws.directory, path: maws.directory, branch: 'master', head: 'abc', isMain: true, locked: false, prunable: false, managed: false }] },
      'session.recentTurns': TURNS,
    });
    window.maws = fake.client as unknown as PreloadBridge;
  });
  const picker = () => screen.getByRole('dialog', { name: 'Resume session' });
  const options = () => within(picker()).queryAllByRole('option').map((o) => o.querySelector('[data-title]')!.textContent);
  const selectedTitle = () => within(picker()).getAllByRole('option').find((o) => o.getAttribute('aria-selected') === 'true')?.querySelector('[data-title]')?.textContent;
  const openFromRow = async (user: ReturnType<typeof userEvent.setup>) => user.click(within(row('MAWS')).getByRole('button', { name: 'Resume a session in MAWS' }));

  it('opens from the row’s search icon on the project, searches, and Enter opens the session in the current tab', async () => {
    const user = userEvent.setup();
    render(<Sidebar />);
    const button = within(row('MAWS')).getByRole('button', { name: 'Resume a session in MAWS', description: 'Resume a session…' }); // its tip's words (board ticket 815)
    await user.click(button);
    expect(expanded()).toBeNull(); // the click does not toggle the row
    expect(picker().getAttribute('data-widget-size')).toBe('library'); // X19's box
    expect(within(picker()).getByTestId('resume-scope').textContent).toBe('MAWS');
    expect(options().sort()).toEqual(['Charter + research', 'Fix sidebar drag', 'Sidebar interaction pass', 'Workstation north star']);
    expect(within(picker()).getAllByRole('group').map((g) => g.getAttribute('aria-label')).filter((l) => l !== 'Scope').length).toBeGreaterThan(0); // the activity groups
    expect(document.activeElement).toBe(within(picker()).getByRole('combobox', { name: 'Search by title, folder, or branch' }));
    await user.keyboard('drag');
    expect(options()).toEqual(['Fix sidebar drag']);
    await user.keyboard('{Enter}');
    expect(activeTab(useLayout.getState().main)).toMatchObject({ kind: 'session', appSessionId: idOf('Fix sidebar drag') });
    expect(screen.queryByRole('dialog', { name: 'Resume session' })).toBeNull();
  });

  it('a click selects and previews without opening; the arrows move; a double click opens', async () => {
    const user = userEvent.setup();
    render(<Sidebar />);
    await openFromRow(user);
    const first = selectedTitle();
    const other = within(picker()).getAllByRole('option').find((o) => o.querySelector('[data-title]')!.textContent !== first)!;
    await user.click(other);
    expect(selectedTitle()).toBe(other.querySelector('[data-title]')!.textContent);
    expect(activeTab(useLayout.getState().main)).toBeNull();
    expect(document.activeElement).toBe(within(picker()).getByRole('combobox')); // the list keeps the keyboard in the search
    await user.keyboard('{ArrowUp}');
    const up = selectedTitle();
    await user.dblClick(within(picker()).getAllByRole('option').find((o) => o.querySelector('[data-title]')!.textContent === up)!);
    expect(activeTab(useLayout.getState().main)).toMatchObject({ kind: 'session', appSessionId: idOf(up!) });
  });

  it('⌃A widens to every project, ⌘Enter opens it as a tab beside the session shown, Esc clears the search and then closes', async () => {
    const user = userEvent.setup();
    act(() => useLayout.getState().openSession(idOf('Charter + research')));
    render(<Sidebar />);
    await openFromRow(user);
    await user.keyboard('{Control>}a{/Control}');
    expect(within(picker()).getByRole('button', { name: /^All projects/ }).getAttribute('aria-pressed')).toBe('true');
    expect(within(picker()).getByTestId('resume-scope').textContent).toBe('All projects');
    expect(options()).toContain('Quota reset recovery');
    expect(options()).toContain('Terminal workflow notes');
    await user.keyboard('quota{Meta>}{Enter}{/Meta}');
    const panes = currentSet(useLayout.getState().main).panes;
    expect(panes[0].tabs.map((t) => (t.kind === 'session' ? t.appSessionId : t.id))).toEqual([idOf('Charter + research'), idOf('Quota reset recovery')]);
    expect(activeTab(useLayout.getState().main)).toMatchObject({ appSessionId: idOf('Quota reset recovery') });
    await openFromRow(user);
    expect(within(picker()).getByRole('button', { name: /^All projects/ }).getAttribute('aria-pressed')).toBe('false'); // a fresh chooser
    await user.keyboard('drag');
    await user.keyboard('{Escape}');
    expect(within(picker()).getByRole('combobox')).toHaveProperty('value', '');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Resume session' })).toBeNull();
  });

  it('an Escape that ends an IME composition leaves the chooser open, even on an empty search', async () => {
    const user = userEvent.setup();
    render(<Sidebar />);
    await openFromRow(user);
    const search = within(picker()).getByRole('combobox');
    expect(search).toHaveProperty('value', '');
    fireEvent.keyDown(search, { key: 'Escape', code: 'Escape', isComposing: true });
    expect(screen.getByRole('dialog', { name: 'Resume session' })).toBeTruthy();
    fireEvent.keyDown(search, { key: 'Escape', code: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Resume session' })).toBeNull();
  });

  it('dismissed, the chooser returns focus to the control that opened it; an opened session keeps it', async () => {
    const user = userEvent.setup();
    render(<Sidebar />);
    const button = within(row('MAWS')).getByRole('button', { name: 'Resume a session in MAWS' });
    await user.click(button);
    await user.click(within(picker()).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Resume session' })).toBeNull();
    expect(document.activeElement).toBe(button);
    fireEvent.contextMenu(row('MAWS'));
    await user.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Resume…' }));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Resume session' })).toBeNull();
    expect(document.activeElement, 'from the context menu: the project row').toBe(row('MAWS'));
    // the row's hover actions hide once the pointer leaves the row, and a browser focuses no hidden control (happy-dom
    // does, so the opener here refuses focus as Chromium's would)
    await user.click(button);
    const focus = vi.spyOn(button, 'focus').mockImplementation(() => undefined);
    await user.click(within(picker()).getByRole('button', { name: 'Close' }));
    expect(document.activeElement, 'an opener hidden since: its row').toBe(row('MAWS'));
    focus.mockRestore();
    await user.click(button);
    const elsewhere = document.createElement('button');
    document.body.append(elsewhere);
    const stop = useLayout.subscribe(() => elsewhere.isConnected && elsewhere.focus()); // the opened tab takes the keyboard
    await user.keyboard('{Enter}');
    expect(activeTab(useLayout.getState().main)).toMatchObject({ kind: 'session' });
    expect(document.activeElement).toBe(elsewhere);
    stop();
    elsewhere.remove();
  });

  it('a filter button keeps Enter and Space: Tab from the search to All projects, Enter presses it and opens nothing', async () => {
    const user = userEvent.setup();
    render(<Sidebar />);
    await openFromRow(user);
    expect(document.activeElement).toBe(within(picker()).getByRole('combobox'));
    await user.tab();
    const all = within(picker()).getByRole('button', { name: /^All projects/ });
    expect(document.activeElement).toBe(all);
    await user.keyboard('{Enter}');
    expect(all.getAttribute('aria-pressed')).toBe('true');
    expect(picker()).toBeTruthy();
    expect(activeTab(useLayout.getState().main)).toBeNull();
    await user.keyboard(' ');
    expect(all.getAttribute('aria-pressed')).toBe('false');
    expect(activeTab(useLayout.getState().main)).toBeNull();
  });
});

describe('sidebar keyboard', () => {
  beforeEach(() => fillStores(nine));

  it('ArrowDown from the search enters the tree; in a project arrows move, Enter opens a session, ArrowLeft steps out and then collapses, Space expands', async () => {
    const user = userEvent.setup();
    expand('proj-maws');
    render(<Sidebar />);
    act(() => screen.getByRole('searchbox').focus());
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(row('claude-usage-menubar'));
    row('MAWS').focus();
    await user.keyboard('{ArrowRight}{ArrowDown}{Enter}');
    expect(activeTab(useLayout.getState().main)).toMatchObject({ kind: 'session', appSessionId: idOf('Sidebar interaction pass') });
    await user.keyboard('{ArrowDown}{Enter}'); // Enter goes to the session's space, as a click does
    expect(activeTab(useLayout.getState().main)).toMatchObject({ kind: 'session', appSessionId: idOf('Workstation north star') });
    expect(currentSet(useLayout.getState().main).panes[0].tabs.map((t) => t.id)).toEqual([`session:${idOf('Workstation north star')}`]);
    expect(useLayout.getState().shown).toBe(idOf('Workstation north star'));
    expect(row('Workstation north star').getAttribute('aria-selected')).toBe('true');
    await user.keyboard('{ArrowLeft}');
    expect(document.activeElement).toBe(row('MAWS'));
    await user.keyboard('{ArrowLeft}');
    expect(expanded()).toBeNull();
    await user.keyboard(' ');
    expect(expanded()).toBe(at('proj-maws'));
  });
});

// Session tabs, 2026-12-22 (Binding 5): a press goes to the session's space as it was left; ⌘-click and a middle click open its
// conversation as a tab of the space shown, and the marked row stays the shown space's.
describe('a press on a session’s row', () => {
  const HERE = () => idOf('Fix sidebar drag');
  const OTHER = () => idOf('Workstation north star');
  const tabs = () => currentSet(useLayout.getState().main).panes[0].tabs.map((t) => t.id);
  beforeEach(() => {
    fillStores({ ...nine, attention: [] });
    expand('proj-maws');
    act(() => {
      useLayout.getState().openSession(OTHER());
      useLayout.getState().openTab({ kind: 'diagnostics' });
      useLayout.getState().openSession(HERE());
    });
    render(<Sidebar />);
  });

  it('a click goes to its space, shown with the tab that was in front there, and leaves the other’s as it was; ⌘-click opens it as a tab here, once', () => {
    fireEvent.click(row('Workstation north star'));
    expect(useLayout.getState().shown).toBe(OTHER());
    expect(tabs()).toEqual([`session:${OTHER()}`, 'diagnostics']);
    expect(activeTab(useLayout.getState().main)?.id).toBe('diagnostics');
    expect(row('Workstation north star').getAttribute('aria-selected')).toBe('true');
    fireEvent.click(row('Fix sidebar drag'));
    expect(tabs()).toEqual([`session:${HERE()}`]);
    for (let press = 0; press < 2; press++) {
      fireEvent.click(row('Workstation north star'), { metaKey: true });
      expect(useLayout.getState().shown).toBe(HERE());
      expect(tabs()).toEqual([`session:${HERE()}`, `session:${OTHER()}`]);
      expect(activeTab(useLayout.getState().main)?.id).toBe(`session:${OTHER()}`);
      expect(row('Fix sidebar drag').getAttribute('aria-selected')).toBe('true');
      act(() => useLayout.getState().activateTab(`session:${HERE()}`));
    }
  });

  it('a session row carries its id for a drag to a tab strip or a heading', () => {
    const setData = vi.fn();
    fireEvent.dragStart(row('Charter + research'), { dataTransfer: { setData, effectAllowed: 'none' } });
    expect(setData.mock.calls).toContainEqual(['application/x-maws-session', idOf('Charter + research')]);
  });

  // Binding 5: a visit for something in particular uncovers it where the chat stands
  it('a click on one that waits goes to its space with its conversation in front, whatever was left there', () => {
    act(() => {
      useLayout.getState().openTab({ kind: 'diagnostics' }); // over the chat that will wait
      useLayout.getState().openSession(OTHER());
      fillStores(nine);
    });
    act(() => void fireEvent.click(document.querySelector(`[data-testid="sidebar-tree"] [data-menu="session:${HERE()}"]`)!));
    expect(useLayout.getState().shown).toBe(HERE());
    expect(tabs()).toEqual([`session:${HERE()}`, 'diagnostics']);
    expect(activeTab(useLayout.getState().main)?.id).toBe(`session:${HERE()}`);
  });

  const NO_REQUEST = { requestId: null, toolUseId: null, taskId: null, agentId: null };
  it.each(['error', 'held_peer_message'] as const)('a click on one that asks nothing (%s) shows its space as it was left', (kind) => {
    act(() => {
      useLayout.getState().openTab({ kind: 'diagnostics' });
      useLayout.getState().openSession(OTHER());
      useAttention.setState({ bySession: new Map([[HERE(), [attentionItem(HERE(), kind, '2026-12-22T09:00:00.000Z', kind === 'held_peer_message' ? {} : { request: NO_REQUEST })]]]) });
    });
    act(() => void fireEvent.click(document.querySelector(`[data-testid="sidebar-tree"] [data-menu="session:${HERE()}"]`)!));
    expect(useLayout.getState().shown).toBe(HERE());
    expect(activeTab(useLayout.getState().main)?.id).toBe('diagnostics');
  });

  it('a click on one with a must-read before its question goes to the must-read, which its card shows, with the conversation uncovered', () => {
    const host = new TestHost();
    const off = setHistoryHost(host);
    const mark = (kind: 'essential_unread' | 'async_input', at: string, messageUuid: string) =>
      attentionItem(HERE(), kind, at, { request: NO_REQUEST, anchor: { messageUuid: messageUuid as MessageUuid, blockIndex: 0, span: 0 } });
    act(() => {
      useLayout.getState().openTab({ kind: 'diagnostics' });
      useLayout.getState().openSession(OTHER());
      useAttention.setState({ bySession: new Map([[HERE(), [mark('essential_unread', '2026-12-22T09:00:00.000Z', 'm-must'), mark('async_input', '2026-12-22T10:00:00.000Z', 'm-question')]]]) });
    });
    act(() => void fireEvent.click(document.querySelector(`[data-testid="sidebar-tree"] [data-menu="session:${HERE()}"]`)!));
    expect(activeTab(useLayout.getState().main)?.id).toBe(`session:${HERE()}`);
    expect(host.asked.map(({ ask }) => ask)).toEqual([{ of: { appSessionId: HERE() }, from: { around: { message: 'm-must', block: 0 } } }]);
    off();
  });
});

describe('new sessions from the sidebar', () => {
  beforeEach(() => fillStores(nine));

  it('with a creator, a project row’s "+" goes to a new chat in that project without expanding it, and the sidebar does not list it while it holds nothing', async () => {
    const user = userEvent.setup();
    const creator = vi.fn(async () => at('app-new-1' as AppSessionId));
    offs.push(registerSessionCreator(creator));
    render(<Sidebar />);
    await user.click(within(row('MAWS')).getByRole('button', { name: 'New chat in MAWS' }));
    expect(creator).toHaveBeenCalledWith(at('proj-maws'));
    expect(expanded()).toBeNull();
    expect(activeTab(useLayout.getState().main)).toMatchObject({ kind: 'session', appSessionId: at('app-new-1') });
    expect(useSessions.getState().unstarted.get(at('app-new-1' as AppSessionId))?.projectId).toBe(at('proj-maws'));
    expand('proj-maws');
    expect(sessionRows(row('MAWS'))).toHaveLength(4);
  });
});

describe('sidebar states', () => {
  it('a project revealed while the sidebar still loads is listed and focused once it loads, past the first five', () => {
    const extra = (n: number): ProjectRecord => ({ ...nine.projects[0], id: `proj-x${n}` as ProjectId, name: `extra-${n}`, directory: `/x/extra-${n}`, order: 10 + n, createdAt: `2026-08-0${n}T00:00:00.000Z` });
    fillStores({ ...nine, projects: [...nine.projects, extra(1), extra(2), extra(3), extra(4)] }, { loaded: false });
    render(<Sidebar />);
    act(() => revealProject(at('proj-x2' as ProjectId))); // the sixth project: folded under "Show more" on a plain load
    act(() => {
      useSessions.setState({ loaded: true });
      useAttention.setState({ loaded: true });
    });
    expect(projectRows()).toContain('extra-2');
    expect(document.activeElement).toBe(row('extra-2'));
    expect(row('extra-2').getAttribute('aria-expanded')).toBe('true');
  });

  // UX wave U7, ticket 407: while a read of this Mac's sessions is refused (its daemon restarting), the sidebar draws what events
  // delivered and says so beside the Projects heading, instead of reading as an empty workspace.
  it('says “reconnecting” beside the Projects heading while this Mac’s read is refused, drawing the rows it has and no “No projects yet”', () => {
    fillStores(scenarioFile('empty'));
    act(() => useSessions.getState().setReconnecting(true));
    expand('other');
    render(<Sidebar />);
    expect(within(screen.getByRole('status')).getByText('reconnecting')).toBeTruthy();
    expect(screen.queryByText('No projects yet')).toBeNull();
    act(() => {
      for (const [n, text] of ['Draft one', 'Draft two'].entries())
        useSessions.getState().applyChanged({ record: recordOnPage(record(`delivered-${n}`, { directory: CHAT, title: { text, source: 'user' } })), cause: 'discovered', revision: n + 1 }, TEST_MACHINE);
    });
    expect(sessionRows(row('No project'))).toEqual(expect.arrayContaining(['Draft one', 'Draft two']));
    expect(screen.getByText('reconnecting')).toBeTruthy();
    act(() => useSessions.getState().setReconnecting(false));
    expect(screen.queryByText('reconnecting')).toBeNull();
    expect(sessionRows(row('No project'))).toEqual(expect.arrayContaining(['Draft one', 'Draft two']));
  });
});

// UX wave U7b (M5): under a page its row is current and no session row is selected, the session behind it not being on
// screen; Back gives both back.
describe('the sidebar under a page', () => {
  beforeEach(() => fillStores(nine));

  it('marks the open page’s row current and selects no session row, until Back', () => {
    expand('proj-maws');
    act(() => useLayout.getState().openSession(idOf('Fix sidebar drag')));
    render(<Sidebar />);
    const current = (name: string) => screen.getByRole('button', { name }).getAttribute('aria-current');
    expect(row('Fix sidebar drag').getAttribute('aria-selected')).toBe('true');
    act(() => useLayout.getState().openDestination({ kind: 'projects' }));
    expect(row('Fix sidebar drag').getAttribute('aria-selected')).not.toBe('true');
    expect(current('Projects')).toBe('page');
    expect(current('Customize')).toBeNull();
    act(() => useLayout.getState().openDestination({ kind: 'library' }));
    expect(current('Artifacts')).toBe('page');
    expect(current('Projects')).toBeNull();
    act(() => useLayout.getState().closeDestination());
    expect(row('Fix sidebar drag').getAttribute('aria-selected')).toBe('true');
    expect(current('Artifacts')).toBeNull();
  });
});

// E3 start: side threads and forks under their parent (E3 execution document, Design §6, M4's decisions)
describe('the sidebar’s lineage nesting', () => {
  const parent = () => nine.sessions.find((r) => r.title.text === 'Charter + research')!;
  const child = (id: string, title: string, kind: 'side-thread' | 'fork', minute: number, parentId = parent().appId) =>
    record(id, {
      projectId: parent().projectId,
      title: { text: title, source: 'user' },
      createdAt: `2026-10-06T10:0${minute}:00.000Z`,
      updatedAt: '2026-09-26T00:00:00.000Z', // oldest of all: only the nesting puts it next to its parent
      lineage:
        kind === 'side-thread'
          ? { kind, parentAppSessionId: parentId, parentEngineSessionId: null, anchor: { kind: 'file-line', locator: '/r/src/x.ts#L42', label: 'x.ts:42', path: '/r/src/x.ts', line: 42 }, openedBy: 'comment' }
          : { kind, parentAppSessionId: parentId, parentEngineSessionId: null, openedBy: 'fork' },
    });

  it('draws a thread and a fork under their parent, indented and marked, and ArrowLeft steps back to the parent', async () => {
    fillStores({ ...nine, sessions: [...nine.sessions, child('side-1', 'x.ts:42', 'side-thread', 1), child('fork-1', 'Charter (fork)', 'fork', 2)] });
    expand('proj-maws');
    render(<Sidebar />);
    const titles = sessionRows(row('MAWS'));
    expect(titles.slice(titles.indexOf('Charter + research'), titles.indexOf('Charter + research') + 3)).toEqual(['Charter + research', 'x.ts:42', 'Charter (fork)']);
    expect(row('x.ts:42').getAttribute('aria-level')).toBe('3');
    expect(row('Charter + research').getAttribute('aria-level')).toBe('2');
    expect(within(row('x.ts:42')).getByTestId('row-nested').textContent).toBe('↳');
    expect(within(row('x.ts:42')).queryByTestId('row-lineage')).toBeNull(); // titled by its label already
    row('Charter (fork)').focus();
    await userEvent.keyboard('{ArrowLeft}');
    expect(document.activeElement).toBe(row('Charter + research'));
  });
});
// E3 end

it('lists a project nobody added as any other, one in a temporary folder or with nothing in it not at all, and a removed one nowhere', () => {
  const put = (over: (p: ProjectRecord) => Partial<ProjectRecord>) => act(() => useSessions.getState().applyProjects({ projects: page.projects.map((p) => ({ ...p, ...over(p) })), revision: useSessions.getState().revision + 1 }, TEST_MACHINE));
  fillStores(nine);
  render(<Sidebar />);
  put((p) => ({ discovered: p.name === 'MAWS' }));
  expect(projectRows()).toEqual(['claude-usage-menubar', 'codex_somersault', 'MAWS', 'No project']);
  put((p) => (p.name === 'MAWS' ? { discovered: true, directory: '/private/tmp/maws-try' } : {}));
  expect(projectRows()).toEqual(['claude-usage-menubar', 'codex_somersault', 'No project']);
  put((p) => ({ hidden: p.name === 'MAWS' }));
  expect(projectRows()).toEqual(['claude-usage-menubar', 'codex_somersault', 'No project']);
  act(() => useSidebarView.getState().show('attention'));
  expect(row('Fix sidebar drag'), 'what waits is in sight whatever its project').toBeTruthy();
});

it('lists a session put under another project by hand there, opened or searched for, though that project has none of its own', () => {
  fillStores(nine);
  const moved = idOf('Workstation north star');
  const { projects, records } = useSessions.getState();
  const from = projects.get(records.get(moved)!.projectId!)!;
  const empty = { ...from, id: at('harbour' as ProjectId), name: 'harbour', directory: '/Users/me/code/harbour', org: undefined, discovered: true } as ProjectRecord;
  act(() => useSessions.setState({ projects: new Map(projects).set(empty.id, empty) }));
  render(<Sidebar />);
  expect(projectRows()).not.toContain('harbour');
  const key = selectOrgIndex(useSessions.getState(), TEST_MACHINE).keyOf(empty);
  act(() => useFleet.setState({ stands: new Map([[moved, { lead: null, block: key, revision: 1 }]]) }));
  expect(projectRows()).toContain('harbour');
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'north star' } });
  expect(projectRows()).toEqual(['harbour']);
  expect(sessionRows(projectsTree())).toEqual(['Workstation north star']);
  act(() => useSessions.setState((s) => ({ projects: new Map([...s.projects].map(([id, p]) => [id, id === from.id ? { ...p, hidden: true } : p])) })));
  expect(sessionRows(projectsTree()), 'its own project removed').toEqual(['Workstation north star']);
});

it('filters to the current session project, toggles back, and supports a chosen project set', async () => {
  fillStores(nine);
  useLayout.getState().openSession(idOf('Charter + research'));
  render(<Sidebar />);
  const filter = screen.getByRole('button', { name: 'Filter projects' });
  await userEvent.click(filter);
  expect(projectRows()).toEqual(['MAWS']);
  await userEvent.click(filter);
  expect(projectRows()).toHaveLength(4);
  await userEvent.hover(filter);
  const chooser = await screen.findByRole('dialog', { name: 'Filter projects' });
  await userEvent.click(within(chooser).getByRole('checkbox', { name: 'MAWS' }));
  await userEvent.click(within(chooser).getByRole('checkbox', { name: 'claude-usage-menubar' }));
  expect(projectRows().sort()).toEqual(['MAWS', 'claude-usage-menubar']);
  await userEvent.click(screen.getByRole('searchbox'));
  await toggle(userEvent.setup(), 'MAWS');
  expect(row('MAWS').getAttribute('aria-expanded')).toBe('true');
  expect(projectRows()).toHaveLength(2);
});

// P5 O6 M5 (OX3; P5 Decision Log 28, T1 to T4): two machines' checkouts and sessions in one tree.
describe('the sidebar across machines', () => {
  const studio = (id: string) => addressOf(OTHER_MACHINE, id);
  const maws = { key: 'repo:maws' as OrgKey, name: 'MAWS', source: 'remote' as const, smnsId: null };
  const projects = [
    project(at('maws'), 0, { name: 'MAWS', org: maws }),
    project(studio('maws-b'), 0, { name: 'maws-b', org: maws }),
    project(studio('notes'), 1, { name: 'notes', org: { key: `folder:${OTHER_MACHINE}:notes` as OrgKey, name: 'notes', source: 'folder', smnsId: null } }),
    project(studio('tmp'), 2, { name: 'tmp', discovered: true, org: { key: `folder:${OTHER_MACHINE}:tmp` as OrgKey, name: 'tmp', source: 'folder', smnsId: null } }),
  ];
  const sessions = [
    record(at('here'), { projectId: at('maws') as ProjectId, title: { text: 'Sidebar pass', source: 'user' }, updatedAt: '2026-10-27T10:00:00Z' }),
    record(studio('there'), { projectId: studio('maws-b') as ProjectId, title: { text: 'Studio build', source: 'user' }, updatedAt: '2026-10-27T09:00:00Z' }),
    record(studio('jot'), { projectId: studio('notes') as ProjectId, title: { text: 'Jot', source: 'user' }, updatedAt: '2026-10-27T08:00:00Z' }),
    record(studio('scratch'), { projectId: studio('tmp') as ProjectId, title: { text: 'Scratch', source: 'user' } }),
    record(studio('home'), { projectId: null, title: { text: 'Home errand', source: 'user' } }),
    record(at('home-here'), { projectId: null, directory: CHAT, title: { text: 'Local errand', source: 'user' } }),
  ];
  const fill = () =>
    useSessions.setState({ loaded: true, projects: new Map(projects.map((p) => [p.id, p])), records: new Map(sessions.map((r) => [r.appId, r])) });
  const roster = (studioState: 'up' | 'down') =>
    useMachines.getState().applyRoster([
      { ref: TEST_MACHINE, name: 'This Mac', local: true, state: 'up', since: '2026-10-27T10:00:00Z', generation: 0 },
      { ref: OTHER_MACHINE, name: 'Studio', local: false, state: studioState, since: '2026-10-27T10:00:00Z', generation: 0 },
    ]);
  const chip = (title: string) => row(title).querySelector('[data-machine-chip]')?.textContent ?? null;
  beforeEach(() => {
    useAttention.setState({ loaded: true });
    roster('up');
  });
  afterEach(() => useMachines.setState({ roster: 'unread', machines: new Map(), loaded: new Set() }));

  it('marks another machine’s rows with @name; offline, greys them in place, the machine still named, and an org row only when all its machines are', () => {
    fill();
    opened('repo:maws');
    render(<Sidebar />);
    expect(projectRows()).toEqual(['MAWS', 'notes', 'tmp', 'No project', 'No project on Studio']);
    expect([chip('Studio build'), chip('Sidebar pass')]).toEqual(['@Studio', null]);
    act(() => roster('down'));
    expect(projectRows()).toEqual(['MAWS', 'notes, Studio doesn’t answer', 'tmp, Studio doesn’t answer', 'No project', 'No project on Studio, Studio doesn’t answer']); // the order unchanged
    const offline = row('Studio build, Studio doesn’t answer');
    expect(offline.dataset.offline).toBe('true');
    expect(chip('Studio build, Studio doesn’t answer'), 'why is the machine’s own row’s to say').toBe('@Studio');
    expect(offline.querySelector('[data-session-title]')!.className).toContain('text-fg-faint');
    expect(row('Sidebar pass').dataset.offline).toBeUndefined();
    expect(row('MAWS').dataset.offline).toBeUndefined();
  });
});

// P5 O8 M2 (docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md, "Drawing"): another machine's sessions as their
// listings say them, beside this Mac's records.
describe('listed rows from another machine', () => {
  const studio = (id: string) => addressOf(OTHER_MACHINE, id) as AppSessionId;
  const ORG = 'repo:maws' as OrgKey;
  const maws = project(at('maws'), 0, { name: 'MAWS', org: { key: ORG, name: 'MAWS', source: 'remote', smnsId: null } });
  const notes = project(at('notes'), 1, { name: 'notes', hidden: true, org: { key: 'repo:notes' as OrgKey, name: 'notes', source: 'remote', smnsId: null } });
  const here = record(at('here'), { projectId: maws.id, title: { text: 'Sidebar pass', source: 'user' }, updatedAt: '2026-10-28T09:00:00Z' });
  const listedOn = (id: string, over: Partial<ListedSession> = {}): ListedSession => ({ ...remoteRow(OTHER_MACHINE, id, { orgKey: ORG, issued: '2026-10-28T10:00:00Z' }), appId: studio(id), ...over });
  const fill = (listed: ListedSession[], sessions: SessionRecord[] = [here]) =>
    useSessions.setState({ loaded: true, projects: new Map([maws, notes].map((p) => [p.id, p])), records: new Map(sessions.map((r) => [r.appId, r])), listed: new Map(listed.map((l) => [l.appId, l])) });
  const roster = (studioState: 'up' | 'down') =>
    useMachines.getState().applyRoster([
      { ref: TEST_MACHINE, name: 'This Mac', local: true, state: 'up', since: '2026-10-28T10:00:00Z', generation: 0 },
      { ref: OTHER_MACHINE, name: 'Studio', local: false, state: studioState, since: '2026-10-28T10:00:00Z', generation: 0 },
    ]);
  const expandAll = () => opened(ORG);
  beforeEach(() => {
    window.maws = fakeClient({ 'session.get': () => null }).client as unknown as PreloadBridge;
    useAttention.setState({ loaded: true });
    roster('up');
  });
  afterEach(() => useMachines.setState({ roster: 'unread', machines: new Map(), loaded: new Set() }));

  it('one that worked as its machine was last heard has its mark still and muted while that is out of reach', () => {
    fill([listedOn('b1', { title: 'Studio build', state: 'busy' })]);
    expandAll();
    render(<Sidebar />);
    const mark = (title: string) => row(title).querySelector('[role="img"]')!;
    expect(mark('Studio build').getAttribute('aria-label')).toBe('Running');
    expect(mark('Studio build').querySelector('.animate-spin')).not.toBeNull();
    act(() => roster('down'));
    const still = mark('Studio build, Studio doesn’t answer');
    expect([still.getAttribute('aria-label'), still.querySelector('.animate-spin'), still.className.includes('text-fg-faint')]).toEqual(['Running when last heard', null, true]);
  });

  // The UX wave, U9 (S-02, O-48; Interfaces §6): every lane B listed row opens the session menu, with its acts over the link
  // from the listing alone: Rename… and Archive for a session you own, Fork for any; a terminal session's listed row has
  // none. Each is drawn disabled with the helper's sentence where the act can't work: on a machine whose build doesn't
  // list `rl2.session-acts`, the update sentence (A14).
  describe('the session menu of a listed row', () => {
    const studioIs = (over: Partial<MachineState>) =>
      useMachines.getState().applyRoster([
        { ref: TEST_MACHINE, name: 'This Mac', local: true, state: 'up', since: '2026-10-28T10:00:00Z', generation: 0 },
        { ref: OTHER_MACHINE, name: 'Studio', local: false, state: 'up', since: '2026-10-28T10:00:00Z', generation: 1, ...over },
      ]);
    const menuOf = async (title: string) => {
      fireEvent.contextMenu(row(title));
      return within(await screen.findByRole('menu')).getAllByRole('menuitem');
    };
    const greyed = (item: HTMLElement) => item.hasAttribute('data-disabled') || item.getAttribute('aria-disabled') === 'true';
    beforeEach(() => {
      for (const id of ['rename', 'fork', 'forkToWorktree', 'archive', 'deleteConversation'] as const) offs.push(registerSessionAction(id, vi.fn()));
      offs.push(registerRemoteOpener('B', vi.fn())); // the chain merge: a listing's opens (U7a) take lane B's opener
    });
    afterEach(async () => {
      // a menu left open would hold its layer past the test
      if (screen.queryByRole('menu') === null) return;
      fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    });

    it('an unopened worktree row reads its own machine and names the update needed for removal', async () => {
      studioIs({ capabilities: ['rl2.session-acts'], owner: true });
      fill([listedOn('b1', { title: 'Studio build' })]);
      useSessions.setState({ listedMachines: new Set([OTHER_MACHINE]) });
      const fake = fakeClient({ 'session.get': () => record('b1' as AppSessionId, { worktree: { path: '/studio/notes', branch: 'notes' } }) });
      window.maws = fake.client as unknown as PreloadBridge;
      expandAll();
      render(<Sidebar />);
      await menuOf('Studio build');
      const remove = await screen.findByRole('menuitem', { name: 'Remove worktree…' });
      expect(greyed(remove)).toBe(true);
      expect(accessibleDescription(remove)).toContain('Update MAWS on Studio');
      expect(fake.machines('session.get')).toEqual([OTHER_MACHINE]);
    });

    it('draws each disabled with the update sentence on a machine whose build doesn’t list the capability (A14)', async () => {
      studioIs({ capabilities: ['rl2.project-acts'], owner: true });
      fill([listedOn('b1', { title: 'Studio build' })]);
      useSessions.setState({ listedMachines: new Set([OTHER_MACHINE]) });
      expandAll();
      render(<Sidebar />);
      const items = await menuOf('Studio build');
      // board ticket 815: a refused item keeps the menu's keyboard (aria-disabled), its reason its description
      expect(items.map((m) => [accessibleText(m), greyed(m), accessibleDescription(m)])).toEqual([
        ...LISTED_OPENS.map((name) => [name, false, '']),
        ['Open in (the folder is on Studio)', true, ''], // UX wave U6b-4a
        ['Snooze…', false, ''],
        ['Complete', false, ''],
        ['Archive', true, 'Can’t archive on Studio yet. Update MAWS on Studio and try again.'],
        ['Move to a project', false, ''],
        ['Rename…', true, 'Can’t rename on Studio yet. Update MAWS on Studio and try again.'],
        ['Fork', true, 'Can’t fork on Studio yet. Update MAWS on Studio and try again.'],
        ['Fork to a new worktree…', true, 'Can’t fork to a new worktree on Studio yet. Update MAWS on Studio and try again.'],
        ['Delete conversation…', true, 'Can’t delete a conversation on Studio yet. Update MAWS on Studio and try again.'],
      ]);
      expect(items.filter((m) => m.hasAttribute('data-disabled')).map(accessibleText)).toEqual(['Open in (the folder is on Studio)']);
    });
  });

  // P5 O7 M2: a lane B session on another machine is marked read in this app's memory, its owner's record never written
  it('"Mark all read" marks a session on another machine read in this app’s memory, writing only this Mac’s', async () => {
    const offMarks = connectRemoteReadMarks();
    const there = record(studio('b1'), { projectId: maws.id, unread: true, title: { text: 'Over there', source: 'user' } });
    fill([], [{ ...here, unread: true }, there]);
    useSessions.setState({ listedMachines: new Set([OTHER_MACHINE]) });
    const fake = fakeClient({ 'session.update': () => recordAsMain({ ...here, unread: false }) });
    window.maws = fake.client as unknown as PreloadBridge;
    render(<Sidebar />);
    fireEvent.contextMenu(row('MAWS'));
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Mark all read' }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(fake.invoked('session.update')).toEqual([expect.objectContaining({ appSessionId: 'here' })]);
    expect(useSessions.getState().records.get(studio('b1'))?.unread).toBe(false);
    offMarks();
    resetRemoteReadMarks();
  });

  it('its menu offers Go to session and Open here; ⌘-click and a middle click open it here, as a tab of the space shown, Enter as a click, each through its lane’s opener', async () => {
    const calls: [AppSessionId, { here: boolean } | undefined][] = [];
    offs.push(registerRemoteOpener('B', (listed, how) => calls.push([listed.appId, how])));
    fill([listedOn('b1', { title: 'Studio build' })]);
    opened(ORG);
    render(<Sidebar />);
    const tabsBefore = useLayout.getState().main;
    fireEvent.contextMenu(row('Studio build'));
    const menu = await screen.findByRole('menu');
    await userEvent.click(within(menu).getByRole('menuitem', { name: SPACE_COPY.goTo }));
    fireEvent.contextMenu(row('Studio build'));
    await userEvent.click(await screen.findByRole('menuitem', { name: SPACE_COPY.openMain }));
    fireEvent.click(row('Studio build'), { metaKey: true });
    fireEvent(row('Studio build'), new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    fireEvent.keyDown(row('Studio build'), { key: 'Enter' });
    expect(calls).toEqual([
      [studio('b1'), undefined],
      [studio('b1'), { here: true }],
      [studio('b1'), { here: true }],
      [studio('b1'), { here: true }],
      [studio('b1'), undefined],
    ]);
    expect(useLayout.getState().main).toBe(tabsBefore); // the opener opens; the row never runs the store's own open
  });
});

// P5 O8 M5 (docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md, "The label", "The People toggle"; Q2, Q3): a row
// of a session you don't own alone names its owners, and each row's People toggle draws other people's sessions.
describe('owners and the People toggle', () => {
  const studio = (id: string) => addressOf(OTHER_MACHINE, id) as AppSessionId;
  const ORG = 'repo:maws' as OrgKey;
  const STUDIO_ROW = machineKey(OTHER_MACHINE);
  const ME = 'member-1';
  const members = [
    { id: ME, email: 'sam@example.com', name: 'Sam' },
    { id: 'ana', email: 'ana.lopez@example.com', name: 'Ana' },
    { id: 'ben', email: 'ben@example.com', name: 'Ben' },
  ];
  const maws = project(at('maws'), 0, { name: 'MAWS', org: { key: ORG, name: 'MAWS', source: 'remote', smnsId: null } });
  const here = record(at('here'), { projectId: maws.id, title: { text: 'Sidebar pass', source: 'user' }, updatedAt: '2026-10-28T09:00:00Z' });
  const listedOn = (id: string, over: Partial<ListedSession> = {}): ListedSession => ({ ...remoteRow(OTHER_MACHINE, id, { orgKey: ORG, owners: [ME], issued: '2026-10-28T10:00:00Z' }), appId: studio(id), ...over });
  const theirs = (id: string, over: Partial<ListedSession> = {}) => listedOn(id, { owners: ['ana', 'ben'], mine: false, ...over });
  const fill = (listed: ListedSession[], sessions: SessionRecord[] = [here]) =>
    useSessions.setState({
      loaded: true,
      projects: new Map([[maws.id, maws]]),
      records: new Map(sessions.map((r) => [r.appId, r])),
      listed: new Map(listed.map((l) => [l.appId, l])),
      members: new Map(members.map((m) => [m.id, m])),
      member: ME,
    });
  const drawn = (el: HTMLElement) => within(el).queryAllByRole('treeitem').filter((t) => t.dataset.kind === 'session' || t.dataset.kind === 'listed').map(label);
  const owners = (title: string) => row(title).querySelector('[data-owners]')?.textContent ?? null;
  const expandAll = (key: string = ORG) => opened(key);
  const people = (...keys: string[]) => act(() => usePeople.setState({ on: new Set(keys as ProjectKey[]) }));
  beforeEach(() => {
    useAttention.setState({ loaded: true });
    useMachines.getState().applyRoster([
      { ref: TEST_MACHINE, name: 'This Mac', local: true, state: 'up', since: '2026-10-28T10:00:00Z', generation: 0 },
      { ref: OTHER_MACHINE, name: 'Studio', local: false, state: 'up', since: '2026-10-28T10:00:00Z', generation: 0 },
    ]);
  });
  afterEach(() => {
    useMachines.setState({ roster: 'unread', machines: new Map(), loaded: new Set() });
    usePeople.setState({ on: new Set() });
  });

  it('labels a co-owned and a foreign row, a record at a listed address by its listing, and none of yours', () => {
    const opened = record(studio('b4'), { projectId: null, title: { text: 'Opened', source: 'user' } });
    const shared = record(studio('b5'), { projectId: null, title: { text: 'Shared record', source: 'user' } });
    fill([listedOn('b1', { title: 'Mine alone' }), listedOn('b2', { title: 'Co-owned', owners: ['ana', ME] }), theirs('b3', { title: 'Theirs' }), theirs('b4', { owners: ['ana'] }), listedOn('b5', { orgKey: null, owners: [ME, 'ben'] })], [here, opened, shared]);
    people(ORG, STUDIO_ROW);
    expandAll();
    render(<Sidebar />);
    expect(owners('Mine alone')).toBeNull();
    expect(owners('Sidebar pass')).toBeNull(); // a local record: no owners
    expect(owners('Co-owned')).toBe('you, Ana');
    expect(owners('Theirs')).toBe('Ana, Ben');
    expect(owners('Opened')).toBe('Ana');
    expandAll(STUDIO_ROW);
    expect(owners('Shared record')).toBe('you, Ben');
  });

  it('lists every owner by name in the hover card of a listed row and of a record at a listed address', async () => {
    const opened = record(studio('b4'), { projectId: null, title: { text: 'Opened', source: 'user' } });
    fill([listedOn('b1', { title: 'Co-owned', owners: ['ana', ME, 'gone'], lane: 'A' }), theirs('b4', { owners: ['ben'] })], [here, opened]);
    people(ORG); // P5 O7 M2: the record is filed where its listing is
    expandAll();
    render(<Sidebar />);
    await userEvent.click(row('Co-owned'));
    const card = await screen.findByRole('dialog', { name: 'Co-owned' });
    const entries = (list: HTMLElement) => within(list).getAllByRole('listitem').map((li) => li.textContent);
    expect(entries(within(card).getByRole('list', { name: 'Owners' }))).toEqual(['you', 'Ana', 'former member']); // the word cut (W71): no emails
    act(() => row('Opened').focus());
    const recordCard = await screen.findByRole('dialog', { name: 'Opened' });
    expect(entries(within(recordCard).getByRole('list', { name: 'Owners' }))).toEqual(['Ben']);
  });

  // The project registry's M11 (review 1, finding 4): a project you see only through others' sessions is a row with no
  // folder, and keeps its People toggle, on the row and in its menu, so its "+N others" can be shown.
  it('offers the People toggle on a registry row with no location, and draws its others once on', async () => {
    const SEEN = '99999999-8888-4777-8666-555555555555';
    const KEY = `id:${SEEN}`;
    fill([theirs('b7', { title: 'Their report', orgKey: KEY as OrgKey, project: SEEN })]);
    useSessions.setState({ registry: { projects: [{ id: SEEN, name: 'Reports', hub: true, renamable: false, locations: [] }], keys: { [SEEN]: KEY as OrgKey }, moved: {}, removals: [], seen: {} } });
    opened(KEY);
    render(<Sidebar />);
    expect(row('Reports').dataset.menu).toBe(`registry:${SEEN}`);
    expect(within(row('Reports')).getByLabelText('1 other').textContent).toBe('+1 other');
    expect(peopleAction('Reports')?.getAttribute('aria-pressed')).toBe('false');
    expect((await peopleItem('Reports'))?.getAttribute('aria-checked')).toBe('false');
    people(KEY);
    expect(drawn(row('Reports'))).toEqual(['Their report']);
  });

  // The toggle as the row's hover action and as its menu's item
  const peopleAction = (name: string) => within(row(name)).queryByRole('button', { name: /people’s sessions in/ });
  const peopleItem = async (name: string) => {
    fireEvent.contextMenu(row(name));
    const item = within(await screen.findByRole('menu')).queryByRole('menuitemcheckbox', { name: /Show people’s sessions/ });
    await userEvent.keyboard('{Escape}');
    return item;
  };

  it('toggles from the hover action and the menu, project and machine rows alike, persisting through layout.set and restored from layout.get', async () => {
    const fake = fakeClient({ 'layout.get': ({ key }: { key: string }) => ({ value: key === 'sidebar.people' ? { version: 1, on: [STUDIO_ROW] } : null }), 'layout.set': undefined });
    window.maws = fake.client as unknown as PreloadBridge;
    await act(() => usePeople.getState().load());
    fill([theirs('b1', { title: 'Theirs here' }), theirs('b2', { title: 'Theirs elsewhere', orgKey: null })]);
    expandAll();
    render(<Sidebar />);
    expect(drawn(row('MAWS'))).toEqual(['Sidebar pass']);
    expandAll(STUDIO_ROW);
    expect(drawn(row('No project on Studio'))).toEqual(['Theirs elsewhere']); // restored
    expandAll();

    const show = within(row('MAWS')).getByRole('button', { name: 'Show people’s sessions in MAWS' });
    expect(show.getAttribute('aria-pressed')).toBe('false');
    await userEvent.click(show);
    expect(drawn(row('MAWS')).sort()).toEqual(['Sidebar pass', 'Theirs here']);
    expect(within(row('MAWS')).getByRole('button', { name: 'Hide people’s sessions in MAWS' }).getAttribute('aria-pressed')).toBe('true');
    expect(expanded()).toBe(ORG); // the hover action toggles People, not the row
    await vi.waitFor(() => expect(fake.invoked('layout.set')).toEqual([{ key: 'sidebar.people', value: { version: 1, on: [STUDIO_ROW, ORG] } }]));

    fireEvent.contextMenu(row('MAWS'));
    const menu = await screen.findByRole('menu');
    const names = [...menu.querySelectorAll('[role^="menuitem"]')].map((m) => m.textContent);
    expect(names.indexOf('Show people’s sessions✓')).toBe(names.indexOf('Mark all read') + 1);
    expect(within(menu).getByRole('menuitemcheckbox', { name: /Show people’s sessions/ }).getAttribute('aria-checked')).toBe('true');
    await userEvent.keyboard('{Escape}');

    fireEvent.contextMenu(row('No project on Studio'));
    const item = within(await screen.findByRole('menu')).getByRole('menuitemcheckbox', { name: /Show people’s sessions/ });
    expect(item.getAttribute('aria-checked')).toBe('true');
    await userEvent.click(item);
    expect(within(row('No project on Studio')).getByLabelText('1 other')).toBeTruthy();
    await vi.waitFor(() => expect(fake.invoked('layout.set').at(-1)).toEqual({ key: 'sidebar.people', value: { version: 1, on: [ORG] } }));
  });
});
