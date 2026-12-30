// The machine's folders that are projects, the one last worked in first. A press opens one as F2 does everywhere
// (../sessions/open-folder.ts); a machine that is away keeps them, greyed, and a chat written for one waits as a draft.
import { useState } from 'react';
import { dateFormats, formatShortDate } from '@shared/app/date-format';
import type { MachineState } from '@shared/ipc/schema/machines';
import { closedNow, type Condition } from '@shared/machine/condition';
import { showsOffline } from '@shared/machine/link-phase';
import { useMachines } from '../stores/machines';
import { openFolder, useWhyNotOpen } from '../sessions/open-folder';
import { FolderIcon } from '../ui/icons';
import { UNAVAILABLE_LOOK, UnavailableButton } from '../ui/tip';
import { newChatOn } from './acts';
import { MACHINE } from './copy';
import { Part } from './Part';
import { useFoldersOn, type FolderRow } from './there';

const FIRST = 6;
const WEEK_MS = 7 * 86_400_000;
export const ROW = 'group/row relative flex h-(--row-h) min-w-0 items-center gap-[9px] rounded-sm px-2';
export const ROW_ACT = 'rounded-sm px-1.5 py-0.5 text-ui-sm text-fg-muted outline-focus hover:bg-bg-hover hover:text-fg focus-visible:outline-2';
export const MORE = 'm-0 cursor-default rounded-sm px-2 py-1 text-ui-sm text-fg-muted outline-focus hover:bg-bg-hover hover:text-fg focus-visible:outline-2';

/** An age as a row has it: "2m", "3d", and past a week its day. */
export const ageOf = (at: number, now: number): string => (at === 0 ? '' : now - at < WEEK_MS ? dateFormats().age(Math.max(0, now - at)) : formatShortDate(at, now));

export function Folders({ entry, condition, now }: { entry: MachineState; condition: Condition; now: number }) {
  const rows = useFoldersOn(entry.ref);
  const [all, setAll] = useState(false);
  const read = useMachines((s) => s.loaded.has(entry.ref));
  const away = showsOffline(condition.phase);
  if (rows.length === 0 && !read) return null; // not known yet
  const shown = all || rows.length <= FIRST + 1 ? rows : rows.slice(0, FIRST);
  const chat = away || closedNow(condition, 'chat') === null;
  return (
    <Part label={MACHINE.parts.folders} name="folders">
      {rows.length === 0 ? (
        <p className="m-0 px-2 py-[5px] text-fg-muted">{MACHINE.noFolders}</p>
      ) : (
        <>
          <ul className="m-0 list-none p-0">{shown.map((row) => <Folder key={row.project.id} row={row} away={away} chat={chat} now={now} machine={entry} />)}</ul>
          {shown.length < rows.length && <button type="button" className={MORE} onClick={() => setAll(true)}>{MACHINE.showAll(rows.length)}</button>}
          {away && <p className="m-0 px-2 pt-[3px] pb-[5px] text-ui-sm text-fg-muted">{MACHINE.keptAsDraft(condition.first?.name === 'here' ? null : entry.name)}</p>}
        </>
      )}
    </Part>
  );
}

function Folder({ row, away, chat, now, machine }: { row: FolderRow; away: boolean; chat: boolean; now: number; machine: MachineState }) {
  const { project, path, shown, registry } = row;
  const folder = { machine: machine.ref, path, label: project.name, ...(registry !== undefined && { registry }) };
  const why = useWhyNotOpen(folder);
  const age = ageOf(row.lastAt, now);
  const open = () => why === null && void openFolder(folder);
  return (
    // the row is a wider target of its Open, which the keyboard has
    <li className={`${ROW} ${why === null ? 'hover:bg-bg-hover' : ''}`} onClick={(event) => event.target instanceof Element && event.target.closest('button') === null && open()}>
      <FolderIcon className={`size-4 ${away ? 'text-fg-faint' : 'text-fg-muted'}`} />
      <span className={`min-w-0 truncate ${away ? 'text-fg-muted' : ''}`}>{project.name}</span>
      <span className="min-w-0 truncate text-ui-sm text-fg-faint" title={path}>{shown}</span>
      <span className="ml-auto grid shrink-0 items-center justify-items-end pl-2">
        <span className="col-start-1 row-start-1 text-ui-sm text-fg-faint tabular-nums group-focus-within/row:invisible group-hover/row:invisible">{age}</span>
        <span className="col-start-1 row-start-1 flex items-center gap-1 opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100">
          {chat && <button type="button" aria-label={MACHINE.newChatIn(project.name)} className={ROW_ACT} onClick={() => void newChatOn(machine.ref, folder)}>{MACHINE.newChat}</button>}
          {!away && (
            <UnavailableButton reason={why}>
              <button type="button" aria-label={MACHINE.openIn(project.name)} className={`${ROW_ACT} ${UNAVAILABLE_LOOK}`} onClick={open}>{MACHINE.open}</button>
            </UnavailableButton>
          )}
        </span>
      </span>
    </li>
  );
}
