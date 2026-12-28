// `session.launch` (C3 execution document, X2 table, M5): the refusals, then one EngineSession reserved in the process
// table. In order: a replay spec needs MAWS_ENGINE_REPLAY=1 (a packaged app cannot be pointed at a fixture); a live
// reservation is refused `already_live`; a live launch resolves and probes the binary (W13: the installed Claude Code,
// its real path and `--version`), checks the relay (gateway launches only) and captures the login-shell environment, in
// parallel so the command stays inside the bridge's deadline; the plan is built on the probe's answer (a protected
// `--settings` key or a pinned id on a plain resume is `settings_conflict`); and the session is
// reserved and started, answering at once with its status (readiness arrives as `session.status`). A replay launch
// never touches the binary, the relay or the shell: nothing is spawned, the replay transport stands in for the process
// with the handshake prelude, and the rest of the adapter runs as it would live; its plan names the fixture as its
// binary and the tested version as its engine's.
import { appReplayHandshake } from './replay-handshake';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { AppSessionId } from '@shared/graph/ids';
import { assertSafeAppSessionId } from '@shared/engine/app-session-id';
import type { LaunchSpec } from '@shared/engine/launch-spec';
import { readRoute } from '@shared/engine/route'; // P5 O7 M9
import { isFullSet } from '@shared/maws/tool-set'; // board ticket 421
import type { RelayHealth } from '@shared/engine/relay-health';
import { HostCommandError } from '@shared/host/runtime'; // P5 O16 M2
import type { SessionStateStore } from '@shared/engine/session-state-store';
import type { LaunchResult } from '@shared/ipc/schema/session';
import { parseJournalRow, type JournalRow } from '@shared/wire/journal';
import type { BinaryCheck } from './binary-info';
import { pointFileName } from '@shared/sessions/point';
import { JOURNAL_MAX_BYTES, JournalWriter, ownerOnlyJournalDirectory } from './journal'; // P3-HD: ownerOnlyJournalDirectory
import { TESTED_ENGINE_VERSION } from './engine-compat';
import { releaseHome } from '../services/sheet/release'; // MAWS #974: the sminos home every launch names
import { buildLaunch, installedTellMod, LaunchSpecConflict, PRESTART_ENV, RELAY_URL, type LaunchPlan } from './launch';
import type { ProcessTable } from './process-table';
import { replayEngine } from './replay-transport';
import { seedOnFirstUser } from './replay-transcript'; // P3-F L242
import { AdoptionFailed, EngineSession } from './session';
import { MAX_LINE_CHARS, type EngineTransport } from './transport';
import { HostAdoptFailed, HostStartFailed, type StartedHost } from './holder/transport'; // P5 O16 M2; M3: HostAdoptFailed
import { readCheckpoint } from './holder/checkpoint'; // P5 O16 M3
import { launchRows, spawnRowOf } from './holder/restore'; // P5 O16 M3
import type { RosterEntry } from './holder/roster'; // P5 O16 M3
import { holdsEngine } from './holder/adopt'; // P5 O16 panel fix wave 1
import { restoredBindings } from './holder/descendants'; // O16 D69
import { stopUnresolved, UNRESOLVED_STOP } from './holder/stop-held'; // P5 O16 wave 1 verification
import type { SessionId } from '@shared/graph/ids'; // P5 O16 M3
import { unsettledPrompts } from './prompt-history'; // P2-C
import type { ObservedFactsService } from './observed-facts'; // P2-A
import type { ArtifactStore } from './documents/store'; // P3-A (M6)
import type { DatasetRefreshRequests } from './connectors/dataset-requests'; // E3
import { captureLocalKey, type ConnectorLocalKey } from './connectors/local-key'; // P3-HD
import { StagedJournal, StagingStore, type Stage } from './prestart'; // ticket 851, M2
import type { SheetOwed } from './sheet-ring'; // the question sheet's C5, M4

