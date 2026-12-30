// What the frames and the handshake say about one process, for its EngineSessionStatus (C3 execution document,
// Interfaces "Process table and status"; split out of session.ts in M4): engine state and activity, the permission mode
// requested and effective with the pre-plan mode, the resolved model and engine version, the gateway verification and
// the per-turn local auto-mode lane, C11's fast mode and plugin fields, MCP servers, background tasks, held peer
// messages with their five-minute expiry, the memory sample, and C7's command catalogue. The session feeds it rows
// after they were journaled and normalised; it writes nothing and emits no events. P5 O2 M2: it holds the process's
// work state (work-state.ts), fed by the task snapshots, the cron tools in assistant frames at any depth, the main lane's
// turn edges, the Stop callback and the durable crons' file, read at each Stop and at a resume's launch.
import { PERMISSION_MODES, type AutoModeRefusalCode, type PermissionMode } from '@shared/graph/enums';
import type { EventId, TaskId } from '@shared/graph/ids';
import { pullOfUrl, withCreated, type CreatedPull } from '@shared/graph/pull-request';
import type { LaunchSpec } from '@shared/engine/launch-spec';
import type { EngineSessionStatus } from '@shared/engine/status';
import type { InitializeResponse, McpStatusResponse, ReloadPluginsResponse } from '@shared/wire/control';
import type { CronRecord } from '@shared/engine/session-state-store'; // P5 O2 M2
import { browserHoldOf, CRON_TOOLS, sessionCronsOf, WorkState, type BrowserEntry, type CronRead, type LaunchKind } from './work-state'; // P5 O2 M2; P5 O17 M7: the browser entry
import { WaitingAgents } from './waiting-agents';
import { CHECKED_CALL_CAPABILITY, isTellPlugin, isTellServer } from '@shared/maws/tell'; // the direct tell

export const HELD_PEER_MESSAGE_TTL_MS = 5 * 60_000;

// perf-under-load M10 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §5): a memory sample is news
// only when its tree moved by this fraction or more of the last published value, or became readable or unreadable. The
// sample's time moving alone is never news. Compared with the last published value, not the last sample, so a slow drift
// is published once it adds up. The process table's budget total follows the same rule.
export const MEMORY_NEWS_FRACTION = 0.02;
export function memoryMoved(published: number | null, sampled: number | null): boolean {
  if (published === null || sampled === null) return published !== sampled;
  return sampled !== published && Math.abs(sampled - published) >= published * MEMORY_NEWS_FRACTION;
}

export interface Catalog { commands: unknown[]; agents: unknown[]; skills: unknown[]; terminalSlashCommands: unknown[]; revision: number }

type Frame = Record<string, unknown> & { type?: unknown; subtype?: unknown };
type Gateway = Omit<EngineSessionStatus['gateway'], 'mode'>;
export type TrackedStatus = Pick<
  EngineSessionStatus,
  'engineState' | 'activity' | 'permissionMode' | 'prePlanMode' | 'fastMode' | 'plugins' | 'pluginErrors' | 'pluginWarnings' | 'backgroundTasks' | 'mcpServers' | 'heldPeerMessages' | 'memory'
  | 'pluginsObservedAt' /* P2-A */ | 'published' /* P5 E312 */ | 'created' | 'tell' /* the direct tell */
> & { gateway: Gateway; resolvedModel: string | null; engineVersion: string | null; work: NonNullable<EngineSessionStatus['work']> /* P5 O2 M2 */ };

