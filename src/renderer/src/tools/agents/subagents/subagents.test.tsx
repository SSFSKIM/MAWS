// The Subagents tool (C8b execution document, M2): the three lists over a seeded task-graph store, the drill-in over
// C6's child source, the relay composer's regime and its pending line, the tool's X5 pins and the `openSubagent` adapter. The stores are the product singletons over the fake agent-work
// client (`setAgentWorkClient`); C5's sessions and attention stores are seeded directly.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { EngineSessionStatus } from '@shared/engine/status';
import type { SessionEvent } from '@shared/graph/events';
import type { AgentId, AppSessionId, RequestId, TaskId, ToolUseId } from '@shared/graph/ids';
import type { PreloadBridge } from '@shared/ipc/schema';
import { at as address, TEST_MACHINE } from '../../../../../../test/support/machine';
import type { SubagentEntry, WorkflowRun } from '@shared/ipc/schema/fs';
import { item, record, status } from '../../../../../../test/support/builders';
import { event, sidecarsOf, workflowRunsOf } from '../../../../../../test/support/agents-events';
import { connectKeys } from '../../../keymap/dispatcher';
import { instanceOf, panelHost } from '../../../panel/host';
import type { PanelToolContext } from '../../../panel/tool';
import { RELAY_LONG_WAIT_MS } from '../../../relay-wait';
import { useAttention } from '../../../stores/attention';
import { useSessions } from '../../../stores/sessions';
import { A as HOST_A, panelOf, resetPanelStores } from '../../../test-support/panel';
import { type ipcSource, useTranscriptStore, type SubagentRef, type TranscriptSource } from '../../../transcript';
import { DETACHED_KEPT } from '../../../stores/transcript'; // board 951
import { builder } from '../../../transcript/model/test-events';
import { RESULTS_CAPABILITY } from '@shared/ipc/schema/history';
import { setHistoryHost } from '../../../transcript/far/ask';
import { TestHost } from '../../../transcript/far/test-host';
import { setAgentWorkClient } from '../client';
import { fakeAgentWorkClient, type FakeAgentWorkClient } from '../fake-work-client';
import { agentTranscriptActions, registerAgentTools } from '../index';
import { relayText } from '../model/relay';
import { useRelays } from '../relay-store';
import { useTaskGraph } from '../store';
import { useOpenAgents } from '../open-agents';
import type { BackgroundHandle } from '../background/BackgroundTool';
import { subagentsTool, type SubagentsHandle, type SubagentsParams } from './SubagentsTool';
import { REL } from '../../../test-support/relative-time';
import { laneAState } from '../../../lane-a/test-support/lane-a-state'; // P5 O9
import { applyLaneAState, resetLaneAStore } from '../../../stores/lane-a'; // P5 O9
import { STOP_DOUBT_MS } from './shared'; // P5 O9
import { addressOf } from '@shared/machine/address'; // P5 O9 M9
import type { LaneAState } from '@shared/ipc/schema/lane-a'; // P5 O9 M9
import { remoteRow } from '../../../../../../test/support/builders'; // P5 O9 M9
import { OTHER_MACHINE } from '../../../../../../test/support/machine'; // P5 O9 M9
import { LANE_A_WORDS } from '../../../session/controls/lane-a'; // P5 O9 M9
import { useMachines } from '../../../stores/machines'; // 2026-11-06
import { bareOf } from '@shared/machine/address'; // UX wave U8d
import { fakeClient, type FakeClient } from '../../../../../../test/support/fake-client'; // UX wave U8d
import { preloadOf } from '../../../test-support/preload-of'; // UX wave U8d
import { resetLaneAWatches } from '../../../lane-a/watches'; // UX wave U8d
import { accessibleText } from '../../../test-support/accessible-text';
import { chunksSettled } from '../../../transcript/lazy';

const M3 = REL.agoNarrow(3, 'minute'); // 3m ago, 3분 전

// Whether a drill-in built a child source of this machine's.
// The spy is made once, outside the async factory (P2-F S): vitest runs an async factory again for an importer that
// arrives before it resolves, and a spy made inside it would leave the code and this file holding different ones.
const ipcSourceSpy = vi.hoisted(() => vi.fn<typeof ipcSource>());
vi.mock('../../../transcript', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../transcript')>();
  return { ...actual, ipcSource: ipcSourceSpy.mockImplementation(actual.ipcSource) };
});

const A = address('A' as AppSessionId);
const B = address('B' as AppSessionId);
const TITLE = 'Fix drag';
const T = '2026-09-29T10:00:00.000Z';
const at = (seconds: number) => new Date(Date.parse(T) + seconds * 1000).toISOString();

let fake: FakeAgentWorkClient;
// Every tab state a test creates, disposed after it: the task-graph store is the product singleton, and a watch left
// behind would make the next test's watch a second watcher that reads nothing.
const handles: SubagentsHandle[] = [];
const create = (params: SubagentsParams | undefined, appSessionId: AppSessionId = A) => {
  const handle = subagentsTool.createState({ appSessionId, session: useSessions.getState().records.get(appSessionId) ?? null, instanceId: 'subagents:test', params: params as SubagentsParams });
  handles.push(handle);
  return handle;
};

const live = (over: Partial<EngineSessionStatus> = {}): EngineSessionStatus => ({ ...status(A), launchId: 'journal', ...over });
const openTurn = { id: 'app:journal:1:0', origin: 'human', startedAt: T, acceptedAt: T, userMessageUuids: [] } as unknown as EngineSessionStatus['turn'];

function seedSessions(statusOfA: EngineSessionStatus | null): void {
  useSessions.setState((s) => ({
    records: new Map([
      [A, record(A, { title: { text: TITLE, source: 'user' } })],
      [B, record(B, { title: { text: 'Other session', source: 'user' } })],
    ]),
    engine: statusOfA ? new Map([[A, statusOfA]]) : new Map(),
    digests: new Map(),
    recordsVersion: s.recordsVersion + 1,
    digestsVersion: s.digestsVersion + 1,
  }));
}

function setStatus(next: EngineSessionStatus | null, id: AppSessionId = A): void {
  act(() =>
    useSessions.setState((s) => {
      const engine = new Map(s.engine);
      if (next) engine.set(id, next);
      else engine.delete(id);
      return { engine };
    }),
  );
}

// Builders for the X1 frames the lists read. Every started agent is a background one unless told otherwise.
const started = (taskId: string, seq: number, over: Record<string, unknown> = {}, when = at(0)) =>
  event('subagent.started', { taskId, toolUseId: `tu-${taskId}`, description: `Agent ${taskId}`, isBackground: true, ...over }, { seq, at: when });
const finished = (taskId: string, seq: number, over: Record<string, unknown> = {}, when = at(10)) => event('subagent.finished', { taskId, ...over }, { seq, at: when });
const dispatch = (issuer: string, toolUseId: string, seq: number) => event('tool.use', { toolUseId, toolName: 'Agent', input: {}, agentId: issuer }, { seq });
const lastSeqOf = (events: SessionEvent[]) => Math.max(0, ...events.map((e) => e.seq ?? 0));

function Mounted({ state, appSessionId = A }: { state: SubagentsHandle; appSessionId?: AppSessionId | null }) {
  const session = useSessions((s) => (appSessionId ? (s.records.get(appSessionId) ?? null) : null));
  const engine = useSessions((s) => (appSessionId ? (s.engine.get(appSessionId) ?? null) : null));
  const ctx: PanelToolContext = {
    appSessionId, session, status: engine, pinned: false, visible: true, focusRequest: 0, setTitle: () => {}, close: () => {}, openTool: panelHost.addTool,
    editorHost: { surface: 'panel', tabId: 'subagents:test' },
  };
  const Body = subagentsTool.render;
  return <Body state={state} ctx={ctx} />;
}

interface MountOptions {
  status?: EngineSessionStatus | null;
  events?: SessionEvent[];
  sidecars?: SubagentEntry[];
  runs?: WorkflowRun[];
  params?: SubagentsParams;
}

// The tool as the host creates it for session A, its store watch answered with the given wire and disk halves.
async function mount(opts: MountOptions = {}) {
  const engine = opts.status === undefined ? live() : opts.status;
  seedSessions(engine);
  const handle = create(opts.params);
  const view = render(<Mounted state={handle} />);
  await act(async () => {
    if (engine) await fake.answer('events', { events: opts.events ?? [], lastSeq: lastSeqOf(opts.events ?? []), complete: true });
    await fake.answer('subagents', opts.sidecars ?? []);
    await fake.answer('workflows', opts.runs ?? []);
  });
  return { handle, ...view };
}

// A second mount in one test: the first tab's watch released and the store emptied, as a fresh session would find it.
function unmountAll(): void {
  cleanup();
  handles.splice(0).forEach((handle) => subagentsTool.dispose(handle));
  useTaskGraph.setState({ entries: new Map() });
}

