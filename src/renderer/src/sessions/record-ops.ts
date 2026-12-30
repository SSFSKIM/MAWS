// What the renderer does with a session's record through main's service (C10 execution document, Actions): archive,
// delete, fork, and the tabs that go with a record that leaves. Each answer is returned for the sheet that asked, and
// every refusal is in words.
import { useEffect, useState } from 'react';
import type { AppSessionId, MessageUuid } from '@shared/graph/ids';
import type { ForeignHolder, SessionRecord } from '@shared/graph/session';
import type { ArchiveOutcome, DeleteOutcome, DeleteShown } from '@shared/ipc/schema/session';
import type { FirstMessage, ForkTarget } from '@shared/sessions/intent';
import type { StartOutcome } from '@shared/sessions/setup';
import type { ResubmitProvider } from '../composer/resubmit-seam';
import { failureWords } from '@shared/ipc/remote-unavailable';
import { undeliveredWhy, wakingWords } from '@shared/sessions/waking'; // RW10 G10
import { ipc } from '../ipc/client';
import { untilKnown } from '../lane-b/late-outcome';
import { isRemoteLaneB } from '../lane-b/remote-session'; // the UX wave, U9
import { askBeforeRemoval } from '../shell/removal';
import { useLayout } from '../stores/layout';
import { useMachines } from '../stores/machines'; // the UX wave, U9
import { toast, useNotices } from '../stores/notices';
import { machineName } from '../stores/org-projects'; // the UX wave, U9
import { useSessions } from '../stores/sessions';
import { firstMessageOf } from './first-message';
import { holderWords } from './holder-words';
import { useSetup } from './store';
import { confirm } from './dialogs'; // W7
import { resumeSession } from './setup-actions'; // W7
import { displayTitle } from './title';
import { terminals } from '../terminal/registry';
import { addressOf, isAddress, machineOf } from '@shared/machine/address';

const fail = (text: string) => toast({ level: 'danger', text, actions: [], dismissible: true });

export const titleOf = (appSessionId: AppSessionId): string => {
  const record = useSessions.getState().records.get(appSessionId);
  return record ? displayTitle(record) : 'this session';
};

// A session on another machine (the UX wave, U9): what this window does to one is noted in the sessions store at once.
export const onAnotherMachine = (appSessionId: AppSessionId): boolean => isAddress(appSessionId) && machineOf(appSessionId) !== ipc.localMachine;

// `session.archive`: archived, or the refusal in words (a foreign holder; under `onlyIfIdle` a session live by now, under
// `unlessWorking` one with work under way, which `live` marks on any machine, so the caller can ask before ending it). A
// service of a build before `unlessWorking` refuses the input: whether anything is under way is then not known.
export async function archiveSession(appSessionId: AppSessionId, opts: { onlyIfIdle?: true; unlessWorking?: true } = {}): Promise<{ archived: true } | { skipped: string; live?: true } | { error: string; live?: true }> {
  const result = await ipc.invoke('session.archive', { appSessionId, ...opts });
  if (!result.ok) {
    const older = opts.unlessWorking === true && (result.error.code === 'invalid_input' || (result.error.issues as { refusal?: unknown } | undefined)?.refusal === 'malformed');
    return { error: result.error.message, ...(older && { live: true as const }) };
  }
  const outcome = result.value;
  if ('archived' in outcome) {
    useLayout.getState().goBackFrom(appSessionId, (id) => useSessions.getState().records.get(id)?.archived === true); // its space is kept for its return (session tabs, 2026-12-22)
    // the UX wave, U9: another machine's session leaves this sidebar at once, before its listing does
    if (onAnotherMachine(appSessionId)) useSessions.getState().noteArchived(appSessionId);
    return { archived: true };
  }
  // the UX wave, U9 (UC-7.5's second table): another machine's typed refusal reads as the act not done
  const live = outcome.status === 'skipped_live' ? { live: true as const } : {};
  if (onAnotherMachine(appSessionId)) return { error: failureWords('session.archive', remoteArchiveRefusal(outcome)), ...live };
  if (outcome.status === 'skipped_ineligible') return { skipped: 'Session is no longer eligible for archive' };
  if (outcome.status === 'skipped_live') return { skipped: holderWords(outcome.holder), ...live };
  return { error: `Held by ${holderWords(outcome.holder)}; archive it where it runs` };
}

