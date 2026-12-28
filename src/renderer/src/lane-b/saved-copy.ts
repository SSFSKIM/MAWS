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
import { asLeftOut, asRanThen } from '../transcript/model/cut';
import type { TranscriptState } from '../transcript/model/reduce';
import type { TranscriptSource } from '../transcript/source/types';
import { forgetTranscriptScroll, onTranscriptScroll, restoreTranscriptScroll, transcriptScrollOf } from '../transcript/view/scroll-carry';
import { remoteViewOf, useRemoteLaneB, type RemoteLaneBStore } from './remote-session';

export interface SavedCopy {
  /** When it was last its machine's word. */
  asOf: string;
  source: TranscriptSource;
}

/** The store's key of a copy's transcript, beside the session's own. */
export const savedKeyOf = (appSessionId: AppSessionId): string => `${appSessionId}:saved`;

/**
 * The copy's events as a transcript of its own: a call and its result say that they were, and that the rest was not saved.
 * One that ran as the copy was made gets a result that says only that, or it would be drawn as stopped; a question keeps
 * its want of an answer.
 */
export function savedSource(appSessionId: AppSessionId, events: readonly SessionEvent[]): TranscriptSource {
  const over = new Set(events.flatMap((event) => (event.kind === 'tool.result' ? [event.toolUseId] : [])));
  const last = events.at(-1);
  const drawn = events.map((event) => (event.kind === 'tool.use' || event.kind === 'tool.result' ? asLeftOut(event) : event));
  const ran = events.filter((event) => event.kind === 'tool.use').filter((use) => !over.has(use.toolUseId) && !['AskUserQuestion', 'ExitPlanMode'].includes(use.toolName));
  const results = ran.map((use) => asRanThen({ ...use, id: `${use.id}:then` as EventId, at: last!.at, seq: last!.seq }));
  return { key: savedKeyOf(appSessionId), subscribe: () => () => {}, snapshot: async () => [...drawn, ...results] };
}

// ---- Shown --------------------------------------------------------------------------------------------------------------

/** The most the change to the session's own transcript waits for a reader who has words of the copy selected. */
const SELECTION_MS = 10_000;
/** On the copy's transcript, by which a selection in one is told. */
export const SAVED_MARK = 'transcript-saved';

const useCopies = create<{ copies: ReadonlyMap<AppSessionId, SavedCopy> }>(() => ({ copies: new Map() }));
const asked = new Map<AppSessionId, object>(); // those on their way, each with its ask's own token
const waiting = new Map<AppSessionId, () => void>(); // those that go once the reader's selection does, each with what calls it off
let offChanges: (() => void) | null = null; // while there is a copy

const elsewhere = (appSessionId: AppSessionId): boolean => isAddress(appSessionId) && machineOf(appSessionId) !== ipc.localMachine;
const viewOf = (views: RemoteLaneBStore, appSessionId: AppSessionId) => views.views.get(views.watches.get(appSessionId) ?? appSessionId);

/**
 * Whether the session's own transcript has something to say: rows of the conversation, or, read whole, its machine's word
 * that there are none. A read that failed is not that word, nor is one that brought only that earlier history is missing.
 */
function isIn(transcripts: Pick<TranscriptStore, 'entries'>, views: RemoteLaneBStore, appSessionId: AppSessionId): boolean {
  const entry = transcripts.entries[appSessionId];
  if (entry === undefined) return false;
  if (entry.rows.length > 0) return entry.rows.some((row) => row.kind !== 'gap' && row.kind !== 'time');
  return entry.phase === 'live' && viewOf(views, appSessionId)?.state === 'current';
}
const isInNow = (appSessionId: AppSessionId): boolean => isIn(useTranscriptStore.getState(), useRemoteLaneB.getState(), appSessionId);

