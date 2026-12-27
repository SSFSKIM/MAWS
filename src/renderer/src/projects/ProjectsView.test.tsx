// The Projects page as a person uses it (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "The Projects
// page and one project's list"): the grid, taking projects out of it and back, and the way to a project's sessions.
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { PreloadBridge, ProjectRecord } from '@shared/ipc/schema';
import { bareOf } from '@shared/machine/address';
import { digest, item, project, record } from '../../../../test/support/builders';
import { fakeClient } from '../../../../test/support/fake-client';
import { at } from '../../../../test/support/machine';
import { useFleetLeft } from '../fleet-page/left';
import { closeDialog, useDialogs } from '../sessions/dialogs';
import { useAttention } from '../stores/attention';
import { useLayout } from '../stores/layout';
import { useSessions } from '../stores/sessions';
import { useNotices } from '../stores/notices';
import { resetShellStores } from '../test-support/shell-stores';
import { undoLast } from '../triage/acts';
import { selectFiling } from '../triage/places';
import { useTriage } from '../triage/store';
import { ProjectsView } from './ProjectsView';

const HOUR = 3_600_000;
const ago = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString();
const pid = (name: string) => at(name as ProjectId);
const sid = (name: string) => at(name as AppSessionId);
const place = (name: string, over: Partial<ProjectRecord> = {}): ProjectRecord => project(pid(name), 0, { name, directory: `/Users/me/code/${name}`, ...over });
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
  return <ProjectsView project={open} />;
}
const card = (name: RegExp) => screen.getByRole('button', { name });
const cardNames = (list: string) => within(screen.getByRole('list', { name: list })).getAllByRole('button').filter((b) => b.hasAttribute('data-project-card')).map((b) => b.getAttribute('aria-label')!.split(',')[0]);

beforeEach(() => {
  resetShellStores();
  fake = fakeClient();
  window.maws = fake.client as unknown as PreloadBridge;
  act(() => useLayout.getState().openDestination({ kind: 'projects' }));
});
afterEach(() => {
  cleanup();
  act(() => closeDialog());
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

it('opens a project’s sessions as its block on the Fleet page, from its card and from a list stored by an earlier build', async () => {
  const user = userEvent.setup();
  hold([place('orchard')], [{ name: 'new-layout', in: 'orchard', ago: 1 }]);
  const view = render(<Page />);
  const opened = () => [useLayout.getState().destination, useFleetLeft.getState().part, useFleetLeft.getState().block];
  await user.click(card(/^orchard/));
  expect(opened()).toEqual([{ kind: 'taskBoard', task: null }, 'fleet', keyOf('orchard')]);
  view.unmount();
  act(() => {
    useFleetLeft.setState({ part: 'messages', block: null });
    useLayout.getState().openDestination({ kind: 'projects', project: keyOf('orchard') });
  });
  render(<Page />);
  expect(opened()).toEqual([{ kind: 'taskBoard', task: null }, 'fleet', keyOf('orchard')]);
});
