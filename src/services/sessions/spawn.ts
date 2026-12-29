// P5 O7 M4 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, §O's `session.spawn`): a spawn from another device,
// composed on this machine from what the renderer does for a New chat: `session.create` with the project whose directory
// is the checkout and the location (the checkout, or a new worktree on a new branch of its name from HEAD),
// `session.intent.patch` with the model, effort and mode as sent, and `session.start` with the brief as the first
// message, all on the machine's own settings (the route and the launch profile `create` and `start` read). It answers
// once the start is `launching` (the record exists), with the requester written as `launchedBy` from the claim
// `machine.op` hands the handler. `create` waits on the service's boot, which wakes a parked engine host as a need
// (PR #411); nothing here loads anything on an event.
// 2026-11-06 (the New chat's machine first): `checkout: '~'` (HOME_CHECKOUT, a machine owner's alone: the endpoint's
// guard) is a chat in this machine's home with no project, as a local New chat's "Don't work in a project": its location
// `machineHome`, `os.homedir()`'s realpath read once (`$HOME`, else the account's), the home the trust card's `~` read and
// the folder list read too, and one the home-root rule drops (it drops the account's home beside it: machineHomes); a
// worktree needs a project's checkout.
//
// RW9 F6 (docs/protocol/folder-binding.md, "A chat's start"): `folder`, the word this machine gave for the folder at
// `checkout`: the chat starts in that folder or not at all (./start-folder.ts), a known checkout or not, and nothing is
// registered. `until: 'ready'`, which `folder` implies: answered once the engine is ready or the start taken back, and one
// taken back leaves nothing here but a worktree it couldn't remove. Its first message then comes as any message does, so
// a start and its message are two answers.
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { LaunchedBy } from '@shared/graph/session';
import { PermissionModeSchema } from '@shared/graph/enums';
import { EffortSchema } from '@shared/engine/launch-spec';
import { asTyped } from '@shared/engine/grant';
import type { HandlerContext } from '@shared/ipc/client';
import type { CommandInput, CommandOutput } from '@shared/ipc/schema';
import type { Location, SetupIntentPatch } from '@shared/sessions/intent';
import type { AcquireOutcome, StartOutcome } from '@shared/sessions/setup';
import type { FolderReason } from '@shared/machine/folder-binding';
import { HOME_CHECKOUT } from '@shared/ipc/schema/session';
import { machineHome } from '@shared/machine/machine-home';
import type { ServicesBus } from '@shared/spine/bus';
import type { FolderBindings } from '../folders/bindings';
import { IntentRefused, type SessionService } from './service';
import { untilLaunching } from './until-launching';

type SpawnInput = CommandInput<'session.spawn'>;
type SpawnOutput = CommandOutput<'session.spawn'>;

export interface SpawnDeps {
  recorded(appSessionId: AppSessionId): boolean; // RW9 F6: whether the machine's index has the session
  sessions: Pick<SessionService, 'create' | 'patch' | 'startSession' | 'startEnd' | 'discard'>;
  folders?(): Pick<FolderBindings, 'standing'> | null; // RW9 F6
  // the machine's projects, hidden ones included: a checkout is known when a row's directory is exactly it, as the
  // endpoint's checkout source reads them (src/mawsd/daemon.ts)
  projects(): ReadonlyArray<{ id: string; directory: string }>;
  home?: () => string; // the home a `~` spawn starts in: machineHome (a suite's fake one)
}

// the start guards' location verdicts that mean the named worktree or its branch is already there (intent-rules.ts)
const WORKTREE_EXISTS = new Set(['worktree path exists', 'branch exists']);

const refused = (reason: string): SpawnOutput => ({ status: 'refused', reason });
const folderRefused = (reason: FolderReason): SpawnOutput => ({ status: 'refused', reason, folder: true });

export function registerSpawn(bus: Pick<ServicesBus, 'register' | 'onEmitted'>, deps: SpawnDeps): void {
  bus.register('session.spawn', (input, context) => spawn(bus, deps, input, context));
}

