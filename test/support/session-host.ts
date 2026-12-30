// A scripted stand-in for C3's engine host at the X2 seam, for the session service's tests (C10 execution document, M3
// pins: "a fake host answering C3's commands from scripts"). It keeps a process table, answers `session.launch` and
// then plays the statuses a launch reports (`initializing`, then `ready` with the pinned id and the trust answer, or an
// exit), and answers stop, send, the persisted queue, forget, rewind, rename, the relay and the registry. What survives
// an app restart (C3's store files and their queues, the registry) is kept apart, so a test can "restart" the app by
// taking `afterRestart()`, whose process table is empty. E10: `afterRestart({ keep: true })` is a relaunch onto the
// detached supervisor that kept its rows, and `unavailable` one that main cannot reach yet (every command answers
// `host_unavailable` until `becomeReady()`). Never spawns anything.
import { randomUUID } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import type { AppSessionId, SessionId } from '../../src/shared/graph/ids';
import type { SessionEvent } from '../../src/shared/graph/events';
import type { Holder as SessionHolder } from '../../src/shared/wire/store';
import type { EngineSessionStatus } from '../../src/shared/engine/status';
import type { LaunchSpec } from '../../src/shared/engine/launch-spec';
import type { RelayHealth } from '../../src/shared/engine/relay-health';
import type { QueueEntry } from '../../src/shared/engine/session-state-store';
import type { CommandName, EventName, EventPayload, HostState } from '../../src/shared/ipc/schema';
import { TRANSCRIPT_MISSING, type FsHoldersQuery } from '../../src/shared/ipc/schema/fs';
import type { LaunchResult } from '../../src/shared/ipc/schema/session';
import { PEER_CAPABILITIES } from '../../src/shared/host/socket-protocol'; // P5 O7 M9
import type { SetupIntent } from '../../src/shared/sessions/intent';
import type { HostDispatch } from '../../src/main/ipc/router';
import { status as statusOf, T0 } from './builders';

// How one launch goes. Defaults: `launching`, then `ready` with `trust.recorded` true when attested (null otherwise).
export interface LaunchScript {
  answer?: 'launching' | { relay: RelayHealth } | { refused: Extract<LaunchResult, { status: 'refused' }>['reason']; message: string };
  ready?: boolean; // false: the launch hangs in `initializing` (no ready, no exit)
  recorded?: boolean | null; // the initialize response's workspace_trust_recorded
  exit?: { error: string; code?: string }; // the process exits before ready, having raised `error.raised { scope: 'process' }` with this text (and code, default `exited`)
  onReady?: (spec: LaunchSpec, engineSessionId: SessionId) => void | Promise<void>; // e.g. write the transcript a launch would
}

// `via`: board 940, custody's giver, the session of the parked record a successor's custody comes from (the engine host
// answers a read about that session with the custody row too)
type RegistryRow = { sessionId: SessionId; holder: Exclude<SessionHolder, { kind: 'self' | 'none' }>; cwd: string | null; appSessionId: AppSessionId | null; via?: SessionId };

// What outlives the app: C3's state files (queue included), the registry.
export class HostDisk {
  readonly stores = new Set<string>();
  readonly queues = new Map<string, QueueEntry[]>();
  readonly registry: RegistryRow[] = [];
}

export const OK_RELAY: RelayHealth = { url: 'http://127.0.0.1:8641', ok: true, status: 200, latencyMs: 1, checkedAt: T0, error: null };
export const DOWN_RELAY: RelayHealth = { url: 'http://127.0.0.1:8641', ok: false, status: null, latencyMs: null, checkedAt: T0, error: 'ECONNREFUSED' };

// E10: how the app finds the host at a restart (FakeEngineHost.afterRestart).
export interface RestartOptions {
  keep?: boolean;
  unavailable?: boolean;
  onCall?: (name: string) => void;
}

