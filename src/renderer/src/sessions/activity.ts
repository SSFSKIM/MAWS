// When a session last did something, and how many agents run in it, as every surface that lists sessions reads them. Pure
// functions over the stores' maps.
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { SessionDigest } from '@shared/ipc/schema';
import type { ListedSession } from '../stores/sessions';
import type { Told, ToldSessions } from './told'; // RW10 G3

// perf-under-load M7 (board 951; the spec's Design §6): what of a digest a ranking reads (the sidebar's order, rollups and
// working tier, `lastActivity`): never a field that moves only while its session streams, so the sidebar's list can hold
// a digest as it last mattered (stores/sessions.ts, `selectListDigests`) and the compiler holds every ranking to it.
export type StreamingDigestField = 'activity' | 'lastAssistantLine' | 'context' | 'cost' | 'childAgents' | 'revision';
export type ListDigest = Omit<SessionDigest, StreamingDigestField>;

const time = (iso: string | null | undefined) => (iso ? Date.parse(iso) : Number.NEGATIVE_INFINITY);

/** The agents that run, the ones that wait on work of their own among them. */
export const agentsOf = (digest: SessionDigest | undefined): number => (digest?.childAgents.active ?? 0) + (digest?.background?.waiting ?? 0);

// A listed session's last activity: when its listing was issued (sminos re-issues a listing at each change of its state).
export const issuedAt = (listed: ListedSession): number => {
  const at = Date.parse(listed.issued);
  return Number.isFinite(at) ? at : Number.NEGATIVE_INFINITY;
};

// P5 O7 M10 (A; docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, M10's *A remote session ranks by a stale
// activity time*): what this window knows of a session's activity beyond its record and digest, by session. Another
// machine's lane B record has no digest (no lane B module emits `session.digest`), and main holds its record only while
// a tab does, so the record as last received stops at the tab's let-go. What still arrives is its listing, issued again
// at each change of its state, and, while a tab held it, the turn events its stream delivered (`turnsSeen`, the sessions
// store's). The newest of the two (`seenAt`), for every session either names.
// RW10 G3: a session whose machine told what it last did (`listedActivity`) goes by that: its listing is issued again for a
// rename, a share or a restart too, which nobody did anything in.
const NOTHING_TOLD: ToldSessions = new Map();
export type SeenActivity = ReadonlyMap<AppSessionId, number>;
export const seenAt = (listed: ListedSession | undefined, turn: number | undefined, told?: Told): number | undefined =>
  listed === undefined ? turn : Math.max(listedActivity(listed, told), turn ?? Number.NEGATIVE_INFINITY);
export function seenActivity(listed: ReadonlyMap<AppSessionId, ListedSession>, turnsSeen: ReadonlyMap<AppSessionId, number>, told: ToldSessions = NOTHING_TOLD): SeenActivity {
  const seen = new Map(turnsSeen);
  for (const [id, session] of listed) seen.set(id, seenAt(session, turnsSeen.get(id), told.get(id))!);
  return seen;
}

/** RW10 G3: when a session known from its listing last did something, by its turns as a session here is, else its machine's last write of it; with nothing told of it, or word newer than that, when its listing was issued. */
export function listedActivity(listed: ListedSession, told: Told | undefined): number {
  const issued = issuedAt(listed);
  if (told === undefined || (!told.current && issued > told.at)) return issued;
  const turn = Math.max(time(told.parts.turn?.startedAt), time(told.parts.turn?.endedAt));
  const at = turn === Number.NEGATIVE_INFINITY ? time(told.parts.updatedAt) : turn;
  return Number.isFinite(at) ? at : issued;
}

// A session's last activity: its latest turn start or turn end (C4 seeds a discovered session's turn end with its
// transcript's last record), else its record's update. The update is when the index last wrote the record, discovery
// included, so it never outranks a turn time. P5 O7 M10: a record with no turn times (another machine's lane B record)
// takes the newer of its update and what this window saw of it (`seen`, its `SeenActivity`).
export function lastActivity(record: SessionRecord, digest: ListDigest | null | undefined, seen = Number.NEGATIVE_INFINITY): number {
  const turn = Math.max(time(digest?.turnStartedAt), time(digest?.lastTurnEndedAt));
  return turn === Number.NEGATIVE_INFINITY ? Math.max(time(record.updatedAt), seen) : turn;
}
