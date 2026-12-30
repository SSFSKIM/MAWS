// RW9 F6: a New chat's start on another machine, as the window sees it (docs/doperpowers/specs/
// 2026-12-30-rw9-folder-before-a-chat-design.md, F6; main's half is src/main/intents/starts.ts).
//
// The press (`startChat`) is one: the machine is asked for the word of the folder that is open here, the only thing that
// starts a chat in it, and main then holds the start, whatever becomes of its answer. All that is said of it on the way is
// ../stores/starts.ts, drawn by ./StartLine.tsx, so every window with the chat says the same, and so does the next run.
//
// Once the chat is there (`connectStarts`), in every window: its tab and all that was opened beside it become the
// session's, as they are. The first message is then an ordinary message to it (../intents/press.ts), under the id main holds
// the start by, sent by the window that was pressed in with no box needed; its words stay in the New chat until the
// message's line has them. One whose sending was cut off (main says so: `cut`) isn't sent by itself: its words go to the
// chat's box, and a line there says so (`useUnsent`).
//
// The New chat's own intent has the words until they are the chat's for good, whatever ends meanwhile: the session has
// the message, or its store has the words, as the message's (RW6: the stored draft its record names) or as its box's.
// Only then does the New chat go, and the start's record after it. A run that finds the start with its message on record has
// nothing to send: it gives that message its words back, which no disk of main's has, and what becomes of it is RW6's.
import { create } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import { GRACE_MS } from '@shared/intent/words';
import type { MawsBridge } from '@shared/ipc/schema';
import type { ChatStart } from '@shared/ipc/schema/intent';
import { HOME_CHECKOUT, type SessionSpawnInput } from '@shared/ipc/schema/session';
import type { Draft } from '@shared/ipc/schema/session';
import { FOLDER_STARTS_CAPABILITY } from '@shared/ipc/remote-unavailable';
import { bareOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { takeWithheld } from '@shared/sessions/draft-fit';
import type { Location } from '@shared/sessions/intent';
import { attachmentsOf, docOf, paragraph, type ComposerDoc } from '../composer/editor/doc';
import { docOfDraft, draftOf, draftRevision, isEmptyDoc, liveDraftDoc } from '../composer/editor/drafts';
import { boxOf, giveBackWords, untilStored, watchAcceptedSends } from '../composer/editor/controller';
import { serializeDraft } from '../composer/editor/serialize';
import { goFromBox } from '../composer/editor/submit';
import { boxWords, withoutFiles, type BoxDoc } from '../intents/box-words';
import { press } from '../intents/press';
import { ipc } from '../ipc/client';
import { elsewhereFor, folderStandingOf, placeOf, reasonOf, sayFolder } from '../ipc/place';
import { isRemoteLaneB, useRemoteLaneB } from '../lane-b/remote-session';
import { draftHeldAs, readRemoteDraft, saveRemoteDraft, tookRemoteDraft, whenKept } from '../lane-b/remote-drafts';
import { heldWords, sessionControls } from '../session/controls/controls-for';
import { setStarting } from '../stores/composer';
import { draftGone, intentOf, intentsListed, tellWords, useIntents } from '../stores/intents';
import { toast } from '../stores/notices';
import { useHubAccess } from '../stores/hub-access';
import { useLayout } from '../stores/layout';
import { useMachines } from '../stores/machines';
import { useSessions } from '../stores/sessions';
import { applyStart, followStarts, forgetStart, holdsWords, letGo, startOf, useStarts } from '../stores/starts';
import { useTranscriptStore } from '../stores/transcript';
import { chatVisible, onChatReader, sameChatReader } from './chat-member';
import { intentWritesSettled, writingIntent } from './intent-writes';
import { moveToSession } from './move-to-session';
import { holdsSend, placeStateOf } from './place-state';
import { lowered as loweredTo, lowers, SPAWN_WORDS } from './remote-spawn';
import { conversationOf, runsWhere } from './runs-where';
import { markSpawnedHere } from './spawned-here';
import { samePlace, useRemoteSpawn, type SpawnTarget } from './spawn-target';
import { useSetup } from './store';

/** How long a chat that is there may take to have its record here before its tab moves to it all the same. */
export const RECORD_WAIT_MS = 3_000;
/** How long the first message waits for the chat to take one before it is handed over, and refused, all the same. */
export const TAKES_WAIT_MS = 10_000;
/** A window that doesn't show the New chat lets one that does have its words first. */
export const SHOWN_FIRST_MS = 1_000;

/** What couldn't be read, or let go, is tried again this long after. */
const AGAIN_MS = 2_000;
/** The files the New chat's intent keeps with a message on its way, at most: one request to this Mac's services has room for no more. */
const WHOLE_MAX_BYTES = 32 * 1024 * 1024;
export const fitsFirstMessage = (doc: ComposerDoc): boolean => attachmentsOf(doc).reduce((sum, { bytes }) => sum + bytes, 0) <= WHOLE_MAX_BYTES;
export const UNSAVED_WORDS = 'Not started: your message couldn’t be saved on this Mac first';

/** Whether the machine starts a chat in the folder that is open there, and answers for the chat before its first message. */
export const startsInFolders = (machine: MachineRef): boolean => useMachines.getState().machines.get(machine)?.capabilities?.includes(FOLDER_STARTS_CAPABILITY) === true;

/** The chats whose first message wasn't sent, by session: `why`, where it was refused rather than held back. */
export const useUnsent = create<{ unsent: ReadonlyMap<AppSessionId, { machine: string; why: string | null; at: number }> }>()(() => ({ unsent: new Map() }));
export function dropUnsent(session: AppSessionId): void {
  useUnsent.setState((s) => {
    if (!s.unsent.has(session)) return s;
    const unsent = new Map(s.unsent);
    unsent.delete(session);
    return { unsent };
  });
}

/** `version`: the New chat's stored draft that is these words. */
interface Pressed { message: string; doc: ComposerDoc; version: string; lower?: () => void /* the press again in the stricter mode, where its machine refuses this one */ }
/** By New chat, what this window's press was of: its words are here whole, files and all, until they are in the chat. */
const pressed = new Map<AppSessionId, Pressed>();
/** The messages of the starts this window is moving into their chats. */
const moving = new Set<string>();
/** The mode each start of this window was asked for in, by message. */
const modes = new Map<string, string>();
/** Of a start this window made; another's, or the last run's, isn't known here. */
export const modeOfStart = (message: string): string | undefined => modes.get(message);
/** Those that were asked again in the stricter mode, by message. */
const lowered = new Set<string>();
/** Tests: a window that has just loaded. */
export function resetStarts(): void {
  pressed.clear();
  moving.clear();
  modes.clear();
  lowered.clear();
  useStarts.setState({ starts: new Map() });
  useUnsent.setState({ unsent: new Map() });
}

// ---- the press ----------------------------------------------------------------------------------------------------

export interface ChatStartRequest {
  from: AppSessionId; // the New chat
  target: SpawnTarget;
  doc: ComposerDoc;
  intent: { model: string | null; effort: string | null; location: Location | null }; // as drawn; the stored one, once its writes settle, wins
  mode: string; // as drawn, likewise
  own?: string; // the person's default mode (./remote-spawn.ts, `lowers`)
  /** The New chat's stored draft: these words are in it before the start leaves. */
  keep(draft: Draft | null): Promise<{ ok: boolean }>;
}

/** Join the choice's first open. Asking by path again could return a replacement while the original answer is in flight. */
export async function openedForStart(tab: AppSessionId, target: SpawnTarget): Promise<SpawnTarget | string> {
  const unknown = `Not started: couldn’t confirm the folder on ${target.name}`;
  const said = folderStandingOf(tab);
  if (said?.at === 'opening') {
    const until = Date.now() + GRACE_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), GRACE_MS); });
    const answer = await Promise.race([said.answer, expired]).finally(() => clearTimeout(timer));
    if (!answer?.ok || Date.now() >= until) return unknown;
    const now = elsewhereFor(tab);
    if (now === null || !samePlace(target, now)) return 'Not started: the project changed';
    // Another window can open the same path in parallel and publish a different folder first.
    if (answer.value.status === 'open') return now.folder?.binding === answer.value.binding ? now : unknown;
    if (answer.value.reason !== 'owners-only') return unknown;
  }
  const place = placeStateOf(tab);
  return elsewhereFor(tab) === target && place?.is === 'no' && place.spawnOnly ? target : unknown;
}

