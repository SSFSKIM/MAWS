// A session this window holds the record of, as the sidebar's lists draw it (`RowShell.tsx`). Beside its title, only what
// is so: its worktree, its lineage, the owners of one you don't own alone, `@<name>` for another machine's (greyed in
// place, "offline" where the chip was, while that machine is off), its open pull request's mark, the memory budget's released mark, its reach and its
// pin. Everything else is the hover card's.
import { goneFolder, workingWorktree } from '@shared/sessions/working-folder';
import { PinIcon } from '../app/IconButton';
import { GONE } from '../sessions/gone-folder';
import { MachineChip } from '../app/MachineChip';
import { greyWords, useMachineMark } from '../app/machine-mark';
import { readable, useWhileShown } from '../app/shown';
import { ReleasedMark } from '../budget/ReleasedMark';
import { displayTitle } from '../sessions/title';
import { PullMark } from '../pulls/marks';
import { selectSeenAt, useSessions } from '../stores/sessions';
import { digestOf } from '../sessions/told'; // RW10 G3
import { useListing } from '../triage/use-places';
import { lineageCaption, sessionAge } from './derive';
import { SESSION_DRAG_TYPE } from './drop';
import { SessionHoverCard } from './HoverCard';
import { openRow } from './open-row';
import { ReachMark } from './ReachMark';
import { RowShell, type RowProps } from './RowShell';
import { RowTitle, useOwnersLabel, useRowGreyed } from './RowTitle';

const sessionsStore = readable(useSessions);
const DRAG = { type: SESSION_DRAG_TYPE, effect: 'copyMove' } as const;

export function SessionRow({ id, nested, ...row }: RowProps) {
  // The row reads its own session, held still while the window is hidden (perf-under-load M7), so an append or a new
  // phase renders this row alone
  const record = useWhileShown(sessionsStore, (s) => s.records.get(id));
  const digest = useWhileShown(sessionsStore, (s) => digestOf(s, id));
  const seenAt = useWhileShown(sessionsStore, (s) => selectSeenAt(s, id)); // another machine's activity past the record
  const listed = useWhileShown(sessionsStore, (s) => s.listed.get(id));
  // A side thread or a fork listed on its own says whose it is; one under its parent is captioned by its anchor's label
  const parentTitle = useWhileShown(sessionsStore, (s) => {
    const parent = record?.lineage ? s.records.get(record.lineage.parentAppSessionId) : undefined;
    return parent === undefined ? null : displayTitle(parent);
  });
  const waits = useListing(id)?.placed.place === 'attention';
  const machine = useMachineMark(id);
  const owners = useOwnersLabel(id);
  const greyed = useRowGreyed(id, machine.offline);
  if (record === undefined) return null;
  const title = displayTitle(record);
  const caption = lineageCaption(record, nested, parentTitle);
  return (
    <RowShell
      {...row}
      id={id}
      nested={nested}
      kind="session"
      title={title}
      offline={machine.offline ? greyWords(machine) : null}
      drag={DRAG}
      age={(now) => sessionAge(record, digest, now, seenAt, listed, machine.offline)}
      onOpen={(how) => void openRow(id, how)}
      card={(drawn) => <SessionHoverCard record={record}>{drawn}</SessionHoverCard>}
    >
      {workingWorktree(record) !== null && <span data-testid="row-branch" role="img" aria-label={goneFolder(record) === null ? 'Worktree' : GONE.rowMark} className={`shrink-0 text-ui-sm text-fg-faint ${goneFolder(record) === null ? '' : 'line-through'}`}>⎇</span>}
      {nested && row.inTeam === undefined && (
        <span aria-hidden data-testid="row-nested" className="shrink-0 text-ui text-fg-faint">
          ↳
        </span>
      )}
      <RowTitle title={title} owners={owners} offline={greyed} strong={waits} />
      <MachineChip address={id} className="max-w-[30%] shrink!" />
      {caption !== null && (
        <span data-testid="row-lineage" title={caption} className="max-w-[32%] truncate text-ui-sm text-fg-muted">
          {caption}
        </span>
      )}
      <PullMark session={id} />
      <ReleasedMark released={digest?.released} />
      <ReachMark address={id} />
      {record.pinned && (
        <span role="img" aria-label="Pinned" className="shrink-0 text-fg-faint">
          <PinIcon className="size-3.5" />
        </span>
      )}
    </RowShell>
  );
}
