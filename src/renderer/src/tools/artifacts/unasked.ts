// The sessions whose own list of artifacts is not asked for, and why (the right sidebar's five states, 2026-12-23): one a
// terminal runs on another machine, whose artifacts are filed there under MAWS's own id, which this window does not know,
// so the answer could only be empty; and one whose machine is away before its record came. Null: the list is asked. The
// machine's whole library (All) is asked for any session.
import type { AppSessionId } from '@shared/graph/ids';
import { useSessionStanding } from '../../panel/session-standing';
import { useSessions } from '../../stores/sessions';
import type { StandingState } from '../../ui/standing';
import { ARTIFACTS_TOOL_COPY } from './copy';

export function useUnasked(appSessionId: AppSessionId | null): StandingState | null {
  const record = useSessions((s) => (appSessionId === null ? null : (s.records.get(appSessionId) ?? null)));
  const standing = useSessionStanding(appSessionId, record, ARTIFACTS_TOOL_COPY.standing);
  return standing !== null && (standing.kind === 'away' || standing.kind === 'not-offered') ? standing : null;
}