const push = (events: SessionEvent[]) => act(() => fake.batch(A, events));
type Section = 'running' | 'done' | 'disk'; // the UX wave's U8b (M7): Running, Done and On disk
const section = (name: Section) => document.querySelector<HTMLElement>(`[data-section="${name}"]`);
const rowsOf = (name: Section) =>
  Array.from(section(name)?.querySelectorAll<HTMLElement>('[data-agent-row]') ?? []).map((row) => ({
    id: row.dataset.agentRow,
    depth: Number(row.dataset.depth),
    title: row.querySelector('[data-part="title"]')?.textContent,
    line: row.querySelector('[data-part="line"]')?.textContent,
    elapsed: row.querySelector('[data-part="elapsed"]')?.textContent,
    // board ticket 815: a nested row's parent is a line of its open button's tip and description
    nested: row.querySelector('[data-part="nested"]') ? descriptionOf(row.querySelector(':scope > [data-part="open"]')!) : null,
    waiting: row.dataset.waiting !== undefined,
    under: underOf(row.dataset.agentRow!),
  }));
const heading = (name: Section) => section(name)?.querySelector('h3')?.textContent;
// E7: every row of a section as shown, by kind: agents by id and depth (the UX wave's U8b: with its disclosure's text,
// `▸` closed and `▾` open), a fold by its count and whether it is open, the team header and a roster teammate by their
// text.
const treeOf = (name: Section) =>
  Array.from(section(name)?.querySelectorAll<HTMLElement>('[data-agent-row], [data-fold], [data-team], [data-roster]') ?? []).map((el) =>
    el.dataset.agentRow !== undefined
      ? `${'  '.repeat(Number(el.dataset.depth))}${el.dataset.agentRow}${underText(el.dataset.agentRow)}`
      : el.dataset.fold !== undefined
        ? `${'  '.repeat(Number(el.dataset.depth))}[${el.textContent}${el.getAttribute('aria-expanded') === 'true' ? ' open' : ''}]`
        : `${'  '.repeat(Number(el.dataset.depth))}${accessibleText(el)}`, // a roster row's note is hidden at rest
  );
