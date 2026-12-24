// DC3's fake machine, as the words rig's pictures meet it: a recorded session (`words-shots.rig.ts` hands one in, with
// rows of its own appended for some scenes) replayed by the fake machine's own DX4 producer (`SessionDepth`, desk-hub's
// `session.ts`), with DC5's DX3 double standing for the hub's relay. `FakeMachine` itself speaks DX2 to a hub, which the
// rig has none of, so this drives the producer without the network. The double answers a `diff` request itself, numbered
// on the subscription, so the producer's subscription messages are renumbered by the double (`sendSub`) and the double
// is handed the recording's diff to answer with, as the producer's `diff` would.
//
// It answers what the page asks as the machine does: older `rows`, `output` from the recording's `tasks/`, a `read` on its
// subscription, a `stop` (`unknown-task` for a job its index does not hold as running, else the job turned `stopped` and
// `done`) and a `command` (refused, or queued with its `op` start and end, the end at the turn's end when one runs, and a
// rename written to the log as `titled`), each RPC's nonce once, a retry answered from its ledger.
import { Commands, opMessages, producerAtLeast, refusalMessage, SessionDepth, type CommandPlan, type Producer, type Recording, type Step } from 'desk-hub/fake-machine';
import type { Rpc, RpcOutcome, SessionMessage } from 'desk-hub/protocol';
import type { HubDouble } from '../test/double/hub-double';

export class FakeMachineReplay {
  readonly recording: Recording;
  readonly depth: SessionDepth;
  /** How many steps of the timeline have been applied. */
  played = 0;
  /** The bridge's route check and each command's outcome (`commands.ts`). */
  private readonly commands: Commands;
  /** Commands queued while the main turn runs, finished when it ends (H-queue). */
  private readonly queuedCommands: Array<{ nonce: string; plan: Extract<CommandPlan, { ok: true }> }> = [];
  private readonly producer: Producer;
  /** Each stop's and command's outcome by nonce: a retry is answered from here and never runs anything twice. */
  private readonly ledger = new Map<string, RpcOutcome>();
  private cursor = 0;
  private readonly timer: ReturnType<typeof setInterval>;

  constructor(
    private readonly hub: HubDouble,
    readonly where: { project: string; machine: string },
    options: { recording: Recording; producer: Producer },
  ) {
    this.recording = options.recording;
    this.producer = options.producer;
    this.depth = new SessionDepth(this.recording.session, this.recording, (message) => this.relay(message), where, true, 'main', this.producer);
    this.commands = new Commands(undefined, undefined, producerAtLeast(this.producer, 'm1'));
    this.hub.diffs.set(this.recording.session, { base: 'main', text: this.depth.diffText });
    this.timer = setInterval(() => this.poll(), 5);
  }

  get session(): string {
    return this.recording.session;
  }

  stop(): void {
    clearInterval(this.timer);
  }

  /** The session's presence as its machine reports it (DX4 `presence`, outside any subscription). */
  sendPresence(): void {
    const { project, machine } = this.where;
    this.hub.sendSession(project, { project, machine, session: this.session, kind: 'presence', sub: null, n: null, body: this.depth.presenceBody() });
  }

  /** Applies the next `count` steps of the timeline. */
  step(count = 1): void {
    for (let i = 0; i < count && this.played < this.recording.steps.length; i++) this.apply(this.recording.steps[this.played++]);
  }

  /** The subscriptions the machine serves, by scope. */
  subscriptions(agentId: string | null = null): number {
    return this.hub.subscriptions(this.where.project).filter((s) => s.session === this.session && s.agentId === agentId && this.depth.holds(s.sub)).length;
  }

  /** What the hub relays: a subscription's messages in the order the producer sent them, numbered by the double. */
  private relay(message: SessionMessage): void {
    if (message.sub === null) return this.hub.sendSession(this.where.project, message);
    if (!this.hub.subscriptions(this.where.project).some((s) => s.sub === message.sub)) return;
    this.hub.sendSub(this.where.project, message.sub, message.kind as never, message.body as never);
  }