export const REPLAY_PRELUDE = 'test/fixtures/engine/replay-handshake.jsonl'; // relative to the launcher's cwd

export interface LauncherDeps {
  userData: string;
  replayEnabled: boolean;
  replayRowMs?: number; // E10: the replay transport's pause before each `in` row (the e2e pacing seam)
  // P3-F L242: the e2e scratch store's projects directory a replay seeds its session's transcript into when it takes the
  // first prompt (./replay-transcript.ts); null or absent outside C10's replay seam
  replayTranscripts?: string | null;
  cwd: string; // resolves a relative replay path and the prelude
  table: ProcessTable;
  store: SessionStateStore;
  // The question sheet's C5, M4 (§V): the engine host's one table of what each session's sheet shows owed, made with the
  // process table and handed to each launch's and adoption's session, whose ringer attaches to it before it may ring
  sheet?: SheetOwed;
  binaryProbe: () => Promise<BinaryCheck>;
  tellMod?: () => string | null; // the direct tell: the built-in mod's folder for a live launch (default: beside this build, when there)
  checkRelay: (force: boolean) => Promise<RelayHealth>;
  // Ticket 851 (the xhigh panel, scalpel-3 finding 5): a hidden launch's read of the relay, the last check while fresh and
  // never a probe (a miss, a cold cache, launches unchecked; one known down ends the prestart; Send checks afresh). Absent (a test's launcher), `checkRelay(false)`.
  cachedRelay?: () => RelayHealth | null;
  captureEnv: () => Promise<Record<string, string>>;
  // MAWS #974: the sminos home every launch names (default: services/sheet/release.ts `releaseHome` over MAWS's own
  // environment and the capture, the rule `release` and the held listing use; none where a test runner would get the real one)
  sminosHome?: (captured: Record<string, string>) => string | null;
  spawn: (plan: LaunchPlan) => EngineTransport;
  appVersion: string;
  log: (message: string) => void;
  // attaches the session's listeners before it starts; P5 O16 M3c: `historyThrough`, an adopted launch's last journaled
  // seq, which its stream answers from the journal; ticket 851, M2: `stage`, a prestart's (its row hidden, nothing
  // published until its adopt reveals it)
  wire: (session: EngineSession, plan: LaunchPlan, spec: LaunchSpec, historyThrough?: number, stage?: Stage) => void;
  appAttached?: () => boolean; // E10: handed to each session's bridges (P5 O3-D M3: the app's presence)
  rendersAnswered?: () => boolean; // P5 O5 M4: the capture and export bridges' gate (the attachment's answersRenders)
  observedFacts?: ObservedFactsService; // P2-A (X17): each launch records what the engine reports
  artifacts?: () => ArtifactStore | null; // P3-A (M6): the artifact store the sessions' artifact tools write through
  datasetRefresh?: Pick<DatasetRefreshRequests, 'ask'>; // E3: the registry the sessions' dataset refreshes ask main through
  // P3-HD: the local-scope key of a live launch's cwd, captured beside the probes, before the spawn (bounded, never failing
  // the launch: a failure is an unidentified key); tests inject it
  captureLocalKey?: (cwd: string) => Promise<ConnectorLocalKey>;
  // P5 O16 M2 (D8, D51): on the detached and daemon shapes, the session host every live launch runs under, started
  // before its row is reserved; `gateSocket` is the launch's MAWS_HOLDER_SOCKET. Absent (the embedded shape), the
  // direct spawn; a replay never has one.
  holder?: {
    start: (launchId: string) => Promise<StartedHost>;
    gateSocket: string;
    // P5 O16 M3: a running session host taken over by this engine host (adoptHosted, with the token beside it), bounded by
    // `startMs`; and one holding no engine, released (releaseHost)
    adopt?: (entry: RosterEntry, checkpoint: { frontier: number; above: readonly number[] }, startMs: number) => Promise<{ transport: EngineTransport; fence: number }>;
    release?: (entry: RosterEntry, startMs: number) => Promise<void>;
    // Ticket 851, M2: a prestart's session host, its engine ended: once the host has exited (holder/adopt.ts
    // `clearEndedPrestart`), `rollback` (the panel's rule: nothing of the launch rolled back before), then its roster
    // entry (which a marked host keeps at its exit) removed; answers whether the host was gone
    endPrestart?: (host: { holderId: string; pid: number }, rollback: () => Promise<void>) => Promise<boolean>;
  };
}