export class FakeEngineHost {
  readonly launches: LaunchSpec[] = [];
  readonly calls: { name: string; input: unknown }[] = [];
  readonly table = new Map<string, EngineSessionStatus>();
  readonly events = new Map<string, SessionEvent[]>();
  readonly forgotten: string[] = [];
  readonly unknown = new Set<string>(); // board 940: commands this host is too old to know (an older build's engine host)
  readonly continuations = new Map<string, { successor: SessionId; at: number } | 'missing' | 'unreadable' | null>(); // board 940: fs.continuation's answers; absent, none
  relay: RelayHealth = OK_RELAY;
  capabilities: readonly string[] | null = PEER_CAPABILITIES.engineHost; // P5 O7 M9: the welcome's list; null, no host connected
  script: (spec: LaunchSpec) => LaunchScript = () => ({});
  stopExits = true; // false: session.stop answers { exited: false } and the process lingers until exitNow()
  send: 'answer' | 'queue' | 'hang' | 'persist-then-hang' | 'refuse' = 'answer'; // 'queue': held in the app queue (paused), nothing written to the engine
  queueListError: string | null = null;
  registryError: string | null = null;
  relayError: string | null = null; // engine.relayHealth cannot answer at all
  unfollowError: string | null = null;
  rewound = true;
  renameError: string | null = null; // E3: session.renameSession refused (a process that cannot rename)
  launchHangs: boolean | ((spec: LaunchSpec) => boolean) = false; // a crash point: `session.launch` never answers and nothing is reserved
  binaryPath = '/opt/engine/2.1.283';
  declaresSystemPromptSnapshot = true; // P2-C: whether the binary declares --system-prompt-snapshot
  unavailable = false; // E10: every command answers host_unavailable (a supervisor main cannot reach)
  onCall: ((name: string) => void) | null = null; // E10: runs as each command arrives, before it is answered
  ptyHost: ((name: string, input: unknown) => unknown) | null = null; // P4 W2-A: answers the pty host's commands (a pane take-over's)
  // Ticket 851, M3: the host's prestarts as the spine sees them (the host's own rules are M2's, src/engine-host): at most
  // one hidden row, a newer prestart replacing it, `running` for the same launch, `adopt` taking it at a launch whose spec
  // (but for `sessionId`) and key match, any other launch, forget or withdraw of its generation ending it. `starts` counts
  // every engine start, a prestart's and a fresh launch's (an adoption starts none).
  // The xhigh panel (scalpel-2, finding 4): each admission keeps the spine's `request`, which a `running` answer moves to
  // the newer request, and a withdraw names by it (beside the generation, when the spine learned one).
  readonly prestarts = new Map<string, { generation: number; spec: LaunchSpec; key: string; owner: string; engineSessionId: SessionId; request?: string }>();
  readonly adoptions: LaunchSpec[] = [];
  readonly released: string[] = [];
  starts = 0;
  prestartGate: Promise<void> | null = null; // set: `session.prestart` is answered once it settles
  prestartReplyLost = false; // set: the next `session.prestart` is handled (admitted) but its reply never reaches the spine
  relayCached = true; // false: `engine.relayHealth.cached` finds no fresh check (a miss, answered null)
  // M3's fix wave: the connection the spine reaches this host on (its welcome, as the spine root reads it): null while
  // unreachable; `replaceProcess()` is a successor host process on a new connection, whose generations count from 1
  connection: object = {};
  link = (): object | null => (this.unavailable ? null : this.connection);
  private answerHold: Promise<void> | null = null;
  private generation = 0;
  private readonly readyListeners = new Set<() => void>(); // E10: the session service's, told at becomeReady()
  private readonly listeners = new Map<string, Set<(payload: unknown) => void>>();
  private hostState: HostState = { state: 'starting', pid: null, restarts: 0, revision: 0 };

  constructor(readonly disk: HostDisk = new HostDisk()) {}

  // The app restarted: no process survives; the state files, queues and registry do. E10: with `keep` the supervisor
  // kept its process table (live and exited rows) and their events; with `unavailable` main cannot reach it yet.
  afterRestart(opts: RestartOptions = {}): FakeEngineHost {
    const next = new FakeEngineHost(this.disk);
    if (opts.keep) {
      for (const [id, s] of this.table) next.table.set(id, s);
      for (const [id, events] of this.events) next.events.set(id, events);
    }
    next.unavailable = opts.unavailable ?? false;
    next.onCall = opts.onCall ?? null;
    return next;
  }

  // E10: the host answers again and streams (main's `ready` line); the session service's listeners run. `reachable:
  // false` keeps every command failing, as a request that fails right after the transition would.
  onReady = (listener: () => void): (() => void) => {
    this.readyListeners.add(listener);
    return () => this.readyListeners.delete(listener);
  };

