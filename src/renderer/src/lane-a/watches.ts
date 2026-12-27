// The page's lane A watches (P5 O9 M5, docs/doperpowers/plans/2026-10-28-p5-o9-lane-a.md, M2's "Each watch is its own
// stream" and Interfaces §A): one `laneA.watch` per session per page, shared by everything on the page that reads the
// session's plane (the transcript's streaming overlay, the side question's answers, a command's outcome, the MCP
// widget). A watch is opened while a consumer holds it and the session's bridge is live or starting (the lane A store
// says), and let go with its last consumer. Its first message is its own snapshot, so a consumer that comes later asks to
// be replayed the snapshot and what followed it (`replay`), and starts from the text already streamed. Past the replay
// bound (LOG_MAX messages since the snapshot) there is nothing to replay from, so such a consumer has the watch opened
// again: the consumers before it hear a reset, and all of them the new watch's snapshot. A `reset` (the
// stream lost events, or the bridge's stream ended under the watch) is passed on, and the fresh snapshot follows as a
// message. An `ended` watch is gone: it is opened again once the bridge is live again.
//
// DX4 messages cross IPC as JSON values; they are read here as `desk-hub/protocol`'s `SessionMessage`. A page hears every
// window's `laneA.plane` and reads only its own watch ids.
//
// Each `usage` it hears, and its snapshot, has the engine's own context reading asked for after it (`readContext`).
//
// The jobs a snapshot or a `subagents` message carries are kept in the lane A store (`useLaneAJobs`). UX wave U8d: so are
// its subagents, when the body carries a list of them (`useLaneAAgents`; an older driver's carries none, or an empty one),
// for every session's watch, another machine's too; a watch's end, or its last consumer letting it go, keeps them only
// when none still runs and their body named an origin. They are noted with the origin their body names beside the list
// (`origin`: the holder whose bridge child the facts came from, the fence review's ruling), or none when it names none
// (an older driver; another machine's sminos today), and the lane A store fences them on it.
//
// The session-wide `op` and `compact` messages are kept by their op's id (the last 100 ops per session), so a caller that
// learns an id from a control's answer after its op already ended still finds the op's messages.
//
// P5 O9 M9: another machine's terminal session (`remote-session.ts`) has a state only while a watch of it is open (main's
// remote adapter folds it from the watch's subscription), so it is watchable whatever its state says, and its plane is
// the transcript's too (`remote-source.ts`), whose older rows, diff and outputs are asked of the watch (`readLaneA`).
//
// 2026-11-06 (the remote lane A drill-in): one subagent's own transcript of such a session is a watch of its own
// (`agentId`), shared by that agent's consumers alone. It carries that transcript and nothing of the session's, so no
// usage, jobs or ops are taken from it. Its consumers hear what they need to say why it shows nothing: the machine's
// pause (`paused`, main's word for a link down or a subscription the machine ended, which main asks again) and main's
// refusal of the watch (`refused`, an endpoint that can't carry it).
//
// Board 525: a session of another member's whose read its machine refused at the member's grade (main's `paused`
// naming `grade`) can't be read by them (Can message): the watch is let go and none is opened while that stands
// (sessions/share/reader.ts), so the page asks nothing of it until what was learnt is asked afresh. An owner's `grade`
// is the machine not holding the record yet, which main asks again as before.
import type { SessionMessage } from 'desk-hub/protocol';
import type { AppSessionId } from '@shared/graph/ids';
import type { CommandInput, CommandResult, EventPayload, MawsBridge } from '@shared/ipc/schema';
import { GetContextUsageResponseSchema } from '@shared/wire/control';
import { ipc } from '../ipc/client';
import type { Job } from 'desk-hub/protocol';
import type { LaneAAgent } from '@shared/lane-a/agents';
import { forgetLaneAContext, laneAAgentsWatchEnded, laneAJobsWatchEnded, laneARunningModel, noteLaneAAgents, noteLaneAJobs, noteLaneAReading, noteLaneAUsage, useLaneA, type LaneAUsage } from '../stores/lane-a';
import { learnReaderGrade, readerGradeOf, useReader } from '../sessions/share/reader';
import { useTranscriptStore } from '../stores/transcript';
import { accessGone } from '../lane-b/access';
import { noteWatch } from '../lane-b/remote-session';
import { isRemoteLaneA } from './remote-session';
import { clearCompacting, noteCompacting } from '../stores/compacting'; // UX wave U3b (M4)

