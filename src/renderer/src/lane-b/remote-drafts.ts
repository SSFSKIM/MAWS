// A session's draft on its machine (P5 O8 M6a, docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md, Interfaces §P):
// the composer's draft, kept on that machine's index (`session.drafts.get` and `.set`), so it outlives this app's run. For
// a lane B session on another machine it is this member's own, a call and an act over the link: `rememberingRemoteDrafts`
// (../composer/editor/drafts.ts) brings its loads and saves here while its machine isn't known to refuse them. For this
// Mac's own sessions it is the row of the machine's owners, whose other devices write it over the link too (RW6), so
// `ipcDrafts` (../composer/editor/controller.ts) keeps it here by the same rules; what only a link needs is skipped.
//
// - One session's saves go one after another (M6a Task 2, item 6): main's adapter takes each as an act, and the machine
//   decides acts concurrently, so two out at once could land in either order. While one is out only the newest waiting
//   is kept: each is the whole document, so those between are superseded.
// - A load while a save waits or is out answers that save's draft, since the machine's may be older than what was typed.
//   So does one after a save the machine didn't take, for this run, until a later save is taken.
// - A `not-offered` (an endpoint older than M6a) hands the newest draft to the caller's fallback, and ./reader-rows.ts
//   hears it. A refusal may be heard first by another session's request: the caller's next save then goes to its fallback
//   and ends this session's saves here (`dropRemoteDraftSaves`), so a save still out, answered later, hands nothing over
//   the newer one (Task 3's review, H1).
// - RW6 (docs/doperpowers/specs/2026-12-27-rw6-operations-design.md, "Two devices, one draft"). A save goes only on top of
//   the version this window's text started from (`bases`): the draft a box took in (`tookRemoteDraft`), or this window's
//   last save. Every other read says only what is kept there (`there`) and moves no base. The machine refuses a save
//   whose `replaces` is no longer what it keeps (STALE_DRAFT_WORDS), and what it keeps is read then: this window's own
//   act that landed after a `timeout` (`unsure`, by its `updatedAt`; a clear leaves no document, and its stamp is the
//   machine's) is no other version, and the save goes again on top of it. Where the draft was sent or cleared elsewhere,
//   nothing kept there can be lost, and words kept off the machine would be, at a quit: the save goes on top of none, so
//   named, and once it is taken one notice says so (`clearedThere`). Another draft there stays as it is, and this
//   window's words stand apart (`apart`): the box keeps them, the window's session storage too, over a reload, nothing is
//   saved there, and one notice says so. That ends when they are sent or cleared here, which leaves the other version
//   alone (the next box to open takes that one in), or when a later save here finds that draft sent or cleared too. The
//   two are never merged.
// - Main answers a save still out at its pending bound `timeout`, and the act may yet land and make a newer one stale, so
//   a `timeout` with nothing newer to send sends the newest again a while later, a few times (M6a's re-review).
// - A save keeps the text there whatever its attachments weigh (M6a's branch review, F3; @shared/sessions/draft-fit.ts):
//   those past one act's bound stay in this run, which loads the draft whole, and the composer is told once; a draft
//   read from the machine names those its machine left there, which is said too, and each save after it names them
//   again, so the machine keeps them (M6a's re-review, K2): left out is not removed. So are those a save's own fitting
//   leaves out, which the machine may hold already (M6a's last pass, L1). A clear takes them off.
// - RW6 (docs/doperpowers/specs/2026-12-27-rw6-intent-report.md, "Where the words are"): a version that a message on its
//   way names is that message's words, not a draft (../stores/intents.ts). A load answers none for it, the box starting
//   from that version all the same, and hands main the words where it has none (after a quit); a box emptied while a line
//   holds that version clears nothing; and it is cleared by its name once the session has the message, or the person let
//   it go (`clearDraftVersion`). The record names it until the store has answered that it is there no more: a save over
//   it was taken (`landed`), or a clear by its name was, or found another version there.
// - UX wave U4a (decision 13; docs/doperpowers/plans/2026-11-12-ux-wave-U4a-composer.md, Interfaces K): a take-back's
//   claim and its settling save (`replaces` given) go once each, in the order of the session's other saves, and their
//   answer is the caller's: nothing here reads what is kept and goes again on their behalf, since a claim answered stale
//   is an earlier store's answer and going again on top of what is kept would stage where nothing fences. One that is
//   taken is this window's last save.
import type { AppSessionId } from '@shared/graph/ids';
import type { CommandName, CommandResult, MawsBridge } from '@shared/ipc/schema';
import type { Intent } from '@shared/ipc/schema/intent';
import { DRAFT_CLAIM, DRAFT_KEPT_WORDS, STALE_DRAFT_WORDS, type Draft } from '@shared/ipc/schema/session';
import { bareOf, isAddress, machineOf } from '@shared/machine/address';
import { fitDraft, nameWithheld, takeWithheld, type Withheld } from '@shared/sessions/draft-fit';
import { useSessions } from '../stores/sessions';
import { useStarts } from '../stores/starts';
import { useSetup } from '../sessions/store';
import { sameChatReader } from '../sessions/chat-member';
import { useMachines } from '../stores/machines';
import { toast } from '../stores/notices';
import { machineName } from '../stores/org-projects';
import { UNREAD, type Unread } from '../composer/editor/unread';
import { attachmentsOf, type ComposerDoc } from '../composer/editor/doc';
import { boxWords, withoutFiles } from '../intents/box-words';
import { draftDoubted, draftGone, draftsNamed, draftStored, intentsListed, lineStands, recordOfDraft, tellWords, withheldDraft } from '../stores/intents';
import { heardReaderRows, isNotOffered } from './reader-rows';

