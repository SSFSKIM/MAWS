// The session service (C10 execution document, Interfaces "Session service"; charter §3 "Sessions", D-16): main's owner
// of a session's lifecycle. An unstarted session is an app id with a persisted setup intent and no record; `start`
// runs its setup (worktree → trusting → launching → ready, `setup.ts`) or resumes a record; `fork`, `archive`,
// `remove` (delete conversation) and `rename` act on records; at app start every stale `self` holder is reset, stale
// bootstrap ids are forgotten and intents whose record exists are reconciled (`recovery.ts`), never re-run.
//
// A command answers synchronously only what is fast (its guards, or `starting`); everything that can take seconds
// streams as `session.setup`. MAWS's own lifecycle operations on one app id are serialised through a per-id lock, so
// two never interleave on one session. Guards never read `SessionRecord.holder`: "live in MAWS" is C3's process table
// and "foreign" a fresh registry read (holders.ts), which fails closed.
//
// Board ticket 421 (docs/doperpowers/plans/2026-11-23-tool-choice.md, Interfaces §E, D5): `create` seeds a new intent's
// set of MAWS's tools from the machine's default; `patch` refuses a set on a fork and drops the key at the full set.
import { NO_USER_DEFAULTS } from '../settings/user-engine-defaults'; // W3
import { realpath } from 'node:fs/promises';
import { checkSetupDirectory, thisGuard } from '../machine/setup';
import type { Action } from 'org-protocol';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { AppSessionId, MessageUuid, ProjectId } from '@shared/graph/ids';
import { HANDOVER_REINIT_FAILED } from '@shared/graph/enums'; // P5 O16 M3b
import type { EngineSessionStatus } from '@shared/engine/status'; // P5 O16 M3b
import type { PtyId } from '@shared/ipc/schema/pty';
import type { LaunchedBy, SessionRecord } from '@shared/graph/session';
import { readRemoval, removeChecked } from './remove-worktree';
import { worktreeDirName, type RemovalPreview } from '@shared/sessions/worktree';
import type { FirstMessage, ForkTarget, Location, SetupIntent, SetupIntentPatch } from '@shared/sessions/intent';
import type { SetupResources, StartOutcome } from '@shared/sessions/setup';
import type { TrustState } from '@shared/sessions/trust';
import { isNoClient, NO_CLIENT_REASON } from '@shared/client/port';
import type { ClientRef, HandlerOp, Reader } from '@shared/ipc/client';
import type { ArchiveOutcome, DeleteOutcome, DeleteShown, StartOptions } from '@shared/ipc/schema/session';
import { emptyProgress, HostError, hostCall, STOP_WAIT_MS, WATCHDOG_MS, type SessionServiceDeps } from './context';
import { DeletionManifests, type DeletionManifest } from './delete-manifest';
import { checkAdditionalDirectories, checkLocation, sessionDirectoryOf, trustDirectoryOf, type RuleVerdict } from './intent-rules';
import { mawsToolsOf, readSettings, routeOfSettings, seedPermissionMode } from './launch-mapping'; // board ticket 421: mawsToolsOf
import { archiveRecord, deleteRecord, forkIntentOf, previewDeletion, renameRecord, revealablePath } from './record-actions';
import type { BootstrapNote } from './intents';
import type { StandingFolder } from '../folders/bindings'; // RW9 F6
import { awaitsReady, liveRows, markInterrupted, reconcileIntent, type LiveRows } from './recovery';
import { removeCreatedWorktree, retainedWorktree, type Setup } from './setup';
import { forkRefusal, guardIntentStart, guardResumeStart, sideThreadRefusal, type GuardContext, type Guarded } from './start-guards';
// E3 start
import { promotionMessage } from '@shared/anchor/message';
import { pastedTagId } from '@shared/composer/pasted-framing'; // ticket 733a
import type { ContentBlock } from '@shared/graph/events';
import type { Lineage } from '@shared/graph/session';
import { sendContentRefusal } from '@shared/engine/session-state-store';
import type { SideThreadFrom } from '@shared/ipc/schema/side';
import { commentsContent, lineageAnchor } from '@shared/anchor/content'; // UX wave U5a: one or several comments; UX wave U5b-2: the lineage's anchor
import { screenshotRoots } from '../side/content';
import { screenshotPreview } from '@shared/anchor/screenshot'; // E11 F2b (Q4); UX wave U5a: the reader moved to shared
import { InvalidSideInput } from '@shared/anchor/invalid';
import { sendToMain, type SendToMainInput, type SendToMainOutput } from '../side/send-to-main';
// E3 end
import { trustKeyOf, trustStateOf, type TrustDeps } from './trust';
import { awaitedChatFolder, awaitsChatFolder } from '@shared/machine/chat-folder';
import { findPane, paneCall, readProcesses } from './pane-holder';
import { pauseTakeOver, until } from './pause-take-over';
import { canonicalPath, holderAuthority } from './holders';
import { reservationOf } from './context';
import type { SetupEvent } from '@shared/sessions/setup';
import { releaseHolder, type TakeOverDeps } from './take-over'; // W7
import type { ForeignHolder } from '@shared/graph/session'; // W7
import type { TakeOverOutcome } from '@shared/ipc/schema/session'; // W7
// P2-A start (2026-10-09; X16)
import type { AcquireReason } from '@shared/ipc/schema/session';
import type { AcquireOutcome } from '@shared/sessions/setup';
import type { AcquisitionMemory } from './availability';
import { EXIT_WAIT_MS } from './context';
import { Work } from '../work'; // P5 O3-D M2
import { acquireOutcomeOf, acquireOutcomeOfGuard, canonicalOptions, capturingSetup, InflightRegistry, type Registration } from './inflight';
import { heldToCeiling } from './setup-steps';
import { LaunchWatch } from './launch-watch';
// P2-A end
import type { CommandInput, CommandOutput } from '@shared/ipc/schema'; // P5 O3-D M4
import type { WakePressed, WakeWaited } from '@shared/host/op-waited';
import type { WaitedWhy } from '@shared/sessions/waited';
import { SetupFailure } from './setup-steps';
import { beforeWake } from './waited';
import { pressedWake, undeliveredOf, WakeRefused } from './waking'; // RW10 G2
import type { PressedOn } from '@shared/sessions/waking'; // RW10 G2
import { RewindNotes, type ConversationAct } from './rewind-note'; // P5 O3-D M4
import { SpawnerProofs } from './spawner-proof'; // P5 O12 M11
import { untilLaunching } from './until-launching'; // U9 (M2)
import { HostCommandError } from '@shared/host/runtime';
import { ENGINE_DELETE_CAPABILITY, ENGINE_ADD_DIRECTORY_CAPABILITY, ENGINE_COMPOSER_ACTS_CAPABILITY, ENGINE_PRESTART_CAPABILITY } from '@shared/host/socket-protocol'; // ticket 851, M3
import { PrestartRequests, prestartLaunch, prestartShapeRefusal, skipped, type PrestartAnswer } from './prestart'; // ticket 851, M3
import type { LaunchSpec } from '@shared/engine/launch-spec'; // ticket 851, M3's review

// A refusal of an intent command, mapped to X2 by the registration: `invalid` is `invalid_input` naming the field;
// `starting`, `retained_worktree` and the rest are `internal` with this message.
export class IntentRefused extends Error {
  constructor(
    readonly reason: 'invalid' | 'starting' | 'retained_worktree' | 'unknown_intent' | 'no_retained_worktree',
    message: string,
    readonly field: string | null = null,
  ) {
    super(message);
    this.name = 'IntentRefused';
  }
}

// The UX wave (U9, M2): a fork from another machine whose source's requested permission mode is above the machine's
// ceiling, refused where the fork is allocated, before anything is written. The registration answers it with the refusal
// `ceiling` and the mode in `issues`, which the asking device words.
export class CeilingRefused extends Error {
  constructor(readonly mode: string) {
    super(`the session's permission mode ${mode} is above what this machine starts from another machine`);
    this.name = 'CeilingRefused';
  }
}

function refuseNamedChatFolder(location: Location | null): void {
  if (awaitsChatFolder(location)) throw new IntentRefused('invalid', 'location: a chat in no project is given its folder', 'location');
}

// E10: what a start reads of an intent (its message and progress), compared across a deferred recovery: a draft edit
// leaves it, a start or a release changes it.
function startState(intent: SetupIntent): string {
  return JSON.stringify([intent.message, intent.progress]);
}

// P2-A: what an acquisition that ran nothing leaves: the record and its conversation as they were.
const UNTOUCHED: SetupResources = { worktree: null, record: 'kept', transcript: 'kept' };

/** MAWS #974: the engine session an acquisition acts for, and who is told of each process its own resume launches. */
export type AcquireBound = {
  engineSessionId?: string;
  heldMail?: true;
  onLaunched?: () => void;
  beforeWake?: Setup['beforeWake'];
  onBusy?(): void;
  /** RW10 G2: asked before a start of this acquisition's own has any effect; a rejection is the acquisition's. */
  mayStart?(record: SessionRecord): Promise<void>;
};

export class SessionService {
  private setup: Setup | null = null;
  private readyPromise: Promise<void> | null = null;
  private readonly locks = new Map<string, Promise<void>>();
  private readonly starting = new Set<string>(); // ids with a start in flight (guards through the end of the setup)
  private readonly startingNames = new Set<string>(); // new-worktree directory names a start in flight holds (claimWorktreeName)
  private readonly resumeMessages = new Map<string, FirstMessage>(); // a resume's message, retained behind a card
  // The question sheet's C5 (the branch review, finding 5): told when a message retained for a session is let go with no
  // change to its record ("Back to editing", a discard, a guard that hands it back), so the sheet's teller, whose start
  // was refused for that message, may start the session for an answer owed
  private readonly messageClearedListeners = new Set<(appSessionId: AppSessionId) => void>();
  private readonly reconcileFailures = new Map<string, string>(); // ids whose start-time reconciliation failed
  // E10: the start-time recovery, deferred while the host's table cannot be read, re-run when the host streams again.
  // `unrecovered` is what the deferring boot left: its intents with their message and progress, and its bootstrap
  // notes. `unreconciled` is every intent the recovery still owes a reconciliation, kept until one ran (a start runs it
  // first); `startedSince`, the ids a start or a take-over began on since the deferring boot.
  private unrecovered: { intents: ReadonlyMap<string, string>; notes: ReadonlySet<string> } | null = null;
  private readonly unreconciled = new Set<string>();
  private readonly startedSince = new Set<string>();
  private recovering: Promise<void> | null = null;
  private streamed = false; // the host streamed while a recovery's table read was in flight
  private hostSettled = false; // the boot's wait for the engine host (`host.ready`) has ended
  private offReady: (() => void) | null = null;
  private readonly manifests: DeletionManifests;
  // P2-A (X16): every run that can launch an engine for an id, registered before its first await; and what the last
  // acquisition of each id ended with when not ready (this app run only, D-16)
  private readonly inflight = new InflightRegistry((appSessionId) => this.publishAcquisition(appSessionId));
  // P5 O3-D M2 (Interfaces §A, D27): what runs past a command's answer, or with none (a setup, a reconciliation, a
  // recovery), so a release waits for it before the index closes. A wait for the host is not counted: nothing is written
  // until it ends, and a released root's waits are dropped with its host adapter.
  readonly work = new Work();
  private disposed = false; // P5 O3-D M2: the root stopped; the startup and a deferred recovery end at their next boundary
  private readonly lastAttempt = new Map<AppSessionId, NonNullable<AcquisitionMemory['last']>>();
  // P5 O3-D M4 (D18): each session's last act while it is a rewind, which a resume repeats (rewind-note.ts)
  private readonly rewinds: RewindNotes;
  private readonly spawnerProofs: SpawnerProofs; // P5 O12 M11: a remote spawn's proof, beside its record
  // Observation set 4's review: the forks another machine asked for, every launch of them held to the ceiling (Setup's
  // `askedElsewhere`), for the service's life
  private readonly askedElsewhere = new Set<AppSessionId>();
  private offStatus: (() => void) | null = null;
  private readonly handoverResumes = new Set<string>(); // P5 O16 M3b (D58a): the launch ids already resumed after a failed re-initialize
  private readonly setupListeners = new Set<(event: SetupEvent) => void>(); // U9 (M2): a fork from another machine waits for its `launching`
  private readonly now: () => string;
  private readonly log: (message: string) => void;
  private environment: NodeJS.ProcessEnv | null = null; // the shell's own, once it answered (setEnvironment)
  private readonly prestarts = new PrestartRequests(); // ticket 851, M3: this root's prestart requests (prestart.ts)

