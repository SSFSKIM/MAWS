// Another machine's session that this window knows from its listing alone (P5 O8 M2), in the same row as any other
// (`RowShell.tsx`): its title, its owners when they aren't you alone, `@<name>`, greyed while its machine is off, and its
// reach. It opens through its lane's opener (`sessions/remote-openers.ts`); with none, the row is selected and its hover
// card shows. A heading takes it when it is dropped there, and a pane, which opens a record, does not.
import { useState } from 'react';
import { MachineChip } from '../app/MachineChip';
import { greyWords, useMachineMark } from '../app/machine-mark';
import { readable, useWhileShown } from '../app/shown';
import { remoteOpenerFor } from '../sessions/remote-openers';
import { digestOf } from '../sessions/told'; // RW10 G3
import { useSessions } from '../stores/sessions';
import { useListing } from '../triage/use-places';
import { listedAge, listedTitle } from './derive';
import { LISTED_DRAG_TYPE } from './drop';
import { ListedHoverCard } from './HoverCard';
import { openRow } from './open-row';
import { ReachMark } from './ReachMark';
import { RowShell, type RowProps } from './RowShell';
import { RowTitle, useOwnersLabel, useRowGreyed } from './RowTitle';
import { useTree } from './tree';

const sessionsStore = readable(useSessions);
const DRAG = { type: LISTED_DRAG_TYPE, effect: 'move' } as const;

export function ListedRow({ id, ...row }: RowProps) {
  const listed = useWhileShown(sessionsStore, (s) => s.listed.get(id));
  const digest = useWhileShown(sessionsStore, (s) => digestOf(s, id)); // RW10 G3
  const told = useWhileShown(sessionsStore, (s) => s.told.get(id));
  const waits = useListing(id)?.placed.place === 'attention';
  const machine = useMachineMark(id);
  const owners = useOwnersLabel(id);
  const greyed = useRowGreyed(id, machine.offline);
  const tree = useTree();
  const [card, setCard] = useState(false);
  if (listed === undefined) return null;
  const title = listedTitle(listed);
  return (
    <RowShell
      {...row}
      id={id}
      kind="listed"
      title={title}
      offline={machine.offline ? greyWords(machine) : null}
      drag={DRAG}
      age={(now) => (Number.isNaN(Date.parse(listed.issued)) && told === undefined ? null : listedAge(listed, digest, told, now, machine.offline))}
      onOpen={(how) => {
        if (openRow(id, how)) return;
        tree.onPick(id);
        setCard(true);
      }}
      card={(drawn) => (
        <ListedHoverCard appId={id} title={title} open={card} onOpenChange={setCard} closesOnActivate={remoteOpenerFor(listed.lane) !== null}>
          {drawn}
        </ListedHoverCard>
      )}
    >
      <RowTitle title={title} owners={owners} offline={greyed} strong={waits} />
      <MachineChip address={id} className="max-w-[30%] shrink!" />
      <ReachMark address={id} />
    </RowShell>
  );
}