const expandDone = () => fireEvent.click(within(section('done')!).getByRole('button', { name: /^Done \d+/ })); // Done is folded by default
const row = (id: string) => document.querySelector<HTMLElement>(`[data-agent-row="${id}"]`)!;
// what assistive technology hears after a control's name: the text of the elements its `aria-describedby` names
const descriptionOf = (element: Element) => (element.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join(' ').trim();
const openRow = (id: string) => fireEvent.click(row(id).querySelector<HTMLElement>(':scope > [data-part="open"]')!);
// The UX wave's U8b (M7 decision 4): a row's disclosure, `(+N)` and its arrow, a control of its own.
const disclosure = (id: string) => row(id).querySelector<HTMLButtonElement>(':scope > [data-part="under"]');
const underOf = (id: string) => {
  const under = disclosure(id);
  return under === null ? null : { count: under.querySelector('[data-part="under-count"]')?.textContent ?? '', expanded: under.getAttribute('aria-expanded') === 'true' };
};
const underText = (id: string) => {
  const under = underOf(id);
  return under === null ? '' : ` ${under.count}${under.expanded ? '▾' : '▸'}`;
};
const toggleUnder = (id: string) => fireEvent.click(disclosure(id)!);
// a shell an agent started (the engine's `parent_task_id`, M5)
const shellOf = (taskId: string, starter: string | null, seq: number) =>
  event('task.started', { taskId, toolUseId: `toolu_${taskId}`, taskType: 'local_bash', description: `Shell ${taskId}`, isBackground: true, ...(starter === null ? {} : { parentTaskId: starter }) }, { seq, at: at(0) });
const shellEnds = (taskId: string, seq: number) => event('task.notification', { taskId, status: 'completed' }, { seq, at: at(40) });

beforeEach(() => {
  fake = fakeAgentWorkClient();
  setAgentWorkClient(fake.client);
  useTaskGraph.setState({ entries: new Map() });
  useAttention.setState((s) => ({ bySession: new Map(), version: s.version + 1 }));
  useOpenAgents.setState({ open: new Map() });
  installBridge([]); // C6's child source reads main through the validated bridge; a drill-in test installs its own stream
});

afterEach(() => {
  cleanup();
  handles.splice(0).forEach((handle) => subagentsTool.dispose(handle));
  for (const key of [...useRelays.getState().relays.keys()]) useRelays.getState().dismiss(key);
  for (const key of Object.keys(useTranscriptStore.getState().entries)) useTranscriptStore.getState().drop(key); // E7: a teammates case attaches A's transcript
  setAgentWorkClient(null);
  vi.useRealTimers();
});

describe('subagents lists', () => {
  // The UX wave's U8b (M7; Interfaces §F): Running N, Done N folded, On disk N folded.
  it('heads Running N, eight rows shown; Done folded by default, ten shown once opened; N more (the word cut, T174), no footer (T178)', async () => {
    const running = Array.from({ length: 10 }, (_, i) => started(`r${i}`, i + 1));
    const ended = Array.from({ length: 12 }, (_, i) => [started(`d${i}`, 20 + 2 * i), finished(`d${i}`, 21 + 2 * i, {}, at(100 + i))]).flat();
    await mount({ events: [...running, ...ended] });
    expect(heading('running')).toBe('Running 10');
    expect(rowsOf('running').map((r) => r.id)).toEqual(['r0', 'r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7']);
    expect(heading('done')).toBe('Done 12');
    expect(within(section('done')!).getByRole('button', { name: 'Done 12' }).getAttribute('aria-expanded')).toBe('false');
    expect(rowsOf('done')).toEqual([]);
    expandDone();
    expect(rowsOf('done')).toHaveLength(10);
    expect(rowsOf('done')[0].id).toBe('d11'); // newest end first
    fireEvent.click(within(section('running')!).getByRole('button', { name: '2 more' }));
    expect(rowsOf('running')).toHaveLength(10);
    fireEvent.click(within(section('done')!).getByRole('button', { name: '2 more' }));
    expect(rowsOf('done')).toHaveLength(12);
    expect(screen.queryByText(/Live activity/)).toBeNull();
  });

  it('lists first-level agents only; (+1) opens the child beneath its parent, the arrow turned and the count gone, and a second press hides it', async () => {
    const { handle } = await mount({ events: [started('p', 1), dispatch('p', 'tu-c', 2), started('c', 3)] });
    expect(heading('running')).toBe('Running 2'); // every running agent, the nested one included
    expect(treeOf('running')).toEqual(['p (+1)▸']);
    expect(disclosure('p')!.getAttribute('aria-label')).toBe('1 agent running under Agent p');
    toggleUnder('p');
    expect(treeOf('running')).toEqual(['p ▾', '  c']);
    expect(disclosure('p')!.getAttribute('aria-label')).toBe('Agents under Agent p');
    expect(rowsOf('running')[1]).toMatchObject({ id: 'c', depth: 1, nested: null, line: 'Working', under: null });
    toggleUnder('p');
    expect(treeOf('running')).toEqual(['p (+1)▸']);
    toggleUnder('p');
    // the child finishes: folded under its running parent's Done · 1, as before
    push([finished('c', 4, {}, at(20))]);
    expect(heading('running')).toBe('Running 1');
    expect(treeOf('running')).toEqual(['p ▾', '  [Done · 1]']);
    fireEvent.click(within(section('running')!).getByRole('button', { name: 'Done · 1 under Agent p' }));
    expect(treeOf('running')).toEqual(['p ▾', '  [Done · 1 open]', '  c']);
    expect(rowsOf('running')[1]).toMatchObject({ id: 'c', depth: 1, line: expect.not.stringMatching(/finished/), elapsed: '' });
    expect(handle.snapshot().expandedFolds).toEqual(new Set(['p']));
    // both finished: Done lists the first level, the child reached by opening its parent
    push([finished('p', 5, {}, at(30))]);
    expect(section('running')).toBeNull();
    expect(heading('done')).toBe('Done 1');
    expandDone();
    expect(treeOf('done')).toEqual(['p ▾', '  c']);
    toggleUnder('p');
    expect(treeOf('done')).toEqual(['p ▸']); // all finished: the arrow alone, no count
  });

  // Item 359 (M7 decision 5): a task the agent started keeps it under Running, said in words; the heading counts
  // agents only.
  it('keeps an ended agent under Running by its shell: finished · 1 task running, the heading with no number, until the shell ends', async () => {
    await mount({ events: [started('p', 1), shellOf('s1', 'p', 2), finished('p', 3, {}, at(30))] });
    expect(heading('running')).toBe('Running'); // no agent runs: no number, never "Running 0"
    expect(rowsOf('running')).toEqual([expect.objectContaining({ id: 'p', line: 'finished · 1 task running', elapsed: '', under: null })]);
    push([shellOf('s2', 'p', 4)]);
    expect(rowsOf('running')[0].line).toBe('finished · 2 tasks running') /* the word cut (T169) */;
    // two agents run beside it: the heading counts them, the card's number
    push([started('x', 5), started('y', 6)]);
    expect(heading('running')).toBe('Running 2');
    expect(rowsOf('running').map((r) => r.id)).toEqual(['p', 'x', 'y']);
    // a nested agent runs under it as well: the same words beside (+1)
    push([dispatch('p', 'tu-n', 7), started('n', 8)]);
    expect(treeOf('running')[0]).toBe('p (+1)▸');
    expect(rowsOf('running')[0].line).toBe('finished · 2 tasks running') /* the word cut (T169) */;
    push([finished('n', 9, {}, at(35)), shellEnds('s1', 10), shellEnds('s2', 11)]);
    expect(rowsOf('running').map((r) => r.id)).toEqual(['x', 'y']);
    expect(heading('done')).toBe('Done 1');
    expect(document.body.textContent).not.toMatch(/running under it|nested ·|\d+ nested/);
  });

  it('heads Done with what did not complete: Done 3 · 1 failed · 1 stopped; a kind of zero is left out', async () => {
    await mount({ events: [started('ok', 1), finished('ok', 2), started('bad', 3), finished('bad', 4, { status: 'failed' }), started('halt', 5), finished('halt', 6, { status: 'stopped' })] });
    expect(heading('done')).toBe('Done 3 · 1 failed · 1 stopped');
    unmountAll();
    await mount({ events: [started('ok', 1), finished('ok', 2), started('bad', 3), finished('bad', 4, { status: 'failed' })] });
    expect(heading('done')).toBe('Done 2 · 1 failed');
  });

  it('folds Earlier over the nested-agents sidecars of a disk-only session, its rows with no second line, and the header line', async () => {
    await mount({ status: null, sidecars: sidecarsOf('pass3/nested-agents-sidecars') });
    expect(heading('disk')).toBe('Earlier 2');
    expect(rowsOf('disk')).toEqual([]);
    fireEvent.click(within(section('disk')!).getByRole('button', { name: 'Earlier 2' }));
    expect(rowsOf('disk').map((r) => [r.title, r.depth, r.line, r.under])).toEqual([
      ['Outer agent dispatching inner', 0, undefined, null], // the word cut (T167): a missing value is a blank
      ['Inner reads one.txt', 1, undefined, null],
    ]);
    expect(screen.getByText('What each agent is doing is known only while this session runs')).toBeTruthy();
    expect(section('running')).toBeNull();
    expect(screen.queryByText(/Live activity/)).toBeNull();
  });

  // E7 (Design §5; Decision Log 7, 24): a hand-built roster with a teammate no agent matches, drawn as a roster row.
  it('groups the running teammates the newest listing names under Team, a teammate no agent matches as a roster row, in one labelled group', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const b = builder();
    b.turn('u1');
    b.toolUse('l1', 'ListAgents', {});
    b.result('l1', [
      'This session is lead [aa11bb] — the name other sessions use to message it (it is not listed below; a message to it would be a message to yourself).', '',
      'Teammates (2):', '  researcher [9c1f00]  ·  Explore  ·  in-process  ·  joined 1m ago', '  tester  ·  general-purpose  ·  idle  ·  joined 2m ago',
    ].join('\n'));
    const listedAt = b.events.find((e) => e.kind === 'tool.use')!.at;
    vi.setSystemTime(Date.parse(listedAt) + 121_000); // perf-under-load M7: the rows' clock reads to the whole second
    await act(() => useTranscriptStore.getState().attach(A, { subscribe: () => () => {}, snapshot: () => Promise.resolve(b.events) }));
    const [one] = sidecarsOf('subagent-sidecars');
    await mount({ events: [started('solo', 1), started(one.agentId, 2)], sidecars: [{ ...one, meta: { ...one.meta!, name: 'researcher' } }] });
    // E11 W-D (tracker row E7 "teammate joined extra frozen"): the listing's joined age, frozen at its time, is dropped
    expect(treeOf('running')).toEqual(['Team', `  ${one.agentId}`, `  testergeneral-purpose · idle · ${REL.agoNarrow(2, 'minute')}`, 'solo']); // the word cut (T175, T176)
    expect(heading('running')).toBe('Running 2');
    const group = within(section('running')!).getByRole('group', { name: 'Team' });
    expect(Array.from(group.querySelectorAll<HTMLElement>('[data-agent-row], [data-roster]')).map((el) => el.dataset.agentRow ?? el.dataset.roster)).toEqual([one.agentId, 'tester']);
    expect(row('solo').closest('[role="group"]')).toBeNull();
    const roster = document.querySelector<HTMLElement>('[data-roster="tester"]')!;
    expect(roster.tagName).not.toBe('BUTTON'); // no transcript to open
    expect(roster.querySelector('[data-part="title"]')?.textContent).toBe('tester');
    // the word cut (T177); board ticket 815: its row's note, which the row takes Tab for, and its description
    expect([roster.tabIndex, descriptionOf(roster)]).toEqual([0, 'No transcript here']);
  });

  it('titles a row by the sidecar’s name, else the dispatch description, and the second line by summary, activity, else Working', async () => {
    const [one, two] = sidecarsOf('subagent-sidecars');
    const named = { ...one, meta: { ...one.meta!, name: 'scout' } };
    await mount({
      events: [started(one.agentId, 1, { description: 'Read one' }), started(two.agentId, 2, { description: 'Read two' })],
      sidecars: [named, two],
    });
    expect(rowsOf('running').map((r) => [r.title, r.line])).toEqual([
      ['scout', 'Read one'],
      ['Read two', 'Working'],
    ]);
    push([event('subagent.progress', { taskId: two.agentId, description: 'Reading two.txt', usage: { totalTokens: 10, toolUses: 1, durationMs: 900 } }, { seq: 3 })]);
    expect(rowsOf('running')[1]).toMatchObject({ title: 'Read two', line: 'Reading two.txt' });
  });

  it('lists a workflow’s agents in no section, though the graph holds them from the run’s sidecars', async () => {
    const runs = workflowRunsOf();
    await mount({ status: null, sidecars: sidecarsOf('pass2/workflow-disk', runs[0].runId), runs });
    expect(section('running') ?? section('done') ?? section('disk')).toBeNull();
    expect(screen.getByText('No agents to show')).toBeTruthy();
    const nodes = [...useTaskGraph.getState().entries.get(A)!.graph.tasks.values()].filter((n) => n.kind === 'agent');
    expect(nodes.map((n) => n.agent?.runId)).toEqual([runs[0].runId, runs[0].runId]);
  });

  // The word cut (T166): the waiting mark beside the glyph, the row's own line kept, Approval needed on pointing and focus.
  it('marks an agent with an open request of its own beside its glyph, keeps its line, and says Approval needed on pointing', async () => {
    await mount({ events: [started('a1', 1), started('a2', 2)] });
    act(() =>
      useAttention.getState().applySnapshot([item(A, 'permission', T, { request: { requestId: 'r1' as RequestId, toolUseId: null, taskId: null, agentId: 'a1' as AgentId } })], TEST_MACHINE),
    );
    expect(rowsOf('running').map((r) => [r.id, r.waiting, r.line])).toEqual([['a1', true, 'Working'], ['a2', false, 'Working']]);
    expect(row('a1').querySelector('[data-part="state"]')?.className).not.toContain('text-warning');
    const mark = row('a1').querySelector<HTMLElement>('[data-part="waiting"]')!;
    expect(mark.className).toContain('bg-warning');
    expect(mark.getAttribute('aria-hidden')).toBe('true');
    expect(row('a2').querySelector('[data-part="waiting"]')).toBeNull();
    const open = row('a1').querySelector<HTMLElement>(':scope > [data-part="open"]')!;
    expect(descriptionOf(open)).toBe('Approval needed');
    expect(row('a2').querySelector<HTMLElement>(':scope > [data-part="open"]')!.getAttribute('aria-describedby')).toBeNull();
    act(() => open.focus());
    expect((await screen.findByRole('tooltip')).textContent).toContain('Approval needed');
  });

  it('ticks elapsed once a second, and shows no elapsed for an agent known only from the snapshot', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(Date.parse(at(5)));
    const snapshotBorn = { taskId: 'snap' as TaskId, taskType: 'local_agent', description: 'From the snapshot', ambient: false };
    await mount({ status: live({ backgroundTasks: [snapshotBorn] }), events: [started('a1', 1)] });
    expect(rowsOf('running').map((r) => [r.id, r.elapsed])).toEqual([['snap', ''], ['a1', '5s']]); // the word cut (T168)
    act(() => vi.advanceTimersByTime(3000));
    expect(rowsOf('running')[1].elapsed).toBe('8s');
  });

  it('shows the Done rows’ outcome: its age, failed, stopped and session ended', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.parse(at(10 + 180)));
    await mount({
      events: [
        started('ok', 1), finished('ok', 2, { summary: 'Read both files' }),
        started('bad', 3), finished('bad', 4, { status: 'failed' }),
        started('halt', 5), finished('halt', 6, { status: 'stopped' }),
        started('gone', 7), event('process.exited', {}, { seq: 8, at: at(10) }),
      ],
    });
    expandDone();
    const lines = Object.fromEntries(rowsOf('done').map((r) => [r.id, r.line]));
    expect(lines).toEqual({ ok: `${M3} · Read both files`, bad: `failed · ${M3}`, halt: `stopped · ${M3}`, gone: 'session ended' }); // the word cut (T162, T163, T165)
    expect(row('bad').querySelector('[data-part="state"]')?.className).toContain('text-danger');
  });
});

