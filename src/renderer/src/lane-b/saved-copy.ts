// The copy this Mac keeps of a recent conversation on another machine, in this window (RW5; docs/doperpowers/specs/
// 2026-12-29-rw5-saved-report.md; main's part: src/main/sessions/saved.ts). Two halves that meet nowhere:
//
// - Shown (`useSavedCopy`): where a session's own transcript has nothing to draw yet, its copy is asked of main and drawn
//   in that place, as a transcript under a key of its own (`savedKeyOf`) that nothing continues. So nobody who reads the
//   session's transcript (the side card, the task list, a control) can take it for one, and once the machine's word is
//   there it is let go whole: nothing of it is ever mixed in.
// - Handed over (`startSavedCopies`): the newest of each such session's transcript, while its machine vouches for it,
//   reduced to what a copy may hold (`savedOf`), goes to main with where its reader is and what main said it could be kept
//   under as it was read (`remote.keeps`). Main decides whether it is kept.
import { useEffect } from 'react';
import { create } from 'zustand';
import { beforePlace } from '@shared/graph/event-id';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId, EventId } from '@shared/graph/ids';
import { utf8Length } from '@shared/graph/history-window';
import type { MawsBridge } from '@shared/ipc/schema';
import { isAddress, machineOf } from '@shared/machine/address';
import { isMessageTool } from '@shared/owner/message-call';
import { SAVED_BYTES, savedOf } from '@shared/sessions/saved';
import { ipc } from '../ipc/client';
import { useSessions } from '../stores/sessions';
import { useTranscriptStore, type TranscriptStore } from '../stores/transcript';
import { asLeftOut, asRanThen, asRunsOn } from '../transcript/model/cut';
import { savedKeyOf } from '../transcript/model/keys';
import type { TranscriptState } from '../transcript/model/reduce';
import { hasConversation } from '../transcript/model/rows';
import { ipcSource } from '../transcript/source/ipc';
import type { TranscriptSource } from '../transcript/source/types';
import { forgetTranscriptScroll, onTranscriptScroll, restoreTranscriptScroll, transcriptScrollNow, transcriptScrollOf, type TranscriptScroll } from '../transcript/view/scroll-carry';
import type { SavedTranscript } from './SavedTranscript';
import { remoteViewOf, useRemoteLaneB, type RemoteLaneBStore } from './remote-session';

export interface SavedCopy {
  /** When it was last its machine's word. */
  asOf: string;
  source: TranscriptSource;
  /** What draws it, loaded while it was asked for: with it there the copy is drawn in the step it comes, not a fallback's wait later. */
  View: typeof SavedTranscript;
}

const startedAgent = ({ structured }: { structured: unknown }): boolean => (structured as { status?: unknown } | null)?.status === 'async_launched';

/**
 * The copy's events as a transcript of its own: a call and its result say that they were, and that the rest was not saved.
 * One that ran as the copy was made gets a result that says only that, or it would be drawn as stopped, as one is that
 * its turn ended without; a question keeps its want of an answer.
 */
export function savedSource(appSessionId: AppSessionId, events: readonly SessionEvent[]): TranscriptSource {
  const over = new Set(events.flatMap((event) => (event.kind === 'tool.result' ? [event.toolUseId] : [])));
  const last = events.at(-1);
  const exited = events.findLastIndex((event) => event.kind === 'process.exited');
  const ended = Math.max(exited, events.findLastIndex((event) => event.kind === 'turn.ended'));
  const drawn = events.map((event, i) => (event.kind === 'tool.result' && i > exited && startedAgent(event) ? asRunsOn(event) : event.kind === 'tool.use' || event.kind === 'tool.result' ? asLeftOut(event) : event));
  const ran = events.slice(ended + 1).filter((event) => event.kind === 'tool.use').filter((use) => !over.has(use.toolUseId) && !['AskUserQuestion', 'ExitPlanMode'].includes(use.toolName));
  const results = ran.map((use) => asRanThen({ ...use, id: `${use.id}:then` as EventId, at: last!.at, seq: last!.seq }));
  return { key: savedKeyOf(appSessionId), subscribe: () => () => {}, snapshot: async () => [...drawn, ...results] };
}

