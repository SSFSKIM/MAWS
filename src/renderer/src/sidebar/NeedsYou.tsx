// Cross-project attention leads the tree while browsing and follows the matches while searching.
// The attention store supplies one wait-ordered row per session; the existing hover card supplies the request preview.
// P5 O7 M6 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, M6): another machine's session with no record is
// drawn from its listed row (its title, its machine for a project, the listing's hover card) and opens through its lane's
// opener; a greyed machine's rows (`greyed`, main's word: its link went down and no snapshot has come since) follow the
// live ones, drawn muted with the reason in their label, and the heading counts only the live ones.
import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { headingOf } from '@shared/attention/headings';
import { isBoardItem, localTaskOf } from '@shared/attention/board-item'; // the Task Board's B3 M3
import { waitsOnAnswer } from '@shared/attention/kinds'; // UX wave U1b
import type { AppSessionId } from '@shared/graph/ids'; // P2-C
import type { SessionRecord } from '@shared/graph/session'; // P5 O7 M6
import { AttentionSymbol } from '../ui/AttentionSymbol';
import { MachineChip } from '../app/MachineChip';
import { ipc } from '../ipc/client';
import { openTaskBoard } from '../main/task-board'; // the Task Board's B3 M3
import { greyWords, useMachineMark } from '../app/machine-mark';
import { openAnchor, ownerAnchorOf } from '../attention/anchor'; // P2-C
import type { NeedsYouRow } from '../attention/derive';
import { openListed } from '../sessions/remote-openers'; // P5 O7 M6
import { showWaiting } from '../request-card/show-waiting'; // UX wave U1b
import { displayTitle, listedTitle } from '../sessions/title';
import { useLayout } from '../stores/layout';
import type { OpenSessionOptions } from '../stores/layout-model'; // P2-C
import { useSessions } from '../stores/sessions';
import { ListedHoverCard, SessionHoverCard } from './HoverCard';
import { projectLabels } from './project-labels';
import { SectionHeading } from './SectionHeading';

// P5 O7 M6: a greyed row while its machine is up again, before main's next snapshot; the UX wave, U9: and a live row
// while its machine reconnects
export const RECONNECTING = 'reconnecting';

export function NeedsYou({ rows: live, greyed = NO_ROWS, selected, onEmptyFocus }: { rows: NeedsYouRow[]; greyed?: NeedsYouRow[]; selected: string | null; onEmptyFocus(): void }) {
  const rows = useMemo(() => (greyed.length === 0 ? live : [...live, ...greyed]), [live, greyed]);
  const projects = useSessions((s) => s.projects);
  const labels = useMemo(() => projectLabels([...projects.values()]), [projects]);
  const [focused, setFocused] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const focusOwner = useRef<{ id: string; index: number } | null>(null);
  // Removing a focused button leaves focus on body. Remember ownership only until a real blur, so a live update
  // never takes focus back from the session pane, the preview, or another sidebar control.
  useLayoutEffect(() => {
    const owner = focusOwner.current;
    if (!owner) return;
    const index = rows.findIndex((row) => row.appSessionId === owner.id);
    if (index !== -1) {
      owner.index = index;
      return;
    }
    focusOwner.current = null;
    if (document.activeElement !== document.body) return;
    const neighbour = list.current?.querySelectorAll<HTMLButtonElement>('[data-needs-you]')[Math.min(owner.index, rows.length - 1)];
    if (neighbour) neighbour.focus();
    else onEmptyFocus();
  }, [rows, onEmptyFocus]);
  const tabStop = rows.find((row) => row.appSessionId === focused)?.appSessionId ?? rows[0]?.appSessionId;
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const next = event.key === 'ArrowDown' ? index + 1 : event.key === 'ArrowUp' ? index - 1 : event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1 : null;
    if (next === null) return; // Enter and Space activate the button; neither answers a request.
    event.preventDefault();
    list.current?.querySelectorAll<HTMLButtonElement>('[data-needs-you]')[next]?.focus();
  };
  if (rows.length === 0) return null;
  return (
    <>
      <SectionHeading title={`Needs you · ${live.length}`} />
      <ul ref={list} aria-label="Needs you" className="m-0 flex list-none flex-col gap-px p-0">
        {rows.map((row, index) => (
          <NeedsYouItem
            key={row.appSessionId}
            row={row}
            labels={labels}
            selected={selected === row.appSessionId}
            tabStop={tabStop === row.appSessionId}
            onFocus={() => {
              focusOwner.current = { id: row.appSessionId, index };
              setFocused(row.appSessionId);
            }}
            onBlur={() => { focusOwner.current = null; }}
            onKeyDown={(event) => onKeyDown(event, index)}
          />
        ))}
      </ul>
    </>
  );
}

const NO_ROWS: NeedsYouRow[] = [];

interface NeedsYouItemProps {
  row: NeedsYouRow;
  labels: ReadonlyMap<string, string>;
  selected: boolean;
  tabStop: boolean;
  onFocus(): void;
  onBlur(): void;
  onKeyDown(event: KeyboardEvent<HTMLButtonElement>): void;
}

// Name the decision before the session. These are the same item and summary the hover preview
// opens, never a guess from transcript text. Keep the canonical heading in the accessible name.
function waitLine(item: NeedsYouRow['oldest']): string {
  const summary = item.summary.trim();
  const heading = headingOf(item).text;
  if (item.kind === 'plan') return 'Review plan';
  if (!summary || summary === heading) return heading;
  if (isBoardItem(item.id)) return `Task · ${summary}`;
  switch (item.kind) {
    case 'question':
    case 'async_input':
    case 'essential_unread': // owner summaries already include the heading
      return summary;
    case 'permission':
      return `Review ${summary}`;
    default:
      return `${heading} · ${summary}`;
  }
}

