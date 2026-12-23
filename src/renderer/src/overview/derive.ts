// Overview grouping and the sidebar's session order (C5 execution document, Derivations; residue *Overview card* and
// *Needs-you ordering and grouping*). Pure functions over the stores' maps.
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { ProjectRecord, SessionDigest, SessionPhase } from '@shared/ipc/schema';
import { machineOf } from '@shared/machine/address';
import { machineKey, type OrgKey } from '@shared/machine/org-key';
import type { MachineRef } from '@shared/machine/ref';
import { heldLine, isActionable, waitingItem, type NeedsYouRow } from '../attention/derive';
import { glyphFor, IN_BACKGROUND, isTaskGlyph, wordGlyph } from '../attention/glyph';
import { isBoardItem } from '@shared/attention/board-item'; // the Task Board's B3 M3
import { isInBackground, isWorking, listedStateOf } from '../sessions/listed-state'; // P5 O7 M10
import { machineOfRow, machineOrder } from '../stores/org-projects';
import type { ListedSession } from '../stores/sessions';

// perf-under-load M7 (board 951; the spec's Design §6): what of a digest a ranking reads (the sidebar's order, rollups and
// working tier, `lastActivity`): never a field that moves only while its session streams, so the sidebar's list can hold
// a digest as it last mattered (stores/sessions.ts, `selectListDigests`) and the compiler holds every ranking to it.
export type StreamingDigestField = 'activity' | 'lastAssistantLine' | 'context' | 'cost' | 'childAgents' | 'revision';
export type ListDigest = Omit<SessionDigest, StreamingDigestField>;

const LIVE = new Set<SessionPhase>(['starting', 'working', 'waiting', 'idle', 'failed', 'foreign']);

const time = (iso: string | null | undefined) => (iso ? Date.parse(iso) : Number.NEGATIVE_INFINITY);
const byTitle = (a: SessionRecord, b: SessionRecord) => a.title.text.localeCompare(b.title.text);

export function orderProjects(projects: Iterable<ProjectRecord>): ProjectRecord[] {
  return [...projects].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
}

export interface OverviewInput {
  records: Map<AppSessionId, SessionRecord>;
  digests: Map<AppSessionId, SessionDigest>;
  projects: Iterable<ProjectRecord>;
  rows: NeedsYouRow[];
  local: MachineRef; // P5 O6 M5: the sessions of no project group by machine, this one's first, each named as its row is
  machineName(machine: MachineRef): string;
  // P5 O7 M6 (M6c fix wave 1): other machines' listed sessions; one with no record is carded in Needs you from its
  // listing and its item (as the toolbar counts it), and in no other group, which needs a record's directory and digest.
  // A record held of such a session has no digest; its listing says whether it is mid-turn (`isWorking`).
  listed?: ReadonlyMap<AppSessionId, ListedSession>;
  // The question sheet's C3 (the branch review of pull request 890): whether the session's sheet holds what the person did on its
  // card (`selectSheetHeld`), which keeps the card on the board, in its own group, so the receipt and Take back stay
  // where the answer was sent (the composite's §8.1). It waits on nobody: it never puts the card in Needs you.
  held?: (appSessionId: AppSessionId) => boolean;
}

export interface CardGroup {
  id: 'needs-you' | ProjectId | OrgKey; // a machine's: `machine:<ref>`
  title: string;
  sessions: AppSessionId[];
}

// §5.2's board is "live or unread": a live process in any phase (a read idle session included), an unread session, or
// one in Needs you. An exited session only when unread, in Needs you or holding a sheet acted on (`held`); archived never.
// Another machine's lane B record has no digest: it is live while its listing says it is mid-turn (`isWorking`).
function eligible(record: SessionRecord, digest: SessionDigest | undefined, kept: boolean, listed: ListedSession | undefined): boolean {
  if (record.archived) return false;
  return kept || record.unread || (digest !== undefined && LIVE.has(digest.phase)) || isWorking(digest, listed);
}

const latestTurn = (record: SessionRecord, digest: SessionDigest | undefined) =>
  time(digest?.turnStartedAt ?? digest?.lastTurnEndedAt ?? record.updatedAt);