  constructor(private readonly deps: SessionServiceDeps) {
    this.manifests = new DeletionManifests(join(deps.userData, 'sessions', 'deletions'));
    this.now = deps.now ?? (() => new Date().toISOString());
    this.log = deps.log ?? ((message) => console.warn(`[sessions] ${message}`));
    this.rewinds = new RewindNotes(join(deps.userData, 'sessions', 'rewinds'), { dispatch: deps.host.dispatch, now: this.now, log: this.log, track: (promise) => this.work.track(promise) });
    this.spawnerProofs = new SpawnerProofs(join(deps.userData, 'sessions', 'launched-by'));
  }

  // D-16 at start: every `self` holder is stale (C3 owns no process yet) and is reset before anything else, then the
  // intents load, stale bootstrap ids are forgotten, and intents whose record exists are reconciled. `intent.list` and
  // every command wait for it. E10: a row the supervisor kept is re-marked `self` by its status in the connect burst,
  // and the recovery reads the host's table first (`recover`).
  start(): Promise<void> {
    if (this.readyPromise) return this.readyPromise;
    try {
      const reset = this.deps.index.sessions.resetSelfHolders();
      if (reset > 0) this.log(`reset ${reset} stale self holder${reset === 1 ? '' : 's'} (D-16)`);
    } catch (error) {
      // an index this app cannot write (a newer app's, opened read-only) answers every call with its reason; the app runs on
      this.log(`the D-16 reset could not run: ${error instanceof Error ? error.message : String(error)}`);
    }
    this.readyPromise = this.boot();
    return this.readyPromise;
  }

  /** The login shell answered: what is judged from here on (a folder's trust, the machine's route) reads its environment. */
  setEnvironment(env: NodeJS.ProcessEnv): void {
    this.environment = env;
    if (this.setup) this.setup.env = env;
  }

  // Stops listening and halts every watch in flight, leaving their setups where they are (the tests' app restart; P5
  // O3-D M2: the root's stop, after which a startup still waiting resumes into nothing, since the index may be closed and
  // spine.lock another process's).
  dispose(): void {
    this.disposed = true;
    this.prestarts.stop(); // ticket 851, M3's review (finding 4): no request of the stopped root dispatches
    this.offReady?.();
    this.offReady = null;
    this.offStatus?.(); // P5 O3-D M4
    this.offStatus = null;
    this.rewinds.close();
    for (const watch of [...(this.setup?.watches ?? [])]) watch.halt();
  }

  // P5 O3-D M2: cancellable at each async boundary (a disposed service resumes into nothing), and each phase that can
  // write counted in `work`; the waits for the environment and for the host are not (nothing is written across them,
  // and a host that never streams would hold a release forever).
  private async boot(): Promise<void> {
    this.offStatus = this.deps.host.onEvent('session.status', ({ status }) => {
      this.rewinds.observe(status); // P5 O3-D M4: a launch's end through end_session
      this.resumeAfterHandover(status); // P5 O16 M3b
    });
    const env = this.environment ?? (await this.deps.env);
    if (this.disposed) return;
    this.setup = {
      sessions: this.deps.index.sessions,
      sideThreads: this.deps.index.sideThreads ?? null, // E3
      dispatch: this.deps.host.dispatch,
      onEvent: this.deps.host.onEvent,
      worktrees: this.deps.worktrees,
      git: this.deps.git,
      intents: this.deps.intents,
      bootstraps: this.deps.bootstraps,
      emit: (name, payload) => {
        const sent = this.deps.emit(name, payload);
        if (name === 'session.setup') for (const listener of [...this.setupListeners]) listener(payload as SetupEvent); // U9 (M2)
        return sent;
      },
      env,
      chatFolders: this.deps.chatFolders,
      replay: this.deps.replay ?? null,
      folders: this.deps.folders, // RW9 F6
      settings: this.deps.settings ?? readSettings,
      userDefaults: this.deps.userDefaults ?? (async () => NO_USER_DEFAULTS), // W3
      launchGate: this.deps.launchGate ?? (async () => null), // C12
      browserBackend: this.deps.browserBackend ?? (() => null), // E13
      owner: this.deps.ownerChannel ?? null, // P2-C (2026-10-09)
      now: this.now,
      log: this.log,
      watchdogMs: this.deps.timing?.watchdogMs ?? WATCHDOG_MS,
      stopWaitMs: this.deps.timing?.stopWaitMs ?? STOP_WAIT_MS,
      watches: new Set(),
      rewinds: this.rewinds, // P5 O3-D M4
      spawnerProofs: this.spawnerProofs, // P5 O12 M11
      hostLists: (capability) => this.hostLists(capability), // P5 O7 M9
      sheet: this.deps.sheet ?? null, // the question sheet's C5
      shellAnswered: this.deps.shellAnswered,
      systemRoot: this.deps.systemRoot, // P5 O7 M9
      aboveCeiling: (mode) => this.deps.aboveCeiling?.(mode) ?? true, // observation set 4's review
      askedElsewhere: this.askedElsewhere,
    };
    await this.work.track(this.deps.intents.load());
    if (this.disposed) return;
    await this.deps.host.ready?.();
    this.hostSettled = true;
    if (this.disposed) return;
    const manifests = await this.work.track(this.manifests.list());
    if (this.disposed) return;
    for (const manifest of manifests) {
      this.log(`a deletion of ${manifest.appSessionId} was interrupted (${manifest.trashed.length} of ${manifest.paths.length} moved); session.delete finishes it`);
    }
    this.offReady = this.deps.host.onReady?.(() => {
      this.streamed = true;
      this.rerunDeferred();
    }) ?? null;
    await this.work.track(this.recover()); // P5 O3-D M2
  }

  // Runs the deferred recovery again (the host streamed), unless none is owed or one is already running.
  private rerunDeferred(): void {
    if (this.disposed || this.unrecovered === null || this.recovering !== null) return;
    this.recovering = this.work.track(this.recover()) // P5 O3-D M2
      .catch((error: unknown) => this.log(`the deferred recovery failed: ${error instanceof Error ? error.message : String(error)}`))
      .finally(() => (this.recovering = null));
  }

  // The start-time recovery (recovery.ts). E10: it reads the host's live rows first; when `engine.sessions` cannot be
  // answered (a host crashed, waiting on an incompatible supervisor or held by a lock), a kept session may be live where
  // main cannot see it, so none of the steps runs (nothing marked failed, no record removed, no bootstrap forgotten)
  // and the recovery runs again the next time the host streams (at once when it streamed during the read). A re-run
  // happens mid-app, so it acts only on what the deferring boot left, and each step passes over what it could misread:
  // - marking and bootstrap retirement: an intent a start began on since (a trust card's start holds its message with no
  //   record, which would read as a quit), whose message or progress changed, or that is locked or starting;
  // - reconciliation reads the live table and the record, which no command misleads, so it passes over only an id that
  //   is locked or starting; that id stays owed (`unreconciled`), settled under its lock once the re-run ends, and a
  //   start reconciles it first meanwhile.
  // Each item's failure is logged and the rest go on.
  private async recover(): Promise<void> {
    let live: LiveRows | null = null;
    while (live === null) {
      this.streamed = false;
      try {
        live = await liveRows(this.deps.host.dispatch);
      } catch (error) {
        if (this.disposed) return; // P5 O3-D M2
        if (this.streamed) continue; // the host streamed while the read was in flight: read again
        if (this.unrecovered === null) {
          const intents = this.deps.intents.list();
          for (const intent of intents) this.unreconciled.add(intent.appSessionId);
          this.unrecovered = { intents: new Map(intents.map((i) => [i.appSessionId, startState(i)])), notes: new Set((await this.bootstrapNotes()).map((n) => n.bootstrapId)) };
        }
        this.log(`recovery waits for the engine host (engine.sessions: ${error instanceof Error ? error.message : String(error)}); nothing is failed, removed or forgotten until it answers`);
        // a streaming during the notes read found nothing owed yet and left the re-run to this run: start it now
        if (this.streamed) this.rerunDeferred();
        return;
      }
    }
    if (this.disposed) return; // P5 O3-D M2: the root stopped while the table was read
    const scope = this.unrecovered; // null: the boot's own run, before any command could act
    const idle = (id: string) => !this.starting.has(id) && (scope === null || !this.locks.has(id));
    // decided once, before the steps' own writes change an intent; each step re-reads it
    const markable = this.deps.intents.list()
      .filter((i) => idle(i.appSessionId) && (scope === null || (!this.startedSince.has(i.appSessionId) && scope.intents.get(i.appSessionId) === startState(i))))
      .map((i) => i.appSessionId);
    const current = (id: AppSessionId): SetupIntent | null => (idle(id) ? this.deps.intents.get(id) : null);
    const each = async (what: string, id: string, step: () => Promise<unknown>) => {
      try {
        await step();
      } catch (error) {
        this.log(`${id}: could not ${what}: ${error instanceof Error ? error.message : String(error)}`);
      }
    };
    // a start the quit cut short before any record is marked failed, so its tab offers Retry (recovery.ts)
    for (const id of markable) {
      const intent = current(id);
      if (intent !== null) await each('mark the interrupted start', id, () => markInterrupted(this.s, intent));
    }
    // every bootstrap id a previous run left is forgotten; one whose row is live is stopped first (nothing drives it)
    for (const id of markable) {
      const intent = current(id);
      const bootstrap = intent?.progress.bootstrap ?? null;
      if (intent === null || bootstrap === null) continue;
      await each('retire its bootstrap', id, async () => {
        if (await this.retireBootstrap(bootstrap.appSessionId, live)) await this.putIntent({ ...intent, progress: { ...intent.progress, bootstrap: null } });
      });
    }
    for (const note of await this.bootstrapNotes()) {
      if (this.starting.has(note.appSessionId) || (scope !== null && !scope.notes.has(note.bootstrapId))) continue;
      await each('retire the bootstrap', note.bootstrapId, async () => {
        if (await this.retireBootstrap(note.bootstrapId, live)) await this.deps.bootstraps.remove(note.bootstrapId);
      });
    }
    // every intent the recovery owes, and every reconciliation that failed (a start's included)
    const owed = scope === null ? this.deps.intents.list().map((i) => i.appSessionId) : [...this.unreconciled];
    for (const id of new Set<string>([...owed, ...this.reconcileFailures.keys()]) as Set<AppSessionId>) {
      const intent = this.deps.intents.get(id);
      if (intent === null) this.unreconciled.delete(id);
      else if (idle(id) && awaitsReady(intent, live)) this.reconcileWhenReady(id); // W2-A: beside the recovery
      else if (idle(id)) await this.reconcileOne(intent, live);
    }
    this.unrecovered = null;
    this.startedSince.clear();
    if (this.unreconciled.size > 0) void this.work.track(this.settleUnreconciled()).catch((error: unknown) => this.log(`the owed reconciliations failed: ${error instanceof Error ? error.message : String(error)}`));
  }

  // P4 W2-A: a reconciliation that waits for its live row's ready (the first message not yet C3's) runs beside the
  // recovery, since every command waits for the recovery. As the setup it resumes, it holds the id's `starting` mark,
  // its lock and an in-flight entry from this tick, so a start or an intent operation is refused `starting` and an
  // acquisition joins it, answered once the reconciliation ended.
  private reconcileWhenReady(appSessionId: AppSessionId): void {
    this.starting.add(appSessionId);
    const registration = this.inflight.open(appSessionId, 'setup');
    void this.work.track(this.serial(appSessionId, async () => {
      const intent = this.deps.intents.get(appSessionId);
      return intent === null ? null : this.reconcileOne(intent, null);
    })
      .then(
        async (failure) => ({ outcome: await this.reconciledOutcome(appSessionId, failure) }),
        (error: unknown) => ({ error }),
      )
      .then((result) => {
        this.starting.delete(appSessionId);
        registration.end(result);
      })); // P5 O3-D M2: tracked to its end
  }