// ---- Shown --------------------------------------------------------------------------------------------------------------

/** The most the change to the session's own transcript waits for a reader who has words of the copy selected. */
const SELECTION_MS = 10_000;
/** On the copy's transcript, by which a selection in one is told. */
const MARK = 'transcript-saved';
export const savedClassOf = (appSessionId: AppSessionId): string => `${MARK} saved-of:${appSessionId}`;

const useCopies = create<{ copies: ReadonlyMap<AppSessionId, SavedCopy> }>(() => ({ copies: new Map() }));
const asked = new Map<AppSessionId, object>(); // those on their way, each with its ask's own token
const waiting = new Map<AppSessionId, () => void>(); // those that go once the reader's selection does, each with what calls it off
let offChanges: (() => void) | null = null; // while there is a copy

const elsewhere = (appSessionId: AppSessionId): boolean => isAddress(appSessionId) && machineOf(appSessionId) !== ipc.localMachine;
const viewOf = (views: RemoteLaneBStore, appSessionId: AppSessionId) => views.views.get(views.watches.get(appSessionId) ?? appSessionId);

/** Whether a terminal session has older rows than the page was sent; kept by ../lane-a/remote-source.ts, which only a page that shows one loads. */
export const terminalOlder = new Map<AppSessionId, () => boolean>();
const hasOlder = (appSessionId: AppSessionId): boolean => terminalOlder.get(appSessionId)?.() ?? ipcSource(appSessionId).older?.state.getState().more ?? false;

/** Whether the session's own transcript is all there is of it, as its machine vouches. A read that failed is not, nor one that something is missing from. */
function isWhole(entry: TranscriptStore['entries'][string], views: RemoteLaneBStore, appSessionId: AppSessionId): boolean {
  return entry.phase === 'live' && viewOf(views, appSessionId)?.state === 'current' && !entry.rows.some((row) => row.kind === 'gap') && (entry.state.cut?.unread.size ?? 0) === 0 && !hasOlder(appSessionId);
}
/** Whether the session's pane could draw it: it has the record there, or is a terminal's, which has none. The transcript can be here first, as whatever stands beside a copy asks for it. */
const hasPane = ({ records, listed }: Pick<ReturnType<typeof useSessions.getState>, 'records' | 'listed'>, appSessionId: AppSessionId): boolean => records.has(appSessionId) || listed.get(appSessionId)?.lane === 'A';
/** Whether it has something to say: something of the conversation, or that there is none. */
function isIn(transcripts: Pick<TranscriptStore, 'entries'>, views: RemoteLaneBStore, appSessionId: AppSessionId): boolean {
  const entry = transcripts.entries[appSessionId];
  return entry !== undefined && (hasConversation(entry.rows) || isWhole(entry, views, appSessionId));
}
const isInNow = (appSessionId: AppSessionId): boolean => hasPane(useSessions.getState(), appSessionId) && isIn(useTranscriptStore.getState(), useRemoteLaneB.getState(), appSessionId);

async function bring(appSessionId: AppSessionId, client: MawsBridge): Promise<void> {
  if (asked.has(appSessionId) || useCopies.getState().copies.has(appSessionId)) return;
  const mine = {};
  asked.set(appSessionId, mine);
  const [answer, view] = await Promise.all([client.invoke('remote.saved', { of: appSessionId }).catch(() => null), import('./SavedTranscript').catch(() => null)]);
  if (asked.get(appSessionId) !== mine) return; // it was taken away while it was asked for
  asked.delete(appSessionId);
  if (answer?.ok !== true || answer.value.copy === null) return;
  const { asOf, place, text } = answer.value.copy;
  restoreTranscriptScroll(appSessionId, place); // also for the session's own transcript, where that was there first
  if (isInNow(appSessionId)) return;
  const events = JSON.parse(text) as SessionEvent[];
  if (events.length === 0 || view === null) return;
  useCopies.setState((s) => ({ copies: new Map(s.copies).set(appSessionId, { asOf, source: savedSource(appSessionId, events), View: view.SavedTranscript }) }));
  offChanges ??= ((offs) => () => offs.forEach((off) => off()))([useTranscriptStore.subscribe(letGoOfPast), useRemoteLaneB.subscribe(letGoOfPast), useSessions.subscribe(letGoOfPast)]);
}