function remoteArchiveRefusal(outcome: Exclude<ArchiveOutcome, { archived: true }>): string {
  if (outcome.status === 'skipped_ineligible') return 'the session is no longer eligible for archive';
  if (outcome.status === 'skipped_live') return `it is live in ${holderWords(outcome.holder)}`;
  return `held by ${holderWords(outcome.holder)}; archive it where it runs`;
}

/** What a delete came to: main's answer, a failure in words, or `kept`: the person kept the session when asked about what is unsaved in its space. */
export type DeleteAnswer = DeleteOutcome | { status: 'error'; error: string } | { status: 'kept' };

// `session.delete`: whole or not at all, once what is unsaved in its space was asked about (session tabs, Binding 2), while
// its files can still be written. A delete that finished drops the session's space and any interrupted-delete note; one that
// stopped half-way leaves its manifest, which the session's tab offers to finish.
export async function deleteSession(appSessionId: AppSessionId, stopIfLive: boolean, shown?: DeleteShown): Promise<DeleteAnswer> {
  const removal = await askBeforeRemoval(appSessionId);
  if (removal === null) return { status: 'kept' };
  try {
    return await deleteNow(appSessionId, stopIfLive, shown);
  } finally {
    removal.end();
  }
}

async function deleteNow(appSessionId: AppSessionId, stopIfLive: boolean, shown?: DeleteShown): Promise<DeleteAnswer> {
  const result = await untilKnown(ipc, await ipc.invoke('session.delete', { appSessionId, stopIfLive, ...(shown && { shown }) }));
  if (!result.ok) return { status: 'error', error: result.error.message };
  if (result.value.status === 'deleted') {
    if (shown) useSessions.getState().noteArchived(appSessionId); // hide a listing still on its way out
    useLayout.getState().dropSession(appSessionId);
    useSetup.getState().setDeletion(appSessionId, null);
  } else if (result.value.status === 'partial') {
    if (shown) return { status: 'error', error: interruptedDeleteWords(result.value, machineName(useMachines.getState().machines, machineOf(appSessionId), ipc.localMachine)) };
    const manifests = await ipc.invoke('session.deletions.list', undefined);
    if (manifests.ok) useSetup.getState().applyDeletions(manifests.value.manifests);
  }
  return result.value;
}

function interruptedDeleteWords({ trashed, failed }: Extract<DeleteOutcome, { status: 'partial' }>, machine?: string): string {
  const next = machine ? `Finish deleting it on ${machine}.` : 'Choose “Finish deleting” to try again.';
  if (!failed.path) {
    const moved = trashed.length ? 'The conversation is in the Trash.' : 'There were no files to move.';
    return `${moved} MAWS couldn’t remove the session (${failed.error}). ${next}`;
  }
  const progress = trashed.length ? `Moved ${trashed.length}` : 'Nothing was moved';
  return `${progress} to the Trash; ${failed.path} could not be moved (${failed.error}). ${next}`;
}

export function deleteOutcomeWords(outcome: DeleteAnswer): string | null {
  switch (outcome.status) {
    case 'deleted':
    case 'kept':
      return null;
    case 'held':
      return `Held by ${holderWords(outcome.holder)}; it cannot be deleted while it runs there`;
    case 'live':
      return 'The session is running; stop and delete it';
    case 'stop_unconfirmed':
      return 'The session has not exited yet; try again in a moment';
    case 'partial':
      return interruptedDeleteWords(outcome);
    case 'error':
      return outcome.error;
  }
}

// `session.fork`: the fork's tab opens as soon as its setup starts; a refusal is in words. `first` is a resubmit's: the
// edited message the fork sends at `ready`, and the message it rewinds to before that (C7's resubmit seam). The one entry
// for every route (the UX wave, U9, Interfaces §5): a session MAWS runs on another machine forks there (`forkThere`).
export async function forkSession(
  appSessionId: AppSessionId,
  target: ForkTarget,
  first: { message: FirstMessage | null; rewindTo: MessageUuid | null } = { message: null, rewindTo: null },
): Promise<{ ok: true; appSessionId: AppSessionId } | { ok: false; error: string }> {
  if (isRemoteLaneB(appSessionId)) return forkThere(appSessionId, target, first);
  const result = await ipc.invoke('session.fork', { appSessionId, target, message: first.message, rewindTo: first.rewindTo });
  if (!result.ok) return { ok: false, error: result.error.message };
  const adopted = await adoptFork(appSessionId, result.value, first.message);
  if (adopted.ok) useLayout.getState().openTab({ kind: 'session', appSessionId: adopted.appSessionId });
  return adopted;
}

