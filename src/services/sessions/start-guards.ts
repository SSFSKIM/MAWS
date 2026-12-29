// The start guards (C10 execution document, Interfaces "Session service", the setup's `guarding` row and Resume): what
// a `session.start` answers before anything is created. For an intent: the options and message persisted first, the
// trust decision re-bound to the key, the rules (rejections hand the message back), then the card outcomes
// (`needs_trust`, the relay pre-check), then the pin; for a record: `archived`, `already_live`, `held` from a fresh
// holder read, `missing_directory`, `needs_trust`. A guard that passes answers the run the service starts.
import { randomUUID } from 'node:crypto';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import { isGatewayModel } from '@shared/sessions/models';
import { readRoute, type Route } from '@shared/engine/route'; // P5 O7 M9
import { profileSettings } from '@shared/engine/launch-profile'; // P5 O7 M9
import type { FirstMessage, SetupIntent } from '@shared/sessions/intent';
import type { StartOutcome } from '@shared/sessions/setup';
import type { TrustState } from '@shared/sessions/trust';
import type { StartOptions } from '@shared/ipc/schema/session';
import type { StandingFolder } from '../folders/bindings'; // RW9 F6
import { attachCommand } from '@shared/sessions/attach';
import { hostCall, isDirectory, pathExists, realOrSelf, reservationOf, transcriptPathOf } from './context';
import { holderAuthority, type PausedHolder } from './holders';
import { checkAdditionalDirectories, checkLocation, retainedMatches, sessionDirectoryOf, trustDirectoryOf } from './intent-rules';
import { runResume } from './resume';
import { runIntentSetup } from './setup';
import { resumeRouteOf } from './launch-mapping'; // P5 O7 M9
import { guardMachineRoute, newWorktreeSettings, relayHealthOf, type SettingsSite } from './machine-route'; // P5 O7 M9
import type { Setup } from './setup-steps';
import { trustStateOf } from './trust';
import { awaitedChatFolder } from '@shared/machine/chat-folder';
import { ChatFolderRefused, makeChatFolder, mayTrustUnasked, type MadeFolder } from './chat-folders';

export type Guarded = [StartOutcome, (() => Promise<void>) | null];
type Rejection = Extract<StartOutcome, { status: 'invalid' | 'missing_directory' | 'refused' }>;

// What an intent's guards write through (the service's intent writes, its bootstrap forgetting).
export interface GuardContext {
  putIntent(intent: SetupIntent): Promise<SetupIntent>;
  rejectIntent<T extends StartOutcome | null>(appSessionId: AppSessionId, outcome: T): Promise<T>;
  bindTrust(intent: SetupIntent, locationChanged: boolean, decision: SetupIntent['trust'] | undefined): Promise<SetupIntent>;
  forgetQuietly(appSessionId: AppSessionId): Promise<boolean>;
  adopting?(appSessionId: AppSessionId): boolean; // ticket 851: whether this spine asked a prestart for the intent (taken once)
}