function readJournal(path: string): JournalRow[] {
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => parseJournalRow(JSON.parse(line)));
}

// Ticket 851, M2 (docs/doperpowers/plans/2026-11-24-prestart-engine.md, D1, D3, R4-1, R4-2, R4-3): a prestart's launch
// (prestart-host.ts). Its row is reserved hidden, its journal and store staged on `stage`, its session host's launch
// marked `prestart`; no released id is taken. `admitted` is read after the probes, after the session host's start and
// in the step that reserves the row, so an admission cancelled before then never spawns: the answer is `cancelled`.
export interface HiddenLaunch {
  admitted(): boolean;
  stage: Stage;
}
export const CANCELLED = { status: 'cancelled' } as const;
export interface Launcher {
  (spec: LaunchSpec, artifactScope?: readonly AppSessionId[]): Promise<LaunchResult>;
  (spec: LaunchSpec, artifactScope: readonly AppSessionId[], hidden: HiddenLaunch): Promise<LaunchResult | typeof CANCELLED>;
}

// `artifactScope` (P2-E1, D10): a side thread's ancestors, nearest first, whose artifacts its tools also resolve; handed
// to the session for this launch only, never stored.
export function createLauncher(deps: LauncherDeps): Launcher {
  const homeOf = deps.sminosHome ?? ((captured: Record<string, string>) => releaseHome(process.env, captured)); // MAWS #974
  let prelude: JournalRow[] | null = null;
  const refused = (reason: Extract<LaunchResult, { status: 'refused' }>['reason'], message: string): LaunchResult => ({ status: 'refused', reason, message });

  const launch = async (spec: LaunchSpec, artifactScope: readonly AppSessionId[] = [], hidden?: HiddenLaunch): Promise<LaunchResult | typeof CANCELLED> => {
    assertSafeAppSessionId(spec.appSessionId); // before anything names a file after it (M5 review)
    if (spec.replay !== null && !deps.replayEnabled) return refused('replay_disabled', 'replay launches need MAWS_ENGINE_REPLAY=1');
    const liveNow = deps.table.get(spec.appSessionId);
    if (liveNow && liveNow.lifecycle !== 'exited') return refused('already_live', `process is ${liveNow.lifecycle}`);
    if (deps.table.isAdopting(spec.appSessionId)) return refused('already_live', 'process is being adopted'); // P5 O16 M3, before a session host starts
    // P5 O16 panel fix wave 1 follow-up (the architect's ruling): a session host the start left running with this
    // session's engine and no row (its adoption failed, or a newer host of the session was adopted) is stopped first, so
    // no second engine runs the session; a resume keeps the conversation, which the engine wrote to its own transcript
    // wave 1 verification: a stop not done keeps the record; the launch is refused, saying why
    for (const { holderId, outcome } of await deps.table.stopUnattached(spec.appSessionId)) {
      deps.log(`${spec.appSessionId}: its unattached session host ${holderId} ${stopUnresolved(outcome) ? 'not stopped' : 'stopped'} before this launch (${outcome})`);
      if (outcome === 'incomplete' || outcome === 'unverified') return refused('already_live', UNRESOLVED_STOP[outcome]);
    }

    let captured: Record<string, string> = {};
    let journal: JournalRow[] | null = null;
    let relayHealth: RelayHealth | undefined;
    let connectorLocalKey: ConnectorLocalKey | undefined; // P3-HD: live launches only
    let engine: { bin: string; engineVersion: string; declaresSystemPromptSnapshot?: boolean; declaresAwaitInitialize?: boolean; tellMod?: string | null }; // P2-C, P5 O16 M2: the flags' declarations
    if (spec.replay !== null) {
      const fixture = resolve(deps.cwd, spec.replay);
      journal = readJournal(fixture); // throws on a missing or malformed fixture: the command fails `internal`
      prelude ??= readJournal(resolve(deps.cwd, REPLAY_PRELUDE));
      engine = { bin: fixture, engineVersion: TESTED_ENGINE_VERSION };
      if (deps.replayTranscripts != null) captured = { CLAUDE_CONFIG_DIR: dirname(deps.replayTranscripts) }; // RW6: its transcript is read where it is written
    } else {
      const [binary, relay, env, localKey] = await Promise.all([
        // P5 O7 M9: `route` before the legacy field; the machine route's relay check is the start guards' advisory one
        deps.binaryProbe(), readRoute(spec) === 'gateway' ? (hidden && deps.cachedRelay ? Promise.resolve(deps.cachedRelay()) : deps.checkRelay(false)) : Promise.resolve(null), deps.captureEnv(),
        (deps.captureLocalKey ?? captureLocalKey)(spec.cwd).catch((): ConnectorLocalKey => ({ kind: 'unidentified', why: 'unreadable' })), // P3-HD
      ]);
      // W13: a missing binary and one that printed no version refuse; a version other than the tested one never does
      if (!binary.ok || binary.version === null) return refused('binary_missing', binary.error ?? `no engine binary at ${binary.path}`);
      if (relay && !relay.ok) return { status: 'relay_unreachable', health: relay };
      captured = env;
      relayHealth = relay ?? undefined;
      connectorLocalKey = localKey; // P3-HD
      engine = { bin: binary.path, engineVersion: binary.version, declaresSystemPromptSnapshot: binary.declaresSystemPromptSnapshot, declaresAwaitInitialize: binary.declaresAwaitInitialize, tellMod: (deps.tellMod ?? installedTellMod)() }; // P2-C; P5 O16 M2 (D20, D48); the direct tell's mod
    }
    if (hidden && !hidden.admitted()) return CANCELLED; // ticket 851, M2: after the probes

    spec = await withParentBudget(spec, artifactScope, deps); // P2-F wave S (S-budget)

    const hosting = spec.replay === null ? (deps.holder ?? null) : null; // P5 O16 M2
    let plan: LaunchPlan;
    try {
      // spawned by this host (ipc.ts spawnEngine), or by its session host, whose pid replaces the placeholder below
      plan = buildLaunch(spec, captured, { relayUrl: RELAY_URL, spawnerPid: hosting ? 0 : process.pid, ...engine, ...(hosting && { holder: { gateSocket: hosting.gateSocket } }), sminosHome: homeOf(captured) });
    } catch (error) {
      if (error instanceof LaunchSpecConflict) return refused('settings_conflict', error.message);
      throw error;
    }
    // the question sheet's C7: a hidden launch is marked, outside the spec an adoption compares (launch.ts, PRESTART_ENV)
    if (hidden) plan = { ...plan, env: { ...plan.env, [PRESTART_ENV]: '1' } };

    // P5 O16 M2 (D8, D51): the session host starts before the row is reserved, so one that fails answers the launch with
    // `host_unavailable` naming its log, and nothing is spawned directly. It is the engine's parent: SMNS_MEMBER names it.
    let host: StartedHost | null = null;
    if (hosting) {
      try {
        host = await hosting.start(plan.launchId);
      } catch (error) {
        if (!(error instanceof HostStartFailed)) throw error;
        deps.log(`${spec.appSessionId}: ${error.message}`);
        throw new HostCommandError({ code: 'host_unavailable', message: error.message });
      }
      plan = { ...plan, env: { ...plan.env, SMNS_MEMBER: String(host.pid) } };
      if (hidden && !hidden.admitted()) { // ticket 851, M2: after the session host's start
        host.abandon();
        return CANCELLED;
      }
    }

    const replay = journal;
    const projects = deps.replayTranscripts ?? null; // P3-F L242
    const onFirstUser =
      projects === null
        ? undefined
        : seedOnFirstUser(projects, { cwd: plan.cwd, sessionId: plan.sessionId, engineVersion: plan.engineVersion, permissionMode: spec.permissionMode }, (message) => deps.log(`${spec.appSessionId}: ${message}`));
    const hosted = host;
    const spawn =
      replay !== null
        ? () => replayEngine(appReplayHandshake(replay, spec.trust), { prelude: prelude!, surfaceReads: true /* R2 */, rowDelayMs: deps.replayRowMs /* E10 */, onFirstUser })
        : hosted !== null
          ? (hostedPlan: LaunchPlan) => hosted.transport(hostedPlan, { appSessionId: spec.appSessionId, maxLineChars: MAX_LINE_CHARS, prestart: hidden !== undefined }) // P5 O16 M2; ticket 851: marked
          : deps.spawn;
    let outcome: ReturnType<ProcessTable['reserve']>;
    if (hidden && !hidden.admitted()) { // ticket 851, M2: in the step that reserves
      hosted?.abandon();
      return CANCELLED;
    }
    // ticket 851, M2: a prestart's journal and store staged on its stage
    const staged = hidden ? { stage: hidden.stage, journal: new StagedJournal(journalDir(deps.userData, spec.appSessionId), plan.launchId, hidden.stage), store: new StagingStore(deps.store, { dir: join(deps.userData, 'engine-host', 'state'), launchId: plan.launchId }) } : null;
    try {
      outcome = deps.table.reserve(spec.appSessionId, () => {
        const released = staged ? false : deps.table.takeReleased(spec.appSessionId); // C12; P5 O2 M2: also what the work state starts from; ticket 851: a prestart takes none
        const session = new EngineSession({
          spec, plan, spawn, store: staged?.store ?? deps.store, appVersion: deps.appVersion, relayHealth, log: (message) => deps.log(`${spec.appSessionId}: ${message}`),
          journal: staged?.journal ?? openSessionJournal(deps.userData, spec.appSessionId, plan.launchId), // P3-HD
          ...(staged && { prestart: staged }), // ticket 851, M2
          // C12 start: the budget policy's stateful servers (keepAlive), and `process_exit` for the first launch after a release
          statefulMcpServers: () => deps.table.statefulMcpServers,
          reconnectTrigger: released ? 'process_exit' : 'user',
          // C12 end
          // P5 O2 M2: a resume after a release starts its crons known and empty; any other resume, unknown until its first Stop
          launchKind: spec.resume === null ? 'fresh' : released ? 'resumed_after_release' : 'resumed',
          appAttached: deps.appAttached, // E10: the bridges fail fast with no app attached
          rendersAnswered: deps.rendersAnswered, // P5 O5 M4: the capture and export bridges, with no client that renders
          unsettledPrompts: () => unsettledPrompts(journalDir(deps.userData, spec.appSessionId), plan.launchId), // P2-C
          observedFacts: deps.observedFacts, // P2-A
          artifactScope, // P2-E1
          artifacts: deps.artifacts, // P3-A (M6)
          datasetRefresh: deps.datasetRefresh, // E3
          connectorLocalKey, // P3-HD
          // P5 O16 M2: the session host, named in the spawn row and the status; released if the session ends unspawned
          ...(hosted && { holder: { pid: hosted.pid, holderId: hosted.holderId, binary: hosted.binary }, unspawned: () => hosted.abandon() }),
          sheet: deps.sheet, // the question sheet's C5, M4
          pointFile: pointFileOf(deps.userData, spec.appSessionId), // RW6
        });
        deps.wire(session, plan, spec, undefined, staged?.stage);
        return session;
      }, { hidden: staged !== null });
    } catch (error) {
      hosted?.abandon(); // P5 O16 M2: a host whose launch got no row launches nothing
      throw error;
    }
    if (outcome.status === 'refused') {
      hosted?.abandon(); // P5 O16 M2
      return outcome; // a launch that raced this one to the reservation
    }
    return { status: 'launching', session: outcome.session.status() };
  };
  // the table holds it from its entry (P5 Decision Log 124: no collection lands on its preparation, which has no row yet)
  return ((spec: LaunchSpec, artifactScope?: readonly AppSessionId[], hidden?: HiddenLaunch) => deps.table.preparing(() => launch(spec, artifactScope, hidden))) as Launcher;
}

