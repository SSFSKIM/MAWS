import { QueryClientProvider } from '@tanstack/react-query';
import { applyLaneAState, noteLaneAReading, noteLaneAUsage, resetLaneAStore, useLaneA, type LaneAUsage } from '../../stores/lane-a';
import { laneACatalog, laneAState } from '../../lane-a/test-support/lane-a-state';
import { act, cleanup, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { GitStatus } from '@shared/ipc/schema/git';
import type { SessionRecord } from '@shared/graph/session';
import { addressOf, bareOf } from '@shared/machine/address';
import type { OrgKey } from '@shared/machine/org-key';
import { digest, item, project, record, remoteRow, status, T0 } from '../../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../../test/support/fake-client';
import { at, OTHER_MACHINE } from '../../../../../test/support/machine';
import { registerSlot, resetSlots } from '../../app/slots';
import { queryClient } from '../../ipc/query';
import { useAttention } from '../../stores/attention';
import { useComposerStore } from '../../stores/composer';
import { useGit } from '../../stores/git';
import { useMachines } from '../../stores/machines';
import { storedLayout, useLayout } from '../../stores/layout';
import { useSessions, type ListedSession } from '../../stores/sessions';
import { useTranscriptStore } from '../../stores/transcript';
import { loadSyntheticJournal } from '../../../../../test/support/fixtures';
import { journalToEvents } from '../../transcript/dev/journal';
import type { SessionEvent } from '@shared/graph/events';
import { accessibleDescription, accessibleText } from '../../test-support/accessible-text';
import { A, B, probeTool, resetPanelStores } from '../../test-support/panel';
import { SUMMARY_COPY } from '../copy';
import { applyRemoteTerminal, resetTerminalRecords } from '../../lane-a/terminal-records';
import type { TerminalStanding } from '@shared/ipc/schema/remote';
import { panelHost, registerPanelTool } from '../host';
import { filesTool } from '../../tools/code/files/FilesTool'; // UX wave U6b-1
import { useHasSources } from './Sources';
import { Summary } from './Summary';
import { preloadOf } from '../../test-support/preload-of';
import { connectRequestCard } from '../../request-card'; // UX wave U1b
import { setDocumentHidden } from '../../test-support/document-hidden'; // perf-under-load M7

const P = at('project-a' as ProjectId);
const Q = at('project-b' as ProjectId);
const DIR = `/work/${A}`; // A's directory in the builders' record
// P5 O6 M2: the fake bridge stands for main, so it is asked, answers and speaks of the bare ids
const MAIN = { A: bareOf(A), P: bareOf(P), Q: bareOf(Q) };
const GIT: GitStatus = {
  repoRoot: DIR, gitDir: `${DIR}/.git`, commonDir: `${DIR}/.git`, isWorktree: false, branch: 'main', head: 'abcdef1234567', upstream: 'origin/main',
  remoteUrl: 'git@github.com:o/maws.git', ahead: 1, behind: 0, dirty: true, stashCount: 0, checkedAt: '2026-09-29T10:00:00.000Z',
  files: [{ path: 'a.ts', oldPath: null, index: '.', worktree: 'M', untracked: false }],
};
let fake: FakeClient;
const offs: (() => void)[] = [];
const region = (name: string) => screen.getByRole('region', { name });
const open = async (name: string) => userEvent.setup().click(within(region(name)).getByRole('button', { expanded: false }));
const fold = async (name: string) => userEvent.setup().click(within(region(name)).getByRole('button', { expanded: true }));
const isOpen = (name: string) => within(region(name)).getAllByRole('button').find((button) => button.hasAttribute('aria-expanded'))!.getAttribute('aria-expanded') === 'true';
const cardNames = () => screen.queryAllByRole('region').filter((r) => r.tagName === 'SECTION').map((r) => r.getAttribute('aria-label'));
const list = () => screen.getByLabelText('Session cards');
const summaryOf = (id: AppSessionId) => <QueryClientProvider client={queryClient}><Summary appSessionId={id} /></QueryClientProvider>;
const mount = () => render(summaryOf(A));
// UX wave U8b (M4, §C.1): a request of the session that waits on its answer, and an open item that asks for none
const waiting = (id: AppSessionId, requestId: string | null = 'req-1') => item(id, 'permission', T0, { request: { requestId: requestId as never, toolUseId: null, taskId: null, agentId: null } });
const setAttention = (items: ReturnType<typeof item>[]) => act(() => useAttention.setState((s) => ({ bySession: new Map(items.length ? [[items[0]!.appSessionId, items]] : []), version: s.version + 1 })));

beforeEach(() => {
  resetPanelStores();
  resetTerminalRecords();
  resetSlots();
  useAttention.setState((s) => ({ bySession: new Map(), version: s.version + 1 }));
  useSessions.setState({ projects: new Map([[P, project(P, 0, { name: 'Project A' })], [Q, project(Q, 1, { name: 'Project B' })]]), records: new Map([[A, record(A, { projectId: P })], [B, record(B, { projectId: Q })]]) });
  useComposerStore.setState({ focusTargets: new Map() });
  fake = fakeClient({
    'git.watch': GIT, 'git.diff': { patch: '', files: [{ path: 'a.ts', oldPath: null, insertions: 3, deletions: 1, binary: false }] }, 'git.unwatch': undefined,
    'layout.get': { value: null }, 'layout.set': undefined, 'layout.openExternal': undefined,
    'session.observedFacts': { version: 1, appSessionId: MAIN.A, engineSessionId: null, writtenAt: '2026-10-01T00:00:00Z', source: 'journal', launches: [], engineVersion: null, model: null, effort: null, mode: null, outputStyle: null, plugins: null, contextUsage: null, complete: true },
  });
  window.maws = preloadOf(fake);
});
afterEach(() => {
  cleanup();
  offs.splice(0).forEach((off) => off());
  resetSlots();
  for (const key of Object.keys(useTranscriptStore.getState().entries)) useTranscriptStore.getState().drop(key);
  queryClient.clear();
  vi.restoreAllMocks();
});

describe('floating session cards', () => {
  // UX wave U8b (A1, UC-9): the column's cards, their order and their folds.
  it('holds Environment open, then Context and Connectors folded, in that order, and no Artifacts card', async () => {
    mount();
    await waitFor(() => expect(fake.invoked('git.watch')).toEqual([{ directory: DIR }]));
    expect(cardNames()).toEqual(['Environment', 'Context', 'Connectors']);
    expect(['Environment', 'Context', 'Connectors'].map(isOpen)).toEqual([true, false, false]);
    expect(within(region('Environment')).getByText('This Mac')).toBeTruthy();
    expect(fake.invoked('library.list')).toEqual([]);
  });

  it('a folded card mounts none of its detail and makes no read; opening one opens only it', async () => {
    act(() => useLayout.setState({ cardsOpen: [] }));
    mount();
    await waitFor(() => expect(fake.invoked('git.watch')).toEqual([{ directory: DIR }]));
    expect(screen.getAllByRole('button', { expanded: false })).toHaveLength(3);
    expect(screen.queryByText('This Mac')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Details…' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Manage connectors…' })).toBeNull();
    expect(fake.invoked('scm.pr.state')).toEqual([]);
    await open('Context');
    expect(within(region('Context')).getByRole('button', { name: 'Details…' })).toBeTruthy();
    expect(['Environment', 'Context', 'Connectors'].map(isOpen)).toEqual([false, true, false]);
    expect(useLayout.getState().cardsOpen).toEqual(['context']);
  });

  it('a fold is kept across a change of session and a relaunch', async () => {
    const view = mount();
    await fold('Environment');
    expect(useLayout.getState().cardsOpen).toEqual([]);
    view.rerender(summaryOf(B));
    expect(isOpen('Environment')).toBe(false);
    view.rerender(summaryOf(A));
    expect(isOpen('Environment')).toBe(false);
    // a relaunch: the store hydrates from what it would write, over a store that holds the default again
    const values = Object.fromEntries(storedLayout(useLayout.getState()));
    expect(values['cards.open']).toEqual({ version: 1, open: [] });
    act(() => useLayout.setState({ cardsOpen: ['environment'] }));
    expect(isOpen('Environment')).toBe(true);
    const bridge = fakeClient({ 'layout.list': { keys: Object.keys(values) }, 'layout.get': ({ key }: { key: string }) => ({ value: values[key] ?? null }), 'layout.set': undefined });
    await act(() => useLayout.getState().hydrate(bridge.client, () => true));
    expect(isOpen('Environment')).toBe(false);
  });

  // UX wave U8b (A8, l5-code-16): no Review button on the branch row and no Claude Code version row.
  it('combines checkout, changes, push and real navigation in Environment', async () => {
    const addTool = vi.spyOn(panelHost, 'addTool').mockReturnValue('summary-test-tool');
    offs.push(registerPanelTool(probeTool('review', { title: 'Review' }).tool));
    offs.push(registerPanelTool(probeTool('source-control', { title: 'Source control' }).tool));
    mount();
    const env = region('Environment');
    expect(await within(env).findByText('⎇ main')).toBeTruthy();
    expect(within(env).getByText(DIR)).toBeTruthy();
    expect(within(env).getByTestId('change-line').textContent).toBe('+3 −1 · 1 file'); // the word cut (P36)
    const push = within(env).getByRole('button', { name: '1 ahead of origin/main', description: 'Open Source control' }); // P39: the mark's sentence its name
    expect(push.textContent).toBe('↑1');
    await userEvent.setup().click(push);
    expect(addTool).toHaveBeenCalledWith('source-control', { appSessionId: A });
    await userEvent.setup().click(within(env).getByRole('button', { name: 'Open on GitHub' }));
    expect(fake.invoked('layout.openExternal')).toEqual([{ url: 'https://github.com/o/maws/tree/main' }]);
    expect(within(env).queryByRole('button', { name: 'Review' })).toBeNull();
    expect(within(within(env).getByText('⎇ main').closest('div')!.parentElement!).queryByRole('button')).toBeNull(); // the branch row
    expect(within(env).queryByText(/Claude Code/)).toBeNull();
    expect(within(env).queryByRole('switch')).toBeNull();
  });

  // UX wave U8b (A6, O-10): Details… alone, and Sources only when there is a source to list.
  it('the opened Context card has Details… and no other button, and no Sources part while there is no source', async () => {
    mount();
    await open('Context');
    const context = region('Context');
    expect(within(context).getAllByRole('button').filter((button) => !button.hasAttribute('aria-expanded')).map((button) => button.textContent)).toEqual(['Details…']);
    expect(within(context).queryByLabelText('Sources')).toBeNull();
    expect(within(context).queryByText(SUMMARY_COPY.openSession)).toBeNull();
    await act(() => useTranscriptStore.getState().attach(A, { subscribe: () => () => {}, snapshot: () => Promise.resolve([]) }));
    expect(within(context).queryByLabelText('Sources')).toBeNull(); // a transcript with nothing to list
  });

  it('useHasSources holds exactly when the session’s transcript lists a source', async () => {
    const { result } = renderHook(() => useHasSources(A));
    expect(result.current).toBe(false); // no transcript on this page
    await act(() => useTranscriptStore.getState().attach(A, { subscribe: () => () => {}, snapshot: () => Promise.resolve(journalToEvents(loadSyntheticJournal('exploration-and-web')) as SessionEvent[]) }));
    expect(result.current).toBe(true);
  });

  // UX wave U8b (UC-9, §C.1): the two slots, first in the column and at its foot.
  it('draws the waiting card first only while a request of the session waits, and the foot under the last card', async () => {
    registerSlot('sessionCardWaiting', ({ appSessionId }) => <section aria-label="Waiting requests">{appSessionId}</section>);
    registerSlot('sessionCardFoot', ({ appSessionId }) => <div data-testid="card-foot">{appSessionId}</div>);
    mount();
    expect(screen.queryByRole('region', { name: 'Waiting requests' })).toBeNull();
    const foot = screen.getByTestId('card-foot');
    expect(list().contains(foot)).toBe(false); // outside the scrolling list
    expect(list().nextElementSibling).toBe(foot);
    setAttention([waiting(A, null)]); // open, but it asks for no answer
    expect(screen.queryByRole('region', { name: 'Waiting requests' })).toBeNull();
    setAttention([waiting(B)]); // another session's
    expect(screen.queryByRole('region', { name: 'Waiting requests' })).toBeNull();
    setAttention([waiting(A)]);
    expect(list().firstElementChild).toBe(screen.getByRole('region', { name: 'Waiting requests' }));
    expect(cardNames()).toEqual(['Waiting requests', 'Environment', 'Context', 'Connectors']);
    setAttention([{ ...waiting(A), state: 'confirmed' as const }]);
    expect(screen.queryByRole('region', { name: 'Waiting requests' })).toBeNull();
  });

  // UX wave U1b (M5, §E): the request card's own card in that slot, registered as the app registers it.
  it('draws the request card module’s Waiting for you first, above Environment, with the count past one', () => {
    offs.push(connectRequestCard());
    const second = { ...waiting(A, 'req-2'), id: `${waiting(A).id}-2` as ReturnType<typeof waiting>['id'] };
    setAttention([waiting(A), second]);
    mount();
    expect(cardNames()).toEqual(['Waiting for you', 'Environment', 'Context', 'Connectors']);
    expect(within(region('Waiting for you')).getByRole('heading', { name: 'Waiting for you 2 requests' }).textContent).toBe('Waiting for you 2'); // the word cut (N111)
    setAttention([]);
    expect(screen.queryByRole('region', { name: 'Waiting for you' })).toBeNull();
  });

  // Seen 2026-11-23: a session whose folder the index does not know (directory '') threw in Environment, and with nothing
  // to catch it the window went blank. It has no checkout: no git entry and no watch, and its cards draw.
  it('a session with no known folder draws its cards with no git facts and watches nothing', async () => {
    act(() => useSessions.setState((s) => ({ records: new Map([...s.records, [A, record(A, { projectId: P, directory: '' })]]) })));
    mount();
    expect(cardNames()).toEqual(['Environment', 'Context', 'Connectors']);
    expect(within(region('Environment')).getByText('This Mac')).toBeTruthy();
    expect(screen.queryByTestId('card-failed')).toBeNull();
    expect(fake.invoked('git.watch')).toEqual([]);
  });

  it('a card that throws while drawing says so in its place, and the other cards still draw', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    registerSlot('sessionCardFoot', () => {
      throw new Error('foot broke');
    });
    mount();
    expect(screen.getByTestId('card-failed').textContent).toBe(SUMMARY_COPY.cardFailed('Foot'));
    expect(cardNames()).toEqual(['Environment', 'Context', 'Connectors']);
    expect(errors.mock.calls.some((call) => String(call[0]).includes('the Foot card failed to draw'))).toBe(true);
  });

  it('with nothing registered in the two slots, neither draws an element', () => {
    setAttention([waiting(A)]);
    mount();
    expect(list().parentElement!.children).toHaveLength(1);
    expect([...list().children].map((child) => child.getAttribute('aria-label'))).toEqual(['Environment', 'Context', 'Connectors']);
  });

  // UX wave U8b (UC-9): another machine's terminal session that is only listed has no record, so no record card; the
  // owner's decision (2026-12-06): its listing's thin card in their place.
  it('gives a listed terminal session without a record the column and its slots, and its listing’s card for the record cards', () => {
    const REMOTE = addressOf(OTHER_MACHINE, 'eng-r' as AppSessionId);
    const LANE_B = addressOf(OTHER_MACHINE, 'eng-b' as AppSessionId);
    useSessions.setState({ listed: new Map([[REMOTE, { ...remoteRow(OTHER_MACHINE, 'eng-r', { lane: 'A' }), appId: REMOTE }], [LANE_B, { ...remoteRow(OTHER_MACHINE, 'eng-b'), appId: LANE_B }]]) });
    registerSlot('sessionCardFoot', ({ appSessionId }) => <div data-testid="card-foot">{appSessionId}</div>);
    const view = render(summaryOf(REMOTE));
    expect(list()).toBeTruthy();
    expect(cardNames()).toEqual(['Session']);
    expect(screen.getByTestId('card-foot').textContent).toBe(REMOTE);
    expect(fake.invoked('git.watch')).toEqual([]);
    view.rerender(summaryOf(LANE_B)); // a listed session of the other lane has its record or nothing
    expect(screen.queryByLabelText('Session cards')).toBeNull();
    useSessions.setState({ listed: new Map() });
  });

  // UX wave U4a (decision 19): the model row reads the chip's name over the route's catalogue, the raw id as its title;
  // the record carries no fast-mode state, so it never says Fast
  it('names the model as the composer’s chip does, with the engine’s id in the tooltip, and Fast only from a live status', async () => {
    useSessions.setState((s) => ({ records: new Map(s.records).set(A, record(A, { projectId: P, model: { requested: 'opus', resolved: 'claude-opus-5-5[1m]' }, effort: 'high' })) }));
    mount(); // Environment is held open (U8b)
    await waitFor(() => expect(fake.pending('engine.models')).toBeGreaterThan(0));
    await act(() => fake.reply('engine.models', { models: [{ value: 'default', displayName: 'Default (recommended)', resolvedModel: 'claude-opus-5-5[1m]' }, { value: 'opus', displayName: 'Opus 5.5 (1M context)', resolvedModel: 'claude-opus-5-5[1m]' }], source: 'live', at: null }));
    const line = await within(region('Environment')).findByText('Opus 5.5 High');
    expect(accessibleDescription(line), 'the engine’s id, its tooltip and description').toBe('claude-opus-5-5[1m]');
    expect(line.tabIndex, 'the line takes the keyboard for it').toBe(0);
    // a live process whose status has fast mode on says Fast, as the chip does; once the process has exited, none
    act(() => useSessions.setState({ engine: new Map([[A, { ...status(A), fastMode: { state: 'on', disabledReason: null } }]]) }));
    expect(within(region('Environment')).getByText('Opus 5.5 Fast High')).toBeTruthy();
    act(() => useSessions.setState({ engine: new Map([[A, { ...status(A, { process: 'exited' }), fastMode: { state: 'on', disabledReason: null } }]]) }));
    expect(within(region('Environment')).getByText('Opus 5.5 High')).toBeTruthy();
  });

  it('names a terminal session’s model from its bridge, whose record knows none, as the composer’s chip does', () => {
    useSessions.setState((s) => ({ records: new Map(s.records).set(A, record(A, { projectId: P, holder: { kind: 'terminal', pid: 4242 }, model: { requested: null, resolved: null }, effort: null })), engine: new Map() }));
    act(() => {
      applyLaneAState(A, laneAState(A, { model: 'claude-opus-5-5[1m]', effort: 'high' }));
      useLaneA.setState((s) => ({ catalogs: new Map(s.catalogs).set(A, laneACatalog({ models: { options: ['opus'], aliases: { opus: 'claude-opus-5-5[1m]' } } })) }));
    });
    mount();
    const line = within(region('Environment')).getByText('Opus 5.5 High');
    expect(accessibleDescription(line)).toBe('claude-opus-5-5[1m]');
    expect(within(region('Environment')).queryByText(SUMMARY_COPY.modelUnknown)).toBeNull();
    act(() => resetLaneAStore());
  });

  it('reads sampled context without presenting an unknown sample as zero', async () => {
    mount();
    expect(within(region('Context')).getByRole('button', { expanded: false }).textContent).toBe('Context'); // the word cut (P52): no "Not reported"
    await open('Context');
    expect(within(region('Context')).getByText('—')).toBeTruthy(); // P174
    expect(within(region('Context')).queryByText('Not observed yet')).toBeNull();
    act(() => useSessions.setState({ engine: new Map([[A, status(A)]]), digests: new Map([[A, digest(A, { context: { percent: 21.4, totalTokens: 42_812, maxTokens: 200_000, autoCompactThreshold: 167_000 } })]]) }));
    expect(within(region('Context')).getByText('42,812 of 200,000 tokens')).toBeTruthy();
    expect(within(region('Context')).getByText('Autocompacts at 167,000 tokens')).toBeTruthy();
    expect(within(region('Context')).getByRole('button', { expanded: true }).textContent).toContain('21%');
  });

  it('reads a terminal session’s context from its bridge, as the composer’s ring does, over an old sample', async () => {
    act(() => useSessions.setState({ engine: new Map(), digests: new Map([[A, digest(A, { context: { percent: 21.4, totalTokens: 42_812, maxTokens: 200_000, autoCompactThreshold: null } })]]) }));
    // the pushed usage counts against the most the model can hold; the engine's reading names the window in force
    const usage: LaneAUsage = { context: { tokens: 110_000, percent: 11, window: 1_000_000 }, cost: null };
    act(() => {
      applyLaneAState(A, laneAState(A, { model: 'claude-opus-5-6[1m]' }));
      noteLaneAUsage(A, usage);
    });
    mount();
    await open('Context');
    expect(within(region('Context')).getByRole('button', { expanded: true }).textContent).toBe('Context');
    expect(within(region('Context')).getByText('110,000 tokens used')).toBeTruthy(); // the window not known yet: nothing said of it
    act(() => noteLaneAReading(A, { of: usage, answer: { categories: [], totalTokens: 110_000, maxTokens: 550_000, percentage: 20, autoCompactThreshold: 517_000, isAutoCompactEnabled: true, model: 'claude-opus-5-6' } }));
    expect(within(region('Context')).getByRole('button', { expanded: true }).textContent).toBe('Context20%');
    expect(within(region('Context')).getByText('110,000 of 550,000 tokens')).toBeTruthy();
    expect(within(region('Context')).getByText('Autocompacts at 517,000 tokens')).toBeTruthy();
    act(() => resetLaneAStore());
  });

  it('reads a terminal session at rest from its transcript: its model, and its context with when, the tokens alone where the window is not known', async () => {
    const at = new Date(Date.now() - 2 * 3_600_000 - 60_000).toISOString();
    const fact = <T,>(value: T) => ({ value, at, launchId: 'transcript' });
    const context = (maxTokens: number) => fact({ percent: maxTokens === 0 ? 0 : 20, totalTokens: 110_000, maxTokens, autoCompactThreshold: null });
    let maxTokens = 550_000;
    fake = fakeClient({
      'session.observedFacts': () => ({ version: 1, appSessionId: MAIN.A, engineSessionId: null, writtenAt: at, source: 'journal', launches: [], engineVersion: fact('2.1.357'), model: fact('claude-opus-5-6[1m]'), effort: fact('high'), mode: null, outputStyle: null, plugins: null, contextUsage: context(maxTokens), complete: true }),
      'git.watch': GIT, 'git.unwatch': undefined, 'layout.get': { value: null }, 'layout.set': undefined,
    });
    window.maws = preloadOf(fake);
    const terminal = (updatedAt: string) => record(A, { projectId: P, holder: { kind: 'none' }, model: { requested: null, resolved: null }, effort: null, updatedAt });
    act(() => useSessions.setState((s) => ({ engine: new Map(), digests: new Map(), records: new Map(s.records).set(A, terminal('2026-12-01T10:00:00.000Z')) })));
    mount();
    expect(await within(region('Environment')).findByText('Opus 5.6 High')).toBeTruthy();
    await open('Context');
    expect(within(region('Context')).getByText('110,000 of 550,000 tokens')).toBeTruthy();
    expect(within(region('Context')).getByText(/^as of /)).toBeTruthy();
    maxTokens = 0;
    act(() => useSessions.setState((s) => ({ records: new Map(s.records).set(A, terminal('2026-12-01T10:05:00.000Z')) }))); // the transcript grew
    expect(await within(region('Context')).findByText('110,000 tokens used')).toBeTruthy();
    act(() => applyLaneAState(A, laneAState(A, { model: 'claude-opus-5-6[1m]' }))); // a live bridge's word stands, or nothing does
    expect(within(region('Context')).queryByText('110,000 tokens used')).toBeNull();
    act(() => resetLaneAStore());
  });

  // perf-under-load M7, review round 1 (board 951): a sample that arrives while the window is hidden draws on return
  it('holds the context figure still while the window is hidden, and draws the latest sample once shown again', async () => {
    const sample = (totalTokens: number) => digest(A, { context: { percent: (totalTokens / 200_000) * 100, totalTokens, maxTokens: 200_000, autoCompactThreshold: null } });
    act(() => useSessions.setState({ engine: new Map([[A, status(A)]]), digests: new Map([[A, sample(40_000)]]) }));
    mount();
    await open('Context');
    expect(within(region('Context')).getByText('40,000 of 200,000 tokens')).toBeTruthy();
    act(() => setDocumentHidden(true));
    try {
      act(() => useSessions.setState({ digests: new Map([[A, sample(90_000)]]) }));
      expect(within(region('Context')).getByText('40,000 of 200,000 tokens'), 'the new sample waits').toBeTruthy();
    } finally {
      act(() => setDocumentHidden(false));
    }
    expect(within(region('Context')).getByText('90,000 of 200,000 tokens')).toBeTruthy();
  });

  it('shows the reported MCP states, never guesses that every listed connector is connected', async () => {
    act(() => useSessions.setState({ engine: new Map([[A, { ...status(A), mcpServers: [{ name: 'github', status: 'connected', source: 'project' }, { name: 'sentry', status: 'needs-auth', source: null }] }]]) }));
    mount();
    await open('Connectors');
    const connectors = region('Connectors');
    expect(within(connectors).getByText('github')).toBeTruthy();
    expect(within(connectors).getByText('Sign in needed')).toBeTruthy();
    expect(within(connectors).getByRole('button', { expanded: true }).textContent).toContain('1 connected');
    act(() => useSessions.setState({ engine: new Map([[A, { ...status(A, { process: 'exited' }), mcpServers: [{ name: 'github', status: 'connected', source: null }] }]]) }));
    expect(within(connectors).getByRole('button', { expanded: true }).textContent).toBe('Connectors1 last reported'); // the word cut (P62): the heading says it
    expect(within(connectors).queryByText('Last reported by this session')).toBeNull();
  });

  it('surfaces connector problems before other states and folds only connected rows, including after a live change', async () => {
    const user = userEvent.setup();
    const server = (name: string, state = 'connected') => ({ name, status: state, source: 'project' });
    const report = (last = 'connected') => act(() => useSessions.setState({ engine: new Map([[A, { ...status(A), mcpServers: [
      server('mail'), server('calendar', 'disabled'), server('docs'), server('files'), server('chat'),
      server('wiki', last), server('logs', 'failed'), server('bugs', 'needs-auth'),
    ] }]]) }));
    report();
    mount();
    const connectors = within(region('Connectors'));
    expect(connectors.getByRole('button', { expanded: false }).textContent).toContain('2 issues');
    await open('Connectors');
    const names = () => connectors.getAllByRole('listitem').map((li) => li.querySelector('[tabindex]')?.textContent);
    expect(names()).toEqual(['logs', 'bugs', 'calendar', 'mail', 'docs', 'files']);
    const more = connectors.getByRole('button', { name: 'Show 2 more', expanded: false });
    act(() => more.focus());
    await user.keyboard('{Enter}');
    expect(names()).toEqual(['logs', 'bugs', 'calendar', 'mail', 'docs', 'files', 'chat', 'wiki']);
    await user.tab();
    expect(document.activeElement).toBe(connectors.getByText('chat'));
    await user.tab({ shift: true });
    await user.keyboard(' ');
    expect(connectors.queryByText('wiki')).toBeNull();
    report('failed');
    expect(names()).toEqual(['wiki', 'logs', 'bugs', 'calendar', 'mail', 'docs', 'files']);
    expect(connectors.getByRole('button', { name: 'Show 1 more', expanded: false })).toBe(more);
  });

  it('keeps empty connector metadata unknown even when a ready session has events', async () => {
    mount();
    await open('Connectors');
    const connectors = region('Connectors');
    // the word cut (P52, P62): nothing reported says nothing, neither in the heading nor in the card
    expect(within(connectors).queryByRole('list')).toBeNull();
    act(() => useSessions.setState({ engine: new Map([[A, { ...status(A, { process: 'ready' }), lastEventSeq: 5, mcpServers: [] }]]) }));
    expect(within(connectors).queryByRole('list')).toBeNull();
    expect(within(connectors).getByRole('button', { expanded: true }).textContent).toBe('Connectors');
    expect(within(connectors).queryByText(/not reported|No MCP servers reported/i)).toBeNull();
  });

  // the word cut (P63): "Manage…" and "Plugins…", "Manage connectors…" still the first's name, no tooltip while they
  // work; greyed, each keeps the keyboard and gives its reason as its description
  it('names the two buttons as before with shorter words, and gives a greyed one’s reason to the keyboard', async () => {
    mount();
    await open('Connectors');
    const connectors = region('Connectors');
    const manage = within(connectors).getByRole('button', { name: 'Manage connectors…', description: 'Open the session to manage its connectors' });
    expect(manage.textContent).toBe('Manage…');
    expect(manage.getAttribute('aria-disabled')).toBe('true');
    expect(manage.hasAttribute('disabled')).toBe(false);
    expect(within(connectors).getByRole('button', { name: 'Plugins…', description: 'Open the session to manage its plugins' }).getAttribute('aria-disabled')).toBe('true');
    act(() => useComposerStore.setState({ focusTargets: new Map([[A, { openWidget: () => {} } as never]]) }));
    const ready = within(connectors).getByRole('button', { name: 'Manage connectors…' });
    expect(ready.getAttribute('aria-disabled')).toBeNull();
    expect(ready.getAttribute('aria-describedby')).toBeNull();
    expect(ready.title).toBe('');
  });

  it('keeps transcript Sources actionable inside Context instead of losing them with the old section', async () => {
    const events = journalToEvents(loadSyntheticJournal('exploration-and-web'));
    await act(() => useTranscriptStore.getState().attach(A, { subscribe: () => () => {}, snapshot: () => Promise.resolve(events as SessionEvent[]) }));
    offs.push(registerPanelTool(filesTool)); // UX wave U6b-1: the file row opens beside the chat, as a tab of Files
    mount();
    await open('Context');
    const context = region('Context');
    expect(within(context).getAllByRole('listitem')).toHaveLength(8);
    expect(within(context).getByRole('button', { name: /reduce\.ts/ }).textContent).not.toMatch(/TS$/); // the word cut (P57)
    await userEvent.setup().click(within(context).getByRole('button', { name: /reduce\.ts/ }));
    const files = (useLayout.getState().panelBySession.get(A)?.tabs ?? []).filter((tab) => tab.toolId === 'files');
    expect(files.map((tab) => useLayout.getState().panelParams[tab.id])).toEqual([{ file: '/tmp/maws-synth-exploration-and-web/src/model/reduce.ts', line: null, preview: true }]);
    await userEvent.setup().click(within(context).getByRole('button', { name: /tanstack\.com/ }));
    expect(fake.invoked('layout.openExternal')).toEqual([{ url: 'https://tanstack.com/virtual/latest/docs/api/virtualizer' }]);
    expect(within(context).queryByRole('button', { name: /docs · search/ })).toBeNull();
    // the word cut (P58): that a connector's tool opens nothing is the row's tooltip, the row taking the keyboard for it
    const mcp = within(context).getByText(/docs · search/).parentElement!;
    expect(mcp.textContent).not.toContain('Source only');
    expect(mcp.tabIndex).toBe(0);
    expect(document.getElementById(mcp.getAttribute('aria-describedby')!)?.textContent).toBe('Source only');
  });

  it('keeps plugin status lines and reload controls within Connectors', async () => {
    const observedAt = '2026-10-01T10:00:00.000Z';
    const plugins = [{ name: 'mods-probe', path: '/p/probe', source: null, version: null }];
    act(() => useSessions.setState({ engine: new Map([[A, { ...status(A), plugins, pluginsObservedAt: observedAt }]]) }));
    const event = { id: `${A}:L:1:0`, sessionId: 's', at: observedAt, seq: 1, agentId: null, parentToolUseId: null, kind: 'plugin.status', plugin: 'mods-probe', text: 'watching the build' } as SessionEvent;
    await act(() => useTranscriptStore.getState().attach(A, { subscribe: () => () => {}, snapshot: () => Promise.resolve([event]) }));
    mount();
    await open('Connectors');
    const connectors = region('Connectors');
    expect(within(connectors).getByText('mods-probe · watching the build')).toBeTruthy();
    expect(within(connectors).getByText('1 plugin')).toBeTruthy(); // the word cut (P65): and no "Loaded now"
    expect(within(connectors).queryByText('Loaded now')).toBeNull();
    await userEvent.setup().click(within(connectors).getByRole('button', { name: 'Reload plugins' }));
    expect(fake.invoked('session.reloadPlugins')).toEqual([{ appSessionId: MAIN.A }]);
    await act(() => fake.reply('session.reloadPlugins', { opId: 'op-1' }));
    act(() => fake.event('session.operation', { appSessionId: MAIN.A, opId: 'op-1', command: 'session.reloadPlugins', late: false, outcome: { ok: true, value: { commands: [], agents: [], plugins: [{ name: 'mods-probe' }], error_count: 0 } } }));
    await userEvent.setup().click(within(connectors).getByRole('button', { name: 'Reload skills' }));
    expect(fake.invoked('session.reloadSkills')).toEqual([{ appSessionId: MAIN.A }]);
  });

  // the word cut (P65): the header is the count and, only when the list is not now, its age; nothing else is drawn in it
  it('draws the plugins header as the count alone live, and the count and its age when last observed', async () => {
    const observedAt = '2026-10-01T10:00:00.000Z';
    const plugins = [{ name: 'mods-probe', path: '/p/probe', source: null, version: null }];
    const header = () => within(region('Connectors')).getByText(/^\d+ plugins?$/).parentElement!;
    const textNodes = (el: Element) => [...el.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE);
    act(() => useSessions.setState({ engine: new Map([[A, { ...status(A, { process: 'ready' }), plugins, pluginsObservedAt: observedAt }]]) }));
    mount();
    await open('Connectors');
    const live = header();
    expect([...live.children].map((child) => child.textContent)).toEqual(['1 plugin', 'Reload pluginsReload skills']);
    expect(textNodes(live)).toEqual([]);
    act(() => useSessions.setState({ engine: new Map([[A, { ...status(A, { process: 'exited' }), plugins, pluginsObservedAt: observedAt }]]) }));
    await waitFor(() => expect(header().children[1]?.textContent).toMatch(/^as of /));
    const last = header();
    expect(last.children).toHaveLength(2);
    expect(last.children[0]!.textContent).toBe('1 plugin');
    expect(textNodes(last)).toEqual([]);
  });

  it('has no session-dependent reads without a session', () => {
    render(<Summary appSessionId={null} />);
    expect(screen.queryByRole('region', { name: 'Environment' })).toBeNull();
    expect(fake.invoked('git.watch')).toEqual([]);
    expect(fake.invoked('library.list')).toEqual([]);
  });
});

