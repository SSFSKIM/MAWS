// The session's working folder for a component that holds only the session's id (UX wave U8, contract UC-4); a reader
// that holds the record already calls `workingFolder` on it. The same object while the four fields are equal: zustand
// requires a selector's result to be cached, and readers key effects on these strings.
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import { workingFolder, type WorkingFolder } from '@shared/sessions/working-folder';
import { useShallow } from 'zustand/react/shallow';
import { useTerminalRecords } from '../lane-a/terminal-records';
import { useSessions } from '../stores/sessions';

const of = (record: SessionRecord | null | undefined): WorkingFolder | null => (record ? workingFolder(record) : null);

// null: this window holds no record of the session, and its machine gave none
export function useWorkingFolder(appSessionId: AppSessionId): WorkingFolder | null {
  const own = useSessions(useShallow((state) => of(state.records.get(appSessionId))));
  const theirs = useTerminalRecords(useShallow((state) => of(state.sessions.get(appSessionId)?.record)));
  return own ?? theirs;
}
