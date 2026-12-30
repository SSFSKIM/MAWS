// Background tasks (C8b execution document, M3; the UX wave's U8b, M7): what the tool's own state decides: a run's phases
// by the keyboard, a link's run waited on only while a read can still bring it, a placement settled once its task is
// listed, and a terminal session's jobs through its bridge, over the recorded runs. What a run, a stop, the checklist and
// the schedule read as is the model's, the store's and the Tasks tool's suites'; the drawn list and widget are
// e2e/agent-tools.spec.ts's. The stores are the product singletons over the fake agent-work client; C5's sessions store is
// seeded directly.
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { EngineSessionStatus } from '@shared/engine/status';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import type { EventName } from '@shared/ipc/schema';
import type { SubagentEntry, WorkflowRun } from '@shared/ipc/schema/fs';
import { record, status } from '../../../../../../test/support/builders';
import { at, TEST_MACHINE } from '../../../../../../test/support/machine';
import { event, replayed, upTo, workflowRunsOf } from '../../../../../../test/support/agents-events';
import { connectAgentWorkEvents } from '../../../ipc/events';
import * as query from '../../../ipc/query';
import type { PanelToolContext } from '../../../panel/tool';
import { useSessions } from '../../../stores/sessions';
import { applyLaneAState, resetLaneAStore } from '../../../stores/lane-a'; // P5 O9 M5
import { laneAState } from '../../../lane-a/test-support/lane-a-state'; // P5 O9 M5
import { resetLaneAWatches } from '../../../lane-a/watches'; // P5 O9 M5
import type { Job } from 'desk-hub/protocol'; // P5 O9 M5
import { fakeClient, type FakeClient } from '../../../../../../test/support/fake-client'; // P5 O9 M5
import { useSetup } from '../../../sessions/store';
import { setAgentWorkClient } from '../client';
import { fakeAgentWorkClient, type FakeAgentWorkClient } from '../fake-work-client';
import { useTaskGraph } from '../store';
import { STOP_DOUBT_MS } from '../subagents/shared';
import { BackgroundSummary } from './BackgroundSummary';
import { backgroundTool, type BackgroundHandle, type BackgroundParams } from './BackgroundTool';
// E7 start: the Scheduled section
import { useTranscriptStore } from '../../../transcript';
import { cellId } from '../../../transcript/model/keys';
import { pagedSource } from '../../../harness/paged';
import { olderPeer } from '../../../harness/places';
// E7 end
import { QUIET_MS } from '../../../ui/spinner';

const A = at('A') as AppSessionId; // the page holds addresses
const TITLE = 'Fix drag';
const T = '2026-09-29T10:00:00.000Z';

let fake: FakeAgentWorkClient;
const handles: BackgroundHandle[] = [];
let disconnect: (() => void) | null = null;

const live = (over: Partial<EngineSessionStatus> = {}): EngineSessionStatus => ({ ...status('A'), appSessionId: A, launchId: 'journal', taskListId: null, ...over });

function seedSessions(statusOfA: EngineSessionStatus | null, engineSessionId: string | null = 'eng-A'): void {
  useSessions.setState((s) => ({
    records: new Map([[A, record('A', { appId: A, title: { text: TITLE, source: 'user' }, engineSessionId: engineSessionId as SessionId | null })]]),
    engine: statusOfA ? new Map([[A, statusOfA]]) : new Map(),
    digests: new Map(),
    recordsVersion: s.recordsVersion + 1,
    digestsVersion: s.digestsVersion + 1,
  }));
}

function setStatus(next: EngineSessionStatus | null): void {
  act(() =>
    useSessions.setState((s) => {
      const engine = new Map(s.engine);
      if (next) engine.set(A, next);
      else engine.delete(A);
      return { engine };
    }),
  );
}

const openTool = vi.fn();
function Mounted({ state, visible = true }: { state: BackgroundHandle; visible?: boolean }) {
  const session = useSessions((s) => s.records.get(A) ?? null);
  const engine = useSessions((s) => s.engine.get(A) ?? null);
  const ctx: PanelToolContext = { appSessionId: A, session, status: engine, pinned: false, visible, focusRequest: 0, setTitle: () => {}, close: () => {}, openTool, editorHost: { surface: 'panel', tabId: 'background:test' } };
  const Body = backgroundTool.render;
  return (
    <QueryClientProvider client={query.queryClient}>
      <Body state={state} ctx={ctx} />
    </QueryClientProvider>
  );
}

