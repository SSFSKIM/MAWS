// What C10's renderer does with an intent and a start (C10 execution document, Interfaces "The unstarted session",
// M3's carried rule for card continuations): the hook's `patch` and `start`, the cards' continuations and hand-backs,
// a record's resume, and the close guard's decision. Every command goes through `ipc`; the answers update the setup
// store directly as well as through the events that follow.
import type { AppSessionId } from '@shared/graph/ids';
import type { StartOptions } from '@shared/ipc/schema/session';
import type { FirstMessage, SetupIntent, SetupIntentPatch } from '@shared/sessions/intent';
import type { SetupResources, StartOutcome } from '@shared/sessions/setup';
import { takeOutReturned } from '../composer/editor/controller'; // RW6
import type { ComposerDoc } from '../composer/editor/doc';
import { isEmptyDoc, liveDraftDoc } from '../composer/editor/drafts';
import { serializeDraft } from '../composer/editor/serialize';
import { appendHistory } from '../composer/editor/submit'; // P2-F (L118)
import { sendToSession } from '../session/controls/controls-for'; // P2-A; P5 O9 M4: through the session's controls port
import { pickDirectModel } from '../gateway/direct-model'; // debt wave 4: the direct route's model refusal
import { ipc } from '../ipc/client';
import { clearComposer, useComposerStore } from '../stores/composer'; // P2-A; U13a: what waits for a composer
import { toast } from '../stores/notices';
import { useSessions } from '../stores/sessions';
import { holdsWords as startHoldsWords, letGo, startOf } from '../stores/starts'; // RW9 F6
import { acquireSession, acquisitionWords, dockFor } from './acquire'; // P2-A
import { heldToast } from './attach';
import { cleanupTargetAt, confirm, removeWorktreeAction } from './dialogs';
import { holderWords } from './holder-words';
import { returnMessage } from './message-return';
import { holdIntentWrite, intentWritesSettled, writingIntent } from './intent-writes'; // board ticket 854
import { conversationOf, runsWhere } from './runs-where';
import { markSpawnedHere } from './spawned-here'; // P5 O7 M8
import { failureOf, isStarting, startNoticeId, useSetup, type HeldMessage } from './store'; // P2-A: startNoticeId; P2-F: HeldMessage; U13a: failureOf
import { machineOf } from '@shared/machine/address';
import { endAll, machinesOf } from '../terminal/before-chat'; // RW9 F5
import { elsewhereFor } from '../ipc/place'; // RW9 F2
import { PLACE, runningWords } from './folder-words';
import { holdsWork, runningThere } from './place-work';
import { folderNameOf } from './place-name';

export type HookResult = { ok: true } | { ok: false; error: string };
export type WorktreeResource = NonNullable<SetupResources['worktree']>;

const basename = (path: string) => path.split('/').filter(Boolean).at(-1) ?? path;
// A directory inside the intent's repository, which a cleanup target of a hand-made checkout is asked through.
// (a failed attempt's intent always has a location: a start refuses one without)
const repositoryOf = (intent: SetupIntent) => (intent.location === null ? '' : intent.location.kind === 'directory' ? intent.location.path : intent.location.repoRoot);

// ---- outcomes in words -------------------------------------------------------------------------------------------

// The refusal a start answered, in words; null for the outcomes that start or dock a card.
function refusalOf(outcome: StartOutcome): string | null {
  switch (outcome.status) {
    case 'starting':
    case 'needs_trust':
    case 'relay_unreachable':
      return null;
    case 'invalid':
      return outcome.message;
    case 'missing_directory':
      return `Directory not found: ${outcome.directory}`;
    case 'refused':
      return outcome.message;
    case 'held':
      return `Held by ${holderWords(outcome.holder)}`;
    case 'already_live':
      return 'This session is already running';
    case 'archived':
      return 'This session is archived; unarchive it first';
  }
}

// P2-A: `dockFor`, the card an outcome waits on, lives with the acquisition (`./acquire.ts`), which docks the same cards.
// A record's card is one for a session this page knows by its record and no intent (an acquisition's); an intent's
// provisional record, and an id whose intent has not reached this page yet (a side thread's), stay C10's.
const isRecordCard = (appSessionId: AppSessionId) => !useSetup.getState().intents.has(appSessionId) && useSessions.getState().records.has(appSessionId);

