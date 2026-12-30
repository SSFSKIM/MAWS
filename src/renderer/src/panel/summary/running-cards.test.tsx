// The Agents and the Background card (docs/doperpowers/specs/2026-12-23-right-sidebar-design.md, Bindings 6 and 7) on each
// route's source: a session MAWS runs (the task graph over the fake agent-work client), a terminal session this Mac
// drives (its jobs from its watch), and another machine's listed terminal session (its remote feed). The stores are the
// product singletons; the panel host's `addTool` is spied. What each lists is ./agents-model.test.ts's and
// ./background-model.test.ts's.
import { QueryClientProvider } from '@tanstack/react-query';
import { ARTIFACT_KINDS } from '@shared/artifacts/entity';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { secondClockTimers } from '../../app/second-clock'; // perf-under-load M7
import { SLOW_TICK_MS } from '../../tools/agents/subagents/shared';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { Job } from 'desk-hub/protocol';
import { dateFormats } from '@shared/app/date-format';
import { LaunchSpecSchema } from '@shared/engine/launch-spec';
import type { EngineSessionStatus } from '@shared/engine/status';
import type { SessionEvent } from '@shared/graph/events';
import type { AgentId, AppSessionId, RequestId, TaskId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { GitStatus } from '@shared/ipc/schema/git';
import { RESULTS_CAPABILITY } from '@shared/ipc/schema/history';
import { useMachines } from '../../stores/machines';
import { backgroundTool } from '../../tools/agents/background/BackgroundTool';
import { addressOf, bareOf } from '@shared/machine/address';
import { item, record, remoteRow, status, T0 } from '../../../../../test/support/builders';
import { event } from '../../../../../test/support/agents-events';
import { fakeClient, type FakeClient } from '../../../../../test/support/fake-client';
import { loadP5Journal } from '../../../../../test/support/fixtures';
import { OTHER_MACHINE } from '../../../../../test/support/machine';
import { SessionStatusTracker } from '../../../../engine-host/session-status';
import { queryClient } from '../../ipc/query';
import { laneAState } from '../../lane-a/test-support/lane-a-state';
import { resetLaneAWatches } from '../../lane-a/watches';
import { applyLaneAState, noteLaneAJobs, resetLaneAStore } from '../../stores/lane-a';
import { useAttention } from '../../stores/attention';
import { useSessions } from '../../stores/sessions';
import { A, resetPanelStores } from '../../test-support/panel';
import { preloadOf } from '../../test-support/preload-of';
import { setAgentWorkClient } from '../../tools/agents/client';
import { fakeAgentWorkClient, type FakeAgentWorkClient } from '../../tools/agents/fake-work-client';
import { applyTaskEvents, emptyGraph } from '../../tools/agents/model/task-graph';
import { useOpenAgents } from '../../tools/agents/open-agents';
import { registerRemoteTaskFeed, useTaskGraph } from '../../tools/agents/store';
import { panelHost } from '../host';
import { RunningMarkers } from '../../composer/frame/RunningMarkers';
import { useBackgroundFailures } from './BackgroundWork';
import { useCardChoices } from './parts';
import { Summary } from './Summary';

const T = '2026-09-29T10:00:00.000Z';
const at = (seconds: number) => new Date(Date.parse(T) + seconds * 1000).toISOString();
const DIR = `/work/${A}`;
const GIT: GitStatus = {
  repoRoot: DIR, gitDir: `${DIR}/.git`, commonDir: `${DIR}/.git`, isWorktree: false, branch: 'main', head: 'abcdef1234567', upstream: 'origin/main',
  remoteUrl: null, ahead: 0, behind: 0, dirty: false, stashCount: 0, checkedAt: T, files: [],
};

let fake: FakeAgentWorkClient;
let bridge: FakeClient;
let addTool: MockInstance<typeof panelHost.addTool>;
const offs: (() => void)[] = [];

const live = (over: Partial<EngineSessionStatus> = {}): EngineSessionStatus => ({ ...status(A), launchId: 'journal', ...over });
function seed(statusOfA: EngineSessionStatus | null, over: Partial<SessionRecord> = {}): void {
  useSessions.setState((s) => ({
    records: new Map([[A, record(A, over)]]),
    engine: statusOfA ? new Map([[A, statusOfA]]) : new Map(),
    digests: new Map(),
    recordsVersion: s.recordsVersion + 1,
    digestsVersion: s.digestsVersion + 1,
  }));
}

// The X1 frames the graph reads (as the panels' suites build them). Every agent and task is a background one.
const started = (taskId: string, seq: number, when = at(0)) => event('subagent.started', { taskId, toolUseId: `tu-${taskId}`, description: `Agent ${taskId}`, isBackground: true }, { seq, at: when });
const finished = (taskId: string, seq: number, over: Record<string, unknown> = {}, when = at(10)) => event('subagent.finished', { taskId, ...over }, { seq, at: when });
const dispatch = (issuer: string, toolUseId: string, seq: number) => event('tool.use', { toolUseId, toolName: 'Agent', input: {}, agentId: issuer }, { seq });
const nested = (parent: string, taskId: string, seq: number) => [dispatch(parent, `tu-${taskId}`, seq), started(taskId, seq + 1)];
const shellOf = (taskId: string, starter: string | null, seq: number) =>
  event('task.started', { taskId, toolUseId: `toolu_${taskId}`, taskType: 'local_bash', description: `Shell ${taskId}`, isBackground: true, ...(starter === null ? {} : { parentTaskId: starter }) }, { seq, at: at(0) });
const workflowOf = (taskId: string, seq: number) => event('task.started', { taskId, toolUseId: `toolu_${taskId}`, taskType: 'local_workflow', description: `Workflow ${taskId}`, isBackground: true, workflowName: 'review' }, { seq, at: at(0) });
const taskEnds = (taskId: string, seq: number, taskStatus = 'completed') => event('task.notification', { taskId, status: taskStatus }, { seq, at: at(40) });
const lastSeqOf = (events: SessionEvent[]) => Math.max(0, ...events.map((e) => e.seq ?? 0));
const push = (events: SessionEvent[]) => act(() => fake.batch(A, events));

const column = (id: AppSessionId = A) => (
  <QueryClientProvider client={queryClient}>
    <Summary appSessionId={id} />
  </QueryClientProvider>
);

// The column of a session MAWS runs, its graph's watch answered with these frames and an empty disk.
async function mount(events: SessionEvent[] = []) {
  seed(live());
  const view = render(column());
  await act(async () => {
    await fake.answer('events', { events, lastSeq: lastSeqOf(events), complete: true });
    await fake.answer('subagents', []);
    await fake.answer('workflows', []);
  });
  return view;
}

const card = (name: 'Agents' | 'Background') => screen.queryByRole('region', { name });
const cardNames = () => screen.queryAllByRole('region').filter((r) => r.tagName === 'SECTION').map((r) => r.getAttribute('aria-label'));
const running = () => cardNames().filter((name) => name === 'Agents' || name === 'Background'); // the two running cards, in their order
const headingOf = (name: 'Agents' | 'Background') => within(card(name)!).getByRole('heading').querySelector('[data-part="right"]')?.textContent; // what its heading says it holds
const agentRow = (id: string) => card('Agents')!.querySelector<HTMLElement>(`[data-agent-row="${id}"]`)!;
const disclosure = (id: string) => agentRow(id).querySelector<HTMLButtonElement>(':scope > [data-part="under"]');
const stateOf = (id: string) => agentRow(id).dataset.state;
const toggleUnder = (id: string) => fireEvent.click(disclosure(id)!);
const openRow = (id: string) => fireEvent.click(agentRow(id).querySelector<HTMLElement>(':scope > [data-part="open"]')!);
// The card's tree as drawn: each row by id and depth, with its disclosure's text (`▸` closed, `▾` open).
const tree = () =>
  Array.from(card('Agents')?.querySelectorAll<HTMLElement>('[data-agent-row]') ?? []).map((row) => {
    const under = row.querySelector<HTMLElement>(':scope > [data-part="under"]');
    const mark = under === null ? '' : ` ${row.querySelector('[data-part="under-count"]')?.textContent ?? ''}${under.getAttribute('aria-expanded') === 'true' ? '▾' : '▸'}`;
    return `${'  '.repeat(Number(row.dataset.level))}${row.dataset.agentRow}${mark}`;
  });
const lineOf = (id: string) => agentRow(id).querySelector<HTMLElement>('[data-part="line"]')!;
const taskRows = () => Array.from(card('Background')?.querySelectorAll<HTMLElement>('[data-background-row]') ?? []).map((row) => row.dataset.backgroundRow);
const taskRow = (id: string) => card('Background')!.querySelector<HTMLElement>(`[data-background-row="${id}"]`)!;
const pressTask = (id: string) => fireEvent.click(taskRow(id).querySelector('button')!);
const button = (name: 'Agents' | 'Background', text: string) => within(card(name)!).getByRole('button', { name: text });

beforeEach(() => {
  resetPanelStores();
  fake = fakeAgentWorkClient();
  setAgentWorkClient(fake.client);
  useTaskGraph.setState({ entries: new Map() });
  useOpenAgents.setState({ open: new Map(), folds: new Map() });
  useAttention.setState((s) => ({ bySession: new Map(), version: s.version + 1 }));
  bridge = fakeClient({
    'git.watch': GIT, 'git.unwatch': undefined, 'layout.get': { value: null }, 'layout.set': undefined, 'laneA.watch': { watch: 'w1' }, 'laneA.unwatch': null,
    'session.observedFacts': { version: 1, appSessionId: bareOf(A), engineSessionId: null, writtenAt: T, source: 'journal', launches: [], engineVersion: null, model: null, effort: null, mode: null, outputStyle: null, plugins: null, contextUsage: null, complete: true },
    'peers.watch': undefined, 'peers.list': { ok: true, revision: 1, readAt: T, spawner: null, spawned: [] }, 'library.list': { rows: [], counts: Object.fromEntries(ARTIFACT_KINDS.map((kind) => [kind, 0])) }, 'session.events': { events: [], lastSeq: 0, complete: true },
  });
  useCardChoices.setState({ open: new Map() });
  useBackgroundFailures.setState({ heard: new Map(), seen: new Set() });
  window.maws = preloadOf(bridge);
  addTool = vi.spyOn(panelHost, 'addTool').mockReturnValue('running-cards-test');
});
afterEach(() => {
  cleanup();
  offs.splice(0).forEach((off) => off());
  resetLaneAWatches();
  resetLaneAStore();
  useSessions.setState({ listed: new Map() });
  queryClient.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the Agents card', () => {
  it('is the whole tree in the order they started, the arrow of a parent opening those under it, in the set the panel reads', async () => {
    await mount([started('p', 1), started('q', 2), ...nested('p', 'c', 3)]);
    expect(cardNames()).toEqual(['Now', 'Agents', 'Environment']);
    expect(headingOf('Agents')).toBe('3 running');
    expect(tree()).toEqual(['p +1▸', 'q']);
    expect(disclosure('p')!.getAttribute('aria-label')).toBe('1 agent running under Agent p');
    toggleUnder('p');
    expect(tree()).toEqual(['p ▾', '  c', 'q']);
    expect(disclosure('p')!.getAttribute('aria-label')).toBe('Agents under Agent p');
    expect(useOpenAgents.getState().open.get(A)).toEqual(new Set(['p']));
    toggleUnder('p');
    expect(tree()).toEqual(['p +1▸', 'q']);
    expect(addTool).not.toHaveBeenCalled(); // no card opens a panel by itself, nor through its arrow
  });

  it('its heading’s control and ⌥-click open every branch or close them all, and what was left open is written', async () => {
    await mount([started('p', 1), started('q', 2), ...nested('p', 'c', 3), ...nested('c', 'd', 5)]);
    fireEvent.click(button('Agents', 'Open every branch'));
    expect(tree()).toEqual(['p ▾', '  c ▾', '    d', 'q']);
    fireEvent.click(within(within(card('Agents')!).getByRole('heading')).getByRole('button', { name: /^Agents/ }), { altKey: true });
    expect(tree()).toEqual(['p +2▸', 'q']);
    toggleUnder('p');
    await waitFor(() => expect(bridge.invoked('layout.set').filter((one) => (one as { key: string }).key === 'agents.tree').at(-1)).toEqual({ key: 'agents.tree', value: { version: 1, sessions: [{ session: A, open: ['p'], card: null, earlier: null }] } }));
    fireEvent.click(within(within(card('Agents')!).getByRole('heading')).getByRole('button', { name: /^Agents/ }));
    expect(tree()).toEqual([]);
    fireEvent.click(within(within(card('Agents')!).getByRole('heading')).getByRole('button', { name: /^Agents/ }), { altKey: true });
    expect(tree(), 'a folded card opens with every branch').toEqual(['p ▾', '  c ▾', '    d', 'q']);
  });

  it('a press on a row opens that agent; the row and its arrow are two tab stops, the row first', async () => {
    await mount([started('p', 1), started('q', 2), ...nested('p', 'c', 3)]);
    const stops = Array.from(agentRow('p').querySelectorAll('button'));
    expect(stops.map((b) => b.dataset.part)).toEqual(['open', 'under']);
    expect(stops.every((b) => b.parentElement === agentRow('p'))).toBe(true); // siblings, neither inside the other
    expect(agentRow('q').querySelectorAll('button')).toHaveLength(1);
    openRow('p');
    expect(addTool).toHaveBeenLastCalledWith('subagents', { appSessionId: A, params: { agentId: 'p', appSessionId: A } });
    expect(tree()).toEqual(['p +1▸', 'q']);
  });

  it('the arrow keys move in the tree: down and up between agents, right opens one, left closes it or goes to its parent', async () => {
    await mount([started('p', 1), started('q', 2), ...nested('p', 'c', 3)]);
    const row = (id: string) => agentRow(id).querySelector<HTMLElement>('[data-part="open"]')!;
    const key = (name: string) => fireEvent.keyDown(document.activeElement!, { key: name });
    row('p').focus();
    key('ArrowRight');
    expect(tree()).toEqual(['p ▾', '  c', 'q']);
    key('ArrowRight');
    expect(document.activeElement).toBe(row('c'));
    key('ArrowLeft');
    expect(document.activeElement).toBe(row('p'));
    key('ArrowLeft');
    expect(tree()).toEqual(['p +1▸', 'q']);
    key('ArrowDown');
    expect(document.activeElement).toBe(row('q'));
  });

  it('one that ends keeps its place and says how it ended; the card folds after the last, its heading still saying what it held', async () => {
    await mount([started('p', 1), started('q', 2), started('r', 3)]);
    push([finished('p', 4, { status: 'failed', summary: 'No such file' })]);
    expect(tree()).toEqual(['p', 'q', 'r']);
    expect([stateOf('p'), lineOf('p').textContent, lineOf('p').className.includes('text-danger')]).toEqual(['failed', 'No such file', true]);
    expect(headingOf('Agents')).toBe('2 running · 1 failed');
    fireEvent.pointerEnter(card('Agents')!);
    push([finished('q', 5, { summary: 'All green' }), finished('r', 6)]);
    expect(tree()).toEqual(['p', 'q', 'r']); // not while the pointer is in it
    expect([stateOf('q'), lineOf('q').textContent]).toEqual(['done', 'All green']);
    fireEvent.pointerLeave(card('Agents')!);
    expect(tree()).toEqual([]);
    expect(headingOf('Agents')).toBe('1 failed · 2 done');
  });

  it('a fold the person chose is the session’s, whatever runs, and is there again after another session', async () => {
    const view = await mount([started('p', 1)]);
    fireEvent.click(within(card('Agents')!).getByRole('heading').querySelector('button')!);
    expect(tree()).toEqual([]);
    push([started('q', 2)]);
    expect([tree(), headingOf('Agents')]).toEqual([[], '2 running']);
    view.rerender(column('nobody' as AppSessionId));
    view.rerender(column());
    await act(async () => {});
    expect(tree()).toEqual([]);
  });

  // The composite's writer (2026-11-27): an agent's row whose waiting items are all sheet questions reads as an
  // async_input item, calm; anything else waiting beside them keeps Approval needed and the warning colour.
  it('reads Question waiting, calm, on the row of an agent waiting on sheet questions alone, and Approval needed beside anything else', async () => {
    await mount([started('p', 1), started('q', 2)]);
    const asked = (agentId: string, question: string) =>
      item(A, 'async_input', T0, { id: `sheet:5eed0000-0000-4000-8000-0000000000aa:${question}` as never, request: { requestId: `sheet-${question}` as RequestId, toolUseId: null, taskId: null, agentId: agentId as AgentId } });
    const waiting = (items: ReturnType<typeof item>[]) => act(() => useAttention.setState((s) => ({ bySession: new Map([[A, items]]), version: s.version + 1 })));
    waiting([asked('q', 'q1'), asked('q', 'q2')]);
    expect([lineOf('q').textContent, lineOf('q').className.includes('text-info'), lineOf('q').className.includes('text-warning')]).toEqual(['Question waiting', true, false]);
    waiting([asked('q', 'q1'), item(A, 'permission', T0, { request: { requestId: 'req-q' as RequestId, toolUseId: null, taskId: null, agentId: 'q' as AgentId } })]);
    expect([lineOf('q').textContent, lineOf('q').className.includes('text-warning')]).toEqual(['Approval needed', true]);
  });

  // perf-under-load M7, review round 1 (board 951): the card rides the rows' one clock rather than a timer of its own
  it('repaints its coarse elapsed time on the slow tick, not within 29 seconds, and arms no timer of its own', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse(at(110)));
    const intervals = vi.spyOn(globalThis, 'setInterval');
    await mount([started('p', 1)]);
    const elapsed = () => agentRow('p').querySelector('[data-part="time"]')!.textContent;
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(elapsed()).toBe(dateFormats().age(110_000));
    await act(async () => vi.advanceTimersByTimeAsync(29_000));
    expect(elapsed()).toBe(dateFormats().age(110_000));
    await act(async () => vi.advanceTimersByTimeAsync(1_000));
    expect(elapsed()).toBe(dateFormats().age(140_000));
    expect(intervals.mock.calls.filter(([, ms]) => ms === SLOW_TICK_MS), 'no slow timer of its own').toEqual([]);
    expect(secondClockTimers(), 'the one shared clock').toBeLessThanOrEqual(1);
  });
});