function create(params: BackgroundParams | undefined): BackgroundHandle {
  const handle = backgroundTool.createState({ appSessionId: A, session: useSessions.getState().records.get(A) ?? null, instanceId: 'background:test', params: params as BackgroundParams });
  handles.push(handle);
  return handle;
}

const lastSeqOf = (events: SessionEvent[]) => Math.max(0, ...events.map((e) => e.seq ?? 0));

interface MountOptions {
  status?: EngineSessionStatus | null;
  events?: SessionEvent[];
  sidecars?: SubagentEntry[];
  runs?: WorkflowRun[];
  params?: BackgroundParams;
  engineSessionId?: string | null;
}

async function mount(opts: MountOptions = {}) {
  const engine = opts.status === undefined ? live() : opts.status;
  seedSessions(engine, opts.engineSessionId === undefined ? 'eng-A' : opts.engineSessionId);
  const handle = create(opts.params);
  const view = render(<Mounted state={handle} />);
  await act(async () => {
    if (engine) await fake.answer('events', { events: opts.events ?? [], lastSeq: lastSeqOf(opts.events ?? []), complete: true });
    await fake.answer('subagents', opts.sidecars ?? []);
    await fake.answer('workflows', opts.runs ?? []);
  });
  return { handle, ...view };
}

const push = (events: SessionEvent[]) => act(() => fake.batch(A, events));
const section = (name: string) => document.querySelector<HTMLElement>(`[data-section="${name}"]`);
// the heading's own text: its toggle (E7: the Tasks heading also holds `Open`)
const heading = (name: string) => section(name)?.querySelector('h3 > button')?.textContent;
// The UX wave's U8b (M7): a section folded or unfolded by its heading (Done is folded at first)
const toggleSection = (name: string) => act(() => void fireEvent.click(section(name)!.querySelector('h3 > button')!));
const card = (taskId: string) => document.querySelector<HTMLElement>(`[data-workflow="${taskId}"]`)!;
// The quiet spinner draws nothing for its first half second: a check that none spins fakes the timers from its start
// (`quietClock`) and runs them past that.
const quietClock = () => vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date'] });
const pastQuietDelay = () => act(() => void vi.advanceTimersByTime(QUIET_MS + 100));
const summaryLine = (taskId: string) => card(taskId).querySelector('[data-part="summary"]')?.textContent;
// E7: the run's widget, as shown: the phase options (`<title>|<count>`, the selected one marked `*`) and the agent rows.
const widget = () => document.querySelector<HTMLElement>('[data-view="run"]');
const options = () =>
  Array.from(widget()!.querySelectorAll<HTMLElement>('[role="option"]')).map(
    (o) => `${o.getAttribute('aria-selected') === 'true' ? '*' : ''}${o.querySelector('[data-part="title"]')?.textContent}|${o.querySelector('[data-part="count"]')?.textContent}`,
  );
// a cell's drawn words: a tip's description, hidden (board ticket 815), is not among them
const drawnText = (cell: Element) => {
  const copy = cell.cloneNode(true) as Element;
  copy.querySelectorAll('[hidden]').forEach((hidden) => hidden.remove());
  return copy.textContent;
};
const tableRows = () => Array.from(widget()!.querySelectorAll<HTMLElement>('tbody tr')).map((tr) => Array.from(tr.querySelectorAll('td')).map(drawnText));
const openWidget = (taskId: string) => fireEvent.click(within(card(taskId)).getByRole('button', { name: `Open ${within(card(taskId)).getByRole('heading').textContent}` }));

const workflow = replayed('pass2', 'workflow');
const stopTask = replayed('pass3', 'stop-task');

beforeEach(() => {
  fake = fakeAgentWorkClient();
  setAgentWorkClient(fake.client);
  disconnect = connectAgentWorkEvents(fake.client);
  useTaskGraph.setState({ entries: new Map() });
  query.queryClient.clear();
  openTool.mockClear();
});

afterEach(() => {
  cleanup();
  handles.splice(0).forEach((handle) => backgroundTool.dispose(handle));
  disconnect?.();
  setAgentWorkClient(null);
  vi.useRealTimers();
});

