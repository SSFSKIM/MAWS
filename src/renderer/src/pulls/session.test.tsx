// A pull request in a session (docs/doperpowers/specs/2026-12-22-pull-requests-design.md, acceptance 12): its address in a
// conversation opens a tab of that session's space, the marks on session rows, and what a tab keeps while it is behind
// another. Over invented answers of GitHub.
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import { pullKey, type CreatedPull, type PullRef } from '@shared/graph/pull-request';
import type { CommandName, PreloadBridge } from '@shared/ipc/schema';
import { record } from '../../../../test/support/builders';
import { fakeClient } from '../../../../test/support/fake-client';
import { at } from '../../../../test/support/machine';
import { ShownProvider } from '../app/shown';
import { queryClient } from '../ipc/query';
import { connectPanelHost, instanceOf, panelHost, registerPanelTool, usePanelHost } from '../panel/host';
import { ToolBody } from '../panel/ToolBody';
import { useComposerStore } from '../stores/composer';
import { registerElsewhere, useLayout } from '../stores/layout';
import { useSessions } from '../stores/sessions';
import { A, B, C, panelOf, resetPanelStores } from '../test-support/panel';
import { openWebLink } from '../tools/browser/local-link';
import { head, oid, read, view } from './fixtures';
import { marksOf, openedBy, PullLine, PullMark, PullMarks } from './marks';
import { PULL_TOOL, partOfUrl } from './open';
import { pullTool, type PullTabState } from './PullTool';
import { resetPulls, usePulls } from './store';

const URL_7 = 'https://github.com/harbor/atlas/pull/7';
const THREAD = at('side-thread' as AppSessionId);
let fake: ReturnType<typeof fakeClient>;
let given: Partial<Record<CommandName, unknown>>;
const start = (answers: Partial<Record<CommandName, unknown>>) => {
  given = { 'layout.openExternal': undefined, 'pulls.tells': { tells: [] }, 'pulls.projects': { projects: [] }, 'pulls.account': { account: null, writing: null, failed: null, missing: null }, 'pulls.read': (input: PullRef) => read(view({ repository: input.repository, number: input.number })), ...answers };
  const answer = (name: CommandName) => (input: unknown) => (typeof given[name] === 'function' ? (given[name] as (i: unknown) => unknown)(input) : given[name]);
  fake = fakeClient(Object.fromEntries((['layout.openExternal', 'pulls.tells', 'pulls.projects', 'pulls.account', 'pulls.read', 'pulls.states'] as const).map((name) => [name, answer(name)])));
  window.maws = fake.client as unknown as PreloadBridge;
};
const tabsOf = (session: AppSessionId) => (panelOf(session)?.tabs ?? []).filter(({ toolId }) => toolId === PULL_TOOL);
const outside = () => fake.invoked('layout.openExternal').map((input) => (input as { url: string }).url);

beforeEach(() => {
  resetPanelStores();
  resetPulls();
  queryClient.clear();
  const records = new Map(useSessions.getState().records);
  records.set(THREAD, { ...record(THREAD), lineage: { kind: 'side-thread', parentAppSessionId: A, parentEngineSessionId: null, openedBy: 'comment' } });
  useSessions.setState({ records });
  registerPanelTool(pullTool);
  start({});
});
afterEach(() => {
  cleanup();
  delete (window as { maws?: PreloadBridge }).maws;
});