// P5 O16 M3 (docs/doperpowers/plans/2026-10-31-p5-o16-holder.md, M3 and Interfaces §D; D10, D23, D24): `adopt(entry)`
// beside `launch`, for a session host an earlier engine host launched and left running, whose row `holdForAdoption`
// holds. Within `ADOPT_MS` of its start: the stored launch spec and the launch's `spawn` row rebuild the plan (the
// spawn's binary, arguments, directory, ids and route; the environment as this build would build it now, cut to the
// keys the spawn row names, since its values were never journaled and the host keeps them in memory only); the journal
// resumed (a torn tail truncated) and the checkpoint read against its last row; the host attached at its fence + 1 and
// read from the frontier; then the row, an EngineSession that spawns nothing (`adopted`), reserved and started, and its
// outcome awaited (fix wave 1: the fold, the catch-up, the queue's restore and the re-initialize, until ready). A host
// that holds no engine is released instead (answered null once the host accepted it). Every failure throws and leaves the
// host running for the next start: one the session gave up before its first write releases its exited row; one past
// `ADOPT_MS` is counted failed and left as it is, its session still adopting, never killed for it.
// P5 O16 panel fix wave 1 (sweep#3): a host whose launch committed with no child recorded yet (the engine host that
// committed it was lost mid-fork) holds an engine, or is about to: adopted once its child shows (adoptHosted), never
// released as empty.
export const ADOPT_MS = 60_000;

