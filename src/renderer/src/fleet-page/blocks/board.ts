// The surface the blocks stand on: which row the keyboard has, who is among which column's rows, what is being dragged and
// over what, and what a press or a key on a row does. One store for each drawing of the page, read by each row and each
// block for itself, so what goes on in one column draws none of the others.
//
// Two things are dragged on it, a block by its head and a session by its row (or a row of the sidebar's), told apart by
// what was picked up. The innermost place that takes what is dragged takes the drop.
import { createContext, useContext, type DragEvent, type KeyboardEvent, type MouseEvent } from 'react';
import { createStore, useStore, type StoreApi } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import { ENGINE_DRAG_TYPE, LISTED_DRAG_TYPE, SESSION_DRAG_TYPE } from '../../sidebar/drop';
import { openSessionTab } from '../../projects/open';
import { placesStore, type GroupKey, type Listing } from '../../triage/places';
import { rowActKey } from '../../triage/RowActs';
import type { FleetLeft } from '../left';
import { foldTeam } from '../view';

export const BLOCK_DRAG_TYPE = 'application/x-maws-fleet-block';
export type Dragged = { kind: 'session'; id: AppSessionId } | { kind: 'block'; key: GroupKey };

export interface BoardState {
  at: string | null; // the row the keyboard was on last (`rowKey`)
  pointer: number | null; // the column the pointer is in
  keyboard: number | null; // and the one the keyboard is in
  kept: Listing | null; // a row acted on by key, as it was: it stays where it is until the keyboard or the pointer leaves it
  drag: Dragged | null;
  headings: boolean; // the headings of empty lists that could take what is dragged show
  over: string | null; // the place that would take it now
}
interface BoardActs {
  press(event: MouseEvent<HTMLElement>, id: AppSessionId): void;
  open(id: AppSessionId): void;
  key(event: KeyboardEvent<HTMLElement>, row: { id: AppSessionId; team: boolean; open: boolean; lead: AppSessionId | null }): void;
  lost(row: HTMLElement): void; // the row that had the keyboard is going
}
export interface Board { store: StoreApi<BoardState>; acts: BoardActs }

export const BoardContext = createContext<Board | null>(null);
export function useBoard(): Board {
  const board = useContext(BoardContext);
  if (board === null) throw new Error('no board here');
  return board;
}
export const useBoardStore = <T,>(selector: (state: BoardState) => T): T => useStore(useBoard().store, selector);

/** A row by where it stands: a member can have one in its team and one of its own. */
export const rowKey = (id: AppSessionId, inTeam: AppSessionId | null): string => (inTeam === null ? id : `${inTeam} ${id}`);
export const rowsIn = (root: ParentNode): HTMLElement[] => [...root.querySelectorAll<HTMLElement>('[data-fleet-row]')];
export const sessionOf = (row: Element): AppSessionId => row.getAttribute('data-fleet-session') as AppSessionId;

export const idOf = (key: string): AppSessionId => key.slice(key.indexOf(' ') + 1) as AppSessionId;

/** The row in the next column that stands nearest to this one's height. */
function across(root: ParentNode, row: HTMLElement, step: 1 | -1): HTMLElement | undefined {
  const columns = [...root.querySelectorAll('[data-fleet-column]')];
  const top = (each: HTMLElement) => Math.abs(each.getBoundingClientRect().top - row.getBoundingClientRect().top);
  for (let n = columns.indexOf(row.closest('[data-fleet-column]')!) + step; n >= 0 && n < columns.length; n += step) {
    const rows = rowsIn(columns[n]!);
    if (rows.length > 0) return rows.reduce((near, each) => (top(each) < top(near) ? each : near));
  }
  return undefined;
}

