// What the page draws in its frame once paired (§P): the overview at `/`, a session's sheet at `/s/<session>`, and the
// Task Board at `/tasks` (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §12). It
// reads the store, says the session's title and whether it is stopped to the bar and to the sheet (C3b's `live`), writes the browser tab's title (F8),
// and sweeps the memory's old entries once when it first loads (T19).
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { boardCounts } from '@shared/task-board/counts';
import type { Api } from '../api';
import { isOpen, type AsksStore, type ShownAsk } from '../asks';
import type { Outline } from '../../../../src/renderer/src/sheet';
import type { TaskBoardHost } from '../../../../src/renderer/src/task-board';
import { BoardView } from '../board/BoardView';
import { chosenOf, type BoardStore } from '../board/store';
import { pageSheetHost } from '../host';
import type { Connection } from '../live';
import { sweepMemory } from '../memory';
import { MESSAGES } from '../copy';
import { MessagesView } from '../messages/MessagesView';
import type { MessagesStore } from '../messages/store';
import type { Place } from '../route';
import type { SheetStore, StoreState } from '../store';
import { isAskAt, summaryAt, titleNameOf, titleOf, withAsks } from '../summaries';
import { Asks } from './Asks';
import { dismissalBy, Overview } from './Overview';
import { SheetView } from './SheetView';

const NO_BOARD = { subscribe: () => () => {}, state: () => null };
const NO_SHOWN: readonly ShownAsk[] = [];
const NO_ASKS = { subscribe: () => () => {}, state: () => NO_SHOWN };

export interface WorkspaceProps {
  place: Place;
  store: SheetStore;
  asks?: AsksStore; // App's own; a frame given none lists the sheets alone
  // the Task Board's store and host, App's own, given together; a frame given none draws nothing at the board's place
  board?: { store: BoardStore; host: TaskBoardHost };
  messages?: MessagesStore; // App's own; a frame given none draws nothing at Messages' place
  api: Api;
  connection: Connection;
  outline: Outline;
  navigate(place: Place): void;
  setBar(bar: { title: string | null; stopped: boolean; tasks: boolean }): void; // the title: the session's, or on the board the chosen task's (K18); tasks: the board is on
}

const isOnScreen = (shown: StoreState['shown'], session: string): boolean => shown !== null && (shown.session === session || (shown.model?.session ?? null) === session);

export default function Workspace({ place, store, asks, board, messages, api, connection, outline, navigate, setBar }: WorkspaceProps) {
  const state = useSyncExternalStore(store.subscribe, store.state);
  const boardState = useSyncExternalStore(board?.store.subscribe ?? NO_BOARD.subscribe, board?.store.state ?? NO_BOARD.state);
  const shownAsks = useSyncExternalStore((asks ?? NO_ASKS).subscribe, (asks ?? NO_ASKS).state);
  const open = useMemo(() => shownAsks.filter(({ standing }) => isOpen(standing)).map(({ ask }) => ask), [shownAsks]);
  const sessions = useMemo(() => state.sessions && withAsks(state.sessions, open), [state.sessions, open]);
  const inbox = useSyncExternalStore(messages?.subscribe ?? NO_BOARD.subscribe, messages?.state ?? NO_BOARD.state);
  // every write is held while the model on screen is not fresh (B3): the store is read when the write is asked
  // C8: a Send names the model's session, which the address on screen may only resolve to (a keeper's address)
  const host = useMemo(() => pageSheetHost({ api, writable: (session) => isOnScreen(store.state().shown, session) && store.state().shown?.fresh === true }), [api, store]);
  useEffect(() => sweepMemory(Date.now()), []);

  const session = place.at === 'sheet' ? place.session : null;
  // C8 (N20): the address may be the record's keeper's; once a model is shown, its record's summary
  const storage = state.shown !== null && state.shown.session === session && state.shown.model ? state.shown.model.session : undefined;
  const summary = session === null ? undefined : summaryAt(sessions, session, storage);
  const here = session === null ? NO_SHOWN : shownAsks.filter(({ ask }) => isAskAt(ask, session, summary));
  // What ended while its session's page stood goes as the person leaves it, and not before they have seen it there
  const stood = useRef<readonly string[]>([]);
  useEffect(() => () => asks?.left(stood.current), [asks, session]);
  useEffect(() => {
    stood.current = here.map(({ ask }) => ask.id);
  });
  const chosen = place.at === 'board' && place.task !== null && boardState !== null ? chosenOf(boardState, place.task) : null;
  const project = place.at === 'messages' && place.project !== null ? inbox?.projects?.find((each) => each.id === place.project) : undefined;
  const title = project ? (project.name ?? MESSAGES.noProject) : summary ? titleNameOf(summary) : here.length > 0 ? here[0]!.ask.title : chosen !== null && chosen !== 'none' && 'task' in chosen ? chosen.task.title : null;
  const stopped = summary?.live === false;
  const tasks = boardState?.on === true;
  useEffect(() => setBar({ title, stopped, tasks }), [setBar, title, stopped, tasks]);
  const tab = titleOf(place, sessions, boardState?.board?.ok ? boardCounts(boardState.board.board.tasks).blocking : null, storage, inbox?.projects?.reduce((sum, each) => sum + each.unread, 0));
  useEffect(() => {
    document.title = tab;
  }, [tab]);

  if (place.at === 'board') return board ? <BoardView board={board.store} task={place.task} host={board.host} navigate={navigate} /> : null;
  if (place.at === 'messages') return messages ? <MessagesView store={messages} asks={open} project={place.project} navigate={navigate} /> : null;
  if (place.at === 'overview') return <Overview sessions={sessions} dismissal={dismissalBy(api, host, store.listed, connection, state.door)} open={(next) => navigate({ at: 'sheet', session: next })} />;
  if (state.shown === null || state.shown.session !== place.session) return null;
  return <SheetView asks={asks && here.length > 0 ? <Asks store={asks} asks={here} host={host} /> : null} shown={state.shown} live={summary?.live ?? null} door={state.door} connection={connection} host={host} outline={outline} navigate={navigate} adopted={store.adopted} />;
}
