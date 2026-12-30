// The plugin CLI runner (E8 execution document, Interfaces "The runner"; D-1 to D-5, D-15): the engine host runs the
// engine's own `claude plugin …` (the binary the launcher resolves, so the owner's choice in Settings › Engine applies)
// in a process it owns, never writing the config home itself. The child gets the whole captured login-shell environment
// (a private marketplace's clone needs SSH_AUTH_SOCK and the shell's PATH; CLAUDE_CONFIG_DIR travels in it as it does to
// the engine) less the nesting variables (inside a Claude Code session the CLI ignores `--accept-command`), plus the
// updater off and a dumb terminal; its cwd is the operation's directory, where project and local scope write.
// Reads run freely and answer the whole output; mutations are serialised in one queue and run as operations: a receipt
// `{ opId }` at once, then `started`, the CLI's `output` lines, `reloading` and `done`, with `plugins.changed` as soon as
// the CLI has ended. A child runs in its own process group, which the runner owns until the group is empty: at
// CLI_TIMEOUT_MS, on `cancel`, on `stop` (the host stopping), when its output passes OUTPUT_LIMIT_BYTES (or one line
// LINE_LIMIT_BYTES) and when the CLI exits on its own leaving a member behind, the group gets SIGTERM and, at the grace,
// SIGKILL, and the run ends only once no member remains, so a clone or helper the CLI started dies with it even after
// the CLI itself exited. A mutation names the binary its sheet showed; one the probe no longer resolves to fails without
// spawning. A cancel or stop that arrives while an operation is still resolving the binary or capturing the environment
// completes it `cancelled` without spawning; after `stop` nothing new runs.
// UX wave U11g (docs/doperpowers/plans/2026-11-14-ux-wave-U11g-custom-connector.md, §C): a custom add (`mcp-add` with an
// entry) carries its value slots, and what leaves the runner for it is held to the rule about values: no line of its
// stdout is emitted, a line of its stderr only whole and only when it holds no slot's content (so its latest event, the
// replay, holds only such lines; the line is tested as the CLI wrote it, before trimming, and the engine's read-back
// error is dropped the same way, R10), its outcome is cli-result's custom branch, and a spawn's or a thrown error's message is
// forwarded or logged only when it holds none. A mutation may name a check (`PreRunCheck`, R3) that the runner awaits
// inside its queue, after `started` and before anything is spawned.
import { spawn as nodeSpawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import type { PluginsOperationEvent, PluginsOutcome } from '@shared/ipc/schema/plugins';
import { ADD_JSON_STDIN_VERSION, addJsonLine, configureLine, holdsValueSlot, isMcpAction, isMcpEntryAdd, mcpCommandLine, mcpStdinOf, mcpValueSlotsOf, PLUGINS_SCOPES, runnerCommandLine, type McpAction, type McpActionInputs, type PluginsAction, type PluginsActionInputs, type RunnerAction, type RunnerActionInputs } from '@shared/plugins/cli';
import type { BinaryCheck } from '../binary-info';
import { compareVersions } from '../engine-compat';
import { CONFIGURATION_UNREAD, configureOutcome, mcpOutcome, mutationOutcome, resultOf, SPAWN_WITHHELD, tooOldForEntry, withheldLine, type CliRun } from './cli-result';
import { RELOADING_ACTIONS, reloadAfter, SETTLE_MS, type ReloadTarget } from './reload-after';

export { SETTLE_MS };
export const CLI_TIMEOUT_MS = 600_000;
export const KILL_GRACE_MS = 5_000;
// The host stopping (the app's quit through `engine.shutdown`): SIGKILL sooner, so the whole stop fits main's 5 s quit
// bound (src/main/lifecycle/quit-guard.ts SHUTDOWN_BOUND_MS) with REAP_GIVE_UP_MS and a poll to spare.
export const SHUTDOWN_KILL_GRACE_MS = 2_000;
const REAP_POLL_MS = 50; // how often a stopping group is probed for remaining members
const REAP_GIVE_UP_MS = 1_000; // after SIGKILL, how long a member that still answers the probe is waited for
// The output a CLI run retains (stdout and stderr together; the largest legitimate answer, `--available` on an empty
// home, is about 1.5 MB) and the longest line a mutation's progress reader holds before its newline.
export const OUTPUT_LIMIT_BYTES = 8 * 1024 * 1024;
export const LINE_LIMIT_BYTES = 64 * 1024;

// MAWS's and the engine's nesting variables: the CLI must not think it runs inside a Claude Code session or Electron.
const DROPPED = ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SSE_PORT', 'ELECTRON_RUN_AS_NODE', 'ELECTRON_RENDERER_URL', 'NODE_OPTIONS'];

export function pluginsEnvironment(captured: Record<string, string>): Record<string, string> {
  const env = { ...captured };
  for (const key of DROPPED) delete env[key];
  env.DISABLE_AUTOUPDATER = '1';
  env.TERM = 'dumb';
  return env;
}

export interface Timers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}
const realTimers: Timers = { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout) };