/** Starts the chat; what becomes of it is the start's to say (../stores/starts.ts), from this step on. */
export async function startChat(request: ChatStartRequest, client: MawsBridge = ipc, instead?: 'default'): Promise<void> {
  const { from, target, doc, intent: drawn, keep } = request;
  const { machine, name, checkout } = target;
  if (checkout === null || !chatVisible(from, true)) return;
  const current = sameChatReader();
  const message = crypto.randomUUID();
  const start: ChatStart = { tab: from, machine, name, message, pressedAt: Date.now(), stands: 'going', asking: false, cut: false, session: null, why: null };
  const mine = () => startOf(from)?.message === message;
  const was = useSetup.getState().intents.has(from);
  const ended = (why: ChatStart['why']) => mine() && applyStart({ ...start, stands: 'not-started', why });
  const version = draftRevision();
  pressed.set(from, { message, doc, version });
  applyStart(start);
  const whole = fitsFirstMessage(doc);
  const kept = keep(draftOf(doc, version, { whole })).catch(() => ({ ok: false }));
  let selected = target;
  if (target.folder === undefined && checkout !== HOME_CHECKOUT) {
    const opened = await openedForStart(from, target);
    if (!current() || !mine()) return;
    if (typeof opened === 'string') return void ended({ from: 'link', reason: 'unsaid', words: opened });
    selected = opened;
  }
  const { folder } = selected;
  if (writingIntent(from)) await intentWritesSettled(from);
  if (!current()) return;
  const stored = useSetup.getState().intents.get(from);
  const intent = stored ?? drawn;
  const mode = loweredTo(instead, stored?.permissionMode ?? request.mode);
  modes.set(message, mode);
  if (mode === instead) lowered.add(message);
  else if (instead === undefined && lowers(mode, request.own)) pressed.set(from, { message, doc, version, lower: () => void (current() && startChat({ ...request, target: selected }, client, 'default')) });
  let word: string | undefined;
  if (folder !== undefined) {
    const asked = await client.invoke('folder.entry', { binding: folder.binding }, { machine }).catch(() => null);
    if (asked === null || !asked.ok) return void ended({ from: 'link', reason: 'offline' });
    if (asked.value.status === 'refused') return void ended({ from: 'folder', reason: asked.value.reason });
    word = asked.value.word;
  }
  if (!(await kept).ok) return void ended({ from: 'link', reason: 'unsaid', words: UNSAVED_WORDS });
  if (!current()) return;
  if (!mine()) return;
  if (was && !useSetup.getState().intents.has(from)) return void (pressed.delete(from), forgetStart(from)); // discarded in another window meanwhile
  if (target.folder === undefined && checkout !== HOME_CHECKOUT && elsewhereFor(from) !== selected) return void ended({ from: 'link', reason: 'unsaid', words: 'Not started: the project changed' });
  const spawn: SessionSpawnInput = {
    checkout: folder?.path ?? checkout, // the real path, which its machine compares; the other may be a link's
    permission_mode: mode,
    ...(intent.model !== null && { model: intent.model }),
    ...(intent.effort !== null && { effort: intent.effort }),
    // the Worktree box is the local project's: it goes with that project's checkout there alone
    ...(target.key !== null && intent.location?.kind === 'newWorktree' && { worktree: intent.location.name }),
    ...(target.trust === 'accepted' && { trust: 'accepted' as const }),
    ...(word !== undefined && { folder: word }),
    until: 'ready',
  };
  const { tab, pressedAt } = start;
  const begun = await client.invoke('intent.startChat', { tab, machine, name, message, pressedAt, spawn });
  if (!begun.ok) return void ended({ from: 'link', reason: 'unsaid', words: begun.error.message });
  if (!begun.value.joined) return;
  // another window's press was first: the chat is that one's, and so are its words
  if (pressed.get(from)?.message === message) pressed.delete(from);
  const all = await client.invoke('intent.starts', undefined);
  const theirs = all.ok ? all.value.starts.find((one) => one.tab === tab) : undefined;
  if (!mine()) return;
  if (theirs === undefined) forgetStart(tab);
  else applyStart(theirs);
}

