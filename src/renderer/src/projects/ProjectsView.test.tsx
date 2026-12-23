// The Projects page as a person uses it (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "The Projects
// page and one project's list"): the grid, taking projects out of it and back, and one project's list of sessions.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { PreloadBridge, ProjectRecord } from '@shared/ipc/schema';
import { bareOf } from '@shared/machine/address';
import { digest, item, project, record } from '../../../../test/support/builders';
import { fakeClient } from '../../../../test/support/fake-client';
import { at } from '../../../../test/support/machine';
import { registerSessionCreator } from '../keymap/actions-runtime';
import { registerSessionActions } from '../sessions/actions';
import { closeDialog, useDialogs } from '../sessions/dialogs';
import { useAttention } from '../stores/attention';
import { useLayout } from '../stores/layout';
import { useSessions } from '../stores/sessions';
import { useNotices } from '../stores/notices';
import { resetShellStores } from '../test-support/shell-stores';
import { undoLast } from '../triage/acts';
import { selectFiling } from '../triage/places';
import { SnoozeMenuHost } from '../triage/SnoozeMenu';
import { useTriage } from '../triage/store';
import { ProjectsView } from './ProjectsView';
import { ProjectTitle } from './ProjectTitle';
import { clearReplies } from './reply';
import { clearUnread } from './unread';

const HOUR = 3_600_000;
const ago = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString();
const pid = (name: string) => at(name as ProjectId);
const sid = (name: string) => at(name as AppSessionId);
const place = (name: string, over: Partial<ProjectRecord> = {}): ProjectRecord => project(pid(name), 0, { name, directory: `/Users/me/code/${name}`, ...over });
const offs: (() => void)[] = [];
let fake: ReturnType<typeof fakeClient>;

interface Held { name: string; in: string | null; ago: number; over?: Partial<SessionRecord>; phase?: 'working' | 'idle'; line?: string }
function hold(projects: ProjectRecord[], sessions: Held[] = []) {
  act(() => useSessions.setState({
    loaded: true,
    projects: new Map(projects.map((p) => [p.id, p])),
    records: new Map(sessions.map(({ name, in: of, over }) => [sid(name), record(sid(name), { projectId: of === null ? null : pid(of), title: { text: name, source: 'user' as const }, ...over })])),
    digests: new Map(sessions.map(({ name, ago: hours, phase = 'idle', line = null }) => [sid(name), digest(sid(name), { phase, lastTurnEndedAt: ago(hours), lastAssistantLine: line })])),
  }));
}
const asks = (name: string, summary: string) => act(() => useAttention.setState((s) => ({ bySession: new Map(s.bySession).set(sid(name), [{ ...item(sid(name), 'question', ago(1)), summary }]) })));
const put = (name: string, state: 'snoozed' | 'completed', until: number | null = null) =>
  act(() => useTriage.setState((s) => ({ entries: new Map(s.entries).set(sid(name), { state, until: until === null ? null : new Date(until).toISOString(), at: ago(0), covers: { waits: [], addressedAt: null, errorAt: null }, revision: 1, undoable: true }) })));
const keyOf = (name: string) => selectFiling(useSessions.getState(), useTriage.getState().gone).index.keyOf(useSessions.getState().projects.get(pid(name))!);

function Page() {
  const destination = useLayout((s) => s.destination);
  const open = destination?.kind === 'projects' ? destination.project : undefined;
  return (
    <>
      {open !== undefined && <ProjectTitle project={open as never} headingId="t" />}
      <ProjectsView project={open} />
    </>
  );
}
const card = (name: RegExp) => screen.getByRole('button', { name });
const row = (name: RegExp) => screen.getByRole('row', { name });
const cardNames = (list: string) => within(screen.getByRole('list', { name: list })).getAllByRole('button').filter((b) => b.hasAttribute('data-project-card')).map((b) => b.getAttribute('aria-label')!.split(',')[0]);
const status = () => screen.queryByRole('complementary', { name: 'Session status' });
const marks = () => fake.calls.filter((call) => !/session\.events|attention\.|layout\./.test(call));

beforeEach(() => {
  resetShellStores();
  clearReplies();
  clearUnread();
  fake = fakeClient();
  window.maws = fake.client as unknown as PreloadBridge;
  act(() => useLayout.getState().openDestination({ kind: 'projects' }));
});
afterEach(() => {
  cleanup();
  act(() => closeDialog());
  offs.splice(0).forEach((off) => off());
  delete (window as { maws?: PreloadBridge }).maws;
});