export const REMOTE_DRAFT_WORDS = {
  keptHere: (names: readonly string[], machine: string) => `${names.join(', ')} stays in this window only: too large to keep with the draft on ${machine}`,
  leftThere: (names: readonly string[], machine: string) => `${names.join(', ')} stayed on ${machine}: too large to bring here with the draft`,
  changedThere: 'This draft was also changed on another device. What you typed here is kept in this window only. To see the other version, send or clear this one, then open the session again.',
  clearedThere: 'This draft was sent or cleared on another device. What you typed here is saved as a new draft.',
} as const;

/** The exact base of an interrupted save, and whether the window saw a verified view while waiting. */
type Recovery = { base?: Kept; stranded: boolean; verified: boolean };
/**
 * A session's saves not yet taken: the newest draft handed to `save`, whether a save is out, whether one waits, the
 * newest's sending again after a `timeout` (how many times since it was handed, and the one due), and who waits to hear
 * whether it was taken.
 */
type Saves = { recovery?: Recovery; latest: Draft | null; out: boolean; waiting: boolean; refused(draft: Draft | null): void; resent: number; resend: ReturnType<typeof setTimeout> | null; handed: number; heard: ((taken: boolean) => void)[] };
const saves = new Map<AppSessionId, Saves>();
/** What the machine was last known to keep: no document (`none`) or one, and what a save on top of it names; absent while not known. */
type Kept = { none: boolean; revision: string | null; files?: ReadonlySet<string> };
// Only bytes the store took, or the store's own note on a read. A save names files it left out too, without proving the store has them.
function keptFiles(draft: Draft, left: readonly Withheld[] = []): ReadonlySet<string> {
  const files = attachmentsOf((draft.doc ?? {}) as ComposerDoc);
  return new Set([...files, ...left].map(({ id }) => id));
}
const there = new Map<AppSessionId, Kept>();
/** The version this window's text started from, by its `updatedAt` (null: no document); absent: no box took one in, so a save can only replace none. */
const bases = new Map<AppSessionId, string | null>();
/** This window's saves sent since one was last taken, by `updatedAt` (null: a clear): each may have landed unheard. */
const unsure = new Map<AppSessionId, Set<string | null>>();
/** RW6: this window's saves handed since one was last taken, sent or not: none is there once a later one is. */
const handedOver = new Map<AppSessionId, Set<string>>();
/** This window's words where another draft is kept there (RW6), and the one last said to be. */
const apart = new Map<AppSessionId, Draft>();
const apartSaid = new Map<AppSessionId, string | null>();
/** The sessions whose draft was sent or cleared elsewhere under words typed here: said once those are taken. */
const clearedThere = new Set<AppSessionId>();
const APART = 'maws.draft.apart:';
/** RW6: the kept version a load answered none for, a message's words: what the box that took none in started from. */
const underLine = new Map<AppSessionId, string>();
/** RW6: the versions of the session that somebody waits to hear its store has. */
const hearing = new Map<AppSessionId, Set<{ version: string; files: readonly string[]; heard(): void }>>();
/** A short copy doesn't settle the wait: another read of the same revision can still prove the missing files. */
export function whenKept(appSessionId: AppSessionId, version: string, heard: () => void, files: readonly string[] = []): () => void {
  const waiting = hearing.get(appSessionId) ?? new Set();
  const one = { version, heard, files };
  hearing.set(appSessionId, waiting.add(one));
  hearKept(appSessionId);
  return () => {
    if (waiting.delete(one) && waiting.size === 0 && hearing.get(appSessionId) === waiting) hearing.delete(appSessionId);
  };
}
function hearKept(appSessionId: AppSessionId): void {
  const kept = there.get(appSessionId);
  const waiting = hearing.get(appSessionId);
  if (waiting === undefined || kept === undefined || kept.none) return;
  for (const one of waiting) if (one.version === kept.revision && one.files.every((file) => kept.files?.has(file))) {
    waiting.delete(one);
    one.heard();
  }
  if (waiting.size === 0) hearing.delete(appSessionId);
}
/** RW9 F6: whether files of the draft the session's store has are in this window alone. */
export const keepsFilesHere = (appSessionId: AppSessionId): boolean => wholeHere.has(appSessionId);
/** RW9 F6: whether the session's store has yet to answer for the newest draft handed here, or another one stands there. */
export const draftUnanswered = (appSessionId: AppSessionId): boolean => saves.has(appSessionId) || apart.has(appSessionId);
/** RW6: the sessions main was told hold words kept in this window alone, so a quit asks first. */
const unkept = new Set<AppSessionId>();
function tellUnkept(client: MawsBridge, appSessionId: AppSessionId, held: boolean): void {
  if (unkept.has(appSessionId) === held) return;
  if (held) unkept.add(appSessionId);
  else unkept.delete(appSessionId);
  void client.invoke('intent.unkept', { to: appSessionId, held });
}
/** RW6: the page loaded: main hears again of every session whose words the last one kept in this window alone. */
export function tellAllApart(client: MawsBridge): void {
  try {
    for (const key of Object.keys(sessionStorage)) if (key.startsWith(APART)) tellUnkept(client, key.slice(APART.length) as AppSessionId, true);
  } catch {
    // no page, no storage
  }
}
/** A save refused as stale goes again this many times, each after reading what is kept. */
const STALE_RETRIES = 3;
/** After a `timeout` with nothing newer to send, the newest goes again this long after, at most this many times. */
export const REMOTE_DRAFT_RETRY_MS = 15_000;
const REMOTE_DRAFT_RETRIES = 3;
/** The whole draft of a session whose last save left attachments out there, for this run's loads. */
const wholeHere = new Map<AppSessionId, Draft>();
/** The attachments the machine's last read of a session left there, which its saves name. */
const leftThere = new Map<AppSessionId, Withheld[]>();
/** The attachments last said as kept here, per session, so the same ones are said once. */
const said = new Map<AppSessionId, string>();
/** The sessions whose draft was last said not to be readable, or not kept, so it is said once until it is. */
const unreadSaid = new Set<AppSessionId>();
const unkeptSaid = new Set<AppSessionId>();