// happy-dom has no layout: a viewport for the transcript's scroller and a height per row, so the virtualiser mounts rows.
const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!;
beforeAll(() => chunksSettled); // an import into the view's cycle can answer before the view has been evaluated
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.hasAttribute('data-transcript-scroller') ? 2000 : this.hasAttribute('data-index') ? 40 : 0;
    },
  });
});
afterAll(() => Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offsetHeight));

// The parent's stream as `session.events` answers it for C6's child source: the child started live, then its own slice.
function parentStream(child: AgentId, childEvents: SessionEvent[]): SessionEvent[] {
  return [started(child, 0), ...childEvents.map((e, i) => ({ ...e, id: `${child}-${i}`, agentId: child, seq: i + 1 }) as SessionEvent)];
}
function installBridge(parent: SessionEvent[]): void {
  window.maws = {
    localMachine: TEST_MACHINE,
    invoke: async (name: string) =>
      name === 'session.events'
        ? { ok: true, value: { events: parent, lastSeq: parent.length, complete: true } }
        : { ok: false, error: { code: 'internal', message: `unexpected ${name}` } },
    on: () => () => {},
  } as unknown as PreloadBridge;
}

describe('drill-in', () => {
  afterEach(() => {
    for (const key of Object.keys(useTranscriptStore.getState().entries)) useTranscriptStore.getState().drop(key);
  });

  it('opens an Earlier sidecar with no live status as history of the conversation that listed it', async () => {
    const host = new TestHost();
    onTestFinished(setHistoryHost(host));
    useMachines.getState().applyRoster([{ ref: TEST_MACHINE, name: 'here', local: true, state: 'up', since: T, generation: 1, capabilities: [RESULTS_CAPABILITY] }]);
    onTestFinished(() => useMachines.getState().applyRoster([]));
    const sidecars = sidecarsOf('pass3/nested-agents-sidecars');
    const child = sidecars[0]!.agentId;
    await mount({ status: null, sidecars });
    const conversation = useSessions.getState().records.get(A)!.engineSessionId!;
    const b = builder();
    b.turn('u1');
    b.text('m', 0, 'In the earlier conversation');
    b.end(['u1']);
    host.keep(conversation, []).agents.set(child, b.events.map(e => ({ ...e, agentId: child, sessionId: conversation })));
    act(() => useSessions.setState({ records: new Map([[A, record(A, { engineSessionId: 'another' as typeof conversation })]]) }));
    ipcSourceSpy.mockClear();
    fireEvent.click(within(section('disk')!).getByRole('button', { name: 'Earlier 2' }));
    openRow(child);
    expect(ipcSourceSpy).not.toHaveBeenCalled();
    const held = await screen.findByText('In the earlier conversation');
    expect(host.asked[0]?.ask).toEqual({ of: { conversation }, agent: child, from: { end: true } });

    // A link has no capabilities while down. Don't replace the scroller or start a new reading at the end.
    const peer = { ref: TEST_MACHINE, name: 'here', local: true, since: T, generation: 2 };
    act(() => useMachines.getState().applyRoster([{ ...peer, state: 'down' }]));
    expect(held.isConnected).toBe(true);
    act(() => useMachines.getState().applyRoster([{ ...peer, state: 'up', capabilities: [RESULTS_CAPABILITY] }]));
    expect(held.isConnected).toBe(true);
    expect(host.asked).toHaveLength(1);
    expect(ipcSourceSpy).not.toHaveBeenCalled();

    await act(async () => useMachines.getState().applyRoster([{ ...peer, state: 'up', capabilities: [] }]));
    expect(held.isConnected).toBe(false);
    expect(ipcSourceSpy).toHaveBeenCalledWith(A, child);
  });

  // Landing 2 confirming review (board 951): the transcript store lets an evicted key's agent lookup go, so the drill-in
  // pushes the session's agents into its child's key as the transcript slot does; a message to a sibling is named, also
  // when the child is opened again after its key was evicted
  it('names a sibling agent from the session’s task graph, also when reopened after the child’s key was evicted', async () => {
    const child = 'lookupchild' as AgentId;
    const key = `${A}:${child}`;
    const b = builder();
    b.turn('u1', 'Coordinate');
    b.toolUse('s1', 'SendMessage', { to: 'sib1', message: 'ready?' });
    b.end(['u1']);
    installBridge(parentStream(child, b.events));
    const { handle } = await mount({ events: [started(child, 1), started('sib1', 2, { description: 'Survey src' })], params: { agentId: child } });
    const sent = () => {
      act(() => useTranscriptStore.getState().expandAll(key));
      return useTranscriptStore.getState().rows(key).find((row) => row.kind === 'agent_message')?.text;
    };
    await waitFor(() => expect(sent()).toBe('Survey src: ready?'));
    fireEvent.click(screen.getByRole('button', { name: '‹ Agents' }));
    const fixed: TranscriptSource = { subscribe: () => () => {}, snapshot: () => Promise.resolve([]) };
    for (let n = 0; n <= DETACHED_KEPT; n++) {
      await act(() => useTranscriptStore.getState().attach(`other-${n}`, fixed));
      act(() => useTranscriptStore.getState().detach(`other-${n}`));
    }
    expect(useTranscriptStore.getState().entries[key], 'evicted').toBeUndefined();
    act(() => subagentsTool.open!(handle, { agentId: child }));
    await waitFor(() => expect(sent()).toBe('Survey src: ready?'));
  });

  it('open({ agentId }) switches the view; a pending selection by tool-use id resolves on subagent.started', async () => {
    installBridge([]);
    const { handle } = await mount({ events: [started('a1', 1)] });
    act(() => subagentsTool.open!(handle, { agentId: 'a1' as AgentId }));
    expect(handle.snapshot().view).toEqual({ kind: 'agent', agentId: 'a1' });
    act(() => subagentsTool.open!(handle, { toolUseId: 'tu-late' as ToolUseId }));
    expect(handle.snapshot().view).toEqual({ kind: 'pending', toolUseId: 'tu-late' });
    expect(screen.queryByText('Waiting for the agent to start')).toBeNull(); // the word cut (T189): a quiet spinner
    expect(await screen.findByRole('progressbar', { name: 'Waiting for the agent to start' })).toBeTruthy();
    push([started('late', 2, { toolUseId: 'tu-late' })]);
    expect(handle.snapshot().view).toEqual({ kind: 'agent', agentId: 'late' });
  });

  it('a pending selection also resolves from a sidecar naming the tool use', async () => {
    installBridge([]);
    const { handle } = await mount({ params: { toolUseId: 'toolu_01CYiK6ncgQLFUQ2iqC1b4oB' as ToolUseId } });
    expect(handle.snapshot().view.kind).toBe('pending');
    act(() => fake.subagentsChanged(A, sidecarsOf('subagent-sidecars')));
    expect(handle.snapshot().view).toEqual({ kind: 'agent', agentId: 'ad286defbc77bc090' });
  });

  it('Back returns to the lists with the scroll kept', async () => {
    installBridge([]);
    const { handle } = await mount({ events: [started('a1', 1), started('a2', 2)] });
    const lists = document.querySelector<HTMLElement>('[data-view="lists"]')!;
    lists.scrollTop = 120;
    fireEvent.scroll(lists);
    openRow('a2');
    expect(document.querySelector('[data-view="lists"]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '‹ Agents' }) /* the word cut (T152) */);
    expect(handle.snapshot().view).toEqual({ kind: 'lists' });
    expect(document.querySelector<HTMLElement>('[data-view="lists"]')!.scrollTop).toBe(120);
  });

  it('heads the agent with model · elapsed · tokens, only the values it has, no effort cell, and no Dispatched by', async () => {
    installBridge([]);
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(Date.parse(at(12)));
    const [one] = sidecarsOf('subagent-sidecars');
    const snapshotBorn = { taskId: 'snap' as TaskId, taskType: 'local_agent', description: 'From the snapshot', ambient: false };
    const { handle } = await mount({
      status: live({ backgroundTasks: [snapshotBorn], effort: 'high' }),
      events: [started(one.agentId, 1, { description: 'Read one' }), event('subagent.progress', { taskId: one.agentId, usage: { totalTokens: 38_100, toolUses: 2, durationMs: 9000 } }, { seq: 2 })],
      sidecars: [one],
      params: { agentId: one.agentId },
    });
    const meta = () => document.querySelector('[data-part="agent-meta"]')?.textContent;
    expect(meta()).toBe('haiku · 12s · 38.1k tokens');
    expect(document.querySelector('[data-part="dispatched-by"]')).toBeNull(); // the word cut (T184)
    expect(document.body.textContent).not.toContain('Dispatched by');
    expect(meta()).not.toMatch(/high/i);
    act(() => handle.openAgent('snap' as AgentId));
    expect(meta()).toBe(''); // the word cut (T183, P97): a missing value leaves no words
    setStatus(live({ backgroundTasks: [snapshotBorn], subagentModel: 'claude-haiku-4-5' }));
    expect(meta()).toBe('claude-haiku-4-5');
  });

  it('Stop agent asks first, then calls stop', async () => {
    installBridge([]);
    await mount({ events: [started('a1', 1, { description: 'Long survey' })], params: { agentId: 'a1' as AgentId } });
    fireEvent.click(screen.getByRole('button', { name: 'Stop agent' }));
    const confirm = await screen.findByRole('dialog');
    expect(confirm.textContent).toContain('Stop Long survey?');
    fireEvent.click(within(confirm).getByRole('button', { name: 'Keep running' }));
    expect(fake.inputs.stopTask).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Stop agent' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Stop' }));
    expect(fake.inputs.stopTask).toEqual([[A, 'a1']]);
    expect(screen.getByRole('button', { name: 'stopping…' })).toBeTruthy();
  });

  // P5 O9: a terminal session driven through its bridge stops a subagent by its id, whatever engine status MAWS kept
  // from an earlier run of the session; a stop whose outcome is unknown says so and is offered again after a wait.
  describe('of a terminal session driven through its bridge', () => {
    let stopAgent: unknown;
    const invoked: [string, unknown][] = [];
    beforeEach(() => {
      invoked.splice(0);
      stopAgent = { state: 'done', result: null };
      window.maws = {
        localMachine: TEST_MACHINE,
        invoke: async (name: string, input: unknown) => {
          invoked.push([name, input]);
          if (name === 'session.events') return { ok: true, value: { events: [], lastSeq: 0, complete: true } };
          if (name === 'laneA.stopAgent') return { ok: true, value: stopAgent };
          if (name === 'laneA.tell') return { ok: true, value: { state: 'done', result: null } };
          return { ok: false, error: { code: 'internal', message: `unexpected ${name}` } };
        },
        on: () => () => {},
      } as unknown as PreloadBridge;
    });
    afterEach(() => resetLaneAStore());

    async function mountDriven() {
      await mount({ status: live({ process: 'exited' }), events: [started('a1', 1, { description: 'Long survey' })], params: { agentId: 'a1' as AgentId } });
      act(() => {
        useSessions.setState((s) => ({ records: new Map(s.records).set(A, { ...s.records.get(A)!, holder: { kind: 'terminal', pid: 4242 } }) }));
        applyLaneAState(A, laneAState(A));
      });
    }
    const stopThroughBridge = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Stop agent' }));
      fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Stop' }));
      await waitFor(() => expect(invoked.filter(([name]) => name === 'laneA.stopAgent')).toHaveLength(1));
    };

    // The word cut (T203): a told agent's line reads Sent.
    it('tells the agent through the bridge, the line after a send reading Sent', async () => {
      await mountDriven();
      const box = screen.getByLabelText('Message Long survey') as HTMLTextAreaElement;
      fireEvent.change(box, { target: { value: 'Also read the README' } });
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
      await waitFor(() => expect(document.querySelector('[data-part="relay-line"]')?.textContent).toBe('Sent'));
      expect(invoked.find(([name]) => name === 'laneA.tell')?.[1]).toMatchObject({ agentId: 'a1', text: 'Also read the README' });
    });

    it('stops the agent through the bridge, though an exited engine status is kept', async () => {
      await mountDriven();
      expect(screen.getAllByRole('button', { name: 'Stop agent' })).toHaveLength(1);
      await stopThroughBridge();
      expect(invoked.find(([name]) => name === 'laneA.stopAgent')?.[1]).toEqual({ appSessionId: 'A', agentId: 'a1' }); // the bare id, as the client sends it
      expect(fake.inputs.stopTask).toEqual([]);
      expect(screen.getByRole('button', { name: 'stopping…' })).toBeTruthy();
    });

    // P5 O9 M9 (landing fix wave): another machine's terminal session withholds a subagent's own rows where its machine's
    // endpoint can't carry them (2026-11-06: one listing no `rl2.agent-scope`, its port's `subagent-rows` gap), so the
    // drill-in reached from its tree says so with the reason in place of the transcript, and asks this machine's
    // `session.events` nothing; Stop and Tell stay, through its port.
    const remote = addressOf(OTHER_MACHINE, 'eng-r' as AppSessionId);
    const remoteSession = (capabilities: string[]) => {
      const link: NonNullable<LaneAState['link']> = { state: 'up', refusal: null, carrier: 'direct', member: 'm', clientClass: 'native-mac', rights: [], reason: null };
      useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'mini', local: false, state: 'up', since: T, generation: 1, carrier: 'direct', capabilities }]);
      useSessions.setState({ listed: new Map([[remote, { ...remoteRow(OTHER_MACHINE, 'eng-r', { lane: 'A', availability: 'foreign_held' }), appId: remote }]]) });
      applyLaneAState(remote, laneAState(remote, { engineSessionId: 'eng-r', link, acts: [], turn: { running: true, unknown: false } }));
      ipcSourceSpy.mockClear();
      onTestFinished(() => {
        useSessions.setState({ listed: new Map() });
        useMachines.getState().applyRoster([]);
      });
    };

    it('shows a remote session’s subagent rows as unavailable with the reason where its endpoint can’t carry them, building no child source, and keeps Stop and Tell', async () => {
      remoteSession(['rl2.feeds']);
      render(<Mounted state={create({ agentId: 'a1' as AgentId }, remote)} appSessionId={remote} />);
      expect(screen.getByTestId('subagent-rows-gap').textContent).toBe(LANE_A_WORDS.remoteSubagentRows('mini'));
      expect(ipcSourceSpy).not.toHaveBeenCalled();
      expect(invoked.filter(([name]) => name === 'session.events')).toEqual([]);
      expect(invoked.filter(([name]) => name === 'laneA.watch')).toEqual([]);
      expect((screen.getByRole('button', { name: 'Stop agent' }) as HTMLButtonElement).disabled).toBe(false);
      expect(screen.getByRole('textbox')).toBeTruthy(); // Tell, the relay composer
    });

    it('says a stop with an unknown outcome may not have stopped, and offers Stop again after the wait', async () => {
      stopAgent = { state: 'unknown', why: 'timeout' };
      await mountDriven();
      vi.useFakeTimers({ shouldAdvanceTime: true });
      await stopThroughBridge();
      await waitFor(() => expect(screen.getByText('May not have stopped')).toBeTruthy());
      expect((screen.getByRole('button', { name: 'stopping…' }) as HTMLButtonElement).disabled).toBe(true);
      await act(async () => vi.advanceTimersByTimeAsync(STOP_DOUBT_MS));
      expect((screen.getByRole('button', { name: 'Stop agent' }) as HTMLButtonElement).disabled).toBe(false);
      expect(screen.getByText('May not have stopped')).toBeTruthy();
    });
  });
});