// Board ticket 854: the start waits for every write of the intent this page made before it, answered or refused (the
// spine refuses a write once the start is marked, and one still waiting behind another at the spine would be lost), so
// a chip picked just before Send is the launch's. It is held as starting meanwhile, which greys the frame: no pick made
// after the press is waited for, or lost to it.
async function start(appSessionId: AppSessionId, message: FirstMessage | null, options: StartOptions): Promise<StartOutcome | { error: string }> {
  const store = useSetup.getState();
  store.undock(appSessionId);
  store.setInvoking(appSessionId, true);
  try {
    await intentWritesSettled(appSessionId);
    const result = await ipc.invoke('session.start', { appSessionId, message, options });
    // P5 O7 M8: a New chat this window started (its first Send, or a card's continuation) leads its sidebar group until
    // its first turn ends
    if (result.ok && result.value.status === 'starting') markSpawnedHere(appSessionId);
    return result.ok ? result.value : { error: result.error.message };
  } finally {
    useSetup.getState().setInvoking(appSessionId, false);
  }
}

// ---- the hook's commands -----------------------------------------------------------------------------------------

// Every intent write is held as on its way until it settles (./intent-writes.ts): an empty chat's rule and the first
// start read it.
export { resetIntentWrites } from './intent-writes';

export function patchIntent(appSessionId: AppSessionId, patch: SetupIntentPatch): Promise<HookResult> {
  return holdIntentWrite(appSessionId, writeIntent(appSessionId, patch));
}

async function writeIntent(appSessionId: AppSessionId, patch: SetupIntentPatch): Promise<HookResult> {
  const result = await ipc.invoke('session.intent.patch', { appSessionId, patch });
  if (!result.ok) return { ok: false, error: result.error.message };
  useSetup.getState().setIntent(result.value);
  return { ok: true };
}

// Send on an unstarted session: `starting`, `needs_trust` and `relay_unreachable` are `{ ok: true }` (the message is
// retained; a card takes over), every refusal `{ ok: false }` with the editor keeping its text.
// Main refuses a relay alias on the direct route (`invalid`, field `model`); Send then offers C11's Direct-compatible
// choice, and a pick is written to the intent (with the effort it admits) and sent once more. Cancelling leaves the
// refusal as the editor's error, the intent unchanged; the resend after a pick asks no second time (`pick` null).
export async function startIntent(appSessionId: AppSessionId, first: FirstMessage, pick: typeof pickDirectModel | null = pickDirectModel): Promise<HookResult> {
  const outcome = await start(appSessionId, first, {});
  if ('error' in outcome) return { ok: false, error: outcome.error };
  if (outcome.status === 'invalid' && outcome.field === 'model' && pick !== null) {
    const choice = await pick(appSessionId);
    if (choice === null) return { ok: false, error: outcome.message };
    const patched = await patchIntent(appSessionId, { model: choice.model, ...(choice.effort !== null && { effort: choice.effort }) });
    return patched.ok ? startIntent(appSessionId, first, null) : patched;
  }
  dockFor(appSessionId, outcome, first);
  const refusal = refusalOf(outcome);
  return refusal === null ? { ok: true } : { ok: false, error: refusal };
}

// ---- the cards ---------------------------------------------------------------------------------------------------

// A card's continuation (Trust and start, Start without trusting, Run direct, the relay's own restart, Retry): the
// same start with the retained message (`message: null`) and only the option the human chose. A refusal or a failure
// clears the retained message in main, so the card returns the message it docked with to the editor first.
export async function continueSetup(appSessionId: AppSessionId, options: StartOptions, docked: HeldMessage | null): Promise<HookResult> {
  if (isRecordCard(appSessionId)) return continueRecord(appSessionId, options, docked); // P2-A
  const outcome = await start(appSessionId, null, options);
  if ('error' in outcome && outcome.error.startsWith('starting:')) {
    // a start of this id still runs (another window's, or one this page lost to a reload): main holds the message
    toast({ level: 'info', text: 'Starting…', actions: [], dismissible: true });
    return { ok: false, error: outcome.error };
  }
  const refusal = 'error' in outcome ? outcome.error : refusalOf(outcome);
  if (refusal !== null) {
    if (docked !== null) returnMessage(appSessionId, docked);
    toast({ level: 'danger', text: refusal, actions: [], dismissible: true });
    return { ok: false, error: refusal };
  }
  dockFor(appSessionId, outcome as StartOutcome, docked);
  return { ok: true };
}