// `resumed` (P5 O9 M9): a remote link's transport is back after a pause, the watch going on as it was (never a reset).
export type PlaneEvent =
  | { kind: 'messages'; messages: SessionMessage[] }
  | { kind: 'reset' }
  | { kind: 'ended'; reason: string }
  | { kind: 'resumed' }
  // a subagent's watch only (2026-11-06): the machine's pause, and main's refusal of the watch
  | { kind: 'paused'; reason: string }
  | { kind: 'refused'; reason: string };

type Payload = EventPayload<'laneA.plane'>;
type ReadOutput = Extract<CommandResult<'laneA.read'>, { ok: true }>['value'];

interface Watcher {
  listener: (event: PlaneEvent) => void;
}

interface Entry {
  client: MawsBridge;
  agentId: string | null; // a subagent's own transcript; null for the session's watch
  watchers: Set<Watcher>;
  watch: string | null;
  opening: Promise<void> | null; // the open in flight
  early: Payload[]; // what arrived while the open was in flight, its watch id not known yet
  log: SessionMessage[] | null; // the latest snapshot and what followed it, for a consumer that comes later
  overflowed: boolean; // the log was let go past LOG_MAX: a later consumer needs a fresh snapshot
  // the context reading in flight: `again` when more usage came since it was asked, `void` when the conversation was
  // compacted or the model changed, so that what it answers is of neither
  reading: 'out' | 'again' | 'void' | null;
  off: () => void;
}

const LOG_MAX = 20_000; // past it a later consumer starts at the next snapshot
const OPS_KEPT = 100;

const entries = new Map<string, Entry>();
const keyOf = (appSessionId: AppSessionId, agentId: string | null) => (agentId === null ? appSessionId : `${appSessionId}:${agentId}`);
const ops = new Map<AppSessionId, Map<string, SessionMessage[]>>();

const watchable = (appSessionId: AppSessionId): boolean => {
  if (readerGradeOf(appSessionId) === 'list') return false; // board 525: its read was refused at the member's grade
  if (accessGone(appSessionId) !== null) return false; // RW4: access was taken away; nothing asks until it is back
  const bridge = useLaneA.getState().states.get(appSessionId)?.bridge;
  return bridge === 'live' || bridge === 'starting' || isRemoteLaneA(appSessionId);
};

/** RW5: the session as main kept it from before it was last let go, given before its machine is asked: rows to draw, and no word on what it does. */
export const isKept = (message: SessionMessage | undefined): boolean => message?.kind === 'snapshot' && (message.body as { kept?: unknown }).kept === true;

const tell = (entry: Entry, event: PlaneEvent) => {
  for (const watcher of [...entry.watchers]) watcher.listener(event);
};

function keepOps(appSessionId: AppSessionId, messages: readonly SessionMessage[]): void {
  for (const message of messages) {
    if (message.kind !== 'op' && message.kind !== 'compact') continue;
    const body = message.body as { id?: unknown; rpc?: unknown; phase?: unknown };
    const id = message.kind === 'op' ? body.id : body.rpc;
    if (typeof id !== 'string') continue;
    if (message.kind === 'compact') noteCompacting(appSessionId, { kind: 'bridge', rpc: id }, body.phase === 'start'); // UX wave U3b (M4)
    let kept = ops.get(appSessionId);
    if (!kept) ops.set(appSessionId, (kept = new Map()));
    kept.set(id, [...(kept.get(id) ?? []), message]);
    while (kept.size > OPS_KEPT) kept.delete(kept.keys().next().value as string);
  }
}