describe('the grid', () => {
  it('draws the projects with something open first, each with its sessions and counts, and names each card by them', () => {
    hold([place('orchard'), place('harbour'), place('canvas')], [
      { name: 'new-layout', in: 'orchard', ago: 3 },
      { name: 'map-tiles', in: 'harbour', ago: 1, phase: 'working', line: 'Committing the tile loader' },
    ]);
    asks('new-layout', 'Which layout for the sidebar?');
    render(<Page />);
    expect(cardNames('Active')).toEqual(['orchard', 'harbour']);
    expect(cardNames('Nothing open')).toEqual(['canvas']);
    expect(card(/^orchard/).getAttribute('aria-label')).toBe('orchard, ~/code/orchard, 1 needs you');
    const drawn = card(/^orchard/).closest('li')!;
    expect(within(drawn).getByText('new-layout')).toBeTruthy();
    expect(within(drawn).getByText('Which layout for the sidebar?')).toBeTruthy();
    expect(within(drawn).getByText('needs you', { exact: false })).toBeTruthy();
    expect(card(/^canvas/).getAttribute('aria-label')).toContain('No sessions yet');
  });

  it('draws a project added or taken out while no session changes', () => {
    hold([place('orchard')], [{ name: 'new-layout', in: 'orchard', ago: 3 }]);
    render(<Page />);
    act(() => useSessions.setState((s) => ({ projects: new Map(s.projects).set(pid('harbour'), place('harbour')) })));
    expect(cardNames('Nothing open')).toEqual(['harbour']);
    act(() => useSessions.setState((s) => ({ projects: new Map(s.projects).set(pid('harbour'), place('harbour', { hidden: true })) })));
    expect(screen.queryByRole('list', { name: 'Nothing open' })).toBeNull();
  });

  it('finds a project by its name or its folder, and Esc in the field brings them all back', async () => {
    const user = userEvent.setup();
    hold([place('orchard'), place('harbour', { directory: '/Users/me/boats/harbour' })]);
    render(<Page />);
    await user.type(screen.getByRole('searchbox', { name: 'Search projects' }), 'BOATS');
    expect(cardNames('Nothing open')).toEqual(['harbour']);
    await user.clear(screen.getByRole('searchbox'));
    await user.type(screen.getByRole('searchbox'), 'nowhere');
    expect(screen.getByText('No matching projects')).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(cardNames('Nothing open')).toHaveLength(2);
  });

  it('is one stop of the Tab key, whose arrows go from card to card', async () => {
    const user = userEvent.setup();
    hold([place('a'), place('b'), place('c')]);
    render(<Page />);
    const stops = () => [...document.querySelectorAll('[data-project-card][tabindex="0"]')];
    expect(stops()).toHaveLength(1);
    act(() => card(/^a,/).focus());
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(card(/^b,/));
    expect(stops()).toEqual([card(/^b,/)]);
    await user.keyboard('{End}');
    expect(document.activeElement).toBe(card(/^c,/));
  });

  it('selects several, asks once, removes them together, and brings all of them back', async () => {
    const user = userEvent.setup();
    hold([place('a'), place('b'), place('c')], [{ name: 'old', in: 'a', ago: 90, over: { projectId: pid('a') } }, { name: 'older', in: 'b', ago: 99 }]);
    put('old', 'completed');
    put('older', 'completed');
    render(<Page />);
    await user.click(screen.getByRole('button', { name: 'Select' }));
    expect(screen.getByRole('button', { name: 'Remove from MAWS' })).toHaveProperty('disabled', true);
    await user.click(screen.getByRole('checkbox', { name: /^a,/ }));
    await user.click(screen.getByRole('checkbox', { name: /^b,/ }));
    expect(screen.getByRole('checkbox', { name: /^a,/ }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText('2 selected')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Remove from MAWS' }));
    const dialog = useDialogs.getState().open;
    if (dialog?.kind !== 'confirm') throw new Error('no confirmation');
    expect(`${dialog.title} ${dialog.body}`).toBe('Remove 2 projects from MAWS? Their 2 sessions leave the lists too. Nothing on disk is deleted, and you can add a project again.');
    expect(fake.invoked('session.projects.remove')).toEqual([]);
    act(() => { dialog.answer(true); closeDialog(); });
    for (const name of ['a', 'b']) {
      await waitFor(() => expect(fake.invoked('session.projects.remove')).toContainEqual({ id: bareOf(pid(name)) }));
      await act(() => fake.reply('session.projects.remove', undefined));
    }
    await waitFor(() => expect(useNotices.getState().notices.map((toast) => toast.text)).toContain('2 projects removed'));
    await waitFor(() => expect(screen.queryByRole('checkbox')).toBeNull());
    act(() => void undoLast());
    for (const name of ['a', 'b']) {
      await waitFor(() => expect(fake.invoked('session.projects.add')).toContainEqual({ directory: `/Users/me/code/${name}` }));
      await act(() => fake.reply('session.projects.add', { ...place(name), id: bareOf(pid(name)) }));
    }
  });

  it('leaves the selection by Esc, with nothing asked', async () => {
    const user = userEvent.setup();
    hold([place('a')]);
    render(<Page />);
    await user.click(screen.getByRole('button', { name: 'Select' }));
    await user.click(screen.getByRole('checkbox', { name: /^a,/ }));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(fake.calls.filter((call) => call.includes('projects'))).toEqual([]);
  });

  it('says how many scratch projects it left out and why, and adds one that is asked for', async () => {
    const user = userEvent.setup();
    hold([place('orchard'), place('gone', { discovered: true }), place('scratchpad', { discovered: true, directory: '/private/tmp/scratchpad' }), place('hidden', { hidden: true })]);
    act(() => useTriage.setState({ gone: new Set([pid('gone')]) }));
    render(<Page />);
    expect(cardNames('Nothing open')).toEqual(['orchard']);
    expect(screen.getByText('2 scratch projects were left out: 1 folder no longer exists, 1 is temporary.')).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'Scratch projects' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Show: Scratch projects' }));
    const add = (name: RegExp) => within(screen.getByRole('list', { name: 'Scratch projects' })).getByRole('button', { name });
    await user.click(add(/gone/));
    expect(fake.invoked('session.projects.add')).toEqual([]);
    await user.click(add(/scratchpad/));
    expect(fake.invoked('session.projects.add')).toEqual([{ directory: '/private/tmp/scratchpad' }]);
    await act(() => fake.fail('session.projects.add', 'No such folder'));
    expect(screen.getByRole('alert').textContent).toBe('No such folder');
    await user.click(screen.getByRole('button', { name: 'Show: Removed projects' }));
    expect(within(screen.getByRole('list', { name: 'Removed projects' })).getByRole('button', { name: /Add: hidden/ })).toBeTruthy();
  });
});

describe('a project’s list', () => {
  const orchard = (sessions: Held[]) => {
    hold([place('orchard'), place('other')], sessions);
    offs.push(registerSessionActions());
  };
  const openList = () => act(() => useLayout.getState().openDestination({ kind: 'projects', project: keyOf('orchard') }));

  it('opens from its card, takes the keyboard, and gives it back to the card', async () => {
    const user = userEvent.setup();
    orchard([{ name: 'new-layout', in: 'orchard', ago: 1 }]);
    render(<Page />);
    act(() => card(/^orchard/).focus());
    await user.keyboard('{Enter}');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('orchard');
    expect(screen.getByText('~/code/orchard')).toBeTruthy();
    expect(document.activeElement).toBe(row(/^new-layout/));
    await user.click(screen.getByRole('button', { name: 'All projects' }));
    expect(document.activeElement).toBe(card(/^orchard/));
  });

  it('puts its sessions under their places, folds Quiet inside Snoozed, and leaves out a place with none', async () => {
    const user = userEvent.setup();
    orchard([
      { name: 'asks', in: 'orchard', ago: 1 },
      { name: 'open', in: 'orchard', ago: 2 },
      { name: 'later', in: 'orchard', ago: 3 },
      { name: 'still', in: 'orchard', ago: 24 * 5 },
      { name: 'elsewhere', in: 'other', ago: 1 },
    ]);
    asks('asks', 'Which one?');
    put('later', 'snoozed', Date.now() + 5 * HOUR);
    openList();
    render(<Page />);
    expect(screen.getAllByRole('grid').map((grid) => grid.getAttribute('aria-label'))).toEqual(['Needs attention', 'Working', 'Snoozed']);
    expect(screen.getAllByRole('row').map((one) => one.getAttribute('aria-label')!.split(',')[0])).toEqual(['asks', 'open', 'later']);
    expect(row(/^asks/).getAttribute('aria-label')).toContain('Needs attention, Which one?');
    const quiet = screen.getByRole('button', { name: /^Quiet for 3 days/ });
    expect(quiet.getAttribute('aria-expanded')).toBe('false');
    await user.click(quiet);
    expect(row(/^still/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /^Working/ }));
    expect(screen.queryByRole('row', { name: /^open/ })).toBeNull();
  });

  it('shows a selected session’s status and marks nothing; Enter opens it', async () => {
    const user = userEvent.setup();
    orchard([{ name: 'first', in: 'orchard', ago: 1, line: 'All tests pass', over: { branch: 'faster-lists' } }, { name: 'second', in: 'orchard', ago: 2 }]);
    openList();
    render(<Page />);
    expect(status()).toBeNull();
    await user.click(row(/^first/));
    expect(row(/^first/).getAttribute('aria-selected')).toBe('true');
    expect(within(status()!).getByRole('heading', { name: 'first' })).toBeTruthy();
    expect(within(status()!).getByText('All tests pass')).toBeTruthy();
    expect(within(status()!).getByText('faster-lists')).toBeTruthy();
    act(() => row(/^first/).focus());
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(row(/^second/));
    expect(within(status()!).getByRole('heading', { name: 'second' })).toBeTruthy();
    expect(useLayout.getState().destination?.kind).toBe('projects');
    expect(marks()).toEqual([]);
    await user.keyboard('{Enter}');
    expect(useLayout.getState().destination).toBeNull();
    expect(useLayout.getState().main.panes[0]!.activeTabId).toContain('second');
  });

  it('closes the status by Esc with the keyboard on its row, and keeps a reply that was being written', async () => {
    const user = userEvent.setup();
    orchard([{ name: 'first', in: 'orchard', ago: 1 }, { name: 'second', in: 'orchard', ago: 2 }]);
    openList();
    render(<Page />);
    await user.click(row(/^first/));
    await user.type(screen.getByRole('textbox', { name: 'Reply to first' }), 'Use the second one');
    await user.keyboard('{Escape}');
    expect(status()).toBeNull();
    expect(document.activeElement).toBe(row(/^first/));
    await user.click(row(/^second/));
    expect(screen.getByRole('textbox', { name: 'Reply to second' })).toHaveProperty('value', '');
    await user.click(row(/^first/));
    expect(screen.getByRole('textbox', { name: 'Reply to first' })).toHaveProperty('value', 'Use the second one');
  });

  it('says who holds a session that takes no reply here', async () => {
    const user = userEvent.setup();
    orchard([{ name: 'held', in: 'orchard', ago: 1, over: { holder: { kind: 'terminal', pid: 12, tty: null } as SessionRecord['holder'] } }]);
    openList();
    render(<Page />);
    await user.click(row(/^held/));
    expect(within(status()!).queryByRole('textbox')).toBeNull();
    expect(within(status()!).getByText(/^Held by .* Reply there, or open it to take it over\.$/)).toBeTruthy();
  });

  it('hands the keyboard to the next row when the row it is on goes', () => {
    orchard([{ name: 'first', in: 'orchard', ago: 1 }, { name: 'second', in: 'orchard', ago: 2 }]);
    openList();
    render(<Page />);
    act(() => row(/^first/).focus());
    act(() => useSessions.setState((s) => ({ records: new Map([...s.records].filter(([id]) => id !== sid('first'))) })));
    expect(document.activeElement).toBe(row(/^second/));
  });

  it('offers to start a session in a project that has none', () => {
    orchard([]);
    offs.push(registerSessionCreator(() => Promise.resolve(null)));
    openList();
    render(<Page />);
    expect(screen.getByText('No sessions here yet.')).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Start a session in orchard' })).toBeTruthy();
  });

  it('goes back to the grid when its project is taken out of MAWS', async () => {
    orchard([{ name: 'first', in: 'orchard', ago: 1 }]);
    openList();
    render(<Page />);
    act(() => useSessions.setState((s) => ({ projects: new Map([...s.projects].map(([id, p]) => [id, id === pid('orchard') ? { ...p, hidden: true } : p])) })));
    await waitFor(() => expect(useLayout.getState().destination).toEqual({ kind: 'projects' }));
  });

  it('draws only the row of a session that goes on', () => {
    orchard([{ name: 'first', in: 'orchard', ago: 1, phase: 'working' }, { name: 'second', in: 'orchard', ago: 2 }]);
    openList();
    render(<Page />);
    const before = row(/^second/);
    act(() => useSessions.setState((s) => ({ digests: new Map(s.digests).set(sid('first'), { ...s.digests.get(sid('first'))!, activity: 'Running the unit tests' }) })));
    expect(row(/^first/).textContent).toContain('Running the unit tests');
    expect(row(/^second/)).toBe(before);
  });

  const list = () => document.querySelector<HTMLElement>('[data-project-list]')!;
  const heading = (name: string) => screen.queryByRole('button', { name: new RegExp(`^${name}`) });
  const under = (name: string) => within(screen.getByRole('grid', { name })).getAllByRole('row').map((one) => one.getAttribute('aria-label')!.split(',')[0]);
  const lift = async (name: RegExp) => {
    const data = new Map<string, string>();
    const dataTransfer = { types: [] as string[], effectAllowed: '', dropEffect: '', setData: (type: string, value: string) => void (data.set(type, value), dataTransfer.types.push(type)), getData: (type: string) => data.get(type) ?? '' };
    fireEvent.dragStart(row(name), { dataTransfer });
    await act(() => new Promise((resolve) => setTimeout(resolve, 5)));
    return dataTransfer;
  };

  it('says that a session comes to need the person while the pointer is in the list, moves no row, and lists it once they leave', () => {
    orchard([{ name: 'first', in: 'orchard', ago: 1 }, { name: 'second', in: 'orchard', ago: 2 }]);
    openList();
    render(<Page />);
    fireEvent.pointerEnter(list());
    asks('second', 'Which one?');
    expect(under('Working')).toEqual(['first', 'second']);
    expect(screen.getByRole('heading', { level: 2, name: 'Needs attention 1 1 new' })).toBeTruthy();
    fireEvent.pointerLeave(list());
    expect([under('Needs attention'), under('Working')]).toEqual([['second'], ['first']]);
    fireEvent.pointerEnter(list());
    asks('first', 'And this?');
    expect(heading('Needs attention')!.textContent).toBe('Needs attention21 new');
    expect(under('Needs attention')).toEqual(['second']);
  });

  it('takes a dragged row on a heading, an empty one that could take it shown for as long as it is dragged', async () => {
    orchard([{ name: 'asks', in: 'orchard', ago: 1 }, { name: 'open', in: 'orchard', ago: 2 }]);
    asks('asks', 'Which one?');
    openList();
    render(<Page />);
    const carried = await lift(/^open/);
    expect([carried.types, carried.getData('application/x-maws-session')]).toEqual([['application/x-maws-session'], sid('open')]);
    expect(heading('Snoozed')).toBeTruthy();
    const completed = heading('Completed')!;
    fireEvent.dragOver(completed, { dataTransfer: carried });
    expect(completed.dataset.drop).toBe('true');
    fireEvent.drop(completed, { dataTransfer: carried });
    await waitFor(() => expect(under('Completed')).toEqual(['open']));
    expect(heading('Snoozed')).toBeNull();
    // Working would refuse one that waits for an answer, so it is not offered
    await lift(/^asks/);
    expect([heading('Working'), heading('Snoozed') !== null]).toEqual([null, true]);
    fireEvent.dragEnd(row(/^asks/));
    expect(heading('Snoozed')).toBeNull();
  });

  it('refuses a session that waits on Working, with the reason', async () => {
    orchard([{ name: 'asks', in: 'orchard', ago: 1 }, { name: 'open', in: 'orchard', ago: 2 }]);
    asks('asks', 'Which one?');
    openList();
    render(<Page />);
    fireEvent.drop(heading('Working')!, { dataTransfer: await lift(/^asks/) });
    expect(under('Needs attention')).toEqual(['asks']);
    expect(useNotices.getState().notices.at(-1)?.text).toBe('It waits for your answer. Answer it, or snooze it.');
  });

  it('opens the snooze menu from a row’s own context menu, with no copy of it in the sidebar, and gives the row the keyboard back', async () => {
    const user = userEvent.setup();
    orchard([{ name: 'first', in: 'orchard', ago: 1 }]);
    openList();
    render(<><Page /><SnoozeMenuHost /></>);
    fireEvent.contextMenu(row(/^first/));
    await user.click(await screen.findByRole('menuitem', { name: /^Snooze…/ }));
    expect(await screen.findByRole('dialog', { name: 'Snooze first' })).toBeTruthy();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(document.activeElement).toBe(row(/^first/)));
  });
});