// P2-A start (2026-10-09; the execution document §5.4): a record's card continuation. The session is acquired with the
// option the owner chose, then the docked composer message is sent through the human seam, and the composer clears
// only once the host accepted it: until then the text stays in the composer's draft, so a refusal or a host error only
// undocks the card and says why. Once accepted, the message gets the history row the composer's own send writes (P2-F,
// L118), even if the card went during the send. A card a surface docked without a message only starts the session.
// One continuation per card at a time: a second (a manual Continue racing the relay card's poll, a double press) does
// nothing while the first holds the session's claim, which only it releases, once its message is accepted or refused.
// The card may be dismissed (Cancel) or replaced while the continuation runs: the session may still start, as the
// gesture asked, but every side effect after the first await (a card docked again, a refusal's toast and undock, the
// send, the clear, the final undock) happens only while its card is still the one docked; the claim alone is released
// whatever happened.
async function continueRecord(appSessionId: AppSessionId, options: StartOptions, docked: HeldMessage | null): Promise<HookResult> {
  const release = useSetup.getState().claimContinuation(appSessionId);
  if (release === null) return { ok: false, error: 'This session is already continuing' };
  const card = useSetup.getState().cards.get(appSessionId); // the card this continuation answers for (none for a bare call)
  let left = false; // the message has left the card for its line: the card going then takes nothing back
  const docks = () => useSetup.getState().cards.get(appSessionId) === card;
  const current = () => left || docks();
  const dismissed: HookResult = { ok: false, error: 'The card was dismissed' };
  const refuse = (words: string): HookResult => {
    if (!current()) return dismissed; // the owner already took the card away: nothing to undock or say
    useSetup.getState().undock(appSessionId);
    toast({ id: startNoticeId(appSessionId), level: 'danger', text: words, actions: [], dismissible: true });
    return { ok: false, error: words };
  };
  try {
    const outcome = await acquireSession(appSessionId, docked === null ? 'resume' : 'send', { ...options, ...(docked !== null && { dockMessage: docked }), current });
    // a card again, docked by the acquisition only while this one was still current
    if (outcome.status === 'needs_trust' || outcome.status === 'relay_unreachable') return useSetup.getState().cards.has(appSessionId) ? { ok: true } : dismissed;
    if (outcome.status !== 'ready') return refuse(acquisitionWords(outcome) ?? 'The session could not start');
    if (!current()) return dismissed; // the session started; its dismissed card's message is not sent
    if (docked !== null) {
      // the pasted segments go along: a card the seam's own acquisition docks again keeps them for the history row
      // P2-F F-C1: and `current` goes along, so a card dismissed during the seam's own awaits (a second acquisition, the
      // queue read) sends nothing and docks nothing again (X22: the continuation dies with its card)
      const sent = await sendToSession(appSessionId, docked.content, { origin: 'composer', display: docked.display, current, ...(docked.pastedContents !== undefined && { pastedContents: docked.pastedContents }) });
      if (sent.disposition === 'refused' || sent.disposition === 'held') return refuse(sent.reason ?? 'The message was not sent');
      left = docks();
      appendHistory(ipc, appSessionId, { display: docked.display, pastedContents: docked.pastedContents ?? {} }); // P2-F (L118): the host accepted it
      if (!left) return dismissed; // dismissed during the send: the draft is the owner's again, never cleared
      // RW6: the box loses the message's own words alone: what was typed since it left for its line, and came back for the
      // card, is the person's to keep
      const theirs = (doc: ComposerDoc) => {
        const { display, pastedContents } = serializeDraft(doc, { sessionId: conversationOf(appSessionId), cwd: runsWhere(appSessionId) });
        return display === docked.display && JSON.stringify(pastedContents) === JSON.stringify(docked.pastedContents ?? {});
      };
      const box = liveDraftDoc(appSessionId);
      if (box === undefined || theirs(box)) clearComposer(appSessionId);
      else takeOutReturned(appSessionId, theirs);
    }
    useSetup.getState().undock(appSessionId);
    return { ok: true };
  } catch (error) {
    return refuse(error instanceof Error ? error.message : String(error));
  } finally {
    release();
  }
}

