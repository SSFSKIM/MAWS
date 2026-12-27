// The Fleet part (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "Fleet"): every session by project, a block each,
// in as many columns as fit, where the person put them; one block alone at full width; and the status of the session they
// pressed, over the right. Nothing on it moves by itself: a block that has nothing at work and nothing waiting is named at
// the end, and one that was shown stays for the visit.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { readable, useWhileShown } from '../../app/shown';
import { ipc } from '../../ipc/client';
import { useKept, usePagePlace } from '../../pages/place';
import { isProject } from '../../projects/grid';
import { PageMenu } from '../../projects/PageMenu';
import { successorOf, type RowKey } from '../../stores/org-projects';
import { usePeople } from '../../stores/people';
import { useSessions } from '../../stores/sessions';
import type { GroupKey } from '../../triage/places';
import { useFiling, useGroupNames, usePlaces } from '../../triage/use-places';
import { useFleetLeft, useFleetLeftHere } from '../left';
import { useFleetView } from '../view';
import { SessionStatus } from '../status/SessionStatus';
import { Block } from './Block';
import { BoardContext, createBoard, rowsIn, sessionOf, useBoardStore, type Board } from './board';
import { Column, TabStop, useDragEnds } from './Column';
import { columnsIn, moved, withBlocks, type Columns } from './columns';
import { BLOCKS } from './copy';
import { useFound } from './found';
import { blockRows, type Rows } from './rows';

const sessionsStore = readable(useSessions);
const EMPTY: Rows = new Map();
const KEPT_BLOCKS = 300; // an arrangement remembers more than are shown, so one that comes back stands where it stood

/** How many columns fit in the box, never the window. */
function useColumns(): [(element: HTMLElement | null) => (() => void) | undefined, number] {
  const [count, setCount] = useState(1);
  const [box] = useState(() => (element: HTMLElement | null) => {
    if (element === null) return undefined;
    const measure = () => setCount(columnsIn(element.clientWidth));
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  });
  return [box, count];
}

export function BlocksPart() {
  const left = useFleetLeftHere();
  const board = useMemo(() => createBoard(left), [left]);
  return (
    <BoardContext.Provider value={board}>
      <PageMenu><Page board={board} /></PageMenu>
    </BoardContext.Provider>
  );
}