// ---- the chat is there ---------------------------------------------------------------------------------------------

type Store = { subscribe(listener: () => void): () => void };
/** Settles once `is`, asked at each change of the stores, or after `ms`. */
function until(is: () => boolean, stores: readonly Store[], ms?: number): Promise<void> {
  return new Promise((resolve) => {
    if (is()) return resolve();
    const done = () => {
      offs.forEach((off) => off());
      clearTimeout(timer);
      resolve();
    };
    const offs = stores.map((store) => store.subscribe(() => is() && done()));
    const timer = ms === undefined ? undefined : setTimeout(done, ms);
  });
}

async function moveIn(start: ChatStart, client: MawsBridge): Promise<void> {
  const from = start.tab as AppSessionId;
  const to = start.session as AppSessionId;
  const { message } = start;
  const current = sameChatReader();
  const cut = () => startOf(from)?.cut !== false;
  const mine = pressed.get(from)?.message === message ? pressed.get(from)! : null;
  await until(() => useSessions.getState().records.has(to), [useSessions], RECORD_WAIT_MS);
  const takes = () => isRemoteLaneB(to) && sessionControls(to, client)?.capability('send').available === true;
  if (mine !== null) await until(() => cut() || takes(), [useSessions, useRemoteLaneB, useStarts], TAKES_WAIT_MS);
  else {
    await until(() => useSetup.getState().loaded, [useSetup]);
    // the window that was pressed in first, if it is there; and what was changed here since the cut is stored by then
    if (cut() && useLayout.getState().shown !== from) await new Promise((resolve) => setTimeout(resolve, SHOWN_FIRST_MS));
  }
  await intentsListed(client);
  if (!current()) return;
  const shown = mine === null ? undefined : liveDraftDoc(from); // before the tab moves; another window's box may never have shown these words
  const taken = await client.invoke('intent.startTake', { tab: from });
  if (!current()) return;
  if (!taken.ok || !taken.value.won) {
    // Main follows every started session. Its record here confirms the destination even while
    // another window retains the New chat as a backup (an attachment too large to store there).
    // Discard of that backup is also confirmation; a failed recovery leaves it in place.
    const confirmed = () => !start.cut || useSessions.getState().records.has(to) || !useSetup.getState().intents.has(from);
    await until(() => confirmed() || startOf(from) !== start, [useSetup, useStarts, useSessions]);
    if (!current()) return;
    if (confirmed()) return moveToSession(from, to, client);
    const next = startOf(from); // main offers the same start again if the winning window closed
    if (next?.message === message) return moveIn(next, client);
    return;
  }

  // Only the winner can release the start. Check that its chat is still there before moving any
  // tools. A message already held with a live session needs no draft.
  let recovered: Draft | null = null;
  if (mine === null && (!useSessions.getState().records.has(to) || !intentOf(message))) {
    let denied = 0;
    for (;;) {
      if (!current() || startOf(from)?.message !== message) return;
      const read = await readRemoteDraft(client, to);
      if (!current() || startOf(from)?.message !== message) return;
      if (read.ok) {
        recovered = read.value;
        break;
      }
      // Grade means missing or not ours, but also a new session still being placed (remote.ts,
      // refusedWhileOpening). Keep the grace for that answer only. A failed read proves nothing.
      const refusal = (read.error.issues as { refusal?: unknown } | null)?.refusal;
      denied = refusal === 'grade' ? denied + 1 : 0;
      // If the machine left before launch there is no link to answer "removed".
      const roster = useMachines.getState();
      const departed = roster.whole && !roster.machines.has(start.machine) && useHubAccess.getState().member !== null;
      if (departed || denied >= 3 || refusal === 'removed' || refusal === 'not-offered' || read.error.message === `unknown app session: ${bareOf(to)}`) {
        toast({ level: 'warning', text: `Can’t open the chat on ${start.name}. Your draft is still in New chat.`, actions: [], dismissible: true });
        return over(from, client);
      }
      await new Promise((resolve) => setTimeout(resolve, AGAIN_MS));
    }
  }
  markSpawnedHere(to);
  let landed: string | null = null;
  const left = intentOf(message) !== undefined;
  if (!left && taken.value.sends && mine !== null) landed = await sendFirst(start, to, mine.doc, client);
  else {
    const doc = shown ?? (await wordsOf(from, mine));
    if (!current()) return;
    const kept = left ? asMessage(client, to, message, doc, false) : doc === null || isEmptyDoc(doc) ? null : giveBack(client, to, lacking(recovered, doc), start.name, null);
    moveToSession(from, to, client);
    await kept;
  }
  if (!current()) return;
  if (landed !== null) draftGone(client, to, landed);
  pressed.delete(from);
  // the New chat first: a run that finds the start without it has nothing left to do
  for (;;) {
    if (!current()) return;
    const discarded = await client.invoke('session.intent.discard', { appSessionId: from });
    if (discarded.ok) break;
    console.warn('[sessions] the New chat was not discarded after its start', discarded.error.message);
    await new Promise((resolve) => setTimeout(resolve, AGAIN_MS));
  }
  if (current()) await over(from, client);
}