export interface PluginsRunnerDeps {
  binary(): Promise<BinaryCheck>; // the launcher's probe: the real path of the engine a launch would run
  captureEnv(): Promise<Record<string, string>>; // the host's captured login-shell environment
  reloadTargets(): ReloadTarget[]; // the sessions whose process is ready now
  emit(event: PluginsOperationEvent): void;
  changed(): void;
  spawn?: typeof nodeSpawn;
  timers?: Timers;
}

type Failed = Extract<PluginsOutcome, { ok: false }>;
type Failure = Failed['error']['code'];
// `fromError`: the message is a system error's own (a spawn that threw or failed), which can quote an argument
type Ended = { run: CliRun } | { refused: Failed } | { failed: Failure; message: string; fromError?: true };
type Stream = 'stdout' | 'stderr';
// UX wave U11g (R3): a mutation's check before its run, answering the refusal that ends the operation, or null
export type PreRunCheck = () => Promise<Failed | null>;
// why the runner stopped a group: the first three end the run with FAILED_WORDS, `overflow` with output_overflow, and
// `leftover` (members left after the CLI's own exit) keeps the CLI's result
type StopReason = 'timeout' | 'cancelled' | 'stopped' | 'overflow' | 'leftover';

interface Operation {
  opId: string;
  action: RunnerAction; // P4-AGG M4: the MCP verbs too
  input: RunnerActionInputs[RunnerAction];
  argv: string[];
  cwd: string;
  target: string;
  binary: string; // the engine binary the sheet named: the probe's real path when the owner confirmed
  state: 'queued' | 'running' | 'ended';
  config?: { stage?: string; before(): Promise<void> };
  abort: 'cancelled' | 'stopped' | null; // asked while running, whether or not its CLI was spawned yet
  group: OwnedGroup | null; // while its CLI's process group is owned
  latest: PluginsOperationEvent | null; // E10: its last event, which a connecting client is sent again (null while queued)
  values: readonly string[] | null; // UX wave U11g: a custom add's value slots, under the rule about values; null for every other operation
  check: PreRunCheck | null; // UX wave U11g
  stdin: string | null; // a custom add's entry, which its CLI reads there and nowhere else
  read: ((run: CliRun) => PluginsOutcome) | null; // what its output comes to, where it isn't a verb's of `PLUGINS_ACTIONS`
  told: ((outcome: PluginsOutcome) => void) | null; // RW10 G11: `one`'s, which hears the outcome alone
}

const FAILED_WORDS = { timeout: `the CLI was still running after ${CLI_TIMEOUT_MS / 60_000} minutes and was stopped`, cancelled: 'cancelled before the CLI finished', stopped: 'stopped with the engine host' } as const;