const FAST_MODE_STATES = ['off', 'cooldown', 'on'] as const;
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? (v.filter((x) => typeof x === 'object' && x !== null) as Record<string, unknown>[]) : []);
// system/init's and reload_plugins' plugin items alike: `name`, `path`, `source`, `version` (E8: pass3/e8-plugins-reload seq 26, 31)
// the direct tell: the built-in mod is the host's own channel, never one of the person's plugins
export const pluginsOf = (v: unknown): EngineSessionStatus['plugins'] => list(v).map((p) => ({ name: String(p.name), path: str(p.path) ?? '', source: str(p.source), version: str(p.version) })).filter((p) => !isTellPlugin(p));
// system/init's `mcp_servers` and reload_plugins' `mcpServers` alike (mcp_status's projection: pass3/p2-no-prompt-resume-1
// seq 30): each server's name, status and source
const mcpServersOf = (v: unknown): EngineSessionStatus['mcpServers'] => list(v).map((s) => ({ name: String(s.name), status: String(s.status), source: str(s.source) }));
// P2-A start (2026-10-09): a main-lane system/init's plugins with their load errors and warnings (omitted by the engine
// when empty, SPEC 45 §45.10.2), read the same way by the tracker and by X17's observed facts (observed-facts.ts)
export function initPluginsOf(frame: Record<string, unknown>): Pick<EngineSessionStatus, 'plugins' | 'pluginErrors' | 'pluginWarnings'> {
  return {
    plugins: pluginsOf(frame.plugins),
    pluginErrors: list(frame.plugin_errors).map((e) => ({ plugin: String(e.plugin ?? ''), type: String(e.type ?? ''), message: String(e.message ?? ''), path: str(e.path) })),
    pluginWarnings: list(frame.plugin_warnings).map((w) => ({ plugin: String(w.plugin ?? ''), type: String(w.type ?? ''), message: String(w.message ?? '') })),
  };
}
// a system/init from a subagent's lane carries its tool use id and is not the session's
export const isSubagentFrame = (frame: Record<string, unknown>): boolean => typeof frame.parent_tool_use_id === 'string' && frame.parent_tool_use_id.length > 0;
// P2-A end

export function isPermissionMode(mode: string): mode is PermissionMode {
  return (PERMISSION_MODES as readonly string[]).includes(mode);
}


/** Ticket 619: an mcp_status ask, as `applyMcpStatus` weighs its answer. */
export interface McpAsk { reports: number; seq: number }
export class SessionStatusTracker {
  engineState: EngineSessionStatus['engineState'] = 'unknown';
  activity: EngineSessionStatus['activity'] = null;
  requestedMode: PermissionMode;
  effectiveMode: PermissionMode;
  prePlanMode: PermissionMode | null = null;
  refusal: AutoModeRefusalCode | null = null; // the engine's refusal of the last mode the human asked for (M5)
  resolvedModel: string | null = null;
  engineVersion: string | null = null;
  engineCwd: string | null = null; // system/init.cwd, the engine's canonical (realpath) working directory
  gateway: Gateway = { baseUrl: null, verified: 'pending', autoModeServer: 'unknown', localLane: null };
  fastMode: EngineSessionStatus['fastMode'] = { state: null, disabledReason: null };
  plugins: EngineSessionStatus['plugins'] = [];
  firstTurnAt: string | null = null; // O16 D69: the launch's first main-lane turn.started (the fold restores it)
  pluginErrors: EngineSessionStatus['pluginErrors'] = [];
  pluginWarnings: EngineSessionStatus['pluginWarnings'] = [];
  pluginsObservedAt: string | null = null; // P2-A: when this launch's init or reload last reported the plugins (null: not yet); U11h: and its MCP servers
  mcpServers: EngineSessionStatus['mcpServers'] = [];
  tell = false; // the direct tell: the built-in mod's server listed connected, which `mcpServers` leaves out
  private tellServer = false;
  private checkedCall = false; // the engine offers a checked mcp_call (its capabilities), without which the tell cannot run
  // ticket 619: the init frames' and reloads' reports of the servers, the mcp_status asks, and the latest ask applied
  private mcpReports = 0;
  private mcpAsks = 0;
  private mcpApplied = 0;
  readonly tasksSeen = new Set<string>(); // RW10 G2: every task the engine named in this launch: a Stop of another is for one that is over
  backgroundTasks: EngineSessionStatus['backgroundTasks'] = []; // the tasks that run, then the agents that wait
  private readonly waiting = new WaitingAgents();
  heldPeerMessages: EngineSessionStatus['heldPeerMessages'] = [];
  published: EngineSessionStatus['published'] = undefined; // P5 E312: the last code_change_published
  private created: readonly CreatedPull[] = []; // the pull requests it created, each on its own
  memory: EngineSessionStatus['memory'] = { rssKiB: null, treeRssKiB: null, sampledAt: null }; // the published sample (M10)
  sampledMemory: EngineSessionStatus['memory'] = { rssKiB: null, treeRssKiB: null, sampledAt: null }; // perf-under-load M10: the latest
  peakTreeRssKiB: number | null = null;
  private catalogState: Catalog = { commands: [], agents: [], skills: [], terminalSlashCommands: [], revision: 0 };
  private modeKnown = false;
  private currentTurnEventId: EventId | null = null; // the last main-lane turn.started event id: status.turn.id while that turn is open