/** Whether the session's drafts cross a machine link: another machine's, but for another profile's of this Mac. */
const overLink = (client: MawsBridge, appSessionId: AppSessionId): boolean =>
  isAddress(appSessionId) && machineOf(appSessionId) !== client.localMachine && useMachines.getState().machines.get(machineOf(appSessionId))?.carrier !== 'socket';

function say(client: MawsBridge, appSessionId: AppSessionId, names: readonly string[], words: (names: readonly string[], machine: string) => string): void {
  const key = `${words === REMOTE_DRAFT_WORDS.keptHere ? 'here' : 'there'}:${names.join('\n')}`;
  if (said.get(appSessionId) === key) return;
  said.set(appSessionId, key);
  const machine = isAddress(appSessionId) ? machineName(useMachines.getState().machines, machineOf(appSessionId), client.localMachine) : 'its machine';
  toast({ level: 'warning', text: words(names, machine), actions: [], dismissible: true });
}

let reader = 0;
export function resetRemoteDraftSaves(): void {
  reader += 1;
  saves.clear();
  there.clear();
  bases.clear();
  unsure.clear();
  handedOver.clear();
  apart.clear();
  apartSaid.clear();
  clearedThere.clear();
  underLine.clear();
  hearing.clear();
  unkept.clear();
  try {
    for (const key of Object.keys(sessionStorage)) if (key.startsWith(APART)) sessionStorage.removeItem(key);
  } catch {
    // no page, no storage
  }
  unkeptSaid.clear();
  leftThere.clear();
  wholeHere.clear();
  said.clear();
  unreadSaid.clear();
  order.clear();
}

// ---- this window's words, and what is kept there (RW6) ----------------------------------------------------------------