// UX wave U8d (M3; A2, A4, A7, R3): a terminal session this Mac drives, its agents' statuses derived in main and carried
// by the session's watch, which the task-graph store holds and lays over the sidecars it read. The card, the rows and
// the drill-in read the graph as for a session MAWS runs.
describe('a terminal session this Mac drives, its statuses from its watch', () => {
  let bridge: FakeClient;
  const NOW = at(10 + 180);
  const meta = (agentId: string, parent: string | null = null) => ({ agentType: 'general-purpose', description: `Agent ${agentId}`, toolUseId: `toolu_${agentId}`, requestShape: 'background', spawnDepth: parent === null ? 1 : 2, ...(parent !== null && { parentAgentId: parent }) });
  const sidecar = (agentId: string, parent: string | null = null): SubagentEntry => ({ agentId: agentId as AgentId, meta: meta(agentId, parent), transcriptPath: `/work/agents/agent-${agentId}.jsonl`, size: 10, mtimeMs: 1_790_000_000_000, runId: null });
  const runs = (agentId: string) => ({ agentId, meta: meta(agentId), status: 'running', evidence: 'rows', outcome: { status: 'running', raw: 'async_launched', at: at(0) }, startedAt: at(0) });
  const ends = (agentId: string, status: 'completed' | 'failed' | 'stopped', raw: string) => ({ agentId, meta: meta(agentId), status, evidence: 'rows', outcome: { status, raw, at: at(10) }, startedAt: at(0) });
  const gone = (agentId: string) => ({ agentId, meta: meta(agentId), status: 'exited', evidence: 'session', startedAt: at(0) });
  const unknown = (agentId: string) => ({ agentId, meta: meta(agentId), status: 'unknown', evidence: 'none' });
  const body = (kind: 'snapshot' | 'subagents', subagents: unknown[]) =>
    act(() => bridge.event('laneA.plane', { appSessionId: bareOf(A), watch: 'w1', messages: [{ project: '', machine: 'm', session: 'eng-1', kind, sub: 'w1', n: kind === 'snapshot' ? 0 : 1, body: kind === 'snapshot' ? { streaming: [], usage: null, jobs: [], subagents } : { subagents, jobs: [], mcp: [] } }] }));
  const SENTENCE = 'What each agent is doing is known only while this session runs';

  beforeEach(() => {
    bridge = fakeClient({ 'laneA.watch': { watch: 'w1' }, 'laneA.unwatch': null });
    window.maws = preloadOf(bridge);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.parse(NOW));
  });
  afterEach(() => {
    resetLaneAWatches();
    resetLaneAStore();
  });

  // The tool for session A, held by a terminal whose bridge is live, with no engine status here; its disk read answered.
  async function mountTerminal(sidecars: SubagentEntry[], params?: SubagentsParams) {
    seedSessions(null);
    act(() => {
      useSessions.setState((s) => ({ records: new Map(s.records).set(A, { ...s.records.get(A)!, holder: { kind: 'terminal', pid: 4242 } }) }));
      applyLaneAState(A, laneAState(A));
    });
    const handle = create(params);
    const view = render(<Mounted state={handle} />);
    await act(async () => {
      await fake.answer('subagents', sidecars);
      await fake.answer('workflows', []);
    });
    await waitFor(() => expect(bridge.invoked('laneA.watch')).toEqual([{ appSessionId: bareOf(A) }]));
    return { handle, ...view };
  }

  it('lists Running, then Done with each agent’s own outcome, in place of On disk; one row moves when its agent ends', async () => {
    await mountTerminal(['ok', 'bad', 'halt', 'gone', 'busy'].map((id) => sidecar(id)));
    expect(heading('disk')).toBe('Earlier 5'); // the sidecars alone
    body('snapshot', [ends('ok', 'completed', 'completed'), ends('bad', 'failed', 'failed'), ends('halt', 'stopped', 'killed'), gone('gone'), runs('busy')]);
    expect(section('disk')).toBeNull();
    expect(heading('running')).toBe('Running 1');
    expect(rowsOf('running').map((r) => [r.id, r.line])).toEqual([['busy', 'Working']]);
    expect(heading('done')).toBe('Done 4 · 1 failed · 1 stopped');
    expandDone();
    expect(Object.fromEntries(rowsOf('done').map((r) => [r.id, r.line]))).toEqual({ ok: M3, bad: `failed · ${M3}`, halt: `stopped · ${M3}`, gone: 'session ended' });
    expect(row('bad').querySelector('[data-part="state"]')?.className).toContain('text-danger');
    body('subagents', [ends('ok', 'completed', 'completed'), ends('bad', 'failed', 'failed'), ends('halt', 'stopped', 'killed'), gone('gone'), ends('busy', 'completed', 'completed')]);
    expect(section('running')).toBeNull();
    expect(heading('done')).toBe('Done 5 · 1 failed · 1 stopped');
  });

  // Card C1, the owner's answer (option 2, 2026-11-15): with the terminal still open, an agent known to have ended with
  // no record of how (the bridge holds it as stopped; its starter ended) reads "ended"; once the terminal went, one the
  // rows hold no end for reads "ended with the session". The other outcomes keep their words.
  it('reads ended for an agent the bridge holds as stopped or whose starter ended, and session ended once the terminal went', async () => {
    await mountTerminal([sidecar('ok'), sidecar('bad'), sidecar('halt'), sidecar('quit'), sidecar('p'), sidecar('orphan', 'p')]);
    const quit = { agentId: 'quit', meta: meta('quit'), status: 'exited', evidence: 'bridge', running: false, outcome: { status: 'running', raw: 'async_launched', at: at(0) }, startedAt: at(0) };
    const orphan = { agentId: 'orphan', meta: meta('orphan', 'p'), status: 'exited', evidence: 'parent', startedAt: at(0) };
    body('snapshot', [ends('ok', 'completed', 'completed'), ends('bad', 'failed', 'failed'), ends('halt', 'stopped', 'killed'), quit, ends('p', 'stopped', 'killed'), orphan]);
    expandDone();
    toggleUnder('p');
    const lines = () => Object.fromEntries(rowsOf('done').map((r) => [r.id, r.line]));
    expect(lines()).toEqual({ ok: M3, bad: `failed · ${M3}`, halt: `stopped · ${M3}`, quit: 'ended', p: `stopped · ${M3}`, orphan: 'ended' });
    expect(row('quit').querySelector('[data-part="state"]')?.className).toContain('text-fg-muted');
    body('subagents', [ends('ok', 'completed', 'completed'), ends('bad', 'failed', 'failed'), ends('halt', 'stopped', 'killed'), { ...gone('quit') }, ends('p', 'stopped', 'killed'), { ...orphan, evidence: 'session' }]);
    expect(lines()).toMatchObject({ quit: 'session ended', orphan: 'session ended', ok: M3 });
  });

  // R3: the sentence is not drawn once the body reports a status other than unknown.
  it('draws the sentence about status with no body, an empty one, or one whose every entry is unknown, and not once an entry runs or has ended', async () => {
    await mountTerminal([sidecar('a1'), sidecar('a2')]);
    expect(screen.getByText(SENTENCE)).toBeTruthy();
    body('snapshot', []);
    expect(screen.getByText(SENTENCE)).toBeTruthy();
    body('subagents', [unknown('a1'), unknown('a2')]);
    expect(screen.getByText(SENTENCE)).toBeTruthy();
    expect(heading('disk')).toBe('Earlier 2');
    body('subagents', [runs('a1'), unknown('a2')]);
    expect(screen.queryByText(SENTENCE)).toBeNull();
    body('subagents', [ends('a1', 'completed', 'completed'), unknown('a2')]);
    expect(screen.queryByText(SENTENCE)).toBeNull();
  });

  it('offers Stop agent for a running agent of the session and not for one that has ended', async () => {
    const { handle } = await mountTerminal([sidecar('a1'), sidecar('a2')], { agentId: 'a1' as AgentId });
    body('snapshot', [runs('a1'), ends('a2', 'completed', 'completed')]);
    expect(screen.getAllByRole('button', { name: 'Stop agent' })).toHaveLength(1);
    act(() => handle.openAgent('a2' as AgentId));
    expect(screen.queryByRole('button', { name: 'Stop agent' })).toBeNull();
  });
});