  get turnEventId(): EventId | null {
    return this.currentTurnEventId;
  }
  private expiryTimer: ReturnType<typeof setTimeout> | null = null;
  // P5 O2 M2: the work state, what it started from, and the durable crons' read
  private readonly work: WorkState;
  private readonly launchKind: LaunchKind;
  private readonly durableCrons: () => CronRead;
  private readonly onCronRecord: (record: CronRecord) => Promise<void>;
  private recorded: string | null = null; // the cron record last written (or being written), as JSON; null after a failure
  private readonly log: (line: string) => void;
  // P5 O16 M3 (D24, D38): an adopter's fold applies the journal's evidence in order and writes nothing; the next Stop or
  // cron tool writes the record as it stands then
  restoring = false;

  constructor(
    private readonly spec: LaunchSpec,
    private readonly onChange: () => void, // a held peer message expired
    // P5 O2 M2: `onCronRecord` persists the cron record (P5 Decision Log 49), handed over at each Stop and cron tool
    opts: { launchKind?: LaunchKind; durableCrons?: () => CronRead; onCronRecord?: (record: CronRecord) => Promise<void>; log?: (line: string) => void } = {},
  ) {
    this.requestedMode = spec.permissionMode ?? 'default';
    this.effectiveMode = this.requestedMode;
    this.launchKind = opts.launchKind ?? (spec.resume === null ? 'fresh' : 'resumed');
    this.work = new WorkState(this.launchKind);
    this.durableCrons = opts.durableCrons ?? (() => []);
    this.onCronRecord = opts.onCronRecord ?? (async () => {});
    this.log = opts.log ?? (() => {});
  }

  snapshot(): TrackedStatus {
    return {
      engineState: this.engineState, activity: this.activity,
      permissionMode: { requested: this.requestedMode, effective: this.effectiveMode, refusal: this.refusal }, prePlanMode: this.prePlanMode,
      gateway: { ...this.gateway, localLane: this.gateway.localLane && { ...this.gateway.localLane } }, resolvedModel: this.resolvedModel, engineVersion: this.engineVersion,
      fastMode: { ...this.fastMode }, pluginsObservedAt: this.pluginsObservedAt /* P2-A */, plugins: this.plugins.map((p) => ({ ...p })), pluginErrors: this.pluginErrors.map((e) => ({ ...e })), pluginWarnings: this.pluginWarnings.map((w) => ({ ...w })),
      backgroundTasks: this.backgroundTasks.map((t) => ({ ...t })), mcpServers: this.mcpServers.map((s) => ({ ...s })), heldPeerMessages: this.heldPeerMessages.map((m) => ({ ...m })), memory: { ...this.memory },
      work: this.work.snapshot(), // P5 O2 M2
      ...(this.published && { published: { ...this.published } }), // P5 E312
      ...(this.created.length > 0 && { created: this.created.map((pull) => ({ ...pull })) }),
      ...(this.tell && { tell: true as const }), // the direct tell
    };
  }

  catalog(): Catalog {
    return structuredClone(this.catalogState);
  }

  initialize(init: InitializeResponse): void {
    this.setMode(init.current_permission_mode);
    if (this.spec.permissionMode === null && isPermissionMode(init.current_permission_mode)) this.requestedMode = init.current_permission_mode;
    this.setFastMode(init as Record<string, unknown>);
    this.setCatalog({ commands: init.commands, agents: init.agents ?? [] });
    this.setCapabilities((init as { capabilities?: unknown }).capabilities); // the direct tell
  }

  // The pre-plan mode is captured whenever the effective mode moves into plan from a known other mode, from any source
  // (initialize response, system/init, system/status), so clear_and_implement knows what to restore.
  setMode(mode: string): void {
    if (!isPermissionMode(mode)) return;
    if (mode === 'plan' && this.modeKnown && this.effectiveMode !== 'plan') this.prePlanMode = this.effectiveMode;
    this.effectiveMode = mode;
    this.modeKnown = true;
    if (mode === this.requestedMode) this.refusal = null;
  }