async function over(tab: string, client: MawsBridge): Promise<void> {
  await client.invoke('intent.startOver', { tab });
  forgetStart(tab);
}

/** The New chat's words with no box of it open: those it was pressed with, whole, unless they were changed since. */
async function wordsOf(from: AppSessionId, mine: Pressed | null): Promise<ComposerDoc | null> {
  await intentWritesSettled(from);
  const intent = useSetup.getState().intents.get(from);
  if (mine !== null && (intent === undefined || intent.draft?.updatedAt === mine.version)) return mine.doc;
  return docOfDraft(intent?.draft ?? null);
}

/** What of the words and files the chat's stored draft lacks: a run before this one may have put them there. */
function lacking(kept: Draft | null, doc: ComposerDoc): ComposerDoc | null {
  if (kept === null) return doc;
  const { draft, withheld } = takeWithheld(kept);
  const there = docOfDraft(draft);
  const words = doc.content ?? [];
  if (there === null || JSON.stringify((there.content ?? []).slice(0, words.length)) !== JSON.stringify(words)) return doc;
  const files = new Set([...attachmentsOf(there), ...withheld].map(({ id }) => id));
  const rest = attachmentsOf(doc).filter(({ id }) => !files.has(id));
  return rest.length === 0 ? null : docOf([paragraph()], rest);
}

