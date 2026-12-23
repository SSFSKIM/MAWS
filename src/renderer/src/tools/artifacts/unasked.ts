// The sessions whose own list of artifacts is not asked for, and why (the right sidebar's five states, 2026-12-23): one a
// terminal runs on another machine, until that machine gave its record, by which they are filed there, so the answer
// could only be empty; and one whose machine is away before its record came. Null: the list is asked. The
// machine's whole library (All) is asked for any session.
import type { AppSessionId } from '@shared/graph/ids';
import { useHeldRecord } from '../../lane-a/terminal-records';
import { useRecordOwed, useSessionStanding } from '../../panel/session-standing';
import type { StandingState } from '../../ui/standing';
import { ARTIFACTS_TOOL_COPY } from './copy';

export function useUnasked(appSessionId: AppSessionId | null): StandingState | null {
  const record = useHeldRecord(appSessionId);
  const standing = useSessionStanding(appSessionId, record, ARTIFACTS_TOOL_COPY.standing);
  const owed = useRecordOwed(appSessionId);
  return standing !== null && (standing.kind === 'away' || (record === null && owed !== null)) ? standing : null;
}