// The `op` (or `compact`) messages seen for an op id on this page, oldest first.
export const opMessagesOf = (appSessionId: AppSessionId, opId: string): readonly SessionMessage[] => ops.get(appSessionId)?.get(opId) ?? [];

function receive(appSessionId: AppSessionId, entry: Entry, payload: Payload): void {
  const session = entry.agentId === null; // the session's own watch: what it carries is the session's
  if ('messages' in payload) {
    const messages = payload.messages as unknown as SessionMessage[];
    if (session && !isKept(messages[0])) {
      keepOps(appSessionId, messages);
      for (const message of messages) {
        const usage = message.kind === 'usage' ? message.body : message.kind === 'snapshot' ? (message.body as { usage?: unknown }).usage : null;
        if (usage && typeof usage === 'object' && 'context' in usage) noteLaneAUsage(appSessionId, usage as LaneAUsage);
        if (compacted(message)) forgetLaneAContext(appSessionId);
        if (message.kind === 'usage' || message.kind === 'snapshot') readContext(appSessionId, entry);
        else if (compacted(message)) readContext(appSessionId, entry, true);
        if (message.kind !== 'snapshot' && message.kind !== 'subagents') continue;
        const { jobs, subagents, origin } = message.body as { jobs?: unknown; subagents?: unknown; origin?: unknown };
        if (Array.isArray(jobs)) noteLaneAJobs(appSessionId, jobs as Job[]);
        if (Array.isArray(subagents)) noteLaneAAgents(appSessionId, subagents as LaneAAgent[], typeof origin === 'string' ? origin : null);
      }
    }
    if (messages[0]?.kind === 'snapshot') {
      entry.log = [...messages];
      entry.overflowed = false;
    } else if (entry.log !== null) {
      entry.overflowed = entry.log.length + messages.length > LOG_MAX;
      entry.log = entry.overflowed ? null : [...entry.log, ...messages];
    }
    tell(entry, { kind: 'messages', messages });
  } else if ('reset' in payload) {
    entry.log = null;
    entry.overflowed = false; // the fresh snapshot follows
    if (session) clearCompacting(appSessionId); // UX wave U3b (M4): a compaction's end may be among what was lost
    tell(entry, { kind: 'reset' });
  } else if ('ended' in payload) {
    end(appSessionId, entry, payload.ended);
    open(appSessionId, entry);
  } else if ('paused' in payload && session && payload.paused === 'grade' && learnReaderGrade(appSessionId, 'list')) {
    // board 525: another member's session the member can't read: let go, and asked again only once that is forgotten
    if (entry.watch !== null) void entry.client.invoke('laneA.unwatch', { appSessionId, watch: entry.watch });
    end(appSessionId, entry, 'grade');
    for (const key of [appSessionId, ...Object.keys(useTranscriptStore.getState().entries).filter((key) => key.startsWith(`${appSessionId}:`))]) useTranscriptStore.getState().drop(key); // RW5: nor is what was read of it before
  } else if ('resumed' in payload) {
    tell(entry, { kind: 'resumed' }); // the replay log stands: nothing was lost
  } else if ('paused' in payload && !session) {
    tell(entry, { kind: 'paused', reason: payload.paused }); // a subagent's drill-in says why it shows nothing yet
  }
  // the session's `paused` is a remote link's transport state (M9): the state's link reason says it, and nothing is redrawn
}

// A message after which the conversation is shorter: the end of a compaction the bridge ran, or the boundary the engine
// writes for any (typed in the terminal, or its own inside a turn).
function compacted(message: SessionMessage): boolean {
  if (message.kind === 'compact') return (message.body as { phase?: unknown }).phase === 'end';
  if (message.kind !== 'row') return false;
  const { row } = message.body as { row?: { type?: unknown; subtype?: unknown } };
  return row?.type === 'system' && row.subtype === 'compact_boundary';
}