export async function guardIntentStart(s: Setup, ctx: GuardContext, intentIn: SetupIntent, args: { message: FirstMessage | null; options: StartOptions; within?: StandingFolder }): Promise<Guarded> {
  const appSessionId = intentIn.appSessionId;
  // P3-H (Decision Log 88): a start that must run no turn, refused before anything is written while a message would go
  if (args.options.requireEmptyMessage && (args.message !== null || intentIn.message !== null)) return [pendingMessageRefusal(appSessionId), null];
  // the options and the message first, persisted and published (C7's gate closes on the published message); the
  // decision is re-bound to the key the location answers to now
  let intent: SetupIntent = { ...intentIn, updatedAt: s.now() };
  // P5 O7 M9: the option's route, `route` before an older caller's `gateway`; a machine route keeps the legacy field
  if (args.options.route !== undefined) intent = { ...intent, route: args.options.route, ...(args.options.route !== 'machine' && { gateway: args.options.route }) };
  else if (args.options.gateway !== undefined) intent = { ...intent, gateway: args.options.gateway, ...(intent.route !== undefined && { route: args.options.gateway }) };
  if (args.message !== null) intent = { ...intent, message: args.message };
  intent = await ctx.bindTrust(intent, true, args.options.trust);
  intent = await ctx.putIntent(intent);

  const verdict = await judgeIntent(s, intent, { startAnyway: args.options.startAnyway === true, relay: 'probe' });
  if (verdict.kind === 'rejected') return [await ctx.rejectIntent(appSessionId, verdict.outcome), null];
  if (verdict.kind === 'card') return [verdict.outcome, null];
  const { route, directFallback } = verdict;
  // a chat in no project: its folder, made once nothing else would stop the start, and its location from here on, so a
  // retry goes back to it; trusted without a question here alone, in the start that made it (chat-folders.ts)
  let madeFolder: MadeFolder | undefined;
  if (verdict.ownFolder) {
    // made for a first message alone: a start with none (a surface's own Start) has nothing for a folder to hold
    if (intent.message === null) return [{ status: 'invalid', appSessionId, field: 'location', message: 'This chat starts with its first message' }, null];
    let made: MadeFolder;
    try {
      made = await makeChatFolder(s.chatFolders);
    } catch (error) {
      if (!(error instanceof ChatFolderRefused)) throw error;
      return [await ctx.rejectIntent(appSessionId, { status: 'invalid', appSessionId, field: 'location', message: error.message }), null];
    }
    const declined = intent.trust === 'declined';
    intent = await ctx.putIntent({ ...intent, location: { kind: 'directory', path: made.path }, trust: 'unanswered', trustKey: null, progress: { ...intent.progress, trustRecorded: false }, updatedAt: s.now() });
    const trust = await trustStateOf(made.path, { git: s.git, env: s.env });
    if (!trust.trusted) {
      if (declined || !(await mayTrustUnasked(made, await realOrSelf(made.path), trust))) return [{ status: 'needs_trust', appSessionId, trust }, null];
      madeFolder = made;
    }
  }

  // guards passed: the pin is minted once and kept across retries; a bootstrap an interrupted attempt left goes
  let progress = intent.progress.lastFailure === null ? intent.progress : { ...intent.progress, lastFailure: null }; // a new attempt
  if (progress.engineSessionId === null) progress = { ...progress, engineSessionId: randomUUID() as NonNullable<typeof progress.engineSessionId> };
  if (progress.bootstrap !== null && (await ctx.forgetQuietly(progress.bootstrap.appSessionId))) progress = { ...progress, bootstrap: null };
  if (progress !== intent.progress) await ctx.putIntent({ ...intent, progress, updatedAt: s.now() });
  // ticket 851 (D4): an intent whose prestart this spine asked offers the host its engine
  const adopt = ctx.adopting?.(appSessionId) === true;
  return [{ status: 'starting', appSessionId }, () => runIntentSetup(s, appSessionId, { route, directFallback, ...(adopt && { adopt }), ...(madeFolder !== undefined && { madeFolder }), ...(args.within !== undefined && { within: args.within }) })];
}

// What an intent's start guards answer of the intent as the start has written it, writing nothing: a rule's rejection
// (the start hands the message back), a card (`needs_trust`, the relay's), or the route the attempt runs on.
// Ticket 851 (docs/doperpowers/plans/2026-11-24-prestart-engine.md, D8): the prestart asks the same with `relay:
// 'cached'`: the relay's last health is read, never a fresh probe; one known down is the relay's card, with no fallback
// to the direct route, and a cold cache (no fresh check) judges nothing.
export type IntentVerdict = { kind: 'rejected'; outcome: Rejection } | { kind: 'card'; outcome: StartOutcome } | { kind: 'passed'; route: Route; directFallback: boolean; ownFolder: boolean /* a chat in no project whose folder is made next, its trust not judged yet */ };

