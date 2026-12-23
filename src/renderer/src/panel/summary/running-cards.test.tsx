// The two cards for running work (UX wave U8b, M8; its execution document, Interfaces §D, §E and §F; A2): the Subagents
// card and the Background tasks card in the card column, on each route's source: a session MAWS runs (the task graph
// over the fake agent-work client), a terminal session this Mac drives (its jobs from its watch), and another machine's
// listed terminal session (its remote feed). The stores are the product singletons; the panel host's `addTool` is spied.
import { QueryClientProvider } from '@tanstack/react-query';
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
import { subagentsTool, type SubagentsHandle, type SubagentsParams } from '../../tools/agents/subagents/SubagentsTool';
import { backgroundTool } from '../../tools/agents/background/BackgroundTool';
import type { PanelToolContext } from '../tool';
import { panelHost } from '../host';
import { RunningMarkers } from '../../composer/frame/RunningMarkers';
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
const headingOf = (name: 'Agents' | 'Background') => within(card(name)!).getByRole('heading').textContent;
const agentRow = (id: string) => card('Agents')!.querySelector<HTMLElement>(`[data-agent-row="${id}"]`)!;
const disclosure = (id: string) => agentRow(id).querySelector<HTMLButtonElement>(':scope > [data-part="under"]');
const toggleUnder = (id: string) => fireEvent.click(disclosure(id)!);
const openRow = (id: string) => fireEvent.click(agentRow(id).querySelector<HTMLElement>(':scope > [data-part="open"]')!);
// The card's tree as drawn: each row by id and depth, with its disclosure's text (`▸` closed, `▾` open).
const tree = () =>
  Array.from(card('Agents')?.querySelectorAll<HTMLElement>('[data-agent-row]') ?? []).map((row) => {
    const under = row.querySelector<HTMLElement>(':scope > [data-part="under"]');
    const mark = under === null ? '' : ` ${under.querySelector('[data-part="under-count"]')?.textContent ?? ''}${under.getAttribute('aria-expanded') === 'true' ? '▾' : '▸'}`;
    return `${'  '.repeat(Number(row.dataset.depth))}${row.dataset.agentRow}${mark}`;
  });
const lineOf = (id: string) => agentRow(id).querySelector<HTMLElement>('[data-part="line"]')!;
const taskRows = () => Array.from(card('Background')?.querySelectorAll<HTMLElement>('[data-task-id]') ?? []).map((row) => row.dataset.taskId);
const button = (name: 'Agents' | 'Background', text: string) => within(card(name)!).getByRole('button', { name: text });