describe('background work', () => {
  it('a phase is chosen by click or ↑/↓ on the phase list; All phases lists every agent', async () => {
    const progress = [
      { type: 'workflow_phase', index: 1, title: 'Solve' },
      { type: 'workflow_phase', index: 2, title: 'Judge' },
      { type: 'workflow_agent', index: 1, label: 'solve:a', phaseIndex: 1, state: 'done', startedAt: Date.parse(T), durationMs: 2_000 },
      { type: 'workflow_agent', index: 2, label: 'judge', phaseIndex: 2, state: 'running', startedAt: Date.parse(T) },
    ];
    const { handle } = await mount({
      events: [
        event('task.started', { taskId: 'wf1', taskType: 'local_workflow', description: 'Judge panel', workflowName: 'demo' }, { seq: 1, at: T }),
        event('workflow.progress', { taskId: 'wf1', workflowName: 'demo', progress }, { seq: 2 }),
      ],
    });
    openWidget('wf1');
    expect(options()).toEqual(['All phases|', 'Solve|1/1', '*Judge|0/1']);
    expect(tableRows().map((cells) => cells[0])).toEqual(['judge']);
    fireEvent.click(within(widget()!).getByRole('option', { name: /All phases/ }));
    expect(tableRows().map((cells) => cells[0])).toEqual(['solve:a', 'judge']);
    const list = within(widget()!).getByRole('listbox', { name: 'Phases' });
    fireEvent.keyDown(list, { key: 'ArrowDown' });
    expect(options()[1]).toBe('*Solve|1/1');
    expect(list.getAttribute('aria-activedescendant')).toBe(within(widget()!).getByRole('option', { name: /Solve/ }).id);
    fireEvent.keyDown(list, { key: 'ArrowUp' });
    fireEvent.keyDown(list, { key: 'ArrowUp' }); // stays at the first
    expect(options()[0]).toBe('*All phases|');
    expect(handle.snapshot().view).toEqual({ kind: 'run', taskId: 'wf1', phase: 'all' });
    // a picked phase a later snapshot no longer has falls back to the default, the active option one that exists
    fireEvent.click(within(widget()!).getByRole('option', { name: /Solve/ }));
    push([event('workflow.progress', { taskId: 'wf1', workflowName: 'demo', progress: progress.filter((row) => ('phaseIndex' in row ? row.phaseIndex : row.index) === 2) }, { seq: 3 })]);
    expect(options()).toEqual(['All phases|', '*Judge|0/1']);
    expect(list.getAttribute('aria-activedescendant')).toBe(within(widget()!).getByRole('option', { name: /Judge/ }).id);
  });

  it('open({ taskId }) on a fresh tab scrolls to the card once the graph shows it', async () => {
    const scrolled: string[] = [];
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
      scrolled.push(this.dataset.taskId ?? '');
    };
    try {
      await mount({ events: [], params: { taskId: 'wayue3on6' } });
      expect(scrolled).toEqual([]);
      push(upTo(workflow, 82));
      expect(scrolled).toEqual(['wayue3on6']);
    } finally {
      HTMLElement.prototype.scrollIntoView = original;
    }
  });

  // Fix round 1 of the word cut (T212): the spinner is a wait, so a run that ends before any progress settles. Its card
  // and its page say it has no phases, and nothing spins once the quiet spinner's delay has passed.
  it('a workflow that ends before any progress shows No phases on its card and page, and no spinner', async () => {
    quietClock();
    await mount({
      events: [
        event('task.started', { taskId: 'wf1', taskType: 'local_workflow', description: 'Judge panel', workflowName: 'demo' }, { seq: 1, at: T }),
        event('task.notification', { taskId: 'wf1', status: 'failed' }, { seq: 2, at: T }),
      ],
    });
    toggleSection('done');
    expect(summaryLine('wf1')).toBe('No phases');
    openWidget('wf1');
    expect(within(widget()!).getByText('No phases')).toBeTruthy();
    pastQuietDelay();
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  // P5 O9 M5: a terminal session driven through its bridge lists the jobs main derives from its transcript, which its
  // watch carries (a snapshot's `jobs`, then each `subagents`); Stop goes to its bridge; no output tail locally.
  describe('a terminal session driven through its bridge', () => {
    const job = (taskId: string, over: Partial<Job> = {}): Job => ({ taskId, kind: 'shell', toolUseId: `toolu_${taskId}`, startedAt: T, description: `run ${taskId}`, command: 'sleep 60', outputFile: `/tmp/${taskId}.output`, status: 'running', ...over });
    const holder = (held: { kind: 'terminal'; pid: number } | { kind: 'none' }) => useSessions.setState((s) => ({ records: new Map([[A, { ...s.records.get(A)!, holder: held }]]) }));
    const install = (given: Parameters<typeof fakeClient>[0]) => {
      bridge = fakeClient({ 'laneA.watch': { watch: 'w1' }, 'laneA.unwatch': null, ...given });
      const { client } = bridge;
      // the preload's bridge over it: bare ids, its events from the local machine
      (window as unknown as { maws: unknown }).maws = { localMachine: client.localMachine, invoke: client.invoke, on: (name: EventName, listener: (payload: unknown) => void) => client.on(name as never, (payload) => listener(payload)) };
    };
    let bridge: FakeClient;
    const plane = (kind: 'snapshot' | 'subagents', jobs: Job[]) =>
      act(() => bridge.event('laneA.plane', { appSessionId: 'A', watch: 'w1', messages: [{ project: '', machine: 'm', session: 'eng-A', kind, sub: 'w1', n: kind === 'snapshot' ? 0 : 1, body: kind === 'snapshot' ? { streaming: [], usage: null, jobs } : { subagents: [], jobs, mcp: [] } }] }));
    const ended = (reason: string) => act(() => bridge.event('laneA.plane', { appSessionId: 'A', watch: 'w1', ended: reason }));
    const row = (taskId: string) => document.querySelector<HTMLElement>(`[data-shell="${taskId}"]`);
    const watched = async () => waitFor(() => expect(bridge.invoked('laneA.watch')).toHaveLength(1));

    beforeEach(() => {
      install({ 'laneA.stopTask': { state: 'done', result: null } });
      seedSessions(null);
      holder({ kind: 'terminal', pid: 4242 });
      applyLaneAState(A, laneAState(A));
    });
    afterEach(() => {
      cleanup();
      resetLaneAWatches();
      resetLaneAStore();
      Reflect.deleteProperty(window, 'maws');
    });

    it('keeps its jobs exited once its holder ends, and forgets running ones whose watch ended unsaid', async () => {
      render(<Mounted state={create(undefined)} />);
      await watched();
      plane('snapshot', [job('bsleep01')]);
      plane('subagents', [job('bsleep01', { status: 'exited' })]);
      ended('the session left the terminal');
      act(() => {
        applyLaneAState(A, null);
        holder({ kind: 'none' });
      });
      toggleSection('done');
      expect(row('bsleep01')!.textContent).toBe('run bsleep01 · ended with the session'); // exited
      expect(within(row('bsleep01')!).queryByRole('button')).toBeNull();
      expect(screen.queryByText('Commands and monitors are known only while this session runs')).toBeNull();

      const opened = bridge.invoked('laneA.watch').length;
      act(() => {
        holder({ kind: 'terminal', pid: 4243 });
        applyLaneAState(A, laneAState(A));
      });
      await waitFor(() => expect(bridge.invoked('laneA.watch').length).toBeGreaterThan(opened));
      plane('snapshot', [job('bsleep01')]);
      ended('the session’s bridge went away');
      act(() => {
        applyLaneAState(A, null);
        holder({ kind: 'none' });
      });
      expect(row('bsleep01')).toBeNull();
      expect(screen.getByText('Commands and monitors are known only while this session runs')).toBeTruthy();
    });

    // A session once run in MAWS keeps its exited engine status after a terminal resumes it: who holds it now decides.
    it('lists the jobs its bridge derives and stops through the bridge, though an exited engine status is kept', async () => {
      act(() => {
        seedSessions(live({ process: 'exited' }));
        holder({ kind: 'terminal', pid: 4242 });
      });
      render(<Mounted state={create(undefined)} />);
      await watched();
      plane('snapshot', [job('bsleep01')]);
      expect(heading('running')).toBe('Running 1');
      expect(within(row('bsleep01')!).queryByRole('button', { name: 'Output' })).toBeNull();
      fireEvent.click(within(row('bsleep01')!).getByRole('button', { name: 'Stop' }));
      await waitFor(() => expect(bridge.invoked('laneA.stopTask')).toEqual([{ appSessionId: 'A', taskId: 'bsleep01' }]));
      expect(fake.inputs.stopTask).toEqual([]); // never the engine's
    });

    // A run's widget follows custody too: the graph MAWS kept from its own run of the session is not live once a terminal
    // drives it, so no lane B Stop workflow is offered, as the list's card offers none.
    it('offers no Stop in a run’s widget once a terminal drives the session', async () => {
      await mount({ events: upTo(stopTask, 229) });
      openWidget('wkmzd07jp');
      expect(within(widget()!).getByRole('button', { name: 'Stop' })).toBeTruthy();
      act(() => holder({ kind: 'terminal', pid: 4242 }));
      expect(within(widget()!).queryByRole('button', { name: 'Stop' })).toBeNull();
      expect(within(widget()!).queryByRole('button', { name: 'stopping…' })).toBeNull();
    });

    // A stop whose outcome is unknown may not have happened: said, and Stop offered again once the transcript has not
    // ended the job within the wait.
    it('says a stop with an unknown outcome may not have stopped, and offers Stop again after the wait', async () => {
      install({ 'laneA.stopTask': { state: 'unknown', why: 'timeout' } });
      render(<Mounted state={create(undefined)} />);
      await watched();
      plane('snapshot', [job('bsleep01')]);
      vi.useFakeTimers({ shouldAdvanceTime: true });
      fireEvent.click(within(row('bsleep01')!).getByRole('button', { name: 'Stop' }));
      await waitFor(() => expect(row('bsleep01')!.textContent).toContain('May not have stopped'));
      expect((within(row('bsleep01')!).getByRole('button', { name: 'stopping…' }) as HTMLButtonElement).disabled).toBe(true);
      await act(async () => vi.advanceTimersByTimeAsync(STOP_DOUBT_MS));
      const stop = within(row('bsleep01')!).getByRole('button', { name: 'Stop' }) as HTMLButtonElement;
      expect(stop.disabled).toBe(false);
      expect(row('bsleep01')!.textContent).toContain('May not have stopped');
      fireEvent.click(stop);
      await waitFor(() => expect(bridge.invoked('laneA.stopTask')).toHaveLength(2));
    });

    // M7 fix round 1: a deep link is placed in the list on screen, which holds the jobs, not the engine's graph.
    it('a deep link to an ended job unfolds Done and selects its row', async () => {
      const state = create(undefined);
      render(<Mounted state={state} />);
      await watched();
      plane('snapshot', [job('bsleep01'), job('bbuild02', { status: 'completed', endedAt: T })]);
      act(() => backgroundTool.open!(state, { taskId: 'bbuild02' }));
      expect(state.snapshot().expanded.has('done')).toBe(true);
      expect(row('bbuild02')?.dataset.selected).toBe('true');
    });
  });

  it('a disk-only ref opens the widget by its run id before the snapshot names the task, and stays on it when the read folds the run', async () => {
    quietClock();
    const [run] = workflowRunsOf();
    const taskId = run.snapshot!.taskId!;
    const { handle } = await mount({ status: null, runs: [{ runId: run.runId, snapshot: null, journal: [] }], params: { taskId, runId: run.runId, view: 'run' } });
    expect(handle.snapshot().view).toMatchObject({ kind: 'run', taskId: run.runId });
    // fix round 2 of the word cut (T212): the read answered with no snapshot and nothing else can bring one to a session not
    // running here, so the page says what is known instead of spinning
    expect(within(widget()!).getByText('No phase data')).toBeTruthy();
    pastQuietDelay();
    expect(within(widget()!).queryByRole('progressbar')).toBeNull();
    act(() => useTaskGraph.getState().applyDisk(A, { runs: [run] })); // the snapshot is read: the node is keyed by its task id now
    expect(widget()?.dataset.run).toBe(taskId);
    expect(options()).toEqual(['All phases|', '*Echo|2/2']);
  });

  it('a link to a run of a session not live here settles once its read fails, and opens the run a later read brings', async () => {
    quietClock();
    const [run] = workflowRunsOf();
    const taskId = run.snapshot!.taskId!;
    seedSessions(null);
    const handle = create({ taskId, runId: run.runId, view: 'run' });
    render(<Mounted state={handle} />);
    await act(async () => {
      await fake.answer('subagents', []);
      await fake.fail('workflows', 'unknown app session: A');
    });
    expect(handle.snapshot().pendingRun).not.toBeNull();
    expect(screen.getByText('Workflow runs unavailable: unknown app session: A')).toBeTruthy();
    pastQuietDelay();
    expect(screen.queryByRole('progressbar', { name: 'Loading run…' })).toBeNull();
    act(() => useTaskGraph.getState().applyDisk(A, { runs: [run], runsError: null }));
    expect(widget()?.dataset.run).toBe(taskId);
  });

  // The word cut's M3 panel (scalpel-3#4): an exited engine's kept status is no session running here, so nothing more
  // can bring the run once the read answered without it.
  it('a link to a run of a session whose engine exited reads Run not found once its read answered without it, in the list and on the page', async () => {
    quietClock();
    const [run] = workflowRunsOf();
    const taskId = run.snapshot!.taskId!;
    const { handle } = await mount({ status: live({ process: 'exited' }), runs: [], params: { taskId, runId: run.runId, view: 'run' } });
    expect(handle.snapshot().pendingRun).not.toBeNull();
    expect(screen.getByText('Run not found')).toBeTruthy();
    pastQuietDelay();
    expect(screen.queryByRole('progressbar', { name: 'Loading run…' })).toBeNull();
    act(() => handle.openRun(run.runId)); // the page on a run the graph does not hold
    expect(within(widget()!).getByText('Run not found')).toBeTruthy();
    pastQuietDelay();
    expect(screen.queryByRole('progressbar', { name: 'Loading run…' })).toBeNull();
  });

  // The word cut's M3 fix wave review: an exited engine's journal is still read once on open, and it can bring the run
  // after the disk read answered without it, so the wait holds until both have settled.
  it('a link to a run of a session whose engine exited waits while its journal is still read, though its disk read answered without it', async () => {
    quietClock();
    seedSessions(live({ process: 'exited' }));
    const handle = create({ taskId: 'wayue3on6', view: 'run' });
    render(<Mounted state={handle} />);
    await act(async () => {
      await fake.answer('subagents', []);
      await fake.answer('workflows', []);
    });
    pastQuietDelay();
    expect(screen.getByRole('progressbar', { name: 'Loading run…' })).toBeTruthy();
    expect(screen.queryByText('Run not found')).toBeNull();
    act(() => handle.openRun('wayue3on6')); // the page on a run the graph does not hold yet
    pastQuietDelay();
    expect(within(widget()!).getByRole('progressbar', { name: 'Loading run…' })).toBeTruthy();
    expect(screen.queryByText('Run not found')).toBeNull();
    const events = upTo(workflow, 82);
    await act(async () => {
      await fake.answer('events', { events, lastSeq: lastSeqOf(events), complete: true });
    });
    expect(widget()?.dataset.run).toBe('wayue3on6');
  });

  // The word cut's M3 panel (scalpel-3#3): a host disconnect clears the engine status and leaves the running node. With
  // its first runs read failed, nothing is left to bring its phases: the list says the read's error once, the card's
  // line waits on nothing, and the page, where nothing else says it, says the error.
  it('a running workflow whose session is no longer live here and whose first runs read failed says the error, and no spinner', async () => {
    quietClock();
    seedSessions(live());
    const handle = create(undefined);
    render(<Mounted state={handle} />);
    await act(async () => {
      await fake.answer('events', { events: [event('task.started', { taskId: 'wf1', taskType: 'local_workflow', description: 'Judge panel', workflowName: 'demo' }, { seq: 1, at: T })], lastSeq: 1, complete: true });
      await fake.answer('subagents', []);
      await fake.fail('workflows', 'the runs folder is unreadable');
    });
    setStatus(null);
    expect(screen.getAllByText('Workflow runs unavailable: the runs folder is unreadable')).toHaveLength(1);
    expect(summaryLine('wf1')).toBe('');
    pastQuietDelay();
    expect(screen.queryByRole('progressbar')).toBeNull();
    openWidget('wf1');
    expect(within(widget()!).getByText('Workflow runs unavailable: the runs folder is unreadable')).toBeTruthy();
    pastQuietDelay();
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  describe('by state', () => {
    const later = (seconds: number) => new Date(Date.parse(T) + seconds * 1000).toISOString();
    const startedTask = (taskId: string, taskType: string, description: string, seq: number, over: Record<string, unknown> = {}) =>
      event('task.started', { taskId, toolUseId: `toolu_${taskId}`, taskType, description, isBackground: true, workflowName: taskType === 'local_workflow' ? 'demo' : null, ...over }, { seq, at: later(seq) });
    const ends = (taskId: string, status: string, n: number) => event('task.notification', { taskId, status }, { seq: 50 + n, at: later(100 + n) });
    const ids = (name: string) => Array.from(section(name)?.querySelectorAll<HTMLElement>('[data-task-id]') ?? []).map((el) => el.dataset.taskId);

    // M7 fix round 1: a task opened before it is listed has its section settled once it is, by where it is listed.
    it('open({ taskId }) of a task not listed yet unfolds Done once it loads ended, and selects it', async () => {
      const { handle } = await mount({ events: [] });
      act(() => backgroundTool.open!(handle, { taskId: 'sh1' }));
      expect(handle.snapshot().expanded.has('done')).toBe(false);
      push([startedTask('sh1', 'local_bash', 'Build the site', 1), ends('sh1', 'completed', 1)]);
      expect(handle.snapshot().expanded.has('done')).toBe(true);
      expect(document.querySelector<HTMLElement>('[data-shell="sh1"]')?.dataset.selected).toBe('true');
      toggleSection('done'); // settled once: the fold is the person's again
      expect(ids('done')).toEqual([]);
    });

    // M9 (M7's deferred Minor): navigation that supersedes a pending placement cancels it, so a later listing of the
    // task it named unfolds nothing.
    it('a placement superseded by a run opened does not unfold Done when its task loads ended', async () => {
      const { handle } = await mount({ events: [] });
      act(() => backgroundTool.open!(handle, { taskId: 'sh1' }));
      act(() => handle.openRun('wf-other'));
      expect(handle.snapshot().placing).toBeNull();
      act(() => handle.back());
      push([startedTask('sh1', 'local_bash', 'Build the site', 1), ends('sh1', 'completed', 1)]);
      expect(handle.snapshot().expanded.has('done')).toBe(false);
      expect(ids('done')).toEqual([]);
    });
  });

  it('a pinned tab follows the shown session: selection, scroll and folds reset (Done folded again), the old watch released', async () => {
    const { handle } = await mount({ events: upTo(workflow, 82), params: { taskId: 'wayue3on6' } });
    expect(handle.snapshot().selected).toBe('wayue3on6');
    act(() => handle.toggle('done'));
    act(() => handle.follow('B' as AppSessionId));
    expect(handle.snapshot()).toMatchObject({ appSessionId: 'B', selected: null, scrollTop: 0 });
    expect([...handle.snapshot().expanded].sort()).toEqual(['running', 'scheduled', 'tasks']);
    expect(fake.calls.filter((c) => c === 'off eventBatch')).toHaveLength(1);
  });

  // P2-A (2026-10-09; the execution document §5.6): an exited status is not live; the summary acquires nothing
  it('the summary of a session whose process exited reads as disk-only, not as live', async () => {
    seedSessions(live({ process: 'exited' }));
    render(<BackgroundSummary appSessionId={A} open={vi.fn()} />);
    const text = () => document.querySelector<HTMLElement>('[data-summary="background"]')!.textContent;
    expect(text()).toContain('Commands and monitors are known only while this session runs');
    expect(text()).not.toContain('Nothing running');
  });

  // P4 (the sitting's candidate 3): main refuses the runs read until it has registered the session, which a new chat's
  // start does a moment after the section asks; while the session starts that answer reads Starting…, muted
  describe('while the session starts', () => {
    afterEach(() => useSetup.setState({ invoking: new Set(), phases: new Map() }));
    const summary = () => document.querySelector<HTMLElement>('[data-summary="background"]')!;
    const unregistered = () => useSessions.setState((s) => ({ records: new Map(), engine: new Map(), digests: new Map(), recordsVersion: s.recordsVersion + 1 }));

    it('the runs read’s refusal reads Starting…, not the refusal in the danger colour, through the setup and the launch', async () => {
      unregistered();
      useSetup.setState({ invoking: new Set([A]) }); // a new chat's first send: C10's start in flight, nothing registered
      render(<BackgroundSummary appSessionId={A} open={vi.fn()} />);
      await act(async () => {
        await fake.answer('subagents', []);
        await fake.fail('workflows', 'unknown app session: A');
      });
      expect(summary().textContent).toContain('Starting…');
      expect(summary().textContent).not.toContain('unknown app session');
      expect(summary().querySelector('.text-danger')).toBeNull();
      act(() => useSetup.setState({ invoking: new Set() }));
      setStatus(live({ process: 'initializing' })); // the engine launching it
      expect(summary().textContent).toContain('Starting…');
      expect(summary().querySelector('.text-danger')).toBeNull();
      setStatus(live()); // ready: the graph's counts
      expect(summary().textContent).toContain('Nothing running');
    });

    it('the runs are read again once the session is registered, so a start that ends exited says nothing stale', async () => {
      unregistered();
      useSetup.setState({ invoking: new Set([A]) });
      render(<BackgroundSummary appSessionId={A} open={vi.fn()} />);
      await act(async () => {
        await fake.answer('subagents', []);
        await fake.fail('workflows', 'unknown app session: A');
      });
      act(() => seedSessions(null)); // main registered the record
      expect(fake.pending('workflows')).toBe(1);
      act(() => useSetup.setState({ invoking: new Set() }));
      setStatus(live({ process: 'exited' })); // the start failed into exited
      await act(() => fake.answer('workflows', workflowRunsOf()));
      expect(summary().textContent).toContain('1 workflow run on disk');
      expect(summary().textContent).not.toContain('unknown app session');
    });
  });
});

describe('scheduled jobs', () => {
  const CRON = replayed('pass3', 'e7-cron');
  const callOf = (prompt: string) => CRON.find((e) => e.kind === 'tool.use' && e.toolName === 'CronCreate' && (e.input as { prompt?: string }).prompt === prompt) as Extract<SessionEvent, { kind: 'tool.use' }>;
  const ONE_SHOT = callOf('E7 one-shot');
  const scheduled = () =>
    Array.from(section('scheduled')?.querySelectorAll<HTMLElement>('[data-scheduled]') ?? []).map((row) => ({
      id: row.dataset.scheduled,
      kind: row.querySelector('[data-part="kind"]')?.textContent,
      link: row.querySelector('button')?.getAttribute('aria-label') ?? null, // the word cut (T222): a glyph named by the words
    }));

  afterEach(() => {
    for (const key of Object.keys(useTranscriptStore.getState().entries)) useTranscriptStore.getState().drop(key);
  });

  // The long-transcript window: a long session not running here opens on its newest window, which holds none of the
  // turn that scheduled its job; the answer's `cronHistory` lists it anyway, and its creating turn opens through the
  // pages back to it (a jump into history).
  it('a long session opened on its newest window lists the job an older page created, and opens its creating turn there', async () => {
    const now = Date.parse(ONE_SHOT.at) + 1; // before the one-shot's fire in any zone
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);
    onTestFinished(olderPeer()); // RW10: which is walked back to it; one that serves places answers with it (transcript/far/go.test.ts)
    const history = CRON.filter((e) => (e.seq ?? 0) < 384); // turns 1 to 5: the one-shot made in 1, the tick deleted in 5
    const source = pagedSource(A, history, 0, { soft: 1, hard: 1024 * 1024 }, TEST_MACHINE); // one turn a page
    await act(() => useTranscriptStore.getState().attach(A, source));
    const seen = () => useTranscriptStore.getState().entries[A]!.state.seen;
    expect(seen().has(ONE_SHOT.id)).toBe(false); // the open: the newest window, without the turn that made the job
    expect(seen().size).toBeLessThan(history.length / 2);
    await mount({ status: null, engineSessionId: ONE_SHOT.sessionId });
    await waitFor(() => expect(heading('scheduled')).toBe('Scheduled 1'));
    expect(scheduled().map(({ id, kind, link }) => ({ id, kind, link }))).toEqual([{ id: '8d1a2582', kind: 'one-shot · session-only', link: 'Open creating turn' }]);
    fireEvent.click(within(document.querySelector<HTMLElement>('[data-scheduled="8d1a2582"]')!).getByRole('button', { name: 'Open creating turn' }));
    await waitFor(() => expect(useTranscriptStore.getState().entries[A]!.jump?.focus).toBe(cellId.tool(ONE_SHOT.toolUseId)));
    expect(seen().has(ONE_SHOT.id)).toBe(true); // the pages back to its turn are in
    expect(scheduled().map(({ id }) => id)).toEqual(['8d1a2582']); // and the list is the same
  });
});