  becomeReady(opts: { reachable?: boolean } = {}): void {
    this.unavailable = opts.reachable === false;
    for (const listener of [...this.readyListeners]) listener();
  }

  // M3's fix wave: the next `session.prestart` is admitted at once and its answer held until the returned release
  holdNextPrestartAnswer(): () => void {
    let release!: () => void;
    this.answerHold = new Promise<void>((resolve) => (release = resolve));
    return release;
  }

  // M3's fix wave: the engine host process is replaced (a restart, a handover): its prestarts died with the old
  // connection, and the successor's generations count from 1 again
  replaceProcess(): void {
    this.connection = {};
    this.generation = 0;
    this.prestarts.clear();
  }

  calledWith(name: string): unknown[] {
    return this.calls.filter((c) => c.name === name).map((c) => c.input);
  }

  // A live registry holder (an interactive `claude` or a `--bg` job).
  hold(sessionId: string, holder: RegistryRow['holder'], cwd: string | null, appSessionId: string | null = null, via?: string): void {
    this.disk.registry.push({ sessionId: sessionId as SessionId, holder, cwd, appSessionId: appSessionId as AppSessionId | null, ...(via === undefined ? {} : { via: via as SessionId }) });
  }

  // A reservation made by some other path (a session MAWS runs now), in `cwd`.
  reserve(appSessionId: string, over: Partial<EngineSessionStatus> = {}): EngineSessionStatus {
    const s = { ...statusOf(appSessionId), ...over } as EngineSessionStatus;
    this.table.set(appSessionId, s);
    return s;
  }

  // A launch left initializing (`ready: false`) reports ready (W2-A: a row the recovery waits for).
  readyNow(appSessionId: string): void {
    const s = this.table.get(appSessionId);
    if (s) this.setStatus({ ...s, process: 'ready', engineState: 'idle' });
  }

  // The lingering process of a stop answered `{ exited: false }` finally exits.
  exitNow(appSessionId: string): void {
    const s = this.table.get(appSessionId);
    if (!s) return;
    this.setStatus({ ...s, process: 'exited', exit: { code: null, signal: 'SIGKILL', reason: 'stop', at: T0, release: null /* C12 */ } });
    this.batch(appSessionId, [{ kind: 'process.exited', code: null, signal: 'SIGKILL', reason: 'stop', lostAttentionCount: 0, budget: null /* C12 */ }]);
  }

  readonly dispatch: HostDispatch = async (owner, command, input) => {
    const name = command as CommandName; // P5 O1 M5: the dispatch takes any registry's name
    if (owner === 'pty-host' && this.ptyHost !== null) return { ok: true, value: (await this.ptyHost(name, input)) as never };
    if (owner !== 'engine-host') throw new Error(`unexpected owner ${owner}`);
    this.calls.push({ name, input });
    this.onCall?.(name);
    if (this.unavailable) return { ok: false, error: { code: 'host_unavailable', message: 'the engine host is not connected' } };
    if (this.unknown.has(name)) return { ok: false, error: { code: 'unknown_command', message: `unknown command: ${name}` } }; // an older host's answer
    try {
      return { ok: true, value: (await this.answer(name, input as Record<string, unknown>)) as never };
    } catch (error) {
      return { ok: false, error: { code: 'internal', message: error instanceof Error ? error.message : String(error) } };
    }
  };

  onEvent = <N extends EventName>(name: N, listener: (payload: EventPayload<N>) => void): (() => void) => {
    let set = this.listeners.get(name);
    if (!set) this.listeners.set(name, (set = new Set()));
    const entry = listener as (payload: unknown) => void;
    set.add(entry);
    return () => set.delete(entry);
  };

  // IndexSessionSource's view of the host: never ready, so it does not sync; it still folds statuses.
  onState = (): (() => void) => () => {};
  onStreaming = (): (() => void) => () => {}; // E10
  snapshot = (): HostState => this.hostState;

  emitEvent<N extends EventName>(name: N, payload: EventPayload<N>): void {
    for (const listener of [...(this.listeners.get(name) ?? [])]) listener(payload);
  }

  private setStatus(s: EngineSessionStatus): void {
    this.table.set(s.appSessionId, s);
    this.emitEvent('session.status', { appSessionId: s.appSessionId, status: s });
  }

