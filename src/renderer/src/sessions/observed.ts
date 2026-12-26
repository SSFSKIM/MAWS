// X17 in the renderer (P2-A execution document §5.5): what the engine last reported for a session, read through main's
// `session.observedFacts`, and how fresh a fact is in the person's words. Precedence everywhere: live (a ready process,
// and the fact reported in this launch) over observed ("as of 2 days ago") over unknown ("Not observed
// yet"); a record's requested or default values are never shown as observed. Reading the facts starts nothing.
import { useQuery } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { Effort } from '@shared/engine/launch-spec';
import type { EngineSessionStatus } from '@shared/engine/status';
import { TRANSCRIPT_LAUNCH, type Fact, type ObservedContextUsage, type ObservedFactsAnswer, type ObservedPlugin, type ObservedPluginError, type ObservedPluginWarning } from '@shared/engine/observed-facts';
import type { PermissionMode } from '@shared/graph/enums';
import type { AppSessionId } from '@shared/graph/ids';
import { formatAgo } from '@shared/app/date-format';
import { ipc } from '../ipc/client';
import { IpcCommandError } from '../ipc/query';
import type { AcquireOutcome } from '@shared/sessions/setup';
import { laneARunningModel, plainModel, useLaneA, useLaneAContext, type LaneAContext } from '../stores/lane-a';
import { useSessions } from '../stores/sessions';
import { operationLine, useOperation } from '../widgets/operation'; // P2-A M3
import { lineFailed, reloadSummary } from '../widgets/plugins/reload'; // P2-A M3: E8's reload line
import { loadForRead } from '../widgets/read'; // P2-A M3

export type Freshness = { kind: 'now' } | { kind: 'last'; at: string } | { kind: 'unknown' };

export function freshness(fact: Fact<unknown>, live: boolean): Freshness {
  if (live) return { kind: 'now' };
  return fact ? { kind: 'last', at: fact.at } : { kind: 'unknown' };
}

const ago = (at: string, now: number) => formatAgo(Math.max(0, now - Date.parse(at)));
export const FRESHNESS = {
  loadedNow: 'Loaded now',
  lastReading: (at: string, now = Date.now()) => `Last reading, ${ago(at, now)}`,
  asOf: (at: string, now = Date.now()) => `as of ${ago(at, now)}`, // the word cut (P55, P664): the Context reading, the last loaded plugins
  lastObserved: (at: string, now = Date.now()) => `Last observed ${ago(at, now)}`,
  notObserved: 'Not observed yet',
  unknown: '—', // the word cut (P174): a fact not observed yet, where a value stands (Session info, the cards, the widgets)
};

// The facts of one session. Keyed with its engine status's launch and process, so an exit (whose facts the host has
// just written) or a new launch reads again; a complete answer stays fresh until then, while a null or partial one
// (`complete: false`, a recovery its reading budget cut short) is read again at the surface's next open. Of a session no
// process of MAWS's runs, part is read from its transcript, by the machine the session is on, whose growth its record's
// `updatedAt` follows: that reads again too, the last answer standing meanwhile. One whose record this store does not
// hold (a terminal's on another machine) has nothing to follow: it is read again at each open, and as it stays shown.
const UNFOLLOWED_MS = 30_000;
export function useObservedFacts(appSessionId: AppSessionId, opts: { enabled?: boolean } = {}): { facts: ObservedFactsAnswer | null; loading: boolean; failed: boolean } {
  const launch = useSessions((s) => {
    const status = s.engine.get(appSessionId);
    return status ? `${status.launchId}|${status.process}` : `none|${s.records.get(appSessionId)?.updatedAt ?? ''}`;
  });
  const unfollowed = useSessions((s) => !s.engine.has(appSessionId) && !s.records.has(appSessionId));
  const query = useQuery<ObservedFactsAnswer | null, IpcCommandError>({
    queryKey: ['maws', 'session.observedFacts', { appSessionId }, launch],
    queryFn: async () => {
      const result = await ipc.invoke('session.observedFacts', { appSessionId });
      if (!result.ok) throw new IpcCommandError(result.error);
      return result.value;
    },
    enabled: opts.enabled ?? true,
    staleTime: (q) => (q.state.data?.complete && !unfollowed ? Infinity : 0),
    refetchInterval: unfollowed ? UNFOLLOWED_MS : false,
    placeholderData: (last, was) => ((was?.queryKey[2] as { appSessionId?: AppSessionId } | undefined)?.appSessionId === appSessionId ? last : undefined),
  });
  return { facts: query.data ?? null, loading: query.isLoading, failed: query.isError };
}

// The model a session last ran, with its effort and when, where nothing nearer says it: no process of MAWS's runs it and
// no bridge has named one. A record a terminal's session has holds none, or an earlier MAWS run's (`own`), which what its
// transcript says is newer than. The one rule for every place that names the model a session is on (the composer's chip,
// the Environment card), so none of them says less than another.
export interface LastRun {
  model: string;
  effort: Effort | null;
  mode: { value: PermissionMode; at: string } | null; // as its transcript says it
  foreign: boolean; // MAWS never ran it, so what a record says of it is a new record's default
  at: string;
}
export function lastRunOf(facts: ObservedFactsAnswer | null, own: string | null): LastRun | null {
  const model = facts?.model ?? null;
  if (model === null || (own !== null && model.launchId !== TRANSCRIPT_LAUNCH)) return null;
  const mode = facts?.mode ?? null;
  return { model: model.value, effort: facts?.effort?.value ?? null, mode: mode?.launchId === TRANSCRIPT_LAUNCH ? { value: mode.value, at: mode.at } : null, foreign: own === null, at: model.at };
}
export function useLastRun(appSessionId: AppSessionId, { enabled, own }: { enabled: boolean; own: string | null }): LastRun | null {
  const { facts } = useObservedFacts(appSessionId, { enabled });
  return useMemo(() => (enabled ? lastRunOf(facts, own) : null), [enabled, facts, own]);
}