describe('a pull request’s address in a conversation', () => {
  it('opens its tab beside the conversation, and a second click brings that one forward', () => {
    openWebLink(URL_7, A);
    openWebLink('https://github.com/harbor/atlas/pull/8', A);
    const [seven, eight] = tabsOf(A);
    expect(panelOf(A)!.activeTabId).toBe(eight!.id);
    openWebLink('https://github.com/Harbor/Atlas/pull/7/files', A, {});
    expect(tabsOf(A).map(({ id }) => id)).toEqual([seven!.id, eight!.id]);
    expect(panelOf(A)!.activeTabId).toBe(seven!.id);
    expect(usePulls.getState().parts.get(seven!.id), 'on the part it names').toBe('files');
    expect(outside()).toEqual([]);
  });

  it('leaves the app with ⌘, and so does every address that is no pull request’s', () => {
    openWebLink(URL_7, A, { external: true });
    for (const url of ['https://github.com/harbor/atlas/issues/7', 'https://github.com/harbor/atlas/commit/c7', 'https://gitlab.example/harbor/atlas/pull/7']) openWebLink(url, A);
    openWebLink(URL_7, null);
    expect(tabsOf(A)).toEqual([]);
    expect(outside()).toHaveLength(5);
  });

  it('lands in the space of the conversation it was pressed in, says so, and brings nothing forward', () => {
    const said = vi.fn();
    const off = registerElsewhere(said);
    openWebLink(URL_7, B);
    off();
    expect([tabsOf(A).length, tabsOf(B).length, useLayout.getState().shown]).toEqual([0, 1, A]);
    expect(said).toHaveBeenCalledWith(B);
    openWebLink(URL_7, THREAD);
    expect([tabsOf(A).length, tabsOf(THREAD).length], 'a side thread’s stands beside its parent').toEqual([1, 0]);
  });

  it('changes nothing of the same pull request’s tab in the session on screen', () => {
    openWebLink(`${URL_7}#issuecomment-1`, A);
    openWebLink(`${URL_7}/files`, B);
    const parts = usePulls.getState().parts;
    expect([parts.get(tabsOf(A)[0]!.id), parts.get(tabsOf(B)[0]!.id), parts.get('harbor/atlas#7')]).toEqual(['talk', 'files', undefined]);
    // one shown in every session waits for the session it was asked for
    const off = connectPanelHost();
    const { id } = tabsOf(A)[0]!;
    useLayout.getState().setPanelTabPinned(A, id, true);
    openWebLink(`${URL_7}/checks`, C);
    expect(usePulls.getState().parts.get(id)).toBe('talk');
    act(() => useLayout.getState().goTo(C));
    expect(usePulls.getState().parts.get(id)).toBe('checks');
    off();
  });

  it('knows the part an address names', () => {
    expect(['', '/files', '/files/c7#diff-1', '/files#r12', '/checks?check_run_id=1', '#issuecomment-1', '#discussion_r1', '#pullrequestreview-1', '/commits'].map((rest) => partOfUrl(`${URL_7}${rest}`)))
      .toEqual([null, 'files', 'files', 'talk', 'checks', 'talk', 'talk', 'talk', null]);
  });
});

describe('the tab', () => {
  const Body = ({ visible = true }: { visible?: boolean }) => {
    const tab = tabsOf(A)[0]!;
    return <QueryClientProvider client={queryClient}><ShownProvider shown={visible}><ToolBody tab={tab} appSessionId={A} visible={visible} /></ShownProvider></QueryClientProvider>;
  };

  it('takes the keyboard, is called by its number and title, and remembers them for the next start', async () => {
    openWebLink(URL_7, A);
    const [tab] = tabsOf(A);
    const name = () => usePanelHost.getState().names[tab!.id];
    expect(name()).toMatchObject({ title: 'atlas #7' });
    render(<Body />);
    await screen.findByRole('heading', { name: 'Draw the map tiles' });
    expect(document.activeElement?.contains(screen.getByRole('region', { name: 'Pull request atlas #7' }))).toBe(true);
    expect(name()).toMatchObject({ title: '#7 Draw the map tiles', by: 'atlas #7, open' });
    const kept = useLayout.getState().panelParams[tab!.id];
    expect(kept).toEqual({ repository: 'harbor/atlas', number: 7, title: 'Draw the map tiles', state: 'open' });
    const init = { appSessionId: A, session: null, instanceId: 'pull-request:restored', restored: true } as const;
    expect(pullTool.createState({ ...init, params: kept as never }).pull).toEqual({ repository: 'harbor/atlas', number: 7 });
    expect(usePanelHost.getState().names['pull-request:restored']).toMatchObject({ title: '#7 Draw the map tiles' });
    expect(pullTool.createState({ ...init, params: { repository: '../x', number: 1 } as never }).pull, 'a stored one that names none').toBeNull();
  });

  it('keeps the commit the reader was at while it is behind another tab', async () => {
    openWebLink(URL_7, A);
    const first = render(<Body />);
    await screen.findByRole('heading', { name: 'Draw the map tiles' });
    first.unmount();
    given['pulls.read'] = () => read(view({ head: head('d8'), commits: [oid('c7'), oid('d8')] }));
    await queryClient.invalidateQueries();
    render(<Body />);
    expect(await screen.findByText('1 new commit since you opened this.')).toBeTruthy();
    expect((instanceOf(tabsOf(A)[0]!.id)!.state as PullTabState).reading.at!.head.oid).toBe(oid('c7'));
  });

  it('reads nothing while its place is not on screen', async () => {
    openWebLink(URL_7, A);
    const body = render(<Body visible={false} />);
    await act(async () => {});
    expect(fake.invoked('pulls.read')).toEqual([]);
    body.rerender(<Body />);
    await waitFor(() => expect(fake.invoked('pulls.read')).toHaveLength(1));
  });

  it('offers the session that works on its branch, told by the folders of this Mac’s projects', async () => {
    const project = at('atlas' as ProjectId);
    act(() => useSessions.setState((s) => ({ records: new Map(s.records).set(B, { ...record(B), projectId: project, branch: 'work', title: { text: 'tiles', source: 'user' } }) })));
    given['pulls.projects'] = { projects: [{ projectId: 'atlas', repositories: ['upstream/atlas', 'harbor/atlas'] }] };
    openWebLink(URL_7, A);
    render(<Body />);
    expect(await screen.findByRole('button', { name: 'tiles' })).toBeTruthy();
    expect(screen.getByText(/^by.*mika$/), 'a guess is no author').toBeTruthy();
  });

  it('offers the session it stands beside first, where nothing says whose it is', async () => {
    openWebLink(URL_7, A);
    render(<Body />);
    await userEvent.type(await screen.findByRole('textbox', { name: 'Write about this pull request' }), 'Shorter, please');
    await userEvent.click(screen.getByRole('button', { name: 'Send to session' }));
    const choices = within(screen.getByRole('dialog', { name: 'Send to which session?' })).getAllByRole('listitem');
    expect(choices[0]!.textContent).toContain('This tab’s session');
    expect(choices[1]?.textContent ?? '').not.toContain('This tab’s session');
    fireEvent.click(within(choices[0]!).getByRole('button'));
    expect(JSON.stringify(useComposerStore.getState().attachmentQueue.get(A))).toContain('Shorter, please');
  });
});