  private batch(appSessionId: string, payloads: Record<string, unknown>[]): void {
    const list = this.events.get(appSessionId) ?? [];
    const events = payloads.map(
      (p, i) =>
        ({ id: `${appSessionId}:fake:${list.length + i}:0`, sessionId: this.table.get(appSessionId)?.engineSessionId ?? 'unknown', at: T0, seq: list.length + i + 1, agentId: null, parentToolUseId: null, ...p }) as SessionEvent,
    );
    list.push(...events);
    this.events.set(appSessionId, list);
    this.emitEvent('session.eventBatch', { appSessionId: appSessionId as AppSessionId, events });
  }

  private async answer(name: CommandName, input: Record<string, unknown>): Promise<unknown> {
    const id = (input ?? {}).appSessionId as string;
    switch (name) {
      case 'engine.sessions':
        return [...this.table.values()];
      case 'engine.binaryInfo':
        return { path: this.binaryPath, testedVersion: '2.1.283', version: '2.1.283', ok: true, error: null, declaresSystemPromptSnapshot: this.declaresSystemPromptSnapshot };
      case 'engine.relayHealth':
        if (this.relayError !== null) throw new Error(this.relayError);
        return this.relay;
      case 'engine.relayHealth.cached': // ticket 851: the last check while fresh, never a probe
        if (this.relayError !== null) throw new Error(this.relayError);
        return this.relayCached ? this.relay : null;
      case 'fs.holders': {
        if (this.registryError !== null) throw new Error(this.registryError);
        const q = input as unknown as FsHoldersQuery;
        const ids = q.sessionIds === null ? null : new Set<string>(q.sessionIds);
        const dirs = q.directories === null ? null : new Set(await Promise.all(q.directories.map(canonical)));
        const holders = [];
        for (const { via, ...row } of this.disk.registry) {
          const cwd = row.cwd === null ? null : await canonical(row.cwd);
          if ((ids === null && dirs === null) || ids?.has(row.sessionId) || (via !== undefined && ids?.has(via)) || (cwd !== null && dirs?.has(cwd))) holders.push({ ...row, cwd });
        }
        return { refreshedAt: T0, holders };
      }
      case 'fs.continuation': { // board 940: the successor a transcript's last `continued-in` row names
        const next = this.continuations.get((input as { sessionId: string }).sessionId);
        if (next === 'unreadable') throw new Error('EACCES: the transcript cannot be read');
        if (next === 'missing') throw new Error(`${TRANSCRIPT_MISSING} ${(input as { sessionId: string }).sessionId}`);
        return next ?? null;
      }
      case 'fs.unfollow':
        if (this.unfollowError !== null) throw new Error(this.unfollowError);
        return undefined;
      case 'fs.bind':
      case 'fs.unbind':
        return undefined;
      case 'session.launch':
        return this.launch((input as { spec: LaunchSpec }).spec, (input as { adopt?: { key: string } }).adopt);
      case 'session.prestart': {
        await this.prestartGate;
        const { spec, key, owner, request } = input as unknown as { spec: LaunchSpec; key: string; owner: string; request?: string };
        if (this.released.includes(owner)) return { status: 'refused', generation: 0, reason: 'released owner' };
        const lost = this.prestartReplyLost;
        this.prestartReplyLost = false;
        const answered = (answer: { status: 'started' | 'running'; generation: number }) => {
          if (lost) throw new Error('the reply timed out'); // handled here, its reply dropped on the way back
          return answer;
        };
        const live = this.prestarts.get(spec.appSessionId);
        if (live && live.key === key && live.owner === owner && sameLaunch(live.spec, spec)) {
          live.request = request;
          return answered({ status: 'running', generation: live.generation });
        }
        this.prestarts.clear(); // one hidden row per host: the latest typing wins
        const generation = ++this.generation;
        this.starts += 1;
        this.prestarts.set(spec.appSessionId, { generation, spec, key, owner, engineSessionId: randomUUID() as SessionId, request });
        const held = this.answerHold;
        this.answerHold = null;
        await held; // admitted; the answer in transit
        return answered({ status: 'started', generation });
      }
      case 'session.prestart.withdraw': {
        const live = this.prestarts.get(id);
        const named = input.generation !== undefined || input.request !== undefined;
        if (live && named && (input.generation === undefined || live.generation === input.generation) && (input.request === undefined || live.request === input.request)) this.prestarts.delete(id);
        return undefined;
      }
      case 'session.prestart.release':
        this.released.push(input.owner as string);
        for (const [key, p] of this.prestarts) if (p.owner === input.owner) this.prestarts.delete(key);
        return undefined;
      case 'session.status': {
        const s = this.table.get(id);
        if (!s) throw new Error(`unknown session ${id}`);
        return s;
      }
      case 'session.events':
        return { events: this.events.get(id) ?? [], lastSeq: (this.events.get(id) ?? []).length, complete: true };
      case 'session.stop': {
        const s = this.table.get(id);
        if (!s) throw new Error(`unknown session ${id}`);
        const reason = input.reason as 'stop' | 'archive';
        if ((input.ifIdle === true || input.unlessWorking === true) && s.keepAlive.length > 0) return { exited: false, code: null, signal: null, skipped: true };
        if (!this.stopExits) {
          this.setStatus({ ...s, process: 'exiting' });
          return { exited: false, code: null, signal: null };
        }
        this.setStatus({ ...s, process: 'exited', exit: { code: 0, signal: null, reason, at: T0, release: null /* C12 */ } });
        this.batch(id, [{ kind: 'process.exited', code: 0, signal: null, reason, lostAttentionCount: 0, budget: null /* C12 */ }]);
        if (reason === 'archive') this.table.delete(id); // C3 releases an archived session's row at its exit
        return { exited: true, code: 0, signal: null };
      }
      case 'session.send': {
        const entry: QueueEntry = {
          queueId: randomUUID(), appSessionId: id as AppSessionId, content: input.content as QueueEntry['content'], createdAt: T0, state: 'submitting',
          messageUuid: randomUUID() as QueueEntry['messageUuid'], submittedAt: T0, uncertain: false, steer: false,
        };
        if (this.send === 'hang') return new Promise(() => {});
        if (this.send === 'refuse') throw new Error('send refused');
        this.disk.stores.add(id);
        this.disk.queues.set(id, [...(this.disk.queues.get(id) ?? []), entry]);
        if (this.send === 'persist-then-hang') return new Promise(() => {});
        if (this.send === 'queue') {
          Object.assign(entry, { state: 'queued', messageUuid: null, submittedAt: null });
          return { messageUuid: null, disposition: 'queued', queueId: entry.queueId };
        }
        return { messageUuid: entry.messageUuid, disposition: 'sent', queueId: entry.queueId };
      }
      case 'session.queue.list': {
        if (this.queueListError !== null) throw new Error(this.queueListError);
        if (this.disk.stores.has(id)) return { entries: this.disk.queues.get(id) ?? [], paused: false };
        if (this.table.has(id)) return { entries: [], paused: false };
        throw new Error(`unknown session ${id}`);
      }
      case 'session.forget': {
        this.prestarts.delete(id); // ticket 851: a forget ends the id's prestart
        const s = this.table.get(id);
        if (s && s.process !== 'exited') throw new Error(`already_live: process is ${s.process}`);
        this.table.delete(id);
        this.disk.stores.delete(id);
        this.disk.queues.delete(id);
        this.forgotten.push(id);
        return undefined;
      }
      case 'session.rewind':
        // C3's normaliser derives `boundary.rewind` from a successful answer, as the host's event log then holds it
        if (this.rewound) this.batch(id, [{ kind: 'boundary.rewind', targetMessageUuid: input.targetMessageUuid, precedingAssistantUuid: null, prefillText: null }]);
        return { rewound: this.rewound, reason: this.rewound ? null : 'not found', error: null, prefillText: null, precedingAssistantUuid: null, files: null };
      case 'session.applyDirectory':
        return undefined;
      case 'session.renameSession':
        if (this.renameError !== null) throw new Error(this.renameError);
        return undefined;
      default:
        throw new Error(`the fake host does not answer ${name}`);
    }
  }

