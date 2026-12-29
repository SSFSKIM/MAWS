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
// chat's box, and a line there says so (`useUnsent`). The start's record goes only once the words are in the chat or
// its box's stored draft, and the New chat's own intent, which has them until then, after it.
import { create } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import type { ChatStart } from '@shared/ipc/schema/intent';
import { HOME_CHECKOUT, type SessionSpawnInput } from '@shared/ipc/schema/session';
import type { Draft } from '@shared/ipc/schema/session';
import { FOLDER_STARTS_CAPABILITY } from '@shared/ipc/remote-unavailable';
import type { MachineRef } from '@shared/machine/ref';
import type { Location } from '@shared/sessions/intent';
import { attachmentsOf, type ComposerDoc } from '../composer/editor/doc';
import { docOfDraft, draftOf, isEmptyDoc, liveDraftDoc } from '../composer/editor/drafts';
import { boxOf, giveBackWords } from '../composer/editor/controller';
import { serializeDraft } from '../composer/editor/serialize';
import { goFromBox } from '../composer/editor/submit';
import { boxWords } from '../intents/box-words';
import { press } from '../intents/press';
import { ipc } from '../ipc/client';
import { elsewhereFor, placeOf, reasonOf, sayFolder } from '../ipc/place';
import { isRemoteLaneB, useRemoteLaneB } from '../lane-b/remote-session';
import { readRemoteDraft } from '../lane-b/remote-drafts';
import { heldWords, sessionControls } from '../session/controls/controls-for';
import { setStarting } from '../stores/composer';
import { intentOf, intentsListed, useIntents } from '../stores/intents';
import { useMachines } from '../stores/machines';
import { useSessions } from '../stores/sessions';
import { applyStart, followStarts, forgetStart, holdsWords, startOf, useStarts } from '../stores/starts';
import { useTranscriptStore } from '../stores/transcript';
import { intentWritesSettled, writingIntent } from './intent-writes';
import { moveToSession } from './move-to-session';
import { holdsSend, placeStateOf } from './place-state';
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

/** By New chat, what this window's press was of: its words are here whole, files and all, until they are in the chat. */
const pressed = new Map<AppSessionId, { message: string; doc: ComposerDoc }>();
/** The messages of the starts this window is moving into their chats. */
const moving = new Set<string>();
/** Tests: a window that has just loaded. */
export function resetStarts(): void {
  pressed.clear();
  moving.clear();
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
  /** The New chat's stored draft: these words are in it before the start leaves. */
  keep(draft: Draft | null): Promise<unknown>;
}