describe('the Background card', () => {
  it.each(['A', 'B'] as const)('a remote %s shell reads a fresh tail by job and opens that same Log from both lists without a path', async lane => {
    const id = addressOf(OTHER_MACHINE, 'eng-r' as AppSessionId);
    const engine = lane === 'B' ? live({ appSessionId: id }) : null;
    const before = useMachines.getState();
    useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'Lab', local: false, state: 'up', since: T, generation: 1, capabilities: [RESULTS_CAPABILITY] }]);
    offs.push(() => useMachines.setState(before));
    useSessions.setState({
      listed: new Map([[id, { ...remoteRow(OTHER_MACHINE, 'eng-r', { lane, availability: lane === 'A' ? 'foreign_held' : null }), appId: id }]]),
      engine: engine ? new Map([[id, engine]]) : new Map(),
      records: engine ? new Map([[id, record(id)]]) : new Map(),
    });
    if (lane === 'A') {
      applyLaneAState(id, laneAState(id, { engineSessionId: 'eng-r', turn: { running: true, unknown: false } }));
      noteLaneAJobs(id, [{ taskId: 's1', kind: 'shell', toolUseId: 'toolu_s1', startedAt: T, description: 'Shell s1', outputFile: null, status: 'running' }]);
    }
    const graph = applyTaskEvents(emptyGraph(), lane === 'B' ? [shellOf('s1', null, 1)] : []);
    offs.push(registerRemoteTaskFeed((session) => session === id ? (onGraph) => (onGraph(graph), () => {}) : null));
    const handle = backgroundTool.createState({ appSessionId: id, instanceId: 'test', session: null, params: {} });
    offs.push(() => backgroundTool.dispose(handle));
    const Body = backgroundTool.render;
    render(<QueryClientProvider client={queryClient}>
      <Summary appSessionId={id} />
      <Body state={handle} ctx={{ appSessionId: id, session: null, status: engine, pinned: false, visible: true, focusRequest: 0, setTitle: () => {}, close: () => {}, openTool: panelHost.addTool, editorHost: { surface: 'panel', tabId: 'background:test' } }} />
    </QueryClientProvider>);
    await act(async () => {});
    pressTask('s1');
    const ref = { of: { conversation: lane === 'A' ? 'eng-r' : 'sess-1' }, item: { is: 'job', taskId: 's1', toolUseId: 'toolu_s1' } };
    expect(bridge.invoked('history.result')).toEqual([{ ...ref, offset: 0, length: 4096, tail: true }]);
    expect(bridge.machines('history.result')).toEqual([OTHER_MACHINE]);
    await act(async () => bridge.reply('history.result', { is: 'part', content: 'done', offset: 9000, bytes: 9004, length: 4, truncated: false, version: 'one' }));
    expect(screen.getByLabelText('Last output of Shell s1').textContent).toBe('done');
    for (const name of ['Open all of it', 'Output']) {
      addTool.mockClear();
      fireEvent.click(screen.getByRole('button', { name }));
      expect(addTool).toHaveBeenCalledWith('log', { appSessionId: id, params: expect.objectContaining({ ref, title: 'Shell s1' }) });
    }
    if (lane === 'A') expect(within(taskRow('s1')).getByRole('button', { name: 'Stop Shell s1' }).getAttribute('aria-disabled')).toBe('true');
    if (lane === 'B') {
      pressTask('s1');
      pressTask('s1');
      await act(async () => bridge.reply('history.result', { is: 'unavailable' }));
      expect(screen.getByLabelText('Last output of Shell s1').textContent).toBe('This result isn’t available.');
      expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    }
  });

  it('a command’s row opens its last output in place, read again while it runs, and closes it', async () => {
    const reads: number[] = [];
    fake.client.readSpill = (_, { offset = 0 }) => (reads.push(offset), Promise.resolve({ content: 'one\ntwo\n', bytes: 8, offset, length: 8, truncated: false }));
    await mount([shellOf('s1', null, 1), event('tool.result', { toolUseId: 'toolu_s1', content: 'Command running in background with ID: s1. Output is being written to: /tmp/claude-501/s1.output' }, { seq: 2 })]);
    act(() => useTaskGraph.setState((s) => {
      const entry = s.entries.get(A)!;
      const node = { ...entry.graph.tasks.get('s1' as TaskId)!, outputFile: '/tmp/claude-501/s1.output' };
      return { entries: new Map(s.entries).set(A, { ...entry, graph: { ...entry.graph, tasks: new Map(entry.graph.tasks).set('s1' as TaskId, node) } }) };
    }));
    expect(headingOf('Background')).toBe('1 running');
    pressTask('s1');
    await waitFor(() => expect(screen.getByLabelText('Last output of Shell s1').textContent).toBe('one\ntwo'));
    expect(reads.length).toBeGreaterThan(0);
    expect(addTool).not.toHaveBeenCalled();
    pressTask('s1');
    expect(screen.queryByLabelText('Last output of Shell s1')).toBeNull();
  });

  it('offers Stop on a running command and says why one failed', async () => {
    const stop = vi.spyOn(useTaskGraph.getState(), 'stop').mockResolvedValue({ ok: false, message: 'no such task' });
    useTaskGraph.setState({ stop });
    await mount([shellOf('s1', null, 1)]);
    fireEvent.click(within(taskRow('s1')).getByRole('button', { name: 'Stop Shell s1' }));
    expect(stop).toHaveBeenCalledWith(A, 's1');
    expect((await within(card('Background')!).findByRole('alert')).textContent).toContain('no such task');
  });

  it('a workflow opens at its run, the kinds stand in the order they started, and what ended is a count that opens in place', async () => {
    await mount([workflowOf('w1', 2), shellOf('s1', null, 3), shellOf('s0', null, 4), taskEnds('s0', 5), event('task.started', { taskId: 'm1', taskType: 'monitor_ws', description: 'Monitor m1', isBackground: true }, { seq: 6, at: at(0) })]);
    expect(cardNames()).toEqual(['Now', 'Background', 'Environment']);
    expect(taskRows()).toEqual(['w1', 's1', 'm1']);
    pressTask('w1');
    expect(addTool).toHaveBeenLastCalledWith('background', { appSessionId: A, params: { taskId: 'w1', view: 'run', appSessionId: A } });
    fireEvent.click(button('Background', '1 finished'));
    expect(taskRows()).toEqual(['w1', 's1', 'm1', 's0']);
  });

  it('a command that failed shows its last two lines under its row, unasked, until its output is opened', async () => {
    fake.client.readSpill = (_, { offset = 0 }) => Promise.resolve({ content: 'building\n\nsize: 812 kB\nerror: over the 800 kB limit\n', bytes: 60, offset, length: 60, truncated: false });
    await mount([shellOf('s1', null, 1), event('tool.result', { toolUseId: 'toolu_s1', content: 'Command running in background with ID: s1. Output is being written to: /tmp/claude-501/s1.output' }, { seq: 2 }), taskEnds('s1', 3, 'failed')]);
    act(() => useTaskGraph.setState((s) => {
      const entry = s.entries.get(A)!;
      const node = { ...entry.graph.tasks.get('s1' as TaskId)!, outputFile: '/tmp/claude-501/s1.output' };
      return { entries: new Map(s.entries).set(A, { ...entry, graph: { ...entry.graph, tasks: new Map(entry.graph.tasks).set('s1' as TaskId, node) } }) };
    }));
    const words = () => card('Background')!.querySelector('[data-part="last-words"]')?.textContent;
    await waitFor(() => expect(words()).toBe('size: 812 kB\nerror: over the 800 kB limit'));
    pressTask('s1');
    expect(words(), 'its whole output takes the place').toBeUndefined();
    await waitFor(() => expect(screen.getByLabelText('Last output of Shell s1').textContent).toContain('building'));
  });

  it('a failure stays named until its row is pressed', async () => {
    await mount([shellOf('s1', null, 1), taskEnds('s1', 2, 'failed')]);
    expect([headingOf('Background'), taskRows()]).toEqual(['1 failed', ['s1']]);
    pressTask('s1');
    expect([headingOf('Background'), taskRows()], 'its output is open').toEqual(['1 failed', ['s1']]);
    pressTask('s1');
    expect(card('Background')!.textContent).toContain('1 finished');
    expect(headingOf('Background')).toBe('1 finished');
  });

  // UX wave U8d (A2, A4; M3): the same session's agents, their statuses derived in main and carried by the same watch,
  // laid over the agents its sidecars list.
  it('a terminal session this Mac drives: its running job and its running agents give the two cards, from its watch, and each folds when the last of its kind ends', async () => {
    const job = (taskId: string, over: Partial<Job> = {}): Job => ({ taskId, kind: 'shell', toolUseId: `toolu_${taskId}`, startedAt: T, description: `run ${taskId}`, command: 'sleep 60', outputFile: `/tmp/${taskId}.output`, status: 'running', ...over });
    const meta = (agentId: string, parent: string | null = null) => ({ agentType: 'general-purpose', description: `Agent ${agentId}`, toolUseId: `toolu_${agentId}`, requestShape: 'background', spawnDepth: parent === null ? 1 : 2, ...(parent !== null && { parentAgentId: parent }) });
    const sidecar = (agentId: string, parent: string | null = null) => ({ agentId: agentId as AgentId, meta: meta(agentId, parent), transcriptPath: `/work/agents/agent-${agentId}.jsonl`, size: 10, mtimeMs: 1_790_000_000_000, runId: null });
    const runs = (agentId: string, parent: string | null = null) => ({ agentId, meta: meta(agentId, parent), status: 'running', evidence: 'rows', outcome: { status: 'running', raw: 'async_launched', at: T }, startedAt: T });
    const ends = (agentId: string, parent: string | null = null) => ({ agentId, meta: meta(agentId, parent), status: 'completed', evidence: 'rows', outcome: { status: 'completed', raw: 'completed', at: at(30), summary: 'all green' }, startedAt: T });
    const plane = (kind: 'snapshot' | 'subagents', jobs: Job[], subagents: unknown[]) =>
      act(() => bridge.event('laneA.plane', { appSessionId: bareOf(A), watch: 'w1', messages: [{ project: '', machine: 'm', session: `eng-${A}`, kind, sub: 'w1', n: kind === 'snapshot' ? 0 : 1, body: kind === 'snapshot' ? { streaming: [], usage: null, jobs, subagents } : { subagents, jobs, mcp: [] } }] }));
    seed(null, { holder: { kind: 'terminal', pid: 4242 } });
    applyLaneAState(A, laneAState(A));
    render(column());
    await act(async () => {
      await fake.answer('subagents', [sidecar('p'), sidecar('q')]);
      await fake.answer('workflows', []);
    });
    await waitFor(() => expect(bridge.invoked('laneA.watch')).toEqual([{ appSessionId: bareOf(A) }]));
    expect(running()).toEqual([]); // the sidecars alone: every agent's status unknown
    const above = cardNames().map((name) => screen.getByRole('region', { name: name! }));
    plane('snapshot', [job('bsleep01'), job('bdone02', { status: 'completed', endedAt: T })], [runs('p'), ends('q')]);
    expect(running()).toEqual(['Agents', 'Background']);
    expect(headingOf('Agents')).toBe('1 running · 1 done');
    expect(tree()).toEqual(['p', 'q']);
    expect(taskRows()).toEqual(['bsleep01']);
    expect(button('Background', '1 finished')).toBeTruthy();
    act(() => fake.subagentsChanged(A, [sidecar('p'), sidecar('q'), sidecar('c', 'p')])); // the nested agent's sidecar, then its status
    plane('subagents', [job('bsleep01'), job('bdone02', { status: 'completed', endedAt: T })], [runs('p'), ends('q'), runs('c', 'p')]);
    expect(headingOf('Agents')).toBe('2 running · 1 done');
    expect(tree()).toEqual(['p +1▸', 'q']);
    toggleUnder('p');
    expect(tree()).toEqual(['p ▾', '  c', 'q']);
    plane('subagents', [job('bsleep01'), job('bdone02', { status: 'completed', endedAt: T })], [runs('p'), ends('q'), ends('c', 'p')]);
    expect(tree()).toEqual(['p ▾', '  c', 'q']); // its mark alone changed
    plane('subagents', [job('bsleep01'), job('bdone02', { status: 'completed', endedAt: T })], [ends('p'), ends('q'), ends('c', 'p')]);
    expect([running(), tree(), headingOf('Agents')]).toEqual([['Agents', 'Background'], [], '3 done']);
    plane('subagents', [job('bsleep01', { status: 'stopped', endedAt: T }), job('bdone02', { status: 'completed', endedAt: T })], [ends('p'), ends('q'), ends('c', 'p')]);
    expect([taskRows(), headingOf('Background')]).toEqual([[], '2 finished']);
    expect(above.every((node) => node.isConnected)).toBe(true); // the others are the same nodes
  });

  // R8: an older driver sends `subagents: []` in its message and no agents key in its snapshot: the jobs as before, and
  // the agents as their sidecars say (no card).
  it('a terminal session on an older driver: its job gives the Background card and no body gives an Agents card', async () => {
    const job: Job = { taskId: 'bsleep01', kind: 'shell', toolUseId: 'toolu_bsleep01', startedAt: T, description: 'run bsleep01', command: 'sleep 60', outputFile: '/tmp/bsleep01.output', status: 'running' };
    seed(null, { holder: { kind: 'terminal', pid: 4242 } });
    applyLaneAState(A, laneAState(A));
    render(column());
    await act(async () => {
      await fake.answer('subagents', [{ agentId: 'p' as AgentId, meta: { agentType: 'general-purpose', description: 'Agent p' }, transcriptPath: '/work/agents/agent-p.jsonl', size: 10, mtimeMs: 1_790_000_000_000, runId: null }]);
      await fake.answer('workflows', []);
    });
    await waitFor(() => expect(bridge.invoked('laneA.watch')).toEqual([{ appSessionId: bareOf(A) }]));
    act(() => bridge.event('laneA.plane', { appSessionId: bareOf(A), watch: 'w1', messages: [{ project: '', machine: 'm', session: `eng-${A}`, kind: 'snapshot', sub: 'w1', n: 0, body: { streaming: [], usage: null, jobs: [job] } }] }));
    act(() => bridge.event('laneA.plane', { appSessionId: bareOf(A), watch: 'w1', messages: [{ project: '', machine: 'm', session: `eng-${A}`, kind: 'subagents', sub: 'w1', n: 1, body: { subagents: [], jobs: [job], mcp: [] } }] }));
    expect(running()).toEqual(['Background']);
    expect(taskRows()).toEqual(['bsleep01']);
  });
});

