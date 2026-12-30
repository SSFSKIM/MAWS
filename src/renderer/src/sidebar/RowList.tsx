// A list's rows, and the headings and buttons around them, as the tree's items (`tree.ts`).
import { memo, useState, type ReactNode } from 'react';
import { useHeldToReply } from '../projects/reply-follow'; // RW10 G3
import { ChevronDownIcon } from '../ui/icons';
import type { RowAt } from './arrange';
import { useDropTarget, type DropPlace } from './drop';
import { DraftRow } from './DraftRow';
import { ListedRow } from './ListedRow';
import type { RowProps } from './RowShell';
import { SessionRow } from './SessionRow';
import { useTree, useTreeMark } from './tree';

// Memoised by its own facts: a list that changes draws the rows that changed with it
const Row = memo(function Row({ kind, ...row }: RowProps & { kind: RowAt['kind'] }) {
  // RW10 G3: a record that comes while its listed row's card is being written in takes the row once that is over
  const held = useHeldToReply(row.id);
  const [drawn, setDrawn] = useState(kind);
  if (drawn !== kind && !(held && drawn === 'listed')) setDrawn(kind);
  if (kind === 'draft') return <DraftRow {...row} />;
  return drawn === 'session' ? <SessionRow {...row} /> : <ListedRow {...row} />;
});

/** `level`, a root row's; a nested one is as deep as it is. */
export const RowList = ({ rows, level, within }: { rows: readonly RowAt[]; level: number; within: string }) =>
  rows.map(({ id, kind, depth, team, inTeam }) => (
    <Row key={inTeam === undefined ? id : `${inTeam}|${id}`} id={id} kind={kind} level={level + depth} nested={depth > 0} within={within} inTeam={inTeam} teamSize={team?.size} teamOpen={team?.open} />
  ));

const ITEM = 'flex h-(--row-h) w-full cursor-default items-center rounded-sm pr-2 pl-2 text-left outline-focus select-none focus-visible:outline-2 focus-visible:-outline-offset-2';

function useTreeItem(id: string) {
  const tree = useTree();
  const tabStop = useTreeMark((marks) => marks.tabStop === id);
  return { role: 'treeitem', 'aria-selected': false, tabIndex: tabStop ? 0 : -1, 'data-tree-id': id, onFocus: () => tree.onFocusItem(id) } as const;
}

export interface HeadingProps {
  id: string;
  labelId: string; // the element that holds its name, which describes its rows
  label: string;
  count: number;
  hint?: ReactNode; // at its end: how many run, when the next one comes back
  spoken?: string; // the hint in words
  open: boolean;
  level: number;
  place: DropPlace;
  strong?: boolean; // one of the view's four; else a list folded inside another
  stick?: number; // which of the four it is, from the top
  onToggle(id: string): void;
}

// The four headings stay in view whatever is scrolled: each sticks under the ones before it, and above the ones after.
// Every session's list, its count and its drop target are so always at hand.
const HEADINGS = 4;
const rowsHigh = (rows: number) => `calc(var(--row-h) * ${rows})`;
/** The scroll margin that keeps a row which takes the focus clear of the headings stuck around its list. */
export const clearOfHeadings = (stick: number): string => `${rowsHigh(stick + 1)} 0px ${rowsHigh(HEADINGS - 1 - stick)}`;

export function Heading({ id, labelId, label, count, hint, spoken, open, level, place, strong = false, stick, onToggle }: HeadingProps) {
  const item = useTreeItem(id);
  const { over, handlers } = useDropTarget(place);
  const ground = over ? '[background-image:linear-gradient(var(--accent-soft),var(--accent-soft))] outline-2 -outline-offset-2 outline-accent!' : 'hover:[background-image:linear-gradient(var(--bg-hover),var(--bg-hover))]';
  return (
    <button
      type="button"
      {...item}
      {...handlers}
      aria-level={level}
      aria-expanded={open}
      aria-label={[label, String(count), spoken].filter(Boolean).join(', ')}
      data-kind="list"
      data-drop={over || undefined}
      onClick={() => onToggle(id)}
      style={stick === undefined ? undefined : { top: rowsHigh(stick), bottom: rowsHigh(HEADINGS - 1 - stick) }}
      className={`${ITEM} gap-1.5 bg-rail ${ground} ${stick === undefined ? '' : 'sticky z-10'} ${strong ? 'text-ui font-semibold text-fg' : 'text-ui-sm text-fg-muted'}`}
    >
      <span id={labelId} className="truncate">{label}</span>
      <span className="font-normal text-fg-faint tabular-nums">{count}</span>
      <span className="ml-auto flex min-w-0 items-center gap-1.5 truncate pl-2 text-ui-sm font-normal text-fg-faint">{hint}</span>
      <ChevronDownIcon className={`size-3.5 text-fg-faint transition-transform motion-reduce:transition-none ${open ? '' : '-rotate-90'}`} />
    </button>
  );
}

/** A project's name over its sessions inside one of the four lists. */
export const Caption = ({ id, first, children }: { id: string; first: boolean; children: string }) => (
  <div id={id} role="presentation" className={`flex h-6 items-center px-2 text-ui-sm text-fg-faint ${first ? '' : 'mt-1.5'}`}>
    <span className="truncate">{children}</span>
  </div>
);

/** A row of words that does one thing: "Show more", "Archived sessions…". */
export function WordRow({ id, label, level, onPress }: { id: string; label: string; level: number; onPress(id: string): void }) {
  const item = useTreeItem(id);
  return (
    <button type="button" {...item} aria-level={level} data-kind="more" onClick={() => onPress(id)} className={`${ITEM} pl-[30px]! text-ui-sm text-fg-muted hover:bg-bg-hover hover:text-fg`}>
      {label}
    </button>
  );
}
export const SHOW_MORE = 'Show more';
