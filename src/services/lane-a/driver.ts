// The local lane A driver (P5 O9 M2, docs/doperpowers/plans/2026-10-28-p5-o9-lane-a.md): for every session on this
// machine held by a terminal or a `--bg` job, main finds whether its bridge (sminos's DX5 child) answers and, when it
// does, keeps the session's `LaneAState` and drives its controls through the bridge's socket. `laneA.*` answers the
// renderer.
//
// - Discovery: a session is probed (`GET /status`, 2 s) when its holder becomes foreign, when its socket appears in the
//   bridge directory (watched while any foreign session is held), and after its state stream ends. A probe that fails,
//   or answers another session, means no bridge: the session has no lane A state and stays read-only as today.
// - One state stream (`GET /events`) per live or starting bridged session, for as long as it is held and bridged: its
//   pending requests feed attention and its deliveries' fates come on it. On an end it resubscribes with backoff (0.5 s
//   doubling to 8 s, reset by a snapshot that holds for a minute). A starting bridge becomes live by it: the child holds
//   the subscription until the mod's first resync, and the first snapshot re-reads `/status`.
// - Each watch (`laneA.watch`, one per page) is a stream of its own, whose own snapshot seeds that watcher; its events go
//   out as `laneA.plane` reshaped to DX4 (./reshape.ts). A stream that ends under a live watch is announced as a reset
//   and resubscribed.
// - Jobs and subagents: while a session has a watch, it is followed (./follow.ts): its transcript (./transcript-jobs.ts),
//   the engine host's listing of its agents' sidecars, its parent agents' own transcripts and the bridge's agents (the
//   state stream's, ./agents.ts). Its background shells and monitors and its subagents, derived by sminos's rules
//   (./jobs.ts) only when one of those changed, go to each watch in its snapshot and as a `subagents` message each time
//   they change (UX wave U8d M2). When the session's holder ends, or its bridge goes and the holder's process with it,
//   its process is taken as gone: each watch hears its running jobs and agents `exited` before it ends. A bridge that
//   goes while the holder's process runs (its socket gone, its child restarted) is not that (ticket 701): each watch ends
//   on the body as last heard, which the window no longer takes to run (status unknown) until the bridge answers again. A stop is refused for a job the transcript holds
//   ended. The body names its origin (the fence review's ruling): the holder of the bridge child whose agents it holds,
//   as the probe that opened that child's stream saw it. A holder that moves to another process reprobes in place, so
//   the body goes on naming the last child's holder, its final body included, until the next child's snapshot replaces
//   that child's agents. A child's process is the launch it answers with, tied one to one to the holder a probe asked
//   under, so a child that answers before the index names its process's holder reads as that holder once it does.
//   `/status` and the stream are two connections: a stream whose snapshot names another child (its `pid`, the child's
//   own, as `/status` names it) than the probe found is ended unread and the session probed again.
// - Controls post `POST /command?wait=10000` carrying the launch `/status` named. A 504 or a closed socket is `unknown`:
//   the op may have run. Nothing is retried on its own but `deliver` (./deliveries.ts). Decisions are built from typed
//   fields (./decisions.ts) after a fresh `GET /requests/<id>`, with `by: 'maws'`. `from` is never sent. RW6: a Stop and
//   an answer act on what the window showed (@shared/lane-a/presented): a launch or turn gone, or a request settled and
//   raised again, is refused before anything is posted, and the turn's id or the request's appearance goes along where
//   the sminos takes it, for its own check as it acts. A decision the
//   bridge refuses with a 409 that names no winner is read again (UX wave U1a, decision 8; §G's result table).
// - An answer the bridge took (UX wave U1's UC-1, U1a's Interfaces §B): the bridge says nothing on its stream until its
//   `settled`, so the driver tells its `onAccepted` listeners (the lane A list) at its own decision's 200, and when this
//   machine's endpoint says sminos took one over the link (`laneA.accepted`, naming the engine session it drives).
// - Media (M7): an upload is checked, saved under the session's own directory and handed to the bridge's `media` op
//   (./media.ts), retried under its upload id; the roots it wrote are swept once no upload went to them for a day.
// - The uid boundary (RL §5.11): the driver authenticates nothing and is authorized by the uid, as `sminos steer` is, so
//   it makes the checks sminos's daemon makes on a remote RPC itself.
// - Across the move (board 940, docs/doperpowers/specs/2026-12-01-continued-session-design.md, §5): ← in the terminal
//   moves the session to the background host under a new engine id, and the index re-points the record, naming the old
//   id in `continuedFrom`. The driver keeps the session and re-points it in place: the old bridge's state stream becomes
//   a drain, read only for the old sends' fates and closed when none is open, when it ends or at the move's window's end;
//   the session takes the successor's id with a fresh fold, and its watches and follow start over; the old lane's
//   unsettled sends keep their places at the head of the successor's lane (./deliveries.ts), which posts nothing until
//   the successor's bridge is live. Until then, within the window, the state is `starting` with `moving` set, and only a
//   send is taken. A bridge that says its session moved, with no continuation, reads `none` with where it went: every op
//   is refused `moved`, a send before any key is taken.
//
// The spine's (P5 O3-C; O3 Decision Log 13): a library module under src/services/ (rule A), composed by startSpine
// while the run holds spine.lock, so O3-D moves it into `mawsd` with the rest of the spine.
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { RequestAnswer } from '@shared/engine/answers';
import type { SessionRecord } from '@shared/graph/session';
import type { AppSessionId } from '@shared/graph/ids';
import type { ClientRef } from '@shared/ipc/client';
import type { CommandName, EventPayload } from '@shared/ipc/schema';
import type { SubagentEntry } from '@shared/ipc/schema/fs';
import type { AcceptedAt, ControlResult, DeliveryKey, LaneAAnswerOutput, LaneACatalog, LaneADelivery, LaneAPresentedAnswer, LaneAPresentedStop, LaneASendOutput, LaneAState } from '@shared/ipc/schema/lane-a';
import { holderOrigin } from '@shared/lane-a/agents';
import { reportsMode } from '@shared/lane-a/mode';
import { presentedAnswerOf, REQUEST_CHANGED_WORDS, sameRequestShown, staleStop, TURN_CONTROL, TURN_ENDED } from '@shared/lane-a/presented'; // RW6
import type { ServiceHandler } from '@shared/spine/bus';
import { createGitRunner, type GitRun } from '../git/runner';
import { BridgeAgents } from './agents';
import { BridgeUnreachable, call, subscribe, type BridgeAnswer, type EventStream } from './bridge-client';
import { decisionFor } from './decisions';
import { DeliveryFates, DeliveryLane, fileSeqStore, LANE_TIMING, MOVED_UNKNOWN_REASON, type LaneTiming, type PostResult, type SeqStore } from './deliveries';
import { bridgeSocket, watchBridgeDir, type BridgeDirWatch } from './discovery';
import { SessionFollow } from './follow';
import { sendMedia, uploadRecords } from './media';
import { NO_SUBAGENTS, Reshaper } from './reshape';
import { classify, MOVED_REASON, MOVING_REASON, SessionFold, type BridgeState, type MainTool, type Moved } from './state';
import { TranscriptJobs } from './transcript-jobs';
import { Work, type Settling } from '../work'; // P5 O3-D M2

export interface LaneATiming {
  probeMs: number;
  commandWaitMs: number; // a command's `?wait=`; the socket waits a little longer
  requestMs: number; // a request's re-read before a decision
  decisionMs: number; // a decision's post (an async question's answer is relayed to the mod, up to 5 s)
  backoff: { firstMs: number; maxMs: number; healthyMs: number };
  dirPollMs: number;
  jobsPollMs: number; // how often a watched session's transcripts are read for its jobs and subagents
  sweepMs: number; // how often the upload roots are swept of those a day old (M7)
  // Board 940: the move's one window, from the re-point, bounding the drain, a held place and the wait for the successor's
  // bridge; and, before any re-point, how long a `moved` refusal waits for one
  moveWindowMs: number;
  lane: LaneTiming;
}

export const MOVE_WINDOW_MS = 10_000;

export const BRIDGE_SLACK_MS = 2_000; // a bridge command's socket deadline past its `wait`

export const LANE_A_TIMING: LaneATiming = {
  probeMs: 2000,
  commandWaitMs: 10_000,
  requestMs: 5000,
  decisionMs: 10_000,
  backoff: { firstMs: 500, maxMs: 8000, healthyMs: 60_000 },
  dirPollMs: 2000,
  jobsPollMs: 1000,
  sweepMs: 3600_000,
  moveWindowMs: MOVE_WINDOW_MS,
  lane: LANE_TIMING,
};

type LaneAEvent = 'laneA.changed' | 'laneA.plane';