// One spawned CLI and its process group. `stop` sends SIGTERM to the group, SIGKILL at the grace, and resolves once the
// leader has been reaped and no member of the group remains (or REAP_GIVE_UP_MS after SIGKILL); it is idempotent.
class OwnedGroup {
  reason: StopReason | null = null;
  private leaderExited = false;
  private gone: Promise<void> | null = null;
  private readonly handles = new Set<unknown>(); // every timer a stop scheduled
  private killTimer: unknown = null; // the pending SIGKILL, until it is sent
  private killDue = Infinity; // when it is due (Date.now() in ms)
  private finish: () => void = () => {}; // resolves `gone`, once a stop began

  constructor(
    private readonly child: ChildProcess,
    private readonly timers: Timers,
  ) {
    child.once('exit', () => (this.leaderExited = true));
  }

  // A later stop with a shorter grace (the host stopping during a cancel or a timeout) advances the pending SIGKILL to
  // its own deadline, the give-up following it; the first stop's reason, and so the operation's outcome, stays.
  stop(reason: StopReason, graceMs: number): Promise<void> {
    if (this.gone) {
      this.advanceKill(graceMs);
      return this.gone;
    }
    this.reason = reason;
    this.signal('SIGTERM');
    this.gone = new Promise<void>((resolve) => {
      const finish = () => {
        for (const handle of this.handles) this.timers.clearTimeout(handle);
        this.handles.clear();
        this.killTimer = null;
        resolve();
      };
      this.finish = finish;
      this.scheduleKill(graceMs);
      const poll = () => (this.hasMembers() ? this.later(poll, REAP_POLL_MS) : finish());
      poll();
    });
    return this.gone;
  }

  private later(fn: () => void, ms: number): unknown {
    const handle = this.timers.setTimeout(fn, ms);
    this.handles.add(handle);
    return handle;
  }

  private scheduleKill(graceMs: number): void {
    this.killDue = Date.now() + graceMs;
    this.killTimer = this.later(() => {
      this.killTimer = null;
      this.signal('SIGKILL');
      this.later(() => this.finish(), REAP_GIVE_UP_MS);
    }, graceMs);
  }

  private advanceKill(graceMs: number): void {
    if (this.killTimer === null || Date.now() + graceMs >= this.killDue) return; // already sent, settled, or sooner
    this.timers.clearTimeout(this.killTimer);
    this.handles.delete(this.killTimer);
    this.scheduleKill(graceMs);
  }

  private signal(sig: NodeJS.Signals): void {
    try {
      if (this.child.pid !== undefined) process.kill(-this.child.pid, sig); // the group: the CLI and whatever it started
    } catch {
      try {
        this.child.kill(sig);
      } catch {
        // the leader is gone too
      }
    }
  }

  // Whether the group still holds a process: the unreaped leader, or any member it started.
  hasMembers(): boolean {
    if (this.child.pid === undefined) return false; // never spawned
    if (!this.leaderExited) return true; // an unreaped leader still holds the group
    try {
      process.kill(-this.child.pid, 0);
      return true;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'EPERM';
    }
  }
}

export class PluginsRunner {
  private readonly spawn: typeof nodeSpawn;
  private readonly timers: Timers;
  private readonly operations = new Map<string, Operation>(); // queued or running
  private readonly groups = new Set<OwnedGroup>(); // every process group a read or a mutation still owns
  private reads = 0; // reads from their entry to their end: their preparation (the probe, the directory, the environment) and their CLI
  private closed = false; // `stop` ran: nothing new runs
  private queue: Promise<void> = Promise.resolve();
  private readonly idleListeners = new Set<() => void>(); // E10
  private readonly busyListeners = new Set<() => void>(); // P5 Decision Log 124: the supervisor's quiet

  constructor(private readonly deps: PluginsRunnerDeps) {
    this.spawn = deps.spawn ?? nodeSpawn;
    this.timers = deps.timers ?? realTimers;
  }

  // A read: the CLI's whole output, whatever its exit code; rejects when the CLI could not run. Held from its entry, so
  // its preparation, which may be a login-shell capture, counts as work. `until` ends it, as a cancel does an operation.
  async read(args: readonly string[], cwd: string, until?: AbortSignal): Promise<CliRun> {
    this.hold(() => (this.reads += 1));
    try {
      const ended = await this.exec(args, cwd, null, null, until);
      if (!('run' in ended)) throw new Error('failed' in ended ? ended.message : ended.refused.error.message);
      return ended.run;
    } finally {
      this.reads -= 1;
      this.settledOne();
    }
  }

