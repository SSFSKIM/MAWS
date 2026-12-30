// The setup runner's shared parts (C10 execution document, Interfaces "Session service"): the service's dependencies as
// the runner holds them, the failures a setup ends in, and the small steps every launch path takes (a setup event, the
// replay seam's next fixture, a quiet stop, the engine's own refusal read as `held`).
import { randomUUID } from 'node:crypto';
import type { AppSessionId, MessageUuid, SessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { RelayHealth } from '@shared/engine/relay-health';
import type { SetupEvent, SetupPhase } from '@shared/sessions/setup';
import type { UserEngineDefaults } from '@shared/ipc/schema/settings'; // W3
import type { FolderBindings } from '../folders/bindings'; // RW9 F6
import type { GitRun } from '../git/runner';
import type { WorktreeService } from '../git/worktrees';
import type { SessionStore } from '../index/sessions';
import type { SideThreadStore } from '../index/side-threads'; // E3
import type { HostDispatch } from '@shared/host/host-supervisor';
import { attachCommand } from '@shared/sessions/attach';
import { bgRefusalOf } from './attach';
import { hostCall, reservationOf, type Emit, type HostEvents, type LaunchGate } from './context'; // C12: LaunchGate
import type { BootstrapNotes, IntentStore } from './intents';
import type { C10Settings, CeilingCheck } from './launch-mapping';
import type { LaunchWatch } from './launch-watch';
import type { ReplaySeam } from './replay-seam';
import type { OwnerChannelLaunches } from '../owner/launch'; // P2-C (2026-10-09)
import type { RewindNotes } from './rewind-note'; // P5 O3-D M4
import type { SpawnerProofs } from './spawner-proof'; // P5 O12 M11
import type { SheetRecordRead } from '@shared/sheet/model'; // the question sheet's C5

// The service's dependencies, resolved (the engine's environment in hand).
export interface Setup {
  beforeWake?: () => Promise<() => void>; // only a waited message: the last check in each launch step
  sessions: SessionStore;
  sideThreads: SideThreadStore | null; // E3: the side-thread rows (null where the service runs without them)
  dispatch: HostDispatch;
  onEvent: HostEvents;
  worktrees: WorktreeService;
  git: GitRun;
  intents: IntentStore;
  bootstraps: BootstrapNotes;
  emit: Emit;
  env: NodeJS.ProcessEnv;
  chatFolders: string; // the parent of the folders chats in no project get (chat-folders.ts)
  replay: ReplaySeam | null;
  settings: () => C10Settings;
  userDefaults: () => Promise<UserEngineDefaults>; // W3
  launchGate: LaunchGate; // C12
  browserBackend: (appSessionId: AppSessionId) => string | null; // E13: the session's cua socket
  owner: OwnerChannelLaunches | null; // P2-C (2026-10-09): the to-human lane's launch decision; null, launches go as they are
  folders?: () => Pick<FolderBindings, 'again' | 'forLaunch'> | null; // RW9 F6: the folders opened from another machine
  now: () => string;
  log: (message: string) => void;
  watchdogMs: number;
  stopWaitMs: number;
  watches: Set<LaunchWatch>; // halted when the service is disposed
  rewinds: RewindNotes; // P5 O3-D M4 (D18): the rewind a resume repeats before any input
  spawnerProofs: SpawnerProofs; // P5 O12 M11: a remote spawn's proof, written before each launch of its session
  // P5 O7 M9: whether the engine host's welcome lists `capability` (a host not connected is woken and asked once more),
  // and the tests' seam for the managed settings' root (machine-route.ts)
  hostLists(capability: string): Promise<boolean>;
  shellAnswered?: () => boolean; // whether `env` is the login shell's own yet; absent, it is
  systemRoot?: string;
  // Observation set 4's review: the machine's ceiling over a session started from another machine (absent in the deps,
  // every mode refused), and the sessions whose launches another machine asked for (a fork, or the one run of an
  // acquisition: `heldToCeiling`), held to it
  aboveCeiling: CeilingCheck;
  askedElsewhere: ReadonlySet<AppSessionId>;
  // The question sheet's C5 (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md, F4, F5, §R): the sheet's
  // facts a launch is made from: the sminos home its reader reads (null when none could be resolved), and whether the
  // record of an engine session as one read of it found it (`SheetService.readStatus`: its model, none, busy or
  // unreadable); null: no sheet service this run
  sheet: { home(): Promise<string | null>; read(engineSessionId: SessionId): Promise<SheetRecordRead> } | null;
}

// Observation set 4's review: the ceiling a launch is held to, a remote member's spawn (its `launchedBy`) and a launch
// another machine asked for; null for every launch of this machine's own.
export const launchCeiling = (s: Pick<Setup, 'aboveCeiling' | 'askedElsewhere'>, appSessionId: AppSessionId, launchedBy: unknown): CeilingCheck | null =>
  launchedBy !== undefined || s.askedElsewhere.has(appSessionId) ? s.aboveCeiling : null;

// The setup of one run another machine asked for: its launches of the id are held to the ceiling, and no other run's.
export const heldToCeiling = (s: Setup, appSessionId: AppSessionId): Setup => ({ ...s, askedElsewhere: new Set(s.askedElsewhere).add(appSessionId) });

// ---- failures ------------------------------------------------------------------------------------------------------

export class SetupFailure extends Error {
  constructor(
    readonly phase: SetupPhase,
    message: string,
  ) {
    super(message);
    this.name = 'SetupFailure';
  }
}

// A launch that reported nothing for the watchdog's span (C3's own initialize deadline is shorter, so this is the host
// itself not answering): the process, if any, is stopped.
export class WatchdogFailure extends SetupFailure {
  constructor() {
    super('launching', 'no answer from the engine host');
  }
}

export class RelayFailure extends Error {
  constructor(readonly health: RelayHealth) {
    super(`relay unreachable: ${health.error ?? `status ${health.status ?? 'none'}`}`);
  }
}

// The engine's own refusal to resume a session a `--bg` job holds (authoritative over MAWS's holder read), or a holder
// MAWS's own read found after the guards (`holding`: a resume's recheck once its trust bootstrap ran).
export class HeldFailure extends Error {
  constructor(
    readonly jobId: string | null,
    text: string,
    readonly holder: SessionRecord['holder'] | null = null,
  ) {
    super(text);
  }

  static holding(holder: SessionRecord['holder']): HeldFailure {
    return new HeldFailure(holder.kind === 'background_job' ? holder.jobId : null, `held by ${holder.kind}`, holder);
  }
}

export const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

// ---- small steps ---------------------------------------------------------------------------------------------------

export function setupEvent(s: Setup, appSessionId: AppSessionId, phase: SetupPhase, detail: string | null, outcome: SetupEvent['outcome'] = null): void {
  s.emit('session.setup', { appSessionId, phase, detail, outcome });
}

// The next replay fixture, or null without the seam or for its `live` entry (the installed engine, as without the
// seam); a spent list refuses the launch.
export function takeReplay(s: Setup, phase: SetupPhase): { path: string; sessionId: SessionId } | null {
  if (s.replay === null) return null;
  const fixture = s.replay.take();
  if (fixture === null) throw new SetupFailure(phase, 'replay_disabled: MAWS_E2E_REPLAY_FIXTURES has no fixture left for this launch');
  return 'live' in fixture ? null : fixture;
}

export async function stopQuietly(s: Setup, appSessionId: AppSessionId): Promise<void> {
  try {
    if ((await reservationOf(s.dispatch, appSessionId)) !== null) await hostCall(s.dispatch, 'session.stop', { appSessionId, reason: 'stop' });
  } catch (error) {
    s.log(`could not stop ${appSessionId}: ${messageOf(error)}`);
  }
}

export function exitFailure(errors: string[]): Error {
  const text = errors.join('\n');
  const refusal = bgRefusalOf(text);
  if (refusal) return new HeldFailure(refusal.jobId, text);
  return new SetupFailure('launching', text.trim() === '' ? 'the engine exited before it was ready' : `the engine exited before it was ready: ${text.trim()}`);
}

export async function heldOutcome(s: Setup, failure: HeldFailure): Promise<Extract<NonNullable<SetupEvent['outcome']>, { kind: 'held' }>> {
  let attach: { jobId: string; command: string } | null = null;
  if (failure.jobId !== null) {
    const binary = await hostCall(s.dispatch, 'engine.binaryInfo', undefined).catch(() => null);
    if (binary) attach = { jobId: failure.jobId, command: attachCommand(binary.path, failure.jobId) };
  }
  return { kind: 'held', holder: failure.holder ?? { kind: 'background_job', pid: null, jobId: failure.jobId }, attach };
}

// The newest user message the launched session reports, for a fork's rewind (C3 passes it as the human's last seen).
export async function newestUserUuid(s: Setup, appSessionId: AppSessionId): Promise<MessageUuid | null> {
  const snapshot = await hostCall(s.dispatch, 'session.events', { appSessionId, afterSeq: null, limit: null }).catch(() => null);
  const users = (snapshot?.events ?? []).filter((e) => e.kind === 'user.message' && e.messageUuid !== null && !e.isSynthetic);
  const last = users.at(-1);
  return last && last.kind === 'user.message' ? last.messageUuid : null;
}

// Tells the session its launch fell back to the direct route (C11's `relayUnreachable: 'direct'`).
export function directFallbackNotice(s: Setup, appSessionId: AppSessionId, sessionId: SessionId | null): void {
  s.emit('session.eventBatch', {
    appSessionId,
    events: [
      {
        id: `${appSessionId}:c10:relay-fallback:${randomUUID()}`, sessionId: sessionId ?? 'unknown', at: s.now(), seq: null, agentId: null, parentToolUseId: null,
        kind: 'notice.posted', level: 'warning', key: 'relay:direct_fallback', text: 'The relay was unreachable, so this session started on the direct route.',
      },
    ],
  } as never);
}
