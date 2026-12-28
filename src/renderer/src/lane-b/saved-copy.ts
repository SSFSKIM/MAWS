// The copy this Mac keeps of a recent conversation on another machine, in this window (RW5; docs/doperpowers/specs/
// 2026-12-29-rw5-saved-report.md; main's part: src/main/sessions/saved.ts). Two halves that meet nowhere:
//
// - Shown (`useSavedCopy`): where a session's own transcript has nothing to draw yet, its copy is asked of main and drawn
//   in that place, as a transcript under a key of its own (`savedKeyOf`) that nothing continues. So nobody who reads the
//   session's transcript (the side card, the task list, a control) can take it for one, and once the machine's word is
//   there it is let go whole: nothing of it is ever mixed in.
// - Handed over (`startSavedCopies`): the newest of each such session's transcript, while its machine vouches for it,
//   reduced to what a copy may hold (`savedOf`), goes to main, which decides whether it is kept.
import { useEffect } from 'react';
import { create } from 'zustand';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId } from '@shared/graph/ids';
import { utf8Length } from '@shared/graph/history-window';
import type { MawsBridge } from '@shared/ipc/schema';
import { isAddress, machineOf } from '@shared/machine/address';
import { SAVED_BYTES, savedOf } from '@shared/sessions/saved';
import { ipc } from '../ipc/client';
import { useSessions } from '../stores/sessions';
import { useTranscriptStore, type TranscriptStore } from '../stores/transcript';
import { asLeftOut } from '../transcript/model/cut';
import type { TranscriptState } from '../transcript/model/reduce';
import type { TranscriptSource } from '../transcript/source/types';
import { forgetPlaces, rememberPlaces } from './places';
import { remoteViewOf, useRemoteLaneB, type RemoteLaneBStore } from './remote-session';

export interface SavedCopy {
  /** When it was last its machine's word. */
  asOf: string;
  source: TranscriptSource;
}

/** The store's key of a copy's transcript, beside the session's own. */
export const savedKeyOf = (appSessionId: AppSessionId): string => `${appSessionId}:saved`;

/** The copy's events as a transcript of its own: a call and its result say that they were, and that the rest was not saved. */
export function savedSource(appSessionId: AppSessionId, events: readonly SessionEvent[]): TranscriptSource {
  return {
    key: savedKeyOf(appSessionId),
    subscribe: () => () => {},
    snapshot: async () => events.map((event) => (event.kind === 'tool.use' || event.kind === 'tool.result' ? asLeftOut(event) : event)),
  };
}

// ---- Shown --------------------------------------------------------------------------------------------------------------

const useCopies = create<{ copies: ReadonlyMap<AppSessionId, SavedCopy> }>(() => ({ copies: new Map() }));
const asked = new Map<AppSessionId, object>(); // those on their way, each with its ask's own token

const elsewhere = (appSessionId: AppSessionId): boolean => isAddress(appSessionId) && machineOf(appSessionId) !== ipc.localMachine;

/** Whether the session's own transcript has something to say: its rows, or its machine's word that there are none. */
function isIn(transcripts: Pick<TranscriptStore, 'entries'>, views: RemoteLaneBStore, appSessionId: AppSessionId): boolean {
  const entry = transcripts.entries[appSessionId];
  if (entry?.phase !== 'live' && (entry?.rows.length ?? 0) === 0) return false;
  if (entry!.rows.length > 0) return true;
  const state = views.views.get(views.watches.get(appSessionId) ?? appSessionId)?.state;
  return state === 'current' || state === 'unverified';
}

async function bring(appSessionId: AppSessionId, client: MawsBridge): Promise<void> {
  if (asked.has(appSessionId) || useCopies.getState().copies.has(appSessionId)) return;
  const mine = {};
  asked.set(appSessionId, mine);
  const answer = await client.invoke('remote.saved', { of: appSessionId }).catch(() => null);
  if (asked.get(appSessionId) !== mine) return; // it was taken away, or the machine's word came, while it was asked for
  asked.delete(appSessionId);
  if (answer?.ok !== true || answer.value.copy === null) return;
  const { asOf, text } = answer.value.copy;
  const events = JSON.parse(text) as SessionEvent[];
  if (events.length === 0) return;
  useCopies.setState((s) => ({ copies: new Map(s.copies).set(appSessionId, { asOf, source: savedSource(appSessionId, events) }) }));
}