// The engine's own context reading (`get_context_usage`'s summary, a local estimate that asks no API), read through the
// bridge at the snapshot, after each turn's usage, after a compaction and when the model changes: the pushed usage names
// the most the model can hold, and only this names the window in force and where auto-compact runs. One read at a time
// per watch; a bridge that serves none leaves the tokens alone.
function readContext(appSessionId: AppSessionId, entry: Entry, moved = false): void {
  if (entry.watch === null) return;
  if (entry.reading !== null) {
    entry.reading = moved || entry.reading === 'void' ? 'void' : 'again';
    return;
  }
  entry.reading = 'out';
  const of = useLaneA.getState().usage.get(appSessionId) ?? null;
  void entry.client.invoke('laneA.read', { appSessionId, watch: entry.watch, kind: 'usage', args: { breakdown: 'summary' } }).then((result) => {
    const { reading } = entry;
    entry.reading = null;
    if (reading !== 'void' && result.ok && result.value.ok) {
      const answer = GetContextUsageResponseSchema.safeParse((result.value.result as { context?: { breakdown?: unknown } } | null)?.context?.breakdown);
      if (answer.success) noteLaneAReading(appSessionId, { answer: answer.data, of });
    }
    if (reading !== 'out') readContext(appSessionId, entry);
  });
}

function end(appSessionId: AppSessionId, entry: Entry, reason: string): void {
  entry.watch = null;
  entry.log = null;
  entry.overflowed = false;
  if (reason === 'removed') ops.delete(appSessionId); // RW4
  if (entry.agentId === null) {
    noteWatch(appSessionId, null); // RW4
    laneAJobsWatchEnded(appSessionId);
    laneAAgentsWatchEnded(appSessionId);
    clearCompacting(appSessionId); // UX wave U3b (M4)
  }
  tell(entry, { kind: 'ended', reason });
}

function open(appSessionId: AppSessionId, entry: Entry): void {
  if (entry.watch !== null || entry.opening !== null || entry.watchers.size === 0 || !watchable(appSessionId)) return;
  entry.early = [];
  entry.opening = entry.client.invoke('laneA.watch', { appSessionId, ...(entry.agentId !== null && { agentId: entry.agentId }) }).then((result) => {
    entry.opening = null;
    const early = entry.early;
    entry.early = [];
    if (!result.ok) {
      // the bridge went meanwhile (the next live state opens it again); a subagent's consumers hear why
      if (entry.agentId !== null && entries.get(keyOf(appSessionId, entry.agentId)) === entry) tell(entry, { kind: 'refused', reason: result.error.message });
      return;
    }
    const { watch } = result.value;
    if (entries.get(keyOf(appSessionId, entry.agentId)) !== entry || entry.watchers.size === 0) {
      void entry.client.invoke('laneA.unwatch', { appSessionId, watch });
      return;
    }
    entry.watch = watch;
    if (entry.agentId === null) noteWatch(appSessionId, watch); // RW4: whose view this window's is
    for (const payload of early) if (payload.watch === watch && entry.watch === watch) receive(appSessionId, entry, payload);
  });
}

function entryFor(appSessionId: AppSessionId, client: MawsBridge, agentId: string | null): Entry {
  const key = keyOf(appSessionId, agentId);
  const held = entries.get(key);
  if (held) return held;
  const entry: Entry = { client, agentId, watchers: new Set(), watch: null, opening: null, early: [], log: null, overflowed: false, reading: null, off: () => {} };
  const offPlane = client.on('laneA.plane', (payload) => {
    if (payload.appSessionId !== appSessionId) return;
    if (entry.watch === null) {
      if (entry.opening !== null) entry.early.push(payload);
      return;
    }
    if (payload.watch === entry.watch) receive(appSessionId, entry, payload);
  });
  const offStore = useLaneA.subscribe((state, before) => {
    if (state.states.get(appSessionId) !== before.states.get(appSessionId)) open(appSessionId, entry);
    if (agentId === null && laneARunningModel(state, appSessionId) !== laneARunningModel(before, appSessionId)) readContext(appSessionId, entry, true);
  });
  // board 525: a refused read forgotten is asked again
  const offReader = useReader.subscribe((state, before) => {
    if (before.learnt.get(appSessionId)?.grade === 'list' && state.learnt.get(appSessionId)?.grade !== 'list') open(appSessionId, entry);
  });
  entry.off = () => {
    offPlane();
    offStore();
    offReader();
  };
  entries.set(key, entry);
  return entry;
}

