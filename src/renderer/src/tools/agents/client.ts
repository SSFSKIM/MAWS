// The agent-work client (C8b execution document, Interfaces *The agent-work client*): the one object through which the
// agent tools and their stores reach X2. Its disk half (the engine store's sidecars, workflow runs, task lists and
// spills with their change events), its command half (the relay's steer, Stop: P5 O9 M4, through the session's controls
// port) and its wire half (`session.events` and `session.eventBatch`, the only wire inputs of the task-graph store and
// the relay store). The product uses the
// validated bridge; the `#panel` harness and the tests install a fake with `setAgentWorkClient`. C6's `ipcSource` is
// not behind this seam: the drill-in mounts it as it is (K2). E7: its files half reads and watches a session's project
// files through X2 `files.*` (the durable cron file, Design §7), never writing one.
import type { AgentId, AppSessionId, MessageUuid, TaskId } from '@shared/graph/ids';
import type { SessionEvent } from '@shared/graph/events';
import type { CommandName, CommandResult, EventPayload, MawsBridge } from '@shared/ipc/schema';
import type { FsReadSpillInput, FsReadSpillOutput, SubagentEntry, WorkflowRun } from '@shared/ipc/schema/fs';
import type { FilesChanged, FilesReadInput, FilesReadOutput } from '@shared/ipc/schema/files'; // E7
import type { PersistedTask } from '@shared/wire/store';
import { ipc } from '../../ipc/client';
import { IpcCommandError } from '../../ipc/query';
import { untilKnown } from '../../lane-b/late-outcome'; // RW6
import { machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { eventsOf, listenToLaunch, openLaunch, readEarlier, type LaunchPlace, type LaunchReader } from '../../lane-b/open-launch'; // RW5
import { readSince } from '../../lane-b/launch-reads'; // RW10 G13
import { stopSessionTask } from '../../session/controls/controls-for'; // P5 O9 M4

export interface AgentWorkClient {
  subagents(appSessionId: AppSessionId): Promise<SubagentEntry[]>;
  workflows(appSessionId: AppSessionId): Promise<WorkflowRun[]>;
  // P5 O6 M4: a list id names no machine; the session's names it. P5 O7 M8: and the session whose list it is, which a
  // remote read must name (the endpoint's `task-list` rule); null when none is known
  tasks(machine: MachineRef, listId: string, appSessionId: AppSessionId | null): Promise<PersistedTask[]>;
  readSpill(machine: MachineRef, input: FsReadSpillInput): Promise<FsReadSpillOutput>; // P5 O6 M4: the machine whose disk holds it
  // The launch's events after a row, up to and with row `lastSeq`. RW5: or the launch as it was opened (lane-b/open-launch.ts),
  // its long texts cut, with the launch they are of (`launchId`) and `lastSeq` null, for a row's later events can follow it.
  // RW10 G13: `covers` false: not all that was asked for is in it.
  events(appSessionId: AppSessionId, afterSeq: number | null): Promise<{ events: SessionEvent[]; lastSeq: number | null; launchId?: string; covers?: false }>;
  // RW10 G13: has the launch told to its readers back to a place, opened anew where what is held can't be gone on from.
  // False where that can't be had now, or what came back doesn't reach there; its events from the place's row on, where its
  // host has no opening to tell
  backTo(appSessionId: AppSessionId, place: LaunchPlace): Promise<boolean | { events: SessionEvent[] }>;
  agentEvents(appSessionId: AppSessionId, agentId: AgentId): Promise<SessionEvent[]>; // fs.agentEvents: a child's transcript so far, following it (later events on session.eventBatch); debt wave 4, the relay's receipt
  unfollowAgent(appSessionId: AppSessionId, agentId: AgentId): Promise<void>; // fs.unfollow for that child only: releases the follow agentEvents started
  steer(appSessionId: AppSessionId, content: string, priority: 'next'): Promise<{ messageUuid: MessageUuid }>; // the relay never sends 'now'
  stopTask(appSessionId: AppSessionId, taskId: TaskId): Promise<void>; // bounded, 8 s
  // what one session does, or every session (null: the harness's), as any reader of a launch hears it (RW5: lane-b/open-launch.ts);
  // perf-under-load M3: a batch of another session is dropped unvalidated
  onSession(appSessionId: AppSessionId | null, reader: LaunchReader): () => void;
  onSubagentsChanged(listener: (payload: EventPayload<'fs.subagentsChanged'>) => void): () => void;
  onWorkflowChanged(listener: (payload: EventPayload<'fs.workflowChanged'>) => void): () => void;
  onTasksChanged(listener: (payload: EventPayload<'fs.tasksChanged'>) => void): () => void;
  // E7 start: a session's own files (confined by main to its directories); a refusal or a missing file throws main's
  // message (`not found: <path>` for a missing one)
  readFile(input: FilesReadInput): Promise<FilesReadOutput>;
  watchDir(appSessionId: AppSessionId, path: string): Promise<void>;
  unwatchDir(appSessionId: AppSessionId, path: string): Promise<void>;
  onFilesChanged(listener: (payload: FilesChanged) => void): () => void;
  listRoots(appSessionId: AppSessionId): Promise<string[]>; // the session's roots that resolve now (files.list with no path)
  // E7 end
}

const valueOf = <N extends CommandName>(result: CommandResult<N>) => {
  if (!result.ok) throw new IpcCommandError(result.error);
  return result.value;
};

function createAgentWorkClient(bridge: MawsBridge): AgentWorkClient {
  return {
    subagents: async (appSessionId) => valueOf(await bridge.invoke('fs.subagents', { appSessionId })).agents,
    workflows: async (appSessionId) => valueOf(await bridge.invoke('fs.workflows', { appSessionId })).runs,
    tasks: async (machine, listId, appSessionId) => valueOf(await bridge.invoke('fs.tasks', { listId, ...(appSessionId !== null && { appSessionId }) }, { machine })).tasks,
    readSpill: async (machine, input) => valueOf(await bridge.invoke('fs.readSpill', input, { machine })),
    async events(appSessionId, afterSeq) {
      // main holds another machine's; what came since a row of one of this Mac's is less than the launch
      if (afterSeq === null || machineOf(appSessionId) !== bridge.localMachine) {
        let opened: { events: SessionEvent[]; launchId: string } | null = null;
        if (await openLaunch(bridge, appSessionId, (launch) => (opened = { events: eventsOf(launch), launchId: launch.part === undefined ? launch.of.launchId : launch.part.launchId })) && opened !== null) return { ...(opened as { events: SessionEvent[]; launchId: string }), lastSeq: null };
      }
      const read = await readSince(bridge, appSessionId, afterSeq);
      if (read.is !== 'read') throw new Error(read.is === 'failed' ? read.why : 'the session’s launch is gone');
      const { events, lastSeq, covers } = read.answer;
      return { events, lastSeq, ...(!covers && { covers: false as const }) };
    },
    async backTo(appSessionId, { seq, idx }) {
      const read = () => readEarlier(bridge, appSessionId, ({ from }) => from.seq < seq || (from.seq === seq && from.idx <= idx));
      try {
        if ((await read()) !== 'gone') return true;
        if (await openLaunch(bridge, appSessionId, () => {})) return (await read()) !== 'gone';
      } catch {
        return false;
      }
      const from = Number.isSafeInteger(seq) && seq > 0 ? seq : null;
      const since = await readSince(bridge, appSessionId, from === null ? null : from - 1);
      // the place's own row says that it is that launch from there on
      return since.is === 'read' && since.answer.covers && (from === null || since.answer.events.some((event) => event.seq === from)) && { events: since.answer.events };
    },
    agentEvents: async (appSessionId, agentId) => valueOf(await bridge.invoke('fs.agentEvents', { appSessionId, agentId })).events,
    unfollowAgent: async (appSessionId, agentId) => valueOf(await bridge.invoke('fs.unfollow', { appSessionId, agentId })),
    steer: async (appSessionId, content, priority) => valueOf(await untilKnown(bridge, await bridge.invoke('session.steer', { appSessionId, content, priority }))),
    stopTask: async (appSessionId, taskId) => {
      const stopped = await stopSessionTask(appSessionId, taskId, bridge);
      if (stopped.state === 'refused') throw new Error(stopped.message);
    },
    onSession: (appSessionId, reader) => listenToLaunch(bridge, appSessionId === null ? {} : { appSessionId }, reader),
    onSubagentsChanged: (listener) => bridge.on('fs.subagentsChanged', listener),
    onWorkflowChanged: (listener) => bridge.on('fs.workflowChanged', listener),
    onTasksChanged: (listener) => bridge.on('fs.tasksChanged', listener),
    // E7 start
    readFile: async (input) => valueOf(await bridge.invoke('files.read', input)),
    watchDir: async (appSessionId, path) => valueOf(await bridge.invoke('files.watch', { appSessionId, path })),
    unwatchDir: async (appSessionId, path) => valueOf(await bridge.invoke('files.unwatch', { appSessionId, path })),
    onFilesChanged: (listener) => bridge.on('files.changed', listener),
    listRoots: async (appSessionId) => valueOf(await bridge.invoke('files.list', { appSessionId })).entries.map((entry) => entry.path),
    // E7 end
  };
}

let product: AgentWorkClient | null = null;
let installed: AgentWorkClient | null = null;

// The harness installs its fake here; null restores the bridge's. The product never calls it.
export function setAgentWorkClient(client: AgentWorkClient | null): void {
  installed = client;
}

export function agentWorkClient(): AgentWorkClient {
  return installed ?? (product ??= createAgentWorkClient(ipc));
}