/** Lets go of the copies `of` names, on their way or on screen. */
export function forgetSavedCopies(of: (appSessionId: AppSessionId) => boolean): void {
  for (const id of [...asked.keys()]) if (of(id)) asked.delete(id);
  const { copies } = useCopies.getState();
  const gone = [...copies.keys()].filter(of);
  if (gone.length === 0) return;
  for (const id of gone) useTranscriptStore.getState().drop(savedKeyOf(id));
  useCopies.setState({ copies: new Map([...copies].filter(([id]) => !of(id))) });
}

/** What to draw of the session until its own transcript has something: the copy this Mac kept, or null. */
export function useSavedCopy(appSessionId: AppSessionId | null, client: MawsBridge = ipc): SavedCopy | null {
  const views = useRemoteLaneB();
  const wants = useTranscriptStore((s) => appSessionId !== null && elsewhere(appSessionId) && !isIn(s, views, appSessionId));
  const copy = useCopies((s) => (appSessionId === null ? null : (s.copies.get(appSessionId) ?? null)));
  useEffect(() => {
    if (appSessionId === null || !elsewhere(appSessionId)) return;
    if (wants) void bring(appSessionId, client);
    else forgetSavedCopies((id) => id === appSessionId);
  }, [appSessionId, wants, client]);
  return wants ? copy : null;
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
  event.kind === 'user.message' || event.kind === 'plan.resolved' || (event.kind === 'assistant.block.complete' && event.block.type === 'text') || (event.kind === 'tool.use' && ['ExitPlanMode', 'AskUserQuestion'].includes(event.toolName));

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

interface Followed {
  handed: TranscriptState | null;
  at: number;
  timer: ReturnType<typeof setTimeout> | null;
  current: boolean;
}

/** Hands main each session's conversation as it changes; the returned function stops. */
export function startSavedCopies(client: MawsBridge = ipc): () => void {
  const followed = new Map<AppSessionId, Followed>();
  const stateOf = (id: AppSessionId) => {
    const entry = useTranscriptStore.getState().entries[id];
    return entry?.phase === 'live' ? entry.state : null;
  };

  function hand(id: AppSessionId, one: Followed, anew = false): void {
    if (one.timer !== null) clearTimeout(one.timer);
    one.timer = null;
    const state = stateOf(id);
    if (state === null || !one.current || (state === one.handed && !anew)) return;
    [one.handed, one.at] = [state, Date.now()];
    const text = savedText(state);
    if (text === '[]') return;
    const lane = useSessions.getState().listed.get(id)?.lane === 'A' ? 'A' : 'B';
    void client.invoke('remote.save', { of: id, lane, asOf: new Date().toISOString(), text }).catch(() => {});
  }

  function look(id: AppSessionId): void {
    const state = stateOf(id);
    if (state === null) return;
    let one = followed.get(id);
    if (one === undefined) followed.set(id, (one = { handed: null, at: 0, timer: null, current: false }));
    const view = remoteViewOf(id);
    const current = view?.state === 'current' && view.kept !== true;
    // what it stopped vouching for just now was its word until then
    if (one.current && !current) hand(id, one, true);
    one.current = current;
    if (current && state !== one.handed) one.timer ??= setTimeout(() => hand(id, one), Math.max(GATHER_MS, one.at + EVERY_MS - Date.now()));
  }

  const lookAll = () => {
    const { entries } = useTranscriptStore.getState();
    for (const [id, one] of followed) {
      if (entries[id] !== undefined) continue;
      if (one.timer !== null) clearTimeout(one.timer);
      followed.delete(id);
    }
    for (const key of Object.keys(entries)) if (!key.includes(':') && elsewhere(key as AppSessionId)) look(key as AppSessionId);
  };
  const leave = () => {
    for (const [id, one] of followed) hand(id, one, true);
  };
  const offs = [
    rememberPlaces(),
    useTranscriptStore.subscribe((now, before) => now.entries !== before.entries && lookAll()),
    useRemoteLaneB.subscribe(lookAll),
    client.on('remote.unsaved', ({ of }) => {
      forgetSavedCopies((id) => of === null || id === of);
      forgetPlaces((id) => of === null || id === of);
    }),
  ];
  window.addEventListener('pagehide', leave);
  return () => {
    window.removeEventListener('pagehide', leave);
    offs.forEach((off) => off());
    for (const { timer } of followed.values()) if (timer !== null) clearTimeout(timer);
  };
}

/** Tests: nothing held or asked for. */
export function resetSavedCopies(): void {
  asked.clear();
  useCopies.setState({ copies: new Map() });
}
