// The render-count gate's harness (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M2, Interfaces §D): a
// stand-in for main that the whole app mounts over, the shell's scene (three sessions of one project, two of them in
// tabs, a project channel beside them, the panel or the session cards), the synthetic batches the cases stream, and the
// commit counter each surface is wrapped in.
//
// The app is mounted whole (`App.tsx`), so every store, every connection and every `session.eventBatch` listener the
// product registers is the product's own; only main is stood in for. Its answers are the shapes main gives a scratch
// profile: this Mac alone, no org, no terminal, nothing waiting. A command it does not answer is refused (`internal`),
// as main refuses a command no handler takes, and counted in `unanswered`, which the gate holds empty.
import { Profiler, type ComponentType, type ReactNode } from 'react';
import { ARTIFACT_KINDS } from '../../src/shared/artifacts/entity';
import type { SessionEvent } from '../../src/shared/graph/events';
import type { ApiMessageId, AppSessionId, MessageUuid, ProjectId, SessionId, ToolUseId } from '../../src/shared/graph/ids';
import type { SessionRecord } from '../../src/shared/graph/session';
import type { PreloadBridge } from '../../src/shared/ipc/schema';
import type { ChannelAnswer } from '../../src/shared/ipc/schema/org';
import type { MachineRef } from '../../src/shared/machine/ref';
import { SETTINGS_DEFAULTS_V21 } from '../../src/shared/settings/defaults';
import { digest, humanTurn, project, record, status, T0 } from './builders';
import { TEST_MACHINE } from './machine';
import { SURFACES, type Surface } from './render-budget';
import { synthesise } from './synth-transcript';
import { createWidgetBackend, WIDGET_BACKEND_COMMANDS } from './widget-backend';

// ---- the surfaces and their commits ------------------------------------------------------------------------------------

const committed = new Map<Surface, number>();

/** The commits each surface has made since the last `takeCommits`, every surface named (0 when it made none). */
export function takeCommits(): Record<Surface, number> {
  const taken = Object.fromEntries(SURFACES.map((surface) => [surface, committed.get(surface) ?? 0])) as Record<Surface, number>;
  committed.clear();
  return taken;
}

/**
 * `Component` inside a `Profiler` that counts a commit of `surface` whenever anything in its subtree rendered in that
 * commit (React calls `onRender` then, and only then). The wrapper renders exactly when its parent would have rendered
 * `Component`, with the same props, so it adds no render of its own.
 */
export function profiled<P extends object>(surface: Surface, Component: ComponentType<P>): ComponentType<P> {
  const count = () => {
    committed.set(surface, (committed.get(surface) ?? 0) + 1);
    thisCommit.set(surface, (thisCommit.get(surface) ?? 0) + 1);
  };
  function Profiled(props: P): ReactNode {
    return (
      <Profiler id={surface} onRender={count}>
        <Component {...props} />
      </Profiler>
    );
  }
  Profiled.displayName = `Profiled(${Component.displayName ?? Component.name})`;
  return Profiled;
}

// Review round 2: each commit's surfaces, in order. React calls a commit's `onRender`s inner first, so the root's
// (`commitEnded`, a `Profiler` around the whole app) closes the commit the surfaces' calls before it belong to.
let thisCommit = new Map<Surface, number>();
let commitLog: Partial<Record<Surface, number>>[] = [];
// perf-under-load M5a, review round 1 (board 951): each commit's surfaces with the `profiledBy` names it drew and the step
// of the case it fell in (`markStep`), so a gate can say which row caused each of a surface's commits.
let thisCommitNames = new Set<string>();
let step = '';
export interface AttributedCommit { step: string; surfaces: Partial<Record<Surface, number>>; names: string[] }
let attributed: AttributedCommit[] = [];
/** Names the step of a case the commits after it fall in, until the next. */
export function markStep(label: string): void {
  step = label;
}
/** The commits since the last call, each with its step, its surfaces and the names it drew. */
export function takeAttributed(): AttributedCommit[] {
  const taken = attributed;
  attributed = [];
  return taken;
}
export function commitEnded(): void {
  if (thisCommit.size > 0) commitLog.push(Object.fromEntries(thisCommit));
  if (thisCommit.size > 0 || thisCommitNames.size > 0) attributed.push({ step, surfaces: Object.fromEntries(thisCommit), names: [...thisCommitNames] });
  thisCommit = new Map();
  thisCommitNames = new Set();
}
/** The commits since the last call, each the surfaces it drew (a surface drawn by two instances counts 2). */
export function takeCommitLog(): Partial<Record<Surface, number>>[] {
  const taken = commitLog;
  commitLog = [];
  return taken;
}