  // A mode the human asked for through `session.setPermissionMode` (M5): requested, and refused or not; the effective
  // mode follows the engine's answer when it names one, else the next frame that carries it.
  requestMode(mode: PermissionMode, refusal: AutoModeRefusalCode | null, effective: string | null): void {
    this.requestedMode = mode;
    this.refusal = refusal;
    if (effective !== null) this.setMode(effective);
  }

  // W3: auto asked at launch and refused by the engine (silently, pass2/auto-haiku seq 4): the fallback the host set is
  // the effective mode, auto stays requested (so a resume asks again), and the refusal says why until the human picks.
  fallBack(effective: PermissionMode, refusal: AutoModeRefusalCode): void {
    this.setMode(effective);
    this.refusal = refusal;
  }

  // A main-lane turn.started: the local-lane observation belongs to the turn it was made in (C11's correction).
  // P5 O2 M2: and the work state's turn edge.
  // O16 D69: and the first one's time, before which no child of the engine is the model's work (`firstTurnAt`)
  turnStarted(eventId: EventId, at?: string): void {
    this.firstTurnAt ??= at ?? null;
    this.currentTurnEventId = eventId;
    this.gateway.localLane = null;
    this.work.turnStarted();
  }

  // P5 O2 M2 start: the launch's state loaded (a `resumed` launch reads its cron record, P5 Decision Log 49, and any
  // non-fresh one the durable crons), the main lane's turn.ended (an echo receipt is no turn), and the Stop callback's
  // input with the durable crons read at it
  launched(record: CronRecord | null): void {
    if (this.launchKind === 'resumed') this.work.resumedWith(record);
    // P5 O16 M3 (D32, D38): an adopted process's seed, before the fold applies the journal's later evidence; its tasks
    // are known from the journal's snapshots, or the re-initialize's
    if (this.launchKind === 'adopted') this.work.adoptedWith(record, 'unknown');
    if (this.launchKind !== 'fresh') this.work.durableRead(this.durableCrons());
  }

  turnEnded(): void {
    this.work.turnEnded();
  }

  stopped(input: Record<string, unknown>): void {
    this.work.stopped(sessionCronsOf(input, this.log), this.durableCrons());
    // P5 O16 M2 (D48): the Stop's `background_tasks` is a task list too (`id`, `type`, `description`; no `ambient` on the
    // engines measured, so an entry is ambient only when it says so); absent, the tasks stay as the last snapshot left them
    if (Array.isArray(input.background_tasks)) {
      // The UX wave's U8b (M5): the Stop's entries name no starter, so a task keeps the one the last listing named
      const starters = new Map(this.backgroundTasks.flatMap((t) => (t.parentTaskId === undefined ? [] : [[t.taskId, t.parentTaskId] as const])));
      const running = list(input.background_tasks).map((t) => {
        const taskId = String(t.id) as TaskId;
        const parentTaskId = starters.get(taskId);
        return { taskId, taskType: String(t.type), description: String(t.description ?? ''), ambient: t.ambient === true, ...(parentTaskId !== undefined && { parentTaskId }) };
      });
      this.tasksRun(running); // the entries name no agent that waits
      this.work.tasksChanged();
    }
    this.record();
  }

  private tasksRun(running: EngineSessionStatus['backgroundTasks']): void {
    this.backgroundTasks = [...running, ...this.waiting.among(running)];
    for (const { taskId } of running) this.tasksSeen.add(taskId);
  }

  // O16 M5 (docs/doperpowers/plans/2026-10-31-p5-o16-holder.md, Interfaces §F): the reap's three unknowns
  observer(unhealthy: boolean): void {
    this.work.observer(unhealthy);
  }

  termIgnored(): void {
    this.work.termIgnored();
  }

  // P5 O16 M3 (D23, D32): a gap in an adopted process's replay
  gap(): void {
    this.work.gap();
  }

  descendantsRead(readable: boolean): void {
    this.work.descendantsRead(readable);
  }