// The owner's decision (2026-12-06): a session started outside MAWS on another machine reaches this window as a listed
// lane A row and no record, and its column draws one thin card of what that row holds, where the record cards stand.
describe('the card of another machine’s session that runs outside MAWS', () => {
  const REMOTE = addressOf(OTHER_MACHINE, 'eng-r' as AppSessionId);
  const ORG = 'repo:maws' as OrgKey;
  const maws = project(at('maws' as ProjectId), 2, { name: 'MAWS', org: { key: ORG, name: 'MAWS', source: 'remote', smnsId: null } });
  const listing = (over: Partial<ListedSession> = {}): ListedSession => ({ ...remoteRow(OTHER_MACHINE, 'eng-r', { lane: 'A', availability: 'foreign_held', orgKey: ORG, state: 'busy' }), appId: REMOTE, ...over });
  const setListing = (over: Partial<ListedSession> = {}) => act(() => useSessions.setState({ listed: new Map([[REMOTE, listing(over)]]) }));
  // each fact's label and its words as the accessibility tree reads them (the state's glyph is the word's picture)
  const facts = () => [...region('Session').querySelectorAll('dd')].map((dd) => [dd.previousElementSibling!.textContent, accessibleText(dd)]);
  beforeEach(() => {
    useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'Mac mini', local: false, state: 'up', since: '2026-12-05T10:00:00Z', generation: 1 }]);
    useSessions.setState((s) => ({ projects: new Map([...s.projects, [maws.id, maws]]) }));
    setListing();
  });
  afterEach(() => useMachines.setState({ roster: 'unread', machines: new Map(), loaded: new Set() }));

  it('names its machine, its project, its state as the sidebar words it, and that this window holds no record of it', () => {
    render(summaryOf(REMOTE));
    expect(cardNames()).toEqual(['Session']);
    expect(facts()).toEqual([['Machine', 'Mac mini'], ['Project', 'MAWS'], ['State', 'Working']]);
    expect(within(region('Session')).getByText('Runs outside MAWS on Mac mini, so this window holds no record of it.')).toBeTruthy();
    expect(within(region('Session')).queryAllByRole('button'), 'it has no actions').toEqual([]);
    expect(fake.invoked('git.watch')).toEqual([]);
  });

  // 2026-12-23: its machine's record of it draws the record's cards, about that machine's folder; while there is none
  // the card says why in the machine's own reason
  it('draws the record’s cards once its machine gave its record, and says why while it has not', async () => {
    const say = (standing: TerminalStanding, held: SessionRecord | null = null) => act(() => applyRemoteTerminal({ appSessionId: REMOTE, standing, record: held }));
    render(summaryOf(REMOTE));
    say('too-old');
    expect(cardNames()).toEqual(['Session']);
    expect(within(region('Session')).getByText(SUMMARY_COPY.noRecord['too-old']('Mac mini'))).toBeTruthy();
    say('no-access');
    expect(within(region('Session')).getByText(SUMMARY_COPY.noRecord['no-access']('Mac mini'))).toBeTruthy();
    say('held', record(REMOTE, { projectId: maws.id }));
    expect(cardNames()).toEqual(['Environment', 'Context', 'Connectors']);
    await waitFor(() => expect(fake.invoked('git.watch')).toEqual([{ directory: `/work/${REMOTE}` }]));
    expect(useSessions.getState().records.has(REMOTE), 'the sessions store holds none: the window still knows it for a terminal’s').toBe(false);
  });

  it('follows its row: a new state, a project the sidebar files it under no longer, an offline machine', () => {
    render(summaryOf(REMOTE));
    setListing({ state: 'idle' });
    expect(facts()).toEqual([['Machine', 'Mac mini'], ['Project', 'MAWS'], ['State', 'Idle']]);
    setListing({ state: 'stopped' });
    expect(facts().at(-1)).toEqual(['State', 'Stopped']);
    // filed under its machine's own row (its project not a row here), it names no project: the machine line names the row
    setListing({ state: 'stopped', orgKey: null });
    expect(facts()).toEqual([['Machine', 'Mac mini'], ['State', 'Stopped']]);
    act(() => useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'Mac mini', local: false, state: 'down', since: '2026-10-28T10:00:00Z', generation: 1 }]));
    expect(facts()[0]).toEqual(['Machine', 'Mac mini · offline']);
  });

  it('is not drawn for a session with a record: the record’s cards are', () => {
    act(() => useSessions.setState((s) => ({ records: new Map([...s.records, [REMOTE, record(REMOTE, { projectId: maws.id })]]) })));
    render(summaryOf(REMOTE));
    expect(cardNames()).toEqual(['Environment', 'Context', 'Connectors']);
    expect(screen.queryByRole('region', { name: 'Session' })).toBeNull();
  });
});

