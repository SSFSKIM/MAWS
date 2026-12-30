// A session's row in a block (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "Fleet"): its mark, its name, its
// Mac where that is another, its numbers and its age, over which its two acts are drawn while the pointer or the
// keyboard is on it. Everything else is its hover's. A lead's has the chevron and the size of its team. It reads its own
// session, so one that writes draws its own row and no other.
//
// What it said is told once: by the number of its unread messages, and by the mark's dot where there is no message, for
// an answer alone.
import { memo, useLayoutEffect, useRef } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { MachineChip } from '../../app/MachineChip';
import { useAgents, useTitle, useWhen } from '../../projects/session-words';
import { carrySession } from '../../sidebar/drop';
import { titleOf } from '../../triage/copy';
import type { Listing } from '../../triage/places';
import { PlaceMark, usePlaceWord } from '../../triage/PlaceMark';
import { RowActs } from '../../triage/RowActs';
import { useSnoozeMenuOpen } from '../../triage/SnoozeMenu';
import { placementOf } from '../../triage/groups';
import { useListing } from '../../triage/use-places';
import { ChevronDownIcon } from '../../ui/icons';
import { useFleetLeft } from '../left';
import { useTeamUnread, useUnread } from '../roster';
import { foldTeam } from '../view';
import { rowKey, useBoard, useBoardStore } from './board';
import { BLOCKS, LIST_WORDS } from './copy';
import { RowNumbers } from './marks';
import { RowHover } from './RowCard';
import { useQuestions } from './state';

export interface BlockRowProps {
  id: AppSessionId;
  size?: number; // it leads a team of so many
  open?: boolean; // and that is open
  inTeam?: AppSessionId | null; // drawn in the opened team of this lead
  via?: AppSessionId | null; // its lead, named where it stands outside of its team
}

export const BlockRow = memo(function BlockRow(props: BlockRowProps) {
  const listing = useListing(props.id);
  return listing === undefined ? null : <Row {...props} listing={listing} />;
});

const asOpen = (listing: Listing): Listing => ({ ...listing, placed: { ...listing.placed, place: 'working', why: null } });

function Row({ id, listing, size, open = false, inTeam = null, via = null }: BlockRowProps & { listing: Listing }) {
  const board = useBoard();
  const row = useRef<HTMLDivElement>(null);
  const name = rowKey(id, inTeam);
  const stop = useBoardStore((s) => s.at === name);
  const lifted = useBoardStore((s) => s.drag?.kind === 'session' && s.drag.id === id);
  const selected = useFleetLeft((s) => s.status === id);
  const title = useTitle(id);
  const leadTitle = useTitle(via ?? id);
  const word = usePlaceWord(listing);
  const list = placementOf(listing);
  const place = list === null ? null : LIST_WORDS[list]; // its own, which one that waits to be left is not listed under yet
  const when = useWhen(listing);
  const agents = useAgents(id) ?? 0; // a row says nothing of a number that isn't known; the status does
  const questions = useQuestions(id);
  const unread = useUnread(id);
  const team = useTeamUnread(id);
  const choosing = useSnoozeMenuOpen(id); // its snooze menu is open: the button it hangs from stays
  const needs = listing.placed.place === 'attention';
  const leads = size !== undefined;
  useLayoutEffect(() => {
    const element = row.current!;
    return () => {
      if (document.activeElement === element) board.acts.lost(element);
    };
  }, [board]);
  return (
    <RowHover id={id} title={title}>
      {(guard) => (
        <div
          ref={row}
          role="row"
          tabIndex={stop ? 0 : -1}
          aria-selected={selected}
          aria-expanded={leads ? open : undefined}
          aria-label={[title, word, word === place ? null : place, leads ? BLOCKS.teamOf(size) : null, via === null ? null : BLOCKS.inTeam(leadTitle), questions > 0 && BLOCKS.questions(questions), unread + team > 0 && BLOCKS.unread(unread, team), agents > 0 && BLOCKS.agents(agents), when].filter(Boolean).join(', ')}
          data-fleet-row={name}
          data-fleet-session={id}
          data-menu={`session:${id}`}
          data-place={listing.placed.place}
          draggable
          onDragStart={(event) => {
            event.stopPropagation();
            carrySession(event, id);
            board.store.setState({ drag: { kind: 'session', id } });
          }}
          onClick={(event) => board.acts.press(event, id)}
          onDoubleClick={() => board.acts.open(id)}
          onKeyDown={(event) => event.target === event.currentTarget && board.acts.key(event, { id, team: leads, open, lead: inTeam })}
          {...guard}
          className={`group/row flex h-[30px] w-full min-w-0 cursor-default items-center gap-2 rounded-sm outline-focus -outline-offset-2 select-none focus-visible:outline-2 ${leads ? 'px-2' : 'px-2.5'} ${selected ? 'bg-bg-active' : 'hover:bg-bg-hover'} ${lifted ? 'opacity-40' : ''}`}
        >
          <span role="gridcell" className="flex shrink-0 items-center gap-2">
            {leads && (
              <button
                type="button"
                tabIndex={-1} // the row's arrow keys open and close it
                aria-label={BLOCKS.teamOf(size)}
                data-team-fold=""
                onClick={(event) => {
                  event.stopPropagation();
                  foldTeam('pageTeams', id, !open);
                }}
                onDoubleClick={(event) => event.stopPropagation()}
                className="grid h-[22px] w-4 shrink-0 place-items-center rounded-[5px] text-fg-faint hover:bg-bg-active hover:text-fg"
              >
                <ChevronDownIcon className={`size-3.5 transition-transform motion-reduce:transition-none ${open ? '' : '-rotate-90'}`} />
              </button>
            )}
            <PlaceMark quiet listing={listing.placed.why === 'addressed' && unread > 0 ? asOpen(listing) : listing} />
          </span>
          <span role="gridcell" className="flex min-w-0 flex-1 items-baseline gap-2">
            <span className={`min-w-0 truncate text-fg ${needs ? 'font-medium' : ''}`}>{title}</span>
            {leads && <span className="shrink-0 text-ui-sm text-fg-faint tabular-nums">{size}</span>}
            {via !== null && <span title={BLOCKS.teamIn(titleOf(via))} className="max-w-[38%] min-w-0 shrink-[2] truncate text-ui-sm text-fg-faint">{BLOCKS.inTeam(leadTitle)}</span>}
            <MachineChip address={id} className="min-w-0 shrink-[999]!" />
          </span>
          <span role="gridcell" className="flex shrink-0 items-center gap-2">
            <RowNumbers questions={questions} unread={unread} team={leads ? team : 0} agents={agents} />
            <span className={`min-w-7 text-right text-ui-sm whitespace-nowrap text-fg-faint tabular-nums ${choosing ? 'hidden' : 'group-hover/row:hidden group-focus-visible/row:hidden'}`}>{when}</span>
            <RowActs listing={listing} className={`-my-1 ${choosing ? '' : 'hidden! group-hover/row:inline-flex! group-focus-visible/row:inline-flex!'}`} />
          </span>
        </div>
      )}
    </RowHover>
  );
}