  // P5 O17 M7 (Interfaces §E): the session's headless-tab entry as `mawsd` last told it (null: none); true when its
  // published hold changed (fix 3: a change of cause alone publishes nothing)
  browserHold(entry: BrowserEntry | null): boolean {
    const before = this.work.browser;
    this.work.browser = entry ?? undefined; // nothing kept for a session no snapshot names
    return (before === undefined ? null : browserHoldOf(before)) !== (entry === null ? null : browserHoldOf(entry));
  }

  browserEntry(): BrowserEntry | null {
    return this.work.browser ?? null;
  }

  // The cron record, handed over when it differs from the one last written
  private record(): void {
    if (this.restoring) return;
    const record = this.work.cronRecord();
    const json = JSON.stringify(record);
    if (json === this.recorded) return;
    this.recorded = json;
    // a failed write is retried at the next Stop or cron tool, the same record included (the writer logs the failure)
    this.onCronRecord(record).catch(() => {
      if (this.recorded === json) this.recorded = null;
    });
  }

  // A cron tool's tool_use block in an assistant frame, the main lane's or a subagent's
  private observeCronTools(frame: Frame): void {
    const content = (frame.message as { content?: unknown } | undefined)?.content;
    if (list(content).some((block) => block.type === 'tool_use' && typeof block.name === 'string' && CRON_TOOLS.has(block.name))) {
      this.work.cronTool();
      this.record();
    }
  }
  // P5 O2 M2 end

  // E8 (D-13): a successful reload_plugins answer is the session's plugins now, before the next turn's system/init; the
  // answer carries only a count of errors, so the last init's errors and warnings stay. Its commands and agents, in the
  // initialize response's shape, are the catalogue's (a plugin's skills are among the commands); the skills and terminal
  // commands lists come only from system/init, so the skills keep only names still among the answer's commands (W-D
  // review m1: pass3/e8-plugins-reload seq 54 drops e8-probe:e8-hello, an init skill at seq 9). UX wave U11h: the answer
  // also lists the MCP servers once the engine applied the plugins' changes, so they are the status's servers, observed
  // with the plugins (`pluginsObservedAt` is when both were); an answer without the list leaves the last one.
  applyReload(answer: ReloadPluginsResponse): void {
    this.plugins = pluginsOf(answer.plugins);
    if (Array.isArray(answer.mcpServers)) this.reportMcp(mcpServersOf(answer.mcpServers));
    this.pluginsObservedAt = new Date().toISOString(); // P2-A
    const names = new Set(list(answer.commands).map((command) => command.name));
    this.setCatalog({ commands: answer.commands, agents: answer.agents, skills: this.catalogState.skills.filter((skill) => names.has(skill)) });
  }

  // Ticket 619: an mcp_status answer is the session's servers now: the engine answers it once the session is ready, before
  // the first turn's system/init (which the list was otherwise filled from). `asked`: the token `askMcp` gave when it was
  // asked. Each answer is the servers as of its own ask, so it stands unless an init frame or a reload reported them since,
  // or a later ask's answer was applied already (which an older one never rolls back). The plugins' observation stays the
  // init's and the reload's: the answer says nothing of them. True when the list changed.
  askMcp(): McpAsk {
    return { reports: this.mcpReports, seq: ++this.mcpAsks };
  }

  applyMcpStatus(answer: McpStatusResponse, asked: McpAsk): boolean {
    if (asked.reports !== this.mcpReports || asked.seq <= this.mcpApplied) return false;
    this.mcpApplied = asked.seq;
    const before = JSON.stringify([this.mcpServers, this.tell]);
    this.setServers(mcpServersOf(answer.mcpServers));
    return JSON.stringify([this.mcpServers, this.tell]) !== before;
  }

  private reportMcp(servers: EngineSessionStatus['mcpServers']): void {
    this.setServers(servers);
    this.mcpReports += 1;
  }

  // the direct tell: the built-in mod's server is said as `tell`, never listed among the person's servers
  private setServers(servers: EngineSessionStatus['mcpServers']): void {
    this.tellServer = servers.some((server) => isTellServer(server) && server.status === 'connected');
    this.mcpServers = servers.filter((server) => !isTellServer(server));
    this.tell = this.tellServer && this.checkedCall;
  }