/** Each copy goes in the step in which the session's own transcript is there, so that no frame has neither; not from under a reader's selection. */
export function letGoOfPast(): void {
  for (const id of useCopies.getState().copies.keys()) {
    if (waiting.has(id) || !isInNow(id)) continue;
    if (!hasSelection(id)) {
      take(id);
      continue;
    }
    const look = () => hasSelection(id) || go();
    const go = () => {
      off();
      if (isInNow(id)) take(id); // else it was begun anew meanwhile
    };
    const timer = setTimeout(go, SELECTION_MS);
    const off = () => {
      clearTimeout(timer);
      document.removeEventListener('selectionchange', look);
      waiting.delete(id);
    };
    document.addEventListener('selectionchange', look);
    waiting.set(id, off);
  }
}
function hasSelection(appSessionId: AppSessionId): boolean {
  const selection = document.getSelection();
  const from = selection?.anchorNode ?? null;
  return selection?.isCollapsed === false && (from instanceof Element ? from : from?.parentElement)?.closest(`.${MARK}`)?.classList.contains(`saved-of:${appSessionId}`) === true;
}
function take(...ids: AppSessionId[]): void {
  useCopies.setState(({ copies }) => ({ copies: new Map([...copies].filter(([id]) => !ids.includes(id))) }));
  // its rows once the view that drew them has gone
  setTimeout(() => ids.forEach((id) => useCopies.getState().copies.has(id) || useTranscriptStore.getState().drop(savedKeyOf(id))));
  if (useCopies.getState().copies.size > 0) return;
  offChanges?.();
  offChanges = null;
}

/** Lets go of the copies `of` names, on their way or on screen, and of where their reader was. */
export function forgetSavedCopies(of: (appSessionId: AppSessionId) => boolean): void {
  for (const id of [...asked.keys()]) if (of(id)) asked.delete(id);
  const gone = [...useCopies.getState().copies.keys()].filter(of);
  for (const id of gone) {
    waiting.get(id)?.();
    forgetTranscriptScroll(id);
    useTranscriptStore.getState().drop(savedKeyOf(id));
  }
  if (gone.length > 0) take(...gone);
}

/** What to draw of the session until its own transcript has something: the copy this Mac kept, or null. */
export function useSavedCopy(appSessionId: AppSessionId | null, client: MawsBridge = ipc): SavedCopy | null {
  const views = useRemoteLaneB();
  const paned = useSessions((s) => appSessionId !== null && hasPane(s, appSessionId));
  const wants = useTranscriptStore((s) => appSessionId !== null && elsewhere(appSessionId) && !(paned && isIn(s, views, appSessionId)));
  const copy = useCopies((s) => (appSessionId === null ? null : (s.copies.get(appSessionId) ?? null)));
  useEffect(() => {
    if (wants) void bring(appSessionId!, client);
  }, [appSessionId, wants, client]);
  return copy;
}

/** Whether a copy of it is drawn now, for what stands beside it; asks for none. */
export const isSavedShown = (appSessionId: AppSessionId | null): boolean => appSessionId !== null && useCopies.getState().copies.has(appSessionId);
export const useIsSavedShown = (appSessionId: AppSessionId | null): boolean => useCopies((s) => appSessionId !== null && s.copies.has(appSessionId));

// ---- Handed over --------------------------------------------------------------------------------------------------------

/** After a change, so that a reply's rows go together; and between two of one session, which cost the window a few ms each. Main writes less often still. */
const GATHER_MS = 5_000;
const EVERY_MS = 10_000;