beforeEach(() => {
  resetPanelStores();
  fake = fakeAgentWorkClient();
  setAgentWorkClient(fake.client);
  useTaskGraph.setState({ entries: new Map() });
  useOpenAgents.setState({ open: new Map() });
  useAttention.setState((s) => ({ bySession: new Map(), version: s.version + 1 }));
  bridge = fakeClient({
    'git.watch': GIT, 'git.unwatch': undefined, 'layout.get': { value: null }, 'layout.set': undefined, 'laneA.watch': { watch: 'w1' }, 'laneA.unwatch': null,
    'session.observedFacts': { version: 1, appSessionId: bareOf(A), engineSessionId: null, writtenAt: T, source: 'journal', launches: [], engineVersion: null, model: null, effort: null, mode: null, outputStyle: null, plugins: null, contextUsage: null, complete: true },
  });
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

// The word cut (T152, T153, the owner's card 4 of 2026-11-20): the panels the cards open bear the cards' names, in
// their tabs and the panel's menus
it('names the two panels Agents and Background, as their cards are named', () => {
  expect([subagentsTool.title, backgroundTool.title]).toEqual(['Agents', 'Background']);
});

describe('the Subagents card', () => {
  it('lists the running first-level agents, (+1) and its arrow on the one with an agent under it, and the child beneath it once that control is pressed', async () => {
    await mount([started('p', 1), started('q', 2), ...nested('p', 'c', 3)]);
    expect(cardNames()).toEqual(['Environment', 'Context', 'Connectors', 'Agents']);
    expect(headingOf('Agents')).toBe('Agents 3');
    // the word cut (P66, P67): the card is "Agents", its count bare and named by its meaning, which the heading reads
    expect(within(card('Agents')!).getByRole('heading', { name: 'Agents 3 running' })).toBeTruthy();
    expect(within(card('Agents')!).getByRole('img', { name: '3 running' }).textContent).toBe('3');
    expect(tree()).toEqual(['p (+1)▸', 'q']);
    expect(disclosure('p')!.getAttribute('aria-label')).toBe('1 agent running under Agent p');
    toggleUnder('p');
    expect(tree()).toEqual(['p ▾', '  c', 'q']); // the arrow turned, the count gone
    expect(disclosure('p')!.getAttribute('aria-label')).toBe('Agents under Agent p');
    expect(agentRow('c').style.marginInlineStart).toBe('16px');
    expect(agentRow('c').className).toContain('border-l');
    expect(useOpenAgents.getState().open.get(A)).toEqual(new Set(['p'])); // the set the panel reads
    toggleUnder('p');
    expect(tree()).toEqual(['p (+1)▸', 'q']);
    expect(addTool).not.toHaveBeenCalled(); // no card opens a panel by itself, nor through its disclosure
  });

  it('a press on a row opens that agent in the Subagents panel and nothing beneath it; the row and its disclosure are two tab stops, the row first, and no other arrow', async () => {
    await mount([started('p', 1), started('q', 2), ...nested('p', 'c', 3)]);
    const stops = Array.from(agentRow('p').querySelectorAll('button'));
    expect(stops.map((b) => b.dataset.part)).toEqual(['open', 'under']);
    expect(stops.every((b) => b.getAttribute('tabindex') === null && b.parentElement === agentRow('p'))).toBe(true); // siblings, neither inside the other
    expect(agentRow('q').querySelectorAll('button')).toHaveLength(1); // nothing running under it: no count and no arrow
    expect(agentRow('q').querySelector('svg')).toBeNull();
    openRow('p');
    expect(addTool).toHaveBeenLastCalledWith('subagents', { appSessionId: A, params: { agentId: 'p', appSessionId: A } });
    expect(tree()).toEqual(['p (+1)▸', 'q']);
    openRow('q');
    expect(addTool).toHaveBeenLastCalledWith('subagents', { appSessionId: A, params: { agentId: 'q', appSessionId: A } });
    fireEvent.click(within(card('Agents')!).getByRole('heading').querySelector('button')!);
    expect(addTool).toHaveBeenLastCalledWith('subagents', { appSessionId: A, params: { appSessionId: A } });
  });

  it('a nested agent with a running agent under it carries its own (+1); one with only a running shell under it carries none', async () => {
    await mount([started('p', 1), ...nested('p', 'c', 2), ...nested('c', 'g', 4), ...nested('p', 'd', 6), shellOf('sd', 'd', 8)]);
    expect(tree()).toEqual(['p (+3)▸']);
    toggleUnder('p');
    expect(tree()).toEqual(['p ▾', '  c (+1)▸', '  d']);
    toggleUnder('c');
    expect(tree()).toEqual(['p ▾', '  c ▾', '    g', '  d']);
    expect(agentRow('g').style.marginInlineStart).toBe('32px');
  });

  it('leaves an agent whose own run has ended with only a shell running, lists it again when woken, and keeps one with an agent running under it with its outcome word and (+1)', async () => {
    await mount([started('p', 1), shellOf('s1', 'p', 2), finished('p', 3, {}, at(30)), started('x', 4)]);
    expect(tree()).toEqual(['x']);
    expect(taskRows()).toEqual(['s1']); // its shell is a row of the Background tasks card
    push([started('p', 5, at(35))]); // the shell's notification wakes it: the same task id starts again
    expect(tree()).toEqual(['p', 'x']);
    push([...nested('p', 'c', 6), finished('p', 8, { status: 'failed' }, at(50))]);
    expect(tree()).toEqual(['p (+1)▸', 'x']);
    expect(lineOf('p').textContent).toBe('failed'); // the word cut (T163): the outcome word the panel's rows read
    expect(lineOf('p').className).toContain('text-danger');
    expect(agentRow('p').querySelector('[data-part="elapsed"]')!.textContent).toBe('');
  });

  it('leaves the column when the last running agent ends, and the three cards above stay the same nodes', async () => {
    await mount([started('p', 1), started('q', 2), ...nested('p', 'c', 3)]);
    const above = ['Environment', 'Context', 'Connectors'].map((name) => screen.getByRole('region', { name }));
    push([finished('c', 5), finished('q', 6)]);
    expect(tree()).toEqual(['p']);
    push([finished('p', 7)]);
    expect(card('Agents')).toBeNull();
    expect(cardNames()).toEqual(['Environment', 'Context', 'Connectors']);
    expect(['Environment', 'Context', 'Connectors'].map((name) => screen.getByRole('region', { name }))).toEqual(above);
    above.forEach((node, i) => expect(screen.getByRole('region', { name: ['Environment', 'Context', 'Connectors'][i] })).toBe(node));
  });

  it('draws four rows at most, then N more, which opens the panel', async () => {
    await mount(['a', 'b', 'c', 'd', 'e'].map((id, i) => started(id, i + 1)));
    expect(tree()).toEqual(['a', 'b', 'c', 'd']);
    fireEvent.click(button('Agents', '1 more'));
    expect(addTool).toHaveBeenLastCalledWith('subagents', { appSessionId: A, params: { appSessionId: A } });
  });

  it('reads Approval needed in the warning colour on the row of an agent with a waiting request, and nothing else of it', async () => {
    await mount([started('p', 1), started('q', 2)]);
    act(() =>
      useAttention.setState((s) => ({
        bySession: new Map([[A, [item(A, 'permission', T0, { request: { requestId: 'req-q' as RequestId, toolUseId: null, taskId: null, agentId: 'q' as AgentId } })]]]),
        version: s.version + 1,
      })),
    );
    expect(lineOf('q').textContent).toBe('Approval needed');
    expect(lineOf('q').className).toContain('text-warning');
    expect(agentRow('q').textContent).not.toMatch(/waiting/);
    expect(lineOf('p').textContent).toBe('Working');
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
    expect(lineOf('p').textContent).toBe('Working');
  });

  it('says nothing on a row of what runs under its agent, and cuts a long state line at its end', async () => {
    await mount([started('p', 1), shellOf('s1', 'p', 2), ...nested('p', 'c', 3), event('subagent.progress', { taskId: 'p', description: 'Reading a very long path name that cannot fit in a card of this width.ts' }, { seq: 5 })]);
    expect(lineOf('p').textContent).toBe('Reading a very long path name that cannot fit in a card of this width.ts');
    expect(lineOf('p').className).toContain('truncate');
    expect(card('Agents')!.textContent).not.toMatch(/running under it|background task|nested ·|\d+ nested/);
  });

  it('N finished is the panel’s Done count and opens it with Done unfolded; an ended agent its shell keeps is in neither until the shell ends', async () => {
    await mount([started('r', 1), started('f1', 2), finished('f1', 3), started('f2', 4), finished('f2', 5), started('f3', 6), finished('f3', 7), started('k', 8), shellOf('sk', 'k', 9), finished('k', 10)]);
    expect(headingOf('Agents')).toBe('Agents 1');
    expect(button('Agents', '3 finished')).toBeTruthy();
    const handle: SubagentsHandle = subagentsTool.createState({ appSessionId: A, session: useSessions.getState().records.get(A) ?? null, instanceId: 'subagents:test', params: undefined as unknown as SubagentsParams });
    offs.push(() => subagentsTool.dispose(handle));
    const ctx: PanelToolContext = { appSessionId: A, session: useSessions.getState().records.get(A) ?? null, status: useSessions.getState().engine.get(A) ?? null, pinned: false, visible: true, focusRequest: 0, setTitle: () => {}, close: () => {}, openTool: () => 'x', editorHost: { surface: 'panel', tabId: 'subagents:test' } };
    const Body = subagentsTool.render;
    const panel = render(<Body state={handle} ctx={ctx} />);
    const panelHeading = (name: string) => panel.container.querySelector(`[data-section="${name}"] h3`)?.textContent;
    expect([panelHeading('running'), panelHeading('done')]).toEqual(['Running 1', 'Done 3']);
    push([taskEnds('sk', 11)]);
    expect(button('Agents', '4 finished')).toBeTruthy();
    expect(panelHeading('done')).toBe('Done 4');
    fireEvent.click(button('Agents', '4 finished'));
    expect(addTool).toHaveBeenLastCalledWith('subagents', { appSessionId: A, params: { appSessionId: A, section: 'done' } });
  });

  // perf-under-load M7, review round 1 (board 951): the card rides the rows' one clock rather than a timer of its own
  it('repaints its coarse elapsed time on the slow tick, not within 29 seconds, and arms no timer of its own', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse(at(110)));
    const intervals = vi.spyOn(globalThis, 'setInterval');
    await mount([started('p', 1)]);
    const elapsed = () => agentRow('p').querySelector('[data-part="elapsed"]')!.textContent;
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(elapsed()).toBe(dateFormats().age(110_000));
    await act(async () => vi.advanceTimersByTimeAsync(29_000));
    expect(elapsed()).toBe(dateFormats().age(110_000));
    await act(async () => vi.advanceTimersByTimeAsync(1_000));
    expect(elapsed()).toBe(dateFormats().age(140_000));
    expect(intervals.mock.calls.filter(([, ms]) => ms === SLOW_TICK_MS), 'no slow timer of its own').toEqual([]);
    expect(secondClockTimers(), 'the one shared clock').toBe(1);
  });
});