/** Starts the chat; what becomes of it is the start's to say (../stores/starts.ts), from this step on. */
export async function startChat({ from, target, doc, intent: drawn, mode, keep }: ChatStartRequest, client: MawsBridge = ipc): Promise<void> {
  const { machine, name, checkout, folder } = target;
  if (checkout === null) return;
  const message = crypto.randomUUID();
  const start: ChatStart = { tab: from, machine, name, message, pressedAt: Date.now(), stands: 'going', asking: false, cut: false, session: null, why: null };
  const mine = () => startOf(from)?.message === message;
  const ended = (why: ChatStart['why']) => mine() && applyStart({ ...start, stands: 'not-started', why });
  pressed.set(from, { message, doc });
  applyStart(start);
  const kept = keep(draftOf(doc, new Date().toISOString())).catch(() => {});
  if (writingIntent(from)) await intentWritesSettled(from);
  const settled = useSetup.getState().intents.get(from);
  const intent = settled ?? drawn;
  let word: string | undefined;
  if (folder !== undefined) {
    const asked = await client.invoke('folder.entry', { binding: folder.binding }, { machine }).catch(() => null);
    if (asked === null || !asked.ok) return void ended({ from: 'link', reason: 'offline' });
    if (asked.value.status === 'refused') return void ended({ from: 'folder', reason: asked.value.reason });
    word = asked.value.word;
  }
  await kept;
  const spawn: SessionSpawnInput = {
    checkout,
    permission_mode: (settled?.permissionMode ?? mode) as SessionSpawnInput['permission_mode'],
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

/** The person lets go of what is said of the chat's start. */
export function letGo(tab: AppSessionId, client: MawsBridge = ipc): void {
  forgetStart(tab);
  void client.invoke('intent.startOver', { tab });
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

/** Whether the person has written to the chat since the press: its box had the words by then. */
const writtenTo = (to: string, { message, pressedAt }: ChatStart): boolean =>
  [...useIntents.getState().intents.values()].some((one) => one.kind === 'message' && one.to === to && one.id !== message && one.pressedAt > pressedAt);

async function moveIn(start: ChatStart, client: MawsBridge): Promise<void> {
  const from = start.tab as AppSessionId;
  const to = start.session as AppSessionId;
  const { message } = start;
  const now = () => startOf(from);
  const cut = () => now()?.cut !== false;
  const mine = pressed.get(from)?.message === message ? pressed.get(from)! : null;
  await until(() => useSessions.getState().records.has(to), [useSessions], RECORD_WAIT_MS);
  const takes = () => isRemoteLaneB(to) && sessionControls(to, client)?.capability('send').available === true;
  if (mine !== null) await until(() => cut() || takes(), [useSessions, useRemoteLaneB, useStarts], TAKES_WAIT_MS);
  else {
    await until(() => useSetup.getState().loaded, [useSetup]);
    if (cut() && liveDraftDoc(from) === undefined) await new Promise((resolve) => setTimeout(resolve, SHOWN_FIRST_MS));
  }
  const shown = liveDraftDoc(from); // before the tab moves
  const taken = await client.invoke('intent.startTake', { tab: from });
  if (!taken.ok || !taken.value.won) return moveToSession(from, to, client);
  markSpawnedHere(to);
  if (taken.value.sends && mine !== null) {
    await sendFirst(start, to, mine.doc, client);
    if (now()?.message === message) await over(from, client);
  } else {
    const doc = shown ?? mine?.doc ?? docOfDraft(useSetup.getState().intents.get(from)?.draft ?? null);
    await intentsListed(client);
    const kept = doc === null || isEmptyDoc(doc) || writtenTo(to, start) || (mine === null && (await holdsAlready(client, to, doc))) ? null : giveBack(client, to, doc, start.name, null);
    moveToSession(from, to, client);
    if (kept !== null) await Promise.race([kept, until(() => writtenTo(to, start), [useIntents])]);
    await over(from, client);
  }
  pressed.delete(from);
  // the last copy of the words that isn't the chat's
  const discarded = await client.invoke('session.intent.discard', { appSessionId: from });
  if (!discarded.ok) console.warn('[sessions] the New chat was not discarded after its start', discarded.error.message);
}

async function over(tab: string, client: MawsBridge): Promise<void> {
  await client.invoke('intent.startOver', { tab });
  forgetStart(tab);
}

/** Whether a run before this one put them there, and ended before it could say so. */
async function holdsAlready(client: MawsBridge, to: AppSessionId, doc: ComposerDoc): Promise<boolean> {
  const read = await Promise.race([readRemoteDraft(client, to), new Promise<null>((resolve) => setTimeout(() => resolve(null), RECORD_WAIT_MS))]); // its machine may be away
  const there = read?.ok === true ? docOfDraft(read.value) : null;
  const words = JSON.stringify(doc.content ?? []);
  return there !== null && JSON.stringify((there.content ?? []).slice(0, doc.content?.length ?? 0)) === words;
}

function giveBack(client: MawsBridge, to: AppSessionId, doc: ComposerDoc, machine: string, why: string | null): Promise<void> {
  useUnsent.setState((s) => ({ unsent: new Map(s.unsent).set(to, { machine, why, at: Date.now() }) }));
  return giveBackWords(client, to, doc, null);
}

/** The first message, to the chat: settles once its words are in it, in its line for good, or in its box and stored. */
async function sendFirst(start: ChatStart, to: AppSessionId, doc: ComposerDoc, client: MawsBridge): Promise<void> {
  const conversation = conversationOf(to);
  const cwd = runsWhere(to);
  const s = serializeDraft(doc, { sessionId: conversation, cwd, literal: true });
  const controls = sessionControls(to, client);
  const answer = await press(
    client,
    { id: start.message, to, words: boxWords(doc, s.display), conversation, draft: null, files: attachmentsOf(doc).length > 0, box: boxOf(client, to, doc, null) },
    controls === null ? async () => ({ disposition: 'refused', started: false, reason: heldWords(to) }) : goFromBox(client, controls, { appSessionId: to, s, doc, cwd }),
  );
  moveToSession(start.tab as AppSessionId, to, client);
  useTranscriptStore.getState().requestSendFollow(to);
  if (answer.line !== null) {
    // main lets the start go in the write that has the message; one that ends otherwise has its words in the chat, or back in its box
    const { message, tab } = start;
    return until(() => startOf(tab)?.message !== message || intentOf(message) === undefined || intentOf(message)!.stands === 'landed', [useStarts, useIntents]);
  }
  const { disposition, reason } = answer.result;
  if (disposition !== 'refused' && disposition !== 'held') return;
  const why = answer.error instanceof Error ? answer.error.message : (reason ?? null);
  // a card that holds the message says so itself
  await (disposition === 'held' ? giveBackWords(client, to, doc, null) : giveBack(client, to, doc, start.name, why));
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
        moving.add(start.message);
        void moveIn(start, client)
          .catch((error: unknown) => console.error('[sessions] a chat that started could not be brought in', error))
          .finally(() => moving.delete(start.message));
      }
      if (before.get(tab) === start || start.stands !== 'not-started') continue;
      pressed.delete(tab);
      sayPlace(start, client);
    }
  };
  let was = useRemoteSpawn.getState().chosen;
  const offs = [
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