const reduced = new WeakMap<SessionEvent, { json: string; bytes: number } | null>();
function reducedOf(event: SessionEvent): { json: string; bytes: number } | null {
  let made = reduced.get(event);
  if (made === undefined) {
    const saved = savedOf(event);
    const json = saved === null ? null : JSON.stringify(saved);
    reduced.set(event, (made = json === null ? null : { json, bytes: utf8Length(json) + 1 }));
  }
  return made;
}

/** Whether the event says words of the conversation, which one held light has only the beginning of. */
const isWords = (event: SessionEvent): boolean =>
  event.kind === 'user.message' || event.kind === 'plan.resolved' || (event.kind === 'assistant.block.complete' && event.block.type === 'text') || (event.kind === 'tool.use' && (isMessageTool(event.toolName) || ['ExitPlanMode', 'AskUserQuestion'].includes(event.toolName)));

/** The state's events, the newest first, as they came. */
function* newestFirst(state: TranscriptState): Generator<SessionEvent> {
  const after = new Map<string | null, SessionEvent[]>();
  for (const event of state.loose) {
    const turn = state.placement.get(event.id) ?? null;
    after.set(turn, [...(after.get(turn) ?? []), event]);
  }
  for (const id of [...state.order.toReversed(), null]) {
    yield* (after.get(id) ?? []).toReversed();
    if (id !== null) yield* state.turns.get(id)!.events.toReversed();
  }
}

/**
 * The newest of the conversation as a copy holds it, as JSON; it begins after the newest words this window holds cut, or
 * where the copy is full. With no words of it nothing: what is left would draw as an empty conversation.
 */
export function savedText(state: TranscriptState): string {
  const parts: string[] = [];
  let bytes = 2;
  let said = false;
  for (const event of newestFirst(state)) {
    if (state.from !== undefined && beforePlace(event, state.from)) break; // RW10 G13: of what is older, only some is here
    if (state.cut !== null && (state.cut.unread.has(event.id) || state.cut.heads.has(event.id)) && isWords(event)) break;
    const made = reducedOf(event);
    if (made === null) continue;
    if ((bytes += made.bytes) > SAVED_BYTES) break;
    parts.push(made.json);
    said ||= isWords(event);
  }
  return !said ? '[]' : `[${parts.reverse().join(',')}]`;
}

type Place = { anchor: string; within: number } | null;
/** Where the reader is, for the next start; null: at the end. */
function placeOf(appSessionId: AppSessionId, where: (key: string) => TranscriptScroll | null = transcriptScrollOf): Place {
  const scroll = where(appSessionId);
  return scroll === null || scroll.following || scroll.anchor === null ? null : { anchor: scroll.anchor, within: scroll.within };
}

/** A transcript some view holds, from its attaching to its detaching: what it shows is read within that. */
interface Followed {
  handed: { state: TranscriptState; place: Place } | null;
  at: number;
  timer: ReturnType<typeof setTimeout> | null;
  current: boolean;
  whole: TranscriptState | null; // what was all there is of it when it was looked at last, as its machine vouched then
  lane: 'A' | 'B' | null; // it was asked about as
  now: string | null; // what a copy may be kept under now, as main last said
  read: string | null; // and what it could be as this was read: the first it said. After another, this is not handed over
}

