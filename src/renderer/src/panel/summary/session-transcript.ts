// The transcript a session's cards read (docs/doperpowers/specs/2026-12-23-right-sidebar-design.md, Bindings 3 and 9): held
// while the cards or the line over a tab are on screen, and given back when they are not. It is the one attachment its
// conversation has, counted once more, so with the chat in view it costs nothing; without it (a tab over the chat, a
// file in front) this hold is what keeps the words, the turn and the crons current. A session of a machine that is away
// is not asked for: what this window read of it before stays drawn.
import type { AppSessionId } from '@shared/graph/ids';
import { useHoldsWhileShown, readable, useWhileShown } from '../../app/shown';
import { useMachineMark } from '../../app/machine-mark';
import { holdTranscript } from '../../blocked-call/hold';
import { isRemoteLaneA } from '../../lane-a/remote-session';
import { sessionsInFront } from '../../request-card/show-waiting';
import { useLayout } from '../../stores/layout';
import { useTranscriptStore } from '../../stores/transcript';
import { ipcSource } from '../../transcript/source/ipc';
import type { CellId, RowId, TurnId } from '../../transcript/model/rows';
import { saidAndDone, type SaidAndDone } from './last-turn';

const transcripts = readable(useTranscriptStore);

function hold(session: AppSessionId): () => void {
  if (isRemoteLaneA(session)) return once(holdTranscript(session));
  // joins whatever source is attached; with none, the session's own is
  const store = useTranscriptStore.getState();
  const mine = !store.attached(session);
  if (mine) void store.attach(session, ipcSource(session));
  const release = store.hold(session);
  if (mine) store.detach(session);
  return once(release);
}
// A hidden surface's hold is let go again when it is shown (`useHoldsWhileShown`): a second detach would take the chat's own.
const once = (release: () => void) => {
  let held = true;
  return () => {
    if (held) release();
    held = false;
  };
};

/** Holds the session's transcript while what calls it is on screen. */
export function useSessionTranscript(session: AppSessionId): void {
  const { offline } = useMachineMark(session);
  useHoldsWhileShown(offline ? [] : [session], (key) => hold(key as AppSessionId));
}

export type TranscriptRead = 'reading' | 'read' | 'failed';
/** How far the read is: `reading` until its newest turns are here. What was read before stays read while it is asked again. */
export function useTranscriptRead(session: AppSessionId): { read: TranscriptRead; reason: string | null } {
  const read = useWhileShown(transcripts, (s): TranscriptRead => {
    const entry = s.entries[session];
    if (entry === undefined) return 'reading';
    if (entry.phase === 'failed') return 'failed'; // what was read before stays drawn beside it
    if (entry.state.order.length > 0) return 'read';
    return entry.phase === 'hydrating' ? 'reading' : 'read';
  });
  const reason = useWhileShown(transcripts, (s) => s.entries[session]?.error ?? null);
  return { read, reason };
}

export const retryTranscript = (session: AppSessionId): void => void useTranscriptStore.getState().retry(session);

export const useSaidAndDone = (session: AppSessionId): SaidAndDone => useWhileShown(transcripts, (s) => saidAndDone(s.entries[session]?.state));

/** Brings the session's conversation to the front where its tab is not. */
export function bringForward(session: AppSessionId): void {
  if (!sessionsInFront().includes(session)) useLayout.getState().goToChat(session);
}

/** Goes to a row of the session's conversation, bringing it to the front first where its tab is not. */
export function goToRow(session: AppSessionId, row: CellId | RowId, turnId: TurnId): void {
  bringForward(session);
  useTranscriptStore.getState().jumpTo(session, row, { align: 'center', turnId });
}