describe('the mark on a session’s row', () => {
  const made = (number: number, day = 1): CreatedPull => ({ repository: 'harbor/atlas', number, at: `2026-12-0${day}T08:00:00Z` });
  const stands = (...states: ('open' | 'draft' | 'merged' | 'closed')[]) => states.map((state, i) => ({ repository: 'harbor/atlas', number: i + 1, state }));

  it('is there while one its session opened is open, and says which, or how many', () => {
    const records = new Map([[A, { ...record(A), pullRequests: [made(1), made(2)] }], [B, { ...record(B), pullRequests: [made(3), made(1, 5)] }], [THREAD, { ...record(THREAD), archived: true, pullRequests: [made(4)] }]]);
    const opened = openedBy(records);
    expect(opened.map(({ session, pull }) => [session, pullKey(pull)]), 'each once, by the session that reported it first').toEqual([[A, 'harbor/atlas#1'], [A, 'harbor/atlas#2'], [B, 'harbor/atlas#3']]);
    expect([...marksOf(opened, stands('open', 'merged', 'draft'))]).toEqual([
      [A, { state: 'open', words: 'Pull request atlas #1, open' }], [B, { state: 'draft', words: 'Pull request atlas #3, draft' }],
    ]);
    expect(marksOf(opened, stands('draft', 'open')).get(A)).toEqual({ state: 'open', words: '2 open pull requests' });
    expect(marksOf(opened, stands('merged', 'closed', 'merged')).size).toBe(0);
  });

  it('is read in one request while the list is on screen, again when main says something changed, and not at all with nothing to ask', async () => {
    const both = (shown: boolean) => <QueryClientProvider client={queryClient}><ShownProvider shown={shown}><PullMarks /></ShownProvider><PullMark session={A} /><PullLine session={A} /></QueryClientProvider>;
    given['pulls.states'] = () => read(stands('open', 'open'));
    const drawn = render(both(true));
    await act(async () => {});
    expect(fake.invoked('pulls.states')).toEqual([]);
    act(() => useSessions.setState({ records: new Map([[A, { ...record(A), pullRequests: [made(1)] }], [B, { ...record(B), pullRequests: [made(2)] }]]) }));
    expect(await screen.findByRole('img', { name: 'Pull request atlas #1, open' })).toBeTruthy();
    expect(screen.getByTestId('hover-pull').textContent, 'and its card says it').toBe('Pull request atlas #1, open');
    expect(fake.invoked('pulls.states')).toEqual([{ pulls: [{ repository: 'harbor/atlas', number: 1 }, { repository: 'harbor/atlas', number: 2 }] }]);
    given['pulls.states'] = () => read(stands('merged', 'open'));
    act(() => fake.event('pulls.changed', { pulls: [{ repository: 'harbor/atlas', number: 1 }] }));
    await waitFor(() => expect(screen.queryByRole('img')).toBeNull());
    drawn.rerender(both(false));
    act(() => fake.event('pulls.changed', { pulls: null }));
    await act(async () => {});
    expect(fake.invoked('pulls.states')).toHaveLength(2);
  });
});

it('opens for the tool it is registered as', () => {
  expect(panelHost.tools().map(({ id }) => id)).toContain(PULL_TOOL);
});