const rendered = new Map<string, number>();

/** The renders of each `counted` component since the last `takeRenders`, by the name its `nameOf` gave. */
export function takeRenders(): Record<string, number> {
  const taken = Object.fromEntries(rendered);
  rendered.clear();
  return taken;
}

/**
 * `Component` with each of its renders counted under `nameOf(props)` (perf-under-load M7, review round 1): its own body
 * runs inside the wrapper, so a render its own subscription starts is counted as well as one its parent starts, which a
 * `Profiler` around a list cannot tell apart from its rows'. Left uncompiled, so the compiler keeps no render from it.
 */
export function counted<P extends object>(Component: (props: P) => ReactNode, nameOf: (props: P) => string): (props: P) => ReactNode {
  function Counted(props: P): ReactNode {
    'use no memo';
    const name = nameOf(props);
    rendered.set(name, (rendered.get(name) ?? 0) + 1);
    return Component(props);
  }
  Counted.displayName = Component.name;
  return Counted;
}

/**
 * `Component` inside a `Profiler` whose commits are counted under `nameOf(props)` (perf-under-load M5a): a commit is
 * counted whenever anything in its subtree rendered, a render its own subscription or a child's started included, which
 * `counted` (its own body only) does not see. For the transcript's rows, each row's subtree apart, and the follow control.
 * A `null` name is not counted. Each commit also lists the names it drew (`takeAttributed`).
 */
export function profiledBy<P extends object>(Component: ComponentType<P>, nameOf: (props: P) => string | null): ComponentType<P> {
  function ProfiledBy(props: P): ReactNode {
    const name = nameOf(props);
    const count = () => {
      if (name === null) return;
      rendered.set(name, (rendered.get(name) ?? 0) + 1);
      thisCommitNames.add(name);
    };
    return (
      <Profiler id={name ?? 'uncounted'} onRender={count}>
        <Component {...props} />
      </Profiler>
    );
  }
  ProfiledBy.displayName = `ProfiledBy(${Component.displayName ?? Component.name})`;
  return ProfiledBy;
}

// ---- the scene ---------------------------------------------------------------------------------------------------------

export const PROJECT = 'p-render' as ProjectId;
/** The org project key the channel tab names (any key: main answers its open). */
export const CHANNEL_PROJECT = '7c1d2e3f-4a5b-4c6d-8e7f-90a1b2c3d4e5';
const at = (minutes: number) => new Date(Date.parse(T0) + minutes * 60_000).toISOString();

/** Session A streams in the pane's front tab; B streams behind it; C has no tab and is the newest of the project. */
export const SESSIONS = { a: 'app-render-a', b: 'app-render-b', c: 'app-render-c' } as const;
const FILLER = Array.from({ length: 5 }, (_, i) => `app-render-${i + 1}`);

const recordOf = (id: string, minutes: number): SessionRecord =>
  record(id, { projectId: PROJECT, directory: '/work/render', engineSessionId: `eng-${id}` as SessionId, title: { text: `Session ${id.slice(-1)}`, source: 'user' }, createdAt: at(0), updatedAt: at(minutes) });

/** The records main holds; C's `updatedAt` is the project's latest, so an append to it keeps it first. */
export function sceneRecords(): SessionRecord[] {
  return [recordOf(SESSIONS.c, 30), recordOf(SESSIONS.a, 20), recordOf(SESSIONS.b, 10), ...FILLER.map((id, i) => recordOf(id, i))];
}