describe('relay composer', () => {
  const box = () => screen.getByLabelText(`Relay via ${TITLE}`) as HTMLTextAreaElement;
  const sendButton = () => screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement;
  const line = () => document.querySelector('[data-part="relay-line"]')?.textContent ?? null;

  beforeEach(() => installBridge([]));

  type Setup = { status?: EngineSessionStatus | 'drop'; events: SessionEvent[] };
  it.each<[string, Setup, string]>([
    ['a running agent of a session no longer live here', { status: 'drop', events: [started('a1', 1)] }, 'Relay needs the session running here'],
    ['a child whose background flag is unknown', { status: live({ backgroundTasks: [{ taskId: 'a1' as TaskId, taskType: 'local_agent', description: 'x', ambient: false }] }), events: [] }, `Not known whether ${TITLE} is waiting on this agent`],
    ['a finished agent', { events: [started('a1', 1), finished('a1', 2)] }, 'This agent has finished'],
  ])('is disabled with its reason: %s', async (_, setup, reason) => {
    await mount({ status: setup.status === 'drop' ? live() : setup.status, events: setup.events, params: { agentId: 'a1' as AgentId } });
    if (setup.status === 'drop') setStatus(null);
    expect(box().disabled).toBe(true);
    expect(box().placeholder).toBe(reason);
    expect(sendButton().disabled).toBe(true);
  });

  it('is enabled for a running background child whether the parent is idle or mid-turn, and for a foreground child once backgrounded', async () => {
    const { handle } = await mount({ events: [started('a1', 1), started('fg', 2, { isBackground: false })], params: { agentId: 'a1' as AgentId } });
    expect(box().disabled).toBe(false);
    expect(box().placeholder).toBe(`Message Agent a1 via ${TITLE}…`); // the word cut (T190)
    setStatus(live({ turn: openTurn }));
    expect(box().disabled).toBe(false);
    act(() => subagentsTool.open!(handle, { agentId: 'fg' as AgentId }));
    expect(box().readOnly).toBe(true); // greyed, keeping Tab for its reason (board ticket 815)
    push([event('task.updated', { taskId: 'fg', patch: { isBackground: true } }, { seq: 3 })]);
    expect([box().disabled, box().readOnly]).toEqual([false, false]);
  });

  it('sends one next steer, disables the box and walks the line: asked with its wait alone (no turn clause, no long-wait clause), forwarded, resting there, then a receipt clears it', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(Date.parse(at(0)));
    await mount({ status: live({ turn: openTurn }), events: [started('a1', 1)], params: { agentId: 'a1' as AgentId } });
    expect(sendButton().disabled).toBe(true); // a blank draft
    fireEvent.change(box(), { target: { value: 'Also check README' } });
    fireEvent.click(sendButton());
    expect(fake.inputs.steer).toEqual([[A, relayText({ agentId: 'a1' as AgentId, name: null }, 'Also check README'), 'next']]);
    expect(box().disabled).toBe(true);
    await act(() => fake.answer('steer', { messageUuid: 'steer-1' }));
    expect(box().value).toBe('');
    expect(box().placeholder).toBe('Waiting for the last relay');
    expect(line()).toBe(`Asked ${TITLE} to relay · 0s`); // the word cut (T199)
    act(() => vi.advanceTimersByTime(5000));
    expect(line()).toBe(`Asked ${TITLE} to relay · 5s`);
    act(() => vi.advanceTimersByTime(RELAY_LONG_WAIT_MS));
    expect(line()).toBe(`Asked ${TITLE} to relay · 35s`);
    const round = event('assistant.block.complete', { messageUuid: 'm-send', block: { type: 'tool_use', id: 'tu-send', name: 'SendMessage', input: {} } }, { seq: 5 });
    push([round, event('tool.use', { toolUseId: 'tu-send', toolName: 'SendMessage', input: { to: 'a1', message: 'Also check README' } }, { seq: 5, n: 1 })]);
    expect(line()).toBe('Sent · Agent a1 reads it at its next step'); // the word cut (T200)
    push([event('subagent.progress', { taskId: 'a1', description: 'Reading README.md' }, { seq: 6 })]);
    expect(line()).toBe('Sent · Agent a1 reads it at its next step'); // the word cut (T200) // no receipt on 2.1.283 (O3)
    push([event('user.message', { content: 'Also check README' }, { seq: 7 })].map((e) => ({ ...e, agentId: 'a1' as AgentId })));
    expect(line()).toBeNull();
    expect(box().disabled).toBe(false);
  });

  it('a forwarded relay leaves the box open and its line up; the next send replaces it, and asked blocks again', async () => {
    await mount({ events: [started('a1', 1)], params: { agentId: 'a1' as AgentId } });
    fireEvent.change(box(), { target: { value: 'first' } });
    fireEvent.click(sendButton());
    await act(() => fake.answer('steer', { messageUuid: 'steer-one' }));
    expect(box().placeholder).toBe('Waiting for the last relay');
    push([event('tool.use', { toolUseId: 'tu-send', toolName: 'SendMessage', input: { to: 'a1', message: 'first' } }, { seq: 5 })]);
    expect(line()).toBe('Sent · Agent a1 reads it at its next step');
    expect(box().disabled).toBe(false);
    fireEvent.change(box(), { target: { value: 'second' } });
    expect(line()).toMatch(/^Sent · /); // the forwarded line shows until the next send
    fireEvent.click(sendButton());
    expect(fake.inputs.steer.map(([, content]) => content)).toEqual([relayText({ agentId: 'a1' as AgentId, name: null }, 'first'), relayText({ agentId: 'a1' as AgentId, name: null }, 'second')]);
    await act(() => fake.answer('steer', { messageUuid: 'steer-two' }));
    expect(line()).toMatch(new RegExp(`^Asked ${TITLE} to relay`));
    expect(box().disabled).toBe(true);
  });

  it('an answered steer clears the draft only while the draft is still this agent’s', async () => {
    const { handle } = await mount({ events: [started('a1', 1), started('a2', 2)], params: { agentId: 'a1' as AgentId } });
    fireEvent.change(box(), { target: { value: 'to a1' } });
    fireEvent.click(sendButton());
    act(() => subagentsTool.open!(handle, { agentId: 'a2' as AgentId }));
    fireEvent.change(box(), { target: { value: 'to a2, half typed' } });
    await act(() => fake.answer('steer', { messageUuid: 'steer-a1' }));
    expect(handle.snapshot().draft).toBe('to a2, half typed');
  });

  it('⌘↵ sends from the box', async () => {
    const off = connectKeys(window, () => ({}));
    await mount({ events: [started('a1', 1)], params: { agentId: 'a1' as AgentId } });
    fireEvent.change(box(), { target: { value: 'via the keyboard' } });
    box().focus();
    fireEvent.keyDown(box(), { key: 'Enter', code: 'Enter', metaKey: true });
    expect(fake.inputs.steer).toHaveLength(1);
    await act(() => fake.answer('steer', { messageUuid: 'steer-key' }));
    off();
  });

  it('a refused steer keeps the draft and says why until the next edit', async () => {
    await mount({ events: [started('a1', 1)], params: { agentId: 'a1' as AgentId } });
    fireEvent.change(box(), { target: { value: 'keep me' } });
    fireEvent.click(sendButton());
    await act(() => fake.fail('steer', 'the session is not ready'));
    expect(box().value).toBe('keep me');
    expect(line()).toBe('Relay failed: the session is not ready');
    fireEvent.change(box(), { target: { value: 'keep me!' } });
    expect(line()).toBeNull();
  });

  it('an engine drop puts the text back into an empty box', async () => {
    await mount({ events: [started('a1', 1)], params: { agentId: 'a1' as AgentId } });
    fireEvent.change(box(), { target: { value: 'dropped text' } });
    fireEvent.click(sendButton());
    await act(() => fake.answer('steer', { messageUuid: 'steer-drop' }));
    expect(box().value).toBe('');
    push([event('command.lifecycle', { commandUuid: 'steer-drop', state: 'discarded' }, { seq: 2 })]);
    expect(line()).toBe('Relay failed: the engine discarded it before starting it');
    expect(box().value).toBe('dropped text');
  });
});