  // Queued behind the running mutation; the receipt answers before any of its events. `check`, when given, runs in the
  // queue immediately before the CLI would.
  async start<A extends RunnerAction>(action: A, input: RunnerActionInputs[A], cwd: string, binary: string, check?: PreRunCheck): Promise<{ opId: string }> {
    if (this.closed) throw new Error('the engine host is stopping: no plugin operation starts');
    const argv = runnerCommandLine(action, input);
    const i = input as { plugin?: string; source?: string; name?: string };
    const mcp = isMcpAction(action) ? (input as McpActionInputs[McpAction]) : null;
    const values = mcp !== null && isMcpEntryAdd(mcp) ? mcpValueSlotsOf(mcp) : null;
    const op: Operation = { opId: randomUUID(), action, input, argv, cwd, target: i.plugin ?? i.source ?? i.name ?? '', binary, state: 'queued', abort: null, group: null, latest: null, values, check: check ?? null, stdin: mcp === null ? null : mcpStdinOf(mcp), read: null, told: null };
    this.hold(() => this.operations.set(op.opId, op));
    this.queue = this.queue
      .then(() => new Promise<void>((resolve) => this.timers.setTimeout(resolve, 0))) // after the receipt's answer is posted
      .then(() => this.run(op))
      .catch((error: unknown) => console.warn(`[engine-host] plugins ${op.action} failed: ${this.withheld(op, error instanceof Error ? error.message : String(error), 'its message repeats a header or variable value and is withheld')}`));
    return { opId: op.opId };
  }

  /**
   * RW10 G11: one mutation in the same queue for a list from another machine: its outcome is its caller's alone. No event
   * says it, since what the CLI prints there is told to nobody, and no session is reloaded after it (`reloadAll` does that
   * once for a whole list). `ref` hears the operation's id at once, for a cancel.
   */
  async one<A extends PluginsAction>(action: A, input: PluginsActionInputs[A], cwd: string, binary: string, check: PreRunCheck, ref: (opId: string) => void): Promise<PluginsOutcome> {
    return this.quietly({ action, input: input as RunnerActionInputs[A], argv: runnerCommandLine(action, input as RunnerActionInputs[A]), cwd, binary, check, stdin: null, read: null }, ref);
  }

  /** RW10 G11: a plugin's own options set, as `one` runs its own; they go on standard input, and nothing Claude Code says of them is told. */
  async configure(plugin: string, values: Readonly<Record<string, string>>, cwd: string, binary: string, check: PreRunCheck, ref: (opId: string) => void): Promise<PluginsOutcome> {
    return this.quietly({ action: 'update', input: { plugin }, argv: configureLine(plugin), cwd, binary, check, stdin: JSON.stringify(values), read: configureOutcome }, ref);
  }

  /** RW10 G11: one of the person's connectors taken away, or given whole: `json` goes on standard input, and nothing Claude Code says of it is told. */
  async mcp(name: string, json: string | null, cwd: string, binary: string, check: PreRunCheck, ref: (opId: string) => void): Promise<PluginsOutcome> {
    const [action, argv] = json === null ? (['mcp-remove', mcpCommandLine('mcp-remove', { name, scope: 'user' })] as const) : (['mcp-add', addJsonLine({ name, scope: 'user' }, '-')] as const);
    return this.quietly({ action, input: { name, scope: 'user' }, argv, cwd, binary, check, stdin: json, read: ({ code, stderr }) => (code === 0 ? { ok: true, result: {} } : { ok: false, error: { code: 'cli_failed', message: stderr, failureCode: null, shownCommand: null } }) }, ref);
  }