export async function judgeIntent(s: Setup, intent: SetupIntent, opts: { startAnyway: boolean; relay: 'probe' | 'cached' }): Promise<IntentVerdict> {
  const appSessionId = intent.appSessionId;
  const reject = (outcome: Rejection): IntentVerdict => ({ kind: 'rejected', outcome });
  const ownFolder = intent.elsewhere === undefined /* RW9 F1: it starts on another machine, which checkLocation says */ && intent.kind === 'create' && intent.projectId === null && intent.location?.kind === 'directory' && intent.location.path === awaitedChatFolder(s.chatFolders);
  const verdict = ownFolder ? { ok: true as const } : await checkLocation(s, intent, { forStart: true });
  if (!verdict.ok) {
    return reject(verdict.kind === 'invalid' ? { status: 'invalid', appSessionId, field: verdict.field, message: verdict.message } : { status: 'missing_directory', appSessionId, directory: verdict.directory });
  }
  const location = intent.location!; // checkLocation refuses a New chat with no project chosen
  const dirs = await checkAdditionalDirectories(intent, await sessionDirectoryOf(s, location));
  if (!dirs.ok && dirs.kind === 'invalid') return reject({ status: 'invalid', appSessionId, field: dirs.field, message: dirs.message });
  if (intent.kind === 'fork') {
    // E3: a side thread forks a parent with a turn running, which is the moment it exists for (Design §3)
    const refusal = intent.lineage?.kind === 'side-thread' ? await sideThreadRefusal(s, intent.source!.appSessionId) : await forkRefusal(s, intent.source!.appSessionId);
    if (refusal !== null) return reject({ status: 'refused', appSessionId, ...refusal });
  }
  // a relay alias on the direct route (C7's model chip, or a Direct default route, can leave one): refused before any
  // card, since the launch would fail on the failure card; the page answers `field: 'model'` with pickDirectModel
  let route = readRoute(intent); // P5 O7 M9
  if (route === 'direct' && intent.model !== null && isGatewayModel(intent.model)) {
    return reject({ status: 'invalid', appSessionId, field: 'model', message: directRouteRefusal(intent.model) });
  }
  // P5 O7 M9 (machine-route.ts): the machine route's refusals (an older host that would change the inference, a gateway
  // model it would not reach ClaudeUsage with) here, its advisory relay sheet with the other cards below
  // a new worktree not made yet is resolved by the project settings its branch tracks; one an earlier attempt made and
  // kept (a retry checkLocation accepted), where it stands
  const projected = location.kind === 'newWorktree' && !(await retainedMatches(s, intent));
  const site: SettingsSite = projected ? await newWorktreeSettings(s, location) : { cwd: await sessionDirectoryOf(s, location) };
  const machine = route === 'machine' ? await guardMachineRoute(s, { site, model: intent.model, flagEnv: launchProfileEnv(s), startAnyway: opts.startAnyway, relay: opts.relay }) : null;
  if (machine !== null && 'refused' in machine) return reject({ status: 'invalid', appSessionId, ...machine.refused });

  // the card outcomes: the message stays with the intent until the card's continuation, a release or the handoff
  const trust = ownFolder ? null : await trustStateOf(trustDirectoryOf(location), { git: s.git, env: s.env });
  if (trust !== null && !trust.trusted && intent.trust === 'unanswered') return { kind: 'card', outcome: { status: 'needs_trust', appSessionId, trust } };
  if (machine !== null) return { kind: 'card', outcome: { status: 'relay_unreachable', appSessionId, health: machine.relay } };
  let directFallback = false;
  if (route === 'gateway') {
    const health = await relayHealthOf(s, opts.relay); // ticket 851 (the xhigh panel, scalpel-3 finding 5): the prestart's never probes
    if (health !== null && !health.ok) { // null: the prestart's cold cache, which judges nothing (Send's probe does)
      if (opts.relay === 'probe' && s.settings().gateway.relayUnreachable === 'direct' && !isGatewayModel(intent.model ?? '')) {
        route = 'direct';
        directFallback = true;
      } else {
        return { kind: 'card', outcome: { status: 'relay_unreachable', appSessionId, health } };
      }
    }
  }
  return { kind: 'passed', route, directFallback, ownFolder };
}

// P3-H (P3 Decision Log 88): a `requireEmptyMessage` start meeting a first message, in the request or retained (an
// intent's, or a resume's behind a card): refused through the existing outcome, the message left untouched, so the
// owner sends or discards it in the session itself.
export const PENDING_MESSAGE_REFUSAL = 'A prompt is waiting in this session · open it to send or discard the prompt first';
const pendingMessageRefusal = (appSessionId: AppSessionId): StartOutcome => ({ status: 'refused', appSessionId, reason: 'busy', message: PENDING_MESSAGE_REFUSAL });

export const directRouteRefusal = (model: string) =>
  `${model} is a gateway model, which the Direct route cannot serve · choose a Claude model, or start on the gateway`;

// A fork is refused for a source that is gone, has no engine conversation yet, or has a turn open in MAWS (a copy taken
// mid-turn would hold a half-written turn).
export async function forkRefusal(s: Setup, sourceId: AppSessionId): Promise<{ reason: 'no_engine_session' | 'busy' | 'unknown_session'; message: string } | null> {
  const refusal = await sideThreadRefusal(s, sourceId);
  if (refusal !== null) return refusal;
  const live = await reservationOf(s.dispatch, sourceId);
  if (live !== null && live.turn !== null) return { reason: 'busy', message: 'the session has a turn running; fork it once the turn ends' };
  return null;
}