  private setCapabilities(capabilities: unknown): void {
    if (!Array.isArray(capabilities)) return;
    this.checkedCall = capabilities.includes(CHECKED_CALL_CAPABILITY);
    this.tell = this.tellServer && this.checkedCall;
  }

  // perf-under-load M10: every sample is kept (the budget reads the latest, the peak all of them); true when it is also
  // the status's, the first sample's or one `memoryMoved` calls news
  recordMemory(sample: EngineSessionStatus['memory']): boolean {
    this.sampledMemory = { ...sample };
    if (sample.treeRssKiB !== null) this.peakTreeRssKiB = Math.max(this.peakTreeRssKiB ?? 0, sample.treeRssKiB);
    if (this.memory.sampledAt !== null && !memoryMoved(this.memory.treeRssKiB, sample.treeRssKiB)) return false;
    this.memory = { ...sample };
    return true;
  }

  // At the exit: a dead process can release no held peer message, so the exited status lists none (M5 review).
  dispose(): void {
    this.heldPeerMessages = [];
    this.clearExpiry();
  }

  private clearExpiry(): void {
    if (this.expiryTimer) clearTimeout(this.expiryTimer);
    this.expiryTimer = null;
  }

  // One inbound frame (already journaled and normalised); `at` is its time.
  observe(frame: Frame, at: string): void {
    if (frame.type === 'assistant') return this.observeCronTools(frame); // P5 O2 M2
    if (frame.type === 'stream_event') {
      const delta = (frame.event as { delta?: { safeguard_results?: unknown } } | undefined)?.delta;
      if (list(delta?.safeguard_results).some((r) => (r.status as { type?: unknown } | undefined)?.type === 'unavailable')) this.observeLocalLane(frame, at);
      return;
    }
    // P5 O7 M8: a turn's end; the engine sends no status after it, so the last (`requesting`) would stand till the next
    // turn's. A subagent's own result is not the turn's.
    if (frame.type === 'result') {
      if (!isSubagentFrame(frame)) this.activity = null;
      return;
    }
    if (frame.type !== 'system') return;
    switch (frame.subtype) {
      case 'init':
        if (isSubagentFrame(frame)) return;
        this.systemInit(frame, at);
        return;
      case 'status':
        this.activity = frame.status === 'compacting' || frame.status === 'requesting' ? frame.status : null;
        if (typeof frame.permissionMode === 'string') this.setMode(frame.permissionMode);
        return;
      case 'session_state_changed':
        if (frame.state === 'idle' || frame.state === 'running' || frame.state === 'requires_action') this.engineState = frame.state;
        return;
      case 'commands_changed':
        if (Array.isArray(frame.commands)) this.setCatalog({ commands: frame.commands });
        return;
      case 'informational':
        if (typeof frame.content === 'string' && /classifier/i.test(frame.content)) this.observeLocalLane(frame, at); // the engine's own classifier lane and its billing notice (§19)
        return;
      case 'task_started':
        this.tasksSeen.add(String(frame.task_id));
      // falls through
      case 'task_updated':
      case 'task_notification':
        if (this.waiting.observe(frame)) this.tasksRun(this.backgroundTasks.filter((t) => t.waiting !== true));
        return;
      case 'background_tasks_changed': {
        const running = list(frame.tasks).map((t) => ({
          taskId: String(t.task_id) as TaskId, taskType: String(t.task_type), description: String(t.description ?? ''), ambient: t.ambient === true,
          ...(typeof t.parent_task_id === 'string' && t.parent_task_id.length > 0 && { parentTaskId: t.parent_task_id as TaskId }), // the UX wave's U8b (M5)
        }));
        this.waiting.listing(running, frame.waiting_task_ids);
        this.tasksRun(running);
        this.work.tasksChanged(); // P5 O2 M2
        return;
      }
      case 'peer_message_hold':
        this.peerMessageHold(frame, at);
        return;
      case 'code_change_published': // P5 E312: a subagent's too, since the checkout is the session's
        if (typeof frame.url === 'string') {
          this.published = { url: frame.url, action: str(frame.action), at };
          const pull = frame.action === 'created' ? pullOfUrl(frame.url) : null;
          if (pull !== null) this.created = withCreated(this.created, [{ ...pull, at }]);
        }
        return;
    }
  }