// The direct tell (the charter's Decision Log, 2026-11-24): a session on this Mac whose engine took the built-in mod tells
// the agent itself, so the box needs no parent: a running child, one its parent waits on and a finished one (which the
// engine resumes with the text, uxwave-tell-builtin-ended) all take a message; a stopped one does not (the engine refuses
// it, uxwave-tell-builtin-stopped). In plan mode (which refuses the host's call) and without the mod, the relay stays.
describe('relay composer, the direct tell', () => {
  const withMod = (over: Partial<EngineSessionStatus> = {}) => live({ tell: true, ...over });
  const invoked: [string, unknown][] = [];
  let told: unknown;
  const line = () => document.querySelector('[data-part="relay-line"]')?.textContent ?? null;
  beforeEach(() => {
    invoked.splice(0);
    told = { delivered: true };
    window.maws = {
      localMachine: TEST_MACHINE,
      invoke: async (name: string, input: unknown) => {
        invoked.push([name, input]);
        if (name === 'session.events') return { ok: true, value: { events: [], lastSeq: 0, complete: true } };
        if (name === 'session.tellAgent') return await Promise.resolve(told).then((value) => ({ ok: true, value }), (error: Error) => ({ ok: false, error: { code: 'timeout', message: error.message } }));
        return { ok: false, error: { code: 'internal', message: `unexpected ${name}` } };
      },
      on: () => () => {},
    } as unknown as PreloadBridge;
  });
  const tellBox = () => screen.getByLabelText('Message Agent a1') as HTMLTextAreaElement;
  const send = async (text: string) => {
    fireEvent.change(tellBox(), { target: { value: text } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(invoked.filter(([name]) => name === 'session.tellAgent').length).toBeGreaterThan(0));
  };

  it('tells a running background child itself: no parent in the box, the line after a send reading Sent', async () => {
    await mount({ status: withMod(), events: [started('a1', 1)], params: { agentId: 'a1' as AgentId } });
    expect(tellBox().placeholder).toBe('Message Agent a1…');
    expect(screen.queryByLabelText(`Relay via ${TITLE}`)).toBeNull();
    await send('Also check README');
    await waitFor(() => expect(line()).toBe('Sent'));
    expect(invoked.find(([name]) => name === 'session.tellAgent')?.[1]).toMatchObject({ agentId: 'a1', text: 'Also check README' });
    expect(fake.inputs.steer).toEqual([]); // no relay
  });

  it('tells a finished agent, which the engine resumes with the message, and says so', async () => {
    await mount({ status: withMod(), events: [started('a1', 1), finished('a1', 2)], params: { agentId: 'a1' as AgentId } });
    expect(tellBox().disabled).toBe(false);
    await send('One more thing');
    await waitFor(() => expect(line()).toBe('Sent · Agent a1 resumes with it'));
  });

  it('keeps a stopped agent closed', async () => {
    await mount({ status: withMod(), events: [started('a1', 1), finished('a1', 2, { status: 'stopped' })], params: { agentId: 'a1' as AgentId } });
    expect(tellBox().disabled).toBe(true);
    expect(tellBox().placeholder).toBe('This agent was stopped');
  });

  it('holds the box while a tell is out, so no edit is cleared by its answer', async () => {
    let answer: (value: unknown) => void = () => {};
    told = new Promise((resolve) => (answer = resolve));
    await mount({ status: withMod(), events: [started('a1', 1)], params: { agentId: 'a1' as AgentId } });
    await send('first');
    expect(tellBox().disabled).toBe(true);
    await act(async () => answer({ delivered: true }));
    await waitFor(() => expect(line()).toBe('Sent'));
    expect(tellBox().disabled).toBe(false);
  });

  // RW10 G10: the parent is never offered words that are already on their way to the agent
  it('keeps its box while a tell is out, though the session enters Plan meanwhile, and turns to the parent after', async () => {
    let answer: (value: unknown) => void = () => {};
    told = new Promise((resolve) => (answer = resolve));
    await mount({ status: withMod(), events: [started('a1', 1)], params: { agentId: 'a1' as AgentId } });
    await send('first');
    act(() => useSessions.getState().applyStatus({ appSessionId: A, status: withMod({ permissionMode: { requested: 'plan', effective: 'plan', refusal: null } }) }, TEST_MACHINE));
    expect(tellBox().disabled).toBe(true);
    await act(async () => answer({ delivered: true }));
    await waitFor(() => expect(screen.getByLabelText(`Relay via ${TITLE}`)).toBeTruthy());
    expect((screen.getByLabelText(`Relay via ${TITLE}`) as HTMLTextAreaElement).value).toBe('');
  });

  it('says it may have arrived when no answer came, and keeps the words', async () => {
    told = Promise.reject(new Error('mcp_call unanswered after 8 s'));
    (told as Promise<unknown>).catch(() => undefined);
    await mount({ status: withMod(), events: [started('a1', 1)], params: { agentId: 'a1' as AgentId } });
    await send('hello');
    await waitFor(() => expect(line()).toBe('It may have arrived: look here before you send it again'));
    expect(tellBox().value).toBe('hello');
  });

  it('says so over the same words in the parent’s box too, where the session turned to Plan before the answer was lost', async () => {
    let lose: (error: Error) => void = () => {};
    told = new Promise((_, reject) => (lose = reject));
    await mount({ status: withMod(), events: [started('a1', 1)], params: { agentId: 'a1' as AgentId } });
    await send('hello');
    act(() => useSessions.getState().applyStatus({ appSessionId: A, status: withMod({ permissionMode: { requested: 'plan', effective: 'plan', refusal: null } }) }, TEST_MACHINE));
    await act(async () => lose(new Error('mcp_call unanswered after 8 s')));
    const relay = await waitFor(() => screen.getByLabelText(`Relay via ${TITLE}`) as HTMLTextAreaElement);
    expect(relay.value).toBe('hello');
    expect(line()).toBe('It may have arrived: look here before you send it again');
    fireEvent.change(relay, { target: { value: 'hello again' } });
    expect(line()).toBeNull();
  });

  it('says the engine\'s refusal when one comes, and keeps the draft', async () => {
    told = { delivered: false, reason: 'Agent "a1" was stopped and was not resumed.' };
    await mount({ status: withMod(), events: [started('a1', 1)], params: { agentId: 'a1' as AgentId } });
    await send('hello');
    await waitFor(() => expect(line()).toBe('Not sent: Agent "a1" was stopped and was not resumed.'));
    expect(tellBox().value).toBe('hello');
  });

  it('relays through the parent in plan mode', async () => {
    await mount({ status: withMod({ permissionMode: { requested: 'plan', effective: 'plan', refusal: null } }), events: [started('a1', 1)], params: { agentId: 'a1' as AgentId } });
    expect(screen.getByLabelText(`Relay via ${TITLE}`)).toBeTruthy();
  });
});

describe('subagents tool', () => {
  it('open on the lists switches to the agent; on another agent it switches agents and clears the draft', async () => {
    const { handle } = await mount({ events: [started('a1', 1), started('a2', 2)] });
    act(() => subagentsTool.open!(handle, { agentId: 'a1' as AgentId }));
    act(() => handle.setDraft('for a1'));
    act(() => subagentsTool.open!(handle, { agentId: 'a1' as AgentId }));
    expect(handle.snapshot().draft).toBe('for a1'); // the same agent keeps it
    act(() => subagentsTool.open!(handle, { agentId: 'a2' as AgentId }));
    expect(handle.snapshot()).toMatchObject({ view: { kind: 'agent', agentId: 'a2' }, draft: '' });
    act(() => subagentsTool.open!(handle, undefined as unknown as SubagentsParams));
    expect(handle.snapshot().view).toEqual({ kind: 'lists' });
  });

  it('a Done row’s ago keeps advancing on the slow tick after the last live agent ends', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(Date.parse(at(0)));
    await mount({ events: [started('a1', 1)] });
    push([finished('a1', 2, {}, at(1))]);
    expandDone();
    expect(rowsOf('done')[0].line).toBe(REL.now);
    act(() => vi.advanceTimersByTime(90_000));
    expect(rowsOf('done')[0].line).toBe(REL.agoNarrow(1, 'minute'));
  });

  it('a pinned tab passing through no session keeps its view and draft', async () => {
    const { handle, rerender } = await mount({ events: [started('a1', 1)], params: { agentId: 'a1' as AgentId } });
    act(() => handle.setDraft('for A'));
    rerender(<Mounted state={handle} appSessionId={null} />);
    expect(screen.getByText('Open a session to see its subagents')).toBeTruthy();
    rerender(<Mounted state={handle} appSessionId={A} />);
    expect(handle.snapshot()).toMatchObject({ appSessionId: A, view: { kind: 'agent', agentId: 'a1' }, draft: 'for A' });
    expect(document.querySelector('[data-view="agent"]')).not.toBeNull();
  });

  it('a pinned tool follows the shown session: that session’s lists, its view, scroll, draft and open folds reset', async () => {
    const { handle, rerender } = await mount({ events: [started('a1', 1)], params: { agentId: 'a1' as AgentId } });
    act(() => handle.setDraft('for A'));
    act(() => handle.toggleFold('a1' as TaskId));
    expect(handle.snapshot().expandedFolds).toEqual(new Set(['a1']));
    rerender(<Mounted state={handle} appSessionId={B} />);
    expect(document.querySelector('[data-view="agent"]')).toBeNull();
    expect(handle.snapshot()).toMatchObject({ appSessionId: B, view: { kind: 'lists' }, scrollTop: 0, draft: '', expandedFolds: new Set() });
    expect(fake.calls).toContain(`subagents ${B}`);
    expect(fake.calls.filter((c) => c === 'off eventBatch')).toHaveLength(1); // A's watch released
  });
  it('a selection for another session makes a tab still on the old one follow it first, keeping the selection', async () => {
    const { handle, unmount } = await mount({ events: [started('a1', 1)] });
    unmount(); // a pinned tab not shown while another session was
    act(() => subagentsTool.open!(handle, { agentId: 'b1' as AgentId, appSessionId: B }));
    expect(handle.snapshot()).toMatchObject({ appSessionId: B, view: { kind: 'agent', agentId: 'b1' } });
    render(<Mounted state={handle} appSessionId={B} />);
    expect(handle.snapshot().view).toEqual({ kind: 'agent', agentId: 'b1' });
    expect(document.querySelector('[data-view="agent"]')).not.toBeNull();
  });
});