// Whether a record card's continuation is in flight (the relay card's poll waits rather than starting a second).
export const isContinuing = (appSessionId: AppSessionId): boolean => useSetup.getState().continuing.has(appSessionId);
// P2-A end

// Cancel and "Back to editing": the retained message back to the editor, then main's hand-back, which clears
// `intent.message` so the composer's held-message gate opens from the fact it closed on. P2-A: a record's card only
// undocks; its message never left the composer's draft and main retains nothing for an acquisition.
export async function releaseMessage(appSessionId: AppSessionId, docked: FirstMessage | null): Promise<HookResult> {
  if (isRecordCard(appSessionId)) {
    useSetup.getState().settle(appSessionId);
    return { ok: true };
  }
  useSetup.getState().settle(appSessionId);
  if (docked !== null) returnMessage(appSessionId, docked);
  const result = await ipc.invoke('session.intent.release', { appSessionId });
  if (!result.ok) {
    toast({ level: 'danger', text: result.error.message, actions: [], dismissible: true });
    return { ok: false, error: result.error.message };
  }
  if (result.value !== null) useSetup.getState().setIntent(result.value);
  return { ok: true };
}

// "Back to editing" on the card a reload restored (the store's UNSENT): the page cannot tell whether main still runs the
// start, so main's hand-back comes first and the message returns to the editor only once main gave it up; a `starting`
// refusal means main is sending it (the card goes when the start's next phase arrives).
export async function reclaimMessage(appSessionId: AppSessionId, docked: FirstMessage | null): Promise<HookResult> {
  const result = await ipc.invoke('session.intent.release', { appSessionId });
  if (!result.ok) {
    const starting = result.error.message.startsWith('starting:');
    toast({ level: starting ? 'info' : 'danger', text: starting ? 'Starting…' : result.error.message, actions: [], dismissible: true });
    return { ok: false, error: result.error.message };
  }
  useSetup.getState().settle(appSessionId);
  if (docked !== null) returnMessage(appSessionId, docked);
  if (result.value !== null) useSetup.getState().setIntent(result.value);
  return { ok: true };
}

// The resolutions of a checkout the failed attempt created and kept (the failure card's, and the empty state's note
// once the card is dismissed). Answers what became of the checkout, which the failure card shows in place of the
// rollback's account.
// A kept checkout is named with its way into the cleanup: until a session runs there no record names it.
export async function resolveWorktree(appSessionId: AppSessionId, resolution: 'discard' | 'keep'): Promise<WorktreeResource | null> {
  const result = await ipc.invoke('session.intent.resolveWorktree', { appSessionId, resolution });
  if (!result.ok) {
    toast({ level: 'danger', text: result.error.message, actions: [], dismissible: true });
    return null;
  }
  const { intent, worktree } = result.value;
  useSetup.getState().setIntent(intent);
  if (resolution === 'keep' && worktree.state === 'kept') {
    const target = cleanupTargetAt(machineOf(intent.appSessionId), worktree, repositoryOf(intent));
    toast({ level: 'info', text: `Worktree ${basename(worktree.path)} kept as this session’s location`, actions: [removeWorktreeAction(target)], dismissible: true });
  }
  return worktree;
}

// ---- a record's resume -------------------------------------------------------------------------------------------

// `session.resume` (the row's explicit Resume, a take-over's resume): P2-A, an acquisition like every other gesture's,
// so it joins a start in flight; a trust or relay card docks in the session's tab, every refusal is a toast naming it.
// Answers whether the session is ready or a card waits.
export async function resumeSession(appSessionId: AppSessionId): Promise<boolean> {
  const store = useSetup.getState();
  store.setInvoking(appSessionId, true);
  try {
    const outcome = await acquireSession(appSessionId, 'resume');
    if (outcome.status === 'ready' || outcome.status === 'needs_trust' || outcome.status === 'relay_unreachable') return true;
    if (outcome.status === 'held') heldToast(appSessionId, outcome.holder, outcome.attach);
    else toast({ id: startNoticeId(appSessionId), level: 'danger', text: acquisitionWords(outcome) ?? 'The session could not start', actions: [], dismissible: true });
    return false;
  } catch (error) {
    toast({ level: 'danger', text: error instanceof Error ? error.message : String(error), actions: [], dismissible: true });
    return false;
  } finally {
    useSetup.getState().setInvoking(appSessionId, false);
  }
}