// UX wave U8c-2 (M4, §H; the owner's answers, Decision Log 14): the card says where the agent is. The folder row shows the
// agent's own folder (the selector's `cwd`), cut at its start when it does not fit, whole in its tooltip; while the
// working folder is not the launch folder, one muted line "moved from <the launch folder's name>" sits directly under it.
describe('the Environment card follows the agent', () => {
  const REPO = '/repo';
  const W1 = '/repo/.claude/worktrees/w1';
  const put = (over: Partial<SessionRecord>) => act(() => useSessions.setState((s) => ({ records: new Map(s.records).set(A, record(A, { projectId: P, directory: REPO, ...over })) })));
  const byCd: Partial<SessionRecord> = { agentFolder: { checkout: W1, cwd: `${W1}/src`, branch: 'w1', linked: true } };
  const byTool: Partial<SessionRecord> = { directory: `${W1}/src`, worktree: { path: W1, branch: 'w1' }, launchFolder: REPO };
  const env = () => region('Environment');
  const folderRow = () => within(env()).getByTestId('card-folder');
  const movedFrom = () => within(env()).queryByTestId('moved-from');
  const header = () => within(env()).getByRole('button', { expanded: true }).textContent;

  it.each([['a cd', byCd], ['the worktree tool', byTool]])('after a move by %s: the agent’s folder in the row, cut at its start, and "moved from" directly under it', async (_how, over) => {
    put(over);
    mount();
    expect(await within(env()).findByText('⎇ main')).toBeTruthy();
    expect(fake.invoked('git.watch')).toEqual([{ directory: W1 }]); // git at the working folder
    expect(folderRow().textContent).toBe(`${W1}/src`);
    expect(folderRow().title).toBe(`${W1}/src`);
    expect(folderRow().getAttribute('dir')).toBe('rtl'); // the browser's ellipsis at the path's start; the text itself runs left to right
    const line = movedFrom()!;
    expect(line.textContent).toBe('moved from repo');
    expect(accessibleDescription(line), 'the launch folder whole, its tooltip and description').toBe(REPO);
    expect(line.previousElementSibling?.contains(folderRow())).toBe(true); // directly under the folder row
    expect(line.nextElementSibling?.hasAttribute('hidden'), 'its tip’s description, kept for the tree').toBe(true);
    expect(line.nextElementSibling?.nextElementSibling?.textContent).toBe('⎇ main'); // above the branch row
  });

  it('draws no "moved from" at the launch folder nor in a sub-folder of it, and a change of sub-folder changes the row in place', async () => {
    put({});
    mount();
    await within(env()).findByText('⎇ main');
    expect(folderRow().textContent).toBe(REPO);
    expect(folderRow().getAttribute('dir')).toBe('rtl'); // every session's card, moved or not
    expect(movedFrom()).toBeNull();
    const row = folderRow();
    put({ agentFolder: { checkout: REPO, cwd: `${REPO}/packages/app`, branch: 'main', linked: false } });
    await waitFor(() => expect(folderRow().textContent).toBe(`${REPO}/packages/app`));
    expect(folderRow()).toBe(row); // the same row, its text changed
    expect(movedFrom()).toBeNull();
    expect(within(env()).getByText('⎇ main')).toBeTruthy();
    expect(fake.invoked('git.watch')).toEqual([{ directory: REPO }]); // a change of the agent's folder alone starts no watch
  });

  it('after a move, shows the new folder and the pending copy until git answers there; the old folder’s late answer changes nothing', async () => {
    fake = fakeClient({
      'git.diff': { patch: '', files: [{ path: 'a.ts', oldPath: null, insertions: 3, deletions: 1, binary: false }] }, 'git.unwatch': undefined,
      'layout.get': { value: null }, 'layout.set': undefined,
      'session.observedFacts': { version: 1, appSessionId: MAIN.A, engineSessionId: null, writtenAt: '2026-10-01T00:00:00Z', source: 'journal', launches: [], engineVersion: null, model: null, effort: null, mode: null, outputStyle: null, plugins: null, contextUsage: null, complete: true },
    });
    window.maws = preloadOf(fake);
    useGit.setState({ entries: new Map() });
    put({});
    mount();
    await waitFor(() => expect(fake.invoked('git.watch')).toEqual([{ directory: REPO }])); // unanswered
    put(byCd);
    await waitFor(() => expect(fake.invoked('git.watch')).toEqual([{ directory: REPO }, { directory: W1 }]));
    expect(folderRow().textContent).toBe(`${W1}/src`);
    await act(() => fake.reply('git.watch', { ...GIT, repoRoot: REPO }, 0)); // the launch folder's answer, late
    expect(within(env()).queryByText('⎇ main')).toBeNull();
    expect(within(env()).queryByTestId('change-line')).toBeNull();
    expect(within(env()).getAllByText(SUMMARY_COPY.pending).length).toBeGreaterThan(0); // the pending heading
    expect(header()).toContain(SUMMARY_COPY.pending);
    await act(() => fake.reply('git.watch', { ...GIT, repoRoot: W1, branch: 'w1' }, 0));
    expect(await within(env()).findByText('⎇ w1')).toBeTruthy();
    expect(header()).toContain('w1');
    expect(movedFrom()?.textContent).toBe('moved from repo');
  });

  // the word cut ("Seen on the scratch build and to be put right"): why git has no status is said once, in the heading
  it.each([
    ['a failed watch', 'spawn git ENOENT', SUMMARY_COPY.gitUnavailable],
    ['a folder outside a repository', 'not a git repository', SUMMARY_COPY.notRepository],
  ])('says why there is no branch once, in the heading, after %s', async (_what, message, words) => {
    fake = fakeClient({
      'git.unwatch': undefined, 'layout.get': { value: null }, 'layout.set': undefined,
      'session.observedFacts': { version: 1, appSessionId: MAIN.A, engineSessionId: null, writtenAt: '2026-10-01T00:00:00Z', source: 'journal', launches: [], engineVersion: null, model: null, effort: null, mode: null, outputStyle: null, plugins: null, contextUsage: null, complete: true },
    });
    window.maws = preloadOf(fake);
    useGit.setState({ entries: new Map() });
    put({});
    mount();
    await waitFor(() => expect(fake.invoked('git.watch')).toEqual([{ directory: REPO }]));
    await act(() => fake.fail('git.watch', message));
    await waitFor(() => expect(header()).toContain(words));
    expect(env().textContent!.split(words)).toHaveLength(2); // the words once
  });
});
