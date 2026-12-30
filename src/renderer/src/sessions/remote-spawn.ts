// "+ Session" on another machine (P5 O7 M4, docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, "The machine menu"
// (A5, P5 Decision Log 108) and "`session.spawn`"; the M4b report's contract for the renderer).
//
// - The menu. A New chat tab runs on this Mac unless its machine menu chose another: an RL2 machine that is up and whose
//   own projects (`session.projects.list`, a `list` call over its link) hold a checkout of the same org project as the
//   one chosen (`ProjectRecord.org.key`, O6's key). The choice is this window's, per tab and per org project: choosing
//   another project brings the tab back to this Mac.
// - The spawn. Send makes one `session.spawn` on that machine with the composer's mode (required: the machine's own
//   default may be looser), its model and effort when chosen, the Worktree box's name, and the text as the brief. Main
//   steps it up (the sheet, then Touch ID) and answers at its outcome. The tab stays this Mac's New chat until then, and
//   moves to the new session's address on success; the local intent is discarded. A refusal is said in words a person
//   can act on, and the tab stays as it was, its text kept.
// - 2026-11-06 (the owner's ruling: the machine first, the place following it). The machine is chosen with or without a
//   project: a target names the machine and, once chosen, the place there (`checkout`): that machine's project, a folder
//   set up there as a new project, or its home with no project (HOME_CHECKOUT, a machine owner's alone, on an endpoint
//   that lists `rl2.spawn-home`). A target chosen for the tab's local project (`key`, its org project) is that project's
//   checkout there, and the local project's own choice leads it as before (another project brings the tab back here); a
//   place chosen on the machine (`key` null) stands until the person chooses another machine. Send waits for a place.
// - With attachments, no brief: the composer's whole document becomes the new session's draft (this window's memory, as
//   any remote draft), the tab moves, and the new session's composer sends it once it is open, through the remote send
//   path (its files go up first, then one `session.send` names their paths there; a failed upload keeps the text with
//   Send again on the session that started).
// - RW9 F6: the way of a machine from before `rl2.folders.start`; ./start-chat.ts's is every other's.
// - A spawn answered `timeout` (the machine took it, no outcome yet) is asked again, by Retry or Send, with the same input,
//   whatever the text became: main's adapter answers it from the act it still queries, so it starts one session.
import type { AppSessionId } from '@shared/graph/ids';
import type { IpcError } from '@shared/ipc/errors';
import type { MawsBridge } from '@shared/ipc/schema';
import { addressOf, bareOf, machineOf } from '@shared/machine/address';
import { HOME_CHECKOUT, type SessionSpawnInput } from '@shared/ipc/schema/session';
import type { Location } from '@shared/sessions/intent';
import { PERMISSION_MODE_LABELS } from '@shared/sessions/permission-mode-labels';
import { attachmentsOf, type ComposerDoc } from '../composer/editor/doc';
import { rememberRemoteDraft } from '../composer/editor/drafts';
import type { Serialized } from '../composer/editor/serialize';
import { ipc } from '../ipc/client';
import { chatVisible, sameChatReader } from './chat-member';
import { intentWritesSettled, writingIntent } from './intent-writes';
import { markSpawnedHere } from './spawned-here';
import { moveToSession } from './move-to-session';
import { resetSpawnTargets, restoreHeldAttempts, sameFolder, spawnTargetOf, chooseSpawnTarget, unconfirmed, useRemoteSpawn, useSpawnTarget, type RemoteSpawnStore, type SpawnTarget } from './spawn-target';
import { useUnsent } from './start-chat';
import { useSetup } from './store';

export { chooseSpawnTarget, restoreHeldAttempts, spawnTargetOf, useRemoteSpawn, useSpawnTarget };
export type { RemoteSpawnStore, SpawnTarget };

const firstSends = new Set<AppSessionId>(); // the spawned sessions whose composer sends the handed document once
export function resetRemoteSpawn(): void {
  firstSends.clear();
  resetSpawnTargets();
}

