// What every session's row in the sidebar is, whoever keeps its record
// (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "The sidebar"): one line with its mark, its title and
// what the caller adds, and its age or a snooze's end, which gives way to Snooze and Complete under the pointer and the
// keyboard's focus. The row is the tree's stop: it answers Enter and Space, ⌃S and ⌃X itself, it is dragged to a heading, and its
// name is the title alone; its mark, its list and its project are its description, read from what the list draws.
import { useState, type ReactNode } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { nowClock } from '../app/use-now';
import { useWhileShown } from '../app/shown';
import { rowWake } from '../triage/copy';
import type { Listing } from '../triage/places';
import { PlaceMark } from '../triage/PlaceMark';
import { rowActKey, RowActs } from '../triage/RowActs';
import { useSnoozeMenuOpen } from '../triage/SnoozeMenu';
import { useListing } from '../triage/use-places';
import type { RowAt } from './arrange';
import { formatAge } from './derive';
import { beginDrag } from '../shell/transfer';
import { carryEngine, SESSION_DRAG_TYPE } from './drop';
import { focusVisible } from './HoverCard';
import { LeadName, RowUnread, TeamFold } from './TeamFold';
import { memberNodeId, sessionNodeId, useTree, useTreeMark } from './tree';

export interface RowProps {
  id: AppSessionId;
  level: number;
  nested: boolean; // drawn under its lineage parent, at its real depth in `level`
  within: string; // the ids of its list's and its project's names, which describe it
  inTeam?: AppSessionId; // drawn in the opened team of this lead
  teamSize?: number; // it leads one of so many
  teamOpen?: boolean;
}

interface RowShellProps extends RowProps {
  kind: RowAt['kind'];
  title: string;
  offline: string | null; // why its machine cannot be reached
  drag: { type: string; effect: DataTransfer['effectAllowed'] };
  age: (now: number) => string | null; // of its last activity; a row that waits says since when, and a snoozed one until when
  onOpen(how: { here: boolean }): void;
  card(row: ReactNode): ReactNode; // the row in its hover card
  mark?: ReactNode; // of a session with no place yet
  acts?: ReactNode; // its buttons, in place of Snooze and Complete
  children: ReactNode;
}

function timeOf(listing: Listing | undefined, now: number, age: (now: number) => string | null): string | null {
  if (listing === undefined) return age(now);
  const { place, quiet, wakesAt, since } = listing.placed;
  if (place === 'snoozed' && !quiet) return rowWake(wakesAt, now);
  return place === 'attention' && since !== null ? formatAge(Math.max(0, now - since)) : age(now);
}

export function RowShell({ id, kind, level, nested, within, inTeam, teamSize, teamOpen, title, offline, drag, age, onOpen, card, mark, acts, children }: RowShellProps) {
  const tree = useTree();
  const nodeId = inTeam === undefined ? sessionNodeId(id) : memberNodeId(inTeam, id);
  const tabStop = useTreeMark((marks) => marks.tabStop === nodeId);
  const selected = useTreeMark((marks) => marks.selected === id);
  const menu = useTreeMark((marks) => marks.menuFor === id);
  const snoozing = useSnoozeMenuOpen(id);
  const listing = useListing(id);
  const now = useWhileShown(nowClock, (at) => at);
  const [pointed, setPointed] = useState(false);
  const [focused, setFocused] = useState(false); // by the keyboard, or on one of its buttons
  const acting = (listing !== undefined || acts !== undefined) && (pointed || focused || menu || snoozing);
  const markId = `row-mark-${nodeId}`;
  return card(
    <div
      role="treeitem"
      aria-level={level}
      aria-selected={selected}
      aria-expanded={teamSize === undefined ? undefined : teamOpen}
      aria-label={offline === null ? title : `${title}, ${offline}`}
      aria-describedby={`${markId} ${within}`}
      aria-keyshortcuts={acts === undefined ? 'Control+S Control+X' : undefined}
      data-offline={offline !== null || undefined}
      tabIndex={tabStop ? 0 : -1}
      data-tree-id={nodeId}
      data-kind={kind}
      data-menu={`session:${id}`}
      data-place={listing?.placed.place}
      draggable
      onDragStart={(event) => {
        if (drag.type === SESSION_DRAG_TYPE) beginDrag(event, { source: 'session', appSessionId: id }); // either area takes it as a tab
        else event.dataTransfer.setData(drag.type, id);
        carryEngine(event, id);
        event.dataTransfer.effectAllowed = drag.effect;
        tree.onDrag(id);
      }}
      onDragEnd={() => tree.onDrag(null)}
      onFocus={(event) => {
        if (event.target === event.currentTarget) tree.onFocusItem(nodeId);
        setFocused(event.target !== event.currentTarget || focusVisible(event.currentTarget));
      }}
      onBlur={(event) => !event.currentTarget.contains(event.relatedTarget) && setFocused(false)}
      onPointerEnter={() => setPointed(true)}
      onPointerLeave={() => {
        setPointed(false);
        tree.onLeave(id);
      }}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget || (acts === undefined && rowActKey(event, id, tree.stay)) || (event.key !== 'Enter' && event.key !== ' ')) return;
        event.preventDefault();
        onOpen({ here: event.metaKey });
      }}
      // a click goes to the session; ⌘-click and a middle click open its conversation as a tab of the one shown
      onClick={(event) => onOpen({ here: event.metaKey })}
      onAuxClick={(event) => event.button === 1 && onOpen({ here: true })}
      className={`group/session relative flex h-(--row-h) cursor-default items-center gap-1.5 rounded-sm pr-2 outline-focus select-none [contain-intrinsic-size:auto_var(--row-h)] [content-visibility:auto] focus-visible:outline-2 focus-visible:-outline-offset-2 ${nested ? 'pl-7' : 'pl-2'} ${inTeam === undefined && listing?.lead != null ? '[&_[data-session-title]]:flex-[0_1_auto]' : ''} ${selected ? 'bg-bg-active' : menu || snoozing ? 'bg-bg-hover' : 'hover:bg-bg-hover'}`}
    >
      <span id={markId} className="mr-0.5 inline-flex w-4 shrink-0 justify-center">
        {listing !== undefined ? <PlaceMark listing={listing} /> : mark}
      </span>
      {children}
      {inTeam === undefined && listing?.lead != null && <LeadName lead={listing.lead} />}
      {inTeam !== undefined && <RowUnread id={id} />}
      {teamSize !== undefined && <TeamFold lead={id} size={teamSize} open={teamOpen === true} />}
      {acting ? (
        (acts ?? <RowActs listing={listing!} className="-mr-1 shrink-0" />)
      ) : (
        <span data-session-age className="shrink-0 pl-1 text-ui-sm whitespace-nowrap text-fg-faint tabular-nums">
          {timeOf(listing, now, age)}
        </span>
      )}
    </div>,
  );
}