  /** RW10 G11 P5: /config in the mutation queue. Nothing it prints goes to events or replay. */
  async config(line: string, cwd: string, binary: string, before: () => Promise<void>, stage: string | undefined, ref: (opId: string) => void): Promise<string | null> {
    let text: string | null = null;
    let halted: unknown;
    const config = { ...(stage && { stage }), before: async () => {
      try { await before(); } catch (error) { halted = error; throw error; }
    } };
    await this.quietly({ action: 'update', input: { plugin: '' }, argv: ['-p', line, '--no-session-persistence'], cwd, binary, check: null, stdin: null, config,
      read: ({ stdout, code }) => { if (code === 0) text = stdout; return { ok: true, result: {} }; } }, ref);
    if (halted !== undefined) throw halted;
    return text;
  }

  private quietly(given: Pick<Operation, 'config' | 'action' | 'input' | 'argv' | 'cwd' | 'binary' | 'check' | 'stdin' | 'read'>, ref: (opId: string) => void): Promise<PluginsOutcome> {
    if (this.closed) return Promise.reject(new Error('the engine host is stopping: no plugin operation starts'));
    return new Promise((told) => {
      const op: Operation = { ...given, opId: randomUUID(), target: '', state: 'queued', abort: null, group: null, latest: null, values: null, told };
      this.hold(() => this.operations.set(op.opId, op));
      ref(op.opId);
      this.queue = this.queue.then(() => this.run(op)).catch(() => this.finish(op, { ok: false, error: { code: 'no_result', message: 'the run failed', failureCode: null, shownCommand: null } }));
    });
  }

  /** RW10 G11: every ready session's plugins reloaded once, some seconds from now; nobody waits for it. */
  reloadAll(cwd: string): void {
    void reloadAfter({ action: 'marketplace-update', scope: 'user', cwd, plugin: null, version: null }, () => (this.closed ? [] : this.deps.reloadTargets()), {
      sleep: (ms) => new Promise((resolve) => this.timers.setTimeout(resolve, ms)),
    }).catch((error: unknown) => console.warn(`[engine-host] the reload after a list failed: ${error instanceof Error ? error.message : String(error)}`));
  }

  // UX wave U11g: a system's or a thrown error's words for a custom add, or `instead` when they hold a value slot's content
  private withheld(op: Operation, words: string, instead: string): string {
    return op.values !== null && holdsValueSlot(words, op.values) ? instead : words;
  }

  // Stops the CLI of a running operation (or keeps one still preparing from spawning), or drops a queued one; false once
  // its CLI has ended (or for an unknown id).
  cancel(opId: string): boolean {
    const op = this.operations.get(opId);
    if (!op || op.state === 'ended') return false;
    this.abort(op, 'cancelled', KILL_GRACE_MS);
    return true;
  }

  // E10: the latest event of every operation that has started and not completed (`reloading` included), in start order,
  // for the connect burst: a client that was away learns where each stands (the renderer keeps the last line, not a log).
  running(): PluginsOperationEvent[] {
    return [...this.operations.values()].flatMap((op) => (op.latest ? [op.latest] : []));
  }

  // E10: whether the runner holds anything (a queued or running operation, a read from its entry to its end, a process
  // group a read or a mutation still owns), which the supervisor's idle exit and exit-when-idle wait for; listeners hear
  // each time it holds nothing again, and each time it holds something again (the supervisor's quiet, P5 Decision Log 124).
  busy(): boolean {
    return this.operations.size > 0 || this.reads > 0 || this.groups.size > 0;
  }

  onIdle(listener: () => void): () => void {
    this.idleListeners.add(listener);
    return () => this.idleListeners.delete(listener);
  }

  onBusy(listener: () => void): () => void {
    this.busyListeners.add(listener);
    return () => this.busyListeners.delete(listener);
  }

  // `take` adds an operation, a read or a group; listeners hear it when the runner held nothing before.
  private hold(take: () => void): void {
    const was = this.busy();
    take();
    if (!was) this.tell(this.busyListeners, 'busy');
  }

  private settledOne(): void {
    if (!this.busy()) this.tell(this.idleListeners, 'idle');
  }