// E3 (Design §3): a side thread's guard is the fork's without the turn: the engine forks a parent mid-turn (M0's verdict
// (a), the engine copying up to its last flushed record), and the comment carries its own context. P3-F L242: a pinned
// engine id is not yet a conversation: a blank chat (a no-message Start) has no transcript for `--resume <pin>
// --fork-session` to copy, a launch that fails only after the start answered `starting` (and a comment card would read
// it sent), so the transcript must exist, where the index found it or where a launch in the record's directory writes it.
const NO_CONVERSATION = 'the session has no engine conversation to fork yet';
export async function sideThreadRefusal(s: Pick<Setup, 'sessions' | 'env'>, sourceId: AppSessionId): Promise<{ reason: 'no_engine_session' | 'unknown_session'; message: string } | null> {
  const source = s.sessions.get(sourceId);
  if (source === null) return { reason: 'unknown_session', message: `no session ${sourceId}` };
  if (source.engineSessionId === null) return { reason: 'no_engine_session', message: NO_CONVERSATION };
  const known = s.sessions.summaryOf(sourceId)?.transcriptPath;
  const transcript = (known !== undefined && (await pathExists(known))) || (await pathExists(await transcriptPathOf(s.env, source.directory, source.engineSessionId)));
  return transcript ? null : { reason: 'no_engine_session', message: NO_CONVERSATION };
}

export async function guardResumeStart(s: Setup, record: SessionRecord, args: { message: FirstMessage | null; options: StartOptions; onLaunched?: () => void /* MAWS #974 */ }, resumeMessages: Map<string, FirstMessage>, paused?: PausedHolder): Promise<Guarded> {
  const appSessionId = record.appId;
  // P3-H (Decision Log 88): as an intent's, refused leaving a retained message where it is
  if (args.options.requireEmptyMessage && (args.message !== null || resumeMessages.has(appSessionId))) return [pendingMessageRefusal(appSessionId), null];
  if (args.message !== null) resumeMessages.set(appSessionId, args.message);
  const handBack = (outcome: StartOutcome): [StartOutcome, null] => {
    resumeMessages.delete(appSessionId);
    return [outcome, null];
  };
  if (record.archived) return handBack({ status: 'archived', appSessionId });
  const verdict = await holderAuthority({ dispatch: s.dispatch, sessions: s.sessions }, { engineSessionId: record.engineSessionId, appSessionId }, paused);
  if (verdict.live === 'self') return handBack({ status: 'already_live', appSessionId });
  if (verdict.live === 'foreign') return handBack({ status: 'held', appSessionId, holder: verdict.holder, attach: await attachOf(s, verdict.holder) });
  if (!(await isDirectory(record.directory))) return handBack({ status: 'missing_directory', appSessionId, directory: record.directory });
  // P5 O7 M9: a resume on the machine route is held to the same refusals and sheet as an intent's start (machine-route.ts)
  // the resume's requested model, as its launch maps it (launch-mapping.ts): the option's, else the record's
  const model = 'model' in args.options ? (args.options.model ?? null) : record.model.requested;
  const machine = resumeRouteOf(record, args.options, s.settings()).route === 'machine' ? await guardMachineRoute(s, { site: { cwd: record.directory }, model, flagEnv: launchProfileEnv(s), startAnyway: args.options.startAnyway === true }) : null;
  if (machine !== null && 'refused' in machine) return handBack({ status: 'invalid', appSessionId, ...machine.refused });
  const decision = args.options.trust === 'accepted' || args.options.trust === 'declined' ? args.options.trust : null;
  if (decision === null) {
    const trust: TrustState = await trustStateOf(record.directory, { git: s.git, env: s.env });
    if (!trust.trusted) return [{ status: 'needs_trust', appSessionId, trust }, null];
  }
  if (machine !== null) return [{ status: 'relay_unreachable', appSessionId, health: machine.relay }, null];
  const message = resumeMessages.get(appSessionId) ?? null;
  // the retained message goes once it is C3's (sent) or handed back (a failure other than C3's relay answer)
  const drop = () => resumeMessages.delete(appSessionId);
  const run = () => runResume(s, record, { decision, options: args.options, message, onSent: drop, onFailed: drop, paused, ...(args.onLaunched && { onLaunched: args.onLaunched }) });
  return [{ status: 'starting', appSessionId }, run];
}

async function attachOf(s: Setup, holder: SessionRecord['holder']): Promise<{ jobId: string; command: string } | null> {
  if (holder.kind !== 'background_job' || holder.jobId === null) return null;
  const binary = await hostCall(s.dispatch, 'engine.binaryInfo', undefined);
  return { jobId: holder.jobId, command: attachCommand(binary.path, holder.jobId) };
}

// P5 O7 M9: the `--settings` env a launch's profile passes, which the machine route's base URL is resolved under
function launchProfileEnv(s: Setup): unknown {
  return profileSettings(s.settings().engine.launchProfile).env;
}
