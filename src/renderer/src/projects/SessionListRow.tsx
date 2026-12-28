// A session's row in its project's list: its mark, its title, what it wants or does, and its age, over which its two
// acts are drawn while the pointer or the keyboard is on it. It reads its own session, so one that streams draws its own
// row and no other. It is dragged as a row of the sidebar is, to a heading here or there, or to a pane.
import type { KeyboardEvent, MouseEvent } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { carrySession } from '../sidebar/drop';
import type { Listing } from '../triage/places';
import { PlaceMark, usePlaceWord } from '../triage/PlaceMark';
import { RowActs } from '../triage/RowActs';
import { useSnoozeMenuFor } from '../triage/SnoozeMenu';
import { MachineChip } from '../app/MachineChip';
import { LIST } from './copy';
import { AgentsIcon } from './icons';
import { useAgents, useLine, useTitle, useWhen } from './session-words';

export interface SessionListRowProps {
  listing: Listing;
  place: string; // its section's word, for its name
  selected: boolean;
  stop: boolean;
  onPress(event: MouseEvent<HTMLElement>, id: AppSessionId): void;
  onOpen(id: AppSessionId): void;
  onKey(event: KeyboardEvent<HTMLElement>, id: AppSessionId): void;
  onDrag(id: AppSessionId): void;
}

export function SessionListRow({ listing, place, selected, stop, onPress, onOpen, onKey, onDrag }: SessionListRowProps) {
  const { id } = listing;
  const title = useTitle(id);
  const word = usePlaceWord(listing);
  const line = useLine(listing);
  const when = useWhen(listing);
  const agents = useAgents(id);
  const needs = listing.placed.place === 'attention';
  const choosing = useSnoozeMenuFor() === id; // its snooze menu is open: the button it hangs from stays
  return (
    <div
      role="row"
      tabIndex={stop ? 0 : -1}
      aria-selected={selected}
      aria-label={[title, word, word === place ? null : place, line === word ? null : line, agents > 0 && LIST.agents(agents), when].filter(Boolean).join(', ')}
      data-session-row={id}
      data-menu={`session:${id}`}
      draggable
      onDragStart={(event) => {
        carrySession(event, id);
        onDrag(id);
      }}
      onClick={(event) => onPress(event, id)}
      onDoubleClick={() => onOpen(id)}
      onKeyDown={(event) => event.target === event.currentTarget && onKey(event, id)}
      className={`group/row grid h-[34px] cursor-default grid-cols-[16px_minmax(130px,max(240px,32%))_minmax(0,1fr)_auto] items-center gap-2.5 rounded-sm px-2.5 outline-focus -outline-offset-2 select-none focus-visible:outline-2 @max-[560px]/list:grid-cols-[16px_minmax(0,1fr)_auto] ${selected ? 'bg-bg-active' : 'hover:bg-bg-hover'}`}
    >
      <span role="gridcell" className="grid place-items-center"><PlaceMark listing={listing} /></span>
      <span role="gridcell" className="flex min-w-0 items-baseline gap-[5px]">
        <span className={`truncate text-fg ${needs ? 'font-medium' : ''}`}>{title}</span>
        <MachineChip address={id} />
      </span>
      <span role="gridcell" className="truncate text-fg-muted @max-[560px]/list:hidden">{line}</span>
      <span role="gridcell" className="flex min-w-16 items-center justify-end gap-2.5 text-ui-sm text-fg-faint tabular-nums">
        {agents > 0 && (
          <span title={LIST.agents(agents)} className="inline-flex items-center gap-1">
            <AgentsIcon className="size-3.5" />
            {agents}
          </span>
        )}
        <span className={choosing ? 'hidden' : 'group-hover/row:hidden group-focus-visible/row:hidden'}>{when}</span>
        <RowActs listing={listing} className={choosing ? '' : 'hidden! group-hover/row:inline-flex! group-focus-visible/row:inline-flex!'} />
      </span>
    </div>
  );
}