// Reads the session's plane while the returned disposer is not called. `replay`: first hear the latest snapshot and what
// followed it, when the page's watch already had one. `agentId` (another machine's session): one subagent's transcript.
export function watchLaneA(appSessionId: AppSessionId, listener: (event: PlaneEvent) => void, { replay = false, client = ipc, agentId = null }: { replay?: boolean; client?: MawsBridge; agentId?: string | null } = {}): () => void {
  const key = keyOf(appSessionId, agentId);
  const entry = entryFor(appSessionId, client, agentId);
  const watcher: Watcher = { listener };
  if (replay && entry.log !== null) listener({ kind: 'messages', messages: [...entry.log] });
  else if (replay && entry.overflowed && entry.watch !== null) {
    void entry.client.invoke('laneA.unwatch', { appSessionId, watch: entry.watch });
    entry.watch = null;
    entry.overflowed = false;
    if (agentId === null) {
      noteWatch(appSessionId, null); // RW4
      laneAAgentsWatchEnded(appSessionId); // UX wave U8d: the watch has ended, as at its other two ends
      clearCompacting(appSessionId); // UX wave U3b (M4): this window's own reset, as the link's
    }
    tell(entry, { kind: 'reset' });
  }
  entry.watchers.add(watcher);
  open(appSessionId, entry);
  return () => {
    if (!entry.watchers.delete(watcher) || entry.watchers.size > 0) return;
    entry.off();
    entries.delete(key);
    if (agentId === null) clearCompacting(appSessionId); // UX wave U3b (M4): nothing would hear its end now
    if (entry.watch !== null) void entry.client.invoke('laneA.unwatch', { appSessionId, watch: entry.watch });
    entry.watch = null;
    if (agentId === null) noteWatch(appSessionId, null); // RW4
    if (agentId === null) laneAAgentsWatchEnded(appSessionId); // UX wave U8d: no longer heard, a running agent is no longer known to run
  };
}

// A read of the session's bridge (`laneA.read`), which names a watch of this page: the page's, held across the read. M9:
// a remote session's `rows`, `diff` and `output` answer `{requested: true}`, their answers arriving on the watch.
// `agentId`: a remote subagent's own watch (its `rows` and `output`).
export async function readLaneA(appSessionId: AppSessionId, kind: CommandInput<'laneA.read'>['kind'], client: MawsBridge = ipc, args?: Record<string, unknown>, agentId: string | null = null): Promise<ReadOutput> {
  const key = keyOf(appSessionId, agentId);
  const off = watchLaneA(appSessionId, () => {}, { client, agentId });
  try {
    const entry = entries.get(key);
    if (entry?.opening) await entry.opening;
    const watch = entries.get(key)?.watch ?? null;
    if (watch === null) return { ok: false, code: 'no-bridge', message: 'The session’s bridge is not live' };
    const result = await client.invoke('laneA.read', { appSessionId, watch, kind, ...(args !== undefined && { args }) });
    return result.ok ? result.value : { ok: false, code: 'failed', message: result.error.message };
  } finally {
    off();
  }
}

// Tests: every watch forgotten (nothing is unwatched).
export function resetLaneAWatches(): void {
  for (const entry of entries.values()) entry.off();
  entries.clear();
  ops.clear();
}