/** Into the chat's box, unsent: settles once they are there for good. */
async function giveBack(client: MawsBridge, to: AppSessionId, doc: ComposerDoc | null, machine: string, why: string | null): Promise<void> {
  useUnsent.setState((s) => ({ unsent: new Map(s.unsent).set(to, { machine, why, at: Date.now() }) }));
  if (doc !== null) await boxHas(client, to, doc);
}
/** Settles once the chat's store has all that is in its box, or the person has sent it and that message is on its own. */
async function boxHas(client: MawsBridge, to: AppSessionId, doc: ComposerDoc): Promise<void> {
  let shown = false;
  let off = () => {};
  const sent = new Promise<void>((resolve) => (off = watchAcceptedSends(to, () => shown && resolve()))).then(() => {
    const last = [...useIntents.getState().intents.values()].filter((one) => one.kind === 'message' && one.to === to).sort((a, b) => b.pressedAt - a.pressedAt)[0];
    return last && until(() => settled(last.id) || intentOf(last.id)?.stands === 'waits', [useIntents]);
  });
  void giveBackWords(client, to, doc, null).then(() => (shown = true));
  await Promise.race([untilStored(to), sent]);
  off();
}

/** Nothing of that message is this window's to keep: the session has it, or the person let it go. */
const settled = (id: string): boolean => {
  const now = intentOf(id);
  return now === undefined || now.stands === 'landed' || now.hidden;
};