// One session's synthetic transcript: its history up to a streamed tail, and the tail as one delta a batch.
interface Stream {
  history: SessionEvent[];
  tail: SessionEvent[];
}
const streams = new Map<string, Stream>();
function streamOf(id: string): Stream {
  let stream = streams.get(id);
  if (stream === undefined) {
    const events = synthesise({ turns: 4, seed: id === SESSIONS.a ? 11 : 23, streamLast: true });
    // the last turn's answer, streamed: its block's deltas, up to (not including) the block's complete event
    const end = events.findLastIndex((event) => event.kind === 'assistant.block.complete');
    const api = (events[end] as Extract<SessionEvent, { kind: 'assistant.block.complete' }>).apiMessageId;
    const start = events.findIndex((event) => event.kind === 'assistant.block.delta' && event.apiMessageId === api);
    stream = { history: events.slice(0, start), tail: events.slice(start, end) };
    streams.set(id, stream);
  }
  return stream;
}

const sessionOf = (id: string) => `eng-${id}` as SessionId;
const own = (id: string, event: SessionEvent): SessionEvent => ({ ...event, sessionId: sessionOf(id) });

/**
 * The `session.eventBatch` payloads a streaming session sends: `count` batches of one text delta each, the next ones
 * of its tail (a session streams on from where its last batch ended). Planning a batch is not sending it: main's
 * journal (`session.events`) holds a batch only once `send` delivers it.
 */
const planned = new Map<string, number>();
export function nextBatches(id: string, count: number): { appSessionId: AppSessionId; events: SessionEvent[] }[] {
  const { tail } = streamOf(id);
  const from = planned.get(id) ?? 0;
  if (from + count > tail.length) throw new Error(`render-count: session ${id} has ${tail.length - from} deltas left, asked for ${count}`);
  planned.set(id, from + count);
  return tail.slice(from, from + count).map((event) => ({ appSessionId: id as AppSessionId, events: [own(id, event)] }));
}

/** The row id of a session's streamed answer: its text block's (`text:<api message id>:<block index>`). */
export function streamingRowId(id: string): string {
  const first = streamOf(id).tail[0] as Extract<SessionEvent, { kind: 'assistant.block.delta' }>;
  return `text:${first.apiMessageId}:${first.blockIndex}`;
}

/** The text a session's streamed answer holds once every batch planned so far is delivered: their deltas, joined. */
export function streamedText(id: string): string {
  return streamOf(id)
    .tail.slice(0, planned.get(id) ?? 0)
    .map((event) => (event.kind === 'assistant.block.delta' ? (event.textDelta ?? '') : ''))
    .join('');
}

// Review round 2: a shape change of a streaming session's transcript and queue, the `n`th: a text block of another message
// completed, a Read call with its result, and a queued message. Ids are the case's own; time and seq come from the frame.
function structuralEvents(id: string, n: number) {
  const base = { sessionId: sessionOf(id), agentId: null, parentToolUseId: null };
  const textApi = `msg_shape_${n}` as ApiMessageId;
  const toolApi = `msg_shape_tool_${n}` as ApiMessageId;
  const toolUseId = `toolu_shape_${n}` as ToolUseId;
  const text = `Finished part ${n} while away.`;
  const event = (k: string, body: Record<string, unknown>) => ({ ...base, id: `shape-${id}-${n}-${k}`, ...body }) as unknown as SessionEvent;
  const complete = (api: ApiMessageId, block: Record<string, unknown>) =>
    event(`${api}-complete`, { kind: 'assistant.block.complete', messageUuid: `${api}-u0` as MessageUuid, apiMessageId: api, blockIndex: 0, model: 'claude-opus-5-5', supersedes: [], aborted: false, userMessageUuids: [], block });
  const input = { file_path: `src/shape-${n}.ts` };
  const queued = `Queued while away ${n}.`;
  return {
    text,
    queued,
    textRow: `text:${textApi}`,
    toolRow: toolUseId,
    completed: [complete(textApi, { type: 'text', text })],
    tool: [
      complete(toolApi, { type: 'tool_use', id: toolUseId, name: 'Read', input }),
      event('use', { kind: 'tool.use', toolUseId, toolName: 'Read', input, apiMessageId: toolApi, messageUuid: `${toolApi}-u0` as MessageUuid }),
      event('result', { kind: 'tool.result', toolUseId, content: '1\tconst shape = true;', isError: false, structured: null, spillPath: null, denial: null, safeguard: 'not_evaluated', messageUuid: `${toolUseId}-result` as MessageUuid }),
    ],
    queue: {
      appSessionId: id, paused: false, pauseReason: null, steers: [], withdrawn: [],
      entries: [{ queueId: `queue-shape-${n}`, appSessionId: id, content: queued, createdAt: T0, state: 'queued', messageUuid: null, submittedAt: null, uncertain: false, steer: false }],
    },
  };
}

