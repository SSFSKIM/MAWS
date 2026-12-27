// The tasks by project and by the session that asked (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "Tasks"), and
// where each project stands on the page.
import type { MachineRef } from '@shared/machine/ref';
import type { AppSessionId } from '@shared/graph/ids';
import type { InboxProject } from '../../inbox/model';
import type { TaskFiler } from '../../inbox/waiting';
import type { DrawnRow } from '../../task-board';

/** The tasks one session asked for, in their order. */
export interface Asked {
  key: string;
  session: AppSessionId | null; // where the app has it
  first: DrawnRow; // what the session is named by where the app has none
  rows: DrawnRow[];
}
export interface Column {
  project: InboxProject;
  given: string | null; // the name the project came with, for one the app has none for
  count: number; // the tasks that still want the person
  blocking: boolean;
  asked: Asked[];
}

/** `rows` as they are ordered, the blocking first: so a session with a blocking task stands over one with none. */
export function columnsOf(rows: readonly DrawnRow[], local: MachineRef, ofTask: TaskFiler, sessionOf: (engine: string, on: MachineRef) => AppSessionId | null): Column[] {
  const columns = new Map<InboxProject, Column & { by: Map<string, Asked> }>();
  for (const row of rows) {
    const on = (row.machine ?? local) as MachineRef;
    const project = ofTask(row.task, on);
    let column = columns.get(project);
    if (column === undefined) columns.set(project, (column = { project, given: null, count: 0, blocking: false, asked: [], by: new Map() }));
    column.given ??= row.task?.project_name ?? null;
    column.blocking ||= row.blocking && !row.waiting;
    if (!row.waiting) column.count += 1;
    const engine = row.task?.askers[0]?.session ?? null;
    const session = engine === null ? null : sessionOf(engine, on);
    const key = `${on}/${session ?? engine ?? ''}`; // a session that went on after a /clear is one session
    let asked = column.by.get(key);
    if (asked === undefined) {
      column.by.set(key, (asked = { key, session, first: row, rows: [] }));
      column.asked.push(asked);
    }
    asked.rows.push(row);
  }
  return [...columns.values()].map(({ by: _by, ...column }) => column);
}

/** Where each project stands: `tracks` lists of projects beside each other. */
export interface Packed { stamp: string; fit: number; tracks: readonly (readonly InboxProject[])[] }

const HEAD = 1;
const heightOf = (column: Column | undefined): number => (column === undefined ? 0 : HEAD + column.asked.reduce((n, { rows }) => n + 0.5 + rows.length, 0));

/**
 * The projects in as many tracks as fit, those with something blocking first, then those with the most, each on the
 * shortest. Once they stand they stay, whatever is done or asked meanwhile: a project that is new comes at the end of the
 * shortest track. Laid out anew only where the room changed, or what the person asked to see (`stamp`).
 */
export function pack(before: Packed | null, columns: readonly Column[], fit: number, stamp: string): Packed {
  const by = new Map(columns.map((column) => [column.project, column]));
  const kept = before !== null && before.fit === fit && before.stamp === stamp ? before : null;
  const stand = new Set(kept?.tracks.flat());
  const come = columns.filter(({ project }) => !stand.has(project));
  if (kept !== null && come.length === 0) return kept;
  if (kept === null) come.sort((a, b) => Number(b.blocking) - Number(a.blocking) || b.count - a.count || (a.project < b.project ? -1 : 1));
  const tracks = (kept?.tracks ?? []).map((track) => [...track]);
  for (const { project } of come) {
    if (tracks.length < fit) {
      tracks.push([project]);
      continue;
    }
    const heights = tracks.map((track) => track.reduce((n, each) => n + heightOf(by.get(each)), 0));
    tracks[heights.indexOf(Math.min(...heights))]!.push(project);
  }
  return { stamp, fit, tracks };
}