// ---- closing an unstarted tab ------------------------------------------------------------------------------------

// A draft with nothing in it: no attachments and no text or atom anywhere in the document.
export function isEmptyDraft(draft: SetupIntent['draft']): boolean {
  if (draft === null) return true;
  if (draft.attachments.length > 0) return false;
  const hasContent = (node: unknown): boolean => {
    if (typeof node !== 'object' || node === null) return false;
    const { type, text, content, attrs } = node as { type?: unknown; text?: unknown; content?: unknown; attrs?: { attachments?: unknown } };
    if (type === 'doc' && Array.isArray(attrs?.attachments) && attrs.attachments.length > 0) return true;
    if (type === 'text') return typeof text === 'string' && text.trim().length > 0;
    if (type !== undefined && type !== 'doc' && type !== 'paragraph' && type !== 'hardBreak') return true; // an atom (mention, pasted)
    return Array.isArray(content) && content.some(hasContent);
  };
  return !hasContent(draft.doc);
}

// Whether a chat not started yet holds nothing the person typed (text, attachments, a first message held behind a card) and
// no start of it is under way: what ⌘W closes without asking.
export function isBlankChat(appSessionId: AppSessionId): boolean {
  const setup = useSetup.getState();
  const intent = setup.intents.get(appSessionId);
  if (useSessions.getState().records.has(appSessionId) || isStarting(setup, appSessionId) || startOf(appSessionId) !== undefined) return false;
  if (holdsWork(appSessionId)) return false; // RW9 F2
  if (intent === undefined) return true;
  const liveDoc = liveDraftDoc(appSessionId);
  return (liveDoc === undefined ? isEmptyDraft(intent.draft) : isEmptyDoc(liveDoc)) && intent.message === null;
}

// C5's close guard for a session tab: a session with a record closes as usual; an unstarted one with nothing typed is
// discarded silently; a start in flight keeps the tab; anything typed (or a first message held behind a card) asks, and
// (RW9 F2) so does what still runs in its folder, which ends on the yes.
export async function beforeCloseUnstarted(appSessionId: AppSessionId): Promise<'closed' | 'kept'> {
  const setup = useSetup.getState();
  const intent = setup.intents.get(appSessionId);
  if (intent === undefined || useSessions.getState().records.has(appSessionId)) return 'closed';
  if (isStarting(setup, appSessionId)) {
    toast({ level: 'info', text: 'Starting…', actions: [], dismissible: true });
    return 'kept';
  }
  if (startKeeps(appSessionId)) return 'kept';
  const ends = holdsWork(appSessionId) ? runningWords(await runningThere(appSessionId)) : [];
  if ((holdsWords(intent) || ends.length > 0) && !(await askDiscard(intent, ends))) return 'kept';
  if (startKeeps(appSessionId)) return 'kept'; // the chat came while the question stood
  if (startOf(appSessionId) !== undefined) letGo(appSessionId, ipc); // one not heard of since: its chat, if it comes, has no message
  return (await discardIntent(intent)) ? 'closed' : 'kept';
}

// RW9 F6: a start on another machine that is under way, or whose chat is there and about to have the words, as one here.
function startKeeps(appSessionId: AppSessionId): boolean {
  if (!startHoldsWords(startOf(appSessionId))) return false;
  toast({ level: 'info', text: 'Starting…', actions: [], dismissible: true });
  return true;
}

// Whether something the person wrote in it, or attached, goes with it.
function holdsWords(intent: SetupIntent): boolean {
  const liveDoc = liveDraftDoc(intent.appSessionId);
  return !(liveDoc === undefined ? isEmptyDraft(intent.draft) : isEmptyDoc(liveDoc)) || intent.message !== null;
}