export function overviewGroups({ records, digests, projects, rows, local, machineName, listed, held }: OverviewInput): CardGroup[] {
  const waiting = new Set(rows.map((row) => row.appSessionId));
  const carded = (id: AppSessionId) => records.has(id) || (listed?.has(id) ?? false);
  const groups: CardGroup[] = [{ id: 'needs-you', title: 'Needs you', sessions: rows.map((row) => row.appSessionId).filter(carded) }];
  const ordered = orderProjects(projects);
  const byProject = new Map<ProjectId | OrgKey, SessionRecord[]>();
  const known = new Set(ordered.map((p) => p.id));
  for (const record of records.values()) {
    if (waiting.has(record.appId) || !eligible(record, digests.get(record.appId), held?.(record.appId) ?? false, listed?.get(record.appId))) continue;
    const key = record.projectId !== null && known.has(record.projectId) ? record.projectId : machineKey(machineOf(record.appId));
    byProject.set(key, [...(byProject.get(key) ?? []), record]);
  }
  const sorted = (list: SessionRecord[] = []) =>
    [...list]
      .sort((a, b) => latestTurn(b, digests.get(b.appId)) - latestTurn(a, digests.get(a.appId)) || byTitle(a, b))
      .map((r) => r.appId);
  for (const p of ordered) groups.push({ id: p.id, title: p.name, sessions: sorted(byProject.get(p.id)) });
  const machines = [...byProject.keys()].map(machineOfRow).filter((m) => m !== null);
  for (const m of machines.sort(machineOrder(local, machineName))) groups.push({ id: machineKey(m), title: machineName(m), sessions: sorted(byProject.get(machineKey(m))) });
  return groups.filter((group) => group.sessions.length > 0);
}

export function overviewCards(input: OverviewInput): AppSessionId[] {
  return overviewGroups(input).flatMap((group) => group.sessions);
}