  private tell(listeners: Set<() => void>, what: 'busy' | 'idle'): void {
    for (const listener of listeners) {
      try {
        listener();
      } catch (error) {
        console.warn(`[engine-host] plugins ${what} listener failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  // The host stops: nothing new runs, every queued operation is dropped, every operation still preparing completes
  // without spawning, and every owned process group is stopped; resolves once all of those groups are gone.
  stop(graceMs = KILL_GRACE_MS): Promise<void> {
    this.closed = true;
    for (const op of [...this.operations.values()]) this.abort(op, 'stopped', graceMs);
    return Promise.all([...this.groups].map((group) => group.stop('stopped', graceMs))).then(() => undefined);
  }

  private abort(op: Operation, reason: 'cancelled' | 'stopped', graceMs: number): void {
    if (op.state === 'queued') {
      this.finish(op, { ok: false, error: { code: 'cancelled', message: FAILED_WORDS[reason], failureCode: null, shownCommand: null } });
      return;
    }
    op.abort ??= reason;
    void op.group?.stop(op.abort, graceMs);
  }

  private async run(op: Operation): Promise<void> {
    if (op.state !== 'queued') return; // cancelled while it waited
    op.state = 'running';
    const emit = (event: Omit<PluginsOperationEvent, 'opId' | 'action' | 'target'>) => {
      if (op.told !== null) return;
      op.latest = { opId: op.opId, action: op.action, target: op.target, ...event }; // E10
      this.deps.emit(op.latest);
    };
    emit({ phase: 'started' });
    // UX wave U11g: a custom add emits no stdout line, and a stderr line only when the line as the CLI wrote it holds no
    // value slot's content and is not the engine's read-back error (R10); what is emitted is the trimmed line
    const hear = (line: string, stream: Stream, raw: string) => {
      if (op.values !== null && (stream === 'stdout' || withheldLine(raw, op.values) !== null)) return;
      emit({ phase: 'output', line });
    };
    const read = (run: CliRun): PluginsOutcome => (op.read !== null ? op.read(run) : isMcpAction(op.action) ? mcpOutcome(op.action, op.input as McpActionInputs[McpAction], run) : mutationOutcome(run)); // P4-AGG M4
    const refused = op.check === null ? null : await this.checkBefore(op, op.check); // UX wave U11g: a refusal starts nothing
    const outcome: PluginsOutcome = refused ?? (await this.exec(op.argv, op.cwd, hear, op).then((ended) => ('refused' in ended ? ended.refused : 'failed' in ended ? this.failedOutcome(op, ended) : read(ended.run))));
    op.state = 'ended';
    this.deps.changed(); // the CLI has ended: the lists may have moved, even after a failure (a refreshed catalogue)
    // an MCP change reloads nothing: it takes effect at the next session (fact 2)
    if (op.told !== null || !outcome.ok || isMcpAction(op.action) || !RELOADING_ACTIONS.has(op.action)) return this.finish(op, outcome);
    emit({ phase: 'reloading' });
    const i = op.input as { plugin?: string; scope?: 'user' | 'project' | 'local' };
    const id = typeof outcome.result.pluginId === 'string' ? outcome.result.pluginId : (i.plugin ?? null);
    const plugin = id === null ? null : id.lastIndexOf('@') > 0 ? id.slice(0, id.lastIndexOf('@')) : id;
    const version = op.action === 'update' && typeof outcome.result.newVersion === 'string' ? outcome.result.newVersion : null;
    // E11 (scale review A scalpel-5#1): with no scope named, the scope the CLI changed is its result's (enable and disable
    // auto-detect it; pass3/e8-plugins-reload seq 42, 50); 'user' (install's and uninstall's default) only when it names
    // none, or a pseudo-scope such as `managed`, which applies everywhere as user does
    const named = PLUGINS_SCOPES.find((scope) => scope === outcome.result.scope);
    const sessions = await reloadAfter({ action: op.action as PluginsAction, scope: i.scope ?? named ?? 'user', cwd: op.cwd, plugin, version }, () => this.deps.reloadTargets(), {
      sleep: (ms) => new Promise((resolve) => this.timers.setTimeout(resolve, ms)),
    });
    this.finish(op, outcome, { sessions });
  }

  // UX wave U11g (R3): the operation's check, awaited in the queue; a cancel or a stop meanwhile ends it cancelled, and a
  // check that throws ends it as a read that was not whole would. Nothing has been spawned.
  private async checkBefore(op: Operation, check: PreRunCheck): Promise<Failed | null> {
    let answer: Failed | null;
    try {
      answer = await check();
    } catch {
      answer = CONFIGURATION_UNREAD;
    }
    const reason = this.closed ? 'stopped' : op.abort;
    if (reason !== null) return { ok: false, error: { code: 'cancelled', message: FAILED_WORDS[reason], failureCode: null, shownCommand: null } };
    return answer;
  }

  private failedOutcome(op: Operation, ended: Extract<Ended, { failed: Failure }>): Failed {
    if (ended.fromError && op.values !== null && holdsValueSlot(ended.message, op.values)) return SPAWN_WITHHELD; // UX wave U11g
    return { ok: false, error: { code: ended.failed, message: ended.message, failureCode: null, shownCommand: null } };
  }

  private finish(op: Operation, outcome: PluginsOutcome, reload?: PluginsOperationEvent['reload']): void {
    op.state = 'ended';
    this.operations.delete(op.opId);
    if (op.told !== null) op.told(outcome);
    else this.deps.emit({ opId: op.opId, action: op.action, target: op.target, phase: 'done', outcome, ...(reload && { reload }) });
    this.settledOne(); // E10
  }

  // One CLI run. `onLine` hears every non-empty line the CLI prints but a result line, trimmed, with its stream and the
  // line as the CLI wrote it; `op` is told of the group it owns.
  private async exec(args: readonly string[], cwd: string, onLine: ((line: string, stream: Stream, raw: string) => void) | null, op: Operation | null, until?: AbortSignal): Promise<Ended> {
    // a stop or cancel asked while preparing ends the run without a spawn: checked after every await, the last one
    // immediately before the synchronous spawn
    const aborted = (): Ended | null => {
      const reason = this.closed ? 'stopped' : until?.aborted === true ? 'cancelled' : (op?.abort ?? null);
      return reason === null ? null : { failed: 'cancelled', message: FAILED_WORDS[reason] };
    };
    const check = await this.deps.binary();
    const afterBinary = aborted();
    if (afterBinary) return afterBinary;
    if (!check.ok) return { failed: 'spawn_failed', message: check.error ?? `no engine binary at ${check.path}` };
    // the owner confirmed a command naming one binary; Settings › Engine may have chosen another since
    if (op && op.binary !== check.path) return { failed: 'spawn_failed', message: `the engine binary changed since the sheet named it (${op.binary} → ${check.path}); open the sheet again` };
    const stdin = op?.stdin ?? null;
    // (a Claude Code without `plugin configure` says so itself)
    if (stdin !== null && op?.read === null && check.version !== null && (compareVersions(check.version, ADD_JSON_STDIN_VERSION) ?? 0) < 0) return { refused: tooOldForEntry(check.version) };
    const isDirectory = await stat(cwd).then((s) => s.isDirectory(), () => false);
    const afterStat = aborted();
    if (afterStat) return afterStat;
    if (!isDirectory) return { failed: 'spawn_failed', message: `no directory at ${cwd}` };
    const env = pluginsEnvironment(await this.deps.captureEnv());
    if (op?.config) {
      if (op.config.stage) {
        env.CLAUDE_CONFIG_DIR = op.config.stage;
        env.HOME = op.config.stage;
      }
      await op.config.before();
    }
    const afterEnv = aborted();
    if (afterEnv) return afterEnv;
    return new Promise<Ended>((resolve) => {
      let child: ChildProcess;
      try {
        child = this.spawn(check.path, [...args], { cwd, env, stdio: [stdin === null ? 'ignore' : 'pipe', 'pipe', 'pipe'], detached: true });
      } catch (error) {
        resolve({ failed: 'spawn_failed', message: error instanceof Error ? error.message : String(error), fromError: true });
        return;
      }
      child.stdin?.on('error', () => {}); // a CLI that ended without reading it says why by its end
      child.stdin?.end(stdin);
      const group = new OwnedGroup(child, this.timers);
      this.hold(() => this.groups.add(group));
      if (op) op.group = group;
      const end = () => void group.stop('cancelled', KILL_GRACE_MS);
      until?.addEventListener('abort', end, { once: true });
      const ceiling = this.timers.setTimeout(() => void group.stop('timeout', KILL_GRACE_MS), CLI_TIMEOUT_MS);
      const out: string[] = [];
      const err: string[] = [];
      let retained = 0; // bytes of output read, both streams
      let overflow: string | null = null; // the words, once the output passed a bound and the group was stopped
      const overflowed = (words: string) => {
        overflow = words;
        void group.stop('overflow', KILL_GRACE_MS);
      };
      const lineReader = (sink: string[], stream: Stream) => {
        let partial = '';
        const hear = (line: string) => {
          const trimmed = line.trim();
          if (trimmed.length > 0 && resultOf(trimmed) === null) onLine?.(trimmed, stream, line);
        };
        return {
          data: (text: string) => {
            if (overflow !== null) return;
            retained += Buffer.byteLength(text);
            if (retained > OUTPUT_LIMIT_BYTES) return overflowed(`the CLI printed more than ${OUTPUT_LIMIT_BYTES / 1024 / 1024} MiB (${retained} bytes) and was stopped`);
            sink.push(text);
            if (!onLine) return;
            const parts = (partial + text).split('\n');
            partial = parts.pop()!;
            parts.forEach(hear);
            const long = Buffer.byteLength(partial);
            if (long > LINE_LIMIT_BYTES) overflowed(`the CLI printed a line longer than ${LINE_LIMIT_BYTES / 1024} KiB (${long} bytes) and was stopped`);
          },
          end: () => {
            if (overflow === null) hear(partial);
          },
        };
      };
      const stdout = lineReader(out, 'stdout');
      const stderr = lineReader(err, 'stderr');
      // decoded per stream, so a character split across two chunks arrives whole
      child.stdout?.setEncoding('utf8').on('data', stdout.data);
      child.stderr?.setEncoding('utf8').on('data', stderr.data);
      let settled = false;
      const settle = (ended: Ended) => {
        if (settled) return;
        settled = true;
        this.timers.clearTimeout(ceiling);
        until?.removeEventListener('abort', end);
        this.groups.delete(group);
        if (op) op.group = null;
        resolve(ended);
        this.settledOne(); // E10
      };
      child.on('error', (error) => {
        if (child.pid === undefined) settle({ failed: 'spawn_failed', message: error.message, fromError: true }); // the spawn itself failed
      });
      child.on('close', (code) => {
        stdout.end();
        stderr.end();
        const reason = group.reason;
        if (reason === null) {
          // its own end: the result is the CLI's; a member it left running (a helper with its streams redirected) is
          // stopped first, so ownership ends only with the group
          const run: Ended = { run: { stdout: out.join(''), stderr: err.join(''), code } };
          if (!group.hasMembers()) return settle(run);
          void group.stop('leftover', KILL_GRACE_MS).then(() => settle(run));
          return;
        }
        // stopped: the group stays owned, and its SIGKILL due, until no member remains
        // (`leftover` is set only below a close, so never seen here)
        const ended: Ended = reason === 'overflow' ? { failed: 'output_overflow', message: overflow ?? '' } : { failed: reason === 'timeout' ? 'timeout' : 'cancelled', message: FAILED_WORDS[reason as keyof typeof FAILED_WORDS] };
        void group.stop(reason, KILL_GRACE_MS).then(() => settle(ended));
      });
    });
  }
}