  private async launch(spec: LaunchSpec, adopt?: { key: string }): Promise<LaunchResult> {
    if (this.launchHangs === true || (typeof this.launchHangs === 'function' && this.launchHangs(spec))) return new Promise(() => {});
    this.launches.push(spec);
    // ticket 851: an adoption takes the hidden row's engine; any other launch of the id ends it and starts afresh
    const prestart = this.prestarts.get(spec.appSessionId);
    this.prestarts.delete(spec.appSessionId);
    const adopted = adopt !== undefined && prestart !== undefined && prestart.key === adopt.key && sameLaunch(prestart.spec, spec) ? prestart : null;
    if (adopted) this.adoptions.push(spec);
    const script = this.script(spec);
    const answer = script.answer ?? 'launching';
    if (answer !== 'launching') {
      if ('relay' in answer) return { status: 'relay_unreachable', health: answer.relay };
      return { status: 'refused', reason: answer.refused, message: answer.message };
    }
    const existing = this.table.get(spec.appSessionId);
    if (existing && existing.process !== 'exited') return { status: 'refused', reason: 'already_live', message: `process is ${existing.process}` };
    const engineSessionId = adopted?.engineSessionId ?? ((spec.sessionId ?? (spec.resume && !spec.resume.fork ? spec.resume.sessionId : randomUUID())) as SessionId);
    if (!adopted) this.starts += 1;
    const launchId = randomUUID();
    const base: EngineSessionStatus = {
      ...statusOf(spec.appSessionId),
      engineSessionId,
      launchId,
      cwd: spec.cwd,
      process: 'starting',
      exit: null,
      turn: null,
      model: { requested: spec.model, resolved: spec.model === null ? 'claude-default' : `claude-${spec.model}` },
      effort: spec.effort,
      permissionMode: { requested: spec.permissionMode ?? 'default', effective: spec.permissionMode ?? 'default', refusal: null },
      gateway: { mode: spec.gateway, baseUrl: null, verified: 'pending', autoModeServer: 'unknown', localLane: null },
      trust: { attested: spec.trust !== null, recorded: null },
    };
    this.table.set(spec.appSessionId, base);
    this.disk.stores.add(spec.appSessionId);
    setTimeout(() => void this.play(spec, base, script), 0);
    return { status: 'launching', session: base };
  }

