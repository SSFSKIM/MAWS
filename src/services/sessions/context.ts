// What the session service's parts share (C10 execution document, Interfaces "Session service"): the dependencies the
// service is built over, the engine host called as a function that throws its refusal, and small path facts. Kept
// free of Electron: the IPC registration (`service-register.ts`) and the Trash (`shell.trashItem`) come in from main.
import type { UserEngineDefaults } from '@shared/ipc/schema/settings'; // W3
import { access, realpath, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import type { EngineSessionStatus } from '@shared/engine/status';
import type { CommandInput, CommandName, CommandOutput, EventName, EventPayload } from '@shared/ipc/schema';
import type { ClientPort } from '@shared/client/port';
import type { SetupIntent } from '@shared/sessions/intent';
import type { TakeOverDeps } from './take-over'; // W7
import type { AcquisitionMemory } from './availability'; // P2-A
import { normalizePath } from '@shared/sessions/trust';
import { resolveStorePaths, slugOf } from '../../engine-host/fs/paths';
import type { FolderBindings } from '../folders/bindings'; // RW9 F6
import type { GitRun } from '../git/runner';
import type { WorktreeService } from '../git/worktrees';
import type { ProjectStore } from '../index/projects';
import type { SessionStore } from '../index/sessions';
import type { SideThreadStore } from '../index/side-threads'; // E3
import type { HostDispatch } from '@shared/host/host-supervisor';
import type { C10Settings } from './launch-mapping';
import type { BootstrapNotes, IntentStore } from './intents';
import type { ReplaySeam } from './replay-seam';
import type { OwnerChannelLaunches } from '../owner/launch'; // P2-C (2026-10-09)
import type { Setup } from './setup-steps'; // the question sheet's C5

// C12: main's launch gate (C12 execution document, Interfaces "Engine custody"; W13: custody retired): null, or the
// refusal the setup fails with (a host that does not hold the configured binary, or a bounded wait's)
export type LaunchGate = () => Promise<{ reason: string; message: string } | null>;

export type Emit = <N extends EventName>(name: N, payload: EventPayload<N>) => boolean;
export type HostEvents = <N extends EventName>(name: N, listener: (payload: EventPayload<N>) => void) => () => void;

export interface SessionServiceDeps {
  releaseEnd?(target: { session: string; cwd: string | null }): void; // MAWS #974: an archive or a delete ends sminos's release of the session (release-end.ts): its engine session id and directory
  index: { sessions: SessionStore; projects: Pick<ProjectStore, 'list'>; sideThreads?: SideThreadStore }; // E3: sideThreads
  // ready: the engine host answers (E10: streams, or has crashed); onReady: each later time it streams again (E10: the
  // start-time recovery deferred while `engine.sessions` could not be answered runs then); need: a command waits on
  // `ready` (P5: `mawsd` wakes a parked engine host for it; absent, the host is never parked)
  // P5 O7 M9: `capabilities`, what the engine host's welcome lists now (null while none is connected); absent, the host is
  // read as one that lists nothing this build added
  host: { dispatch: HostDispatch; onEvent: HostEvents; ready?: () => Promise<void>; onReady?: (listener: () => void) => () => void; need?: () => void; capabilities?: () => readonly string[] | null };
  git: GitRun;
  worktrees: WorktreeService;
  intents: IntentStore & { load(): Promise<void> };
  bootstraps: BootstrapNotes;
  userData: string; // <userData>/sessions/deletions/ lives here
  chatFolders: string; // the folder the chats in no project get theirs in (chat-folders.ts' chatFoldersParent)
  env: NodeJS.ProcessEnv | Promise<NodeJS.ProcessEnv>; // the environment the engine receives (C3's login-shell capture)
  emit: Emit;
  trash: (path: string) => Promise<void>;
  checkTrash?(): Promise<void>;
  port: Pick<ClientPort, 'reveal'>; // the client port (OX4): `session.revealPath` shows a place in Finder
  replay?: ReplaySeam | null; // the e2e seam (MAWS_E2E_REPLAY_FIXTURES)
  folders?: () => Pick<FolderBindings, 'again' | 'forLaunch'> | null; // RW9 F6: the folders opened from another machine
  settings?: () => C10Settings;
  userDefaults?: () => Promise<UserEngineDefaults>; // W3: the user's own settings.json (read only); absent, none
  launchGate?: LaunchGate; // C12: consulted when a setup or a resume begins; absent, every launch may go
  // E13 (the in-app browser spec of 2026-10-08): the session's cua socket, listening from this call on, for its launch's
  // CUA_BROWSER_BACKENDS; absent or null, the launch carries none
  browserBackend?: (appSessionId: AppSessionId) => string | null;
  // P2-C (2026-10-09): the owner channel's launch decision (src/services/owner/launch.ts), consulted before every launch but
  // the trust bootstrap's; absent, launches carry no contract, flag or advertisement
  ownerChannel?: OwnerChannelLaunches;
  takeOver?: Pick<TakeOverDeps, 'signal' | 'runStop' | 'waitMs' | 'pollMs' | 'processes'>; // W7: the tests' seams (P4 W2-A: `processes`)
  // P2-A (X16): where the service publishes each session's acquisition memory (main's read model, so the digest's
  // availability follows it); absent, nothing is published
  acquisitions?: { observeAcquisition(appSessionId: AppSessionId, memory: AcquisitionMemory): void };
  released?(appSessionId: AppSessionId): boolean; // RW10 G2: its last process ended by MAWS's own release (the digest's `released`)
  timing?: { watchdogMs?: number; stopWaitMs?: number; exitWaitMs?: number /* P2-A */ };
  now?: () => string;
  log?: (message: string) => void;
  shellAnswered?: () => boolean; // whether `env` is the login shell's own yet; absent, it is
  systemRoot?: string; // P5 O7 M9: the tests' seam, the file-system root the machine's managed settings are read beneath
  // the UX wave (U9, M2): whether the machine's ceiling refuses a session started from another machine in `mode`, read
  // where a fork from another machine is allocated (mawsd: its endpoint's policy); absent, every such fork is refused
  aboveCeiling?: (mode: string) => boolean;
  // Ticket 851 (docs/doperpowers/plans/2026-11-24-prestart-engine.md, D9, R4-7): the spine root's owner id, under which its
  // prestarts are asked of the engine host; absent, the spine prestarts nothing (the switches off, or no root's owner).
  // M3's review (Decision Log 13): `link`, the engine host connection a prestart is sent on now (its welcome), null while
  // it is not ready: a generation is withdrawn only on the connection that gave it, and nothing is sent while none is
  // ready (the link would hold it for a successor); `browserSocketPath`, the session's cua socket path, looked up with
  // nothing set up (the launch's own `browserBackend` sets it up)
  prestart?: { owner: string; link(): object | null; browserSocketPath(appSessionId: AppSessionId): string | null };
  // The question sheet's C5 (§R): the sheet's facts a launch is made from (Setup's `sheet`); absent, no sheet service
  sheet?: Setup['sheet'];
}

export const WATCHDOG_MS = 150_000; // a launch with no status for this long fails (C3's own initialize deadline is 120 s, and 30 s for an engine that writes nothing at all)
export const STOP_WAIT_MS = 10_000; // a bootstrap stop answered { exited: false } waits this long for the exit
export const EXIT_WAIT_MS = 15_000; // P2-A: an acquisition waits this long for a process still exiting (the stop ladder's 7 s with margin)

// A refusal the engine host answered (`{ ok: false }`), thrown with its code and message.
export class HostError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'HostError';
  }
}

