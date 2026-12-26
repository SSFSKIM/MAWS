// One project's sessions, by place, each to look at, answer, put away or open, and a field that starts another
// (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "The Projects page and one project's list"). To look at
// one is not to read it: a selected session's status is drawn beside the list and nothing is marked, and only opening it
// shows it. The list holds its order while the person is in it (./order.ts). A heading takes a session dropped on it, as
// the sidebar's do (../sidebar/drop.ts); an empty section that could take it shows its heading for as long as it is dragged.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { SIDEBAR } from '../sidebar/copy';
import { couldTake, useDropTarget, type DropPlace } from '../sidebar/drop';
import { PLACE_WORDS, QUIET_WORDS } from '../triage/copy';
import { countsOf, placementOf, placements, type PlacementKey } from '../triage/groups';
import type { GroupKey, Listing } from '../triage/places';
import { rowActKey } from '../triage/RowActs';
import { useStay } from '../triage/use-places';
import { ChevronDownIcon } from '../ui/icons';
import { useKept, usePagePlace } from '../pages/place';
import { QUIET } from '../sessions/ui';
import { LIST } from './copy';
import { NewSessionField } from './NewSessionField';
import { openSessionTab } from './open';
import { useHeldPlacement, useProjectRows } from './order';
import { PageMenu } from './PageMenu';
import { SessionListRow } from './SessionListRow';
import { SessionStatus } from './SessionStatus';

// How many rows a section draws before it is asked for more
const FIRST: Record<PlacementKey, number> = { attention: 100, working: 100, snoozed: 100, quiet: 100, completed: 10 };
const MORE = 100;
const WORDS: Record<PlacementKey, string> = { ...PLACE_WORDS, quiet: QUIET_WORDS };

interface Focused { id: AppSessionId; element: HTMLElement; index: number }
const rowsIn = (list: HTMLElement): HTMLElement[] => [...list.querySelectorAll<HTMLElement>('[data-session-row]')];
const idOf = (row: HTMLElement) => row.dataset.sessionRow as AppSessionId;