// The markers at the right end of the row under the composer: the cards' counts and openers, one marker per kind.
describe('the running markers under the composer', () => {
  const markers = () => screen.queryAllByRole('button', { name: /^\d+ \w+ running$/ }).filter((el) => el.closest('[data-running-markers]') !== null).map((el) => el.getAttribute('aria-label'));
  const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  const both = (id: AppSessionId = A) => (
    <>
      {column(id)}
      <RunningMarkers appSessionId={id} />
    </>
  );
  // The markers alone, with no card column to hold the session's graph for them.
  async function alone(events: SessionEvent[]) {
    seed(live());
    const view = render(<RunningMarkers appSessionId={A} />);
    await act(async () => {
      await fake.answer('events', { events, lastSeq: lastSeqOf(events), complete: true });
      await fake.answer('subagents', []);
      await fake.answer('workflows', []);
    });
    return view;
  }

  it('draws nothing while nothing runs, and a marker per kind while work runs, watching the session itself', async () => {
    const { container } = await alone([]);
    expect(container.innerHTML).toBe('');
    push([started('p', 1), ...nested('p', 'c', 2), shellOf('b1', null, 4), shellOf('b2', null, 5), workflowOf('w1', 6)]);
    expect(markers()).toEqual(['2 agents running', '2 shells running', '1 workflow running']);
    push([finished('c', 7), finished('p', 8), taskEnds('b1', 9), taskEnds('w1', 10)]);
    expect(markers()).toEqual(['1 shell running']);
    push([taskEnds('b2', 11)]);
    expect(container.innerHTML).toBe('');
  });

  it('opens the Agents panel, the Background panel for several of a kind, and the one item when it is alone', async () => {
    await alone([started('p', 1), shellOf('b1', null, 2), shellOf('b2', null, 3), workflowOf('w1', 4)]);
    press('1 agent running');
    expect(addTool).toHaveBeenLastCalledWith('subagents', { appSessionId: A, params: { appSessionId: A } });
    press('2 shells running');
    expect(addTool).toHaveBeenLastCalledWith('background', { appSessionId: A, params: { appSessionId: A } });
    press('1 workflow running');
    expect(addTool).toHaveBeenLastCalledWith('background', { appSessionId: A, params: { taskId: 'w1', view: 'run', appSessionId: A } });
    push([taskEnds('b2', 5)]);
    press('1 shell running');
    expect(addTool).toHaveBeenLastCalledWith('background', { appSessionId: A, params: { taskId: 'b1', appSessionId: A } });
  });

  it('counts a terminal session’s work as the cards beside it do', async () => {
    const REMOTE = addressOf(OTHER_MACHINE, 'eng-r' as AppSessionId);
    useSessions.setState({ listed: new Map([[REMOTE, { ...remoteRow(OTHER_MACHINE, 'eng-r', { lane: 'A', availability: 'foreign_held' }), appId: REMOTE }]]) });
    applyLaneAState(REMOTE, laneAState(REMOTE, { engineSessionId: 'eng-r', turn: { running: true, unknown: false } }));
    offs.push(registerRemoteTaskFeed((id) => (id === REMOTE ? (onGraph) => (onGraph(applyTaskEvents(emptyGraph(), [started('r1', 1), ...nested('r1', 'r2', 2)])), () => {}) : null)));
    render(both(REMOTE));
    await act(async () => {});
    const job = (taskId: string, kind: 'shell' | 'monitor') => ({ taskId, kind, toolUseId: `toolu_${taskId}`, startedAt: T, description: taskId, outputFile: null, status: 'running' }) as Job;
    act(() => noteLaneAJobs(REMOTE, [job('b1', 'shell'), job('m1', 'monitor'), job('b2', 'shell')]));
    expect(markers()).toEqual(['2 agents running', '2 shells running', '1 monitor running']);
    expect([headingOf('Agents'), headingOf('Background')]).toEqual(['2 running', '3 running']);
  });
});

