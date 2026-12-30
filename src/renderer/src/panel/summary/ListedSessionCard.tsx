// The Environment card of another machine's session that runs outside MAWS (the owner's decision of 2026-12-06): a session
// started there by hand (`claude`, `claude --bg`) reaches this window as a listed lane A row, and while its machine gave
// no record of it this says, where the record's Environment stands, which machine it runs on, the project the sidebar
// files it under, and why there is no folder or branch. With one, the record's cards are drawn. How it stands is the Now
// card's. RW5: the same of a session MAWS runs there while the copy this Mac kept of it is drawn.
import type { AppSessionId } from '@shared/graph/ids';
import { useMachineMark } from '../../app/machine-mark';
import { ipc } from '../../ipc/client';
import { useRemoteOpening } from '../../lane-b/remote-connect';
import { useTerminalStanding } from '../../lane-a/terminal-records';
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
  const standing = useTerminalStanding(appSessionId);
  const opening = useRemoteOpening(appSessionId);
  if (listing === undefined) return null;
  const why = listing.lane !== 'A' ? (machine.offline ? 'away' : 'reading') : standing === null || standing === 'held' ? null : standing; // RW5: of one MAWS runs there, the copy is drawn
  const where = SUMMARY_COPY.machineAt(machine.name, machine.offline ? machine.short : null);
  return (
    <FloatingCard title={SUMMARY_COPY.sections.environment} summary={[where, project].filter(Boolean).join(' · ')} {...fold}>
      <p className="m-0 text-ui-sm text-fg-muted">{why === null ? SUMMARY_COPY.runsOutside(machine.name) : why === 'reading' && opening.retry !== null ? `${opening.words}.` : SUMMARY_COPY.noRecord[why](machine.name)}</p>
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