  // What a joiner of that reconciliation is answered: ready when the row is, else why it is not.
  private async reconciledOutcome(appSessionId: AppSessionId, failure: string | null): Promise<AcquireOutcome> {
    const live = await reservationOf(this.s.dispatch, appSessionId).catch(() => null);
    if (failure === null && live?.process === 'ready') return { status: 'ready', appSessionId, launched: true, joined: false };
    const last = this.deps.intents.get(appSessionId)?.progress.lastFailure ?? null;
    return { status: 'failed', appSessionId, message: failure ?? last?.message ?? 'The session did not start.', resources: last?.resources ?? UNTOUCHED };
  }

  // The reconciliations a re-run passed over (their id locked or starting), each under its id's lock once the command
  // holding it is done (it may be waiting for the re-run, so this never runs inside it). A start reconciles first.
  private async settleUnreconciled(): Promise<void> {
    for (const id of [...this.unreconciled] as AppSessionId[]) {
      await this.serial(id, async () => {
        const intent = this.deps.intents.get(id);
        if (intent === null) this.unreconciled.delete(id);
        else if (this.unreconciled.has(id) && !this.starting.has(id)) await this.reconcileOne(intent, null);
      });
    }
  }

  private async bootstrapNotes(): Promise<BootstrapNote[]> {
    try {
      return await this.deps.bootstraps.list();
    } catch (error) {
      this.log(`the bootstrap notes could not be read: ${error instanceof Error ? error.message : String(error)}`);
      return [];
    }
  }

  // A bootstrap id a previous run left: forgotten, after a stop when its row is live (a trust bootstrap the supervisor
  // kept running through a keep-quit). False (logged) when the host refuses or cannot answer; the id stays noted.
  private async retireBootstrap(bootstrapId: AppSessionId, live: LiveRows): Promise<boolean> {
    if (live.has(bootstrapId)) {
      try {
        await hostCall(this.deps.host.dispatch, 'session.stop', { appSessionId: bootstrapId, reason: 'stop' });
      } catch (error) {
        this.log(`could not stop the bootstrap ${bootstrapId}: ${error instanceof Error ? error.message : String(error)}`);
        return false;
      }
    }
    return this.forgetQuietly(bootstrapId);
  }

  private get s(): Setup {
    if (this.setup === null) throw new Error('the session service has not started');
    return this.setup;
  }

  // P5 O7 M9: what the engine host's welcome lists; a host not connected now (parked, or between restarts) is woken by
  // a read of its table and asked again, so a parked host is never taken for an older one
  private async hostLists(capability: string): Promise<boolean> {
    const listed = this.deps.host.capabilities;
    if (listed === undefined) return false;
    let capabilities = listed();
    if (capabilities === null) {
      await hostCall(this.deps.host.dispatch, 'engine.sessions', undefined);
      capabilities = listed();
    }
    return capabilities?.includes(capability) ?? false;
  }

  private async ready(): Promise<Setup> {
    if (!this.hostSettled) this.deps.host.need?.(); // the boot still waits for the engine host: this wait is a need for it
    await (this.readyPromise ?? this.start());
    await this.recovering; // E10: a deferred recovery the host's return started
    return this.s;
  }

  // ---- serialisation ---------------------------------------------------------------------------------------------

  private async lock(id: string): Promise<() => void> {
    const previous = this.locks.get(id) ?? Promise.resolve();
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const tail = previous.then(() => held);
    this.locks.set(id, tail);
    await previous;
    return () => {
      release();
      if (this.locks.get(id) === tail) this.locks.delete(id);
    };
  }