/**
 * Review round 2: a filler session moved up past A and B (still below C, whose appends keep it first), which changes the
 * sidebar's order. Each call moves it a second further, so a second hidden case still changes something.
 */
let reordered = 0;
export const REORDERED = FILLER[0];
export function nextReorder(): { record: SessionRecord; cause: 'facts'; revision: number } {
  reordered += 1;
  const moved = new Date(Date.parse(at(25)) + reordered * 1_000).toISOString();
  return { record: { ...recordOf(FILLER[0], 0), updatedAt: moved }, cause: 'facts', revision: 10_000 + reordered };
}

/** C's record moved as an append moves it (`session.changed`, cause `facts`): its `updatedAt` a second later each time. */
let appended = 0;
export function nextAppend(): { record: SessionRecord; cause: 'facts'; revision: number } {
  appended += 1;
  const moved = new Date(Date.parse(at(30)) + appended * 1_000).toISOString();
  return { record: { ...recordOf(SESSIONS.c, 30), updatedAt: moved }, cause: 'facts', revision: 100 + appended };
}

// The project channel, open and live: two sessions' exchange, a few words each way.
const CHANNEL_SESSIONS = [
  { session: 'eng-render-a', alias: 'render-a', machine: 'this-mac', title: 'Session a', member: true, authenticated: true },
  { session: 'eng-render-b', alias: 'render-b', machine: 'this-mac', title: 'Session b', member: true, authenticated: true },
];
function channelAnswer(): ChannelAnswer {
  const events = Array.from({ length: 6 }, (_, i) => {
    const [from, to] = i % 2 === 0 ? CHANNEL_SESSIONS : [...CHANNEL_SESSIONS].reverse();
    const writer = `${from.machine}/${from.session}`;
    const seq = Math.floor(i / 2) + 1;
    const ts = at(i);
    return { offset: i, writer, seq, session: from.session, label: 'verified' as const, event: { writer, seq, kind: 'say', from: from.machine, to: [{ session: to.session, alias: to.alias }], text: `Step ${i + 1} of the render.`, ts, created: ts } };
  });
  return { ok: true, rev: 1, events, sessions: CHANNEL_SESSIONS, pending: [], unverified: 0, asOf: at(6), live: true };
}

// ---- main --------------------------------------------------------------------------------------------------------------

type Listener = (payload: unknown, machine?: MachineRef) => void;
type Answer = (input: never) => unknown;

/** One event main sends the page. */
export interface Sent {
  name: string;
  payload: unknown;
}