// A card's activity line (residue *Overview card*): the holder of a foreign-live session; what a waiting session waits
// for, in words; what a working session is doing; else its state. The last answer is a separate line, so a working
// session shows both. P5 O9 M6 (the owner's Q1): a foreign session MAWS drives through its bridge reads as any session
// (its digest is never `foreign` then); the holder line is one with no live bridge. P5 O7 M10: another machine's lane B
// record, with no digest, says its listing's word (`listedStateOf`) as its glyph does. The word cut: a holder reads who
// runs it, with no pid (W75); an idle session has no activity line (W107), null. The Task Board's B3 M3 (N9): a session
// whose glyph is the task's reads "Task for you" there, a terminal's with no digest too; a task is no request, so the
// words of what else waits are its oldest other item's.
export function cardActivity(record: SessionRecord, digest: SessionDigest | null, pending: AttentionItem[], listed?: ListedSession): string | null {
  const shown = glyphFor(record, digest, pending, listed);
  if (isTaskGlyph(shown)) return shown.label;
  const holder = digest === null || digest.phase === 'foreign' ? heldLine(record) : null;
  if (holder) return holder;
  const waiting = waitingItem(pending.filter((item) => !isBoardItem(item.id)));
  if (waiting && isActionable(waiting.oldest)) {
    return waiting.oldest.kind === 'permission' ? 'Waiting for approval' : shown.label;
  }
  const word = listedStateOf(digest, listed);
  if (word !== null) return wordGlyph(word)?.label ?? null;
  switch (digest?.phase) {
    case 'working':
    case 'starting':
      return digest.activity ?? 'Working';
    case 'waiting':
      return 'Waiting';
    case 'failed':
      return 'Failed';
    case 'exited':
      return 'Done';
  }
  return isInBackground(digest) ? IN_BACKGROUND : null;
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** The agents that run, the ones that wait on work of their own among them. */
export const agentsOf = (digest: SessionDigest | undefined): number => (digest?.childAgents.active ?? 0) + (digest?.background?.waiting ?? 0);

// A card's facts (§5.2): context, cost since the human last looked, running child agents; each only when known. The word
// cut (W110): no footer draws them; they are the card's tooltip and description.
export function cardFacts(digest: SessionDigest | null): string[] {
  if (!digest) return [];
  const parts: string[] = [];
  if (digest.context) parts.push(`ctx ${Math.round(digest.context.percent)}%`);
  if (digest.cost) parts.push(`$${digest.cost.sinceSeenUsd.toFixed(2)} since seen`);
  const agents = agentsOf(digest);
  if (agents > 0) parts.push(plural(agents, 'agent'));
  return parts;
}

export type SidebarSort = 'priority' | 'recency';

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
export type SeenActivity = ReadonlyMap<AppSessionId, number>;
export const seenAt = (listed: ListedSession | undefined, turn: number | undefined): number | undefined =>
  listed === undefined ? turn : Math.max(issuedAt(listed), turn ?? Number.NEGATIVE_INFINITY);
export function seenActivity(listed: ReadonlyMap<AppSessionId, ListedSession>, turnsSeen: ReadonlyMap<AppSessionId, number>): SeenActivity {
  const seen = new Map(turnsSeen);
  for (const [id, session] of listed) seen.set(id, seenAt(session, turnsSeen.get(id))!);
  return seen;
}

// A session's last activity: its latest turn start or turn end (C4 seeds a discovered session's turn end with its
// transcript's last record), else its record's update. The update is when the index last wrote the record, discovery
// included, so it never outranks a turn time. P5 O7 M10: a record with no turn times (another machine's lane B record)
// takes the newer of its update and what this window saw of it (`seen`, its `SeenActivity`).
export function lastActivity(record: SessionRecord, digest: ListDigest | null | undefined, seen = Number.NEGATIVE_INFINITY): number {
  const turn = Math.max(time(digest?.turnStartedAt), time(digest?.lastTurnEndedAt));
  return turn === Number.NEGATIVE_INFINITY ? Math.max(time(record.updatedAt), seen) : turn;
}

// How long an unread session keeps the unread tier after the turn that made it unread. The owner's ruling of
// 2026-11-05, "Fresh unread first (Recommended)": "An unread session ranks ahead only for 24 h after the turn that made
// it unread. Older unread rows keep their dot but rank by last activity with the rest, so a session you just used stays
// in view. Needs-you and working still rank first."
export const UNREAD_FRESH_MS = 24 * 60 * 60_000;

// When a session became unread, the time its unread tier keys on: its digest's last turn end, else (a record with no
// digest, another machine's lane B record, P5 O7 M10) its last activity, `seen` included, the nearest it has to a turn
// end. An unread digest with no turn end has no such time, and so is never fresh.
export const unreadAt = (record: SessionRecord, digest: ListDigest | undefined, seen?: number): number =>
  digest === undefined ? lastActivity(record, undefined, seen) : time(digest.lastTurnEndedAt);

// A record's place under `priority`: its group (0 a Needs-you row, 1 unread, 2 working, 3 the rest) and its key within
// the group (the row's index, then the latest turn end or turn start first); the rest go by recency. P5 O7 M8: the
// sidebar ranks a listed row on the same scale (`sidebar/derive.ts`, `projectItems`). P5 O7 M10's follow-up (the owner's
// "Fresh unread first"): the unread group holds an unread session only while it is fresh, `now` less its `unreadAt`
// under UNREAD_FRESH_MS; an older one falls through to working or the rest and keeps its dot. `now` is the caller's
// clock, so this stays pure: the sidebar's comes from a coarse shared tick, never a timer per row. P5 O7 M10: another
// machine's lane B record, with no digest, is working while its listing says `busy` (`isWorking`), keyed by its last
// activity as a listed row is by its listing's issue.
export const RANK_REST = 3;
export function priorityRank(record: SessionRecord, digest: ListDigest | undefined, row: number | undefined, now: number, seen?: number, listed?: ListedSession): [group: number, key: number] {
  if (row !== undefined) return [0, row];
  if (record.unread) {
    const at = unreadAt(record, digest, seen);
    if (now - at < UNREAD_FRESH_MS) return [1, -at];
  }
  if (isWorking(digest, listed)) return [2, digest === undefined ? -lastActivity(record, undefined, seen) : -time(digest.turnStartedAt)];
  return [RANK_REST, 0];
}

// Within a project. `priority`: sessions with a Needs-you row (in row order), then fresh unread by last turn end
// (`UNREAD_FRESH_MS` before `now`), then working by turn start, then the rest by recency. `recency`: `lastActivity`. Ties
// by title. P5 O7 M10: `seen`, what this window saw of a remote record (`seenActivity`), and `listings`, the listings
// the sessions store holds by address (its `listed`), which say a remote lane B record's state.
export function sortSessions(
  sessions: SessionRecord[],
  sort: SidebarSort,
  { digests, rows, seen, listings, now }: { digests: ReadonlyMap<AppSessionId, ListDigest>; rows: NeedsYouRow[]; seen?: SeenActivity; listings?: ReadonlyMap<AppSessionId, ListedSession>; now: number },
): SessionRecord[] {
  const rowIndex = new Map(rows.map((row, i) => [row.appSessionId, i]));
  // Each session's keys are computed once, not per comparison (debt wave 5: a cold index sorts thousands per render).
  const keyed = sessions.map((r) => {
    const d = digests.get(r.appId);
    const at = seen?.get(r.appId);
    const [group, key] = sort === 'recency' ? [RANK_REST, 0] : priorityRank(r, d, rowIndex.get(r.appId), now, at, listings?.get(r.appId));
    return { r, group, key, recency: lastActivity(r, d, at) };
  });
  return keyed
    .sort((a, b) => {
      if (a.group !== b.group) return a.group - b.group;
      if (a.group === RANK_REST) return b.recency - a.recency || byTitle(a.r, b.r);
      return a.key - b.key || byTitle(a.r, b.r);
    })
    .map(({ r }) => r);
}