// Discard's question. RW9 F2: of a chat in a folder on another machine it says what goes, what runs there among it, and
// that the folder stays: its row goes by the folder's name.
function askDiscard(intent: SetupIntent, ends: readonly string[]): Promise<boolean> {
  const target = elsewhereFor(intent.appSessionId);
  const folder = target === null ? null : folderNameOf(target);
  const draft = holdsWords(intent);
  if (target === null || folder === null) return confirm({ title: 'Discard this unstarted session?', body: [...ends, ...(draft ? ['Its draft will be lost.'] : [])].join(' '), confirmLabel: 'Discard', destructive: true });
  const body = [...(draft ? [PLACE.discardDraft] : []), ...ends, PLACE.discardKeeps(target.name)].join(' ');
  return confirm({ title: PLACE.discardTitle(folder, target.name), body, confirmLabel: 'Discard', destructive: true });
}

// The intent's discard, asking nothing: false when main refused, which the person is told.
async function discardIntent(intent: SetupIntent): Promise<boolean> {
  const terminalsOn = machinesOf(intent.appSessionId); // RW9 F5: while its tabs still say
  const result = await ipc.invoke('session.intent.discard', { appSessionId: intent.appSessionId });
  if (!result.ok) {
    toast({ level: 'danger', text: result.error.message, actions: [], dismissible: true });
    return false;
  }
  void endAll(intent.appSessionId, terminalsOn); // which no session would have
  // no record names this checkout, so the notice is its way into the cleanup
  const leftover = result.value.leftover?.worktree;
  if (leftover) toast({ level: 'info', text: `Worktree ${leftover.path} was kept`, actions: [removeWorktreeAction(cleanupTargetAt(machineOf(intent.appSessionId), leftover, repositoryOf(intent)))], dismissible: true });
  return true;
}

// ---- an empty chat (UX wave U13a; its plan's Interfaces §E) ---------------------------------------------------------
// What New chat brings back instead of making a second, and closes for the person, and what does not come back after
// a relaunch (connect.ts): nothing typed or attached, no first message held, no attempt to start. A fork, a side thread,
// a remote spawn's intent, a worktree location and a checkout kept from a failed attempt are not empty: bringing one
// forward would start the owner where they did not ask, and closing it would leave a worktree behind a notice. Choices
// that are not typed (a model, a mode, a directory added) leave a chat empty, as they do for a close.

export function isEmptyIntent(intent: SetupIntent): boolean {
  const { progress } = intent;
  return (
    intent.kind === 'create' &&
    intent.lineage === undefined &&
    intent.launchedBy === undefined &&
    (intent.location === null || intent.location.kind === 'directory') &&
    intent.message === null &&
    isEmptyDraft(intent.draft) &&
    progress.worktree === null &&
    progress.lastFailure === null &&
    progress.bootstrap === null &&
    progress.launch === null &&
    progress.send === null
  );
}

// The one definition of an empty chat (the branch review), which New chat's reuse, its close of the other empty chats
// and the relaunch sweep all read: an unstarted chat whose intent is empty, with no start under way, no card or failure
// to show, and nothing on its way to it: no write of its intent unanswered, no prompt or attachment waiting for its
// composer to mount, and an empty editor where one is mounted (read before its draft reaches the intent).
export function isEmptyChat(appSessionId: AppSessionId): boolean {
  const setup = useSetup.getState();
  const intent = setup.intents.get(appSessionId);
  if (intent === undefined || useSessions.getState().records.has(appSessionId) || !isEmptyIntent(intent)) return false;
  if (isStarting(setup, appSessionId) || setup.cards.has(appSessionId) || failureOf(setup, appSessionId) !== null) return false;
  const composer = useComposerStore.getState();
  if (holdsWork(appSessionId)) return false; // RW9 F2: a terminal in its folder, which may run something
  if (writingIntent(appSessionId) || composer.prefills.has(appSessionId) || (composer.attachmentQueue.get(appSessionId)?.length ?? 0) > 0) return false;
  const liveDoc = liveDraftDoc(appSessionId);
  return liveDoc === undefined || isEmptyDoc(liveDoc);
}

// New chat's discard of an empty chat it closes: as the ordinary close's, asking nothing (an intent already gone is
// discarded).
export async function discardEmptyChat(appSessionId: AppSessionId): Promise<boolean> {
  const intent = useSetup.getState().intents.get(appSessionId);
  return intent === undefined || discardIntent(intent);
}
