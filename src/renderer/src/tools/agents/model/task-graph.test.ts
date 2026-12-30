import { describe, expect, it } from 'vitest';
import type { AgentId, TaskId, ToolUseId } from '@shared/graph/ids';
import type { SessionEvent } from '@shared/graph/events';
import { after, event, replayed, sidecarsOf, upTo, workflowRunsOf } from '../../../../../../test/support/agents-events';
import { loadEngineJournal } from '../../../../../../test/support/fixtures';
import { journalToEvents } from '../../../transcript/dev/journal';
import {
  agentRows,
  applySnapshot,
  applyTaskEvents,
  emptyGraph,
  jobRef,
  markExited,
  mergeRuns,
  mergeSidecars,
  outcomeSummary,
  rowSecondLine,
  shells,
  workflows,
  type TaskGraph,
} from './task-graph';

const id = (s: string) => s as TaskId;
const graphOf = (events: SessionEvent[], base: TaskGraph = emptyGraph()) => applyTaskEvents(base, events);
const node = (graph: TaskGraph, taskId: string) => {
  const found = graph.tasks.get(id(taskId));
  if (!found) throw new Error(`no node ${taskId}`);
  return found;
};
const iso = (ms: number) => new Date(ms).toISOString();

describe('task graph', () => {
  describe('pass1/subagent', () => {
    const events = replayed('pass1', 'subagent');
    const ONE = 'ad286defbc77bc090';
    const TWO = 'ae75ba6ce5d866acc';

    it('creates both agents from subagent.started with startedAt and isBackground, usage from progress', () => {
      const graph = graphOf(upTo(events, 296));
      expect([...graph.tasks.keys()]).toEqual([ONE, TWO]);
      const one = node(graph, ONE);
      expect(one).toMatchObject({ kind: 'agent', taskType: 'local_agent', status: 'running', startedAt: '2026-09-28T09:22:09.332Z', isBackground: true });
      expect(one.toolUseId).toBe('toolu_01CYiK6ncgQLFUQ2iqC1b4oB');
      expect(one.usage).toEqual({ totalTokens: 10899, toolUses: 1, durationMs: 1436 });
      expect(one.lastToolName).toBe('Read');
      expect(one).toMatchObject({ description: 'Read and report one.txt content', activity: 'Reading one.txt' }); // progress never overwrites the description
      expect(one.agent).toMatchObject({ subagentType: 'general-purpose', spawnDepth: 1, parentAgentId: null });
      expect(node(graph, TWO).startedAt).toBe('2026-09-28T09:22:10.298Z');
      expect(graph.byToolUse.get('toolu_01A8AmiXuRTeJwjQEsaPE2DM' as ToolUseId)).toBe(TWO);
      expect(one.provenance).toEqual({ wire: true, disk: false, snapshot: true }); // the snapshot at 171 named it first
    });

    it('ends both completed with the notification outputFile and endedAt from task.updated.endTime', () => {
      const graph = graphOf(events);
      const one = node(graph, ONE);
      expect(one.status).toBe('completed');
      expect(one.summary).toBe('ONE');
      expect(one.outputFile).toBe('/private/tmp/claude-501/-private-tmp-maws-probe-WmHZ2j/9a1d4262-0b43-46ad-acb9-5982f31d209c/tasks/ad286defbc77bc090.output');
      expect(one.endedAt).toBe(iso(1790587332116));
      expect(node(graph, TWO)).toMatchObject({ status: 'completed', summary: 'TWO', endedAt: iso(1790587332989) });
    });
  });

  it('pass2/per-task-stop-workflow-off: the snapshot at 77 removes nothing, killed reads stopped at 78, the notification confirms it', () => {
    const events = replayed('pass2', 'per-task-stop-workflow-off');
    const at77 = graphOf(upTo(events, 77));
    expect(node(at77, 'w98jm1qvu').status).toBe('running');
    const at78 = graphOf(after(upTo(events, 78), 77), at77);
    expect(node(at78, 'w98jm1qvu')).toMatchObject({ status: 'stopped', endedAt: iso(1790589810346) });
    const at79 = graphOf(after(upTo(events, 79), 78), at78);
    expect(node(at79, 'w98jm1qvu')).toMatchObject({ status: 'stopped', summary: 'One slow agent' });
    expect(node(at79, 'w98jm1qvu').outputFile).toMatch(/w98jm1qvu\.output$/);
  });

  describe('pass3/nested-agents (R5: live nesting through the issuing tool.use)', () => {
    const events = replayed('pass3', 'nested-agents');
    const OUTER = 'a38d4aebfaea9f6b1';
    const INNER = 'a425e926e506edeb1';

    it('nests the inner agent under the outer one from the wire alone', () => {
      const graph = graphOf(upTo(events, 112));
      expect(graph.issuer.get('toolu_012rAuJDibGrcgfnNbY8TGbL' as ToolUseId)).toBe(OUTER);
      expect(node(graph, INNER).agent).toMatchObject({ parentAgentId: OUTER, spawnDepth: 2 });
      expect(node(graph, OUTER).agent?.parentAgentId).toBeNull();
    });
  });

  describe('pass3/relay-to-child', () => {
    const events = replayed('pass3', 'relay-to-child');
    const WALKER = 'accea5ba03e220b64';

    it('treats a second subagent.started of a finished agent as a restart (the agent-stopped resume)', () => {
      const finished = graphOf(upTo(events, 547));
      expect(node(finished, WALKER)).toMatchObject({ status: 'completed', isBackground: false, toolUseId: 'toolu_01Rcv6NNoLrUG3EZtboMbtQz' });
      const usage = node(finished, WALKER).usage;
      const resumed = graphOf(after(upTo(events, 548), 547), finished);
      const walker = node(resumed, WALKER);
      expect(walker).toMatchObject({ status: 'running', stopping: false, endedAt: null, isBackground: true, toolUseId: 'toolu_01LhBx8vFkJpnjJqTP5YyNyn', startedAt: '2026-09-29T15:49:21.222Z' });
      expect(walker.usage).toBe(usage);
      expect(resumed.byToolUse.get('toolu_01LhBx8vFkJpnjJqTP5YyNyn' as ToolUseId)).toBe(WALKER);
      expect(resumed.byToolUse.get('toolu_01Rcv6NNoLrUG3EZtboMbtQz' as ToolUseId)).toBe(WALKER);
      expect(node(graphOf(events), WALKER).status).toBe('completed');
    });

    it('lists a shell only while it is in the background (every long foreground Bash registers a local_bash task)', () => {
      const graph = graphOf(upTo(events, 271));
      expect(node(graph, 'b5tgmqpyq')).toMatchObject({ kind: 'shell', isBackground: false, status: 'running' });
      expect(shells(graph)).toEqual([]);
      const backgrounded = applyTaskEvents(graph, [event('task.updated', { taskId: 'b5tgmqpyq', patch: { isBackground: true } }, { seq: 272 })]);
      expect(shells(backgrounded).map((n) => n.taskId)).toEqual(['b5tgmqpyq']);
    });
  });

  describe('the background shell’s output path', () => {
    const events = replayed('pass2', 'per-task-stop-on');

    it('keeps a job in the conversation that reported it, even after a new status in the app tab', () => {
      const taskId = id('build');
      const start = event('task.started', { taskId, toolUseId: 'first', sessionId: 'before' });
      const tasks = [{ taskId, taskType: 'local_bash', description: 'build', ambient: false }];
      const listed = applySnapshot(emptyGraph(), tasks, start.sessionId);
      expect(node(listed, taskId).conversation).toBe('before');
      const again = applySnapshot(graphOf([start], listed), tasks, event('tasks.snapshot', { sessionId: 'after' }).sessionId);
      expect(node(again, taskId)).toMatchObject({ conversation: 'before', toolUseId: 'first' });
      const next = graphOf([event('task.started', { taskId, sessionId: 'after' })], again);
      expect(node(next, taskId)).toMatchObject({ conversation: 'after', toolUseId: null });
    });

    it('binds a snapshot-only job to its own result, and ignores the same id reported by a different conversation', () => {
      const started = event('tasks.snapshot', { tasks: [{ taskId: 'build', taskType: 'local_bash', description: 'make', ambient: false }] });
      const result = event('tool.result', { agentId: 'child', toolUseId: 'first', structured: { backgroundTaskId: 'build' }, content: 'Output is being written to: /tmp/first' });
      const earlier = graphOf([started, result]);
      const ref = { of: { conversation: 'sess-1' }, agent: 'child', item: { is: 'job', taskId: 'build', toolUseId: 'first' } };
      expect(jobRef(node(earlier, 'build'))).toEqual(ref);
      const later = graphOf([event('tool.result', { sessionId: 'other', toolUseId: 'later', structured: { backgroundTaskId: 'build' }, content: 'Output is being written to: /tmp/later' })], earlier);
      expect(jobRef(node(later, 'build'))).toEqual(ref);
      expect(node(later, 'build').outputFile).toBe('/tmp/first');
    });

    it('a listing without the start can learn the call from the matching end, but not a later unrelated result', () => {
      const listed = applySnapshot(emptyGraph(), [{ taskId: id('build'), taskType: 'local_bash', description: 'build', ambient: false }]);
      const end = event('task.notification', { taskId: 'build', toolUseId: 'original', outputFile: '/tmp/file' });
      const other = event('task.notification', { taskId: 'build', sessionId: 'other', toolUseId: 'next', outputFile: '/tmp/next' });
      const done = node(graphOf([end, other], listed), 'build');
      expect(jobRef(done)).toEqual({ of: { conversation: 'sess-1' }, item: { is: 'job', taskId: 'build', toolUseId: 'original' } });
      expect(done.outputFile).toBe('/tmp/file');
    });

    it('comes from the Bash result text at seq 44 and equals the notification’s outputFile at 71, character for character', () => {
      const at44 = graphOf(upTo(events, 44));
      const notification = events.find((e) => e.seq === 71 && e.kind === 'task.notification');
      expect(notification?.kind === 'task.notification' && notification.outputFile).toBeTruthy();
      const parsed = node(at44, 'b53no4rmo').outputFile;
      expect(parsed).toBe(notification?.kind === 'task.notification' ? notification.outputFile : null);
      expect(node(at44, 'b53no4rmo').status).toBe('running');
      expect(shells(at44).map((n) => n.taskId)).toEqual(['b53no4rmo']);
    });
  });

  // P3-F L258: a task is tied to the call that started it by its tool-use id (pass3/p2-to-human-steer-cancel-disk,
  // engine 2.1.295: the Bash call toolu_01RiHi… at seq 45, its `task_started` local_bash naming it at seq 57). A command
  // Monitor runs as a `local_bash` task (the engine's source; no recorded Monitor frame yet), so the start named by a
  // `Monitor` call is a monitor whichever arrives first, and a Bash call's stays a shell.
  describe('the task a call started (P3-F L258)', () => {
    const monitorCall = (seq: number) => event('tool.use', { toolName: 'Monitor', toolUseId: 'toolu_mon', input: { command: 'tail -F /tmp/run.log', description: 'failures' } }, { seq });
    const started = (seq: number) => event('task.started', { taskId: 'bmon1', toolUseId: 'toolu_mon', taskType: 'local_bash', description: 'failures' }, { seq });

    it('a Monitor call that arrives after its task’s start turns the shell into a monitor', () => {
      const shell = graphOf([started(1)]);
      expect(node(shell, 'bmon1').kind).toBe('shell');
      expect(node(applyTaskEvents(shell, [monitorCall(2)]), 'bmon1').kind).toBe('monitor');
    });
  });

  it('process.exited (the parent’s) marks the running nodes exited and leaves the ended ones', () => {
    const events = replayed('pass1', 'subagent');
    const graph = graphOf(upTo(events, 340)); // one agent completed, the other running
    const exited = applyTaskEvents(graph, [event('process.exited', {}, { seq: 341, at: '2026-09-28T09:30:00.000Z' })]);
    expect(node(exited, 'ae75ba6ce5d866acc')).toMatchObject({ status: 'exited', endedAt: '2026-09-28T09:30:00.000Z' });
    expect(node(exited, 'ad286defbc77bc090').status).toBe('completed');
    expect(markExited(exited, '2026-09-28T09:31:00.000Z')).toBe(exited);
    const child = applyTaskEvents(graph, [event('process.exited', { agentId: 'ae75ba6ce5d866acc' }, { seq: 341 })]);
    expect(child).toBe(graph);
  });

  describe('the disk half', () => {
    it('mergeSidecars fills model on the wire nodes, adds a disk node as unknown and a stoppedByUser one as stopped', () => {
      const wire = graphOf(upTo(replayed('pass1', 'subagent'), 172)); // only the first agent started on the wire
      const [one, two] = sidecarsOf('subagent-sidecars');
      const stopped = { ...two, agentId: 'aStoppedByUser1' as AgentId, meta: { ...two.meta!, description: 'Stopped one', stoppedByUser: true } };
      const graph = mergeSidecars(wire, [one, two, stopped]);
      expect(node(graph, one.agentId)).toMatchObject({ status: 'running', startedAt: '2026-09-28T09:22:09.332Z' });
      expect(node(graph, one.agentId).agent).toMatchObject({ model: 'haiku', spawnDepth: 1, transcript: { path: one.transcriptPath, size: 100, mtimeMs: 1_790_000_000_000 } });
      expect(node(graph, one.agentId).provenance).toEqual({ wire: true, disk: true, snapshot: true });
      expect(node(graph, two.agentId)).toMatchObject({ kind: 'agent', status: 'unknown', startedAt: null, isBackground: null, description: 'Read and report two.txt content' });
      expect(node(graph, two.agentId).provenance).toEqual({ wire: false, disk: true, snapshot: false });
      expect(node(graph, 'aStoppedByUser1')).toMatchObject({ status: 'stopped' });
      expect(node(graph, 'aStoppedByUser1').agent?.stoppedByUser).toBe(true);
      expect(agentRows(graph, 'disk').map((r) => r.taskId)).toEqual([two.agentId]);
      expect(mergeSidecars(graph, [one, two, stopped])).toBe(graph);
    });

    it('mergeRuns matches the run to the wire node by snapshot.taskId and takes its status', () => {
      const events = replayed('pass2', 'workflow');
      const running = graphOf(upTo(events, 82));
      const [run] = workflowRunsOf();
      const merged = mergeRuns(running, [run]);
      expect([...merged.tasks.keys()]).toEqual(['wayue3on6']);
      const wf = node(merged, 'wayue3on6');
      expect(wf.workflow).toMatchObject({ runId: 'wf_7cacbb2d-902', snapshot: run.snapshot });
      expect(wf.status).toBe('running'); // a wire node keeps its wire status
      expect(wf.provenance.disk).toBe(true);
      expect(node(mergeRuns(graphOf(events), [run]), 'wayue3on6').status).toBe('completed');
      const disk = mergeRuns(emptyGraph(), [run]);
      expect(node(disk, 'wayue3on6')).toMatchObject({ kind: 'workflow', status: 'completed', startedAt: null, description: 'Two echo agents in one phase' });
      expect(node(disk, 'wayue3on6').workflow).toMatchObject({ workflowName: 'maws-probe', runId: 'wf_7cacbb2d-902', progress: run.snapshot?.workflowProgress });
      expect(mergeRuns(disk, [run])).toBe(disk);
    });

    it('a run first read before its snapshot folds into the task-id node once the snapshot names it: one card, not a phantom', () => {
      const snapshotOf = (status: string) => ({ runId: 'wf_run1', taskId: 'wtask1', status, workflowName: 'demo', summary: 'Demo run' });
      const wire = graphOf([event('task.started', { taskId: 'wtask1', taskType: 'local_workflow', description: 'Demo run', workflowName: 'demo' })]);
      const early = mergeRuns(wire, [{ runId: 'wf_run1', snapshot: null, journal: [] }]);
      const read = mergeRuns(early, [{ runId: 'wf_run1', snapshot: snapshotOf('running'), journal: [] }]);
      expect(workflows(read).map((n) => n.taskId)).toEqual(['wtask1']);
      expect(node(read, 'wtask1')).toMatchObject({ status: 'running', provenance: { wire: true, disk: true } });
      expect(node(read, 'wtask1').workflow?.runId).toBe('wf_run1');
      expect(mergeRuns(read, [{ runId: 'wf_run1', snapshot: read.tasks.get(id('wtask1'))!.workflow!.snapshot, journal: [] }])).toBe(read);

      const diskOnly = mergeRuns(mergeRuns(emptyGraph(), [{ runId: 'wf_run1', snapshot: null, journal: [] }]), [{ runId: 'wf_run1', snapshot: snapshotOf('completed'), journal: [] }]);
      expect([...diskOnly.tasks.keys()]).toEqual(['wtask1']); // re-keyed under the task id, so a later start fills it
      expect(node(diskOnly, 'wtask1')).toMatchObject({ status: 'completed', description: 'Demo run' });
    });
  });

  describe('a row’s second line (controller, open item 13)', () => {
    const events = replayed('pass1', 'subagent');

    it('leaves out an end that only repeats the name, and says the first words of the report where there is one', () => {
      const done = node(graphOf(events), 'ad286defbc77bc090');
      const of = (summary: string, report: string | null = null) => outcomeSummary({ ...done, summary, report });
      for (const bare of ['Agent "Measure (the "GPU")" finished', 'Agent "Read one" completed', 'Agent "Read one" was stopped by user', 'Agent "Read one" was stopped by Claude', 'Agent "Read one" is waiting on its own background work', 'Successfully stopped task: a1b2c3 (Read one (again))', 'Successfully stopped task: a1b2c3']) {
        expect(of(bare), bare).toBeNull();
        expect(of(bare, '\nBoth files agree.\nDetails follow.'), bare).toBe('Both files agree.');
      }
      expect(of('Agent "Read one" failed: the file is gone')).toBe('the file is gone');
      expect(of('Agent "Read one" finished three files and left two')).toBe('Agent "Read one" finished three files and left two');
    });

    it('takes the last words an agent’s end carried as its report', () => {
      const AGENT = 'ad286defbc77bc090';
      const end = events.find((e) => e.kind === 'subagent.finished' && (e.taskId as string) === AGENT) ?? events.find((e) => e.kind === 'task.notification' && (e.taskId as string) === AGENT)!;
      const bare = { ...end, summary: 'Agent "Read and report one.txt content" finished' } as SessionEvent;
      const carrier = { ...end, kind: 'user.message', agentId: null, origin: 'task-notification', content: 'x', arrival: [{ class: 'task', taskId: AGENT, toolUseId: null, runId: null, outcome: 'completed', summary: 'Agent "Read and report one.txt content" finished', durationMs: null, outputFile: null, detail: 'It says ONE.' }] } as unknown as SessionEvent;
      const before = events.filter((e) => e !== end);
      expect(outcomeSummary(node(graphOf([...before.filter((e) => !(e.kind === 'task.notification' && (e.taskId as string) === AGENT)), bare, carrier]), AGENT))).toBe('It says ONE.');
      // a second event telling the same end in fewer words takes none away
      expect(outcomeSummary(node(graphOf([...events, bare]), AGENT))).toBe('ONE');
    });

    it('says nothing of an earlier report while the agent runs again', () => {
      const AGENT = 'ad286defbc77bc090';
      const ended = graphOf(events);
      const reported = { ...node(ended, AGENT), report: 'Both files agree.' };
      const start = events.find((e) => e.kind === 'subagent.started' && (e.taskId as string) === AGENT)!;
      const again = node(graphOf([start], { ...ended, tasks: new Map(ended.tasks).set(id(AGENT), reported) }), AGENT);
      expect(again).toMatchObject({ status: 'running', report: null });
      expect(outcomeSummary({ ...again, summary: null, report: 'Both files agree.' })).toBeNull();
    });

    // Debt wave 4 (C8b live acceptance, owner's hands 4): a background agent that hands its report back through
    // `SubagentHandback` ends with a `task_notification.summary` that only points at the report. The three frames are
    // recorded (C8b's live run, journal adckoc4i seq 160, 207 and 364: the start, the peer message carrying the
    // report, the notification), replayed through C3's normaliser.
    it('shows a handed-back agent’s report, not the engine’s pointer to it, as its outcome', () => {
      const recorded = journalToEvents(loadEngineJournal('handback-pointer'));
      const AGENT = 'a6a89722837fede78';
      const graph = graphOf(recorded);
      const done = node(graph, AGENT);
      expect(done.status).toBe('completed');
      expect(done.summary).toMatch(/^This agent's report was delivered to you as a message from "a6a89722837fede78"/);
      expect(outcomeSummary(done)).toBe('Files under /private/tmp/maws-c8b-live-4xJWci/maws/mockups (47 files total):');
      expect(rowSecondLine(done)).toBe(outcomeSummary(done));
      expect(done.report?.split('\n')[2]).toBe('**Root level (8 files):**'); // the report's two-space indent removed
      // Before the report reaches the parent, or when none came, the pointer is no outcome.
      const unreported = node(graphOf(recorded.filter((e) => e.kind !== 'user.message')), AGENT);
      expect(outcomeSummary(unreported)).toBeNull();
      expect(rowSecondLine(unreported)).not.toMatch(/report was delivered/);
      // The same markup in a human's message (a pasted or quoted hand-back) is no report.
      const quoted = recorded.map((e) => (e.kind === 'user.message' ? { ...e, origin: 'human' } : e));
      expect(node(graphOf(quoted), AGENT).report).toBeNull();
      // An ordinary summary is the outcome as sent.
      expect(outcomeSummary(node(graphOf(events), 'ad286defbc77bc090'))).toBe('ONE');
    });
  });

  describe('agentRows: the agents known only from disk', () => {
    it('nests in On disk over the nested sidecars, and a parent unknown to the graph makes an orphan', () => {
      const graph = mergeSidecars(emptyGraph(), sidecarsOf('pass3/nested-agents-sidecars'));
      expect(agentRows(graph, 'disk')).toEqual([
        { taskId: 'a38d4aebfaea9f6b1', depth: 0, parentTaskId: null, orphan: false },
        { taskId: 'a425e926e506edeb1', depth: 1, parentTaskId: 'a38d4aebfaea9f6b1', orphan: false },
      ]);
      const [, inner] = sidecarsOf('pass3/nested-agents-sidecars');
      expect(agentRows(mergeSidecars(emptyGraph(), [inner]), 'disk')).toEqual([{ taskId: 'a425e926e506edeb1', depth: 0, parentTaskId: 'a38d4aebfaea9f6b1', orphan: true }]);
    });
  });
});