// The UX wave, U9 (O-48; Interfaces §5): a fork of a session MAWS runs on another machine is composed there and answered
// once it is launching, so nothing is adopted (its intent and its setup don't cross the link). A quiet notice says it is
// out; on `starting` the fork's tab opens at its address there, which reads "Opening on <machine>…" until main has read
// its record. A refusal is main's sentence already (UC-7.5); any other outcome is the machine's own, as the act's failure.
async function forkThere(
  appSessionId: AppSessionId,
  target: ForkTarget,
  first: { message: FirstMessage | null; rewindTo: MessageUuid | null },
): Promise<{ ok: true; appSessionId: AppSessionId } | { ok: false; error: string }> {
  const machine = machineName(useMachines.getState().machines, machineOf(appSessionId), ipc.localMachine);
  const notice = toast({ level: 'info', text: `Forking on ${machine}…`, actions: [], dismissible: false });
  try {
    const result = await ipc.invoke('session.fork', { appSessionId, target, message: first.message, rewindTo: first.rewindTo });
    if (!result.ok) return { ok: false, error: result.error.message };
    if (result.value.status !== 'starting') return { ok: false, error: failureWords('session.fork', startRefusalWords(result.value)) };
    const fork = result.value.appSessionId as AppSessionId;
    useLayout.getState().openTab({ kind: 'session', appSessionId: fork });
    return { ok: true, appSessionId: fork };
  } finally {
    useNotices.getState().dismiss(notice);
  }
}

/**
 * RW10 G10: a side thread opened on another machine, by what that machine answered. Nothing of it is taken up here but its
 * address: its setup is that machine's, and its record comes once main follows it. An end asked for later (`remote.outcome`)
 * names the thread as its machine does.
 */
export function adoptThere(source: AppSessionId, outcome: StartOutcome): { ok: true; appSessionId: AppSessionId } | { ok: false; error: string } {
  const machine = machineOf(source);
  const thread = outcome.appSessionId as AppSessionId;
  if (outcome.status === 'starting') return { ok: true, appSessionId: isAddress(thread) ? thread : addressOf(machine, thread) };
  const why = outcome.status === 'invalid' || outcome.status === 'refused' ? outcome.message : wakingWords(undeliveredWhy(outcome.status), machineName(useMachines.getState().machines, machine, ipc.localMachine));
  return { ok: false, error: failureWords('side.thread.open', why) };
}

// A start outcome that started nothing, in words.
function startRefusalWords(outcome: StartOutcome): string {
  if (outcome.status === 'invalid' || outcome.status === 'refused') return outcome.message;
  if (outcome.status === 'missing_directory') return `Directory not found: ${outcome.directory}`;
  return `The fork did not start (${outcome.status})`;
}

// A fork's start outcome, taken up by the window that asked for it (`session.fork`, and E3's `side.thread.open`, which
// answers the same): its setup's answer and phases followed, a trust or relay card docked holding `message` (which the
// card's Cancel hands back), its intent read, and the unstarted session known until its record arrives, so its pane
// draws the setup. Any other outcome is the refusal in words. Where the fork is shown is the caller's.
export async function adoptFork(source: AppSessionId, outcome: StartOutcome, message: FirstMessage | null): Promise<{ ok: true; appSessionId: AppSessionId } | { ok: false; error: string }> {
  const fork = outcome.appSessionId as AppSessionId;
  useSetup.getState().follow(fork); // this window started it: its answer and phases tell its tab what runs
  // a fork into a directory that needs trust, or with the relay down, opens with its card waiting (holding the message
  // its continuation sends, which its Cancel hands back)
  if (outcome.status === 'needs_trust') useSetup.getState().dock(fork, { kind: 'trust', trust: outcome.trust, message });
  if (outcome.status === 'relay_unreachable') useSetup.getState().dock(fork, { kind: 'relay', health: outcome.health, message });
  if (outcome.status === 'starting' || outcome.status === 'needs_trust' || outcome.status === 'relay_unreachable') {
    // the tab renders from the fork's intent, which may still be on its way as an event
    const intent = await ipc.invoke('session.intent.get', { appSessionId: fork });
    if (intent.ok && intent.value !== null) useSetup.getState().setIntent(intent.value);
    useSessions.getState().addUnstarted(fork, { projectId: useSessions.getState().records.get(source)?.projectId ?? null, createdAt: new Date().toISOString() });
    return { ok: true, appSessionId: fork };
  }
  return { ok: false, error: startRefusalWords(outcome) };
}