async function spawn(bus: Pick<ServicesBus, 'onEmitted'>, deps: SpawnDeps, input: SpawnInput, context: HandlerContext): Promise<SpawnOutput> {
  const mode = PermissionModeSchema.safeParse(input.permission_mode);
  if (!mode.success) return refused(`permission_mode: ${input.permission_mode} is not a permission mode`);
  const effort = input.effort === undefined ? null : EffortSchema.safeParse(input.effort);
  if (effort !== null && !effort.success) return refused(`effort: ${input.effort} is not an effort level`);
  const home = input.checkout === HOME_CHECKOUT;
  if (home && input.worktree !== undefined) return refused('worktree: a new worktree needs a project’s checkout');
  // RW9 F6: the folder, found as it stands now for the member the endpoint judged
  const standing = async () => {
    const folders = deps.folders?.() ?? null;
    if (input.folder === undefined) return null;
    return folders === null || input.by === undefined ? { refused: 'unreadable' as const } : folders.standing(input.folder, input.checkout, input.by);
  };
  const found = await standing();
  if (found !== null && 'refused' in found) return folderRefused(found.refused);
  const within = found?.folder;
  const known = home ? null : deps.projects().find((row) => row.directory === input.checkout);
  const project = within === undefined ? known : (known ?? null);
  if (project === undefined) return refused('unknown-checkout');

  const location: Location =
    home ? { kind: 'directory', path: (deps.home ?? machineHome)() }
    : input.worktree === undefined ? { kind: 'directory', path: input.checkout }
    : { kind: 'newWorktree', repoRoot: input.checkout, name: input.worktree, branch: { kind: 'new', name: input.worktree, base: 'HEAD' } };
  const { op } = context;
  const launchedBy: LaunchedBy | undefined = op && { member: op.member, device: op.device, opId: op.opId, action: (op.action ?? null) as LaunchedBy['action'] };
  const { appSessionId } = await deps.sessions.create({ projectId: project === null ? null : (project.id as ProjectId), location }, launchedBy && { launchedBy });

  // Until the start hands the intent to its setup, a refusal leaves nothing behind: the intent goes.
  const abandon = async (reason: string): Promise<SpawnOutput> => {
    await deps.sessions.discard(appSessionId);
    return refused(reason);
  };
  const patch: SetupIntentPatch = {
    permissionMode: mode.data,
    ...(input.model !== undefined && { model: input.model }),
    ...(effort !== null && { effort: effort.data }),
  };
  try {
    await deps.sessions.patch(appSessionId, patch);
  } catch (error) {
    if (error instanceof IntentRefused) return abandon(error.message);
    throw error;
  }

  // UX wave U1c (the review round's R3): the display, and so the title, as typed; the brief goes as it came
  const message = input.brief === undefined ? null : { content: input.brief, display: asTyped(input.brief) };
  // P5 O7 M9: the trust card answered on the asking device (an owner's alone, the endpoint's policy) runs the attested
  // bootstrap the local start runs for an accepted card; MAWS writes no trust itself
  const start = { message, options: input.trust === 'accepted' ? { trust: 'accepted' as const } : {} };
  if (within !== undefined || input.until === 'ready') {
    let ended: AcquireOutcome;
    try {
      const starting = deps.sessions.startSession(appSessionId, { ...start, ...(within !== undefined && { within }) });
      const end = deps.sessions.startEnd(appSessionId)!; // in the tick it was started in
      const outcome = await starting;
      if (outcome.status !== 'starting') return abandon(startRefusal(outcome));
      ended = await end;
    } catch (error) {
      if (error instanceof IntentRefused) return abandon(error.message);
      throw error;
    }
    if (ended.status === 'ready') return { status: 'ok', appSessionId };
    // A start that failed with a conversation begun keeps its session (setup.ts' rollback), so it did start; one whose
    // rollback failed says the same of a session that may be gone.
    if (ended.status === 'failed' && ended.resources.record === 'kept' && deps.recorded(appSessionId)) return { status: 'ok', appSessionId };
    // A worktree it couldn't remove stays, with the intent by which this machine's own card resolves it.
    const clean = input.worktree === undefined || (ended.status === 'failed' && (ended.resources.worktree?.state ?? 'removed') === 'removed');
    if (clean) await deps.sessions.discard(appSessionId);
    const now = await standing();
    return now !== null && 'refused' in now ? folderRefused(now.refused) : refused(endReason(ended));
  }

  const launching = untilLaunching((listener) => bus.onEmitted('session.setup', listener), appSessionId); // tapped before the start: its setup's events may precede its answer
  let outcome: StartOutcome;
  try {
    outcome = await deps.sessions.startSession(appSessionId, start);
  } catch (error) {
    launching.cancel();
    if (error instanceof IntentRefused) return abandon(error.message);
    throw error;
  }
  if (outcome.status !== 'starting') {
    launching.cancel();
    return abandon(startRefusal(outcome));
  }
  // A setup that fails before its launch keeps its intent: the failure card on this machine resolves what it left (a
  // retained worktree), and the asker hears the setup's own error.
  const failure = await launching.done;
  return failure === null ? { status: 'ok', appSessionId } : refused(failure);
}

function endReason(end: Exclude<AcquireOutcome, { status: 'ready' }>): string {
  if (end.status === 'failed') return end.message;
  if (end.status === 'held') return 'another process holds the session';
  return startRefusal(end);
}

// What a start's guards answered instead of `starting`, as the spawn's refusal reason.
function startRefusal(outcome: Exclude<StartOutcome, { status: 'starting' }>): string {
  switch (outcome.status) {
    case 'needs_trust':
      return 'untrusted';
    case 'invalid':
      if (outcome.field === 'route') return outcome.message; // P5 O7 M9: route-unsupported, a sentence the asker shows as it is
      return outcome.field === 'location' && WORKTREE_EXISTS.has(outcome.message) ? 'worktree-exists' : `${outcome.field}: ${outcome.message}`;
    case 'missing_directory':
      return `the checkout's directory is missing: ${outcome.directory}`;
    case 'refused':
      return `${outcome.reason}: ${outcome.message}`;
    case 'relay_unreachable':
      return 'the relay is unreachable on this machine';
    default:
      return `the start answered ${outcome.status}`;
  }
}