  private async serial<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const release = await this.lock(id);
    try {
      return await fn();
    } finally {
      release();
    }
  }

  // ---- intents ----------------------------------------------------------------------------------------------------

  private async putIntent(intent: SetupIntent): Promise<SetupIntent> {
    await this.deps.intents.put(intent);
    this.deps.emit('session.intent.changed', { appSessionId: intent.appSessionId, intent });
    return intent;
  }

  private intentOf(appSessionId: AppSessionId): SetupIntent {
    const intent = this.deps.intents.get(appSessionId);
    if (intent === null) throw new IntentRefused('unknown_intent', `no setup intent for ${appSessionId}`);
    return intent;
  }

  private refuseWhileStarting(appSessionId: AppSessionId): void {
    if (this.starting.has(appSessionId)) throw new IntentRefused('starting', `starting: a start is in flight for ${appSessionId}`);
  }

  async listIntents(): Promise<SetupIntent[]> {
    await this.ready();
    return this.deps.intents.list();
  }

  async getIntent(appSessionId: AppSessionId): Promise<SetupIntent | null> {
    await this.ready();
    return this.deps.intents.get(appSessionId);
  }

  // `session.create`: an app id and a persisted intent; no process, no record, no row. With neither a project nor a
  // location it is a New chat (2026-10-01): no location until the composer's project picker patches one in.
  // P5 O7 M4: `spawned`, a remote spawn's requester (`launchedBy`), which the launched record carries and O12 reads as a
  // trust input. Only `session.spawn`'s handler passes it, from the claim `machine.op` hands it after the endpoint
  // authorized that member's spawn; it is a parameter of its own, never part of the request, so no command's input
  // (`session.create`'s takes `projectId` and `location` alone) can carry one here.
  async create(req: { projectId: ProjectId | null; location: Location | null }, spawned?: { launchedBy: LaunchedBy }): Promise<{ appSessionId: AppSessionId; intent: SetupIntent }> {
    const s = await this.ready();
    // a chat's folder is asked for by the person's choice alone (patch), never named: no location a caller gives is it
    refuseNamedChatFolder(req.location);
    const appSessionId = randomUUID() as AppSessionId;
    const now = this.now();
    const location = req.location ?? this.projectLocation(req.projectId);
    const intent: SetupIntent = {
      appSessionId,
      projectId: location === null ? null : req.projectId,
      createdAt: now,
      updatedAt: now,
      kind: 'create',
      source: null,
      location,
      additionalDirectories: [],
      model: null,
      effort: null,
      permissionMode: seedPermissionMode(await s.userDefaults()), // W3: the user's defaultMode, else auto
      gateway: s.settings().gateway.defaultRoute,
      ...routeOfSettings(s.settings()), // P5 O7 M9: the machine's default route, when its settings carry one
      ...mawsToolsOf(s.settings().mawsTools), // board ticket 421 (D5): the machine's default set, when it is not the full set
      trust: 'unanswered',
      trustKey: null,
      message: null,
      draft: null,
      progress: emptyProgress(),
      ...(spawned && { launchedBy: spawned.launchedBy }),
    };
    await this.putIntent(intent);
    return { appSessionId, intent };
  }

  // The project's directory as a location; none for no project or an unknown one (the New chat's project picker asks).
  private projectLocation(projectId: ProjectId | null): Location | null {
    const project = projectId === null ? undefined : this.knownProject(projectId);
    return project ? { kind: 'directory', path: project.directory } : null;
  }

  private knownProject(projectId: ProjectId) {
    return this.deps.index.projects.list({ includeHidden: true }).find((p) => p.id === projectId);
  }

  // The location a project choice moves a New chat to when the patch names none: the project's directory, or for
  // "Don't work in a project" (null) the folder of its own the chat gets when its first message is sent (2026-12-22):
  // nothing is made before that, and this choice alone has one made (awaitedChatFolder).
  private projectChoiceLocation(projectId: ProjectId | null): Location {
    if (projectId === null) return { kind: 'directory', path: awaitedChatFolder(this.s.chatFolders) };
    const location = this.projectLocation(projectId);
    if (location === null) throw new IntentRefused('invalid', `projectId: unknown project ${projectId}`, 'projectId');
    return location;
  }

  // `session.intent.patch`: the changed fields validated; a location change re-binds the trust decision to its key.
  // New chat: the project chip patches `projectId`, alone (the location follows it) or with a location; a project
  // must be one the index knows.
  async patch(appSessionId: AppSessionId, requested: SetupIntentPatch): Promise<SetupIntent> {
    this.refuseWhileStarting(appSessionId);
    return this.serial(appSessionId, async () => {
      const s = await this.ready();
      const intent = this.intentOf(appSessionId);
      this.refuseWhileStarting(appSessionId);
      if (requested.projectId != null && this.knownProject(requested.projectId) === undefined) {
        throw new IntentRefused('invalid', `projectId: unknown project ${requested.projectId}`, 'projectId');
      }
      refuseNamedChatFolder(requested.location ?? null);
      const patch = requested.projectId !== undefined && requested.location === undefined ? { ...requested, location: this.projectChoiceLocation(requested.projectId) } : requested;
      if (patch.location !== undefined && intent.progress.worktree?.createdHere) {
        throw new IntentRefused('retained_worktree', `retained_worktree: the failed attempt's worktree ${intent.progress.worktree.path} is kept; discard it or keep it first`);
      }
      // board ticket 421 (D1, D3): a fork's tools are its source's; a create intent keeps a set only when it is not the full
      // set, so a draft at the full set stays readable to a build that predates the choice
      if (patch.mawsTools !== undefined && intent.kind !== 'create') throw new IntentRefused('invalid', 'mawsTools: a fork keeps the tools of the session it forks', 'mawsTools');
      const { elsewhere, ...rest } = patch;
      let next: SetupIntent = { ...intent, ...rest, ...(elsewhere != null && { elsewhere }), ...routePatch(intent, patch), updatedAt: this.now() };
      if (patch.mawsTools !== undefined) {
        const { mawsTools: _set, ...rest } = next;
        void _set;
        next = { ...rest, ...mawsToolsOf(patch.mawsTools) };
      }
      // RW9 F1: where the chat runs. A place chosen on another machine for the chat's project goes with that project;
      // `null` is never kept, so an intent on this machine reads as it always did
      if (patch.elsewhere != null && intent.kind !== 'create') throw new IntentRefused('invalid', 'elsewhere: a fork runs where the session it forks does', 'elsewhere');
      const left = patch.elsewhere === undefined && intent.elsewhere?.key != null && patch.projectId !== undefined && patch.projectId !== intent.projectId;
      if (patch.elsewhere === null || left) {
        const { elsewhere: _left, ...here } = next;
        void _left;
        next = here;
      }
      if (patch.location !== undefined) {
        if (!awaitsChatFolder(next.location)) this.rule(await checkLocation(s, next, { forStart: false }));
        if (intent.progress.worktree !== null) next = { ...next, progress: { ...next.progress, worktree: null } }; // an existing worktree's note: the next start re-reads it
      }
      if (patch.location !== undefined || patch.additionalDirectories !== undefined) {
        this.rule(await checkAdditionalDirectories(next, next.location === null ? null : await sessionDirectoryOf(s, next.location)));
      }
      next = await this.bindTrust(next, patch.location !== undefined, patch.trust);
      return this.putIntent(next);
    }).then((written) => {
      // ticket 851 (D10): a launch-relevant change of an intent with a live prestart request asks again (keeping its
      // token), or withdraws once the intent is no longer eligible; the patch has answered by then, and never waits for it
      if (Object.keys(requested).some((key) => key !== 'draft')) this.represtart(appSessionId);
      return written;
    });
  }

  private rule(verdict: RuleVerdict): void {
    if (verdict.ok) return;
    if (verdict.kind === 'invalid') throw new IntentRefused('invalid', `${verdict.field}: ${verdict.message}`, verdict.field);
    throw new IntentRefused('invalid', `location: directory not found: ${verdict.directory}`, 'location');
  }

  // A decision answers one trust key: when the effective key moved (a location change), the decision resets before
  // anything else, so a decision for A never attests B; a decision given now is bound to the key as it is now. The
  // recorded trust belongs to the key it was recorded for: whenever the bound key moves (to null included), it goes.
  // A New chat with no location has no key, so it holds no decision.
  private async bindTrust(intent: SetupIntent, locationChanged: boolean, decision: SetupIntent['trust'] | undefined): Promise<SetupIntent> {
    if (!locationChanged && decision === undefined) return intent;
    const key = intent.location === null ? null : (await trustKeyOf(trustDirectoryOf(intent.location), this.s.git)).trustKey;
    let next = intent;
    if (next.trustKey !== null && next.trustKey !== key) next = { ...next, trust: 'unanswered', trustKey: null };
    if (decision !== undefined) next = { ...next, trust: key === null ? 'unanswered' : decision, trustKey: decision === 'unanswered' ? null : key };
    if (next.trustKey !== intent.trustKey && next.progress.trustRecorded) next = { ...next, progress: { ...next.progress, trustRecorded: false } };
    return next;
  }

  // `session.intent.release`: the hand-back after a cancelled card or "Back to editing"; the draft is untouched.
  // A record's id releases whatever message a resume retained behind its card (none, for a resume sent without one) and
  // answers null, so the hand-back is idempotent and the renderer need not know what main retained; an id with neither
  // an intent nor a record is unknown.
  async release(appSessionId: AppSessionId): Promise<SetupIntent | null> {
    this.refuseWhileStarting(appSessionId);
    const released = await this.serial(appSessionId, async () => {
      await this.ready();
      this.refuseWhileStarting(appSessionId);
      if (this.deps.intents.get(appSessionId) === null && (this.resumeMessages.delete(appSessionId) || this.deps.index.sessions.get(appSessionId) !== null)) return null;
      const intent = this.intentOf(appSessionId);
      return this.putIntent({ ...intent, message: null, updatedAt: this.now() });
    });
    this.messageCleared(appSessionId);
    return released;
  }

  /** The question sheet's C5 (the branch review, finding 5): a message retained for the session was let go. */
  onMessageCleared(listener: (appSessionId: AppSessionId) => void): () => void {
    this.messageClearedListeners.add(listener);
    return () => void this.messageClearedListeners.delete(listener);
  }

  private messageCleared(appSessionId: AppSessionId): void {
    for (const listener of [...this.messageClearedListeners]) listener(appSessionId);
  }

  // `session.intent.discard`: the intent (and its draft) goes; a bootstrap id no longer reserved is forgotten, and so
  // are the failed attempts' store file and journal when no record stands on them. A worktree a failed attempt created
  // and could not remove is named, left for the cleanup dialog.
  async discard(appSessionId: AppSessionId): Promise<{ leftover: { worktree: { path: string; branch: string | null } } | null }> {
    this.refuseWhileStarting(appSessionId);
    // ticket 851 (R4-4; M3's review, finding 2): fenced until the draft is gone, so no request of it begins or dispatches
    // meanwhile; the forget below ends the host's prestart, and what the spine knew of it goes at the end
    // M4's review, finding 6: the window's tombstones go only once the draft is gone; a removal that failed keeps them
    const gone = { intent: false };
    const unfence = this.prestarts.fence(appSessionId);
    try {
      const discarded = await this.discardFenced(appSessionId, gone);
      if (gone.intent) this.messageCleared(appSessionId); // the branch review, finding 5: its message went with it
      return discarded;
    } finally {
      this.endFence(appSessionId, unfence, false, gone.intent);
    }
  }

  private discardFenced(appSessionId: AppSessionId, gone: { intent: boolean }): Promise<{ leftover: { worktree: { path: string; branch: string | null } } | null }> {
    return this.serial(appSessionId, async () => {
      await this.ready();
      const intent = this.deps.intents.get(appSessionId);
      if (intent === null) {
        gone.intent = true;
        return { leftover: null };
      }
      this.refuseWhileStarting(appSessionId);
      if (intent.progress.bootstrap !== null) await this.forgetQuietly(intent.progress.bootstrap.appSessionId);
      if (this.deps.index.sessions.get(appSessionId) === null) await this.forgetQuietly(appSessionId);
      await this.deps.intents.remove(appSessionId);
      gone.intent = true;
      this.reconcileFailures.delete(appSessionId);
      this.deps.emit('session.intent.changed', { appSessionId, intent: null });
      const w = intent.progress.worktree;
      return { leftover: w !== null && w.createdHere ? { worktree: { path: w.path, branch: w.branch } } : null };
    });
  }

  // The failure card's two resolutions of a checkout a failed attempt created and kept: "Discard changes and remove"
  // (the acknowledged discard, then the branch step; `progress.worktree` cleared) or "Keep the worktree" (detached from
  // the attempt: the location becomes that existing worktree, editable again).
  async resolveRetainedWorktree(appSessionId: AppSessionId, resolution: 'discard' | 'keep'): Promise<{ intent: SetupIntent; worktree: NonNullable<SetupResources['worktree']> }> {
    this.refuseWhileStarting(appSessionId);
    return this.serial(appSessionId, async () => {
      const s = await this.ready();
      const intent = this.intentOf(appSessionId);
      this.refuseWhileStarting(appSessionId);
      const w = intent.progress.worktree;
      if (w === null || !w.createdHere || intent.location?.kind !== 'newWorktree') throw new IntentRefused('no_retained_worktree', `no retained worktree for ${appSessionId}`);
      const repoRoot = intent.location.repoRoot;
      if (resolution === 'keep') {
        const next = await this.putIntent({
          ...intent,
          updatedAt: this.now(),
          location: { kind: 'existingWorktree', repoRoot, path: w.path },
          progress: { ...intent.progress, worktree: { ...w, createdHere: false } },
        });
        return { intent: next, worktree: { path: w.path, branch: w.branch, createdHere: false, state: 'kept', detail: null, branchState: 'none' } };
      }
      const { resource, removed } = await removeCreatedWorktree(s, repoRoot, w, { newBranch: intent.location.branch.kind === 'new', discard: true });
      const next = removed ? await this.putIntent({ ...intent, updatedAt: this.now(), progress: { ...intent.progress, worktree: null } }) : intent;
      return { intent: next, worktree: resource };
    });
  }

  // ---- take over (W7) ----------------------------------------------------------------------------------------------

  // `session.takeOver`: ends the foreign holder the owner confirmed and waits for the registry to clear (take-over.ts).
  // Refused while a start of this id is in flight; the resume that follows is the renderer's `session.start`.
  async takeOverPane(pid: number): Promise<{ ptyId: PtyId; label: string } | null> {
    await this.ready();
    const target = await findPane(this.s.dispatch, pid);
    return target ? { ptyId: target.pane.ptyId, label: target.pane.label } : null;
  }

  // P2-A: registered in the caller's tick when nothing is in flight (before readiness, as an acquisition registers), so
  // an acquisition arriving after it waits for it and then runs its own attempt (a take-over usually ends `released`,
  // the resume left to the caller); with a run in flight the registry is read again once ready.
  takeOver(appSessionId: AppSessionId, expected: ForeignHolder, paneId?: string | null): Promise<TakeOverOutcome> {
    const early = this.inflight.has(appSessionId) ? null : this.inflight.open(appSessionId, 'take-over');
    return this.takeOverWhenReady(appSessionId, expected, paneId, early);
  }

  private async takeOverWhenReady(appSessionId: AppSessionId, expected: ForeignHolder, paneId: string | null | undefined, early: Registration | null): Promise<TakeOverOutcome> {
    const end = (registration: Registration | null) => registration?.end({ outcome: { status: 'refused', appSessionId, reason: 'busy', message: 'The session was being taken over.' } }); // its joiners run their own attempt
    try {
      await this.ready();
    } catch (error) {
      end(early);
      throw error;
    }
    // P2-A: any run in flight counts as a start (an acquisition sits in its pre-lock steps without the `starting` mark)
    if (this.starting.has(appSessionId) || (early === null && this.inflight.has(appSessionId))) {
      end(early);
      return { status: 'refused', reason: 'self', message: 'This session is starting in MAWS.' };
    }
    this.starting.add(appSessionId);
    if (this.unrecovered !== null) this.startedSince.add(appSessionId); // E10
    const registration = early ?? this.inflight.open(appSessionId, 'take-over');
    try {
      return await this.serial(appSessionId, async () => {
        const record = this.deps.index.sessions.get(appSessionId);
        if (record === null) return { status: 'refused', reason: 'unknown_session', message: `no session record for ${appSessionId}` };
        // board 940 (§3, "Guards"): a stopped job's end undoes a continuation whose successor it was (the index's source
        // names the old session again), and the resume that follows `released` must read the record after that
        const index = this.deps.index.sessions;
        const settled = () => index.describedSessionOf(appSessionId) === (index.get(appSessionId)?.engineSessionId ?? null);
        const deps: TakeOverDeps = {
          dispatch: this.s.dispatch, sessions: this.s.sessions, env: this.s.env, settled, ...this.deps.takeOver, paneId,
          resumePane: async (target) => pauseTakeOver({
            processes: this.deps.takeOver?.processes ?? readProcesses,
            write: (data) => paneCall(this.s.dispatch, 'pty.write', { ptyId: target.pane.ptyId, data }),
            foreground: () => paneCall(this.s.dispatch, 'pty.foreground', { ptyId: target.pane.ptyId }),
            signal: (pid, signal) => process.kill(pid, signal),
            clear: async () => {
              const { holders } = await hostCall(this.s.dispatch, 'fs.holders', { sessionIds: [record.engineSessionId!], directories: null });
              return !holders.some((row) => row.holder.kind === 'terminal' && row.holder.pid === target.holder.pid);
            },
            resume: async (paused) => {
              let outcome: SetupEvent['outcome'] = null;
              const setup: Setup = { ...this.s, emit: (name, payload) => {
                if (name === 'session.setup') outcome = (payload as SetupEvent).outcome;
                return this.s.emit(name, payload);
              } };
              const [guard, run] = await guardResumeStart(setup, record, { message: null, options: {} }, this.resumeMessages, paused);
              if (!run) throw new Error(`MAWS could not resume this session: ${guard.status}.`);
              await run();
              const answer = outcome as SetupEvent['outcome'];
              if (answer?.kind !== 'ready') throw new Error(answer?.kind === 'error' ? answer.message : `MAWS could not become ready: ${answer?.kind ?? 'no answer'}.`);
              this.lastAttempt.delete(appSessionId); // F-AB: this launch is MAWS's last start of it (published at the run's end)
            },
            authority: (paused) => holderAuthority({ dispatch: this.s.dispatch, sessions: this.s.sessions }, { appSessionId, engineSessionId: record.engineSessionId! }, paused),
            cancel: async () => {
              if (await reservationOf(this.s.dispatch, appSessionId)) await hostCall(this.s.dispatch, 'session.stop', { appSessionId, reason: 'stop' });
              return until(async () => await reservationOf(this.s.dispatch, appSessionId) === null, STOP_WAIT_MS, 100);
            },
          }, { appSessionId, engineSessionId: record.engineSessionId! }, target),
        };
        return releaseHolder(deps, { engineSessionId: record.engineSessionId, appSessionId, expected });
      });
    } finally {
      this.starting.delete(appSessionId);
      end(registration);
    }
  }

  // ---- start ------------------------------------------------------------------------------------------------------

  // `session.start`: an intent's setup, or a record's resume. `starting` is the only answer after which phases stream.
  // P2-A: registered in the caller's tick when nothing is in flight (before readiness, as an acquisition registers), so
  // an acquisition arriving after it joins this start; its end is the setup's own `ready` or `failed`. With a run in
  // flight the join is decided once ready, when the intents are loaded.
  startSession(appSessionId: AppSessionId, args: { message: FirstMessage | null; options: StartOptions; within?: StandingFolder /* RW9 F6: an intent's start is in this folder or none */ }): Promise<StartOutcome> {
    const early = this.inflight.has(appSessionId) ? null : this.inflight.open(appSessionId, this.deps.intents.get(appSessionId) !== null ? 'setup' : 'record-start', args.options);
    return this.startWhenReady(appSessionId, args, early);
  }

  /** RW9 F6: how the start of `appSessionId` in flight ends, asked in the tick it was started in; null: none is. */
  startEnd(appSessionId: AppSessionId): Promise<AcquireOutcome> | null {
    return this.inflight.get(appSessionId)?.done ?? null;
  }

  private async startWhenReady(appSessionId: AppSessionId, args: { message: FirstMessage | null; options: StartOptions; within?: StandingFolder }, early: Registration | null): Promise<StartOutcome> {
    try {
      await this.ready();
    } catch (error) {
      early?.end({ error });
      throw error;
    }
    // P2-A start: a record's start with no message joins a run in flight (an acquisition's, another start's) and answers
    // what its guards answered, when it asks with no options or the same ones; with other options (C11's route switch)
    // it waits for that run to settle and then runs its own start, since a joined switch would report a route its launch
    // never took. One carrying a message stays refused `starting` (no message is dropped), as does every start while a
    // take-over runs.
    const joinable = early === null ? this.inflight.get(appSessionId) : undefined;
    if (joinable !== undefined && joinable.kind !== 'take-over' && args.message === null && this.deps.intents.get(appSessionId) === null) {
      const own = canonicalOptions(args.options);
      if (own === joinable.options || (own === '{}' && !joinable.speculative)) return joinable.guarded; // board 951: never a keystroke's
      const settled = () => this.startSession(appSessionId, args);
      return joinable.done.then(settled, settled);
    }
    if (joinable !== undefined) throw new IntentRefused('starting', `starting: a start is in flight for ${appSessionId}`);
    // P2-A end
    // Marked synchronously, before the guards' first await: a second start, a patch or a release of this id is refused
    // `starting` from here on, and a new worktree's name is reserved against every other start, so two starts can
    // never both pass their guards for one checkout.
    try {
      this.refuseWhileStarting(appSessionId);
    } catch (error) {
      early?.end({ error });
      throw error;
    }
    this.starting.add(appSessionId);
    // ticket 851 (R4-4; M3's review, finding 8): fenced through the guards and the setup, so no prestart request of the id
    // begins or dispatches; at the end what the spine knew of the prestart goes, withdrawn unless the start is ready
    const unfence = this.prestarts.fence(appSessionId);
    if (this.unrecovered !== null) this.startedSince.add(appSessionId); // E10: a deferred recovery's re-run leaves it
    const registration = early ?? this.inflight.open(appSessionId, this.deps.intents.get(appSessionId) !== null ? 'setup' : 'record-start', args.options); // P2-A
    const captured = capturingSetup(this.s, appSessionId, registration.tagged); // W2-A: tagged once an acquisition joins a record's start
    const claim = this.claimWorktreeName(this.deps.intents.get(appSessionId));
    let release: (() => void) | null = null;
    let handedOff = false;
    let answered: StartOutcome | null = null; // P2-A: what this start answered without a run (its registration's end)
    try {
      if (claim === 'taken') {
        const location = this.intentOf(appSessionId).location as Extract<Location, { kind: 'newWorktree' }>;
        return (answered = await this.rejectIntent(appSessionId, { status: 'invalid', appSessionId, field: 'location', message: `a worktree named ${location.name} is being created by another start` }));
      }
      release = await this.lock(appSessionId);
      // a reconciliation that failed at start is re-run first, never the setup in its place; E10: so is one the recovery
      // still owes (an intent with a record, whose row a supervisor kept may still run: a setup's rollback would stop it)
      const intentBefore = this.deps.intents.get(appSessionId);
      const owed = this.unreconciled.has(appSessionId) && this.deps.index.sessions.get(appSessionId) !== null;
      if (intentBefore !== null && (this.reconcileFailures.has(appSessionId) || owed)) {
        const failure = await this.reconcileOne(intentBefore, null);
        if (failure !== null) throw new Error(failure);
      }
      const intent = this.deps.intents.get(appSessionId);
      let outcome: StartOutcome;
      let run: (() => Promise<void>) | null;
      if (intent !== null) [outcome, run] = await this.guardIntent(captured.setup, intent, args);
      else {
        const record = this.deps.index.sessions.get(appSessionId);
        if (record === null) return (answered = { status: 'refused', appSessionId, reason: 'unknown_session', message: `no setup intent and no session record for ${appSessionId}` });
        [outcome, run] = await this.guardResume(captured.setup, record, args);
      }
      registration.guard(outcome); // P2-A
      if (run === null) return (answered = outcome);
      handedOff = true;
      const held = release;
      void this.work.track(run().finally(() => { // P5 O3-D M2: the setup runs past the answer
        this.endStart(appSessionId, claim);
        held();
        const ended = acquireOutcomeOf(appSessionId, captured.outcome());
        this.endFence(appSessionId, unfence, ended.status === 'ready'); // ticket 851
        // F-AB: a start that reached ready is MAWS's last start of the session, so an earlier acquisition's answer no
        // longer describes it once this process exits (published by the end below)
        if (ended.status === 'ready') this.lastAttempt.delete(appSessionId);
        registration.end({ outcome: ended }); // P2-A
      }));
      return outcome;
    } catch (error) {
      registration.end({ error }); // P2-A: a guard that could not answer fails its joiners as it fails this start
      throw error;
    } finally {
      if (!handedOff) {
        this.endStart(appSessionId, claim);
        this.endFence(appSessionId, unfence, false); // ticket 851 (M3's review, finding 8): a card or a refusal launched nothing
        release?.();
        if (answered !== null) registration.end({ outcome: acquireOutcomeOfGuard(answered) }); // P2-A
      }
    }
  }

  // A new worktree an unretained intent would create, claimed by its directory name (every repository alike: two spellings
  // of one repository must not both pass, and the name is known without an await). 'taken' when another start holds it.
  private claimWorktreeName(intent: SetupIntent | null): string | null | 'taken' {
    if (intent === null || intent.location?.kind !== 'newWorktree' || intent.progress.worktree !== null) return null;
    const key = worktreeDirName(intent.location.name);
    if (this.startingNames.has(key)) return 'taken';
    this.startingNames.add(key);
    return key;
  }

  private endStart(appSessionId: AppSessionId, claim: string | null | 'taken'): void {
    this.starting.delete(appSessionId);
    if (claim !== null && claim !== 'taken') this.startingNames.delete(claim);
  }

  // A rejected guard hands the message back: C7's gate reads `intent.message`, so the editor unlocks the moment the
  // answer lands; the draft is untouched.
  private async rejectIntent<T extends StartOutcome | null>(appSessionId: AppSessionId, outcome: T): Promise<T> {
    const intent = this.deps.intents.get(appSessionId);
    if (intent !== null && intent.message !== null) await this.putIntent({ ...intent, message: null, updatedAt: this.now() });
    return outcome;
  }

  // The start guards (start-guards.ts). One that could not answer (the relay check, a fail-closed holder read, a git
  // failure) hands the message back as a rejection does, then fails the command with its error.
  private async guardIntent(s: Setup, intentIn: SetupIntent, args: { message: FirstMessage | null; options: StartOptions; within?: StandingFolder }): Promise<Guarded> {
    try {
      return await guardIntentStart(s, this.guardContext, intentIn, args);
    } catch (error) {
      await this.rejectIntent(intentIn.appSessionId, null).catch(() => {});
      throw error;
    }
  }

  private async guardResume(s: Setup, record: SessionRecord, args: { message: FirstMessage | null; options: StartOptions }): Promise<Guarded> {
    try {
      return await guardResumeStart(s, record, args, this.resumeMessages);
    } catch (error) {
      if (this.resumeMessages.delete(record.appId)) this.messageCleared(record.appId); // a guard that could not answer hands the message back
      throw error;
    }
  }

  // what the start guards write through: the service's intent writes and its bootstrap forgetting
  private readonly guardContext: GuardContext = {
    putIntent: (intent) => this.putIntent(intent),
    rejectIntent: (appSessionId, outcome) => this.rejectIntent(appSessionId, outcome),
    bindTrust: (intent, locationChanged, decision) => this.bindTrust(intent, locationChanged, decision),
    forgetQuietly: (appSessionId) => this.forgetQuietly(appSessionId),
    adopting: (appSessionId) => this.prestarts.takeRequested(appSessionId), // ticket 851 (D4)
  };

  // ---- the prestart (ticket 851, M3; prestart.ts; its review's rules, Decision Log 13) ---------------------------------

  // `session.intent.prestart`: the window's request, under the token it minted. Its epoch is set before the first await
  // (R4-4); every answer that is not a dispatch is `skipped`, writing nothing; a failure is logged and skipped as well.
  prestart(appSessionId: AppSessionId, token: string): Promise<PrestartAnswer> {
    if (this.deps.prestart === undefined) return Promise.resolve(skipped('off: this spine prestarts nothing'));
    const epoch = this.prestarts.begin(appSessionId, token);
    if (epoch === null) return Promise.resolve(skipped('ended: a discard or a Send of the intent is under way, the window withdrew this token, or the spine stopped'));
    return this.requestPrestart(appSessionId, token, epoch, this.deps.prestart);
  }

  // `session.intent.prestart.withdraw`: the prestart serving the token's request goes, unless the token is no longer
  // current or a Send has started (whose launch adopts or ends it); otherwise nothing. The window may withdraw before its
  // request was answered (its caller's deadline passed, or it moved first): what that request is admitted is withdrawn.
  // With the prestart switched off nothing is kept (M4's review, finding 7): no request can begin to need a tombstone.
  async withdrawPrestart(appSessionId: AppSessionId, token: string): Promise<void> {
    if (this.deps.prestart === undefined) return;
    if (this.prestarts.end(appSessionId, token)) await this.withdrawKnown(appSessionId);
  }

  private represtart(appSessionId: AppSessionId): void {
    const token = this.prestarts.tokenOf(appSessionId);
    if (token === null || this.deps.prestart === undefined) return;
    const epoch = this.prestarts.begin(appSessionId, token);
    if (epoch !== null) void this.work.track(this.requestPrestart(appSessionId, token, epoch, this.deps.prestart));
  }

  private async requestPrestart(appSessionId: AppSessionId, token: string, epoch: number, prestart: NonNullable<SessionServiceDeps['prestart']>): Promise<PrestartAnswer> {
    let reason: string;
    try {
      const s = await this.ready();
      const built = await this.prestartOf(s, appSessionId, prestart);
      if ('skip' in built) reason = built.skip;
      else {
        const host = await this.prestarts.serial(appSessionId, () => this.dispatchPrestart(appSessionId, epoch, built, prestart));
        if (host === 'ended') return skipped('ended: a discard, a Send, a withdraw, a newer request or the spine’s stop came first');
        if (host === 'unlinked') reason = 'host: the engine host is not connected';
        else if (host === 'overtaken') reason = 'overtaken: a newer draft’s request holds the engine host’s one prestart';
        else if (host.status !== 'refused') return this.prestarts.tokenOf(appSessionId) === token ? { status: host.status, token } : skipped('ended: the request was withdrawn or replaced');
        else reason = `refused: ${host.reason ?? 'the engine host refused it'}`;
      }
    } catch (error) {
      reason = `error: ${error instanceof Error ? error.message : String(error)}`;
      this.log(`the prestart of ${appSessionId} was not made: ${reason}`);
    }
    // a request that is still the current one and cannot be served ends its line: what an earlier request of it started
    // no longer fits the intent
    if (this.prestarts.current(appSessionId, epoch) && this.prestarts.end(appSessionId)) await this.withdrawKnown(appSessionId);
    return skipped(reason);
  }

  // In the id's serial host calls: the request is sent only while it is current and the engine host is ready, bound to
  // that connection (the link would hold a request for a host not ready and hand it to a successor: finding 4), and only
  // while no other draft's newer request holds the host's slot (the xhigh panel, scalpel-2 finding 5). It is named, and
  // known by that name from before it is sent (scalpel-2, finding 4).
  private async dispatchPrestart(appSessionId: AppSessionId, epoch: number, built: { spec: LaunchSpec; key: string }, prestart: NonNullable<SessionServiceDeps['prestart']>): Promise<CommandOutput<'session.prestart'> | 'ended' | 'unlinked' | 'overtaken'> {
    if (!this.prestarts.current(appSessionId, epoch)) return 'ended';
    const link = prestart.link();
    if (link === null) return 'unlinked';
    if (this.prestarts.overtaken(appSessionId, epoch, link)) return 'overtaken';
    const request = randomUUID();
    this.prestarts.dispatching(appSessionId, request, link);
    const host = await hostCall(this.deps.host.dispatch, 'session.prestart', { spec: built.spec, key: built.key, owner: prestart.owner, request });
    this.prestarts.admitted(appSessionId, request, host.generation);
    return host;
  }

  private async prestartOf(s: Setup, appSessionId: AppSessionId, prestart: NonNullable<SessionServiceDeps['prestart']>): ReturnType<typeof prestartLaunch> {
    if (s.replay !== null) return { skip: 'replay: each launch takes the next fixture' };
    const intent = this.deps.intents.get(appSessionId);
    const shape = prestartShapeRefusal(intent);
    if (shape !== null) return { skip: shape };
    if (this.starting.has(appSessionId)) return { skip: 'starting: a start is in flight' };
    if (!(await this.hostLists(ENGINE_PRESTART_CAPABILITY))) return { skip: 'host: the engine host serves no prestart' };
    return prestartLaunch(s, await this.bindTrust(intent!, true, undefined), (id) => prestart.browserSocketPath(id)); // the decision bound as Send's guards bind it
  }

  // Queued behind every host call of the id: the request sent last is withdrawn, by its name and the generation the host
  // gave it (when its answer came), on the connection it was sent on only (a successor host never hears an old one's).
  private withdrawKnown(appSessionId: AppSessionId): Promise<void> {
    const prestart = this.deps.prestart;
    if (prestart === undefined) return Promise.resolve();
    return this.prestarts.serial(appSessionId, async () => {
      const link = prestart.link();
      const known = this.prestarts.takeKnown(appSessionId, link);
      if (known === null) return;
      try {
        await hostCall(this.deps.host.dispatch, 'session.prestart.withdraw', { appSessionId, request: known.request, ...(known.generation !== null && { generation: known.generation }) });
      } catch (error) {
        this.log(`the prestart of ${appSessionId} (generation ${known.generation ?? 'unanswered'}) was not withdrawn: ${error instanceof Error ? error.message : String(error)}`);
      }
    });
  }

  // A discard's or a Send's fence ends (M3's review, findings 2 and 8): a ready start's launch adopted or ended the
  // prestart, so what the spine knew of it is dropped; any other end withdraws it (a card or a refusal launched nothing,
  // a failed setup may not have reached its launch, a discard's forget already ended it), queued behind a dispatch still
  // on its way. Counted in the service's work.
  // With no prestart (the switches off) nothing here runs: the flag-off path is today's.
  private endFence(appSessionId: AppSessionId, unfence: () => void, launched: boolean, intentGone = false): void {
    if (this.deps.prestart !== undefined) {
      this.prestarts.takeRequested(appSessionId); // a later start offers no adoption unless a request reaches the host again
      if (launched || intentGone) this.prestarts.clearWithdrawn(appSessionId); // M4 (Decision Log 14): the intent is gone
      if (launched) void this.prestarts.serial(appSessionId, async () => void this.prestarts.takeKnown(appSessionId, null));
      else void this.work.track(this.withdrawKnown(appSessionId));
    }
    unfence();
  }

  // P5 O16 M3b (D58, D58a): an adopted engine whose re-initialize after the handover failed was ended through the ladder
  // only because of the handover, so its session is resumed at once, as resume.ts retries `no_output` once: one resume
  // per failed launch (the resumed launch is no adoption, so its own end never carries the cause), and a resume that
  // fails is told as any failed acquisition, never retried
  private resumeAfterHandover(status: EngineSessionStatus): void {
    if (status.exit?.cause?.kind !== HANDOVER_REINIT_FAILED || this.handoverResumes.has(status.launchId)) return;
    this.handoverResumes.add(status.launchId);
    const { appSessionId } = status;
    this.log(`resuming ${appSessionId}: ${status.exit.cause.detail}`);
    void this.work.track(
      this.acquire(appSessionId, 'resume').then(
        (outcome) => void (outcome.status !== 'ready' && this.log(`the resume of ${appSessionId} after the handover ended ${outcome.status}`)),
        (error: unknown) => this.log(`the resume of ${appSessionId} after the handover failed: ${error instanceof Error ? error.message : String(error)}`),
      ),
    );
  }

  // ---- acquisition (P2-A, X16; the execution document §5.3) ---------------------------------------------------------

  // `session.acquire`: the one entry every engine-needing gesture calls. It answers at once for a ready session, joins
  // a run already in flight (a take-over excepted, and a run with other options: those wait for it, then run their
  // own), or runs the guarded resume, and answers after the launch: `ready`, a card, a refusal, or `failed`. Only owner
  // gestures call it (nothing on mount, on a poll or on a timer); `reason` is logged and nothing branches on it.
  // MAWS #974: `bound`, the engine session the caller acts for (the held reader's, sminos's word names it): a launch of
  // this acquisition's own is refused, under the id's lock, where the record names another one now (a /clear, a
  // continuation), since that session's messages are not the ones held; `onLaunched` is told of each process this
  // acquisition's own resume launches (a join, or a session already ready, launches none)
  acquire(appSessionId: AppSessionId, reason: AcquireReason, options: StartOptions = {}, bound?: AcquireBound): Promise<AcquireOutcome> {
    this.log(`acquire ${appSessionId} (${reason})`);
    return this.acquireOrJoin(appSessionId, options, false, bound);
  }

  // Observation set 4's review: `session.acquire` asked from another machine (the handler's context carries the
  // operation's claim). The resume it launches falls back from a refused auto to no mode above the machine's ceiling, as a
  // spawn and a fork from another machine do. The origin travels with the acquisition, through a wait for a run with
  // other options, to the run it launches; one that joins a launch already under way takes that launch as it is, as it
  // takes a session already ready, and a launch this machine asked for is never held to it by another machine's join.
  // RW10 G2: it starts nothing for an act on what has ended. `pressed` names the conversation the person saw at rest; an
  // app from before it asks the same way for a Send and for an answer to a process that is gone, so for one a start is
  // made only after MAWS's own release, which ends no session with a request open or a task running.
  async acquireFromAnotherMachine(appSessionId: AppSessionId, reason: AcquireReason, options: StartOptions = {}, pressed?: PressedOn): Promise<AcquireOutcome> {
    this.log(`acquire ${appSessionId} (${reason}, from another machine${pressed === undefined ? ', which names no press' : ''})`);
    const mayStart = async (record: SessionRecord) => {
      // A command must not start the chat before discovering that the host cannot take it.
      if (pressed?.host !== undefined && (![ENGINE_COMPOSER_ACTS_CAPABILITY, ENGINE_ADD_DIRECTORY_CAPABILITY].includes(pressed.host) || !(await this.hostLists(pressed.host)))) {
        throw new HostCommandError({ code: 'host_unavailable', message: 'The engine host is finishing an update.', issues: { refusal: 'host-older' } });
      }
      if (pressed !== undefined) return pressedWake(this.s, this.deps.userData, record, pressed, false);
      if (this.deps.released?.(appSessionId) !== true) throw new WakeRefused('older');
    };
    const outcome = await this.acquireOrJoin(appSessionId, options, true, { mayStart });
    // one that runs by now, or was starting, is joined with nothing asked: it may have another conversation
    if (pressed !== undefined && outcome.status === 'ready' && !outcome.launched && this.deps.index.sessions.get(appSessionId)?.engineSessionId !== pressed.conversation) throw new WakeRefused('moved');
    return outcome;
  }

  // RW10 G2: the wake of `session.send.waking`: a start under way is joined, since the words are for the conversation,
  // whichever process has it.
  readonly wakePressed: WakePressed = async (id, conversation, resume) => {
    this.log(`acquire ${id} (send, pressed on another machine${resume ? ', to resume it' : ''})`);
    const mayStart = (record: SessionRecord) => pressedWake(this.s, this.deps.userData, record, { conversation }, resume);
    try {
      return undeliveredOf(await this.work.track(this.acquireOrJoin(id, {}, true, { mayStart })));
    } catch (error) {
      if (error instanceof WakeRefused) return { step: 'undelivered', why: error.why };
      this.log(`could not wake ${id}: ${error instanceof Error ? error.message : String(error)}`);
      return { step: 'undelivered', why: 'start-failed' };
    }
  };

  // Never join someone else's start. An existing ready process needs no wake; the host takes its own last look.
  readonly wakeWaited: WakeWaited = async (id, engineSessionId, wait, look) => {
    if (this.inflight.has(id)) return 'again';
    if (this.deps.index.sessions.get(id)?.archived !== false) return 'moved';
    if (wait === 'ready') return null;
    let why: WaitedWhy | null = null;
    const bound: AcquireBound = {
      engineSessionId,
      onBusy: () => void (why = 'again'),
      beforeWake: async () => {
        const record = this.s.sessions.get(id);
        const check = record?.engineSessionId === engineSessionId ? await beforeWake(this.s, this.deps.userData, record, wait, look) : () => 'moved' as const;
        return () => {
          why = check();
          if (why) throw new SetupFailure('launching', 'The session cannot take the waiting message now.');
        };
      },
    };
    // A guard that could not read the holder register proves no rest. No message goes with the acquisition.
    const outcome = await this.work.track(this.acquireOrJoin(id, { requireEmptyMessage: true }, true, bound)).catch((error: unknown) => {
      this.log(`could not wake ${id}: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    });
    if (!outcome) return 'moved';
    if (why) return why;
    switch (outcome.status) {
      case 'ready': return null;
      case 'held': case 'archived': case 'refused': return 'moved';
      default: return 'start';
    }
  };

  private acquireOrJoin(appSessionId: AppSessionId, options: StartOptions, elsewhere: boolean, bound?: AcquireBound): Promise<AcquireOutcome> {
    const entry = this.inflight.get(appSessionId);
    if (entry === undefined) return this.acquirable(appSessionId) ? this.acquireOnce(appSessionId, options, elsewhere, bound) : this.refuseUnknown(appSessionId);
    const own = canonicalOptions(options);
    // board 951: an attempt never joins a speculative one unless it is one: a Send waits for the keystroke's, then runs its
    // own under its own guards (the keystroke's typing-only `requireEmptyMessage` must never answer it)
    if (entry.kind !== 'take-over' && (own === entry.options || (own === '{}' && !entry.speculative))) {
      entry.joinedByAcquisition(); // W2-A: the rest of a record start's phases stream tagged; this reply tells its end
      return entry.done.then((outcome) => (outcome.status === 'ready' ? { ...outcome, joined: true } : outcome));
    }
    const settled = () => this.acquireOrJoin(appSessionId, options, elsewhere, bound);
    return entry.done.then(settled, settled);
  }

  // A durable record no intent owns. An intent's provisional record (a failed or interrupted setup keeps both) is C10's:
  // it starts with its first message, never by acquisition.
  private acquirable(appSessionId: AppSessionId): boolean {
    return this.deps.index.sessions.get(appSessionId) !== null && this.deps.intents.get(appSessionId) === null;
  }

  // No durable record and nothing in flight: refused without registering, so a start of an unstarted intent is never
  // refused `starting` for it. Acquisition never runs C10's setup.
  private async refuseUnknown(appSessionId: AppSessionId): Promise<AcquireOutcome> {
    await this.ready();
    return this.refusal(appSessionId);
  }

  private refusal(appSessionId: AppSessionId): AcquireOutcome {
    const message = this.deps.intents.get(appSessionId) !== null ? 'an unstarted session starts with its first message' : `no session record for ${appSessionId}`;
    return { status: 'refused', appSessionId, reason: 'unknown_session', message };
  }

  // One acquisition: registered in the caller's tick, its memory published (in flight, the last answer cleared), the
  // steps run, and the answer remembered when it is a card, a missing directory or a failure. Board 951: a speculative
  // one (a keystroke's, ahead of Send) shows only that it is in flight: it clears the last answer only by reaching ready
  // and remembers none, so nothing it meets reaches the digest before Send asks for itself.
  private async acquireOnce(appSessionId: AppSessionId, options: StartOptions, elsewhere: boolean, bound?: AcquireBound): Promise<AcquireOutcome> {
    const speculative = options.speculative === true;
    if (!speculative) this.lastAttempt.delete(appSessionId);
    const registration = this.inflight.open(appSessionId, 'acquire', options);
    let outcome: AcquireOutcome;
    try {
      outcome = await this.acquisition(appSessionId, options, registration, elsewhere, bound);
    } catch (error) {
      if (!speculative) this.remember(appSessionId, 'failed', error instanceof Error ? error.message : String(error));
      registration.end({ error });
      throw error;
    }
    if (speculative) {
      if (outcome.status === 'ready') this.lastAttempt.delete(appSessionId);
    } else if (outcome.status === 'needs_trust' || outcome.status === 'missing_directory') this.remember(appSessionId, outcome.status, null);
    else if (outcome.status === 'failed') this.remember(appSessionId, 'failed', outcome.message);
    registration.end({ outcome });
    return outcome;
  }

  private async acquisition(appSessionId: AppSessionId, options: StartOptions, registration: Registration, elsewhere: boolean, bound?: AcquireBound): Promise<AcquireOutcome> {
    const s = await this.ready();
    if (!this.acquirable(appSessionId)) return this.refusal(appSessionId); // the intents are loaded only once ready
    // the watch before the reservation read, so a ready status landing between the two is not missed
    const watch = new LaunchWatch(s, appSessionId);
    try {
      const live = await reservationOf(s.dispatch, appSessionId);
      if (live?.process === 'ready') return { status: 'ready', appSessionId, launched: false, joined: false };
      if (live && bound?.beforeWake) {
        bound.onBusy?.();
        return { status: 'failed', appSessionId, message: 'Another launch is under way.', resources: UNTOUCHED };
      }
      if (live?.process === 'exiting') {
        // a stop or a budget release mid-ladder: its exit is waited out, bounded
        const gone = await until(async () => (await reservationOf(s.dispatch, appSessionId)) === null, this.deps.timing?.exitWaitMs ?? EXIT_WAIT_MS, 100);
        if (!gone) return { status: 'failed', appSessionId, message: 'The session is still stopping.', resources: UNTOUCHED };
      } else if (live !== null) {
        // launching outside the registry (a harness's own `session.launch`; every product launch registers)
        const end = await watch.untilReady();
        if (end.kind === 'ready') return { status: 'ready', appSessionId, launched: false, joined: false };
        if (end.kind === 'timeout') return { status: 'failed', appSessionId, message: 'The session did not become ready.', resources: UNTOUCHED };
      }
    } finally {
      watch.dispose();
    }
    return this.resumeForAcquisition(appSessionId, options, registration, elsewhere, bound);
  }

  // The guarded resume under the id's lock and the `starting` mark, the record read again first: an archive or a delete
  // holds the same lock and may have run while the steps above waited. Nothing is retained (no message), so a card's
  // continuation is the caller's own next acquisition.
  private async resumeForAcquisition(appSessionId: AppSessionId, options: StartOptions, registration: Registration, elsewhere: boolean, bound?: AcquireBound): Promise<AcquireOutcome> {
    const release = await this.lock(appSessionId);
    this.starting.add(appSessionId);
    if (this.unrecovered !== null) this.startedSince.add(appSessionId); // E10
    try {
      const record = this.deps.index.sessions.get(appSessionId);
      if (record === null || this.deps.intents.get(appSessionId) !== null) return this.refusal(appSessionId);
      if (bound?.engineSessionId !== undefined && record.engineSessionId !== bound.engineSessionId) return { status: 'refused', appSessionId, reason: 'no_engine_session', message: `the session runs engine session ${record.engineSessionId ?? 'none'} now, not ${bound.engineSessionId}` }; // MAWS #974
      // held.json can still name an old release when the person has just
      // stopped the next process. Check the same durable Stop as a press
      // here, under the app lock, even on the first pass after a restart.
      if (bound?.heldMail && bound.engineSessionId) {
        try {
          await pressedWake(this.s, this.deps.userData, record, { conversation: bound.engineSessionId }, false);
        } catch (error) {
          if (!(error instanceof WakeRefused)) throw error;
          return { status: 'refused', appSessionId, reason: 'busy', message: error.message };
        }
      }
      await bound?.mayStart?.(record);
      const captured = capturingSetup(this.s, appSessionId, registration.tagged); // its phases stream tagged: the reply tells its end
      const setup = elsewhere ? heldToCeiling(captured.setup, appSessionId) : captured.setup; // observation set 4's review
      if (bound?.beforeWake) setup.beforeWake = bound.beforeWake;
      const [guard, run] = await guardResumeStart(setup, record, { message: null, options, ...(bound?.onLaunched && { onLaunched: bound.onLaunched }) }, this.resumeMessages);
      registration.guard(guard);
      if (run === null) return acquireOutcomeOfGuard(guard);
      await run();
      return acquireOutcomeOf(appSessionId, captured.outcome());
    } finally {
      this.starting.delete(appSessionId);
      release();
    }
  }

  private remember(appSessionId: AppSessionId, kind: NonNullable<AcquisitionMemory['last']>['kind'], message: string | null): void {
    this.lastAttempt.set(appSessionId, { kind, at: this.now(), message });
  }

  private publishAcquisition(appSessionId: AppSessionId): void {
    this.deps.acquisitions?.observeAcquisition(appSessionId, { inFlight: this.inflight.has(appSessionId), last: this.lastAttempt.get(appSessionId) ?? null });
  }

  // ---- fork, archive, delete, rename, reveal (record-actions.ts) --------------------------------------------------

  // `session.fork`: a fork intent over the source's conversation, started at once. The outcome's id is the fork's. A
  // start that is rejected or throws opens no tab, so the fork's intent goes before the answer (nothing launched: there
  // is nothing else to forget).
  async fork(appSessionId: AppSessionId, target: ForkTarget, args: { message: FirstMessage | null; rewindTo: MessageUuid | null }): Promise<StartOutcome> {
    const allocated = await this.allocateFork(appSessionId, target, args);
    return typeof allocated === 'string' ? this.startFork(allocated) : allocated;
  }

  // The UX wave (U9, M2; docs/doperpowers/plans/2026-11-12-ux-wave-U9-other-machines.md, M2's Decisions): `session.fork`
  // asked from another machine (the handler's context carries the operation's claim). The source's requested mode is held
  // to the machine's ceiling, read now (`aboveCeiling`; none, every mode refused), on the very record the fork copies it
  // from, before anything is allocated (`CeilingRefused`): the fork launches with its intent's mode and never reads the
  // source's again. No setup event crosses the link, so it answers `starting` once its setup reached `launching` (its
  // record exists when the asking device opens its tab), and a setup that fails before then throws its own sentence. Any
  // other guard outcome is answered as it is, its intent dropped: no card can be drawn for it on another machine.
  async forkFromAnotherMachine(appSessionId: AppSessionId, target: ForkTarget, args: { message: FirstMessage | null; rewindTo: MessageUuid | null }): Promise<StartOutcome> {
    const allocated = await this.allocateFork(appSessionId, target, args, this.withinCeiling);
    return typeof allocated === 'string' ? this.startForAnotherMachine(allocated) : allocated;
  }

  private readonly withinCeiling = (source: SessionRecord): void => {
    const mode = source.permissionMode.requested;
    if (this.deps.aboveCeiling?.(mode) ?? true) throw new CeilingRefused(mode);
  };

  // A fork's or a side thread's start for another machine: answered at `launching`, its intent dropped when it doesn't start.
  private async startForAnotherMachine(allocated: AppSessionId): Promise<StartOutcome> {
    this.askedElsewhere.add(allocated); // observation set 4's review: its launches' auto fallback is held to the ceiling too
    const launching = untilLaunching((listener) => (this.setupListeners.add(listener), () => void this.setupListeners.delete(listener)), allocated);
    let outcome: StartOutcome;
    try {
      outcome = await this.startSession(allocated, { message: null, options: {} });
    } catch (error) {
      launching.cancel();
      await this.dropForkIntent(allocated);
      throw error;
    }
    if (outcome.status !== 'starting') {
      launching.cancel();
      await this.dropForkIntent(allocated);
      return outcome;
    }
    const failure = await launching.done;
    if (failure !== null) throw new Error(failure);
    return outcome;
  }

  // A fork's intent over the source read here, allocated unless a guard refuses or `judge` throws (each before anything
  // is written); the outcome to answer instead, or the fork's id.
  private allocateFork(appSessionId: AppSessionId, target: ForkTarget, args: { message: FirstMessage | null; rewindTo: MessageUuid | null }, judge?: (source: SessionRecord) => void): Promise<StartOutcome | AppSessionId> {
    return this.serial(appSessionId, async (): Promise<StartOutcome | AppSessionId> => {
      const s = await this.ready();
      const source = s.sessions.get(appSessionId);
      const refusal = await forkRefusal(s, appSessionId);
      if (source === null || refusal !== null) return { status: 'refused', appSessionId, ...(refusal ?? { reason: 'unknown_session', message: `no session ${appSessionId}` }) };
      judge?.(source); // U9 (M2): the snapshot judged is the one copied below
      const intent = await forkIntentOf(s, source, target, args);
      if ('invalid' in intent) return { status: 'invalid', appSessionId, field: 'target', message: intent.invalid };
      await this.putIntent(intent);
      return intent.appSessionId;
    });
  }

  // A fork's intent, started at once; one its start rejects or that throws is dropped before the answer.
  private async startFork(forkId: AppSessionId): Promise<StartOutcome> {
    let outcome: StartOutcome;
    try {
      outcome = await this.startSession(forkId, { message: null, options: {} });
    } catch (error) {
      await this.dropForkIntent(forkId);
      throw error;
    }
    if (outcome.status === 'invalid' || outcome.status === 'missing_directory' || outcome.status === 'refused') await this.dropForkIntent(forkId);
    return outcome;
  }

  // E3 start: `side.thread.open` (E3 execution document, Design §3): C10's fork of the parent, in place and at its current
  // point, under the side thread's own guard (a running turn does not refuse it), its intent carrying the lineage the
  // record takes and the anchored first message (or the promotion of answered side questions). The outcome's id is the
  // thread's. A screenshot outside the allowed roots throws `ScreenshotRefused`, and a first message larger than a send
  // may be `InvalidSideInput`, both before anything is created.
  async openSideThread(appSessionId: AppSessionId, from: SideThreadFrom): Promise<StartOutcome> {
    const allocated = await this.allocateSideThread(appSessionId, from);
    return typeof allocated === 'string' ? this.startFork(allocated) : allocated;
  }

  // RW10 G10: the same asked from another machine, held to the machine's ceiling and answered as a fork from there is.
  async openSideThreadFromAnotherMachine(appSessionId: AppSessionId, from: SideThreadFrom): Promise<StartOutcome> {
    const allocated = await this.allocateSideThread(appSessionId, from, this.withinCeiling);
    return typeof allocated === 'string' ? this.startForAnotherMachine(allocated) : allocated;
  }

  // The thread's intent over the parent read here, unless a guard refuses or `judge` throws (each before anything is written).
  private allocateSideThread(appSessionId: AppSessionId, from: SideThreadFrom, judge?: (source: SessionRecord) => void): Promise<StartOutcome | AppSessionId> {
    return this.serial(appSessionId, async (): Promise<StartOutcome | AppSessionId> => {
      const s = await this.ready();
      const source = s.sessions.get(appSessionId);
      const refusal = await sideThreadRefusal(s, appSessionId);
      if (source === null || refusal !== null) return { status: 'refused', appSessionId, ...(refusal ?? { reason: 'unknown_session', message: `no session ${appSessionId}` }) };
      judge?.(source);
      // UX wave U5a: a comment's `more` joins it, oldest first, in one first message; a refused screenshot of the k-th
      // later comment names `more.<k>`
      const content: ContentBlock[] =
        from.kind === 'comment'
          ? await commentsContent([from, ...(from.more ?? [])], 'thread', () => screenshotRoots(this.deps.userData, source), (index) => (index === 0 ? [] : ['more', index - 1]))
          : [{ type: 'text', text: promotionMessage(from.exchanges, from.text, pastedTagId(null)) }]; // ticket 733a: the thread's session does not exist yet, so a random id
      const tooLarge = sendContentRefusal(content);
      if (tooLarge !== null) throw new InvalidSideInput([], `the side thread's first message is too large: ${tooLarge.message}`);
      const display = String(content.at(-1)!.text); // the anchored text, whole: what a failed setup hands back to the editor
      const lineage: Lineage = {
        kind: 'side-thread',
        parentAppSessionId: source.appId,
        parentEngineSessionId: source.engineSessionId,
        ...(from.kind === 'comment' ? { anchor: lineageAnchor(from.anchor) } : {}), // UX wave U5b-2: never a commit (§K)
        openedBy: from.kind,
      };
      const intent = await forkIntentOf(s, source, { kind: 'inPlace' }, { message: { content, display }, rewindTo: null }, lineage);
      if ('invalid' in intent) return { status: 'invalid', appSessionId, field: 'target', message: intent.invalid }; // never for an in-place fork
      await this.putIntent(intent);
      return intent.appSessionId;
    });
  }

  // `side.sendToMain` (Design §8): the anchored comment to the parent itself.
  async sendToMain(input: SendToMainInput): Promise<SendToMainOutput> {
    return sendToMain(await this.ready(), this.deps.userData, input);
  }
  // E3 end

  // E11 F2b (Q4): `side.screenshot.preview`, the comment composer's thumbnail, under the roots the send would accept.
  async screenshotPreview(appSessionId: AppSessionId, path: string): Promise<{ dataUrl: string }> {
    const session = (await this.ready()).sessions.get(appSessionId);
    const roots = session === null ? [this.deps.userData] : await screenshotRoots(this.deps.userData, session);
    return { dataUrl: await screenshotPreview(path, roots) };
  }

  private dropForkIntent(forkId: AppSessionId): Promise<void> {
    return this.serial(forkId, async () => {
      if (this.deps.intents.get(forkId) === null) return;
      await this.deps.intents.remove(forkId);
      this.deps.emit('session.intent.changed', { appSessionId: forkId, intent: null });
    });
  }

  archive(appSessionId: AppSessionId, opts: { onlyIfIdle?: boolean; unlessWorking?: boolean; eligible?: () => Promise<boolean>; stillEligible?: () => boolean } = {}): Promise<ArchiveOutcome> {
    return this.serial(appSessionId, async () => {
      const outcome = await archiveRecord(await this.ready(), appSessionId, opts);
      if ('archived' in outcome) this.endRelease(this.deps.index.sessions.get(appSessionId)); // MAWS #974
      return outcome;
    });
  }

  // MAWS #974: the person is done with the session, so sminos's release of it ends (`release --end`, release-end.ts),
  // whether MAWS released it or not: on a session with no mark sminos changes nothing
  private endRelease(record: { engineSessionId: string | null; directory: string } | null): void {
    if (record !== null && record.engineSessionId !== null) this.deps.releaseEnd?.({ session: record.engineSessionId, cwd: record.directory });
  }

  async checkWorktree(appSessionId: AppSessionId): Promise<RemovalPreview> {
    return readRemoval(await this.ready(), appSessionId);
  }

  removeWorktree(appSessionId: AppSessionId, shown: RemovalPreview, discard: boolean) {
    return this.serial(appSessionId, async () => removeChecked(await this.ready(), appSessionId, shown, discard));
  }

  private async checkRemoteDelete(): Promise<void> {
    if (!(await this.hostLists(ENGINE_DELETE_CAPABILITY))) throw new Error('MAWS is finishing an update. Try again in a moment.');
    if (!this.deps.checkTrash) throw new Error('This machine has no Trash. Nothing was deleted.');
    await this.deps.checkTrash().catch(() => { throw new Error('This machine can’t use its Trash. Nothing was deleted.'); });
  }

  remove(appSessionId: AppSessionId, stopIfLive: boolean, shown?: DeleteShown): Promise<DeleteOutcome> {
    return this.serial(appSessionId, async () => {
      if (shown) await this.checkRemoteDelete();
      const retiring = this.deps.index.sessions.get(appSessionId); // MAWS #974: read before the record goes
      const outcome = await deleteRecord(await this.ready(), { manifests: this.manifests, trash: this.deps.trash }, appSessionId, stopIfLive, shown);
      if (outcome.status === 'deleted') {
        // The record is gone. A leftover note must not turn a committed delete into a refusal.
        const clean = async (what: string, remove: () => void | Promise<void>) => {
          try {
            await remove();
          } catch (error) {
            this.log(`could not clear ${what} for ${appSessionId}: ${error instanceof Error ? error.message : String(error)}`);
          }
        };
        await clean('the deletion manifest', () => this.manifests.remove(appSessionId));
        await clean('the release', () => this.endRelease(retiring));
        await clean('the rewind note', () => this.rewinds.clear(appSessionId));
        await clean('the spawner’s proof', () => this.spawnerProofs.remove(appSessionId));
      }
      return outcome;
    });
  }

  // What a delete would move, for its sheet; a delete interrupted half-way, for the session's tab ("Finish deleting"
  // is `session.delete` again; "Keep" drops the manifest and leaves what did not move where it is).
  previewDeletion = async (appSessionId: AppSessionId, remote = false) => {
    if (remote) await this.checkRemoteDelete();
    return previewDeletion(await this.ready(), appSessionId, remote);
  };
  listDeletions = async (): Promise<DeletionManifest[]> => this.ready().then(() => this.manifests.list());
  keepDeletion = (appSessionId: AppSessionId): Promise<void> => this.serial(appSessionId, () => this.manifests.remove(appSessionId));

  // U9 (R9): `reader`, a remote rename's (the endpoint's), whose own reading of the record is the answer
  rename(appSessionId: AppSessionId, title: string, reader?: Reader): Promise<{ record: SessionRecord; via: 'engine' | 'override' }> {
    return this.serial(appSessionId, async () => renameRecord(await this.ready(), appSessionId, title, reader));
  }

  async addDirectory(input: CommandInput<'session.addDirectory'>, op?: HandlerOp): Promise<CommandOutput<'session.addDirectory'>> {
    const appSessionId = input.appSessionId as AppSessionId;
    const sealed = (op?.action as Action | undefined)?.context;
    if (op && sealed?.lane !== 'B') throw new Error('The session the folder was chosen for isn’t known.');
    const context = sealed?.lane === 'B' ? { launchId: sealed.launchId, engineSessionId: sealed.engineSessionId } : null;
    const directory = op ? input.directory : await realpath(input.directory);
    return this.serial(appSessionId, async () => {
      const s = await this.ready();
      if (op) await checkSetupDirectory(directory, input.opened ?? [], thisGuard(), { trustFiles: false });
      // A fork checks canonical paths, and refuses a repeated directory or the chat’s own.
      const record = s.sessions.get(appSessionId);
      if (record) {
        const [chosen, ...held] = await Promise.all([directory, record.directory, ...record.additionalDirectories].map(canonicalPath));
        if (held.includes(chosen)) return { saved: true };
      }
      try {
        await hostCall(s.dispatch, 'session.applyDirectory', { appSessionId, directory, context });
      } catch (error) {
        if (error instanceof HostError && error.code === 'unknown_command') throw new Error('The engine host is finishing an update. Try again once it has handed the session over.', { cause: error });
        throw error;
      }
      try {
        if (op) await checkSetupDirectory(directory, input.opened ?? [], thisGuard(), { trustFiles: false });
        s.sessions.addDirectory(appSessionId, directory);
        return { saved: true };
      } catch (error) {
        this.log(`The engine added a folder but the session record could not keep it: ${String(error)}`);
        return { saved: false };
      }
    });
  }

  async revealPath(path: string, client: ClientRef | null): Promise<void> {
    const answer = await this.deps.port.reveal(client, await revealablePath(await this.ready(), this.deps.index.projects, path));
    if (isNoClient(answer)) throw new Error(`not revealed: ${NO_CLIENT_REASON}`);
  }

  // ---- the rewind repair (P5 O3-D M4, D18; rewind-note.ts) --------------------------------------------------------

  // `session.rewind` and the conversation acts that follow it, intercepted on their way to the engine host. Neither waits
  // for the service's start: a rewind or a send goes to a live session, and the notes are read on their first use.
  rewind(input: CommandInput<'session.rewind'>): Promise<CommandOutput<'session.rewind'>> {
    return this.rewinds.rewind(input);
  }

  conversationAct<N extends ConversationAct>(name: N, input: CommandInput<N>): Promise<CommandOutput<N>> {
    return this.rewinds.act(name, input);
  }

  // P5 O3-D M5a (D47): lane B's claimed op (`host.op`, the endpoint's), through the note when it runs the rewind or a
  // conversation act (rewind-note.ts's `claimed`)
  claimedOp(input: CommandInput<'host.op'>): Promise<CommandOutput<'host.op'>> {
    return this.rewinds.claimed(input);
  }

  // `session.trust.check`, read with the environment the engine receives.
  // P5 O7 M9: `guarded`, a remote setup's (src/services/machine/setup.ts): its guard asked before each file the read
  // opens, and its repository read from git's files rather than by git
  async trustCheck(directory: string, guarded?: Pick<TrustDeps, 'guard' | 'repo'>): Promise<TrustState> {
    const s = await this.ready();
    return trustStateOf(directory, { git: s.git, env: s.env, ...guarded });
  }

  // ---- reconciliation ---------------------------------------------------------------------------------------------

  // One intent's reconciliation; answers the failure's message (kept for the tab's Retry) or null. `live` null: the
  // host's live rows are read here (a Retry of a failed reconciliation), a read failure failing this reconciliation.
  private async reconcileOne(intent: SetupIntent, live: LiveRows | null): Promise<string | null> {
    try {
      await reconcileIntent(this.s, intent, live ?? (await liveRows(this.s.dispatch)));
      this.reconcileFailures.delete(intent.appSessionId);
      this.unreconciled.delete(intent.appSessionId); // E10
      return null;
    } catch (error) {
      const message = `reconciliation failed: ${error instanceof Error ? error.message : String(error)}`;
      this.log(`${intent.appSessionId}: ${message}`);
      this.reconcileFailures.set(intent.appSessionId, message);
      const current = this.deps.intents.get(intent.appSessionId);
      if (current !== null) {
        const resources: SetupResources = { worktree: retainedWorktree(current), record: 'kept', transcript: 'none' };
        await this.putIntent({ ...current, updatedAt: this.now(), progress: { ...current.progress, lastFailure: { at: this.now(), phase: 'launching', message, resources } } }).catch(() => {});
      }
      return message;
    }
  }

  // `session.forget` for an id nothing reserves; false (logged) when the host refuses or cannot answer.
  private async forgetQuietly(appSessionId: AppSessionId): Promise<boolean> {
    try {
      await hostCall(this.deps.host.dispatch, 'session.forget', { appSessionId });
      return true;
    } catch (error) {
      this.log(`could not forget ${appSessionId}: ${error instanceof HostError || error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  }
}

// P5 O7 M9: a patch's route kept beside the legacy field: a gateway or direct `route` writes the legacy field too, and an
// older client's `gateway` alone moves a `route` the intent holds with it (else the machine route would outlive the
// choice); a machine `route` keeps the legacy field, which its launch writes from the resolved base URL.
function routePatch(intent: SetupIntent, patch: SetupIntentPatch): Partial<Pick<SetupIntent, 'route' | 'gateway'>> {
  if (patch.route !== undefined) return patch.route === 'machine' ? {} : { gateway: patch.route }; // a non-machine route is the legacy field too
  return patch.gateway !== undefined && intent.route !== undefined ? { route: patch.gateway } : {};
}