export function createAdopter(deps: LauncherDeps, adoptMs = ADOPT_MS): (entry: RosterEntry) => Promise<AppSessionId | null> {
  const homeOf = deps.sminosHome ?? ((captured: Record<string, string>) => releaseHome(process.env, captured)); // MAWS #974
  // P5 O16 M4: an adoption that gives up wakes the reads waiting on its hold (ProcessTable.adoptionSettled), which then
  // answer `unknown session` at once rather than run out their wait; one past its reservation has no hold to wake. Only
  // a host that holds an engine has the hold (the start's rule, index.ts `adoptAtStart`): a host holding none, which
  // `adoptable` takes beside the newest host of the same session, ends in its release and says nothing of that hold.
  return (entry) =>
    adoptOne(entry).catch((error: unknown) => {
      if (holdsEngine(entry)) deps.table.adoptionFailed(entry.appSessionId as AppSessionId);
      throw error;
    });
  async function adoptOne(entry: RosterEntry): Promise<AppSessionId | null> {
    const deadline = Date.now() + adoptMs;
    const left = () => {
      const ms = deadline - Date.now();
      if (ms <= 0) throw new HostAdoptFailed(`not adopted within ${adoptMs / 1000} s`);
      return ms;
    };
    const hosting = deps.holder;
    if (!hosting?.adopt || !hosting.release) throw new HostAdoptFailed('this engine host runs no session hosts');
    if (!holdsEngine(entry)) {
      await hosting.release(entry, left()); // throws if the host refuses it
      deps.log(`session host ${entry.holderId} (pid ${entry.pid}) held no engine (${entry.state}); released`);
      return null;
    }
    const appSessionId = entry.appSessionId as AppSessionId;
    assertSafeAppSessionId(appSessionId);
    const launchId = entry.holderId;
    const dir = journalDir(deps.userData, appSessionId);
    const stored = await deps.store.loadLaunchSpec(appSessionId);
    if (stored === null) throw new HostAdoptFailed('the session has no stored launch spec');
    const spawned = spawnRowOf(launchRows(dir, launchId));
    if (spawned === null) throw new HostAdoptFailed(`launch ${launchId} has no spawn row`);
    // P5 O7 M9: the stored spec keeps no `route` (an older strict reader's file); the launch's spawn row names it.
    // Board ticket 421: nor the set of MAWS's tools, which the row records too; a row with none served the full set,
    // and a full set stays off the spec (absent means the full set)
    const spec: LaunchSpec = {
      ...stored,
      ...(spawned.route === 'machine' && { route: 'machine' as const }),
      ...(spawned.mawsTools && !isFullSet(spawned.mawsTools) && { mawsTools: spawned.mawsTools }),
    };
    const [captured, owedInterrupt, observerLaunch, infrastructure] = await Promise.all([
      deps.captureEnv(),
      deps.store.loadOwedInterrupt(appSessionId).catch(() => false),
      deps.store.loadObserverSeen(appSessionId).catch(() => null),
      deps.store.loadInfrastructure(appSessionId).catch(() => null), // O16 D69
    ]);
    left();
    // the question sheet's C5 (§R): rebuilt under the id the launch ran under, the spawn row's (a prestart's spec pins none,
    // and its engine keeps the id it minted), so a sheet launch's MAWS_QUESTION_SHEET names that session
    const pinned = spec.resume === null || spec.resume.fork;
    const built = buildLaunch(pinned ? { ...spec, sessionId: spawned.sessionId as SessionId } : spec, captured, { relayUrl: RELAY_URL, bin: spawned.bin, engineVersion: spawned.engineVersion, spawnerPid: entry.pid, holder: { gateSocket: hosting.gateSocket }, sminosHome: homeOf(captured) });
    const keys = new Set(spawned.envKeys);
    const plan: LaunchPlan = {
      ...built, bin: spawned.bin, args: spawned.args, cwd: spawned.cwd, launchId, sessionId: spawned.sessionId as SessionId, gateway: spawned.gateway, engineVersion: spawned.engineVersion,
      env: Object.fromEntries(Object.entries({ ...built.env, SMNS_MEMBER: String(entry.pid) }).filter(([key]) => keys.has(key))),
      environmentRebuilt: true, // fix wave 1 (D58): never the engine's real environment
    };
    ownerOnlyJournalDirectory(dirname(dir));
    const journal = JournalWriter.resume(dir, launchId, { maxBytes: JOURNAL_MAX_BYTES });
    const checkpoint = readCheckpoint(dir, launchId, journal.lastSeq);
    let adopted: { transport: EngineTransport; fence: number };
    try {
      adopted = await hosting.adopt(entry, checkpoint, left());
    } catch (error) {
      await journal.close().catch(() => {});
      throw error;
    }
    const { transport, fence } = adopted;
    let outcome: ReturnType<ProcessTable['reserve']>;
    try {
      outcome = deps.table.reserve(appSessionId, () => {
      const session = new EngineSession({
        spec, plan, spawn: () => transport, journal, store: deps.store, appVersion: deps.appVersion, log: (message) => deps.log(`${appSessionId}: ${message}`),
        statefulMcpServers: () => deps.table.statefulMcpServers,
        reconnect: true, reconnectTrigger: 'host_restart', launchKind: 'adopted',
        appAttached: deps.appAttached,
        rendersAnswered: deps.rendersAnswered, // P5 O16 M3b fix wave 1: #418's render gate, as a launch's (the merge dropped it here)
        unsettledPrompts: () => unsettledPrompts(dir, launchId),
        observedFacts: deps.observedFacts, artifacts: deps.artifacts, datasetRefresh: deps.datasetRefresh,
        holder: { pid: entry.pid, holderId: launchId, binary: entry.binary },
        adopted: { fence, frontier: checkpoint.frontier, owedInterrupt, observerSeen: observerLaunch === launchId, infrastructure: restoredBindings(infrastructure, launchId), envKeys: spawned.envKeys /* the question sheet's C5, M4 (F31) */ },
        sheet: deps.sheet, // the question sheet's C5, M4: the adopter's ringer reads the hold an earlier host or launch left
        pointFile: pointFileOf(deps.userData, appSessionId), // RW6
      });
      deps.wire(session, plan, spec, journal.lastSeq); // P5 O16 M3c: the launch's events before the adoption, from its journal
      return session;
      }, { adoption: true });
    } catch (error) {
      transport.detach?.(); // P5 O16 panel fix wave 1: its connection closed, nothing released or signalled
      await journal.close().catch(() => {}); // the host stays, for the next start
      throw error;
    }
    if (outcome.status === 'refused') throw new HostAdoptFailed(`its row was refused: ${outcome.message}`); // never: the row was held
    deps.log(`${appSessionId}: attached the session host of launch ${launchId} (pid ${entry.pid}, engine pid ${transport.pid}) at fence ${fence}, replaying from ${checkpoint.frontier + 1}`);
    const session = outcome.session;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        session.adoption,
        new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new HostAdoptFailed(`not ready within ${adoptMs / 1000} s; its session goes on adopting`)), Math.max(0, deadline - Date.now())))),
      ]);
    } catch (error) {
      if (error instanceof AdoptionFailed && error.abandoned) {
        await session.exited;
        deps.table.release(appSessionId); // its exited row: nothing of it was served
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
    deps.log(`${appSessionId}: adopted the session host of launch ${launchId}`);
    return appSessionId;
  }
}