export const useSpawning = (tab: AppSessionId): string | null => useRemoteSpawn((s) => s.spawning.get(tab) ?? null);
/** Whether the tab's last spawn was taken but not confirmed: its next try checks on that start. */
export const spawnUnconfirmed = (tab: AppSessionId): boolean => unconfirmed.get(tab)?.open === true;

/** The spawned session's composer sends the document it was handed (its remote draft) once it opens. */
export function queueFirstSend(appSessionId: AppSessionId): void {
  firstSends.add(appSessionId);
}

/** Whether the session's composer is to send its handed document now (once). */
export function takeFirstSend(appSessionId: AppSessionId): boolean {
  return firstSends.delete(appSessionId);
}

/**
 * The handed document sent once from the session's box, once its draft is restored (UX wave U6e, board ticket 675):
 * the mark is taken as the Send runs, so a fill is refused until then (the box itself refuses one while that Send waits
 * for a drop's conversion). A first send abandoned, with no box to send from or a restore that failed, releases the
 * mark: the document stays the person's draft, and the box takes fills again.
 */
export function sendFirstOnce(appSessionId: AppSessionId, box: () => { restored(): Promise<void>; submit(): void } | null): void {
  const editor = box();
  if (!firstSends.has(appSessionId)) return;
  if (editor === null) {
    firstSends.delete(appSessionId);
    return;
  }
  editor.restored().then(
    () => {
      const now = box();
      if (firstSends.delete(appSessionId)) now?.submit();
    },
    () => void firstSends.delete(appSessionId),
  );
}

/**
 * Whether the session's composer still holds a handed document it sends with no press of the person's (UX wave U6e,
 * board ticket 675): until it has gone, an engine plugin's fill or suggestion is refused, so a plugin's text never goes
 * out in, or with, the person's document.
 */
export function firstSendPending(appSessionId: AppSessionId): boolean {
  return firstSends.has(appSessionId);
}

// ---- the menu's machines: sessions/remote-setup.ts (P5 O7 M9: with a checkout there, to set up there, or why not) ----

// ---- the spawn ---------------------------------------------------------------------------------------------------

export const SPAWN_WORDS = {
  starting: (machine: string) => `Starting on ${machine}…`,
  checking: (machine: string, edited = false) => `Checking on the start on ${machine}…${edited ? ' Your edit is sent only once this start is settled' : ''}`,
  unconfirmed: (machine: string, edited = false) => `Checking whether it started on ${machine}: not confirmed yet${edited ? '. Your edit is sent only once this start is settled' : ''}`,
  checkAgain: 'Check again',
  editKept: (machine: string) => `Started on ${machine} with your first message; your edit is in the message box, not sent`,
  untrusted: (machine: string) => `This project isn’t trusted on ${machine} yet; review its trust there to start it`, // P5 O7 M9: the card is offered
  untrustedHome: (machine: string) => `${machine}’s home folder isn’t trusted there yet; review its trust to start the chat`, // 2026-11-06
  noPlace: (machine: string) => `Choose a project on ${machine} first`, // 2026-11-06: the machine chosen, no place there yet
  noHome: (machine: string) => `${machine} can’t start a chat outside a project from this Mac yet; update MAWS on ${machine}`, // 2026-11-06: an endpoint without rl2.spawn-home
  reviewTrust: 'Review trust…',
  unknownCheckout: (machine: string) => `${machine} no longer has this project’s checkout; choose the machine again`,
  worktreeExists: (machine: string) => `${machine} already has a worktree of that name; turn Worktree off and on for a new name`,
  refused: (machine: string, reason: string) => `Not started on ${machine}: ${reason}`,
  cancelled: 'Not started: the confirmation was cancelled',
  grade: (machine: string) => `You can’t start sessions on ${machine}; ask its owner for the right to`,
  ceiling: (machine: string) => `${machine} doesn’t start sessions in this permission mode; choose a stricter mode`,
  startIn: (mode: StricterMode) => `Start in ${PERMISSION_MODE_LABELS[mode]}`,
  lowered: (machine: string) => `${machine} starts chats from this Mac in ${PERMISSION_MODE_LABELS.default}`,
  notOffered: (machine: string) => `${machine} doesn’t take new sessions from this Mac yet; update MAWS on ${machine}`,
  malformed: (machine: string) => `${machine} couldn’t read the request; update MAWS on ${machine}`,
  unknown: (machine: string) => `Couldn’t confirm whether it started on ${machine} yet`,
  stillUnknown: (machine: string) => `Still couldn’t confirm whether it started on ${machine}, and it may have. Check again, or start a new session there: the first one may then start too`,
  startNew: (machine: string) => `Start a new session on ${machine}`,
} as const;

