// Which sessions the page's search finds, by the sidebar's own rule; the same set until that differs.
import { useState } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { readable, useWhileShown } from '../../app/shown';
import { listedFacts, listedMatcher, sessionMatcher } from '../../sidebar/derive';
import { ipc } from '../../ipc/client';
import { selectOrgIndex } from '../../stores/org-projects';
import { useSessions, type SessionsState } from '../../stores/sessions';

const sessionsStore = readable(useSessions);
type Found = ReadonlySet<AppSessionId> | null;

function finder(): (state: SessionsState, query: string) => Found {
  let last: { of: readonly unknown[]; found: Found } = { of: [], found: null };
  return (state, query) => {
    if (query === '') return null;
    const { records, listed, projects, told } = state;
    const of = [records, listed, projects, told, query];
    if (of.every((value, i) => value === last.of[i])) return last.found;
    const found = new Set<AppSessionId>();
    const [byRecord, byListing] = [sessionMatcher(query, projects), listedMatcher(query, listedFacts(state, selectOrgIndex(state, ipc.localMachine)))];
    for (const [id, record] of records) if (byRecord(record)) found.add(id);
    for (const [id, row] of listed) if (!records.has(id) && byListing(row)) found.add(id);
    const was = last.found;
    last = { of, found: was !== null && was.size === found.size && [...found].every((id) => was.has(id)) ? was : found };
    return last.found;
  };
}
/** Null: nothing is looked for. */
export function useFound(text: string): Found {
  const [find] = useState(finder);
  const query = text.trim();
  return useWhileShown(sessionsStore, (state) => find(state, query));
}