// P2-F wave S (S-budget; the owner's D7, Q12 as ruled 2026-10-11): a side thread takes its parent's numeric
// `--max-budget-usd` when the parent's last launch carried one and the thread's own spec names none: the same number, not
// a share of an aggregate, and no default where the parent had none. A side thread is the launch whose artifact scope
// names its ancestors (nearest first, so the first is its parent; a fork the human made, a resume of a root and every
// other launch has none); the parent's spec is the one the host stored at its last start (`saveLaunchSpec`), so a
// parent that has exited, or a thread of a thread, reads the same. An unreadable parent spec leaves the thread as it was.
async function withParentBudget(spec: LaunchSpec, artifactScope: readonly AppSessionId[], deps: Pick<LauncherDeps, 'store' | 'log'>): Promise<LaunchSpec> {
  const parent = artifactScope[0];
  if (spec.maxBudgetUsd !== null || parent === undefined) return spec;
  try {
    const maxBudgetUsd = (await deps.store.loadLaunchSpec(parent))?.maxBudgetUsd ?? null;
    return maxBudgetUsd === null ? spec : { ...spec, maxBudgetUsd };
  } catch (error) {
    deps.log(`${spec.appSessionId}: the budget of its parent ${parent} was not read: ${messageOf(error)}`);
    return spec;
  }
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** RW6: where a session's point is kept (`@shared/sessions/point`), the machine's services reading it too. */
export const pointFileOf = (userData: string, appSessionId: AppSessionId): string => join(userData, 'engine-host', 'state', pointFileName(appSessionId));

export function journalDir(userData: string, appSessionId: AppSessionId): string {
  assertSafeAppSessionId(appSessionId);
  return join(userData, 'engine-host', 'journal', appSessionId);
}

// P3-HD start (P3 co-work Decision Logs 97 and 98): a launch's journal, with the journal root owner-only as well as the
// session directory and files the writer keeps so.
export function openSessionJournal(userData: string, appSessionId: AppSessionId, launchId: string): JournalWriter {
  const dir = journalDir(userData, appSessionId);
  ownerOnlyJournalDirectory(dirname(dir));
  return new JournalWriter(dir, launchId, { maxBytes: JOURNAL_MAX_BYTES });
}
// P3-HD end