export interface LaneADeps {
  // The state and page requests are identical on the wire. An unpackaged E2E
  // observer can correlate the page without changing the bridge protocol.
  watchContext?: import('node:diagnostics_channel').Channel;
  machine: string; // this machine's MachineRef: the delivery writer's and the plane's envelope's
  home: string | Promise<string>; // the sminos home (./discovery.ts `sminosHome`); a rejection leaves lane A off
  userData: string;
  transcript?(appId: AppSessionId, engineSessionId: string): Promise<string | null>; // the session's transcript path, null while none is known
  emit<N extends LaneAEvent>(name: N, payload: EventPayload<N>): void;
  log?(line: string): void;
  git?: GitRun; // the uploads' exclude entry (M7); main's read runner by default
  timing?: Partial<LaneATiming>;
  // UX wave U8d M2: the engine host's listing of a session's agents (`fs.subagents`; a rejection is a failed read), its
  // change (`fs.subagentsChanged`), and the host streaming again. Without them a session lists no agents.
  subagents?(appId: AppSessionId): Promise<SubagentEntry[]>;
  onSubagentsChanged?(listener: (appId: AppSessionId, agents: SubagentEntry[]) => void): () => void;
  onHostStreaming?(listener: () => void): () => void;
  processAlive?(pid: number): boolean; // whether a holder's process runs (ticket 701); `kill(pid, 0)` by default
}

export interface SessionHold {
  appId: AppSessionId;
  engineSessionId: string | null;
  holder: SessionRecord['holder'];
  continuedFrom?: readonly string[]; // board 940: the record's superseded engine ids, oldest first (X1)
  held?: SessionRecord['held']; // what the engine's own record of the process says of it
}

// What main's own consumers of a bridged session read (P5 O9 M6: its attention items and its digest): its state, whether
// the state stream holds a current snapshot (`fresh`: false from the stream's end until its next snapshot, while what it
// said of the pending requests may be out of date), and the main loop's latest tool call. Null: the session left lane A.
export interface LaneAView {
  state: LaneAState;
  fresh: boolean;
  launch: string | null; // RW10 X8: the child whose stream this is, which raised what it lists; `state.launch` is the last probe's
  tool: MainTool | null;
}
export type LaneAListener = (appId: AppSessionId, view: LaneAView | null) => void;
/** The bridge took an answer to `request` of the session (UC-1): its 200, heard here or by this machine's endpoint. */
export type LaneAAcceptedListener = (appId: AppSessionId, request: string, at?: AcceptedAt) => void;

type ReadKind = 'usage' | 'config' | 'settings' | 'mcp' | 'status' | 'rows' | 'diff' | 'output';
type ReadOutput = { ok: true; result: unknown } | { ok: false; code: 'no-bridge' | 'unsupported' | 'timeout' | 'busy' | 'failed'; message: string };

class Backoff {
  private attempts = 0;
  private healthy: NodeJS.Timeout | null = null;
  constructor(private readonly timing: LaneATiming['backoff']) {}
  next(): number {
    const delay = Math.min(this.timing.firstMs * 2 ** this.attempts, this.timing.maxMs);
    this.attempts += 1;
    return delay;
  }
  holding(): void {
    this.broke();
    this.healthy = setTimeout(() => (this.attempts = 0), this.timing.healthyMs);
    this.healthy.unref();
  }
  broke(): void {
    if (this.healthy) clearTimeout(this.healthy);
    this.healthy = null;
  }
}

interface Watch {
  id: string;
  stream: EventStream | null;
  reshaper: Reshaper | null; // the last stream's that opened, kept while the next is asked for, so the final body reaches it
  open: boolean; // the current stream's snapshot came: it carries what follows (a broken or unanswered one does not)
  backoff: Backoff;
  timer: NodeJS.Timeout | null;
  offGone: () => void;
  ended: boolean;
  body: string | null; // the subagents and jobs it last carried, as JSON
}

interface Session {
  appId: AppSessionId;
  engine: string;
  continues: readonly string[]; // the engine sessions whose conversation this one provably continues (board 940)
  idle: boolean; // the engine's record of the holder says that nothing runs in the session
  idleAt: string | null; // since when it says so, or last did
  holder: string; // the holder, as an origin (`holderOrigin`): a new process holding the same session is probed again
  streamed: string | null; // RW10 X8: the launch whose snapshot the fold holds
  child: { holder: string; launch: string | null } | null; // U8d: whose agents are held: their stream's probe (the header)
  launches: Map<string, string>; // U8d: the holder each launch of the session is, tied one to one (the header)
  socket: { path: string; fits: boolean };
  status: Record<string, unknown> | null;
  bridge: BridgeState | null; // null: no bridge answered; the session is not lane A
  fold: SessionFold;
  stream: EventStream | null;
  snapshotted: boolean; // the current state stream's snapshot came
  backoff: Backoff;
  reconnect: NodeJS.Timeout | null;
  probing: boolean;
  again: boolean;
  lane: DeliveryLane;
  previous: DeliveryLane | null; // board 940: the old session's lane, whose entries are reported until they expire
  move: { timer: NodeJS.Timeout; drain: EventStream | null } | null; // board 940: from the re-point to its window's end
  moving: boolean; // board 940: from the re-point until the successor's bridge is live, within the window
  movedProbe: NodeJS.Timeout | null; // board 940: the probe at the end of a moved bridge's grace, once it went away
  watches: Map<string, Watch>;
  modelChain: Promise<unknown>;
  modelRead: EventStream | null; // the state stream whose session's model was asked for (`readModel`)
  agents: BridgeAgents; // the bridge's, from the state stream: kept while it reconnects, none once the bridge goes
  follow: SessionFollow | null; // while it has a watch
  gone: boolean;
}

const NO_BRIDGE = 'this session has no bridge MAWS can drive';
const record = (value: unknown): Record<string, unknown> | null => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null);
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);
const refused = (code: string, message: string): ControlResult => ({ state: 'refused', code, message });
// Board 940: where a moved session continues, as its bridge names it (sminos's `movedReason`): the alias and short id
// Board 940: a control admitted under one engine session whose post would now go to its successor's bridge (M4 review, 5)
const STARTING_REASON = 'the session’s bridge is starting';
const RETARGETED = 'the session moved to the background before this was sent; nothing was sent';
const movedName = (m: Moved): string | null => (m.successor === null ? null : m.alias !== null ? `${m.alias} (${m.successor.slice(0, 8)})` : m.successor.slice(0, 8));

// `kill(pid, 0)`: delivered means alive, EPERM alive under another user; anything else gone.
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

// U8d: the origin the session's body names (the header): the holder its held agents' launch is tied to, else the holder
// their stream's probe asked under; null before any stream.
function originOf(s: Session): string | null {
  if (s.child === null) return null;
  return (s.child.launch === null ? undefined : s.launches.get(s.child.launch)) ?? s.child.holder;
}

export interface LaneADriver {
  observe(hold: SessionHold): void;
  forget(appId: AppSessionId): void;
  list(): LaneAState[];
  state(appId: AppSessionId): LaneAState | null;
  catalog(appId: AppSessionId): LaneACatalog | null;
  watch(appId: AppSessionId, client: ClientRef): { watch: string };
  unwatch(appId: AppSessionId, watch: string): void;
  read(appId: AppSessionId, kind: ReadKind, args?: Record<string, unknown>): Promise<ReadOutput>;
  /** RW6: `conversation`, here and below: the engine session it was pressed in (`strays`). */
  send(appId: AppSessionId, text: string, conversation?: string): Promise<LaneASendOutput>;
  interrupt(appId: AppSessionId, presented?: LaneAPresentedStop): Promise<ControlResult>;
  answer(appId: AppSessionId, request: string, answer: RequestAnswer, presented?: LaneAPresentedAnswer): Promise<LaneAAnswerOutput>;
  model(appId: AppSessionId, change: { model?: string | null; effort?: string | null }): Promise<ControlResult>;
  command(appId: AppSessionId, name: string, args: string, conversation?: string): Promise<ControlResult>;
  btw(appId: AppSessionId, prompt: string): Promise<ControlResult>;
  compact(appId: AppSessionId, instructions?: string): Promise<ControlResult>;
  stopAgent(appId: AppSessionId, agentId: string): Promise<ControlResult>;
  tell(appId: AppSessionId, agentId: string, text: string): Promise<ControlResult>;
  stopTask(appId: AppSessionId, taskId: string): Promise<ControlResult>;
  media(appId: AppSessionId, files: readonly { name: string; mediaType: string; data: string }[], conversation?: string): Promise<ControlResult>;
  onChange(listener: LaneAListener): () => void; // M6: each session's view as it changes, from now on
  /** UC-1: this machine's endpoint heard sminos take an answer to `request` of the engine session `engineSessionId`. A
   * session the driver does not drive (or whose bridge is not live) changes nothing. */
  accepted(engineSessionId: string, request: string, at?: AcceptedAt): void;
  /** RW6: what became of a send of this driver's, whichever session it is in by now (`DeliveryFates`). */
  fate(key: DeliveryKey): LaneADelivery | null;
  onAccepted(listener: LaneAAcceptedListener): () => void; // UC-1: each answer the bridge took, from now on
  readonly probes: Settling; // P5 O3-D M2 (Interfaces §A, D27): the probes in flight, which a release waits for
  stop(): void;
}