// P5 O6 M5 (P5 Decision Log 28): a row marks its machine as the tree's session rows do, `@<name>` for another machine's
// (T1), its title greyed with "offline" in that place while the machine is offline (T2); a session of no project is
// labelled with its machine's name, as its machine's own row is (T3). P5 O7 M6: a listed session's row is labelled with
// its machine's name too (a listing names no project here), and a greyed row reads muted rather than faint, so it stays
// legible while it says why it is not counted.
function NeedsYouItem({ row, labels, selected, tabStop, onFocus, onBlur, onKeyDown }: NeedsYouItemProps) {
  // needsYou gives a row to a record that is not archived or, wanting one, to a listed session (P5 O7 M6)
  const record = useSessions((s) => s.records.get(row.appSessionId));
  const listed = useSessions((s) => (record === undefined ? s.listed.get(row.appSessionId) : undefined));
  const machine = useMachineMark(row.appSessionId);
  const project = (record === undefined || record.projectId === null ? undefined : labels.get(record.projectId)) ?? machine.name;
  const title = record !== undefined ? displayTitle(record) : listedTitle(listed ?? { title: '' });
  const anchor = ownerAnchorOf(row.oldest); // P2-C: a question left or a must-read reads its summary and opens at its mark
  const reason = anchor !== null ? row.oldest.summary : headingOf(row.oldest).text;
  const task = localTaskOf(row.oldest.id, ipc.localMachine); // the Task Board's B3 M3: this machine's task, opened on its board
  // every activation opens the session its way (a click takes the focused pane's place; ⌘-click and a middle click give
  // it a tab of its own), and an owner item's lands on its mark (P2-C); P5 O7 M6: a plain click on another machine's
  // listed session goes through its lane's opener (M2's pane, which tries a session it could not place again); UX wave U7
  // (ticket 559): every activation, an owner item's included, with the opener's new-tab request for a ⌘-click and a middle click
  // The Task Board's B3 M3 (Q12): a row whose item is this machine's task opens the board at it, and moves no tab
  const open = (how: OpenSessionOptions) => {
    if (task !== null) return openTaskBoard(task);
    const openSession = (id: AppSessionId) => {
      if (!openListed(id, how.how === 'tab' ? { newTab: true } : undefined)) useLayout.getState().openSession(id, how);
    };
    if (anchor !== null) openAnchor(row.appSessionId, anchor, openSession);
    else {
      openSession(row.appSessionId);
      showWaiting(row.appSessionId, waitsOnAnswer(row.oldest) ? row.oldest.id : null); // UX wave U1b (M5): then its request
    }
  };
  const label = `${project} · ${title} · ${reason}`;
  const greyed = row.greyed === true;
  // the UX wave, U9: a machine reconnecting within the minute keeps its items live (main greys by the phase), and says so
  const why = machine.offline ? greyWords(machine) : greyed || machine.phase === 'reconnecting' ? RECONNECTING : null;
  return (
    <li>
      <RowCard record={record} appSessionId={row.appSessionId} title={title}>
        <button
          type="button"
          data-needs-you={row.appSessionId}
          data-menu={record !== undefined ? `session:${row.appSessionId}` : 'none'} // a listed session's menu is its tree row's (UX wave U7)
          data-offline={machine.offline || undefined}
          data-greyed={greyed || undefined}
          aria-label={why === null ? label : `${label}, ${why}`}
          aria-description={row.oldest.summary === reason ? undefined : row.oldest.summary}
          aria-current={selected ? 'page' : undefined}
          tabIndex={tabStop ? 0 : -1}
          onFocus={onFocus}
          onBlur={onBlur}
          onKeyDown={onKeyDown}
          onClick={(event) => open(event.metaKey ? { how: 'tab' } : {})}
          onAuxClick={(event) => event.button === 1 && open({ how: 'tab' })}
          className={`flex w-full cursor-default items-start gap-2 rounded-sm px-2 py-1.5 text-left outline-focus select-none focus-visible:outline-2 focus-visible:-outline-offset-2 ${selected ? 'bg-bg-active' : 'hover:bg-bg-hover'}`}
        >
          <span aria-hidden data-tone={greyed ? 'greyed' : row.calm ? 'calm' : 'warning'}
            className={`w-[18px] shrink-0 text-center text-ui font-medium leading-5 ${greyed ? 'text-fg-muted' : row.calm ? 'text-info' : 'text-warning'}`}>
            <AttentionSymbol char={headingOf(row.oldest).char} className="size-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className={`block truncate text-ui font-medium leading-5 ${greyed || machine.offline ? 'text-fg-muted' : 'text-fg'}`}>{waitLine(row.oldest)}</span>
            <span className="flex items-baseline gap-1.5 text-ui-sm leading-[18px] text-fg-muted">
              <span className={`min-w-0 flex-1 truncate ${!greyed && machine.offline ? 'text-fg-faint' : 'text-fg-muted'}`}>{title}</span>
              <span className="max-w-[35%] truncate">{project}</span>
              <MachineChip address={row.appSessionId} className="max-w-[30%]" />
            </span>
          </span>
        </button>
      </RowCard>
    </li>
  );
}

// The row's hover card: its record's, or (P5 O7 M6) its listing's, opened on hover as a listed tree row's is.
function RowCard({ record, appSessionId, title, children }: { record: SessionRecord | undefined; appSessionId: AppSessionId; title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  if (record !== undefined) return <SessionHoverCard record={record}>{children}</SessionHoverCard>;
  return <ListedHoverCard appId={appSessionId} title={title} open={open} onOpenChange={setOpen} closesOnActivate>{children}</ListedHoverCard>;
}