function Page({ board }: { board: Board }) {
  const { store } = board;
  const left = useFleetLeftHere();
  const alone = useFleetLeft((s) => s.block);
  const status = useFleetLeft((s) => s.status);
  const found = useFound(useFleetLeft((s) => s.find));
  const { tab } = usePagePlace();
  const of = usePlaces(false);
  const people = usePeople((s) => s.on);
  const filing = useFiling();
  const nameOf = useGroupNames();
  const loaded = useWhileShown(sessionsStore, (s) => s.loaded);
  const [select] = useState(blockRows);
  const [selectListed] = useState(blockRows);
  const live = select(of, people, alone);
  const withOthers = useMemo(() => new Set([...of.values()].flatMap((row) => (row.inProject && !row.mine ? [row.group] : []))), [of]); // their menus offer the People toggle
  const kept = useBoardStore((s) => s.kept);
  const arranged = useMemo(() => (kept === null || !of.has(kept.id) ? of : new Map(of).set(kept.id, kept)), [of, kept]);
  const listed = arranged === of ? live : selectListed(arranged, people, alone);

  // ---- which blocks, and where
  const [ready, setReady] = useState(false); // how the person left them was read
  useEffect(() => {
    let here = true;
    void useFleetView.getState().load().then(() => here && setReady(true));
    return () => void (here = false);
  }, []);
  const atWork = [...live].flatMap(([key, rows]) => ([...rows.values()].some((row) => row.placed.place === 'attention' || (row.running && row.placed.place === 'working')) ? [key] : []));
  const [visited, setVisited] = useKept<ReadonlySet<GroupKey>>('blocks', new Set());
  if (loaded && atWork.some((key) => !visited.has(key))) setVisited(new Set([...visited, ...atWork]));
  const has = (key: GroupKey) => found === null || [...(live.get(key)?.keys() ?? [])].some((id) => found.has(id));
  const shown = [...live.keys()].filter((key) => (found !== null ? has(key) : visited.has(key) || atWork.includes(key)));
  const quiet = found !== null ? [] : [...live.keys()].filter((key) => !shown.includes(key)).sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
  const [box, count] = useColumns();
  const stored = useFleetView((s) => s.state.columns[String(count)]);
  const weight = (key: string) => 4 + [...(live.get(key as GroupKey)?.values() ?? [])].filter(({ placed, running, lead }) => placed.place === 'attention' || (running && placed.place === 'working' && lead === null)).length;
  const columns = withBlocks(stored, count, shown, weight);
  // Kept once it is known whole, and never as a search has it
  const arrange = (next: Columns) => {
    const all = next.flat().length > KEPT_BLOCKS ? next.map((column) => column.filter((key) => live.has(key as GroupKey))) : next;
    useFleetView.getState().change((at) => ({ ...at, columns: { ...at.columns, [String(count)]: all.map((column) => [...column]) } }));
  };
  useEffect(() => {
    if (ready && loaded && found === null && alone === null && shown.length > 0 && columns !== stored) arrange(columns);
  });

  // ---- one block alone, whose project may have become another, or gone
  const gone = alone !== null && loaded && !live.has(alone) && isProject(alone) && !filing.all.has(alone as RowKey);
  const heir = gone ? successorOf(filing.index, alone as RowKey, ipc.localMachine) : null;
  useEffect(() => {
    if (gone) left.setState({ block: heir !== null && heir !== alone && filing.all.has(heir) ? heir : null });
  }, [gone, heir, alone, filing, left]);

  // ---- the keyboard
  const surface = useRef<HTMLDivElement>(null);
  const toRow = (id: string | null) => {
    const rows = surface.current === null ? [] : rowsIn(surface.current);
    const at = board.store.getState().at;
    (rows.find((row) => (id !== null ? sessionOf(row) === id : row.dataset.fleetRow === at)) ?? rows[0])?.focus({ preventScroll: true });
  };
  // Opened from the page itself, which has nothing focused, it takes the keyboard; opened from the sidebar, the row keeps it
  const drawn = ready && loaded;
  useEffect(() => {
    if (tab === null && drawn && (document.activeElement === null || document.activeElement === document.body)) toRow(null);
  }, [tab, drawn]); // eslint-disable-line react-hooks/exhaustive-deps -- once, when there are rows to go to
  const looked = useRef(status);
  useLayoutEffect(() => {
    const was = looked.current;
    looked.current = status;
    if (was !== null && status === null && (document.activeElement === null || document.activeElement === document.body)) toRow(was);
  });
  const look = status === null ? undefined : of.get(status);
  useEffect(() => {
    if (status !== null && loaded && look === undefined) left.setState({ status: null }); // archived, or another person's no more
  }, [status, loaded, look, left]);
  useDragEnds(board);

  const called = useRef<GroupKey | null>(null); // a quiet block asked for by name, to be brought into view
  useLayoutEffect(() => {
    if (called.current === null) return;
    const head = surface.current?.querySelector<HTMLElement>(`[data-block="${CSS.escape(called.current)}"] [data-block-head]`);
    head?.scrollIntoView({ block: 'nearest' });
    head?.focus({ preventScroll: true });
    called.current = null;
  });
  const show = (key: GroupKey) => {
    called.current = key;
    setVisited(new Set([...visited, key]));
  };

  const block = (key: GroupKey, column: number) => {
    const rows = live.get(key) ?? EMPTY;
    const others = new Set([...rows.values()].flatMap(({ placed, home }) => (home !== key && (placed.place === 'attention' || placed.place === 'working') ? [home] : [])));
    return (
      <Block key={key} block={key} name={nameOf(key)} also={[...others].map(nameOf).join(', ')} column={column} rows={listed.get(key) ?? EMPTY} live={rows} found={found} alone={alone !== null}
        people={withOthers.has(key)} />
    );
  };
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1">
      <div
        ref={surface}
        role="group"
        aria-label={BLOCKS.region}
        data-fleet-board=""
        className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto p-4 outline-none"
        onDragLeave={(event) => event.currentTarget.contains(event.relatedTarget as Node | null) || store.setState({ over: null })}
        onPointerOver={(event) => {
          const { kept, at } = store.getState();
          const row = (event.target as Element).closest('[data-fleet-row]');
          // the pointer on another row than the one that stays, which the keyboard is not on either
          if (kept !== null && at !== null && !at.endsWith(kept.id) && (row === null || sessionOf(row) !== kept.id)) store.setState({ kept: null });
        }}
        onFocus={(event) => {
          const column = event.target.closest('[data-fleet-column]')?.getAttribute('data-fleet-column');
          store.setState({ keyboard: column == null ? null : Number(column) });
          const row = event.target.closest('[data-fleet-row]');
          if (row === null) return;
          const { kept } = store.getState();
          store.setState({ at: row.getAttribute('data-fleet-row'), ...(kept !== null && kept.id !== sessionOf(row) && { kept: null }) });
        }}
        onBlur={(event) => {
          if (event.currentTarget.contains(event.relatedTarget)) return;
          // the snooze menu the row opened gives the keyboard back to it
          const back = event.relatedTarget !== null && (event.relatedTarget as Element).closest('[role="menu"], [role="dialog"]') !== null;
          store.setState({ keyboard: null, ...(!back && { kept: null }) });
        }}
      >
        <TabStop label={BLOCKS.region} onFocus={() => toRow(null)} />
        <div ref={box}>
          {!drawn ? null : alone !== null ? (
            <div data-fleet-column={0} onPointerEnter={() => store.setState({ pointer: 0 })} onPointerLeave={() => store.setState({ pointer: null })}>{block(alone, 0)}</div>
          ) : shown.length + quiet.length === 0 ? (
            <p className="m-0 px-2.5 py-1 text-fg-muted">{found !== null ? BLOCKS.notFound : BLOCKS.none}</p>
          ) : (
            <div className="flex min-w-0 items-stretch gap-3.5">
              {columns.map((keys, column) => (
                <Column key={column} column={column} keys={(keys as GroupKey[]).filter((key) => shown.includes(key))} draw={(key) => block(key, column)} onDrop={(key, before) => arrange(moved(columns, key, { column, before }))}>
                  {column === columns.length - 1 && quiet.length > 0 && (
                    <p data-fleet-quiet="" className="m-0 px-2.5 py-0.5 text-ui-sm text-fg-faint">
                      {BLOCKS.quiet}{' '}
                      {quiet.map((key, n) => (
                        <span key={key}>
                          <button type="button" onClick={() => show(key)} className="cursor-default rounded-sm underline underline-offset-3 outline-focus hover:text-fg focus-visible:outline-2">{nameOf(key)}</button>
                          {n < quiet.length - 1 && ', '}
                        </span>
                      ))}
                    </p>
                  )}
                </Column>
              ))}
            </div>
          )}
        </div>
      </div>
      {look !== undefined && <SessionStatus key={look.id} id={look.id} />}
    </div>
  );
}
