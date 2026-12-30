// A gap in a transcript's history (P5 O7 M2, docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, "The gap bar";
// acceptance 11; P5 Decision Log 77): events between two points were not delivered, so the transcript draws one bar,
// "Earlier history isn't available", where they would have been. Its two sources are the transcript source's
// (source/ipc.ts): a remote lane B stream that went on past what it could not carry (`remote.gap`, a relaunch's snapshot,
// a range the machine's journal lost, an event too large for the channel), and a `session.events` page whose range is
// partly gone (`historyUnavailable`). The source puts an event of its own at that point: a `notice.posted` under a key
// of MAWS's own, its id under the bare app id with `seq: null` as an event the app synthesises (so the live-form filter
// lets it past and the store deduplicates it by id), which the derivation draws as a `gap` row (rows.ts), never as a
// notice.
import type { SessionEvent } from '@shared/graph/events';
import type { EventId, SessionId } from '@shared/graph/ids';

// The reader's own reference, never taken from notice text or a transcript field. Only a gap the
// source just made from a negotiated omission can ask to replace itself.
export const gapReaders = new WeakMap<SessionEvent, () => Promise<void>>();

export const HISTORY_GAP_KEY = 'maws:history-gap';
export const HISTORY_GAP = 'Earlier history isn’t available';
// M2's milestone review: a remote session's history window too large for the channel, which main can't page until M4
// (acceptance 12; main says so as `remote.historyTooLarge`): the bar says what the person can do, never that it is lost
export const HISTORY_TOO_LARGE = {
  newest: (machine: string) => `Earlier history on ${machine} is too large to show`, // the word cut (T64)
  older: (machine: string) => `Earlier history on ${machine} is too large to show here yet`,
} as const;

// P5 O7 M4 (acceptance 12): a machine whose endpoint takes `session.events`' byte budget answers every window in pages the
// channel carries; an item alone past the budget is left out of its page (`omitted`), and a bar just after the page's
// rows says how many and how large, so the person knows something is there that this Mac can't show.
const MiB = 1024 * 1024;
export const HISTORY_OMITTED = (count: number, bytes: number, machine: string): string => {
  const size = `${(bytes / MiB).toFixed(1)} MB`;
  return count === 1 ? `One item (${size}) is too large to show from ${machine}` : `${count} items (${size}) are too large to show from ${machine}`;
};

// RW10 G13: the same of a launch's own answers, which count what they had no room for and not its size
export const LAUNCH_OMITTED = (count: number): string => (count === 1 ? 'One item is too large to show' : `${count} items are too large to show`);

export const isHistoryGap = (event: SessionEvent): boolean => event.kind === 'notice.posted' && event.key === HISTORY_GAP_KEY;

/** The gap's event: `bareApp` is the session's bare app id, `tag` what makes this gap's id its own, `text` its words. */
export function historyGapEvent(bareApp: string, tag: string, at: string, sessionId: SessionId, text: string = HISTORY_GAP): SessionEvent {
  return {
    id: `${bareApp}:history-gap:${tag}` as EventId, sessionId, at, seq: null, agentId: null, parentToolUseId: null,
    kind: 'notice.posted', level: 'notice', key: HISTORY_GAP_KEY, text,
  };
}

// P5 O7 M8 (M8, "What draws Working…"; m8-4a's task review): a remote turn whose end a gap may have lost, closed by the
// source once main's re-read status says no turn runs (source/ipc.ts). An event of the app's own as the gap's is, which
// the reducer reads as "the open turns ended unseen": it closes the turns still open and touches nothing else (the
// process lives on: its plugins' lines and its agents are its own), is never retained, so no row draws it, and rides the
// history the source keeps, so a rebuild closes the turn again.
export const UNSEEN_TURN_END_KEY = 'maws:unseen-turn-end';
export const isUnseenTurnEnd = (event: SessionEvent): boolean => event.kind === 'notice.posted' && event.key === UNSEEN_TURN_END_KEY;
export function unseenTurnEndEvent(bareApp: string, tag: string, at: string, sessionId: SessionId): SessionEvent {
  return {
    id: `${bareApp}:unseen-turn-end:${tag}` as EventId, sessionId, at, seq: null, agentId: null, parentToolUseId: null,
    kind: 'notice.posted', level: 'notice', key: UNSEEN_TURN_END_KEY, text: '',
  };
}
