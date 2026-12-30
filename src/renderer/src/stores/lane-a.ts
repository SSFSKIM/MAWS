// The lane A store (P5 O9 M5, docs/doperpowers/plans/2026-10-28-p5-o9-lane-a.md, Interfaces §A): each session a
// terminal or a `--bg` job holds whose sminos bridge answered, as main's lane A driver reports it (`laneA.changed`, and
// `laneA.list` after subscribing, C1's ordering rule), keyed by its address and so partitioned by machine as O6's stores
// are; and the body of each session's command catalog, read by `laneA.catalog` once per fingerprint.
//
// P5 O9 M7: the composer's uploads, each file with its state as the bridge's `media` op messages say it.
//
// P5 O9 M6: the settlements this page's answers were told (`laneA.answer`'s `not_pending`), beside those the state carries,
// so a card whose answer lost the race says who won.
//
// UX wave U8d (docs/doperpowers/plans/2026-11-15-ux-wave-U8d-terminal-subagents.md, Interfaces §C): a session's subagents
// as main derives their statuses, beside its jobs, with the origin their body names: the terminal (or `--bg` job) whose
// bridge child the facts came from. They stand while the session's record names that holder, or none (it let go of the
// session), or no record has arrived yet; a holder of any other origin (this app, another terminal) discards them,
// whenever their last body arrived (the branch panel's fix wave, and the fence review's ruling).
//
// M5 lists the local machine: main's driver serves its own sessions. M9: another machine's lane A states come from main's
// remote adapter, for the sessions some page watches there; each machine O8's rows list (`listedMachines`) is listed by
// that machine as the roster gains it, into its own partition, and a machine the roster loses is emptied. A
// `laneA.changed` from any machine is applied, after the list of its machine when one is on its way.
import type { Catalog, Job } from 'desk-hub/protocol';
import { holderOrigin, type LaneAAgent } from '@shared/lane-a/agents';
import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { CommandResult, MawsBridge } from '@shared/ipc/schema';
import type { LaneAAsked, LaneACatalog, LaneAState } from '@shared/ipc/schema/lane-a';
import { isAddress, machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { bareModel } from '@shared/sessions/model-label';
import type { ModelCatalogueEntry } from '@shared/sessions/models';
import { contextTotal, type GetContextUsageResponse } from '@shared/wire/control';
import { ipc } from '../ipc/client';
import { askUntilAnswered } from '../ipc/until-answered';
import { useSessions } from './sessions';

// P5 O9 M7: one upload the composer sent, each file with its state as the bridge says it (`queued` until it says one;
// DX4's `MediaState`: `pending`, `claimed`, `read`, `forwarded`, `aborted`, `failed`) and the reason of an `aborted` or a
// `failed` one.
export interface LaneAUpload {
  upload: string;
  files: readonly { name: string; state: string; reason: string | null }[];
}

export interface LaneAStore {
  states: ReadonlyMap<AppSessionId, LaneAState>;
  catalogs: ReadonlyMap<AppSessionId, LaneACatalog>; // the body for the state's fingerprint, once read
  uploads: ReadonlyMap<AppSessionId, readonly LaneAUpload[]>; // M7: the composer's uploads, until they went on or are dismissed
  usage: ReadonlyMap<AppSessionId, LaneAUsage>; // the latest `usage` a watch of this page heard (its snapshot's, then each turn's)
  readings: ReadonlyMap<AppSessionId, LaneAReading>; // the engine's own context reading, asked through the bridge after each of those
  models: ReadonlyMap<string, readonly ModelCatalogueEntry[]>; // the models each machine lists for a directory (`readMachineModels`)
  jobs: ReadonlyMap<AppSessionId, readonly Job[]>; // the latest jobs a watch of this page heard (its snapshot's, then each `subagents`)
  agents: ReadonlyMap<AppSessionId, NotedAgents>; // UX wave U8d: the latest subagents a watch of this page heard, beside the jobs
  told: ReadonlyMap<AppSessionId, ReadonlyMap<string, RequestSettlement>>; // M6: settlements an answer of this page was told, by request
}

// UX wave U8d: one session's subagents as the latest body said them, and the origin that body named (`holderOrigin`:
// the holder whose bridge child the facts came from). Null: the body named none (a driver older than the key; another
// machine's sminos today), whose statuses stand only while the watch that carried them lives, as before the key.
export interface NotedAgents {
  agents: readonly LaneAAgent[];
  origin: string | null;
}

// Whether statuses of that origin stand under the session's holder (undefined: no record of the session here yet). They
// do while no record says otherwise, while nothing holds the session, or while the process they came from does; a body
// with no origin is fenced by its watch's end alone.
export const heldByOrigin = (holder: SessionRecord['holder'] | undefined, origin: string | null): boolean =>
  origin === null || holder === undefined || holder.kind === 'none' || holderOrigin(holder) === origin;
const fenced = (appSessionId: AppSessionId, origin: string | null): boolean => !heldByOrigin(useSessions.getState().records.get(appSessionId)?.holder, origin);

// How a request of a bridged session was settled (DX4 `settled`'s words, `winner` 'web' | 'terminal' | 'other'), or that
// it is the terminal's to answer (`terminalOnly`: a background request past its window). P5 O9 M6.
export interface RequestSettlement {
  winner: string | null;
  outcome: string | null;
  by: string | null;
  terminalOnly?: true;
  of?: RaiseOf; // RW10 G1: the raise it was told of, for a session no state came of, which would forget it at the next
}
export type RaiseOf = Pick<LaneAAsked, 'launch' | 'appearance'>;

/** What was told of the request, unless it was of another raise of it than the one there is `now` (null: not known). */
export const toldOf = (told: RequestSettlement | null | undefined, now: RaiseOf | null): RequestSettlement | null =>
  told == null || (told.of !== undefined && now !== null && (told.of.launch !== now.launch || told.of.appearance !== now.appearance)) ? null : told;

// The bridge's `usage` (DX5, `desk-hub/protocol`'s `Usage`): the context's fill, absent until a response reported it.
export interface LaneAUsage {
  context: { tokens?: number; window: number; percent?: number };
  cost: { usd: number } | null;
}

// The engine's `get_context_usage` answer for a terminal session, which the bridge's `read usage` carries: the window in
// force and where auto-compact runs, which the pushed `usage` does not say (its `window` is the most the model can hold).
// `of`: the usage it was read after, whose tokens it counts; a later one's are newer than the reading's. It is read through
// `laneAContextOf` alone, which says whether it still holds.
export interface LaneAReading {
  answer: GetContextUsageResponse;
  of: LaneAUsage | null;
}

const empty = (): LaneAStore => ({ states: new Map(), catalogs: new Map(), uploads: new Map(), usage: new Map(), readings: new Map(), models: new Map(), jobs: new Map(), agents: new Map(), told: new Map() });

export const useLaneA = create<LaneAStore>()(empty);

export const laneAStateOf = (appSessionId: AppSessionId): LaneAState | null => useLaneA.getState().states.get(appSessionId) ?? null;
export const useLaneAState = (appSessionId: AppSessionId | null): LaneAState | null => useLaneA((s) => (appSessionId === null ? null : (s.states.get(appSessionId) ?? null)));
export const useLaneACatalog = (appSessionId: AppSessionId): LaneACatalog | null => useLaneA((s) => s.catalogs.get(appSessionId) ?? null);

let catalogClient: MawsBridge | null = null;
const reading = new Map<AppSessionId, string>(); // the fingerprint whose body is being read per session

// The catalog's body for the state's fingerprint, read once (a read in flight for the same fingerprint is not repeated).
function readCatalog(appSessionId: AppSessionId, state: LaneAState): void {
  const fingerprint = state.catalog?.fingerprint ?? null;
  if (catalogClient === null || fingerprint === null) return;
  if (useLaneA.getState().catalogs.get(appSessionId)?.fingerprint === fingerprint || reading.get(appSessionId) === fingerprint) return;
  reading.set(appSessionId, fingerprint);
  void catalogClient.invoke('laneA.catalog', { appSessionId }).then((result) => {
    if (reading.get(appSessionId) === fingerprint) reading.delete(appSessionId);
    if (!result.ok || result.value === null || !useLaneA.getState().states.has(appSessionId)) return;
    const body = result.value;
    useLaneA.setState((s) => ({ catalogs: new Map(s.catalogs).set(appSessionId, body) }));
  });
}

// The models a session started where this one runs would list: its machine's own list (`engine.models`), which names each
// with its version and holds the person's gateway models and custom option, none of which the bridge's catalog does. This
// machine is asked for the route a terminal takes there, what its settings reach (`machine`); another for its default. A
// list that is the app's built-in one stands for no machine and is not kept, and a failed read keeps what was read. Read as
// a session's chip is shown and as its model menu opens, once for a machine and directory in `MODELS_STALE_MS`.
const MODELS_STALE_MS = 10_000;
const modelReads = new Map<string, number>(); // when each was last asked, in flight or answered
// null for a session id that is no address, which names no machine
const placeKey = (appSessionId: AppSessionId, cwd: string | null): string | null => (isAddress(appSessionId) ? JSON.stringify([machineOf(appSessionId), cwd]) : null);
const directoryOf = (appSessionId: AppSessionId): string | null => useSessions.getState().records.get(appSessionId)?.directory || null;
export function readMachineModels(appSessionId: AppSessionId): void {
  const client = catalogClient;
  if (client === null || !useLaneA.getState().states.has(appSessionId)) return;
  const cwd = directoryOf(appSessionId);
  const key = placeKey(appSessionId, cwd);
  if (key === null) return;
  const now = Date.now();
  const asked = modelReads.get(key);
  if (asked !== undefined && now - asked < MODELS_STALE_MS) return;
  modelReads.set(key, now);
  const machine = machineOf(appSessionId);
  const ask = { refresh: false, ...(machine === client.localMachine && { route: 'machine' as const }), ...(cwd !== null && { cwd }) };
  void client.invoke('engine.models', ask, { machine }).then((result) => {
    if (!result.ok) return void modelReads.delete(key); // asked again at the next showing
    if (result.value.source === 'builtin' || result.value.models.length === 0) return;
    const { models } = result.value;
    useLaneA.setState((s) => ({ models: new Map(s.models).set(key, models) }));
  });
}
export const laneAModelsOf = (appSessionId: AppSessionId): readonly ModelCatalogueEntry[] | null => useLaneA.getState().models.get(placeKey(appSessionId, directoryOf(appSessionId)) ?? '') ?? null;
export function useLaneAModels(appSessionId: AppSessionId): readonly ModelCatalogueEntry[] | null {
  const cwd = useSessions((s) => s.records.get(appSessionId)?.directory || null);
  return useLaneA((s) => (s.states.has(appSessionId) ? (s.models.get(placeKey(appSessionId, cwd) ?? '') ?? null) : null));
}
/** Reads the list while a terminal session's chip is shown. */
export function useMachineModels(appSessionId: AppSessionId): void {
  const driven = useLaneA((s) => s.states.has(appSessionId));
  const cwd = useSessions((s) => s.records.get(appSessionId)?.directory || null);
  useEffect(() => {
    if (driven) readMachineModels(appSessionId);
  }, [driven, appSessionId, cwd]);
}

// One session's state as main reports it; null: the session left lane A.
export function applyLaneAState(appSessionId: AppSessionId, state: LaneAState | null): void {
  useLaneA.setState((s) => {
    const states = new Map(s.states);
    const catalogs = state === null ? new Map(s.catalogs) : s.catalogs;
    let told = s.told;
    const prior = s.told.get(appSessionId);
    if (state === null) {
      states.delete(appSessionId);
      (catalogs as Map<AppSessionId, LaneACatalog>).delete(appSessionId);
    } else states.set(appSessionId, state);
    if (prior !== undefined) {
      // A settlement heard by this window belongs to that appearance, not the next question under its id.
      const before = s.states.get(appSessionId);
      const remaining = new Map(prior);
      if (state === null || before?.launch !== state.launch) remaining.clear();
      else for (const q of state.pending) {
        if (!remaining.has(q.request)) continue;
        const old = before?.pending.find((p) => p.request === q.request);
        if (!old || old.appearance !== q.appearance) remaining.delete(q.request);
      }
      if (remaining.size !== prior.size) {
        const next = new Map(s.told);
        if (remaining.size) next.set(appSessionId, remaining);
        else next.delete(appSessionId);
        told = next;
      }
    }
    return { states, catalogs, told };
  });
  if (state !== null) readCatalog(appSessionId, state);
}

// RW4: access to these sessions was taken away (../lane-b/access.ts): what their machine said of them goes; a send still out
// and an upload are the person's, and stay.
export function forgetLaneAContent(of: (appSessionId: AppSessionId) => boolean): void {
  const without = <T,>(map: ReadonlyMap<AppSessionId, T>): ReadonlyMap<AppSessionId, T> => new Map([...map].filter(([id]) => !of(id)));
  useLaneA.setState((s) => ({ states: without(s.states), catalogs: without(s.catalogs), usage: without(s.usage), readings: without(s.readings), jobs: without(s.jobs), agents: without(s.agents), told: without(s.told) }));
}

// A machine's whole list: its partition replaced (a session it no longer lists left lane A), others untouched.
export function applyLaneAList(machine: MachineRef, states: readonly LaneAState[]): void {
  const listed = new Set(states.map((s) => s.appSessionId));
  for (const id of useLaneA.getState().states.keys()) if (machineOf(id) === machine && !listed.has(id)) applyLaneAState(id, null);
  for (const state of states) applyLaneAState(state.appSessionId, state);
}

export function noteLaneAUsage(appSessionId: AppSessionId, usage: LaneAUsage): void {
  useLaneA.setState((s) => ({ usage: new Map(s.usage).set(appSessionId, usage) }));
}
export function noteLaneAReading(appSessionId: AppSessionId, reading: LaneAReading): void {
  useLaneA.setState((s) => ({ readings: new Map(s.readings).set(appSessionId, reading) }));
}

// The model a terminal session runs: the one MAWS set, by the id the terminal maps an alias to, else its latest request's.
const runningModel = (state: LaneAState | undefined, catalog: LaneACatalog | undefined): string | null => {
  const set = state?.override?.model ?? null;
  if (set === null) return state?.model ?? null;
  return (catalog?.models as Catalog['models'] | undefined)?.aliases[set] ?? set;
};
// An id without its context tag and date, which one report of a model has and another leaves off.
export const plainModel = (id: string): string => bareModel(id).replace(/-\d{8}$/, '');
export const laneARunningModel = (s: Pick<LaneAStore, 'states' | 'catalogs'>, appSessionId: AppSessionId): string | null => runningModel(s.states.get(appSessionId), s.catalogs.get(appSessionId));

// How full a terminal session's context is: the tokens in it, and the window in force with where it compacts, once the
// engine's reading gave them. The one rule for every place that shows either: what is said belongs to the session while its
// terminal's bridge drives it, to the conversation as it stands (a compaction or another holder forgets both,
// `forgetLaneAContext`) and to the model it runs now. So the window, and the engine's answer it came with, are null while
// no reading of that model is in, and on a bridge that serves none (a surface then has it worked out by the session's
// machine: `useDrivenContext`, ../sessions/observed.ts): the pushed `window` and `percent` are of the most the
// model can hold, which is not where the session's context ends.
export interface LaneAContext {
  totalTokens: number;
  window: { percent: number; maxTokens: number; autoCompactThreshold: number | null } | null;
  answer: GetContextUsageResponse | null;
}
export function laneAContextOf(state: LaneAState | undefined, catalog: LaneACatalog | undefined, usage: LaneAUsage | null, reading: LaneAReading | null): LaneAContext | null {
  if (state?.bridge !== 'live' && state?.bridge !== 'starting') return null;
  const running = runningModel(state, catalog);
  if (reading === null || (running !== null && plainModel(reading.answer.model) !== plainModel(running))) return usage?.context.tokens === undefined ? null : { totalTokens: usage.context.tokens, window: null, answer: null };
  const { maxTokens, autoCompactThreshold, isAutoCompactEnabled } = reading.answer;
  const read = contextTotal(reading.answer).totalTokens;
  const totalTokens = reading.of === usage ? read : (usage?.context.tokens ?? read);
  const window = maxTokens > 0 ? { percent: (totalTokens / maxTokens) * 100, maxTokens, autoCompactThreshold: isAutoCompactEnabled ? (autoCompactThreshold ?? null) : null } : null;
  return { totalTokens, window, answer: reading.answer };
}
export const useLaneAUsage = (appSessionId: AppSessionId): LaneAUsage | null => useLaneA((s) => s.usage.get(appSessionId) ?? null);
export function useLaneAContext(appSessionId: AppSessionId): LaneAContext | null {
  const state = useLaneA((s) => s.states.get(appSessionId));
  const catalog = useLaneA((s) => s.catalogs.get(appSessionId));
  const usage = useLaneAUsage(appSessionId);
  const reading = useLaneA((s) => s.readings.get(appSessionId) ?? null);
  return useMemo(() => laneAContextOf(state, catalog, usage, reading), [state, catalog, usage, reading]);
}

/** The conversation is no longer the one the figures were read of (it was compacted, or MAWS ran it): neither holds. The
 *  cost stands: it is the session's. */
export function forgetLaneAContext(appSessionId: AppSessionId): void {
  const { usage, readings } = useLaneA.getState();
  const held = usage.get(appSessionId);
  if (held?.context.tokens === undefined && !readings.has(appSessionId)) return;
  useLaneA.setState((s) => {
    const left = new Map(s.readings);
    left.delete(appSessionId);
    return { readings: left, ...(held !== undefined && { usage: new Map(s.usage).set(appSessionId, { ...held, context: { window: held.context.window } }) }) };
  });
}

// The session's background shells and monitors as main derives them from its transcript (M5). They outlast the watch
// that heard them only when none still runs (the session's process gone, each job ended or exited): a running one whose
// watch ended unheard-of is no longer known to run.
export function noteLaneAJobs(appSessionId: AppSessionId, jobs: readonly Job[]): void {
  useLaneA.setState((s) => ({ jobs: new Map(s.jobs).set(appSessionId, jobs) }));
}
export function laneAJobsWatchEnded(appSessionId: AppSessionId): void {
  const jobs = useLaneA.getState().jobs.get(appSessionId);
  if (!jobs?.some((j) => j.status === 'running')) return;
  useLaneA.setState((s) => {
    const next = new Map(s.jobs);
    next.delete(appSessionId);
    return { jobs: next };
  });
}
export const useLaneAJobs = (appSessionId: AppSessionId): readonly Job[] | null => useLaneA((s) => s.jobs.get(appSessionId) ?? null);

// UX wave U8d: the session's subagents as main derives their statuses (its jobs' rule: kept past the watch that heard
// them only when none still runs, and only when their body named an origin). A body from a process that no longer holds
// the session is not kept; what is held stands or goes by its own origin. A body that says what the held one says keeps
// the held entry, so nothing that reads it recomputes.
export function noteLaneAAgents(appSessionId: AppSessionId, agents: readonly LaneAAgent[], origin: string | null): void {
  if (fenced(appSessionId, origin)) return;
  useLaneA.setState((s) => {
    const held = s.agents.get(appSessionId);
    if (held !== undefined && held.origin === origin && JSON.stringify(held.agents) === JSON.stringify(agents)) return {};
    return { agents: new Map(s.agents).set(appSessionId, { agents, origin }) };
  });
}
export function laneAAgentsWatchEnded(appSessionId: AppSessionId): void {
  const noted = useLaneA.getState().agents.get(appSessionId);
  if (noted !== undefined && (noted.origin === null || noted.agents.some((a) => a.status === 'running'))) forgetLaneAAgents(appSessionId);
}
// Another holder of the session, or its binding to another machine's feed: they are gone, not hidden.
export function forgetLaneAAgents(appSessionId: AppSessionId): void {
  if (!useLaneA.getState().agents.has(appSessionId)) return;
  useLaneA.setState((s) => {
    const agents = new Map(s.agents);
    agents.delete(appSessionId);
    return { agents };
  });
}
export const useLaneAAgents = (appSessionId: AppSessionId): readonly LaneAAgent[] | null => useLaneA((s) => s.agents.get(appSessionId)?.agents ?? null);
// A holder change discards the statuses of every other origin, whether or not anything watches the session's graph.
useSessions.subscribe((state, before) => {
  if (state.records === before.records) return;
  for (const [appSessionId, noted] of useLaneA.getState().agents) if (fenced(appSessionId, noted.origin)) forgetLaneAAgents(appSessionId);
  // a session MAWS runs moves on from what its terminal said of its context
  for (const appSessionId of useLaneA.getState().usage.keys()) if (state.records.get(appSessionId)?.holder.kind === 'self') forgetLaneAContext(appSessionId);
  for (const appSessionId of useLaneA.getState().readings.keys()) if (state.records.get(appSessionId)?.holder.kind === 'self') forgetLaneAContext(appSessionId);
});

// P5 O9 M6: what an answer was told of its request's settlement (`not_pending`), kept while the session is in lane A.
export function noteLaneASettlement(appSessionId: AppSessionId, request: string, settlement: RequestSettlement): void {
  useLaneA.setState((s) => ({ told: new Map(s.told).set(appSessionId, new Map(s.told.get(appSessionId)).set(request, settlement)) }));
}

// M7: the composer's upload, each file `queued` until the bridge says more (src/renderer/src/lane-a/uploads.ts follows it).
export function holdUpload(appSessionId: AppSessionId, upload: string, names: readonly string[]): void {
  const held: LaneAUpload = { upload, files: names.map((name) => ({ name, state: 'queued', reason: null })) };
  useLaneA.setState((s) => ({ uploads: new Map(s.uploads).set(appSessionId, [...(s.uploads.get(appSessionId) ?? []).filter((u) => u.upload !== upload), held]) }));
}

// The upload as one `media` op message says it: its `attachments` are the whole upload as it stands. Answers the upload
// as it now stands, or null when it is not held.
export function noteUploadStates(appSessionId: AppSessionId, upload: string, attachments: readonly { index: number; state: string; reason?: string }[]): LaneAUpload | null {
  const held = useLaneA.getState().uploads.get(appSessionId)?.find((u) => u.upload === upload);
  if (!held) return null;
  const files = held.files.map((file, index) => {
    const said = attachments.find((a) => a.index === index);
    return said ? { name: file.name, state: said.state, reason: said.reason ?? null } : file;
  });
  const next = { upload, files };
  useLaneA.setState((s) => ({ uploads: new Map(s.uploads).set(appSessionId, (s.uploads.get(appSessionId) ?? []).map((u) => (u.upload === upload ? next : u))) }));
  return next;
}

export function dismissUpload(appSessionId: AppSessionId, upload: string): void {
  useLaneA.setState((s) => {
    const left = (s.uploads.get(appSessionId) ?? []).filter((u) => u.upload !== upload);
    const uploads = new Map(s.uploads);
    if (left.length === 0) uploads.delete(appSessionId);
    else uploads.set(appSessionId, left);
    return { uploads };
  });
}

// Subscribes, then lists this machine's sessions and each listed machine's; a change that raced its machine's list is
// applied after it. 2026-10-31: this machine's list is asked again until answered (an upgrade's mawsd restart answers
// the page's first reads host_unavailable; ../ipc/until-answered.ts), its changes held again while it is out.
export function connectLaneA(client: MawsBridge = ipc): () => void {
  catalogClient = client;
  const local = client.localMachine;
  const buffers = new Map<MachineRef, [AppSessionId, LaneAState | null][]>([[local, []]]); // the machines whose list is on its way
  let listed = new Set<MachineRef>(); // the other machines listed
  let live = true;
  const off = client.on('laneA.changed', ({ appSessionId, state }) => {
    if (!live) return;
    const buffer = buffers.get(machineOf(appSessionId));
    if (buffer) buffer.push([appSessionId, state]);
    else applyLaneAState(appSessionId, state);
  });
  const settle = (machine: MachineRef, result: CommandResult<'laneA.list'>) => {
    const raced = buffers.get(machine) ?? [];
    buffers.delete(machine);
    if (!live) return;
    if (result.ok) applyLaneAList(machine, result.value.states);
    else console.warn(`[lane-a] laneA.list unavailable on ${machine}; starting empty`, result.error.message);
    for (const [id, state] of raced) applyLaneAState(id, state);
  };
  const stopLocal = askUntilAnswered(client, async () => {
    if (!buffers.has(local)) buffers.set(local, []);
    const result = await client.invoke('laneA.list', undefined);
    settle(local, result);
    return result.ok;
  });
  // M9: each machine the rows list, as the roster gains or loses it
  const follow = (machines: ReadonlySet<MachineRef>) => {
    for (const machine of machines) {
      if (machine === local || listed.has(machine)) continue;
      buffers.set(machine, []);
      void client.invoke('laneA.list', undefined, { machine }).then((result) => (listed.has(machine) ? settle(machine, result) : buffers.delete(machine)));
    }
    for (const machine of listed) if (!machines.has(machine)) applyLaneAList(machine, []);
    listed = new Set([...machines].filter((machine) => machine !== local));
  };
  follow(useSessions.getState().listedMachines);
  const offRoster = useSessions.subscribe((state, before) => {
    if (live && state.listedMachines !== before.listedMachines) follow(state.listedMachines);
  });
  return () => {
    live = false;
    stopLocal();
    off();
    offRoster();
    if (catalogClient === client) catalogClient = null;
  };
}

// Tests: the store and its reads back to empty.
export function resetLaneAStore(): void {
  reading.clear();
  modelReads.clear();
  catalogClient = null;
  useLaneA.setState(empty());
}