  private systemInit(frame: Frame, at: string): void {
    if (typeof frame.model === 'string') this.resolvedModel = frame.model;
    if (typeof frame.claude_code_version === 'string') this.engineVersion = frame.claude_code_version;
    if (typeof frame.cwd === 'string') this.engineCwd = frame.cwd;
    if (typeof frame.permissionMode === 'string') this.setMode(frame.permissionMode);
    this.setCapabilities(frame.capabilities); // the direct tell: before the servers, which it gates
    if (Array.isArray(frame.mcp_servers)) this.reportMcp(mcpServersOf(frame.mcp_servers));
    this.setFastMode(frame);
    ({ plugins: this.plugins, pluginErrors: this.pluginErrors, pluginWarnings: this.pluginWarnings } = initPluginsOf(frame));
    this.pluginsObservedAt = at; // P2-A
    this.setCatalog({ skills: Array.isArray(frame.skills) ? frame.skills : [], terminalSlashCommands: Array.isArray(frame.terminal_slash_commands) ? frame.terminal_slash_commands : [] });
  }

  private setFastMode(source: Record<string, unknown>): void {
    if (!('fast_mode_state' in source) && !('fast_mode_disabled_reason' in source)) return;
    const state = source.fast_mode_state;
    this.fastMode = { state: (FAST_MODE_STATES as readonly unknown[]).includes(state) ? (state as EngineSessionStatus['fastMode']['state']) : null, disabledReason: str(source.fast_mode_disabled_reason) };
  }

  // Main-lane frames only (M4 review): a child agent's model is not the session's lane.
  private observeLocalLane(frame: Frame, at: string): void {
    if (typeof frame.parent_tool_use_id === 'string' && frame.parent_tool_use_id.length > 0) return;
    if (this.currentTurnEventId === null) return; // no turn has started in this process: nothing to attribute it to
    this.gateway.localLane = { observedInTurn: this.currentTurnEventId, at };
  }

  // system/peer_message_hold (SPEC 38 §38.22.6): `held` parks a message, `released` or `dropped` ends the hold; a hold
  // leaves the table five minutes after `heldAt` even without either (M4), which retires main's attention item.
  private peerMessageHold(frame: Frame, at: string): void {
    const messageUuid = str(frame.message_uuid);
    const from = str(frame.from) ?? '';
    const lane = str(frame.lane) ?? 'unknown';
    const same = (m: EngineSessionStatus['heldPeerMessages'][number]) => (messageUuid !== null ? m.messageUuid === messageUuid : m.messageUuid === null && m.from === from && m.lane === lane);
    this.heldPeerMessages = this.heldPeerMessages.filter((m) => !same(m));
    if (frame.state === 'held') {
      const heldAt = Number.isNaN(Date.parse(at)) ? new Date().toISOString() : at;
      this.heldPeerMessages.push({ messageUuid, from, fromName: str(frame.from_name), lane, heldAt, expiresAt: new Date(Date.parse(heldAt) + HELD_PEER_MESSAGE_TTL_MS).toISOString() });
    }
    this.scheduleExpiry();
  }

  private scheduleExpiry(): void {
    this.clearExpiry();
    if (this.heldPeerMessages.length === 0) return;
    const next = Math.min(...this.heldPeerMessages.map((m) => Date.parse(m.expiresAt)));
    this.expiryTimer = setTimeout(() => {
      this.expiryTimer = null;
      const now = Date.now();
      const before = this.heldPeerMessages.length;
      this.heldPeerMessages = this.heldPeerMessages.filter((m) => Date.parse(m.expiresAt) > now);
      this.scheduleExpiry();
      if (this.heldPeerMessages.length !== before) this.onChange();
    }, Math.max(0, next - Date.now()));
    (this.expiryTimer as { unref?: () => void }).unref?.();
  }

  private setCatalog(patch: Partial<Omit<Catalog, 'revision'>>): void {
    const next = { ...this.catalogState, ...patch };
    if (JSON.stringify(next) === JSON.stringify(this.catalogState)) return;
    this.catalogState = { ...next, revision: this.catalogState.revision + 1 };
  }
}
