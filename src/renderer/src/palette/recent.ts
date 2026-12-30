// ⌘K's Recent (UX wave U6b-5a, docs/doperpowers/plans/2026-11-17-ux-wave-U6b-5-rest-of-keyboard.md, M4; decision 18;
// Interfaces §E; B6): with nothing typed, the first group is what this run opened, newest first, from the window's one
// opened list (`keymap/visits.ts`, which Back and Forward's record shares), eight at most, filled with the sessions most
// recently active when fewer were opened, so the list is useful right after a relaunch. A session is drawn at once from
// its record; an artifact by the row its machine answers to `library.get`, and not while that answer has not come or
// is null (it no longer exists). Archived sessions are never listed. RW10 G3: another machine's session with no record here is
// drawn from its listing, and fills the list by what its machine told of its activity, the person's own alone.
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { LibraryRow } from '@shared/ipc/schema/library';
import type { MachineRef } from '@shared/machine/ref';
import type { Opened } from '../keymap/visits';
import type { ListedSession } from '../stores/sessions';

export const RECENT_MAX = 8;

export type OpenedArtifact = Extract<Opened, { kind: 'artifact' }>;
export type RecentRow = { kind: 'session'; record: SessionRecord } | { kind: 'listed'; listed: ListedSession } | { kind: 'artifact'; artifactId: string; machine: MachineRef; row: LibraryRow };

// An artifact id names no machine, and two machines' artifacts may share one: the key of an answer names both.
export const artifactKey = (machine: MachineRef, artifactId: string): string => `${machine}/${artifactId}`;

export interface RecentInput {
  opened: readonly Opened[]; // newest first
  records: ReadonlyMap<AppSessionId, SessionRecord>;
  listed?: ReadonlyMap<AppSessionId, ListedSession>; // other machines' sessions
  activity(record: SessionRecord): number; // the fill's order: most recent first
  listedActivity?(listed: ListedSession): number; // the same of one with no record
  answered: ReadonlyMap<string, LibraryRow | null>; // `library.get`'s answers by `artifactKey`; absent: not answered yet
}

const NONE: ReadonlyMap<AppSessionId, ListedSession> = new Map();

// The rows to draw, and the artifacts to ask `library.get` for. The reads are bounded apart from the rows (Decision Log
// 16 (v); M4's re-review): an artifact not answered yet is asked only while fewer than eight rows and reads come before
// it, so no more reads are out at once than the places left, and an answer that turns out null frees its place for the
// next; a session opened in this run is drawn at once, reads out or not. The fill gives way as the artifacts' rows come.
export function recentRows({ opened, records, listed: elsewhere = NONE, activity, listedActivity = () => Number.NEGATIVE_INFINITY, answered }: RecentInput): { rows: RecentRow[]; ask: OpenedArtifact[] } {
  const rows: RecentRow[] = [];
  const ask: OpenedArtifact[] = [];
  const listed = new Set<AppSessionId>();
  for (const entry of opened) {
    if (rows.length === RECENT_MAX) break;
    if (entry.kind === 'session') {
      const record = records.get(entry.appSessionId);
      const far = record === undefined ? elsewhere.get(entry.appSessionId) : undefined;
      if ((record === undefined && far === undefined) || record?.archived === true || listed.has(entry.appSessionId)) continue;
      listed.add(entry.appSessionId);
      rows.push(record !== undefined ? { kind: 'session', record } : { kind: 'listed', listed: far! });
      continue;
    }
    const row = answered.get(artifactKey(entry.machine, entry.artifactId));
    if (row === undefined) {
      if (rows.length + ask.length < RECENT_MAX) ask.push(entry);
    }
    else if (row !== null) rows.push({ kind: 'artifact', artifactId: entry.artifactId, machine: entry.machine, row });
  }
  if (rows.length < RECENT_MAX) {
    const fill = [
      ...[...records.values()].filter((r) => !r.archived && !listed.has(r.appId)).map((record) => ({ at: activity(record), row: { kind: 'session' as const, record } })),
      ...[...elsewhere.values()].filter((l) => l.mine && !records.has(l.appId) && !listed.has(l.appId)).map((far) => ({ at: listedActivity(far), row: { kind: 'listed' as const, listed: far } })),
    ].sort((a, b) => b.at - a.at);
    rows.push(...fill.slice(0, RECENT_MAX - rows.length).map(({ row }) => row));
  }
  return { rows, ask };
}