export interface SceneMain {
  bridge: PreloadBridge;
  /** Delivers an event to the page as main would, from this Mac; answers how many of the page's listeners heard it. */
  send(name: string, payload: unknown): number;
  /**
   * What main sends for `count` frames of a streaming session, one frame's events apiece: its next batch, and with
   * `shell`, what the session's status and digest publish beside it. Those vary only in what no one reads on screen:
   * the status's `lastEventSeq` moves to the batch's last event every frame, and every tenth frame the digest is
   * published again with its revision raised and its content unchanged. With `missed` (perf-under-load M7, review round
   * 1), what a hidden window misses that it would draw: each frame also carries C's append (`nextAppend`), and each
   * tenth digest a changed `activity`, and frame 50 moves a filler session up past A (`nextReorder`). With `structural` (review round 2), what changes the transcript's and the
   * composer's shape: a text block of another message completes (frame 30), a tool call adds its row (frame 60), and the
   * session's queue takes an entry (frame 80); `lastStructural` names what they drew.
   */
  frames(id: string, count: number, opts: { shell: boolean; missed?: boolean; structural?: boolean }): Sent[][];
  /** The rows and the queued text the last `structural` frames added, as the page draws them. */
  lastStructural(): { textRow: string; toolRow: string; text: string; queued: string } | null;
  /** The commands the page asked that main does not answer here, with how often. */
  unanswered: Map<string, number>;
}

const GIT_STATUS = {
  repoRoot: '/work/render', gitDir: '/work/render/.git', commonDir: '/work/render/.git', isWorktree: false, branch: 'main',
  head: 'abcdef0123456789abcdef0123456789abcdef01', upstream: 'origin/main', remoteUrl: null, ahead: 1, behind: 0, dirty: true,
  files: [{ path: 'src/a.ts', oldPath: null, index: '.', worktree: 'M', untracked: false }], stashCount: 0, checkedAt: T0,
};

const PATCH = 'diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-old\n+new\n';
const FILES = ['src', 'test', 'README.md', 'package.json'].map((name) => ({
  name, path: `/work/render/${name}`, kind: name.includes('.') ? 'file' : 'dir', size: 100, mtimeMs: Date.parse(T0), target: null,
}));