export function ProjectList({ project }: { project: GroupKey }) {
  const of = useProjectRows(project);
  const { arranged, staying, stay, release } = useStay(of);
  const [on, setOn] = useState({ pointer: false, keyboard: false });
  const [drag, setDrag] = useState<{ id: AppSessionId; open: boolean } | null>(null); // `open`: the empty headings show
  const dragged = drag?.id ?? null;
  const [at, setAt] = useState<AppSessionId | null>(null);
  const { placed, unlisted } = useHeldPlacement(arranged, { pointer: on.pointer || drag !== null, keyboard: on.keyboard, focused: on.keyboard ? at : null, staying });
  const counts = placements(of.values());
  const [folded, setFolded] = useKept<ReadonlySet<PlacementKey>>(`folded ${project}`, new Set(['quiet']));
  const [shown, setShown] = useKept(`shown ${project}`, FIRST);
  const [selected, setSelected] = useKept<AppSessionId | null>(`selected ${project}`, null);
  const { tab } = usePagePlace();
  const list = useRef<HTMLDivElement>(null);
  const focused = useRef<Focused | null>(null);

  const look = selected === null ? undefined : of.get(selected);
  const drawn = (key: PlacementKey): Listing[] => (folded.has(key) ? [] : placed[key].slice(0, shown[key]));
  const stops = [...drawn('attention'), ...drawn('working'), ...drawn('snoozed'), ...(folded.has('snoozed') ? [] : drawn('quiet')), ...drawn('completed')];
  const stop = stops.some(({ id }) => id === at) ? at : (stops[0]?.id ?? null);

  // A project's list opened from its card, which is gone, takes the keyboard; opened from the sidebar, the row keeps it.
  // In a tab the tab keeps it (`pages/PageTab.tsx`).
  useEffect(() => {
    if (tab !== null) return;
    if (document.activeElement === null || document.activeElement === document.body) list.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus({ preventScroll: true });
  }, [tab]);
  // A row that goes while the keyboard is on it, by its own act or by a change of its session, hands it to its neighbour.
  useLayoutEffect(() => {
    const had = focused.current;
    if (had === null || had.element.isConnected || (document.activeElement !== null && document.activeElement !== document.body)) return;
    const rows = list.current === null ? [] : rowsIn(list.current);
    focused.current = null;
    rows[Math.min(had.index, rows.length - 1)]?.focus({ preventScroll: true });
  });

  // A list that changes as a drag starts ends it, so the empty headings come a moment later. The dragged row may be gone
  // by the end, moved by its own drop, and then says nothing of it: the pointer that moves again does.
  useEffect(() => {
    if (dragged === null) return;
    const timer = setTimeout(() => setDrag({ id: dragged, open: true }));
    const end = () => setDrag(null);
    const ends = ['drop', 'dragend', 'pointermove'] as const;
    for (const name of ends) window.addEventListener(name, end);
    return () => {
      clearTimeout(timer);
      for (const name of ends) window.removeEventListener(name, end);
    };
  }, [dragged]);

  const go = (row: HTMLElement | undefined) => {
    if (row === undefined) return;
    setSelected(idOf(row));
    row.focus();
    row.scrollIntoView({ block: 'nearest' });
  };
  const press = (event: MouseEvent<HTMLElement>, id: AppSessionId) => {
    if (event.metaKey) openSessionTab(id, true);
    else setSelected(id);
  };
  const key = (event: KeyboardEvent<HTMLElement>, id: AppSessionId) => {
    if (rowActKey(event, id, stay)) return;
    if (event.key === 'Enter') openSessionTab(id, event.metaKey);
    else if (event.metaKey || event.ctrlKey || event.altKey) return;
    else if (event.key === ' ') setSelected(id);
    else {
      const rows = rowsIn(list.current!);
      const i = rows.indexOf(event.currentTarget);
      const to = event.key === 'ArrowDown' ? rows[i + 1] : event.key === 'ArrowUp' ? rows[i - 1] : event.key === 'Home' ? rows[0] : event.key === 'End' ? rows.at(-1) : null;
      if (to === null) return;
      go(to);
    }
    event.preventDefault();
  };
  const closeStatus = () => {
    setSelected(null);
    const row = selected === null || list.current === null ? undefined : rowsIn(list.current).find((one) => idOf(one) === selected);
    (row ?? list.current?.querySelector<HTMLElement>('[tabindex="0"]'))?.focus({ preventScroll: true });
  };
  // Esc leaves what it is in, one thing at a time: the status and its field, then the list (the page's own, DestinationPage)
  const escape = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || look === undefined) return;
    if ((event.target as Element).closest('[data-new-session]') !== null) return;
    event.preventDefault();
    closeStatus();
  };

  const drawRows = (listings: Listing[], word: string) => listings.map((row) => {
    const live = of.get(row.id) ?? row;
    // a row that waits for the pointer or the keyboard to leave it says its new place, not its section's
    const now = placementOf(live);
    return (
      <SessionListRow key={row.id} listing={live} place={now === null ? word : WORDS[now]} selected={selected === row.id} stop={stop === row.id} onPress={press} onOpen={openSessionTab} onKey={key} onDrag={(id) => setDrag({ id, open: false })} />
    );
  });
  const body = (part: PlacementKey, word: string) => {
    const left = placed[part].length - shown[part];
    return (
      <>
        {placed[part].length > 0 && <div role="grid" aria-label={word}>{drawRows(drawn(part), word)}</div>}
        {left > 0 && (
          <button type="button" onClick={() => setShown((was) => ({ ...was, [part]: was[part] + MORE }))} className={`${QUIET} mt-1 ml-[26px] text-ui-sm`}>
            {LIST.showMore(Math.min(left, MORE))}
          </button>
        )}
      </>
    );
  };
  const fold = (part: PlacementKey) => setFolded((was) => {
    const next = new Set(was);
    if (!next.delete(part)) next.add(part);
    return next;
  });
  const quietIn = (part: PlacementKey) => (part === 'snoozed' ? placed.quiet.length : 0);
  const headed = (part: DropPlace) => placed[part].length + quietIn(part) > 0 || (drag?.open === true && couldTake(part, drag.id));
  const place = (part: DropPlace) => {
    const quiet = quietIn(part);
    if (!headed(part)) return null;
    return (
      <section key={part} aria-label={WORDS[part]} className="mb-3.5">
        <h2 className="m-0">
          <Fold word={WORDS[part]} place={part} count={countsOf(counts)[part]} hint={part === 'attention' && unlisted > 0 ? SIDEBAR.unlisted(unlisted) : null} open={!folded.has(part)} onToggle={() => fold(part)} />
        </h2>
        {!folded.has(part) && (
          <>
            {body(part, WORDS[part])}
            {quiet > 0 && (
              <>
                <h3 className="m-0"><Fold quiet word={QUIET_WORDS} place="snoozed" count={counts.quiet.length} open={!folded.has('quiet')} onToggle={() => fold('quiet')} /></h3>
                {!folded.has('quiet') && body('quiet', QUIET_WORDS)}
              </>
            )}
          </>
        )}
      </section>
    );
  };

  return (
    <PageMenu>
      <div className="relative flex min-h-0 flex-1" onKeyDown={escape}>
        <div className="@container/list relative flex min-w-0 flex-1 flex-col">
          {/* The first that comes to need the person has no heading to be told on. One put among the rows would move them all, so it is drawn over the list's empty corner until they leave it. */}
          {unlisted > 0 && !headed('attention') && (
            <h2 className="pointer-events-none absolute top-1.5 right-3.5 z-10 m-0 flex h-7 items-center gap-[7px] rounded-sm bg-bg-overlay px-2.5 text-ui font-semibold text-fg shadow-(--shadow-float)">
              <span>{WORDS.attention}</span> <span className="font-normal text-fg-faint tabular-nums">{countsOf(counts).attention}</span> <span className="text-ui-sm font-normal text-warning">{SIDEBAR.unlisted(unlisted)}</span>
            </h2>
          )}
          <div
            ref={list}
            data-project-list={project}
            className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-3.5 pt-3.5 pb-5"
            onPointerEnter={() => setOn((was) => ({ ...was, pointer: true }))}
            onPointerLeave={() => setOn((was) => ({ ...was, pointer: false }))}
            onPointerOver={(event) => {
              // the pointer on another row than the one that stays, which the keyboard is not on either
              if (staying === null || focused.current?.id === staying) return;
              if ((event.target as Element).closest('[data-session-row]')?.getAttribute('data-session-row') !== staying) release();
            }}
            onFocus={(event) => {
              setOn((was) => ({ ...was, keyboard: true }));
              const row = event.target.closest<HTMLElement>('[data-session-row]');
              if (row === null) return;
              focused.current = { id: idOf(row), element: row, index: rowsIn(event.currentTarget).indexOf(row) };
              setAt(idOf(row));
              if (staying !== null && staying !== idOf(row)) release();
            }}
            onBlur={(event) => {
              if (event.currentTarget.contains(event.relatedTarget)) return;
              setOn((was) => ({ ...was, keyboard: false }));
              if (event.target.isConnected) focused.current = null;
              // the snooze menu the row opened gives the keyboard back to it
              if (event.relatedTarget === null || !(event.relatedTarget as Element).closest('[role="menu"], [role="dialog"]')) release();
            }}
          >
            {of.size === 0 ? <p className="m-0 px-2.5 py-1.5 text-fg-muted">{LIST.empty}</p> : (['attention', 'working', 'snoozed', 'completed'] as const).map(place)}
          </div>
          <NewSessionField project={project} />
        </div>
        {look !== undefined && <SessionStatus key={look.id} listing={look} onClose={closeStatus} />}
      </div>
    </PageMenu>
  );
}

interface FoldProps { word: string; place: DropPlace; count: number; hint?: string | null; open: boolean; quiet?: boolean; onToggle(): void }
function Fold({ word, place, count, hint = null, open, quiet = false, onToggle }: FoldProps) {
  const { over, handlers } = useDropTarget(place);
  return (
    <button
      type="button"
      {...handlers}
      aria-expanded={open}
      data-drop={over || undefined}
      onClick={onToggle}
      className={`group/fold flex h-[30px] w-full cursor-default items-center gap-[7px] rounded-sm px-2.5 text-left -outline-offset-2 focus-visible:outline-2 ${over ? 'bg-accent-soft outline-2 outline-accent' : 'outline-focus'} ${quiet ? 'font-normal text-fg-muted' : 'font-semibold text-fg'}`}
    >
      <span>{word}</span>
      <span className="font-normal text-fg-faint tabular-nums">{count}</span>
      {hint !== null && <span className="text-ui-sm font-normal text-warning">{hint}</span>}
      <ChevronDownIcon className={`size-3.5 text-fg-faint ${open ? 'opacity-0 group-hover/fold:opacity-100 group-focus-visible/fold:opacity-100' : '-rotate-90'}`} />
    </button>
  );
}