/**
 * The first message has its record, and is as any other (RW6): settles once the session has it, the person let it go, or
 * the chat's store has its words whole under the version the record names. `store`: they are put there from here; a later
 * run doesn't, for the box may have had other words since.
 */
async function asMessage(client: MawsBridge, to: AppSessionId, id: string, doc: ComposerDoc | null, store: boolean): Promise<void> {
  const record = intentOf(id);
  const ends = [until(() => settled(id), [useIntents])];
  let off = () => {};
  if (record !== undefined && doc !== null && !settled(id)) {
    const words = record.less ? withoutFiles(doc) : doc;
    // A box opened before recovery may have supplied only the files that fitted over the link.
    const files = attachmentsOf(words).map(({ id }) => id);
    const line = record.doc as BoxDoc | null;
    const shown = new Set(line?.from === 'box' ? attachmentsOf(line.doc).map(({ id }) => id) : []);
    if (record.text === null || files.some((file) => !shown.has(file))) void tellWords(client, id, boxWords(words));
    const { draft } = record;
    if (draft !== null) {
      ends.push(new Promise((resolve) => (off = whenKept(to, draft, resolve, files))));
      if (store && draftHeldAs(to) === undefined) tookRemoteDraft(to, null); // the chat had no draft when it was sent: one from another device since stays, and is said
      if (store) void saveRemoteDraft(client, to, draftOf(words, draft, { whole: true }), () => {});
    }
  }
  await Promise.race(ends);
  off();
}

/** The first message, to the chat: settles once its words are there for good. The version of its draft, where it landed before that was stored. */
async function sendFirst(start: ChatStart, to: AppSessionId, doc: ComposerDoc, client: MawsBridge): Promise<string | null> {
  const current = sameChatReader();
  const conversation = conversationOf(to);
  const cwd = runsWhere(to);
  const s = serializeDraft(doc, { sessionId: conversation, cwd, literal: true });
  const controls = sessionControls(to, client);
  const version = draftRevision();
  const answer = await press(
    client,
    { id: start.message, to, words: boxWords(doc, s.display), conversation, draft: { version, stored: false }, files: attachmentsOf(doc).length > 0, box: { back: () => current() && boxOf(client, to, doc, null).back() } },
    controls === null ? async () => ({ disposition: 'refused', started: false, reason: heldWords(to) }) : goFromBox(client, controls, { appSessionId: to, s, doc, cwd }),
  );
  if (!current()) return null;
  moveToSession(start.tab as AppSessionId, to, client);
  useTranscriptStore.getState().requestSendFollow(to);
  if (answer.line !== null) {
    await asMessage(client, to, answer.line, doc, true);
    return null;
  }
  const { disposition, reason } = answer.result;
  if (disposition !== 'refused' && disposition !== 'held') return version;
  const why = answer.error instanceof Error ? answer.error.message : (reason ?? null);
  // a card that holds the message says so itself
  await (disposition === 'held' ? boxHas(client, to, doc) : giveBack(client, to, doc, start.name, why));
  return null;
}

// ---- every window, from load on ------------------------------------------------------------------------------------

