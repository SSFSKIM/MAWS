// The card of another machine's session that runs outside MAWS (the owner's decision of 2026-12-06): a session started
// there by hand (`claude`, `claude --bg`) reaches this window as a listed lane A row and no record, so the column draws,
// where the record cards stand, what that row holds and no more: its machine, the project the sidebar files it under,
// its state in the sidebar's word (`listedGlyph`, its machine's open items first, as its row reads them), and why there
// is nothing else: its machine's reason while it gave no record of the session (2026-12-23; with one, the record's cards
// are drawn). It has no actions, and follows the row as the listing changes.
import type { ReactNode } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { useMachineMark } from '../../app/machine-mark';
import { GlyphMark } from '../../attention/GlyphMark';
import { listedGlyph } from '../../attention/glyph';
import { ipc } from '../../ipc/client';
import { useTerminalStanding } from '../../lane-a/terminal-records';
import { selectPendingOf, useAttention } from '../../stores/attention';
import { machineOfRow, rowOfListed, selectOrgIndex } from '../../stores/org-projects';
import { useSessions, type ListedSession, type SessionsState } from '../../stores/sessions';
import { SUMMARY_COPY } from '../copy';

export function ListedSessionCard({ appSessionId }: { appSessionId: AppSessionId }) {
  const listing = useSessions((s) => s.listed.get(appSessionId));
  const project = useSessions((s) => {
    const held = s.listed.get(appSessionId);
    return held === undefined ? null : projectOf(s, held);
  });
  const pending = useAttention((s) => selectPendingOf(s, appSessionId));
  const machine = useMachineMark(appSessionId);
  const standing = useTerminalStanding(appSessionId);
  if (listing?.lane !== 'A') return null;
  const glyph = listedGlyph(listing.state, pending);
  return (
    <section aria-label={SUMMARY_COPY.listedCard} className="shrink-0 overflow-hidden border-b border-border text-ui text-fg">
      <h3 className="flex h-10 min-w-0 items-center px-3 font-medium">{SUMMARY_COPY.listedCard}</h3>
      <div className="flex min-w-0 flex-col gap-2 px-3 pb-3">
        <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
          <Fact label={SUMMARY_COPY.listedMachine}>{machine.offline ? SUMMARY_COPY.machineOffline(machine.name) : machine.name}</Fact>
          {project !== null && <Fact label={SUMMARY_COPY.listedProject}>{project}</Fact>}
          <Fact label={SUMMARY_COPY.listedState} mark={<GlyphMark glyph={glyph} aria-hidden className="w-[12px] shrink-0" />}>
            {glyph.label}
          </Fact>
        </dl>
        <p className="m-0 text-ui-sm text-fg-muted">{standing === null || standing === 'held' ? SUMMARY_COPY.runsOutside(machine.name) : SUMMARY_COPY.noRecord[standing](machine.name)}</p>
      </div>
    </section>
  );
}

function Fact({ label, mark, children }: { label: string; mark?: ReactNode; children: ReactNode }) {
  return (
    <>
      <dt className="text-fg-muted">{label}</dt>
      <dd className="m-0 flex min-w-0 items-center gap-1.5">
        {mark}
        <span className="min-w-0 truncate">{children}</span>
      </dd>
    </>
  );
}

// The project of the row the sidebar files the listing under (`rowOfListed`; an all-hidden project's, its own key's), by
// that row's name; none for its machine's own row, which the machine fact already names.
function projectOf(state: Pick<SessionsState, 'projects' | 'registry'>, listing: ListedSession): string | null {
  const index = selectOrgIndex(state, ipc.localMachine);
  const row = rowOfListed(index, listing) ?? listing.orgKey;
  return row === null || machineOfRow(row) !== null ? null : (index.orgs.get(row)?.name ?? null);
}
