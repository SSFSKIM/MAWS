// What a task's card calls the sessions sminos has no alias for: what the window calls them, as the task's column does. The
// board draws an alias where a session has one, so the card is handed its task with the name in that place.
import { useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { AppSessionId } from '@shared/graph/ids';
import type { MachineRef } from '@shared/machine/ref';
import type { BoardTask } from '@shared/task-board/model';
import { displayTitle, listedTitle } from '../sessions/title';
import { useSessions, type SessionsState } from '../stores/sessions';
import { engineRecords, sessionOfEngine } from './host';

export const titleOf = ({ records, listed }: Pick<SessionsState, 'records' | 'listed'>, id: AppSessionId): string | null => {
  const record = records.get(id);
  const row = listed.get(id);
  return record !== undefined ? displayTitle(record) : row !== undefined ? listedTitle(row) : null;
};

// `value` with every session in it that has no alias (who asked, wrote or closed) given `nameOf` it
function named<T>(value: T, nameOf: (session: string) => string | null): T {
  if (Array.isArray(value)) return value.map((entry) => named(entry, nameOf)) as T;
  if (typeof value !== 'object' || value === null) return value;
  const { session, alias } = value as { session?: unknown; alias?: unknown };
  if (alias === null && typeof session === 'string') return { ...value, alias: nameOf(session) };
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, named(entry, nameOf)])) as T;
}

/** `task`, a task of `machine`'s board, with the window's names in it; the same one while none of them moved. */
export function useNamed(task: BoardTask | null, machine: MachineRef): BoardTask | null {
  const records = useSessions((s) => engineRecords(s.records));
  const ids = useMemo(() => {
    const found = new Map<string, AppSessionId>();
    named(task, (session) => {
      const id = sessionOfEngine(session, records, machine);
      if (id !== null) found.set(session, id);
      return null;
    });
    return found;
  }, [task, records, machine]);
  const titles = useSessions(useShallow((s) => [...ids.values()].map((id) => titleOf(s, id))));
  return useMemo(() => {
    const names = new Map([...ids.keys()].map((session, n) => [session, titles[n] ?? null]));
    return names.size === 0 ? task : named(task, (session) => names.get(session) ?? null);
  }, [task, ids, titles]);
}