export async function hostCall<N extends CommandName>(dispatch: HostDispatch, name: N, input: CommandInput<N>): Promise<CommandOutput<N>> {
  const result = await dispatch('engine-host', name, input);
  if (!result.ok) throw new HostError(result.error.code, result.error.message);
  return result.value as CommandOutput<N>;
}

// C3's documented answer for an id with neither a reservation nor a store file.
export function isUnknownSession(error: unknown): boolean {
  return error instanceof HostError && /^unknown session /.test(error.message);
}

// The live reservation under an app id: a process-table entry whose process the OS has not reported exited.
export async function reservationOf(dispatch: HostDispatch, appSessionId: AppSessionId): Promise<EngineSessionStatus | null> {
  const table = await hostCall(dispatch, 'engine.sessions', undefined);
  return table.find((s) => s.appSessionId === appSessionId && s.process !== 'exited') ?? null;
}

export async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

export async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

export async function realOrSelf(path: string): Promise<string> {
  try {
    return normalizePath(await realpath(path));
  } catch {
    return normalizePath(path);
  }
}

// The transcript a launch in `cwd` pinned to `sessionId` writes: `<projects>/<slug of the realpath>/<id>.jsonl`, under
// the config home of the engine's own environment.
export async function transcriptPathOf(env: NodeJS.ProcessEnv, cwd: string, sessionId: SessionId): Promise<string> {
  return join(resolveStorePaths(env).projects, slugOf(await realOrSelf(cwd)), `${sessionId}.jsonl`);
}

export function emptyProgress(): SetupIntent['progress'] {
  return { engineSessionId: null, worktree: null, trustRecorded: false, bootstrap: null, launch: null, send: null, lastFailure: null };
}