/** The window's storage of the words that stand apart, which a reload keeps; false where they don't fit (or no page is). */
function stored(appSessionId: AppSessionId, draft: Draft | null): boolean {
  try {
    if (draft === null) sessionStorage.removeItem(APART + appSessionId);
    else sessionStorage.setItem(APART + appSessionId, JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}
function keepApart(client: MawsBridge, appSessionId: AppSessionId, draft: Draft): void {
  tellUnkept(client, appSessionId, true);
  apart.set(appSessionId, draft); // whole, in this page
  const doc = draft.doc as { attrs?: Record<string, unknown> };
  if (!stored(appSessionId, draft) && !stored(appSessionId, { ...draft, doc: { ...doc, attrs: { ...doc.attrs, attachments: [] } } })) stored(appSessionId, null);
}
function heldApart(appSessionId: AppSessionId): Draft | undefined {
  const held = apart.get(appSessionId);
  if (held !== undefined) return held;
  let kept: string | null = null;
  try {
    kept = sessionStorage.getItem(APART + appSessionId);
  } catch {
    // no page, no storage
  }
  if (kept === null) return undefined;
  const draft = JSON.parse(kept) as Draft; // the page was loaded again since
  apart.set(appSessionId, draft);
  if (!bases.has(appSessionId)) bases.set(appSessionId, APART); // which it started from is forgotten, but not what is kept there
  return draft;
}
function endApart(client: MawsBridge, appSessionId: AppSessionId): void {
  tellUnkept(client, appSessionId, false);
  apart.delete(appSessionId);
  stored(appSessionId, null);
}

/** Whether what is kept there is what this window's text started from, or this window's own act that landed unheard. */
function startedFrom(appSessionId: AppSessionId, kept: Kept): boolean {
  const base = bases.get(appSessionId);
  const version = kept.none ? null : kept.revision;
  return (base ?? null) === version || unsure.get(appSessionId)?.has(version) === true;
}

/** Whether this window holds words of the session that must not go over the draft kept there, as last read. */
export function draftStandsApart(appSessionId: AppSessionId): boolean {
  const kept = there.get(appSessionId);
  if (heldApart(appSessionId) !== undefined) return kept?.none !== true;
  return kept !== undefined && !kept.none && unsavedRemoteDraft(appSessionId) !== undefined && !startedFrom(appSessionId, kept);
}

/**
 * A box took the draft in: its text starts from that version (null: none), which the saves name from now on. One loaded
 * from this window's own unsaved words started where they did.
 */
export function tookRemoteDraft(appSessionId: AppSessionId, loaded: Draft | null): void {
  const under = underLine.get(appSessionId);
  underLine.delete(appSessionId);
  if (unsavedRemoteDraft(appSessionId) === undefined) bases.set(appSessionId, loaded?.updatedAt ?? under ?? null);
}

// ---- a message's words as the stored draft (RW6) ----------------------------------------------------------------------

/** The version this window last stored of the session, answered or not, or took in; null: none; undefined: not known. */
export function draftHeldAs(appSessionId: AppSessionId): string | null | undefined {
  const queue = saves.get(appSessionId);
  return queue !== undefined ? (queue.latest?.updatedAt ?? null) : bases.get(appSessionId);
}
/** Whether the session's store has answered that it keeps that version, whole. */
export const draftIsKept = (appSessionId: AppSessionId, version: string): boolean => !saves.has(appSessionId) && bases.get(appSessionId) === version && !wholeHere.has(appSessionId) && !apart.has(appSessionId);
/** Whether that stored draft is the words of a message whose line stands. */
export function lineHolds(appSessionId: AppSessionId, draft: Pick<Draft, 'updatedAt'> | null): boolean {
  const record = draft === null ? null : recordOfDraft(appSessionId, draft.updatedAt);
  return record !== null && !over(record) && lineStands(record.id);
}
/** Its words are done with: the session has them, or the person let them go. Their stored draft is only to be cleared. */
const over = (record: Intent): boolean => record.stands === 'landed' || record.hidden;

/** The store was read: a version it doesn't keep is not stored there, whatever this window last heard of it. */
function noteKept(client: MawsBridge, appSessionId: AppSessionId, kept: string | null): void {
  for (const intent of draftsNamed(appSessionId)) {
    const version = intent.draft!;
    // one still being saved from here is about to be; one whose words nobody holds, or that is done with, never will be
    if (version === kept || version === saves.get(appSessionId)?.latest?.updatedAt) continue;
    void tellWords(client, intent.id, { of: version, ...(version !== draftHeldAs(appSessionId) && (intent.text === null || over(intent)) ? { draft: null } : { stored: false }) });
  }
}
/** Whether the store still keeps that version, asked of it: another device may have saved over it since this window's. */
export async function checkKept(client: MawsBridge, appSessionId: AppSessionId): Promise<void> {
  const read = await inOrder(appSessionId, () => readKept(client, appSessionId));
  if (read.ok) noteKept(client, appSessionId, read.value?.updatedAt ?? null);
}

/** The draft as a box may load it: none where it is a message's words. `kept`: it is what its store answered, not this window's own. */
export async function withoutLine(client: MawsBridge, appSessionId: AppSessionId, draft: Draft | null, kept = true): Promise<Draft | null> {
  const current = sameChatReader();
  await intentsListed(client);
  if (!current()) return null;
  if (draft && withheldDraft(appSessionId, draft.updatedAt)) return null;
  if (kept) noteKept(client, appSessionId, draft?.updatedAt ?? null);
  const record = draft === null ? null : recordOfDraft(appSessionId, draft.updatedAt);
  if (draft === null || record === null) return draft;
  underLine.set(appSessionId, draft.updatedAt);
  const doc = draft.doc as ComposerDoc | null;
  if (over(record)) void clearDraftVersion(client, appSessionId, draft.updatedAt);
  else if (record.text === null && doc !== null) {
    // Recovery of the first message has the original. Don't offer Send again with a link-sized copy while it runs.
    const start = [...useStarts.getState().starts.values()].find((s) => s.message === record.id);
    if (start !== undefined && !useSetup.getState().loaded) {
      // Wait for evidence that the original is missing before falling back to the machine's draft.
      await new Promise<void>((resolve) => {
        const off = useSetup.subscribe(({ loaded }) => {
          if (!loaded && current()) return;
          off();
          resolve();
        });
      });
      const now = recordOfDraft(appSessionId, draft.updatedAt);
      if (!current() || now?.id !== record.id || now.text !== null || over(now)) return null;
    }
    if (start === undefined || !useSetup.getState().intents.get(start.tab as AppSessionId)?.draft) {
      // A recovered media claim may still be awaiting its answer. Give main both versions until it knows.
      const remaining = boxWords(withoutFiles(doc));
      void tellWords(client, record.id, { of: draft.updatedAt, stored: true, ...(record.less ? remaining : boxWords(doc)), ...(record.stands === 'out' && !record.less && { remaining }) });
    }
  }
  return null;
}

/** That version cleared from the session's store, if it still is the one kept; retried a few times where nobody answered. */
export async function clearDraftVersion(client: MawsBridge, appSessionId: AppSessionId, version: string, retries = REMOTE_DRAFT_RETRIES): Promise<void> {
  if (await clearVersion(client, appSessionId, version).catch(() => false)) {
    if (wholeHere.get(appSessionId)?.updatedAt === version) wholeHere.delete(appSessionId);
    if (heldApart(appSessionId)?.updatedAt === version) {
      endApart(client, appSessionId); // it stood apart from another device's, which stays
      if (!saves.has(appSessionId)) bases.set(appSessionId, null);
    }
    return draftGone(client, appSessionId, version);
  }
  if (retries > 0) setTimeout(() => void clearDraftVersion(client, appSessionId, version, retries - 1), REMOTE_DRAFT_RETRY_MS);
}
// The terminal's clear names the revision minted in its transaction. A following edit, even offline,
// now knows exactly what it replaces. Older stores and app sessions keep their void acknowledgement.
function writeDraft(client: MawsBridge, appSessionId: AppSessionId, draft: Draft | null, replaces?: string | null): Promise<CommandResult<'session.drafts.set' | 'session.terminalDraft.set'>> {
  if (draft === null && replaces !== undefined && overLink(client, appSessionId) && useSessions.getState().listed.get(appSessionId)?.lane === 'A') {
    return client.invoke('session.terminalDraft.set', { session: bareOf(appSessionId), draft, replaces }, { machine: machineOf(appSessionId), session: appSessionId });
  }
  return client.invoke('session.drafts.set', { appSessionId, draft, ...(replaces !== undefined && { replaces }) });
}
// Whether the store has answered that it doesn't keep it.
async function clearVersion(client: MawsBridge, appSessionId: AppSessionId, version: string): Promise<boolean> {
  const queue = saves.get(appSessionId);
  if (queue !== undefined && queue.latest?.updatedAt === version) return queueSave(client, appSessionId, null, queue.refused); // still on its way there
  const result = await inOrder(appSessionId, async () => {
    const asked = reader;
    const answer = await writeDraft(client, appSessionId, null, version);
    if (asked !== reader) return answer;
    if (answer.ok && answer.value) there.set(appSessionId, { none: true, revision: answer.value.cleared });
    else there.delete(appSessionId); // read before the next save
    if (answer.ok && !saves.has(appSessionId) && bases.get(appSessionId) === version) bases.set(appSessionId, null);
    return answer;
  });
  return result.ok || isStale(result) || isNotOffered(result) || saidOf(result, 'unknown app session');
}

/** A take-back stages its words where no draft is kept: one that is a message's words makes way, those staying the line's. */
export async function clearUnderLine(client: MawsBridge, appSessionId: AppSessionId): Promise<void> {
  for (const { id, draft } of draftsNamed(appSessionId)) {
    if (!lineStands(id)) continue;
    void tellWords(client, id, { of: draft!, stored: false });
    await clearDraftVersion(client, appSessionId, draft!, 0);
  }
}

function sending(appSessionId: AppSessionId, draft: Draft | null): void {
  unsure.set(appSessionId, (unsure.get(appSessionId) ?? new Set()).add(draft?.updatedAt ?? null));
}

/**
 * A save of this window's was taken, over `replaced`: what is kept there is its own, and no save handed before it can
 * land any more. What another window is saving meanwhile is not known here, so nothing is said of any other version.
 */
function landed(client: MawsBridge, appSessionId: AppSessionId, draft: Draft | null, whole: boolean, replaced: string | null, cleared?: string): void {
  unsure.delete(appSessionId);
  const version = draft?.updatedAt;
  const next = saves.get(appSessionId)?.latest?.updatedAt; // handed since, and still to go
  const before = new Set([...(handedOver.get(appSessionId) ?? []), ...(replaced === null ? [] : [replaced])]);
  for (const one of before) if (one !== version && one !== next) draftGone(client, appSessionId, one);
  handedOver.set(appSessionId, new Set(next === undefined || next === version ? [] : [next]));
  if (version !== undefined && whole) draftStored(client, appSessionId, version);
  endApart(client, appSessionId);
  apartSaid.delete(appSessionId);
  unkeptSaid.delete(appSessionId);
  bases.set(appSessionId, draft?.updatedAt ?? null);
  if (draft !== null) there.set(appSessionId, { none: false, revision: draft.updatedAt, ...(whole && { files: keptFiles(draft) }) });
  else if (cleared !== undefined) there.set(appSessionId, { none: true, revision: cleared });
  else if (overLink(client, appSessionId)) there.delete(appSessionId); // the machine stamped the clear: read before the next save
  else there.set(appSessionId, { none: true, revision: DRAFT_CLAIM });
  if (whole) wholeHere.delete(appSessionId);
  else wholeHere.set(appSessionId, draft!); // the rest stays in this run
  hearKept(appSessionId);
  if (clearedThere.delete(appSessionId) && draft !== null) toast({ level: 'warning', text: REMOTE_DRAFT_WORDS.clearedThere, actions: [], dismissible: true });
}

/** The newest draft of the session the machine doesn't hold whole: a save not yet taken, words that stand apart, or a save that left attachments out. */
export function unsavedRemoteDraft(appSessionId: AppSessionId): Draft | null | undefined {
  const queue = saves.get(appSessionId);
  return queue !== undefined ? queue.latest : (heldApart(appSessionId) ?? wholeHere.get(appSessionId));
}

function tell(queue: Saves | undefined, taken: boolean): void {
  queue?.heard.splice(0).forEach((heard) => heard(taken));
}

/** What this window holds of the session unsaved ends, unanswered saves included: something newer stands in its place. */
export function dropRemoteDraftSaves(client: MawsBridge, appSessionId: AppSessionId): void {
  const queue = saves.get(appSessionId);
  saves.delete(appSessionId);
  tell(queue, false);
  endApart(client, appSessionId);
  clearedThere.delete(appSessionId);
  wholeHere.delete(appSessionId);
}

const saidOf = (result: CommandResult<CommandName>, words: string): boolean => !result.ok && result.error.message.includes(words);
/** Refused for what is kept there: another revision than the one named, or a document where none was. */
const isStale = (result: CommandResult<CommandName>): boolean => saidOf(result, STALE_DRAFT_WORDS) || saidOf(result, DRAFT_KEPT_WORDS);

/** The machine's draft read, what it says of the machine heard and what is kept there known. */
async function readKept(client: MawsBridge, appSessionId: AppSessionId, current?: () => boolean): Promise<CommandResult<'session.drafts.get'>> {
  const asked = reader;
  const result = await client.invoke('session.drafts.get', { appSessionId });
  if (asked !== reader || current?.() === false) return { ok: false, error: { code: 'host_unavailable', message: 'The draft is no longer current' } };
  const link = overLink(client, appSessionId);
  if (link) heardReaderRows(appSessionId, result);
  if (result.ok) {
    unreadSaid.delete(appSessionId);
    // this Mac's own read answers a cleared draft as none, so only the claim names one
    const { withheld } = result.value === null ? { withheld: [] } : takeWithheld(result.value);
    const revision = result.value?.updatedAt ?? (link ? null : DRAFT_CLAIM);
    there.set(appSessionId, result.value === null || result.value.doc === null ? { none: true, revision } : { none: false, revision, files: keptFiles(result.value, withheld) });
    hearKept(appSessionId);
    if (withheld.length > 0) leftThere.set(appSessionId, withheld);
    else leftThere.delete(appSessionId);
  }
  return result;
}

/** The draft there, or this window's own unsaved one; `refused`, the fallback's, if the machine offers none. */
export async function loadRemoteDraft(client: MawsBridge, appSessionId: AppSessionId, refused: () => Draft | null): Promise<Draft | null | Unread> {
  const unsaved = unsavedRemoteDraft(appSessionId);
  if (apart.has(appSessionId)) tellUnkept(client, appSessionId, true); // over a reload too
  if (unsaved !== undefined) return withoutLine(client, appSessionId, unsaved, false);
  const result = await readKept(client, appSessionId);
  if (result.ok) {
    if (result.value === null || result.value.doc === null) return withoutLine(client, appSessionId, null); // none, or cleared there (its stamp now known)
    const { draft, withheld } = takeWithheld(result.value);
    if (withheld.length > 0) say(client, appSessionId, withheld.map((entry) => entry.name), REMOTE_DRAFT_WORDS.leftThere);
    return withoutLine(client, appSessionId, draft);
  }
  if (isNotOffered(result)) return withoutLine(client, appSessionId, refused());
  if (!overLink(client, appSessionId) && saidOf(result, 'unknown app session')) return null; // a session the index does not hold has none
  if (!unreadSaid.has(appSessionId)) console.warn('[composer] the draft could not be read from its machine', result.error.message);
  unreadSaid.add(appSessionId); // the box reads again until it can
  return UNREAD; // UX wave U6b-5a: not read, which is not none
}

/**
 * The draft saved there after the session's saves before it; `refused` takes the newest if the machine offers none. The
 * answer is whether it, or a newer one in its place, was taken once the queue had sent what it held.
 */
export function saveRemoteDraft(client: MawsBridge, appSessionId: AppSessionId, draft: Draft | null, refused: (draft: Draft | null) => void): Promise<boolean> {
  if (draft === null && heldApart(appSessionId) === undefined) {
    const held = draftHeldAs(appSessionId);
    if (typeof held === 'string' && lineHolds(appSessionId, { updatedAt: held })) return Promise.resolve(true); // the line's words, not the empty box's
  }
  return queueSave(client, appSessionId, draft, refused);
}
function queueSave(client: MawsBridge, appSessionId: AppSessionId, draft: Draft | null, refused: (draft: Draft | null) => void): Promise<boolean> {
  if (draft !== null) {
    draftDoubted(client, appSessionId, draft.updatedAt);
    handedOver.set(appSessionId, (handedOver.get(appSessionId) ?? new Set()).add(draft.updatedAt));
  }
  if (heldApart(appSessionId) !== undefined) {
    if (draft !== null) keepApart(client, appSessionId, draft); // then tried: the other draft may be sent or cleared by now
    else {
      endApart(client, appSessionId); // sent or cleared here: the box starts from nothing, and the other version stays
      if (!saves.has(appSessionId)) {
        bases.set(appSessionId, null);
        return Promise.resolve(true);
      }
    }
  }
  const held = saves.get(appSessionId);
  const queue: Saves = held ?? { latest: draft, out: false, waiting: false, refused, resent: 0, resend: null, handed: 0, heard: [] };
  if (held === undefined) saves.set(appSessionId, queue);
  queue.recovery ??= { stranded: false, verified: false };
  queue.recovery.stranded = false; // new typing follows the ordinary rules, not an automatic retry
  queue.latest = draft;
  queue.waiting = true;
  queue.refused = refused;
  queue.resent = 0;
  queue.handed = ++tickets; // in the session's order: a take-back's save taken after it supersedes it
  const taken = new Promise<boolean>((resolve) => queue.heard.push(resolve));
  if (!queue.out) startPump(client, appSessionId, queue);
  return taken;
}

// UX wave U6b-5a (the delta review's fix wave, H2): a write whose route threw instead of answering is a failure, which
// leaves what is kept there to be read again; the queue goes on.
const threw = (appSessionId: AppSessionId): CommandResult<CommandName> => {
  there.delete(appSessionId);
  return { ok: false, error: { code: 'internal', message: 'the route to the machine failed' } };
};

/**
 * UX wave U6b-5a (fix wave 3): settles once the session's saves handed so far have been sent and answered (a `timeout`'s
 * sending again later included only if it is already under way): what an attach waits for before it reads back.
 */
export async function remoteDraftsSent(appSessionId: AppSessionId): Promise<void> {
  for (let turns = 0; turns < 8 && (saves.get(appSessionId)?.out ?? false); turns++) await (order.get(appSessionId)?.tail ?? Promise.resolve());
}

/** A draft as it is sent: fitted to a link, naming what is left out, and what was left out by this fitting. */
function asSent(client: MawsBridge, appSessionId: AppSessionId, draft: Draft | null): { sent: Draft | null; withheld: Withheld[] } {
  if (draft === null || !overLink(client, appSessionId)) return { sent: draft, withheld: [] };
  const left = leftThere.get(appSessionId) ?? [];
  const { draft: fitted, withheld } = fitDraft(nameWithheld(draft, left));
  // M6a's last pass, L1: those this save's own fitting leaves out are named too, since the machine may hold them already
  return { sent: withheld.length === 0 ? fitted : nameWithheld(fitted, [...left, ...withheld]), withheld };
}

/**
 * One draft saved on top of the version it started from: what is kept there is read first when it isn't known, and again
 * after a stale refusal. `apart`: another draft is kept there, which stays (RW6).
 */
async function saveOnce(client: MawsBridge, appSessionId: AppSessionId, draft: Draft | null, current: () => boolean, recovery: Recovery): Promise<CommandResult<CommandName> | { apart: Kept } | null> {
  const expected = recovery.stranded ? recovery.base ?? null : undefined;
  let olderStore = false; // than the claim (DRAFT_CLAIM), so it knows no name for none
  for (let refusals = 0; ; ) {
    const known = there.get(appSessionId);
    if (known === undefined) {
      const read = await readKept(client, appSessionId, current);
      if (!current()) return null;
      if (!read.ok) return read;
    }
    const kept = there.get(appSessionId);
    if (kept === undefined) continue;
    // No new keystroke: even a clear since the cut is another version, not permission to revive the text.
    const own = !kept.none && unsure.get(appSessionId)?.has(kept.revision);
    if (expected !== undefined && kept.revision !== expected?.revision && !own) {
      there.delete(appSessionId);
      return draft === null ? { ok: true, value: undefined } : { apart: kept };
    }
    if (!startedFrom(appSessionId, kept)) {
      if (known !== undefined) {
        there.delete(appSessionId); // as some earlier read found it: read now
        continue;
      }
      const base = bases.get(appSessionId);
      if (typeof base === 'string') draftGone(client, appSessionId, base);
      if (draft !== null && !kept.none) {
        there.delete(appSessionId);
        return { apart: kept };
      }
      bases.set(appSessionId, null);
      if (draft === null) {
        there.delete(appSessionId); // nothing is left here, and what is kept there is not this window's to clear
        wholeHere.delete(appSessionId);
        clearedThere.delete(appSessionId);
        return { ok: true, value: undefined };
      }
      clearedThere.add(appSessionId); // sent or cleared there: these words go on top of none
    }
    const { sent, withheld } = asSent(client, appSessionId, draft);
    recovery.base = kept;
    sending(appSessionId, draft);
    // A lost acknowledgement is not another edit. The read proved this exact write is there.
    const result: Awaited<ReturnType<typeof writeDraft>> = own && kept.revision === draft?.updatedAt
      ? { ok: true, value: undefined }
      : await writeDraft(client, appSessionId, sent, olderStore && kept.revision === DRAFT_CLAIM ? undefined : kept.revision);
    if (!current()) return null;
    if (overLink(client, appSessionId)) heardReaderRows(appSessionId, result);
    if (result.ok) {
      landed(client, appSessionId, draft, withheld.length === 0, kept.none ? null : kept.revision, result.value ? result.value.cleared : undefined);
      if (draft === null) leftThere.delete(appSessionId);
      if (withheld.length === 0) said.delete(appSessionId); // what is left out next is said again
      else say(client, appSessionId, withheld.map((entry) => entry.name), REMOTE_DRAFT_WORDS.keptHere);
      return result;
    }
    there.delete(appSessionId); // `timeout` (it may still land), stale, or lost: what is kept there is read again
    if (!isStale(result) || refusals >= STALE_RETRIES) return result;
    refusals += 1;
    olderStore = kept.revision === DRAFT_CLAIM && saidOf(result, STALE_DRAFT_WORDS);
  }
}

/** The queue ends with its newest words standing apart from the draft kept there, said once for each found there. */
function standApart(client: MawsBridge, appSessionId: AppSessionId, queue: Saves, kept: Kept): void {
  saves.delete(appSessionId);
  wholeHere.delete(appSessionId);
  clearedThere.delete(appSessionId);
  keepApart(client, appSessionId, queue.latest!);
  tell(queue, false);
  if (apartSaid.get(appSessionId) === kept.revision) return;
  apartSaid.set(appSessionId, kept.revision);
  const text = queue.recovery?.stranded && !queue.recovery.base
    ? `MAWS couldn't check the draft on ${machineName(useMachines.getState().machines, machineOf(appSessionId), client.localMachine)}. What you typed stays in this window only.`
    : REMOTE_DRAFT_WORDS.changedThere;
  toast({ level: 'warning', text, actions: [], dismissible: true });
}

/** Only the draft can resume, never a send. A verified view may arrive just before the write fails offline. */
export function resumeRemoteDraft(client: MawsBridge, appSessionId: AppSessionId): void {
  const queue = saves.get(appSessionId);
  if (!queue?.recovery) return;
  if (queue.out) queue.recovery.verified = true;
  else if (queue.recovery.stranded) {
    queue.waiting = true;
    startPump(client, appSessionId, queue);
  }
}

/** Access went away: unsent words stay the writer's, but a later grant must not resume a save. */
export function forgetDraftRecovery(of: (id: AppSessionId) => boolean): void {
  for (const [id, queue] of saves) {
    if (!of(id)) continue;
    delete queue.recovery;
    if (queue.resend !== null) clearTimeout(queue.resend);
    tell(queue, false);
  }
}

// The session's queue takes its place in the session's order; a save handed meanwhile joins it (`waiting`).
function startPump(client: MawsBridge, appSessionId: AppSessionId, queue: Saves): void {
  queue.out = true;
  void inOrder(appSessionId, (ticket) => pump(client, appSessionId, queue, ticket));
}

async function pump(client: MawsBridge, appSessionId: AppSessionId, queue: Saves, ticket: number): Promise<void> {
  if (queue.resend !== null) clearTimeout(queue.resend);
  queue.resend = null;
  let taken = false;
  let timedOut = false;
  let sentOne = false;
  const current = () => saves.get(appSessionId) === queue; // else dropped (a newer save went to the fallback) or reset
  while (queue.waiting && current()) {
    // UX wave U4a: a take-back's save handed since this queue's turn began goes before the newer drafts it holds
    if (sentOne && handedAfter(appSessionId, ticket)) return void inOrder(appSessionId, (next) => pump(client, appSessionId, queue, next));
    queue.waiting = false;
    sentOne = true;
    taken = false;
    timedOut = false;
    const recovery = queue.recovery;
    if (!recovery) break;
    if (!recovery.stranded) delete recovery.base; // a new edit may need a read before its first write
    recovery.verified = false;
    const result = await saveOnce(client, appSessionId, queue.latest, () => current() && recovery === queue.recovery, recovery).catch(() => threw(appSessionId));
    if (result === null) continue;
    if ('apart' in result) {
      if (queue.waiting) continue; // the newest decides: a clear leaves nothing to keep apart
      queue.out = false;
      return standApart(client, appSessionId, queue, result.apart);
    }
    if (isNotOffered(result)) {
      queue.out = false;
      saves.delete(appSessionId);
      tell(queue, false);
      return queue.refused(queue.latest);
    }
    taken = result.ok;
    timedOut = !result.ok && result.error.code === 'timeout';
    recovery.stranded = !result.ok && !queue.waiting && (timedOut || result.error.code === 'host_unavailable');
    if (recovery.stranded && !timedOut) queue.waiting = recovery.verified;
    if (!result.ok && !unkeptSaid.has(appSessionId)) {
      unkeptSaid.add(appSessionId);
      console.warn('[composer] the draft was not kept on its machine', result.error.message);
    }
  }
  queue.out = false;
  if (!current()) return;
  if (taken) saves.delete(appSessionId);
  tell(queue, taken);
  if (taken) return;
  // A save past main's bound may land later, after a newer one it then makes stale there: nobody would send the newest
  // again, so try it on its original base, as after a cut (M6a’s re-review, the enumerated draft path).
  if (timedOut && queue.resent < REMOTE_DRAFT_RETRIES) {
    queue.resent += 1;
    queue.resend = setTimeout(() => {
      queue.resend = null;
      if (!current() || queue.out) return;
      queue.waiting = true;
      startPump(client, appSessionId, queue);
    }, REMOTE_DRAFT_RETRY_MS);
  }
}

// ---- UX wave U4a: the session's order ----------------------------------------------------------------------------------

// Each session's sends go one at a time, in the order they were handed: a run of its ordinary queue, or a take-back's
// one save. Each takes its predecessor when it is handed, so none ever waits on one handed after it; one handed with
// nothing before it starts in that same tick, as a save always has. A run ends however it ends, and the next goes.
const order = new Map<AppSessionId, { tail: Promise<void>; last: number }>();
let tickets = 0;
function inOrder<T>(appSessionId: AppSessionId, run: (ticket: number) => Promise<T>): Promise<T> {
  const ticket = ++tickets;
  const before = order.get(appSessionId);
  const result = before === undefined ? run(ticket) : before.tail.then(() => run(ticket));
  const tail = result.then(
    () => undefined,
    () => undefined,
  );
  order.set(appSessionId, { tail, last: ticket });
  void tail.then(() => {
    if (order.get(appSessionId)?.tail === tail) order.delete(appSessionId);
  });
  return result;
}
/** Whether something of the session was handed after the run holding `ticket`. */
const handedAfter = (appSessionId: AppSessionId, ticket: number): boolean => (order.get(appSessionId)?.last ?? ticket) > ticket;

// ---- UX wave U4a: a take-back's save, sent once in the session's order ------------------------------------------------

/**
 * One save of a take-back (the claim, or the settling save), with the `replaces` given, after the session's saves handed
 * before it and before those handed after it; sent once, its answer the caller's. A stage this machine's link would cut
 * is not sent (`withheld`): a stage must hold every byte. A settling save is an ordinary draft, fitted as any save is.
 * UX wave U6b-5a (finding 4): an attach's save names what the machine answered in its round, which may be none (`null`).
 */
export async function saveRemoteDraftOnce(client: MawsBridge, appSessionId: AppSessionId, draft: Draft | null, replaces: string | null): Promise<CommandResult<'session.drafts.set'> | { withheld: true }> {
  const link = overLink(client, appSessionId);
  if (draft !== null && link && isStage(draft) && fitDraft(draft).withheld.length > 0) return { withheld: true };
  if (draft !== null && !isStage(draft)) draftDoubted(client, appSessionId, draft.updatedAt);
  return inOrder(appSessionId, async (ticket) => {
    const { sent, withheld } = asSent(client, appSessionId, draft);
    const kept = there.get(appSessionId);
    // an attach's save carries this window's unsaved words: said of them as of an ordinary save
    if (unsavedRemoteDraft(appSessionId) && kept?.none && !startedFrom(appSessionId, kept)) clearedThere.add(appSessionId);
    there.delete(appSessionId); // read again before the next ordinary save, unless this one is taken
    sending(appSessionId, draft);
    const result = await writeDraft(client, appSessionId, sent, replaces);
    if (link) heardReaderRows(appSessionId, result);
    if (result.ok) {
      landed(client, appSessionId, draft, withheld.length === 0, replaces, result.value ? result.value.cleared : undefined);
      retireOlderSaves(appSessionId, ticket);
      return { ok: true, value: undefined } as const;
    } else there.delete(appSessionId);
    return result;
  });
}
// This window's ordinary save of the session handed before a take-back's save that was taken is superseded by it, and
// so is its sending again after a `timeout`: it would land over the message (the panel's finding 2). One handed after
// it is newer and stays.
function retireOlderSaves(appSessionId: AppSessionId, ticket: number): void {
  const queue = saves.get(appSessionId);
  if (queue === undefined || queue.handed > ticket) return;
  if (queue.resend !== null) clearTimeout(queue.resend);
  queue.resend = null;
  saves.delete(appSessionId);
  tell(queue, false);
}
const isStage = (draft: Draft): boolean => typeof (draft.doc as { attrs?: { takeBack?: unknown } } | null)?.attrs?.takeBack === 'object';

/** What is kept there now, as the take-back and an attach read it; no base moves (`tookRemoteDraft`). */
export async function readRemoteDraft(client: MawsBridge, appSessionId: AppSessionId): Promise<CommandResult<'session.drafts.get'>> {
  return readKept(client, appSessionId);
}