// How full the context of a session no process of MAWS's runs was: the last reading kept of it, with when; else the
// digest's sample (`sampled`), which carries no time. `window` null: not known, and the tokens stand alone. Null while a
// live bridge drives the session, whose own word stands or nothing does (`useLaneAContext`), and for a conversation
// compacted since it was last read.
export interface RestingContext {
  totalTokens: number;
  window: Omit<ObservedContextUsage, 'totalTokens'> | null;
  at: string | null;
}
export function useRestingContext(appSessionId: AppSessionId, { enabled, sampled }: { enabled: boolean; sampled: ObservedContextUsage | null }): RestingContext | null {
  const bridged = useLaneA((s) => s.states.get(appSessionId)?.bridge === 'live');
  const { facts } = useObservedFacts(appSessionId, { enabled: enabled && !bridged });
  return useMemo(() => {
    if (!enabled || bridged) return null;
    const kept = facts?.contextUsage ?? null;
    const usage = kept?.value ?? (facts?.model?.launchId === TRANSCRIPT_LAUNCH ? null : sampled);
    if (usage === null) return null;
    const { totalTokens, ...window } = usage;
    return { totalTokens, window: window.maxTokens > 0 ? window : null, at: kept?.at ?? null };
  }, [enabled, bridged, facts, sampled]);
}

// How full the context of a session a bridge drives is: the bridge's own word (`useLaneAContext`), and where that gives the
// tokens without the window, the window the session's machine worked out from the model and its settings
// (`session.observedFacts`, src/engine-host/context-window.ts), while it is of the model that runs now and can hold them.
export function useDrivenContext(appSessionId: AppSessionId): LaneAContext | null {
  const said = useLaneAContext(appSessionId);
  const running = useLaneA((s) => laneARunningModel(s, appSessionId));
  const { facts } = useObservedFacts(appSessionId, { enabled: said !== null && said.window === null });
  return useMemo(() => {
    const kept = facts?.contextUsage?.value ?? null;
    const model = facts?.model?.value ?? null;
    if (said === null || said.window !== null || kept === null || model === null) return said;
    if ((running !== null && plainModel(running) !== plainModel(model)) || kept.maxTokens === 0 || said.totalTokens > kept.maxTokens) return said;
    const { maxTokens, autoCompactThreshold } = kept;
    return { ...said, window: { percent: (said.totalTokens / maxTokens) * 100, maxTokens, autoCompactThreshold } };
  }, [said, running, facts]);
}

export interface LoadedPlugins {
  plugins: ObservedPlugin[];
  errors: ObservedPluginError[];
  warnings: ObservedPluginWarning[];
  freshness: Freshness;
}

const UNKNOWN: LoadedPlugins = { plugins: [], errors: [], warnings: [], freshness: { kind: 'unknown' } };

// The loaded plugins by precedence: a ready process whose launch reported them (system/init or reload_plugins); else
// the later of the facts file's and an exited status's own report, labelled with when; else unknown. A ready process
// that has not reported them yet (a no-prompt start) reads the observed list, never its empty one.
export function loadedPluginsOf(status: EngineSessionStatus | null, facts: ObservedFactsAnswer | null): LoadedPlugins {
  const reported = status && status.pluginsObservedAt !== null ? { plugins: status.plugins, errors: status.pluginErrors, warnings: status.pluginWarnings, at: status.pluginsObservedAt } : null;
  if (status?.process === 'ready' && reported) return { plugins: reported.plugins, errors: reported.errors, warnings: reported.warnings, freshness: { kind: 'now' } };
  const observed = facts?.plugins ? { ...facts.plugins.value, at: facts.plugins.at } : null;
  const last = reported && (!observed || Date.parse(reported.at) > Date.parse(observed.at)) ? reported : observed;
  return last ? { plugins: last.plugins, errors: last.errors, warnings: last.warnings, freshness: { kind: 'last', at: last.at } } : UNKNOWN;
}

// P2-A M3 (2026-10-09; the execution document §5.7, branch Y): `refresh` is the owner's Refresh: it acquires the session
// for a read (joining a launch in flight), then reloads its plugins (`reload_plugins` answers before any turn with the
// loaded list, U1), so the list reads "Loaded now". It runs only from that gesture, never on open. `reload` is that
// reload's line (`Working…`, the reload summarised, or its failure in words: a refused invoke, or a failed operation)
// and whether it failed; an acquisition that did not end ready reaches no reload.
export interface PluginsReload {
  line: string | null;
  failed: boolean;
}
export function useLoadedPlugins(appSessionId: AppSessionId): LoadedPlugins & { refresh(): Promise<AcquireOutcome>; reload: PluginsReload } {
  const status = useSessions(useShallow((s) => s.engine.get(appSessionId) ?? null));
  const liveNow = status?.process === 'ready' && status.pluginsObservedAt !== null;
  const { facts } = useObservedFacts(appSessionId, { enabled: !liveNow });
  const operation = useOperation(appSessionId, 'session.reloadPlugins');
  const { run, state } = operation;
  const refresh = useCallback(async () => {
    const outcome = await loadForRead(appSessionId);
    if (outcome.status === 'ready') await run({});
    return outcome;
  }, [appSessionId, run]);
  const loaded = useMemo(() => loadedPluginsOf(status, facts), [status, facts]);
  const reload = useMemo(() => ({ line: operationLine(state, reloadSummary), failed: lineFailed(state) }), [state]);
  return useMemo(() => ({ ...loaded, refresh, reload }), [loaded, refresh, reload]);
}