/** The box of a New chat whose start is on its way is not the person's to change, in any window. */
function hold(before: ReadonlyMap<string, ChatStart>, now: ReadonlyMap<string, ChatStart>): void {
  for (const tab of new Set([...before.keys(), ...now.keys()])) if (holdsWords(before.get(tab)) !== holdsWords(now.get(tab))) setStarting(tab as AppSessionId, holdsWords(now.get(tab)));
}

/** A start refused for its folder: the folder's own word is every tool's of the chat, and where that closes Send, it is all there is to say. */
function sayPlace(start: ChatStart, client: MawsBridge): void {
  const tab = start.tab as AppSessionId;
  const target = elsewhereFor(tab);
  if (start.stands !== 'not-started' || start.why?.from !== 'folder' || target === null || target.machine !== start.machine) return;
  if (placeOf(tab).at === 'folder') sayFolder(tab, target, { at: 'refused', reason: reasonOf(start.why.reason) });
  if (holdsSend(placeStateOf(tab))) letGo(tab, client);
}

export function connectStarts(client: MawsBridge = ipc): () => void {
  const look = (now: ReadonlyMap<string, ChatStart>, before: ReadonlyMap<string, ChatStart>) => {
    hold(before, now);
    for (const start of now.values()) {
      const tab = start.tab as AppSessionId;
      if (start.stands === 'started' && !moving.has(start.message)) {
        const current = sameChatReader();
        moving.add(start.message);
        void moveIn(start, client)
          .then(() => void (lowered.delete(start.message) && current() && toast({ level: 'info', text: SPAWN_WORDS.lowered(start.name), actions: [], dismissible: true })))
          .catch((error: unknown) => console.error('[sessions] a chat that started could not be brought in', error))
          .finally(() => current() && moving.delete(start.message));
      }
      if (before.get(tab) === start || start.stands !== 'not-started') continue;
      const mine = pressed.get(tab);
      // not by itself once the press was cut off: the person may have left it by then
      if (!start.cut && start.why?.from === 'link' && start.why.reason === 'ceiling' && mine?.message === start.message && mine.lower !== undefined) {
        mine.lower();
        continue;
      }
      pressed.delete(tab);
      sayPlace(start, client);
    }
  };
  let was = useRemoteSpawn.getState().chosen;
  const offs = [
    onChatReader(() => {
      pressed.clear(); // a start that comes back later recovers its draft, never an automatic first Send
      moving.clear();
      modes.clear();
      lowered.clear();
      useUnsent.setState({ unsent: new Map() });
    }),
    useStarts.subscribe((s, p) => void (s.starts !== p.starts && look(s.starts, p.starts))),
    // set elsewhere: what was said of the place before, and a start whose machine is away, are let go
    useRemoteSpawn.subscribe(({ chosen }) => {
      const before = was;
      was = chosen;
      for (const { tab, stands, cut, machine } of useStarts.getState().starts.values()) {
        const [then, now] = [before.get(tab as AppSessionId), chosen.get(tab as AppSessionId)];
        if (then === now || then === undefined || then.machine !== machine || (now !== undefined && samePlace(now, then))) continue;
        if (stands === 'not-started' || stands === 'unknown' || (stands === 'going' && cut)) letGo(tab as AppSessionId, client);
      }
      for (const start of useStarts.getState().starts.values()) sayPlace(start, client); // one of the last run, its chat's place told only now
    }),
    // the person sent it, or something else: the line has nothing more to say
    useIntents.subscribe(() => {
      for (const [session, { at }] of useUnsent.getState().unsent) if ([...useIntents.getState().intents.values()].some((one) => one.kind === 'message' && one.to === session && one.pressedAt >= at)) dropUnsent(session);
    }),
    followStarts(client),
  ];
  return () => offs.forEach((off) => off());
}

/** Whether the chat's home there is where it starts, for the words of a refusal. */
export const startsAtHome = (tab: AppSessionId): boolean => elsewhereFor(tab)?.checkout === HOME_CHECKOUT;