// UX wave U8b (M9; Decision Log 10): a task's type in both vocabularies, the listing's task types and the labels the
// engine's Stop callback writes, read through `kindOf` on the path the cards read: the status's list applied to the
// session's graph. Moved here from `panel/summary/derive.test.ts` with `backgroundCounts`, the old card's reader.
describe('a task named by its type or by the Stop’s label', () => {
  const drawn = () => ({ cards: cardNames(), subagents: headingOf('Agents'), background: headingOf('Background'), agents: tree(), tasks: taskRows(), marks: Array.from(card('Background')!.querySelectorAll<HTMLElement>('[data-kind-mark]')).map((el) => el.dataset.kindMark) });
  async function mountListing(backgroundTasks: EngineSessionStatus['backgroundTasks']) {
    seed(live({ backgroundTasks }));
    render(column());
    await act(async () => {
      await fake.answer('events', { events: [], lastSeq: 0, complete: true });
      await fake.answer('subagents', []);
      await fake.answer('workflows', []);
    });
  }
  const listed = (pairs: [string, string][]): EngineSessionStatus['backgroundTasks'] => pairs.map(([taskId, taskType]) => ({ taskId: taskId as TaskId, taskType, description: `Task ${taskId}`, ambient: false }));
  const ALIKE = { cards: ['Now', 'Agents', 'Background', 'Environment'], subagents: '1 running', background: '4 running', agents: ['a1'], tasks: ['b1', 'w1', 'm1', 'x1'], marks: ['shell', 'workflow', 'monitor', 'other'] };

  it.each([
    ['the task types', [['b1', 'local_bash'], ['w1', 'local_workflow'], ['m1', 'monitor_mcp'], ['x1', 'mcp_task'], ['a1', 'local_agent']]],
    ['the Stop’s labels', [['b1', 'shell'], ['w1', 'workflow'], ['m1', 'monitor'], ['x1', 'MCP task'], ['a1', 'subagent']]],
  ] as [string, [string, string][]][])('a list in %s gives the same two cards: the agent a Subagents row, each task its kind’s row and mark', async (_, pairs) => {
    await mountListing(listed(pairs));
    expect(drawn()).toEqual(ALIKE);
  });

  // The same two tasks, listed at p5/p5-o16-holder-main seq 145 and named by the Stop at seq 162, as the status holds them.
  it.each(['listing', 'stop'] as const)('a status from the recorded %s draws one agent and one shell', async (which) => {
    const rows = loadP5Journal('p5-o16-holder-main');
    const frameAt = (seq: number) => rows.find((row) => row.seq === seq)!.frame as Record<string, unknown>;
    const spec = LaunchSpecSchema.parse({
      appSessionId: 'app-labels', cwd: '/tmp/r', additionalDirectories: [], model: null, effort: null, permissionMode: null, gateway: 'gateway', subagentModel: null,
      resume: null, sessionId: null, trust: null, mcpConfig: null, extraSettings: null, maxBudgetUsd: null, inheritGrantsFrom: null, replay: null,
    });
    const tracker = which === 'listing' ? new SessionStatusTracker(spec, () => {}) : new SessionStatusTracker(spec, () => {}, { launchKind: 'adopted' });
    if (which === 'listing') tracker.observe(frameAt(145), '2026-10-31T00:00:00.000Z');
    else tracker.stopped((frameAt(162).request as { input: Record<string, unknown> }).input);
    const tasks = tracker.snapshot().backgroundTasks;
    expect(tasks.map((t) => t.taskType)).toEqual(which === 'listing' ? ['local_bash', 'local_agent'] : ['shell', 'subagent']); // the status keeps the engine's words
    await mountListing(tasks);
    expect(drawn()).toMatchObject({ subagents: '1 running', background: '1 running', agents: ['a75a34c79539c9b3c'], tasks: ['bzgk2epjt'], marks: ['shell'] });
  });
});
