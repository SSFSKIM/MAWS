// The last row of adding a machine (RW10 G11, P6; drawing 09): it can have what this Mac's chats have, and that can wait.
// Nothing is read of either before the press. The list is the one of that machine's page, asked in the same sheet, and how
// it goes is told in the row; what is left to do there, once it is over, is on that page.
import { useState } from 'react';
import type { MachineState } from '@shared/ipc/schema/machines';
import { useNow } from '../../app/use-now';
import { StepMark } from '../../machines-add/StepMark';
import { SECONDARY } from '../../sessions/ui';
import { useChanging } from '../beside/Changes';
import { useChange } from '../beside/ChangeSheet';
import { cameWords } from '../beside/change-words';
import { lookAt, seenOf, useLooks } from '../beside/looks';
import { olderFor, ON } from '../beside/on-words';
import { LOOK_AGAIN_MS } from '../look-again';
import { READY } from './copy';

export function LikeThisMac({ entry, onSee }: { entry: MachineState; onSee(): void }) {
  const { ref: machine, name } = entry;
  const now = useNow();
  const [opened] = useState(Date.now);
  const seen = useLooks((s) => seenOf(entry, s));
  const again = async () => { const said = await lookAt(machine); return said.is === 'read' ? said.at : null; };
  const { changing: last, ask } = useChanging(machine, true, seen?.read.at ?? null, () => void again());
  const change = useChange({ machine, name, linux: entry.said?.heard?.facts?.platform === 'linux', look: seen !== null && now - seen.at < LOOK_AGAIN_MS ? seen.read.at : null, again, sent: () => void ask() });
  const changing = last !== null && Date.parse(last.sent) >= opened ? last : null;
  const going = changing?.stands === 'going';
  const older = olderFor(entry, { kind: 'plugin', id: '' });
  const ended = changing?.things.filter(({ end }) => end !== null) ?? [];
  const well = changing !== null && !going && ended.length === changing.things.length && ended.every(({ end }) => end!.is === 'done' || end!.is === 'already');
  const words = older ?? change.told ?? (change.making ? ON.looking : changing === null ? READY.like(name) : going ? READY.far(ended.length, changing.things.length) : cameWords(changing, name, now));
  return (
    <li data-ready-step="like" data-state={well ? 'done' : 'do'} className="py-2.5">
      <div className="flex items-center gap-2">
        <StepMark state={going || change.making ? 'running' : well ? 'done' : 'waiting'} />
        <div className="min-w-0 flex-1">
          <p className="m-0 text-ui text-fg">{READY.likeTitle}</p>
          <p role={changing === null && change.told === null ? undefined : 'status'} className="m-0 text-fg-muted">{words}</p>
        </div>
        {changing !== null ? <button type="button" className={SECONDARY} onClick={onSee}>{ON.see(name)}</button>
          : older === null && <button type="button" className={SECONDARY} disabled={change.making} aria-busy={change.making || undefined} onClick={() => void change.begin(null)}>{READY.seeList}</button>}
      </div>
      {change.dialog}
    </li>
  );
}