describe('the Background tasks card', () => {
  it('stands last while a shell runs, one row with its mark, description and coarse time; a press opens the panel at it; its end removes the card', async () => {
    await mount([shellOf('s1', null, 1)]);
    expect(cardNames()).toEqual(['Environment', 'Context', 'Connectors', 'Background']);
    expect(headingOf('Background')).toBe('Background 1');
    expect(taskRows()).toEqual(['s1']);
    const row = card('Background')!.querySelector<HTMLElement>('[data-task-id="s1"]')!;
    expect(row.querySelector('[data-kind-mark="shell"]')).toBeTruthy();
    expect(row.querySelector('[data-part="description"]')!.textContent).toBe('Shell s1');
    expect(within(card('Background')!).queryByRole('button', { name: /Stop/ })).toBeNull();
    fireEvent.click(row);
    expect(addTool).toHaveBeenLastCalledWith('background', { appSessionId: A, params: { taskId: 's1', appSessionId: A } });
    const above = screen.getByRole('region', { name: 'Connectors' });
    push([taskEnds('s1', 2, 'stopped')]);
    expect(card('Background')).toBeNull();
    expect(screen.getByRole('region', { name: 'Connectors' })).toBe(above);
  });

  it('opens a workflow at its run, lists every kind in start order after Subagents, and its N finished is the panel’s Done count', async () => {
    await mount([started('p', 1), workflowOf('w1', 2), shellOf('s1', null, 3), shellOf('s0', null, 4), taskEnds('s0', 5), event('task.started', { taskId: 'm1', taskType: 'monitor_ws', description: 'Monitor m1', isBackground: true }, { seq: 6, at: at(0) })]);
    expect(cardNames()).toEqual(['Environment', 'Context', 'Connectors', 'Agents', 'Background']);
    expect(taskRows()).toEqual(['w1', 's1', 'm1']);
    fireEvent.click(card('Background')!.querySelector<HTMLElement>('[data-task-id="w1"]')!);
    expect(addTool).toHaveBeenLastCalledWith('background', { appSessionId: A, params: { taskId: 'w1', view: 'run', appSessionId: A } });
    fireEvent.click(button('Background', '1 finished'));
    expect(addTool).toHaveBeenLastCalledWith('background', { appSessionId: A, params: { appSessionId: A, section: 'done' } });
    fireEvent.click(within(card('Background')!).getByRole('heading').querySelector('button')!);
    expect(addTool).toHaveBeenLastCalledWith('background', { appSessionId: A, params: { appSessionId: A } });
  });

  it('gives no card for a scheduled job alone', async () => {
    seed(live({ work: { crons: [{ id: 'c1', schedule: '*/5 * * * *', recurring: true, prompt: 'check the build' }], unknown: null } }));
    render(column());
    await act(async () => {
      await fake.answer('events', { events: [], lastSeq: 0, complete: true });
      await fake.answer('subagents', []);
      await fake.answer('workflows', []);
    });
    expect(card('Background')).toBeNull();
    expect(cardNames()).toEqual(['Environment', 'Context', 'Connectors']);
  });

  // UX wave U8d (A2, A4; M3): the same session's agents, their statuses derived in main and carried by the same watch,
  // laid over the agents its sidecars list.
  it('a terminal session this Mac drives: its running job and its running agents give the two cards, from its watch, and each leaves when the last of its kind ends', async () => {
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
    expect(headingOf('Agents')).toBe('Agents 1');
    expect(tree()).toEqual(['p']);
    expect(taskRows()).toEqual(['bsleep01']);
    expect(button('Background', '1 finished')).toBeTruthy();
    act(() => fake.subagentsChanged(A, [sidecar('p'), sidecar('q'), sidecar('c', 'p')])); // the nested agent's sidecar, then its status
    plane('subagents', [job('bsleep01'), job('bdone02', { status: 'completed', endedAt: T })], [runs('p'), ends('q'), runs('c', 'p')]);
    expect(headingOf('Agents')).toBe('Agents 2');
    expect(tree()).toEqual(['p (+1)▸']);
    toggleUnder('p');
    expect(tree()).toEqual(['p ▾', '  c']);
    plane('subagents', [job('bsleep01'), job('bdone02', { status: 'completed', endedAt: T })], [runs('p'), ends('q'), ends('c', 'p')]);
    expect(tree()).toEqual(['p']);
    plane('subagents', [job('bsleep01'), job('bdone02', { status: 'completed', endedAt: T })], [ends('p'), ends('q'), ends('c', 'p')]);
    expect(running()).toEqual(['Background']);
    plane('subagents', [job('bsleep01', { status: 'stopped', endedAt: T }), job('bdone02', { status: 'completed', endedAt: T })], [ends('p'), ends('q'), ends('c', 'p')]);
    expect(running()).toEqual([]);
    cardNames().forEach((name, i) => expect(screen.getByRole('region', { name: name! })).toBe(above[i])); // nothing above them moved
    expect(cardNames()).toHaveLength(above.length);
  });

  // R8: an older driver sends `subagents: []` in its message and no agents key in its snapshot: the jobs as before, and
  // the agents as their sidecars say (no card).
  it('a terminal session on an older driver: its job gives the Background tasks card and no body gives a Subagents card', async () => {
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

  it('another machine’s listed terminal session gives both cards from its feed', async () => {
    const REMOTE = addressOf(OTHER_MACHINE, 'eng-r' as AppSessionId);
    useSessions.setState({ listed: new Map([[REMOTE, { ...remoteRow(OTHER_MACHINE, 'eng-r', { lane: 'A', availability: 'foreign_held' }), appId: REMOTE }]]) });
    applyLaneAState(REMOTE, laneAState(REMOTE, { engineSessionId: 'eng-r', turn: { running: true, unknown: false } }));
    offs.push(registerRemoteTaskFeed((id) => (id === REMOTE ? (onGraph) => (onGraph(applyTaskEvents(emptyGraph(), [started('r1', 1), ...nested('r1', 'r2', 2)])), () => {}) : null)));
    render(column(REMOTE));
    await act(async () => {});
    expect(cardNames()).toEqual(['Session', 'Agents']); // its listing's card first (the owner's decision, 2026-12-06)
    expect(tree()).toEqual(['r1 (+1)▸']);
    act(() => noteLaneAJobs(REMOTE, [{ taskId: 'bremote1', kind: 'shell', toolUseId: 'toolu_bremote1', startedAt: T, description: 'run the suites', outputFile: null, status: 'running' }]));
    expect(cardNames()).toEqual(['Session', 'Agents', 'Background']);
    expect(taskRows()).toEqual(['bremote1']);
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

  it('says its name in a tooltip the keyboard opens, and starts no clock', async () => {
    const before = secondClockTimers();
    await alone([shellOf('b1', null, 1)]);
    const marker = screen.getByRole('button', { name: '1 shell running' });
    act(() => marker.focus());
    expect((await screen.findByRole('tooltip')).textContent).toContain('1 shell running');
    expect(secondClockTimers()).toBe(before);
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
    expect([headingOf('Agents'), headingOf('Background')]).toEqual(['Agents 2', 'Background 3']);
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
  const ALIKE = { cards: ['Environment', 'Context', 'Connectors', 'Agents', 'Background'], subagents: 'Agents 1', background: 'Background 4', agents: ['a1'], tasks: ['b1', 'w1', 'm1', 'x1'], marks: ['shell', 'workflow', 'monitor', 'other'] };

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
    expect(drawn()).toMatchObject({ subagents: 'Agents 1', background: 'Background 1', agents: ['a75a34c79539c9b3c'], tasks: ['bzgk2epjt'], marks: ['shell'] });
  });
});