/** One drawing's. `left`: how its page is left, where the session whose status is open is kept. */
export function createBoard(left: Pick<StoreApi<FleetLeft>, 'getState' | 'setState'>): Board {
  const store = createStore<BoardState>(() => ({ at: null, pointer: null, keyboard: null, kept: null, drag: null, headings: false, over: null }));
  const rootOf = (row: Element): ParentNode => row.closest('[data-fleet-board]') ?? document;
  const go = (row: HTMLElement | null | undefined) => {
    if (row == null) return;
    row.focus({ preventScroll: true });
    row.scrollIntoView({ block: 'nearest' });
    if (left.getState().status !== null) left.setState({ status: sessionOf(row) });
  };
  const acts: BoardActs = {
    press(event, id) {
      if (event.detail > 1) return; // the second of a double press, which opens it
      if (event.metaKey) openSessionTab(id, true);
      else left.setState({ status: left.getState().status === id ? null : id });
    },
    open: (id) => openSessionTab(id),
    key(event, { id, team, open, lead }) {
      const row = event.currentTarget;
      const root = rootOf(row);
      if (rowActKey(event, id, () => store.getState().kept?.id !== id && store.setState({ kept: placesStore.getState().of.get(id) ?? null }))) return;
      if (event.key === 'Enter') openSessionTab(id, event.metaKey);
      else if (event.metaKey || event.ctrlKey || event.altKey) return;
      else if (event.key === ' ') left.setState({ status: left.getState().status === id ? null : id });
      else if (event.key === 'ArrowRight' && team && !open) foldTeam('pageTeams', id, true);
      else if (event.key === 'ArrowLeft' && team && open) foldTeam('pageTeams', id, false);
      else if (event.key === 'ArrowLeft' && lead !== null) go(root.querySelector<HTMLElement>(`[data-fleet-row="${CSS.escape(lead)}"]`));
      else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') go(across(root, row, event.key === 'ArrowRight' ? 1 : -1));
      else {
        const rows = rowsIn(root);
        const at = rows.indexOf(row);
        const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[event.key];
        if (to === undefined) return;
        go(rows[to]);
      }
      event.preventDefault();
    },
    lost(row) {
      const root = rootOf(row);
      const at = rowsIn(root).indexOf(row);
      queueMicrotask(() => {
        if (document.activeElement !== null && document.activeElement !== document.body) return;
        const rows = rowsIn(root);
        rows[Math.min(at, rows.length - 1)]?.focus({ preventScroll: true });
      });
    },
  };
  return { store, acts };
}

const kindOf = ({ dataTransfer: { types } }: DragEvent): Dragged['kind'] | null =>
  types.includes(BLOCK_DRAG_TYPE) ? 'block' : types.includes(SESSION_DRAG_TYPE) || types.includes(LISTED_DRAG_TYPE) ? 'session' : null;

interface Zone {
  name: string; // '': what is dragged is let go there for nothing
  kind: Dragged['kind'];
  takes?(drag: Dragged | null): boolean; // false: what is around it may; null, a row of another list, not known before it is dropped
  drop(dropped: Dragged, event: DragEvent<HTMLElement>, session: string | null): void; // `session`: the engine session the row was drawn with when it was picked up
}
/** The handlers of a place that takes a drop. `over` in the store names it while what is dragged is over it. */
export function zoneHandlers(store: StoreApi<BoardState>, zones: (event: DragEvent<HTMLElement>) => readonly Zone[]) {
  const taker = (event: DragEvent<HTMLElement>) => {
    const kind = kindOf(event);
    return kind === null ? undefined : zones(event).find((zone) => zone.kind === kind && zone.takes?.(store.getState().drag) !== false);
  };
  return {
    onDragOver: (event: DragEvent<HTMLElement>) => {
      const zone = taker(event);
      if (zone === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = 'move';
      if (store.getState().over !== zone.name) store.setState({ over: zone.name });
    },
    onDrop: (event: DragEvent<HTMLElement>) => {
      const zone = taker(event);
      if (zone === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      const block = event.dataTransfer.getData(BLOCK_DRAG_TYPE);
      const id = (event.dataTransfer.getData(SESSION_DRAG_TYPE) || event.dataTransfer.getData(LISTED_DRAG_TYPE)) as AppSessionId;
      store.setState({ over: null, drag: null, headings: false });
      if (zone.kind === 'block') zone.drop({ kind: 'block', key: block as GroupKey }, event, null);
      else if (id !== ('' as AppSessionId)) zone.drop({ kind: 'session', id }, event, event.dataTransfer.getData(ENGINE_DRAG_TYPE) || null);
    },
  };
}