describe('openSubagent', () => {
  beforeEach(() => {
    resetPanelStores();
    registerAgentTools();
  });

  const ref = (over: Partial<SubagentRef>): SubagentRef => ({ taskId: 'a1' as TaskId, agentId: null, toolUseId: 'tu-a1' as ToolUseId, name: 'Survey', glyph: 0, kind: 'agent', subagentType: null, ...over });
  const openedState = () => {
    const tab = panelOf(HOST_A)?.tabs.find((t) => t.toolId === 'subagents');
    return tab ? (instanceOf(tab.id)?.state as SubagentsHandle).snapshot() : null;
  };

  it('opens Subagents on the focused session with the agent selected', () => {
    act(() => agentTranscriptActions.openSubagent(ref({})));
    expect(openedState()).toMatchObject({ appSessionId: HOST_A, view: { kind: 'agent', agentId: 'a1' } });
  });

  it('opens the pending view for the placeholder before subagent.started', () => {
    act(() => agentTranscriptActions.openSubagent(ref({ taskId: 'tu-a1' as TaskId })));
    expect(openedState()?.view).toEqual({ kind: 'pending', toolUseId: 'tu-a1' });
  });

  // E7 (Design §2): the ref opens the run's widget, waiting under `Run not found yet` while no read has brought the run
  // under either of its names.
  it('asks Background work for the run’s widget by the ref’s task id and run id', () => {
    act(() => agentTranscriptActions.openSubagent(ref({ kind: 'workflow', taskId: 'wf' as TaskId, runId: 'wf_run' })));
    const tab = panelOf(HOST_A)?.tabs.find((t) => t.toolId === 'background');
    expect((instanceOf(tab!.id)?.state as BackgroundHandle).snapshot()).toMatchObject({ view: { kind: 'list' }, pendingRun: ['wf', 'wf_run'] });
  });
});