export function createLaneADriver(deps: LaneADeps): LaneADriver {
  const timing: LaneATiming = { ...LANE_A_TIMING, ...deps.timing };
  const log = deps.log ?? ((line: string) => console.log(`[lane-a] ${line}`));
  const processAlive = deps.processAlive ?? alive;
  const writer = `maws/${deps.machine}`;
  const sessions = new Map<AppSessionId, Session>();
  const highWater = new Map<AppSessionId, number>(); // board 940: each app session's last send seq, kept past its drop
  let seqs: SeqStore | null = null;
  let home: string | null = null;
  let disabled = false;
  let dirWatch: BridgeDirWatch | null = null;
  let stopped = false;
  const warned = new Set<string>();
  const listeners = new Set<LaneAListener>();
  const acceptedListeners = new Set<LaneAAcceptedListener>();
  const tellAccepted = (appId: AppSessionId, request: string, at?: AcceptedAt) => {
    for (const listener of acceptedListeners) listener(appId, request, at);
  };
  const probing = new Work(); // P5 O3-D M2
  const fates = new DeliveryFates(); // RW6
  const uploads = uploadRecords(join(deps.userData, 'lane-a', 'uploads.json'), { log });
  let git: GitRun | null = deps.git ?? null;
  const sweep = () => {
    try {
      const swept = uploads.sweep();
      if (swept > 0) log(`swept ${swept} upload root${swept === 1 ? '' : 's'} no upload went to for a day`);
    } catch (error) {
      log(`the upload roots were not swept (${error instanceof Error ? error.message : String(error)})`);
    }
  };
  const sweeper = setInterval(sweep, timing.sweepMs);
  sweeper.unref();
  setImmediate(() => {
    if (!stopped) sweep();
  });

  // U8d M2: the host's word on a session's agents, for a session followed
  const offSubagents = deps.onSubagentsChanged?.((appId, agents) => sessions.get(appId)?.follow?.listingChanged(agents)) ?? (() => {});
  const offStreaming = deps.onHostStreaming?.(() => {
    for (const s of sessions.values()) s.follow?.hostStreaming();
  }) ?? (() => {});

  void Promise.resolve(deps.home).then(
    (resolved) => {
      if (stopped) return;
      home = resolved;
      for (const s of sessions.values()) s.socket = bridgeSocket(resolved, s.engine);
      syncDirWatch();
      for (const s of sessions.values()) void probe(s);
    },
    (error: unknown) => {
      disabled = true;
      log(`off: ${error instanceof Error ? error.message : String(error)}`);
    },
  );

  // ---- discovery ------------------------------------------------------------------------------------------------------
  function syncDirWatch(): void {
    if (home === null) return;
    if (sessions.size > 0 && dirWatch === null) {
      dirWatch = watchBridgeDir(home, (name) => onDirChange(name), { pollMs: timing.dirPollMs });
    } else if (sessions.size === 0 && dirWatch !== null) {
      dirWatch.close();
      dirWatch = null;
    }
  }

  function onDirChange(name: string | null): void {
    if (name !== null && (name.startsWith('.') || !name.endsWith('.sock'))) return; // a socket bound at its temporary name, a kept <id>.json
    const engine = name?.slice(0, -'.sock'.length);
    for (const s of sessions.values()) {
      if (engine === undefined ? s.bridge === null : s.engine === engine) void probe(s);
    }
  }

  // P5 O3-D M2: each probe counted to its end
  function probe(s: Session): Promise<void> {
    return probing.track(probeOnce(s));
  }

  async function probeOnce(s: Session): Promise<void> {
    if (s.gone || home === null || disabled) return;
    if (s.probing) {
      s.again = true;
      return;
    }
    s.probing = true;
    try {
      do {
        s.again = false;
        const asked = s.holder; // U8d: the child that answers is this holder's
        const status = await statusOf(s);
        if (s.gone) return;
        apply(s, status, asked);
      } while (s.again && !s.gone);
    } finally {
      s.probing = false;
    }
  }

  async function statusOf(s: Session): Promise<Record<string, unknown> | null> {
    if (!s.socket.fits) {
      if (!warned.has(s.engine)) log(`${s.engine}: its bridge's socket path is over 103 bytes (${s.socket.path}); a shorter SMINOS_HOME fixes it`);
      warned.add(s.engine);
      return null;
    }
    try {
      const answer = await call(s.socket.path, 'GET', '/status', undefined, timing.probeMs);
      return answer.status === 200 && answer.body?.session === s.engine ? answer.body : null;
    } catch {
      return null; // no socket, a stale one, a timeout
    }
  }

  // `holder`: the holder the probe asked under. The launch that answered is tied to it when neither is tied to another.
  function apply(s: Session, status: Record<string, unknown> | null, holder: string): void {
    if (status !== null) s.lane.refuseUnposted(); // board 940: a bridge answers, so what `keepUnposted` kept waits for no re-point
    if (status === null) {
      if (s.moving) return; // board 940: the successor's bridge not up yet is not its process gone
      if (movedGrace(s)) return; // board 940: the bridge said moved and its process went (`/background`), the re-point to come
      unbridge(s, 'the session’s bridge went away');
      return;
    }
    const launch = typeof status.launch === 'string' ? status.launch : null;
    const origin = originOf(s);
    if (launch !== null && !s.launches.has(launch) && ![...s.launches.values()].includes(holder)) s.launches.set(launch, holder);
    s.status = status;
    s.bridge = classify(status);
    if (s.bridge.bridge === 'live' || s.bridge.bridge === 'starting') openState(s, holder, launch, typeof status.pid === 'number' ? status.pid : null);
    else {
      closeState(s);
      endWatches(s, s.bridge.reason ?? NO_BRIDGE);
      s.agents.clear(); // nothing drives it: what its bridge held is read again from a stream's snapshot
    }
    if (originOf(s) !== origin) s.follow?.bridgeChanged(); // the held agents' launch was just tied to its holder
    bridgeUp(s);
    changed(s);
  }

  // Board 940 (M4 review, 3): a bridge that said its session moved and then went away is held as it was for the move's
  // window from its word, so its lane keeps waiting for the re-point (nothing dropped) and the state keeps its notice;
  // `/background` ends the terminal's process, and its bridge with it, about a second before the index re-points. The
  // word is the lane's wait for a re-point, whichever connection said it: the stream, or a `deliver` answered `moved`.
  // Probed again at the window's end, when its going is read as any bridge's.
  function movedGrace(s: Session): boolean {
    const since = s.lane.awaitingSince;
    if (since === null) return false;
    const left = since + timing.moveWindowMs - Date.now();
    if (left <= 0) return false;
    closeState(s);
    if (s.movedProbe === null) {
      s.movedProbe = setTimeout(() => {
        s.movedProbe = null;
        void probe(s);
      }, left);
      s.movedProbe.unref();
    }
    return true;
  }

  // Board 940 (M4 review round 2, 3): a successor whose lane is still gated is not live, though its `/status` says so,
  // until the check that opens the gate passes (its state stream's snapshot in): it takes no send it could not post.
  function ready(s: Session): BridgeState {
    if (s.bridge === null) return { bridge: 'none', reason: NO_BRIDGE };
    return s.bridge.bridge === 'live' && s.lane.isGated ? { bridge: 'starting', reason: STARTING_REASON } : s.bridge;
  }

  // Board 940: the bridge is live and its state stream's snapshot in, so a successor's lane may post, and a move is over.
  // A bridge whose snapshot already says its session moved is not live for that (M4 review, 7).
  function bridgeUp(s: Session): void {
    if (s.bridge?.bridge !== 'live' || s.stream === null || !s.snapshotted || s.fold.moved() !== null) return;
    s.lane.openGate();
    s.moving = false;
    if (s.watches.size > 0) void readModel(s);
  }

  // A `/model` typed in the terminal has no event, so until the session's next request the fold knows only the model its
  // bridge read when it loaded, hours ago for a session attached late. The engine is asked at each watch, and once per
  // state stream while one is open (its snapshot says the loaded model again): a session nobody watches is asked nothing.
  async function readModel(s: Session): Promise<void> {
    if (!s.fold.modelIsLoads || notLive(s) !== null || s.modelRead === s.stream) return;
    if (!strings(record(s.status?.capabilities)?.reads).includes('status')) return;
    s.modelRead = s.stream;
    const fold = s.fold;
    const read = await post(s, { op: 'read', what: 'status' }, launchOf(s), s.engine);
    const result = read.kind === 'answer' && read.status === 200 && read.body?.ok === true ? record(read.body.result) : null;
    if (s.gone || s.fold !== fold || typeof result?.model !== 'string') return;
    if (fold.modelNow(result.model)) changed(s);
  }

  function unbridge(s: Session, reason: string): void {
    closeState(s);
    const gone = !holderRuns(s) && !custody(s); // its bridge went with its process
    if (gone) s.follow?.processGone();
    endWatches(s, reason);
    s.agents.clear(); // what the gone bridge held runs no more (its last body kept each spawn)
    // board 940: a process gone may have moved to the background (`/background` ends it before its bridge says so), and a
    // send never posted is carried should the re-point come, so it waits the window for it (the panel's scalpel-3#1)
    if (gone) s.lane.keepUnposted(reason);
    else s.lane.dropQueued(reason);
    if (s.bridge === null) return;
    s.bridge = null;
    s.status = null;
    changed(s);
  }

  // Whether the process the session's holder names still runs. The registry learns an exit on its own poll, so its record
  // can still name a process whose bridge went because it ended; the process itself says.
  function holderRuns(s: Session): boolean {
    const pid = Number(s.holder.split(':')[1]); // `terminal:<pid>`, `background_job:<pid>:<jobId>`
    return Number.isSafeInteger(pid) && pid > 0 && processAlive(pid);
  }

  // Board 940: custody, a background job's hold with no pid while the session moves to it (§2): it names no process, so
  // it is never read as one gone.
  const custody = (s: Session): boolean => s.holder.startsWith('background_job:null:');

  // ---- the state stream -----------------------------------------------------------------------------------------------
  // `holder` and `launch`: the probe that opened this stream, and the child that answered it (`pid`, its own). The held
  // agents are that child's from its snapshot on; until then the last child's, kept while the stream reconnects, are
  // still held. A snapshot of another child (a replacement took the socket after the probe) is not read.
  function openState(s: Session, holder: string, launch: string | null, pid: number | null): void {
    if (s.stream !== null || s.reconnect !== null) return;
    s.snapshotted = false;
    if (s.agents.list() === null) s.child = { holder, launch }; // no child's agents are held: what follows is this one's
    const stream: EventStream = subscribe(s.socket.path, {
      onLines: (lines) => {
        if (s.move?.drain === stream) return drained(s, lines);
        if (s.stream !== stream) return;
        let dirty = false;
        const movedBefore = s.fold.moved() !== null;
        const toolBefore = JSON.stringify(s.fold.mainTool());
        const agentsBefore = s.agents.version;
        const originBefore = originOf(s);
        for (const line of lines) {
          if (!s.snapshotted) {
            if (line.type !== 'snapshot') return stateEnded(s, stream, 'the stream did not open with a snapshot');
            if (pid !== null && typeof line.pid === 'number' && line.pid !== pid) return stateEnded(s, stream, 'the stream opened on another bridge child than its probe found');
            s.snapshotted = true;
            s.streamed = launch;
            s.fold.snapshot(line, launch);
            s.child = { holder, launch }; // its agents replace the last child's
            s.agents.snapshot(line.agents);
            s.lane.snapshotArrived();
            s.backoff.holding();
            bridgeUp(s);
            void probe(s); // a starting bridge's first snapshot: /status again, which names it live
            dirty = true;
          } else if (line.type === 'gap') {
            return stateEnded(s, stream, 'the bridge’s stream lost events');
          } else if (line.type === 'delivered' && line.outcome === 'held') {
            if (line.hold === 'panel' || line.hold === 'stalled' || line.hold === null) s.lane.hold(record(line.key) ?? {}, line.hold); // any other: a newer bridge's, unknown here
          } else if (line.type === 'delivered') {
            delivered(s.lane, line);
          } else if (line.type === 'agent') s.agents.event(line);
          else if (s.fold.event(line)) dirty = true;
        }
        if (!movedBefore && s.fold.moved() !== null) s.lane.awaitMove(); // board 940: nothing more is posted to a bridge that moved
        if (s.agents.version !== agentsBefore || originOf(s) !== originBefore) s.follow?.bridgeChanged();
        if (dirty) changed(s);
        else if (JSON.stringify(s.fold.mainTool()) !== toolBefore) tell(s);
      },
      onEnd: (reason) => (s.move?.drain === stream ? drainEnded(s) : stateEnded(s, stream, reason)),
    });
    s.stream = stream;
  }

  // A `delivered` line, for the lane whose sends it names: a hold, or a fate with the bridge's code (board 940: `moved`).
  // A `moved` refusal's `successor` is not kept: no delivery field carries it, and the fold reads where the session went
  // from the bridge's `session` `moved` lines.
  function delivered(lane: DeliveryLane, line: Record<string, unknown>): void {
    const key = record(line.key) ?? {};
    if (line.outcome === 'held') {
      if (line.hold === 'panel' || line.hold === 'stalled' || line.hold === null) lane.hold(key, line.hold); // any other: a newer bridge's, unknown here
      return;
    }
    lane.fate(key, String(line.outcome), typeof line.uuid === 'string' ? line.uuid : undefined, typeof line.reason === 'string' ? line.reason : undefined, typeof line.code === 'string' ? line.code : undefined);
  }

  // ---- the move (board 940) ---------------------------------------------------------------------------------------------
  // The old bridge's stream after the re-point: read only for the old sends' fates, closed once none is open.
  function drained(s: Session, lines: Record<string, unknown>[]): void {
    for (const line of lines) if (line.type === 'delivered' && s.previous !== null) delivered(s.previous, line);
    if (s.previous?.unsettled !== true) closeDrain(s);
  }

  // It ended by itself: what it would have named is unknown now, but for a first post still out, whose answer may yet
  // prove its send never entered (`fatesGone`).
  function drainEnded(s: Session): void {
    closeDrain(s);
    s.previous?.fatesGone(MOVED_UNKNOWN_REASON);
  }

  function closeDrain(s: Session): void {
    s.move?.drain?.close();
    if (s.move) s.move.drain = null;
  }

  // The session continues as `engine`, held by `holder`: re-pointed in place, its unsettled sends kept in their places.
  function repoint(s: Session, engine: string, holder: string): void {
    if (s.move !== null) endMove(s); // a second move inside the window: the first one's ends first
    const drain = s.stream !== null && s.snapshotted ? s.stream : null;
    if (drain === null) s.stream?.close(); // no snapshot, so no send's fate is on it
    s.stream = null;
    if (s.reconnect) clearTimeout(s.reconnect);
    s.reconnect = null;
    s.backoff.broke();
    s.backoff = new Backoff(timing.backoff); // the successor's bridge has failed no subscription yet
    const old = s.lane;
    s.engine = engine;
    s.holder = holder;
    s.child = null;
    s.launches = new Map();
    s.socket = home === null ? { path: '', fits: false } : bridgeSocket(home, engine);
    s.status = null;
    s.bridge = null;
    s.fold = new SessionFold(engine);
    if (s.movedProbe) clearTimeout(s.movedProbe);
    s.movedProbe = null;
    s.snapshotted = false;
    s.agents = new BridgeAgents();
    s.moving = true; // from here on the state says the move, never null
    s.lane = laneOf(s, true);
    s.previous = old;
    try {
      s.lane.adopt(old);
    } catch (error) {
      log(`${engine}: the sends of the session it continues could not be numbered again (${error instanceof Error ? error.message : String(error)})`);
      old.close('the sends could not be numbered for the session’s successor');
    }
    s.move = { drain, timer: setTimeout(() => endMove(s), timing.moveWindowMs) };
    s.move.timer.unref();
    if (drain === null) old.fatesGone(MOVED_UNKNOWN_REASON); // no stream left to name a held send's fate
    if (!old.unsettled) closeDrain(s);
    if (s.follow !== null) {
      unfollow(s);
      follow(s); // the successor's, reading the transcript the record describes
    }
    for (const w of [...s.watches.values()]) if (w.stream !== null) watchEnded(s, w, w.stream); // told to start over
    changed(s);
    void probe(s);
  }

  // The move's window ends: the drain is closed, a place still held is unconfirmed, and a successor whose bridge is not
  // live reads as any session whose bridge is missing or starting, what waits for it refused.
  function endMove(s: Session): void {
    if (s.move === null) return;
    clearTimeout(s.move.timer);
    closeDrain(s);
    s.move = null;
    s.previous?.releaseHeld(MOVED_UNKNOWN_REASON);
    if (!s.moving) return;
    s.lane.refuseWaiting(s.bridge?.reason ?? NO_BRIDGE); // published while the state still shows them (M4 review, 4)
    s.moving = false;
    if (s.bridge === null) unbridge(s, NO_BRIDGE);
    changed(s);
  }

  function stateEnded(s: Session, stream: EventStream, reason: string): void {
    if (s.stream !== stream) return;
    stream.close();
    s.stream = null;
    s.backoff.broke();
    if (s.snapshotted) s.lane.streamLost();
    if (s.gone) return;
    tell(s); // its requests are no longer current
    const delay = s.backoff.next();
    log(`${s.engine}: its state stream ended (${reason}); again in ${delay} ms`);
    s.reconnect = setTimeout(() => {
      s.reconnect = null;
      void probe(s);
    }, delay);
    s.reconnect.unref();
  }

  function closeState(s: Session): void {
    // A stream closed here (discovery found no bridge, or another state) ends without `onEnd`, so the lane is told
    // itself: the fates its sends were waiting for went with it.
    if (s.stream !== null && s.snapshotted) s.lane.streamLost();
    s.stream?.close();
    s.stream = null;
    if (s.reconnect) clearTimeout(s.reconnect);
    s.reconnect = null;
    s.backoff.broke();
  }

  // ---- watches --------------------------------------------------------------------------------------------------------
  function openWatch(s: Session, w: Watch): void {
    w.open = false;
    let reshaper: Reshaper | null = null; // this stream's, from its snapshot on
    const open = () => subscribe(s.socket.path, {
      onLines: (lines) => {
        if (w.stream !== stream) return;
        const messages = [];
        for (const line of lines) {
          if (reshaper === null) {
            if (line.type !== 'snapshot') return watchEnded(s, w, stream);
            reshaper = w.reshaper = new Reshaper({ machine: deps.machine, session: s.engine, sub: w.id });
            w.open = true;
            const body = s.follow?.body ?? NO_SUBAGENTS;
            w.body = JSON.stringify(body);
            messages.push(...reshaper.snapshot(line, body));
            w.backoff.holding();
            continue;
          }
          const out = reshaper.event(line);
          if (out === 'discontinuity') {
            if (messages.length > 0) deps.emit('laneA.plane', { appSessionId: s.appId, watch: w.id, messages });
            return watchEnded(s, w, stream);
          }
          messages.push(...out);
        }
        if (messages.length > 0) deps.emit('laneA.plane', { appSessionId: s.appId, watch: w.id, messages });
      },
      onEnd: () => watchEnded(s, w, stream),
    });
    const stream: EventStream = deps.watchContext?.hasSubscribers ? deps.watchContext.runStores({ watch: w.id }, open) : open();
    w.stream = stream;
  }

  function watchEnded(s: Session, w: Watch, stream: EventStream): void {
    if (w.stream !== stream) return;
    stream.close();
    w.stream = null;
    w.backoff.broke();
    const drew = w.open;
    w.open = false;
    if (w.ended || s.gone) return;
    if (drew) deps.emit('laneA.plane', { appSessionId: s.appId, watch: w.id, reset: true }); // what it drew no longer follows
    // its reshaper stays until a stream opens again (its snapshot, not the attempt), so the body's last word reaches it if
    // the bridge or its process went meanwhile, however many attempts came first
    w.timer = setTimeout(() => {
      w.timer = null;
      if (!w.ended) openWatch(s, w);
    }, w.backoff.next());
    w.timer.unref();
  }

  function endWatch(s: Session, w: Watch, reason: string | null): void {
    if (w.ended) return;
    w.ended = true;
    w.stream?.close();
    w.stream = null;
    if (w.timer) clearTimeout(w.timer);
    w.backoff.broke();
    w.offGone();
    s.watches.delete(w.id);
    if (s.watches.size === 0) unfollow(s);
    if (reason !== null) deps.emit('laneA.plane', { appSessionId: s.appId, watch: w.id, ended: reason });
  }

  function endWatches(s: Session, reason: string): void {
    for (const w of [...s.watches.values()]) endWatch(s, w, reason);
  }

  // ---- jobs and subagents -----------------------------------------------------------------------------------------------
  const locate = (s: Session) => () => deps.transcript?.(s.appId, s.engine) ?? Promise.resolve(null);
  const listing = deps.subagents;

  function follow(s: Session): void {
    if (s.follow !== null) return;
    const f: SessionFollow = new SessionFollow({
      session: s.engine,
      locate: locate(s),
      bridge: s.agents,
      origin: () => originOf(s),
      idle: () => s.idle,
      idleAt: () => s.idleAt,
      ...(listing !== undefined && { listing: () => listing(s.appId) }),
      pollMs: timing.jobsPollMs,
      backoff: () => new Backoff(timing.backoff),
      changed: () => {
        if (s.follow === f) bodyChanged(s, f);
      },
      log,
    });
    s.follow = f;
    f.start();
  }

  function unfollow(s: Session): void {
    s.follow?.stop();
    s.follow = null;
  }

  // Each watch that carried another body hears this one, once derived; a watch whose stream broke under it hears it
  // only once the session's process is gone (its fresh snapshot carries it otherwise).
  function bodyChanged(s: Session, f: SessionFollow): void {
    const key = JSON.stringify(f.body);
    for (const w of s.watches.values()) {
      if (w.reshaper === null || (f.sessionRunning && !w.open) || w.body === key) continue;
      w.body = key;
      deps.emit('laneA.plane', { appSessionId: s.appId, watch: w.id, messages: [w.reshaper.subagents(f.body)] });
    }
  }

  // A stop for a job the transcript holds ended is refused; one it doesn't hold (a subagent's, say) is the bridge's to
  // judge, as sminos's `running_task` reads every loop.
  async function stopTask(appId: AppSessionId, taskId: string): Promise<ControlResult> {
    const s = liveFor(appId, 'stop');
    if (!('appId' in s)) return s;
    const launch = launchOf(s);
    const engine = s.engine;
    const jobs = s.follow?.main ?? new TranscriptJobs(locate(s));
    await jobs.read().catch(() => {}); // unreadable: the bridge judges
    if (jobs.body(true).some((j) => j.taskId === taskId && j.status !== 'running')) return refused('not-running', 'that background task is not running: it ended');
    return resultOf(await post(s, { op: 'stop', taskId }, launch, engine));
  }

  // ---- the state ------------------------------------------------------------------------------------------------------
  function stateOf(s: Session): LaneAState | null {
    const deliveries = [...(s.previous?.entries() ?? []), ...s.lane.entries()];
    if (s.moving) {
      // board 940: between the two bridges, never null, and saying it is a move; only a send is taken. Its turn is not
      // known (the successor's bridge has said nothing yet), never at rest: an open turn stays open through the move.
      return {
        appSessionId: s.appId, engineSessionId: s.engine, bridge: 'starting', reason: MOVING_REASON, launch: null, sminos: null, ops: [], reads: [], controls: {},
        ...s.fold.view(), turn: { running: false, unknown: true }, mode: null, deliveries, moving: true,
      };
    }
    // board 940: a bridge gone with its process while sends it never took wait for a re-point (`keepUnposted`): the lane
    // is still shown, nothing drivable, until they are carried or refused, so the window reads their fate and never a
    // departure (the medium review of the panel fixes)
    const kept = s.lane.keptUnposted;
    if (kept !== null && s.bridge === null) {
      return { appSessionId: s.appId, engineSessionId: s.engine, bridge: 'none', reason: kept, launch: null, sminos: null, ops: [], reads: [], controls: {}, ...s.fold.view(), mode: null, deliveries };
    }
    if (s.bridge === null || s.status === null) return null;
    const moved = s.fold.moved(); // board 940: `moved` outranks live
    const capabilities = record(s.status.capabilities);
    const controls = record(capabilities?.controls) ?? {};
    const sminos = typeof capabilities?.sminos === 'string' ? capabilities.sminos : null;
    const view = s.fold.view();
    return {
      appSessionId: s.appId,
      engineSessionId: s.engine,
      ...(moved !== null ? { bridge: 'none' as const, reason: MOVED_REASON(movedName(moved)) } : ready(s)),
      launch: typeof s.status.launch === 'string' ? s.status.launch : null,
      sminos,
      ops: strings(capabilities?.ops),
      reads: strings(capabilities?.reads),
      controls: controls as LaneAState['controls'],
      ...view,
      mode: reportsMode(sminos) ? view.mode : null, // its heartbeat's, from a bridge that reports one
      deliveries,
    };
  }

  function changed(s: Session): void {
    if (s.move?.drain && s.previous?.unsettled !== true) closeDrain(s); // board 940: nothing left for it to name
    if (s.gone) return;
    deps.emit('laneA.changed', { appSessionId: s.appId, state: stateOf(s) });
    tell(s);
  }

  // Main's own consumers (M6), told on each change of the state, of the stream's currency or of the main loop's tool.
  function tell(s: Session): void {
    const state = stateOf(s);
    const view = state === null ? null : { state, fresh: s.stream !== null && s.snapshotted, launch: s.streamed, tool: s.fold.mainTool() };
    for (const listener of listeners) listener(s.appId, view);
  }

  // ---- sessions -------------------------------------------------------------------------------------------------------
  // Since when the engine's record has the session idle, or last had it: the record's own time, else when this first saw it.
  function idleSince(hold: SessionHold, before: Pick<Session, 'idle' | 'idleAt'> | null): string | null {
    if (hold.held?.state !== 'idle') return before?.idleAt ?? null;
    return hold.held.since ?? (before?.idle === true ? before.idleAt : new Date().toISOString());
  }

  function create(hold: SessionHold & { engineSessionId: string }, holder: string): Session {
    const s: Session = {
      appId: hold.appId,
      engine: hold.engineSessionId,
      continues: hold.continuedFrom ?? [],
      idle: hold.held?.state === 'idle',
      idleAt: idleSince(hold, null),
      holder,
      child: null,
      streamed: null,
      launches: new Map(),
      socket: home === null ? { path: '', fits: false } : bridgeSocket(home, hold.engineSessionId),
      status: null,
      bridge: null,
      fold: new SessionFold(hold.engineSessionId),
      stream: null,
      snapshotted: false,
      backoff: new Backoff(timing.backoff),
      reconnect: null,
      probing: false,
      again: false,
      lane: null as unknown as DeliveryLane, // made below, over the session
      previous: null,
      move: null,
      moving: false,
      movedProbe: null,
      watches: new Map(),
      modelChain: Promise.resolve(),
      modelRead: null,
      agents: new BridgeAgents(),
      follow: null,
      gone: false,
    };
    s.lane = laneOf(s, false);
    // Board 940 (M4 review, 6): an app session driven again under an earlier engine id (a continuation undone) counts on
    // past every key it was given meanwhile, which the strip still matches by key alone.
    const past = highWater.get(s.appId);
    if (past !== undefined) {
      try {
        seqs?.seed(s.engine, past);
      } catch (error) {
        log(`${s.engine}: its send counter could not be raised (${error instanceof Error ? error.message : String(error)})`);
      }
    }
    return s;
  }

  // The session's delivery lane for its engine session now; a successor's is gated until its bridge is live (board 940).
  function laneOf(s: Session, gated: boolean): DeliveryLane {
    const engine = s.engine; // its posts go to this engine session's bridge only
    return new DeliveryLane({
      writer, session: engine, seqs: (seqs ??= fileSeqStore(join(deps.userData, 'lane-a', 'deliveries.json'), log)), launch: () => launchOf(s), post: (body, launch) => post(s, body, launch, engine),
      changed: () => changed(s), timing: timing.lane, moveWindowMs: timing.moveWindowMs, gated, settled: (delivery) => fates.keep(delivery),
    });
  }

  function drop(s: Session): void {
    s.lane.refuseUnposted(); // board 940: what `keepUnposted` kept is refused while its state still shows it
    const shown = s.bridge !== null || s.moving; // its state was not null
    s.gone = true;
    if (seqs !== null) highWater.set(s.appId, Math.max(highWater.get(s.appId) ?? 0, seqs.last(s.engine))); // M4 review, 6
    if (s.movedProbe) clearTimeout(s.movedProbe);
    s.movedProbe = null;
    closeState(s);
    if (s.move !== null) {
      clearTimeout(s.move.timer);
      closeDrain(s);
      s.move = null;
    }
    s.moving = false;
    s.follow?.processGone(); // its holder ended: the session's process is gone
    for (const w of [...s.watches.values()]) endWatch(s, w, 'the session left the terminal');
    s.previous?.close('the session left the terminal');
    s.lane.close('the session left the terminal');
    sessions.delete(s.appId);
    if (shown) deps.emit('laneA.changed', { appSessionId: s.appId, state: null });
    for (const listener of listeners) listener(s.appId, null);
    syncDirWatch();
  }

  // ---- controls -------------------------------------------------------------------------------------------------------
  // The launch an operation is admitted under: taken once, when it is admitted, and carried by each of its posts and
  // retries, so a post after the session's process changed is refused `launch` at the child, never retargeted at the new
  // process. Null when /status named none (a local caller's, unfenced).
  const launchOf = (s: Session): string | null => (typeof s.status?.launch === 'string' ? s.status.launch : null);

  // `engine`: the engine session the operation was admitted under. Board 940 (M4 review, 5): once the session is re-pointed
  // to its successor, a post of an operation admitted before is refused here, never sent to the successor's bridge.
  async function post(s: Session, body: Record<string, unknown>, launch: string | null, engine: string): Promise<PostResult> {
    if (s.engine !== engine) return { kind: 'answer', status: 200, body: { ok: false, code: 'moved', error: RETARGETED } };
    try {
      const answer = await call(s.socket.path, 'POST', `/command?wait=${timing.commandWaitMs}`, { ...body, ...(launch !== null && { launch }) }, timing.commandWaitMs + BRIDGE_SLACK_MS);
      return { kind: 'answer', status: answer.status, body: answer.body };
    } catch (error) {
      return { kind: 'lost', why: error instanceof BridgeUnreachable ? error.why : 'gone' };
    }
  }

  // Why the session's bridge cannot be driven now, null when it can: board 940's move (only a send is taken, into the
  // successor's lane) and a bridge that says its session moved come first.
  function notLive(s: Session | undefined): { code: string; message: string } | null {
    if (!s) return { code: 'no-bridge', message: NO_BRIDGE };
    if (s.moving) return { code: 'no-bridge', message: MOVING_REASON };
    if (s.bridge === null) return { code: 'no-bridge', message: NO_BRIDGE };
    const moved = s.fold.moved();
    if (moved !== null) return { code: 'moved', message: MOVED_REASON(movedName(moved)) };
    const bridge = ready(s);
    if (bridge.bridge !== 'live') return { code: 'no-bridge', message: bridge.reason ?? NO_BRIDGE };
    return null;
  }

  function liveFor(appId: AppSessionId, op: string): Session | ControlResult {
    const s = sessions.get(appId);
    if (s?.moving === true && op === 'deliver') return s; // waits in the successor's lane
    const not = notLive(s);
    if (not !== null || !s) return refused(not?.code ?? 'no-bridge', not?.message ?? NO_BRIDGE);
    const capabilities = record(s.status?.capabilities);
    if (!strings(capabilities?.ops).includes(op)) return refused('unsupported', `not in this session’s sminos${typeof capabilities?.sminos === 'string' ? ` (${capabilities.sminos})` : ''}`);
    return s;
  }

  /** RW6: what was pressed in a conversation the session has left since (a /clear, another resumed in it) goes into no other. */
  const strays = (s: Session, conversation: string | undefined): boolean => conversation !== undefined && conversation !== s.engine && !s.continues.includes(conversation);
  const CLEARED = ['cleared', 'the conversation was cleared'] as const;

  function resultOf(posted: PostResult): ControlResult {
    if (posted.kind === 'lost') return { state: 'unknown', why: posted.why ?? 'gone' };
    const body = posted.body ?? {};
    const id = typeof body.id === 'string' ? body.id : undefined;
    if (posted.status === 504) return { state: 'unknown', why: 'timeout', ...(id !== undefined && { id }) };
    if (posted.status === 503) return { state: 'unknown', why: 'gone' };
    if (posted.status === 200 && body.ok === true) {
      const result = record(body.result);
      return { state: 'done', result: result !== null && id !== undefined && result.id === undefined ? { ...result, id } : (body.result ?? null) };
    }
    if (body.code === 'unconfirmed') return { state: 'unknown', why: 'gone', ...(id !== undefined && { id }) }; // RW6: it may have run
    const code = typeof body.code === 'string' ? body.code : posted.status === 200 ? 'refused' : posted.status === 400 ? 'bad-args' : `http-${posted.status}`;
    return refused(code, typeof body.error === 'string' ? body.error : `the bridge answered ${posted.status}`);
  }

  async function control(appId: AppSessionId, op: string, body: Record<string, unknown> = {}): Promise<ControlResult> {
    const s = liveFor(appId, op);
    if (!('appId' in s)) return s;
    return resultOf(await post(s, { op, ...body }, launchOf(s), s.engine));
  }

  // RW6: a Stop on what the window showed. The bridge's launch fence and, where it says it compares the turn, its own check
  // refuse one that ended after this; an sminos before `interrupt.turn` stops whatever main turn runs as the command lands.
  async function interrupt(appId: AppSessionId, presented?: LaneAPresentedStop): Promise<ControlResult> {
    const s = liveFor(appId, 'interrupt');
    if (!('appId' in s)) return s;
    if (presented === undefined) return control(appId, 'interrupt');
    const stale = staleStop(presented, { launch: launchOf(s), turn: s.fold.view().turn });
    if (stale !== null) return refused(stale.code, stale.message);
    const compares = record(record(record(s.status?.capabilities)?.controls)?.[TURN_CONTROL])?.available === true;
    const result = await control(appId, 'interrupt', compares && typeof presented.turn === 'string' ? { turn: presented.turn } : {});
    return result.state === 'refused' && (result.code === 'turn-ended' || result.code === 'launch') ? refused(result.code, TURN_ENDED()) : result;
  }

  const requestChanged: LaneAAnswerOutput = { outcome: 'refused', code: 'request-changed', message: REQUEST_CHANGED_WORDS() };
  const notPending = (settled: Record<string, unknown> | null, message: string, terminalOnly?: boolean): LaneAAnswerOutput => ({
    outcome: 'not_pending',
    settled,
    ...(terminalOnly === true && { terminalOnly: true }),
    message,
  });

  // A request the bridge answers 410 or 404 for: settled (its settlement, as the bridge or the fold names it), or gone.
  function settledAnswer(s: Session, request: string, read: BridgeAnswer): LaneAAnswerOutput {
    const settled = record(read.body?.settled) ?? s.fold.settledOf(request);
    return notPending(settled, settled ? `already answered: ${String(settled.outcome)} by ${String(settled.by)}` : 'it is no longer pending');
  }

  // A decision refused with a bare 409, read again: still pending, refused with the bridge's sentence (the card stays);
  // settled meanwhile, its settlement; no answer, unknown.
  async function reread(s: Session, socket: string, request: string, path: string, message: string): Promise<LaneAAnswerOutput> {
    let again: BridgeAnswer;
    try {
      again = await call(socket, 'GET', path, undefined, timing.requestMs);
    } catch (error) {
      return { outcome: 'unknown', why: error instanceof BridgeUnreachable ? error.why : 'gone' };
    }
    if (again.status === 200) return { outcome: 'refused', code: 'refused', message };
    if (again.status === 410 || again.status === 404) return settledAnswer(s, request, again);
    return { outcome: 'unknown', why: 'gone' };
  }

  // `presented`: the request the window showed (RW6); without it (the local page, an older window), the one held here as
  // the answer came, so a request raised again under the id while this reads it is not decided either.
  async function answer(appId: AppSessionId, request: string, given: RequestAnswer, presented?: LaneAPresentedAnswer): Promise<LaneAAnswerOutput> {
    const s = sessions.get(appId);
    const not = notLive(s);
    if (not !== null || !s) return { outcome: 'refused', code: not?.code ?? 'no-bridge', message: not?.message ?? NO_BRIDGE };
    const launch = launchOf(s);
    // Board 940 (M4 review, 5): the read and the decision go to the bridge the answer was admitted under, and a decision
    // whose session was re-pointed meanwhile is not sent
    const engine = s.engine;
    const socket = s.socket.path;
    const path = `/requests/${encodeURIComponent(request)}`;
    const held = s.fold.raised(request);
    const shown = presented ?? (held === null ? null : await presentedAnswerOf(held, launch));
    let current: BridgeAnswer;
    try {
      current = await call(socket, 'GET', path, undefined, timing.requestMs);
    } catch {
      return { outcome: 'refused', code: 'no-bridge', message: 'the session’s bridge did not answer; nothing was sent' };
    }
    if (s.engine !== engine) return { outcome: 'refused', code: 'moved', message: RETARGETED }; // re-pointed during the read
    if (current.status === 410 || current.status === 404) return settledAnswer(s, request, current);
    if (current.status !== 200 || current.body === null) return { outcome: 'refused', code: 'failed', message: `the bridge answered ${current.status} for the request` };
    const { appearance } = current.body;
    if (shown !== null && !(await sameRequestShown(shown, { launch, input: current.body.input, appearance }))) return requestChanged;
    const controls = (record(record(s.status?.capabilities)?.controls) ?? {}) as Record<string, { available: boolean; reason?: string }>;
    const decision = await decisionFor({ current: current.body, shown: shown?.suggestionSha256 ?? null, answer: given, controls });
    if (!decision.ok) return { outcome: 'refused', code: decision.code, message: decision.message };
    if (s.engine !== engine) return { outcome: 'refused', code: 'moved', message: RETARGETED };
    let posted: BridgeAnswer;
    try {
      posted = await call(socket, 'POST', `${path}/decision`, { ...decision.body, by: 'maws', ...(launch !== null && { launch }), ...(typeof appearance === 'string' && { appearance }) }, timing.decisionMs);
    } catch (error) {
      return { outcome: 'unknown', why: error instanceof BridgeUnreachable ? error.why : 'gone' };
    }
    const body = posted.body ?? {};
    const message = typeof body.error === 'string' ? body.error : `the bridge answered ${posted.status}`;
    if (posted.status === 200) {
      tellAccepted(appId, request, launch !== null && typeof appearance === 'string' ? { launch, appearance } : undefined); // UC-1: the bridge took it; its settlement follows on the stream
      return { outcome: 'delivered' };
    }
    if (posted.status === 409 && body.code === 'appearance') return requestChanged;
    if (posted.status === 409 && (body.code === 'launch' || body.code === 'lane-b')) return { outcome: 'refused', code: body.code, message };
    if (posted.status === 409) {
      // another answer won: its settlement, as the child names it (or follows)
      const settled = record(body.settled) ?? (typeof body.winner === 'string' || typeof body.by === 'string' ? { ...(typeof body.winner === 'string' && { winner: body.winner }), ...(typeof body.by === 'string' && { by: body.by }) } : null);
      if (settled !== null || body.terminalOnly === true) return notPending(settled, message, body.terminalOnly === true);
      // U1a's decision 8: a 409 naming no winner (the mod refused a relayed answer or dismissal) leaves the request
      // pending at the bridge, so it is read again before anything is said
      return reread(s, socket, request, path, message);
    }
    if (posted.status === 404) return notPending(s.fold.settledOf(request), message);
    // An async question's answer is relayed to the mod as an `answer` command, whose wait can run out after it went: the
    // answer may have been taken.
    if (posted.status === 504) return { outcome: 'unknown', why: 'timeout' };
    if (posted.status === 503) return { outcome: 'unknown', why: 'gone' };
    return { outcome: 'refused', code: posted.status === 400 ? 'bad-args' : 'failed', message };
  }

  function model(appId: AppSessionId, change: { model?: string | null; effort?: string | null }): Promise<ControlResult> {
    const s = liveFor(appId, 'model');
    if (!('appId' in s)) return Promise.resolve(s);
    const launch = launchOf(s);
    const engine = s.engine; // board 940: both posts go to the bridge it was admitted under, or neither
    // One change at a time per session; the field not being changed is read fresh under that lock and sent as read, since
    // the bridge's `model` op replaces both and a change made in the terminal meanwhile must not be undone.
    const run = async (): Promise<ControlResult> => {
      if (s.engine !== engine) return refused('moved', RETARGETED);
      const read = await post(s, { op: 'read', what: 'status' }, launch, engine);
      const result = read.kind === 'answer' && read.status === 200 && read.body?.ok === true ? record(read.body.result) : null;
      if (result === null) return refused('read-failed', 'the session’s model and effort could not be read, so neither was changed');
      const now = record(result.override);
      const current = { model: typeof now?.model === 'string' ? now.model : null, effort: typeof now?.effort === 'string' ? now.effort : null };
      return resultOf(await post(s, {
        op: 'model',
        model: change.model !== undefined ? change.model : current.model,
        effort: change.effort !== undefined ? change.effort : current.effort,
      }, launch, engine));
    };
    const next = s.modelChain.then(run, run);
    s.modelChain = next.catch(() => {});
    return next;
  }

  async function read(appId: AppSessionId, kind: ReadKind, args?: Record<string, unknown>): Promise<ReadOutput> {
    if (kind === 'rows' || kind === 'diff' || kind === 'output') return { ok: false, code: 'unsupported', message: 'a local session’s rows, diff and output come from this machine’s own readers' };
    const s = liveFor(appId, 'read');
    // a read error's code is a closed enum on the wire: a bridge that says its session moved (code `moved`) reads `no-bridge`
    if (!('appId' in s)) return { ok: false, code: s.state === 'refused' && s.code === 'unsupported' ? 'unsupported' : 'no-bridge', message: s.state === 'refused' ? s.message : NO_BRIDGE };
    const reads = strings(record(s.status?.capabilities)?.reads);
    if (!reads.includes(kind)) return { ok: false, code: 'unsupported', message: `this session’s bridge serves no ${kind} read` };
    const posted = await post(s, { op: 'read', what: kind, ...(args !== undefined && { args }) }, launchOf(s), s.engine);
    if (posted.kind === 'lost') return { ok: false, code: posted.why === 'timeout' ? 'timeout' : 'failed', message: 'the session’s bridge did not answer' };
    if (posted.status === 504) return { ok: false, code: 'timeout', message: 'the session did not answer in time' };
    if (posted.status === 200 && posted.body?.ok === true) return { ok: true, result: posted.body.result ?? null };
    return { ok: false, code: 'failed', message: typeof posted.body?.error === 'string' ? posted.body.error : `the bridge answered ${posted.status}` };
  }

  return {
    observe(hold) {
      if (stopped) return;
      const holder = hold.engineSessionId === null ? null : holderOrigin(hold.holder); // a foreign process's, else none
      const s = sessions.get(hold.appId);
      if (holder === null) {
        if (s) drop(s);
        return;
      }
      const idle = hold.held?.state === 'idle';
      const idleAt = idleSince(hold, s ?? null);
      if (s && (s.idle !== idle || s.idleAt !== idleAt)) {
        s.idle = idle;
        s.idleAt = idleAt;
        s.follow?.heldChanged();
      }
      if (s && s.engine === hold.engineSessionId) {
        s.continues = hold.continuedFrom ?? s.continues;
        if (holder !== s.holder) {
          s.holder = holder; // another process holds it now: its bridge is another child
          void probe(s);
        }
        return;
      }
      if (s && hold.continuedFrom?.includes(s.engine) === true) {
        s.continues = hold.continuedFrom;
        repoint(s, hold.engineSessionId!, holder); // board 940: the same conversation, continued under a new id
        return;
      }
      if (s) drop(s); // a new engine id is a new transcript (a `/clear`, a continuation undone): nothing follows one into the other
      const fresh = create(hold as SessionHold & { engineSessionId: string }, holder);
      sessions.set(hold.appId, fresh);
      syncDirWatch();
      void probe(fresh);
    },
    forget(appId) {
      const s = sessions.get(appId);
      if (s) drop(s);
    },
    list: () => [...sessions.values()].map(stateOf).filter((state): state is LaneAState => state !== null),
    state: (appId) => {
      const s = sessions.get(appId);
      return s ? stateOf(s) : null;
    },
    catalog: (appId) => {
      const s = sessions.get(appId);
      return s && s.bridge !== null ? s.fold.catalogBody() : null;
    },
    watch(appId, client) {
      const s = sessions.get(appId);
      if (!s || (!s.moving && s.bridge?.bridge !== 'live' && s.bridge?.bridge !== 'starting')) throw new Error(`${appId}: ${s?.bridge?.reason ?? NO_BRIDGE}`);
      const w: Watch = { id: randomUUID(), stream: null, reshaper: null, open: false, backoff: new Backoff(timing.backoff), timer: null, offGone: () => {}, ended: false, body: null };
      s.watches.set(w.id, w);
      follow(s);
      w.offGone = client.onGone(() => endWatch(s, w, null));
      if (!w.ended) openWatch(s, w);
      s.modelRead = null;
      void readModel(s);
      return { watch: w.id };
    },
    unwatch(appId, watch) {
      const s = sessions.get(appId);
      const w = s?.watches.get(watch);
      if (s && w) endWatch(s, w, null);
    },
    read,
    async send(appId, text, conversation) {
      if (text.startsWith('/')) return { key: null, state: 'refused', reason: 'a slash command goes as a command, not as words', code: 'bad-args' };
      const s = liveFor(appId, 'deliver');
      if (!('appId' in s)) return { key: null, state: 'refused', reason: s.state === 'refused' ? s.message : NO_BRIDGE, code: s.state === 'refused' ? s.code : 'no-bridge' };
      if (strays(s, conversation)) return { key: null, state: 'refused', reason: CLEARED[1], code: CLEARED[0] };
      return s.lane.send(text);
    },
    interrupt,
    answer,
    model,
    async command(appId, name, args, conversation) {
      const s = sessions.get(appId);
      return s !== undefined && strays(s, conversation) ? refused(...CLEARED) : control(appId, 'command', { name, args });
    },
    btw: (appId, prompt) => control(appId, 'btw', { prompt }),
    compact: (appId, instructions) => control(appId, 'compact', instructions === undefined ? {} : { instructions }),
    stopAgent: (appId, agentId) => control(appId, 'stop-agent', { agentId }),
    tell: (appId, agentId, text) => control(appId, 'tell', { agentId, text }),
    stopTask,
    async media(appId, files, conversation) {
      const s = liveFor(appId, 'media');
      if (!('appId' in s)) return s;
      if (strays(s, conversation)) return refused(...CLEARED);
      const given = record(record(record(s.status?.capabilities)?.controls)?.media);
      if (given?.available !== true) return refused('unsupported', typeof given?.reason === 'string' ? given.reason : 'this session’s bridge takes no images or PDFs');
      git ??= createGitRunner();
      const engine = s.engine; // board 940: its retries go to the bridge it was admitted under
      return sendMedia({ session: engine, launch: launchOf(s), post: (body, launch) => post(s, body, launch, engine), records: uploads, git, retryDelaysMs: timing.lane.retryDelaysMs, log }, files);
    },
    onChange(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    fate: (key) => fates.of(key, [...sessions.values()].flatMap((s) => [...(s.previous?.entries() ?? []), ...s.lane.entries()])),
    accepted(engineSessionId, request, at) {
      for (const s of sessions.values()) if (s.engine === engineSessionId && !s.gone && s.bridge?.bridge === 'live') tellAccepted(s.appId, request, at);
    },
    onAccepted(listener) {
      acceptedListeners.add(listener);
      return () => void acceptedListeners.delete(listener);
    },
    probes: probing,
    stop() {
      stopped = true;
      clearInterval(sweeper);
      offSubagents();
      offStreaming();
      for (const s of [...sessions.values()]) drop(s);
      dirWatch?.close();
      dirWatch = null;
    },
  };
}

type LaneACommand = Extract<CommandName, `laneA.${string}`>;
type Register = <N extends LaneACommand>(name: N, handler: ServiceHandler<N>) => void;

// `laneA.*`'s handlers, over the driver, registered through the services bus (P5 O3-C: lane A is spine). They handle
// bare ids (the router lowers addresses).
export function registerLaneA(driver: LaneADriver, register: Register): void {
  const id = (appSessionId: string) => appSessionId as AppSessionId;
  register('laneA.list', () => ({ states: driver.list() }));
  register('laneA.state', ({ appSessionId }) => driver.state(id(appSessionId)));
  // 2026-11-06: one subagent's transcript is a remote session's watch (main's remote adapter, `rl2.agent-scope`); this
  // machine's drill-in reads the agent's transcript from the disk, so one asked here is refused, never the main loop's
  register('laneA.watch', ({ appSessionId, agentId }, ctx) => {
    if (agentId !== undefined) throw new Error(`${appSessionId}: a subagent’s own transcript is read from this machine’s disk, not watched through its bridge`);
    return driver.watch(id(appSessionId), ctx.client);
  });
  register('laneA.unwatch', ({ appSessionId, watch }) => driver.unwatch(id(appSessionId), watch));
  register('laneA.catalog', ({ appSessionId }) => driver.catalog(id(appSessionId)));
  register('laneA.read', ({ appSessionId, kind, args }) => driver.read(id(appSessionId), kind, args));
  register('laneA.send', ({ appSessionId, text, conversation }) => driver.send(id(appSessionId), text, conversation));
  register('laneA.interrupt', ({ appSessionId, presented }) => driver.interrupt(id(appSessionId), presented));
  register('laneA.answer', ({ appSessionId, request, answer, presented }) => driver.answer(id(appSessionId), request, answer as RequestAnswer, presented)); // validated: the schema's output;
  register('laneA.model', ({ appSessionId, model, effort }) => driver.model(id(appSessionId), { ...(model !== undefined && { model }), ...(effort !== undefined && { effort }) }));
  register('laneA.command', ({ appSessionId, name, args, conversation }) => driver.command(id(appSessionId), name, args, conversation));
  register('laneA.btw', ({ appSessionId, prompt }) => driver.btw(id(appSessionId), prompt));
  register('laneA.compact', ({ appSessionId, instructions }) => driver.compact(id(appSessionId), instructions));
  register('laneA.stopAgent', ({ appSessionId, agentId }) => driver.stopAgent(id(appSessionId), agentId));
  register('laneA.tell', ({ appSessionId, agentId, text }) => driver.tell(id(appSessionId), agentId, text));
  register('laneA.stopTask', ({ appSessionId, taskId }) => driver.stopTask(id(appSessionId), taskId));
  register('laneA.media', ({ appSessionId, files, conversation }) => driver.media(id(appSessionId), files, conversation));
  register('laneA.fate', ({ key }) => driver.fate(key)); // RW6: main's question of its own message
  register('laneA.accepted', ({ session, request, at }) => driver.accepted(session, request, at)); // UC-1: this machine's endpoint's word
}