async function bring(appSessionId: AppSessionId, client: MawsBridge): Promise<void> {
  if (asked.has(appSessionId) || useCopies.getState().copies.has(appSessionId)) return;
  const mine = {};
  asked.set(appSessionId, mine);
  const answer = await client.invoke('remote.saved', { of: appSessionId }).catch(() => null);
  if (asked.get(appSessionId) !== mine) return; // it was taken away while it was asked for
  asked.delete(appSessionId);
  if (answer?.ok !== true || answer.value.copy === null || isInNow(appSessionId)) return;
  const { asOf, place, text } = answer.value.copy;
  const events = JSON.parse(text) as SessionEvent[];
  if (events.length === 0) return;
  restoreTranscriptScroll(appSessionId, place);
  useCopies.setState((s) => ({ copies: new Map(s.copies).set(appSessionId, { asOf, source: savedSource(appSessionId, events) }) }));
  offChanges ??= ((offs) => () => offs.forEach((off) => off()))([useTranscriptStore.subscribe(letGoOfPast), useRemoteLaneB.subscribe(letGoOfPast)]);
}

/** Each copy goes in the step in which the session's own transcript is there, so that no frame has neither; not from under a reader's selection. */
function letGoOfPast(): void {
  for (const id of useCopies.getState().copies.keys()) {
    if (waiting.has(id) || !isInNow(id)) continue;
    if (!hasSelection()) {
      take(id);
      continue;
    }
    const look = () => hasSelection() || go();
    const go = () => {
      off();
      take(id);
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
function hasSelection(): boolean {
  const selection = document.getSelection();
  const from = selection?.anchorNode ?? null;
  return selection?.isCollapsed === false && (from instanceof Element ? from : from?.parentElement)?.closest(`.${SAVED_MARK}`) != null;
}
function take(...ids: AppSessionId[]): void {
  useCopies.setState(({ copies }) => ({ copies: new Map([...copies].filter(([id]) => !ids.includes(id))) }));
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
  const wants = useTranscriptStore((s) => appSessionId !== null && elsewhere(appSessionId) && !isIn(s, views, appSessionId));
  const copy = useCopies((s) => (appSessionId === null ? null : (s.copies.get(appSessionId) ?? null)));
  useEffect(() => {
    if (wants) void bring(appSessionId!, client);
  }, [appSessionId, wants, client]);
  return copy;
}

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

/** The newest of the conversation as a copy holds it, as JSON; it begins after the newest words this window holds cut, or where the copy is full. */
export function savedText(state: TranscriptState): string {
  const parts: string[] = [];
  let bytes = 2;
  for (const event of newestFirst(state)) {
    if (state.cut !== null && (state.cut.unread.has(event.id) || state.cut.heads.has(event.id)) && isWords(event)) break;
    const made = reducedOf(event);
    if (made === null) continue;
    if ((bytes += made.bytes) > SAVED_BYTES) break;
    parts.push(made.json);
  }
  return `[${parts.reverse().join(',')}]`;
}

type Place = { anchor: string; within: number } | null;
/** Where the reader is, for the next start; null: at the end. */
function placeOf(appSessionId: AppSessionId): Place {
  const scroll = transcriptScrollOf(appSessionId);
  return scroll === null || scroll.following || scroll.anchor === null ? null : { anchor: scroll.anchor, within: scroll.within };
}

/** A transcript some view holds, from its attaching to its detaching: what it shows is read within that. */
interface Followed {
  handed: { state: TranscriptState; place: Place } | null;
  at: number;
  timer: ReturnType<typeof setTimeout> | null;
  current: boolean;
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
    const place = placeOf(id);
    if (state === null || !one.current || one.read === null || one.read !== one.now || (!anew && isHanded(one, state, place))) return;
    [one.handed, one.at] = [{ state, place }, Date.now()];
    const text = savedText(state);
    if (text !== '[]') void client.invoke('remote.save', { of: id, under: one.read, asOf: new Date().toISOString(), place, text }).catch(() => {});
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
    if (one === undefined) followed.set(id, (one = { handed: null, at: 0, timer: null, current: false, lane: null, now: null, read: null }));
    ask(id, one);
    const view = remoteViewOf(id);
    const current = view?.state === 'current' && view.kept !== true;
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
