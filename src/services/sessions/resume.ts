// A record's resume (C10 execution document, Interfaces "Session service", Resume): the trust bootstrap under an id of
// its own when the owner accepted trust for a key the engine has not recorded, the disk-to-live handoff, C3's launch
// with `--resume`, a rewind the previous launch may have lost repeated at `ready` (P5 O3-D M4, rewind-note.ts), and the
// message sent after it. Nothing rolls back: the record is the conversation's. A failure
// hands the message back (`onFailed`; the renderer returns it to the editor), except C3's `relay_unreachable`, whose
// card's continuation still sends it.
// Board ticket 421 (docs/doperpowers/plans/2026-11-23-tool-choice.md, D1 and D8): the resume launches under the
// record's own set of MAWS's tools, answered once (served-set.ts) before the bootstrap; a host that cannot serve it
// refuses it.
import type { SessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { FirstMessage } from '@shared/sessions/intent';
import type { SetupEvent, SetupResources } from '@shared/sessions/setup';
import type { StartOptions } from '@shared/ipc/schema/session';
import { hostCall, pathExists, transcriptPathOf } from './context';
import { holderAuthority, type PausedHolder } from './holders';
import { LaunchWatch, type LaunchEnd } from './launch-watch';
import { resumeLaunchSpec, resumeRouteOf } from './launch-mapping'; // P5 O7 M9: resumeRouteOf
import { launchOnHost } from './machine-route'; // P5 O7 M9
import { passLaunchGate, runBootstrap, writeSpawnerProof } from './setup'; // C12: passLaunchGate; P5 O12 M11: writeSpawnerProof
import { exitFailure, heldOutcome, HeldFailure, launchCeiling, messageOf, RelayFailure, SetupFailure, setupEvent, stopQuietly, takeReplay, WatchdogFailure, type Setup } from './setup-steps';
import { startedIn, startFolder } from './start-folder'; // RW9 F6
import { trustStateOf } from './trust';
import { ownerChannelLaunch, ownerChannelLaunched } from '../owner/launch'; // P2-C (2026-10-09)
import { launchScopeOf } from './artifact-scope'; // P2-E1
import { resumeSheetLaunch, wantedOf } from './served-set'; // board ticket 421; the question sheet's C5, C7 and C8: the set, the override and the home

export const PAUSED_READY_MS = 15_000; // W14: a resume over a paused terminal CLI is ready within this, or rolled back

// C3 corrective: the host's code for an engine that wrote nothing before its first-output bound, and what the retry says
const NO_OUTPUT = 'no_output';
export const RETRY_REASON = 'The engine gave no output for 30 s.';
export const RETRY_DETAIL = 'No output from the engine for 30 s · trying once more';

/**
 * RW9 F6: a chat that was started and never got a message: its engine was ready and ended before one came. The engine
 * writes a transcript with the first message, so there is none to `--resume`, which would fail for good; it starts anew
 * under the id it has.
 */
async function isBlank(s: Setup, record: SessionRecord): Promise<boolean> {
  if (record.engineSessionId === null || s.sessions.summaryOf(record.appId) !== null) return false;
  return !(await pathExists(await transcriptPathOf(s.env, record.directory, record.engineSessionId)));
}

export async function runResume(
  s: Setup,
  record: SessionRecord,
  input: { decision: 'accepted' | 'declined' | null; options: StartOptions; message: FirstMessage | null; onSent: () => void; onFailed: () => void; paused?: PausedHolder; onLaunched?: () => void /* MAWS #974: each process launched */ },
): Promise<void> {
  const appSessionId = record.appId;
  let watch: LaunchWatch | null = null;
  let launched = false;
  try {
    await passLaunchGate(s); // C12: the gate refuses before the trust bootstrap and the handover
    // board ticket 421 (D1, D8): the record's own set, answered once; a host that cannot serve it refuses the resume here,
    // before the bootstrap and the handover. The question sheet's C5 (F5): a record whose sheet holds anything is served
    // with the engine's question tool for this launch, its stored set unchanged; F4: and its launch names the sminos home.
    // C8 (N22): a predecessor's launch names none, whatever its set
    const wanted = wantedOf(s.sessions, record);
    const served = await resumeSheetLaunch(s, wanted, record.engineSessionId);
    if ('refused' in served) throw new SetupFailure('launching', served.refused);
    const { sminosHome } = served;
    const trust = await trustStateOf(record.directory, { git: s.git, env: s.env });
    const attestation = input.decision === 'accepted' ? { accepted: true as const, directory: trust.trustKey } : null;
    const route = resumeRouteOf(record, input.options, s.settings()); // P5 O7 M9: `route` before `routed`
    const blank = await isBlank(s, record); // RW9 F6
    const within = await startFolder(s, blank ? (await startedIn(s, record)) ?? undefined : undefined, false);
    if (input.decision === 'accepted' && !trust.isHome && !trust.trusted) {
      // under a bootstrap id of its own, never the record's (whose statuses C4 would apply to the conversation)
      await runBootstrap(s, appSessionId, {
        cwd: record.directory,
        additionalDirectories: record.additionalDirectories,
        ...route,
        trustKey: trust.trustKey,
        ...(within.enter !== undefined && { enter: within.enter }),
        note: { put: (bootstrapId, at) => s.bootstraps.put({ bootstrapId, appSessionId, at }), clear: (bootstrapId) => s.bootstraps.remove(bootstrapId) },
      });
      // the bootstrap took seconds: a terminal or a job that resumed the conversation meanwhile is found before MAWS
      // becomes its second writer (the guards' read is that old)
      const verdict = await holderAuthority({ dispatch: s.dispatch, sessions: s.sessions }, { engineSessionId: record.engineSessionId, appSessionId }, input.paused);
      if (verdict.live === 'foreign') throw HeldFailure.holding(verdict.holder);
      if (verdict.live === 'self') throw new SetupFailure('launching', 'the session is already running in MAWS');
    }
    if (input.paused) {
      const verdict = await holderAuthority({ dispatch: s.dispatch, sessions: s.sessions }, { engineSessionId: record.engineSessionId, appSessionId }, input.paused);
      if (verdict.live !== 'none' || !(await input.paused.isPaused())) throw new SetupFailure('launching', 'The paused holder changed or another process holds this session.');
    }
    setupEvent(s, appSessionId, 'launching', 'Starting');
    // disk-to-live: C4's follower fed the exited session's tab from its transcript; C3's stream takes over
    if (record.engineSessionId !== null) {
      await hostCall(s.dispatch, 'fs.unfollow', { appSessionId, agentId: null }).catch((error: unknown) => {
        throw new SetupFailure('launching', `could not hand the transcript over to the live session: ${messageOf(error)}`);
      });
    }
    const fixture = takeReplay(s, 'launching');
    // P2-C start (2026-10-09): the owner channel's decision for this launch, over the session's own transcript
    // P5 O12 M11: the record's spawner, as at its start; the bootstrap above named none
    const proofFile = s.spawnerProofs.pathOf(appSessionId);
    const ceiling = launchCeiling(s, appSessionId, record.launchedBy); // observation set 4's review
    const decided = await ownerChannelLaunch(s, resumeLaunchSpec(record, input.options, { trust: attestation, replay: fixture?.path ?? null, browserBackend: s.browserBackend(appSessionId), proofFile, mawsTools: served.set /* board ticket 421 */, ceiling, sminosHome /* the question sheet's C5 */, blank, enter: within.enter /* RW9 F6 */ }, s.settings()), { kind: 'resume', transcriptOf: appSessionId });
    let spec = decided.spec;
    // P2-C end
    let end: LaunchEnd;
    let previousLaunchId: string | null = null;
    const scope = launchScopeOf(s.sessions, record.lineage); // P2-E1: a side thread's ancestors' artifacts, resolved at every resume
    for (;;) {
      await writeSpawnerProof(s, appSessionId, record.launchedBy); // P5 O12 M11: from the record, before each launch that names it
      // MAWS #974: the holder read again at each launch itself, the last await before it behind (the no-output retry's
      // too): a terminal's `claude --resume` (the person's, or one racing a start for the same held message) found since
      // the guards' read is never joined by a second process; a paused holder's resume is checked under its own rule
      if (input.paused === undefined) {
        const verdict = await holderAuthority({ dispatch: s.dispatch, sessions: s.sessions }, { engineSessionId: record.engineSessionId, appSessionId });
        if (verdict.live === 'foreign') throw HeldFailure.holding(verdict.holder);
        if (verdict.live === 'self' && previousLaunchId === null) throw new SetupFailure('launching', 'the session is already running in MAWS');
      }
      await within.stands('launching'); // RW9 F6
      watch = new LaunchWatch(s, appSessionId, previousLaunchId, input.paused ? PAUSED_READY_MS : undefined);
      const answer = await launchOnHost(s, 'launching', { spec, ...scope }); // P5 O7 M9
      if (answer.status === 'relay_unreachable') throw new RelayFailure(answer.health);
      if (answer.status === 'refused') throw new SetupFailure('launching', `${answer.reason}: ${answer.message}`);
      launched = true;
      // the question sheet's C7: the first launch MAWS makes of a session found on disk fixes its set, as a new session's does
      if (wanted.kind === 'new') s.sessions.fixMawsTools(appSessionId, served.set);
      input.onLaunched?.(); // MAWS #974: the held reader counts each process its start launched, a retry's too
      previousLaunchId = answer.session.launchId;
      ownerChannelLaunched(s, decided.record, { launchId: answer.session.launchId, at: s.now(), launchedAt: answer.session.launchedAt /* U2b */ }); // P2-C (2026-10-09)
      end = await watch.untilReady();
      // C3 corrective: an engine that wrote nothing at all (`init_failed { no_output }`) touched nothing of the session,
      // so the resume launches once more, visibly (the host journals the retry's reconnect rows and a notice); never
      // chained, and the retry's own failure is told as any other
      if (end.kind !== 'exited' || spec.retry !== undefined || !end.codes.includes(NO_OUTPUT)) break;
      watch.dispose();
      watch = null;
      setupEvent(s, appSessionId, 'launching', RETRY_DETAIL);
      spec = { ...spec, retry: { attempt: 2, maxAttempts: 2, reason: RETRY_REASON } };
    }
    if (end.kind === 'timeout') throw new WatchdogFailure();
    if (end.kind === 'exited') throw exitFailure(end.errors);
    if (within.enter === undefined) await within.stands('launching'); // RW9 F6
    if (!s.beforeWake) await s.rewinds.replay(appSessionId, previousLaunchId!); // P5 O3-D M4 (D18): a rewind the last launch may have lost, before any input
    let firstTurn: 'sent' | 'queued' | 'none' = 'none';
    if (input.message !== null) {
      // P5 O3-D M4: a later act, through the note's act, so a queued answer or a rewind forwarded meanwhile keeps the note
      const sent = await s.rewinds.act('session.send', { appSessionId, content: input.message.content });
      input.onSent();
      firstTurn = sent.disposition;
    }
    const engineSessionId = end.status.engineSessionId ?? record.engineSessionId ?? spec.sessionId;
    setupEvent(s, appSessionId, 'ready', null, { kind: 'ready', engineSessionId: engineSessionId as SessionId, firstTurn });
  } catch (error) {
    if (!(error instanceof SetupFailure) && !(error instanceof RelayFailure) && !(error instanceof HeldFailure)) s.log(`resume of ${appSessionId} failed: ${messageOf(error)}`);
    // a process this resume launched (still starting, or ready with its message refused) stops before the failure is told
    if (launched) await stopQuietly(s, appSessionId);
    const transcript = record.engineSessionId !== null && (await pathExists(await transcriptPathOf(s.env, record.directory, record.engineSessionId)));
    const resources: SetupResources = { worktree: null, record: 'kept', transcript: transcript ? 'kept' : 'none' };
    const outcome: SetupEvent['outcome'] =
      error instanceof RelayFailure ? { kind: 'relay_unreachable', health: error.health } : error instanceof HeldFailure ? await heldOutcome(s, error) : { kind: 'error', message: messageOf(error), resources };
    if (outcome.kind !== 'relay_unreachable') input.onFailed();
    setupEvent(s, appSessionId, 'failed', null, outcome);
  } finally {
    watch?.dispose();
  }
}