/** Hands main each session's conversation as it changes; the returned function stops. */
export function startSavedCopies(client: MawsBridge = ipc): () => void {
  const followed = new Map<AppSessionId, Followed>();
  const stateOf = (id: AppSessionId) => {
    const entry = useTranscriptStore.getState().entries[id];
    return entry?.phase === 'live' ? entry.state : null;
  };
  const isHanded = ({ handed }: Followed, state: TranscriptState, place: Place) => handed?.state === state && handed.place?.anchor === place?.anchor && handed.place?.within === place?.within;

  function hand(id: AppSessionId, one: Followed, anew = false): void {
    if (one.timer !== null) clearTimeout(one.timer);
    one.timer = null;
    const state = stateOf(id);
    const place = placeOf(id, transcriptScrollNow);
    if (state === null || !one.current || one.read === null || one.read !== one.now || (!anew && isHanded(one, state, place))) return;
    one.at = Date.now();
    const text = savedText(state);
    // with no words in the newest, only where the machine says that there are none at all: main then keeps nothing of it
    if (text === '[]' && (!(one.whole === state || isWhole(useTranscriptStore.getState().entries[id]!, useRemoteLaneB.getState(), id)) || [...newestFirst(state)].some(isWords))) return;
    one.handed = { state, place };
    void client.invoke('remote.save', { of: id, under: one.read, asOf: new Date().toISOString(), place, text }).catch(() => {});
  }

  function ask(id: AppSessionId, one: Followed): void {
    const lane = useSessions.getState().listed.get(id)?.lane === 'A' ? 'A' : 'B';
    if (one.lane === lane) return;
    one.lane = lane;
    void client.invoke('remote.keeps', { of: id, lane }).then((answer) => answer.ok && followed.get(id) === one && one.lane === lane && allowed(id, one, answer.value.under), () => {});
  }
  function allowed(id: AppSessionId, one: Followed, under: string | null): void {
    one.now = under;
    one.read ??= under;
    look(id);
  }

  function look(id: AppSessionId): void {
    let one = followed.get(id);
    if (one === undefined) followed.set(id, (one = { handed: null, at: 0, timer: null, current: false, whole: null, lane: null, now: null, read: null }));
    ask(id, one);
    const view = remoteViewOf(id);
    const current = view?.state === 'current' && view.kept !== true;
    const entry = useTranscriptStore.getState().entries[id];
    if (current) one.whole = entry !== undefined && isWhole(entry, useRemoteLaneB.getState(), id) ? entry.state : null;
    // what it stopped vouching for just now was its word until then
    if (one.current && !current) hand(id, one, true);
    one.current = current;
    const state = stateOf(id);
    if (state !== null && current && one.read !== null && one.read === one.now && !isHanded(one, state, placeOf(id))) one.timer ??= setTimeout(() => hand(id, one), Math.max(GATHER_MS, one.at + EVERY_MS - Date.now()));
  }
  const isAttached = (key: string) => useTranscriptStore.getState().attached(key);
  function leaveGone(): void {
    for (const [id, one] of followed) {
      if (isAttached(id)) continue;
      hand(id, one);
      followed.delete(id);
    }
  }

  const lookAll = () => {
    const { entries } = useTranscriptStore.getState();
    leaveGone();
    for (const key of Object.keys(entries)) if (!key.includes(':') && elsewhere(key as AppSessionId) && isAttached(key)) look(key as AppSessionId);
  };
  const leaveAll = () => {
    for (const [id, one] of followed) hand(id, one, true);
  };
  const offs = [
    useTranscriptStore.subscribe((now, before) => (now.entries === before.entries ? leaveGone() : lookAll())),
    useRemoteLaneB.subscribe(lookAll),
    onTranscriptScroll((key) => followed.has(key as AppSessionId) && look(key as AppSessionId)),
    client.on('remote.unsaved', ({ of }) => forgetSavedCopies((id) => of === null || id === of)),
    client.on('remote.kept', ({ of, under }) => {
      const one = followed.get(of as AppSessionId);
      if (one !== undefined) allowed(of as AppSessionId, one, under);
    }),
  ];
  window.addEventListener('pagehide', leaveAll);
  return () => {
    window.removeEventListener('pagehide', leaveAll);
    offs.forEach((off) => off());
    for (const { timer } of followed.values()) if (timer !== null) clearTimeout(timer);
  };
}

/** Tests: nothing held or asked for. */
export function resetSavedCopies(): void {
  asked.clear();
  for (const off of [...waiting.values()]) off();
  offChanges?.();
  offChanges = null;
  useCopies.setState({ copies: new Map() });
}