// A session's record: the shell's copy, else (an archived session, which the shell's list leaves out) main's.
export function useRecord(appSessionId: AppSessionId, onError?: (message: string) => void): SessionRecord | null {
  const held = useSessions((s) => s.records.get(appSessionId) ?? null);
  const [fetched, setFetched] = useState<SessionRecord | null>(null);
  useEffect(() => {
    if (held !== null) return;
    let live = true;
    void ipc.invoke('session.get', { appSessionId }).then((result) => {
      if (!live) return;
      if (result.ok && result.value !== null) setFetched(result.value);
      else onError?.(result.ok ? 'This session is no longer available.' : result.error.message);
    });
    return () => {
      live = false;
    };
  }, [appSessionId, held, onError]);
  return held ?? (fetched?.appId === appSessionId ? fetched : null);
}

// Fork in place: no sheet. UX wave U3b: from before `rewindTo` (an answer's "Fork from here"), else the whole conversation.
export async function forkInPlace(appSessionId: AppSessionId, rewindTo: MessageUuid | null = null): Promise<void> {
  const answer = await forkSession(appSessionId, { kind: 'inPlace' }, { message: null, rewindTo });
  if (!answer.ok) fail(answer.error);
}

// C7's resubmit seam (C10 execution document, "session.fork"): Send on an edited message forks the conversation in
// place, rewound to before that message, with the edit as the fork's first message; the fork's tab opens as any fork's
// does. A refusal throws, so the composer keeps the edit and shows why.
export const resubmitProvider: ResubmitProvider = {
  async forkFrom({ appSessionId, messageUuid, content }) {
    const answer = await forkSession(appSessionId, { kind: 'inPlace' }, { message: firstMessageOf(content), rewindTo: messageUuid });
    if (!answer.ok) throw new Error(answer.error);
    return { appSessionId: answer.appSessionId };
  },
};

// ---- take over (W7) ----------------------------------------------------------------------------------------------

export { canTakeOver } from './holder-words'; // P5 O9: kept there, light enough for the lane A port and desk-web to import

export function takeOverWords(holder: ForeignHolder, paneTitle?: string): { title: string; body: string } {
  const what =
    paneTitle !== undefined
      ? `MAWS pauses the CLI in the terminal pane “${paneTitle}”, resumes the session here, then ends the paused CLI once ready.`
      : holder.kind === 'terminal'
      ? `MAWS ends the terminal process that holds this session (pid ${holder.pid}) and resumes the session here.`
      : `MAWS stops the background job bg · ${holder.jobId ?? '?'} (claude stop) and resumes the session here.`;
  return { title: 'Take over this session?', body: `${what} A turn in progress there is lost.` };
}

// "Take over here" (D-12 as amended 2026-10-01): the confirm names the holder and the loss; main ends that holder and
// waits for the registry to clear (`session.takeOver`), then the session resumes here the usual way. A refusal or a
// timeout is a notice; nothing else changes.
export async function takeOverSession(appSessionId: AppSessionId, holder: ForeignHolder): Promise<void> {
  let pane: { ptyId: string; label: string } | null = null;
  if (holder.kind === 'terminal') {
    // P5 O6 M4: the holder's pid is a process on the session's machine, so its pane is looked for there (the command
    // names no machine of its own; with none it would look on this one, and `session.takeOver` would then be refused for
    // naming two machines).
    const found = await ipc.invoke('session.takeOverPane', { pid: holder.pid }, { machine: machineOf(appSessionId) });
    if (!found.ok) { fail(found.error.message); return; }
    pane = found.value;
  }
  const paneTitle = pane === null ? undefined : terminals.list().find((t) => t.ptyId === pane.ptyId)?.title || 'Terminal';
  const words = takeOverWords(holder, paneTitle);
  if (!(await confirm({ title: words.title, body: words.body, confirmLabel: 'Take over', destructive: true }))) return;
  const result = await ipc.invoke('session.takeOver', { appSessionId, holder, ...(pane ? { paneId: pane.ptyId } : {}) });
  if (!result.ok) {
    fail(result.error.message);
    return;
  }
  if (result.value.status === 'refused') {
    toast({ level: 'warning', text: result.value.message, actions: [], dismissible: true });
    return;
  }
  if (result.value.status === 'resumed') {
    if (result.value.warning) toast({ level: 'warning', text: result.value.warning, actions: [], dismissible: true });
    return;
  }
  await resumeSession(appSessionId);
}
