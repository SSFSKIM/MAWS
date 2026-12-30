// The engine host's registration of C4's filesystem state service (C4 execution document, Architecture): the `fs.*`
// commands on C1's host runtime, the service started at load. The config home is read from this process's own
// environment exactly as the engine reads it (`CLAUDE_CONFIG_DIR`, else `~/.claude`); C1's supervisor forks the host
// with main's environment. When C3's login-shell capture lands in this host, the service reads the captured
// environment through the same accessor the launch contract uses.
import type { AgentId, AppSessionId, EventId, MessageUuid, SessionId } from '@shared/graph/ids';
import type { HostEmit, HostOn } from '@shared/host/runtime';
import type { FsHoldersQuery, FsScanKnown } from '@shared/ipc/schema/fs';
import type { IndexStore } from '../store/index-store';
import { resolveStorePaths } from './paths';
import { ReplayHost } from './replay/host';
import { engineNormalizer } from './replay/normalizer';
import { onProbeRequest } from '@shared/perf/load-probe';
import { followReleaseMsOf, followShadowOf, FsService, INDEX_EVICT_REQUEST, INDEX_STORE_REQUEST, indexEvictSeamOf, openCpuSeamOf } from './service';

// W7: `ownPids` names MAWS's own live engine processes (C3's process table), whose registry records are never holders.
export function registerFs(on: HostOn, emit: HostEmit, env: NodeJS.ProcessEnv = process.env, options: { indexStore?: IndexStore; ownPids?: () => ReadonlySet<number>; activity?: () => void /* P5 Decision Log 273 */ } = {}): FsService {
  const releaseMs = followReleaseMsOf(env); // perf-under-load M12: a test launch's shorter grace, never a setting
  // the transcript index's shadow switch (B-15): a test launch's, counted, never a setting
  const service = new FsService({ paths: resolveStorePaths(env), indexStore: options.indexStore, emit, holders: { ownPids: options.ownPids }, activity: options.activity, ...(releaseMs !== undefined && { releaseMs }), ...(followShadowOf(env) && { followShadow: 'count' as const }), ...(openCpuSeamOf(env) && { openCpu: true }) });
  // the transcript index's eviction seam (IX-24): a test launch's, served by the load probe, never a setting; a request
  // naming no session (empty, as a file read between its writer's open and write is) drops nothing
  if (indexEvictSeamOf(env)) service.onStop(onProbeRequest(INDEX_EVICT_REQUEST, (text) => void (text === '' ? 0 : service.evictDormant(text))));
  // Stored index §8: only the load diagnostic may switch it. Ignore an empty or partial request.
  if (env.MAWS_E2E === '1' && env.MAWS_E2E_INDEX_STORE === '1') service.onStop(onProbeRequest(INDEX_STORE_REQUEST, (text) => {
    if (text === 'on' || text === 'off') service.switchStore(text === 'on');
  }));
  // The runtime hands a handler the schema's parsed value, typed as its input; the ids in it passed the branded
  // id schemas, which is what the brands stand for.
  on('history.result', async (input, { client }) => service.historyResult(input as Parameters<FsService['historyResult']>[0], client));
  on('history.find', async (input, { client }) => service.historyFind(input as Parameters<FsService['historyFind']>[0], client));
  on('history.window', async (input, { client }) => service.historyWindow(input as Parameters<FsService['historyWindow']>[0], client));
  on('fs.sessionText', async ({ sessionId, cursor, resume }) => service.searchText(sessionId as SessionId, cursor, resume));
  on('fs.state', async () => service.state());
  on('fs.scan', async ({ known }) => service.scan((known ?? []) as FsScanKnown[]));
  on('fs.bind', async ({ bindings }) => service.bind(bindings as Pick<FsScanKnown, 'sessionId' | 'appSessionId' | 'runsAs' | 'earlier'>[]));
  on('fs.unbind', async ({ appSessionId }) => service.unbind(appSessionId as AppSessionId));
  on('fs.holders', async (query) => service.holdersNow(query as FsHoldersQuery));
  // P5 O7 M8: an agent's follow is held by each client that asked for it, and only let go by its own unfollow or end
  on('fs.unfollow', async ({ appSessionId, agentId, keep }, { client }) => service.unfollow(appSessionId as AppSessionId, agentId as AgentId | null, client, keep));
  on('fs.subagents', async ({ appSessionId }) => service.subagents(appSessionId as AppSessionId));
  on('fs.agentEvents', async ({ appSessionId, agentId, before, seek }, { client }) => service.agentEvents(appSessionId as AppSessionId, agentId as AgentId, { before: (before ?? null) as EventId | null, seek: (seek ?? null) as MessageUuid | null }, client));
  on('fs.workflows', async ({ appSessionId }) => service.workflows(appSessionId as AppSessionId));
  on('fs.tasks', async ({ listId }) => service.tasks(listId));
  on('fs.readSpill', async (input) => service.readSpill(input));
  // Board 940: the index source's exact reads of a transcript
  on('fs.continuation', async ({ sessionId }) => service.continuation(sessionId as SessionId));
  on('fs.conversationPast', async ({ sessionId, offset }) => service.conversationPast(sessionId as SessionId, offset));
  // Replay (M5): launched and controlled here, bound in the service's table and served by its snapshot seam. Journal
  // replay goes through C3's `Normalizer`, one per run.
  const replays = new ReplayHost({ emit, bindings: service, normalizer: engineNormalizer });
  service.serveReplays(replays);
  on('session.replay.launch', async (input) => replays.launch(input as Parameters<ReplayHost['launch']>[0]));
  on('session.replay.control', async (input) => replays.control(input as Parameters<ReplayHost['control']>[0]));
  service.start().catch((error: unknown) => console.error('[fs] the filesystem state service failed to start:', error instanceof Error ? error.message : error));
  return service;
}