/** A spawn's error in words: the machine's and the link's refusals named, main's own words as they are. */
export function spawnErrorWords(error: Pick<IpcError, 'code' | 'message' | 'issues'>, machine: string, home = false): string {
  const refusal = (error.issues as { refusal?: unknown } | undefined)?.refusal;
  switch (refusal) {
    case 'step-up-cancelled':
      return SPAWN_WORDS.cancelled;
    case 'grade':
      return SPAWN_WORDS.grade(machine);
    case 'ceiling':
      return SPAWN_WORDS.ceiling(machine);
    case 'unknown-checkout': // 2026-11-06: the home's, an endpoint that predates it (or one whose owners no longer include the member)
      return home ? SPAWN_WORDS.noHome(machine) : SPAWN_WORDS.unknownCheckout(machine);
    case 'not-offered':
      return SPAWN_WORDS.notOffered(machine);
    case 'malformed':
      return SPAWN_WORDS.malformed(machine);
    case 'unknown':
      return SPAWN_WORDS.unknown(machine);
    default:
      return error.message;
  }
}

export function refusedWords(reason: string, machine: string, home: boolean): string {
  if (reason === 'unknown-checkout') return home ? SPAWN_WORDS.noHome(machine) : SPAWN_WORDS.unknownCheckout(machine);
  if (reason === 'worktree-exists') return SPAWN_WORDS.worktreeExists(machine);
  return SPAWN_WORDS.refused(machine, reason);
}

export interface SpawnRequest {
  from: AppSessionId; // the New chat tab's session
  target: SpawnTarget;
  s: Serialized; // the first message as the composer serialized it
  doc: ComposerDoc; // the composer's document, its attachments with it
  intent: { model: string | null; effort: string | null; location: Location | null }; // as drawn; the setup store's, once its writes settle, wins
  mode: string; // the composer's permission mode as drawn; the intent's own, once its writes settle, wins
  own?: string; // the person's default mode: one that is this was not picked for this chat
  fresh?: boolean; // the person chose "Start a new session": a new attempt key, the held one let go
}

/**
 * RW11 H2: whether a start refused for its mode is asked again in the stricter `default`. A machine nobody set up yet starts
 * chats from elsewhere in no looser one, and a New chat begins in the person's own; a mode they picked for this chat is
 * theirs to change, for they may mean to leave it alone.
 */
export const lowers = (mode: string, own: string | undefined): boolean => mode === own && mode !== 'default' && mode !== 'plan';

/** The machine's own order (src/endpoint/policy.ts). */
const LOOSER = ['plan', 'default', 'acceptEdits', 'auto', 'dontAsk', 'bypassPermissions'];
const looseness = (mode: string): number => (LOOSER.includes(mode) ? LOOSER.indexOf(mode) : LOOSER.length);
export type StricterMode = 'default' | 'plan';
/** The mode to offer where a machine refused `refused` for its looseness and the chat is in `now`: null, where that is stricter already, or nothing is. */
export const stricterMode = (refused: string, now: string): StricterMode | null =>
  looseness(now) < looseness(refused) || refused === 'plan' ? null : refused === 'default' ? 'plan' : 'default';
/** The mode of a start asked for again in `instead`: never a looser one than the chat is in by now. */
export const lowered = (instead: 'default' | undefined, now: string): string => (instead === undefined || looseness(now) < looseness(instead) ? now : instead);

