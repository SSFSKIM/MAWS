// The background agents of a process that wait on work of their own: an agent whose turn is over while a command, a
// monitor or an agent it started goes on is started again by the engine when that ends. The engine calls it `completed`
// and takes it off its list of running tasks, so this keeps it, and the session's status lists it still
// (`backgroundTasks[].waiting`): what protects a process with work, and what shows it, read that list. Pure: the status
// tracker (session-status.ts) feeds it the task frames.
//
// What says that an agent waits, on the wire:
// - `waiting_task_ids` beside the tasks of a `background_tasks_changed` (2.1.346 on), which replaces what the last one
//   said: a listing with none has no agent waiting.
// - `waiting_on_agents` on the `task_notification` of an agent that waits for ones it started. Nothing says that this is
//   over but the agent's next start or end, so it counts only while another agent is alive: one that runs, or one that
//   waits by one of the other two. Agents that wait only on agents hold nobody, so two of them cannot hold each other.
// - For an engine that never sent the first: a command or a monitor is still listed as started by an agent that
//   completed. An agent still listed so says nothing: its starter may be over, and is told nothing of it.
// An agent that failed or was stopped waits on nothing, whatever a listing said before.
import type { TaskId } from '@shared/graph/ids';
import type { EngineSessionStatus } from '@shared/engine/status';

type Task = EngineSessionStatus['backgroundTasks'][number];
type Frame = Record<string, unknown>;
const AGENT = 'local_agent';
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length > 0) : []);

export class WaitingAgents {
  private readonly known = new Map<string, Task>(); // every background agent heard of
  private named: string[] = []; // the last listing's
  private says = false; // a listing of this process named one: the engine tells
  private readonly onAgents = new Set<string>();
  private readonly completed = new Set<string>();

  /** A listing of the running tasks, and what it says beside them. */
  listing(tasks: readonly Task[], waiting: unknown): void {
    this.named = strings(waiting);
    this.says ||= this.named.length > 0;
    for (const task of tasks) if (task.taskType === AGENT) this.known.set(task.taskId, task);
  }

  /** A `task_started`, `task_updated` or `task_notification`; whether who waits may have changed. */
  observe(frame: Frame): boolean {
    const id = typeof frame.task_id === 'string' ? frame.task_id : null;
    if (id === null) return false;
    if (frame.subtype === 'task_started') {
      if (frame.task_type !== AGENT) return false;
      const parent = typeof frame.parent_task_id === 'string' && frame.parent_task_id.length > 0 ? { parentTaskId: frame.parent_task_id as TaskId } : {};
      this.known.set(id, { taskId: id as TaskId, taskType: AGENT, description: String(frame.description ?? ''), ambient: false, ...this.known.get(id), ...parent });
      return this.forget(id);
    }
    const patch = frame.patch as { status?: unknown } | undefined;
    const status = frame.subtype === 'task_updated' ? patch?.status : frame.status;
    if (!this.known.has(id) || typeof status !== 'string') return false;
    if (status !== 'completed') return status === 'running' ? false : this.forget(id);
    this.completed.add(id);
    if (frame.subtype === 'task_notification') {
      if (frame.waiting_on_agents === true) this.onAgents.add(id);
      else this.onAgents.delete(id);
    }
    return true;
  }

  private forget(id: string): boolean {
    this.named = this.named.filter((other) => other !== id);
    this.onAgents.delete(id);
    this.completed.delete(id);
    return true;
  }

  /** The agents that wait, beside the tasks that run. */
  among(running: readonly Task[]): Task[] {
    const listed = new Set<string>(running.map((t) => t.taskId));
    const waits = new Set(this.named);
    const agent = (t: Task) => t.taskType === AGENT || this.known.has(t.taskId); // a Stop's list calls an agent something else
    if (!this.says) {
      for (const t of running) if (!agent(t) && !t.ambient && t.parentTaskId !== undefined && this.completed.has(t.parentTaskId)) waits.add(t.parentTaskId);
    }
    if (this.onAgents.size > 0 && (waits.size > 0 || running.some(agent))) for (const id of this.onAgents) waits.add(id);
    return [...waits].filter((id) => !listed.has(id)).map((id) => ({ taskId: id as TaskId, taskType: AGENT, description: '', ambient: false, ...this.known.get(id), waiting: true as const }));
  }
}
