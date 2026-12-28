// RW6 (docs/doperpowers/specs/2026-12-28-rw6-wait-report.md): which rows of a session's conversation this window was
// given, drawn or not, as a message to it is pressed. Main compares them with the last row the session's machine named:
// a message sent by itself later was written with that row in view, or it asks.
import type { AppSessionId } from '@shared/graph/ids';
import { ROWS_MAX } from '@shared/ipc/schema/intent';
import { isRemoteLaneA } from '../lane-a/remote-session';
import { isRemoteLaneB } from '../lane-b/remote-session';
import { useTranscriptStore } from '../stores/transcript';

/**
 * What each terminal transcript the page holds open was given, oldest first; null before its first snapshot. Kept here by
 * ../lane-a/remote-source.ts, which only a page that shows such a session loads.
 */
export const terminalRows = new Map<string, () => readonly string[] | null>();

function appRows(to: string): readonly string[] | null {
  const { entries, attached } = useTranscriptStore.getState();
  const entry = entries[to];
  if (entry === undefined || !attached(to)) return null; // what it shows of a conversation it no longer follows is not said to be all
  const { given } = entry.state.index;
  if (given.size === 0 && entry.phase !== 'live') return null;
  // by time: a page of older rows can come after the newest
  return [...given].map(([uuid, at]) => [uuid, Date.parse(at)] as const).sort(([, a], [, b]) => a - b).map(([uuid]) => uuid);
}

/** Their uuids, the last ones; empty for a conversation this window has and that is empty, null where it has none. */
export function rowsGiven(to: string): string[] | null {
  const session = to as AppSessionId;
  const rows = isRemoteLaneA(session) ? (terminalRows.get(to)?.() ?? null) : isRemoteLaneB(session) ? appRows(to) : null;
  return rows === null ? null : rows.slice(-ROWS_MAX);
}