export const setSpawning = (tab: AppSessionId, words: string | null) =>
  useRemoteSpawn.setState((s) => {
    const spawning = new Map(s.spawning);
    if (words === null) spawning.delete(tab);
    else spawning.set(tab, words);
    return { spawning };
  });

/** A spawn's outcome: started (the tab moved, with a note to say), or not, in words, with whether a try checks on it. */
// `again`: what the toast offers: a check on the start still out, a retry, or nothing (an outcome that can't be known: the
// person checks the machine first, and only a deliberate Send starts again)
// `startNew`: the person may choose to start a new session anew (an unknown asked again, still unknown)
// `trust` (P5 O7 M9): the machine refused an untrusted checkout, and its trust card is offered (RemoteSetupSheet.tsx)
export type SpawnOutcome = { started: true; note?: string } | { started: false; words: string; again: 'check' | 'retry' | null; startNew?: true; trust?: true; ceiling?: string /* the mode it was refused for */; checked?: true /* it was a check on an earlier start */ };

/** Starts the session on the target's machine and moves the tab there. */
export async function spawnOnMachine(request: SpawnRequest, client: MawsBridge = ipc): Promise<SpawnOutcome> {
  const current = sameChatReader();
  const outcome = await spawnOnce(request, client);
  // one that checked on an earlier start tells of that one: its refusal is the person's to answer
  if (outcome.started || outcome.ceiling === undefined || outcome.checked === true || !lowers(outcome.ceiling, request.own) || !current()) return outcome;
  return spawnOnce({ ...request, fresh: false }, client, 'default'); // refused, so nothing was started
}