/** Main for the scene: `root`, the repository root (the engine's answers are the probe's recorded ones under it). */
export function sceneMain(root: string): SceneMain {
  // the engine's side of a session (its status with the launch's facts, the catalogue, the models, the queue), as the
  // widget suites' backend answers it from the probe's fixtures; A and B are mid-turn
  const streaming = (id: string) => status(id, { engineState: 'running', turn: humanTurn });
  const engine = createWidgetBackend({ root, statuses: [streaming(SESSIONS.a), streaming(SESSIONS.b)], records: sceneRecords(), now: () => T0 });
  const answers: Record<string, Answer> = {
    // the app's own state at connect
    'settings.get': () => ({ settings: SETTINGS_DEFAULTS_V21, resolvedTheme: 'light' }),
    'engine.hostState': () => ({ state: 'ready', pid: 1111, restarts: 0, revision: 1 }),
    'pty.hostState': () => ({ state: 'ready', pid: 2222, restarts: 0, revision: 1 }),
    'host.status': () => ({ transport: 'daemon', state: 'ready', supervisor: null, appBuildId: 'b', appWire: 'w', mainBuild: { version: '0.0.0', commit: 'ac8724a6', builtAt: T0 }, matches: null, reason: null, waitingLiveSessions: null, lastExit: null, daemon: null, daemonUnavailable: null }),
    'machines.list': () => ({ machines: [{ ref: TEST_MACHINE, name: 'This Mac', local: true, state: 'up', since: T0, generation: 0 }] }),
    'org.status': () => ({ state: 'none' }),
    'org.rows': () => ({ machines: [], rows: [], complete: true, pending: [], members: [], member: null }),
    'org.projects': () => ({ projects: [], keys: {}, moved: {}, removals: [], seen: {} }),
    'org.projectActs': () => ({ asks: [] }),
    'org.view': () => null,
    'org.store.read': () => ({ n: 0, connection: { state: 'off' }, machines: [], records: [], untold: [] }),
    'org.channel.open': () => channelAnswer(),
    'org.channel.close': () => undefined,
    'session.launchMode': () => ({ mode: 'index' }),
    'session.intent.list': () => ({ intents: [] }),
    'session.deletions.list': () => ({ manifests: [] }),
    'attention.list': () => [],
    'attention.pendingNavigate': () => ({ navigate: null }),
    'layout.list': () => ({ keys: [] }),
    'layout.get': () => ({ value: null }),
    'layout.set': () => undefined,
    'layout.commit': () => undefined,
    'layout.setEnabledActions': () => undefined,
    'layout.quitWait': () => ({ waiting: null }),
    'layout.zoom': () => ({ factor: 1 }),
    'layout.ground': () => ({}),
    'layout.readDrawings': () => ({ text: null }),
    'layout.keepDrawings': () => undefined,
    'session.setVisible': () => undefined,
    'attention.viewing': () => undefined,
    'attention.onScreen': () => undefined, // perf-under-load M12
    'attention.windowFocus': () => ({ focused: true }), // ticket 979
    'settings.usage': () => ({ available: false, dataDir: '/nowhere', readAt: T0, error: 'absent', drainTarget: null, drainTargetIsManual: false, accounts: [], pinsFor: {}, gateway: null, codex: null, activity: null }),
    'pty.list': () => ({ ptys: [] }),
    'engine.budget': () => ({ enabled: true, limitKiB: 8_388_608, totalKiB: 0, sampledAt: null, over: false, overWithoutCandidate: false, candidates: 0, settling: 0, releasing: null, blocked: [], lastRelease: null }),
    'browser.tabs.list': () => ({ tabs: [], selected: {} }),
    'browser.import.list': () => ({ profiles: [], fileBroken: false, running: null }),
    'laneA.list': () => ({ states: [] }),
    'messages.overview': () => ({ projects: [] }),
    'triage.list': () => ({ entries: [] }),
    'triage.folders': () => ({ gone: [] }),
    'ssh.add.status': () => null,
    'ssh.links': () => ({ links: [] }),
    // the scene's sessions
    'session.list': () => ({ sessions: sceneRecords(), revision: 1 }),
    'session.projects.list': () => ({ projects: [project(PROJECT, 0, { name: 'render', directory: '/work/render' })], revision: 1 }),
    'session.digests': () => ({ digests: [digest(SESSIONS.a, { phase: 'working' }), digest(SESSIONS.b, { phase: 'working' }), ...[SESSIONS.c, ...FILLER].map((id) => digest(id))] }),
    'engine.sessions': () => [engine.status(SESSIONS.a as AppSessionId), engine.status(SESSIONS.b as AppSessionId)],
    'session.events': ({ appSessionId }: { appSessionId: string }) => {
      const id = appSessionId as string;
      // what main's journal holds: the history and every batch delivered since
      const before = id === SESSIONS.a || id === SESSIONS.b ? streamOf(id).history.map((event) => own(id, event)) : [];
      const history = [...before, ...(journal.get(id) ?? [])];
      return { events: history, lastSeq: history.at(-1)?.seq ?? -1, complete: true };
    },
    'session.appEvents': () => ({ events: [] }),
    'session.history.list': () => ({ entries: [] }),
    'session.drafts.get': () => null,
    'session.observedFacts': () => null,
    'delivery.receipts': () => ({ receipts: [] }),
    'sheet.list': () => ({ sessions: [], door: { known: false } }),
    'browser.agent.activities.list': () => ({ activities: [] }),
    'git.watch': () => GIT_STATUS,
    'git.unwatch': () => undefined,
    'git.worktree.list': () => ({ repoRoot: '/work/render', commonDir: '/work/render/.git', worktrees: [] }),
    'git.diff': () => ({ patch: PATCH, files: [{ path: 'src/a.ts', oldPath: null, insertions: 1, deletions: 1, binary: false }] }),
    'scm.status': () => ({ directory: '/work/render', repository: true, trusted: true, trustKey: 'render', remotes: [], defaultRemote: null, defaultBase: null, gh: { state: 'missing' }, checkedAt: T0 }),
    // the Files tool's tree: the folder's top level, each directory empty
    'files.list': ({ path }: { path?: string }) => ({ root: '/work/render', path: path ?? '/work/render', entries: path === undefined || path === '/work/render' ? FILES : [], truncated: false }),
    'files.watch': () => undefined,
    'files.unwatch': () => undefined,
    'fs.subagents': () => ({ agents: [] }),
    'fs.workflows': () => ({ runs: [] }),
    // the session cards': what it made and what it started
    'library.list': () => ({ rows: [], counts: Object.fromEntries(ARTIFACT_KINDS.map((kind) => [kind, 0])) }),
    'peers.watch': () => undefined,
    'peers.list': () => ({ ok: true, revision: 1, readAt: T0, spawner: null, spawned: [] }),
    'ownerChannel.state': ({ appSessionId }: { appSessionId: string }) => ({ appSessionId, lane: { on: false, override: 'inherit', applied: null, pending: null, mismatch: null }, marks: [] }),
  };
  const engineAnswers = new Set<string>(WIDGET_BACKEND_COMMANDS);
  const engineSide = engine.bridge();
  const listeners = new Map<string, Set<Listener>>();
  const journal = new Map<string, SessionEvent[]>(); // each session's events delivered, in order
  const unanswered = new Map<string, number>();
  const bridge = {
    localMachine: TEST_MACHINE,
    invoke: async (name: string, input: unknown) => {
      const answer = answers[name];
      if (answer === undefined && engineAnswers.has(name)) return engineSide.invoke(name as never, input as never, TEST_MACHINE);
      if (answer === undefined) {
        unanswered.set(name, (unanswered.get(name) ?? 0) + 1);
        return { ok: false, error: { code: 'internal', message: `the render-count scene does not answer ${name}` } };
      }
      return { ok: true, value: answer(input as never) };
    },
    on: (name: string, listener: Listener) => {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name)!.add(listener);
      return () => void listeners.get(name)!.delete(listener);
    },
    pathForFile: () => '',
  } as unknown as PreloadBridge;
  const revisions = new Map<string, number>(); // each digest's, after the snapshot's 1
  let structural: ReturnType<SceneMain['lastStructural']> = null;
  let structuralN = 0;
  const frames: SceneMain['frames'] = (id, count, { shell, missed = false, structural: shaped = false }) => {
    const n = shaped ? ++structuralN : 0;
    const marks = shaped ? structuralEvents(id, n) : null;
    if (marks) structural = { textRow: marks.textRow, toolRow: marks.toolRow, text: marks.text, queued: marks.queued };
    return nextBatches(id, count).map((batch, i) => {
      // the shape's events ride the frame's batch, before its delta, under the delta's time and seq (main's journal
      // reads no later seq than the frames sent, and the batch's last event stays the delta)
      const delta = batch.events[0];
      const extra = marks === null ? [] : i === 29 ? marks.completed : i === 59 ? marks.tool : [];
      const events = [...extra.map((event) => ({ ...event, at: delta.at, seq: delta.seq })), delta];
      const frame: Sent[] = [{ name: 'session.eventBatch', payload: { ...batch, events } }];
      if (marks !== null && i === 79) frame.push({ name: 'session.queue', payload: marks.queue });
      if (!shell) return frame;
      const status = { ...engine.status(id as AppSessionId), lastEventSeq: batch.events.at(-1)!.seq };
      frame.push({ name: 'session.status', payload: { appSessionId: id, status } });
      const revision = () => revisions.set(id, (revisions.get(id) ?? 1) + 1).get(id)!;
      if (i % 10 === 9) frame.push({ name: 'session.digest', payload: digest(id, { phase: 'working', revision: revision(), ...(missed && { activity: `Writing part ${i + 1}` }) }) });
      if (missed) frame.push({ name: 'session.changed', payload: nextAppend() });
      if (missed && i === 49) frame.push({ name: 'session.changed', payload: nextReorder() });
      return frame;
    });
  };
  const send = (name: string, payload: unknown): number => {
    // main journals a batch as it publishes it
    if (name === 'session.eventBatch') {
      const { appSessionId, events } = payload as { appSessionId: string; events: SessionEvent[] };
      journal.set(appSessionId, [...(journal.get(appSessionId) ?? []), ...events]);
    }
    const heard = [...(listeners.get(name) ?? [])];
    for (const listener of heard) listener(payload);
    return heard.length;
  };
  return { bridge, unanswered, send, frames, lastStructural: () => structural };
}
