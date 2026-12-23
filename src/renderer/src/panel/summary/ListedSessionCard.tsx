// The Environment card of another machine's session that runs outside MAWS (the owner's decision of 2026-12-06): a session
// started there by hand (`claude`, `claude --bg`) reaches this window as a listed lane A row and no record, so where the
// record's Environment stands this says which machine it runs on, the project the sidebar files it under, and why there
// is no folder or branch. How it stands is the Now card's.
import type { AppSessionId } from '@shared/graph/ids';
import { useMachineMark } from '../../app/machine-mark';
import { ipc } from '../../ipc/client';
import { machineOfRow, rowOfListed, selectOrgIndex } from '../../stores/org-projects';
import { useSessions, type ListedSession, type SessionsState } from '../../stores/sessions';
import { SUMMARY_COPY } from '../copy';
import { FloatingCard, type CardFold } from './FloatingCard';

export function ListedSessionCard({ appSessionId, fold }: { appSessionId: AppSessionId; fold: CardFold }) {
  const listing = useSessions((s) => s.listed.get(appSessionId));
  const project = useSessions((s) => {
    const held = s.listed.get(appSessionId);
    return held === undefined ? null : projectOf(s, held);
  });
  const machine = useMachineMark(appSessionId);
  if (listing?.lane !== 'A') return null;
  const where = machine.offline ? SUMMARY_COPY.machineOffline(machine.name) : machine.name;
  return (
    <FloatingCard title={SUMMARY_COPY.sections.environment} summary={[where, project].filter(Boolean).join(' · ')} {...fold}>
      <p className="m-0 text-ui-sm text-fg-muted">{SUMMARY_COPY.runsOutside(machine.name)}</p>
    </FloatingCard>
  );
}

// The project of the row the sidebar files the listing under (`rowOfListed`; an all-hidden project's, its own key's), by
// that row's name; none for its machine's own row, which the machine fact already names.
function projectOf(state: Pick<SessionsState, 'projects' | 'registry'>, listing: ListedSession): string | null {
  const index = selectOrgIndex(state, ipc.localMachine);
  const row = rowOfListed(index, listing) ?? listing.orgKey;
  return row === null || machineOfRow(row) !== null ? null : (index.orgs.get(row)?.name ?? null);
}
