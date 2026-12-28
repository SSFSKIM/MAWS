// The sessions that ask, as the Questions part lists them while it is open (docs/doperpowers/specs/2026-12-27-fleet-page-
// design.md, "Questions"): a line a session, with all it asks behind it; a second sheet of a continued session has a line of
// its own. Nothing in the list moves: one that comes stands after the others of its project. One that asks no more leaves it,
// save the one the person is at, which stays as it was, said settled, until they go on.
import type { AppSessionId } from '@shared/graph/ids';
import type { AskItem, InboxProject, OnMac, QuestionsItem, StoppedItem, WaitingItem } from '../../inbox/model';

export type AskingItem = QuestionsItem | StoppedItem | AskItem;
export const isAsking = (item: WaitingItem): item is AskingItem => item.kind !== 'task';
export interface Standing { item: AskingItem; settled: boolean } // `settled`: it waits no more
export interface AskingRow { key: string; session: AppSessionId | null; project: InboxProject; title: string; mac: OnMac; items: readonly Standing[] }
export interface Asking {
  items: readonly AskingItem[];
  asks: string | null; // the item an open or a press named last
  rows: readonly AskingRow[];
  chosen: string | null; // a row's key
}
export const NONE_ASKING: Asking = { items: [], asks: null, rows: [], chosen: null };

const waiting = ({ items }: AskingRow): AskingItem[] => items.flatMap(({ item, settled }) => (settled ? [] : [item]));
export const countIn = (row: AskingRow): number => waiting(row).reduce((n, { count }) => n + count, 0);
/** Since when the oldest of it waits; null for one that waits no more. */
export const sinceOf = (row: AskingRow): number | null => {
  const times = waiting(row).flatMap(({ since }) => (since > 0 ? [since] : []));
  return times.length === 0 ? null : Math.min(...times);
};

/** What each line has now. A sheet keeps the line it was first listed on. */
function grouped(before: readonly AskingRow[], items: readonly AskingItem[]): Map<string, AskingItem[]> {
  const lineOf = new Map(before.flatMap(({ key, items: had }) => had.flatMap(({ item }) => (item.kind === 'questions' ? [[item.sheet, key] as const] : []))));
  const taken = new Set(lineOf.values());
  const lines = new Map<string, AskingItem[]>();
  for (const item of items) {
    let key: string = item.session ?? item.id;
    if (item.kind === 'questions') {
      key = lineOf.get(item.sheet) ?? (taken.has(key) ? `${key}\n${item.sheet}` : key);
      taken.add(key);
      lineOf.set(item.sheet, key);
    }
    lines.set(key, [...(lines.get(key) ?? []), item]);
  }
  return lines;
}

const rowOf = (key: string, items: readonly Standing[]): AskingRow => {
  const { session, project, title, mac } = (items.find(({ settled }) => !settled) ?? items[0]!).item;
  return { key, session, project, title, mac, items };
};
const has = (items: readonly { id: string }[] | undefined, id: string): boolean => items?.some((item) => item.id === id) === true;

/** The list after a change. `gone`: sessions nothing of which may be shown any more, the one the person is at included. */
export function follow(was: Asking, items: readonly AskingItem[], asks: string | null, gone: (session: AppSessionId) => boolean = () => false): Asking {
  const before = was.rows.filter(({ session }) => session === null || !gone(session));
  const lines = grouped(before, items);
  // an open is followed when it is made, and not again when what it named comes back later
  const named = asks !== null && (asks !== was.asks || was.chosen === null) ? ([...lines].find(([, now]) => has(now, asks))?.[0] ?? null) : null;
  const kept = was.chosen !== null && (lines.has(was.chosen) || before.some(({ key }) => key === was.chosen)) ? was.chosen : null;
  const chosen = named ?? kept;
  const rows = before.flatMap((row): AskingRow[] => {
    const now = lines.get(row.key) ?? [];
    lines.delete(row.key);
    const settled = (item: AskingItem): Standing => ({ item: now.find(({ id }) => id === item.id) ?? item, settled: !has(now, item.id) });
    const held = row.key === chosen ? row.items.map(({ item }) => settled(item)) : [];
    const all = [...held, ...now.filter(({ id }) => !held.some(({ item }) => item.id === id)).map((item) => ({ item, settled: false }))];
    return all.length === 0 ? [] : [rowOf(row.key, all)];
  });
  for (const [key, now] of lines) rows.push(rowOf(key, now.map((item) => ({ item, settled: false }))));
  const projects = [...new Set(rows.map(({ project }) => project))];
  rows.sort((a, b) => projects.indexOf(a.project) - projects.indexOf(b.project));
  return { items, asks, rows, chosen: chosen ?? rows[0]?.key ?? null };
}