  private async play(spec: LaunchSpec, base: EngineSessionStatus, script: LaunchScript): Promise<void> {
    if (this.table.get(spec.appSessionId) !== base) return;
    this.setStatus({ ...base, process: 'initializing' });
    if (script.exit) {
      this.batch(spec.appSessionId, [{ kind: 'error.raised', scope: 'process', message: script.exit.error, code: script.exit.code ?? 'exited', toolUseId: null, taskId: null, requestId: null }]);
      this.setStatus({ ...base, process: 'exited', exit: { code: 1, signal: null, reason: 'crash', at: T0, release: null /* C12 */ } });
      this.batch(spec.appSessionId, [{ kind: 'process.exited', code: 1, signal: null, reason: 'crash', lostAttentionCount: 0, budget: null /* C12 */ }]);
      return;
    }
    if (script.ready === false) return;
    await script.onReady?.(spec, base.engineSessionId!);
    const recorded = script.recorded !== undefined ? script.recorded : spec.trust !== null ? true : null;
    this.setStatus({ ...base, process: 'ready', engineState: 'idle', trust: { attested: spec.trust !== null, recorded } });
  }
}

// Ticket 851: two launches are the same one when their specs are equal but for `sessionId` (the pin the guards mint).
function sameLaunch(a: LaunchSpec, b: LaunchSpec): boolean {
  const canonicalJson = (value: unknown): string =>
    Array.isArray(value) ? `[${value.map(canonicalJson).join(',')}]` : value !== null && typeof value === 'object' ? `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson((value as Record<string, unknown>)[k])}`).join(',')}}` : JSON.stringify(value);
  return canonicalJson({ ...a, sessionId: null }) === canonicalJson({ ...b, sessionId: null });
}

async function canonical(path: string): Promise<string> {
  try {
    return (await realpath(path)).normalize('NFC');
  } catch {
    return path.normalize('NFC');
  }
}

// A setup intent with every field at its `session.create` value, for tests.
export function intentFor(appSessionId: string, over: Partial<SetupIntent> = {}): SetupIntent {
  return {
    appSessionId: appSessionId as AppSessionId,
    projectId: null,
    createdAt: T0,
    updatedAt: T0,
    kind: 'create',
    source: null,
    location: { kind: 'directory', path: '/work' },
    additionalDirectories: [],
    model: null,
    effort: null,
    permissionMode: null,
    gateway: 'gateway',
    trust: 'unanswered',
    trustKey: null,
    message: null,
    draft: null,
    progress: { engineSessionId: null, worktree: null, trustRecorded: false, bootstrap: null, launch: null, send: null, lastFailure: null },
    ...over,
  };
}