async function spawnOnce(request: SpawnRequest, client: MawsBridge, instead?: 'default'): Promise<SpawnOutcome> {
  const { from, target, s, doc } = request;
  const current = sameChatReader();
  const changed = { started: false, words: SPAWN_WORDS.cancelled, again: null } as const;
  // board ticket 854: the request's intent and mode were drawn before the press; the spawn waits for the tab's intent
  // writes made before it and reads the intent they left (the mode the request names stands for an intent that chose
  // none, the person's default). With none on its way it goes on in the same tick, as before.
  if (writingIntent(from)) await intentWritesSettled(from);
  if (!current() || !chatVisible(from, true)) return changed;
  const settled = useSetup.getState().intents.get(from);
  const intent = settled ?? request.intent;
  const mode = lowered(instead, settled?.permissionMode ?? request.mode);
  const { checkout } = target;
  if (checkout === null) return { started: false, words: SPAWN_WORDS.noPlace(target.name), again: null }; // 2026-11-06
  const home = checkout === HOME_CHECKOUT;
  const held = unconfirmed.get(from);
  const asked = held !== null && held.left !== true && sameFolder(held.target, target) ? held : null;
  // a check on the start the machine took, under its attempt key; "Start a new session", or an attempt the person left
  // for another place: the next key, a new start
  const attempt = request.fresh === true || held?.left === true ? (held?.attempt ?? 0) + 1 : (asked?.attempt ?? 0);
  const again = asked?.open === true && (request.fresh !== true || asked.spawned !== undefined) ? asked.input : null;
  const wasUnknown = request.fresh !== true && asked?.unknown === true;
  const key = attempt === 0 ? from : addressOf(machineOf(from), `${bareOf(from)}~${attempt}` as AppSessionId); // an attempt key only
  const attached = attachmentsOf(doc).length > 0;
  const text = s.text.trim() !== '' ? s.text : null;
  // The first message goes from the new session's composer when the spawn carries no brief (attachments go up first);
  // a check on a start that carried one leaves an edit since in the message box, unsent.
  const handed = again === null ? attached : again.brief === undefined;
  const editKept = again?.brief !== undefined && (attached || text !== again.brief);
  if (asked?.spawned !== undefined) return finishSpawn(request, client, asked.spawned, handed ? 'unsent' : editKept ? 'edit' : 'brief');
  const brief = !handed ? text : null;
  const input: SessionSpawnInput = again ?? {
    checkout,
    permission_mode: mode,
    ...(intent.model !== null && { model: intent.model }),
    ...(intent.effort !== null && { effort: intent.effort }),
    // the Worktree box is the local project's: it goes with that project's checkout there alone (2026-11-06)
    ...(target.key !== null && intent.location?.kind === 'newWorktree' && { worktree: intent.location.name }),
    ...(brief !== null && { brief }),
    ...(target.trust === 'accepted' && { trust: 'accepted' as const }), // P5 O7 M9
  };
  setSpawning(from, again === null ? SPAWN_WORDS.starting(target.name) : SPAWN_WORDS.checking(target.name, editKept));
  const pending = { target, input, attempt, open: true, unknown: wasUnknown };
  unconfirmed.set(from, pending); // before it is asked: a reload meanwhile keeps it
  let spawned: AppSessionId;
  try {
    const result = await client.invoke('session.spawn', input, { machine: target.machine, from: key }); // main keeps the attempt by its key
    if (!current()) {
      if (result.ok && result.value.status === 'ok') unconfirmed.keepSuccess(from, pending, result.value.appSessionId);
      return changed;
    }
    const unknown = !result.ok && (result.error.issues as { refusal?: unknown } | undefined)?.refusal === 'unknown';
    const timedOut = !result.ok && result.error.code === 'timeout';
    // started: the tab moves on (below); otherwise the attempt stays the tab's, open while main may hold it
    if (!result.ok || result.value.status !== 'ok') unconfirmed.set(from, { target, input, attempt, open: unknown || timedOut, unknown: unknown || (timedOut && wasUnknown) });
    if (!result.ok && result.error.code === 'timeout') return { started: false, words: SPAWN_WORDS.unconfirmed(target.name, editKept), again: 'check' };
    // An unknown is asked again at the next ask (main queries the same op), never started anew silently: asked again and
    // still unknown, the person may choose to start a new session.
    if (unknown && wasUnknown) return { started: false, words: SPAWN_WORDS.stillUnknown(target.name), again: 'check', startNew: true };
    if (unknown) return { started: false, words: SPAWN_WORDS.unknown(target.name), again: 'check' };
    if (!result.ok) return { started: false, words: spawnErrorWords(result.error, target.name, home), again: 'retry', ...((result.error.issues as { refusal?: unknown } | undefined)?.refusal === 'ceiling' && { ceiling: input.permission_mode, ...(again !== null && { checked: true as const }) }) };
    if (result.value.status === 'refused' && result.value.reason === 'untrusted') return { started: false, words: home ? SPAWN_WORDS.untrustedHome(target.name) : SPAWN_WORDS.untrusted(target.name), again: null, trust: true }; // P5 O7 M9
    if (result.value.status !== 'ok') return { started: false, words: refusedWords(result.value.reason, target.name, home), again: 'retry' };
    spawned = result.value.appSessionId;
  } finally {
    setSpawning(from, null);
  }
  return finishSpawn(request, client, spawned, handed ? 'send' : editKept ? 'edit' : 'brief', mode === instead);
}

function finishSpawn({ from, target, doc }: SpawnRequest, client: MawsBridge, spawned: AppSessionId, message: 'brief' | 'edit' | 'send' | 'unsent', stricter = false): SpawnOutcome {
  unconfirmed.delete(from);
  markSpawnedHere(spawned); // P5 O7 M8: it leads its sidebar group until its first turn ends
  if (message !== 'brief') rememberRemoteDraft(spawned, doc);
  if (message === 'send') queueFirstSend(spawned);
  if (message === 'unsent') useUnsent.setState((s) => ({ unsent: new Map(s.unsent).set(spawned, { machine: target.name, why: null, at: Date.now() }) }));
  moveToSession(from, spawned, client);
  void client.invoke('session.intent.discard', { appSessionId: from }).then((result) => {
    if (!result.ok) console.warn('[sessions] the New chat tab’s intent was not discarded after its spawn', result.error);
  });
  if (message === 'edit') return { started: true, note: SPAWN_WORDS.editKept(target.name) };
  return stricter ? { started: true, note: SPAWN_WORDS.lowered(target.name) } : { started: true };
}