  private apply(step: Step): void {
    const running = this.depth.mainTurn;
    this.depth.apply(step);
    if (step.k === 'presence') this.sendPresence();
    if (running !== null && this.depth.mainTurn === null) for (const { nonce, plan } of this.queuedCommands.splice(0)) void this.finishCommand(nonce, plan);
  }

  /** A command the double forwarded, answered as the machine answers it (the module's header). */
  private command(rpc: Rpc<'command'>): void {
    const { project, machine } = this.where;
    if (this.hub.rpcState(project, rpc.nonce) !== 'forwarded') return;
    const known = this.ledger.get(rpc.nonce);
    if (known) return this.hub.answerRpc(project, rpc.nonce, known);
    const failed = (code: 'bad-shape' | 'unsupported' | 'failed', message: string): RpcOutcome => ({ state: 'failed', error: { code, message } });
    let plan: CommandPlan | null = null;
    let outcome: RpcOutcome;
    if (!producerAtLeast(this.producer, 'm0')) outcome = failed('bad-shape', 'no RPC "command"');
    else if (!this.depth.capabilities?.ops.includes('command')) outcome = failed('unsupported', "the session's bridge takes no commands: its plugin loaded before the update");
    else {
      plan = this.commands.plan(rpc.args.name, rpc.args.args ?? '', this.session, machine, this.depth.catalog);
      outcome = plan.ok ? { state: 'done', result: { queued: true, route: plan.route, id: plan.id } } : failed('failed', refusalMessage(plan));
    }
    this.ledger.set(rpc.nonce, outcome);
    this.hub.answerRpc(project, rpc.nonce, outcome);
    if (!plan?.ok) return;
    this.hub.sendSession(project, opMessages(this.where, this.session, rpc.nonce, plan).start);
    if (this.depth.mainTurn !== null) this.queuedCommands.push({ nonce: rpc.nonce, plan });
    else void this.finishCommand(rpc.nonce, plan);
  }

  private async finishCommand(nonce: string, plan: Extract<CommandPlan, { ok: true }>): Promise<void> {
    const { project, machine } = this.where;
    this.hub.sendSession(project, opMessages(this.where, this.session, nonce, plan).end);
    this.depth.commandCatalog(plan.name);
    const { title } = plan.outcome;
    if (title !== undefined) await this.hub.append(project, { writer: `${machine}/${this.session}`, kind: 'titled', session: this.session, title });
  }

  /** A stop the double forwarded (one it failed at once, offline or stale, never reaches a machine). */
  private stopJob(rpc: Rpc<'stop'>): void {
    const { project } = this.where;
    if (this.hub.rpcState(project, rpc.nonce) !== 'forwarded') return;
    let outcome = this.ledger.get(rpc.nonce);
    if (!outcome) {
      const { taskId } = rpc.args;
      outcome =
        this.depth.stopJob(taskId)
          ? { state: 'done', result: { taskId } }
          : { state: 'failed', error: { code: 'unknown-task', message: `${taskId} is not a running job of ${this.session}` } };
      this.ledger.set(rpc.nonce, outcome);
    }
    this.hub.answerRpc(project, rpc.nonce, outcome);
  }

  private poll(): void {
    while (this.cursor < this.hub.up.length) {
      const { project, frame } = this.hub.up[this.cursor++];
      if (project !== this.where.project) continue;
      if (frame.t === 'subscribe' && frame.session === this.session) void this.depth.subscribe(frame.sub, frame.agentId);
      else if (frame.t === 'unsubscribe') this.depth.end(frame.sub, 'unsubscribed');
      else if (frame.t === 'rows') this.depth.page(frame.sub, frame.before, frame.limit);
      else if (frame.t === 'rpc' && frame.rpc.rpc === 'stop' && frame.rpc.args.session === this.session) this.stopJob(frame.rpc);
      else if (frame.t === 'rpc' && frame.rpc.rpc === 'command' && frame.rpc.args.session === this.session) this.command(frame.rpc);
      else if (frame.t === 'read') this.depth.read(frame.sub, frame.id, frame.what);
      else if (frame.t === 'output') this.depth.output(frame.sub, frame.taskId, frame.tail);
    }
  }
}
